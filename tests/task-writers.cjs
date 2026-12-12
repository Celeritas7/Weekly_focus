const {test} = require("node:test");
const assert = require("node:assert/strict");
const modulePromise = import("../js/wf-revision-writers.mjs");

test("Roadmap retries a lost commit or reply with the originating ID and revision", async () => {
  const {applyRoadmap} = await modulePromise;
  for (const kind of ["task.done","task.skipped"]) {
    const request = {id:"hub-2",board:"board",item:"app:a",sub:"leaf",base:5,kind};
    const seen = [];
    let replies = 0;
    async function commit(op) {
      seen.push(op);
      if (seen.length === 1) throw Error("offline after commit");
      return {status:"replayed",version:6};
    }
    async function reply() {
      if (++replies === 1) throw Error("hub unavailable");
    }
    await assert.rejects(applyRoadmap(request,commit,reply),/offline/);
    assert.equal(replies,0);
    await assert.rejects(applyRoadmap(request,commit,reply),/unavailable/);
    assert.equal(await applyRoadmap(request,commit,reply),"confirmed");
    assert.deepEqual(seen[0], seen[2]);
    assert.equal(seen[0].intent.field,kind === "task.done" ? "done" : "lat");
    assert.equal(await applyRoadmap(request,async()=>({status:"conflict"}),assert.fail),"review");
    assert.equal(await applyRoadmap({...request,base:null},assert.fail,assert.fail),"review");
  }
});

test("CC rereads the desired flag after a conflict and sends only the owned field",async () => {
  const {reflectCC} = await modulePromise;
  let reads = 0, writes = 0;
  assert.equal(await reflectCC(async()=>({board:"board",item:"app:a",revision:++reads,
      current:false,desired:reads === 1}),async op=>{
    writes++;
    assert.deepEqual(op.intent,{field:"ccActive",sub:null,value:true});
    return {status:"conflict"};
  }),"current");
  assert.equal(writes,1);
  assert.equal(reads,2);
});

test("hosted revision transport uses only the twenty-eight namespaced endpoint contracts",async()=>{
  const {hostedRevisionClient}=await import("../js/wf-revision-mount.mjs");
  const calls=[],native={rpc(name,args){calls.push({name,args});return {setHeader(k,v){return {k,v};}};}};
  const client=hostedRevisionClient(native),names=["read_scope","read_mount","list_mount_boards","read_lifecycle","read_entry",
    "complete","edit_task","edit_advanced","change_lifecycle","apply_roadmap","ordinary_lifecycle","list_inventory_boards","read_mixed","read_ancillary","change_ancillary","read_record_labels","read_special_details","read_record_editor","read_record_layout","read_private_fields","private_record","read_tapal_refs","read_board_extras","read_wishlist","read_board_activity","read_schedule","read_sphere","read_flow"];
  for(const name of names)assert.deepEqual(client.rpc(name,{p_board:"b"}).setHeader("Authorization","Bearer pinned"),{k:"Authorization",v:"Bearer pinned"});
  assert.deepEqual(calls.map(x=>x.name),names.map(n=>"wf_rev_"+n));
  for(const name of ["reflect_cc","read_cc","akatsuki_consume","enroll","wf_rev_complete","from"])
    assert.throws(()=>client.rpc(name,{}),/Unsupported hosted revision endpoint/);
  assert.equal(calls.length,28);assert.equal(client.from,undefined);
});


const OWNER="00000000-0000-4000-8000-000000000001",OTHER="00000000-0000-4000-8000-000000000002";
const EPOCH="11111111-1111-4111-8111-111111111111";
function scopeStorage(initial=[]){
  const values=new Map(initial);
  return {get length(){return values.size;},key:i=>[...values.keys()][i]??null,
    getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),values};
}
function accessFixture({owner=OWNER,board="weekly",reply,current=()=>true,token="pinned"}={}){
  const calls=[];
  const context={owner,board,token,current,client:{rpc(name,args){
    calls.push([name,args]);
    return {setHeader(k,v){
      assert.equal(k,"Authorization");assert.equal(v,"Bearer "+token);
      return reply();
    }};
  }}};
  return {context,calls};
}
const disposition=(mode,epoch=mode==="legacy"?null:EPOCH,owner=OWNER,board="weekly")=>
  ({data:[{owner_id:owner,board_id:board,epoch,protocol:1,mode}],error:null});

test("scope routing requires an exact explicit authenticated disposition, never absence or cache",async()=>{
  const {resolveBoardAccess}=await import("../js/wf-revision-mount.mjs");
  const storage=scopeStorage();
  const key="wf_revision_protection_v1:"+JSON.stringify([OWNER,"weekly"]);
  let response=disposition("legacy");
  const {context,calls}=accessFixture({reply:async()=>response});
  assert.deepEqual(await resolveBoardAccess(context,()=>true,storage),
    {mode:"legacy",owner_id:OWNER,board_id:"weekly",epoch:null,protocol:1});
  assert.equal(storage.length,0);
  assert.deepEqual(calls[0],["read_scope",{p_board:"weekly"}]);
  for(const malformed of [
    {data:[],error:null},{data:null,error:{message:"missing RPC"}},
    disposition("revision",EPOCH,OTHER),disposition("revision",EPOCH,OWNER,"other"),
    disposition("revision",null),disposition("legacy",EPOCH),
    disposition("unknown"),{data:[...disposition("legacy").data,...disposition("legacy").data],error:null},
    {data:[{...disposition("legacy").data[0],protocol:2}],error:null}
  ]){
    response=malformed;
    assert.equal((await resolveBoardAccess(context,()=>true,storage)).mode,"held");
    assert.equal(storage.length,0);
  }
  response=disposition("revision");
  assert.equal((await resolveBoardAccess(context,()=>true,storage)).epoch,EPOCH);
  assert.equal(storage.getItem(key),"revision");
  const before=calls.length;
  assert.equal((await resolveBoardAccess(context,()=>false,storage)).reason,"offline");
  assert.equal(calls.length,before);
  response=disposition("legacy");
  assert.equal((await resolveBoardAccess(context,()=>true,storage)).reason,"retirement-unverified");
  assert.equal(storage.getItem(key),"held");
  response=disposition("held",null);
  assert.equal((await resolveBoardAccess(context,()=>true,storage)).reason,"server-held");
  for(const [owner,board] of [[OWNER,"other"],[OTHER,"weekly"]]){
    const f=accessFixture({owner,board,reply:async()=>disposition("legacy",null,owner,board)});
    assert.equal((await resolveBoardAccess(f.context,()=>true,storage)).mode,"legacy");
  }
});

test("scope route holds retained prior-epoch queues, failed requests and late Auth replies without deleting evidence",async()=>{
  const {resolveBoardAccess}=await import("../js/wf-revision-mount.mjs");
  const prior="wf_revision_outbox_v2:"+JSON.stringify([OWNER,"weekly",EPOCH]);
  const old="wf_revision_binding_v1:"+JSON.stringify([OWNER,"weekly"]);
  const marker="wf_revision_protection_v1:"+JSON.stringify([OWNER,"weekly"]);
  for(const name of [prior,old,"wf_revision_handoff_v1:"+JSON.stringify([OWNER,"weekly",EPOCH])]){
    const storage=scopeStorage([[name,"unreadable retained evidence"]]);
    const f=accessFixture({reply:async()=>disposition("legacy")});
    assert.equal((await resolveBoardAccess(f.context,()=>true,storage)).reason,"retirement-unverified");
    assert.equal(storage.getItem(name),"unreadable retained evidence");
  }
  const storage=scopeStorage([[prior,"keep"]]);
  const failed=accessFixture({reply:async()=>{throw Error("network unavailable");}});
  assert.equal((await resolveBoardAccess(failed.context,()=>true,storage)).mode,"held");
  assert.equal(storage.getItem(prior),"keep");
  assert.equal(storage.getItem(marker),null);
  let active=true,finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const f=accessFixture({current:()=>active,reply:()=>pending});
  const result=resolveBoardAccess(f.context,()=>true,storage);
  active=false;finish(disposition("revision"));
  assert.equal((await result).mode,"held");
  assert.equal(storage.getItem(marker),null);
  assert.equal(storage.getItem(prior),"keep");
  const broken=scopeStorage();
  broken.setItem=()=>{throw Error("storage unavailable");};
  const enrolled=accessFixture({reply:async()=>disposition("revision")});
  assert.equal((await resolveBoardAccess(enrolled.context,()=>true,broken)).mode,"held");
});


test("ordinary offline drafts require matching saved admission and cache, never authorize transport",async()=>{
  const {resolveBoardAccess,rememberOrdinaryDraft,canOpenOrdinaryDraft}=await import("../js/wf-revision-mount.mjs");
  const cacheKey="wf_cache:"+OWNER+":weekly",hint="wf_ordinary_draft_v1:"+JSON.stringify([OWNER,"weekly"]);
  const outbox="wf_outbox:"+OWNER+":weekly",held="wf_held:"+OWNER+":weekly";
  const cache=JSON.stringify({v:1,inv:{apps:[],study:[],office:[]},entries:{},meta:{},t:[]});
  const storage=scopeStorage([[cacheKey,cache],[outbox,'{"entry:app:one":{"saved":true}}']]);
  const {context,calls}=accessFixture({reply:async()=>disposition("legacy")});
  assert.equal(canOpenOrdinaryDraft(context,storage),false);
  const access=await resolveBoardAccess(context,()=>true,storage);
  assert.equal(rememberOrdinaryDraft(context,access,storage,()=>false),false);
  assert.equal(rememberOrdinaryDraft(context,{...access,board_id:"other"},storage,()=>true),false);
  assert.equal(storage.getItem(hint),null);
  assert.equal(rememberOrdinaryDraft(context,access,storage,()=>true),true);
  assert.equal(canOpenOrdinaryDraft(context,storage),true);
  assert.equal(canOpenOrdinaryDraft({...context,owner:OTHER},storage),false);
  assert.equal(canOpenOrdinaryDraft({...context,board:"other"},storage),false);
  assert.equal(canOpenOrdinaryDraft({...context,current:()=>false},storage),false);
  assert.equal((await resolveBoardAccess(context,()=>false,storage)).reason,"offline");
  assert.equal(calls.length,1);
  for(const [k,value] of [[cacheKey,"invalid"],[outbox,"invalid"],[held,"[]"],[hint,'{"owner":"wrong","board":"weekly","protocol":1}']]){
    const copy=scopeStorage(storage.values);copy.setItem(k,value);
    assert.equal(canOpenOrdinaryDraft(context,copy),false);
    assert.equal(copy.getItem(k),value);
  }
  for(const prefix of ["wf_revision_protection_v1:","wf_revision_binding_v1:","wf_revision_outbox_v1:","wf_revision_outbox_v2:","wf_revision_handoff_v1:"]){
    const key=prefix+JSON.stringify(prefix.endsWith("v2:")||prefix.includes("handoff")?[OWNER,"weekly",EPOCH]:[OWNER,"weekly"]);
    const copy=scopeStorage(storage.values);copy.setItem(key,"retained evidence");
    assert.equal(canOpenOrdinaryDraft(context,copy),false);
    assert.equal(copy.getItem(key),"retained evidence");
  }
  const refused=accessFixture({reply:async()=>disposition("held",null)});
  assert.equal((await resolveBoardAccess(refused.context,()=>true,storage)).reason,"server-held");
  assert.equal(canOpenOrdinaryDraft(context,storage),false);
  assert.equal(storage.getItem(cacheKey),cache);
  assert.equal(storage.getItem(outbox),'{"entry:app:one":{"saved":true}}');
  assert.equal(storage.getItem(hint),JSON.stringify({owner:OWNER,board:"weekly",protocol:1}));
});


