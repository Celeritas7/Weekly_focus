/* R2C: execute the shipped Roadmap publisher and scoped Akatsuki transport
   against separate synthetic authoritative rows. No production services. */
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {webcrypto}=require("node:crypto");
const TaskData=require("../js/wf-task-data.js"),TaskEngine=require("../js/wf-task-engine.js");
const source=fs.readFileSync("js/weekly-focus-app.js","utf8"),hubSource=fs.readFileSync("js/akatsuki-client.js","utf8");
const copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const owner="A",board="fixture",item="app:fixture";
const scopeKey=(prefix,o=owner,b=board)=>prefix+":scope:"+JSON.stringify([o,b]);
const rowKey=(o,b,k)=>JSON.stringify([o,b,k]);
const initial=()=>({notes:"keep notes",subtasks:[{id:"leaf",t:"Confirmed title",done:false,u:10,extension:{keep:true}}]});
function fixture(storage=new Map()){
  let now=1795910400000,seq=0,stamp=0,hold=null,fault=null;
  const rows=new Map(),reads=[],calls=[],accepted=[],receipts=new Map(),delivered=new Map(),events={};
  class Clock extends Date {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const db={
    seed(k,p,o=owner,b=board){rows.set(rowKey(o,b,k),{user_id:o,board_id:b,item_key:k,payload:copy(p),updated_at:new Date(now+(++stamp)).toISOString()});}, // every real write stamps a new time
    remove(k=item,o=owner,b=board){rows.delete(rowKey(o,b,k));},
    get(k=item,o=owner,b=board){return rows.get(rowKey(o,b,k));},
    fail(stage,mode,value){fault={stage,mode,value};},
    hold(stage,point="before"){let hit,release;const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);hold={stage,point,hit,wait};return {started,release};},
    from(table){assert.equal(table,"weekly_focus_entries");const q={filters:{},token:null};
      const b={select(columns,o){q.columns=columns;q.count=o&&o.count;return b;},order(k){assert.equal(k,"item_key");return b;},range(a,z){q.range=[a,z];return b;},match(p){Object.assign(q.filters,p);return b;},eq(k,v){q.filters[k]=v;return b;},maybeSingle(){return b;},
        setHeader(k,v){assert.equal(k,"Authorization");q.token=v;return b;},
        then(resolve,reject){return Promise.resolve().then(async()=>{
          assert.equal(q.token,"Bearer token-"+q.filters.user_id);reads.push(copy(q));
          const row=rows.get(rowKey(q.filters.user_id,q.filters.board_id,q.filters.item_key));
          let result={data:row?copy(row):null,error:null};
          if(q.range){ // v223: the paged board read used for planning
            assert.equal(q.count,"exact");const columns=q.columns.split(",");
            const all=[...rows.values()].filter(r=>r.user_id===q.filters.user_id&&r.board_id===q.filters.board_id).sort((a,z)=>a.item_key<z.item_key?-1:1);
            result={data:all.slice(q.range[0],q.range[1]+1).map(r=>copy(Object.fromEntries(columns.map(k=>[k,r[k]])))),count:all.length,error:null};
            if(f.page)result=f.page(result,q)||result;
          }
          if(hold?.stage==="read"){const h=hold;hold=null;h.hit();await h.wait;}
          if(fault?.stage==="read"){const f=fault;fault=null;if(f.mode==="lost")throw Error("read response lost");return {data:null,error:{message:"read unavailable"}};}
          return result;
        }).then(resolve,reject);}
      };return b;
    },
    rpc(fn,args){assert(["akatsuki_publish","akatsuki_consume"].includes(fn));let token;
      const b={setHeader(k,v){assert.equal(k,"Authorization");token=v;return b;},
        then(resolve,reject){return Promise.resolve().then(async()=>{
          assert.match(token,/^Bearer token-[AB]$/);
          if(fn==="akatsuki_consume")return {data:[],error:null};
          const call={fn,p:copy(args.p),token};calls.push(call);
          const gate=hold?.stage==="publish"?hold:null;if(gate)hold=null;
          if(gate?.point==="before"){gate.hit();await gate.wait;}
          const f=fault?.stage==="publish"?fault:null;if(f)fault=null;
          if(f?.mode==="reject")return {data:null,error:f.value||{code:"503",message:"temporary publish failure"}};
          if(f?.mode==="result")return {data:copy(f.value),error:null};
          const id=token+":"+args.p.idempotency_key;
          if(!receipts.has(id)){
            const reply={seq:++seq,status:"pending"};receipts.set(id,reply);accepted.push(call);
            delivered.set(token+":"+TaskData.canonical(args.p.src_addr),copy(args.p.payload));
          }
          if(gate?.point==="after"){gate.hit();await gate.wait;}
          if(f?.mode==="lost")throw Error("publish response lost");
          return {data:[copy(receipts.get(id))],error:null};
        }).then(resolve,reject);}
      };return b;
    }
  };
  const c={TaskData,TaskEngine,crypto:webcrypto,TextEncoder,Date:Clock,
    window:{addEventListener(k,fn){(events[k]||=(new Set())).add(fn);},removeEventListener(k,fn){events[k]?.delete(fn);}},document:{visibilityState:"visible",addEventListener(){},removeEventListener(){}},
    navigator:{onLine:true},console:{info(){},warn(){}},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    session:{user:{id:owner},access_token:"token-A"},cloud:{board},boardScope:0,sb:db,
    STALE:false,previewSync:null,entries:{[item]:initial()},outbox:{},TASK_LOCKS:{},entryReadApplied:0,entryReadStarted:0,
    TL_ITEM:"__timeline",IB_ITEM:"__inbox",boardPulled:true,
    AK_KEY:"app:cost-requests",normSubs:TaskData.normalize,deep:copy,
    signedIn:()=>!!c.session,akNotReady:()=>"",saveCache(){},akRender(){},akLog(){},
    renderCols(){},renderPulse(){},renderFive(){},nowISO:()=>new Clock().toISOString(),
    taskWriteIssue:(k,p)=>TaskData.writeIssue(c.entries[k])||TaskData.writeIssue(p),
    patch(k,p){const old=copy(c.entries[k]);c.entries[k]={...c.entries[k],...copy(p)};
      c.outbox["entry:"+k]={table:"weekly_focus_entries",taskAuto:true,taskBase:old,taskOwner:c.session.user.id,row:{board_id:c.cloud.board,item_key:k,payload:copy(c.entries[k])}};c.saveOutbox();return true;}
  };
  vm.createContext(c);
  vm.runInContext(source.match(/^  function akStorageKey\(.*$/m)[0],c);
  vm.runInContext(source.slice(source.indexOf("  var RM_SKIP ="),source.indexOf("  /* C6:")),c);
  vm.runInContext(source.slice(source.indexOf("  var boardRows="),source.indexOf("  async function cloudPullInventory(")),c);
  vm.runInContext(source.slice(source.indexOf("  var RM_JOURNAL ="),source.indexOf("  function pendingCount(")),c);
  vm.runInContext(source.slice(source.indexOf("  var OB_ERR ="),source.indexOf("  var HELD =")),c);
  vm.runInContext(hubSource,c);
  const makeHub=(overrides={})=>{
    const origin=c.rmScope();
    return c.window.Akatsuki(db,"wf",{outboundContext:()=>c.rmCurrent(origin)?c.rmScope():null,outboundCurrent:c.rmCurrent,
      outboundValidate:(ctx,p)=>typeof c.rmValidatePublication==="function"?c.rmValidatePublication(ctx,p):true,
      outboundAccepted:(ctx,p,r)=>typeof c.rmAcceptPublication==="function"?c.rmAcceptPublication(ctx,p,r):true,...overrides});
  };
  c.akHub=makeHub();db.seed(item,initial());
  const f={c,db,storage,reads,calls,accepted,delivered,makeHub,events,advance(ms=1000){now+=ms;},
    seenRaw(){return JSON.parse(storage.get(scopeKey(c.RM_SEEN,c.session.user.id,c.cloud.board))||"{}");},
    seen(){return Object.fromEntries(Object.entries(this.seenRaw()).filter(([,r])=>r&&r.p&&typeof r.h==="string"));},
    transport(){return JSON.parse(storage.get(scopeKey("akatsuki_outbox_wf",c.session.user.id,c.cloud.board))||"[]");},
    publication(p=initial().subtasks[0],k=item){const payload=c.rmPayload(TaskData.normalize([p])[0]);return {to:"rm",kind:"task.upsert",addr:{board_id:c.cloud.board,item_key:k,sub_id:payload.id},clock:payload.u,payload};},
    pending(payload,method="entry",k=item){const previous=copy(c.entries[k]);
      if(method==="del"){delete c.entries[k];c.outbox["del:"+k]={method:"delete",table:"weekly_focus_entries",taskBase:previous,match:{board_id:c.cloud.board,item_key:k}};}
      else {c.entries[k]=copy(payload);c.outbox["entry:"+k]={table:"weekly_focus_entries",taskBase:previous,row:{board_id:c.cloud.board,item_key:k,payload:copy(payload)}};}
      c.saveOutbox();
    },
    switch(o,b=board){c.boardScope++;c.session={user:{id:o},access_token:"token-"+o};c.cloud={board:b};c.entries={};c.outbox={};c.rmBusy=false;c.akHub=makeHub();}
  };return f;
}

test("R2C pending local edits and conflicts cannot publish an authoritative task change",async()=>{
  const f=fixture(),p=initial();p.subtasks[0].t="Unconfirmed local title";p.subtasks[0].u=20;
  f.pending(p);await f.c.rmSync();
  assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});
});

