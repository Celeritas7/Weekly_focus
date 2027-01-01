/* C6: execute the shipped handler and hub consume loop against a synthetic
   shared table with atomic PK insert-ignore and JSONB compare/update. */
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {webcrypto}=require("node:crypto");
const TaskData=require("../js/wf-task-data.js"),TaskEngine=require("../js/wf-task-engine.js");
const source=fs.readFileSync("js/weekly-focus-app.js","utf8"),hubSource=fs.readFileSync("js/akatsuki-client.js","utf8");
const copy=x=>JSON.parse(JSON.stringify(x)),canon=TaskData.canonical;
const NOW="2026-11-29T00:00:00.000Z",OLD="2026-11-28T00:00:00.000Z",AT="2026-11-28T12:00:00.000Z";
const key="app:fixture",board="fixture",owner="A";
const intent=(seq=1,kind="task.done",sub="leaf")=>({seq,from_app:"rm",to_app:"wf",kind,created_at:AT,src_addr:{board_id:board,item_key:key,sub_id:sub},payload:{at:AT,reason:"private Roadmap reason"}});
const entry=()=>({notes:"keep notes",ccActive:true,other:{keep:[1,2]},subtasks:[
  {id:"leaf",t:"Read",done:false,u:1,src:{id:"source"},history:[{at:1}]},
  {id:"other",t:"Untouched",done:false,u:2,extension:{x:1}}
]});
const addr=(user_id=owner,board_id=board,item_key=key)=>({user_id,board_id,item_key});
const id=a=>JSON.stringify([a.user_id,a.board_id,a.item_key]);
function database() {
  const rows=new Map(),requests=[],acks=[],defers=[],events=[];
  let fault=null,hold=null,pending=[],pageCap=1000,pageHook=null;
  const db={rows,requests,acks,defers,events,
    pageLimit(n){pageCap=n;},pageHook(fn){pageHook=fn;},
    seed(a,payload,updated_at=OLD){rows.set(id(a),{...a,payload:copy(payload),updated_at});},
    get(a=addr()){return rows.get(id(a));},
    fail(stage,mode){fault={stage,mode};},
    hold(stage){let seen,release;const hit=new Promise(r=>seen=r),wait=new Promise(r=>release=r);hold={stage,seen,wait};return {hit,release};},
    deliver(r){pending=[r];},
    from(table){assert.equal(table,"weekly_focus_entries");
      const q={method:"read",filters:{},header:""};
      const b={select(columns,opts){if(opts){q.columns=columns;q.count=opts.count;}return b;},match(x){Object.assign(q.filters,x);return b;},eq(k,v){q.filters[k]=v;return b;},maybeSingle(){return b;},
        order(k,opts){assert.equal(k,"item_key");q.order=[k,{ascending:opts?.ascending}];return b;},range(from,to){q.range=[from,to];return b;},
        setHeader(k,v){assert.equal(k,"Authorization");q.header=v;return b;},
        update(p){q.method="update";q.payload=copy(p);return b;},
        upsert(row,options){q.method="insert";q.row=copy(row);q.options=options;return b;},
        delete(){q.method="delete";return b;},
        then(resolve,reject){return Promise.resolve().then(async()=>{
          const a=q.row||q.filters;
          if(q.range){
            assert.equal(q.method,"read");assert.equal(typeof a.board_id,"string");assert.equal(typeof a.user_id,"string");
            assert.equal(q.count,"exact");assert(["user_id,board_id,item_key,payload,updated_at","item_key,updated_at"].includes(q.columns)); // v224: full read or light list
            assert.deepEqual(q.order,["item_key",{ascending:true}]);
          }
          assert.equal(q.header,"Bearer token-"+a.user_id);
          const stage=q.range?"pull":q.method==="update"?"task-update":q.method==="delete"?"task-delete":q.method==="insert"?(a.item_key.endsWith(":intent")?"intent-insert":a.item_key.endsWith(":receipt")?"receipt-insert":"task-insert"):"read";
          const snapshot=copy(q);requests.push(snapshot);
          const f=fault&&fault.stage===stage?fault:null;if(f)fault=null;
          if(f&&f.mode==="reject")return {error:{message:"denied"},data:null};
          if(f&&f.mode==="zero")return {error:null,data:null};
          if(f&&f.mode==="malformed")return {error:null};
          const k=id(a),old=rows.get(k);
          let result={error:null,data:null};
          if(q.method==="read")result.data=old?copy(old):null;
          if(q.range){
            const all=Array.from(rows.values()).filter(r=>r.user_id===a.user_id&&r.board_id===a.board_id)
              .sort((a,b)=>a.item_key.localeCompare(b.item_key));
            result.count=all.length;
            result.data=all.slice(q.range[0],Math.min(q.range[1]+1,q.range[0]+pageCap)).map(copy);
            if(pageHook){const override=await pageHook(copy(q),result);if(override!==undefined)result=override;}
          }
          if(q.method==="insert"){
            assert.equal(q.options.ignoreDuplicates,true);assert.equal(q.options.onConflict,"user_id,board_id,item_key");
            if(!old){rows.set(k,copy(q.row));events.push(stage);}
          }
          if(q.method==="update"&&old&&old.updated_at===q.filters.updated_at&&canon(old.payload)===canon(JSON.parse(q.filters.payload))){
            const next={...old,...q.payload};rows.set(k,next);events.push(stage);result.data=copy(next);
          }
          if(q.method==="delete"&&old&&old.updated_at===q.filters.updated_at&&canon(old.payload)===canon(JSON.parse(q.filters.payload))){rows.delete(k);events.push(stage);result.data={item_key:a.item_key};}
          if(hold&&hold.stage===stage){const h=hold;hold=null;h.seen();await h.wait;}
          if(f&&f.mode==="lost")throw Error("response lost");
          return result;
        }).then(resolve,reject);}
      };return b;
    },
    rpc(fn,args){
      let auth="";const b={setHeader(k,v){assert.equal(k,"Authorization");auth=v;return b;},
        then(resolve,reject){return Promise.resolve().then(()=>{
          assert.equal(auth,"Bearer token-A");
          if(fn==="akatsuki_consume")return {data:copy(pending),error:null};
          if(fn==="akatsuki_defer"){defers.push(copy(args));return {data:null,error:null};}
          if(fn==="akatsuki_ack"){
            acks.push(copy(args));events.push("hub-ack");
            if(fault&&fault.stage==="hub-ack"){fault=null;throw Error("ack lost");}
            pending=[];return {data:null,error:null};
          }
          throw Error("unexpected RPC "+fn);
        }).then(resolve,reject);}
      };return b;
    }
  };return db;
}
function context(db,opts={}){
  const storage=new Map();
  const c={TaskData:opts.allowNested?{...TaskData,writeIssue:()=>""}:TaskData,TaskEngine,
    crypto:webcrypto,TextEncoder,session:{user:{id:owner},access_token:"token-A"},sb:db,
    boardScope:0,entryReadStarted:0,entryReadApplied:0,cloud:{board},entries:{[key]:entry()},outbox:{},STALE:false,previewSync:null,
    signedIn:()=>!!c.session,akNotReady:()=>"",rmItemKey:k=>typeof k==="string"&&k.startsWith("app:"),
    taskWriteIssue:k=>c.TaskData.writeIssue(c.entries[k]),normSubs:TaskData.normalize,nowISO:()=>NOW,
    saveCache(){},akRender(){},rmSoon(){},akLog(){},console,storage,
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    flushing:false,BOARD_ITEM:"__board",TL_ITEM:"__tl",IB_ITEM:"__ib",deep:copy,
    navigator:{onLine:true},window:{addEventListener(){}},document:{addEventListener(){}}};
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf("  var RM_JOURNAL ="),source.indexOf("  function pendingCount(")),c);
  vm.runInContext(source.slice(source.indexOf("  var OB_ERR ="),source.indexOf("  var HELD =")),c);
  vm.runInContext(hubSource,c);
  c.hub=c.window.Akatsuki(db,"wf",{consumeContext:c.rmScope,consumeCurrent:c.rmCurrent});
  c.consume=()=>c.hub.consume({"task.done":r=>c.rmApply(r,"done"),"task.skipped":r=>c.rmApply(r,"lat")});
  return c;
}
const receiptKey=seq=>"__rm_request:"+seq+":receipt";
const claimKey=seq=>"__rm_request:"+seq+":intent";
function fixture(){const db=database();db.seed(addr(),entry());return {db,c:context(db)};}
function assertPreserved(p){
  assert.equal(p.notes,"keep notes");assert.equal(p.ccActive,true);assert.deepEqual(p.other,{keep:[1,2]});
  assert.deepEqual(p.subtasks[1],entry().subtasks[1]);assert.deepEqual(p.subtasks[0].src,{id:"source"});
  assert.deepEqual(p.subtasks[0].history,[{at:1}]);
  assert(!JSON.stringify(p).includes("private Roadmap reason"));
}
test("hub does not acknowledge until the conditional task write and durable receipt are confirmed",async()=>{
  const {db,c}=fixture();db.deliver(intent());const hold=db.hold("receipt-insert"),pending=c.consume();
  await hold.hit;assert.equal(db.acks.length,0);assert.equal(db.get().payload.subtasks[0].done,true);
  hold.release();assert.equal(await pending,1);
  assert.equal(db.acks[0].p_reply.status,"applied");
  assert.deepEqual(db.events,["intent-insert","task-update","receipt-insert","hub-ack"]);
  assert.deepEqual(db.get(addr(owner,board,receiptKey(1))).payload.reply,db.acks[0].p_reply);
  assertPreserved(db.get().payload);
});
test("definitive write error and zero affected rows never produce applied or already",async()=>{
  for(const mode of ["reject","zero"]){
    const {db,c}=fixture();db.deliver(intent());db.fail("task-update",mode);
    assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);assert.equal(db.defers.length,1);
    assert.equal(db.get().payload.subtasks[0].done,false);assert(!db.get(addr(owner,board,receiptKey(1))));
    assert.equal(await c.consume(),1);assert.equal(db.acks[0].p_reply.status,"applied");
  }
});
test("lost task response, reload and failed receipt write recover the atomic marker, not another task edit",async()=>{
  const {db,c}=fixture();db.deliver(intent());db.fail("task-update","lost");
  assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);
  const committed=copy(db.get());assert.equal(committed.payload.subtasks[0].done,true);
  const reopened=context(db);db.fail("receipt-insert","reject");
  assert.equal(await reopened.consume(),0);assert.equal(db.acks.length,0);
  assert.equal(await reopened.consume(),1);assert.equal(db.acks[0].p_reply.status,"applied");
  assert.deepEqual(db.get(),committed);assert.equal(db.events.filter(x=>x==="task-update").length,1);
});
test("lost hub acknowledgment, later reopen and another device replay the original outcome unchanged",async()=>{
  const {db,c}=fixture();db.deliver(intent());db.fail("hub-ack","lost");
  await assert.rejects(c.consume(),/ack lost/);
  const reply=copy(db.acks[0].p_reply),later=copy(db.get().payload);
  later.subtasks[0].done=false;later.subtasks[0].u=Date.parse(NOW)+1000;
  delete later.wfRoadmapCommits;db.seed(addr(),later,"2026-11-29T00:00:01.000Z");
  const other=context(db);assert.equal(await other.consume(),1);assert.deepEqual(db.acks[1].p_reply,reply);
  assert.equal(db.get().payload.subtasks[0].done,false);assert.equal(db.events.filter(x=>x==="task-update").length,1);
});
test("lost intent/receipt responses replay immutable journal rows",async()=>{
  for(const stage of ["intent-insert","receipt-insert"]){
    const {db,c}=fixture();db.deliver(intent());db.fail(stage,"lost");
    assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);
    assert.equal(await context(db).consume(),1);assert.equal(db.acks[0].p_reply.status,"applied");
    assert.equal(db.events.filter(x=>x==="task-update").length,1);
  }
});
test("claim never rebases after a changed or removed snapshot, including same timestamp different JSON",async()=>{
  for(const remove of [true,false]){
    const {db,c}=fixture();db.deliver(intent());db.fail("task-update","reject");await c.consume();
    if(remove)db.rows.delete(id(addr()));else db.seed(addr(),{...entry(),notes:"new device notes"},OLD);
    await context(db).consume();assert.equal(db.acks.length,0);assert.equal(db.events.filter(x=>x==="task-update").length,0);
    assert.equal(db.get(addr(owner,board,claimKey(1))).payload.outcome,"apply");
    if(remove)assert(!db.get());else assert.equal(db.get().payload.notes,"new device notes");
  }
});
test("same request concurrently delivered to two devices mutates the row once",async()=>{
  const {db,c}=fixture(),b=context(db),r=intent();
  const replies=await Promise.all([c.rmApply(r,"done"),b.rmApply(r,"done")]);
  assert(replies.some(x=>x.reply&&x.reply.status==="applied"));
  const replay=await b.rmApply(r,"done");assert.equal(replay.reply.status,"applied");
  assert.equal(db.events.filter(x=>x==="task-update").length,1);
  assert.equal(db.events.filter(x=>x==="intent-insert").length,1);assert.equal(db.events.filter(x=>x==="receipt-insert").length,1);
});
test("a skip changes only its owned fields and replays without re-parking",async()=>{
  const {db,c}=fixture(),r=intent(2,"task.skipped");
  assert.equal((await c.rmApply(r,"lat")).reply.status,"applied");
  const p=copy(db.get().payload);assert.equal(p.subtasks[0].lat,true);assert.equal(p.subtasks[0].done,false);
  assert.equal(p.subtasks[0].latAt,Date.parse(NOW));assertPreserved(p);
  p.subtasks[0].lat=false;db.seed(addr(),p,NOW);
  assert.equal((await context(db).rmApply(r,"lat")).reply.status,"applied");assert.equal(db.get().payload.subtasks[0].lat,false);
});
test("already, stale and unknown require server state and persist stable nonmutating replies",async()=>{
  for(const status of ["already","stale","unknown"]){
    const {db,c}=fixture(),p=entry();
    if(status==="already")p.subtasks[0].done=true;
    if(status==="stale")p.subtasks[0].del=true;
    if(status==="unknown")p.subtasks.shift();
    db.seed(addr(),p);db.deliver(intent());assert.equal(await c.consume(),1);
    assert.equal(db.acks[0].p_reply.status,status);assert.equal(db.events.filter(x=>x==="task-update").length,0);
    assert.deepEqual(db.get().payload,p);assert.deepEqual((await context(db).rmApply(intent(),"done")).reply,db.acks[0].p_reply);
  }
});
test("pending local changes, stale task clocks, unsupported formats, bad identities and other boards are deferred",async()=>{
  const {db,c}=fixture();
  c.outbox["entry:"+key]={row:{payload:entry()}};assert((await c.rmApply(intent(),"done")).defer);delete c.outbox["entry:"+key];
  const changed=entry();changed.subtasks[0].u=Date.parse(NOW);db.seed(addr(),changed);
  assert((await c.rmApply(intent(),"done")).defer);
  db.seed(addr(),{...entry(),taskSchemaVersion:99});assert((await c.rmApply(intent(),"done")).defer);
  db.seed(addr(),entry());
  for(const r of [{...intent(),seq:undefined},{...intent(),from_app:"cost"},{...intent(),created_at:null},
    {...intent(),src_addr:{...intent().src_addr,board_id:"other"}},{...intent(),payload:{}}]){
    assert((await c.rmApply(r,"done")).defer);
  }
  assert.equal(db.events.length,0);
});
test("actual production hierarchy gate remains closed; eligible parent validation is exercised separately",async()=>{
  const {db,c}=fixture(),p={subtasks:[{id:"root",done:false},{id:"leaf",parentId:"root",done:false}]};
  db.seed(addr(),p);c.entries[key]=p;
  assert((await c.rmApply(intent(1,"task.done","root"),"done")).defer);
  const testContext=context(db,{allowNested:true});testContext.entries[key]=copy(p);
  assert((await testContext.rmApply(intent(1,"task.done","root"),"done")).defer);
  assert.equal(db.events.length,0);p.subtasks[1].done=true;db.seed(addr(),p);testContext.entries[key]=copy(p);
  assert.equal((await testContext.rmApply(intent(1,"task.done","root"),"done")).reply.status,"applied");
  assert.equal(db.get().payload.subtasks[0].done,true);
});
test("account and board switch during a held write prevents late reply and mutation of the new local scope",async()=>{
  const {db,c}=fixture();db.deliver(intent());const hold=db.hold("task-update"),pending=c.consume();
  await hold.hit;c.boardScope++;c.cloud={board:"other"};c.session={user:{id:"B"},access_token:"token-B"};
  c.entries={[key]:{notes:"other owner"}};hold.release();assert.equal(await pending,0);
  assert.equal(db.acks.length,0);assert.equal(c.entries[key].notes,"other owner");
  assert.equal(db.get().payload.subtasks[0].done,true);
  assert.equal((await context(db).rmApply(intent(),"done")).reply.status,"applied");
});
test("reusing a sequence with another target cannot return or replace the original receipt",async()=>{
  const {db,c}=fixture();assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  assert((await c.rmApply(intent(1,"task.done","other"),"done")).defer);
  assert.equal(db.get().payload.subtasks[1].done,false);
  assert.equal(db.events.filter(x=>x==="task-update").length,1);
});