test("ordinary lifecycle requires fresh target admission, exact result and retained-evidence clearance",async()=>{
  const {changeOrdinaryBoard,ordinaryBoardName,listInventoryBoards,canOpenOrdinaryDraft}=await import("../js/wf-revision-mount.mjs");
  const board="new-board",op="22222222-2222-4222-8222-222222222222";
  const action={board,kind:"create",operation:op},retire={...action,kind:"retire"};
  let active=true,mode="legacy",status="created",owner=OWNER,answerBoard=board,answerOp=op;
  const calls=[],storage=scopeStorage();
  const context={owner:OWNER,board:"source",token:"pinned",current:()=>active,client:{rpc(name,args){
    calls.push([name,args]);return {setHeader(k,v){
      assert.equal(k,"Authorization");assert.equal(v,"Bearer pinned");
      if(name==="list_inventory_boards")return {data:[{board_id:"source"}],error:null};
      if(name==="read_scope")return disposition(mode,mode==="legacy"?null:EPOCH,OWNER,args.p_board);
      assert.equal(name,"ordinary_lifecycle");
      return {data:[{owner_id:owner,board_id:answerBoard,operation:answerOp,status}],error:null};
    }};
  }}};
  for(const name of [""," x","wf-code","WF-any","my-week","my_week","__reserved","a\nb"]){
    assert.equal(ordinaryBoardName(name),false);
    assert.equal(await changeOrdinaryBoard(context,{...action,board:name},()=>true,storage),"refused");
  }
  assert.equal(await changeOrdinaryBoard(context,action,()=>false,storage),"refused");
  assert.equal(calls.length,0);
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"created");
  assert.deepEqual(calls,[["read_scope",{p_board:board}],["ordinary_lifecycle",{p_board:board,p_kind:"create",p_operation:op}]]);
  for(const change of ["owner","board","op","status"]){
    owner=change==="owner"?OTHER:OWNER;answerBoard=change==="board"?"different":board;
    answerOp=change==="op"?EPOCH:op;status=change==="status"?"retired":"created";
    assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"unconfirmed");
  }
  owner=OWNER;answerBoard=board;answerOp=op;status="created";
  const pending="wf_outbox:"+OWNER+":"+board,otherPending="wf_outbox:"+OTHER+":"+board;
  storage.setItem(otherPending,"retained other owner");
  storage.setItem(pending,'{"entry:app:one":{"saved":true}}');
  let before=calls.length;
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"local-held");
  assert.equal(await changeOrdinaryBoard(context,retire,()=>true,storage),"local-held");
  assert.equal(calls.length,before);
  assert.equal(storage.getItem(pending),'{"entry:app:one":{"saved":true}}');
  storage.setItem(pending,"{}");
  const cacheKey="wf_cache:"+OWNER+":"+board,cache={v:1,inv:{apps:[],study:[],office:[]},entries:{},meta:{cchats:[]},t:[]};
  storage.setItem(cacheKey,JSON.stringify({...cache,entries:{"app:one":{notes:"keep"}}}));
  assert.equal(await changeOrdinaryBoard(context,retire,()=>true,storage),"local-held");
  storage.setItem(cacheKey,JSON.stringify(cache));
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"local-held");
  mode="revision";before=calls.length;
  assert.equal(await changeOrdinaryBoard(context,retire,()=>true,storage),"held");
  assert.equal(calls.length,before+1);
  assert.equal(storage.getItem(otherPending),"retained other owner");
  // A protected board can't be cleared by retrying; use a separate store
  // for the successful empty-board retirement and retained offline evidence.
  const clean=scopeStorage([[cacheKey,JSON.stringify(cache)],
    ["wf_ordinary_draft_v1:"+JSON.stringify([OWNER,board]),JSON.stringify({owner:OWNER,board,protocol:1})]]);
  mode="legacy";status="retired";
  assert.equal(canOpenOrdinaryDraft({...context,board},clean),true);
  assert.equal(await changeOrdinaryBoard(context,retire,()=>true,clean),"retired");
  assert.equal(clean.getItem(cacheKey),JSON.stringify(cache));
  assert.equal(canOpenOrdinaryDraft({...context,board},clean),false);
  before=calls.length;
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,clean),"local-held");
  assert.equal(calls.length,before);
  assert.deepEqual(await listInventoryBoards(context),["source"]);
  active=false;
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"refused");
});

test("ordinary lifecycle rechecks local recovery data after target admission and does not retry uncertain writes",async()=>{
  const {changeOrdinaryBoard}=await import("../js/wf-revision-mount.mjs");
  const storage=scopeStorage(),board="fresh",op="33333333-3333-4333-8333-333333333333";
  const pending="wf_held:"+OWNER+":"+board;
  let mutate=true,calls=0,active=true;
  const context={owner:OWNER,board:"source",token:"pinned",current:()=>active,client:{rpc(name,args){
    calls++;
    return {async setHeader(){
      if(name==="read_scope"){
        if(mutate)storage.setItem(pending,'{"inv":{"keep":true}}');
        return disposition("legacy",null,OWNER,args.p_board);
      }
      throw Error("response lost");
    }};
  }}};
  const action={board,kind:"create",operation:op};
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"local-held");
  assert.equal(calls,1);
  assert.equal(storage.getItem(pending),'{"inv":{"keep":true}}');
  storage.setItem(pending,"{}");mutate=false;
  assert.equal(await changeOrdinaryBoard(context,action,()=>true,storage),"unconfirmed");
  assert.equal(calls,3);
  const late={...context,client:{rpc(){return {async setHeader(){active=false;return disposition("legacy",null,OWNER,board);}};}}};
  assert.equal(await changeOrdinaryBoard(late,action,()=>true,storage),"held");
});


test("Code candidate uses only its owner-bound reserved scope and exact compare-and-swap predicates",async()=>{
  const {openScopedCodeTransport}=await import("../js/wf-revision-mount.mjs");
  let mode="legacy",current=true,online=true,answerOwner=OWNER,answerBoard="wf-code",lost=false;
  const requests=[],queries=[],storage=scopeStorage();
  const client={
    rpc(name,args){
      assert.equal(name,"wf_rev_read_scope");requests.push(args);
      return {setHeader(k,v){assert.equal(k,"Authorization");assert.equal(v,"Bearer pinned");
        return disposition(mode,mode==="revision"?EPOCH:null,answerOwner,answerBoard);}};
    },
    from(table){
      assert.equal(table,"weekly_focus_entries");
      const steps=[];queries.push(steps);
      const q={then(ok,bad){return Promise.resolve().then(()=>{
        if(lost)current=false;
        return {data:steps.some(x=>x[0]==="limit")?[]:null,error:null};
      }).then(ok,bad);}};
      for(const method of ["select","eq","or","order","limit","gt","maybeSingle","setHeader","upsert","update","is","abortSignal"])
        q[method]=(...args)=>{steps.push([method,...args]);return q;};
      return q;
    }
  };
  const signal=new AbortController();
  const context={client,owner:OWNER,board:"unrelated-selected-board",token:"pinned",current:()=>current,signal:signal.signal};
  const transport=openScopedCodeTransport(context,()=>online,storage);
  assert.deepEqual(Object.keys(transport).sort(),["insert","list","read","replace"]);
  const stamp="2026-12-07T00:00:00Z",revision="a".repeat(32);
  const values={payload:{kind:"file",codeRevision:revision,code:"fixture"},updated_at:stamp};
  await transport.list("code:previous");
  await transport.read("code:one");
  await transport.insert("code:one",values);
  await transport.replace("code:one",values,{stamp,revision});
  const legacyPayload=JSON.stringify({kind:"file",code:"legacy"});
  await transport.replace("code:one",values,{stamp,revision:null,legacyPayload});
  assert.equal(queries.length,5);
  assert.deepEqual(requests,Array(5).fill({p_board:"wf-code"}));
  for(const q of queries){
    assert(q.some(x=>x[0]==="setHeader"&&x[1]==="Authorization"&&x[2]==="Bearer pinned"));
    assert(q.some(x=>x[0]==="abortSignal"&&x[1]===signal.signal));
    assert(!q.some(x=>x[0]==="delete"));
  }
  for(const q of [queries[0],queries[1],queries[3],queries[4]]){
    assert(q.some(x=>x[0]==="eq"&&x[1]==="board_id"&&x[2]==="wf-code"));
    assert(q.some(x=>x[0]==="eq"&&x[1]==="user_id"&&x[2]===OWNER));
  }
  assert.deepEqual(queries[2].find(x=>x[0]==="upsert").slice(1),
    [{...values,user_id:OWNER,board_id:"wf-code",item_key:"code:one"},{onConflict:"user_id,board_id,item_key",ignoreDuplicates:true}]);
  assert(queries[3].some(x=>x[0]==="eq"&&x[1]==="updated_at"&&x[2]===stamp));
  assert(queries[3].some(x=>x[0]==="eq"&&x[1]==="payload->>codeRevision"&&x[2]===revision));
  assert(queries[4].some(x=>x[0]==="is"&&x[1]==="payload->>codeRevision"&&x[2]===null));
  assert(queries[4].some(x=>x[0]==="eq"&&x[1]==="payload"&&x[2]===legacyPayload));
  await assert.rejects(transport.read("app:foreign"),/Invalid Code/);
  await assert.rejects(transport.insert("fold:one",values),/Invalid Code/);
  await assert.rejects(transport.replace("code:one",values,{stamp,revision:null,legacyPayload:"{}"+" ".repeat(2049)}),/legacy Code base/);
  assert.equal(requests.length,5);
  online=false;await assert.rejects(transport.read("code:one"),/connection changed/);
  online=true;answerOwner=OTHER;await assert.rejects(transport.read("code:one"),/scope held/);
  answerOwner=OWNER;answerBoard="weekly";await assert.rejects(transport.read("code:one"),/scope held/);
  answerBoard="wf-code";
  lost=true;await assert.rejects(transport.read("code:one"),/connection changed/);
  assert.equal(queries.length,6);
  lost=false;current=true;mode="revision";
  await assert.rejects(transport.read("code:one"),/scope held/);
  mode="legacy";await assert.rejects(transport.read("code:one"),/scope held/);
  assert.equal(queries.length,6);
  signal.abort();await assert.rejects(transport.read("code:one"),/connection changed/);
});

test("Command Centre review independently checks scope but never grants shared writer authority",async()=>{
  const {reviewCommandCentreScope}=await import("../js/wf-revision-mount.mjs");
  let mode="legacy",online=true,active=true;const calls=[];
  const context={owner:OWNER,board:"configured-cc-board",token:"pinned",current:()=>active,
    client:{rpc(name,args){calls.push([name,args]);return {setHeader(k,v){
      assert.equal(k,"Authorization");assert.equal(v,"Bearer pinned");
      return disposition(mode,mode==="revision"?EPOCH:null,OWNER,context.board);
    }};},from(){assert.fail("CC shared table access");}}};
  const run=()=>reviewCommandCentreScope(context,()=>online,scopeStorage());
  assert.deepEqual(await run(),{status:"review",board:context.board,scopeMode:"legacy",reason:"shared-cc-authority-unqualified"});
  mode="revision";assert.equal((await run()).reason,"trusted-revision-reflector-required");
  mode="held";assert.equal((await run()).reason,"server-held");
  assert.deepEqual(calls,Array(3).fill(["wf_rev_read_scope",{p_board:context.board}]));
  online=false;assert.equal((await run()).reason,"offline");
  online=true;active=false;assert.equal((await run()).reason,"scope-unverified");
  assert.equal(calls.length,3);
});


test("mixed admission cannot authorize legacy fallback and requires the exact enrollment",async()=>{
  const {resolveBoardAccess,validateMixedRows}=await import("../js/wf-revision-mount.mjs");
  const storage=scopeStorage();
  let response=disposition("mixed");
  const {context}=accessFixture({reply:async()=>response});
  const marker="wf_revision_protection_v1:"+JSON.stringify([OWNER,"weekly"]);
  assert.deepEqual(await resolveBoardAccess(context,()=>true,storage),
    {mode:"mixed",owner_id:OWNER,board_id:"weekly",epoch:EPOCH,protocol:1});
  assert.equal(storage.getItem(marker),"mixed");
  response=disposition("mixed",null);
  assert.equal((await resolveBoardAccess(context,()=>true,storage)).reason,"invalid-disposition");
  response=disposition("legacy");
  assert.equal((await resolveBoardAccess(context,()=>true,storage)).reason,"retirement-unverified");
  const row={owner_id:OWNER,board_id:"weekly",epoch:EPOCH,item_key:"app:one",name:"One",revision:2,
    payload:{subtasks:[{id:"leaf",t:"Read",done:false}]}};
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  assert.deepEqual(validateMixedRows([row],scope),[{item:"app:one",name:"One",revision:2,payload:row.payload}]);
  for(const rows of [[],[row,row],[{...row,owner_id:OTHER}],[{...row,board_id:"other"}],
    [{...row,epoch:OTHER}],[{...row,item_key:"app:cost-requests"}],[{...row,item_key:"__board"}],
    [{...row,revision:0}],[{...row,payload:[]}],[{...row,name:""}]])
    assert.throws(()=>validateMixedRows(rows,scope),/mixed-board|Mixed-board/);
});


