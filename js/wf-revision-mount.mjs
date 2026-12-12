import {validFlowChange,makeFlowChange} from "./wf-revision-flow.mjs";
// A2B-10: production-shaped, disabled-by-default mount candidate.
// Only verified existing enrollments are admitted. The caller owns the
// Auth lifetime; this module never enrolls, changes grants or uses legacy writes.
import {openTaskOutbox} from "./wf-revision-outbox.mjs";
import {openRevisionCompletion,eligible,eligibleEdit,validEdit,validAdvanced,advancedGraph,eligibleAdvanced} from "./wf-revision-completion.mjs";
import {openRevisionLifecycle,eligibleLifecycle,validLifecycleSnapshot} from "./wf-revision-lifecycle.mjs";
import {openRevisionRoadmap,openRevisionCC} from "./wf-revision-integrations.mjs";
import {openLegacyHandoff} from "./wf-revision-handoff.mjs";
import {mappedKeys,readTapalRows,sameSource,sourceFromRow} from "./wf-tapal-address.mjs";
import {SPHERE_KINDS,validSphereChange,validateSphere,makeSphereChange,eligibleSphereChange} from "./wf-revision-sphere.mjs";

const uuid=x=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const text=x=>typeof x==="string"&&!!x.trim();
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const item=x=>typeof x==="string"&&/^(app|study|office):.+$/.test(x);
const version=x=>Number.isSafeInteger(x)&&x>=0;
const canonical=x=>Array.isArray(x)?"["+x.map(canonical).join(",")+"]":object(x)?
  "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canonical(x[k])).join(",")+"}":JSON.stringify(x);
const copy=x=>JSON.parse(JSON.stringify(x));
const bindingKey=(owner,board)=>"wf_revision_binding_v1:"+JSON.stringify([owner,board]);
const protectionKey=(owner,board)=>"wf_revision_protection_v1:"+JSON.stringify([owner,board]);
const validBinding=(x,owner,board)=>object(x)&&x.owner_id===owner&&x.board_id===board&&uuid(x.epoch)&&x.protocol===1;

// Public Data API endpoints have an application-owned namespace; internal
// fixture names and the shared hub are never passed through this adapter.
const HOSTED_RPC=new Set(["read_scope","read_mount","list_mount_boards","read_lifecycle","read_entry",
  "complete","edit_task","edit_advanced","change_lifecycle","apply_roadmap","ordinary_lifecycle","list_inventory_boards","read_mixed","read_ancillary","change_ancillary","read_record_labels","read_special_details","read_record_editor","read_record_layout","read_private_fields","private_record","read_tapal_refs","read_board_extras","read_wishlist","read_board_activity","read_schedule","read_sphere","read_flow"]);
export function hostedRevisionClient(client) {
  if(!client||typeof client.rpc!=="function")throw Error("Verified revision RPC client required");
  return Object.freeze({readTapal(context){return readTapalRows(client,context);},rpc(name,args){
    if(!HOSTED_RPC.has(name))throw Error("Unsupported hosted revision endpoint");
    return client.rpc("wf_rev_"+name,args);
  }});
}
async function scopedRead({client,token,current},name,args) {
  if(!current()||!text(token)||!client)throw Error("Verified account required");
  const result=await client.rpc(name,args).setHeader("Authorization","Bearer "+token);
  if(!current())throw Error("Account or board changed");
  if(!result||result.error||!Array.isArray(result.data))throw Error("Revision admission endpoint unavailable");
  return result.data;
}
// Persisted evidence may HOLD fallback, never authorize a live writer.
function retainedProtection(storage,owner,board){
  const tuple=JSON.stringify([owner,board]);
  if(storage.getItem(bindingKey(owner,board))!==null||
     storage.getItem(protectionKey(owner,board))!==null||
     storage.getItem("wf_revision_outbox_v1:"+tuple)!==null)return true;
  for(let j=0;j<storage.length;j++){
    const k=storage.key(j);
    if(typeof k!=="string")continue;
    for(const prefix of ["wf_revision_outbox_v2:","wf_revision_handoff_v1:"]){
      if(!k.startsWith(prefix))continue;
      let parts;
      try{parts=JSON.parse(k.slice(prefix.length));}catch{continue;}
      if(Array.isArray(parts)&&parts.length===3&&parts[0]===owner&&parts[1]===board)return true;
    }
  }
  return false;
}

// This record is a local draft hint, NOT an enrollment or transport
// authorization. It is written only after a fresh server legacy response.
// A local cache or forged hint cannot cause resolveBoardAccess to return
// legacy, or bypass the server's protected-row fence.
const ordinaryDraftKey=(owner,board)=>"wf_ordinary_draft_v1:"+JSON.stringify([owner,board]);
export function rememberOrdinaryDraft(context,access,storage=localStorage,online=()=>navigator.onLine){
  const {owner,board,current}=context;
  if(!uuid(owner)||!text(board)||!current()||!online()||
     access?.mode!=="legacy"||access.owner_id!==owner||access.board_id!==board||
     access.epoch!==null||access.protocol!==1)return false;
  try{
    if(retainedProtection(storage,owner,board))return false;
    storage.setItem(ordinaryDraftKey(owner,board),JSON.stringify({owner,board,protocol:1}));
    return current();
  }catch{return false;}
}

export function canOpenOrdinaryDraft({owner,board,current},storage=localStorage){
  if(!uuid(owner)||!text(board)||typeof current!=="function"||!current())return false;
  try{
    if(retainedProtection(storage,owner,board))return false;
    const marker=JSON.parse(storage.getItem(ordinaryDraftKey(owner,board)));
    if(!object(marker)||marker.owner!==owner||marker.board!==board||marker.protocol!==1)return false;
    const raw=storage.getItem("wf_cache:"+owner+":"+board);
    const cache=JSON.parse(raw);
    if(!object(cache)||cache.v!==1||!object(cache.inv)||
       !["apps","study","office"].every(k=>Array.isArray(cache.inv[k]))||
       !object(cache.entries)||!object(cache.meta)||!Array.isArray(cache.t))return false;
    // Do not open an editable local view over unreadable recovery evidence.
    for(const prefix of ["wf_outbox:","wf_held:"]){
      const value=storage.getItem(prefix+owner+":"+board);
      if(value!==null&&!object(JSON.parse(value)))return false;
    }
    return current();
  }catch{return false;}
}

// A fresh explicit server legacy response is distinct from unavailable,
// malformed, stale or held enrollment. This selects a route but does
// not start either transport. An offline cache cannot choose a live route.
export async function resolveBoardAccess(context,online=()=>navigator.onLine,storage=localStorage){
  const {owner,board,current}=context;
  const held=reason=>Object.freeze({mode:"held",owner_id:owner,board_id:board,reason});
  if(!uuid(owner)||!text(board)||typeof current!=="function"||!current())return held("scope-unverified");
  if(!online())return held("offline");
  try{
    const rows=await scopedRead(context,"read_scope",{p_board:board});
    const row=rows[0];
    if(rows.length!==1||!object(row)||row.owner_id!==owner||row.board_id!==board||
       row.protocol!==1||!["legacy","held","revision","mixed"].includes(row.mode)||
       (["revision","mixed"].includes(row.mode)?!uuid(row.epoch):row.mode==="legacy"?row.epoch!==null:row.epoch!==null&&!uuid(row.epoch)))
      return held("invalid-disposition");
    if(!current())return held("scope-changed");
    const key=protectionKey(owner,board);
    if(row.mode==="held"){
      storage.setItem(key,"held");
      return held("server-held");
    }
    if(row.mode==="legacy"){
      if(retainedProtection(storage,owner,board)){
        storage.setItem(key,"held");
        return held("retirement-unverified");
      }
      return Object.freeze({mode:"legacy",owner_id:owner,board_id:board,epoch:null,protocol:1});
    }
    storage.setItem(key,row.mode);
    if(!current())return held("scope-changed");
    return Object.freeze({mode:row.mode,owner_id:owner,board_id:board,epoch:row.epoch,protocol:1});
  }catch{
    return held("disposition-unavailable");
  }
}

export async function discoverRevisionScope(context,online=()=>navigator.onLine) {
  const {owner,board,current}=context;
  if(!uuid(owner)||!text(board)||typeof current!=="function"||!current())throw Error("Verified account and board required");
  const key=bindingKey(owner,board);
  if(!online()){
    const raw=localStorage.getItem(key),cached=raw===null?null:JSON.parse(raw);
    if(["held","mixed"].includes(localStorage.getItem(protectionKey(owner,board)))||
       !validBinding(cached,owner,board)||!current())throw Error("Connect to verify this board's enrollment first");
    return Object.freeze(cached);
  }
  const admission=await resolveBoardAccess(context,online);
  if(admission.mode!=="revision"||!current())throw Error("Board is not admitted to the revision mount");
  const b={owner_id:owner,board_id:board,epoch:admission.epoch,protocol:1};
  localStorage.setItem(key,JSON.stringify(b));
  if(!current())throw Error("Account or board changed");
  return Object.freeze(b);
}
async function listNames(context,endpoint){
  const rows=await scopedRead(context,endpoint,{});
  const names=rows.map(r=>r?.board_id);
  if(names.some(n=>!text(n))||new Set(names).size!==names.length)throw Error("Board list could not be confirmed");
  return names;
}
export const listRevisionBoards=context=>listNames(context,"list_mount_boards");
export const listInventoryBoards=context=>listNames(context,"list_inventory_boards");

export function ordinaryBoardName(board){
  return typeof board==="string"&&board===board.trim()&&board.length>0&&board.length<=100&&
    !/[\u0000-\u001f\u007f]/.test(board)&&!/^(__|wf-)/i.test(board)&&!/^my[-_]week$/i.test(board);
}

function ordinaryLocalClear(owner,board,kind,storage){
  if(retainedProtection(storage,owner,board))return false;
  const tuple=JSON.stringify([owner,board]);
  const keys=["wf_outbox:"+owner+":"+board,"wf_held:"+owner+":"+board,
    ...["wf_task_confirmed","wf_board_confirmed","wf_week_confirmed","wf_week_draft_selection"].map(p=>p+":"+tuple),
    ...["akatsuki_outbox_wf","wf_ak_reply_outbox","wf_ak_pr_replies_v1"].map(p=>p+":scope:"+tuple)];
  for(const k of keys){
    const raw=storage.getItem(k);
    if(raw===null)continue;
    const v=JSON.parse(raw);
    if(!((object(v)||Array.isArray(v))&&Object.keys(v).length===0))return false;
  }
  const raw=storage.getItem("wf_cache:"+owner+":"+board);
  if(kind==="create")return raw===null&&storage.getItem(ordinaryDraftKey(owner,board))===null;
  if(raw===null)return true;
  const cache=JSON.parse(raw);
  return object(cache)&&cache.v===1&&object(cache.inv)&&
    ["apps","study","office"].every(k=>Array.isArray(cache.inv[k])&&!cache.inv[k].length)&&
    object(cache.entries)&&!Object.keys(cache.entries).length&&Array.isArray(cache.t)&&!cache.t.length&&
    object(cache.meta)&&Object.entries(cache.meta).every(([k,v])=>k==="cchats"&&Array.isArray(v)&&!v.length)&&
    ["sig","trash"].every(k=>cache[k]===undefined||(object(cache[k])&&!Object.keys(cache[k]).length));
}

// No legacy DELETE or inventory upsert fallback. A failed/uncertain
// request is not automatically retried; the caller refreshes admission.
export async function changeOrdinaryBoard(context,{board,kind,operation},online=()=>navigator.onLine,storage=localStorage){
  const {owner,current}=context;
  if(!uuid(owner)||!ordinaryBoardName(board)||!uuid(operation)||
     !["create","retire"].includes(kind)||!online()||!current())return "refused";
  const target={...context,board};
  try{
    if(!ordinaryLocalClear(owner,board,kind,storage))return "local-held";
    const access=await resolveBoardAccess(target,online,storage);
    if(access.mode!=="legacy"||!current()||!online())return "held";
    if(!ordinaryLocalClear(owner,board,kind,storage))return "local-held";
    const rows=await scopedRead(target,"ordinary_lifecycle",{p_board:board,p_kind:kind,p_operation:operation});
    const row=rows[0];
    if(rows.length!==1||!object(row)||row.owner_id!==owner||row.board_id!==board||row.operation!==operation||
       !["created","retired","replayed","held","exists","refused"].includes(row.status)||
       (row.status==="created"&&kind!=="create")||(row.status==="retired"&&kind!=="retire"))return "unconfirmed";
    if(kind==="retire"&&["retired","replayed"].includes(row.status)){
      storage.setItem(protectionKey(owner,board),"held");
      if(!current())return "unconfirmed";
    }
    return row.status;
  }catch{return "unconfirmed";}
}

// A2C ancillary scope boundary: the Code store is account-owned, with
// a fixed reserved board. Never borrow the currently selected WF board.
// Every dispatch rechecks the exact server disposition and pins the token.
// No general query builder, arbitrary table, share or delete authority.
export function openScopedCodeTransport({client,owner,token,current,signal},online=()=>navigator.onLine,storage=localStorage){
  if(!client||!uuid(owner)||!text(token)||typeof current!=="function")throw Error("Verified Code account required");
  const board="wf-code",scope={client:hostedRevisionClient(client),owner,board,token,current};
  const guard=()=>{if(!current()||!online()||signal?.aborted)throw Error("Code account or connection changed; saved work retained");};
  const keyOk=k=>typeof k==="string"&&/^(code|fold):[^\u0000-\u001f\u007f]+$/.test(k);
  const keyGuard=k=>{if(!keyOk(k))throw Error("Invalid Code record key");};
  const address=(q,key)=>q.eq("user_id",owner).eq("board_id",board).eq("item_key",key);
  const rowValues=(key,values)=>{
    keyGuard(key);
    if(!object(values)||Object.keys(values).sort().join(",")!=="payload,updated_at"||
       !object(values.payload)||values.payload.kind!==(key.startsWith("fold:")?"folder":"file")||
       !/^[a-f0-9]{32}$/.test(values.payload.codeRevision||"")||
       typeof values.updated_at!=="string"||!Number.isFinite(Date.parse(values.updated_at)))
      throw Error("Invalid Code record mutation");
    return copy(values);
  };
  async function send(build){
    guard();
    const access=await resolveBoardAccess(scope,online,storage);
    guard();
    if(access.mode!=="legacy")throw Error("Code cloud scope held; device files retained");
    let q=build(client.from("weekly_focus_entries")).setHeader("Authorization","Bearer "+token);
    if(signal&&typeof q.abortSignal==="function")q=q.abortSignal(signal);
    const result=await q;
    guard();
    if(!result||!Object.hasOwn(result,"data"))throw Error("Code response not confirmed");
    return result;
  }
  return Object.freeze({
    async list(after=""){
      if(after!==""&&!keyOk(after))throw Error("Invalid Code page cursor");
      const result=await send(t=>{
        let q=t.select("item_key,updated_at,code_revision:payload->>codeRevision")
          .eq("user_id",owner).eq("board_id",board).order("item_key").limit(100);
        // Retain existing pagination, but exclude unrelated row kinds.
        q=q.or("item_key.like.code:%,item_key.like.fold:%");
        return after?q.gt("item_key",after):q;
      });
      if(!result.error&&(!Array.isArray(result.data)||result.data.some(row=>!keyOk(row?.item_key))))
        throw Error("Invalid Code page");
      return result;
    },
    async read(key){keyGuard(key);return send(t=>address(t.select("payload,updated_at"),key).maybeSingle());},
    async insert(key,values){
      const v=rowValues(key,values);
      return send(t=>t.upsert({...v,user_id:owner,board_id:board,item_key:key},
        {onConflict:"user_id,board_id,item_key",ignoreDuplicates:true}).select("payload,updated_at").maybeSingle());
    },
    async replace(key,values,{stamp,revision,legacyPayload,legacyU}={}){
      const v=rowValues(key,values);
      if(typeof stamp!=="string"||!Number.isFinite(Date.parse(stamp)))throw Error("Missing Code base timestamp");
      if(revision!==null&&!/^[a-f0-9]{32}$/.test(revision||""))throw Error("Invalid Code base revision");
      // A large legacy row is guarded by its own change stamp (u) instead of its exact payload.
      const byU=revision===null&&legacyPayload==null&&typeof legacyU==="string"&&/^\d{1,16}$/.test(legacyU);
      if(revision===null&&!byU&&(typeof legacyPayload!=="string"||new TextEncoder().encode(legacyPayload).length>2048||
         !object(JSON.parse(legacyPayload))||JSON.parse(legacyPayload).codeRevision!=null))
        throw Error("Missing exact legacy Code base");
      return send(t=>{
        let q=address(t.update(v),key).eq("updated_at",stamp);
        q=revision!==null?q.eq("payload->>codeRevision",revision):
          byU?q.is("payload->>codeRevision",null).eq("payload->>u",legacyU):
          q.is("payload->>codeRevision",null).eq("payload",legacyPayload);
        return q.select("payload,updated_at").maybeSingle();
      });
    }
  });
}

// Command Centre settings and alert identities are not owner-scoped by
// this board protocol. Classify the configured board independently, but
// never grant the browser an enrolled/service writer or shared-table access.
export async function reviewCommandCentreScope(context,online=()=>navigator.onLine,storage=localStorage){
  const result=await resolveBoardAccess({...context,client:hostedRevisionClient(context.client)},online,storage);
  return Object.freeze({status:"review",board:context.board,scopeMode:result.mode,
    reason:result.mode==="held"?(result.reason||"scope-held"):
      ["revision","mixed"].includes(result.mode)?"trusted-revision-reflector-required":"shared-cc-authority-unqualified"});
}

// The mixed board projection is deliberately not a lifecycle snapshot.
// It contains only exact owner/epoch-bound ordinary mapped checklist rows.
export function validateMixedRows(rows,{owner,board,epoch}){
  if(!Array.isArray(rows)||!rows.length)throw Error("No verified mixed-board checklist projection");
  const seen=new Set();
  return rows.map(r=>{
    if(!object(r)||r.owner_id!==owner||r.board_id!==board||r.epoch!==epoch||
       !item(r.item_key)||r.item_key==="app:cost-requests"||seen.has(r.item_key)||
       !text(r.name)||!version(r.revision)||r.revision<1||!object(r.payload))
      throw Error("Mixed-board projection needs review");
    seen.add(r.item_key);return {item:r.item_key,name:r.name,revision:r.revision,payload:copy(r.payload)};
  });
}

