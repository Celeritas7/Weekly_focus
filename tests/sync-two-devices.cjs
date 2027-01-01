/* v221: two devices on one account. Runs the shipped push / flush / pull code against one synthetic
   cloud. A device that has not refreshed must never overwrite what another device saved.
   Before v221 the board row, app list, Timeline and Inbox were uploaded whole and unchecked. */
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {webcrypto}=require("node:crypto");
const TaskData=require("../js/wf-task-data.js"),TaskEngine=require("../js/wf-task-engine.js");
const source=fs.readFileSync("js/weekly-focus-app.js","utf8"),copy=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
const part=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+a.length);assert(i>=0&&j>i,"missing source: "+a);return source.slice(i,j);};
// Postgres jsonb does not keep key order: hand every stored value back with its keys sorted.
const jsonb=x=>Array.isArray(x)?x.map(jsonb):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,jsonb(x[k])])):x;

function cloud(){
  const rows=new Map(),pk=(t,r)=>JSON.stringify([t,r.user_id,r.board_id,t==="weekly_focus_entries"?r.item_key:null]);
  let before=null,lose=false,down=false;const log=[],pulls=[];
  return {rows,log,pulls,offline(x){down=x;},drop(t,r){rows.delete(pk(t,r));},
    beforeWrite(fn){before=fn;},loseNext(){lose=true;},
    put(t,r){rows.set(pk(t,r),copy(r));},get(t,r){return copy(rows.get(pk(t,r)));},
    from(table){
      const q={op:"read",where:{},opts:{}};
      const run=async()=>{
        if(q.op!=="read"){const f=before;before=null;if(f)f();log.push({table,op:q.op,key:q.row&&q.row.item_key});}
        const hit=()=>[...rows].filter(([k,r])=>JSON.parse(k)[0]===table&&Object.keys(q.where).every(c=>r[c]===q.where[c]));
        let out=[];
        if(q.op==="read")out=hit().map(([,r])=>r).sort((a,b)=>String(a.item_key).localeCompare(String(b.item_key)));
        else if(q.op==="upsert"){const k=pk(table,q.row);if(!q.opts.ignoreDuplicates||!rows.has(k)){rows.set(k,jsonb(copy(Object.assign({},rows.get(k),q.row))));out=[rows.get(k)];}}
        else if(q.op==="update")for(const [k,r] of hit()){rows.set(k,jsonb(copy(Object.assign({},r,q.row))));out.push(rows.get(k));}
        else if(q.op==="delete")for(const [k,r] of hit()){rows.delete(k);out.push(r);}
        if(q.op!=="read"&&lose){lose=false;throw Error("response lost");}
        const count=out.length;if(q.range)out=out.slice(q.range[0],q.range[1]+1);if(q.limit)out=out.slice(0,q.limit);
        out=copy(out);
        if(q.op==="read"&&q.range&&table==="weekly_focus_entries"){
          pulls.push(/payload/.test(q.cols)?"full":"light");if(down)throw Error("offline");
          out=out.map(r=>Object.fromEntries(q.cols.split(",").map(k=>[k,r[k]])));
        }
        return {data:q.single?(out[0]||null):q.op==="read"||q.returning?out:null,count,error:null};
      };
      const b={select(cols,o){q.cols=cols;q.returning=true;q.count=o&&o.count;return b;},eq(k,v){q.where[k]=v;return b;},is(k,v){q.where[k]=v;return b;},
        match(m){Object.assign(q.where,m);return b;},order(){return b;},range(a,z){q.range=[a,z];return b;},limit(n){q.limit=n;return b;},
        maybeSingle(){q.single=true;return b;},setHeader(){return b;},
        upsert(r,o){q.op="upsert";q.row=copy(r);q.opts=o||{};return b;},update(r){q.op="update";q.row=copy(r);return b;},delete(){q.op="delete";return b;},
        then(a,z){return run().then(a,z);}};
      return b;
    }};
}