test("lost commit marker before receipt finalization never causes a second task mutation",async()=>{
  const {db,c}=fixture();db.deliver(intent());db.fail("task-update","lost");await c.consume();
  const later=entry();later.notes="legacy writer replaced marker";later.subtasks[0].u=Date.parse(NOW)+1;
  db.seed(addr(),later,"2026-11-29T00:00:01Z");
  const fresh=context(db);assert.equal(await fresh.consume(),0);assert.equal(db.acks.length,0);
  assert.equal(db.events.filter(x=>x==="task-update").length,1);assert.deepEqual(db.get().payload,later);
});


/* R1D: the shipped ordinary outbox writer and C6 handler share the same
   synthetic atomic table, not an independently implemented writer. */
function localContext(db,storage=new Map()){
  const c=context(db);
  c.storage=storage;c.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  Object.assign(c,{flushing:false,boardPulled:true,invPulled:true,BOARD_ITEM:"__board",TL_ITEM:"__tl",IB_ITEM:"__ib",
    OB_ERR:null,recMigrating:false,syncReady:()=>true,updateCloudStatus(){},deep:copy});
  vm.runInContext(source.slice(source.indexOf("  var OB_ERR ="),source.indexOf("  var HELD =")),c);
  vm.runInContext(source.slice(source.indexOf("  var invSeq = 0"),source.indexOf("  function boardSig()")),c);
  c.enqueue=(payload,base=c.entries[key],auto=false)=>{
    const op={table:"weekly_focus_entries",onConflict:"user_id,board_id,item_key",row:{board_id:board,item_key:key,payload:copy(payload),updated_at:NOW}};
    c.taskQueueIntent(op,key,base,auto);
    c.entries[key]=copy(payload);c.outbox["entry:"+key]=op;return op;
  };
  return c;
}
test("R1D stale ordinary note save preserves a confirmed completion and marker",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  local.enqueue({...entry(),notes:"offline edit"});
  const reply=await c.rmApply(intent(),"done");assert.equal(reply.reply.status,"applied");
  const marker=copy(db.get().payload.wfRoadmapCommits);
  await local.flushOutbox();
  assert.equal(db.get().payload.notes,"offline edit");assert.equal(db.get().payload.subtasks[0].done,true);
  assert.deepEqual(db.get().payload.wfRoadmapCommits,marker);assert.equal(Object.keys(local.outbox).length,0);
  assert.equal(local.entries[key].subtasks[0].done,true);
  assert.deepEqual((await context(db).rmApply(intent(),"done")).reply,reply.reply);
});
test("R1D local edit during receipt finalization preserves marker and both task changes",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  const h=db.hold("receipt-insert"),request=c.rmApply(intent(2,"task.skipped"),"lat");
  await h.hit;
  const p=entry();p.subtasks[0].t="Rename while parking";p.subtasks[0].u=Date.parse(NOW)+2;p.subtasks[1].done=true;p.subtasks[1].u=Date.parse(NOW)+3;
  local.enqueue(p);await local.flushOutbox();h.release();
  assert.equal((await request).reply.status,"applied");
  const stored=db.get().payload;
  assert.equal(stored.subtasks[0].lat,true);assert.equal(stored.subtasks[0].t,"Rename while parking");assert.equal(stored.subtasks[1].done,true);
  assert(stored.wfRoadmapCommits["2"]);assert.equal(Object.keys(local.outbox).length,0);
});
test("R1D ordinary CAS loses safely to concurrent Roadmap mutation, then retries",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  local.enqueue({...entry(),notes:"local"});const hold=db.hold("read"),flush=local.flushOutbox();await hold.hit;
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  hold.release();await flush;
  assert.equal(local.outbox["entry:"+key].row.payload.notes,"local");assert.equal(db.get().payload.subtasks[0].done,true);
  await local.flushOutbox();assert.equal(db.get().payload.notes,"local");assert(db.get().payload.wfRoadmapCommits["1"]);
  assert.equal(Object.keys(local.outbox).length,0);
});
test("R1D deliberate reopen from a known completion preserves immutable receipt",async()=>{
  const {db,c}=fixture();const reply=await c.rmApply(intent(),"done"),local=localContext(db);
  const before=copy(db.get().payload),p=copy(before);p.subtasks[0].done=false;p.subtasks[0].u=Date.parse(NOW)+10;
  local.entries[key]=before;local.enqueue(p);await local.flushOutbox();
  assert.equal(db.get().payload.subtasks[0].done,false);assert(db.get().payload.wfRoadmapCommits["1"]);
  assert.deepEqual((await c.rmApply(intent(),"done")).reply,reply.reply);
});
test("R1D conflicting explicit field, unsupported row and legacy queue remain unsent",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  const p=entry();p.notes="local";const op=local.enqueue(p);
  db.seed(addr(),{...entry(),notes:"remote"},NOW);await local.flushOutbox();
  assert.equal(local.outbox["entry:"+key],op);assert.equal(db.get().payload.notes,"remote");
  delete op.taskBase;await local.flushOutbox();assert.equal(local.outbox["entry:"+key],op);
  db.seed(addr(),{...entry(),taskSchemaVersion:99},NOW);await local.flushOutbox();
  assert.equal(local.outbox["entry:"+key],op);assert.equal(db.get().payload.taskSchemaVersion,99);
});
test("R1D lost local update response and newer in-flight edit preserve pending intent",async()=>{
  const {db,c}=fixture(),local=localContext(db);await c.rmApply(intent(),"done");
  const before=entry(),first={...before,notes:"first"};local.enqueue(first);db.fail("task-update","lost");
  await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,1);
  await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,0);
  const next={...copy(local.entries[key]),notes:"second"};local.enqueue(next);
  const hold=db.hold("task-update"),flush=local.flushOutbox();await hold.hit;
  const last={...copy(next),notes:"third",objective:"new goal"};local.enqueue(last);
  hold.release();await flush;assert.equal(Object.keys(local.outbox).length,1);
  await local.flushOutbox();assert.equal(db.get().payload.notes,"third");assert.equal(db.get().payload.objective,"new goal");
  assert.equal(db.get().payload.subtasks[0].done,true);assert(db.get().payload.wfRoadmapCommits["1"]);
});
test("R1D stale convergence cannot overwrite Roadmap and scope switch keeps the other board intact",async()=>{
  const {db,c}=fixture(),local=localContext(db),p=entry();p.subtasks[0].t="cached title";p.subtasks[0].u=999;
  const op=local.enqueue(p,entry(),true);await c.rmApply(intent(),"done");await local.flushOutbox();
  assert.equal(local.outbox["entry:"+key],op);assert.equal(db.get().payload.subtasks[0].done,true);
  local.session={user:{id:"B"},access_token:"token-B"};db.seed(addr("B"),{...entry(),notes:"B"});
  await local.flushOutbox();assert.equal(db.get(addr("B")).payload.notes,"B");assert.equal(local.outbox["entry:"+key],op);
});
test("R1D new task uses insert-ignore and cannot recreate a remotely deleted task",async()=>{
  const db=database(),local=localContext(db);delete local.entries[key];
  local.enqueue(entry(),null);await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,0);
  assert.equal(db.events.filter(x=>x==="task-insert").length,1);
  local.enqueue({...entry(),notes:"pending"});db.rows.delete(id(addr()));await local.flushOutbox();
  assert(!db.get());assert.equal(Object.keys(local.outbox).length,1);
});
test("R1D explicit deletion waits for durable Roadmap receipt",async()=>{
  const {db,c}=fixture(),local=localContext(db);db.fail("receipt-insert","reject");
  assert((await c.rmApply(intent(),"done")).defer);
  const current=copy(db.get().payload),op={method:"delete",table:"weekly_focus_entries",match:{board_id:board,item_key:key}};
  local.taskQueueIntent(op,key,current,false);local.outbox["del:"+key]=op;
  await local.flushOutbox();assert(db.get());assert.equal(local.outbox["del:"+key],op);
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");await local.flushOutbox();
  assert(!db.get());assert.equal(Object.keys(local.outbox).length,0);
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
});


