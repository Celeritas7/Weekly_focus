/* R2D: exercise shipped Cost reply, Wishlist persistence and offline reload
   paths against synthetic storage and a synthetic scoped hub. */
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {webcrypto}=require("node:crypto");
const TaskData=require("../js/wf-task-data.js"),TaskEngine=require("../js/wf-task-engine.js");
const source=fs.readFileSync("js/weekly-focus-app.js","utf8"),copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const owner="A",board="fixture";
const wish=()=>({id:"wish",t:"Keep my title",shop:"My shop",notes:"My notes",need:"2026-12-01",done:false,doneAt:null,
  extension:{keep:[1,2]},ak:{dir:"out",owner,board,on:true,pub:true,pend:false,st:"sent",rev:0}});
const reply=(seq=10,status="logged",id="wish",b=board)=>({reply_seq:seq,src_addr:{board_id:b,item_key:"wish",sub_id:id},reply:{status,at:"2026-11-29T01:00:00.000Z"}});
const scopeKey=(prefix,o=owner,b=board)=>prefix+":scope:"+JSON.stringify([o,b]);
function fixture(storage=new Map(),scope={owner,board},seed=true){
  let now=1795914000000,network=false,replyRows=[],ignoreCursor=false,hold=null,fault=null;
  const polls=[],publishes=[],writes=[],reads=[],remote=new Map(),orders=new Map();
  class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
  const remoteKey=(o,b)=>JSON.stringify([o,b]);
  const firstWish=wish();Object.assign(firstWish.ak,{owner:scope.owner,board:scope.board});
  const initialMeta={wish:[firstWish],places:[{id:"place",name:"Keep place"}],unrelated:{keep:true}};
  remote.set(remoteKey(scope.owner,scope.board),copy(initialMeta));
  const db={from(table){assert.equal(table,"weekly_focus_entries");const q={method:"read",filters:{}};
    const b={select(columns,opts){q.columns=columns;q.count=opts?.count;return b;},eq(k,v){q.filters[k]=v;return b;},match(p){Object.assign(q.filters,p);return b;},order(k,opts){q.order=[k,{ascending:opts?.ascending}];return b;},range(from,to){q.range=[from,to];return b;},
      upsert(row){q.method="write";q.row=copy(row);return b;},update(row){q.method="write";q.row=copy(row);return b;},maybeSingle(){q.method="check";return b;},
      setHeader(k,v){assert.equal(k,"Authorization");q.token=v;return b;},
      then(resolve,reject){return Promise.resolve().then(async()=>{
        const stage=q.method==="write"?"write":"pull";
        // v221: the writer reads the row it is about to replace, then writes only if that row is unchanged.
        if(q.method==="check")return {data:{payload:{meta:copy(remote.get(remoteKey(q.filters.user_id,q.filters.board_id))||{}),targetOrder:copy(orders.get(remoteKey(q.filters.user_id,q.filters.board_id))||[]),u:1,b:184},updated_at:"2026-11-28T00:00:00+00:00"},error:null};
        const o=q.row?.user_id||q.filters.user_id,b=q.row?.board_id||q.filters.board_id;
        assert.equal(q.token,"Bearer token-"+o);
        if(q.method==="read"){assert.equal(q.count,"exact");assert.equal(q.columns,"user_id,board_id,item_key,payload,updated_at");assert.deepEqual(q.order,["item_key",{ascending:true}]);}
        const payload=q.method==="read"?{meta:copy(remote.get(remoteKey(o,b))||{}),targetOrder:[],u:1,b:184}:null;
        (q.method==="read"?reads:writes).push(copy(q));
        if(hold?.stage===stage){const gate=hold;hold=null;gate.hit();await gate.wait;}
        if(fault?.stage===stage){const f=fault;fault=null;if(f.mode==="lost"){if(q.method==="write")remote.set(remoteKey(o,b),copy(q.row.payload.meta));throw Error("response lost");}return {error:{message:"temporary failure"},data:null};}
        if(q.method==="write"){assert.equal(q.row.item_key,"__board");if(q.token)assert.equal(q.token,"Bearer token-"+o);remote.set(remoteKey(o,b),copy(q.row.payload.meta));orders.set(remoteKey(o,b),copy(q.row.payload.targetOrder));return {data:[{updated_at:q.row.updated_at}],error:null};}
        return {data:[{user_id:o,board_id:b,item_key:"__board",payload}],count:1,error:null};
      }).then(resolve,reject);}
    };return b;
  }};
  const c={TaskData,TaskEngine,crypto:webcrypto,TextEncoder,Date:Clock,
    window:{addEventListener(){},removeEventListener(){}},document:{addEventListener(){},removeEventListener(){}},
    console:{info(){},warn(){},error(){}},navigator:{onLine:true},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    session:{user:{id:scope.owner},access_token:"token-"+scope.owner},cloud:{board:scope.board},boardScope:0,sb:db,
    signedIn:()=>!!c.session,syncReady:()=>network,cloudConfigured:()=>true,STALE:false,previewSync:null,
    entries:{},outbox:{},meta:{},targetOrder:[],state:{apps:[],study:[],office:[]},TASK_LOCKS:{},entryReadStarted:0,entryReadApplied:0,
    BOARD_ITEM:"__board",TL_ITEM:"__timeline",IB_ITEM:"__inbox",WEEK_PREFIX:"__week:",APP_BUILD:184,invTs:"",invPulled:true,
    akReplyBusy:null,akPollBusy:null,akPushBusy:new Set(),AK_FROM:"cost",AK_KEY:"app:cost-requests",AK_KIND:"request.created",AK_REPLY_BOX:"wf_ak_reply_outbox",
    akNotReady:()=>"",akLog(){},akRender(){},toast(){},updateCloudStatus(){},save(){},nowISO:()=>new Clock().toISOString(),
    normSubs:TaskData.normalize,mergeSubs:TaskData.merge,subsDiffer:(a,b)=>TaskData.signature(a)!==TaskData.signature(b),
    taskWriteIssue:(k,p)=>TaskData.writeIssue(c.entries[k])||TaskData.writeIssue(p),
    fgLoadLocal:()=>false,weekLoadSync(){},weekConfirmed:new Map(),overlayRecentWeeks(){},weekAcceptRemote(){},weekLegacyBlocked:false,
    recoverLegacyWeekIntent:()=>true,recSync(){},recApply(){c.meta.cvault=[];c.meta.cchats=[];},
    rebuildIndex(){},boardKnown:()=>false,emptyWarn(){},noteBoardBuild(){},$:()=>null,paintTrash(){},autoExport(){},syncRender(){},blobField:k=>k==="__timeline"?"timeline":"inbox",
    firstPull:false,lastCloudSig:"",flushing:false,SEEN:{},gBlocked(){},guardMeta:()=>[],staleToast(){},
    deep:copy,akWish:null
  };
  vm.createContext(c);
  const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+a.length));
  for(const [a,b] of [["  var OB_ERR =","  /* v105: old-build guard."],["  var RM_SKIP =","  /* C6:"],
    ["  var RM_JOURNAL =","  function pendingCount("],["  function akLocalScope()","  /* ---- OUT:"],
    ["  var AK_PR =","  /* ---- badges"],["  function cloudPushEntry(","  function recSync()"],
    ["  var invSeq = 0","  function boardSig()"],["  async function cloudPullEntries()","  async function cloudPullInventory("],
    ["  function boardSig()","  function fgPushGroup("]])vm.runInContext(part(a,b),c);
  for(const name of ["queue","wishArr","akWish","saveWish"]){
    vm.runInContext(source.match(new RegExp("^  function "+name+"\\(.*$","m"))[0],c);
  }
  c.boardPulled=true;c.invPulled=true;c.SNAP={meta:copy(seed?initialMeta:{}),t:[]};c.CONF.meta=copy(seed?initialMeta:{});c.CONF.t=[];
  c.meta=copy(seed?initialMeta:{});
  const makeHub=()=>{
    const origin=c.rmScope();
    return {async replies(kind,since){assert.equal(kind,"purchase_request");polls.push({owner:origin.owner,board:origin.board,since});
      const selected=copy(replyRows.filter(r=>ignoreCursor||r.reply_seq>since));
      if(hold?.stage==="replies"){const gate=hold;hold=null;gate.hit();await gate.wait;}
      if(fault?.stage==="replies"){fault=null;throw Error("reply poll unavailable");}return selected;
    },async publish(p){publishes.push(copy(p));
      if(hold?.stage==="publish"){const gate=hold;hold=null;gate.hit();await gate.wait;}
      if(fault?.stage==="publish"){const f=fault;fault=null;if(f.mode==="reject")throw Error("temporary publish failure");return {status:"queued"};}
      return {status:"pending",seq:1};
    }};
  };
  c.akHub=makeHub();
  const f={c,storage,db,polls,publishes,writes,reads,
    replies(rows,replay=false){replyRows=copy(rows);ignoreCursor=replay;},
    hold(stage){let hit,release;const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);hold={stage,hit,wait};return {started,release};},
    fail(stage,mode){fault={stage,mode};},advance(ms=5000){now+=ms;},now:()=>now,
    seedCache(){c.saveCacheNow();},getWish(id="wish"){return c.wishArr().find(w=>w.id===id);},
    cursorKey(){return scopeKey(c.AK_PR_CUR,c.session.user.id,c.cloud.board);},
    journalKey(){return scopeKey(c.AK_PR_LOG||"wf_ak_pr_replies_v1",c.session.user.id,c.cloud.board);},
    journal(){const raw=storage.get(f.journalKey());return raw===undefined?null:JSON.parse(raw);},
    remote(meta,o=c.session.user.id,b=c.cloud.board){remote.set(remoteKey(o,b),copy(meta));},
    getRemote(o=c.session.user.id,b=c.cloud.board){return copy(remote.get(remoteKey(o,b)));},
    enableNetwork(on=true){network=on;},
    reopen(nextScope={owner:c.session.user.id,board:c.cloud.board},advanceBy=0){
      const next=fixture(storage,nextScope,false);next.advance(advanceBy);next.c.boardPulled=false;next.c.invPulled=false;next.c.loadOutbox();next.c.loadLocal();return next;
    },
    switch(o,b=board){c.boardScope++;c.boardWriteFlight=null;c.flushing=false;c.session={user:{id:o},access_token:"token-"+o};c.cloud={board:b};c.meta={};c.outbox={};c.entries={};c.akPollBusy=null;c.akPushBusy.clear();c.akHub=makeHub();}
  };return f;
}
const settled=()=>new Promise(setImmediate);

