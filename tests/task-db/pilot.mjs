import {openTaskOutbox} from "/js/wf-revision-outbox.mjs";
const item = "app:pilot", board = document.body.dataset.pilotBoard || "pilot", owner = document.body.dataset.pilot;
let display, sheet, revision, shown, pending, draft, busy = false, ready = false, syncAgain = false;
const status = document.querySelector("#pilot-status");
const controls = document.querySelector("#pilot-review");
const inputStatus = document.querySelector("#pilot-input-status");

// Only this single-item synthetic preview is mounted. Use native disabled
// controls, preserving the application's own hierarchy/permission disables.
// Reapply the lock to new controls when the existing app rerenders its views.
function editBlocked() {
  if (busy) return "Synchronizing… editing is temporarily unavailable.";
  if (!ready) return "Load the saved checklist before editing.";
  if (draft) return "Review the pending conflict before making another edit.";
  if (pending) return "An edit is saved on this device. Sync it before editing again.";
  return "";
}
function paintInputState() {
  const reason = editBlocked();
  if (inputStatus.textContent !== reason) inputStatus.textContent = reason;
  document.querySelectorAll('[data-act="subtoggle"],[data-act="latdone"],[data-hact="sub2"],[data-archive-id]').forEach(button => {
    if (reason && !button.disabled) {
      button.dataset.pilotInputLock = "1";
      button.disabled = true;
    } else if (!reason && button.dataset.pilotInputLock === "1") {
      delete button.dataset.pilotInputLock;
      button.disabled = false;
    }
  });
  const progress = shown && WFTaskEngine.progress(shown.subtasks);
  document.querySelector("#pilot-next").disabled = !!reason || !shown?.repeatChecklist ||
    progress?.kind !== "checklist" || progress.blockerIds.length > 0;
  document.querySelector("#pilot-weekly").disabled = !!reason || !shown?.repeatChecklist;
  document.querySelector("#pilot-refresh").disabled = busy;
  document.querySelector("#pilot-offline").disabled = busy;
  controls.querySelectorAll("button").forEach(button => { button.disabled = busy || !ready || !draft; });
}
async function api(path, op) {
  const response = await fetch("/pilot/" + path, op ? {method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(op)} : {});
  if (!response.ok) throw Error("Preview server unavailable");
  return response.json();
}
const queue = openTaskOutbox(owner,board,op=>api("commit",op));
async function paint() {
  const state = await queue.inspect();
  const snapshot = state.snapshots.find(row=>row.item===item);
  if (!snapshot) {
    ready = false; shown = pending = draft = undefined; controls.hidden = true;
    status.textContent="Connect once to load the sample task.";return;
  }
  revision = snapshot.revision;
  shown = structuredClone(snapshot.payload);
  pending = state.operations.find(row=>row.status==="pending");
  draft = state.operations.find(row=>row.status==="review");
  if (pending && ["done","archived"].includes(pending.intent.field)) {
    const intent = pending.intent;
    const type = intent.field === "archived" ? (intent.value ? "archive" : "restore") : "done";
    const edit = WFTaskEngine.command(shown.subtasks,{type,id:intent.sub,done:intent.value});
    if (edit.ok) shown.subtasks = edit.items;
  }
  display(item, shown);
  ready = true;
  controls.hidden = !draft;
  const runs = shown.checklistRuns || [];
  const last = runs.at(-1);
  const count = last?.completedTasks.length;
  document.querySelector("#pilot-history").textContent = last ?
    runs.length + " finished run" + (runs.length === 1 ? "" : "s") + " · last run " + count + " of " + count + " complete" : "";
  const weekly = document.querySelector("#pilot-weekly");
  weekly.checked = pending?.intent.field === "weeklySchedule" ? pending.intent.value : !!shown.nextWeeklyRun;
  document.querySelector("#pilot-due").textContent = shown.nextWeeklyRun ? "Next scheduled date: " +
    new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Tokyo",dateStyle:"medium"}).format(shown.nextWeeklyRun) : "";
  controls.querySelector('[data-choice="retry"]').hidden = draft?.intent.field === "nextRun";
  if (draft?.intent.field === "nextRun" || pending?.intent.field === "nextRun") {
    status.textContent = draft ? "The checklist changed. Review the saved run before starting another." :
      "Next checklist queued. Waiting for confirmation.";
    return;
  }
  if (draft?.intent.field === "weeklySchedule" || pending?.intent.field === "weeklySchedule") {
    const value = (draft || pending).intent.value ? "on" : "off";
    status.textContent = draft ? "Review needed. Your weekly schedule change: " + value + "." :
      "Weekly schedule change queued.";
    return;
  }
  if (draft && draft.intent.field === "archived") {
    status.textContent = "Review needed. Your edit: " + (draft.intent.value ? "archive" : "restore") +
      ". Check the saved branch before retrying.";
    return;
  }
  status.textContent = draft ? "Review needed. Saved task: " + (shown.subtasks.find(task=>task.id===draft.intent.sub)?.done?"complete":"open") +
    ". Your edit: " + (draft.intent.value?"complete":"open") + "." :
    pending ? "Edit saved on this device." : "Synced · revision " + revision;
}
async function sync() {
  if (!navigator.onLine || document.querySelector("#pilot-offline").checked) return;
  const pull = async () => {
    const row = await api("entry");
    await queue.observe(item,row.revision,row.payload);
    return row;
  };
  await pull();
  await queue.flush();
  const row = await pull();
  const due = row.payload.nextWeeklyRun;
  if (!Number.isSafeInteger(due) || due <= 0 || due > row.serverMs) return;
  const progress = WFTaskEngine.progress(row.payload.subtasks);
  if (progress.kind !== "checklist" || progress.blockerIds.length || (await queue.inspect()).operations.length) return;
  const reply = await api("commit",{id:"weekly:"+due+":"+row.revision,owner,board,item,base:row.revision,
    intent:{field:"scheduledRun",sub:null,value:true}});
  if (!["applied","replayed","conflict","blocked"].includes(reply.status)) throw Error("Scheduled run needs review");
  await pull();
}
async function run(action) {
  if (busy) {
    // Reconnect, visibility and timer checks can arrive during a held sync.
    // Coalesce them into one more pass instead of dropping the wake-up.
    if (!action) syncAgain = true;
    paintInputState();
    return;
  }
  busy = true;
  paintInputState(); // Synchronous: before the first await or a second tap.
  try {
    if (action) await action();
    do {
      syncAgain = false;
      await sync();
      await paint();
    } while (syncAgain);
  } catch (error) {
    try { await paint(); status.append(" · " + error.message); }
    catch (readError) {
      ready = false;
      status.textContent = "Could not open saved preview state. Sync now to retry. · " + readError.message;
    }
  } finally {
    busy = false;
    paintInputState();
    if (syncAgain) { syncAgain = false; run(); }
  }
}
function submit(intent) {
  if (editBlocked()) { paintInputState(); return; }
  // Capture exactly the revision and intent the user saw, before any await.
  const base = revision;
  return run(async () => {
    if ((await queue.inspect()).operations.length) throw Error("Resolve the pending edit first");
    await queue.enqueue(item,base,intent);
  });
}
window.__WF_SEED = {apps:[{id:item,name:"Sync practice",group:board==="pilot-completion" ? "Special" : "General"}],targets:[item],
  entries:{[item]:{active:true}},meta:{},previewSync:{
    mount(update,open) {
      display=update; sheet=open;
      document.querySelector("#pilot-open").onclick=()=>sheet(item,true);
      document.querySelector("#pilot-refresh").onclick=()=>run();
      document.querySelector("#pilot-offline").onchange=()=>run();
      document.querySelector("#pilot-next").onclick=()=>submit({field:"nextRun",sub:null,value:true});
      document.querySelector("#pilot-weekly").onchange=e=>submit({field:"weeklySchedule",sub:null,value:e.target.checked});
      const checkSchedule=()=>{ if (!document.hidden && shown?.nextWeeklyRun) run(); };
      document.addEventListener("visibilitychange",checkSchedule);
      setInterval(checkSchedule,60000);
      controls.onclick=e=>{
        const action=e.target.dataset.choice;
        if (!action || !draft || busy || !ready) { paintInputState(); return; }
        const id = draft.id, base = revision;
        run(()=>queue.resolveReview(id,base,action==="retry"));
      };
      window.addEventListener("online",()=>run());
      new MutationObserver(paintInputState).observe(document.body,{childList:true,subtree:true});
      run();
    },
    archive(key,sub,value) {
      if (key!==item) return;
      submit({field:"archived",sub,value});
    },
    supportsRepeat(key) { return key===item && shown?.repeatChecklist === true; },
    supportsCompletion(key) { return key===item && shown?.repeatChecklist === true; },
    complete(key,sub,value) {
      const task = shown?.subtasks.find(task=>task.id===sub);
      if (key!==item || !task || editBlocked()) { paintInputState(); return; }
      if (typeof value!=="boolean" || value===!!task.done ||
          !WFTaskEngine.command(shown.subtasks,{type:"done",id:sub,done:value}).ok) return;
      submit({field:"done",sub,value});
    }
  }};
window.__wfSb={auth:{onAuthStateChange(){},getSession:async()=>({data:{session:{
  user:{id:owner,email:"preview@example.invalid"},refresh_token:"preview"}}})}};