/* R2A: separate a stale automatic proposal from the explicit edit made on
   its displayed view. Reuse the shipped outbox/conditional writer, not a
   second implementation of the merge algorithm. */
const recoveryKey=(owner="A",b=board,k=key)=>"wf_task_auto_recovery:"+JSON.stringify([owner,b,k]);
const recoveryKeys=storage=>Array.from(storage.keys()).filter(k=>k.startsWith("wf_task_auto_recovery:"));
function autoProposal(local) {
  const p=entry();p.subtasks[0].t="cached title";p.subtasks[0].u=999;
  return local.enqueue(p,entry(),true);
}

test("R2A explicit edits survive stale automatic convergence and keep the original proposal",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  const auto=autoProposal(local),original=copy(auto);
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  const marker=copy(db.get().payload.wfRoadmapCommits);
  const first=local.enqueue({...copy(local.entries[key]),notes:"explicit note"});
  assert(!first.taskAuto);assert.deepEqual(copy(first.taskCarry),original);
  const second=local.enqueue({...copy(local.entries[key]),objective:"explicit goal"});
  assert(!second.taskAuto);assert.deepEqual(copy(second.taskCarry),original);
  assert.equal(second.taskBase.subtasks[0].t,"cached title");
  // Persisted queue can reopen with both intents intact.
  const reopened=localContext(db,local.storage);reopened.outbox=copy(local.outbox);reopened.entries=copy(local.entries);
  await reopened.flushOutbox();
  const p=db.get().payload;
  assert.equal(p.notes,"explicit note");assert.equal(p.objective,"explicit goal");
  assert.equal(p.subtasks[0].t,"Read");assert.equal(p.subtasks[0].done,true);
  assert.deepEqual(p.wfRoadmapCommits,marker);assert.deepEqual(p.subtasks[1],entry().subtasks[1]);
  assert.deepEqual(JSON.parse(local.storage.get(recoveryKey())),[original]);
  assert.equal(Object.keys(reopened.outbox).length,0);
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
});
test("R2A unchanged automatic baseline can safely carry the cache change and explicit edit together",async()=>{
  const {db}=fixture(),local=localContext(db),auto=autoProposal(local);
  const p=copy(local.entries[key]);p.subtasks[0].t="user title";p.subtasks[0].u=1000;p.notes="explicit note";
  local.enqueue(p);await local.flushOutbox();
  assert.equal(db.get().payload.subtasks[0].t,"user title");assert.equal(db.get().payload.notes,"explicit note");
  assert(db.get().payload.subtasks[0].u>entry().subtasks[0].u);
  assert.deepEqual(db.get().payload.subtasks[0].history,entry().subtasks[0].history);
  assert.deepEqual(JSON.parse(local.storage.get(recoveryKey())),[copy(auto)]);
  assert.equal(Object.keys(local.outbox).length,0);
});
test("R2A automatic proposal committed in flight cannot consume its newer explicit descendant",async()=>{
  const {db}=fixture(),local=localContext(db),auto=autoProposal(local);
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  const next=local.enqueue({...copy(local.entries[key]),notes:"typed while sending"});
  assert(next.taskCarry);assert(!next.taskAuto);
  hold.release();await sending;
  assert.equal(local.outbox["entry:"+key],next);assert(!next.taskCarry);assert(!next.taskAuto);
  assert.equal(db.get().payload.subtasks[0].t,auto.row.payload.subtasks[0].t);
  const remote=copy(db.get().payload);remote.subtasks[0].done=true;remote.subtasks[0].u=Date.parse(NOW)+500;
  db.seed(addr(),remote,NOW);
  await local.flushOutbox();
  assert.equal(db.get().payload.notes,"typed while sending");assert.equal(db.get().payload.subtasks[0].done,true);
  assert.equal(Object.keys(local.outbox).length,0);assert.deepEqual(recoveryKeys(local.storage),[]);
});
test("R2A archive write failure retains both intents before any mutation; replay archives once",async()=>{
  const {db,c}=fixture(),local=localContext(db),auto=autoProposal(local);
  await c.rmApply(intent(),"done");
  const pending=local.enqueue({...copy(local.entries[key]),notes:"explicit edit"});
  const put=local.localStorage.setItem;local.localStorage.setItem=(k,v)=>{
    if(k.startsWith("wf_task_auto_recovery:"))throw Error("quota");return put(k,v);
  };
  await local.flushOutbox();assert.equal(local.outbox["entry:"+key],pending);
  assert.deepEqual(copy(pending.taskCarry),copy(auto));
  assert.equal(db.get().payload.notes,"keep notes");assert.equal(db.get().payload.subtasks[0].done,true);
  assert.deepEqual(recoveryKeys(local.storage),[]);
  local.localStorage.setItem=put;db.fail("task-update","lost");await local.flushOutbox();
  assert.equal(local.outbox["entry:"+key],pending);assert.equal(db.get().payload.notes,"explicit edit");
  await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,0);
  assert.deepEqual(JSON.parse(local.storage.get(recoveryKey())),[copy(auto)]);
});
test("R2A recovery storage is owner/board scoped and mismatched carries fail closed",async()=>{
  const {db}=fixture(),local=localContext(db);autoProposal(local);
  const op=local.enqueue({...copy(local.entries[key]),notes:"user edit"});
  op.taskCarry.taskOwner="B";
  await local.flushOutbox();assert.equal(local.outbox["entry:"+key],op);assert.deepEqual(recoveryKeys(local.storage),[]);
  assert.equal(db.get().payload.notes,"keep notes");
  op.taskCarry.taskOwner="A";op.taskCarry.row.board_id="other";
  await local.flushOutbox();assert.deepEqual(recoveryKeys(local.storage),[]);assert.equal(db.get().payload.notes,"keep notes");
  op.taskCarry.row.board_id=board;
  await local.flushOutbox();assert(local.storage.has(recoveryKey()));assert(!local.storage.has(recoveryKey("B")));
  assert(!local.storage.has(recoveryKey("A","other")));
});
test("R2A new explicit deletion is not relabeled automatic or allowed to erase newer Roadmap evidence",async()=>{
  const {db,c}=fixture(),local=localContext(db),auto=autoProposal(local);
  await c.rmApply(intent(),"done");
  const op={method:"delete",table:"weekly_focus_entries",match:{board_id:board,item_key:key}};
  local.taskQueueIntent(op,key,copy(local.entries[key]),false);
  delete local.outbox["entry:"+key];local.outbox["del:"+key]=op;
  assert(!op.taskAuto);assert.deepEqual(copy(op.taskCarry),copy(auto));
  await local.flushOutbox();
  assert.equal(local.outbox["del:"+key],op);assert(db.get().payload.subtasks[0].done);
  assert.deepEqual(JSON.parse(local.storage.get(recoveryKey())),[copy(auto)]);
});
test("R2A actual rebased edit advances a future remote clock once and preserves unrelated records",async()=>{
  const {db,c}=fixture(),local=localContext(db);
  await c.rmApply(intent(),"done");
  const remote=copy(db.get().payload),future=Date.now()+600000;
  remote.subtasks[0].u=future;db.seed(addr(),remote,NOW);
  const p=entry();p.subtasks[0].t="edited title";p.subtasks[0].u=20;
  local.enqueue(p);db.fail("task-update","lost");await local.flushOutbox();
  const stored=copy(db.get().payload);assert.equal(stored.subtasks[0].t,"edited title");
  assert(stored.subtasks[0].u>future);assert(stored.subtasks[0].done);
  assert.deepEqual(stored.subtasks[1],remote.subtasks[1]);assert.deepEqual(stored.wfRoadmapCommits,remote.wfRoadmapCommits);
  assert.equal(Object.keys(local.outbox).length,1);const writes=db.events.filter(e=>e==="task-update").length;
  await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,0);
  assert.deepEqual(db.get().payload,stored);assert.equal(db.events.filter(e=>e==="task-update").length,writes);
});
test("R2A lost response for new subtask recognizes matching content with the accepted clock",async()=>{
  const {db}=fixture(),local=localContext(db),p=entry();
  p.subtasks.push({id:"new",t:"new task",u:3,done:false});
  local.enqueue(p);db.fail("task-update","lost");await local.flushOutbox();
  const stored=copy(db.get().payload);assert(stored.subtasks.find(s=>s.id==="new").u>=3);
  await local.flushOutbox();assert.equal(Object.keys(local.outbox).length,0);
  assert.deepEqual(db.get().payload,stored);assert.equal(db.events.filter(e=>e==="task-update").length,1);
});
test("R2A clock-only and already-applied field changes never generate a new write",async()=>{
  const {db}=fixture(),local=localContext(db),p=entry();
  p.subtasks[0].u=Date.now()+1000;local.enqueue(p);await local.flushOutbox();
  assert.equal(db.events.filter(e=>e==="task-update").length,0);assert.equal(Object.keys(local.outbox).length,0);
  const remote=entry();remote.subtasks[0].t="same requested title";remote.subtasks[0].u=Date.now()+5000;db.seed(addr(),remote,NOW);
  const desired=entry();desired.subtasks[0].t=remote.subtasks[0].t;desired.subtasks[0].u=3;
  local.enqueue(desired,entry());await local.flushOutbox();assert.deepEqual(db.get().payload,remote);
  assert.equal(db.events.filter(e=>e==="task-update").length,0);assert.equal(Object.keys(local.outbox).length,0);
});
test("R2A title edits retain legacy identity and fail closed when a clock cannot advance safely",async()=>{
  const {db}=fixture(),local=localContext(db),base=entry();delete base.subtasks[0].id;
  const remote=copy(base);remote.subtasks[0].done=true;remote.subtasks[0].u=Date.now()+600000;
  db.seed(addr(),remote,NOW);const p=copy(base);p.subtasks[0].id=TaskData.legacyId("Read");
  p.subtasks[0].t="renamed legacy task";p.subtasks[0].u=20;
  local.enqueue(p,base);await local.flushOutbox();
  assert.equal(db.get().payload.subtasks[0].id,TaskData.legacyId("Read"));
  assert.equal(db.get().payload.subtasks[0].t,p.subtasks[0].t);assert(db.get().payload.subtasks[0].done);
  assert(db.get().payload.subtasks[0].u>remote.subtasks[0].u);
  const newer=copy(db.get().payload);newer.subtasks[0].u=Number.MAX_SAFE_INTEGER;db.seed(addr(),newer,NOW);
  const q=copy(local.entries[key]);q.subtasks[0].t="not safe to stamp";q.subtasks[0].u=50;
  const op=local.enqueue(q);await local.flushOutbox();assert.equal(local.outbox["entry:"+key],op);
  assert.deepEqual(db.get().payload,newer);
});