test("R2D a reply cursor never advances past Wishlist state that cannot survive offline reopening",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);
  const setItem=f.c.localStorage.setItem,cursor=f.cursorKey();
  f.c.localStorage.setItem=(k,v)=>{if(k!==cursor)throw Error("storage quota exhausted");return setItem(k,v);};
  await f.c.akPollReplies();
  const reopened=f.reopen(),advanced=Number(f.storage.get(cursor)||0)>=10,storedDone=reopened.getWish()?.done===true;
  assert(!advanced||storedDone,"cursor advanced to "+f.storage.get(cursor)+" while cold Wishlist remained "+JSON.stringify(reopened.getWish()?.ak));
});

test("R2D replaying an already applied logged reply cannot recheck a manually reopened wish",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()],true);await f.c.akPollReplies();
  const w=f.getWish();assert.equal(w.done,true);w.done=false;w.doneAt=null;f.c.saveWish();
  await f.c.akPollReplies();assert.equal(w.done,false);assert.equal(w.doneAt,null);
});

test("R2D a late purchase send acknowledgment cannot overwrite a newer Cost decision",async()=>{
  const f=fixture();f.seedCache();const w=f.getWish();w.ak.pub=false;
  const gate=f.hold("publish"),sending=f.c.akPush(w,true);await gate.started;
  f.replies([reply(10,"approved")]);await f.c.akPollReplies();assert.equal(w.ak.st,"approved");
  gate.release();await sending;assert.equal(w.ak.st,"approved");assert.equal(w.ak.rseq,10);
});

test("R2D journal evidence is durable before Wishlist effects or the legacy cursor mirror",async()=>{
  const f=fixture();f.seedCache();const order=[],setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{order.push({key:k,done:f.getWish().done,status:f.getWish().ak.st});return setItem(k,v);};
  f.replies([reply()]);await f.c.akPollReplies();
  const journal=order.findIndex(x=>x.key===f.journalKey()),cursor=order.findIndex(x=>x.key===f.cursorKey());
  assert(journal>=0,"Cost reply evidence was synchronously persisted");assert(cursor>journal,"legacy cursor follows the journal");
  assert.equal(order[journal].done,false);assert.equal(order[journal].status,"sent");
  assert.equal(f.journal().cursor,10);assert.equal(f.getWish().done,true);
});

test("R2D journal-only recovery survives failed outbox and board-cache persistence",async()=>{
  const f=fixture();f.seedCache();const cache=f.storage.get(f.c.cacheKey()),setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===f.c.obKey()||k===f.c.cacheKey()||k===f.c.heldKey())throw Error("board storage full");return setItem(k,v);};
  f.replies([reply()]);await f.c.akPollReplies();f.c.saveCacheNow();
  assert.equal(f.storage.get(f.c.cacheKey()),cache);assert.equal(f.storage.has(f.c.obKey()),false);
  const reopened=f.reopen(undefined,60000),w=reopened.getWish();assert.equal(w.done,true);assert.equal(w.ak.st,"logged");
  assert.equal(w.ak.rseq,10);assert.equal(w.doneAt,f.getWish().doneAt);assert.equal(w.t,"Keep my title");
  assert.deepEqual(copy(w.extension),{keep:[1,2]});assert.equal(reopened.c.meta.unrelated.keep,true);
});