let tick=Date.parse("2026-12-28T00:00:00Z");
function device(db,{storage=new Map(),skew=0}={}){
  let online=false;const noop=()=>{},toasts=[];
  const now=()=>(tick+=1000)+skew;
  class Clock extends Date{constructor(...a){super(...(a.length?a:[now()]));}static now(){return now();}}
  const c={TaskData,TaskEngine,crypto:webcrypto,TextEncoder,Date:Clock,
    window:{addEventListener:noop},document:{addEventListener:noop,activeElement:null,querySelectorAll:()=>[]},
    console:{info:noop,warn:noop,error:noop},navigator:{onLine:true},setTimeout:()=>1,clearTimeout:noop,
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    session:{user:{id:"A"},access_token:"t"},cloud:{board:"b"},boardScope:0,sb:db,
    signedIn:()=>true,syncReady:()=>online,cloudConfigured:()=>true,STALE:false,previewSync:null,lifecyclePreview:()=>false,
    entries:{},outbox:{},meta:{},targetOrder:[],state:{apps:[],study:[],office:[]},TASK_LOCKS:{},entryReadStarted:0,entryReadApplied:0,
    AK_KEY:"app:cost-requests",kindOf:id=>id.startsWith("study:")?"study":id.startsWith("office:")?"office":"app",
    BOARD_ITEM:"__board",TL_ITEM:"__timeline",IB_ITEM:"__inbox",WEEK_PREFIX:"__week:",APP_BUILD:"v221",BUILD_N:221,
    invTs:"",invPulled:false,boardU:0,firstPull:false,lastCloudSig:"",flushing:false,ENTER:false,FG_MUTATION:0,
    toast:m=>toasts.push(m),updateCloudStatus:noop,save:noop,nowISO:()=>new Clock().toISOString(),uid:()=>webcrypto.randomUUID(),
    normSubs:TaskData.normalize,mergeSubs:TaskData.merge,subsDiffer:(a,b)=>TaskData.signature(a)!==TaskData.signature(b),
    taskWriteIssue:(k,p)=>TaskData.writeIssue(c.entries[k])||TaskData.writeIssue(p),
    fgLoadLocal:()=>false,weekLoadSync:noop,weekConfirmed:new Map(),overlayRecentWeeks:noop,weekAcceptRemote:noop,weekLegacyBlocked:false,
    recoverLegacyWeekIntent:()=>true,rebuildIndex:noop,boardKnown:()=>false,emptyWarn:noop,noteBoardBuild:noop,$:()=>null,
    syncRender:noop,refreshGroupLists:noop,renderAll:noop,renderChats:noop,staleToast:noop,SEEN:{},
    akRestorePurchaseReplies:noop,akPurchaseRepliesAvailable:()=>false,isWeekReview:()=>false};
  vm.createContext(c);
  for(const [a,b] of [["  function normalizeInventory(","  /* No local inventory cache"],
    ["  var OB_ERR =","  /* v105: old-build guard."],["  function queue(","  /* v102: export the whole board"],
    ["  function blobField(","  async function flushOutbox()"],["  async function flushOutbox()","  function boardSig()"],
    ["  function boardSig()","  function fgPushGroup("],["  async function cloudPullEntries()","  function initialSync()"],
    ["  var RM_SKIP =","  /* C6:"],["  var RM_JOURNAL =","  function pendingCount("]])vm.runInContext(part(a,b),c);
  c.paintTrash=noop;c.autoExport=noop;c.toasts=toasts;
  const d={c,storage,toasts,
    online(on=true){online=on;},
    async pull(){await c.cloudPullInventory(false);await c.cloudPullEntries();},
    async sync(){online=true;for(let i=0;i<4;i++){await d.settle();await c.flushOutbox();}await d.pull();await d.settle();},
    async settle(){for(let i=0;i<60;i++)await new Promise(setImmediate);},
    async open(){online=true;c.loadOutbox();c.loadLocal();await d.pull();await d.settle();await c.flushOutbox();await d.settle();},
    addApp(id,x){c.state.apps.push({id,name:id,group:"Other",...x});c.saveInv();},
    board(fn){fn(c.meta);c.cloudPushBoard();},
    note(key,f,list){c.entries[key]=Object.assign({},c.entries[key],{[f]:list,u:1});c.cloudPushEntry(key,c.entries[key]);},
    apps:()=>copy(c.state.apps).map(a=>a.id).sort(),pending:()=>Object.keys(c.outbox)};
  return d;
}
const at="2026-12-27T00:00:00+00:00",E="weekly_focus_entries",I="weekly_focus_inventory";
function seeded(){
  const db=cloud(),own={user_id:"A",board_id:"b"};
  db.put(I,{...own,apps:[{group:"Other",id:"app:one",name:"one"},{group:"Other",id:"app:two",name:"two"}],study:[{group:"General",id:"study:s",name:"s"}],office:[],updated_at:at});
  db.put(E,{...own,item_key:"__board",updated_at:at,payload:{targetOrder:["app:one","app:two"],u:1,b:"v221",
    meta:{wish:[{id:"w1",t:"Rice",done:false},{id:"w2",t:"Soap",done:false}],goals:[{id:"g1",name:"Goal"}],places:[{id:"p1",name:"Home"}],hours:{mon:1,tue:2}}}});
  db.put(E,{...own,item_key:"__timeline",updated_at:at,payload:{notes:[{id:"n1",t:"first"}],u:1}});
  db.put(E,{...own,item_key:"__inbox",updated_at:at,payload:{items:[{id:"i1",t:"first"}],u:1}});
  db.board=()=>db.get(E,{...own,item_key:"__board"}).payload;
  db.entry=k=>db.get(E,{...own,item_key:k}).payload;db.inv=()=>db.get(I,own);
  return db;
}
async function pair(opts={}){const db=seeded(),phone=device(db),laptop=device(db,opts);await phone.open();await laptop.open();return {db,phone,laptop};}
const ids=l=>l.map(x=>x.id).sort();