/* R2B: execute the shipped storage, offline reload and flush paths with
   timers deliberately paused. A process can stop before the 800 ms cache
   debounce or either lifecycle callback gets a chance to run. */
function durableLocalContext(db,storage=new Map(),scope={owner,board}) {
  const c=localContext(db,storage);
  Object.assign(c,{
    session:{user:{id:scope.owner},access_token:"token-"+scope.owner},cloud:{board:scope.board},
    state:{apps:[{id:"fixture",name:"Fixture"}],study:[],office:[]},meta:{},targetOrder:[],
    SNAP:{meta:{},t:[]},REC_SIG:{},TRASH:{},SEEN:{},TASK_LOCKS:{},APP_BUILD:182,invTs:"",WEEK_PREFIX:"__week:",
    weekConfirmed:new Map(),fgLoadLocal:()=>false,weekLoadSync(){},overlayRecentWeeks(){},
    akPurchaseRepliesAvailable:()=>false,akRestorePurchaseReplies:()=>false, // no Cost receipts in this task fixture
    recKey:k=>k.startsWith("__v:")||k.startsWith("__c:"),rebuildIndex(){},
    setTimeout:()=>1,clearTimeout(){},console:{...console,info(){}},
    weekAcceptRemote(){},recoverLegacyWeekIntent:()=>true,boardKnown:()=>false,emptyWarn(){},noteBoardBuild(){},
    recApply(){c.meta.cvault=[];c.meta.cchats=[];},recSync(){},$:()=>null,paintTrash(){},
    blobField:k=>k===c.TL_ITEM?"notes":"items",
    mergeSubs:TaskData.merge,subsDiffer:(a,b)=>TaskData.signature(a)!==TaskData.signature(b),
    save(){},autoExport(){},boardDirty:false,firstPull:false,lastCloudSig:"",syncRender(){},
    cloudPushEntry(){assert.fail("A confirmed snapshot must not be republished as an automatic task edit");}
  });
  c.localStorage.removeItem=k=>storage.delete(k);
  vm.runInContext(source.slice(source.indexOf("  function taskWriteIssue("),source.indexOf("  var previewSync =")),c);
  vm.runInContext(source.slice(source.indexOf("  var OB_ERR ="),source.indexOf("  /* v105: old-build guard.")),c);
  vm.runInContext(source.slice(source.indexOf("  async function cloudPullEntries()"),source.indexOf("  async function cloudPullInventory(")),c);
  vm.runInContext(source.slice(source.indexOf("  function boardSig()"),source.indexOf("  function fgPushGroup(")),c);
  const enqueue=c.enqueue;
  c.enqueue=(...args)=>{const op=enqueue(...args);op.row.board_id=scope.board;c.saveOutbox();return op;};
  c.enqueueDelete=(base=c.entries[key])=>{
    const op={method:"delete",table:"weekly_focus_entries",match:{board_id:scope.board,item_key:key}};
    c.taskQueueIntent(op,key,base,false);delete c.outbox["entry:"+key];delete c.entries[key];
    c.outbox["del:"+key]=op;c.saveOutbox();return op;
  };
  c.reopen=(nextScope=scope)=>{
    const next=durableLocalContext(db,storage,nextScope);
    next.entries={};next.loadOutbox();next.loadLocal();return next;
  };
  return c;
}

test("R2B immediate offline reopen retains confirmed task state and Roadmap marker before cache debounce",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();
  local.enqueue({...entry(),notes:"confirmed offline note"});
  await c.rmApply(intent(),"done");
  const marker=copy(db.get().payload.wfRoadmapCommits);
  let durableBeforeDequeue=false;
  const removeItem=local.localStorage.removeItem;
  const containsConfirmed=value=>value&&typeof value==="object"&&(
    (value.notes==="confirmed offline note"&&value.subtasks?.[0]?.done===true&&canon(value.wfRoadmapCommits)===canon(marker))||
    Object.values(value).some(containsConfirmed));
  local.localStorage.removeItem=k=>{
    if(k===local.obKey())durableBeforeDequeue=Array.from(local.storage.values()).some(raw=>containsConfirmed(JSON.parse(raw)));
    return removeItem(k);
  };
  await local.flushOutbox();
  assert.equal(Object.keys(local.outbox).length,0);
  assert.equal(local.entries[key].subtasks[0].done,true);
  assert.equal(durableBeforeDequeue,true,"the durable snapshot must precede durable outbox removal");
  const reopened=local.reopen();
  assert.equal(reopened.entries[key].subtasks[0].done,true);
  assert.equal(reopened.entries[key].notes,"confirmed offline note");
  assert.deepEqual(copy(reopened.entries[key].wfRoadmapCommits),marker);
});

test("R2B confirmation storage failure keeps the durable operation for an idempotent retry",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();
  const op=local.enqueue({...entry(),notes:"retained while storage is full"});
  await c.rmApply(intent(),"done");
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  const setItem=local.localStorage.setItem;
  local.localStorage.setItem=()=>{throw Error("quota");};
  hold.release();await sending;
  assert.equal(local.outbox["entry:"+key],op);
  assert.equal(db.get().payload.notes,"retained while storage is full");
  assert.match(local.OB_ERR,/stor|preserv|local|confirm/i);
  const afterWrite=copy(db.get()),writes=db.events.filter(e=>e==="task-update").length;
  const reopened=local.reopen();
  assert(reopened.outbox["entry:"+key]);
  assert.equal(reopened.outbox["entry:"+key].row.payload.notes,"retained while storage is full");
  local.localStorage.setItem=setItem;
  await reopened.flushOutbox();
  assert.equal(Object.keys(reopened.outbox).length,0);
  assert.deepEqual(db.get(),afterWrite);
  assert.equal(db.events.filter(e=>e==="task-update").length,writes);
  const offline=reopened.reopen();
  assert.equal(offline.entries[key].subtasks[0].done,true);
  assert.deepEqual(copy(offline.entries[key].wfRoadmapCommits),afterWrite.payload.wfRoadmapCommits);
});

test("R2B confirmed tasks reopen without a board cache while the first inventory pull is unfinished",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.invPulled=false;
  local.enqueue({...entry(),notes:"confirmed before inventory"});
  await c.rmApply(intent(),"done");await local.flushOutbox();
  assert(!local.storage.has(local.cacheKey()));
  const reopened=local.reopen();
  assert.equal(reopened.entries[key].notes,"confirmed before inventory");
  assert.equal(reopened.entries[key].subtasks[0].done,true);
  assert.deepEqual(copy(reopened.entries[key].wfRoadmapCommits),db.get().payload.wfRoadmapCommits);
});

test("R2B failed durable dequeue cannot overlay the old submitted snapshot on the confirmed state",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"already confirmed"});
  await c.rmApply(intent(),"done");
  const removeItem=local.localStorage.removeItem;
  local.localStorage.removeItem=k=>{if(k===local.obKey())throw Error("dequeue unavailable");return removeItem(k);};
  await local.flushOutbox();
  const confirmed=copy(db.get()),writes=db.events.filter(e=>e==="task-update").length;
  const reopened=local.reopen();
  assert.equal(reopened.entries[key].subtasks[0].done,true);
  assert.equal(reopened.entries[key].notes,"already confirmed");
  assert.deepEqual(copy(reopened.entries[key].wfRoadmapCommits),confirmed.payload.wfRoadmapCommits);
  await reopened.flushOutbox();
  assert.deepEqual(db.get(),confirmed);
  assert.equal(db.events.filter(e=>e==="task-update").length,writes);
});