test("R2C pending item deletion cannot publish a Roadmap tombstone",async()=>{
  const f=fixture();await f.c.rmSync();const seen=copy(f.seen()),count=f.calls.length;
  f.pending(null,"del");await f.c.rmSync();
  assert.equal(f.calls.length,count);assert.deepEqual(f.seen(),seen);assert(f.db.get());
});

test("R2C automatic blank cleanup is not published before its task write is confirmed",async()=>{
  const f=fixture();await f.c.rmSync();const count=f.calls.length;
  const blank={subtasks:[{id:"leaf",t:"",u:20}]};f.db.seed(item,blank);f.c.entries[item]=copy(blank);
  await f.c.rmSync();
  assert.equal(f.calls.length,count);assert(f.c.outbox["entry:"+item]);assert(!f.db.get().payload.subtasks[0].del);
});

test("R2C scoped transport retries revalidate an older publication against confirmed cloud content",async()=>{
  const f=fixture();f.c.navigator.onLine=false;await f.c.akHub.publish(f.publication());f.c.navigator.onLine=true;
  const newer=initial();newer.subtasks[0].t="New cloud title";newer.subtasks[0].u=30;f.db.seed(item,newer);
  await f.c.akHub.flush();assert.equal(f.calls.length,0);
  f.c.entries[item]=copy(newer);await f.c.rmSync();await f.c.akHub.flush();
  assert.equal(f.calls.length,1);assert.equal(f.accepted[0].p.payload.title,"New cloud title");
});

