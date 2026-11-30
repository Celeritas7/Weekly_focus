/* F3: isolated WF-side cross-app contract acceptance. No external services. */
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),test=require('node:test');
const source=fs.readFileSync('js/weekly-focus-app.js','utf8');
const start=source.indexOf('  var taskReminderPanel = null;'),end=source.indexOf('  function detailHtml(id)',start);
function fixture(){
  const opened=[],errors=[],rows=[{id:'s1',t:'Review chapter',done:false},{id:'gone',t:'Deleted',del:true}];
  const panel={mount(){return this},async openTask(seed){opened.push(seed)},unmount(){}};
  const ctx={sb:{},session:{user:{id:'one'},access_token:'fixture-token'},cloud:{url:'https://fixture.supabase.co',key:'fixture',board:'board/a'},boardScope:0,clearTimeout(){},navigator:{onLine:true},
    syncReady:()=>!!(ctx.sb&&ctx.session&&ctx.cloud.board),
    window:{supabase:{createClient:(_url,_key,options)=>({options})},AkatsukiBroadcastPanel:(client,options)=>{assert.equal(options.app,'wf');assert.notEqual(client,ctx.sb);assert.equal(options.hideLauncher,true);assert(options.isCurrent());return panel}},
    activeSubs:a=>a.filter(x=>!x.del),subs:()=>rows,toast:m=>errors.push(m)};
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
  ctx.session={user:{id:'one'},access_token:'fixture-token'};await ctx.openSubReminder('app:a','gone');assert.match(errors.at(-1),/no longer available/);
  ctx.window.AkatsukiBroadcastPanel=null;await ctx.openSubReminder('app:a','s1');assert.match(errors.at(-1),/did not load/);
  assert.equal(opened.length,0);
});
// N6B: F3 purchase ownership checks now exercise the reviewed RPC caller.
const plain=x=>JSON.parse(JSON.stringify(x));
const rev=n=>String(n).padStart(32,'0');
const ID='00000000-0000-4000-8000-000000000001';
function purchaseFixture(){
  const storage=new Map(),writes=[],reads=[],legacy=[],rpcReads=[],rpcHeaders=[];
  let ctx={owner:'A',board:'one',token:'token-A',generation:1},release,writeOverride=null,readOverride=null,nextId=0,failStore=false;
  let purchase={user_id:'A',seq:71,from_app:'sukkiri',to_app:'cost',kind:'purchase_request',status:'delivered',payload:{id:'wish',items:[{name:'Book',qty:2,price:500}]},reply:null};
  const target={seq:71,key:'sukkiri:wish'};
  let plan=null,revision=rev(1),ledger=new Map();
  function snap(){return {protocol:'wf.purchase.plan.v1',owner:ctx.owner,target:plain(target),availability:purchase.reply?'closed':'open',purchase:plain(purchase),plan:plain(plan),revision};}
  function envelope(p){return {protocol:'wf.purchase.plan.v1',owner:ctx.owner,target:p.p_target,expected_revision:p.p_expected_revision,change:p.p_change,request_id:p.p_request_id};}
  function apply(p){
    if(ledger.has(p.p_request_id))return {...ledger.get(p.p_request_id),replayed:true,current:snap()};
    if(p.p_expected_revision!==revision)return {...envelope(p),status:'conflict',replayed:false,current:snap()};
    if(purchase.reply || p.p_change.op==='remove'&&(!plan||plan.deleted_at)){
      const r={...envelope(p),status:'rejected',replayed:false,rejection_code:purchase.reply?'purchase_closed':'not_live_plan',rejected_revision:revision,current:snap()};
      ledger.set(p.p_request_id,r);return r;
    }
    if(p.p_change.op==='put')plan={user_id:ctx.owner,owner_app:'wf',updated_by:'wf',doc:'purchase_plan',path:'shop',item_key:target.key,value:{...(plan?.value||{}),...p.p_change.value},deleted_at:null};
    else plan={...plan,deleted_at:'2026-11-30T00:00:00Z'};
    revision=rev(Number(revision)+1);
    const r={...envelope(p),status:'saved',replayed:false,applied_revision:revision,current:snap()};
    ledger.set(p.p_request_id,r);return r;
  }
  const hub={async put(...args){legacy.push(['put',...args]);throw Error('legacy write')},async remove(...args){legacy.push(['remove',...args]);throw Error('legacy write')}};
  const db={
    from(table){const q={select(){return q},order(){return q},limit(){return q},setHeader(k,v){reads.push([table,k,v]);return q},then(resolve,reject){return new Promise(r=>{release=r}).then(resolve,reject)}};return q},
    rpc(name,p){const args=plain(p),q={setHeader(k,v){rpcHeaders.push([name,k,v]);return q},then(resolve,reject){
      return Promise.resolve().then(async()=>{
        if(name==='ga_wf_purchase_plan_read'){rpcReads.push(args);return {data:readOverride?await readOverride(args):snap(),error:null};}
        assert.equal(name,'ga_wf_purchase_plan_write');writes.push(args);
        return {data:writeOverride?await writeOverride(args,apply):apply(args),error:null};
      }).then(resolve,reject);
    }};return q}
  };
  const ls={get length(){return storage.size},key:i=>Array.from(storage.keys())[i]??null,getItem:k=>storage.get(k)??null,
    setItem(k,v){if(failStore)throw Error('quota');storage.set(k,String(v))},removeItem:k=>storage.delete(k)};
  const sandbox={window:{},localStorage:ls};
  vm.createContext(sandbox);vm.runInContext(fs.readFileSync('js/wf-purchase-adapter.js','utf8'),sandbox);
  const make=()=>sandbox.window.WfPurchases(db,hub,{context:()=>ctx,current:c=>c===ctx,uuid:()=>ID.slice(0,-1)+(++nextId)});
  let adapter=make();
  return {get adapter(){return adapter},reload(){adapter=make();return adapter},storage,writes,reads,rpcReads,rpcHeaders,legacy,shops:[{name:'Shop A'},{name:'Shop B'}],
    row:()=>({seq:71,from_app:'sukkiri',plan_key:target.key,payload:plain(purchase.payload),reply:plain(purchase.reply),plan_shop:plan&&!plan.deleted_at?plan.value.shop:null}),
    current:()=>ctx,snapshot:snap,overrideWrite:f=>{writeOverride=f},overrideRead:f=>{readOverride=f},
    failStore:()=>{failStore=true},changeSource(){purchase={...purchase,payload:{...purchase.payload,items:[{name:'New edition',qty:3,price:750}]}};revision=rev(Number(revision)+1)},
    closeSource(){purchase={...purchase,reply:{status:'logged',shop:'Actual shop'}};revision=rev(Number(revision)+1)},
    switchOwner(){ctx={owner:'B',board:'one',token:'token-B',generation:ctx.generation+1}},
    switchBoard(){ctx={...ctx,board:'two',generation:ctx.generation+1}},
    switchBack(){ctx={owner:'A',board:'one',token:'token-A2',generation:ctx.generation+1}},
    release:data=>release({data,error:null})};
}