test("mixed flat intent grammar and stale-base receipt recovery stay narrowly typed",async()=>{
  const {validMixedIntent,eligibleMixedIntent,mixedDispatchEligible}=await import("../js/wf-revision-mount.mjs");
  const row={item:"app:one",revision:4,payload:{subtasks:[
    {id:"old",t:"Retained",done:true,u:3},
    {id:"new",t:"New",done:false,u:4},
    {id:"gone",t:"Removed",done:false,del:true,u:4}]}};
  const add={field:"edit",sub:"new",value:{kind:"add",title:"New"}};
  const remove={field:"edit",sub:"gone",value:{kind:"remove"}};
  const rename={field:"edit",sub:"old",value:{kind:"edit",fields:{t:"Changed"}}};
  for(const intent of [add,remove,rename]){
    assert.equal(validMixedIntent(intent),true);
    // Same operation identity and older base can recover an exact receipt;
    // neither a duplicate add nor an already removed task is a fresh edit.
    assert.equal(mixedDispatchEligible(row,3,intent),true);
    assert.equal(mixedDispatchEligible(row,5,intent),false);
  }
  assert.equal(eligibleMixedIntent(row,add),false);
  assert.equal(eligibleMixedIntent(row,remove),false);
  assert.equal(mixedDispatchEligible(row,4,add),false);
  assert.equal(mixedDispatchEligible(row,4,remove),false);
  assert.equal(mixedDispatchEligible(row,4,rename),true);
  const order={field:"edit",sub:null,value:{kind:"reorder",ids:["new","old","gone"]}};
  assert.equal(eligibleMixedIntent(row,order),true);
  assert.equal(eligibleMixedIntent(row,{...order,value:{kind:"reorder",ids:["new","old"]}}),false);
  for(const intent of [
    {field:"advanced",sub:"old",value:{kind:"archive",extra:true}},
    {field:"lifecycle",sub:null,value:{kind:"close_board"}},
    {field:"edit",sub:"old",value:{kind:"edit",fields:{id:"foreign"}}},
    {field:"edit",sub:"old",value:{kind:"edit",fields:{done:false}}},
    {field:"edit",sub:"old",value:{kind:"edit",fields:{src:"shared"}}},
    {...rename,board:"other"},{field:"done",sub:"old",value:"false"}
  ]){
    assert.equal(validMixedIntent(intent),false);
    assert.equal(mixedDispatchEligible(row,3,intent),false);
  }
  assert.equal(mixedDispatchEligible(row,0,rename),false);
  const nested={...row,payload:{subtasks:[{id:"old",t:"Child",done:false,parentId:"root"}]}};
  assert.equal(mixedDispatchEligible(nested,4,rename),false);
});


test("mixed nested and recurring commands reuse the exact task engine and original receipt base",async()=>{
  const {validMixedIntent,eligibleMixedIntent,mixedDispatchEligible}=await import("../js/wf-revision-mount.mjs");
  const engine=require("../js/wf-task-engine.js");
  const row={item:"app:one",revision:5,payload:{subtasks:[
    {id:"parent",t:"Parent",done:false,u:3},
    {id:"child",t:"Child",done:false,parentId:"parent",u:4},
    {id:"archived",t:"Archived",done:false,archived:true,u:4}
  ]}};
  const command=(sub,value)=>({field:"advanced",sub,value});
  const finishParent=command("parent",{kind:"done",value:true});
  assert.equal(eligibleMixedIntent(row,finishParent,engine),false);
  assert.equal(eligibleMixedIntent(row,command("child",{kind:"done",value:true}),engine),true);
  assert.equal(eligibleMixedIntent(row,command("parent",{kind:"reparent",parentId:"child"}),engine),false);
  assert.equal(eligibleMixedIntent(row,command("child",{kind:"reparent",parentId:null}),engine),true);
  assert.equal(eligibleMixedIntent(row,command("archived",{kind:"restore"}),engine),true);
  assert.equal(eligibleMixedIntent(row,command("new",{kind:"addChild",title:"New",parentId:"parent"}),engine),true);
  assert.equal(eligibleMixedIntent(row,command("new",{kind:"addChild",title:"New",parentId:"missing"}),engine),false);
  assert.equal(eligibleMixedIntent(row,{field:"done",sub:"child",value:true},engine),false);
  const malformed={...row,payload:{subtasks:[{id:"child",parentId:"missing",t:"Broken",done:false}]}};
  assert.equal(eligibleMixedIntent(malformed,command("child",{kind:"archive"}),engine),false);
  const shared={...row,payload:{subtasks:[{id:"child",src:"other",t:"Shared",done:false}]}};
  assert.equal(eligibleMixedIntent(shared,command("child",{kind:"archive"}),engine),false);
  const done={...row,revision:6,payload:{...row.payload,repeatChecklist:true,
    nextWeeklyRun:1,checklistRuns:[],
    subtasks:row.payload.subtasks.map(t=>t.archived?t:{...t,done:true})}};
  for(const kind of ["nextRun","scheduledRun"]){
    const intent=command(null,{kind});
    assert.equal(validMixedIntent(intent),true);
    assert.equal(eligibleMixedIntent(done,intent,engine),true);
    const reset={...done,revision:7,payload:{...done.payload,nextWeeklyRun:Date.now()+86400000,
      subtasks:done.payload.subtasks.map(t=>({...t,done:false}))}};
    assert.equal(eligibleMixedIntent(reset,intent,engine),false);
    assert.equal(mixedDispatchEligible(reset,6,intent,engine),true);
    assert.equal(mixedDispatchEligible(reset,7,intent,engine),false);
  }
  for(const intent of [
    command("child",{kind:"reparent",parentId:123}),
    command(null,{kind:"weeklySchedule",value:"true"}),
    command("child",{kind:"scheduledRun"}),
    command(null,{kind:"nextRun",base:5}),
    command("child",{kind:"edit",fields:{src:"other"}}),
    {field:"lifecycle",sub:null,value:{kind:"close_board"}}
  ]){
    assert.equal(validMixedIntent(intent),false);
    assert.equal(mixedDispatchEligible(done,5,intent,engine),false);
  }
});


test("mixed ancillary rename contract retains exact scope, name-only grammar and unique identities",async()=>{
  const {validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const record={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:5,payload:{
    goals:[{id:"g1",name:"Goal one"},{id:"g2",name:"Goal two"}],
    groups:[{id:"f1",name:"Focus one"},{id:"f2",name:"Archived group"}],liveGroups:["f1"],
    archiveReady:[],restoreReady:["f2"],leads:{g1:"app:one"},recordCreate:{chat:true,vault:true},recordState:{held:0,records:[]},specialState:{timeline:null,inbox:null},goalDetails:[
      {id:"g1",links:[{id:"existing",title:"Original link",url:"https://example.invalid/old",kind:"chat",off:false,linked:true}]},
      {id:"g2",links:[]}],
    assignments:[{item:"app:one",goals:["g1"],groups:["f1","f2"],leadGoals:["g1"]},
      {item:"study:two",goals:[],groups:[],leadGoals:[]}]}};
  const row=validateAncillaryRows([record],scope);
  assert.deepEqual(row,{item:"__ancillary",revision:5,payload:record.payload});
  const rename={kind:"rename_goal",id:"g1",name:"New goal"};
  assert.equal(eligibleAncillaryChange(row,rename),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"rename_group",id:"f1",name:"New focus"}),true);
  for(const bad of [{...rename,kind:"delete_goal"},{...rename,name:""},{...rename,name:" name"},
    {...rename,name:"a".repeat(81)},{...rename,name:"bad\nname"},{...rename,links:[]},{...rename,ord:0},
    {...rename,kind:"rename_group",focus:true}]){
    assert.equal(validAncillaryChange(bad),false);
    assert.equal(eligibleAncillaryChange(row,bad),false);
  }
  for(const blocked of [{...rename,name:"goal TWO"},{...rename,id:"missing"},{...rename,name:"Goal one"}])
    assert.equal(eligibleAncillaryChange(row,blocked),false);
  const invalidGoals=validateAncillaryRows([{...record,payload:{...record.payload,goals:null,goalDetails:[]}}],scope);
  assert.equal(eligibleAncillaryChange(invalidGoals,rename),false);
  assert.equal(eligibleAncillaryChange(invalidGoals,{kind:"rename_group",id:"f1",name:"New group"}),true);
  const createGoal={kind:"create_goal",id:"go_"+EPOCH,name:"New goal"};
  const createGroup={kind:"create_group",id:"g_"+EPOCH,name:"New group"};
  for(const change of [createGoal,createGroup])assert.equal(eligibleAncillaryChange(row,change),true);
  assert.equal(validAncillaryChange({...createGoal,id:"old"}),false);
  assert.equal(eligibleAncillaryChange(row,{...createGoal,name:"Goal two"}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_goal",id:"g1",item:"app:one",on:false}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_goal",id:"g2",item:"app:one",on:true}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_goal",id:"g1",item:"study:two",on:true}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group",id:"f1",item:"app:one",on:false}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group",id:"f1",item:"study:two",on:true}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group",id:"f2",item:"study:two",on:true}),false);
  assert.equal(validAncillaryChange({kind:"set_group",id:"f1",item:"app:cost-requests",on:true}),false);
  assert.equal(validAncillaryChange({kind:"set_goal",id:"g1",item:"study:two",on:"true"}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_goal",id:"g1",item:"app:missing",on:true}),false);
  const removable=validateAncillaryRows([{...record,payload:{...record.payload,assignments:[
    {item:"study:two",goals:["g1"],groups:["f1"],leadGoals:[]}]}}],scope);
  assert.equal(eligibleAncillaryChange(removable,{kind:"set_goal",id:"g1",item:"study:two",on:false}),true);
  assert.equal(eligibleAncillaryChange(removable,{kind:"set_group",id:"f1",item:"study:two",on:false}),true);
  const addLink={kind:"add_goal_link",id:"g1",link:"gl_"+EPOCH,name:"New reference",url:"https://example.invalid/new"};
  assert.equal(eligibleAncillaryChange(row,addLink),true);
  for(const url of ["javascript:alert(1)","https://user@example.invalid","https://example.invalid/a b"])
    assert.equal(validAncillaryChange({...addLink,url}),false);
  assert.equal(eligibleAncillaryChange(row,{...addLink,url:"https://example.invalid/old"}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_link_off",id:"g1",link:"existing",off:true}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_link_off",id:"g1",link:"existing",off:false}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_lead",id:"g1",item:null}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_lead",id:"g1",item:"study:two"}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group_archived",id:"f1",on:true}),false);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group_archived",id:"f2",on:false}),true);
  assert.equal(eligibleAncillaryChange(row,{kind:"set_group_archived",id:"f2",on:true}),false);
  for(const bad of [{...addLink,cid:"foreign"},{kind:"set_lead",id:"g1"},{kind:"set_lead",id:"g1",item:"app:cost-requests"},
    {kind:"set_group_archived",id:"f1",on:"true"},{kind:"set_link_off",id:"g1",link:"existing",off:1}])
    assert.equal(validAncillaryChange(bad),false);
  const malformedLinks=validateAncillaryRows([{...record,payload:{...record.payload,goalDetails:[{id:"g1",links:null},{id:"g2",links:[]}]}}],scope);
  assert.equal(eligibleAncillaryChange(malformedLinks,addLink),false);
  const old=row.payload.goalDetails[0].links[0];
  const edit={kind:"edit_goal_link",id:"g1",link:old.id,name:"Changed title",url:"https://example.invalid/changed"};
  const remove={kind:"remove_goal_link",id:"g1",link:old.id};
  assert(validAncillaryChange(edit));assert(validAncillaryChange(remove));assert(eligibleAncillaryChange(row,remove));
  assert.equal(eligibleAncillaryChange(row,edit),old.kind==="web"&&!old.linked);
  const web={...row,payload:{...row.payload,goalDetails:[{id:"g1",links:[{...old,kind:"web",linked:false}]},...row.payload.goalDetails.slice(1)]}};
  assert(eligibleAncillaryChange(web,edit));assert(!eligibleAncillaryChange(web,{...edit,name:old.title,url:old.url}));
  assert(!validAncillaryChange({...edit,cid:"foreign"}));assert(!validAncillaryChange({...edit,url:"javascript:alert(1)"}));
  assert(!validAncillaryChange({...remove,source:true}));assert(!eligibleAncillaryChange(malformedLinks,remove));
  assert.equal(eligibleAncillaryChange(malformedLinks,rename),true);
  for(const rows of [[],[record,record],[{...record,owner_id:OTHER}],[{...record,epoch:OTHER}],
    [{...record,board_id:"another"}],[{...record,revision:0}],
    [{...record,payload:{...record.payload,goals:[record.payload.goals[0],record.payload.goals[0]]}}],
    [{...record,payload:{...record.payload,groups:[{id:"f1",name:"Group",note:"unqualified"}]}}],
    [{...record,payload:{...record.payload,liveGroups:["missing"]}}],
    [{...record,payload:{...record.payload,archiveReady:["f2"]}}],
    [{...record,payload:{...record.payload,restoreReady:["f1"]}}],
    [{...record,payload:{...record.payload,leads:[]}}],
    [{...record,payload:{...record.payload,goalDetails:[{id:"missing",links:[]}]} }],
    [{...record,payload:{...record.payload,assignments:[record.payload.assignments[0],record.payload.assignments[0]]}}],
    [{...record,payload:{...record.payload,assignments:[{item:"app:one",goals:["g1","g1"],groups:[],leadGoals:[]}]}}]])
    assert.throws(()=>validateAncillaryRows(rows,scope),/Ancillary projection needs review/);
});