test("R2C publications for one task cannot arrive in reversed content order",async()=>{
  const f=fixture(),gate=f.db.hold("publish"),first=f.c.akHub.publish(f.publication());await gate.started;
  const newer=initial();newer.subtasks[0].t="Newer confirmed title";newer.subtasks[0].u=30;f.db.seed(item,newer);f.c.entries[item]=copy(newer);
  const second=f.c.akHub.publish(f.publication(newer.subtasks[0]));
  await new Promise(resolve=>setImmediate(resolve));
  const beforeRelease=f.calls.length;gate.release();await Promise.all([first,second]);await f.c.akHub.flush();
  assert.equal(beforeRelease,1,"the second payload must wait until the first task send finishes");
  assert.equal(f.accepted.at(-1).p.payload.title,"Newer confirmed title");
});

test("R2C deletion retries retain one payload and idempotency identity after a lost reply",async()=>{
  const f=fixture();await f.c.rmSync();f.db.remove();f.c.entries={};
  f.db.fail("publish","lost");await f.c.rmSync();f.advance();await f.c.rmSync();await f.c.akHub.flush();
  const deletions=f.calls.filter(x=>x.p.payload.del);
  assert(deletions.length>=2);assert.equal(new Set(deletions.map(x=>x.p.idempotency_key)).size,1);
  assert.equal(new Set(deletions.map(x=>TaskData.canonical(x.p.payload))).size,1);
  assert.equal(f.accepted.filter(x=>x.p.payload.del).length,1);
});

test("R2C missing, malformed and queued transport results never mark a task seen",async()=>{
  for(const result of [null,{},[{status:"pending"}],[{status:"queued",seq:99}]]){
    const f=fixture();f.db.fail("publish","result",result);await f.c.rmSync();
    assert.deepEqual(f.seen(),{});assert.equal(f.transport().length,1);
  }
});

test("R2C task addresses containing separators retain independent publication history",async()=>{
  const f=fixture();f.db.remove();f.c.entries={};
  for(const [k,id] of [["app:a|b","c"],["app:a","b|c"]]){
    const p={subtasks:[{id,t:k,u:10}]};f.db.seed(k,p);f.c.entries[k]=copy(p);
  }
  await f.c.rmSync();assert.equal(f.calls.length,2);assert.equal(Object.keys(f.seen()).length,2);
  await f.c.rmSync();assert.equal(f.calls.length,2);
});

test("R2C publication reads confirmed content instead of an unqueued local cache snapshot",async()=>{
  const f=fixture(),remote=initial();remote.subtasks[0].t="Authoritative title";remote.subtasks[0].done=true;remote.subtasks[0].u=40;
  f.db.seed(item,remote);await f.c.rmSync();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.payload.title,"Authoritative title");
  assert.equal(f.calls[0].p.payload.done,true);assert.equal(f.c.entries[item].subtasks[0].t,"Confirmed title");
  assert(f.reads.length>0);
});

test("R2C local disappearance cannot invent a deletion while the source row still exists",async()=>{
  const f=fixture();await f.c.rmSync();const before=f.calls.length;
  f.c.entries={};await f.c.rmSync();assert.equal(f.calls.length,before);
  const newer=initial();newer.subtasks[0].t="Remote edit while hidden locally";newer.subtasks[0].u=50;f.db.seed(item,newer);
  await f.c.rmSync();assert.equal(f.calls.length,before+1);assert.equal(f.calls.at(-1).p.payload.del,false);
  assert.equal(f.calls.at(-1).p.payload.title,"Remote edit while hidden locally");
});