test("R2B newer in-flight intent and its advanced baseline survive an immediate offline reopen",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();await c.rmApply(intent(),"done");
  const first={...entry(),notes:"first"};local.enqueue(first);
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  const second={...copy(first),notes:"second",objective:"typed while sending"};
  const pending=local.enqueue(second);
  hold.release();await sending;
  assert.equal(local.outbox["entry:"+key],pending);
  const reopened=local.reopen(),queued=reopened.outbox["entry:"+key];
  assert(queued);assert.deepEqual(copy(queued.row.payload),second);
  assert.deepEqual(copy(queued.taskBase),first);
  assert.equal(reopened.entries[key].notes,"second");
  assert.equal(reopened.entries[key].objective,"typed while sending");
  await reopened.flushOutbox();
  const offline=reopened.reopen();
  assert.equal(offline.entries[key].notes,"second");
  assert.equal(offline.entries[key].objective,"typed while sending");
  assert.equal(offline.entries[key].subtasks[0].done,true);
  assert.deepEqual(copy(offline.entries[key].wfRoadmapCommits),db.get().payload.wfRoadmapCommits);
});

test("R2B lost task response survives cold reopen and confirms without another mutation",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"response can be lost"});
  await c.rmApply(intent(),"done");db.fail("task-update","lost");await local.flushOutbox();
  const accepted=copy(db.get()),writes=db.events.filter(e=>e==="task-update").length;
  const reopened=local.reopen();assert(reopened.outbox["entry:"+key]);
  assert.equal(reopened.entries[key].notes,"response can be lost");
  await reopened.flushOutbox();
  assert.equal(Object.keys(reopened.outbox).length,0);
  assert.deepEqual(db.get(),accepted);assert.equal(db.events.filter(e=>e==="task-update").length,writes);
  assert.deepEqual(copy(reopened.reopen().entries[key]),accepted.payload);
});

test("R2B a delayed pre-confirmation refresh cannot undo durable state; a later fresh refresh still advances it",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();
  const hold=db.hold("pull"),pulling=local.cloudPullEntries();await hold.hit;
  local.enqueue({...entry(),notes:"confirmed after pull began"});
  await c.rmApply(intent(),"done");await local.flushOutbox();
  const accepted=copy(db.get().payload);
  hold.release();await pulling;local.saveCacheNow();
  assert.deepEqual(copy(local.reopen().entries[key]),accepted);
  const newer=copy(accepted);newer.notes="newer remote edit";newer.subtasks[0].done=false;newer.subtasks[0].u++;
  db.seed(addr(),newer,"2026-11-29T00:00:01.000Z");
  await local.cloudPullEntries();
  assert.deepEqual(copy(local.entries[key]),newer);
  local.saveCacheNow();assert.deepEqual(copy(local.reopen().entries[key]),newer);
});

test("R2B confirmed deletion is durable across lost responses, delayed refreshes and failed dequeue",async()=>{
  for(const fault of ["none","lost","dequeue"]){
    const {db,c}=fixture(),local=durableLocalContext(db);
    await c.rmApply(intent(),"done");local.entries[key]=copy(db.get().payload);local.saveCacheNow();
    const hold=db.hold("pull"),pulling=local.cloudPullEntries();await hold.hit;
    local.enqueueDelete();
    if(fault==="lost")db.fail("task-delete","lost");
    if(fault==="dequeue"){
      const remove=local.localStorage.removeItem;
      local.localStorage.removeItem=k=>{if(k===local.obKey())throw Error("dequeue unavailable");return remove(k);};
    }
    await local.flushOutbox();hold.release();await pulling;
    const reopened=local.reopen();assert(!reopened.entries[key],fault+" must not resurrect a deleted task offline");
    await reopened.flushOutbox();assert(!db.get());assert(!reopened.reopen().entries[key]);
    assert.equal(db.events.filter(e=>e==="task-delete").length,1);
    assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  }
});

test("R2B confirmations and late responses stay with their original owner and board",async()=>{
  const {db}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"belongs to A"});
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  local.boardScope++;local.session={user:{id:"B"},access_token:"token-B"};local.cloud={board:"other"};
  local.entries={[key]:{notes:"B board"}};local.outbox={};
  hold.release();await sending;
  assert.equal(local.entries[key].notes,"B board");
  assert(!Array.from(local.storage.keys()).some(k=>k.includes("B")||k.includes("other")));
  const original=local.reopen({owner,board});assert(original.outbox["entry:"+key]);
  await original.flushOutbox();assert.equal(original.reopen().entries[key].notes,"belongs to A");
  for(const scope of [{owner:"B",board},{owner,board:"other"}]){
    const other=original.reopen(scope);
    assert(!other.entries[key]);assert.equal(Object.keys(other.outbox).length,0);
  }
  assert.equal(db.events.filter(e=>e==="task-update").length,1);
});

test("R2B a checkpoint retains a newer in-flight intent even when that intent could not enter the durable outbox",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();await c.rmApply(intent(),"done");
  const first={...entry(),notes:"first saved"};local.enqueue(first);
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  const setItem=local.localStorage.setItem;
  local.localStorage.setItem=(k,v)=>{if(k===local.obKey())throw Error("outbox storage unavailable");return setItem(k,v);};
  const second={...copy(first),notes:"newer unsaved edit",objective:"keep all typing"};
  local.enqueue(second);
  assert.equal(JSON.parse(local.storage.get(local.obKey()))["entry:"+key].row.payload.notes,"first saved");
  hold.release();await sending;
  const reopened=local.reopen(),pending=reopened.outbox["entry:"+key];
  assert(pending);assert.deepEqual(copy(pending.row.payload),second);
  assert.deepEqual(copy(pending.taskBase),first);
  assert.equal(reopened.entries[key].notes,"newer unsaved edit");
  await reopened.flushOutbox();
  assert.equal(db.get().payload.notes,"newer unsaved edit");
  assert.equal(db.get().payload.objective,"keep all typing");
  assert.equal(db.get().payload.subtasks[0].done,true);
  assert.deepEqual(copy(reopened.reopen().entries[key]),db.get().payload);
});

test("R2B successive confirmations survive repeated durable dequeue failures without restoring an older operation",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();await c.rmApply(intent(),"done");
  const removeItem=local.localStorage.removeItem;
  local.localStorage.removeItem=k=>{if(k===local.obKey())throw Error("dequeue unavailable");return removeItem(k);};
  for(const notes of ["first confirmation","second confirmation"]){
    local.enqueue({...copy(local.entries[key]),notes});await local.flushOutbox();
    assert.equal(db.get().payload.notes,notes);
  }
  const accepted=copy(db.get()),writes=db.events.filter(e=>e==="task-update").length;
  const reopened=local.reopen();
  assert.equal(reopened.entries[key].notes,"second confirmation");
  assert.equal(reopened.entries[key].subtasks[0].done,true);
  await reopened.flushOutbox();
  assert.deepEqual(db.get(),accepted);assert.equal(db.events.filter(e=>e==="task-update").length,writes);
});

test("R2B a fresh identical delete after recreation cannot be mistaken for an earlier confirmed deletion",async()=>{
  const {db}=fixture(),local=durableLocalContext(db);
  await local.cloudPullEntries();local.saveCacheNow();
  const first=copy(local.enqueueDelete());await local.flushOutbox();assert(!db.get());
  // Another device recreates exactly the same visible task record. The
  // subsequent complete read is authoritative, but the old queue proof can
  // still be present until all its local persistence steps have caught up.
  db.seed(addr(),first.taskBase,"2026-11-29T00:00:01.000Z");await local.cloudPullEntries();
  assert(local.entries[key]);
  const second=local.enqueueDelete();
  assert.deepEqual(copy(second.taskBase),first.taskBase);assert.deepEqual(copy(second.match),first.match);
  const reopened=local.reopen();assert(reopened.outbox["del:"+key],"fresh delete must remain pending");
  await reopened.flushOutbox();
  assert(!db.get());assert(!reopened.reopen().entries[key]);
  assert.equal(db.events.filter(e=>e==="task-delete").length,2);
});

test("R2B malformed or mismatched checkpoint evidence is retained verbatim and prevents replay",async()=>{
  const corruptions=[
    ()=>"{interrupted",
    saved=>({...saved,owner:"B"}),
    saved=>({...saved,board:"other"}),
    saved=>{saved.rows[key].payload=[];return saved;},
    saved=>{saved.rows[key].before.entry.taskOwner="B";return saved;},
    saved=>{saved.rows[key].before.entry.row.board_id="other";return saved;},
    saved=>{delete saved.rows[key].after.del;return saved;}
  ];
  for(const corrupt of corruptions){
    const {db}=fixture(),local=durableLocalContext(db);
    local.saveCacheNow();local.enqueue({...entry(),notes:"first confirmed"});await local.flushOutbox();
    const checkpointKey=local.taskConfirmedKey();
    const altered=corrupt(JSON.parse(local.storage.get(checkpointKey)));
    const bytes=typeof altered==="string"?altered:JSON.stringify(altered);
    local.enqueue({...copy(local.entries[key]),notes:"pending must remain"});
    local.storage.set(checkpointKey,bytes);
    const queueBytes=local.storage.get(local.obKey()),requests=db.requests.length;
    const reopened=local.reopen();
    assert.equal(reopened.entries[key].notes,"pending must remain");
    assert(reopened.outbox["entry:"+key]);
    await reopened.flushOutbox();
    assert.equal(db.requests.length,requests);
    assert.equal(local.storage.get(checkpointKey),bytes);
    assert.equal(local.storage.get(local.obKey()),queueBytes);
    assert.match(reopened.OB_ERR,/recovery|confirm/i);
  }
});

test("R2B failed storage during a fresh raw read preserves the prior checkpoint and pending intent",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();await c.rmApply(intent(),"done");
  local.enqueue({...entry(),notes:"first confirmed"});await local.flushOutbox();
  const checkpointKey=local.taskConfirmedKey(),previous=local.storage.get(checkpointKey);
  const pending=local.enqueue({...copy(local.entries[key]),notes:"pending local note"});
  const newer=copy(db.get().payload);newer.objective="fresh remote goal";db.seed(addr(),newer,NOW);
  const setItem=local.localStorage.setItem;
  local.localStorage.setItem=(k,v)=>{if(k===checkpointKey)throw Error("checkpoint storage unavailable");return setItem(k,v);};
  await local.cloudPullEntries();
  assert.equal(local.storage.get(checkpointKey),previous);
  assert.equal(local.outbox["entry:"+key],pending);
  assert.equal(local.entries[key].notes,"pending local note");assert(!local.entries[key].objective);
  assert.match(local.OB_ERR,/stor|offline|confirm/i);
  const reopened=local.reopen();
  assert.equal(reopened.entries[key].notes,"pending local note");assert(!reopened.entries[key].objective);
  await reopened.cloudPullEntries();
  assert.equal(reopened.outbox["entry:"+key].row.payload.notes,"pending local note");
  assert.equal(JSON.parse(local.storage.get(checkpointKey)).rows[key].payload.objective,"fresh remote goal");
  await reopened.flushOutbox();
  assert.equal(db.get().payload.notes,"pending local note");assert.equal(db.get().payload.objective,"fresh remote goal");
  assert.deepEqual(copy(reopened.reopen().entries[key]),db.get().payload);
});

