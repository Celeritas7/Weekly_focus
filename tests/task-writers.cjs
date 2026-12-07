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

test("hosted revision transport uses only the twelve namespaced endpoint contracts",async()=>{
  const {hostedRevisionClient}=await import("../js/wf-revision-mount.mjs");
  const calls=[],native={rpc(name,args){calls.push({name,args});return {setHeader(k,v){return {k,v};}};}};
  const client=hostedRevisionClient(native),names=["read_scope","read_mount","list_mount_boards","read_lifecycle","read_entry",
    "complete","edit_task","edit_advanced","change_lifecycle","apply_roadmap","ordinary_lifecycle","list_inventory_boards"];
  for(const name of names)assert.deepEqual(client.rpc(name,{p_board:"b"}).setHeader("Authorization","Bearer pinned"),{k:"Authorization",v:"Bearer pinned"});
  assert.deepEqual(calls.map(x=>x.name),names.map(n=>"wf_rev_"+n));
  for(const name of ["reflect_cc","read_cc","akatsuki_consume","enroll","wf_rev_complete","from"])
    assert.throws(()=>client.rpc(name,{}),/Unsupported hosted revision endpoint/);
  assert.equal(calls.length,12);assert.equal(client.from,undefined);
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
  assert.equal(await changeOrdinaryBoard(late,action,()=>true,storage),"unconfirmed");
});
