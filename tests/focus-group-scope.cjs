const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("js/weekly-focus-app.js", "utf8");
const part = (a,b) => {
  const start=source.indexOf(a),end=source.indexOf(b,start+a.length);
  assert(start>=0 && end>start, a); return source.slice(start,end);
};
const plain = value => JSON.parse(JSON.stringify(value));
const key = (owner,board) => "wf_fg_scope:"+JSON.stringify([owner,board]);
const appId="app:shared", gid="g_shared";
const group=(name,archived=false)=>({id:gid,name,archived_at:archived?"2026-11-29":null});
const cache=(name,archived=false,collapsed=false)=>({v:1,groups:[group(name,archived)],map:{[appId]:[gid]},collapsed:{[gid]:collapsed}});
const pending=(name,board="same",owner)=>({table:"weekly_focus_groups",row:{board_id:board,...(owner?{user_id:owner}:{}),id:gid,name}});
function context(storage=new Map()) {
  const elements={fgSheet:{classList:{open:false,add(){this.open=true},remove(){this.open=false}}},fgsHead:{textContent:""},fgsBody:{textContent:""}};
  const c={
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    document:{},window:{},console:{warn(){},info(){}},cloud:{board:"same"},session:null,
    navigator:{onLine:true},lastUid:"A",boardScope:0,STALE:false,flushing:false,
    synced0:true,offlineOpened:true,localLoaded:false,outbox:{},sb:null,
    weekDraftSelections:new Map(),weekOwnedDrafts:new Map(),weekRecent:new Map(),treeOpen:new Map(),closeReminderEditor(){},resetReminderStatuses(){},
    state:{apps:[],study:[],office:[]},itemIndex:{},rebuildIndex(){},entries:{},meta:{},targetOrder:[],
    TASK_LOCKS:{},detailOpen:{},invTs:"",invPulled:false,firstPull:true,boardU:0,lastCloudSig:"",boardPulled:false,boardDirty:false,
    REC_SIG:{},recMigrating:false,TRASH:{},HELD:{},CONF:{},SEEN:{},
    weekSelection:null,weekSaving:false,weekLegacyBlocked:false,
    $:id=>elements[id],signedIn(){return !!(c.session&&c.session.user)},
    storedUid:()=>storage.get("storedOwner")||null,offlineKnown(){return !c.session&&!c.navigator.onLine&&!!c.storedUid()},
    obUid:()=>c.session?c.session.user.id:c.lastUid,
    load(k){return JSON.parse(storage.get(k)||"null")||{}},
    itemById:id=>id===appId?{id}:null,uid:()=>"new",
    nowISO:()=>"2026-11-29T00:00:00Z",toast(){},renderAll(){},pruneTargets(){},save(){},cloudPushBoard(){},
    queue(q,op){c.outbox[q]=op},syncReady(){return !!(c.sb&&c.session)},syncRender(){c.renders++},renders:0,
    saveOutbox:()=>true,saveCache(){},updateCloudStatus(){},taskWriteIssue:()=>"",OB_ERR:null,
    BOARD_ITEM:"__board",TL_ITEM:"__timeline",IB_ITEM:"__inbox",heldClear(){},deep:plain,
    elements,storage
  };
  vm.createContext(c);
  for(const [a,b] of [
    ["  var FG = ","  /* ---------------- subtask progress"],
    ["  function fgCreate(name)","  /* v90a"],
    ["  var FGS = ","  function fgsApps()"],
    ["  function closeFgSheet()","  function paintFgSheet()"],
    ["  var FG_PEEK = ","  function fgAuto("],
    ["  var RM_JOURNAL =","  function pendingCount("],
    ["  async function flushOutbox()","  function boardSig()"],
    ["  function fgPushGroup(g)","  // Preserve in-progress typing"],
    ["  function resetBoardState()","  var lastUid ="]
  ]) vm.runInContext(part(a,b),c);
  return c;
}
function signIn(c,owner,board="same") {
  c.resetBoardState(); c.session={user:{id:owner}}; c.lastUid=owner;c.cloud.board=board;c.fgLoadLocal();
}
function db(groups,members,opts={}) {
  const reads=[],writes=[];
  return {reads,writes,from(table){
    return {select(columns,options){
      const filters={},order=[];let bounds=null;
      const q={eq(field,value){filters[field]=value;return q},
        order(field,settings){order.push(field);assert.equal(settings?.ascending,true);return q},
        range(from,to){bounds=[from,to];return q},
        then(ok,bad){return Promise.resolve().then(async()=>{
          const all=(table==="weekly_focus_groups"?groups:members).slice();
          all.sort((a,b)=>{for(const k of order){if(a[k]<b[k])return -1;if(a[k]>b[k])return 1;}return 0});
          const from=bounds?bounds[0]:0,to=bounds?bounds[1]+1:all.length;
          const query={table,filters:{...filters},order:order.slice(),range:bounds, count:options?.count??null};
          reads.push(query);
          const result={data:plain(all.slice(from,Math.min(to,from+(opts.cap??1000)))),count:all.length,error:null};
          if(opts.page){const override=await opts.page(query,result,reads.length);if(override!==undefined)return override;}
          return result;
        }).then(ok,bad)}};
      return q;
    },async upsert(row){writes.push({table,row:plain(row)});return {error:null}},delete(){return {async match(row){writes.push({table,delete:plain(row)});return {error:null}}}}};
  }};
}
function gate(){
  let release,hit;
  const started=new Promise(r=>hit=r),wait=new Promise(r=>release=r);
  return {started,wait,release,hit};
}
const largeGroups=n=>Array.from({length:n},(_,i)=>({id:"g_"+String(i).padStart(5,"0"),name:"Group "+i,ord:i}));
const largeMembers=groups=>groups.map(g=>({item_key:appId,group_id:g.id}));
test("unassigned legacy group/cache and collapsed navigation never load before or after sign-in",()=>{
  const old=JSON.stringify(cache("private A",true,true)), oldNav=JSON.stringify({[gid]:true});
  const c=context(new Map([["wf_fg_cache",old],["wf_fg_collapsed",oldNav]]));
  assert.equal(c.FG.groups.length,0);assert.equal(c.fgArchived(appId),false);
  signIn(c,"B");assert.equal(c.FG.groups.length,0);assert.equal(c.fgCanEdit(),false);
  c.fgSaveLocal();assert.equal(c.storage.has(key("B","same")),false);
  assert.equal(c.storage.get("wf_fg_cache"),old);assert.equal(c.storage.get("wf_fg_collapsed"),oldNav);
  assert.equal(c.fgCreate("unauthorized"),null);assert.deepEqual(Object.keys(c.outbox),[]);
});
test("account and board transitions reset every group navigation surface and restore only the matching cache",()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("A archived",true,true))],
    [key("B","same"),JSON.stringify(cache("B active"))],[key("A","other"),JSON.stringify(cache("A other"))]]));
  signIn(c,"A");assert.equal(c.fgArchived(appId),true);assert.equal(c.FG_COLL[gid],true);
  c.FG_OPEN=appId;c.FG_ARCH_OPEN=true;c.FG_PEEK[gid]=true;c.FGS={open:true,gid,q:"private search",ung:true};
  c.elements.fgSheet.classList.open=true;c.elements.fgsHead.textContent="A private";c.elements.fgsBody.textContent="A member";
  signIn(c,"B");assert.equal(c.FG.groups[0].name,"B active");assert.equal(c.fgArchived(appId),false);
  assert.equal(c.FG_COLL[gid],false);assert.equal(c.FG_OPEN,null);assert.equal(c.FG_ARCH_OPEN,false);assert.deepEqual(plain(c.FG_PEEK),{});
  assert.deepEqual(plain(c.FGS),{open:false,gid:null,q:"",ung:false});assert.equal(c.elements.fgSheet.classList.open,false);
  assert.equal(c.elements.fgsHead.textContent,"");assert.equal(c.elements.fgsBody.textContent,"");
  signIn(c,"A","other");assert.equal(c.FG.groups[0].name,"A other");
  signIn(c,"A");assert.equal(c.FG.groups[0].name,"A archived");assert.equal(c.fgArchived(appId),true);
  c.session=null;c.resetBoardState();assert.equal(c.FG.groups.length,0);assert.equal(c.fgArchived(appId),false);
  assert.equal(c.storage.size,3);
});
test("expired-session offline reopen uses the stored auth owner, not last UID; unknown owner gets nothing",()=>{
  const storage=new Map([[key("A","same"),JSON.stringify(cache("A archived",true))],[key("B","same"),JSON.stringify(cache("B active"))],["storedOwner","B"]]);
  const c=context(storage);c.navigator.onLine=false;c.lastUid="A";
  c.fgLoadLocal();assert.equal(c.FG.groups[0].name,"B active");assert.equal(c.fgCanEdit(),false);
  c.lastUid="B";assert.equal(c.fgCanEdit(),true);
  storage.delete("storedOwner");c.fgLoadLocal();assert.equal(c.FG.groups.length,0);assert.equal(c.fgCanEdit(),false);
});
test("offline replay overlays owner/board-qualified pending groups, memberships and deletes without consuming outbox",()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("old"))]]));
  c.session={user:{id:"A"}};
  c.outbox={
    ["fg:"+gid]:pending("pending rename"),
    "fg:g_new":{table:"weekly_focus_groups",row:{user_id:"A",board_id:"same",id:"g_new",name:"new"}},
    ["fgm:"+appId+"|"+gid]:{table:"weekly_focus_group_apps",method:"delete",match:{board_id:"same",item_key:appId,group_id:gid}},
    ["fgm:"+appId+"|g_new"]:{table:"weekly_focus_group_apps",row:{board_id:"same",item_key:appId,group_id:"g_new"}},
    "fg:wrong":{table:"weekly_focus_groups",row:{user_id:"B",board_id:"same",id:"wrong",name:"foreign"}},
    "fg:wrongboard":{table:"weekly_focus_groups",row:{board_id:"other",id:"wrongboard",name:"foreign board"}}
  };
  const before=plain(c.outbox);c.fgLoadLocal();
  assert.deepEqual(plain(c.FG.groups.map(g=>g.name)),["pending rename","new"]);
  assert.deepEqual(plain(c.fgIds(appId)),["g_new"]);assert.deepEqual(plain(c.outbox),before);
  c.outbox["fg:g_new"]={table:"weekly_focus_groups",method:"delete",match:{board_id:"same",id:"g_new"}};
  c.fgLoadLocal();assert.deepEqual(plain(c.fgIds(appId)),[]);assert.equal(c.fgById("g_new"),null);
});
test("first successful empty pull establishes only its scope; group writes carry explicit owner and board",async()=>{
  const c=context();signIn(c,"B","other");
  c.sb=db([],[]);await c.cloudPullGroups();
  assert.equal(c.fgCanEdit(),true);assert.deepEqual(JSON.parse(c.storage.get(key("B","other"))).groups,[]);
  assert.deepEqual(plain(c.sb.reads),[
    {table:"weekly_focus_groups",filters:{user_id:"B",board_id:"other"},order:["id"],range:[0,499],count:"exact"},
    {table:"weekly_focus_group_apps",filters:{user_id:"B",board_id:"other"},order:["item_key","group_id"],range:[0,499],count:"exact"}
  ]);
  const g=c.fgCreate("my group");assert(g);
  assert.equal(c.fgSet(appId,g.id,true),true);c.fgArchive(g,true);assert.equal(c.fgArchived(appId),true);
  c.fgArchive(g,false);assert.equal(c.fgArchived(appId),false);
  assert.equal(c.outbox["fg:"+g.id].row.user_id,"B");assert.equal(c.outbox["fg:"+g.id].row.board_id,"other");
  assert.equal(c.outbox["fgm:"+appId+"|"+g.id].row.user_id,"B");
  await c.flushOutbox();assert.equal(c.sb.writes.length,2);
  assert(c.sb.writes.every(w=>w.row.user_id==="B"&&w.row.board_id==="other"));
  c.fgDelete(g);assert.equal(c.fgById(g.id),null);assert.deepEqual(plain(c.fgIds(appId)),[]);
  await c.flushOutbox();assert.equal(c.sb.writes[2].delete.user_id,"B");assert.equal(c.sb.writes[2].delete.board_id,"other");
  assert.equal(c.storage.has(key("A","same")),false);
});
test("a wrong-scope queued group operation is held unsent, never relabeled to the active account",async()=>{
  const c=context(new Map([[key("B","same"),JSON.stringify(cache("B"))]]));signIn(c,"B");
  c.sb=db([],[]);c.outbox["fg:bad"]=pending("foreign","other","A");
  const before=plain(c.outbox);await c.flushOutbox();
  assert.equal(c.sb.writes.length,0);assert.deepEqual(plain(c.outbox),before);
});
test("late first or second group query cannot change the next account/board or its cache",async()=>{
  for(const step of [1,2]){
    const c=context(new Map([[key("A","same"),JSON.stringify(cache("A"))],[key("B","same"),JSON.stringify(cache("B"))]]));
    signIn(c,"A");const g=gate();
    c.sb=db([group("A delayed")],[{item_key:appId,group_id:gid}],{page:async(q,r,n)=>{
      if(n===step){g.hit();await g.wait;}return r;
    }});
    const pull=c.cloudPullGroups();await g.started;signIn(c,"B");
    const before=c.storage.get(key("B","same"));g.release();
    await pull;assert.equal(c.FG.groups[0].name,"B");assert.equal(c.storage.get(key("B","same")),before);
    assert.equal(c.renders,0);
  }
});
test("a group pull begun before a local mutation cannot replace its cache, even after queue acknowledgment",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("A"))]]));signIn(c,"A");
  const hold=gate(),remote=db([group("old remote")],[],{page:async(q,r,n)=>{if(n===1){hold.hit();await hold.wait;}return r}});
  c.sb=remote;const pull=c.cloudPullGroups();await hold.started;
  const g=c.fgById(gid);g.name="new local";c.fgPushGroup(g);await c.flushOutbox();
  assert.deepEqual(Object.keys(c.outbox),[]);hold.release();await pull;
  assert.equal(c.FG.groups[0].name,"new local");assert.equal(JSON.parse(c.storage.get(key("A","same"))).groups[0].name,"new local");
});
test("failed membership query preserves the complete previous snapshot and never writes partial results",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("A",true))]]));signIn(c,"A");
  c.sb=db([group("new")],[],{page(q,r){return q.table==="weekly_focus_group_apps"?{error:Error("offline")}:r}});
  const before=c.storage.get(key("A","same"));await c.cloudPullGroups();
  assert.equal(c.fgArchived(appId),true);assert.equal(c.FG.groups[0].name,"A");assert.equal(c.storage.get(key("A","same")),before);
});