// Share the existing exact task command grammar. Only typed checklist
// operations are permitted, never lifecycle, hub or whole-row writes.
export function validMixedIntent(intent){
  return object(intent)&&Object.keys(intent).sort().join(",")==="field,sub,value"&&
    (intent.field==="done"?text(intent.sub)&&typeof intent.value==="boolean":
      intent.field==="edit"?validEdit(intent.sub,intent.value):
      intent.field==="advanced"&&validAdvanced(intent.sub,intent.value));
}
export function eligibleMixedIntent(row,intent,engine){
  return validMixedIntent(intent)&&(intent.field==="done"?eligible(row,intent.sub,intent.value):
    intent.field==="edit"?eligibleEdit(row,intent.sub,intent.value):eligibleAdvanced(row,intent.sub,intent.value,engine));
}
export function mixedDispatchEligible(row,base,intent,engine){
  // A durable operation may have committed before its reply was lost.
  // Replaying the ORIGINAL stale base is safe: SQL can return its exact
  // receipt or a conflict, not apply it as a fresh edit. In particular an
  // already-added ID or tombstone must not prevent receipt recovery.
  return object(row)&&version(row.revision)&&version(base)&&base>0&&
    base<Number.MAX_SAFE_INTEGER&&validMixedIntent(intent)&&
    (row.revision>base||row.revision===base&&eligibleMixedIntent(row,intent,engine));
}
// Narrow name-only metadata commands use the same single-operation queue,
// but the shared board revision rather than any individual checklist base.
const ANCILLARY="__ancillary";
// Plain HTTP(S) links and references to existing saved Chats. Source Chat
// fields are derived by the server; the source record is never rewritten.
const safeGoalUrl=url=>typeof url==="string"&&url.length<=2048&&
  /^https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?(?:[/?#][^\s\u0000-\u001f\u007f-\u009f]*)?$/.test(url)&&!url.includes("\\");
const recordKey=id=>typeof id==="string"&&Array.from(id).length<=256&&/^(__v|__c):[^\u0000-\u001f\u007f-\u009f]+$/.test(id);
const chatTags=Object.freeze({"":"No tag",ca:"Claude AI",cd:"Claude Design",cw:"Cowork",td:"3D Model"});
const chatHues=Object.freeze({"":"Folder colour","20":"20°","45":"45°","85":"85°","145":"145°","175":"175°","210":"210°","255":"255°","290":"290°","320":"320°"});
const promptTools=["Claude Chat","Claude Code","Other"];
const promptToolChoices=Object.freeze(Object.fromEntries(promptTools.map(tool=>[tool,tool])));
const recordChoices=field=>field==="tag"?chatTags:field==="hue"?chatHues:field==="tool"?promptToolChoices:null;
const addressFields=Object.freeze({"JP":["addr_last","addr_first","addr_last_kana","addr_first_kana","addr_name","addr_postal_code","addr_prefecture","addr_city","addr_street","addr_building","addr_romaji","addr_ph","addr_note"],"IN":["addr_name","addr_house","addr_street","addr_city","addr_district","addr_state","addr_pin","addr_ph","addr_note"],"_":["addr_name","addr_a1","addr_city","addr_ph","addr_note"],"held":[]});
const addressNames=Object.freeze({"addr_last":"surname (姓)","addr_first":"given name (名)","addr_last_kana":"surname kana (セイ)","addr_first_kana":"given name kana (メイ)","addr_name":"name (one box)","addr_postal_code":"postal code (郵便番号)","addr_prefecture":"prefecture (都道府県)","addr_city":"city / ward","addr_street":"street / block","addr_building":"building / room","addr_romaji":"romaji address","addr_ph":"phone","addr_note":"address notes","addr_house":"house / flat / building","addr_district":"district","addr_state":"state","addr_pin":"PIN code","addr_a1":"legacy street / building"});
const addressField=field=>Object.hasOwn(addressNames,field);
const addressMultiline=field=>["addr_note","addr_a1","addr_romaji"].includes(field);
const privateFieldNames=Object.freeze({"cred_user":"Username / email","cred_pw":"Password","cred_url":"Login or application URL","cred_note":"Notes","cred_val":"Key / recovery codes","cred_acct":"Account / service","cred_exp":"Expiry","cred_appid":"Application ID","cred_akey":"Access key","cred_affid":"Affiliate ID","cred_holder":"Account holder","cred_acc":"Account number","cred_ifsc":"IFSC / SWIFT","cred_branch":"Branch","cred_bank":"Bank name","cred_bcode":"Bank code","cred_brcode":"Branch code","cred_type":"Account type"});
const privateSlotOk=s=>typeof s==="string"&&(Object.hasOwn(privateFieldNames,s)||/^custom:(0|[1-9][0-9]?):(label|value)$/.test(s));
const privateMultiline=s=>["cred_val","cred_akey","cred_note"].includes(s)||s.endsWith(":value");
export function validPrivateValue(slot,value){
  if(!privateSlotOk(slot)||typeof value!=="string")return false;
  const n=Array.from(value).length;
  if(slot.endsWith(":label"))return n>0&&n<=120&&value.trim()===value&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);
  if(slot==="cred_url")return value===""||safeGoalUrl(value);
  if(slot==="cred_type")return ["","普通 Futsu (ordinary)","当座 Toza (checking)","貯蓄 Chochiku (savings)"].includes(value);
  return n<=(privateMultiline(slot)?32768:slot==="cred_pw"?4096:400)&&
    !(privateMultiline(slot)?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/:/[\u0000-\u001f\u007f-\u009f]/).test(value);
}
const privateCreateSlots=["create:login","create:keys","create:bank"];
const privateCreateNames=Object.freeze({"create:login":"Login","create:keys":"Key / integration","create:bank":"Bank account"});
const privateKeyKinds=["API key","API / integration (multi‑field)","License / product key","Recovery codes","SSH key","Wi‑Fi password","Access token","Other"];
const privateBankTypes=["","普通 Futsu (ordinary)","当座 Toza (checking)","貯蓄 Chochiku (savings)"];
const privateOperationSlotOk=s=>privateSlotOk(s)||privateCreateSlots.includes(s)||s==="custom:add"||
  typeof s==="string"&&/^custom:(0|[1-9][0-9]?):(remove|protect)$/.test(s);
function privateTemplateKeys(slot,fields){
  if(!object(fields))return null;
  if(slot==="create:login")return ["user","pw","url","note"];
  if(slot==="create:keys"&&privateKeyKinds.includes(fields.kind))return fields.kind===privateKeyKinds[1]?
    ["kind","url","appid","akey","affid","acct","exp","note"]:["kind","val","acct","exp","note"];
  if(slot==="create:bank"&&fields.ctry==="JP")return ["ctry","bank","bcode","branch","brcode","type","acc","holder","note"];
  if(slot==="create:bank"&&fields.ctry==="IN")return ["ctry","holder","acc","ifsc","branch","note"];
  return null;
}
export function validPrivateCreation(slot,p){
  if(!privateCreateSlots.includes(slot)||!object(p)||Object.keys(p).sort().join(",")!=="fields,folder,title"||
    !recordValueOk("title",p.title)||!recordValueOk("folder",p.folder))return false;
  const keys=privateTemplateKeys(slot,p.fields);
  return !!keys&&Object.keys(p.fields).sort().join(",")===keys.slice().sort().join(",")&&
    keys.every(k=>["kind","ctry"].includes(k)||validPrivateValue("cred_"+k,p.fields[k]));
}
export function validPrivateOperationValue(slot,value){
  if(!privateOperationSlotOk(slot)||typeof value!=="string"||value.length>200000)return false;
  if(privateCreateSlots.includes(slot)||slot==="custom:add"){
    let p;try{p=JSON.parse(value);}catch{return false;}
    if(privateCreateSlots.includes(slot))return validPrivateCreation(slot,p);
    return object(p)&&Object.keys(p).sort().join(",")==="l,s,v"&&[0,1].includes(p.s)&&
      validPrivateValue("custom:0:label",p.l)&&validPrivateValue("custom:0:value",p.v);
  }
  if(slot.endsWith(":remove"))return value==="remove";
  if(slot.endsWith(":protect"))return value==="protect";
  return validPrivateValue(slot,value);
}
export function validPrivateMarker(intent){
  return object(intent)&&Object.keys(intent).sort().join(",")==="field,record,slot"&&intent.field==="private_receipt"&&
    recordKey(intent.record)&&intent.record.startsWith("__v:")&&privateOperationSlotOk(intent.slot)&&
    (!privateCreateSlots.includes(intent.slot)||uuid(intent.record.slice(4)));
}
const recordFields=id=>id.startsWith("__c:")?["title","folder","url","tag","hue"]:["title","folder","url","note","body","tool",...Object.keys(addressNames)];
// Same half-width, kana and postal-code conventions as the original
// Vault editor, applied only to the user's explicitly entered field.
export function normalizeAddressField(field,value){
  if(!addressField(field)||typeof value!=="string")throw Error("Invalid address field");
  let v=value.normalize("NFKC").trim();
  if(["addr_last_kana","addr_first_kana"].includes(field))
    v=v.replace(/[\u3041-\u3096]/g,c=>String.fromCharCode(c.charCodeAt(0)+0x60));
  if(field==="addr_postal_code"){
    v=v.replace(/^〒\s*/,"").replace(/\s+/g,"");
    if(/^\d{7}$/.test(v))v=v.slice(0,3)+"-"+v.slice(3);
  }
  return v;
}
function recordAddressValueOk(field,v){
  if(!addressField(field)||typeof v!=="string")return false;
  const n=Array.from(v).length,max=field==="addr_note"?16000:addressMultiline(field)?4000:400;
  if(n>max||v!==normalizeAddressField(field,v))return false;
  if(addressMultiline(field)?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(v):/[\u0000-\u001f\u007f-\u009f]/.test(v))return false;
  if(field==="addr_postal_code")return v===""||/^\d{3}-\d{4}$/.test(v);
  if(field==="addr_pin")return v===""||/^\d{6}$/.test(v);
  return true;
}
const recordValueOk=(field,v)=>{
  if(typeof v!=="string")return false;
  if(addressField(field))return recordAddressValueOk(field,v);
  const choices=recordChoices(field);
  if(choices)return Object.hasOwn(choices,v);
  const n=Array.from(v).length;
  if(field==="url")return v===""||safeGoalUrl(v);
  if(field==="title"||field==="folder")return v.trim()===v&&
    (field==="title"?n>0&&n<=400:n<=80)&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
  return (field==="note"?n<=16000:field==="body"&&n<=50000)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(v);
};
const newRecordKinds=["create_chat","create_vault","import_tapal"];
const tapalId=id=>typeof id==="string"&&Array.from(id).length>0&&Array.from(id).length<=180&&id===id.trim()&&!/[:\u0000-\u001f\u007f-\u009f]/.test(id);
const tapalKind=k=>["tapal_address","tapal_sender"].includes(k);
export function validTapalSource(source){
  if(!object(source)||Object.keys(source).sort().join(",")!=="at,base,id,kind"||!tapalId(source.id)||
     !tapalKind(source.kind)||!version(source.at)||!object(source.base))return false;
  const f=source.base;
  if(!Object.hasOwn(mappedKeys,f.ctry)||!recordValueOk("title",f.t)||f.t!==f.t.normalize("NFKC"))return false;
  return Object.keys(f).every(k=>k==="ctry"||k==="t"||mappedKeys[f.ctry].includes(k)&&f[k]!==""&&recordAddressValueOk("addr_"+k,f[k]));
}
export function validateTapalRefs(rows,scope,observed){
  const row=rows[0],p=row?.payload;
  if(rows.length!==1||row.owner_id!==scope.owner||row.board_id!==scope.board||row.epoch!==scope.epoch||
     row.revision!==observed.revision||!object(p)||typeof p.ready!=="boolean"||!Array.isArray(p.refs))
    throw Error("Tapal source references changed");
  if(!p.ready)return {ready:false,refs:[]};
  const ids=new Set();
  for(const x of p.refs){
    if(!object(x)||!recordKey(x.record)||!x.record.startsWith("__v:")||ids.has(x.record)||
       !object(x.ref)||!tapalId(x.ref.id)||!(x.ref.kind===null||tapalKind(x.ref.kind))||
       typeof x.trashed!=="boolean"||typeof x.compatible!=="boolean"||
       !(x.country===null||typeof x.country==="string")||
       !observed.payload.recordState.records.some(r=>r.id===x.record&&r.trashed===x.trashed))
      throw Error("Tapal source reference held for review");
    ids.add(x.record);
  }
  return p;
}
const recordFolderLifecycleKinds=["rename_record_folder","remove_record_folder"];
const recordLayoutKinds=["create_record_folder","set_record_folder_hue","swap_records",...recordFolderLifecycleKinds];
const recordFolderNameOk=v=>recordValueOk("folder",v)&&v!==""&&!v.startsWith("@")&&
  !["__proto__","constructor","prototype","__definegetter__","__definesetter__","__lookupgetter__","__lookupsetter__"].includes(v.toLowerCase());
const vaultRecordCategories=Object.freeze({link:"Links",implink:"Important links",vchat:"Chats in Vault",prompt:"Prompts",addr:"Addresses"});
const newAddressCountries=Object.freeze({"":"Choose country",JP:"Japan (日本)",IN:"India"});
const newAddressFields=country=>["JP","IN"].includes(country)?
  addressFields[country].filter(field=>country!=="JP"||field!=="addr_name"):[];
function validNewAddress(change,keys){
  if(keys!=="address,category,country,folder,id,kind,title"||!["JP","IN"].includes(change.country)||
     change.title!==change.title.normalize("NFKC")||!object(change.address))return false;
  const fields=newAddressFields(change.country);
  return Object.keys(change.address).sort().join(",")===fields.map(field=>field.slice(5)).sort().join(",")&&
    fields.every(field=>recordAddressValueOk(field,change.address[field.slice(5)]));
}
function validNewRecord(change,keys){
  if(!recordKey(change.id)||!uuid(change.id.slice(4))||!recordValueOk("title",change.title)||!recordValueOk("folder",change.folder))return false;
  if(change.kind==="create_chat")return change.id.startsWith("__c:")&&keys==="folder,id,kind,title,url"&&recordValueOk("url",change.url);
  if(!change.id.startsWith("__v:")||!Object.hasOwn(vaultRecordCategories,change.category))return false;
  if(change.category==="addr")return validNewAddress(change,keys);
  if(!recordValueOk("note",change.note))return false;
  if(change.category==="prompt")return keys==="body,category,folder,id,kind,note,title,tool"&&promptTools.includes(change.tool)&&recordValueOk("body",change.body);
  return keys==="category,folder,id,kind,note,title,url"&&recordValueOk("url",change.url);
}
const specialId=id=>typeof id==="string"&&id.trim().length>0&&Array.from(id).length<=256&&!/[\u0000-\u001f\u007f-\u009f]/.test(id);
const validDay=day=>{
  if(day==="")return true;
  if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.startsWith("0000"))return false;
  const date=new Date(day+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
};
const specialKinds=["append_timeline","append_inbox","append_inbox_batch","set_timeline_done","set_timeline_loc","edit_timeline_text","edit_inbox_text","delete_timeline","delete_inbox","set_inbox_day","set_inbox_loc","move_inbox_to_timeline"];
const timelineKind=k=>["append_timeline","set_timeline_done","set_timeline_loc","edit_timeline_text","delete_timeline"].includes(k);
const specialTextOk=v=>typeof v==="string"&&v===v.trim()&&Array.from(v).length>0&&Array.from(v).length<=4000&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(v);
const specialLocOk=v=>typeof v==="string"&&v===v.trim()&&Array.from(v).length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
const linkTitleOk=v=>typeof v==="string"&&v===v.trim()&&Array.from(v).length>0&&Array.from(v).length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
const goalLinkKinds=["add_goal_link","attach_goal_chat","set_link_off","edit_goal_link","remove_goal_link"];
const extraKinds=["create_board_extra","edit_board_extra","remove_board_link","append_routine_link","edit_routine_link","remove_routine_link","append_place_item","edit_place_item"];
const extraSections=["links","routines","places"];
const extraString=(v,n,empty=false)=>typeof v==="string"&&v===v.trim()&&(empty||v.length>0)&&Array.from(v).length<=n&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
const extraId=v=>extraString(v,256);
const extraUrl=(v,local=false)=>extraString(v,2048)&&(safeGoalUrl(v)||local&&(/^[A-Za-z]:\\/.test(v)||v.startsWith("\\\\")&&v.length>2));
const extraDays=v=>Array.isArray(v)&&v.length<=7&&new Set(v).size===v.length&&v.every(x=>Number.isInteger(x)&&x>=0&&x<=6);
const extraCoords=v=>v===null||Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&Math.abs(v[0])<=90&&Math.abs(v[1])<=180;
const extraAsk=v=>v===null||object(v)&&Object.keys(v).sort().join(",")==="d,t"&&Number.isInteger(v.d)&&v.d>=0&&v.d<=6&&typeof v.t==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v.t);
const extraFieldOk=(s,f,v)=>s==="links"?(f==="t"?extraString(v,120):f==="url"&&extraUrl(v,true)):
  s==="routines"?(f==="name"?extraString(v,80):f==="cat"?extraString(v,80,true):f==="days"?extraDays(v):f==="mode"&&["personal","office"].includes(v)):
    s==="places"&&(f==="coords"?extraCoords(v):f==="ask"&&extraAsk(v));
const extraNewOk=(s,v)=>object(v)&&uuid(v.id)&&(s==="links"?Object.keys(v).sort().join(",")==="id,t,url"&&extraFieldOk(s,"t",v.t)&&extraFieldOk(s,"url",v.url):
  s==="routines"?Object.keys(v).sort().join(",")==="cat,days,id,links,mode,name"&&
    ["cat","days","mode","name"].every(f=>extraFieldOk(s,f,v[f]))&&Array.isArray(v.links)&&v.links.length===0:
  s==="places"&&Object.keys(v).sort().join(",")==="id,items,name"&&extraString(v.name,80)&&Array.isArray(v.items)&&v.items.length===0);
export function validBoardExtraChange(c){
  if(!object(c)||!extraKinds.includes(c.kind)||!extraSections.includes(c.section)||!extraId(c.id))return false;
  const keys=Object.keys(c).sort().join(","),s=c.section,v=c.value;
  switch(c.kind){
    case "create_board_extra":return keys==="id,kind,section,value"&&extraNewOk(s,v)&&v.id===c.id;
    case "edit_board_extra":return keys==="field,id,kind,section,value"&&extraFieldOk(s,c.field,v);
    case "remove_board_link":return s==="links"&&keys==="id,kind,section";
    case "append_routine_link":case "edit_routine_link":case "remove_routine_link":{
      if(s!=="routines")return false;
      if(c.kind!=="append_routine_link"&&(!version(c.position)||c.position>99999))return false;
      if(c.kind==="remove_routine_link")return keys==="id,kind,position,section";
      return keys===(c.kind==="append_routine_link"?"id,kind,section,value":"id,kind,position,section,value")&&
        object(v)&&Object.keys(v).sort().join(",")==="label,url"&&extraString(v.label,120)&&extraUrl(v.url);
    }
    case "append_place_item":case "edit_place_item":
      return s==="places"&&keys==="id,kind,section,value"&&object(v)&&Object.keys(v).sort().join(",")==="id,t"&&
        extraId(v.id)&&(c.kind!=="append_place_item"||uuid(v.id))&&extraString(v.t,4000);
    default:return false;
  }
}
export function validateBoardExtras(rows,{owner,board,epoch},observed){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const fail=()=>{throw Error("Board definitions need review");};
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==observed?.revision||
    !object(p)||Object.keys(p).sort().join(",")!=="links,places,routines")fail();
  for(const s of extraSections){
    const a=p[s];if(a===null)continue;
    if(!Array.isArray(a)||a.some(x=>!object(x)||!extraId(x.id))||new Set(a.map(x=>x.id)).size!==a.length)fail();
    for(const x of a){
      const keys=Object.keys(x).sort().join(",");
      if(s==="links"){
        if(keys!=="id,t,url"||!extraString(x.t,4096,true)||!extraString(x.url,4096))fail();
      }else if(s==="routines"){
        if(keys!=="cat,days,id,links,mode,name"||!extraString(x.name,4096)||!extraString(x.cat,4096,true)||
          !extraDays(x.days)||!["personal","office"].includes(x.mode)||!Array.isArray(x.links)||
          x.links.some(l=>!object(l)||Object.keys(l).sort().join(",")!=="label,url"||!extraString(l.label,4096,true)||!extraString(l.url,4096)))fail();
      }else if(keys!=="ask,coords,id,items,name"||!extraString(x.name,4096)||!extraCoords(x.coords)||!extraAsk(x.ask)||
        !Array.isArray(x.items)||x.items.some(i=>!object(i)||Object.keys(i).sort().join(",")!=="id,t"||!extraId(i.id)||!extraString(i.t,4096))||
        new Set(x.items.map(i=>i.id)).size!==x.items.length)fail();
    }
  }
  return copy(p);
}
// Wishlist ownership. Only fields the original app keeps on this board are
// writable; anything it forwards to Cost stays held (see the installer).
const wishKinds=["create_wish","set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"];
const WISH_ALLOWED=Object.freeze({wf:["set_wish_shop","edit_wish_detail","set_wish_done","remove_wish"],
  cost:["set_wish_shop","edit_wish_detail"],sent:["edit_wish_detail","set_wish_done","remove_wish"],review:[]});
export function wishActionAllowed(owner,kind){return Object.prototype.hasOwnProperty.call(WISH_ALLOWED,owner)&&WISH_ALLOWED[owner].includes(kind);}
const wishNotes=v=>typeof v==="string"&&v===v.trim()&&Array.from(v).length<=4000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(v);
const wishNeed=v=>v===""||typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+"T00:00:00Z"))&&
  new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
export function validWishChange(c){
  if(!object(c)||!wishKinds.includes(c.kind)||!extraId(c.id))return false;
  const keys=Object.keys(c).sort().join(",");
  switch(c.kind){
    case "create_wish":return keys==="id,kind,shop,t"&&uuid(c.id)&&extraString(c.t,500)&&extraString(c.shop,80,true);
    case "set_wish_shop":return keys==="id,kind,shop"&&extraString(c.shop,80,true);
    case "edit_wish_detail":return keys==="id,kind,need,notes"&&wishNeed(c.need)&&wishNotes(c.notes);
    case "set_wish_done":return keys==="id,kind,on"&&typeof c.on==="boolean";
    default:return keys==="id,kind";
  }
}
export function validateWishlist(rows,{owner,board,epoch},observed){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const fail=()=>{throw Error("Wishlist needs review");};
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==observed?.revision||
    !object(p)||Object.keys(p).join(",")!=="items")fail();
  const a=p.items;if(a===null)return copy(p);
  if(!Array.isArray(a)||a.some(x=>!object(x)||!extraId(x.id))||new Set(a.map(x=>x.id)).size!==a.length)fail();
  for(const x of a){
    const keys=Object.keys(x).sort().join(",");
    if(x.owner==="review"){if(keys!=="id,owner")fail();continue;}
    if(!["wf","cost","sent"].includes(x.owner)||keys!=="done,id,need,notes,owner,shop,t"||typeof x.done!=="boolean"||
      [x.t,x.shop,x.need,x.notes].some(v=>typeof v!=="string"))fail();
  }
  return copy(p);
}
const activityKinds=["set_routine_done","set_place_check","set_place_plan","reset_place_checks","answer_place_checkin"];
export function validBoardActivityChange(c){
  if(!object(c)||!activityKinds.includes(c.kind)||!extraId(c.id)||!c.day||!validDay(c.day)||!version(c.base)||c.base>=Number.MAX_SAFE_INTEGER)return false;
  const keys=Object.keys(c).sort().join(",");
  if(c.kind==="reset_place_checks")return keys==="base,day,id,kind";
  if(typeof c.on!=="boolean")return false;
  return c.kind==="set_place_check"?keys==="base,day,id,item,kind,on"&&extraId(c.item):keys==="base,day,id,kind,on";
}
export function validateBoardActivity(rows,{owner,board,epoch},observed){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const fail=()=>{throw Error("Routine/place activity needs review");};
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==observed?.revision||
    !object(p)||Object.keys(p).sort().join(",")!=="day,places,routines"||!p.day||!validDay(p.day))fail();
  const dateOrNull=v=>v===null||typeof v==="string"&&v!==""&&validDay(v);
  const booleans=(x,fields)=>fields.every(k=>typeof x[k]==="boolean");
  for(const section of ["routines","places"]){
    const records=p[section];
    if(records===null)continue;
    if(!Array.isArray(records)||records.some(x=>!object(x)||Object.keys(x).sort().join(",")!=="id,name,revision,state"||
      !extraId(x.id)||!extraString(x.name,4096)||!version(x.revision))||
      new Set(records.map(x=>x.id)).size!==records.length)fail();
    for(const x of records){
      if(x.state===null)continue;
      const st=x.state;
      if(!object(st)||x.revision>=Number.MAX_SAFE_INTEGER)fail();
      if(section==="routines"){
        if(Object.keys(st).sort().join(",")!=="canComplete,canReopen,done,recent,scheduled,streak"||
          !booleans(st,["canComplete","canReopen","done","scheduled"])||!version(st.streak)||
          !Array.isArray(st.recent)||st.recent.length>14||st.recent.some(d=>typeof d!=="string"||!d||!validDay(d)||d>p.day)||
          new Set(st.recent).size!==st.recent.length||st.canComplete&&st.done||st.canReopen&&!st.done)fail();
      }else if(Object.keys(st).sort().join(",")!=="askedDate,canNo,canPlan,canReset,canUnplan,canYes,items,plan"||
        !booleans(st,["canNo","canPlan","canReset","canUnplan","canYes"])||!dateOrNull(st.plan)||!dateOrNull(st.askedDate)||
        !Array.isArray(st.items)||st.items.some(i=>!object(i)||Object.keys(i).sort().join(",")!=="done,id,text"||
          !extraId(i.id)||!extraString(i.text,4096)||typeof i.done!=="boolean")||
        new Set(st.items.map(i=>i.id)).size!==st.items.length||
        st.canUnplan&&st.plan!==p.day||st.canPlan&&st.plan!==null&&st.plan>=p.day||
        st.canReset!==st.items.some(i=>i.done))fail();
    }
  }
  return copy(p);
}
const scheduleKinds=["create_schedule","set_schedule_done","remove_schedule"];
const scheduleItem=id=>item(id)&&id!=="app:cost-requests"&&Array.from(id).length<=256&&id===id.trim()&&
  !/[\u0000-\u001f\u007f-\u009f]/.test(id);
