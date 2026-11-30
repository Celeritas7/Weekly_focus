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
