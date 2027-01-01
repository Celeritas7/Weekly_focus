const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {webcrypto} = require("node:crypto");
const TaskData = require("../js/wf-task-data.js");
const source = fs.readFileSync("js/weekly-focus-app.js","utf8");
const part = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)+start.length));
const plain = value => JSON.parse(JSON.stringify(value));
function context(storage=new Map()) {
  const c = {TaskData,crypto:webcrypto,TextEncoder,Map,Set,entries:{},outbox:{},console:{warn(){}},
    window:{},session:{user:{id:"owner"},access_token:"token-owner"},cloud:{board:"board"},boardScope:0,meta:{},HELD:{},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))},storage,saveHeld(){},toast(){},
    signedIn:()=>true,offlineKnown:()=>false,storedUid:()=>null,obUid:()=>c.session.user.id,
    syncReady:()=>true,flushing:false,STALE:false,boardPulled:true,invPulled:true,
    BOARD_ITEM:"__board",TL_ITEM:"__timeline",IB_ITEM:"__inbox",CONF:{},recMigrating:false,
    taskWriteIssue:()=>"",navigator:{onLine:true},saveOutbox:()=>true,saveCache(){},updateCloudStatus(){},
    heldClear(){},deep:plain,nowISO:()=>new Date().toISOString()};
  vm.createContext(c);
  vm.runInContext(part('  var WEEK_PREFIX = "__week_review:";','  function historyCount(items)'),c);
  vm.runInContext(part('  var RM_JOURNAL =','  function pendingCount('),c);
  vm.runInContext(part('  function recKey(k)','  function boardMetaOut()')+part('  var invSeq = 0','  function boardSig()'),c);
  return c;
}
const review = (week,notes="",savedAt="2026-11-23T00:00:00Z") =>
  ({format:1,week,savedAt,goals:[{id:"g",name:"Goal"}],items:[{id:"task",done:1,total:2,goals:["g"],remaining:[{id:"leaf",text:"Keep"}]}],wins:"",carry:"",notes});