test("R2D journal-only recovery survives failed pre-pull HELD persistence",async()=>{
  const f=fixture();f.seedCache();f.c.boardPulled=false;const cache=f.storage.get(f.c.cacheKey()),setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===f.c.heldKey())throw Error("HELD storage full");return setItem(k,v);};
  f.replies([reply(10,"rejected")]);await f.c.akPollReplies();
  assert.equal(f.storage.get(f.c.cacheKey()),cache);assert.equal(f.storage.has(f.c.heldKey()),false);
  const w=f.reopen().getWish();assert.equal(w.ak.st,"rejected");assert.equal(w.ak.on,false);assert.equal(w.ak.pend,false);assert.equal(w.ak.rseq,10);
});

test("R2D immediate reopen after a successful board upload survives the cache debounce gap",async()=>{
  const f=fixture();f.seedCache();const before=f.storage.get(f.c.cacheKey());f.replies([reply()]);await f.c.akPollReplies();
  f.enableNetwork();await f.c.flushOutbox();assert.equal(f.writes.length,1);assert.equal(f.getRemote().wish[0].done,true);
  assert.equal(Object.keys(f.c.outbox).length,0);assert.equal(f.storage.has(f.c.obKey()),false);assert.equal(f.storage.get(f.c.cacheKey()),before);
  const w=f.reopen().getWish();assert.equal(w.done,true);assert.equal(w.ak.st,"logged");assert.equal(w.ak.rseq,10);
});

test("R2D interrupted board writes retain replies and later local Wishlist changes",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();
  const gate=f.hold("write");f.enableNetwork();const flushing=f.c.flushOutbox();await gate.started;
  const w=f.getWish();w.t="New title during send";w.notes="New notes during send";f.c.saveWish();
  gate.release();await flushing;assert.equal(f.getRemote().wish[0].t,"Keep my title");assert(f.c.outbox["entry:__board"]);
  const reopened=f.reopen(),r=reopened.getWish();assert.equal(r.t,"New title during send");assert.equal(r.notes,"New notes during send");assert.equal(r.done,true);assert.equal(r.ak.rseq,10);
});

test("R2D a lost board-write response leaves an idempotent replayable reply",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();const at=f.getWish().doneAt;
  f.fail("write","lost");f.enableNetwork();await f.c.flushOutbox();assert.equal(f.getRemote().wish[0].done,true);assert(f.c.outbox["entry:__board"]);
  const reopened=f.reopen(undefined,90000);assert.equal(reopened.getWish().doneAt,at);assert.equal(reopened.getWish().ak.rseq,10);
  reopened.remote(f.getRemote());reopened.enableNetwork();await reopened.c.cloudPullEntries();await settled();await reopened.c.flushOutbox();
  assert.equal(reopened.getRemote().wish[0].doneAt,at);assert.equal(Object.keys(reopened.c.outbox).length,0);
});

test("R2D failure to mirror the legacy cursor still resumes from the durable journal cursor",async()=>{
  const f=fixture();f.seedCache();const setItem=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===f.cursorKey())throw Error("cursor mirror unavailable");return setItem(k,v);};
  f.replies([reply()]);await f.c.akPollReplies();assert.equal(f.storage.has(f.cursorKey()),false);assert.equal(f.journal().cursor,10);
  const reopened=f.reopen();reopened.replies([reply()]);await reopened.c.akPollReplies();assert.equal(reopened.polls[0].since,10);assert.equal(reopened.getWish().done,true);
});

test("R2D first journal upgrade replays replies skipped by an older scalar cursor",async()=>{
  const f=fixture();f.seedCache();f.storage.set(f.cursorKey(),"90");f.replies([reply(10,"approved")]);await f.c.akPollReplies();
  assert.equal(f.polls[0].since,0);assert.equal(f.getWish().ak.st,"approved");assert.equal(f.getWish().ak.rseq,10);
  assert.equal(f.reopen().getWish().ak.st,"approved");
});

test("R2D out-of-order rows and identical duplicates apply in reply sequence order",async()=>{
  const f=fixture();f.seedCache();f.replies([reply(12,"logged"),reply(10,"pending"),reply(11,"approved"),reply(12,"logged")],true);
  await f.c.akPollReplies();assert.equal(f.getWish().ak.st,"logged");assert.equal(f.getWish().ak.rseq,12);assert.equal(f.journal().cursor,12);
  const at=f.getWish().doneAt;f.advance();await f.c.akPollReplies();assert.equal(f.getWish().doneAt,at);assert.equal(f.getWish().ak.rseq,12);
});

test("R2D exact decimal reply sequences and JSON transport fields retain their identities",async()=>{
  const f=fixture();f.seedCache();const r=reply("10","approved");r.src_addr=JSON.stringify(r.src_addr);r.reply=JSON.stringify(r.reply);
  f.replies([r]);await f.c.akPollReplies();assert.equal(f.getWish().ak.st,"approved");assert.equal(f.getWish().ak.rseq,10);assert.equal(f.journal().cursor,10);
});

test("R2D malformed or conflicting reply batches preserve the previous checkpoint without partial effects",async()=>{
  const badAddress={...reply(12),src_addr:null},badBody={...reply(12),reply:{status:"logged",at:123}},ambiguousAddress={...reply(12),src_addr:{board_id:board,sub_id:"wish",wish_id:"different"}};
  for(const rows of [[reply(11,"approved"),reply(11,"rejected")],
    [reply(11,"approved"),reply(-1,"logged")],[reply(11,"approved"),reply(12.5,"logged")],
    [reply(11,"approved"),reply(Number.MAX_SAFE_INTEGER+1,"logged")],[reply(11,"approved"),reply("1e2","logged")],
    [reply(11,"approved"),badAddress],[reply(11,"approved"),badBody],[reply(11,"approved"),ambiguousAddress]]){
    const f=fixture();f.seedCache();f.replies([reply(10,"pending")]);await f.c.akPollReplies();
    const previous=f.storage.get(f.journalKey()),cursor=f.storage.get(f.cursorKey());f.replies(rows,true);await f.c.akPollReplies();
    assert.equal(f.storage.get(f.journalKey()),previous);assert.equal(f.storage.get(f.cursorKey()),cursor);assert.equal(f.getWish().ak.st,"sent");assert.equal(f.getWish().ak.rseq,10);
  }
});