test('F3 purchase shop planning is separate from Cost completion and item contents',async()=>{
  const f=purchaseFixture(),row=f.row(),before=JSON.stringify(row),source=plain(f.snapshot().purchase);
  const reviewed=await f.adapter.planShop(row,'Shop A',f.shops);
  assert.equal(f.writes.length,0);assert.equal(f.legacy.length,0);
  assert.deepEqual(f.rpcReads,[{p_target:{seq:71,key:'sukkiri:wish'}}]);
  assert.deepEqual(plain(reviewed.snapshot.purchase),source);
  const r=await f.adapter.submit(reviewed);
  assert.equal(r.status,'saved');
  assert.deepEqual(f.writes[0],{p_target:{seq:71,key:'sukkiri:wish'},p_expected_revision:rev(1),p_change:plain(reviewed.change),p_request_id:ID});
  assert.equal(f.writes[0].p_change.value.shop,'Shop A');
  assert.equal(JSON.stringify(row),before);assert.deepEqual(f.snapshot().purchase,source);
  assert.equal(f.adapter.pending().length,0);
  const closed={...row,reply:{status:'done'}};assert.equal(f.adapter.open(closed),false);
  await assert.rejects(f.adapter.planShop(closed,'Shop B',f.shops),/Cost already decided/);
  assert.equal(f.writes.length,1);
  const clear=await f.adapter.clearPlan(f.row());assert.equal(f.writes.length,1);
  await f.adapter.submit(clear);
  assert.deepEqual(f.writes[1].p_change,{op:'remove'});
  assert(f.snapshot().plan.deleted_at);assert.equal(f.snapshot().plan.value.shop,'Shop A');
  assert.deepEqual(f.snapshot().purchase,source);assert.equal(f.legacy.length,0);
});
test('F3 local purchase hiding remains account scoped and never writes to hub',()=>{
  const f=purchaseFixture(),row=f.row();f.adapter.hide(row);assert(f.adapter.hidden().has('sukkiri:wish'));
  f.switchOwner();assert.equal(f.adapter.hidden().size,0);assert.equal(f.writes.length,0);assert.equal(f.legacy.length,0);
});
test('F3 delayed purchase board result is rejected after account change',async()=>{
  const f=purchaseFixture(),pending=f.adapter.board();
  await Promise.resolve();assert.deepEqual(f.reads,[['akatsuki_purchases','Authorization','Bearer token-A']]);
  f.switchOwner();f.release([{payload:{id:'private-A'}}]);
  await assert.rejects(pending,/account or board changed/);
});
test('N6B stale revision stays conflict; no refreshed revision silently authorizes old edit',async()=>{
  const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);
  f.changeSource();const r=await f.adapter.submit(review);
  assert.equal(r.status,'conflict');assert.equal(f.writes[0].p_expected_revision,rev(1));
  assert.equal(f.adapter.pending()[0].state,'conflict');assert.equal(f.snapshot().plan,null);
  assert.equal(f.rpcReads.length,1);
  await assert.rejects(f.adapter.retry(ID),/No pending/);
  await assert.rejects(f.adapter.planShop(f.row(),'Shop B',f.shops),/retained purchase request/);
  f.adapter.acknowledge(ID);
  const next=await f.adapter.planShop(f.row(),'Shop B',f.shops);
  assert.equal(next.snapshot.revision,rev(2));
  await f.adapter.submit(next);assert.notEqual(f.writes[1].p_request_id,ID);
});
test('N6B exact lost response retained on reload and replayed without refreshing or changing UUID',async()=>{
  const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);
  f.overrideWrite((p,apply)=>{apply(p);throw Error('lost reply')});
  await assert.rejects(f.adapter.submit(review),/lost reply/);
  const old=plain(f.adapter.pending()[0]);assert.deepEqual(old.params,f.writes[0]);assert.equal(old.state,'pending');
  f.reload();assert.deepEqual(plain(f.adapter.pending()[0]),old);
  f.closeSource();f.overrideWrite(null);
  const r=await f.adapter.retry(ID);assert.equal(r.replayed,true);assert.equal(r.status,'saved');
  assert.deepEqual(f.writes[1],f.writes[0]);assert.equal(f.rpcReads.length,1);assert.equal(f.adapter.pending().length,0);
  assert.equal(f.snapshot().purchase.reply.shop,'Actual shop');
});
test('N6B definitive rejection retained, not retried or replaced without explicit review',async()=>{
  const f=purchaseFixture(),review=await f.adapter.clearPlan(f.row()),result=await f.adapter.submit(review);
  assert.equal(result.status,'rejected');assert.equal(result.rejection_code,'not_live_plan');
  f.reload();assert.equal(f.adapter.pending()[0].state,'rejected');
  await assert.rejects(f.adapter.retry(ID),/No pending/);
  assert.equal(f.writes.length,1);assert.equal(f.snapshot().plan,null);
  f.adapter.acknowledge(ID);assert.equal(f.adapter.pending().length,0);
});
test('N6B generic errors, malformed receipts and storage failures never imply success',async()=>{
  for(const bad of [(p,apply)=>({...apply(p),request_id:'wrong'}),(p,apply)=>({...apply(p),applied_revision:rev(1)}),()=>{throw Error('42501')}]) {
    const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);f.overrideWrite(bad);
    await assert.rejects(f.adapter.submit(review));assert.equal(f.adapter.pending()[0].state,'pending');
    assert.throws(()=>f.adapter.acknowledge(ID),/must be retained/);
  }
  const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);
  f.failStore();await assert.rejects(f.adapter.submit(review),/quota/);assert.equal(f.writes.length,0);
});
test('N6B shop names must be exact and unique in owned list; no typed or substituted shops',async()=>{
  const f=purchaseFixture();
  for(const [name,shops] of [['shop a',f.shops],['Shop A ',f.shops],['Shop A',[...f.shops,{name:'Shop A'}]],['Shop A',null]])
    await assert.rejects(f.adapter.planShop(f.row(),name,shops),/exactly one shop/);
  await assert.rejects(f.adapter.planShop({...f.row(),seq:0},'Shop A',f.shops),/identity/);
  await assert.rejects(f.adapter.planShop({...f.row(),plan_key:'wrong:key'},'Shop A',f.shops),/key/);
  assert.equal(f.rpcReads.length,0);assert.equal(f.writes.length,0);
});
test('N6B retained records and late responses cannot cross account or board',async()=>{
  const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);
  let finish,entered;
  const enteredWrite=new Promise(r=>entered=r);
  f.overrideWrite((p,apply)=>{const result=apply(p);entered();return new Promise(r=>finish=()=>r(result))});
  const sending=f.adapter.submit(review);await enteredWrite;
  f.switchOwner();assert.equal(f.adapter.pending().length,0);finish();
  await assert.rejects(sending,/account or board changed/);
  f.switchBack();const retained=plain(f.adapter.pending()[0]);assert.equal(retained.id,ID);
  f.switchBoard();assert.equal(f.adapter.pending().length,0);
  await assert.rejects(f.adapter.retry(ID),/No pending/);
  f.switchBack();f.overrideWrite(null);await f.adapter.retry(ID);
  assert.deepEqual(f.writes[1],f.writes[0]);assert.equal(f.adapter.pending().length,0);
});
test('N6B review result cannot be reused after scope change or modified before confirmation',async()=>{
  const f=purchaseFixture(),review=await f.adapter.planShop(f.row(),'Shop A',f.shops);
  review.change.value.shop='Shop B';
  await assert.rejects(f.adapter.submit(review),/explicitly reviewed/);assert.equal(f.writes.length,0);
  const next=await f.adapter.planShop(f.row(),'Shop A',f.shops);f.switchBoard();
  await assert.rejects(f.adapter.submit(next),/account or board changed/);assert.equal(f.writes.length,0);
});
function callerFixture(){
  const f=purchaseFixture(),events={},messages=[],local={id:'local',t:'Local item',shop:''};
  let row=f.row();
  const c={PB:{rows:[row],shops:f.shops,review:null,planBusy:false},P_SELECT:null,P_DRAG:null,P_MOVE:null,
    WISH_SEL:null,WS_SHOP:null,WS_MOVE:null,WS_DET:null,boardScope:1,cloud:{board:'one'},
    pApi:()=>f.adapter,rmScope:()=>f.current(),rmCurrent:x=>x===f.current(),pById:id=>id==='external'?{pr:row}:null,
    pRowOf:()=>null,wishArr:()=>[local],wishShopName:s=>s,saveWish(){},akEdit(){},
    renderWish(){},renderHome(){},paintWishSheet(){},closeWishSheet(){c.WS_SHOP=null},pRefresh(){},
    toast:m=>messages.push(m),esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;'),
    document:{body:{classList:{add(){},remove(){}}},addEventListener:(k,fn)=>{(events[k]||=[]).push(fn)}}};
  vm.createContext(c);
  const extract=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+1);assert(i>=0&&j>i,a);return source.slice(i,j)};
  vm.runInContext(extract('  function pPlanRender()','  function pRowOf(w)'),c);
  vm.runInContext(extract('  function pAssignment(id)','  function wishPlace(name)'),c);
  vm.runInContext(extract('  document.addEventListener("dragstart",','  window.addEventListener("resize",'),c);
  vm.runInContext(extract('    /* home-screen actions','      if (a === "bopen")')+'    });',c);
  const click=(a,k)=>events.click[0]({target:{closest:()=>({getAttribute:n=>n==='data-hact'?a:k})}});
  const dt={id:null,setData(k,v){this.id=v},getData(){return this.id}};
  const drag=id=>events.dragstart[0]({target:{closest:()=>({getAttribute:()=>id})},dataTransfer:dt,preventDefault(){}});
  const drop=shop=>events.drop[0]({target:{closest:()=>({id:shop===null?'wishTray':'box',getAttribute:()=>shop,classList:{remove(){}}})},dataTransfer:dt,preventDefault(){}});
  return {f,c,click,drag,drop,local,messages,replaceRow(){row=plain(row);c.PB.rows=[row]}};
}
const settle=()=>new Promise(r=>setImmediate(r));
test('N6B real Wishlist drag/drop and confirm handlers read first, then send exact plan; render sends nothing',async()=>{
  const {f,c,drag,drop,click}=callerFixture();
  drag('external');drop('Shop A');await settle();
  assert.equal(f.rpcReads.length,1);assert.equal(f.writes.length,0);assert.equal(c.PB.rows[0].plan_shop,null);
  assert.match(c.pReviewHtml(),/Confirm reviewed change/);assert.match(c.pReviewHtml(),/Book/);
  c.pReviewHtml();assert.equal(f.writes.length,0);
  click('pplanconfirm',null);await settle();assert.equal(f.writes.length,1);assert.equal(c.PB.review,null);assert.equal(f.snapshot().plan.value.shop,'Shop A');
});
test('N6B real move-to and clear controls require explicit confirmation; old drag after refresh is discarded',async()=>{
  const {f,c,drag,drop,click,replaceRow}=callerFixture();
  drag('external');replaceRow();drop('Shop A');await settle();assert.equal(f.rpcReads.length,0);
  click('wmove','external');click('wmoveto','external|Shop A');await settle();
  assert.equal(f.writes.length,0);click('pplanconfirm',null);await settle();
  click('wmove','external');click('wmoveto','external|');await settle();
  assert.equal(c.PB.review.change.op,'remove');assert.equal(f.writes.length,1);
  click('pplanconfirm',null);await settle();assert.equal(f.writes.length,2);assert.deepEqual(f.writes[1].p_change,{op:'remove'});
});
test('N6B actual local-only Wishlist assignment remains local and uses no RPC',()=>{
  const {f,drag,drop,local}=callerFixture();drag('local');drop('Shop A');
  assert.equal(local.shop,'Shop A');assert.equal(f.writes.length,0);assert.equal(f.rpcReads.length,0);
});

