// A2B-7: explicitly opted-in lifecycle client for the isolated enrolled
// board. Shares the epoch-scoped durable queue with the flat task writer.
// No production discovery, enrollment, or legacy payload fallback.
import {openTaskOutbox} from "./wf-revision-outbox.mjs";

const KEY="__lifecycle";
const uuid=x=>typeof x==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const object=x=>!!x && typeof x==="object" && !Array.isArray(x);
const version=x=>Number.isSafeInteger(x)&&x>=0;
const item=x=>typeof x==="string"&&/^(app|study|office):.+$/.test(x);
const keys=(o,ks)=>object(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const text=x=>typeof x==="string"&&!!x.trim();
const canonical=x=>Array.isArray(x)?"["+x.map(canonical).join(",")+"]":object(x)?
  "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canonical(x[k])).join(",")+"}":JSON.stringify(x);
const copy=x=>JSON.parse(JSON.stringify(x));

export function validLifecycleSnapshot(s) {
  if(!version(s?.revision)||!object(s?.payload))return false;
  const p=s.payload;
  if(typeof p.created!=="boolean"||typeof p.closed!=="boolean"||typeof p.unsupported!=="boolean"||
     p.created!==(s.revision>0)||p.closed&&!p.created||!object(p.projects)||!object(p.entries))return false;
  const ids=Object.keys(p.projects);
  return ids.length===Object.keys(p.entries).length&&
    (p.created||(!ids.length&&!p.unsupported))&&ids.every(id=>{
      const m=p.projects[id],e=p.entries[id];
      return item(id)&&object(m)&&m.id===id&&text(m.name)&&text(m.group)&&object(e)&&
        version(e.revision)&&e.revision>0&&typeof e.removed==="boolean"&&object(e.payload)&&(!p.closed||e.removed);
    });
}

export function validLifecycleChange(c) {
  if(!object(c))return false;
  if(c.kind==="create_board"||c.kind==="close_board")return keys(c,["kind"]);
  if(!item(c.item))return false;
  if(c.kind==="create_project")return keys(c,["kind","item","name","group"])&&text(c.name)&&text(c.group);
  if(!version(c.entryBase)||c.entryBase===0)return false;
  if(c.kind==="remove_project"||c.kind==="restore_project")return keys(c,["kind","item","entryBase"]);
  if(!["edit_project","edit_entry"].includes(c.kind)||!keys(c,["kind","item","entryBase","fields"])||
     !object(c.fields)||!Object.keys(c.fields).length)return false;
  return Object.entries(c.fields).every(([k,v])=>c.kind==="edit_project"?
    ["name","group"].includes(k)&&text(v):
    (["notes","objective"].includes(k)&&typeof v==="string")||
    (["active","arch","upd"].includes(k)&&typeof v==="boolean")||
    (k==="pri"&&[null,"H","M","L"].includes(v)));
}

export function eligibleLifecycle(s,c) {
  if(!validLifecycleSnapshot(s)||!validLifecycleChange(c)||s.payload.closed||
     s.revision>=Number.MAX_SAFE_INTEGER)return false;
  const p=s.payload;
  if(c.kind==="create_board")return !p.created;
  if(!p.created)return false;
  if(c.kind==="close_board")return !p.unsupported&&Object.values(p.entries).every(e=>e.revision<Number.MAX_SAFE_INTEGER);
  const e=p.entries[c.item];
  if(c.kind==="create_project")return !Object.hasOwn(p.projects,c.item)&&!e;
  if(!e||e.revision!==c.entryBase||e.revision>=Number.MAX_SAFE_INTEGER)return false;
  return c.kind==="restore_project"?e.removed:!e.removed;
}