test("R2D future reply statuses are retained durably without changing recognized Wish state",async()=>{
  const f=fixture();f.seedCache();const future=reply(12,"awaiting_vendor");future.reply.details={opaque:["keep",1]};
  f.replies([reply(11,"approved"),future]);await f.c.akPollReplies();
  assert.equal(f.getWish().ak.st,"approved");assert.equal(f.getWish().ak.rseq,11);assert.equal(f.getWish().done,false);
  assert.equal(f.journal().cursor,12);assert.equal(f.storage.get(f.cursorKey()),"12");
  assert.deepEqual(f.journal().events.find(e=>e.seq===12).reply,future.reply);
  const w=f.reopen().getWish();assert.equal(w.ak.st,"approved");assert.equal(w.ak.rseq,11);assert.equal(w.done,false);
});

test("R2D journal write failure preserves the earlier cursor and allows the same reply to retry",async()=>{
  const f=fixture();f.seedCache();f.replies([reply(10,"approved")]);await f.c.akPollReplies();
  const before=f.storage.get(f.journalKey()),setItem=f.c.localStorage.setItem;f.c.localStorage.setItem=(k,v)=>{if(k===f.journalKey())throw Error("journal quota");return setItem(k,v);};
  f.replies([reply(11,"logged")]);await f.c.akPollReplies();assert.equal(f.storage.get(f.journalKey()),before);assert.equal(f.storage.get(f.cursorKey()),"10");assert.equal(f.getWish().done,false);assert.equal(f.getWish().ak.rseq,10);
  f.c.localStorage.setItem=setItem;await f.c.akPollReplies();assert.equal(f.getWish().done,true);assert.equal(f.getWish().ak.rseq,11);assert.equal(f.reopen().getWish().ak.st,"logged");
});

test("R2D reply transport interruption preserves the cursor and permits replay",async()=>{
  const f=fixture();f.seedCache();f.replies([reply(10,"approved")]);await f.c.akPollReplies();const before=f.storage.get(f.journalKey());
  f.replies([reply(11,"logged")]);f.fail("replies","lost");await f.c.akPollReplies().catch(()=>{});
  assert.equal(f.storage.get(f.journalKey()),before);assert.equal(f.getWish().ak.st,"approved");
  await f.c.akPollReplies();assert.equal(f.polls.at(-1).since,10);assert.equal(f.getWish().ak.st,"logged");
});

test("R2D a delayed stale cloud board cannot erase a journaled reply or newer local text",async()=>{
  const f=fixture();f.seedCache();f.enableNetwork();const gate=f.hold("pull"),pulling=f.c.cloudPullEntries();await gate.started;
  f.enableNetwork(false);const w=f.getWish();w.t="Typed while cloud was delayed";w.notes="Keep local notes";f.c.saveWish();
  f.replies([reply()]);await f.c.akPollReplies();const at=w.doneAt,afterReply=f.c.entryReadApplied;assert(afterReply>1,"confirmation fences the earlier in-flight read");
  gate.release();await pulling;assert.equal(f.c.entryReadApplied,afterReply);assert.equal(f.getWish().t,"Typed while cloud was delayed");assert.equal(f.getWish().done,true);assert.equal(f.getWish().doneAt,at);
  assert.equal(f.reopen().getWish().ak.rseq,10);
});

test("R2D fresh cloud merge replays only reply-owned fields and preserves a pre-existing completion time",async()=>{
  const f=fixture();f.getWish().done=true;f.getWish().doneAt=123456789;f.c.CONF.meta=copy(f.c.meta);f.seedCache();
  const setItem=f.c.localStorage.setItem;f.c.localStorage.setItem=(k,v)=>{if(k===f.c.obKey())throw Error("outbox full");return setItem(k,v);};
  f.replies([reply()]);await f.c.akPollReplies();assert.equal(f.getWish().doneAt,123456789);
  f.c.localStorage.setItem=setItem;f.c.outbox={};const fresh=copy(f.getRemote());fresh.wish[0].t="Remote renamed";fresh.wish[0].shop="Remote shop";fresh.wish[0].notes="Remote notes";fresh.unrelated={remote:true};
  f.remote(fresh);f.enableNetwork();const afterReply=f.c.entryReadApplied;await f.c.cloudPullEntries();await settled();
  assert(f.c.entryReadApplied>afterReply);assert.equal(f.getWish().t,"Remote renamed");assert.equal(f.getWish().shop,"Remote shop");assert.equal(f.getWish().notes,"Remote notes");assert.equal(f.getWish().done,true);assert.equal(f.getWish().doneAt,123456789);
  assert.deepEqual(copy(f.c.meta.unrelated),{remote:true});f.c.saveCacheNow();assert.equal(f.reopen().getWish().t,"Remote renamed");
});

test("R2D locally deleted wishes remain absent across duplicate replies and offline reload",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();f.c.meta.wish=[];f.c.saveWish();
  f.replies([reply(10,"logged"),reply(11,"approved")],true);await f.c.akPollReplies();assert.equal(f.c.meta.wish.length,0);assert.equal(f.reopen().c.meta.wish.length,0);
});

test("R2D authoritative cloud deletion is not recreated by the reply journal",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();f.enableNetwork();await f.c.flushOutbox();
  const remote=f.getRemote();remote.wish=[];f.remote(remote);const afterReply=f.c.entryReadApplied;await f.c.cloudPullEntries();await settled();assert(f.c.entryReadApplied>afterReply);assert.equal(f.c.meta.wish.length,0);
  f.c.saveCacheNow();assert.equal(f.reopen().c.meta.wish.length,0);
});

test("R2D replies to an old request revision cannot change a replacement request",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();const w=f.getWish();w.done=false;w.doneAt=null;
  w.ak={dir:"out",owner,board,on:true,pub:true,pend:false,st:"sent",rev:1};f.c.saveWish();f.replies([reply(11,"rejected","wish")]);await f.c.akPollReplies();
  assert.equal(w.ak.st,"sent");assert.equal(w.ak.on,true);assert.equal(w.done,false);assert.equal(f.reopen().getWish().ak.rev,1);assert.equal(f.reopen().getWish().done,false);
  f.replies([reply(12,"approved","wish-2")]);await f.c.akPollReplies();assert.equal(w.ak.st,"approved");assert.equal(w.ak.rseq,12);
  const collision=fixture();collision.getWish().ak.rev=1;const second=wish();second.id="wish-2";collision.c.meta.wish.push(second);collision.c.CONF.meta=copy(collision.c.meta);collision.seedCache();
  collision.replies([reply(10,"logged","wish-2")]);await collision.c.akPollReplies();assert.equal(collision.journal().cursor,10);
  for(const candidate of collision.c.meta.wish){assert.equal(candidate.done,false);assert.equal(candidate.ak.st,"sent");assert.equal(candidate.ak.rseq,undefined);}
  for(const candidate of collision.reopen().c.meta.wish)assert.equal(candidate.done,false);
});