test("saved Chat goal attachment pins active source identity and revision without copying source values",async()=>{
  const {validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const source={id:"__c:saved",revision:7,trashed:false,starred:false};
  const projection={owner_id:OWNER,board_id:"weekly",epoch:EPOCH,revision:12,payload:{
    goals:[{id:"g1",name:"Goal one"}],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},assignments:[],
    goalDetails:[{id:"g1",links:[]}],recordCreate:{chat:true,vault:true},
    recordState:{held:0,records:[source,{id:"__v:other",revision:1,trashed:false,starred:null}]},
    specialState:{timeline:null,inbox:null}}};
  const row=validateAncillaryRows([projection],{owner:OWNER,board:"weekly",epoch:EPOCH});
  const before=structuredClone(row),change={kind:"attach_goal_chat",id:"g1",link:"gl_"+EPOCH,source:source.id,sourceRevision:7};
  assert(validAncillaryChange(change));assert(eligibleAncillaryChange(row,change));
  assert.deepEqual(Object.keys(change).sort(),["id","kind","link","source","sourceRevision"]);
  for(const invalid of [{...change,source:"__v:other"},{...change,source:"__c:"},{...change,source:"__c:bad\nkey"},
    {...change,sourceRevision:0},{...change,sourceRevision:-1},{...change,sourceRevision:1.5},
    {...change,sourceRevision:"7"},{...change,sourceRevision:Number.MAX_SAFE_INTEGER+1},
    {...change,link:"existing"},{...change,url:"https://example.invalid/client-value"},
    {...change,name:"Client title"},{...change,cid:"other"},{...change,note:"Private source note"}]){
    assert.equal(validAncillaryChange(invalid),false);
    assert.equal(eligibleAncillaryChange(row,invalid),false);
  }
  for(const held of [{...change,sourceRevision:6},{...change,sourceRevision:8},
    {...change,source:"__c:missing"},{...change,id:"missing-goal"}])assert.equal(eligibleAncillaryChange(row,held),false);
  const withPayload=updates=>({...row,payload:{...row.payload,...updates}});
  assert(!eligibleAncillaryChange(withPayload({recordCreate:{chat:false,vault:true}}),change));
  assert(!eligibleAncillaryChange(withPayload({recordState:{held:1,records:[]}}),change));
  assert(!eligibleAncillaryChange(withPayload({recordState:{held:0,records:[{...source,trashed:true}]}}),change));
  assert(!eligibleAncillaryChange(withPayload({recordState:{held:0,records:[source,source]}}),change));
  assert(!eligibleAncillaryChange(withPayload({goalDetails:[{id:"g1",links:null}]}),change));
  assert(!eligibleAncillaryChange(withPayload({goalDetails:[{id:"g1",links:[{id:change.link}]}]}),change));
  assert(!eligibleAncillaryChange({...row,revision:Number.MAX_SAFE_INTEGER},change));
  // The source is read-only: its highest valid revision can still be referenced.
  assert(eligibleAncillaryChange(withPayload({recordState:{held:0,records:[{...source,revision:Number.MAX_SAFE_INTEGER}]}}),
    {...change,sourceRevision:Number.MAX_SAFE_INTEGER}));
  assert.deepEqual(row,before);
});

test("record recovery projects only identities and state; private labels require exact scope and revision",async()=>{
  const {validRecordState,validateRecordLabels,validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const state={held:2,records:[
    {id:"__v:old",revision:3,trashed:true,starred:null},
    {id:"__c:saved",revision:2,trashed:false,starred:false},
    {id:"__c:old",revision:1,trashed:true,starred:true}
  ]};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{
    goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],recordCreate:{chat:true,vault:true},recordState:state,specialState:{timeline:null,inbox:null}}};
  const observed=validateAncillaryRows([row],scope);
  assert.equal(validRecordState(state),true);
  for(const bad of [
    {...state,records:[...state.records,state.records[0]]},
    {...state,records:[{...state.records[0],label:"Private label"}]},
    {...state,records:[{...state.records[0],starred:false}]},
    {...state,records:[{...state.records[1],revision:0}]},
    {...state,held:-1},
    {...state,records:[{...state.records[0],id:"app:unrelated"}]}
  ])assert.equal(validRecordState(bad),false);
  const restore={kind:"restore_record",id:"__v:old"};
  const star={kind:"set_chat_star",id:"__c:saved",on:true};
  assert.equal(eligibleAncillaryChange(observed,restore),true);
  assert.equal(eligibleAncillaryChange(observed,star),true);
  assert.equal(eligibleAncillaryChange(observed,{...restore,id:"__c:saved"}),false);
  assert.equal(eligibleAncillaryChange(observed,{...restore,id:"__v:missing"}),false);
  assert.equal(eligibleAncillaryChange(observed,{...star,id:"__c:old",on:false}),false);
  assert.equal(eligibleAncillaryChange(observed,{...star,on:false}),false);
  for(const bad of [{...restore,label:"Private label"},{...restore,payload:{}},{...restore,id:"app:unrelated"},{...star,id:"__v:old"},{...star,on:"true"}])
    assert.equal(validAncillaryChange(bad),false);
  const labels={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:[
    {id:"__v:old",label:"Private label"},
    {id:"__c:saved",label:"Saved chat"},
    {id:"__c:old",label:"Deleted chat"}
  ]};
  assert.equal(validateRecordLabels([labels],scope,observed).get("__v:old"),"Private label");
  for(const bad of [{...labels,owner_id:OTHER},{...labels,epoch:OTHER},{...labels,board_id:"other"},{...labels,revision:8},
    {...labels,payload:labels.payload.slice(1)},{...labels,payload:[...labels.payload,labels.payload[0]]},
    {...labels,payload:[{...labels.payload[0],secret:"private"},...labels.payload.slice(1)]}])
    assert.throws(()=>validateRecordLabels([bad],scope,observed),/Record labels could not be verified/);
  assert(!JSON.stringify(observed).includes("Private label"));
});


test("Timeline/Inbox operations are exact typed edits, with scoped details outside durable projections",async()=>{
  const {validSpecialState,validateSpecialDetails,validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const state={timeline:{revision:2,items:[{id:"n1",done:false}]},inbox:{revision:3,items:[{id:"i1"},{id:"i2"}]}};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{
    goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],
    recordCreate:{chat:true,vault:true},recordState:{held:0,records:[]},specialState:state}};
  const observed=validateAncillaryRows([row],scope);
  assert.equal(validSpecialState(state),true);
  assert.equal(validSpecialState({timeline:null,inbox:null}),true);
  assert.equal(validSpecialState({timeline:{revision:0,items:[]},inbox:{revision:0,items:[]}}),true);
  for(const invalid of [
    {...state,timeline:{revision:2,items:[{id:"n1",done:false,text:"Private"}]}},
    {...state,inbox:{revision:3,items:[{id:"i1"},{id:"i1"}]}},
    {...state,timeline:{revision:0,items:[{id:"n1",done:false}]}},
    {...state,inbox:{revision:0,items:[{id:"i1"}]}},
    {...state,inbox:{revision:-1,items:[]}},
    {...state,inbox:{revision:0,items:[],created:false}},
    {...state,inbox:{revision:3,items:[{id:"i1",day:"2026-12-07"}]}},
    {...state,extra:true}
  ])assert.equal(validSpecialState(invalid),false);
  const append={kind:"append_timeline",id:EPOCH,text:"New note"};
  const complete={kind:"set_timeline_done",id:"n1",on:true};
  const move={kind:"move_inbox_to_timeline",id:"i1"};
  for(const change of [append,{...append,kind:"append_inbox"},complete,move,
    {kind:"set_inbox_day",id:"i1",day:"2028-02-29"},{kind:"set_inbox_loc",id:"i1",loc:"Office"}]){
    assert.equal(validAncillaryChange(change),true);
    assert.equal(eligibleAncillaryChange(observed,change),true);
  }
  for(const change of [{...append,text:""},{...append,id:"n1"},{...complete,on:"true"},{...move,payload:{}},
    {kind:"set_inbox_day",id:"i1",day:"2026-02-29"},{kind:"set_inbox_day",id:"i1",day:"2026-12-32"},
    {kind:"set_inbox_day",id:"i1",day:"0000-01-01"},{kind:"set_inbox_loc",id:"i1",loc:"x".repeat(121)},
    {kind:"delete_timeline",id:"n1",items:[]},{kind:"replace_inbox",id:"i1",items:[]}])
    assert.equal(validAncillaryChange(change),false);
  assert.equal(eligibleAncillaryChange(observed,{...complete,on:false}),false);
  assert.equal(eligibleAncillaryChange(observed,{...move,id:"missing"}),false);
  const held=validateAncillaryRows([{...row,payload:{...row.payload,specialState:{...state,timeline:null}}}],scope);
  assert.equal(eligibleAncillaryChange(held,move),false);
  assert.equal(eligibleAncillaryChange(held,append),false);
  const batch={kind:"append_inbox_batch",id:EPOCH,items:[{id:EPOCH,text:"First item"},{id:"00000000-0000-4000-8000-000000000099",text:"Second item"}]};
  const empty=validateAncillaryRows([{...row,payload:{...row.payload,specialState:{timeline:{revision:0,items:[]},inbox:{revision:0,items:[]}}}}],scope);
  for(const change of [append,{...append,kind:"append_inbox"},batch])assert(eligibleAncillaryChange(empty,change));
  for(const change of [complete,move,{kind:"delete_inbox",id:"i1"},{kind:"edit_timeline_text",id:"n1",text:"Changed"},
    {kind:"set_inbox_day",id:"i1",day:"2026-12-08"}])assert(!eligibleAncillaryChange(empty,change));
  const emptyTimeline={...observed,payload:{...observed.payload,specialState:{...state,timeline:{revision:0,items:[]}}}};
  assert(eligibleAncillaryChange(emptyTimeline,move));
  const emptyDetails={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{timeline:[],inbox:[]}};
  assert.deepEqual(validateSpecialDetails([emptyDetails],scope,empty),{timeline:[],inbox:[]});
  assert.throws(()=>validateSpecialDetails([{...emptyDetails,payload:{timeline:null,inbox:[]}}],scope,empty),/details could not be verified/);
  for(const x of [batch,{kind:"delete_timeline",id:"n1"},{kind:"delete_inbox",id:"i1"},
    {kind:"edit_timeline_text",id:"n1",text:"New text"},{kind:"edit_inbox_text",id:"i1",text:"New text"},
    {kind:"set_timeline_loc",id:"n1",loc:"Office"}]){
    assert(validAncillaryChange(x));assert(eligibleAncillaryChange(observed,x));
  }
  for(const x of [{...batch,id:"wrong"},{...batch,items:[batch.items[0],batch.items[0]]},{...batch,items:[batch.items[0]]},
    {...batch,items:[batch.items[0],{...batch.items[1],text:""}]},
    {...batch,items:[batch.items[0],{...batch.items[1],day:"2026-12-08"}]},
    {kind:"edit_timeline_text",id:"n1",text:"\u0000"},{kind:"delete_inbox",id:"i1",force:true},
    {kind:"set_timeline_loc",id:"n1",loc:"x".repeat(121)}])assert(!validAncillaryChange(x));
  assert(!eligibleAncillaryChange(held,{kind:"delete_timeline",id:"n1"}));
  assert(!eligibleAncillaryChange(observed,{kind:"delete_inbox",id:"missing"}));
  const details={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{
    timeline:[{id:"n1",text:"Private note",ts:"2026-12-07T09:00",loc:"Home",done:false}],
    inbox:[{id:"i1",text:"Private task",day:"",loc:""},{id:"i2",text:"Retain",day:"",loc:""}]}};
  assert.deepEqual(validateSpecialDetails([details],scope,observed),details.payload);
  for(const bad of [{...details,owner_id:OTHER},{...details,epoch:OTHER},{...details,revision:8},
    {...details,payload:{...details.payload,inbox:[...details.payload.inbox].reverse()}},
    {...details,payload:{...details.payload,timeline:[{...details.payload.timeline[0],done:true}]}},
    {...details,payload:{...details.payload,timeline:[{...details.payload.timeline[0],extra:true}]}}])
    assert.throws(()=>validateSpecialDetails([bad],scope,observed),/Timeline\/Inbox details could not be verified/);
  assert(!JSON.stringify(observed).includes("Private"));
});