export function openRevisionLifecycle({client,owner,board,epoch,token,current,combined=false}) {
  if(!uuid(owner)||!uuid(epoch)||!text(board)||typeof current!=="function")throw Error("Verified lifecycle scope required");
  const scope=Object.freeze({owner,board,epoch,token});
  const guard=()=>{if(!current(scope))throw Error("Lifecycle account, board or enrollment changed");};
  async function rpc(name,args) {
    guard();
    if(!client||!text(token))throw Error("Connect with the verified account");
    const reply=await client.rpc(name,args).setHeader("Authorization","Bearer "+token);
    guard();
    if(!reply||reply.error||!Array.isArray(reply.data)||reply.data.length!==1||!object(reply.data[0]))
      throw Error("Lifecycle endpoint unavailable; retained edit was not discarded");
    return reply.data[0];
  }
  let queue;
  async function pull() {
    const row=await rpc("read_lifecycle",{p_board:board});
    if(row.epoch!==epoch||!validLifecycleSnapshot(row))throw Error("Lifecycle snapshot or enrollment could not be confirmed");
    const old=(await queue.inspect()).snapshots.find(s=>s.item===KEY);
    guard();
    if(old&&(old.revision>row.revision||(old.revision===row.revision&&canonical(old.payload)!==canonical(row.payload))))
      throw Error("Lifecycle snapshot mismatch; retained evidence kept");
    await queue.observe(KEY,row.revision,row.payload);
    guard();
    return {item:KEY,revision:row.revision,payload:copy(row.payload)};
  }
  function supported(op) {
    return op.item===KEY&&!op.batch&&uuid(op.id)&&version(op.base)&&
      op.base<Number.MAX_SAFE_INTEGER&&keys(op.intent,["field","change"])&&
      op.intent.field==="lifecycle"&&validLifecycleChange(op.intent.change)&&["pending","review"].includes(op.status);
  }
  queue=openTaskOutbox(owner,board,async op=>{
    guard();
    if(op.owner!==owner||op.board!==board||op.epoch!==epoch||!supported(op)||op.status!=="pending")
      throw Error("Retained edit needs a compatible writer");
    const result=await rpc("change_lifecycle",{p_board:board,p_epoch:epoch,p_operation:op.id,p_base:op.base,p_change:op.intent.change});
    if(["applied","replayed"].includes(result.status)) {
      if(result.version!==op.base+1)throw Error("Unconfirmed lifecycle acknowledgment");
      if((await pull()).revision<result.version)throw Error("Committed board revision is not yet observable");
    } else if(!(["conflict","blocked","id-reused"].includes(result.status)&&version(result.version))&&
              !(["missing","refused"].includes(result.status)&&result.version===null))
      throw Error("Unrecognized lifecycle outcome");
    guard();
    return result;
  },epoch,{single:combined});
  async function inspect() {
    guard();
    const state=await queue.inspect();
    guard();
    if(state.operations.length>1||state.operations.some(o=>!supported(o)))
      throw Error("Other retained edits need their compatible writer; no lifecycle write was sent");
    return {snapshot:state.snapshots.find(s=>s.item===KEY),operations:state.operations};
  }
  async function enqueue(base,change) {
    const state=await inspect();
    if(state.snapshot?.revision!==base||!eligibleLifecycle(state.snapshot,change)||state.operations.length)
      throw Error("Lifecycle edit is not eligible at the displayed revision");
    const id=await queue.enqueue(KEY,base,{field:"lifecycle",change:copy(change)});
    guard();
    return id;
  }
  async function sync() {
    await inspect();
    await pull();
    await queue.flush(combined ? op=>op.item===KEY && !op.batch : undefined);
    return pull();
  }
  async function discard(id,base) {
    const state=await inspect();
    if(state.snapshot?.revision!==base||!state.operations.some(o=>o.id===id&&o.status==="review"))
      throw Error("Refresh the saved board before resolving the conflict");
    // A lifecycle retry may change entry membership or its preconditions.
    // Never silently rebase it; a user must make a fresh, visible decision.
    await queue.resolveReview(id,base,false);
    guard();
  }
  return Object.freeze({pull,inspect,enqueue,sync,discard});
}