test("civil dates share a Monday identity across month/year boundaries; invalid dates are not guessed",()=>{
  const c=context();
  assert.equal(c.canonicalWeek("2027-01-01"),"2026-12-28");
  assert.equal(c.canonicalWeek("2026-11-29"),"2026-11-23");
  assert.equal(c.canonicalWeek("2026-02-29"),null);
  assert.equal(c.canonicalWeek("next week"),null);
  assert.notEqual(c.weekIdentity("Week 1"),c.weekIdentity("week 1"));
});
test("identical captures converge on a content key despite timestamps, day labels and JSONB ordering",async()=>{
  const c=context(), a=review("2026-11-23"), b={...review("2026-11-29","","2026-11-29T22:00:00Z"),goals:[{name:"Goal",id:"g"}]};
  assert.equal(await c.weekReviewKey(a),await c.weekReviewKey(b));
  assert.notEqual(await c.weekReviewKey(a),await c.weekReviewKey(review("2026-11-23","conflict")));
  assert.notEqual(await c.weekReviewKey(a),await c.weekReviewKey(review("2026-11-30")));
});
test("legacy duplicates count as one week, differences remain visible and all original records stay untouched",()=>{
  const c=context(), rows={"__week_review:a":review("2026-11-23","first"),
    "__week_review:b":review("2026-11-29","first","2026-11-24T00:00:00Z"),
    "__week_review:c":review("2026-11-24","other"),
    "__week_review:d":review("old label","legacy"),"__week_review:draft:one":{format:1,type:"weekly-draft",week:"2026-11-23",revision:1,notes:"draft"}};
  const before=plain(rows), groups=plain(c.weekHistoryGroups(rows)).map(g=>({id:g.id,variants:g.variants}));
  assert.equal(groups.length,2);
  assert.deepEqual(groups.find(g=>g.id==="date:2026-11-23").variants,["__week_review:a","__week_review:c"]);
  assert.deepEqual(rows,before);
});
test("draft versions are separate from saved history, and stale pulls do not erase pending drafts",()=>{
  const c=context(), a="__week_review:draft:2026-11-23:a",b="__week_review:draft:2026-11-23:b";
  const first={format:1,type:"weekly-draft",week:"2026-11-23",revision:2,notes:"device A"}, other={...first,revision:1,notes:"device B"};
  c.weekRecent.set(a,first);
  const remote={[a]:{...first,revision:1,notes:"old"},[b]:other};
  c.overlayRecentWeeks(remote);
  assert.equal(remote[a].notes,"device A");assert.equal(remote[b].notes,"device B");
  assert.equal(c.weekHistoryGroups(remote).length,0);
  c.overlayRecentWeeks(remote);assert.equal(c.weekRecent.size,0);
});
// Two independent clients share a synthetic existing-PK store. Exercise the
// real outbox transport (including confirmation), not a mock of its logic.
function backend() {
  const rows=new Map();let lose=false,hold=null;
  const address = row => JSON.stringify([row.user_id,row.board_id,row.item_key]);
  return {rows,loseNext(){lose=true;},holdNext(){let release;hold=new Promise(r=>release=r);return release;},
    from(){return {async upsert(row,opts){
      const k=address(row);if (!opts.ignoreDuplicates||!rows.has(k))rows.set(k,plain(row));
      if(hold){const wait=hold;hold=null;await wait;}
      if(lose){lose=false;throw Error("response lost");}
      return {error:null};
    },select(){return {match(match){return {async maybeSingle(){return {data:rows.get(address(match))||null,error:null};}};}};}};}};
}
test("two devices, identical capture and lost response: one row, first timestamp, no stale overwrite",async()=>{
  const a=context(),b=context(),db=backend();a.sb=b.sb=db;
  const one=review("2026-11-23"),two=review("2026-11-23","","2026-11-29T00:00:00Z"),key=await a.weekReviewKey(one);
  const enqueue=(c,p)=>{c.entries[key]=p;c.outbox["entry:"+key]={table:"weekly_focus_entries",method:"week-insert",
    onConflict:"user_id,board_id,item_key",row:{board_id:"board",item_key:key,payload:p}};};
  enqueue(a,one);enqueue(b,two);db.loseNext();
  await a.flushOutbox();assert.equal(Object.keys(a.outbox).length,1);
  await b.flushOutbox();await a.flushOutbox();
  assert.equal(db.rows.size,1);assert.equal(Object.keys(a.outbox).length,0);assert.equal(Object.keys(b.outbox).length,0);
  assert.equal(a.entries[key].savedAt,one.savedAt);assert.equal(b.entries[key].savedAt,one.savedAt);
  // A different account or board cannot collide, even with the same digest.
  enqueue(a,one);a.session.user.id="other";await a.flushOutbox();
  enqueue(b,one);b.cloud.board="other-board";b.outbox["entry:"+key].row.board_id="other-board";await b.flushOutbox();
  assert.equal(db.rows.size,3);
});
test("conflicting content creates distinct immutable rows in the same logical week",async()=>{
  const a=context(),b=context(),db=backend();a.sb=b.sb=db;
  const one=review("2026-11-23","A"),two=review("2026-11-23","B");
  for(const [c,p] of [[a,one],[b,two]]){
    const key=await c.weekReviewKey(p);c.outbox["entry:"+key]={table:"weekly_focus_entries",method:"week-insert",
      onConflict:"user_id,board_id,item_key",row:{board_id:"board",item_key:key,payload:p}};
  }
  await Promise.all([a.flushOutbox(),b.flushOutbox()]);
  const merged=Object.fromEntries(Array.from(db.rows.values(),r=>[r.item_key,r.payload]));
  const groups=a.weekHistoryGroups(merged);assert.equal(groups.length,1);assert.equal(groups[0].variants.length,2);
  assert.deepEqual(Object.values(merged).map(r=>r.notes).sort(),["A","B"]);
});
test("late acknowledgment cannot dequeue or publish into a different account/board scope",async()=>{
  const c=context(),db=backend();c.sb=db;const p=review("2026-11-23"),key=await c.weekReviewKey(p);
  const op={table:"weekly_focus_entries",method:"week-insert",onConflict:"user_id,board_id,item_key",row:{board_id:"board",item_key:key,payload:p}};
  c.outbox["entry:"+key]=op;
  const release=db.holdNext(), pending=c.flushOutbox();
  c.boardScope++;c.session={user:{id:"other"}};c.entries={};c.outbox={"entry:keep":{row:{item_key:"keep"}}};c.flushing=false;
  release();await pending;
  assert.deepEqual(Object.keys(c.outbox),["entry:keep"]);assert.deepEqual(Object.keys(c.entries),[]);
  assert.equal(Array.from(db.rows.values())[0].user_id,"owner");
});

