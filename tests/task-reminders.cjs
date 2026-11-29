/* F3: isolated WF-side cross-app contract acceptance. No external services. */
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),test=require('node:test');
const source=fs.readFileSync('js/weekly-focus-app.js','utf8');
const start=source.indexOf('  var taskReminderPanel = null;'),end=source.indexOf('  function detailHtml(id)',start);
function fixture(){
  const opened=[],errors=[],rows=[{id:'s1',t:'Review chapter',done:false},{id:'gone',t:'Deleted',del:true}];
  const panel={mount(){return this},async openTask(seed){opened.push(seed)},unmount(){}};
  const ctx={sb:{},session:{user:{id:'one'}},cloud:{board:'board/a'},window:{AkatsukiBroadcastPanel:(client,options)=>{assert.equal(options.app,'wf');assert.equal(client,ctx.sb);assert.equal(options.hideLauncher,true);return panel}},activeSubs:a=>a.filter(x=>!x.del),subs:()=>rows,toast:m=>errors.push(m)};
  vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
  return {ctx,opened,errors,rows};
}
test('F3 reminder uses exact task address and leaves checklist completion unchanged',async()=>{
  const {ctx,opened,rows}=fixture(),before=JSON.stringify(rows);
  await ctx.openSubReminder('study:MEDICINE/Neurology','s1');
  assert.equal(opened[0].sourceTaskId,JSON.stringify(['board/a','study:MEDICINE/Neurology','s1']));
  assert.equal(opened[0].type,'do');assert.equal(opened[0].title,'Review chapter');
  assert.match(opened[0].body,/separate from the checklist checkbox/);
  assert.equal(JSON.stringify(rows),before);assert(source.includes('if (a === "subreminder")'));
});
test('F3 reminder identity distinguishes boards and projects with identical leaf IDs',async()=>{
  const {ctx,opened}=fixture();
  await ctx.openSubReminder('app:a|b','s1');await ctx.openSubReminder('app:a','s1');
  ctx.cloud.board='board/b';await ctx.openSubReminder('app:a','s1');
  assert.equal(new Set(opened.map(s=>s.sourceTaskId)).size,3);
});
test('F3 signed-out, deleted and unavailable editor requests do not open a reminder',async()=>{
  const {ctx,opened,errors}=fixture();
  ctx.session=null;await ctx.openSubReminder('app:a','s1');assert.match(errors.at(-1),/Sign in/);
  ctx.session={user:{id:'one'}};await ctx.openSubReminder('app:a','gone');assert.match(errors.at(-1),/no longer available/);
  ctx.window.AkatsukiBroadcastPanel=null;await ctx.openSubReminder('app:a','s1');assert.match(errors.at(-1),/did not load/);
  assert.equal(opened.length,0);
});
function purchaseFixture(){
  const storage=new Map(),writes=[],reads=[];let ctx={owner:'A',board:'one',token:'token-A'},release;
  const hub={async put(...args){writes.push(['put',...args]);return {status:'ok'}},async remove(...args){writes.push(['remove',...args]);return {status:'ok'}}};
  const db={from(table){const q={select(){return q},order(){return q},limit(){return q},setHeader(k,v){reads.push([table,k,v]);return q},then(resolve,reject){return new Promise(r=>{release=r}).then(resolve,reject)}};return q}};
  const sandbox={window:{},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v))}};
  vm.createContext(sandbox);vm.runInContext(fs.readFileSync('js/wf-purchase-adapter.js','utf8'),sandbox);
  const adapter=sandbox.window.WfPurchases(db,hub,{context:()=>ctx,current:c=>c===ctx});
  return {adapter,writes,reads,switchOwner(){ctx={owner:'B',board:'one',token:'token-B'}},release:data=>release({data,error:null})};
}
test('F3 purchase shop planning is separate from Cost completion and item contents',async()=>{
  const {adapter,writes}=purchaseFixture(),row={from_app:'wf',payload:{id:'wish',items:[{name:'Book',qty:2,price:500}]}};
  const before=JSON.stringify(row);await adapter.planShop(row,'Shop A');
  assert.deepEqual(writes[0].slice(0,4),['put','purchase_plan','shop','wf:wish']);
  assert.equal(writes[0][4].shop,'Shop A');assert.equal(JSON.stringify(row),before);
  const closed={...row,reply:{status:'done'}};assert.equal(adapter.open(closed),false);
  assert.equal((await adapter.planShop(closed,'Shop B')).status,'closed');assert.equal(writes.length,1);
  await adapter.clearPlan(row);assert.deepEqual(writes[1],['remove','purchase_plan','shop','wf:wish']);
});
test('F3 local purchase hiding remains account scoped and never writes to hub',()=>{
  const f=purchaseFixture(),row={from_app:'other',payload:{id:'same'}};
  f.adapter.hide(row);assert(f.adapter.hidden().has('other:same'));f.switchOwner();
  assert.equal(f.adapter.hidden().size,0);assert.equal(f.writes.length,0);
});
test('F3 delayed purchase board result is rejected after account change',async()=>{
  const f=purchaseFixture(),pending=f.adapter.board();
  await Promise.resolve();assert.deepEqual(f.reads,[['akatsuki_purchases','Authorization','Bearer token-A']]);
  f.switchOwner();f.release([{payload:{id:'private-A'}}]);
  await assert.rejects(pending,/account or board changed/);
});
