const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {webcrypto} = require("node:crypto");
const TaskData = require("../js/wf-task-data.js");
const source = fs.readFileSync("js/weekly-focus-app.js","utf8");
const part = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)+start.length));
const plain = value => JSON.parse(JSON.stringify(value));
function context() {
  const c = {TaskData,crypto:webcrypto,TextEncoder,Map,Set,entries:{},outbox:{},console:{warn(){}},
    window:{},session:{user:{id:"owner"}},cloud:{board:"board"},boardScope:0,meta:{},HELD:{},
    localStorage:{getItem:()=>null,setItem(){}},saveHeld(){},toast(){},
    signedIn:()=>true,offlineKnown:()=>false,storedUid:()=>null,
    syncReady:()=>true,flushing:false,STALE:false,boardPulled:true,invPulled:true,
    BOARD_ITEM:"__board",TL_ITEM:"__timeline",IB_ITEM:"__inbox",CONF:{},recMigrating:false,
    taskWriteIssue:()=>"",navigator:{onLine:true},saveOutbox:()=>true,saveCache(){},updateCloudStatus(){},
    heldClear(){},deep:plain,nowISO:()=>new Date().toISOString()};
  vm.createContext(c);
  vm.runInContext(part('  var WEEK_PREFIX = "__week_review:";','  function historyCount(items)'),c);
  vm.runInContext(part('  async function flushOutbox()','  function boardSig()'),c);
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
  enqueue(b,one);b.outbox["entry:"+key].row.board_id="other-board";await b.flushOutbox();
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