test("R2B later remote deletion replaces the earlier local confirmation without resurrection",async()=>{
  const {db}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"confirmed before deletion"});await local.flushOutbox();
  db.rows.delete(id(addr()));
  db.seed(addr(owner,board,"app:other"),{notes:"another task remains",subtasks:[]});
  await local.cloudPullEntries();
  assert(!local.entries[key]);assert(!local.reopen().entries[key]);
  assert.equal(Object.keys(local.outbox).length,0);
  assert.equal(db.events.filter(e=>e==="task-insert").length,0);
});

test("R2B fresh unsupported task formats remain raw and read-only after offline reopening",async()=>{
  for(const slot of ["entry","del"]){
    const {db}=fixture(),local=durableLocalContext(db);
    local.saveCacheNow();local.enqueue({...entry(),notes:"confirmed old format"});await local.flushOutbox();
    const pending=slot==="entry"?local.enqueue({...copy(local.entries[key]),notes:"stale pending edit"}):local.enqueueDelete();
    const newer={...entry(),taskSchemaVersion:99,notes:"newer schema",future:{keep:[1,{raw:true}]},
      subtasks:[{id:"root",t:"New format",extension:{unknown:"preserve"}}]};
    db.seed(addr(),newer,NOW);
    await local.cloudPullEntries();
    assert.deepEqual(copy(local.entries[key]),newer);assert.equal(local.outbox[slot+":"+key],pending);
    const reopened=local.reopen();
    assert.deepEqual(copy(reopened.entries[key]),newer);
    assert(reopened.taskWriteIssue(key));
    const requests=db.requests.length;
    await reopened.flushOutbox();
    assert.equal(db.requests.length,requests);
    assert.deepEqual(copy(reopened.outbox[slot+":"+key]),copy(pending));
    assert.deepEqual(db.get().payload,newer);
  }
});

test("R2B failed queue preflight cannot replace an earlier checkpoint or dispatch a new operation",async()=>{
  const {db}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"first confirmed"});await local.flushOutbox();
  const checkpointKey=local.taskConfirmedKey(),previous=local.storage.get(checkpointKey),accepted=copy(db.get());
  const setItem=local.localStorage.setItem;
  local.localStorage.setItem=(k,v)=>{if(k===local.obKey())throw Error("outbox unavailable");return setItem(k,v);};
  const pending=local.enqueue({...copy(local.entries[key]),notes:"new intent remains in memory"});
  const requests=db.requests.length;
  await local.flushOutbox();
  assert.equal(db.requests.length,requests);assert.deepEqual(db.get(),accepted);
  assert.equal(local.storage.get(checkpointKey),previous);
  assert.equal(local.outbox["entry:"+key],pending);assert.match(local.OB_ERR,/stor|unsent/i);
  assert.equal(local.reopen().entries[key].notes,"first confirmed");
  local.localStorage.setItem=setItem;await local.flushOutbox();
  assert.equal(local.reopen().entries[key].notes,"new intent remains in memory");
});

test("R2B an unmarked confirmed task accepts a later raw subtask removal without automatic resurrection",async()=>{
  const {db}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();local.enqueue({...entry(),notes:"ordinary confirmation"});await local.flushOutbox();
  const newer=copy(db.get().payload);newer.subtasks.pop();db.seed(addr(),newer,NOW);
  const writes=db.events.filter(e=>e==="task-update").length;
  await local.cloudPullEntries();
  assert.deepEqual(copy(local.entries[key]),newer);
  assert.equal(Object.keys(local.outbox).length,0);
  assert.deepEqual(copy(local.reopen().entries[key]),newer);
  assert.equal(db.events.filter(e=>e==="task-update").length,writes);
});

test("R2B unreadable stored outbox bytes are preserved before any new task can dispatch",async()=>{
  for(const bytes of ["","{interrupted queue","[]","null"]){
    const {db}=fixture(),local=durableLocalContext(db);
    local.saveCacheNow();local.storage.set(local.obKey(),bytes);
    local.loadOutbox();assert.equal(local.storage.get(local.obKey()),bytes);
    const pending=local.enqueue({...entry(),notes:"new intent kept in memory"});
    await local.flushOutbox();
    assert.equal(local.storage.get(local.obKey()),bytes);
    assert.equal(local.outbox["entry:"+key],pending);
    assert.equal(db.requests.length,0);
    assert.equal(db.get().payload.notes,"keep notes");
    assert.match(local.OB_ERR,/recover|read|stor/i);
  }
});

test("R2B total storage outage during an in-flight acknowledgment preserves newer intent for reconciliation",async()=>{
  const {db,c}=fixture(),local=durableLocalContext(db);
  local.saveCacheNow();
  const first={...entry(),notes:"first accepted edit"};local.enqueue(first);
  await c.rmApply(intent(),"done");
  const hold=db.hold("task-update"),sending=local.flushOutbox();await hold.hit;
  const second={...copy(first),notes:"second pending edit",objective:"do not lose newer typing",extension:{keep:[1,2,3]}};
  local.enqueue(second); // durable before storage becomes unavailable
  local.localStorage.setItem=()=>{throw Error("all storage writes unavailable");};
  hold.release();await sending;
  const accepted=copy(db.get()),writes=db.events.filter(e=>e==="task-update").length;
  assert.equal(accepted.payload.notes,"first accepted edit");assert(accepted.payload.subtasks[0].done);
  assert.deepEqual(copy(local.outbox["entry:"+key].row.payload),second);
  const reopened=local.reopen(),pending=reopened.outbox["entry:"+key];
  assert.deepEqual(copy(pending.row.payload),second);
  assert.equal(pending.taskBase.notes,"keep notes");
  assert.deepEqual(copy(reopened.entries[key]),second);
  await reopened.flushOutbox();
  assert.equal(reopened.outbox["entry:"+key],pending);
  assert.match(reopened.OB_ERR,/changed in cloud|review/i);
  assert.deepEqual(db.get(),accepted);
  assert.equal(db.events.filter(e=>e==="task-update").length,writes);
  assert.deepEqual(copy(reopened.reopen().outbox["entry:"+key].row.payload),second);
});