test("R2D a reply poll returned after an account or board switch cannot touch the new scope",async()=>{
  for(const next of [{owner:"B",board},{owner,board:"other"}]){
    const f=fixture();f.seedCache();f.replies([reply()]);const cursor=f.cursorKey(),journal=f.journalKey(),gate=f.hold("replies"),polling=f.c.akPollReplies();await gate.started;
    f.switch(next.owner,next.board);const other=wish();Object.assign(other.ak,next);f.c.meta={wish:[other]};gate.release();await polling;
    assert.equal(f.getWish().done,false);assert.equal(f.getWish().ak.st,"sent");assert.equal(f.storage.has(cursor),false);assert.equal(f.storage.has(journal),false);assert.equal(f.storage.has(f.journalKey()),false);
  }
});

test("R2D same wish identities on different owners and boards have isolated offline journals",async()=>{
  const storage=new Map(),a=fixture(storage);a.seedCache();a.replies([reply()]);await a.c.akPollReplies();
  for(const scope of [{owner:"B",board},{owner,board:"other"}]){
    const other=fixture(storage,scope);other.seedCache();const reopened=other.reopen();assert.equal(reopened.getWish().done,false);assert.equal(reopened.getWish().ak.st,"sent");assert.equal(reopened.journal(),null);
  }
  assert.equal(a.reopen().getWish().done,true);assert.equal(a.reopen().getWish().ak.rseq,10);
});

test("R2D reply request and Wishlist ownership checks reject cross-scope matches",async()=>{
  for(const changes of [{owner:"B"},{board:"other"}]){
    const f=fixture();Object.assign(f.getWish().ak,changes);f.c.CONF.meta=copy(f.c.meta);f.seedCache();f.replies([reply()]);await f.c.akPollReplies();
    assert.equal(f.getWish().done,false);assert.equal(f.getWish().ak.st,"sent");assert.equal(f.reopen().getWish().done,false);
  }
  const f=fixture();f.seedCache();f.replies([reply(10,"logged","wish","other")]);await f.c.akPollReplies();assert.equal(f.getWish().done,false);
  for(const rseq of ["not-a-sequence",-1,1.5,Number.MAX_SAFE_INTEGER+1]){
    const g=fixture();g.getWish().ak.rseq=rseq;g.c.CONF.meta=copy(g.c.meta);g.seedCache();g.replies([reply()]);await g.c.akPollReplies();
    assert.equal(g.getWish().done,false);assert.equal(g.getWish().ak.st,"sent");assert.equal(g.getWish().ak.rseq,rseq);assert.equal(g.journal().cursor,10);
    const restored=g.reopen().getWish();assert.equal(restored.done,false);assert.equal(restored.ak.rseq,rseq);
  }
});

test("R2D malformed, empty, newer-format or mismatched reply journals remain byte-for-byte preserved",async()=>{
  for(const raw of ["", "{broken", "[]",JSON.stringify({v:99,owner,board,cursor:10,events:[]}),JSON.stringify({v:1,owner:"B",board,cursor:10,events:[]})]){
    const f=fixture();f.seedCache();f.storage.set(f.journalKey(),raw);f.replies([reply()]);await f.c.akPollReplies();
    assert.equal(f.storage.get(f.journalKey()),raw);assert.equal(f.getWish().done,false);assert.equal(f.storage.has(f.cursorKey()),false);assert.equal(f.reopen().getWish().done,false);
  }
});

test("R2D status-only replies preserve manual completion and local Wishlist extension fields",async()=>{
  for(const status of ["approved","pending","rejected"]){
    const f=fixture();f.getWish().done=true;f.getWish().doneAt=42;f.c.CONF.meta=copy(f.c.meta);f.seedCache();f.replies([reply(10,status)]);await f.c.akPollReplies();
    const w=f.reopen().getWish();assert.equal(w.done,true);assert.equal(w.doneAt,42);assert.equal(w.t,"Keep my title");assert.deepEqual(copy(w.extension),{keep:[1,2]});
    assert.equal(w.ak.st,status==="pending"?"sent":status);if(status==="rejected"){assert.equal(w.ak.on,false);assert.equal(w.ak.pend,false);}
  }
});

test("R2D a manual undo with the same reply sequence survives flush, offline replay and duplicate delivery",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();
  f.getWish().done=false;f.getWish().doneAt=null;f.c.saveWish();f.enableNetwork();await f.c.flushOutbox();f.c.saveCacheNow();
  const reopened=f.reopen();assert.equal(reopened.getWish().done,false);assert.equal(reopened.getWish().doneAt,null);assert.equal(reopened.getWish().ak.rseq,10);
  reopened.replies([reply()],true);await reopened.c.akPollReplies();assert.equal(reopened.getWish().done,false);assert.equal(reopened.getWish().doneAt,null);
  reopened.remote(f.getRemote());reopened.enableNetwork();await reopened.c.cloudPullEntries();assert.equal(reopened.c.entryReadApplied,1);assert.equal(reopened.getWish().done,false);
});

test("R2D cold recovery cannot publish an old reply over a later acknowledged manual undo or deletion",async()=>{
  for(const deletion of [false,true]){
    const f=fixture();f.seedCache();const before=f.storage.get(f.c.cacheKey());f.replies([reply()]);await f.c.akPollReplies();f.enableNetwork();await f.c.flushOutbox();
    assert.equal(Object.keys(f.c.outbox).length,0);assert.equal(f.getRemote().wish[0].done,true);
    f.enableNetwork(false);if(deletion)f.c.meta.wish=[];else{f.getWish().done=false;f.getWish().doneAt=null;}
    f.c.saveWish();f.enableNetwork();await f.c.flushOutbox();assert.equal(Object.keys(f.c.outbox).length,0);assert.equal(f.storage.get(f.c.cacheKey()),before);
    const authoritative=f.getRemote();if(deletion)assert.equal(authoritative.wish.length,0);else{assert.equal(authoritative.wish[0].done,false);assert.equal(authoritative.wish[0].ak.rseq,10);}
    // Cold startup has not completed its first pull. The ordinary board ACK/cache
    // gap may expose an older offline view; reply recovery must not publish it.
    const reopened=f.reopen();assert.equal(reopened.c.boardPulled,false);assert.equal(reopened.c.invPulled,false);assert.equal(reopened.writes.length,0);
    reopened.remote(authoritative);reopened.enableNetwork();await reopened.c.cloudPullEntries();await settled();await reopened.c.flushOutbox();await settled();
    const assertLaterState=items=>{const w=(items||[]).find(x=>x.id==="wish");if(deletion)assert.equal(w,undefined);else{assert(w);assert.equal(w.done,false);assert.equal(w.doneAt,null);assert.equal(w.ak.rseq,10);}};
    assert.equal(reopened.c.boardPulled,true);assertLaterState(reopened.c.meta.wish);assertLaterState(reopened.getRemote().wish);
    for(const write of reopened.writes)assertLaterState(write.row.payload.meta.wish);
  }
});