test("same-revision ancillary refinement admits only absent Timeline/Inbox and known projection expansions",async()=>{
  const {compatibleAncillaryProjection,validateAncillaryRows}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const previous={goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],
    recordCreate:{chat:true,vault:true},recordState:{held:0,records:[]},specialState:{timeline:null,inbox:null}};
  const clone=x=>JSON.parse(JSON.stringify(x));
  const fresh=validateAncillaryRows([{owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{...clone(previous),
    specialState:{timeline:{revision:0,items:[]},inbox:{revision:0,items:[]}}}}],scope).payload;
  const before=clone(previous),after=clone(fresh);
  for(const x of [previous,previous.specialState,fresh,fresh.specialState,fresh.specialState.timeline,
    fresh.specialState.timeline.items,fresh.specialState.inbox,fresh.specialState.inbox.items])Object.freeze(x);
  assert(compatibleAncillaryProjection(previous,previous));
  assert(compatibleAncillaryProjection(previous,fresh));
  for(const section of ["timeline","inbox"]){
    const partial={...fresh,specialState:{...fresh.specialState,[section]:null}};
    assert(compatibleAncillaryProjection(previous,partial));
    assert(compatibleAncillaryProjection(partial,fresh));
    assert(!compatibleAncillaryProjection(fresh,partial));
  }
  const oldSchema=clone(previous);delete oldSchema.recordCreate;
  assert(compatibleAncillaryProjection(oldSchema,fresh));
  assert(compatibleAncillaryProjection({goals:[],groups:[]},fresh));
  const existing={...fresh,specialState:{...fresh.specialState,timeline:{revision:1,items:[]}}};
  assert(!compatibleAncillaryProjection(previous,existing));
  assert(!compatibleAncillaryProjection(existing,fresh));
  for(const next of [
    {...fresh,specialState:{...fresh.specialState,timeline:{revision:0,items:[{id:"n1",done:false}]}}},
    {...fresh,specialState:{...fresh.specialState,inbox:{revision:0,items:[],extra:true}}},
    {...fresh,recordCreate:{chat:false,vault:true}},
    {...fresh,recordState:{held:1,records:[]}},
    {...fresh,goals:[{id:"g1",name:"Changed"}]},
    {...fresh,groups:[{id:"f1",name:"Changed"}]},
    {...fresh,assignments:[{item:"app:a",goals:[],groups:[],leadGoals:[]}]},
    {...fresh,extra:true}
  ])assert(!compatibleAncillaryProjection(previous,next));
  for(const old of [{...previous,extra:true},{...previous,specialState:{timeline:null}},
    {goals:[],groups:[],recordCreate:{chat:true,vault:true}},null])assert(!compatibleAncillaryProjection(old,fresh));
  assert.deepEqual(previous,before);assert.deepEqual(fresh,after);
});


test("selected record editor is scoped, field-limited and keeps original values out of durable state",async()=>{
  const {validateRecordEditor,validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const observed=validateAncillaryRows([{owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:9,payload:{
    goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],
    recordCreate:{chat:true,vault:false},recordState:{held:1,records:[{id:"__v:p",revision:4,trashed:false,starred:null},
      {id:"__c:c",revision:1,trashed:false,starred:false},{id:"__v:deleted",revision:1,trashed:true,starred:null}]},
    specialState:{timeline:null,inbox:null}}}],scope);
  const detail={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:9,payload:{
    id:"__v:p",revision:4,fields:{title:"Private original",body:"Original prompt",tool:"Claude Code",folder:""}}};
  assert.deepEqual(validateRecordEditor([detail],scope,observed,"__v:p"),detail.payload);
  for(const bad of [{...detail,owner_id:OTHER},{...detail,epoch:OTHER},{...detail,board_id:"other"},{...detail,revision:10},
    {...detail,payload:{...detail.payload,revision:3}},{...detail,payload:{...detail.payload,id:"__v:deleted"}},
    {...detail,payload:{...detail.payload,fields:{...detail.payload.fields,pw:"Secret"}}},
    {...detail,payload:{...detail.payload,fields:{body:{nested:"Secret"}}}}])
    assert.throws(()=>validateRecordEditor([bad],scope,observed,"__v:p"),/Record editor could not be verified/);
  assert.throws(()=>validateRecordEditor([{...detail,payload:{id:"__v:deleted",revision:1,fields:{title:"Hidden"}}}],scope,observed,"__v:deleted"),/Record editor/);
  const edit={kind:"edit_record",id:"__v:p",field:"body",value:"New\nprompt"};
  for(const x of [edit,{...edit,field:"tool",value:"Other"},{...edit,field:"title",value:"New title"},{...edit,field:"note",value:""},
    {...edit,field:"folder",value:""},{...edit,id:"__c:c",field:"url",value:"https://example.invalid/chat"},
    {...edit,id:"__c:c",field:"url",value:""}]){
    assert.equal(validAncillaryChange(x),true);
    assert.equal(eligibleAncillaryChange(observed,x),true);
  }
  for(const x of [{...edit,field:"tool",value:"Unexpected"},{...edit,id:"__c:c",field:"tool",value:"Other"},{...edit,field:"pw"},{...edit,field:"src"},{...edit,field:"x"},{...edit,value:{body:"new"}},
    {...edit,old:"Original prompt"},{...edit,id:"__c:c"},{...edit,field:"url",value:"javascript:alert(1)"},
    {...edit,field:"title",value:""},{...edit,field:"folder",value:"a\nb"},
    {...edit,field:"body",value:"x".repeat(50001)},{...edit,value:"bad\u0000value"}])
    assert.equal(validAncillaryChange(x),false);
  assert.equal(eligibleAncillaryChange(observed,{...edit,id:"__v:deleted"}),false);
  assert.equal(eligibleAncillaryChange(observed,{...edit,id:"__v:missing"}),false);
  assert(!JSON.stringify(observed).includes("Original prompt"));
});