test("upgrade preserves an explicitly pending legacy draft before removing only its board dirty keys",()=>{
  const c=context(),local={weekOf:"2026-11-24",eowCarry:"offline original",wish:["keep"]},
    cloud={weekOf:"2026-11-23",eowCarry:"remote original",wish:["remote"]};
  c.meta=local;c.outbox["entry:__board"]={dk:["weekOf","eowCarry","wish"],row:{payload:{meta:local}}};
  const map={__board:{meta:cloud}};
  assert.equal(c.recoverLegacyWeekIntent(map),true);
  assert.deepEqual(plain(c.outbox["entry:__board"].dk),["wish"]);
  assert.deepEqual(map.__board.meta,cloud);
  const key=Object.keys(map).find(k=>k.startsWith("__week_review:draft:"));
  assert(key);assert.equal(map[key].carry,"offline original");assert.equal(map[key].week,"2026-11-23");
  assert.equal(c.outbox["entry:"+key].row.payload.carry,"offline original");
  assert.equal(c.weekSelection,"2026-11-24");
});
test("unassigned legacy draft stays recoverable and failed storage never discards the original queue",()=>{
  const c=context(),local={weekOf:"week around New Year",eowNotes:"keep unassigned"};
  c.meta=local;c.outbox["entry:__board"]={dk:["eowNotes"],row:{payload:{meta:local}}};
  const remote={__board:{meta:{weekOf:"2026-11-23",eowNotes:"remote original"}}};
  c.saveOutbox=()=>false;
  assert.equal(c.recoverLegacyWeekIntent(remote),false);
  assert.deepEqual(c.outbox["entry:__board"].dk,["eowNotes"]);
  assert.equal(c.weekLegacyBlocked,true);
  c.saveOutbox=()=>true;
  assert.equal(c.recoverLegacyWeekIntent(remote),true);
  const recovered=Object.values(remote).find(r=>r.recovered);
  assert.equal(recovered.week,null);assert.equal(recovered.legacyWeek,"week around New Year");
  assert.equal(recovered.notes,"keep unassigned");assert(!c.outbox["entry:__board"]);
  assert.equal(remote.__board.meta.eowNotes,"remote original");
});