test("R2C verified missing source rows and missing subtasks publish one stable deletion",async()=>{
  for(const missing of ["row","subtask"]){
    const f=fixture();await f.c.rmSync();
    if(missing==="row")f.db.remove();else f.db.seed(item,{notes:"preserved row",subtasks:[]});
    // Keep the old local cache deliberately; only cloud confirmation counts.
    await f.c.rmSync();const deletions=f.accepted.filter(x=>x.p.payload.del);
    assert.equal(deletions.length,1);assert.equal(deletions[0].p.payload.id,"leaf");
    assert.equal(deletions[0].p.payload.title,"Confirmed title");
    const count=f.calls.length;f.advance();await f.c.rmSync();await f.c.akHub.flush();assert.equal(f.calls.length,count);
  }
});

test("R2C a pending edit or deletion introduced during a source read stays unpublished",async()=>{
  for(const method of ["entry","del"]){
    const f=fixture(),gate=f.db.hold("read"),sync=f.c.rmSync();await gate.started;
    const pending=initial();pending.subtasks[0].t="Typed during read";pending.subtasks[0].u=30;f.pending(pending,method);
    const bytes=f.storage.get(f.c.obKey());gate.release();await sync;
    assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});assert.equal(f.storage.get(f.c.obKey()),bytes);
  }
});

test("R2C a source changed after planning is revalidated before transport",async()=>{
  const f=fixture(),gate=f.db.hold("read"),sync=f.c.rmSync();await gate.started;
  const newer=initial();newer.subtasks[0].t="Changed after first read";newer.subtasks[0].u=40;f.db.seed(item,newer);
  gate.release();await sync;
  assert.equal(f.calls.length,0,"the first stale read cannot authorize transport");
  f.c.entries[item]=copy(newer);await f.c.rmSync();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.payload.title,"Changed after first read");
});

test("R2C a board-read fence advanced during validation blocks that publication",async()=>{
  const f=fixture(),gate=f.db.hold("read"),send=f.c.akHub.publish(f.publication());await gate.started;
  f.c.entryReadApplied++;gate.release();await send;
  assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});
  await f.c.akHub.flush();assert.equal(f.calls.length,1);
});

test("R2C durable pending task operations hold publication even if memory has not loaded them",async()=>{
  for(const method of ["entry","del"]){
    const f=fixture(),p=initial();p.subtasks[0].t="Durable local intent";f.pending(p,method);f.c.outbox={};
    const bytes=f.storage.get(f.c.obKey());await f.c.rmSync();
    assert.equal(f.calls.length,0);assert.equal(f.storage.get(f.c.obKey()),bytes);
  }
});

test("R2C new edits during a publish response remain pending and publish only after their own confirmation",async()=>{
  const f=fixture(),gate=f.db.hold("publish","after"),sync=f.c.rmSync();await gate.started;
  const newer=initial();newer.subtasks[0].t="Edited during response";newer.subtasks[0].u=50;f.pending(newer);
  const pendingBytes=f.storage.get(f.c.obKey());gate.release();await sync;await f.c.rmSync();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.payload.title,"Confirmed title");
  assert.equal(f.storage.get(f.c.obKey()),pendingBytes);
  assert(Object.values(f.seen()).every(x=>x.p.title==="Confirmed title"));
  f.db.seed(item,newer);f.c.outbox={};f.c.saveOutbox();await f.c.rmSync();
  assert.equal(f.accepted.at(-1).p.payload.title,"Edited during response");
});

test("R2C failed or unsupported authoritative reads preserve publication history without deletions",async()=>{
  for(const failure of ["read","format"]){
    const f=fixture();await f.c.rmSync();const before=copy(f.seen()),count=f.calls.length;
    if(failure==="read")f.db.fail("read","reject");
    else f.db.seed(item,{taskSchemaVersion:99,subtasks:[],future:{keep:true}});
    f.c.entries={};await f.c.rmSync();
    assert.equal(f.calls.length,count);assert.deepEqual(f.seen(),before);
  }
});

test("R2C source proof must be durable before transport and its failure remains retryable",async()=>{
  const f=fixture(),setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===scopeKey(f.c.RM_SEEN))throw Error("seen storage full");return setItem(k,v);};
  await f.c.rmSync();assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});
  f.c.localStorage.setItem=setItem;await f.c.akHub.flush();await f.c.rmSync();
  assert.equal(f.accepted.length,1);assert.equal(Object.keys(f.seen()).length,1);
});