/* R3B — use the real C6 receipt, R2B checkpoint, loader and writer together. */
const taskSlot="entry:"+key, deleteSlot="del:"+key;
const checkpoint=c=>JSON.parse(c.storage.get(c.taskConfirmedKey())).rows[key];
const reopenedOffline=c=>{
  const n=durableLocalContext(c.sb,c.storage,{owner:c.session.user.id,board:c.cloud.board});
  n.entries={};n.boardPulled=false;n.invPulled=false;n.navigator.onLine=false;n.loadOutbox();n.loadLocal();return n;
};
async function ordinaryCheckpoint(c){
  c.saveCacheNow();c.enqueue({...entry(),notes:"ordinary confirmation"});await c.flushOutbox();
  assert.equal(checkpoint(c).payload.subtasks[0].done,false);
}
test("R3B incoming completion supersedes an older ordinary checkpoint even before board cache debounce",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const oldCache=c.storage.get(c.cacheKey());db.deliver(intent());assert.equal(await c.consume(),1);
  assert.equal(db.acks[0].p_reply.status,"applied");assert.equal(c.storage.get(c.cacheKey()),oldCache);
  assert.deepEqual(checkpoint(c).payload,db.get().payload);assert.deepEqual(copy(reopenedOffline(c).entries[key]),db.get().payload);
  c.saveCacheNow();assert.deepEqual(copy(reopenedOffline(c).entries[key]),db.get().payload);
});
test("R3B incoming skip creates a durable raw checkpoint without an earlier ordinary write or inventory cache",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);c.invPulled=false;db.deliver(intent(2,"task.skipped"));
  assert.equal(await c.consume(),1);assert.equal(c.storage.has(c.cacheKey()),false);
  const task=reopenedOffline(c).entries[key];assert.equal(task.subtasks[0].lat,true);assert.equal(task.subtasks[0].done,false);
  assert.equal(task.subtasks[0].latAt,Date.parse(NOW));assert.deepEqual(copy(task),db.get().payload);assertPreserved(task);
});
test("R3B checkpoint is durable before successful hub acknowledgement; storage failure defers without another mutation",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const ck=c.taskConfirmedKey(),old=c.storage.get(ck),put=c.localStorage.setItem;
  c.localStorage.setItem=(k,v)=>{if(k===ck)throw Error("checkpoint quota");return put(k,v)};
  db.deliver(intent());assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);
  assert.equal(db.get().payload.subtasks[0].done,true);assert.equal(c.storage.get(ck),old);
  const receipt=copy(db.get(addr(owner,board,receiptKey(1))).payload),writes=db.events.filter(x=>x==="task-update").length;
  c.localStorage.setItem=put;const n=reopenedOffline(c);n.navigator.onLine=true;
  const rpc=db.rpc;db.rpc=(fn,args)=>{if(fn==="akatsuki_ack")assert.deepEqual(checkpoint(n).payload,db.get().payload);return rpc.call(db,fn,args)};
  assert.equal(await n.consume(),1);assert.deepEqual(db.acks[0].p_reply,receipt.reply);
  assert.equal(db.events.filter(x=>x==="task-update").length,writes);assert.deepEqual(copy(reopenedOffline(n).entries[key]),db.get().payload);
});
test("R3B a lost task response and a lost receipt response recover the current task checkpoint exactly once",async()=>{
  for(const stage of ["task-update","receipt-insert"]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
    db.deliver(intent());db.fail(stage,"lost");assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);
    const accepted=copy(db.get()),writes=db.events.filter(x=>x==="task-update").length;
    const n=reopenedOffline(c);n.navigator.onLine=true;assert.equal(await n.consume(),1);
    assert.deepEqual(copy(reopenedOffline(n).entries[key]),accepted.payload);
    assert.equal(db.events.filter(x=>x==="task-update").length,writes);
  }
});
test("R3B original receipt replay observes a later deliberate reopen or deletion, never reapplies the completion",async()=>{
  for(const deletion of [false,true]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
    const first=await c.rmApply(intent(),"done");assert.equal(first.reply.status,"applied");
    const count=db.events.filter(x=>x==="task-update").length;
    if(deletion)db.rows.delete(id(addr()));else{
      const newer=copy(db.get().payload);newer.subtasks[0].done=false;newer.subtasks[0].u++;newer.notes="later remote edit";db.seed(addr(),newer,NOW);
    }
    assert.deepEqual(copy((await c.rmApply(intent(),"done")).reply),copy(first.reply));
    assert.equal(db.events.filter(x=>x==="task-update").length,count);
    const n=reopenedOffline(c);
    if(deletion){assert.equal(checkpoint(c).payload,null);assert.equal(n.entries[key],undefined);}
    else{assert.equal(n.entries[key].subtasks[0].done,false);assert.deepEqual(copy(n.entries[key]),db.get().payload);}
  }
});
test("R3B an already-completed observation also refreshes an older local checkpoint",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const p=copy(db.get().payload);p.subtasks[0].done=true;db.seed(addr(),p,NOW);
  db.deliver(intent());assert.equal(await c.consume(),1);assert.equal(db.acks[0].p_reply.status,"already");
  assert.deepEqual(copy(reopenedOffline(c).entries[key]),p);assert.equal(db.events.filter(x=>x==="task-update").length,1);
});
test("R3B nonmutating unknown and stale outcomes do not fabricate a checkpoint",async()=>{
  for(const status of ["unknown","stale"]){
    const {db}=fixture(),c=durableLocalContext(db),p=entry();
    if(status==="unknown")p.subtasks.shift();else p.subtasks[0].del=true;
    db.seed(addr(),p);db.deliver(intent());assert.equal(await c.consume(),1);
    assert.equal(db.acks[0].p_reply.status,status);assert.equal(c.storage.has(c.taskConfirmedKey()),false);
  }
});
test("R3B later pending ordinary intent keeps its exact payload and baseline through incoming receipt finalization",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const hold=db.hold("receipt-insert"),request=c.rmApply(intent(),"done");await hold.hit;
  const p=copy(c.entries[key]);p.notes="newer local typing";p.objective="retain this";
  // Fail the successor's actual queue persistence attempt, after the
  // earlier ordinary confirmation has already drained its queue.
  const put=c.localStorage.setItem;
  c.localStorage.setItem=(k,v)=>{if(k===c.obKey())throw Error("outbox quota");return put(k,v)};
  const op=c.enqueue(p),before=copy(op);assert.equal(c.storage.has(c.obKey()),false);
  hold.release();assert.equal((await request).reply.status,"applied");
  assert.equal(c.outbox[taskSlot],op);assert.deepEqual(copy(op),before);
  assert.equal(checkpoint(c).payload.subtasks[0].done,true);assert.deepEqual(checkpoint(c).after.entry,before);
  const n=reopenedOffline(c);assert.deepEqual(copy(n.outbox[taskSlot]),before);assert.equal(n.entries[key].notes,"newer local typing");
  n.navigator.onLine=true;await n.cloudPullEntries();await n.flushOutbox();assert.equal(db.get().payload.notes,"newer local typing");
  assert.equal(db.get().payload.objective,"retain this");assert.equal(db.get().payload.subtasks[0].done,true);
  assert.deepEqual(copy(reopenedOffline(n).entries[key]),db.get().payload);
});
test("R3B incoming confirmation preserves an ordinary failed-dequeue proof instead of replaying the old operation",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);c.saveCacheNow();c.enqueue({...entry(),notes:"first"});
  const remove=c.localStorage.removeItem;c.localStorage.removeItem=k=>{if(k===c.obKey())throw Error("dequeue interrupted");return remove(k)};
  await c.flushOutbox();assert(c.storage.has(c.obKey()));assert.equal(c.outbox[taskSlot],undefined);
  const proof=copy(checkpoint(c).before);db.deliver(intent());assert.equal(await c.consume(),1);
  assert.deepEqual(checkpoint(c).before,proof);assert.equal(checkpoint(c).after.entry,null);
  const n=reopenedOffline(c);assert.equal(n.outbox[taskSlot],undefined);assert.equal(n.entries[key].subtasks[0].done,true);
  const writes=db.events.filter(x=>x==="task-update").length;n.navigator.onLine=true;await n.flushOutbox();
  assert.equal(db.events.filter(x=>x==="task-update").length,writes);
});
test("R3B malformed or foreign checkpoint and unmatched durable intent remain unchanged and defer acknowledgment",async()=>{
  for(const problem of ["checkpoint","foreign","durable"]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
    if(problem==="checkpoint")c.storage.set(c.taskConfirmedKey(),"{broken");
    else if(problem==="foreign"){const bad=JSON.parse(c.storage.get(c.taskConfirmedKey()));bad.owner="B";c.storage.set(c.taskConfirmedKey(),JSON.stringify(bad));}
    else {const op=c.enqueue({...copy(c.entries[key]),notes:"unmatched durable"});assert(op);delete c.outbox[taskSlot];}
    const before=c.storage.get(c.taskConfirmedKey()),q=c.storage.get(c.obKey());db.deliver(intent());
    assert.equal(await c.consume(),0);assert.equal(db.acks.length,0);
    assert.equal(c.storage.get(c.taskConfirmedKey()),before);assert.equal(c.storage.get(c.obKey()),q);
  }
});
test("R3B delayed board read begun before an incoming confirmation cannot roll back the checkpoint",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const hold=db.hold("pull"),pull=c.cloudPullEntries();await hold.hit;
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  const accepted=copy(db.get().payload);hold.release();await pull;
  assert.deepEqual(copy(c.entries[key]),accepted);assert.deepEqual(copy(reopenedOffline(c).entries[key]),accepted);
});
test("R3B a point read overtaken by a newer ordinary confirmation defers rather than persisting its stale response",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const first=await c.rmApply(intent(),"done");assert.equal(first.reply.status,"applied");
  // Hold only the strict point read used by the receipt checkpoint, not
  // the preceding receipt lookup. The underlying fixture still executes it.
  const read=c.rmRead;let hit,release;const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);
  c.rmRead=async(...args)=>{const r=await read(...args);if(args[2]){hit();await wait;}return r};
  const replay=c.rmApply(intent(),"done");await started;
  const p=copy(c.entries[key]);p.notes="later ordinary confirmation";p.subtasks[0].done=false;p.subtasks[0].u++;
  c.enqueue(p);await c.flushOutbox();const accepted=copy(db.get().payload);release();
  assert((await replay).defer);assert.deepEqual(checkpoint(c).payload,accepted);
  c.rmRead=read;assert.deepEqual(copy((await c.rmApply(intent(),"done")).reply),copy(first.reply));
  assert.deepEqual(copy(reopenedOffline(c).entries[key]),accepted);
});
test("R3B delayed receipt confirmation across account or board switch never stores into the new scope",async()=>{
  for(const next of [{owner:"B",board},{owner,board:"other"}]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
    const ck=c.taskConfirmedKey(),before=c.storage.get(ck),hold=db.hold("receipt-insert"),request=c.rmApply(intent(),"done");await hold.hit;
    c.boardScope++;c.session={user:{id:next.owner},access_token:"token-"+next.owner};c.cloud={board:next.board};c.entries={[key]:{notes:"new scope"}};c.outbox={};
    hold.release();assert((await request).defer);assert.equal(c.storage.get(ck),before);
    assert.equal(c.storage.has(c.taskConfirmedKey()),false);assert.equal(c.entries[key].notes,"new scope");
  }
});
test("R3B receipt replay of a newer unsupported raw task preserves read-only data and pending local intent",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const first=await c.rmApply(intent(),"done");assert.equal(first.reply.status,"applied");
  const pending=c.enqueue({...copy(c.entries[key]),notes:"local pending"});
  const newer={...entry(),taskSchemaVersion:99,future:{keep:[1,2]},notes:"future schema"};db.seed(addr(),newer,NOW);
  assert.deepEqual(copy((await c.rmApply(intent(),"done")).reply),copy(first.reply));
  assert.deepEqual(copy(c.entries[key]),newer);assert.equal(c.outbox[taskSlot],pending);
  const n=reopenedOffline(c);assert.deepEqual(copy(n.entries[key]),newer);assert(n.taskWriteIssue(key));assert.deepEqual(copy(n.outbox[taskSlot]),copy(pending));
});
test("R3B malformed or failed authoritative point reads cannot retire a confirmed task or change the original receipt",async()=>{
  for(const mode of ["reject","malformed"]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
    const first=await c.rmApply(intent(),"done"),before=c.storage.get(c.taskConfirmedKey()),read=c.rmRead;
    c.rmRead=async(...args)=>{if(args[2])db.fail("read",mode);return read(...args)};
    assert((await c.rmApply(intent(),"done")).defer);assert.equal(c.storage.get(c.taskConfirmedKey()),before);
    assert.deepEqual(db.get(addr(owner,board,receiptKey(1))).payload.reply,copy(first.reply));
    c.rmRead=read;assert.deepEqual(copy((await c.rmApply(intent(),"done")).reply),copy(first.reply));
  }
});
test("R3B receipt confirmation waits for an in-flight ordinary writer, then preserves the later accepted state",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const first=await c.rmApply(intent(),"done"),p=copy(c.entries[key]);p.notes="later accepted";p.subtasks[0].done=false;p.subtasks[0].u++;
  c.enqueue(p);const hold=db.hold("task-update"),sending=c.flushOutbox();await hold.hit;
  assert((await c.rmApply(intent(),"done")).defer);hold.release();await sending;
  assert.deepEqual(copy((await c.rmApply(intent(),"done")).reply),copy(first.reply));
  assert.deepEqual(copy(reopenedOffline(c).entries[key]),db.get().payload);assert.equal(db.get().payload.subtasks[0].done,false);
});

/* R3C: validate all pages before the shipped refresh can alter confirmations,
   weekly records, task locks, board metadata or existing offline work. */