test("R2D replay overlays stale durable HELD and outbox Wishes without replacing their newer text",async()=>{
  for(const prePull of [true,false]){
    const f=fixture();f.seedCache();f.c.boardPulled=!prePull;f.getWish().t="Locally revised title";f.getWish().notes="Locally revised notes";f.c.saveWish();
    const blocked=prePull?f.c.heldKey():f.c.obKey(),before=f.storage.get(blocked),setItem=f.c.localStorage.setItem;assert(before);
    f.c.localStorage.setItem=(k,v)=>{if(k===blocked)throw Error("cannot rewrite earlier Wish intent");return setItem(k,v);};
    f.replies([reply()]);await f.c.akPollReplies();assert.equal(f.storage.get(blocked),before);
    const w=f.reopen().getWish();assert.equal(w.t,"Locally revised title");assert.equal(w.notes,"Locally revised notes");assert.equal(w.done,true);assert.equal(w.ak.rseq,10);
  }
});

test("R2D a Wishlist held before the first cache remains recoverable with its Cost reply",async()=>{
  const f=fixture();f.c.boardPulled=false;f.getWish().t="Wish before first cloud pull";f.c.saveWish();f.replies([reply()]);await f.c.akPollReplies();
  assert.equal(f.storage.has(f.c.cacheKey()),false);assert(f.storage.has(f.c.heldKey()));const w=f.reopen().getWish();
  assert.equal(w.t,"Wish before first cloud pull");assert.equal(w.done,true);assert.equal(w.ak.rseq,10);
});

test("R2D offline opening with an expired session replays only the stored owner's reply journal",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();
  f.storage.set("wf2_last_uid",owner);f.storage.set("wf2_sb_auth",JSON.stringify({user:{id:owner},refresh_token:"fixture-only"}));
  const reopened=fixture(f.storage,{owner,board},false);reopened.c.boardPulled=false;reopened.c.invPulled=false;reopened.c.session=null;reopened.c.navigator.onLine=false;reopened.c.loadOutbox();reopened.c.loadLocal();
  assert.equal(reopened.getWish().done,true);assert.equal(reopened.getWish().ak.rseq,10);assert.equal(reopened.polls.length,0);assert.equal(reopened.writes.length,0);
});

test("R2D late queued and failed sends cannot replace a newer logged or approved Cost reply",async()=>{
  for(const [status,mode] of [["logged","queued"],["approved","reject"],["logged","reject"],["rejected","reject"]]){
    const f=fixture();f.seedCache();const w=f.getWish();w.ak.pub=false;const gate=f.hold("publish"),sending=f.c.akPush(w,true);await gate.started;
    f.replies([reply(10,status)]);await f.c.akPollReplies();const after=copy(w);f.fail("publish",mode);gate.release();await sending;
    assert.equal(w.ak.st,status);assert.equal(w.ak.rseq,10);assert.equal(w.done,after.done);assert.equal(w.doneAt,after.doneAt);
    assert.equal(w.ak.pub,true);assert.equal(w.ak.pend,false);
    const restored=f.reopen().getWish();assert.equal(restored.ak.st,status);assert.equal(restored.ak.rseq,10);assert.equal(restored.done,after.done);
  }
});

test("R2D an unreadable journal or invalid scalar cursor holds replies without erasing evidence",async()=>{
  const f=fixture();f.seedCache();f.replies([reply(10,"approved")]);await f.c.akPollReplies();const before=f.storage.get(f.journalKey()),getItem=f.c.localStorage.getItem;
  f.c.localStorage.getItem=k=>{if(k===f.journalKey())throw Error("storage read denied");return getItem(k);};f.replies([reply(11,"logged")]);await f.c.akPollReplies();
  assert.equal(f.storage.get(f.journalKey()),before);assert.equal(f.storage.get(f.cursorKey()),"10");assert.equal(f.getWish().done,false);assert.equal(f.getWish().ak.st,"approved");
  for(const raw of ["", "NaN", "-1", "12.5", String(Number.MAX_SAFE_INTEGER+1)]){
    const g=fixture();g.seedCache();g.storage.set(g.cursorKey(),raw);g.replies([reply()]);await g.c.akPollReplies();
    assert.equal(g.storage.get(g.cursorKey()),raw);assert.equal(g.getWish().done,false);assert.equal(g.storage.has(g.journalKey()),false);
  }
});

const boardSlot="entry:__board";
const boardCheckpoint=(f)=>JSON.parse(f.storage.get(f.c.boardConfirmedKey())||"null");
async function uploadBoard(f){f.enableNetwork();await f.c.flushOutbox();f.enableNetwork(false);}