test("Vault/Chats Trash and original chat tag/colour controls preserve exact typed boundaries",async()=>{
  const {validateRecordEditor,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const records=[{id:"__c:chat",revision:2,trashed:false,starred:true},{id:"__v:vault",revision:3,trashed:false,starred:null},
    {id:"__v:trash",revision:1,trashed:true,starred:null},{id:"__c:max",revision:Number.MAX_SAFE_INTEGER,trashed:false,starred:false}];
  const row={revision:7,payload:{recordState:{records,held:1}}};
  const trash={kind:"trash_record",id:"__v:vault"};
  assert.equal(validAncillaryChange(trash),true);
  assert.equal(eligibleAncillaryChange(row,trash),true);
  assert.equal(eligibleAncillaryChange(row,{...trash,id:"__c:chat"}),true);
  for(const id of ["__v:trash","__v:missing","__c:max"])assert.equal(eligibleAncillaryChange(row,{...trash,id}),false);
  for(const x of [{...trash,id:"__board"},{...trash,del:1},{...trash,record:{}},{...trash,kind:"purge_record"},{...trash,kind:"delete_record"}])
    assert.equal(validAncillaryChange(x),false);
  const edit={kind:"edit_record",id:"__c:chat",field:"tag",value:"ca"};
  for(const value of ["","ca","cd","cw","td"])assert.equal(validAncillaryChange({...edit,value}),true);
  for(const value of ["","20","45","85","145","175","210","255","290","320"])assert.equal(validAncillaryChange({...edit,field:"hue",value}),true);
  for(const x of [{...edit,value:"arbitrary"},{...edit,value:null},{...edit,field:"hue",value:"360"},
    {...edit,field:"hue",value:20},{...edit,field:"hue",value:"020"},{...edit,id:"__v:vault"},{...edit,field:"hue",id:"__v:vault"}])
    assert.equal(validAncillaryChange(x),false);
  const details={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{id:"__c:chat",revision:2,fields:{tag:"td",hue:"290"}}};
  assert.deepEqual(validateRecordEditor([details],scope,row,"__c:chat"),details.payload);
  for(const fields of [{tag:"unknown"},{hue:"360"},{hue:20},{tag:"ca",star:true}])
    assert.throws(()=>validateRecordEditor([{...details,payload:{...details.payload,fields}}],scope,row,"__c:chat"),/Record editor/);
  assert.throws(()=>validateRecordEditor([{...details,payload:{id:"__v:vault",revision:3,fields:{tag:"ca"}}}],scope,row,"__v:vault"),/Record editor/);
});


test("new separated record creation has exact template fields and verified order readiness",async()=>{
  const {validateAncillaryRows,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const payload={goals:[],groups:[],liveGroups:[],archiveReady:[],restoreReady:[],leads:{},goalDetails:[],assignments:[],
    recordCreate:{chat:true,vault:true},recordState:{held:0,records:[]},specialState:{timeline:null,inbox:null}};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:8,payload};
  const observed=validateAncillaryRows([row],scope);
  const id="00000000-0000-4000-8000-000000000001";
  const chat={kind:"create_chat",id:"__c:"+id,title:"New discussion",folder:"",url:"https://example.invalid/chat"};
  const link={...chat,kind:"create_vault",id:"__v:"+id,category:"link",note:"Notes"};
  const prompt={kind:"create_vault",id:"__v:"+id,category:"prompt",title:"Draft prompt",folder:"Writing",note:"",tool:"Claude Code",body:"line 1\nline 2"};
  for(const change of [chat,link,{...link,category:"implink"},{...link,category:"vchat"},prompt]){
    assert.equal(validAncillaryChange(change),true);
    assert.equal(eligibleAncillaryChange(observed,change),true);
  }
  for(const change of [{...chat,id:"__c:old"},{...chat,id:"__v:"+id},{...chat,title:""},{...chat,url:"javascript:alert(1)"},
    {...chat,folder:null},{...chat,star:true},{...chat,u:123},{...link,category:"login"},{...link,src:{app:"tapal"}},
    {...link,password:"not allowed"},{...link,category:"prompt"},{...prompt,tool:"arbitrary"},{...prompt,body:"x".repeat(50001)},{...prompt,url:""}])
    assert.equal(validAncillaryChange(change),false);
  assert.equal(eligibleAncillaryChange({...observed,payload:{...payload,recordCreate:{chat:true,vault:false}}},link),false);
  assert.equal(eligibleAncillaryChange({...observed,payload:{...payload,recordState:{held:0,records:[{id:chat.id,revision:1,trashed:true,starred:false}]}}},chat),false);
  for(const readiness of [null,{chat:true},{chat:true,vault:1},{chat:true,vault:true,extra:true}])
    assert.throws(()=>validateAncillaryRows([{...row,payload:{...payload,recordCreate:readiness}}],scope),/Ancillary projection needs review/);
  assert(!JSON.stringify(observed).includes("New discussion"));
});


test("folder and order layout is scoped, content-free except requested folder names, and exact",async()=>{
  const {validateRecordLayout,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const state={held:0,records:[
    {id:"__c:a",revision:1,trashed:false,starred:false},{id:"__c:b",revision:2,trashed:false,starred:true},
    {id:"__c:trash",revision:1,trashed:true,starred:false},{id:"__v:a",revision:1,trashed:false,starred:null}]};
  const observed={revision:7,payload:{recordCreate:{chat:true,vault:true},recordState:state}};
  const payload={chat:["__c:b","__c:a"],vault:["__v:a"],folders:[{id:"unsorted",name:"Unsorted",custom:false,hue:"",active:2,trash:1,managed:false},
    {id:"my folder",name:"My folder",custom:true,hue:"255",active:1,trash:0,managed:true}]};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload};
  assert.deepEqual(validateRecordLayout([row],scope,observed),payload);
  for(const bad of [{...row,owner_id:OTHER},{...row,revision:8},{...row,epoch:OTHER},
    {...row,payload:{...payload,chat:["__c:a","__c:trash"]}},{...row,payload:{...payload,chat:["__c:a","__c:a"]}},
    {...row,payload:{...payload,vault:null}},{...row,payload:{...payload,folders:[{...payload.folders[0],secret:"hidden"}]}},
    {...row,payload:{...payload,folders:[...payload.folders,{...payload.folders[1]}]}},
    {...row,payload:{...payload,folders:[{...payload.folders[0],hue:"360"}]}}])
    assert.throws(()=>validateRecordLayout([bad],scope,observed),/Record layout could not be verified/);
  const held={...observed,payload:{...observed.payload,recordCreate:{chat:true,vault:false}}};
  assert.deepEqual(validateRecordLayout([{...row,payload:{...payload,vault:null,folders:null}}],scope,held).chat,payload.chat);
  const swap={kind:"swap_records",id:"__c:a",peer:"__c:b"};
  const folder={kind:"create_record_folder",id:"My folder"};
  const hue={kind:"set_record_folder_hue",id:"my folder",value:"255"};
  for(const x of [swap,folder,hue,{...hue,value:""}]){
    assert.equal(validAncillaryChange(x),true);
    assert.equal(eligibleAncillaryChange(observed,x),true);
  }
  for(const x of [{...swap,peer:"__v:a"},{...swap,peer:swap.id},{...swap,order:[]},{...folder,id:"Unsorted"},
    {...folder,id:"@vault"},{...folder,id:"__proto__"},{...folder,id:"constructor"},{...folder,id:""},
    {...hue,id:"My folder"},{...hue,value:255},{...hue,value:"360"},{...hue,replace:{}}])
    assert.equal(validAncillaryChange(x),false);
  assert.equal(eligibleAncillaryChange(observed,{...swap,peer:"__c:trash"}),false);
  assert.equal(eligibleAncillaryChange(held,folder),false);
  const rename={kind:"rename_record_folder",id:"my folder",name:"Another folder",active:1,trash:0};
  const remove={kind:"remove_record_folder",id:"my folder",active:1,trash:0};
  for(const x of [rename,remove]){
    assert(validAncillaryChange(x));assert(eligibleAncillaryChange(observed,x));assert(!eligibleAncillaryChange(held,x));
  }
  for(const x of [{...rename,name:"My Folder"},{...rename,name:"Unsorted"},{...rename,name:"@vault"},{...rename,name:"a:b"},
    {...rename,id:"My folder"},{...rename,active:true},{...rename,trash:-1},{...rename,trash:0.5},{...rename,active:501},
    {...rename,fields:{}},{...remove,name:"Other"},{...remove,id:"unsorted"}])assert(!validAncillaryChange(x));
  assert(!eligibleAncillaryChange(observed,{...rename,active:4}));
  assert(!eligibleAncillaryChange(observed,{...rename,trash:2}));
  for(const changed of [{...payload.folders[0],managed:true},{...payload.folders[0],active:3},{...payload.folders[0],trash:-1},
    {...payload.folders[0],managed:"true"},{...payload.folders[0],active:0}])
    assert.throws(()=>validateRecordLayout([{...row,payload:{...payload,folders:[changed,payload.folders[1]]}}],scope,observed),/Record layout could not be verified/);
});


test("structured Vault address edits preserve the original shape and validate canonical input",async()=>{
  const {normalizeAddressField,validateRecordEditor,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const records=[{id:"__v:jp",revision:2,trashed:false,starred:null},{id:"__v:old",revision:1,trashed:false,starred:null},
    {id:"__v:trash",revision:1,trashed:true,starred:null},{id:"__c:chat",revision:1,trashed:false,starred:false}];
  const observed={revision:7,payload:{recordState:{records,held:0}}};
  const detail={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{id:"__v:jp",revision:2,addressShape:"JP",
    fields:{title:"Synthetic address",folder:"",addr_postal_code:"１００００００",addr_last_kana:"やまだ",addr_name:"Old name"}}};
  assert.deepEqual(validateRecordEditor([detail],scope,observed,"__v:jp"),detail.payload);
  assert.equal(normalizeAddressField("addr_postal_code"," 〒１２３ ４５６７ "), "123-4567");
  assert.equal(normalizeAddressField("addr_last_kana","やまだ"),"ヤマダ");
  assert.equal(normalizeAddressField("addr_pin","１２３４５６"),"123456");
  assert.equal(normalizeAddressField("addr_street","　ＡＢＣ１２３　"),"ABC123");
  assert.equal(normalizeAddressField("addr_a1"," old\nline "),"old\nline");
  assert.throws(()=>normalizeAddressField("pw","not admitted"),/Invalid address field/);
  for(const bad of [{...detail,owner_id:OTHER},{...detail,revision:8},
    {...detail,payload:{...detail.payload,addressShape:"IN"}},
    {...detail,payload:{...detail.payload,addressShape:"US"}},
    {...detail,payload:{...detail.payload,fields:{...detail.payload.fields,addr_pin:"123456"}}},
    {...detail,payload:{...detail.payload,fields:{...detail.payload.fields,old:{a1:"private"}}}},
    {...detail,payload:{...detail.payload,fields:{...detail.payload.fields,addr_postal_code:1234567}}}])
    assert.throws(()=>validateRecordEditor([bad],scope,observed,"__v:jp"),/Record editor could not be verified/);
  const {addressShape,...withoutShape}=detail.payload;
  assert.throws(()=>validateRecordEditor([{...detail,payload:withoutShape}],scope,observed,"__v:jp"),/Record editor/);
  assert.deepEqual(validateRecordEditor([{...detail,payload:{id:"__v:old",revision:1,addressShape:"held",fields:{title:"Held",folder:""}}}],scope,observed,"__v:old").addressShape,"held");
  assert.throws(()=>validateRecordEditor([{...detail,payload:{id:"__c:chat",revision:1,addressShape:"JP",fields:{}}}],scope,observed,"__c:chat"),/Record editor/);
  const edit={kind:"edit_record",id:"__v:jp",field:"addr_postal_code",value:"123-4567"};
  for(const x of [edit,{...edit,field:"addr_last_kana",value:"ヤマダ"},{...edit,field:"addr_pin",value:"123456"},
    {...edit,field:"addr_a1",value:"first\nsecond"},{...edit,field:"addr_ph",value:""},{...edit,field:"addr_note",value:"note\nline"}]){
    assert.equal(validAncillaryChange(x),true);
    assert.equal(eligibleAncillaryChange(observed,x),true);
  }
  for(const x of [{...edit,value:"１２３４５６７"},{...edit,value:"1234567"},{...edit,value:"123-456"},
    {...edit,field:"addr_pin",value:"12345"},{...edit,field:"addr_last_kana",value:"やまだ"},
    {...edit,field:"addr_street",value:"first\nsecond"},{...edit,field:"addr_note",value:"\u0000"},
    {...edit,field:"addr_ctry",value:"IN"},{...edit,field:"addr_old",value:"private"},{...edit,field:"addr_x",value:"private"},
    {...edit,id:"__c:chat"},{...edit,value:1234567},{...edit,old:"private"}])
    assert.equal(validAncillaryChange(x),false);
  assert.equal(eligibleAncillaryChange(observed,{...edit,id:"__v:trash"}),false);
  assert(!JSON.stringify(observed).includes("Old name"));
});


test("new Vault addresses have an explicit country and exact canonical field set",async()=>{
  const {validAncillaryChange,eligibleAncillaryChange,normalizeAddressField}=await import("../js/wf-revision-mount.mjs");
  const id="__v:00000000-0000-4000-8000-000000000404";
  const observed={revision:5,payload:{recordCreate:{chat:true,vault:true},recordState:{records:[],held:0}}};
  const jp={kind:"create_vault",id,category:"addr",title:"Japan fixture",folder:"References",country:"JP",
    address:{last:"Fixture",first:"Example",last_kana:"ヤマダ",first_kana:"",postal_code:"123-4567",
      prefecture:"東京都",city:"",street:"",building:"",romaji:"Example\nAddress",ph:"",note:""}};
  const india={...jp,country:"IN",title:"India fixture",address:{name:"Fixture",house:"",street:"",city:"",
    district:"",state:"",pin:"123456",ph:"",note:""}};
  for(const x of [jp,india,{...jp,address:{...jp.address,postal_code:""}},{...india,address:{...india.address,pin:""}}]){
    assert.equal(validAncillaryChange(x),true);
    assert.equal(eligibleAncillaryChange(observed,x),true);
  }
  const {city,...missing}=jp.address;
  for(const x of [{...jp,id:"__c:"+id.slice(4)},{...jp,country:""},{...jp,country:"_"},
    {...jp,country:"US"},{...jp,country:"IN"},{...jp,country:["JP"]},{...jp,title:"Ｆｉｘｔｕｒｅ"},
    {...jp,address:missing},{...jp,address:[]},{...jp,address:null},{...jp,address:{...jp.address,name:"Legacy name"}},
    {...jp,address:{...jp.address,pin:"123456"}},{...jp,address:{...jp.address,ctry:"JP"}},
    {...jp,address:{...jp.address,old:{a1:"old"}}},{...jp,address:{...jp.address,x:[]}},
    {...jp,address:{...jp.address,pw:"not admitted"}},{...jp,src:{app:"tapal"}},{...jp,note:"extra"},
    {...jp,address:{...jp.address,postal_code:"１２３４５６７"}},{...jp,address:{...jp.address,last_kana:"やまだ"}},
    {...jp,address:{...jp.address,last:1}},{...jp,address:{...jp.address,note:"\u0000"}},
    {...india,address:{...india.address,pin:"12345"}},{...india,address:{...india.address,postal_code:"123-4567"}},
    {...india,address:{...india.address,street:"first\nsecond"}}])
    assert.equal(validAncillaryChange(x),false);
  assert.equal(eligibleAncillaryChange({...observed,payload:{...observed.payload,recordCreate:{chat:true,vault:false}}},jp),false);
  assert.equal(eligibleAncillaryChange({...observed,payload:{...observed.payload,recordState:{held:0,records:[{id,revision:1,trashed:true,starred:null}]}}},jp),false);
  assert.equal(normalizeAddressField("addr_postal_code","〒１２３４５６７"),jp.address.postal_code);
  assert.equal(normalizeAddressField("addr_pin","１２３４５６"),india.address.pin);
});


test("private replacement references and value-free receipt markers cannot enter ordinary edit grammar",async()=>{
  const {validPrivateValue,validPrivateMarker,validatePrivateFields,validAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},id="__v:login";
  const observed={revision:7,payload:{recordState:{held:0,records:[{id,revision:2,trashed:false,starred:null}]}}};
  const slots=[{slot:"cred_pw",label:null,filled:true},{slot:"custom:0:value",label:"Extra",filled:true}];
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{id,revision:2,slots,custom:{add:false,remove:[],protect:[]}}};
  assert.deepEqual(validatePrivateFields([row],scope,observed,id),row.payload);
  for(const bad of [{...row,owner_id:OTHER},{...row,revision:8},{...row,payload:{...row.payload,secret:"SYNTHETIC"}},
    {...row,payload:{...row.payload,slots:[{...slots[0],value:"SYNTHETIC"}]}},
    {...row,payload:{...row.payload,slots:[...slots,slots[0]]}},{...row,payload:{...row.payload,slots:[{slot:"cred_cvv",label:null,filled:true}]}},
    {...row,payload:{...row.payload,slots:[{slot:"custom:100:value",label:"Extra",filled:true}]}}])
    assert.throws(()=>validatePrivateFields([bad],scope,observed,id),/Private field references/);
  const marker={field:"private_receipt",record:id,slot:"cred_pw"};
  assert(validPrivateMarker(marker));
  assert(!validPrivateMarker({...marker,value:"SYNTHETIC"}));
  assert(!validPrivateMarker({...marker,record:"__c:login"}));
  assert(!validPrivateMarker({...marker,slot:"custom:01:value"}));
  assert(validPrivateValue("cred_pw","  SYNTHETIC value  "));
  assert(validPrivateValue("cred_val","SYNTHETIC\nmultiline"));
  assert(validPrivateValue("custom:0:value",""));
  assert(validPrivateValue("custom:0:label","Updated label"));
  assert(!validPrivateValue("custom:0:label",""));
  assert(!validPrivateValue("cred_pw","line\nbreak"));
  assert(!validPrivateValue("cred_cvv","123"));
  assert(!validPrivateValue("cred_url","javascript:alert(1)"));
  assert(!validAncillaryChange({kind:"edit_record",id,field:"cred_pw",value:"SYNTHETIC"}));
  assert(!validAncillaryChange({kind:"edit_record",id,field:"custom:0:value",value:"SYNTHETIC"}));
  assert(!JSON.stringify(marker).includes("SYNTHETIC"));
});


test("private creation and custom management use exact template values and value-free markers",async()=>{
  const {validPrivateMarker,validPrivateCreation,validPrivateOperationValue,validAncillaryChange,validatePrivateFields}=await import("../js/wf-revision-mount.mjs");
  const id="__v:00000000-0000-4000-8000-000000000141";
  const login={title:"Synthetic login",folder:"",fields:{user:"SYNTHETIC_USER",pw:"  SYNTHETIC_PASSWORD  ",url:"https://example.invalid",note:""}};
  const key={title:"Synthetic key",folder:"",fields:{kind:"API key",val:"SYNTHETIC_KEY\nline",acct:"",exp:"",note:""}};
  const bank={title:"Synthetic bank",folder:"",fields:{ctry:"JP",bank:"Example",bcode:"",branch:"",brcode:"",type:"",acc:"SYNTHETIC_ACCOUNT",holder:"",note:""}};
  const multi={title:"Integration",folder:"",fields:{kind:"API / integration (multi‑field)",url:"",appid:"",akey:"SYNTHETIC_MULTI",affid:"",acct:"",exp:"",note:""}};
  const india={title:"India bank",folder:"",fields:{ctry:"IN",holder:"",acc:"SYNTHETIC_IN",ifsc:"",branch:"",note:""}};
  for(const [slot,value] of [["create:login",login],["create:keys",key],["create:bank",bank],["create:keys",multi],["create:bank",india]]){
    assert(validPrivateCreation(slot,value));
    assert(validPrivateOperationValue(slot,JSON.stringify(value)));
    assert(validPrivateMarker({field:"private_receipt",record:id,slot}));
    assert(!validPrivateMarker({field:"private_receipt",record:id,slot,value}));
    assert(!validPrivateMarker({field:"private_receipt",record:"__v:old",slot}));
  }
  assert(!validPrivateCreation("create:card",login));
  assert(!validPrivateCreation("create:keys",{...key,fields:{...key.fields,kind:"API / integration (multi‑field)"}}));
  assert(!validPrivateCreation("create:bank",{...bank,fields:{...bank.fields,ctry:"IN"}}));
  assert(!validPrivateCreation("create:login",{...login,fields:{...login.fields,x:[]}}));
  assert(!validPrivateCreation("create:login",{...login,fields:{...login.fields,pw:1}}));
  for(const malformed of ["{bad","null","123",'"scalar"',"[]"]){
    assert(!validPrivateOperationValue("create:login",malformed));
    assert(!validPrivateOperationValue("custom:add",malformed));
  }
  assert(!validPrivateOperationValue("create:login",JSON.stringify({...login,src:{app:"tapal"}})));
  assert(validPrivateOperationValue("custom:add",JSON.stringify({l:"Extra",v:"SYNTHETIC",s:1})));
  assert(validPrivateOperationValue("custom:0:remove","remove"));
  assert(validPrivateOperationValue("custom:0:protect","protect"));
  assert(!validPrivateOperationValue("custom:0:unprotect","unprotect"));
  assert(!validPrivateOperationValue("custom:add",JSON.stringify({l:"Extra",v:"SYNTHETIC",s:2})));
  assert(!validPrivateOperationValue("custom:add",JSON.stringify({l:"Extra",v:"SYNTHETIC",s:0,other:true})));
  assert(!validAncillaryChange({kind:"create_vault",id,category:"login",...login}));
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const observed={revision:3,payload:{recordState:{records:[{id,revision:1,trashed:false,starred:null}],held:0}}};
  const slots=[{slot:"custom:0:label",filled:true,label:"Extra"},{slot:"custom:0:value",filled:true,label:"Extra"}];
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:3,payload:{id,revision:1,slots,custom:{add:true,remove:[0],protect:[0]}}};
  assert.deepEqual(validatePrivateFields([row],scope,observed,id),row.payload);
  for(const custom of [{add:true,remove:[1],protect:[]},{add:true,remove:[0],protect:[1]},
    {add:true,remove:[0,0],protect:[]},{add:1,remove:[],protect:[]},{add:true,remove:[],protect:[],value:"secret"}])
    assert.throws(()=>validatePrivateFields([{...row,payload:{...row.payload,custom}}],scope,observed,id),/Private field references/);
});