test('N6B empty or unavailable Cost catalog does not erase local shop display; malformed replies are not closure',()=>{
  const a=source.indexOf('  function pOpen(r)'),b=source.indexOf('  var P_SENDER',a);
  assert(a>=0&&b>a);
  const c={PB:{shops:[]}};vm.createContext(c);vm.runInContext(source.slice(a,b),c);
  assert.equal(c.pShopNames(),null);assert.equal(c.pCanon('Local shop'),'Local shop');
  for(const reply of [null,{},[],{status:''},{status:123},'logged'])assert.equal(c.pDecided({reply}),false);
  assert.equal(c.pDecided({reply:{status:'logged'}}),true);
  assert.equal(c.pOpen({reply:{status:''}}),false);
  c.PB.shops=[{name:'Shop A'},{name:'Shop A'}];assert.equal(c.pShopNames(),null);
});
test('N6B actual refresh reads only, holds malformed reply and scopes sender wish closure to current board',async()=>{
  const f=purchaseFixture(),ctx=f.current(),base=f.row();
  const rows=[{...base,from_app:'wf',payload:{id:'bad'},src_addr:{board_id:'one'},reply:[]},
    {...base,from_app:'wf',payload:{id:'other'},src_addr:{board_id:'two'},reply:{status:'logged'}},
    {...base,from_app:'wf',payload:{id:'closed'},src_addr:{board_id:'one'},reply:{status:'logged'}},base];
  const api={board:async()=>rows,shops:async()=>f.shops,hidden:()=>new Set(),keyOf:r=>r.from_app+':'+r.payload.id};
  const c={PB:{rows:[],shops:null,at:0,shAt:0,busy:false,closed:{}},pApi:()=>api,rmScope:()=>ctx,rmCurrent:x=>x===ctx,
    akNotReady:()=>false,akLog(){},renderWish(){},renderHome(){},console};
  vm.createContext(c);
  const a=source.indexOf('  function pOpen(r)'),b=source.indexOf('  function pApi()',a);
  const i=source.indexOf('  async function pRefresh(force)'),j=source.indexOf('  /* A drop only opens a review',i);
  assert(a>=0&&b>a&&i>=0&&j>i);
  vm.runInContext(source.slice(a,b)+source.slice(i,j),c);
  await c.pRefresh(true);assert.deepEqual(plain(c.PB.closed),{closed:1});
  assert.deepEqual(plain(c.PB.rows),[base]);assert.equal(f.writes.length,0);assert.equal(f.rpcReads.length,0);
});
