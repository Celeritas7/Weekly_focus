// A2B: reusable transport for the narrow enrolled flat-completion contract.
// NOT loaded by the ordinary production shell. The caller supplies a verified
// enrollment and a scope predicate tied to the authenticated app lifecycle.
// The RPC client must be configured for the reviewed endpoint namespace.
import {openTaskOutbox} from "./wf-revision-outbox.mjs";

const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const itemKey = v => typeof v === "string" && /^(app|study|office):.+$/.test(v);
const object = v => !!v && typeof v === "object" && !Array.isArray(v);
const version = v => Number.isSafeInteger(v) && v > 0;
const copy = v => JSON.parse(JSON.stringify(v));
const canonical = v => Array.isArray(v) ? "[" + v.map(canonical).join(",") + "]"
  : object(v) ? "{" + Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",") + "}"
  : JSON.stringify(v);
const refusals = new Set(["conflict","blocked","missing","refused","id-reused","missing-precondition"]);

function flatTasks(snapshot,allowEmpty=false) {
  const p=snapshot?.payload;
  if (!object(p) || (p.taskSchemaVersion!==undefined && p.taskSchemaVersion!==1) ||
      (p.repeatChecklist!==undefined && p.repeatChecklist!==false) || p.nextWeeklyRun!=null) return null;
  const tasks=allowEmpty && p.subtasks==null ? [] : p.subtasks;
  if (!Array.isArray(tasks)) return null;
  const seen=new Set();
  for (const t of tasks) {
    if (!object(t) || typeof t.id!=="string" || !t.id || seen.has(t.id) ||
        typeof t.done!=="boolean" || t.parentId!=null || t.occurrenceId!=null ||
        (t.archived!=null && t.archived!==false) || (t.del!=null && typeof t.del!=="boolean") ||
        (t.u!=null && (!Number.isSafeInteger(t.u) || t.u<0 || t.u>=Number.MAX_SAFE_INTEGER))) return null;
    seen.add(t.id);
  }
  return tasks;
}
const subId=x=>typeof x==="string" && !!x;
export function eligible(snapshot,sub,done) {
  if (!subId(sub) || typeof done!=="boolean") return false;
  const t=flatTasks(snapshot)?.find(t=>t.id===sub);
  return !!t && t.del!==true && t.src==null;
}
const keys=(x,expected)=>object(x) && Object.keys(x).length===expected.length && expected.every(k=>Object.hasOwn(x,k));
function validDate(v,time) {
  if (v==="") return true;
  if (typeof v!=="string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}(T([01][0-9]|2[0-3]):[0-5][0-9])?$/.test(v) ||
      (!time && v.length!==10) || v.startsWith("0000-")) return false;
  const d=new Date(v.slice(0,10)+"T00:00:00Z");
  return !Number.isNaN(+d) && d.toISOString().slice(0,10)===v.slice(0,10);
}
export function validEdit(sub,change) {
  if (!object(change)) return false;
  switch(change.kind) {
    case "add": return subId(sub) && keys(change,["kind","title"]) && typeof change.title==="string" && !!change.title.trim();
    case "remove": case "park": case "unpark": return subId(sub) && keys(change,["kind"]);
    case "reorder": return sub===null && keys(change,["kind","ids"]) && Array.isArray(change.ids) &&
      change.ids.every(subId) && new Set(change.ids).size===change.ids.length;
    case "edit": {
      const f=change.fields;
      if (!subId(sub) || !keys(change,["kind","fields"]) || !object(f) || !Object.keys(f).length) return false;
      return Object.entries(f).every(([k,v])=>{
        switch(k) {
          case "t": return typeof v==="string" && !!v.trim();
          case "loc": return typeof v==="string";
          case "when": return validDate(v,true);
          case "rv": return validDate(v,false);
          case "md": return ["b","p","o"].includes(v);
          case "urg": case "dl": return typeof v==="boolean";
          case "tag": return [null,"","ca","cd","cw","td"].includes(v);
          case "ctx": return Array.isArray(v) && v.every(s=>typeof s==="string" && !!s.trim()) && new Set(v).size===v.length;
          default: return false;
        }
      });
    }
    default:return false;
  }
}
export function eligibleEdit(snapshot,sub,change) {
  if (!validEdit(sub,change)) return false;
  const tasks=flatTasks(snapshot,change.kind==="add");
  if (!tasks) return false;
  if (change.kind==="reorder") return tasks.length===change.ids.length &&
    tasks.every(t=>t.src==null && change.ids.includes(t.id));
  const t=tasks.find(t=>t.id===sub);
  if (change.kind==="add") return !t;
  if (!t || t.del===true || t.src!=null) return false;
  if (change.kind==="edit") {
    const f=change.fields,next={...t,...f};
    if ((Object.hasOwn(f,"when")||Object.hasOwn(f,"dl")) && next.dl===true && !next.when) return false;
    if (Object.hasOwn(f,"rv") && next.rv && next.lat!==true) return false;
  }
  return true;
}