test("R3A acknowledged Wishlist undo and deletion survive immediate offline reopen before any cache save",async()=>{
  for(const deletion of [false,true]){
    const f=fixture();f.seedCache();const oldCache=f.storage.get(f.c.cacheKey());f.replies([reply()]);await f.c.akPollReplies();
    await uploadBoard(f);assert.equal(f.getRemote().wish[0].done,true);
    if(deletion)f.c.meta.wish=[];else{f.getWish().done=false;f.getWish().doneAt=null;}
    f.c.saveWish();await uploadBoard(f);assert.equal(Object.keys(f.c.outbox).length,0);
    assert.equal(f.storage.get(f.c.cacheKey()),oldCache);
    const reopened=f.reopen();
    assert.deepEqual(copy(reopened.c.meta.wish),f.getRemote().wish);
    if(deletion)assert.equal(reopened.getWish(),undefined);else{assert.equal(reopened.getWish().done,false);assert.equal(reopened.getWish().ak.rseq,10);}
    assert.equal(reopened.c.meta.places[0].name,"Keep place");
  }
});
test("R3A a delayed pre-write read cannot replace a later confirmed board title or persist the old title",async()=>{
  const f=fixture();f.seedCache();f.enableNetwork();const g=f.hold("pull"),pull=f.c.cloudPullEntries();await g.started;
  f.enableNetwork(false);f.getWish().t="Acknowledged title";f.c.saveWish();await uploadBoard(f);
  const fence=f.c.entryReadApplied;g.release();await pull;f.c.saveCacheNow();
  assert.equal(f.c.entryReadApplied,fence);assert.equal(f.getWish().t,"Acknowledged title");
  assert.equal(f.reopen().getWish().t,"Acknowledged title");assert.equal(f.getRemote().wish[0].t,"Acknowledged title");
});
test("R3A board confirmation and target order survive before inventory or a complete cache",async()=>{
  const f=fixture();f.c.invPulled=false;f.getWish().notes="Acknowledged offline note";
  f.c.targetOrder=["goal-2","goal-1"];f.c.saveWish();await uploadBoard(f);
  assert.equal(f.storage.has(f.c.cacheKey()),false);assert.equal(f.storage.has(f.c.obKey()),false);
  const reopened=f.reopen();assert.equal(reopened.getWish().notes,"Acknowledged offline note");
  assert.deepEqual(copy(reopened.c.targetOrder),["goal-2","goal-1"]);assert.equal(reopened.c.meta.unrelated.keep,true);
});
test("R3A dirty keys and immutable operation payload exist before first dispatch",async()=>{
  const f=fixture();f.seedCache();f.enableNetwork();const g=f.hold("write");
  f.getWish().t="First submitted";f.c.saveWish();await g.started;
  const op=f.c.outbox[boardSlot],stored=JSON.parse(f.storage.get(f.c.obKey()))[boardSlot];
  assert(op.boardOpId);assert.deepEqual(copy(op.dk),["wish"]);assert.deepEqual(stored,copy(op));
  f.getWish().t="Second edit";f.c.saveWish();
  assert.equal(op.row.payload.meta.wish[0].t,"First submitted");assert.notEqual(f.c.outbox[boardSlot].boardOpId,op.boardOpId);
  assert.equal(f.writes[0].token,"Bearer token-A");g.release();await settled();
  assert.equal(f.getRemote().wish[0].t,"First submitted");assert.equal(boardCheckpoint(f).snapshot.meta.wish[0].t,"First submitted");
  assert.equal(f.reopen().getWish().t,"Second edit");await f.c.flushOutbox();
  assert.equal(f.reopen().getWish().t,"Second edit");
});
test("R3A failure to persist the board queue prevents network dispatch",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="Pending";f.c.saveWish();
  const put=f.c.localStorage.setItem;f.c.localStorage.setItem=(k,v)=>{if(k===f.c.obKey())throw Error("queue quota");return put(k,v)};
  await uploadBoard(f);assert.equal(f.writes.length,0);assert(f.c.outbox[boardSlot]);
  assert.equal(f.getRemote().wish[0].t,"Keep my title");assert.equal(f.reopen().getWish().t,"Pending");
  f.c.localStorage.setItem=put;await uploadBoard(f);assert.equal(f.reopen().getWish().t,"Pending");
});
test("R3A confirmation failure after upload retains the operation until durable retry",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="Server accepted";f.c.saveWish();
  const put=f.c.localStorage.setItem,ck=f.c.boardConfirmedKey();f.c.localStorage.setItem=(k,v)=>{if(k===ck)throw Error("checkpoint quota");return put(k,v)};
  await uploadBoard(f);assert.equal(f.getRemote().wish[0].t,"Server accepted");
  assert(f.c.outbox[boardSlot]);assert(f.storage.has(f.c.obKey()));assert.equal(f.storage.has(ck),false);
  assert.equal(f.reopen().getWish().t,"Server accepted");f.c.localStorage.setItem=put;await uploadBoard(f);
  assert.equal(Object.keys(f.c.outbox).length,0);assert.equal(f.reopen().getWish().t,"Server accepted");
});
test("R3A checkpoint precedes dequeue and failed cleanup cannot replay an acknowledged old wish",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="First confirmation";f.c.saveWish();
  let durable=false;const remove=f.c.localStorage.removeItem;
  f.c.localStorage.removeItem=k=>{if(k===f.c.obKey()){durable=boardCheckpoint(f)?.snapshot.meta.wish[0].t==="First confirmation";throw Error("dequeue unavailable");}return remove(k)};
  await uploadBoard(f);assert.equal(durable,true);assert(f.storage.has(f.c.obKey()));
  const reopened=f.reopen();assert.equal(reopened.getWish().t,"First confirmation");assert.equal(reopened.c.outbox[boardSlot],undefined);
  const remote=f.getRemote();remote.wish[0].t="Newer cloud title";reopened.remote(remote);reopened.enableNetwork();
  await reopened.c.cloudPullEntries();await reopened.c.flushOutbox();
  assert.equal(reopened.writes.length,0);assert.equal(reopened.reopen().getWish().t,"Newer cloud title");
});
test("R3A a successor that failed its own outbox save is recovered by the predecessor confirmation",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="First";f.c.saveWish();const h=f.hold("write");
  f.enableNetwork();const send=f.c.flushOutbox();await h.started;const put=f.c.localStorage.setItem;
  f.c.localStorage.setItem=(k,v)=>{if(k===f.c.obKey())throw Error("outbox quota");return put(k,v)};
  f.getWish().t="Successor";f.getWish().notes="Keep new input";f.c.saveWish();
  const next=copy(f.c.outbox[boardSlot]);h.release();await send;
  assert.equal(f.getRemote().wish[0].t,"First");assert.equal(boardCheckpoint(f).after.op.boardOpId,next.boardOpId);
  const reopened=f.reopen();assert.deepEqual(copy(reopened.c.outbox[boardSlot]),next);assert.equal(reopened.getWish().t,"Successor");assert.equal(reopened.getWish().notes,"Keep new input");
});
test("R3A acknowledged metadata and newer authoritative refreshes update only ordinary board fields",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="First";f.c.saveWish();await uploadBoard(f);
  const remote=f.getRemote();remote.wish=[];remote.unrelated={remote:true};f.remote(remote);
  f.enableNetwork();await f.c.cloudPullEntries();f.enableNetwork(false);
  assert.equal(f.getWish(),undefined);assert.deepEqual(copy(f.reopen().c.meta.unrelated),{remote:true});
  assert.equal(f.reopen().getWish(),undefined);
});
test("R3A a failed fresh checkpoint write keeps earlier offline confirmation and can retry",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="First";f.c.saveWish();await uploadBoard(f);
  const ck=f.c.boardConfirmedKey(),before=f.storage.get(ck),remote=f.getRemote();remote.wish[0].t="Remote later";f.remote(remote);
  const put=f.c.localStorage.setItem;f.c.localStorage.setItem=(k,v)=>{if(k===ck)throw Error("quota");return put(k,v)};
  f.enableNetwork();await f.c.cloudPullEntries();assert.equal(f.storage.get(ck),before);assert.equal(f.getWish().t,"First");
  f.c.localStorage.setItem=put;await f.c.cloudPullEntries();assert.equal(f.reopen().getWish().t,"Remote later");
});
test("R3A late board response stays in its originating account and board",async()=>{
  for(const next of [{owner:"B",board},{owner,board:"other"}]){
    const f=fixture();f.seedCache();f.getWish().t="Original owner";f.c.saveWish();
    const ck=f.c.boardConfirmedKey(),q=f.c.obKey(),h=f.hold("write");f.enableNetwork();const send=f.c.flushOutbox();await h.started;
    const stored=f.storage.get(q);f.switch(next.owner,next.board);h.release();await send;
    assert.equal(f.storage.has(ck),false);assert.equal(f.storage.has(f.c.boardConfirmedKey()),false);
    assert.equal(f.storage.get(q),stored);assert.equal(f.c.meta.wish,undefined);
  }
});
test("R3A invalid or foreign checkpoint evidence is preserved and blocks board replay",async()=>{
  for(const bad of ["","{broken",JSON.stringify({v:99}),JSON.stringify({v:1,owner:"B",board,snapshot:{meta:{},targetOrder:[]},before:null,after:null})]){
    const f=fixture();f.seedCache();f.getWish().t="Pending";f.c.saveWish();const ck=f.c.boardConfirmedKey();f.storage.set(ck,bad);
    const q=f.storage.get(f.c.obKey());await uploadBoard(f);
    assert.equal(f.writes.length,0);assert.equal(f.storage.get(ck),bad);assert.equal(f.storage.get(f.c.obKey()),q);assert(f.c.outbox[boardSlot]);
  }
});
test("R3A confirmed queue identity does not consume a later identical explicit edit",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="Same title";f.c.saveWish();await uploadBoard(f);
  const before=boardCheckpoint(f).before.op.boardOpId;
  f.getWish().t="Temporary change";f.c.saveWish();f.getWish().t="Same title";f.c.saveWish();
  const current=f.c.outbox[boardSlot];assert.notEqual(current.boardOpId,before);
  const reopened=f.reopen();assert.equal(reopened.c.outbox[boardSlot].boardOpId,current.boardOpId);
  // Same cloud as before the reload; an unrelated value there would be another device's edit (v221).
  reopened.remote(f.getRemote());reopened.enableNetwork();await reopened.c.cloudPullEntries();await reopened.c.flushOutbox();
  assert.equal(reopened.writes.length,1);assert.equal(reopened.getRemote().wish[0].t,"Same title");
});
test("R3A pending removal of an ordinary metadata key survives offline reopening",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="First";f.c.saveWish();await uploadBoard(f);
  delete f.c.meta.unrelated;f.c.saveWish();const reopened=f.reopen();
  assert.equal(Object.prototype.hasOwnProperty.call(reopened.c.meta,"unrelated"),false);
  assert(reopened.c.outbox[boardSlot].dk.includes("unrelated"));
});
test("R3A confirmation retains no Vault or Chats record bodies during legacy migration",async()=>{
  const f=fixture();f.seedCache();f.c.recMigrating=true;f.c.meta.cvault=[{id:"v",secret:"private-vault-fixture"}];f.c.meta.cchats=[{id:"c",body:"private-chat-fixture"}];
  f.getWish().t="Migration board";f.c.saveWish();
  // The queued snapshot already includes the migration record bodies.
  // Disable the unrelated post-flush record-migration follow-up in this fixture.
  f.c.recMigrating=false;await uploadBoard(f);
  const raw=f.storage.get(f.c.boardConfirmedKey());assert(raw);assert(!raw.includes("private-vault-fixture"));assert(!raw.includes("private-chat-fixture"));
  assert.equal(f.getRemote().cvault[0].secret,"private-vault-fixture");assert.equal(f.getRemote().cchats[0].body,"private-chat-fixture");
});