test("R2C accepted-history storage failure retains transport for idempotent recovery",async()=>{
  const f=fixture(),gate=f.db.hold("publish","after"),sync=f.c.rmSync();await gate.started;
  const setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===scopeKey(f.c.RM_SEEN))throw Error("receipt storage full");return setItem(k,v);};
  gate.release();await sync;
  assert.equal(f.accepted.length,1);assert.equal(f.transport().length,1);assert.deepEqual(f.seen(),{});
  f.c.localStorage.setItem=setItem;await f.c.akHub.flush();
  assert.equal(f.accepted.length,1);assert.equal(f.transport().length,0);assert.equal(Object.keys(f.seen()).length,1);
});

test("R2C lost first publish response retains the address needed for a later confirmed deletion after reopen",async()=>{
  const f=fixture();f.db.fail("publish","lost");await f.c.rmSync();
  assert.equal(f.accepted.length,1);assert.deepEqual(f.seen(),{});
  const reopened=fixture(f.storage);reopened.db.remove();reopened.c.entries={};
  await reopened.c.akHub.flush();assert.equal(reopened.calls.length,0,"old live payload must not replay after deletion");
  await reopened.c.rmSync();assert.equal(reopened.calls.length,1);assert.equal(reopened.calls[0].p.payload.del,true);
  assert.equal(reopened.calls[0].p.payload.id,"leaf");assert.equal(reopened.calls[0].p.payload.title,"Confirmed title");
  const count=reopened.calls.length;await reopened.c.akHub.flush();assert.equal(reopened.calls.length,count);
});

test("R2C account or board changes during a source read cannot publish or mark another scope",async()=>{
  for(const changed of [{owner:"B",board},{owner,board:"other"}]){
    const f=fixture(),gate=f.db.hold("read"),sync=f.c.rmSync();await gate.started;
    f.switch(changed.owner,changed.board);gate.release();await sync;
    assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});
    assert(!f.storage.has(scopeKey(f.c.RM_SEEN,changed.owner,changed.board)));
  }
});

test("R2C production startup installs both task publication validation and durable acceptance hooks",()=>{
  const f=fixture();let captured;
  f.c.window.Akatsuki=(db,app,opts)=>{captured=opts;return {listen:()=>()=>{}};};
  Object.assign(f.c,{akStop:null,ctxLoad(){},akNotReady:()=>"paused in fixture",akSafe:f=>f,akOnCreated(){},akOnChanged(){}});
  vm.runInContext(source.slice(source.indexOf("  function akStart()"),source.indexOf("  /* ---- v97 (R022):")),f.c);
  f.c.akStart();
  assert.equal(typeof captured.outboundValidate,"function");assert.equal(typeof captured.outboundAccepted,"function");
});

test("R2C mixed bundles without either publication hook hold Roadmap traffic while Cost continues",async()=>{
  for(const missing of ["outboundValidate","outboundAccepted"]){
    const f=fixture(),hub=f.makeHub({[missing]:undefined});
    assert.equal((await hub.publish(f.publication())).status,"queued");
    await hub.flush();assert.equal(f.calls.length,0);
    const result=await hub.publish({to:"cost",kind:"purchase_request",addr:{board_id:board,sub_id:"wish"},payload:{id:"wish",items:[{name:"Book"}]}});
    assert.equal(result.status,"pending");assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.to_app,"cost");
    assert.equal(f.transport().length,1);
  }
});

test("R2C the online listener validates its queued task before replay",async()=>{
  const f=fixture();f.c.navigator.onLine=false;await f.c.akHub.publish(f.publication());
  const stop=f.c.akHub.listen({});f.c.navigator.onLine=true;
  const newer=initial();newer.subtasks[0].t="New confirmed state";newer.subtasks[0].u=30;f.db.seed(item,newer);
  for(const online of f.events.online||[])online();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.calls.length,0);
  f.db.seed(item,initial());for(const online of f.events.online||[])online();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.calls.length,1);
  stop();assert.equal(f.events.online.size,0);
});

test("R2C a stale queued tombstone cannot replay after confirmed source recreation",async()=>{
  const f=fixture();await f.c.rmSync();f.db.remove();f.c.entries={};
  f.db.fail("publish","lost");await f.c.rmSync();assert.equal(f.accepted.at(-1).p.payload.del,true);
  const recreated=initial();recreated.subtasks[0].t="Recreated source";recreated.subtasks[0].u=50;f.db.seed(item,recreated);f.c.entries[item]=copy(recreated);
  const before=f.calls.length;await f.c.akHub.flush();assert.equal(f.calls.length,before);
  await f.c.rmSync();await f.c.akHub.flush();
  assert.equal(f.accepted.at(-1).p.payload.title,"Recreated source");assert.equal(f.accepted.at(-1).p.payload.del,false);
  assert.equal(f.calls.filter(x=>x.p.payload.del).length,1);
});

