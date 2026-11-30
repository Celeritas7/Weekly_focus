/* N6B — Reviewed, owner-scoped purchase plan caller. The legacy hub is
 * deliberately not a write fallback. Cost alone owns purchase decisions. */
(function () {
  const PROTOCOL='wf.purchase.plan.v1';
  const REJECTIONS=new Set(['purchase_missing','purchase_ambiguous','purchase_closed','legacy_reconciliation','invalid_change','shop_unavailable','not_live_plan']);
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const obj=x=>!!x && typeof x==='object' && !Array.isArray(x);
  const copy=x=>JSON.parse(JSON.stringify(x));
  const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':obj(x)?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
  const same=(a,b)=>canonical(a)===canonical(b);
  const revision=x=>typeof x==='string' && /^[0-9a-f]{32}$/.test(x);
  const uuid=x=>typeof x==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
  const OPEN=r=>!!r && (r.reply==null || obj(r.reply) && r.reply.status==null);
  const keyOf=row=>row.plan_key || (row.from_app+':'+row.payload.id);
  function targetOf(row){
    if(!obj(row)||!obj(row.payload)||typeof row.payload.id!=='string'||!row.payload.id||
       typeof row.from_app!=='string'||!row.from_app||row.from_app.includes(':')||
       !Number.isSafeInteger(row.seq)||row.seq<=0)throw new Error('Purchase identity needs review');
    const key=row.from_app+':'+row.payload.id;
    if(row.plan_key!=null && row.plan_key!==key || /[\u0000-\u001f\u007f]/.test(key))throw new Error('Purchase key needs review');
    return {seq:row.seq,key};
  }
  function snapshot(s,owner,target){
    if(!obj(s)||s.protocol!==PROTOCOL||s.owner!==owner||!same(s.target,target)||!revision(s.revision)||
       !['open','closed','missing','ambiguous'].includes(s.availability)||!own(s,'purchase')||!own(s,'plan'))throw new Error('Unconfirmed purchase snapshot');
    if(s.availability==='missing'){
      if(s.purchase!==null||s.plan!==null)throw new Error('Invalid missing purchase snapshot');
    }else{
      const p=s.purchase;
      if(!obj(p)||p.user_id!==owner||p.to_app!=='cost'||p.kind!=='purchase_request'||!same(targetOf(p),target))throw new Error('Purchase snapshot identity mismatch');
      if(s.availability==='open' && (!OPEN(p)||!['pending','delivered'].includes(p.status)))throw new Error('Invalid open purchase snapshot');
    }
    const p=s.plan;
    if(p!==null&&(!obj(p)||p.user_id!==owner||p.owner_app!=='wf'||p.doc!=='purchase_plan'||p.path!=='shop'||p.item_key!==target.key||!own(p,'deleted_at')||!own(p,'value')))throw new Error('Purchase plan snapshot identity mismatch');
    return s;
  }
  function shopChange(shop){
    if(shop===null)return {op:'remove'};
    if(typeof shop!=='string'||!shop.trim()||/[\u0000-\u001f\u007f]/.test(shop))throw new Error('Choose an exact Cost shop');
    return {op:'put',value:{shop,at:new Date().toISOString()}};
  }
  function validChange(c){
    return same(c,{op:'remove'}) || obj(c)&&Object.keys(c).length===2&&c.op==='put'&&obj(c.value)&&Object.keys(c.value).length===2&&
      typeof c.value.shop==='string'&&!!c.value.shop.trim()&&typeof c.value.at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(c.value.at);
  }
  function WfPurchases(supabase, _legacyHub, opts={}){
    const storage=opts.storage||localStorage, reviews=new WeakMap(), busy=new Set();
    const capture=()=>opts.context&&opts.context();
    const valid=ctx=>!!ctx&&!!ctx.owner&&!!ctx.board&&!!ctx.token&&!!opts.current&&opts.current(ctx);
    const requireScope=()=>{const ctx=capture();if(!valid(ctx))throw new Error('Purchase account or board changed');return ctx;};
    const assertScope=ctx=>{if(!valid(ctx))throw new Error('Purchase account or board changed');};
    const hiddenKey=ctx=>'wf_purchase_hidden:scope:'+JSON.stringify([ctx.owner]);
    const prefix=ctx=>'wf_purchase_plan:v1:'+JSON.stringify([ctx.owner,ctx.board])+':';
    const recordKey=(ctx,id)=>prefix(ctx)+id;
    const scopeOf=ctx=>({owner:ctx.owner,board:ctx.board});
    async function query(ctx,make){
      assertScope(ctx);
      const result=await make().setHeader('Authorization','Bearer '+ctx.token);
      assertScope(ctx);
      if(!result||result.error)throw new Error(result&&result.error?result.error.message:'No purchase response');
      return result.data;
    }
    const rpc=(ctx,name,args)=>query(ctx,()=>supabase.rpc(name,args));
    function validateRecord(ctx,entry,id){
      if(!obj(entry)||entry.version!==1||!same(entry.scope,scopeOf(ctx))||!uuid(id)||entry.id!==id||
        !['pending','conflict','rejected'].includes(entry.state)||!obj(entry.params)||Object.keys(entry.params).length!==4||
        entry.params.p_request_id!==id||!revision(entry.params.p_expected_revision)||!validChange(entry.params.p_change))throw new Error('Purchase journal needs recovery; stored evidence retained');
      const t=entry.params.p_target;
      if(!obj(t)||!Number.isSafeInteger(t.seq)||t.seq<=0||typeof t.key!=='string')throw new Error('Invalid retained purchase identity');
      snapshot(entry.review,ctx.owner,t);
      if(entry.review.availability!=='open'||entry.review.revision!==entry.params.p_expected_revision)throw new Error('Invalid retained purchase review');
      if(entry.state!=='pending'){
        checkResponse(ctx,entry,entry.response);
        if(entry.response.status!==entry.state)throw new Error('Invalid retained purchase outcome');
      }
      return entry;
    }
    function load(ctx,id){
      const raw=storage.getItem(recordKey(ctx,id));
      if(raw===null)return null;
      return {raw,entry:validateRecord(ctx,JSON.parse(raw),id)};
    }
    function entries(ctx){
      assertScope(ctx);
      const ids=[];
      for(let i=0;i<storage.length;i++){
        const k=storage.key(i);
        if(k&&k.startsWith(prefix(ctx)))ids.push(k.slice(prefix(ctx).length));
      }
      return ids.map(id=>load(ctx,id)).filter(Boolean).map(x=>x.entry);
    }
    function retain(ctx,entry){
      assertScope(ctx);
      const key=recordKey(ctx,entry.id),raw=JSON.stringify(entry);
      if(storage.getItem(key)!==null)throw new Error('Purchase request UUID already exists');
      storage.setItem(key,raw);
      if(storage.getItem(key)!==raw)throw new Error('Purchase request was not durably retained');
    }
    function checkResponse(ctx,entry,r){
      const p=entry.params;
      if(!obj(r)||r.protocol!==PROTOCOL||r.owner!==ctx.owner||!same(r.target,p.p_target)||
         r.expected_revision!==p.p_expected_revision||!same(r.change,p.p_change)||r.request_id!==entry.id||
         typeof r.replayed!=='boolean')throw new Error('Unconfirmed purchase outcome');
      snapshot(r.current,ctx.owner,p.p_target);
      if(r.status==='saved'){
        if(!revision(r.applied_revision)||r.applied_revision===p.p_expected_revision)throw new Error('Invalid saved purchase receipt');
        if(!r.replayed&&(r.current.revision!==r.applied_revision||r.current.availability!=='open'||!same(r.current.purchase,entry.review.purchase)))throw new Error('Invalid fresh purchase receipt');
        if(!r.replayed){
          const plan=r.current.plan,change=p.p_change,old=entry.review.plan;
          const expected=change.op==='put'?Object.assign({},old?old.value:{},change.value):old&&old.value;
          if(!plan||plan.updated_by!=='wf'||!same(plan.value,expected)||(plan.deleted_at===null)!==(change.op==='put'))throw new Error('Unconfirmed saved plan');
        }
      }else if(r.status==='rejected'){
        if(!REJECTIONS.has(r.rejection_code)||r.rejected_revision!==p.p_expected_revision||
           !r.replayed&&!same(r.current,entry.review))throw new Error('Invalid rejected purchase receipt');
      }else if(r.status==='conflict'){
        if(r.replayed||r.current.revision===p.p_expected_revision)throw new Error('Invalid purchase conflict');
      }else throw new Error('Unconfirmed purchase outcome');
      return r;
    }
    async function send(ctx,id){
      assertScope(ctx);
      const loaded=load(ctx,id);
      if(!loaded||loaded.entry.state!=='pending')throw new Error('No pending purchase request to retry');
      if(busy.has(id))return {status:'pending'};
      busy.add(id);
      try{
        const r=checkResponse(ctx,loaded.entry,await rpc(ctx,'ga_wf_purchase_plan_write',copy(loaded.entry.params)));
        assertScope(ctx);
        const key=recordKey(ctx,id);
        // Another tab may already have processed this exact request. Never
        // replace its newer journal state or resurrect a cleared receipt.
        if(storage.getItem(key)===loaded.raw){
          if(r.status==='saved')storage.removeItem(key);
          else storage.setItem(key,JSON.stringify({...loaded.entry,state:r.status,response:r}));
        }
        return copy(r);
      }finally{busy.delete(id);}
    }
    async function review(row,shop,shops){
      const ctx=requireScope(),target=targetOf(row);
      if(!OPEN(row))throw new Error('Cost already decided; no shop change');
      if(entries(ctx).some(e=>same(e.params.p_target,target)))throw new Error('Review or retry the retained purchase request first');
      if(shop!==null&&(!Array.isArray(shops)||shops.filter(s=>s&&s.name===shop).length!==1))throw new Error('Choose exactly one shop from Cost’s owned list');
      // This is a read only. The UI must display the returned source and plan
      // and require a fresh explicit confirmation before submit().
      const s=snapshot(await rpc(ctx,'ga_wf_purchase_plan_read',{p_target:target}),ctx.owner,target);
      if(s.availability!=='open')throw new Error('Purchase is '+s.availability+'; review Cost’s list');
      const change=shopChange(shop);
      const result={snapshot:copy(s),change:copy(change)};
      reviews.set(result,{ctx,snapshot:copy(s),change:copy(change)});
      return result;
    }
    async function submit(reviewed){
      const owned=reviews.get(reviewed);
      if(!owned||!same(reviewed,{snapshot:owned.snapshot,change:owned.change}))throw new Error('Purchase must be explicitly reviewed again');
      const {ctx,snapshot:s,change}=owned;assertScope(ctx);
      if(entries(ctx).some(e=>same(e.params.p_target,s.target)))throw new Error('Review or retry the retained purchase request first');
      const id=(opts.uuid||(()=>crypto.randomUUID()))();
      if(!uuid(id))throw new Error('Could not allocate purchase request UUID');
      const entry={version:1,scope:scopeOf(ctx),id,state:'pending',review:copy(s),
        params:{p_target:copy(s.target),p_expected_revision:s.revision,p_change:copy(change),p_request_id:id}};
      retain(ctx,entry);
      reviews.delete(reviewed);
      return send(ctx,id);
    }
    return {
      async board(){
        const ctx=requireScope();
        return await query(ctx,()=>supabase.from('akatsuki_purchases').select('seq,from_app,src_addr,payload,reply,reply_seq,created_at,plan_key,plan_shop').order('seq',{ascending:false}).limit(500))||[];
      },
      open:OPEN,boxOf:row=>row.plan_shop||null,keyOf,targetOf,
      async shops(){
        const ctx=requireScope();
        return await query(ctx,()=>supabase.from('akatsuki_shops').select('*').order('name'))||[];
      },
      planShop:(row,shop,shops)=>review(row,shop,shops),
      clearPlan:row=>review(row,null,[]),
      submit,
      pending:()=>entries(requireScope()).map(copy),
      retry:id=>send(requireScope(),id),
      acknowledge(id){
        const ctx=requireScope(),record=load(ctx,id);
        if(!record||record.entry.state==='pending'||busy.has(id))throw new Error('Unconfirmed purchase request must be retained');
        if(storage.getItem(recordKey(ctx,id))===record.raw)storage.removeItem(recordKey(ctx,id));
      },
      hide(row){
        const k=hiddenKey(requireScope()),s=new Set(JSON.parse(storage.getItem(k)||'[]'));
        s.add(keyOf(row));storage.setItem(k,JSON.stringify([...s]));
      },
      hidden(){return new Set(JSON.parse(storage.getItem(hiddenKey(requireScope()))||'[]'));}
    };
  }
  window.WfPurchases=WfPurchases;
})();