test("R3A reconnect in an already loaded page repairs failed durable dequeue before rebasing a board read",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="Acknowledged first";f.c.saveWish();
  const remove=f.c.localStorage.removeItem;f.c.localStorage.removeItem=k=>{if(k===f.c.obKey())throw Error("dequeue unavailable");return remove(k)};
  await uploadBoard(f);assert.equal(f.c.outbox[boardSlot],undefined);assert(f.storage.has(f.c.obKey()));
  const remote=f.getRemote();remote.wish[0].t="Newer cloud";f.remote(remote);f.c.localStorage.removeItem=remove;
  f.c.loadOutbox();assert(f.c.outbox[boardSlot]);const writes=f.writes.length;
  f.enableNetwork();await f.c.cloudPullEntries();await f.c.flushOutbox();
  assert.equal(f.c.outbox[boardSlot],undefined);assert.equal(f.writes.length,writes);
  assert.equal(f.getWish().t,"Newer cloud");assert.equal(f.reopen().getWish().t,"Newer cloud");
});
test("R3A board reads started during an active send do not rewrite its pending snapshot",async()=>{
  const f=fixture();f.seedCache();f.getWish().t="In flight";f.c.saveWish();
  const g=f.hold("write");f.enableNetwork();const send=f.c.flushOutbox();await g.started;
  const pending=copy(f.c.outbox[boardSlot]),reads=f.reads.length;await f.c.cloudPullEntries();
  assert.equal(f.reads.length,reads);assert.deepEqual(copy(f.c.outbox[boardSlot]),pending);
  g.release();await send;assert.equal(f.reopen().getWish().t,"In flight");
  const remote=f.getRemote();remote.wish[0].t="Fresh after acknowledgment";f.remote(remote);
  await f.c.cloudPullEntries();assert.equal(f.getWish().t,"Fresh after acknowledgment");
});

test("R3C an interrupted counted board read cannot change a durable Wishlist confirmation or Cost reply journal",async()=>{
  const f=fixture();f.seedCache();f.replies([reply()]);await f.c.akPollReplies();await uploadBoard(f);
  f.getWish().done=false;f.getWish().doneAt=null;f.c.saveWish();await uploadBoard(f);
  const before=copy(Object.fromEntries(f.storage)),local=copy(f.c.meta),ack=boardCheckpoint(f);
  const original=f.c.sb.from;let calls=0;f.c.sb.from=table=>{
    if(table!=="weekly_focus_entries")return original(table);
    const q={select(){return q},eq(){return q},order(){return q},setHeader(){return q},range(){
      calls++;return Promise.resolve(calls===1?{data:[{user_id:owner,board_id:board,item_key:"__board",payload:{meta:{wish:[]},targetOrder:[]}}],count:2,error:null}:{error:Error("interrupted")});
    }};return q;
  };
  f.enableNetwork();assert.equal(await f.c.cloudPullEntries(),false);
  assert.deepEqual(copy(f.c.meta),local);assert.deepEqual(Object.fromEntries(f.storage),before);
  assert.deepEqual(boardCheckpoint(f),ack);assert.equal(f.reopen().getWish().done,false);
});