test("R2C malformed source and acceptance history remain byte-identical and cannot authorize publication",async()=>{
  const sample=fixture(),payload=sample.publication().payload,address=JSON.stringify([board,item,"leaf"]);
  const badSource={id:"leaf",title:"Malformed",u:10,del:"false",ctx:{invalid:true}};
  const cases=["","{interrupted","[]","null",
    JSON.stringify({[address]:{k:item,source:badSource}}),
    JSON.stringify({[address]:{k:item,p:payload,h:"not the accepted payload hash"}}),
    JSON.stringify({[address]:{k:"app:wrong-address",source:payload}})];
  for(const [index,bytes] of cases.entries()){
    const f=fixture(),key=scopeKey(f.c.RM_SEEN);f.storage.set(key,bytes);f.db.remove();f.c.entries={};
    await f.c.rmSync();
    assert.equal(f.calls.length,0,"corrupt history case "+index);assert.equal(f.accepted.length,0);assert.equal(f.storage.get(key),bytes);
  }
});

test("R2C corrupt task or transport queues are preserved and prevent publication",async()=>{
  for(const queue of ["task","transport"]){
    for(const bytes of ["","{interrupted","null",queue==="task"?"[]":"{}"]){
      const f=fixture(),key=queue==="task"?f.c.obKey():scopeKey("akatsuki_outbox_wf");
      f.storage.set(key,bytes);await f.c.rmSync();
      if(queue==="transport")await f.c.akHub.flush().catch(()=>{});
      assert.equal(f.calls.length,0);assert.equal(f.storage.get(key),bytes);
    }
  }
});

test("R2C source-only deletion proof remains stable when both live and tombstone replies are lost",async()=>{
  const f=fixture();f.db.fail("publish","lost");await f.c.rmSync();assert.deepEqual(f.seen(),{});
  f.db.remove();f.c.entries={};f.db.fail("publish","lost");await f.c.rmSync();assert.deepEqual(f.seen(),{});
  f.advance(2000);await f.c.rmSync();await f.c.akHub.flush();
  const deletions=f.calls.filter(x=>x.p.payload.del);
  assert.equal(deletions.length,2);assert.deepEqual(deletions[0].p,deletions[1].p);
  assert.equal(f.accepted.filter(x=>x.p.payload.del).length,1);
  assert.equal(Object.values(f.seen())[0].p.del,true);
});

test("R2C canonical history wins over the same legacy address without deleting the original record",async()=>{
  for(const tupleFirst of [false,true]){
    const f=fixture(),old=f.publication().payload,newer=initial();newer.subtasks[0].t="New canonical history";newer.subtasks[0].u=40;
    const next=f.publication(newer.subtasks[0]).payload,legacyKey=board+"|"+item+"|leaf",tupleKey=JSON.stringify([board,item,"leaf"]);
    const legacy={k:item,p:old,h:JSON.stringify(old)},canonical={k:item,p:next,h:JSON.stringify(next),source:next};
    const state=tupleFirst?{[tupleKey]:canonical,[legacyKey]:legacy}:{[legacyKey]:legacy,[tupleKey]:canonical};
    const key=scopeKey(f.c.RM_SEEN);f.storage.set(key,JSON.stringify(state));f.db.seed(item,newer);f.c.entries[item]=copy(newer);
    await f.c.rmSync();assert.equal(f.calls.length,0);
    f.db.remove();f.c.entries={};await f.c.rmSync();assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.payload.del,true);
    assert.deepEqual(JSON.parse(f.storage.get(key))[legacyKey],copy(legacy));
    const before=f.calls.length;await f.c.rmSync();assert.equal(f.calls.length,before);
  }
});

test("R2C task send ordering survives a recreated hub after an account roundtrip",async()=>{
  const f=fixture(),gate=f.db.hold("publish"),first=f.c.akHub.publish(f.publication());
  const firstOutcome=first.then(value=>({value}),error=>({error}));await gate.started;
  f.switch("B");f.switch(owner);
  const newer=initial();newer.subtasks[0].t="After returning to A";newer.subtasks[0].u=60;f.db.seed(item,newer);f.c.entries[item]=copy(newer);
  const second=f.c.akHub.publish(f.publication(newer.subtasks[0]));
  await new Promise(resolve=>setImmediate(resolve));const beforeRelease=f.calls.length;
  gate.release();const original=await firstOutcome;await second;await f.c.akHub.flush();
  assert.equal(beforeRelease,1);assert(original.error);assert.match(original.error.message,/account or board/);
  assert.equal(f.accepted.at(-1).p.payload.title,"After returning to A");
  assert.equal(f.calls[0].token,"Bearer token-A");
});