const draftKey="__week_review:draft:2026-11-23:editor";
const draft=(revision,notes)=>({format:1,type:"weekly-draft",week:"2026-11-23",revision,notes,savedAt:"2026-11-29T00:00:00Z",wins:"",carry:""});
const weekOp=(key,payload,method="week-draft")=>({table:"weekly_focus_entries",method,onConflict:"user_id,board_id,item_key",row:{board_id:"board",item_key:key,payload}});
test("confirmed draft remains monotonic after recent protection retires, including omission and reload",()=>{
  const c=context(), newer=draft(3,"revision three"), older=draft(2,"revision two");
  c.weekRecent.set(draftKey,newer);
  let map={[draftKey]:newer};c.weekAcceptRemote(map);c.overlayRecentWeeks(map);c.entries=map;
  assert.equal(c.weekRecent.size,0);
  map={[draftKey]:older};c.weekAcceptRemote(map);c.overlayRecentWeeks(map);
  assert.equal(map[draftKey].notes,"revision three");
  const reopened=context(c.storage);reopened.weekLoadSync();map={};reopened.overlayRecentWeeks(map);
  assert.equal(map[draftKey].revision,3);assert.equal(map[draftKey].notes,"revision three");
});
test("immutable confirmed review survives omission and preserves first confirmed provenance",()=>{
  const c=context(),key="__week_review:v2:2026-11-23:test",first=review("2026-11-23","kept"),later={...first,savedAt:"2026-11-29T00:00:00Z"};
  c.weekAcceptRemote({[key]:first});c.weekRecent.set(key,first);
  let map={[key]:later};c.weekAcceptRemote(map);c.overlayRecentWeeks(map);
  assert.equal(map[key].savedAt,first.savedAt);assert.equal(c.weekRecent.size,0);
  const reopened=context(c.storage);reopened.weekLoadSync();map={};reopened.overlayRecentWeeks(map);
  assert.deepEqual(plain(map[key]),first);
});
test("draft and review acknowledgments persist before dequeue without waiting for board cache",async()=>{
  const c=context(),db=backend();c.sb=db;
  const p=draft(4,"confirmed text"),v=review("2026-11-23","confirmed review"),k=await c.weekReviewKey(v);
  c.outbox["entry:"+draftKey]=weekOp(draftKey,p);
  c.outbox["entry:"+k]=weekOp(k,v,"week-insert");
  await c.flushOutbox();assert.deepEqual(Object.keys(c.outbox),[]);
  const reopened=context(c.storage);reopened.weekLoadSync();const map={};reopened.overlayRecentWeeks(map);
  assert.equal(map[draftKey].notes,"confirmed text");assert.equal(map[k].notes,"confirmed review");
});
test("storage failure after acknowledgment keeps queue; successful retry confirms it",async()=>{
  const c=context(),db=backend();c.sb=db;
  const p=draft(2,"retain original"),k=await c.weekReviewKey(review("2026-11-23","retain review"));
  c.outbox["entry:"+draftKey]=weekOp(draftKey,p);
  c.outbox["entry:"+k]=weekOp(k,review("2026-11-23","retain review"),"week-insert");
  const put=c.localStorage.setItem;c.localStorage.setItem=(k,v)=>{if(k.startsWith("wf_week_confirmed:"))throw Error("quota");put(k,v)};
  await c.flushOutbox();assert.equal(Object.keys(c.outbox).length,2);assert.equal(db.rows.size,2);
  c.localStorage.setItem=put;await c.flushOutbox();assert.deepEqual(Object.keys(c.outbox),[]);assert.equal(db.rows.size,2);
});
test("newer pending edit remains visible and queued when earlier draft acknowledgment arrives",async()=>{
  const c=context(),db=backend();c.sb=db;
  const first=draft(1,"first"),second=draft(2,"second");
  c.entries[draftKey]=first;c.outbox["entry:"+draftKey]=weekOp(draftKey,first);
  const release=db.holdNext(),pending=c.flushOutbox();
  c.entries[draftKey]=second;c.outbox["entry:"+draftKey]=weekOp(draftKey,second);c.weekRecent.set(draftKey,second);
  release();await pending;assert.equal(c.entries[draftKey].notes,"second");assert.equal(c.outbox["entry:"+draftKey].row.payload.revision,2);
  const map={[draftKey]:first};c.weekAcceptRemote(map);c.overlayRecentWeeks(map);
  assert.equal(map[draftKey].revision,2);await c.flushOutbox();assert.deepEqual(Object.keys(c.outbox),[]);
});
test("known newer revision blocks stale replay without discarding original queued text",async()=>{
  const c=context(),db=backend();c.sb=db;c.weekAcceptRemote({[draftKey]:draft(4,"confirmed newer")});
  const op=weekOp(draftKey,draft(3,"unresolved local text"));c.outbox["entry:"+draftKey]=op;
  await c.flushOutbox();assert.equal(db.rows.size,0);assert.equal(c.outbox["entry:"+draftKey],op);
  assert.equal(c.weekPendingValue(draftKey,draft(4,"confirmed newer"),op).revision,4);
});
test("explicit per-week selection and blank choice survive reopen and isolate owner and board",()=>{
  const c=context(),other="__week_review:draft:2026-11-30:other";
  c.weekRememberDraft("2026-11-23",draftKey);c.weekRememberDraft("2026-11-30",other);c.weekRememberDraft("2026-12-07","@blank");
  const reopened=context(c.storage);reopened.weekLoadSync();
  assert.equal(reopened.weekDraftSelections.get("2026-11-23"),draftKey);
  assert.equal(reopened.weekDraftSelections.get("2026-11-30"),other);
  assert.equal(reopened.weekDraftSelections.get("2026-12-07"),"@blank");
  assert.equal(reopened.weekOwnedDrafts.size,0,"reload must not reuse an editor writer key");
  const b=context(c.storage);b.session.user.id="different";b.weekLoadSync();assert.equal(b.weekDraftSelections.size,0);
  const board=context(c.storage);board.cloud.board="other";board.weekLoadSync();assert.equal(board.weekDraftSelections.size,0);
});
test("unavailable explicit draft stays pinned until arrival; read-only rather than substituting text",()=>{
  const c=context(),week="2026-11-23",other=draftKey+":other",els={};
  c.esc=x=>String(x);c.$=id=>els[id]||(els[id]={value:"",innerHTML:"",textContent:"",disabled:false,readOnly:false});
  c.weekRememberDraft(week,draftKey);c.rememberWeek(week);
  c.entries[other]=draft(1,"unrelated");c.renderWeekDraft();
  assert.equal(els.weekDraftChoice.value,draftKey);assert.equal(els.eowNotes.value,"");assert.equal(els.eowNotes.readOnly,true);
  c.entries[draftKey]=draft(2,"selected text");c.renderWeekDraft();
  assert.equal(els.weekDraftChoice.value,draftKey);assert.equal(els.eowNotes.value,"selected text");assert.equal(els.eowNotes.readOnly,false);
});
function pullContext(){
  const c=context();Object.assign(c,{TASK_LOCKS:{},RM_JOURNAL:"__rm_request:",SEEN:{},SNAP:{},firstPull:false,boardU:0,
    TRASH:{},REC_SIG:{},boardDirty:false,OB_ERR:null,boardKnown:()=>false,emptyWarn(){},recKey:()=>false,
    normSubs:()=>[],mergeSubs:()=>[],subsDiffer:()=>false,recApply(){},recSync(){},save(){},heldClear(){},blobField:()=>"",
    akRestorePurchaseReplies:()=>false, // Cost replay has its own shipped-path fixture
    // The production deep() tolerates undefined optional legacy metadata.
    deep:x=>x===undefined?undefined:plain(x),
    autoExport(){},setTimeout(){},$:()=>null,syncRender(){},boardSig:()=>"sig",lastCloudSig:"sig"});
  vm.runInContext(part("  async function cloudPullEntries()","  async function cloudPullInventory("),c);
  return c;
}
// Match the SDK builder: range returns the query, not a Promise. The
// pinned Authorization header can be attached before awaiting the response.
function countedWeekPull(response){
  return {from(table){
    assert.equal(table,"weekly_focus_entries");const filters={};let header=null;
    const q={
      select(columns,opts){assert.equal(columns,"user_id,board_id,item_key,payload,updated_at");assert.equal(opts.count,"exact");return q;},
      eq(k,v){filters[k]=v;return q;},
      order(k,opts){assert.equal(k,"item_key");assert.equal(opts.ascending,true);return q;},
      range(from,to){assert.equal(from,0);assert.equal(to,499);return q;},
      setHeader(k,v){assert.equal(k,"Authorization");header=v;return q;},
      then(resolve,reject){
        assert.deepEqual(filters,{user_id:"owner",board_id:"board"});assert.equal(header,"Bearer token-owner");
        return Promise.resolve().then(response).then(resolve,reject);
      }
    };return q;
  }};
}
test("real paged pull ignores delayed older response after newer refresh applies",async()=>{
  const c=pullContext();let release,started,call=0;const gate=new Promise(r=>release=r),hit=new Promise(r=>started=r);
  const older={user_id:"owner",board_id:"board",item_key:draftKey,payload:draft(2,"old response")},newer={user_id:"owner",board_id:"board",item_key:draftKey,payload:draft(3,"new response")};
  c.sb=countedWeekPull(()=>{if(++call===1){started();return gate;}return {data:[newer],count:1,error:null};});
  const delayed=c.cloudPullEntries();await hit;await c.cloudPullEntries();
  assert.equal(c.entries[draftKey].revision,3);assert.equal(c.entryReadApplied,2);
  release({data:[older],count:1,error:null});await delayed;
  assert.equal(c.entries[draftKey].revision,3);assert.equal(c.entryReadApplied,2);
});
test("real pull leaves earlier completed result usable when newer read fails",async()=>{
  const c=pullContext();let release,started,call=0;const gate=new Promise(r=>release=r),hit=new Promise(r=>started=r);
  c.sb=countedWeekPull(()=>{if(++call===1){started();return gate;}return {error:Error("offline")};});
  const delayed=c.cloudPullEntries();await hit;await c.cloudPullEntries();
  release({data:[{user_id:"owner",board_id:"board",item_key:draftKey,payload:draft(2,"valid")}],count:1,error:null});await delayed;
  assert.equal(c.entries[draftKey].notes,"valid");assert.equal(c.entryReadApplied,1);
});