// Advanced validation uses the same existing pure task engine as the UI.
// The server independently validates the raw graph, identities and clocks.
export function advancedGraph(snapshot,engine,allowEmpty=false) {
  const p=snapshot?.payload;
  if (!object(p) || !engine || (p.taskSchemaVersion!==undefined && p.taskSchemaVersion!==1) ||
      (p.repeatChecklist!==undefined && typeof p.repeatChecklist!=="boolean") ||
      (p.nextWeeklyRun!=null && (p.repeatChecklist!==true || !version(p.nextWeeklyRun))) ||
      (p.checklistRuns!==undefined && !Array.isArray(p.checklistRuns))) return null;
  const tasks=allowEmpty && p.subtasks==null ? [] : p.subtasks;
  if (!Array.isArray(tasks)) return null;
  const seen=new Set();
  for (const t of tasks) {
    if (!object(t) || !subId(t.id) || seen.has(t.id) || typeof t.done!=="boolean" ||
        (t.parentId!=null && !subId(t.parentId)) || t.src!=null || t.occurrenceId!=null ||
        (t.archived!=null && typeof t.archived!=="boolean") ||
        (t.del!=null && typeof t.del!=="boolean") ||
        (t.u!=null && (!Number.isSafeInteger(t.u) || t.u<0 || t.u>=Number.MAX_SAFE_INTEGER))) return null;
    seen.add(t.id);
  }
  const graph=engine.analyze(tasks);
  return graph.issues.length ? null : graph;
}
export function validAdvanced(sub,c) {
  if (validEdit(sub,c)) return true;
  if (!object(c)) return false;
  switch(c.kind) {
    case "done": return subId(sub)&&keys(c,["kind","value"])&&typeof c.value==="boolean";
    case "addChild": return subId(sub)&&keys(c,["kind","title","parentId"])&&typeof c.title==="string"&&!!c.title.trim()&&subId(c.parentId);
    case "reparent": return subId(sub)&&keys(c,["kind","parentId"])&&(c.parentId===null||subId(c.parentId));
    case "archive": case "restore": return subId(sub)&&keys(c,["kind"]);
    case "repeat": case "weeklySchedule": return sub===null&&keys(c,["kind","value"])&&typeof c.value==="boolean";
    case "nextRun": case "scheduledRun": return sub===null&&keys(c,["kind"]);
    default:return false;
  }
}
export function eligibleAdvanced(snapshot,sub,c,engine) {
  if (!validAdvanced(sub,c)) return false;
  const g=advancedGraph(snapshot,engine,c.kind==="add"),p=snapshot?.payload;
  if(!g)return false;
  const t=g.byId.get(sub),leaf=g.order.some(id=>g.active.has(id)&&!g.children.get(id).length);
  const full=leaf&&g.order.every(id=>!g.active.has(id)||g.byId.get(id).done);
  switch(c.kind) {
    case "repeat":return !c.value||leaf;
    case "weeklySchedule":return p.repeatChecklist===true&&(!c.value||leaf);
    case "nextRun":return p.repeatChecklist===true&&full;
    // The server is the authority on due time. The UI can conservatively
    // request a check only when its observed schedule looks due.
    case "scheduledRun":return p.repeatChecklist===true&&full&&version(p.nextWeeklyRun)&&p.nextWeeklyRun<=Date.now();
    case "add":return !t;
    case "addChild":return !t&&g.active.has(c.parentId);
    case "reorder":return c.ids.length===g.nodes.length&&g.nodes.every(n=>c.ids.includes(n.id));
    case "restore":return !!t&&!t.del&&t.archived===true&&(t.parentId==null||g.active.has(t.parentId));
    default:if(!t||!g.active.has(sub))return false;
  }
  if(c.kind==="done")return !c.value||engine.completion(p.subtasks,sub).allowed;
  if(c.kind==="reparent")return engine.command(p.subtasks,{type:"reparent",id:sub,parentId:c.parentId}).ok;
  if(c.kind==="edit") {
    const f=c.fields,next={...t,...f};
    if ((Object.hasOwn(f,"when")||Object.hasOwn(f,"dl")) && next.dl===true && !next.when) return false;
    if (Object.hasOwn(f,"rv") && next.rv && next.lat!==true) return false;
  }
  return true;
}
// Explicit opt-in: narrower views must never dispatch a retained operation
// outside their capability just because they share the durable queue.
export function openRevisionCompletion({client, owner, board, epoch, token, current, allowEdits=false, allowAdvanced=false, engine, combined=false}) {
  if (!uuid(owner) || typeof board !== "string" || !board.trim() || !uuid(epoch) ||
      typeof current !== "function") throw Error("Verified account, board and enrollment required");
  const scope = Object.freeze({owner,board,epoch,token});
  function assertScope() {
    if (!current(scope)) throw Error("Revision account, board or enrollment changed");
  }
  async function rpc(name, params) {
    assertScope();
    if (!client || typeof token !== "string" || !token) throw Error("Connect with the verified account");
    // Pin the original token; a refreshed global client or switched account
    // must never send an old operation using different credentials.
    const result = await client.rpc(name,params).setHeader("Authorization","Bearer "+token);
    assertScope();
    if (!result || result.error) throw Error("Revision endpoint unavailable; retained edit was not discarded");
    if (!Array.isArray(result.data) || result.data.length !== 1 || !object(result.data[0]))
      throw Error("Revision response missing or ambiguous");
    return result.data[0];
  }
  let queue;
  async function pull(item) {
    if (!itemKey(item)) throw Error("Invalid task identity");
    const row = await rpc("read_entry",{p_board:board,p_item:item});
    if (row.epoch !== epoch || !version(row.revision) || !object(row.payload))
      throw Error("Enrollment or revision could not be confirmed");
    const existing = (await queue.inspect()).snapshots.find(s=>s.item===item);
    assertScope();
    if (existing && (existing.revision > row.revision ||
        (existing.revision === row.revision && canonical(existing.payload)!==canonical(row.payload))))
      throw Error("Revision snapshot mismatch; retained evidence kept");
    await queue.observe(item,row.revision,row.payload);
    assertScope();
    return {item,revision:row.revision,payload:copy(row.payload)};
  }
  queue = openTaskOutbox(owner,board,async op=>{
    assertScope();
    // Refuse unsupported or malformed retained operations. There is no
    // fallback to whole-row writes, batch endpoints, or another epoch.
    const intent=op.intent;
    if (op.owner!==owner || op.board!==board || op.epoch!==epoch || op.batch ||
        !uuid(op.id) || !itemKey(op.item) || !version(op.base) || op.base>=Number.MAX_SAFE_INTEGER ||
        !keys(intent,["field","sub","value"]))
      throw Error("Retained operation needs review");
    const args={p_board:board,p_item:op.item,p_epoch:epoch,p_operation:op.id,p_base:op.base,p_sub:intent.sub};
    let result;
    if (intent.field==="done" && subId(intent.sub) && typeof intent.value==="boolean")
      result=await rpc("complete",{...args,p_done:intent.value});
    else if (allowEdits===true && intent.field==="edit" && validEdit(intent.sub,intent.value))
      result=await rpc("edit_task",{...args,p_change:intent.value});
    else if (allowAdvanced===true && intent.field==="advanced" && validAdvanced(intent.sub,intent.value))
      result=await rpc("edit_advanced",{...args,p_change:intent.value});
    else throw Error("Retained operation needs an edit-capable review");
    if (result.status==="applied" || result.status==="replayed") {
      if (result.version!==op.base+1) throw Error("Unconfirmed revision acknowledgment");
      // Persist a fresh authoritative read before the outbox may dequeue.
      // A lost response, failed read or local write leaves the exact operation
      // available for idempotent retry, without guessing the new state.
      const saved=await pull(op.item);
      if (saved.revision<result.version) throw Error("Committed revision is not yet observable");
    } else if (!refusals.has(result.status) ||
        (["conflict","blocked","id-reused"].includes(result.status) && !version(result.version)) ||
        (["missing","refused","missing-precondition"].includes(result.status) && result.version!==null))
      throw Error("Unrecognized revision outcome");
    assertScope();
    return result;
  },epoch,{single:combined});

  async function inspect() {
    assertScope();
    const state=await queue.inspect();
    assertScope();
    return state;
  }
  async function enqueue(item, base, sub, done) {
    if (!itemKey(item) || !version(base)) throw Error("Load the saved task before editing");
    const state=await inspect(), snapshot=state.snapshots.find(s=>s.item===item);
    if (snapshot?.revision!==base || !eligible(snapshot,sub,done))
      throw Error("Task is not eligible at the displayed revision");
    const id=await queue.enqueue(item,base,{field:"done",sub,value:done});
    assertScope();
    return id;
  }
  async function enqueueEdit(item,base,sub,change) {
    if (allowEdits!==true || !itemKey(item) || !version(base) || !validEdit(sub,change))
      throw Error("Task edit is not eligible at the displayed revision");
    const retained=copy(change);
    const state=await inspect(),snapshot=state.snapshots.find(s=>s.item===item);
    if (snapshot?.revision!==base || !eligibleEdit(snapshot,sub,retained))
      throw Error("Task edit is not eligible at the displayed revision");
    const id=await queue.enqueue(item,base,{field:"edit",sub,value:retained});
    assertScope();
    return id;
  }
  async function enqueueAdvanced(item,base,sub,change) {
    if (allowAdvanced!==true || !itemKey(item) || !version(base) || !validAdvanced(sub,change))
      throw Error("Advanced command is not eligible");
    const retained=copy(change);
    const state=await inspect(),snapshot=state.snapshots.find(s=>s.item===item);
    if (snapshot?.revision!==base || !eligibleAdvanced(snapshot,sub,retained,engine))
      throw Error("Advanced command is not eligible at the displayed revision");
    // Two devices checking the same weekly boundary use the same operation
    // identity. Other commands retain the usual random durable identity.
    let id;
    if(retained.kind==="scheduledRun") {
      const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([owner,board,epoch,item,base,snapshot.payload.nextWeeklyRun,"scheduledRun"])));
      const hex=Array.from(new Uint8Array(bytes).slice(0,16),n=>n.toString(16).padStart(2,"0")).join("");
      id=hex.slice(0,8)+"-"+hex.slice(8,12)+"-"+hex.slice(12,16)+"-"+hex.slice(16,20)+"-"+hex.slice(20);
    }
    assertScope();
    const operation=await queue.enqueue(item,base,{field:"advanced",sub,value:retained},id);
    assertScope();
    return operation;
  }
  async function sync(item) {
    // An unavailable endpoint, missing enrollment or changed epoch is a
    // blocker, not a signal to activate a legacy write.
    await pull(item);
    await queue.flush(combined ? op=>op.item===item && !op.batch : undefined);
    return pull(item);
  }
  async function review(id, observedBase, retry) {
    if (typeof retry!=="boolean") throw Error("Choose an explicit review action");
    const state=await inspect(), draft=state.operations.find(o=>o.id===id && o.status==="review");
    if (!draft || (draft.intent?.field!=="done" && !(allowEdits===true && draft.intent?.field==="edit") &&
        !(allowAdvanced===true && draft.intent?.field==="advanced")))
      throw Error("Review draft is not available to this view");
    if (retry) {
      const snapshot=state.snapshots.find(s=>s.item===draft.item);
      if (draft.reason!=="conflict" || snapshot?.revision!==observedBase ||
          !(draft.intent.field==="done" ? eligible(snapshot,draft.intent.sub,draft.intent.value)
            : draft.intent.field==="advanced" ?
              !snapshot.payload.repeatChecklist && !snapshot.payload.checklistRuns?.length &&
                !["nextRun","scheduledRun","repeat","weeklySchedule"].includes(draft.intent.value.kind) &&
                eligibleAdvanced(snapshot,draft.intent.sub,draft.intent.value,engine)
              : eligibleEdit(snapshot,draft.intent.sub,draft.intent.value)))
        throw Error("Refresh and review an eligible conflict first");
    }
    await queue.resolveReview(id,observedBase,retry);
    assertScope();
  }
  return Object.freeze({pull,inspect,enqueue,enqueueEdit,enqueueAdvanced,sync,review});
}