export function validScheduleChange(c){
  if(!object(c)||!scheduleKinds.includes(c.kind)||!scheduleItem(c.id)||!c.day||!validDay(c.day)||
     !version(c.base)||c.base>=Number.MAX_SAFE_INTEGER)return false;
  const keys=Object.keys(c).sort().join(",");
  if(c.kind==="create_schedule")return keys==="base,day,id,kind";
  if(c.base===0)return false;
  return c.kind==="set_schedule_done"?keys==="base,day,id,kind,on"&&typeof c.on==="boolean":keys==="base,day,id,kind";
}
// Read existing Calendar state and labels only on demand. The durable
// queue retains the explicit day in each typed change; that chosen civil
// day never follows a later clock or timezone change.
export function validateSchedule(rows,{owner,board,epoch},observed,day){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const fail=()=>{throw Error("Calendar schedule needs review");};
  if(!day||!validDay(day)||!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||
     !version(observed?.revision)||observed.revision<1||row.revision!==observed.revision||
     !object(p)||Object.keys(p).sort().join(",")!=="day,projects"||p.day!==day||!Array.isArray(p.projects)||
     p.projects.some(x=>!object(x)||Object.keys(x).sort().join(",")!=="available,id,name,state"||
       !scheduleItem(x.id)||!text(x.name)||typeof x.available!=="boolean")||
     new Set(p.projects.map(x=>x.id)).size!==p.projects.length)fail();
  for(const x of p.projects){
    const st=x.state;
    if(st===null)continue;
    if(!object(st)||Object.keys(st).sort().join(",")!=="done,removed,revision"||!version(st.revision)||
       typeof st.removed!=="boolean"||typeof st.done!=="boolean"||st.revision===0&&(st.removed||st.done))fail();
  }
  return copy(p);
}
export function eligibleScheduleChange(details,change){
  if(!validScheduleChange(change)||details?.day!==change.day||!Array.isArray(details.projects))return false;
  const project=details.projects.find(x=>x.id===change.id),st=project?.state;
  if(project?.available!==true||!st||st.revision!==change.base)return false;
  if(change.kind==="create_schedule")return st.revision===0||st.removed===true;
  return st.revision>0&&!st.removed&&(change.kind==="remove_schedule"||st.done!==change.on);
}
export function validAncillaryChange(change){
  if(change?.kind==="move_flow")return validFlowChange(change);
  if(!object(change)||!text(change.id))return false;
  const keys=Object.keys(change).sort().join(",");
  if(SPHERE_KINDS.includes(change.kind))return validSphereChange(change);
  if(scheduleKinds.includes(change.kind))return validScheduleChange(change);
  if(activityKinds.includes(change.kind))return validBoardActivityChange(change);
  if(extraKinds.includes(change.kind))return validBoardExtraChange(change);
  if(wishKinds.includes(change.kind))return validWishChange(change);
  if(specialKinds.includes(change.kind)){
    if(!specialId(change.id))return false;
    switch(change.kind){
      case "append_timeline":case "append_inbox":
        return keys==="id,kind,text"&&uuid(change.id)&&typeof change.text==="string"&&change.text.trim()===change.text&&
          Array.from(change.text).length>0&&Array.from(change.text).length<=4000;
      case "append_inbox_batch":
        return keys==="id,items,kind"&&Array.isArray(change.items)&&change.items.length>=2&&change.items.length<=50&&
          change.items.every(x=>object(x)&&Object.keys(x).sort().join(",")==="id,text"&&uuid(x.id)&&specialTextOk(x.text))&&
          change.id===change.items[0].id&&new Set(change.items.map(x=>x.id)).size===change.items.length&&
          change.items.reduce((n,x)=>n+Array.from(x.text).length,0)<=32000;
      case "edit_timeline_text":case "edit_inbox_text":return keys==="id,kind,text"&&specialTextOk(change.text);
      case "delete_timeline":case "delete_inbox":return keys==="id,kind";
      case "set_timeline_loc":return keys==="id,kind,loc"&&specialLocOk(change.loc);
      case "set_timeline_done":return keys==="id,kind,on"&&typeof change.on==="boolean";
      case "set_inbox_day":return keys==="day,id,kind"&&validDay(change.day);
      case "set_inbox_loc":return keys==="id,kind,loc"&&typeof change.loc==="string"&&change.loc.trim()===change.loc&&
        Array.from(change.loc).length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(change.loc);
      case "move_inbox_to_timeline":return keys==="id,kind";
    }
  }
  if(["import_tapal","refresh_tapal"].includes(change.kind))
    return keys==="id,kind,source"&&recordKey(change.id)&&change.id.startsWith("__v:")&&
      (change.kind==="refresh_tapal"||uuid(change.id.slice(4)))&&validTapalSource(change.source);
  if(newRecordKinds.includes(change.kind))return validNewRecord(change,keys);
  if(recordFolderLifecycleKinds.includes(change.kind)){
    if(!recordFolderNameOk(change.id)||change.id!==change.id.toLowerCase()||change.id==="unsorted"||
       !version(change.active)||!version(change.trash)||change.active+change.trash>500)return false;
    return change.kind==="remove_record_folder"?keys==="active,id,kind,trash":
      keys==="active,id,kind,name,trash"&&recordFolderNameOk(change.name)&&!change.name.includes(":")&&
      !["unsorted",change.id].includes(change.name.toLowerCase());
  }
  if(change.kind==="create_record_folder")return keys==="id,kind"&&recordFolderNameOk(change.id)&&change.id.toLowerCase()!=="unsorted";
  if(change.kind==="set_record_folder_hue")return keys==="id,kind,value"&&recordFolderNameOk(change.id)&&
    change.id===change.id.toLowerCase()&&recordValueOk("hue",change.value);
  if(change.kind==="swap_records")return keys==="id,kind,peer"&&recordKey(change.id)&&recordKey(change.peer)&&
    change.id!==change.peer&&change.id.slice(0,4)===change.peer.slice(0,4);
  if(change.kind==="edit_record")return keys==="field,id,kind,value"&&recordKey(change.id)&&
    recordFields(change.id).includes(change.field)&&recordValueOk(change.field,change.value);
  if(["restore_record","trash_record"].includes(change.kind))return keys==="id,kind"&&recordKey(change.id);
  if(change.kind==="set_chat_star")return keys==="id,kind,on"&&recordKey(change.id)&&change.id.startsWith("__c:")&&typeof change.on==="boolean";
  if(change.kind==="set_lead")return keys==="id,item,kind"&&
    (change.item===null||item(change.item)&&change.item!=="app:cost-requests");
  if(change.kind==="set_group_archived")return keys==="id,kind,on"&&typeof change.on==="boolean";
  if(change.kind==="add_goal_link")return keys==="id,kind,link,name,url"&&
    typeof change.link==="string"&&change.link.startsWith("gl_")&&uuid(change.link.slice(3))&&safeGoalUrl(change.url)&&
    typeof change.name==="string"&&change.name===change.name.trim()&&change.name.length>0&&
    Array.from(change.name).length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(change.name);
  if(change.kind==="attach_goal_chat")return keys==="id,kind,link,source,sourceRevision"&&
    typeof change.link==="string"&&change.link.startsWith("gl_")&&uuid(change.link.slice(3))&&
    recordKey(change.source)&&change.source.startsWith("__c:")&&version(change.sourceRevision)&&change.sourceRevision>0;
  if(change.kind==="edit_goal_link")return keys==="id,kind,link,name,url"&&specialId(change.link)&&linkTitleOk(change.name)&&safeGoalUrl(change.url);
  if(change.kind==="remove_goal_link")return keys==="id,kind,link"&&specialId(change.link);
  if(change.kind==="set_link_off")return keys==="id,kind,link,off"&&text(change.link)&&typeof change.off==="boolean";
  if(["set_goal","set_group"].includes(change.kind))
    return Object.keys(change).sort().join(",")==="id,item,kind,on"&&item(change.item)&&
      change.item!=="app:cost-requests"&&typeof change.on==="boolean";
  if(!["rename_goal","rename_group","create_goal","create_group"].includes(change.kind)||
     Object.keys(change).sort().join(",")!=="id,kind,name")return false;
  if(change.kind==="create_goal"&&(!change.id.startsWith("go_")||!uuid(change.id.slice(3))))return false;
  if(change.kind==="create_group"&&(!change.id.startsWith("g_")||!uuid(change.id.slice(2))))return false;
  return typeof change.name==="string"&&change.name===change.name.trim()&&
    change.name.length>0&&Array.from(change.name).length<=80&&!/[\u0000-\u001f\u007f-\u009f]/.test(change.name);
}
export function validRecordState(state){
  return object(state)&&Object.keys(state).sort().join(",")==="held,records"&&version(state.held)&&
    Array.isArray(state.records)&&state.records.every(r=>object(r)&&
      Object.keys(r).sort().join(",")==="id,revision,starred,trashed"&&recordKey(r.id)&&
      version(r.revision)&&r.revision>0&&typeof r.trashed==="boolean"&&
      (r.id.startsWith("__v:")?r.starred===null:typeof r.starred==="boolean"))&&
    new Set(state.records.map(r=>r.id)).size===state.records.length;
}
// Labels are an ephemeral display result, NOT a durable snapshot or queue
// payload. Require the exact record set and board revision before rendering.
export function validateRecordLabels(rows,{owner,board,epoch},ancillary){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||
     !ancillary||row.revision!==ancillary.revision||!validRecordState(ancillary.payload.recordState)||
     !Array.isArray(row.payload)||row.payload.some(x=>!object(x)||Object.keys(x).sort().join(",")!=="id,label"||
       !recordKey(x.id)||!text(x.label)||Array.from(x.label).length>120)||
     new Set(row.payload.map(x=>x.id)).size!==row.payload.length||
     canonical(row.payload.map(x=>x.id).sort())!==canonical(ancillary.payload.recordState.records.map(x=>x.id).sort()))
    throw Error("Record labels could not be verified");
  return new Map(row.payload.map(x=>[x.id,x.label]));
}
// Only an explicitly selected active record is revealed; no old values
// are inserted into the new persistent outbox or ancillary projection.
export function validateRecordEditor(rows,{owner,board,epoch},ancillary,id){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  const record=ancillary?.payload?.recordState?.records.find(x=>x.id===id);
  const p=row?.payload;
  if(!recordKey(id)||!record||record.trashed||record.revision>=Number.MAX_SAFE_INTEGER||
     !object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==ancillary.revision||
     !object(p)||p.id!==id||p.revision!==record.revision||!object(p.fields))
    throw Error("Record editor could not be verified");
  const address=Object.hasOwn(p,"addressShape");
  if(Object.keys(p).sort().join(",")!==(address?"addressShape,fields,id,revision":"fields,id,revision")||
     address&&(!id.startsWith("__v:")||typeof p.addressShape!=="string"||!Object.hasOwn(addressFields,p.addressShape)))
    throw Error("Record editor could not be verified");
  const fields=address?["title","folder",...addressFields[p.addressShape]]:recordFields(id).filter(k=>!addressField(k));
  if(!Object.keys(p.fields).every(k=>fields.includes(k)&&typeof p.fields[k]==="string"&&
     (!recordChoices(k)||recordValueOk(k,p.fields[k]))))
    throw Error("Record editor could not be verified");
  return copy(p);
}
// The layout is deliberately requested on demand; folder names and
// labels never expand the durable ancillary snapshot.
export function validatePrivateFields(rows,{owner,board,epoch},ancillary,id){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const record=ancillary?.payload?.recordState?.records.find(r=>r.id===id);
  if(!recordKey(id)||!id.startsWith("__v:")||!record||record.trashed||record.revision>=Number.MAX_SAFE_INTEGER||
    !object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==ancillary.revision||
    !object(p)||Object.keys(p).sort().join(",")!=="custom,id,revision,slots"||p.id!==id||p.revision!==record.revision||
    !Array.isArray(p.slots)||p.slots.length>218||new Set(p.slots.map(x=>x?.slot)).size!==p.slots.length||
    p.slots.some(x=>!object(x)||Object.keys(x).sort().join(",")!=="filled,label,slot"||!privateSlotOk(x.slot)||
      typeof x.filled!=="boolean"||(x.slot.startsWith("custom:")?
      typeof x.label!=="string"||Array.from(x.label).length>120:x.label!==null)))
    throw Error("Private field references could not be verified");
  const c=p.custom;
  if(!object(c)||Object.keys(c).sort().join(",")!=="add,protect,remove"||typeof c.add!=="boolean"||
    !["remove","protect"].every(k=>Array.isArray(c[k])&&new Set(c[k]).size===c[k].length&&
      c[k].every(i=>Number.isInteger(i)&&i>=0&&i<100&&p.slots.some(x=>x.slot==="custom:"+i+":label")&&
        p.slots.some(x=>x.slot==="custom:"+i+":value")))||
    c.protect.some(i=>!c.remove.includes(i)))
    throw Error("Private field references could not be verified");
  return copy(p);
}
export function validateRecordLayout(rows,{owner,board,epoch},ancillary){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const state=ancillary?.payload?.recordState,ready=ancillary?.payload?.recordCreate;
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==ancillary?.revision||
     !validRecordState(state)||!object(ready)||!object(p)||Object.keys(p).sort().join(",")!=="chat,folders,vault")
    throw Error("Record layout could not be verified");
  for(const [kind,prefix] of [["chat","__c:"],["vault","__v:"]]){
    const ids=p[kind],expected=state.records.filter(r=>!r.trashed&&r.id.startsWith(prefix)).map(r=>r.id).sort();
    if(ready[kind]===false?ids!==null:ready[kind]!==true||!Array.isArray(ids)||
       ids.some(id=>!recordKey(id)||!id.startsWith(prefix))||canonical(ids.slice().sort())!==canonical(expected))
      throw Error("Record layout could not be verified");
  }
  if(p.folders!==null&&(!ready.chat||!ready.vault||!Array.isArray(p.folders)||
    p.folders.some(x=>!object(x)||Object.keys(x).sort().join(",")!=="active,custom,hue,id,managed,name,trash"||
      !recordFolderNameOk(x.id)||!recordFolderNameOk(x.name)||x.id!==x.name.toLowerCase()||
      typeof x.custom!=="boolean"||!recordValueOk("hue",x.hue)||typeof x.managed!=="boolean"||
      !version(x.active)||!version(x.trash)||x.active>state.records.length||x.trash>state.records.length||
      x.managed&&(x.id==="unsorted"||x.active+x.trash>500))||
    new Set(p.folders.map(x=>x.id)).size!==p.folders.length||!p.folders.some(x=>x.id==="unsorted")||
    p.folders.reduce((n,x)=>n+x.active,0)!==state.records.filter(x=>!x.trashed).length||
    p.folders.reduce((n,x)=>n+x.trash,0)!==state.records.filter(x=>x.trashed).length))
    throw Error("Record layout could not be verified");
  return copy(p);
}
export function validSpecialState(p){
  return object(p)&&Object.keys(p).sort().join(",")==="inbox,timeline"&&
    ["timeline","inbox"].every(k=>{
      const v=p[k];
      return v===null||object(v)&&Object.keys(v).sort().join(",")==="items,revision"&&
        version(v.revision)&&Array.isArray(v.items)&&(v.revision>0||v.items.length===0)&&v.items.every(x=>object(x)&&
          specialId(x.id)&&Object.keys(x).sort().join(",")===(k==="timeline"?"done,id":"id")&&
          (k==="inbox"||typeof x.done==="boolean"))&&new Set(v.items.map(x=>x.id)).size===v.items.length;
    });
}
// Existing note text, dates and places are kept in memory, not inserted
// into the durable projection. Explicitly typed new edits use the queue.
export function validateSpecialDetails(rows,{owner,board,epoch},ancillary){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  const state=ancillary?.payload?.specialState;
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||
     row.revision!==ancillary?.revision||!validSpecialState(state)||!object(row.payload)||
     Object.keys(row.payload).sort().join(",")!=="inbox,timeline")
    throw Error("Timeline/Inbox details could not be verified");
  for(const k of ["timeline","inbox"]){
    const v=row.payload[k],expected=state[k];
    if(expected===null){if(v!==null)throw Error("Timeline/Inbox details could not be verified");continue;}
    if(!Array.isArray(v)||v.length!==expected.items.length||v.some((x,i)=>!object(x)||
      x.id!==expected.items[i].id||typeof x.text!=="string"||typeof x.loc!=="string"||
      (k==="timeline"?Object.keys(x).sort().join(",")!=="done,id,loc,text,ts"||typeof x.ts!=="string"||x.done!==expected.items[i].done:
        Object.keys(x).sort().join(",")!=="day,id,loc,text"||typeof x.day!=="string")))
      throw Error("Timeline/Inbox details could not be verified");
  }
  return copy(row.payload);
}
const ancillaryProjectionKeys="archiveReady,assignments,goalDetails,goals,groups,leads,liveGroups,recordCreate,recordState,restoreReady,specialState";
// Compare only a fresh, scope-validated projection to retained evidence.
// Earlier candidates omitted fields and represented an absent reserved row
// as null. Only that null-to-empty refinement can change an existing field
// without a board write; the persisted snapshot and intents stay unchanged.
export function compatibleAncillaryProjection(previous,next){
  if(!object(previous)||!object(next)||Object.keys(next).sort().join(",")!==ancillaryProjectionKeys)return false;
  const keys=Object.keys(previous).sort().join(",");
  if(![ancillaryProjectionKeys,"goals,groups","assignments,goals,groups,liveGroups",
    "archiveReady,assignments,goalDetails,goals,groups,leads,liveGroups,restoreReady",
    "archiveReady,assignments,goalDetails,goals,groups,leads,liveGroups,recordState,restoreReady",
    "archiveReady,assignments,goalDetails,goals,groups,leads,liveGroups,recordState,restoreReady,specialState"].includes(keys)||
    !validSpecialState(next.specialState))return false;
  return Object.keys(previous).every(k=>k!=="specialState"?canonical(previous[k])===canonical(next[k]):
    validSpecialState(previous.specialState)&&["timeline","inbox"].every(section=>{
      const before=previous.specialState[section],after=next.specialState[section];
      return canonical(before)===canonical(after)||before===null&&after!==null&&after.revision===0&&after.items.length===0;
    }));
}
export function validateAncillaryRows(rows,{owner,board,epoch}){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  const list=items=>Array.isArray(items)&&items.every(x=>object(x)&&Object.keys(x).sort().join(",")==="id,name"&&text(x.id)&&text(x.name))&&
    new Set(items.map(x=>x.id)).size===items.length;
  const ids=values=>Array.isArray(values)&&values.every(text)&&new Set(values).size===values.length;
  const links=values=>Array.isArray(values)&&values.every(l=>object(l)&&Object.keys(l).sort().join(",")==="id,kind,linked,off,title,url"&&
    text(l.id)&&text(l.title)&&safeGoalUrl(l.url)&&["web","chat","code"].includes(l.kind)&&typeof l.off==="boolean"&&typeof l.linked==="boolean")&&
    new Set(values.map(l=>l.id)).size===values.length;
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||
     !version(row.revision)||row.revision<1||!object(row.payload)||
     Object.keys(row.payload).sort().join(",")!==ancillaryProjectionKeys||
     !object(row.payload.recordCreate)||Object.keys(row.payload.recordCreate).sort().join(",")!=="chat,vault"||
     typeof row.payload.recordCreate.chat!=="boolean"||typeof row.payload.recordCreate.vault!=="boolean"||
     !validRecordState(row.payload.recordState)||!validSpecialState(row.payload.specialState)||
     !(row.payload.goals===null||list(row.payload.goals))||!list(row.payload.groups)||
     !ids(row.payload.liveGroups)||row.payload.liveGroups.some(id=>!row.payload.groups.some(g=>g.id===id))||
     !ids(row.payload.archiveReady)||row.payload.archiveReady.some(id=>!row.payload.liveGroups.includes(id))||
     !ids(row.payload.restoreReady)||row.payload.restoreReady.some(id=>row.payload.liveGroups.includes(id)||!row.payload.groups.some(g=>g.id===id))||
     !(row.payload.leads===null||object(row.payload.leads)&&Object.entries(row.payload.leads).every(([k,v])=>text(k)&&text(v)))||
     !Array.isArray(row.payload.goalDetails)||row.payload.goalDetails.some(g=>!object(g)||Object.keys(g).sort().join(",")!=="id,links"||!text(g.id)||!(g.links===null||links(g.links)))||
     canonical(row.payload.goalDetails.map(g=>g.id))!==canonical((row.payload.goals||[]).map(g=>g.id))||
     !Array.isArray(row.payload.assignments)||row.payload.assignments.some(a=>!object(a)||
       Object.keys(a).sort().join(",")!=="goals,groups,item,leadGoals"||!item(a.item)||a.item==="app:cost-requests"||
       !(a.goals===null||ids(a.goals))||!ids(a.groups)||!(a.leadGoals===null||ids(a.leadGoals)))||
     new Set(row.payload.assignments.map(a=>a.item)).size!==row.payload.assignments.length)
    throw Error("Ancillary projection needs review");
  return {item:ANCILLARY,revision:row.revision,payload:copy(row.payload)};
}
export function eligibleAncillaryChange(row,change){
  if(!validAncillaryChange(change)||!row||row.revision>=Number.MAX_SAFE_INTEGER)return false;
  const p=row.payload;
  // Definition details are deliberately not durable. The typed writer
  // rechecks exact section/identity/field under the original revision.
  if(change.kind==="move_flow"||activityKinds.includes(change.kind)||extraKinds.includes(change.kind)||wishKinds.includes(change.kind)||scheduleKinds.includes(change.kind)||SPHERE_KINDS.includes(change.kind))return object(p);
  if(specialKinds.includes(change.kind)){
    const list=p?.specialState?.[timelineKind(change.kind)?"timeline":"inbox"];
    if(!list||list.revision>=Number.MAX_SAFE_INTEGER)return false;
    const row=list.items.find(x=>x.id===change.id);
    if(change.kind==="append_inbox_batch")return change.items.every(x=>!list.items.some(i=>i.id===x.id));
    if(change.kind.startsWith("append_"))return !row;
    if(!row)return false;
    if(change.kind==="set_timeline_done")return row.done!==change.on;
    if(change.kind==="move_inbox_to_timeline")return !!p.specialState.timeline&&p.specialState.timeline.revision<Number.MAX_SAFE_INTEGER;
    // The server compares the actual existing day/place, not cached details.
    return true;
  }
  if(change.kind==="swap_records"){
    const state=p?.recordState;
    return p?.recordCreate?.[change.id.startsWith("__c:")?"chat":"vault"]===true&&validRecordState(state)&&
      [change.id,change.peer].every(id=>state.records.some(r=>r.id===id&&!r.trashed));
  }
  if(recordFolderLifecycleKinds.includes(change.kind))
    return p?.recordCreate?.chat===true&&p.recordCreate.vault===true&&validRecordState(p.recordState)&&
      change.active<=p.recordState.records.filter(r=>!r.trashed).length&&
      change.trash<=p.recordState.records.filter(r=>r.trashed).length;
  if(["create_record_folder","set_record_folder_hue"].includes(change.kind))
    return p?.recordCreate?.chat===true&&p.recordCreate.vault===true;
  if(newRecordKinds.includes(change.kind)){
    return p?.recordCreate?.[change.kind==="create_chat"?"chat":"vault"]===true&&
      validRecordState(p.recordState)&&!p.recordState.records.some(r=>r.id===change.id);
  }
  if(change.kind==="refresh_tapal")return p?.recordCreate?.vault===true&&validRecordState(p.recordState)&&
    p.recordState.records.some(r=>r.id===change.id&&!r.trashed&&r.revision<Number.MAX_SAFE_INTEGER);
  if(["restore_record","trash_record","set_chat_star","edit_record"].includes(change.kind)){
    const record=p?.recordState?.records.find(x=>x.id===change.id);
    return !!record&&record.revision<Number.MAX_SAFE_INTEGER&&
      (change.kind==="restore_record"?record.trashed:!record.trashed&&
        (change.kind==="trash_record"||change.kind==="edit_record"||record.starred!==change.on));
  }
  if(change.kind==="set_group_archived")
    return (change.on?p?.archiveReady:p?.restoreReady)?.includes(change.id)===true;
  if(change.kind==="set_lead"){
    if(!Array.isArray(p?.goals)||!p.goals.some(g=>g.id===change.id)||!object(p.leads))return false;
    const previous=Object.hasOwn(p.leads,change.id)?p.leads[change.id]:null;
    if(previous===change.item)return false;
    return change.item===null||p.assignments.some(a=>a.item===change.item&&Array.isArray(a.goals)&&a.goals.includes(change.id));
  }
  if(goalLinkKinds.includes(change.kind)){
    const list=p?.goalDetails?.find(g=>g.id===change.id)?.links;
    if(!Array.isArray(list))return false;
    if(change.kind==="add_goal_link")return !list.some(l=>l.id===change.link||l.url===change.url);
    if(change.kind==="attach_goal_chat"){
      // Source contents and duplicate source/URL checks remain server-side.
      // Durable intent contains only the selected identity and its revision.
      return p?.recordCreate?.chat===true&&validRecordState(p.recordState)&&!list.some(l=>l.id===change.link)&&
        p.recordState.records.some(r=>r.id===change.source&&!r.trashed&&r.revision===change.sourceRevision);
    }
    const link=list.find(l=>l.id===change.link);
    if(!link)return false;
    if(change.kind==="remove_goal_link")return true;
    if(change.kind==="edit_goal_link")return link.kind==="web"&&!link.linked&&
      (link.title!==change.name||link.url!==change.url)&&!list.some(l=>l.id!==change.link&&l.url===change.url);
    return link.off!==change.off;
  }
  const goal=change.kind.endsWith("_goal");
  const list=goal?p?.goals:p?.groups;
  if(!Array.isArray(list))return false;
  if(change.kind.startsWith("set_")){
    const a=p.assignments?.find(x=>x.item===change.item);
    if(!a||!list.some(x=>x.id===change.id))return false;
    const values=goal?a.goals:a.groups;
    if(!Array.isArray(values)||values.includes(change.id)===change.on)return false;
    if(goal)return change.on||Array.isArray(a.leadGoals)&&!a.leadGoals.includes(change.id);
    if(!p.liveGroups.includes(change.id))return false;
    const remaining=values.filter(id=>id!==change.id);
    return change.on||!remaining.length||remaining.some(id=>p.liveGroups.includes(id));
  }
  if(list.some(x=>x.id!==change.id&&x.name.toLowerCase()===change.name.toLowerCase()))return false;
  if(change.kind.startsWith("create_"))return !list.some(x=>x.id===change.id);
  return list.some(x=>x.id===change.id&&x.name!==change.name);
}
export function createMixedCompletionView({client,owner,board,epoch,token,current,host,engine,online=()=>navigator.onLine}){
  if(!uuid(owner)||!uuid(epoch)||!text(board)||!text(token)||!host||!engine||typeof current!=="function")
    throw Error("Verified mixed-board scope required");
  const openedAt=new Date();
  let calendarDay=[String(openedAt.getFullYear()).padStart(4,"0"),String(openedAt.getMonth()+1).padStart(2,"0"),String(openedAt.getDate()).padStart(2,"0")].join("-");
  let disposed=false,busy=false,error="",rows=[],ancillary=null,recordLabels=null,recordEditor=null,recordLayout=null,privateEditor=null,specialDetails=null,boardExtras=null,wishlist=null,boardActivity=null,calendarSchedule=null,sphereDetails=null,flowDetails=null,goalChatPicker=null,operations=[],handoffState={clear:false};
  const inScope=()=>!disposed&&current();
  const guard=()=>{if(!inScope()||!online())throw Error("Connect with the verified mixed-board account");};
  const scope={client,owner,board,epoch,token,current:inScope};
  const handoff=openLegacyHandoff({owner,board,epoch,current:inScope});
  const queue=openTaskOutbox(owner,board,async()=>{throw Error("Mixed view cannot send untyped work");},epoch,{single:true});
  async function admitMixed(){
    guard();
    const access=await resolveBoardAccess(scope,online);
    guard();
    if(access.mode!=="mixed"||access.epoch!==epoch)throw Error("Mixed-board admission changed; reopen the board");
  }
  async function projection(){
    await admitMixed();
    const observed=validateMixedRows(await scopedRead(scope,"read_mixed",{p_board:board}),scope);
    guard();return observed;
  }
  async function pullAncillary(){
    await admitMixed();
    const observed=validateAncillaryRows(await scopedRead(scope,"read_ancillary",{p_board:board}),scope);
    const old=(await queue.inspect()).snapshots.find(s=>s.item===ANCILLARY);
    guard();
    if(old&&(old.revision>observed.revision||old.revision===observed.revision&&
       !compatibleAncillaryProjection(old.payload,observed.payload)))
      throw Error("Ancillary observation differs; retained work kept");
    await queue.observe(ANCILLARY,observed.revision,observed.payload);guard();
    if(recordLabels&&recordLabels.revision!==observed.revision)recordLabels=null;
    if(recordEditor&&recordEditor.revision!==observed.revision)recordEditor=null;
    if(recordLayout&&recordLayout.revision!==observed.revision)recordLayout=null;
    if(privateEditor&&privateEditor.revision!==observed.revision)privateEditor=null;
    if(specialDetails&&specialDetails.revision!==observed.revision)specialDetails=null;
    if(boardExtras&&boardExtras.revision!==observed.revision)boardExtras=null;wishlist=null;
    if(wishlist&&wishlist.revision!==observed.revision)wishlist=null;
    if(boardActivity&&boardActivity.revision!==observed.revision)boardActivity=null;
    if(calendarSchedule&&calendarSchedule.revision!==observed.revision)calendarSchedule=null;
    if(sphereDetails&&sphereDetails.revision!==observed.revision)sphereDetails=null;
    if(goalChatPicker&&goalChatPicker.revision!==observed.revision)goalChatPicker=null;
    ancillary=observed;return observed;
  }
  const isAncillaryOp=o=>object(o)&&!o.batch&&o.item===ANCILLARY&&uuid(o.id)&&
    version(o.base)&&o.base>0&&o.base<Number.MAX_SAFE_INTEGER&&["pending","review"].includes(o.status)&&
    object(o.intent)&&Object.keys(o.intent).sort().join(",")==="change,field"&&
    o.intent.field==="ancillary"&&validAncillaryChange(o.intent.change);
  const ancillaryQueue=openTaskOutbox(owner,board,async op=>{
    guard();
    if(!isAncillaryOp(op)||op.owner!==owner||op.board!==board||op.epoch!==epoch||op.status!=="pending")
      throw Error("Retained ancillary operation needs review");
    const latest=await pullAncillary();
    if(latest.revision<op.base||latest.revision===op.base&&!eligibleAncillaryChange(latest,op.intent.change))
      throw Error("Ancillary change is no longer eligible");
    handoff.assertClear();
    guard();
    const response=await scopedRead(scope,"change_ancillary",{p_board:board,p_epoch:epoch,
      p_operation:op.id,p_base:op.base,p_change:op.intent.change});
    guard();
    const result=response.length===1?response[0]:null;
    if(!object(result))throw Error("Ancillary receipt not confirmed");
    if(["applied","replayed"].includes(result.status)){
      if(result.version!==op.base+1)throw Error("Ancillary commit not confirmed");
      const confirmed=await pullAncillary();
      if(confirmed.revision<result.version||
         newRecordKinds.includes(op.intent.change.kind)&&!confirmed.payload.recordState.records.some(r=>r.id===op.intent.change.id))
        throw Error("Ancillary commit not confirmed");
    }else if(!(["conflict","blocked","id-reused"].includes(result.status)&&version(result.version))&&
             !(result.status==="refused"&&result.version===null))throw Error("Unknown ancillary receipt");
    guard();return result;
  },epoch,{single:true});
  const isPrivateOp=o=>object(o)&&!o.batch&&o.item===ANCILLARY&&uuid(o.id)&&version(o.base)&&o.base>0&&
    o.base<Number.MAX_SAFE_INTEGER&&["pending","review"].includes(o.status)&&validPrivateMarker(o.intent);
  const privateQueue=openTaskOutbox(owner,board,async op=>{
    guard();
    if(!isPrivateOp(op)||op.owner!==owner||op.board!==board||op.epoch!==epoch||op.status!=="pending")
      throw Error("Private operation needs review");
    await admitMixed();handoff.assertClear();guard();
    // Only a value-free resolution is ever dispatched from this queue.
    const result=(await scopedRead(scope,"private_record",{p_board:board,p_epoch:epoch,p_operation:op.id,
      p_base:op.base,p_record:op.intent.record,p_slot:op.intent.slot,p_value:null}))[0];
    guard();
    if(!object(result))throw Error("Private operation receipt unavailable");
    if(result.status==="replayed"){
      if(result.version!==op.base+1)throw Error("Private operation not confirmed");
      const confirmed=await pullAncillary();
      if(confirmed.revision<result.version||privateCreateSlots.includes(op.intent.slot)&&
        !confirmed.payload.recordState.records.some(r=>r.id===op.intent.record))
        throw Error("Private operation not confirmed");
    }else if(result.status!=="blocked"||!version(result.version))throw Error("Private operation receipt requires review");
    return result;
  },epoch,{single:true});
  const privateSendKey="wf_revision_outbox_v2:"+JSON.stringify([owner,board,epoch])+":send";
  const isChecklistOp=o=>object(o)&&!o.batch&&uuid(o.id)&&item(o.item)&&o.item!=="app:cost-requests"&&
    version(o.base)&&o.base>0&&o.base<Number.MAX_SAFE_INTEGER&&["pending","review"].includes(o.status)&&
    validMixedIntent(o.intent);
  const limited={rpc(name,args){return {async setHeader(header,value){
    guard();
    if(header!=="Authorization"||value!=="Bearer "+token||args.p_board!==board||
       !["read_entry","complete","edit_task","edit_advanced"].includes(name))throw Error("Unsupported mixed-board request");
    const latest=await projection(),target=latest.find(r=>r.item===args.p_item);
    guard();
    if(!target)throw Error("Checklist is no longer mapped");
    if(name!=="read_entry"){
      const intent=name==="complete"?{field:"done",sub:args.p_sub,value:args.p_done}:
        {field:name==="edit_advanced"?"advanced":"edit",sub:args.p_sub,value:args.p_change};
      if(args.p_epoch!==epoch||!mixedDispatchEligible(target,args.p_base,intent,engine))
        throw Error("Mixed checklist is not eligible");
      handoff.assertClear();
    }
    const reply=await client.rpc(name,args).setHeader(header,value);
    guard();return reply;
  }};}};
  const tasks=openRevisionCompletion({...scope,client:limited,combined:true,allowEdits:true,allowAdvanced:true,engine});
  function ready(){return inScope()&&online()&&!busy&&!error&&handoffState.clear&&!operations.length;}
  async function refreshRows(){
    const observed=await projection(),q=await queue.inspect();
    guard();
    if(!Array.isArray(q.snapshots)||!Array.isArray(q.operations))throw Error("Retained queue needs review");
    for(const row of observed){
      const old=q.snapshots.find(s=>s.item===row.item);
      if(old&&(old.revision>row.revision||old.revision===row.revision&&canonical(old.payload)!==canonical(row.payload)))
        throw Error("Mixed checklist observation differs; retained work kept");
      await queue.observe(row.item,row.revision,row.payload);guard();
    }
    await pullAncillary();
    rows=observed;operations=(await queue.inspect()).operations;guard();
  }
  async function run(action){
    if(!inScope()||busy)return false;
    busy=true;error="";recordLabels=null;recordEditor=null;recordLayout=null;privateEditor=null;specialDetails=null;boardExtras=null;wishlist=null;boardActivity=null;calendarSchedule=null;sphereDetails=null;flowDetails=null;goalChatPicker=null;paint();
    try{
      guard();handoffState=await handoff.capture();guard();
      await refreshRows();
      if(action){await action();guard();operations=(await queue.inspect()).operations;}
      if(handoffState.clear&&operations.length){
        const op=operations[0];
        if(operations.length!==1||!(isPrivateOp(op)||isAncillaryOp(op)||isChecklistOp(op)&&rows.some(r=>r.item===op.item)))
          throw Error("Retained operation needs a compatible recovery view");
        if(op.status==="pending"){
          if(isPrivateOp(op))await privateQueue.flush(isPrivateOp);
          else if(isAncillaryOp(op))await ancillaryQueue.flush(isAncillaryOp);
          else await tasks.sync(op.item);
          guard();await refreshRows();
        }
      }
      return true;
    }catch(e){error=String(e?.message||e);try{if(inScope())operations=(await queue.inspect()).operations;}catch{}return false;}
    finally{busy=false;if(inScope())paint();}
  }
  function add(tag,label,id){
    const el=document.createElement(tag);el.textContent=label||"";
    if(id)el.id=id;if(tag==="button")el.type="button";host.append(el);return el;
  }
  host.replaceChildren();
  add("b","Mixed board · checklist editing");
  const status=add("output","Verifying mixed-board access…","revision-mount-status");status.setAttribute("aria-live","polite");
  add("p","Checklist and goal/group management. Links, memberships and original records are retained.");
  const sync=add("button","Sync checklists"),review=add("button","Review retained legacy evidence"),
    keep=add("button","Keep saved task");
  const evidence=add("details","","revision-handoff-evidence");
  const summary=document.createElement("summary");summary.textContent="Original retained evidence";
  const raw=document.createElement("textarea");raw.readOnly=true;raw.rows=6;raw.setAttribute("aria-label","Original legacy evidence");
  evidence.append(summary,raw);
  const list=add("div","","mixed-completion-projects");
  const metadata=add("div","","mixed-ancillary");
  const recordsPanel=add("div","","mixed-records");
  const specialPanel=add("div","","mixed-special");
  const extraPanel=add("div","","mixed-board-extras");
  const wishPanel=add("div","","mixed-wishlist");
  const activityPanel=add("div","","mixed-board-activity");
  const calendarPanel=add("div","","mixed-calendar");
  const spherePanel=add("div","","mixed-sphere");
  const flowPanel=add("div","","mixed-flow");
  function paintFlow(){
    flowPanel.replaceChildren();
    taskControl(flowPanel,"Load Special Flow",ready(),()=>run(async()=>{
      await admitMixed();
      const result=await scopedRead(scope,"read_flow",{p_board:board});
      guard();
      const row=result?.[0];
      if(result?.length!==1||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||row.revision!==ancillary.revision)
        throw Error("Special Flow changed. Refresh the board.");
      flowDetails=row;
    }));
    if(!flowDetails||flowDetails.revision!==ancillary.revision)return;
    const p=flowDetails.payload, observed=ancillary, loaded=flowDetails;
    const message=document.createElement("p");message.setAttribute("role","status");
    flowPanel.append(message);
    if(!p){message.textContent="Special Flow order needs review.";return;}
    const projects=p.projects.slice().sort((a,b)=>a.ord!=null&&b.ord!=null?a.ord-b.ord:
      a.ord!=null?-1:b.ord!=null?1:a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    const tasks=projects.flatMap(project=>project.tasks);
    const visible=tasks.map(t=>t.id),labels=new Map(tasks.map(t=>[t.id,t.label]));
    const details={ready:true,base:p.base,saved:p.saved,visible,rows:p.projects.map(({id,base})=>({id,base}))};
    const order=[...p.saved.filter(id=>labels.has(id)),...visible.filter(id=>!p.saved.includes(id))];
    if(order.length<2){message.textContent="At least two available tasks are needed to reorder Special Flow.";return;}
    const selectors=["Move task","Before task"].map(label=>{
      const select=document.createElement("select");select.setAttribute("aria-label",label);
      for(const id of order){const option=document.createElement("option");option.value=id;option.textContent=labels.get(id);select.append(option);}
      flowPanel.append(select);return select;
    });
    taskControl(flowPanel,"Move before",ready(),()=>{
      if(flowDetails!==loaded||ancillary!==observed)return;
      const change=makeFlowChange(details,selectors[0].value,selectors[1].value);
      if(change)retainNewRecord(observed,change,message);
      else message.textContent="Choose a move that changes the sequence.";
    });
  }
  function revealSphere(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Sphere controls held");
      await admitMixed();
      const result=await scopedRead(scope,"read_sphere",{p_board:board});guard();
      sphereDetails={revision:ancillary.revision,details:validateSphere(result,scope,ancillary)};
    });
  }
  function paintSphere(){
    spherePanel.replaceChildren();
    const heading=document.createElement("strong");heading.textContent="Sphere and the Five";spherePanel.append(heading);
    taskControl(spherePanel,"Load Sphere controls",ready(),revealSphere);
    if(!sphereDetails||sphereDetails.revision!==ancillary.revision)return;
    const loaded=sphereDetails,observed=ancillary,details=loaded.details;
    if(!details.ready){
      const held=document.createElement("p");held.textContent="Sphere order needs review. Existing targets and project records are retained.";spherePanel.append(held);return;
    }
    const summary=document.createElement("p");summary.textContent=details.targetOrder.length+" of 5 target slots filled";spherePanel.append(summary);
    for(const project of details.projects){
      const section=document.createElement("section"),label=document.createElement("p"),message=document.createElement("p");
      const at=details.targetOrder.indexOf(project.id),state=project.state,inside=at>=0||state?.sph;
      label.textContent=project.name+" · "+(project.core?"Core":!project.available?"Unavailable":at>=0?"Target "+(at+1)+(state.targetDone?" · completed":""):inside?"In orbit":"On the table");
      section.append(label);message.setAttribute("role","status");section.append(message);spherePanel.append(section);
      if(!project.available||!state||project.core)continue;
      const command=(kind,fields={})=>makeSphereChange(details,kind,project.id,fields);
      function retain(change,confirmation){
        if(!ready()||sphereDetails!==loaded||ancillary.revision!==observed.revision||!change||!eligibleSphereChange(details,change))return;
        if(confirmation&&!confirm(confirmation))return;
        if(!ready()||sphereDetails!==loaded||ancillary.revision!==observed.revision)return;
        retainNewRecord(observed,change,message);
      }
      function action(name,kind,fields={},confirmation){
        const change=command(kind,fields);taskControl(section,name,ready()&&!!change,()=>retain(change,confirmation));
      }
      if(!inside)action("Add to Sphere: "+project.name,"sphere_add");
      if(!inside||at>=0)action("Move to orbit: "+project.name,"sphere_orbit");
      if(inside)action("Return to table: "+project.name,"sphere_remove",{},"Return this project to the table? Its checklist, notes and saved details will be preserved.");
      action((state.nom?"Remove nomination: ":"Nominate for the Five: ")+project.name,"set_sphere_nomination",{on:!state.nom});
      if(at>=0)action((state.targetDone?"Reopen target: ":"Complete target: ")+project.name,"set_target_done",{on:!state.targetDone});
      const slotLabel=document.createElement("label"),slot=document.createElement("select");
      slotLabel.textContent="Target slot ";slot.setAttribute("aria-label","Target slot: "+project.name);slot.disabled=!ready();
      for(let i=0;i<5;i++){const option=document.createElement("option");option.value=String(i);option.textContent=String(i+1);slot.append(option);}
      slot.value=String(at>=0?at:Math.min(details.targetOrder.length,4));slotLabel.append(slot);section.append(slotLabel);
      const placeChange=()=>command("sphere_place",{at:Number(slot.value)});
      const place=taskControl(section,"Place in the Five: "+project.name,ready()&&!!placeChange(),()=>retain(placeChange()));
      slot.onchange=()=>{place.disabled=!ready()||!placeChange();};
      if(project.id.startsWith("app:")){
        const rankLabel=document.createElement("label"),rank=document.createElement("input");rank.type="number";rank.min="1";rank.max="1000000";rank.step="1";
        rankLabel.textContent="App rank ";rank.setAttribute("aria-label","App rank: "+project.name);rank.disabled=!ready();
        rank.value=String(state.rank!==null&&Number.isInteger(state.rank)&&state.rank>0?state.rank:6);rankLabel.append(rank);section.append(rankLabel);
        const rankChange=()=>command("set_app_rank",{rank:Number(rank.value)});
        const save=taskControl(section,"Set app rank: "+project.name,ready()&&!!rankChange(),()=>retain(rankChange()));
        rank.oninput=()=>{save.disabled=!ready()||!rankChange();};
      }
    }
  }
  function revealSchedule(){
    if(!ready()||!calendarDay||!validDay(calendarDay))return;
    const requestedDay=calendarDay;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Calendar schedule held");
      await admitMixed();
      const result=await scopedRead(scope,"read_schedule",{p_board:board,p_day:requestedDay});
      guard();
      if(calendarDay!==requestedDay)return; // A late read cannot change the selected day.
      const details=validateSchedule(result,scope,ancillary,requestedDay);
      calendarSchedule={revision:ancillary.revision,details};
    });
  }
  function paintCalendar(){
    calendarPanel.replaceChildren();
    const heading=document.createElement("strong");heading.textContent="Calendar schedule";calendarPanel.append(heading);
    const label=document.createElement("label"),date=document.createElement("input"),detailsPanel=document.createElement("div");
    label.textContent="Calendar date ";date.type="date";date.setAttribute("aria-label","Calendar date");date.value=calendarDay;
    // Selecting a day is local view state, including while a read is pending.
    date.disabled=!inScope()||!online();
    date.oninput=date.onchange=()=>{
      if(!inScope()||!online())return;
      calendarDay=date.value;calendarSchedule=null;detailsPanel.replaceChildren();
      load.disabled=!ready()||!calendarDay||!validDay(calendarDay);
    };
    label.append(date);calendarPanel.append(label);
    const load=taskControl(calendarPanel,"Load calendar schedule",ready()&&!!calendarDay&&validDay(calendarDay),revealSchedule);
    calendarPanel.append(detailsPanel);
    if(!calendarSchedule||calendarSchedule.revision!==ancillary.revision||calendarSchedule.details.day!==calendarDay)return;
    const loaded=calendarSchedule,observed=ancillary,{day,projects}=loaded.details;
    const summary=document.createElement("p");summary.textContent="Scheduled projects for "+day;detailsPanel.append(summary);
    function retain(change,message,confirmation){
      if(!ready()||calendarSchedule!==loaded||calendarDay!==day||ancillary.revision!==observed.revision||
         !eligibleScheduleChange(loaded.details,change))return;
      if(confirmation&&!confirm(confirmation))return;
      if(calendarSchedule!==loaded||calendarDay!==day)return;
      retainNewRecord(observed,change,message);
    }
    const candidates=projects.filter(x=>x.available&&x.state?.revision===0);
    if(candidates.length){
      const form=document.createElement("section"),label=document.createElement("label"),select=document.createElement("select"),message=document.createElement("p");
      label.textContent="Project to schedule ";select.setAttribute("aria-label","Project to schedule");select.disabled=!ready();
      const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="Choose a project";select.append(placeholder);
      for(const project of candidates){
        const option=document.createElement("option");option.value=project.id;
        option.textContent=project.name+" ("+project.id.slice(0,project.id.indexOf(":"))+")";select.append(option);
      }
      label.append(select);form.append(label);message.setAttribute("role","status");form.append(message);
      const change=()=>({kind:"create_schedule",id:select.value,day,base:0});
      const save=taskControl(form,"Schedule project",false,()=>retain(change(),message));
      select.onchange=()=>{save.disabled=!ready()||!eligibleScheduleChange(loaded.details,change());};
      detailsPanel.append(form);
    }
    for(const project of projects){
      const st=project.state;
      if(project.available&&st?.revision===0)continue;
      const row=document.createElement("section"),description=document.createElement("p"),message=document.createElement("p");
      description.textContent=!project.available?"Unavailable for scheduling: "+project.name:
        st===null?"Schedule needs review: "+project.name:
        project.name+" · "+(st.removed?"Removed from this day":st.done?"Completed":"Open");
      row.append(description);message.setAttribute("role","status");row.append(message);detailsPanel.append(row);
      if(!project.available||st===null)continue;
      const command=(kind,fields={})=>({kind,id:project.id,day,base:st.revision,...fields});
      function control(label,change,confirmation){
        taskControl(row,label,ready()&&eligibleScheduleChange(loaded.details,change),()=>retain(change,message,confirmation));
      }
      if(st.removed){
        control("Schedule again: "+project.name,command("create_schedule"),"Schedule this project again on "+day+" and reset this occurrence to open? Its saved details will be preserved.");
      }else{
        control((st.done?"Reopen scheduled project: ":"Complete scheduled project: ")+project.name,command("set_schedule_done",{on:!st.done}));
        control("Remove scheduled project: "+project.name,command("remove_schedule"),"Remove this project from "+day+"? Its saved schedule will be retained.");
      }
    }
  }
  function revealActivity(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Routine/place activity held");
      await admitMixed();
      const details=validateBoardActivity(await scopedRead(scope,"read_board_activity",{p_board:board}),scope,ancillary);
      guard();boardActivity={revision:ancillary.revision,details};
    });
  }
  function paintBoardActivity(){
    const title=document.createElement("strong");title.textContent="Routine and place activity";activityPanel.append(title);
    taskControl(activityPanel,"Load routine and place activity",ready(),revealActivity);
    if(!boardActivity||boardActivity.revision!==ancillary.revision)return;
    const observed=ancillary,{day,routines,places}=boardActivity.details;
    const date=document.createElement("p");date.textContent="Today (Japan): "+day;activityPanel.append(date);
    taskControl(activityPanel,"Hide routine and place activity",ready(),()=>{boardActivity=null;paint();});
    for(const [section,records] of [["Routines",routines],["Places",places]]){
      const heading=document.createElement("h4");heading.textContent=section;activityPanel.append(heading);
      if(records===null){const p=document.createElement("p");p.textContent="Definitions need review; activity held.";activityPanel.append(p);continue;}
      for(const record of records){
        const row=document.createElement("section"),name=document.createElement("strong");name.textContent=record.name;row.append(name);activityPanel.append(row);
        const st=record.state;
        if(st===null){const p=document.createElement("p");p.textContent="Existing state needs review; no changes admitted.";row.append(p);continue;}
        const command=(kind,values={})=>({kind,id:record.id,base:record.revision,day,...values});
        function control(label,enabled,kind,values={},confirmation){
          const change=command(kind,values);
          taskControl(row,label,ready()&&enabled&&eligibleAncillaryChange(observed,change),()=>{
            if(!confirmation||confirm(confirmation))submitAncillary(observed,change);
          });
        }
        if(section==="Routines"){
          const status=document.createElement("p");status.textContent=(st.done?"Completed today":st.scheduled?"Due today":"Off schedule")+" · streak "+st.streak;row.append(status);
          const history=document.createElement("p");history.textContent="Recent completion dates: "+(st.recent.join(", ")||"none");row.append(history);
          control((st.done?"Reopen routine: ":"Complete routine: ")+record.name,st.done?st.canReopen:st.canComplete,"set_routine_done",{on:!st.done},
            st.done?"Undo today's completion and restore the recorded prior streak?":undefined);
        }else{
          const plan=document.createElement("p");plan.textContent=st.plan?"Planned: "+st.plan:"No planned visit";row.append(plan);
          for(const item of st.items)control((item.done?"Uncheck place item: ":"Check place item: ")+record.name+" · "+item.text,true,"set_place_check",{item:item.id,on:!item.done});
          control((st.plan===day?"Cancel today's visit: ":"Plan today: ")+record.name,st.plan===day?st.canUnplan:st.canPlan,"set_place_plan",{on:st.plan!==day});
          if(st.canReset)control("Uncheck all current items: "+record.name,true,"reset_place_checks",{},"Clear the current checklist's marks? Older or unknown marks remain retained.");
          if(st.canYes||st.canNo){
            control("Going today: "+record.name,st.canYes,"answer_place_checkin",{on:true});
            control("Not this time: "+record.name,st.canNo,"answer_place_checkin",{on:false});
          }
        }
      }
    }
  }
  function paintBoardExtras(){
    const title=document.createElement("strong");title.textContent="Personal links, routines and places";extraPanel.append(title);
    taskControl(extraPanel,"Load board definitions",ready(),revealExtras);
    if(!boardExtras||boardExtras.revision!==ancillary.revision)return;
    const observed=ancillary;
    const note=document.createElement("p");note.textContent="Definitions only. Existing streaks, checkmarks, planned visits and location history are unchanged.";extraPanel.append(note);
    taskControl(extraPanel,"Hide board definitions",ready(),()=>{boardExtras=null;paint();});
    function field(box,label,value){
      const l=document.createElement("label"),i=document.createElement("input");
      l.textContent=label+" ";i.setAttribute("aria-label",label);i.setAttribute("autocomplete","off");i.value=value;l.append(i);box.append(l);return i;
    }
    function form(parent,label,build,make){
      const box=document.createElement("div");parent.append(box);
      const args=build(box),message=document.createElement("p");message.setAttribute("role","status");box.append(message);
      taskControl(box,label,ready(),()=>{
        let change;
        try{change=make(args);}catch{message.textContent="Check the field format.";return;}
        if(!validAncillaryChange(change)){message.textContent="Invalid input; the original definition has not changed.";return;}
        retainNewRecord(observed,change,message);
      });
    }
    const parseDays=v=>{const t=v.trim();if(!t)return [];if(!/^[0-6](?:\s*,\s*[0-6])*$/.test(t))throw Error("Days");return t.split(",").map(x=>Number(x.trim())).sort((a,b)=>a-b);};
    const parseCoords=v=>{const t=v.trim();if(!t)return null;const m=/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(t);if(!m)throw Error("Coords");return [Number(m[1]),Number(m[2])];};
    const parseAsk=v=>{const t=v.trim();if(!t)return null;const m=/^([0-6])\s*,\s*(\d{2}:\d{2})$/.exec(t);if(!m)throw Error("Check-in");return {d:Number(m[1]),t:m[2]};};
    const labels={links:"Personal links",routines:"Routines",places:"Places"};
    for(const section of extraSections){
      const a=boardExtras.details[section],panel=document.createElement("section"),head=document.createElement("h4");
      head.textContent=labels[section];panel.append(head);extraPanel.append(panel);
      if(a===null){const held=document.createElement("p");held.textContent="Original definitions are malformed or missing; held without repair.";panel.append(held);continue;}
      const create=(id,value)=>({kind:"create_board_extra",section,id,value:{id,...value}});
      if(section==="links"){
        form(panel,"Add personal link",box=>[field(box,"New personal link title",""),field(box,"New personal link URL or PC path","")],
          ([t,url])=>create(crypto.randomUUID(),{t:t.value.trim(),url:url.value.trim()}));
      }else if(section==="routines"){
        form(panel,"Add routine definition",box=>[field(box,"New routine name",""),field(box,"New routine category",""),field(box,"New routine days (0 Sunday – 6 Saturday)","1,2,3,4,5"),field(box,"New routine mode (personal or office)","personal")],
          ([name,cat,days,mode])=>create(crypto.randomUUID(),{name:name.value.trim(),cat:cat.value.trim(),days:parseDays(days.value),mode:mode.value.trim(),links:[]}));
      }else{
        form(panel,"Add place definition",box=>[field(box,"New place name","")],
          ([name])=>create(crypto.randomUUID(),{name:name.value.trim(),items:[]}));
      }
      for(const x of a){
        const line=document.createElement("section"),heading=document.createElement("strong"),name=section==="links"?x.t||x.url:x.name;
        heading.textContent=name;line.append(heading);panel.append(line);
        const edit=(field,value)=>({kind:"edit_board_extra",section,id:x.id,field,value});
        const editField=(f,label,value,parse=v=>v.trim())=>form(line,"Save "+label+": "+name,
          box=>field(box,label+": "+name,value),i=>edit(f,parse(i.value)));
        if(section==="links"){
          editField("t","link title",x.t);editField("url","link destination",x.url);
          if(safeGoalUrl(x.url)){
            const link=document.createElement("a");link.href=x.url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="Open link";line.append(link);
          }else{
            const caption=document.createElement("p");caption.textContent="PC path or retained unsupported destination; not launched automatically.";line.append(caption);
          }
          taskControl(line,"Remove personal link: "+name,ready(),()=>{
            if(confirm("Remove this saved reference? The original is retained in the private operation receipt."))submitAncillary(observed,{kind:"remove_board_link",section,id:x.id});
          });
        }else if(section==="routines"){
          editField("name","routine name",x.name);editField("cat","routine category",x.cat);editField("days","routine days (0–6)",x.days.join(","),parseDays);
          editField("mode","routine mode",x.mode);
          const linkChange=(kind,value,position)=>({kind,section,id:x.id,...(position===undefined?{}:{position}),...(value===undefined?{}:{value})});
          form(line,"Add routine link: "+name,box=>[field(box,"New link label: "+name,""),field(box,"New link URL: "+name,"")],
            ([label,url])=>linkChange("append_routine_link",{label:label.value.trim(),url:url.value.trim()}));
          x.links.forEach((l,i)=>{
            const tag=name+" #"+(i+1);
            form(line,"Save routine link: "+tag,box=>[field(box,"Link label: "+tag,l.label),field(box,"Link URL: "+tag,l.url)],
              ([label,url])=>linkChange("edit_routine_link",{label:label.value.trim(),url:url.value.trim()},i));
            taskControl(line,"Remove routine link: "+tag,ready(),()=>{
              if(confirm("Detach this one routine link? Its original definition is retained."))submitAncillary(observed,linkChange("remove_routine_link",undefined,i));
            });
          });
        }else{
          editField("coords","place coordinates (lat, lng)",x.coords===null?"":x.coords.join(", "),parseCoords);
          editField("ask","place check-in (day, HH:MM)",x.ask===null?"":x.ask.d+", "+x.ask.t,parseAsk);
          const itemChange=(kind,id,t)=>({kind,section,id:x.id,value:{id,t}});
          form(line,"Add place checklist item: "+name,box=>field(box,"New checklist item: "+name,""),
            i=>itemChange("append_place_item",crypto.randomUUID(),i.value.trim()));
          x.items.forEach((item,i)=>{
            const tag=name+" #"+(i+1);
            form(line,"Save place checklist item: "+tag,box=>field(box,"Checklist text: "+tag,item.t),
              input=>itemChange("edit_place_item",item.id,input.value.trim()));
          });
        }
      }
    }
  }
  function paintWishlist(){
    const title=document.createElement("strong");title.textContent="Wishlist";wishPanel.append(title);
    taskControl(wishPanel,"Load Wishlist",ready(),revealWishlist);
    if(!wishlist||wishlist.revision!==ancillary.revision)return;
    const observed=ancillary,items=wishlist.details.items;
    const note=document.createElement("p");
    note.textContent="Board items only. Cost requests are answered in Cost; a request sent to Cost keeps its shop plan there. Shop runs are unchanged.";
    wishPanel.append(note);
    taskControl(wishPanel,"Hide Wishlist",ready(),()=>{wishlist=null;paint();});
    if(items===null){const held=document.createElement("p");held.textContent="The original Wishlist is malformed; held without repair.";wishPanel.append(held);return;}
    function field(box,label,value){
      const l=document.createElement("label"),i=document.createElement("input");
      l.textContent=label+" ";i.setAttribute("aria-label",label);i.setAttribute("autocomplete","off");i.value=value;l.append(i);box.append(l);return i;
    }
    function form(parent,label,build,make){
      const box=document.createElement("div");parent.append(box);
      const args=build(box),message=document.createElement("p");message.setAttribute("role","status");box.append(message);
      taskControl(box,label,ready(),()=>{
        const change=make(args);
        if(!validAncillaryChange(change)){message.textContent="Invalid input; the Wishlist has not changed.";return;}
        retainNewRecord(observed,change,message);
      });
    }
    form(wishPanel,"Add Wishlist item",box=>[field(box,"New Wishlist item",""),field(box,"Shop (blank for Unsorted)","")],
      ([t,shop])=>({kind:"create_wish",id:crypto.randomUUID(),t:t.value.trim(),shop:shop.value.trim()}));
    const owners={wf:"Weekly Focus",cost:"Requested by Cost · Cost answers ticks and removal",
      sent:"Sent to Cost · shop plan belongs to Cost",review:"Needs review · held"};
    if(!items.length){const empty=document.createElement("p");empty.textContent="No Wishlist items yet.";wishPanel.append(empty);}
    for(const x of items){
      const line=document.createElement("section"),heading=document.createElement("strong"),who=document.createElement("p");
      const name=x.owner==="review"?x.id:x.t||"(untitled)";
      heading.textContent=name+(x.done?" · bought":"")+(x.shop?" · "+x.shop:"");who.textContent=owners[x.owner];
      line.append(heading,who);wishPanel.append(line);
      const can=k=>wishActionAllowed(x.owner,k);
      if(can("set_wish_done"))
        taskControl(line,(x.done?"Reopen: ":"Mark bought: ")+name,ready(),()=>submitAncillary(observed,{kind:"set_wish_done",id:x.id,on:!x.done}));
      if(can("set_wish_shop"))
        form(line,"Save shop: "+name,box=>field(box,"Shop: "+name,x.shop),i=>({kind:"set_wish_shop",id:x.id,shop:i.value.trim()}));
      if(can("edit_wish_detail"))
        form(line,"Save details: "+name,box=>[field(box,"Needed by (YYYY-MM-DD): "+name,x.need),field(box,"Notes: "+name,x.notes)],
          ([need,notes])=>({kind:"edit_wish_detail",id:x.id,need:need.value.trim(),notes:notes.value.trim()}));
      if(can("remove_wish"))
        taskControl(line,"Remove: "+name,ready(),()=>{
          if(confirm("Remove this Wishlist item? The original is retained in the private operation receipt."))submitAncillary(observed,{kind:"remove_wish",id:x.id});
        });
    }
  }
  function revealWishlist(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Wishlist held");
      await admitMixed();
      const details=validateWishlist(await scopedRead(scope,"read_wishlist",{p_board:board}),scope,ancillary);
      guard();wishlist={revision:ancillary.revision,details};
    });
  }
  function revealExtras(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Board definitions held");
      await admitMixed();
      const details=validateBoardExtras(await scopedRead(scope,"read_board_extras",{p_board:board}),scope,ancillary);
      guard();boardExtras={revision:ancillary.revision,details};
    });
  }
  function revealSpecial(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Timeline/Inbox review is held");
      await admitMixed();
      const details=validateSpecialDetails(await scopedRead(scope,"read_special_details",{p_board:board}),scope,ancillary);
      guard();specialDetails={revision:ancillary.revision,details};
    });
  }
  function revealRecords(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Record review is held");
      await admitMixed();
      const labels=validateRecordLabels(await scopedRead(scope,"read_record_labels",{p_board:board}),scope,ancillary);
      guard();recordLabels={revision:ancillary.revision,labels};
    });
  }
  function revealGoalChats(goal){
    if(!ready()||!ancillary)return;
    const base=ancillary.revision;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary||ancillary.revision!==base||
         !ancillary.payload.recordCreate.chat||!Array.isArray(ancillary.payload.goalDetails.find(g=>g.id===goal)?.links))
        throw Error("Saved Chats changed; refresh before attaching");
      await admitMixed();
      const labels=validateRecordLabels(await scopedRead(scope,"read_record_labels",{p_board:board}),scope,ancillary);
      guard();
      // Retain only display labels of active Chats, in memory. Neither the
      // picker nor the submitted intent copies source notes or private fields.
      goalChatPicker={goal,revision:ancillary.revision,labels:new Map(ancillary.payload.recordState.records
        .filter(r=>r.id.startsWith("__c:")&&!r.trashed).map(r=>[r.id,labels.get(r.id)]))};
    });
  }
  function revealRecordLayout(){
    if(!ready())return;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary)throw Error("Record layout review is held");
      await admitMixed();
      const details=validateRecordLayout(await scopedRead(scope,"read_record_layout",{p_board:board}),scope,ancillary);
      guard();
      const labels=validateRecordLabels(await scopedRead(scope,"read_record_labels",{p_board:board}),scope,ancillary);
      guard();recordLayout={revision:ancillary.revision,details,labels};
    });
  }
  function revealRecordEditor(record){
    if(!ready())return;
    const base=ancillary.revision;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary||ancillary.revision!==base)throw Error("Record changed; reload labels");
      await admitMixed();
      const details=validateRecordEditor(await scopedRead(scope,"read_record_editor",{p_board:board,p_record:record.id}),scope,ancillary,record.id);
      guard();recordEditor={revision:ancillary.revision,details};
    });
  }
  function revealPrivateFields(record){
    if(!ready())return;
    const base=ancillary.revision;
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary||ancillary.revision!==base)throw Error("Private record changed; refresh");
      await admitMixed();
      const details=validatePrivateFields(await scopedRead(scope,"read_private_fields",{p_board:board,p_record:record.id}),scope,ancillary,record.id);
      guard();privateEditor={revision:ancillary.revision,details};
    });
  }
  function submitPrivate(observed,details,slot,value){
    const i=Number(slot.split(":")[1]);
    if(!(details.slots.some(x=>x.slot===slot)||slot==="custom:add"&&details.custom.add||
      slot.endsWith(":remove")&&details.custom.remove.includes(i)||slot.endsWith(":protect")&&details.custom.protect.includes(i)))return;
    return submitPrivateOperation(observed,details.id,slot,value);
  }
  async function submitPrivateOperation(observed,id,slot,value){
    const intent={field:"private_receipt",record:id,slot};
    if(!ready()||observed.revision!==ancillary.revision||!validPrivateMarker(intent)||!validPrivateOperationValue(slot,value))return;
    if(privateCreateSlots.includes(slot)&&(!observed.payload.recordCreate.vault||
      observed.payload.recordState.records.some(r=>r.id===id)))return;
    const operation=crypto.randomUUID();
    busy=true;error="";recordLabels=null;recordEditor=null;recordLayout=null;privateEditor=null;specialDetails=null;boardExtras=null;wishlist=null;boardActivity=null;calendarSchedule=null;sphereDetails=null;flowDetails=null;goalChatPicker=null;paint();
    status.textContent="Submitting private replacement online…";
    let failed=false;
    try{
      // Share the outbox send lock across tabs. A recovery resolver
      // cannot cancel a still-active local submission.
      await navigator.locks.request(privateSendKey,async()=>{
        guard();handoff.assertClear();
        await privateQueue.enqueue(ANCILLARY,observed.revision,intent,operation);
        guard();await admitMixed();handoff.assertClear();guard();
        const result=(await scopedRead(scope,"private_record",{p_board:board,p_epoch:epoch,p_operation:operation,
          p_base:observed.revision,p_record:id,p_slot:slot,p_value:value}))[0];
        if(!object(result)||!["applied","conflict","blocked","refused","id-reused"].includes(result.status)||
           result.status==="applied"&&result.version!==observed.revision+1)throw Error("Private replacement not confirmed");
      });
    }catch{
      failed=true;
      if(inScope()){
        error="Private replacement not confirmed; sync to resolve the value-free operation. Re-enter the value if it was not saved.";
        try{operations=(await queue.inspect()).operations;}catch{}
      }
    }finally{value="";busy=false;}
    if(inScope()){
      if(failed)paint();
      else run();
    }
  }
  function submitAncillary(row,change){
    if(!ready()||!eligibleAncillaryChange(row,change))return;
    const retained=copy(change);
    run(async()=>{
      if(!handoffState.clear||operations.length||!ancillary||ancillary.revision!==row.revision||
         !eligibleAncillaryChange(ancillary,retained))throw Error("Metadata changed; refresh before editing");
      handoff.assertClear();
      await ancillaryQueue.enqueue(ANCILLARY,row.revision,{field:"ancillary",change:retained});
    });
  }
  function submit(row,intent){
    if(!ready()||!eligibleMixedIntent(row,intent,engine)||row.revision>=Number.MAX_SAFE_INTEGER)return;
    const retained=copy(intent);
    run(async()=>{
      const latest=rows.find(x=>x.item===row.item);
      if(!handoffState.clear||operations.length||!latest||latest.revision!==row.revision||
         !eligibleMixedIntent(latest,retained,engine))throw Error("Checklist changed; refresh before editing");
      handoff.assertClear();
      return retained.field==="done"?tasks.enqueue(row.item,row.revision,retained.sub,retained.value):
        retained.field==="edit"?tasks.enqueueEdit(row.item,row.revision,retained.sub,retained.value):
          tasks.enqueueAdvanced(row.item,row.revision,retained.sub,retained.value);
    });
  }
  // Keep the existing flat transport for eligible flat edits. Nested or
  // recurring entries use the independently validated advanced transaction.
  const advancedIntent=(sub,value)=>({field:"advanced",sub,value});
  function intentFor(row,sub,change){
    if(change.kind==="done"&&eligible(row,sub,change.value))return {field:"done",sub,value:change.value};
    if(eligibleEdit(row,sub,change))return {field:"edit",sub,value:change};
    return advancedIntent(sub,change);
  }
  function taskControl(parent,label,enabled,action){
    const button=document.createElement("button");button.type="button";
    button.textContent=label;button.disabled=!enabled;
    button.onclick=()=>{if(!button.disabled&&ready())action();};
    parent.append(button);return button;
  }

  // Persist new input before the first network refresh. A remote conflict
  // leaves the original typed draft in the queue, not a fabricated retry.
  async function retainNewRecord(observed,change,message){
    if(!ready()||!eligibleAncillaryChange(observed,change)||ancillary.revision!==observed.revision)return;
    busy=true;
    // Local persistence is asynchronous (including acquisition of the
    // outbox lock). Never advertise a ready board while that is pending.
    // Keep the form attached until the write is confirmed so a storage
    // refusal cannot erase the user's input.
    status.textContent=SPHERE_KINDS.includes(change.kind)?"Retaining Sphere change…":scheduleKinds.includes(change.kind)?"Retaining calendar change…":newRecordKinds.includes(change.kind)?"Retaining new record draft…":
      ["edit_record","refresh_tapal"].includes(change.kind)?"Retaining record edit draft…":specialKinds.includes(change.kind)?"Retaining Timeline/Inbox draft…":extraKinds.includes(change.kind)?"Retaining board definition draft…":wishKinds.includes(change.kind)?"Retaining Wishlist change…":"Retaining record layout draft…";
    sync.disabled=true;
    const controls=Array.from(message.parentElement.querySelectorAll("input,select,textarea,button")).filter(el=>!el.disabled);
    for(const el of controls)el.disabled=true;
    try{
      handoff.assertClear();
      await ancillaryQueue.enqueue(ANCILLARY,observed.revision,{field:"ancillary",change:copy(change)});
    }catch{
      if(inScope()){
        for(const el of controls)el.disabled=false;
        message.textContent="Could not retain this draft. Review and retry before leaving the form.";
        status.textContent=online()?"Record draft not retained · review and retry":"Offline · record draft not retained";
        sync.disabled=!online();
      }
      return;
    }finally{busy=false;}
    if(inScope())run();
  }
  async function openTapalReview(parent,observed){
    if(!ready()||typeof client.readTapal!=="function")return;
    parent.replaceChildren();
    const message=document.createElement("p");message.textContent="Reading verified Tapal addresses…";parent.append(message);
    const stillCurrent=()=>ready()&&parent.isConnected&&message.parentElement===parent&&ancillary?.revision===observed.revision;
    try{
      await admitMixed();if(!stillCurrent())return;
      const [items,refs]=await Promise.all([client.readTapal({...scope,current:()=>inScope()&&online()}),
        scopedRead(scope,"read_tapal_refs",{p_board:board})]);
      if(!stillCurrent())return;
      const state=validateTapalRefs(refs,scope,observed);
      if(!state.ready){message.textContent="Existing Vault order or source references need review. Nothing imported.";return;}
      message.textContent="Review one address at a time. Existing local changes, custom fields and Trash are retained. Confirmed new address drafts may remain on this device until synchronization completes.";
      if(!items.length)message.textContent="No active Tapal addresses.";
      for(const item of items){
        const section=document.createElement("section"),heading=document.createElement("strong"),details=document.createElement("p");
        heading.textContent=item.row.label||item.row.name||"Tapal address";section.append(heading,details);parent.append(section);
        const matches=state.refs.filter(x=>sameSource(x.ref,item.source));
        const match=matches.length===1?matches[0]:null;
        if(matches.length>1||match&&(match.trashed||!match.compatible||match.ref.kind===null)){
          details.textContent="Existing copy is trashed or ambiguous; restore or review it first.";continue;
        }
        let source=item.source;
        function show(){details.textContent=(match?"Review source changes only · ":"New address · ")+Object.entries(source.base).map(([k,v])=>k+": "+v).join(" · ");}
        show();
        if(!match){
          const select=document.createElement("select");
          select.setAttribute("aria-label","Address country");
          for(const [value,label] of [["JP","Japan"],["IN","India"]]){const o=document.createElement("option");o.value=value;o.textContent=label;select.append(o);}
          select.value=source.base.ctry;
          select.onchange=()=>{source=sourceFromRow(item.row,select.value);show();};
          section.append(select);
        }
        taskControl(section,match?"Apply safe source changes":"Import reviewed address",true,()=>{
          if(!stillCurrent())return;
          if(match&&match.country!==source.base.ctry){message.textContent="Existing country or format differs. No conversion is allowed.";return;}
          const change={kind:match?"refresh_tapal":"import_tapal",id:match?match.record:"__v:"+crypto.randomUUID(),source};
          if(!validAncillaryChange(change)||!eligibleAncillaryChange(observed,change)){
            message.textContent="Source address fields need review; nothing imported.";return;
          }
          retainNewRecord(observed,change,message);
        });
      }
    }catch{if(stillCurrent())message.textContent="Could not verify Tapal addresses or existing source references. Nothing imported.";}
  }
  function openPrivateCreation(parent,observed){
    if(!ready()||!observed.payload.recordCreate.vault)return;
    parent.replaceChildren();
    const h=document.createElement("strong");h.textContent="New private Vault record";parent.append(h);
    const note=document.createElement("p");note.textContent="Online only. Enter private data on a trusted device. Multiline inputs are visible while typing. Switching template clears the unsaved template fields. No credential values are saved in the local recovery queue. Existing database storage and history are unchanged.";parent.append(note);
    function control(host,name,choices=null,multiline=false,masked=false){
      const label=document.createElement("label"),input=document.createElement(choices?"select":multiline?"textarea":"input");
      label.textContent=name+" ";label.style.display="block";input.setAttribute("aria-label",name);
      input.setAttribute("autocomplete","off");input.spellcheck=false;
      if(choices)for(const [value,title] of choices){const option=document.createElement("option");option.value=value;option.textContent=title;input.append(option);}
      else if(multiline)input.rows=3;
      else if(masked)input.type="password";
      label.append(input);host.append(label);return input;
    }
    const template=control(parent,"Private record template",privateCreateSlots.map(k=>[k,privateCreateNames[k]]));
    const title=control(parent,"Private record title"),folder=control(parent,"Private record folder");
    const shapePanel=document.createElement("div"),fieldPanel=document.createElement("div");parent.append(shapePanel,fieldPanel);
    let shape=null,inputs={};
    function renderFields(){
      fieldPanel.replaceChildren();inputs={};
      const slot=template.value,seed=slot==="create:keys"?{kind:shape.value}:slot==="create:bank"?{ctry:shape.value}:{};
      for(const key of privateTemplateKeys(slot,seed)||[]){
        if(["kind","ctry"].includes(key))continue;
        const field="cred_"+key;
        inputs[key]=control(fieldPanel,"Private new "+privateFieldNames[field],key==="type"?privateBankTypes.map(v=>[v,v||"Choose or leave blank"]):null,
          privateMultiline(field),true);
      }
    }
    function renderTemplate(){
      shapePanel.replaceChildren();shape=null;
      if(template.value==="create:keys")shape=control(shapePanel,"Private key type",[["","Choose type"],...privateKeyKinds.map(v=>[v,v])]);
      if(template.value==="create:bank")shape=control(shapePanel,"Private bank country",[["","Choose country"],["JP","Japan"],["IN","India"]]);
      if(shape)shape.onchange=renderFields;
      renderFields();
    }
    template.onchange=renderTemplate;renderTemplate();
    const message=document.createElement("p");message.setAttribute("role","status");parent.append(message);
    taskControl(parent,"Create private record",true,()=>{
      const slot=template.value,fields=Object.fromEntries(Object.entries(inputs).map(([k,input])=>[k,input.value]));
      if(slot==="create:keys")fields.kind=shape.value;
      if(slot==="create:bank")fields.ctry=shape.value;
      const payload={title:title.value.trim(),folder:folder.value.trim(),fields};
      if(!validPrivateCreation(slot,payload)){message.textContent="Choose a supported template and enter valid field values and a title.";return;}
      if(!confirm("Create this private Vault record online? Private values will not be retained in the local queue."))return;
      const value=JSON.stringify(payload);
      title.value="";folder.value="";for(const input of Object.values(inputs))input.value="";
      submitPrivateOperation(observed,"__v:"+crypto.randomUUID(),slot,value);
    });
    taskControl(parent,"Cancel private creation",true,()=>parent.replaceChildren());
    title.focus();
  }
  function openNewRecord(parent,observed,kind){
    if(!ready())return;
    parent.replaceChildren();
    const heading=document.createElement("strong");heading.textContent=kind==="create_chat"?"New Chat":"New Vault record";parent.append(heading);
    const warning=document.createElement("p");warning.textContent="Ordinary links, prompts and structured addresses are supported. Do not enter passwords, keys or private credentials. Submitted drafts, including address details, are kept on this device until resolved. Use a trusted device.";parent.append(warning);
    function control(name,choices=null,multiline=false){
      const label=document.createElement("label"),input=document.createElement(choices?"select":multiline?"textarea":"input");
      label.style.display="block";label.textContent="New record "+name+" ";input.setAttribute("aria-label","New record "+name);
      input.setAttribute("autocomplete","off");
      if(choices)for(const [value,title] of Object.entries(choices)){
        const option=document.createElement("option");option.value=value;option.textContent=title;input.append(option);
      }
      if(multiline)input.rows=4;
      label.append(input);parent.append(label);return {label,input};
    }
    const category=kind==="create_vault"?control("category",vaultRecordCategories):null;
    const title=control("title"),folder=control("folder"),url=control("URL");
    const tool=category?control("tool",Object.fromEntries(promptTools.map(t=>[t,t]))):null;
    const body=category?control("prompt",null,true):null;
    const note=category?control("notes",null,true):null;
    const country=category?control("country",newAddressCountries):null;
    const addressControls=category?Object.fromEntries(
      [...new Set([...newAddressFields("JP"),...newAddressFields("IN")])].map(field=>
        [field,control(addressNames[field],null,addressMultiline(field))])):{};
    if(category){
      const display=()=>{
        const prompt=category.input.value==="prompt",address=category.input.value==="addr";
        url.label.style.display=prompt||address?"none":"block";
        tool.label.style.display=body.label.style.display=prompt?"block":"none";
        note.label.style.display=address?"none":"block";
        country.label.style.display=address?"block":"none";
        const shown=address?newAddressFields(country.input.value):[];
        for(const [field,entry] of Object.entries(addressControls))
          entry.label.style.display=shown.includes(field)?"block":"none";
      };
      category.input.onchange=country.input.onchange=display;display();
    }
    const message=document.createElement("p");message.setAttribute("role","status");parent.append(message);
    taskControl(parent,"Create record",true,()=>{
      const change={kind,id:(kind==="create_chat"?"__c:":"__v:")+crypto.randomUUID(),title:title.input.value.trim(),folder:folder.input.value.trim()};
      if(category){
        change.category=category.input.value;
        if(change.category==="addr"){
          change.country=country.input.value;
          change.title=change.title.normalize("NFKC").trim();
          change.address=Object.fromEntries(newAddressFields(change.country).map(field=>
            [field.slice(5),normalizeAddressField(field,addressControls[field].input.value)]));
        }else{
          change.note=note.input.value;
          if(change.category==="prompt"){change.tool=tool.input.value;change.body=body.input.value;}
          else change.url=url.input.value.trim();
        }
      }else change.url=url.input.value.trim();
      if(!validAncillaryChange(change)){
        message.textContent=change.category==="addr"?
          "Choose Japan or India, enter a title and check the address fields. Postal code: seven digits for Japan; PIN: six digits for India. Optional fields may be blank.":
          "Enter a title and supported field values; links must be HTTP(S).";
        return;
      }
      retainNewRecord(observed,change,message);
    });
    taskControl(parent,"Cancel new record",true,()=>parent.replaceChildren());
    title.input.focus();
  }
  function paint(){
    if(!inScope())return;
    sync.disabled=busy||!online();
    review.hidden=handoffState.clear||!handoffState.rows;
    review.disabled=busy||!online()||!!error;
    const op=operations[0],row=op&&(op.item===ANCILLARY?ancillary:rows.find(r=>r.item===op.item));
    keep.hidden=!(operations.length===1&&(isChecklistOp(op)||isAncillaryOp(op)||isPrivateOp(op))&&op.status==="review"&&row);
    keep.disabled=busy||!online()||!!error||!handoffState.clear;
    evidence.hidden=!handoffState.captures;
    raw.value=JSON.stringify(handoffState.history||handoffState.rows||[],null,2);
    list.replaceChildren();metadata.replaceChildren();recordsPanel.replaceChildren();specialPanel.replaceChildren();extraPanel.replaceChildren();wishPanel.replaceChildren();activityPanel.replaceChildren();
    if(!online()||busy||error){recordLabels=null;recordEditor=null;recordLayout=null;privateEditor=null;specialDetails=null;boardExtras=null;wishlist=null;boardActivity=null;calendarSchedule=null;sphereDetails=null;flowDetails=null;goalChatPicker=null;}
    flowPanel.replaceChildren();
    if(ancillary){paintFlow();paintBoardExtras();paintWishlist();paintBoardActivity();paintCalendar();paintSphere();}
    if(ancillary){
      const heading=document.createElement("strong");heading.textContent="Timeline and Inbox";specialPanel.append(heading);
      const state=ancillary.payload.specialState;
      taskControl(specialPanel,"Load Timeline and Inbox",ready()&&!!(state.timeline||state.inbox),revealSpecial);
      for(const k of ["timeline","inbox"]){
        const label=k==="timeline"?"Timeline":"Inbox",list=state[k];
        const title=document.createElement("p");title.textContent=label+": "+(list?
          list.items.length?list.items.length+" records":k==="timeline"?"No notes yet":"No items yet":"needs review before editing");
        specialPanel.append(title);
        if(!list)continue;
        taskControl(specialPanel,"Add "+(k==="timeline"?"Timeline note":"Inbox item"),
          ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
            const text=prompt(k==="timeline"?"Timeline note:":"Inbox item:")?.trim();
            if(!text)return;
            const change={kind:k==="timeline"?"append_timeline":"append_inbox",id:crypto.randomUUID(),text};
            if(!validAncillaryChange(change)){alert("Enter text of at most 4000 characters.");return;}
            submitAncillary(ancillary,change);
          });
        if(k==="inbox"){
          const batch=document.createElement("section"),label=document.createElement("label"),input=document.createElement("textarea"),message=document.createElement("p");
          label.textContent="Paste Inbox items (one per line) ";input.setAttribute("aria-label","Paste Inbox items");input.rows=4;label.append(input);batch.append(label);
          message.setAttribute("role","status");batch.append(message);
          const observed=ancillary;
          taskControl(batch,"Add pasted Inbox items",ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
            const lines=input.value.split(/\r\n|\r|\n/).map(x=>x.trim()).filter(Boolean);
            if(lines.length===0)return;
            const items=lines.map(text=>({id:crypto.randomUUID(),text}));
            const change=items.length===1?{kind:"append_inbox",...items[0]}:{kind:"append_inbox_batch",id:items[0].id,items};
            if(!validAncillaryChange(change)||lines.some(x=>!specialTextOk(x))){
              message.textContent="Use at most 50 lines, 4000 characters per line and 32000 characters in total.";return;
            }
            retainNewRecord(observed,change,message);
          });
          specialPanel.append(batch);
        }
        if(!specialDetails||specialDetails.revision!==ancillary.revision)continue;
        for(const x of specialDetails.details[k]){
          const line=document.createElement("div"),desc=document.createElement("span");
          desc.textContent=x.text+(x.loc?" · "+x.loc:"")+(k==="timeline"?" · "+x.ts+(x.done?" · done":""):x.day?" · "+x.day:"");line.append(desc);
          const change=k==="timeline"?{kind:"set_timeline_done",id:x.id,on:!x.done}:{kind:"move_inbox_to_timeline",id:x.id};
          taskControl(line,k==="timeline"?(x.done?"Reopen note: ":"Complete note: ")+x.text:"Move to Timeline: "+x.text,
            ready()&&eligibleAncillaryChange(ancillary,change),()=>{
              if(k==="timeline"||confirm("Move this Inbox item to Timeline? Its original record is retained in recovery history."))submitAncillary(ancillary,change);
            });
          taskControl(line,"Edit text: "+x.text,ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
            const value=prompt("Edit text:",x.text);
            if(value===null||value.trim()===x.text)return;
            const edit={kind:k==="timeline"?"edit_timeline_text":"edit_inbox_text",id:x.id,text:value.trim()};
            if(!validAncillaryChange(edit)){alert("Enter nonempty text of at most 4000 characters.");return;}
            submitAncillary(ancillary,edit);
          });
          taskControl(line,"Delete "+(k==="timeline"?"note: ":"Inbox item: ")+x.text,ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
            if(confirm("Remove this one item? Its original record and position are retained in the operation receipt."))
              submitAncillary(ancillary,{kind:k==="timeline"?"delete_timeline":"delete_inbox",id:x.id});
          });
          if(k==="timeline"){
            taskControl(line,"Set Timeline place: "+x.text,ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
              const value=prompt("Place (blank clears):",x.loc);
              if(value===null||value.trim()===x.loc)return;
              const edit={kind:"set_timeline_loc",id:x.id,loc:value.trim()};
              if(!validAncillaryChange(edit)){alert("Invalid place.");return;}
              submitAncillary(ancillary,edit);
            });
          }
          if(k==="inbox"){
            for(const field of ["day","loc"]){
              taskControl(line,(field==="day"?"Set day: ":"Set place: ")+x.text,ready()&&list.revision<Number.MAX_SAFE_INTEGER,()=>{
                const value=prompt(field==="day"?"Day (YYYY-MM-DD, blank clears):":"Place (blank clears):",x[field]);
                if(value===null||value.trim()===x[field])return;
                const edit={kind:field==="day"?"set_inbox_day":"set_inbox_loc",id:x.id,[field]:value.trim()};
                if(!validAncillaryChange(edit)){alert("Invalid day or place.");return;}
                submitAncillary(ancillary,edit);
              });
            }
          }
          specialPanel.append(line);
        }
      }
    }
    if(ancillary){
      const recordHeading=document.createElement("strong");recordHeading.textContent="Vault and Chats record recovery and editing";recordsPanel.append(recordHeading);
      const state=ancillary.payload.recordState;
      const count=document.createElement("p");count.textContent=state.records.length+" verified records · "+state.held+" held for review. Labels are not saved to this device.";
      recordsPanel.append(count);
      const creation=document.createElement("section");creation.setAttribute("aria-label","New records");
      const createForm=document.createElement("div"),observed=ancillary;
      taskControl(creation,"New Chat",ready()&&ancillary.payload.recordCreate.chat,()=>openNewRecord(createForm,observed,"create_chat"));
      taskControl(creation,"New Vault record",ready()&&ancillary.payload.recordCreate.vault,()=>openNewRecord(createForm,observed,"create_vault"));
      taskControl(creation,"New private Vault record",ready()&&ancillary.payload.recordCreate.vault,()=>openPrivateCreation(createForm,observed));
      taskControl(creation,"Import from Tapal",ready()&&ancillary.payload.recordCreate.vault&&typeof client.readTapal==="function",()=>openTapalReview(createForm,observed));
      if(!ancillary.payload.recordCreate.chat||!ancillary.payload.recordCreate.vault){
        const held=document.createElement("p");held.textContent="New "+[!ancillary.payload.recordCreate.chat?"Chats":"",!ancillary.payload.recordCreate.vault?"Vault records":""].filter(Boolean).join(" and ")+" held until the existing order and records are verified.";creation.append(held);
      }
      creation.append(createForm);recordsPanel.append(creation);
      const layoutPanel=document.createElement("section");layoutPanel.setAttribute("aria-label","Folders and record order");
      taskControl(layoutPanel,"Load folders and ordering",ready(),revealRecordLayout);
      if(recordLayout&&recordLayout.revision===ancillary.revision){
        const {details,labels}=recordLayout;
        const message=document.createElement("p");message.setAttribute("role","status");
        taskControl(layoutPanel,"Hide folders and ordering",ready(),()=>{recordLayout=null;paint();});
        if(details.folders===null){
          const p=document.createElement("p");p.textContent="Folder definitions held until both record namespaces are verified.";layoutPanel.append(p);
        }else{
          const h=document.createElement("strong");h.textContent="Shared folders";layoutPanel.append(h);
          const input=document.createElement("input");input.setAttribute("aria-label","New folder name");input.setAttribute("autocomplete","off");layoutPanel.append(input);
          taskControl(layoutPanel,"Create custom folder",ready(),()=>{
            const id=input.value.trim(),change={kind:"create_record_folder",id};
            if(!validAncillaryChange(change)||details.folders.some(x=>x.id===id.toLowerCase())){
              message.textContent="Enter a new, non-reserved folder name.";return;
            }
            retainNewRecord(observed,change,message);
          });
          for(const folder of details.folders){
            const row=document.createElement("div"),label=document.createElement("label"),select=document.createElement("select");
            label.textContent=folder.name+(folder.custom?" · custom":"")+" ";
            select.setAttribute("aria-label","Folder colour: "+folder.name);
            for(const value of ["",...Object.keys(chatHues).filter(k=>k!=="")]){
              const option=document.createElement("option");option.value=value;option.textContent=value?chatHues[value]:"Auto";select.append(option);
            }
            select.value=folder.hue;label.append(select);row.append(label);
            taskControl(row,"Save folder colour: "+folder.name,ready(),()=>{
              if(select.value===folder.hue)return;
              const change={kind:"set_record_folder_hue",id:folder.id,value:select.value};
              if(validAncillaryChange(change))retainNewRecord(observed,change,message);
            });
            const counts=document.createElement("small");
            counts.textContent=folder.active+" active · "+folder.trash+" in Trash";row.append(counts);
            if(folder.managed){
              const name=document.createElement("input");name.setAttribute("aria-label","Rename folder: "+folder.name);
              name.setAttribute("autocomplete","off");name.value=folder.name;row.append(name);
              const reviewed={id:folder.id,active:folder.active,trash:folder.trash};
              taskControl(row,"Rename folder: "+folder.name,ready(),()=>{
                const change={kind:"rename_record_folder",...reviewed,name:name.value.trim()};
                if(!validAncillaryChange(change)||details.folders.some(x=>x.id===change.name.toLowerCase())){
                  message.textContent="Choose a new, non-reserved folder name. Existing folders cannot be merged.";return;
                }
                if(confirm("Rename this folder and move its "+folder.active+" active and "+folder.trash+" Trash records? Records, order and Trash age are retained."))
                  retainNewRecord(observed,change,message);
              });
              taskControl(row,"Remove folder: "+folder.name,ready(),()=>{
                const change={kind:"remove_record_folder",...reviewed};
                if(confirm("Remove this folder and move its "+folder.active+" active and "+folder.trash+" Trash records to Unsorted? No record will be deleted or restored."))
                  retainNewRecord(observed,change,message);
              });
            }else if(folder.id!=="unsorted"){
              const held=document.createElement("small");held.textContent="Rename/removal held: project-linked folder, unverified record or batch limit.";row.append(held);
            }
            layoutPanel.append(row);
          }
        }
        for(const [kind,title] of [["chat","Chat"],["vault","Vault"]]){
          const h=document.createElement("p");h.textContent=title+" stored record order";layoutPanel.append(h);
          const ids=details[kind];
          if(ids===null){const p=document.createElement("p");p.textContent="Record ordering held for review.";layoutPanel.append(p);continue;}
          for(const [i,id] of ids.entries()){
            const row=document.createElement("div"),label=document.createElement("span");label.textContent=(i+1)+". "+labels.get(id);row.append(label);
            for(const [direction,peer] of [["up",ids[i-1]],["down",ids[i+1]]]){
              if(!peer)continue;
              const change={kind:"swap_records",id,peer};
              taskControl(row,"Move "+title+" "+direction+": "+labels.get(id),ready()&&eligibleAncillaryChange(observed,change),()=>retainNewRecord(observed,change,message));
            }
            layoutPanel.append(row);
          }
        }
        layoutPanel.append(message);
      }
      recordsPanel.append(layoutPanel);
      if(state.records.length){
        taskControl(recordsPanel,"Load record labels",ready(),revealRecords);
        if(recordLabels&&recordLabels.revision===ancillary.revision){
          const hide=document.createElement("button");hide.type="button";hide.textContent="Hide record labels";
          hide.onclick=()=>{recordLabels=null;paint();};recordsPanel.append(hide);
          for(const record of state.records){
            const line=document.createElement("div"),label=recordLabels.labels.get(record.id);
            const title=document.createElement("span");title.textContent=(record.id.startsWith("__v:")?"Vault: ":"Chat: ")+label+(record.trashed?" · in trash":"");
            line.append(title);
            if(record.trashed){
              const change={kind:"restore_record",id:record.id};
              taskControl(line,"Restore record: "+label,ready()&&eligibleAncillaryChange(ancillary,change),()=>{
                if(confirm("Restore this retained record? Its saved content remains unchanged."))submitAncillary(ancillary,change);
              });
            }else if(record.id.startsWith("__c:")){
              const change={kind:"set_chat_star",id:record.id,on:!record.starred};
              taskControl(line,(record.starred?"Unstar chat: ":"Star chat: ")+label,
                ready()&&eligibleAncillaryChange(ancillary,change),()=>submitAncillary(ancillary,change));
            }
            if(!record.trashed){
              taskControl(line,"Edit record: "+label,ready()&&record.revision<Number.MAX_SAFE_INTEGER,()=>revealRecordEditor(record));
              if(record.id.startsWith("__v:"))taskControl(line,"Replace private fields: "+label,ready()&&record.revision<Number.MAX_SAFE_INTEGER,()=>revealPrivateFields(record));
              const trash={kind:"trash_record",id:record.id};
              taskControl(line,"Move to Trash: "+label,ready()&&eligibleAncillaryChange(ancillary,trash),()=>{
                if(confirm("Move this one record to Trash? Its complete original content is retained and it can be restored."))submitAncillary(ancillary,trash);
              });
            }
            recordsPanel.append(line);
          }
        }
        if(privateEditor&&privateEditor.revision===ancillary.revision){
          const panel=document.createElement("section");panel.setAttribute("aria-label","Private field replacement");
          const caption=document.createElement("p");
          caption.textContent="Online only. Existing values are not loaded. Enter one replacement on a trusted device. Multiline input is visible while typing. No value is saved to the new local queue; interrupted changes may require re-entry. Existing database storage and history are unchanged.";
          panel.append(caption);
          const details=privateEditor.details,observed=ancillary;
          if(!details.slots.length){const p=document.createElement("p");p.textContent="No verified private fields are available for this record.";panel.append(p);}
          for(const field of details.slots){
            const slot=field.slot,row=document.createElement("div"),label=document.createElement("label");
            const labelName=slot.startsWith("custom:")?
              "Custom "+(Number(slot.split(":")[1])+1)+" "+slot.split(":")[2]+(field.label?" ("+field.label+")":""):
              privateFieldNames[slot];
            const input=document.createElement(privateMultiline(slot)?"textarea":"input");
            if(input.tagName==="INPUT")input.type=slot.endsWith(":label")?"text":"password";
            else input.rows=3;
            input.setAttribute("aria-label","New "+labelName);input.setAttribute("autocomplete","off");
            input.spellcheck=false;label.textContent=labelName+(field.filled?" · saved":" · empty")+" ";
            label.append(input);row.append(label);
            const message=document.createElement("p");message.setAttribute("role","status");row.append(message);
            taskControl(row,"Replace "+labelName,ready(),()=>{
              const value=input.value;
              if(!value||!validPrivateValue(slot,value)){message.textContent="Enter a supported nonempty replacement. Use the separate Clear action to empty a field.";return;}
              if(!confirm("Replace this one saved field online? The entered value will not be retained in the local queue."))return;
              input.value="";submitPrivate(observed,details,slot,value);
            });
            if(field.filled&&!slot.endsWith(":label"))taskControl(row,"Clear "+labelName,ready(),()=>{
              if(confirm("Clear only this saved field? Existing recovery history remains unchanged.")){input.value="";submitPrivate(observed,details,slot,"");}
            });
            panel.append(row);
          }
          const custom=details.custom;
          if(custom.add){
            const box=document.createElement("div"),h=document.createElement("strong");h.textContent="Add custom field";box.append(h);
            function input(labelText,type){
              const label=document.createElement("label"),el=document.createElement(type==="textarea"?"textarea":"input");
              label.textContent=labelText+" ";el.setAttribute("aria-label",labelText);el.setAttribute("autocomplete","off");
              el.spellcheck=false;if(type==="textarea")el.rows=3;else el.type=type;
              label.append(el);box.append(label);return el;
            }
            const label=input("Custom field label","text"),value=input("Custom field value","textarea"),secret=input("Custom field is secret","checkbox");
            secret.checked=true;
            const message=document.createElement("p");message.setAttribute("role","status");box.append(message);
            taskControl(box,"Add private custom field",ready(),()=>{
              const payload={l:label.value.trim(),v:value.value,s:secret.checked?1:0},encoded=JSON.stringify(payload);
              if(!validPrivateOperationValue("custom:add",encoded)){message.textContent="Enter a valid custom field label and value.";return;}
              if(!confirm("Add this custom field online? Its value is not retained in the local queue."))return;
              label.value="";value.value="";submitPrivate(observed,details,"custom:add",encoded);
            });
            panel.append(box);
          }
          for(const i of custom.remove){
            const field=details.slots.find(x=>x.slot==="custom:"+i+":label");
            const name="Custom "+(i+1)+(field.label?" ("+field.label+")":""),line=document.createElement("div");
            if(custom.protect.includes(i))taskControl(line,"Mark secret: "+name,ready(),()=>{
              if(confirm("Mark this existing custom field secret? Its value and label are unchanged."))
                submitPrivate(observed,details,"custom:"+i+":protect","protect");
            });
            taskControl(line,"Remove "+name,ready(),()=>{
              if(confirm("Remove only this custom field? The original record remains in existing database history."))
                submitPrivate(observed,details,"custom:"+i+":remove","remove");
            });
            panel.append(line);
          }
          taskControl(panel,"Close private fields",ready(),()=>{privateEditor=null;paint();});
          recordsPanel.append(panel);
        }
        if(recordEditor&&recordEditor.revision===ancillary.revision){
          const editor=document.createElement("section");editor.setAttribute("aria-label","Selected record editor");
          const caption=document.createElement("p");caption.textContent="Edit one field at a time. Existing values are visible online only. Submitted new values are retained on this device until resolved. Do not enter passwords, keys, or other secrets here.";editor.append(caption);
          const fields=recordEditor.details.fields,id=recordEditor.details.id,observed=ancillary;
          const shape=recordEditor.details.addressShape;
          const names={title:"title",folder:"folder",url:"link",note:"notes",body:"prompt",tool:"prompt tool",tag:"tag",hue:"colour",...addressNames};
          const message=document.createElement("p");message.setAttribute("role","status");editor.append(message);
          if(shape!==undefined){
            const description=document.createElement("p");
            const shapeLabel={JP:"Japan (日本)",IN:"India",_:"Legacy one-box address",held:"Unverified address format — structured fields held"};
            description.textContent="Address format: "+shapeLabel[shape]+". Country and older address/source fields are retained. Submit only on a trusted device: the new field value is kept locally until resolved.";
            editor.append(description);
          }
          if(!Object.keys(fields).length){const p=document.createElement("p");p.textContent="No editable fields could be verified.";editor.append(p);}
          for(const field of shape===undefined?recordFields(id):["title","folder",...addressFields[shape]]){
            if(!Object.hasOwn(fields,field))continue;
            const choices=recordChoices(field);
            const wrap=document.createElement("div"),label=document.createElement("label"),input=document.createElement(choices?"select":["note","body"].includes(field)||addressMultiline(field)?"textarea":"input");
            const labelText="Record "+names[field];label.textContent=labelText;input.setAttribute("aria-label",labelText);
            if(choices){
              for(const value of Object.hasOwn(choices,"")?["",...Object.keys(choices).filter(k=>k!=="")]:Object.keys(choices)){
                const option=document.createElement("option");option.value=value;option.textContent=choices[value];input.append(option);
              }
            }
            input.setAttribute("autocomplete","off");input.value=fields[field];if(input.tagName==="TEXTAREA")input.rows=4;
            if(field==="hue"){
              const swatch=document.createElement("span");swatch.setAttribute("aria-hidden","true");
              swatch.style.cssText="display:inline-block;width:1em;height:1em;border-radius:50%;margin-inline:0.5em;border:1px solid currentColor";
              const preview=()=>{swatch.style.backgroundColor=input.value?"hsl("+input.value+" 65% 50%)":"transparent";};
              input.addEventListener("change",preview);preview();wrap.append(swatch);
            }
            label.append(input);wrap.append(label);
            taskControl(wrap,"Save "+names[field],ready(),()=>{
              const value=addressField(field)?normalizeAddressField(field,input.value):
                shape!==undefined&&field==="title"?input.value.normalize("NFKC").trim():
                ["note","body"].includes(field)?input.value:input.value.trim();
              if(value===fields[field])return;
              const change={kind:"edit_record",id,field,value};
              if(!validAncillaryChange(change)){
                if(shape!==undefined)message.textContent="Check the address field format and length. Use 7 digits for a Japanese postal code, 6 for an Indian PIN, or leave an optional field blank.";
                else alert("Invalid field value. Use a valid HTTP(S) link or a supported text length.");
                return;
              }
              if(shape!==undefined)retainNewRecord(observed,change,message);
              else submitAncillary(observed,change);
            });
            editor.append(wrap);
          }
          taskControl(editor,"Close record editor",ready(),()=>{recordEditor=null;paint();});
          recordsPanel.append(editor);
        }
      }
    }
    if(ancillary){
      const heading=document.createElement("strong");heading.textContent="Goals and focus groups";metadata.append(heading);
      for(const [kind,label,records] of [["rename_goal","goal",ancillary.payload.goals],["rename_group","group",ancillary.payload.groups]]){
        if(records===null){const note=document.createElement("p");note.textContent="Goal metadata needs review; goal edits held.";metadata.append(note);continue;}
        const observed=ancillary,createKind=label==="goal"?"create_goal":"create_group";
        taskControl(metadata,"New "+label,ready()&&observed.revision<Number.MAX_SAFE_INTEGER,()=>{
          const name=prompt("New "+label+" name:")?.trim();
          if(!name)return;
          const change={kind:createKind,id:(label==="goal"?"go_":"g_")+crypto.randomUUID(),name};
          if(!eligibleAncillaryChange(observed,change)){alert("Choose a unique nonempty name of at most 80 characters.");return;}
          submitAncillary(observed,change);
        });
        for(const record of records){
          const row=ancillary;
          taskControl(metadata,"Rename "+label+": "+record.name,ready()&&row.revision<Number.MAX_SAFE_INTEGER,()=>{
            const name=prompt("Rename "+label+":",record.name)?.trim();
            if(name&&name!==record.name){
              const change={kind,id:record.id,name};
              if(!eligibleAncillaryChange(row,change)){alert("Choose a unique nonempty name of at most 80 characters.");return;}
              submitAncillary(row,change);
            }
          });
          if(label==="group"){
            const on=row.payload.liveGroups.includes(record.id),change={kind:"set_group_archived",id:record.id,on};
            const button=taskControl(metadata,(on?"Archive group: ":"Restore group: ")+record.name,
              ready()&&eligibleAncillaryChange(row,change),()=>{
                if(!on||confirm("Archive this group without hiding any member project?"))submitAncillary(row,change);
              });
            if(!eligibleAncillaryChange(row,change))button.title="Held: a member would be hidden or its mapping needs review.";
          }else{
            const details=document.createElement("details"),summary=document.createElement("summary");
            summary.textContent="Links and lead for "+record.name;details.append(summary);
            if(goalChatPicker?.goal===record.id&&goalChatPicker.revision===row.revision)details.open=true;
            const lead=row.payload.leads&&Object.hasOwn(row.payload.leads,record.id)?row.payload.leads[record.id]:null;
            const leadLabel=document.createElement("p");
            leadLabel.textContent=row.payload.leads===null?"Lead metadata needs review":
              "Lead: "+(lead?(rows.find(x=>x.item===lead)?.name||lead):"Not assigned");
            details.append(leadLabel);
            const clear={kind:"set_lead",id:record.id,item:null};
            taskControl(details,"Clear lead: "+record.name,ready()&&eligibleAncillaryChange(row,clear),()=>{
              if(confirm("Clear only this lead assignment? Goal membership remains."))submitAncillary(row,clear);
            });
            for(const assignment of row.payload.assignments){
              if(!Array.isArray(assignment.goals)||!assignment.goals.includes(record.id)||assignment.item===lead)continue;
              const change={kind:"set_lead",id:record.id,item:assignment.item};
              taskControl(details,"Set lead: "+record.name+" · "+(rows.find(x=>x.item===assignment.item)?.name||assignment.item),
                ready()&&eligibleAncillaryChange(row,change),()=>{
                  if(!lead||confirm("Replace this goal's lead project? Memberships remain."))submitAncillary(row,change);
                });
            }
            const links=row.payload.goalDetails.find(g=>g.id===record.id)?.links;
            if(!Array.isArray(links)){
              const note=document.createElement("p");note.textContent="Existing goal links need review; link edits held.";details.append(note);
            }else{
              taskControl(details,"Add link: "+record.name,ready(),()=>{
                const url=prompt("HTTP(S) link:")?.trim();
                if(!url)return;
                const name=prompt("Link title:",url)?.trim();
                if(!name)return;
                const change={kind:"add_goal_link",id:record.id,link:"gl_"+crypto.randomUUID(),name,url};
                if(!eligibleAncillaryChange(row,change)){alert("Enter a unique HTTP(S) URL and a title of at most 120 characters.");return;}
                submitAncillary(row,change);
              });
              const chats=row.payload.recordState.records.filter(r=>r.id.startsWith("__c:")&&!r.trashed);
              taskControl(details,"Attach saved Chat: "+record.name,
                ready()&&row.payload.recordCreate.chat&&chats.length>0,()=>revealGoalChats(record.id));
              if(goalChatPicker?.goal===record.id&&goalChatPicker.revision===row.revision){
                const picker=goalChatPicker,panel=document.createElement("section"),label=document.createElement("label"),select=document.createElement("select");
                label.textContent="Saved Chat ";select.setAttribute("aria-label","Saved Chat for "+record.name);
                const empty=document.createElement("option");empty.value="";empty.textContent="Choose a saved Chat";select.append(empty);
                for(const source of chats){
                  if(!picker.labels.has(source.id))continue;
                  const option=document.createElement("option");option.value=source.id;option.textContent=picker.labels.get(source.id);select.append(option);
                }
                label.append(select);panel.append(label);
                const command=()=>{
                  const source=chats.find(r=>r.id===select.value);
                  return source?{kind:"attach_goal_chat",id:record.id,link:"gl_"+crypto.randomUUID(),source:source.id,sourceRevision:source.revision}:null;
                };
                const attach=taskControl(panel,"Attach selected Chat: "+record.name,false,()=>{
                  if(!ready()||goalChatPicker!==picker||ancillary.revision!==row.revision)return;
                  const change=command();
                  if(!change||!eligibleAncillaryChange(row,change))return;
                  if(confirm("Attach saved Chat “"+picker.labels.get(change.source)+"” to “"+record.name+"”? Its saved content stays unchanged."))
                    submitAncillary(row,change);
                });
                select.addEventListener("change",()=>{
                  const change=command();attach.disabled=!ready()||!change||!eligibleAncillaryChange(row,change);
                });
                taskControl(panel,"Cancel Chat attachment: "+record.name,ready(),()=>{goalChatPicker=null;paint();});
                details.append(panel);
              }
              for(const link of links){
                const line=document.createElement("div"),caption=document.createElement("span");
                caption.textContent=link.title+" · "+link.kind+(link.off?" · inactive":"");line.append(caption);
                // Text, not injected HTML or a clickable unverified URL.
                const address=document.createElement("small");address.textContent=link.url;line.append(address);
                const change={kind:"set_link_off",id:record.id,link:link.id,off:!link.off};
                taskControl(line,(link.off?"Activate link: ":"Deactivate link: ")+link.title,
                  ready()&&eligibleAncillaryChange(row,change),()=>submitAncillary(row,change));
                if(link.kind==="web"&&!link.linked)taskControl(line,"Edit link: "+link.title,ready(),()=>{
                  const name=prompt("Link title:",link.title);if(name===null)return;
                  const url=prompt("HTTP(S) link:",link.url);if(url===null)return;
                  const edit={kind:"edit_goal_link",id:record.id,link:link.id,name:name.trim(),url:url.trim()};
                  if(!eligibleAncillaryChange(row,edit)){alert("Use a changed title or unique HTTP(S) URL.");return;}
                  submitAncillary(row,edit);
                });
                taskControl(line,"Remove link: "+link.title,ready(),()=>{
                  if(confirm("Detach this reference from the goal? Its original link is retained in the operation receipt; the source Chat or Code record will not change."))
                    submitAncillary(row,{kind:"remove_goal_link",id:record.id,link:link.id});
                });
                details.append(line);
              }
            }
            metadata.append(details);
          }
        }
      }
    }
    for(const r of rows){
      const section=document.createElement("section"),heading=document.createElement("strong");
      heading.textContent=r.name;section.append(heading);
      const enabled=ready()&&r.revision<Number.MAX_SAFE_INTEGER;
      // Only exact mapped projects appear in the association projection.
      // Display the current links; do not reconstruct them from names.
      const metaRow=ancillary,a=metaRow?.payload.assignments.find(x=>x.item===r.item);
      if(a){
        const panel=document.createElement("details"),summary=document.createElement("summary");
        summary.textContent="Goals and groups for "+r.name;panel.append(summary);
        for(const [kind,label,records,values] of [
          ["set_goal","goal",metaRow.payload.goals,a.goals],["set_group","group",metaRow.payload.groups,a.groups]]){
          if(!Array.isArray(records)||!Array.isArray(values)){
            const note=document.createElement("p");note.textContent="Existing "+label+" associations need review.";panel.append(note);continue;
          }
          for(const record of records){
            const on=!values.includes(record.id),change={kind,id:record.id,item:r.item,on};
            const button=taskControl(panel,(on?"Assign ":"Unassign ")+label+": "+record.name+" · "+r.name,
              ready()&&eligibleAncillaryChange(metaRow,change),()=>{
                if(on||confirm("Remove only this association? The goal/group and project records remain."))submitAncillary(metaRow,change);
              });
            if(!eligibleAncillaryChange(metaRow,change))button.title="Association held to preserve lead or visibility dependencies.";
          }
          const unknown=values.filter(id=>!records.some(x=>x.id===id));
          if(unknown.length){const note=document.createElement("p");note.textContent="Unrecognized "+label+" IDs retained: "+unknown.join(", ");panel.append(note);}
        }
        section.append(panel);
      }
      const all=Array.isArray(r.payload.subtasks)?r.payload.subtasks:[];
      const graph=advancedGraph(r,engine,true);
      if(!graph){
        const note=document.createElement("p");note.textContent="Checklist structure needs review; no edits enabled.";section.append(note);list.append(section);continue;
      }
      const candidates=graph.order.filter(id=>graph.active.has(id)).map(id=>graph.byId.get(id));
      const labelOf=t=>typeof t.t==="string"&&t.t?t.t:t.id;
      const permits=(sub,change)=>enabled&&eligibleMixedIntent(r,intentFor(r,sub,change),engine);
      const send=(sub,change)=>submit(r,intentFor(r,sub,change));
      let probe="__wf_add_probe";
      while(graph.byId.has(probe))probe+="_";
      taskControl(section,"Add task: "+r.name,permits(probe,{kind:"add",title:"New task"}),()=>{
        const title=prompt("New checklist task:")?.trim();
        if(title)send(crypto.randomUUID(),{kind:"add",title});
      });
      const repeat={kind:"repeat",value:r.payload.repeatChecklist!==true};
      taskControl(section,(repeat.value?"Enable repeat: ":"Disable repeat: ")+r.name,permits(null,repeat),()=>{
        if(repeat.value||confirm("Disable repetition? Completed run history is retained."))send(null,repeat);
      });
      if(r.payload.repeatChecklist===true){
        const weekly={kind:"weeklySchedule",value:r.payload.nextWeeklyRun==null};
        taskControl(section,(weekly.value?"Enable weekly schedule: ":"Disable weekly schedule: ")+r.name,permits(null,weekly),()=>send(null,weekly));
        taskControl(section,"Start next run: "+r.name,permits(null,{kind:"nextRun"}),()=>{
          if(confirm("Archive this completed run and reopen its active tasks?"))send(null,{kind:"nextRun"});
        });
        if(r.payload.nextWeeklyRun!=null){
          const schedule=document.createElement("p");
          schedule.textContent="Next scheduled run (JST): "+new Date(r.payload.nextWeeklyRun).toLocaleString("en-GB",{timeZone:"Asia/Tokyo"});
          section.append(schedule);
          taskControl(section,"Run due weekly checklist: "+r.name,permits(null,{kind:"scheduledRun"}),()=>{
            if(confirm("Archive the completed run and start the due weekly checklist?"))send(null,{kind:"scheduledRun"});
          });
        }
      }
      const runs=document.createElement("p");runs.textContent="Completed runs retained: "+(r.payload.checklistRuns?.length||0);section.append(runs);
      if(!candidates.length){const note=document.createElement("p");note.textContent="No supported active checklist tasks.";section.append(note);}
      const depths=new Map();
      for(const id of graph.order){
        const node=graph.byId.get(id);depths.set(id,node.parentId==null?0:(depths.get(String(node.parentId))||0)+1);
      }
      for(const t of candidates){
        const group=document.createElement("div");group.dataset.taskId=t.id;
        group.style.margin="6px 0";group.style.paddingInlineStart=Math.min(depths.get(t.id)||0,5)*12+"px";
        const label=labelOf(t);
        const done={kind:"done",value:!t.done};
        const completion=taskControl(group,(t.done?"Reopen: ":"Complete: ")+label,permits(t.id,done),()=>send(t.id,done));
        if(done.value&&!eligibleAdvanced(r,t.id,done,engine))completion.title="Finish nested subtasks first.";
        taskControl(group,"Rename: "+label,permits(t.id,{kind:"edit",fields:{t:"Task"}}),()=>{
          const title=prompt("Rename checklist task:",label)?.trim();
          if(title&&title!==label)send(t.id,{kind:"edit",fields:{t:title}});
        });
        const park={kind:t.lat===true?"unpark":"park"};
        taskControl(group,(t.lat===true?"Return: ":"Park: ")+label,permits(t.id,park),()=>send(t.id,park));
        taskControl(group,"Add subtask: "+label,permits(probe,{kind:"addChild",parentId:t.id,title:"New subtask"}),()=>{
          const title=prompt("New subtask of "+label+":")?.trim();
          if(title)send(crypto.randomUUID(),{kind:"addChild",parentId:t.id,title});
        });
        const parents=[null,...candidates.map(n=>n.id)].filter(parentId=>
          parentId!==(t.parentId??null)&&eligibleAdvanced(r,t.id,{kind:"reparent",parentId},engine));
        if(parents.length){
          const select=document.createElement("select");select.setAttribute("aria-label","New parent for "+label);
          for(const parentId of parents){
            const option=document.createElement("option");option.value=parentId??"";
            option.textContent=parentId===null?"Top level":labelOf(graph.byId.get(parentId));
            select.append(option);
          }
          select.disabled=!enabled;group.append(select);
          taskControl(group,"Move under: "+label,enabled,()=>send(t.id,{kind:"reparent",parentId:select.value||null}));
        }
        // Swap visible siblings only in the complete original ID order.
        // Hidden tombstones and descendants remain represented exactly once.
        const siblings=candidates.filter(n=>(n.parentId??null)===(t.parentId??null));
        const index=siblings.findIndex(n=>n.id===t.id);
        for(const [offset,direction] of [[-1,"up"],[1,"down"]]){
          const neighbor=siblings[index+offset];
          if(!neighbor)continue;
          const ids=all.map(node=>node.id),a=ids.indexOf(t.id),b=ids.indexOf(neighbor.id);
          [ids[a],ids[b]]=[ids[b],ids[a]];
          const change={kind:"reorder",ids};
          taskControl(group,"Move "+direction+": "+label,permits(null,change),()=>send(null,change));
        }
        taskControl(group,"Archive: "+label,permits(t.id,{kind:"archive"}),()=>{
          if(confirm("Archive this task and hide its descendants? All records are retained."))send(t.id,{kind:"archive"});
        });
        // Do not tombstone a branch wrapper from the limited pane.
        taskControl(group,"Remove: "+label,!graph.children.get(t.id).length&&permits(t.id,{kind:"remove"}),()=>{
          if(confirm("Remove this checklist task? Its original record will be retained."))send(t.id,{kind:"remove"});
        });
        section.append(group);
      }
      for(const id of graph.order){
        const t=graph.byId.get(id),change={kind:"restore"};
        if(!t.archived||t.del||!eligibleAdvanced(r,id,change,engine))continue;
        taskControl(section,"Restore: "+labelOf(t),permits(id,change),()=>send(id,change));
      }
      list.append(section);
    }
    if(!online())status.textContent="Offline · mixed-board edits held; pending work retained";
    else if(busy)status.textContent="Synchronizing mixed checklists…";
    else if(error)status.textContent="Mixed checklist held: "+error;
    else if(!handoffState.clear)status.textContent="Review retained legacy evidence before editing.";
    else if(operations.length)status.textContent=isPrivateOp(op)?
      (op.status==="review"?"Private replacement not saved · acknowledge and re-enter if needed":"Private replacement receipt pending · sync to resolve"):
      (op.status==="review"?"Review needed: ":"Pending: ")+(["edit_record","refresh_tapal",...newRecordKinds,...recordLayoutKinds,...specialKinds,...goalLinkKinds,...extraKinds,...wishKinds,...activityKinds].includes(op?.intent?.change?.kind)?"Private record draft retained; sync or review before continuing.":JSON.stringify(op));
    else status.textContent="Mixed checklist ready · other records retained";
  }
  sync.onclick=()=>run();
  review.onclick=()=>{if(!review.disabled&&!review.hidden){
    const observed=copy(handoffState.rows);
    run(async()=>{await handoff.review(observed);handoffState=await handoff.capture();});
  }};
  keep.onclick=()=>{if(!keep.disabled&&!keep.hidden&&confirm(isPrivateOp(operations[0])?
    "Acknowledge that this private replacement was not saved? The original operation is sealed; re-enter the value if needed.":
    "Keep the confirmed task and discard this reviewed checklist intent?")){
    const id=operations[0].id;
    run(async()=>{
      const op=operations.find(o=>o.id===id),row=op&&(op.item===ANCILLARY?ancillary:rows.find(r=>r.item===op.item));
      if(!handoffState.clear||!(isChecklistOp(op)||isAncillaryOp(op)||isPrivateOp(op))||op.status!=="review"||!row)throw Error("Review changed");
      if(isPrivateOp(op))await privateQueue.resolveReview(id,row.revision,false);
      else if(isAncillaryOp(op))await ancillaryQueue.resolveReview(id,row.revision,false);
      else await tasks.review(id,row.revision,false);
    });
  }};
  const wake=()=>{if(inScope()){recordLabels=null;recordEditor=null;recordLayout=null;privateEditor=null;specialDetails=null;boardExtras=null;wishlist=null;boardActivity=null;calendarSchedule=null;sphereDetails=null;flowDetails=null;goalChatPicker=null;if(online())run();else paint();}};
  window.addEventListener("online",wake);window.addEventListener("offline",wake);
  run();
  return Object.freeze({refresh:()=>run(),pendingCount:()=>operations.length+(handoffState.clear?0:1),
    dispose(){disposed=true;recordLabels=null;recordEditor=null;recordLayout=null;privateEditor=null;specialDetails=null;boardExtras=null;wishlist=null;boardActivity=null;calendarSchedule=null;sphereDetails=null;flowDetails=null;goalChatPicker=null;window.removeEventListener("online",wake);window.removeEventListener("offline",wake);host.replaceChildren();}});
}