test("R2C an unrelated task address can publish while another task send is held",async()=>{
  const f=fixture(),gate=f.db.hold("publish"),first=f.c.akHub.publish(f.publication());await gate.started;
  const other={id:"other",t:"Independent task",u:20};f.db.seed("study:independent",{subtasks:[other]});
  const result=await f.c.akHub.publish(f.publication(other,"study:independent"));
  const beforeRelease=f.calls.length;gate.release();await first;
  assert.equal(result.status,"pending");assert.equal(beforeRelease,2);
  assert.equal(f.accepted[0].p.src_addr.item_key,"study:independent");
});

test("R2C unsafe task clocks and an unadvanceable deletion clock fail closed",async()=>{
  for(const u of [-1,"NaN",Number.MAX_SAFE_INTEGER+1]){
    const f=fixture(),p=initial();p.subtasks[0].u=u;f.db.seed(item,p);f.c.entries[item]=copy(p);
    await f.c.rmSync();assert.equal(f.calls.length,0);assert.deepEqual(f.seen(),{});
  }
  const f=fixture(),p=initial();p.subtasks[0].u=Number.MAX_SAFE_INTEGER;f.db.seed(item,p);f.c.entries[item]=copy(p);
  await f.c.rmSync();assert.equal(f.calls.length,1);const seen=copy(f.seen());
  f.db.remove();f.c.entries={};await f.c.rmSync();
  assert.equal(f.calls.length,1);assert.deepEqual(f.seen(),seen);
});

test("R2C an inconsistent accepted hash cannot suppress a different current source as already published",async()=>{
  const f=fixture(),old=f.publication().payload,newer=initial();newer.subtasks[0].t="Unpublished remote title";newer.subtasks[0].u=40;
  const current=f.publication(newer.subtasks[0]).payload,key=scopeKey(f.c.RM_SEEN),address=JSON.stringify([board,item,"leaf"]);
  const bytes=JSON.stringify({[address]:{k:item,p:old,h:JSON.stringify(current)}});
  f.storage.set(key,bytes);f.db.seed(item,newer);f.c.entries[item]=copy(newer);
  assert.throws(()=>f.c.rmSeen(f.c.rmScope()),/history|publication|hash/i);
  await f.c.rmSync();assert.equal(f.calls.length,0);assert.equal(f.storage.get(key),bytes);
});

/* R3D: planning fairness must not bypass the R2C transport proof. */
function fairnessBacklog(f,count=50){
  const p={subtasks:Array.from({length:count},(_,i)=>({id:"early-"+String(i).padStart(3,"0"),t:"Early task "+i,u:10}))};
  f.db.seed(item,p);f.c.entries[item]=copy(p);
  const other="study:later",later={subtasks:[{id:"later",t:"Later valid task",u:20}]};
  f.db.seed(other,later);f.c.entries[other]=copy(later);
  return other;
}
test("R3D repeated unaccepted prefix cannot starve a later valid address",async()=>{
  const f=fixture(),other=fairnessBacklog(f),hub=f.c.akHub,attempts=[];
  const publish=hub.publish.bind(hub);
  hub.publish=async p=>{attempts.push(p.addr.item_key);return p.addr.item_key===item?{status:"queued"}:publish(p);};
  await f.c.rmSync();assert.equal(attempts.length,50);assert.equal(f.calls.length,0);
  await f.c.rmSync();assert.equal(attempts.length,100);assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].p.src_addr.item_key,other);
  await f.c.rmSync();assert.equal(attempts.length,150);assert.equal(f.calls.length,1);
});
test("R3D contract-blocked category does not exhaust budget for other categories",async()=>{
  const f=fixture(),other=fairnessBacklog(f,60),hub=f.c.akHub,attempts=[];
  const publish=hub.publish.bind(hub);
  hub.publish=async p=>{attempts.push(p.addr.item_key);if(p.addr.item_key===item)throw Object.assign(Error("no route"),{contract:true});return publish(p);};
  await f.c.rmSync();assert.deepEqual(attempts,[item,other]);assert.equal(f.calls.length,1);
  await f.c.rmSync();assert.deepEqual(attempts,[item,other]);
});
test("R3D cursor resets when board generation changes",async()=>{
  const f=fixture();fairnessBacklog(f);f.c.akHub.publish=async()=>({status:"queued"});
  await f.c.rmSync();assert(f.c.rmFairness.last);
  f.switch("B");fairnessBacklog(f);
  const attempted=[];f.c.akHub.publish=async p=>{attempted.push(p.addr.item_key);return {status:"queued"};};
  // Seed B explicitly; helper seeds default fixture owner A.
  f.db.seed(item,f.c.entries[item],"B");f.db.seed("study:later",f.c.entries["study:later"],"B");
  await f.c.rmSync();assert.equal(attempted.length,50);assert(attempted.every(k=>k===item));
  assert.equal(f.c.rmFairness.ctx.owner,"B");
});