test("Tapal imports and refreshes use a strict source grammar and never inject arbitrary Vault data",async()=>{
  const {validAncillaryChange,eligibleAncillaryChange,validateTapalRefs}=await import("../js/wf-revision-mount.mjs");
  const id="__v:00000000-0000-4000-8000-000000000405";
  const source={kind:"tapal_address",id:"synthetic-source",at:100,base:{ctry:"JP",t:"Fixture",postal_code:"123-4567",street:"Example"}};
  const change={kind:"import_tapal",id,source};
  const observed={revision:5,payload:{recordCreate:{chat:true,vault:true},recordState:{records:[],held:0}}};
  assert(validAncillaryChange(change));assert(eligibleAncillaryChange(observed,change));
  for(const s of [{...source,kind:"other"},{...source,id:"tapal_address:source"},{...source,at:-1},
    {...source,base:{...source.base,ctry:"IN"}},{...source,base:{...source.base,x:[]}},
    {...source,base:{...source.base,pw:"private"}},{...source,base:{...source.base,postal_code:"１２３４５６７"}},
    {...source,base:{...source.base,t:""}},{...source,base:{...source.base,ph:""}}])
    assert(!validAncillaryChange({...change,source:s}));
  assert(!validAncillaryChange({...change,id:"__c:"+id.slice(4)}));
  assert(!validAncillaryChange({...change,fields:{}}));
  const record={id,revision:2,trashed:false,starred:null};
  const current={...observed,payload:{...observed.payload,recordState:{records:[record],held:0}}};
  assert(!eligibleAncillaryChange(current,change));
  assert(eligibleAncillaryChange(current,{...change,kind:"refresh_tapal"}));
  assert(!eligibleAncillaryChange({...current,payload:{...current.payload,recordState:{records:[{...record,trashed:true}],held:0}}},{...change,kind:"refresh_tapal"}));
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH};
  const ref={record:id,ref:{kind:source.kind,id:source.id},trashed:false,country:"JP",compatible:true};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:5,payload:{ready:true,refs:[ref]}};
  assert.deepEqual(validateTapalRefs([row],scope,current),row.payload);
  assert.throws(()=>validateTapalRefs([{...row,owner_id:OTHER}],scope,current),/changed/);
  assert.throws(()=>validateTapalRefs([{...row,revision:4}],scope,current),/changed/);
  assert.throws(()=>validateTapalRefs([{...row,payload:{ready:true,refs:[ref,ref]}}],scope,current),/held/);
});

test("board definition grammar and on-demand projection hold unsafe replacements",async()=>{
  const {validBoardExtraChange,validAncillaryChange,eligibleAncillaryChange,validateBoardExtras}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},observed={revision:7,payload:{}};
  const payload={links:[{id:"old-link",t:"Original",url:"C:\\Synthetic\\folder"}],
    routines:[{id:"old-routine",name:"Routine",cat:"",mode:"personal",days:[1,5],links:[{label:"Old",url:"https://example.invalid"}]}],
    places:[{id:"old-place",name:"Place",coords:[10,20],ask:{d:1,t:"18:00"},items:[{id:"item-old",t:"Original"}]}]};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload};
  assert.deepEqual(validateBoardExtras([row],scope,observed),payload);
  const newLink={kind:"create_board_extra",section:"links",id:EPOCH,value:{id:EPOCH,t:"New",url:"C:\\Synthetic\\New folder"}};
  const newRoutine={kind:"create_board_extra",section:"routines",id:EPOCH,value:{id:EPOCH,name:"New",cat:"",mode:"personal",days:[1,3],links:[]}};
  const newPlace={kind:"create_board_extra",section:"places",id:EPOCH,value:{id:EPOCH,name:"New",items:[]}};
  const edit=(section,id,field,value)=>({kind:"edit_board_extra",section,id,field,value});
  const place=edit("places","old-place","coords",[20,-45]);
  const item={kind:"edit_place_item",section:"places",id:"old-place",value:{id:"item-old",t:"Revised"}};
  const link={kind:"edit_routine_link",section:"routines",id:"old-routine",position:0,value:{label:"Updated",url:"https://example.invalid/new"}};
  for(const c of [newLink,newRoutine,newPlace,place,{...place,value:null},item,link,
    edit("routines","old-routine","days",[0,6]),edit("places","old-place","ask",{d:2,t:"12:34"}),
    {kind:"remove_board_link",section:"links",id:"old-link"}]){
    assert(validBoardExtraChange(c));assert(validAncillaryChange(c));assert(eligibleAncillaryChange(observed,c));
  }
  for(const c of [{...newLink,value:{...newLink.value,url:"javascript:alert(1)"}},{...newRoutine,value:{...newRoutine.value,streak:0}},
    {...place,value:[91,0]},{...place,value:[1,"2"]},{...place,field:"name",value:"Other"},{...link,position:-1},
    {...item,value:{...item.value,done:false}},edit("routines","old-routine","days",[1,1]),
    edit("places","old-place","ask",{d:1,t:"25:00"}),{kind:"remove_board_link",section:"places",id:"old-place"}])assert(!validAncillaryChange(c));
  for(const bad of [{...row,owner_id:OTHER},{...row,revision:8},{...row,payload:{...payload,links:[{...payload.links[0],extension:"secret"}]}},
    {...row,payload:{...payload,places:[{...payload.places[0],items:[payload.places[0].items[0],payload.places[0].items[0]]}]}}])
    assert.throws(()=>validateBoardExtras([bad],scope,observed),/Board definitions need review/);
});

