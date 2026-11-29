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
  let fault=null,hold=null,pending=[];
  const db={rows,requests,acks,defers,events,
    seed(a,payload,updated_at=OLD){rows.set(id(a),{...a,payload:copy(payload),updated_at});},
    get(a=addr()){return rows.get(id(a));},
    fail(stage,mode){fault={stage,mode};},
    hold(stage){let seen,release;const hit=new Promise(r=>seen=r),wait=new Promise(r=>release=r);hold={stage,seen,wait};return {hit,release};},
    deliver(r){pending=[r];},
    from(table){assert.equal(table,"weekly_focus_entries");
      const q={method:"read",filters:{},header:""};
      const b={select(){return b;},match(x){Object.assign(q.filters,x);return b;},eq(k,v){q.filters[k]=v;return b;},maybeSingle(){return b;},
        setHeader(k,v){assert.equal(k,"Authorization");q.header=v;return b;},
        update(p){q.method="update";q.payload=copy(p);return b;},
        upsert(row,options){q.method="insert";q.row=copy(row);q.options=options;return b;},
        then(resolve,reject){return Promise.resolve().then(async()=>{
          const a=q.row||q.filters;
          assert.equal(q.header,"Bearer token-"+a.user_id);
          const stage=q.method==="update"?"task-update":q.method==="insert"?(a.item_key.endsWith(":intent")?"intent-insert":"receipt-insert"):"read";
          const snapshot=copy(q);requests.push(snapshot);
          const f=fault&&fault.stage===stage?fault:null;if(f)fault=null;
          if(f&&f.mode==="reject")return {error:{message:"denied"},data:null};
          if(f&&f.mode==="zero")return {error:null,data:null};
          const k=id(a),old=rows.get(k);
          let result={error:null,data:null};
          if(q.method==="read")result.data=old?copy(old):null;
          if(q.method==="insert"){
            assert.equal(q.options.ignoreDuplicates,true);assert.equal(q.options.onConflict,"user_id,board_id,item_key");
            if(!old){rows.set(k,copy(q.row));events.push(stage);}
          }
          if(q.method==="update"&&old&&old.updated_at===q.filters.updated_at&&canon(old.payload)===canon(JSON.parse(q.filters.payload))){
            const next={...old,...q.payload};rows.set(k,next);events.push(stage);result.data=copy(next);
          }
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
  const c={TaskData:opts.allowNested?{...TaskData,writeIssue:()=>""}:TaskData,TaskEngine,
    crypto:webcrypto,TextEncoder,session:{user:{id:owner},access_token:"token-A"},sb:db,
    boardScope:0,cloud:{board},entries:{[key]:entry()},outbox:{},STALE:false,previewSync:null,
    signedIn:()=>!!c.session,akNotReady:()=>"",rmItemKey:k=>typeof k==="string"&&k.startsWith("app:"),
    taskWriteIssue:k=>c.TaskData.writeIssue(c.entries[k]),normSubs:TaskData.normalize,nowISO:()=>NOW,
    saveCache(){},akRender(){},rmSoon(){},akLog(){},console,localStorage:{getItem:()=>null,setItem(){}},
    navigator:{onLine:true},window:{addEventListener(){}},document:{addEventListener(){}}};
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf("  var RM_JOURNAL ="),source.indexOf("  function pendingCount(")),c);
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