test("a stale open device that edits one board list does not undo another device's other lists",async()=>{
  const {db,phone,laptop}=await pair();
  phone.board(m=>{m.wish.push({id:"w3",t:"Milk",done:false});m.goals[0].name="Renamed goal";});await phone.settle();
  laptop.board(m=>{m.places.push({id:"p2",name:"Office"});});await laptop.settle();
  const m=db.board().meta;
  assert.deepEqual(ids(m.wish),["w1","w2","w3"]);assert.equal(m.goals[0].name,"Renamed goal");assert.deepEqual(ids(m.places),["p1","p2"]);
  assert.deepEqual(ids(copy(laptop.c.meta.wish)),["w1","w2","w3"]);assert.deepEqual(laptop.pending(),[]);
});
test("two devices adding to the same board list both keep their item, and a delete stays deleted",async()=>{
  const {db,phone,laptop}=await pair();
  phone.board(m=>{m.wish.push({id:"w3",t:"Milk"});m.wish.splice(0,1);});await phone.settle();
  laptop.board(m=>{m.wish.push({id:"w4",t:"Tea"});});await laptop.settle();
  assert.deepEqual(ids(db.board().meta.wish),["w2","w3","w4"]);
});
test("different fields of one item changed on two devices are both kept; the same field takes the latest save",async()=>{
  const {db,phone,laptop}=await pair();
  phone.board(m=>{m.wish[0].t="Brown rice";m.wish[1].t="Phone soap";m.hours.mon=8;});await phone.settle();
  laptop.board(m=>{m.wish[0].done=true;m.wish[1].t="Laptop soap";m.hours.tue=9;});await laptop.settle();
  const {wish,hours}=db.board().meta;
  assert.equal(wish[0].t,"Brown rice");assert.equal(wish[0].done,true);assert.equal(wish[1].t,"Laptop soap");assert.deepEqual(hours,{mon:8,tue:9});
});
test("a stale device that adds an app keeps the apps another device added",async()=>{
  const {db,phone,laptop}=await pair();
  phone.addApp("app:phone");await phone.settle();
  laptop.addApp("app:laptop");await laptop.settle();
  assert.deepEqual(ids(db.inv().apps),["app:laptop","app:one","app:phone","app:two"]);
  assert.deepEqual(laptop.apps(),["app:laptop","app:one","app:phone","app:two"]);
  await phone.sync();assert.deepEqual(phone.apps(),["app:laptop","app:one","app:phone","app:two"]);
});
test("a device whose clock runs fast still receives, and never drops, another device's app",async()=>{
  const {db,phone,laptop}=await pair({skew:3600e3});
  laptop.addApp("app:laptop");await laptop.sync();await phone.sync();
  phone.addApp("app:phone");await phone.settle();
  await laptop.pull();assert(laptop.apps().includes("app:phone"),"the pull was ignored because of the clock");
  laptop.addApp("app:again");await laptop.settle();
  assert.deepEqual(ids(db.inv().apps),["app:again","app:laptop","app:one","app:phone","app:two"]);
});
test("stale Timeline and Inbox saves keep the notes another device added",async()=>{
  for(const [key,f] of [["__timeline","notes"],["__inbox","items"]]){
    const {db,phone,laptop}=await pair(),old=copy(laptop.c.entries[key][f]);
    phone.note(key,f,old.concat({id:"phone",t:"p"}));await phone.settle();
    laptop.note(key,f,old.concat({id:"laptop",t:"l"}));await laptop.settle();
    assert.deepEqual(ids(db.entry(key)[f]),[old[0].id,"laptop","phone"].sort());
    assert.deepEqual(ids(copy(laptop.c.entries[key][f])),[old[0].id,"laptop","phone"].sort());
  }
});
test("edits made offline on both devices merge when they reconnect, also after a reload",async()=>{
  for(const reload of [false,true]){
    const {db,phone,laptop}=await pair();laptop.c.saveCacheNow();laptop.online(false);
    laptop.board(m=>{m.wish.push({id:"w4",t:"Tea"});});laptop.addApp("app:laptop");
    phone.board(m=>{m.wish.push({id:"w3",t:"Milk"});});phone.addApp("app:phone");await phone.sync();
    let d=laptop;if(reload){d=device(db,{storage:laptop.storage});await d.open();}
    await d.sync();
    assert.deepEqual(ids(db.board().meta.wish),["w1","w2","w3","w4"]);
    assert.deepEqual(ids(db.inv().apps),["app:laptop","app:one","app:phone","app:two"]);
  }
});
test("a save that lands between the check and the upload is noticed and merged, not overwritten",async()=>{
  const {db,phone,laptop}=await pair(),own={user_id:"A",board_id:"b"};
  db.beforeWrite(()=>{const r=db.get(E,{...own,item_key:"__board"});r.payload.meta.wish.push({id:"w9",t:"Raced"});r.updated_at="2026-12-29T00:00:00+00:00";db.put(E,r);});
  laptop.board(m=>{m.places.push({id:"p2",name:"Office"});});await laptop.settle();
  assert.deepEqual(ids(db.board().meta.wish),["w1","w2","w9"]);assert.deepEqual(ids(db.board().meta.places),["p1","p2"]);
  db.beforeWrite(()=>{const r=db.inv();r.apps.push({id:"app:raced",name:"raced",group:"Other"});r.updated_at="2026-12-29T00:00:01+00:00";db.put(I,r);});
  laptop.addApp("app:laptop");await laptop.settle();
  assert.deepEqual(ids(db.inv().apps),["app:laptop","app:one","app:raced","app:two"]);
});
test("reordering the Five survives another device's change, and a new entry is not lost",async()=>{
  const {db,phone,laptop}=await pair();
  phone.c.targetOrder.push("app:three");phone.c.cloudPushBoard();await phone.settle();
  laptop.c.targetOrder.reverse();laptop.c.cloudPushBoard();await laptop.settle();
  const t=db.board().targetOrder;assert(t.indexOf("app:two")<t.indexOf("app:one"));assert(t.includes("app:three"));
});
test("an item added and removed again while the first save is still going up stays removed",async()=>{
  const {db,laptop}=await pair();
  laptop.board(m=>{m.wish.push({id:"tmp",t:"Oops"});});laptop.addApp("app:tmp");
  laptop.board(m=>{m.wish=m.wish.filter(x=>x.id!=="tmp");});
  laptop.c.state.apps=laptop.c.state.apps.filter(x=>x.id!=="app:tmp");laptop.c.saveInv();
  await laptop.sync();
  assert.deepEqual(ids(db.board().meta.wish),["w1","w2"]);assert.deepEqual(ids(db.inv().apps),["app:one","app:two"]);assert.deepEqual(laptop.pending(),[]);
});
test("a lost response is retried without duplicates or lost edits",async()=>{
  const {db,laptop}=await pair();db.loseNext();
  laptop.board(m=>{m.wish.push({id:"w4",t:"Tea"});});await laptop.settle();assert.deepEqual(laptop.pending(),["entry:__board"]);
  await laptop.sync();assert.deepEqual(ids(db.board().meta.wish),["w1","w2","w4"]);assert.deepEqual(laptop.pending(),[]);
});
test("the Five never grows past five when both devices fill the last slot",async()=>{
  const {db,phone,laptop}=await pair();
  phone.c.targetOrder.push("app:a","app:b","app:c");phone.c.cloudPushBoard();await phone.settle();
  laptop.c.targetOrder.push("app:x","app:y");laptop.c.cloudPushBoard();await laptop.settle();
  const t=db.board().targetOrder;assert.equal(t.length,5);for(const k of ["app:one","app:two","app:x","app:y"])assert(t.includes(k),k);
});