test("R2E retrieves more than 1000 groups and memberships without overwriting a complete cache with a prefix",async()=>{
  const groups=largeGroups(1201),members=largeMembers(groups);
  members.push({item_key:"app:other",group_id:groups[0].id},{item_key:"app:other",group_id:groups[1200].id});
  const saved={v:1,groups,map:{[appId]:groups.map(g=>g.id),"app:other":[groups[0].id,groups[1200].id]},collapsed:{}};
  const c=context(new Map([[key("A","same"),JSON.stringify(saved)]]));signIn(c,"A");
  c.sb=db(groups.slice().reverse(),members.slice().reverse());await c.cloudPullGroups();
  assert.equal(c.FG.groups.length,1201);assert.equal(c.fgIds(appId).length,1201);
  assert.deepEqual(plain(c.fgIds(appId)),groups.map(g=>g.id));
  assert.deepEqual(plain(c.fgIds("app:other")),[groups[0].id,groups[1200].id]);
  assert.deepEqual(c.sb.reads.map(q=>q.range[0]),[0,500,1000,0,500,1000]);
  for(const q of c.sb.reads){
    assert.deepEqual(q.filters,{user_id:"A",board_id:"same"});
    assert.equal(q.count,"exact");
    assert.deepEqual(q.order,q.table==="weekly_focus_groups"?["id"]:["item_key","group_id"]);
    assert.equal(q.range[1]-q.range[0],499);
  }
  const restored=context(c.storage);signIn(restored,"A");
  assert.equal(restored.FG.groups.length,1201);assert.equal(restored.fgIds(appId).length,1201);
});
test("R2E shorter server caps and exact-multiple totals do not truncate the next page",async()=>{
  const groups=largeGroups(1000),members=largeMembers(groups);
  for(const cap of [137,250,500]){
    const c=context();signIn(c,"A");c.sb=db(groups.slice().reverse(),members.slice().reverse(),{cap});
    await c.cloudPullGroups();assert.equal(c.FG.groups.length,1000);assert.equal(c.fgIds(appId).length,1000);
    const offsets=c.sb.reads.filter(q=>q.table==="weekly_focus_group_apps").map(q=>q.range[0]);
    assert.deepEqual(offsets,Array.from({length:Math.ceil(1000/cap)},(_,i)=>i*cap));
  }
});
test("R2E later page failure in either table retains memory and the prior complete cache",async()=>{
  const groups=largeGroups(1201),members=largeMembers(groups);
  for(const table of ["weekly_focus_groups","weekly_focus_group_apps"]){
    const c=context(new Map([[key("A","same"),JSON.stringify(cache("last complete",true,true))]]));signIn(c,"A");
    const before=c.storage.get(key("A","same")),memory=plain([c.FG.groups,c.FG.map]);
    c.sb=db(groups,members,{page(q,r){if(q.table===table&&q.range[0]===500)return {error:Error("interrupted")};return r;}});
    await c.cloudPullGroups();assert.deepEqual(plain([c.FG.groups,c.FG.map]),memory);
    assert.equal(c.storage.get(key("A","same")),before);assert.equal(c.renders,0);assert.equal(c.FG_READY,true);
    c.sb=db(groups,members);await c.cloudPullGroups();
    assert.equal(c.FG.groups.length,1201);assert.equal(c.fgIds(appId).length,1201);assert.equal(c.renders,1);
  }
});
test("R2E incomplete, inconsistent, duplicate or invalid pages and orphan memberships hold the last snapshot",async()=>{
  const groups=largeGroups(1201),members=largeMembers(groups);
  const bad=[
    r=>({...r,count:null}),r=>({...r,count:r.count+1}),r=>({...r,data:[]}),
    r=>({...r,data:null}),r=>({...r,data:[members[0],...r.data.slice(1)]}),
    r=>({...r,data:[{item_key:null,group_id:groups[0].id},...r.data.slice(1)]}),
    r=>({...r,data:[{item_key:appId,group_id:"missing-group"},...r.data.slice(1)]})
  ];
  for(const corrupt of bad){
    const c=context(new Map([[key("A","same"),JSON.stringify(cache("kept"))]]));signIn(c,"A");
    const before=c.storage.get(key("A","same"));c.sb=db(groups,members,{page(q,r){
      return q.table==="weekly_focus_group_apps"&&q.range[0]===500?corrupt(r):r;
    }});
    await c.cloudPullGroups();assert.equal(c.FG.groups[0].name,"kept");
    assert.equal(c.storage.get(key("A","same")),before);assert.equal(c.renders,0);
  }
});
test("R2E a failed first refresh never establishes an editable partial cache",async()=>{
  const groups=largeGroups(1201),members=largeMembers(groups),c=context();signIn(c,"A");
  c.sb=db(groups,members,{page(q,r){return q.table==="weekly_focus_group_apps"&&q.range[0]===500?{error:Error("offline")}:r}});
  await c.cloudPullGroups();assert.equal(c.FG.groups.length,0);assert.equal(c.FG_READY,false);
  assert.equal(c.fgCanEdit(),false);assert.equal(c.storage.has(key("A","same")),false);
});
test("R2E a local edit and its acknowledgment during a later membership page invalidate the whole refresh",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("prior"))]]));signIn(c,"A");
  const groups=[group("old remote"),...largeGroups(1201)],members=largeMembers(groups),hold=gate();
  c.sb=db(groups,members,{page:async(q,r)=>{if(q.table==="weekly_focus_group_apps"&&q.range[0]===500){hold.hit();await hold.wait;}return r}});
  const pulling=c.cloudPullGroups();await hold.started;
  const g=c.fgById(gid);g.name="local edit";c.fgPushGroup(g);c.fgSet(appId,gid,false);
  await c.flushOutbox();assert.equal(Object.keys(c.outbox).length,0);
  const before=c.storage.get(key("A","same"));hold.release();await pulling;
  assert.equal(c.fgById(gid).name,"local edit");assert.equal(c.fgHas(appId,gid),false);
  assert.equal(c.storage.get(key("A","same")),before);assert.equal(c.renders,0);
});
test("R2E pre-existing pending group and membership edits overlay a complete refresh and survive reopening",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("old"))]]));signIn(c,"A");
  const groups=[group("remote"),...largeGroups(1201)],members=largeMembers(groups);
  c.outbox={["fg:"+gid]:pending("pending rename","same","A"),
    ["fgm:"+appId+"|"+gid]:{table:"weekly_focus_group_apps",method:"delete",match:{user_id:"A",board_id:"same",item_key:appId,group_id:gid}}};
  const pendingBefore=plain(c.outbox);c.sb=db(groups,members);
  await c.cloudPullGroups();assert.equal(c.FG.groups.length,1202);assert.equal(c.fgById(gid).name,"pending rename");
  assert.equal(c.fgHas(appId,gid),false);assert.equal(c.fgIds(appId).length,1201);
  assert.deepEqual(plain(c.outbox),pendingBefore);
  const reopened=context(c.storage);signIn(reopened,"A");assert.equal(reopened.fgById(gid).name,"pending rename");
  assert.equal(reopened.fgIds(appId).length,1201);
});
test("R2E a later-page response cannot overwrite another account or board or a newer refresh",async()=>{
  for(const next of [{owner:"B",board:"same"},{owner:"A",board:"other"},null]){
    const c=context(new Map([[key("A","same"),JSON.stringify(cache("prior"))],
      [key("B","same"),JSON.stringify(cache("B"))],[key("A","other"),JSON.stringify(cache("other"))]]));signIn(c,"A");
    const groups=largeGroups(1201),hold=gate();
    c.sb=db(groups,largeMembers(groups),{page:async(q,r)=>{if(q.table==="weekly_focus_group_apps"&&q.range[0]===500){hold.hit();await hold.wait;}return r}});
    const pulling=c.cloudPullGroups();await hold.started;
    if(next)signIn(c,next.owner,next.board);
    else {c.sb=db([group("newer")],[{item_key:appId,group_id:gid}]);await c.cloudPullGroups();}
    const scopeKey=key(next?.owner??"A",next?.board??"same"),before=c.storage.get(scopeKey);
    const expected=next?(next.owner==="B"?"B":"other"):"newer";
    hold.release();await pulling;assert.equal(c.FG.groups[0].name,expected);assert.equal(c.storage.get(scopeKey),before);
    if(next)assert.equal(JSON.parse(c.storage.get(key("A","same"))).groups[0].name,"prior");
  }
});
test("R2E failed replacement-cache persistence retains the previous complete view and supports retry",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("kept",true,true))]]));signIn(c,"A");
  const groups=largeGroups(1201),before=c.storage.get(key("A","same")),put=c.localStorage.setItem;
  c.sb=db(groups,largeMembers(groups));c.localStorage.setItem=()=>{throw Error("quota")};
  await c.cloudPullGroups();assert.equal(c.FG.groups[0].name,"kept");assert.equal(c.fgArchived(appId),true);
  assert.equal(c.storage.get(key("A","same")),before);assert.equal(c.renders,0);
  c.localStorage.setItem=put;await c.cloudPullGroups();
  assert.equal(c.FG.groups.length,1201);assert.equal(c.fgIds(appId).length,1201);
  assert.equal(JSON.parse(c.storage.get(key("A","same"))).groups.length,1201);
});
test("R2E complete empty membership refresh can remove previously cached memberships",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("old",true))]]));signIn(c,"A");
  c.sb=db([group("still exists")],[]);await c.cloudPullGroups();
  assert.equal(c.FG.groups[0].name,"still exists");assert.equal(c.fgIds(appId).length,0);
  assert.deepEqual(JSON.parse(c.storage.get(key("A","same"))).map,{});
});