export function createMountedRevisionView({client,owner,board,epoch,token,current,host,engine,
    online=()=>navigator.onLine,trustedCC}) {
  if(!uuid(owner)||!uuid(epoch)||!text(board)||!text(token)||!host||!engine)throw Error("Verified mount context required");
  let snapshot,operations=[],handoffState={clear:false,rows:[]},error="",busy=false,disposed=false,mounted=false,again=false;
  let display,actions,timer;
  const inScope=()=>!disposed&&current();
  const guard=()=>{if(!inScope())throw Error("Account, board or enrollment changed");};
  const handoff=openLegacyHandoff({owner,board,epoch,current:inScope});
  const rawScope={client,owner,board,epoch,token,current:inScope};
  const protectionHeld=()=>{try{return ["held","mixed"].includes(localStorage.getItem(protectionKey(owner,board)));}catch{return true;}};
  const mutation=new Set(["complete","edit_task","edit_advanced","change_lifecycle","apply_roadmap"]);
  const guardedClient={rpc(name,args){return {async setHeader(header,value){
    guard();
    if(header!=="Authorization"||value!=="Bearer "+token)throw Error("Unpinned revision credential");
    if(mutation.has(name)){
      if(!online()||!snapshot||snapshot.payload.unsupported||protectionHeld())throw Error("Board is not ready for revision writes");
      const admission=await resolveBoardAccess(rawScope,online);
      guard();
      if(admission.mode!=="revision"||admission.epoch!==epoch)throw Error("Revision scope changed; retained edit is held");
      handoff.assertClear();
    }
    const result=await client.rpc(name,args).setHeader(header,value);
    guard();return result;
  }};}};
  const scope={...rawScope,client:guardedClient,combined:true};
  const queue=openTaskOutbox(owner,board,async()=>{throw Error("Mount coordinator cannot send untyped work");},epoch,{single:true});
  const lifecycle=openRevisionLifecycle(scope);
  const tasks=openRevisionCompletion({...scope,allowEdits:true,allowAdvanced:true,engine});
  const allowedOp=o=>object(o)&&uuid(o.id)&&version(o.base)&&o.base<Number.MAX_SAFE_INTEGER&&!o.batch&&
    ["pending","review"].includes(o.status)&&
    (o.item==="__lifecycle"?o.intent?.field==="lifecycle":
      item(o.item)&&["done","edit","advanced"].includes(o.intent?.field));
  const ready=()=>inScope()&&!busy&&!error&&!protectionHeld()&&handoffState.clear&&operations.length===0&&!!snapshot&&!snapshot.payload.unsupported;
  const boardBase=()=>ready()?snapshot.revision:null;
  function entry(key){
    const e=snapshot?.payload?.entries[key];
    return e&&!e.removed&&!snapshot.payload.closed?e:null;
  }
  const editable=key=>ready()&&!!advancedGraph(entry(key),engine,true);
  const taskBase=key=>editable(key)?entry(key).revision:null;

  async function load(){
    const q=await queue.inspect();guard();
    if(!object(q)||!Array.isArray(q.snapshots)||!Array.isArray(q.operations))throw Error("Retained queue format needs review");
    operations=q.operations;
    snapshot=q.snapshots.find(s=>s.item==="__lifecycle");
    if(snapshot&&!validLifecycleSnapshot(snapshot))throw Error("Saved board snapshot needs review");
  }
  async function pullBoard(){
    const admitted=await discoverRevisionScope(rawScope,online);
    if(admitted.epoch!==epoch)throw Error("Enrollment changed; reopen this board before syncing");
    const saved=await lifecycle.pull();
    guard();
    // The lifecycle read is one server snapshot of all entry revisions.
    // Save each observation to the existing task queue, never invent a base.
    for(const [key,e] of Object.entries(saved.payload.entries)){
      if(e.removed||saved.payload.closed)continue;
      const old=(await queue.inspect()).snapshots.find(s=>s.item===key);
      if(old&&(old.revision>e.revision||old.revision===e.revision&&canonical(old.payload)!==canonical(e.payload)))
        throw Error("Board and task observations differ; refresh before editing");
      await queue.observe(key,e.revision,e.payload);
    }
    guard();await load();
  }
  async function drain(){
    if(!handoffState.clear||snapshot?.payload.unsupported||!operations.length)return;
    if(operations.length!==1||!allowedOp(operations[0]))throw Error("Retained operations need compatible recovery");
    const op=operations[0];
    if(op.status!=="pending")return;
    if(op.item==="__lifecycle")await lifecycle.sync();
    else await tasks.sync(op.item);
    await pullBoard();
  }
  function due(){
    if(!snapshot||snapshot.payload.closed||snapshot.payload.unsupported)return null;
    for(const key of Object.keys(snapshot.payload.entries)){
      const e=entry(key);
      if(e&&eligibleAdvanced(e,null,{kind:"scheduledRun"},engine))return {key,base:e.revision};
    }
    return null;
  }
  async function run(action){
    if(!inScope())return false;
    if(busy){if(!action)again=true;return false;}
    busy=true;error="";let accepted=false;paint();
    try{
      handoffState=await handoff.capture();guard();
      if(action){if(protectionHeld())throw Error("Board access is held");await action();accepted=true;}
      do{
        again=false;await load();
        if(!online()&&protectionHeld())throw Error("Board access is held; connect to verify enrollment");
        if(online()){
          await pullBoard();await drain();await load();
          const next=handoffState.clear&&!operations.length&&due();
          if(next){
            handoff.assertClear();
            await tasks.enqueueAdvanced(next.key,next.base,null,{kind:"scheduledRun"});
            await load();await drain();
          }
        }
      }while(again&&inScope());
    }catch(e){
      error=String(e?.message||e);
      try{if(inScope())await load();}catch{snapshot=undefined;}
    }finally{busy=false;if(inScope()){paint();if(again){again=false;run();}}}
    return accepted&&inScope();
  }
  function lifecycleCommand(base,c){
    if(base===null||base!==boardBase())return Promise.resolve(false);
    const e=snapshot.payload.entries[c.item];
    const change={...c,...(e&&!["create_project","create_board","close_board"].includes(c.kind)?{entryBase:e.revision}:{})};
    if(!eligibleLifecycle(snapshot,change))return Promise.resolve(false);
    return run(()=>{handoff.assertClear();return lifecycle.enqueue(base,change);});
  }
  function edit(key,base,sub,change){
    const e=entry(key);
    if(base===null||base!==taskBase(key)||!e||!eligibleAdvanced(e,sub,change,engine))return Promise.resolve(false);
    return run(()=>{
      handoff.assertClear();
      if(change.kind==="done"&&eligible(e,sub,change.value))return tasks.enqueue(key,base,sub,change.value);
      if(eligibleEdit(e,sub,change))return tasks.enqueueEdit(key,base,sub,change);
      return tasks.enqueueAdvanced(key,base,sub,change);
    });
  }
  // A2B-8 adapter reuses the same confirmed board and handoff gates. It
  // does not start a live sender or claim that the hosted hub is qualified.
  const roadmap=openRevisionRoadmap({...scope,refresh:pullBoard});
  const roadmapWriter=Object.freeze({
    async observe(key,sub){if(!ready())throw Error("Board needs review");handoff.assertClear();return roadmap.observe(key,sub);},
    async handle(intent){
      if(!ready()||!online())return {defer:"Board needs revision or legacy handoff review"};
      let answer={defer:"Roadmap confirmation pending"};
      await run(async()=>{
        handoff.assertClear();
        answer=await roadmap.handle(intent);
      });
      return inScope()?answer:{defer:"Account or board changed"};
    }
  });
  // Only a trusted test-host/server adapter can be supplied. The normal
  // browser Auth client is deliberately never reused as a CC credential.
  const cc=trustedCC&&openRevisionCC({client:trustedCC,board,epoch,current:inScope});
  const ccWriter=cc&&Object.freeze({async reflectBoard(){
    if(!ready()||!online())return {status:"review"};
    let answer={status:"review"};
    await run(async()=>{handoff.assertClear();answer=await cc.reflectBoard();});
    return inScope()?answer:{status:"review"};
  }});

  function element(tag,label,id){
    const el=document.createElement(tag);el.textContent=label||"";
    if(id)el.id=id;if(tag==="button")el.type="button";host.append(el);return el;
  }
  host.replaceChildren();
  element("b","Revision-aware board");
  const status=element("output","Verifying enrollment…","revision-mount-status");
  status.setAttribute("aria-live","polite");
  const sync=element("button","Sync board"),create=element("button","Create reserved board"),
    add=element("button","Add project"),close=element("button","Close board"),
    keep=element("button","Keep saved board"),review=element("button","Keep saved board; retain legacy evidence");
  const evidence=element("details","","revision-handoff-evidence");
  const summary=document.createElement("summary");summary.textContent="Retained legacy evidence (read-only)";
  const raw=document.createElement("textarea");raw.readOnly=true;raw.rows=6;raw.setAttribute("aria-label","Original legacy evidence");
  raw.style.width="100%";evidence.append(summary,raw);
  const projects=element("div","","revision-mount-projects");
  function paint(){
    if(!mounted||!inScope())return;
    const p=snapshot?.payload;
    display(board,p);
    sync.disabled=busy;
    create.disabled=!ready()||!eligibleLifecycle(snapshot,{kind:"create_board"});
    add.disabled=!ready()||!p?.created||!!p.closed;
    close.disabled=!ready()||!eligibleLifecycle(snapshot,{kind:"close_board"});
    keep.hidden=!(operations.length===1&&allowedOp(operations[0])&&operations[0].status==="review");
    keep.disabled=busy||!!error||!online()||!handoffState.clear||!snapshot;
    review.hidden=handoffState.clear||!handoffState.rows;
    review.disabled=busy||!!error||!online()||!snapshot;
    evidence.hidden=!handoffState.captures;
    raw.value=JSON.stringify(handoffState.history||handoffState.rows,null,2);
    projects.replaceChildren();
    if(p?.created&&!p.closed)for(const [key,m] of Object.entries(p.projects)){
      const e=p.entries[key],b=document.createElement("button");b.type="button";
      b.textContent=(e.removed?"Restore ":"Open ")+m.name;
      b.disabled=e.removed?!ready():busy;
      b.onclick=()=>{if(!inScope())return;e.removed?lifecycleCommand(boardBase(),{kind:"restore_project",item:key}):actions.open(key);};
      projects.append(b);
    }
    if(busy)status.textContent="Synchronizing board…";
    else if(error)status.textContent="Revision sync held: "+error;
    else if(!snapshot)status.textContent="Connect to verify and load the saved board.";
    else if(p.unsupported)status.textContent="Read-only: board contains records not covered by this mount candidate.";
    else if(!handoffState.clear)status.textContent="Review retained legacy evidence before editing. Original queues remain unchanged.";
    else if(operations.length)status.textContent=(operations[0].status==="review"?"Review needed. Saved board revision ":"Edit saved on this device. Pending at board revision ")+snapshot.revision+
      ". Retained: "+JSON.stringify(operations.map(o=>({item:o.item,base:o.base,intent:o.intent,status:o.status,reason:o.reason})));
    else status.textContent=(p.closed?"Board closed · revision ":!p.created?"Reserved board · revision ":online()?"Synced · board revision ":"Offline · saved board revision ")+snapshot.revision;
  }
  const wake=()=>run();
  return Object.freeze({
    lifecycleEnabled:true,advancedEnabled:true,editEnabled:true,board,roadmapWriter,...(ccWriter?{ccWriter}:{}),
    revision:boardBase,command:lifecycleCommand,editRevision:taskBase,edit,
    supportsCompletion:key=>editable(key)&&!!advancedGraph(entry(key),engine)?.active.size,
    supportsAdvanced:key=>!!advancedGraph(entry(key),engine,true),
    supportsRepeat:key=>entry(key)?.payload.repeatChecklist===true,
    complete(key,sub,done,base){return edit(key,base,sub,{kind:"done",value:done});},
    archive(key,sub,value,base){return edit(key,base,sub,{kind:value?"archive":"restore"});},
    runControls(key){
      const e=entry(key);
      if(!e||!advancedGraph(e,engine,true))return null;
      return {repeat:e.payload.repeatChecklist===true,weekly:!!e.payload.nextWeeklyRun,
        count:e.payload.checklistRuns?.length||0,next:e.payload.nextWeeklyRun||null,
        canRepeat:editable(key)&&eligibleAdvanced(e,null,{kind:"repeat",value:e.payload.repeatChecklist!==true},engine),
        canWeekly:editable(key)&&eligibleAdvanced(e,null,{kind:"weeklySchedule",value:!e.payload.nextWeeklyRun},engine),
        canNext:editable(key)&&eligibleAdvanced(e,null,{kind:"nextRun"},engine)};
    },
    canCreateBoard:()=>ready()&&eligibleLifecycle(snapshot,{kind:"create_board"}),
    canCloseBoard:()=>ready()&&eligibleLifecycle(snapshot,{kind:"close_board"}),
    refresh:wake,pendingCount:()=>operations.length+(handoffState.clear?0:1),
    mountLifecycle(update,controls){
      if(mounted||disposed)throw Error("Revision mount already used");
      display=update;actions=controls;mounted=true;
      sync.onclick=wake;create.onclick=()=>actions.createBoard();add.onclick=()=>actions.add("app");close.onclick=()=>actions.closeBoard(board);
      review.onclick=()=>{if(!review.disabled&&snapshot&&online()){
        const observed=copy(handoffState.rows);
        run(async()=>{await handoff.review(observed);handoffState=await handoff.capture();});
      }};
      keep.onclick=()=>{if(!keep.disabled&&!keep.hidden){
        const op=operations[0],base=op.item==="__lifecycle"?snapshot.revision:entry(op.item)?.revision;
        if(version(base))run(()=>queue.resolveReview(op.id,base,false));
      }};
      window.addEventListener("online",wake);window.addEventListener("offline",wake);
      timer=setInterval(()=>{if(online()&&!document.hidden&&!busy)run();},60000);
      run();
    },
    dispose(){
      if(disposed)return;disposed=true;clearInterval(timer);
      window.removeEventListener("online",wake);window.removeEventListener("offline",wake);
      snapshot=undefined;operations=[];host.replaceChildren();
    }
  });
}
