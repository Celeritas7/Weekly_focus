const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const hubSource=fs.readFileSync("js/akatsuki-client.js","utf8"),appSource=fs.readFileSync("js/weekly-focus-app.js","utf8");
const TaskData=require("../js/wf-task-data.js");
const copy=x=>JSON.parse(JSON.stringify(x));
const key=(prefix,owner,board)=>prefix+":scope:"+JSON.stringify([owner,board]);
const publish=(id,board="same")=>({to:"cost",kind:"purchase_request",addr:{board_id:board,sub_id:id},key:"wf:"+id,payload:{id,items:[{name:id}]}});
function fixture(storage=new Map()){
  const calls=[],events={},ctx={owner:"A",board:"same",generation:0,token:"token-A"};let hold=null,fail=null;
  const c={window:{addEventListener(k,fn){events[k]=fn},removeEventListener(){}},document:{addEventListener(){},removeEventListener(){}},
    navigator:{onLine:true},console:{warn(){},info(){}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},
    setInterval(){return 1},clearInterval(){},clearTimeout(){},setTimeout(){return 1}};
  vm.createContext(c);vm.runInContext(hubSource,c);
  let active={...ctx};
  const db={rpc(fn,args){let token;const req={setHeader(k,v){assert.equal(k,"Authorization");token=v;return req},then(ok,bad){return Promise.resolve().then(async()=>{
    calls.push({fn,args:copy(args),token});if(hold){const h=hold;hold=null;h.hit();await h.wait;}
    if(fail){const e=fail;fail=null;return {error:e}}
    return {data:[{seq:1,status:"pending"}],error:null};
  }).then(ok,bad)}};return req}};
  const make=()=>{const origin={...active};return c.window.Akatsuki(db,"wf",{outboundContext:()=>active&&active.generation===origin.generation?{...active}:null,outboundCurrent:x=>!!active&&x.owner===active.owner&&x.board===active.board&&x.generation===active.generation})};
  return {c,db,storage,calls,make,switch(owner,board="same"){active={owner,board,token:"token-"+owner,generation:active.generation+1}},context:()=>({...active}),hold(){let hit,release;const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);hold={hit,wait};return {started,release}},fail(e){fail=e}};
}
test("unassigned legacy publishes stay byte-identical and never flush under a new account",async()=>{
  const raw=JSON.stringify([{kind:"purchase_request",payload:{id:"A private"}},{kind:"request.created"}]);
  const f=fixture(new Map([["akatsuki_outbox_wf",raw]]));f.switch("B");
  assert.equal(await f.make().flush(),0);assert.deepEqual(f.calls,[]);assert.equal(f.storage.get("akatsuki_outbox_wf"),raw);
  const unscoped=f.c.window.Akatsuki(f.db,"wf");assert.equal(await unscoped.flush(),0);await assert.rejects(unscoped.publish(publish("no owner")),/account or board/);
});
test("owned offline requests replay only for their originating account and board",async()=>{
  const f=fixture();let hub=f.make();f.c.navigator.onLine=false;
  assert.equal((await hub.publish(publish("A wish"))).status,"queued");
  const ak=key("akatsuki_outbox_wf","A","same"),original=f.storage.get(ak);
  assert.equal(JSON.parse(original)[0].owner,"A");f.c.navigator.onLine=true;
  f.switch("B");assert.equal(await f.make().flush(),0);
  f.switch("A","different");assert.equal(await f.make().flush(),0);
  assert.equal(f.storage.get(ak),original);assert.deepEqual(f.calls,[]);
  f.switch("A");assert.equal(await f.make().flush(),1);
  assert.equal(f.calls[0].token,"Bearer token-A");assert.equal(f.calls[0].args.p.payload.id,"A wish");assert.deepEqual(JSON.parse(f.storage.get(ak)),[]);
});
test("an in-flight publish pins the original credential and cannot drain or alter the next account queue",async()=>{
  const f=fixture(),hub=f.make(),gate=f.hold();const send=hub.publish(publish("A"));
  await gate.started;f.switch("B");f.c.navigator.onLine=false;await f.make().publish(publish("B"));f.c.navigator.onLine=true;
  const b=key("akatsuki_outbox_wf","B","same"),before=f.storage.get(b);
  gate.release();await assert.rejects(send,/account or board/);
  assert.equal(f.calls[0].token,"Bearer token-A");assert.equal(f.storage.get(b),before);
  assert.equal(JSON.parse(f.storage.get(key("akatsuki_outbox_wf","A","same")))[0].p.payload.id,"A");
  assert.equal(await hub.flush(),0);
});
test("flush is loss-safe when another request is enqueued during the original send",async()=>{
  const f=fixture(),hub=f.make();f.c.navigator.onLine=false;await hub.publish(publish("first"));f.c.navigator.onLine=true;
  const gate=f.hold(),flush=hub.flush();await gate.started;f.c.navigator.onLine=false;await hub.publish(publish("second"));gate.release();await flush;
  const rows=JSON.parse(f.storage.get(key("akatsuki_outbox_wf","A","same")));assert.deepEqual(rows.map(x=>x.p.payload.id),["second"]);
});
test("wrong-board addresses and mismatched queue envelopes cannot be published",async()=>{
  const f=fixture(),hub=f.make();await assert.rejects(hub.publish(publish("wrong","other")),/account or board/);
  const k=key("akatsuki_outbox_wf","A","same"),raw=JSON.stringify([{owner:"B",board:"same",p:{idempotency_key:"wrong",src_addr:{board_id:"same"}}}]);
  f.storage.set(k,raw);assert.equal(await hub.flush(),0);assert.equal(f.storage.get(k),raw);assert.deepEqual(f.calls,[]);
});
test("refused replay preserves the owned request instead of silently dropping it",async()=>{
  const f=fixture(),hub=f.make();f.c.navigator.onLine=false;await hub.publish(publish("keep"));f.c.navigator.onLine=true;
  f.fail({code:"42501",message:"permission denied"});assert.equal(await hub.flush(),0);
  assert.equal(JSON.parse(f.storage.get(key("akatsuki_outbox_wf","A","same"))).length,1);
});
function appFixture(storage=new Map()){
  const requests=[],wishes=[];const c={console:{info(){},warn(){}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},
    navigator:{onLine:true},session:{user:{id:"A"},access_token:"token-A"},cloud:{board:"same"},boardScope:0,STALE:false,document:{visibilityState:"visible"},
    sb:{from(){const q={select:()=>q,eq:()=>q,order:()=>q,range:()=>q,setHeader:()=>q,then(ok,bad){ // v223: the paged board read
      const data=Object.keys(c.entries).sort().map(k=>({item_key:k,payload:copy(c.entries[k]),updated_at:"t"}));return Promise.resolve({data,count:data.length,error:null}).then(ok,bad);}};return q;}},
    entries:{},outbox:{},window:{},meta:{wish:wishes},entryReadApplied:0,entryReadStarted:0,previewSync:null,TaskData,deep:copy,
    signedIn:()=>!!c.session,offlineKnown:()=>false,storedUid:()=>null,akNotReady:()=>"",
    akHub:{async publish(p){
      const ctx=c.rmScope(),message={from_app:"wf",to_app:p.to,kind:p.kind,src_addr:p.addr,src_clock:String(p.clock),payload:p.payload};
      if(p.to==="rm") {const ready=await c.rmValidatePublication(ctx,message);if(!ready || !ready())return {status:"queued"};}
      requests.push(copy(p));const result={status:"pending",seq:1};
      if(p.to==="rm")c.rmAcceptPublication(ctx,message,result);return result;
    },async reply(...args){requests.push(copy(args));return 1}},
    AK_KEY:"app:cost-requests",AK_REPLY_BOX:"wf_ak_reply_outbox",AK_PR_CUR:"wf_ak_pr_cursor",AK_PR_LOG:"wf_ak_pr_replies_v1",AK_FROM:"cost",AK_KIND:"request.created",AK_PR:"purchase_request",
    akReplyBusy:null,akPollBusy:null,akPushBusy:new Set(),akLog(){},toast(){},saveWish(){},akRender(){},akWish:id=>wishes.find(x=>x.id===id),wishArr:()=>wishes,
    normSubs:x=>x||[],taskWriteIssue:()=>"",patch(){},renderCols(){},renderPulse(){},renderFive(){},setTimeout(){},clearTimeout(){},nowISO:()=>new Date().toISOString(),
    taskObject:x=>!!x&&typeof x==="object"&&!Array.isArray(x),rmSame:(a,b)=>TaskData.canonical(a)===TaskData.canonical(b),
    taskFencePulls(){c.entryReadApplied=++c.entryReadStarted;},
    rmPending:k=>!!(c.outbox["entry:"+k]||c.outbox["del:"+k]),taskReadStoredQueue:()=>({}),
    rmQuery:(ctx,q)=>q,async rmRead(ctx,k){return c.entries[k]?{payload:copy(c.entries[k])}:null;}};
  vm.createContext(c);const part=(a,b)=>appSource.slice(appSource.indexOf(a),appSource.indexOf(b,appSource.indexOf(a)+a.length));
  for(const [a,b] of [["  function akLocalScope()","  /* ---- OUT:"],["  function akReqId(w)","  function akEdit(w)"],["  function akPurchaseSeq(","  /* ---- badges"],["  var RM_SKIP =","  /* C6:"],["  var boardRows=","  async function cloudPullInventory("],["  function rmScope()","  function rmDefer("]])vm.runInContext(part(a,b),c);
  return {c,storage,requests,wishes,switch(owner,board="same"){c.boardScope++;c.session={user:{id:owner},access_token:"token-"+owner};c.cloud.board=board;c.rmBusy=false;c.akReplyBusy=null;c.akPollBusy=null;}};
}
test("Roadmap legacy seen history is never used to invent another owner's deletions",async()=>{
  const old=JSON.stringify({"same|app:private|leaf":{k:"app:private",h:"old",p:{id:"leaf",title:"A private",del:false}}});
  const f=appFixture(new Map([["wf_rm_task_seen_v3",old]]));f.switch("B");await f.c.rmSync();assert.deepEqual(f.requests,[]);
  assert.equal(f.storage.get("wf_rm_task_seen_v3"),old);
  f.c.entries={"app:shared":{subtasks:[{id:"leaf",t:"B live",u:1}]}};
  await f.c.rmSync();assert.equal(f.requests.length,1);assert.equal(f.requests[0].payload.title,"B live");
  assert.equal(Object.keys(JSON.parse(f.storage.get(key("wf_rm_task_seen_v3","B","same")))).length,1);
  f.switch("A");f.c.entries={};await f.c.rmSync();assert.equal(f.requests.length,1);
  f.switch("B");await f.c.rmSync();assert.equal(f.requests[1].payload.del,true);
});
test("late Roadmap publish cannot mark another owner's history or continue old jobs",async()=>{
  const f=appFixture();f.c.entries={"app:shared":{subtasks:[{id:"one",t:"A",u:1},{id:"two",t:"A2",u:2}]}};
  let release,started;const gate=new Promise(r=>release=r),sent=new Promise(r=>started=r);
  f.c.akHub.publish=p=>{f.requests.push(copy(p));started();return gate};
  const run=f.c.rmSync();await sent;f.switch("B");release({status:"pending",seq:1});await run;
  assert.equal(f.requests.length,1);assert.equal(f.storage.has(key("wf_rm_task_seen_v3","B","same")),false);
});
test("legacy reply queue is retained; new offline reply is written to the originating scope and replayed there",async()=>{
  const f=appFixture(new Map([["wf_ak_reply_outbox",'[{"id":"legacy private"}]']]));
  f.c.navigator.onLine=false;f.c.akReplyIn({ak:{dir:"in",id:"a",addr:{id:"a"}}},"done");
  const k=key("wf_ak_reply_outbox","A","same"),raw=f.storage.get(k);assert.equal(JSON.parse(raw)[0].owner,"A");
  f.c.navigator.onLine=true;f.switch("B");await f.c.akFlushReplies();assert.deepEqual(f.requests,[]);
  f.switch("A");await f.c.akFlushReplies();assert.equal(f.requests.length,1);assert.deepEqual(JSON.parse(f.storage.get(k)),[]);
  assert.equal(f.storage.get("wf_ak_reply_outbox"),'[{"id":"legacy private"}]');
});
test("late reply and purchase acknowledgments cannot save into a different account",async()=>{
  const f=appFixture();let release;const gate=new Promise(r=>release=r);let saves=0;f.c.saveWish=()=>saves++;
  f.c.akHub.publish=()=>gate;
  const w={id:"wish",t:"A",ak:{dir:"out",on:true,pub:false}};f.wishes.push(w);
  const run=f.c.akPush(w,true);assert.equal(saves,1);f.switch("B");release({status:"pending",seq:1});await run;
  assert.equal(saves,1);assert.equal(w.ak.pub,false);
});
test("purchase reply cursor and matched wish board are scoped; a late reply poll is ignored",async()=>{
  const f=appFixture(new Map([["wf_ak_pr_cursor","999"]]));let seen;
  f.c.akHub.replies=async(k,since)=>{seen=since;return [{reply_seq:3,src_addr:{board_id:"other",sub_id:"wish"},reply:{status:"logged"}},{reply_seq:4,src_addr:{board_id:"same",sub_id:"wish"},reply:{status:"approved"}}]};
  const w={id:"wish",ak:{dir:"out",on:true,pub:true}};f.wishes.push(w);await f.c.akPollReplies();
  assert.equal(seen,0);assert.equal(w.done,undefined);assert.equal(w.ak.st,"approved");
  assert.equal(f.storage.get(key("wf_ak_pr_cursor","A","same")),"4");assert.equal(f.storage.get("wf_ak_pr_cursor"),"999");
  let release;f.c.akHub.replies=()=>new Promise(r=>release=r);const poll=f.c.akPollReplies();f.switch("B");release([{reply_seq:8,src_addr:{board_id:"same",sub_id:"wish"},reply:{status:"logged"}}]);await poll;
  assert.equal(w.done,undefined);assert.equal(f.storage.has(key("wf_ak_pr_cursor","B","same")),false);
});