/* v222: Vault and Chats, one row per record. */
const own={user_id:"A",board_id:"b"},rec=(db,k)=>db.get(E,{...own,item_key:k}).payload;
async function recPair(opts){
  const db=seeded();
  db.put(E,{...own,item_key:"__v:bank",updated_at:at,payload:{r:{id:"bank",cat:"bank",fold:null,u:1,f:{t:"Fixture bank",branch:"",holder:"H"}},u:1}});
  db.put(E,{...own,item_key:"__c:chat",updated_at:at,payload:{r:{id:"chat",t:"Topic",url:"https://example.test/1",u:1},u:1}});
  const phone=device(db),laptop=device(db,opts);await phone.open();await laptop.open();
  for(const d of [phone,laptop]){d.v=(id="bank")=>d.c.meta.cvault.find(x=>x.id===id);d.ch=(id="chat")=>d.c.meta.cchats.find(x=>x.id===id);d.save=()=>d.c.cloudPushBoard();}
  return {db,phone,laptop};
}
test("two devices editing different fields of one Vault record keep both changes",async()=>{
  const {db,phone,laptop}=await recPair();
  phone.v().f.branch="Main";phone.save();await phone.settle();
  laptop.v().f.holder="New holder";laptop.save();await laptop.sync();
  const f=rec(db,"__v:bank").r.f;assert.equal(f.branch,"Main");assert.equal(f.holder,"New holder");
  assert.equal(laptop.v().f.branch,"Main");assert.deepEqual(laptop.pending(),[]);
});
test("a chat renamed on one device and starred on the other keeps both; the same field takes the latest save",async()=>{
  const {db,phone,laptop}=await recPair();
  phone.ch().t="Renamed";phone.ch().url="https://example.test/phone";phone.save();await phone.settle();
  laptop.ch().star=true;laptop.ch().url="https://example.test/laptop";laptop.save();await laptop.settle();
  const r=rec(db,"__c:chat").r;assert.equal(r.t,"Renamed");assert.equal(r.star,true);assert.equal(r.url,"https://example.test/laptop");
});
test("a record edited offline, twice and across a reload, merges with the other device's edit",async()=>{
  const {db,phone,laptop}=await recPair();laptop.c.saveCacheNow();laptop.online(false);
  laptop.v().f.holder="First";laptop.save();laptop.v().f.holder="Second";laptop.save();
  phone.v().f.branch="Main";phone.save();await phone.settle();
  const d=device(db,{storage:laptop.storage});await d.open();await d.sync();
  const f=rec(db,"__v:bank").r.f;assert.equal(f.branch,"Main");assert.equal(f.holder,"Second");assert.deepEqual(d.pending(),[]);
});
test("a record save landing between the check and the upload is merged",async()=>{
  const {db,laptop}=await recPair();
  db.beforeWrite(()=>{const r=db.get(E,{...own,item_key:"__v:bank"});r.payload.r.f.branch="Raced";r.updated_at="2026-12-29T00:00:00+00:00";db.put(E,r);});
  laptop.v().f.holder="Mine";laptop.save();await laptop.settle();
  const f=rec(db,"__v:bank").r.f;assert.equal(f.branch,"Raced");assert.equal(f.holder,"Mine");
});
test("deleting a record that was edited elsewhere stays deleted, and Restore has the newest text",async()=>{
  const {db,phone,laptop}=await recPair();
  phone.v().f.branch="Main";phone.save();await phone.settle();
  laptop.c.meta.cvault=[];laptop.save();await laptop.settle();
  const p=rec(db,"__v:bank");assert(p.del);assert.equal(p.r.f.branch,"Main");assert.equal(laptop.c.TRASH["__v:bank"].r.f.branch,"Main");
  await phone.pull();assert.equal(phone.v(),undefined);
});
test("editing a record that was deleted elsewhere brings it back with the edit",async()=>{
  const {db,phone,laptop}=await recPair();
  phone.c.meta.cchats=[];phone.save();await phone.settle();
  laptop.ch().t="Still needed";laptop.save();await laptop.settle();
  const p=rec(db,"__c:chat");assert(!p.del);assert.equal(p.r.t,"Still needed");
});
test("an edit that was open while the board refreshed is saved, not lost",async()=>{
  const {db,laptop}=await recPair(),open=laptop.ch();
  await laptop.pull();open.t="Typed during a refresh";laptop.save();await laptop.settle();
  assert.equal(rec(db,"__c:chat").r.t,"Typed during a refresh");
});
test("new records from two devices are both kept, and an add followed by a delete stays deleted",async()=>{
  const {db,phone,laptop}=await recPair();
  phone.c.meta.cchats.push({id:"p",t:"P",u:1});phone.save();laptop.c.meta.cchats.push({id:"l",t:"L",u:1});laptop.save();
  laptop.c.meta.cchats=laptop.c.meta.cchats.filter(x=>x.id!=="l");laptop.save();
  await phone.sync();await laptop.sync();await phone.sync();
  assert.deepEqual(ids(copy(phone.c.meta.cchats)),["chat","p"]);assert.deepEqual(ids(copy(laptop.c.meta.cchats)),["chat","p"]);assert(rec(db,"__c:l").del);
});
test("no copy of a Vault record stays on the device once it is uploaded",async()=>{
  const {laptop}=await recPair();laptop.v().f.holder="private-fixture";laptop.save();await laptop.sync();laptop.c.saveCacheNow();
  for(const [k,v] of laptop.storage)assert(!v.includes("private-fixture"),k);
});
test("the Vault form saves only what was changed in it",()=>{
  const c={deep:copy,TaskData};vm.createContext(c);
  vm.runInContext(part("  function mergeSame(","  function mergeKey(")+part("  function mergeKey(","  function mergeTargets(")+part("  function vmMerge(","  function closeVaultModal("),c);
  const norm=(k,v)=>String(v).trim(),opened={f:{t:"Bank",holder:"H ",x:[{l:"A",v:"1"}]},fold:null};
  const now={f:{t:"Bank",holder:"H ",branch:"Main",x:[{l:"A",v:"1"},{l:"B",v:"2"}]},fold:"Money"};   // the other device added a branch, a field and a folder
  const form={t:"Bank 2",holder:"H",branch:"",x:[{l:"A",v:"1",s:0}]};
  const r=copy(c.vmMerge(["t","holder","branch"],norm,opened,{f:form,fold:null},now));
  assert.deepEqual(r,{f:{t:"Bank 2",holder:"H",branch:"Main",x:[{l:"A",v:"1",s:0},{l:"B",v:"2",s:0}]},fold:"Money"});
  const cleared=copy(c.vmMerge(["t","holder","branch"],norm,now,{f:{t:"Bank",holder:"H",branch:""},fold:"Money"},now));
  assert.equal(cleared.f.branch,"");assert.equal(cleared.f.x,undefined);
});

