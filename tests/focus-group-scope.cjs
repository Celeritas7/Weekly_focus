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
    weekDraftSelections:new Map(),weekOwnedDrafts:new Map(),weekRecent:new Map(),treeOpen:new Map(),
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
function db(groups,members) {
  const reads=[],writes=[];
  return {reads,writes,from(table){
    return {select(){
      const filters={};return {eq(field,value){
        filters[field]=value;
        if(field==="board_id"){reads.push({table,filters:{...filters}});return Promise.resolve({data:table==="weekly_focus_groups"?groups:members,error:null});}
        return this;
      }};
    },async upsert(row){writes.push({table,row:plain(row)});return {error:null}},delete(){return {async match(row){writes.push({table,delete:plain(row)});return {error:null}}}}};
  }};
}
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
    {table:"weekly_focus_groups",filters:{user_id:"B",board_id:"other"}},
    {table:"weekly_focus_group_apps",filters:{user_id:"B",board_id:"other"}}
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
    signIn(c,"A");let release,started;const gate=new Promise(r=>release=r),ready=new Promise(r=>started=r);
    let calls=0;c.sb={from(){return {select(){return {eq(field){if(field!=="board_id")return this;calls++;
      if(calls===step){started();return gate;}return Promise.resolve({data:[group("A delayed")],error:null});
    }}}}}};
    const pull=c.cloudPullGroups();await ready;signIn(c,"B");
    const before=c.storage.get(key("B","same"));release({data:step===1?[group("A delayed")]:[{item_key:appId,group_id:gid}],error:null});
    await pull;assert.equal(c.FG.groups[0].name,"B");assert.equal(c.storage.get(key("B","same")),before);
    assert.equal(c.renders,0);
  }
});
test("a group pull begun before a local mutation cannot replace its cache, even after queue acknowledgment",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("A"))]]));signIn(c,"A");
  let release;const gate=new Promise(r=>release=r);const remote=db([],[]);
  const original=remote.from;remote.from=table=>{
    const api=original.call(remote,table);
    if(table==="weekly_focus_groups")api.select=()=>({eq(field){return field==="board_id"?gate:this}});
    return api;
  };
  c.sb=remote;const pull=c.cloudPullGroups();
  const g=c.fgById(gid);g.name="new local";c.fgPushGroup(g);await c.flushOutbox();
  assert.deepEqual(Object.keys(c.outbox),[]);release({data:[group("old remote")],error:null});await pull;
  assert.equal(c.FG.groups[0].name,"new local");assert.equal(JSON.parse(c.storage.get(key("A","same"))).groups[0].name,"new local");
});
test("failed membership query preserves the complete previous snapshot and never writes partial results",async()=>{
  const c=context(new Map([[key("A","same"),JSON.stringify(cache("A",true))]]));signIn(c,"A");
  c.sb={from(table){return {select(){return {eq(field){return field==="board_id"?Promise.resolve(table==="weekly_focus_groups"?{data:[group("new")]}:{error:Error("offline")}):this}}}}}};
  const before=c.storage.get(key("A","same"));await c.cloudPullGroups();
  assert.equal(c.fgArchived(appId),true);assert.equal(c.FG.groups[0].name,"A");assert.equal(c.storage.get(key("A","same")),before);
});
