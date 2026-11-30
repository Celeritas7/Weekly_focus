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

export function eligible(snapshot, sub, done) {
  const p = snapshot?.payload;
  if (!object(p) || !Array.isArray(p.subtasks) || (p.taskSchemaVersion != null && p.taskSchemaVersion !== 1)
      || (p.repeatChecklist !== undefined && p.repeatChecklist !== false) || p.nextWeeklyRun != null
      || typeof sub !== "string" || !sub || typeof done !== "boolean") return false;
  const seen = new Set();
  for (const t of p.subtasks) {
    if (!object(t) || typeof t.id !== "string" || !t.id || seen.has(t.id) ||
        typeof t.done !== "boolean" || t.parentId != null || t.occurrenceId != null ||
        (t.archived != null && t.archived !== false) ||
        (t.del != null && typeof t.del !== "boolean") ||
        (t.u != null && (!Number.isSafeInteger(t.u) || t.u < 0 || t.u >= Number.MAX_SAFE_INTEGER))) return false;
    seen.add(t.id);
  }
  const t = p.subtasks.find(t => t.id === sub);
  return !!t && t.del !== true && t.src == null;
}

export function openRevisionCompletion({client, owner, board, epoch, token, current}) {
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
        !object(intent) || Object.keys(intent).length!==3 || intent.field!=="done" ||
        typeof intent.sub!=="string" || !intent.sub || typeof intent.value!=="boolean")
      throw Error("Retained operation needs review");
    const result=await rpc("complete",{p_board:board,p_item:op.item,p_epoch:epoch,
      p_operation:op.id,p_base:op.base,p_sub:intent.sub,p_done:intent.value});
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
  },epoch);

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
  async function sync(item) {
    // An unavailable endpoint, missing enrollment or changed epoch is a
    // blocker, not a signal to activate a legacy write.
    await pull(item);
    await queue.flush();
    return pull(item);
  }
  async function review(id, observedBase, retry) {
    if (typeof retry!=="boolean") throw Error("Choose an explicit review action");
    const state=await inspect(), draft=state.operations.find(o=>o.id===id && o.status==="review");
    if (!draft) throw Error("Review draft is not available");
    if (retry) {
      const snapshot=state.snapshots.find(s=>s.item===draft.item);
      if (draft.reason!=="conflict" || snapshot?.revision!==observedBase ||
          !eligible(snapshot,draft.intent.sub,draft.intent.value))
        throw Error("Refresh and review an eligible conflict first");
    }
    await queue.resolveReview(id,observedBase,retry);
    assertScope();
  }
  return Object.freeze({pull,inspect,enqueue,sync,review});
}