/* v223 (egress): planning uses one paged board read instead of one request per item. */
const kinds=f=>({light:f.reads.filter(q=>q.range&&!/payload/.test(q.columns)).length,full:f.reads.filter(q=>q.range&&/payload/.test(q.columns)).length,single:f.reads.filter(q=>!q.range).length});
const board100=f=>{for(let i=0;i<99;i++){const k="app:n"+String(i).padStart(3,"0"),p={subtasks:[{id:"s",t:"Task "+i,u:10}]};f.db.seed(k,p);f.c.entries[k]=copy(p);}};
async function settle(f){for(let i=0;i<4;i++)await f.c.rmSync();f.reads.length=0;f.calls.length=0;}

test("v223 a settled 100-item board costs one light request per tick and no payload",async()=>{
  const f=fixture();board100(f);await f.c.rmSync();
  assert.deepEqual(kinds(f),{light:0,full:1,single:50},"first tick: one board read, then one fresh read per publish");
  await settle(f);assert.equal(Object.keys(f.seen()).length,100);
  for(let i=0;i<5;i++){f.advance(30000);await f.c.rmSync();}
  assert.deepEqual(kinds(f),{light:5,full:0,single:0});assert.equal(f.calls.length,0);
});

test("v223 a hidden tab makes no planning reads and catches up when shown",async()=>{
  const f=fixture();f.c.document.visibilityState="hidden";
  await f.c.rmSync();assert.equal(f.reads.length,0);assert.equal(f.calls.length,0);assert.equal(f.c.rmBusy,false);
  f.c.document.visibilityState="visible";await f.c.rmSync();assert.equal(f.calls.length,1);
});

test("v223 one edit is published, even when stamped by a slow clock",async()=>{
  const f=fixture();board100(f);await settle(f);
  const k="app:n042",p={subtasks:[{id:"s",t:"Edited elsewhere",u:20}]};
  f.advance(-86400000);f.db.seed(k,p);f.advance(86400000);
  await f.c.rmSync();
  assert.deepEqual(kinds(f),{light:1,full:1,single:1});
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.payload.title,"Edited elsewhere");
});

test("v223 a deleted row is noticed although the newest time is unchanged",async()=>{
  const f=fixture();board100(f);await settle(f);f.db.remove("app:n042");
  await f.c.rmSync();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].p.src_addr.item_key,"app:n042");assert.equal(f.calls[0].p.payload.del,true);
});

test("v223 held and failed work is retried from the kept rows without another payload download",async()=>{
  const f=fixture();f.db.fail("publish","reject");await f.c.rmSync();
  assert.deepEqual(f.seen(),{});f.reads.length=0;
  await f.c.rmSync();
  assert.equal(Object.keys(f.seen()).length,1);assert.deepEqual(kinds(f),{light:1,full:0,single:1});
});

test("v223 kept rows never replace the fresh read before a publish",async()=>{
  const f=fixture();f.db.fail("publish","reject");await f.c.rmSync();f.calls.length=0;
  // The cloud changes after the light list is answered: the kept row is now old.
  const gate=f.db.hold("read"),sync=f.c.rmSync();await gate.started;
  const newer=initial();newer.subtasks[0].t="Newer";newer.subtasks[0].u=40;f.advance();f.db.seed(item,newer);
  gate.release();await sync;assert.equal(f.calls.length,0);
  await f.c.rmSync();assert.equal(f.calls.at(-1).p.payload.title,"Newer");
});

test("v223 boards over one page are read whole; partial or inconsistent pages never become deletions",async()=>{
  const f=fixture();for(let i=0;i<620;i++)f.db.seed("zz:"+i,{});
  f.db.seed("study:last",{subtasks:[{id:"s",t:"Second page",u:5}]});f.db.seed("app:aaa",{subtasks:[{id:"s",t:"First page",u:5}]});
  f.c.entries["study:last"]={};f.c.entries["app:aaa"]={};
  await f.c.rmSync();assert.equal(f.reads.filter(q=>q.range).length,2);assert.equal(f.calls.length,3);
  for(const page of [r=>({...r,data:[]}),r=>({...r,count:null}),(r,q)=>q.range[0]?{...r,count:r.count-1}:r,r=>({...r,data:[r.data[0],r.data[0]]}),()=>({data:null,error:{message:"down"}})]){
    f.calls.length=0;f.c.boardRows=null;f.page=page;await f.c.rmSync();assert.equal(f.calls.length,0);assert.equal(f.c.boardRows,null);
  }
  f.page=null;await f.c.rmSync();assert.equal(f.calls.length,0);
});

test("v223 kept rows expire after an hour and never cross accounts or boards",async()=>{
  const f=fixture();await settle(f);f.advance(3600001);await f.c.rmSync();assert.deepEqual(kinds(f),{light:0,full:1,single:0});
  f.reads.length=0;f.switch("B");await f.c.rmSync();
  assert.deepEqual(kinds(f),{light:0,full:1,single:0});assert.equal(f.reads[0].filters.user_id,"B");assert.equal(f.calls.length,0);
});