function seedLargeBoard(db,n=600){
  for(let i=0;i<n;i++)db.seed(addr(owner,board,"app:"+String(i).padStart(5,"0")),{notes:"filler "+i,subtasks:[]});
}
const pulls=db=>db.requests.filter(q=>q.range);
const sameBytes=c=>copy(Object.fromEntries(c.storage));
function pullState(c){
  return copy({entries:c.entries,meta:c.meta,targetOrder:c.targetOrder,locks:c.TASK_LOCKS,
    seen:c.SEEN,boardPulled:c.boardPulled,readApplied:c.entryReadApplied,queue:c.outbox,held:c.HELD});
}
function laterPage(db,fn){db.pageHook((q,r)=>q.range[0]>0?fn(q,r):r);}
function pausePage(db,offset=500){
  let hit,release;const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);
  db.pageHook(async(q,r)=>{if(q.range[0]===offset){hit();await wait;}return r;});return {started,release};
}
test("R3C a shorter server cap cannot retire an existing confirmed task beyond the first page",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  db.seed(addr(owner,board,"__board"),{meta:{wish:[],unrelated:{keep:true}},targetOrder:["goal"],u:1,b:"v188"});
  seedLargeBoard(db,600);db.pageLimit(500);
  const before=copy(db.get().payload),writes=db.events.length;
  assert.equal(await c.cloudPullEntries(),true);
  assert.equal(Object.keys(c.entries).length,601);assert.deepEqual(copy(c.entries[key]),before);
  assert.deepEqual(checkpoint(c).payload,before);assert.deepEqual(copy(reopenedOffline(c).entries[key]),before);
  assert.deepEqual(pulls(db).map(q=>q.range),[[0,499],[500,999]]);
  assert.equal(c.meta.unrelated.keep,true);assert.deepEqual(copy(c.targetOrder),["goal"]);
  assert.equal(db.events.length,writes);
});
test("R3C complete retrieval handles more than 1000 rows and smaller caps with exact PK order and pinned scope",async()=>{
  for(const cap of [500,137]){
    const {db}=fixture(),c=durableLocalContext(db);seedLargeBoard(db,1200);
    db.seed(addr("B",board,"app:foreign"),{notes:"other owner",subtasks:[]});
    db.seed(addr(owner,"other","app:foreign"),{notes:"other board",subtasks:[]});db.pageLimit(cap);
    assert.equal(await c.cloudPullEntries(),true);
    assert.equal(Object.keys(c.entries).length,1201);assert(!c.entries["app:foreign"]);
    assert.deepEqual(pulls(db).map(q=>q.range[0]),Array.from({length:Math.ceil(1201/cap)},(_,i)=>i*cap));
    for(const q of pulls(db)){
      assert.deepEqual(q.filters,{user_id:owner,board_id:board});assert.equal(q.header,"Bearer token-A");
      assert.equal(q.count,"exact");assert.deepEqual(q.order,["item_key",{ascending:true}]);assert.equal(q.range[1]-q.range[0],499);
    }
  }
});
test("R3C exact multiples and zero rows on a genuinely new board are valid complete results",async()=>{
  for(const count of [0,1000]){
    const {db}=fixture(),c=durableLocalContext(db);db.rows.clear();c.entries={};c.boardPulled=false;
    seedLargeBoard(db,count);db.pageLimit(250);
    assert.equal(await c.cloudPullEntries(),true);assert.equal(c.boardPulled,true);
    assert.equal(Object.keys(c.entries).length,count);
    assert.equal(pulls(db).length,count===0?1:4);
  }
});
test("R3C interrupted later page leaves all live state, durable checkpoint, cache and queue unchanged",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  c.enqueue({...copy(c.entries[key]),notes:"pending offline edit"});
  c.TASK_LOCKS={"app:old":"retained lock"};c.HELD.dk={wish:{v:[{id:"pending"}],base:[]}};c.saveHeld();
  seedLargeBoard(db,1100);const before=pullState(c),bytes=sameBytes(c),writes=db.events.length;
  laterPage(db,()=>({error:Error("interrupted"),data:null,count:null}));
  assert.equal(await c.cloudPullEntries(),false);assert.deepEqual(pullState(c),before);assert.deepEqual(sameBytes(c),bytes);
  assert.equal(db.events.length,writes);assert.match(c.OB_ERR,/refresh incomplete/i);
  db.pageHook(null);assert.equal(await c.cloudPullEntries(),true);
  assert.equal(c.entries[key].notes,"pending offline edit");assert.equal(checkpoint(c).payload.notes,"ordinary confirmation");
  assert.equal(c.outbox[taskSlot].row.payload.notes,"pending offline edit");
});
test("R3C malformed counts, nonprogress, overlong pages and duplicate identities never install a partial board",async()=>{
  const corruptions=[
    r=>({...r,count:null}),r=>({...r,count:"1101"}),r=>({...r,count:NaN}),r=>({...r,count:-1}),
    r=>({...r,count:r.count+1}),r=>({...r,data:null}),r=>({...r,data:[]}),
    r=>({...r,data:[...r.data,...r.data]}),
    r=>({...r,data:[{...r.data[0],item_key:"app:00000"},...r.data.slice(1)]})
  ];
  for(const corrupt of corruptions){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,1100);
    const before=pullState(c),bytes=sameBytes(c);laterPage(db,(q,r)=>corrupt(r));
    assert.equal(await c.cloudPullEntries(),false);assert.deepEqual(pullState(c),before);assert.deepEqual(sameBytes(c),bytes);
  }
});
test("R3C invalid payloads, row identities and mismatched scope fail before any checkpoint or lock mutation",async()=>{
  for(const patch of [{payload:null},{payload:[]},{item_key:""},{item_key:"__proto__"},{user_id:"B"},{board_id:"other"}]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
    const before=pullState(c),bytes=sameBytes(c);
    laterPage(db,(q,r)=>({...r,data:[{...r.data[0],...patch},...r.data.slice(1)]}));
    assert.equal(await c.cloudPullEntries(),false);assert.deepEqual(pullState(c),before);assert.deepEqual(sameBytes(c),bytes);
  }
});
test("R3C first cold refresh failure cannot establish board readiness or release pending task uploads",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);c.boardPulled=false;c.invPulled=false;c.entries={};c.enqueue(entry(),entry());
  seedLargeBoard(db,600);const before=pullState(c),bytes=sameBytes(c);
  laterPage(db,()=>({error:Error("offline")}));
  assert.equal(await c.cloudPullEntries(),false);assert.deepEqual(pullState(c),before);assert.deepEqual(sameBytes(c),bytes);
  const writes=db.events.length;await c.flushOutbox();assert.equal(db.events.length,writes);assert(c.outbox[taskSlot]);
});
test("R3C exact empty results on known or checkpoint-only boards remain held, not interpreted as deletions",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);c.invPulled=false;c.enqueue({...entry(),notes:"checkpoint only"});await c.flushOutbox();
  assert.equal(c.storage.has(c.cacheKey()),false);
  const n=reopenedOffline(c);n.navigator.onLine=true;db.rows.clear();
  let warnings=0;n.emptyWarn=()=>warnings++;const before=pullState(n),bytes=sameBytes(n);
  assert.equal(await n.cloudPullEntries(),false);assert.equal(warnings,1);
  assert.deepEqual(pullState(n),before);assert.deepEqual(sameBytes(n),bytes);
  assert.deepEqual(copy(n.entries[key]),checkpoint(c).payload);
});
test("R3C complete nonempty remote result can confirm a genuine deletion without resurrecting it",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
  db.rows.delete(id(addr()));db.pageLimit(100);
  assert.equal(await c.cloudPullEntries(),true);assert.equal(checkpoint(c).payload,null);
  assert.equal(c.entries[key],undefined);assert.equal(reopenedOffline(c).entries[key],undefined);
});
test("R3C newer unsupported object format remains raw and read-only even beyond a short page",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);
  const pending=c.enqueue({...copy(c.entries[key]),notes:"pending local intent"});
  const future={...entry(),taskSchemaVersion:99,future:{opaque:[{x:1}]},notes:"future raw"};
  db.seed(addr(),future,NOW);seedLargeBoard(db,600);db.pageLimit(137);
  assert.equal(await c.cloudPullEntries(),true);assert.deepEqual(copy(c.entries[key]),future);
  assert.deepEqual(checkpoint(c).payload,future);assert.equal(c.outbox[taskSlot],pending);
  const n=reopenedOffline(c);assert.deepEqual(copy(n.entries[key]),future);assert(n.taskWriteIssue(key));
  assert.deepEqual(copy(n.outbox[taskSlot]),copy(pending));
});
test("R3C an ordinary confirmation during a later page invalidates the entire older board read",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
  const hold=pausePage(db),pending=c.cloudPullEntries();await hold.started;
  c.enqueue({...copy(c.entries[key]),notes:"accepted while reading"});await c.flushOutbox();
  const accepted=copy(db.get().payload),bytes=sameBytes(c);hold.release();assert.equal(await pending,false);
  assert.deepEqual(copy(c.entries[key]),accepted);assert.deepEqual(sameBytes(c),bytes);assert.deepEqual(checkpoint(c).payload,accepted);
});
test("R3C an incoming Roadmap confirmation during a later page fences the older refresh",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
  const hold=pausePage(db),pending=c.cloudPullEntries();await hold.started;
  assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  const accepted=copy(db.get().payload),bytes=sameBytes(c);hold.release();assert.equal(await pending,false);
  assert.deepEqual(copy(c.entries[key]),accepted);assert.deepEqual(sameBytes(c),bytes);
  assert.deepEqual(copy(reopenedOffline(c).entries[key]),accepted);
});
test("R3C account, board or client switch on a later page cannot apply or persist the old scope",async()=>{
  for(const change of ["owner","board","client"]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
    const hold=pausePage(db),pull=c.cloudPullEntries();await hold.started;const bytes=sameBytes(c);
    if(change==="owner")c.session={user:{id:"B"},access_token:"token-B"};
    else if(change==="board")c.cloud={board:"other"};
    else c.sb=database();
    c.entries={[key]:{notes:"new scope"}};c.outbox={};c.TASK_LOCKS={};
    hold.release();assert.equal(await pull,false);assert.equal(c.entries[key].notes,"new scope");
    assert.deepEqual(sameBytes(c),bytes);assert.equal(pulls(db).length,2);
  }
});
test("R3C an older multi-page read cannot apply after a newer complete read, but a failed newer read need not discard a valid older one",async()=>{
  for(const newerSucceeds of [true,false]){
    const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);seedLargeBoard(db,600);
    const hold=pausePage(db),old=c.cloudPullEntries();await hold.started;
    if(newerSucceeds){const p=copy(db.get().payload);p.notes="newer complete read";db.seed(addr(),p,NOW);db.pageHook(null);}
    else db.pageHook(()=>({error:Error("offline")}));
    const newer=await c.cloudPullEntries();assert.equal(newer,newerSucceeds);
    hold.release();assert.equal(await old,!newerSucceeds);
    assert.equal(c.entries[key].notes,newerSucceeds?"newer complete read":"ordinary confirmation");
  }
});
test("R3C journal rows count toward completeness but never become editable tasks or cached board entries",async()=>{
  const {db}=fixture(),c=durableLocalContext(db);await ordinaryCheckpoint(c);assert.equal((await c.rmApply(intent(),"done")).reply.status,"applied");
  seedLargeBoard(db,600);db.pageLimit(137);
  const expected=copy(db.get().payload),journal=copy(db.get(addr(owner,board,receiptKey(1))));
  assert.equal(await c.cloudPullEntries(),true);c.saveCacheNow();
  assert.equal(Object.keys(c.entries).length,601);assert(!Object.keys(c.entries).some(k=>k.startsWith("__rm_request:")));
  assert(!Object.keys(JSON.parse(c.storage.get(c.cacheKey())).entries).some(k=>k.startsWith("__rm_request:")));
  assert.deepEqual(checkpoint(c).payload,expected);assert.deepEqual(db.get(addr(owner,board,receiptKey(1))),journal);
});