/* v224 (egress): an unchanged board is not downloaded again, and the kept copy behaves exactly like a fresh one. */
const view=d=>copy({entries:d.c.entries,meta:d.c.meta,order:d.c.targetOrder,outbox:d.pending(),conf:d.c.CONF});
const since=(db,fn)=>{db.pulls.length=0;return fn().then(()=>db.pulls.slice());};
test("v224 repeated refreshes of an unchanged board download only the light list and change nothing",async()=>{
  const {db,phone}=await pair();await phone.pull();const was=view(phone),writes=db.log.length;
  assert.deepEqual(await since(db,async()=>{for(let i=0;i<4;i++)await phone.pull();}),["light","light","light","light"]);
  assert.deepEqual(view(phone),was);assert.equal(db.log.length,writes);
});
test("v224 another device's edit is downloaded once, even from a slow clock, and then kept",async()=>{
  const {db,phone,laptop}=await pair({skew:-86400000});await phone.pull();
  laptop.board(m=>{m.wish[0].t="Brown rice";});await laptop.settle();
  assert.deepEqual(await since(db,()=>phone.pull()),["light","full"]);
  assert.equal(phone.c.meta.wish[0].t,"Brown rice");
  assert.deepEqual(await since(db,()=>phone.pull()),["light"]);
});
test("v224 a row deleted elsewhere disappears although no time changed",async()=>{
  const {db,phone}=await pair(),row={user_id:"A",board_id:"b",item_key:"app:two",updated_at:at,payload:{notes:"x",subtasks:[]}};
  db.put(E,row);await phone.pull();assert(phone.c.entries["app:two"]);
  db.drop(E,row);assert.deepEqual(await since(db,()=>phone.pull()),["light","full"]);assert(!phone.c.entries["app:two"]);
});
test("v224 kept rows give the same result as a fresh download, with edits waiting to be sent",async()=>{
  const results=[];
  for(const fresh of [false,true]){
    const {db,phone}=await pair();await phone.pull();phone.online(false);
    phone.board(m=>{m.wish.push({id:"w9",t:"Unsent"});m.wish.splice(0,1);});
    phone.note("__timeline","notes",[{id:"n1",t:"first"},{id:"n2",t:"Unsent note"}]);
    phone.online(true);if(fresh)phone.c.boardRows=null;
    assert.deepEqual(await since(db,()=>phone.c.cloudPullEntries()),[fresh?"full":"light"]);
    assert.deepEqual(ids(copy(phone.c.meta.wish)),["w2","w9"]);assert(phone.pending().length>0);
    await phone.sync();assert.deepEqual(phone.pending(),[]);
    assert.deepEqual(ids(db.board().meta.wish),["w2","w9"]);assert.deepEqual(ids(db.entry("__timeline").notes),["n1","n2"]);
    results.push({wish:db.board().meta.wish,notes:db.entry("__timeline").notes,local:copy(phone.c.meta),order:copy(phone.c.targetOrder)});
  }
  assert.deepEqual(results[0],results[1]);
});
test("v224 using the board never edits the kept rows",async()=>{
  const {db,phone}=await pair();await phone.pull();const kept=()=>copy([...phone.c.boardRows.rows.values()]),was=kept();
  phone.online(false);phone.board(m=>{m.wish[0].t="Local only";m.goals.push({id:"g9"});});phone.c.entries["__timeline"].notes.push({id:"local"});
  const handed=await phone.c.window.__wfBoardRows("b");handed[0].payload.extra=true;
  phone.online(true);await phone.c.cloudPullEntries();phone.c.meta.wish.length=0;phone.c.entries["__inbox"].items.length=0;
  assert.deepEqual(kept(),was);assert(db.pulls.length>0);
});
test("v224 a failed light list holds the refresh and keeps the view",async()=>{
  const {db,phone}=await pair();await phone.pull();const was=view(phone);
  db.offline(true);assert.equal(await phone.c.cloudPullEntries(),false);assert.deepEqual(view(phone),was);
  db.offline(false);assert.equal(await phone.c.cloudPullEntries(),true);
});
test("v224 the Command Centre link shares the kept rows, only for the signed-in board",async()=>{
  const {db,phone}=await pair();await phone.pull();const rows=phone.c.window.__wfBoardRows;
  assert.deepEqual(await since(db,async()=>{const got=copy(await rows("b"));assert.equal(got.length,3);assert(got.every(r=>r.user_id==="A"&&r.updated_at&&r.payload));}),["light"]);
  assert.deepEqual(await since(db,async()=>{assert.equal(await rows("other"),null);phone.c.session=null;phone.c.signedIn=()=>false;assert.equal(await rows("b"),null);}),[]);
});
