const {test} = require("node:test");
const assert = require("node:assert/strict");
const {mkdtempSync, rmSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {spawnSync} = require("node:child_process");

test("offline edit, fresh process recovery, lost acknowledgment and legacy drafts", () => {
  const dir = mkdtempSync(join(tmpdir(), "wf-queue-"));
  function session(commands) {
    const result = spawnSync(process.execPath, ["--experimental-webstorage", "--localstorage-file=" + join(dir, "pc"),
      "--input-type=module", "-e", `
      import assert from 'node:assert/strict';
      import {openTaskOutbox} from './js/wf-revision-outbox.mjs';
      let send = () => {throw new Error('unexpected send')};
      const q = openTaskOutbox('owner','board', op => send(op));
      ` + commands], {cwd: join(__dirname, ".."), encoding:"utf8"});
    assert.equal(result.status, 0, result.stderr);
  }
  try {
    session(`await q.observe('entry', 8, {done:false});
      await q.enqueue('entry', 8, {done:true}, 'pc');
      const legacy = {old:{table:'weekly_focus_entries', row:{item_key:'app:a',board_id:'board',payload:{notes:'keep'}}}};
      await q.preserveLegacy(legacy); await q.preserveLegacy(legacy);`);
    session(`await q.observe('entry',10,{done:false});
      send = op => {assert.equal(op.base,8);return {status:'conflict',version:10}};
      await q.flush();
      await q.enqueue('entry',10,{done:true},'retry');
      send = op => {assert.equal(op.id,'retry');throw Error('reply lost')};
      await assert.rejects(q.flush(), /reply lost/);`);
    session(`send = op => {assert.equal(op.id,'retry');assert.equal(op.base,10);return {status:'replayed',version:11}};
      await q.flush();
      const state = await q.inspect();
      assert.deepEqual(state.operations.map(op=>op.status),['review','legacy-draft']);
      assert.equal(state.operations[1].intent.row.payload.notes,'keep');
      assert.deepEqual(state.snapshots,[{item:'entry',revision:10,payload:{done:false}}]);
      assert.deepEqual((await openTaskOutbox('other','board',send).inspect()).operations,[]);
      const changes = [{item:'entry',base:10,kind:'delete'}];
      await q.enqueueBatch(changes,false,'batch-1');
      send = op => {assert.deepEqual(op.intent.changes,changes);return {status:'replayed'}};
      await q.flush();
      assert.equal((await q.inspect()).operations.length,2);`);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("enrolled lifecycle intent and ordinary task intent cannot coexist in the durable queue", () => {
  const dir=mkdtempSync(join(tmpdir(),"wf-lifecycle-"));
  function session(commands) {
    const result=spawnSync(process.execPath,["--experimental-webstorage","--localstorage-file="+join(dir,"board"),
      "--input-type=module","-e",`
      import assert from 'node:assert/strict';
      import {openTaskOutbox} from './js/wf-revision-outbox.mjs';
      import {validLifecycleChange,eligibleLifecycle} from './js/wf-revision-lifecycle.mjs';
      // Node's experimental Web Locks do not always keep the event loop
      // alive while the final rejected callback is being released.
      const keepAlive=setInterval(()=>{},50);
      try {
      ` + commands + `
      } finally { clearInterval(keepAlive); }
      `],{cwd:join(__dirname,".."),encoding:"utf8",timeout:15000});
    assert.equal(result.status,0,result.stderr || String(result.error));
  }
  try {
    session(`
      const q=openTaskOutbox('owner','board',async()=>{throw Error('unexpected send')},'epoch');
      await q.observe('app:a',1,{subtasks:[]});
      await q.observe('__lifecycle',0,{created:false,closed:false,projects:{},entries:{},unsupported:false});
      assert.equal(eligibleLifecycle({revision:0,payload:{created:false,closed:false,projects:{},entries:{},unsupported:false}},{kind:'create_board'}),true);
      assert.equal(validLifecycleChange({kind:'edit_entry',item:'app:a',entryBase:1,fields:{subtasks:[]}}),false);
      await q.enqueue('app:a',1,{field:'done',sub:'leaf',value:true},'task');
      await assert.rejects(q.enqueue('__lifecycle',0,{field:'lifecycle',change:{kind:'create_board'}},'board'),/pending edit/);
      `);
    session(`
      const q=openTaskOutbox('owner','board',async()=>{throw Error('unexpected send')},'epoch');
      assert.equal((await q.inspect()).operations.length,1);
      assert.equal((await q.inspect()).operations[0].id,'task');
      const q2=openTaskOutbox('owner','board',async()=>{throw Error('unexpected send')},'epoch2');
      await q2.observe('__lifecycle',0,{});
      await q2.observe('app:a',1,{});
      await q2.enqueue('__lifecycle',0,{field:'lifecycle',change:{kind:'create_board'}},'board');
      await assert.rejects(q2.enqueue('app:a',1,{field:'done',sub:'leaf',value:true},'task'),/pending edit/);
      `);
    session(`
      const q=openTaskOutbox('owner','board',async()=>{throw Error('unexpected send')},'epoch2');
      const state=await q.inspect();
      assert.equal(state.operations.length,1);
      assert.equal(state.operations[0].id,'board');
      `);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("first-use projection refinement retains the original snapshot and queued intent across restart",()=>{
  const dir=mkdtempSync(join(tmpdir(),"wf-first-use-"));
  function session(commands){
    const result=spawnSync(process.execPath,["--experimental-webstorage","--localstorage-file="+join(dir,"board"),
      "--input-type=module","-e",`
      import assert from 'node:assert/strict';
      import {openTaskOutbox} from './js/wf-revision-outbox.mjs';
      import {compatibleAncillaryProjection,validateAncillaryRows,eligibleAncillaryChange} from './js/wf-revision-mount.mjs';
      const keepAlive=setInterval(()=>{},50);
      const owner='00000000-0000-4000-8000-000000000001',board='first-use',epoch='11111111-1111-4111-8111-111111111111';
      const payload={goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],
        recordCreate:{chat:true,vault:true},recordState:{held:0,records:[]},specialState:{timeline:null,inbox:null}};
      const change={kind:'append_inbox',id:'22222222-2222-4222-8222-222222222222',text:'Keep this typed draft'};
      let transport=()=>{throw Error('unexpected send')};
      const q=openTaskOutbox(owner,board,op=>transport(op),epoch,{single:true});
      const snapshot={item:'__ancillary',revision:7,payload};
      const operation={id:'33333333-3333-4333-8333-333333333333',item:'__ancillary',base:7,
        intent:{field:'ancillary',change},status:'pending'};
      const fresh=validateAncillaryRows([{owner_id:owner,board_id:board,epoch,revision:7,payload:{...payload,
        specialState:{timeline:{revision:0,items:[]},inbox:{revision:0,items:[]}}}}],{owner,board,epoch});
      try {`+commands+`} finally {clearInterval(keepAlive);}
      `],{cwd:join(__dirname,".."),encoding:"utf8",timeout:15000});
    assert.equal(result.status,0,result.stderr||String(result.error));
  }
  try{
    session(`await q.observe(snapshot.item,snapshot.revision,snapshot.payload);
      await q.enqueue(operation.item,operation.base,operation.intent,operation.id);`);
    session(`assert(compatibleAncillaryProjection(snapshot.payload,fresh.payload));
      assert(eligibleAncillaryChange(fresh,change));
      const key='wf_revision_outbox_v2:'+JSON.stringify([owner,board,epoch]);
      const retained=localStorage.getItem(key);
      await q.observe(fresh.item,fresh.revision,fresh.payload);
      assert.equal(localStorage.getItem(key),retained);
      assert.deepEqual(await q.inspect(),{snapshots:[snapshot],operations:[operation]});
      transport=op=>{assert.deepEqual(op,{...operation,owner,board,epoch});throw Error('lost reply')};
      await assert.rejects(q.flush(),/lost reply/);
      assert.deepEqual(await q.inspect(),{snapshots:[snapshot],operations:[operation]});
      await assert.rejects(q.enqueue(operation.item,7,{field:'ancillary',change:{...change,text:'Replacement'}},'other'),/pending edit/);`);
    session(`assert.deepEqual(await q.inspect(),{snapshots:[snapshot],operations:[operation]});
      const committed={...fresh.payload,specialState:{timeline:{revision:0,items:[]},inbox:{revision:1,items:[{id:change.id}]}}};
      await q.observe(fresh.item,8,committed);
      assert.deepEqual((await q.inspect()).operations,[operation]);
      transport=op=>{assert.deepEqual(op,{...operation,owner,board,epoch});return {status:'replayed',version:8}};
      await q.flush();
      assert.deepEqual(await q.inspect(),{snapshots:[{item:fresh.item,revision:8,payload:committed}],operations:[]});`);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