test("routine/place activity pins date and row version; on-demand projection rejects extra data",async()=>{
  const {validBoardActivityChange,validAncillaryChange,eligibleAncillaryChange,validateBoardActivity}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},observed={revision:7,payload:{}};
  const day="2026-12-08",r={kind:"set_routine_done",id:"r",base:3,day,on:true};
  const p={kind:"set_place_check",id:"p",base:1,day,item:"item",on:false};
  for(const c of [r,{...r,on:false},p,{kind:"set_place_plan",id:"p",base:0,day,on:true},
    {kind:"reset_place_checks",id:"p",base:1,day},{kind:"answer_place_checkin",id:"p",base:1,day,on:false}]){
    assert(validBoardActivityChange(c));assert(validAncillaryChange(c));assert(eligibleAncillaryChange(observed,c));
  }
  for(const c of [{...r,day:""},{...r,day:"2026-02-30"},{...r,base:-1},{...r,base:1.1},{...r,base:Number.MAX_SAFE_INTEGER},
    {...r,streak:100},{...p,item:123},{...p,on:1},{...p,done:{}}])assert(!validAncillaryChange(c));
  const payload={day,routines:[{id:"r",name:"Routine",revision:3,state:{done:false,streak:2,recent:["2026-12-07"],scheduled:true,canComplete:true,canReopen:false}}],
    places:[{id:"p",name:"Place",revision:1,state:{plan:null,askedDate:null,items:[{id:"item",text:"Check",done:true}],
      canPlan:true,canUnplan:false,canReset:true,canYes:false,canNo:false}}]};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload};
  assert.deepEqual(validateBoardActivity([row],scope,observed),payload);
  assert.deepEqual(validateBoardActivity([{...row,payload:{...payload,routines:null,places:[{...payload.places[0],state:null}]}}],scope,observed).routines,null);
  for(const bad of [{...row,owner_id:OTHER},{...row,revision:8},{...row,payload:{...payload,day:""}},
    {...row,payload:{...payload,routines:[{...payload.routines[0],state:{...payload.routines[0].state,prev:{secret:true}}}]}},
    {...row,payload:{...payload,places:[{...payload.places[0],state:{...payload.places[0].state,canReset:false}}]}}])
    assert.throws(()=>validateBoardActivity([bad],scope,observed),/Routine\/place activity needs review/);
});

test("Calendar commands pin the full project identity, civil day and exact schedule revision",async()=>{
  const {validScheduleChange,validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const create={kind:"create_schedule",id:"app:inactive:part",day:"2028-02-29",base:0};
  const complete={kind:"set_schedule_done",id:"study:book",day:"2026-12-31",base:4,on:true};
  const remove={kind:"remove_schedule",id:"office:meeting",day:"2027-01-01",base:2};
  const observed={revision:12,payload:{goals:[],groups:[]}};
  for(const change of [create,{...create,base:3},complete,{...complete,on:false},remove,
    {...create,day:"0001-01-01"},{...create,day:"9999-12-31"}]){
    assert(validScheduleChange(change));assert(validAncillaryChange(change));assert(eligibleAncillaryChange(observed,change));
  }
  for(const change of [{...create,kind:"replace_schedule"},{...create,day:""},{...create,day:"2026-02-29"},
    {...create,day:"0000-01-01"},{...create,day:"2028-02-29T00:00:00Z"},{...create,day:"2028-2-29"},
    {...create,id:"app:cost-requests"},{...create,id:"app:"},{...create,id:"sched:2028-02-29:app:x"},
    {...create,id:"app:x\n"},{...create,id:"app:"+"x".repeat(253)},
    {...create,base:-1},{...create,base:1.5},{...create,base:Number.MAX_SAFE_INTEGER},{...create,base:"0"},
    {...create,done:false},{...create,payload:{done:false}},{...create,owner:OWNER},
    {...complete,base:0},{...complete,on:1},{...complete,removed:false},{...remove,base:0},{...remove,force:true}])
    assert(!validAncillaryChange(change));
  assert(!eligibleAncillaryChange({...observed,revision:Number.MAX_SAFE_INTEGER},create));
  assert(!JSON.stringify(create).includes("name"));
});

test("Calendar projection is scope/day-bound and supports only the observed occurrence lifecycle",async()=>{
  const {validateSchedule,eligibleScheduleChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},observed={revision:7,payload:{}},day="2026-12-31";
  const projects=[
    {id:"app:inactive:part",name:"Inactive project",available:true,state:{revision:0,removed:false,done:false}},
    {id:"study:book",name:"Study project",available:true,state:{revision:3,removed:false,done:false}},
    {id:"office:meeting",name:"Office project",available:true,state:{revision:2,removed:true,done:true}},
    {id:"app:malformed",name:"Held project",available:true,state:null},
    {id:"app:special",name:"Special project",available:false,state:{revision:5,removed:false,done:true}},
    {id:"app:archived",name:"Archived project",available:false,state:{revision:0,removed:false,done:false}}
  ];
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload:{day,projects}};
  const details=validateSchedule([row],scope,observed,day);
  assert.deepEqual(details,row.payload);
  const c=(kind,index,fields={})=>({kind,id:projects[index].id,day,base:projects[index].state?.revision??1,...fields});
  for(const change of [c("create_schedule",0),c("create_schedule",2),c("set_schedule_done",1,{on:true}),c("remove_schedule",1)])
    assert(eligibleScheduleChange(details,change));
  for(const change of [c("create_schedule",1),c("set_schedule_done",0,{on:true}),c("remove_schedule",0),
    c("set_schedule_done",2,{on:false}),c("remove_schedule",2),c("remove_schedule",3),c("create_schedule",5),
    c("set_schedule_done",4,{on:false}),c("set_schedule_done",1,{on:false}),
    c("set_schedule_done",1,{on:true,day:"2027-01-01"}),c("set_schedule_done",1,{on:true,base:4}),
    c("create_schedule",2,{base:0}),c("create_schedule",0,{id:"app:missing"})])
    assert(!eligibleScheduleChange(details,change));
  const replace=(index,patch)=>({...row,payload:{day,projects:projects.map((x,i)=>i===index?{...x,...patch}:x)}});
  for(const bad of [{...row,owner_id:OTHER},{...row,board_id:"other"},{...row,epoch:OTHER},{...row,revision:8},
    {...row,payload:{...row.payload,day:"2027-01-01"}},{...row,payload:{...row.payload,history:[]}},
    {...row,payload:{day,projects:[...projects,projects[0]]}},replace(0,{id:"app:cost-requests"}),
    replace(0,{name:""}),replace(0,{available:"yes"}),replace(0,{private:"hidden"}),
    replace(0,{state:{revision:0,removed:true,done:false}}),replace(0,{state:{revision:0,removed:false,done:true}}),
    replace(1,{state:{revision:3,removed:false,done:false,extension:"private"}}),
    replace(1,{state:{revision:3,removed:false,done:"false"}}),replace(1,{state:{revision:-1,removed:false,done:false}})])
    assert.throws(()=>validateSchedule([bad],scope,observed,day),/Calendar schedule needs review/);
  for(const invalidDay of ["","2026-02-30","2026-12-31T00:00Z"])
    assert.throws(()=>validateSchedule([row],scope,observed,invalidDay),/Calendar schedule needs review/);
  details.projects[0].name="Changed copy";
  assert.equal(row.payload.projects[0].name,"Inactive project");
  assert.equal(JSON.stringify(observed),'{"revision":7,"payload":{}}');
});

// Run Sphere contract and original-application differential coverage in this required gate.
require("./task-sphere.cjs");

require("./task-flow.cjs");

test("Wishlist ownership: board-owned fields only, Cost-forwarded actions held, strict projection",async()=>{
  const {validWishChange,wishActionAllowed,validAncillaryChange,eligibleAncillaryChange,validateWishlist}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},observed={revision:7,payload:{}};
  const item=(id,owner,extra={})=>({id,owner,t:"Item "+id,shop:"",done:false,need:"",notes:"",...extra});
  const payload={items:[item("own","wf",{shop:"Daiso"}),item("cost_9","cost",{need:"2026-12-20",notes:"From Cost"}),
    item("sent","sent",{done:true}),{id:"broken",owner:"review"}]};
  const row={owner_id:OWNER,board_id:scope.board,epoch:EPOCH,revision:7,payload};
  assert.deepEqual(validateWishlist([row],scope,observed),payload);
  assert.deepEqual(validateWishlist([{...row,payload:{items:null}}],scope,observed),{items:null});
  const good=[{kind:"create_wish",id:EPOCH,t:"Batteries",shop:""},{kind:"create_wish",id:EPOCH,t:"Tape",shop:"Daiso"},
    {kind:"set_wish_shop",id:"own",shop:""},{kind:"set_wish_shop",id:"own",shop:"Muji"},
    {kind:"edit_wish_detail",id:"own",need:"2026-12-31",notes:"Two\nlines"},{kind:"edit_wish_detail",id:"own",need:"",notes:""},
    {kind:"set_wish_done",id:"own",on:true},{kind:"remove_wish",id:"own"}];
  for(const c of good){assert(validWishChange(c),JSON.stringify(c));assert(validAncillaryChange(c));assert(eligibleAncillaryChange(observed,c));}
  for(const c of [{kind:"create_wish",id:"not-a-uuid",t:"x",shop:""},{kind:"create_wish",id:EPOCH,t:"",shop:""},
    {kind:"create_wish",id:EPOCH,t:" padded",shop:""},{kind:"create_wish",id:EPOCH,t:"x".repeat(501),shop:""},
    {kind:"create_wish",id:EPOCH,t:"x",shop:"s".repeat(81)},{kind:"create_wish",id:EPOCH,t:"x"},
    {kind:"create_wish",id:EPOCH,t:"x",shop:"",done:true},{kind:"set_wish_shop",id:"own",shop:"a\nb"},
    {kind:"edit_wish_detail",id:"own",need:"2026-02-30",notes:""},{kind:"edit_wish_detail",id:"own",need:"tomorrow",notes:""},
    {kind:"edit_wish_detail",id:"own",need:"",notes:"bad\u0000"},{kind:"edit_wish_detail",id:"own",need:""},
    {kind:"set_wish_done",id:"own",on:"true"},{kind:"remove_wish",id:"own",ak:{}},{kind:"remove_wish",id:""},
    {kind:"set_wish_plan",id:"own",shop:"x"}])
    assert(!validAncillaryChange(c),JSON.stringify(c));
  assert.deepEqual(["set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"].map(k=>wishActionAllowed("wf",k)),[true,true,true,true]);
  assert.deepEqual(["set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"].map(k=>wishActionAllowed("cost",k)),[true,true,false,false]);
  assert.deepEqual(["set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"].map(k=>wishActionAllowed("sent",k)),[false,true,true,true]);
  assert.deepEqual(["set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"].map(k=>wishActionAllowed("review",k)),[false,false,false,false]);
  assert.equal(wishActionAllowed("__proto__","set_wish_shop"),false);
  for(const bad of [{...row,owner_id:OTHER},{...row,epoch:OTHER},{...row,revision:8},{...row,payload:{items:[],extra:true}},
    {...row,payload:{items:[item("a","wf"),item("a","wf")]}},{...row,payload:{items:[{...item("a","wf"),ak:{dir:"in"}}]}},
    {...row,payload:{items:[item("a","owner")]}},{...row,payload:{items:[{id:"a",owner:"review",t:"leak"}]}},
    {...row,payload:{items:[item("a","wf",{done:"no"})]}},{...row,payload:{items:{}}}])
    assert.throws(()=>validateWishlist([bad],scope,observed),/Wishlist needs review/);
  assert.throws(()=>validateWishlist([row,row],scope,observed),/Wishlist needs review/);
});
