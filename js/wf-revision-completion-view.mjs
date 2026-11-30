// A2B: UI controller for the narrow enrolled completion transport.
// The isolated seed mounts this through the existing checklist dispatcher.
// No production enrollment discovery, activation or legacy write fallback.
import {eligible,eligibleEdit} from "./wf-revision-completion.mjs";

export function createRevisionCompletionView({transport,item,host,current,
    online=()=>navigator.onLine, allowEdits=false}) {
  if (!transport || !item || !host || typeof current!=="function")
    throw Error("Verified completion view context required");
  const copy = v=>JSON.parse(JSON.stringify(v));
  let display, open, snapshot, pending, draft, busy=false, refreshAgain=false;
  let error="", disposed=false, mounted=false;
  const inScope=()=>!disposed && current();
  const canEdit=()=>{
    // The current dispatcher gates a whole project, rather than individual
    // rows. Keep a mixed/shared/unsupported checklist read-only here.
    const tasks=snapshot?.payload?.subtasks;
    return inScope() && !busy && !error && !pending && !draft &&
      Array.isArray(tasks) && tasks.some(t=>t && t.del!==true) &&
      tasks.every(t=>t && (t.del===true || eligible(snapshot,t.id,!t.done)));
  };
  // Empty and all-tombstone flat checklists must still allow adding a task.
  // Mixed/shared, nested and recurring lists remain outside this preview.
  const canChange=()=>{
    if (allowEdits!==true || !inScope() || busy || error || pending || draft || !snapshot) return false;
    const tasks=snapshot.payload?.subtasks ?? [];
    if (!Array.isArray(tasks)) return false;
    let probe="preview-probe";
    while(tasks.some(t=>t?.id===probe)) probe+="-";
    return eligibleEdit(snapshot,probe,{kind:"add",title:"probe"}) &&
      tasks.every(t=>t && (t.del===true || eligible(snapshot,t.id,!t.done)));
  };
  const canRetry=()=>!!draft && draft.reason==="conflict" && !!snapshot &&
    (draft.intent.field==="done" ? eligible(snapshot,draft.intent.sub,draft.intent.value) :
      allowEdits===true && eligibleEdit(snapshot,draft.intent.sub,draft.intent.value));
  const describe=(intent, saved=false)=>{
    const change=intent.value, rows=snapshot?.payload?.subtasks || [];
    const row=rows.find(t=>t.id===intent.sub);
    const name=t=>t?.t || t?.id || "(missing task)";
    if (change.kind==="add") return saved ? (row ? name(row) : "Task not present") : "Add "+change.title;
    if (change.kind==="reorder") return (saved ? rows.map(t=>t.id) : change.ids).map(id=>name(rows.find(t=>t.id===id))).join(" → ");
    if (change.kind==="edit") return name(row)+": "+JSON.stringify(saved ?
      Object.fromEntries(Object.keys(change.fields).map(k=>[k,row?.[k] ?? null])) : change.fields);
    return name(row)+": "+(saved ? (!row || row.del ? "removed" : row.lat ? "parked" : "active") : change.kind);
  };
  const element=(tag,text,id)=>{
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (id) node.id=id;
    if (tag==="button") node.type="button";
    host.append(node);
    return node;
  };
  host.replaceChildren();
  element("b",allowEdits ? "Enrolled checklist editing preview" : "Enrolled completion preview");
  const status=element("output","Load the saved checklist.","revision-view-status");
  status.setAttribute("aria-live","polite");
  const openButton=element("button","Open sample task");
  const syncButton=element("button","Sync now");
  const keep=element("button","Keep saved task");
  const retry=element("button","Apply my edit");
  keep.hidden=retry.hidden=true;
  openButton.disabled=true;

  function paint() {
    if (!mounted || disposed) return;
    if (!inScope()) {
      snapshot=pending=draft=undefined;
      display(item,{active:true});
      status.textContent="Account, board or enrollment changed.";
      openButton.disabled=syncButton.disabled=true;
      keep.hidden=retry.hidden=true;
      return;
    }
    openButton.disabled=!snapshot;
    syncButton.disabled=busy;
    keep.hidden=!draft;
    retry.hidden=!canRetry();
    keep.disabled=retry.disabled=busy || !!error || !online() || !snapshot;
    let shown=snapshot?copy(snapshot.payload):{active:true};
    // Show a queued local value only against the same saved revision.
    // Once a newer revision is known, never overlay the old intent on it.
    if (pending && pending.base===snapshot?.revision &&
        eligible(snapshot,pending.intent.sub,pending.intent.value)) {
      const row=shown.subtasks.find(t=>t.id===pending.intent.sub);
      row.done=pending.intent.value;
    }
    display(item,shown);
    let message;
    if (busy) message="Synchronizing…";
    else if (draft) {
      const task=snapshot?.payload?.subtasks?.find(t=>t.id===draft.intent?.sub);
      message=draft.intent.field==="edit" ?
        "Review needed. Saved: "+describe(draft.intent,true)+". Your edit: "+describe(draft.intent)+
          (canRetry() ? "." : ". This edit cannot be reapplied; keep the saved checklist.") :
        draft.reason==="conflict" && task ?
        "Review needed. Saved task: "+(task.done?"complete":"open")+
          ". Your edit: "+(draft.intent.value?"complete":"open")+"." :
        "Review needed. The saved edit was refused; no fallback write was sent.";
    } else if (pending) message="Edit saved on this device."+(pending.intent.field==="edit" ? " Pending: "+describe(pending.intent)+"." : "");
    else if (!snapshot) message="Connect to load the saved checklist.";
    else if (error) message="Last saved revision "+snapshot.revision;
    else if (!canEdit() && !canChange()) message="Saved checklist is read-only in this preview.";
    else message=(online()?"Synced · revision ":"Offline · saved revision ")+snapshot.revision;
    status.textContent=message+(error?" · "+error:"");
  }
  async function load() {
    const state=await transport.inspect();
    if (!inScope()) throw Error("Scope changed");
    snapshot=state.snapshots.find(s=>s.item===item);
    const operations=state.operations.filter(o=>o.item===item || o.batch);
    if (operations.length>1 || operations.some(o=>!["pending","review"].includes(o.status) || (o.intent?.field!=="done" && !(allowEdits===true && o.intent?.field==="edit"))))
      throw Error("Retained edits need recovery; no new edit was sent");
    pending=operations.find(o=>o.status==="pending");
    draft=operations.find(o=>o.status==="review");
  }
  async function run(action) {
    if (!inScope()) {paint();return false;}
    if (busy) {if(!action)refreshAgain=true;return false;}
    let accepted=false;
    busy=true;error="";paint();
    try {
      if (action) {await action();accepted=true;}
      do {
        refreshAgain=false;
        await load();
        if (online()) await transport.sync(item);
        await load();
      } while(refreshAgain && inScope());
    } catch(e) {
      error=String(e?.message || e);
      try {if(inScope())await load();}
      catch(readError){snapshot=pending=draft=undefined;error+=" · "+String(readError?.message||readError);}
    } finally {
      busy=false;paint();
      if(refreshAgain && inScope()){refreshAgain=false;run();}
    }
    return accepted && inScope();
  }
  function resolve(useEdit) {
    if (!inScope() || busy || error || !online() || !draft || !snapshot) return;
    if (useEdit && !canRetry()) return;
    const id=draft.id, base=snapshot.revision;
    run(()=>transport.review(id,base,useEdit));
  }
  const wake=()=>run();
  return Object.freeze({
    mount(update,openCard) {
      if (mounted || disposed) throw Error("Completion view already mounted");
      display=update;open=openCard;mounted=true;
      openButton.onclick=()=>{if(inScope() && snapshot)open(item,true);};
      syncButton.onclick=wake;
      keep.onclick=()=>resolve(false);
      retry.onclick=()=>resolve(true);
      window.addEventListener("online",wake);
      window.addEventListener("offline",wake);
      run();
    },
    // Integration receipts only trigger a fresh pull, never display an
    // earlier committed payload. A busy view schedules its normal refresh.
    refresh() {return run();},
    supportsCompletion(key) {return key===item && canEdit();},
    editEnabled:allowEdits===true,
    editRevision(key) {return key===item && canChange() ? snapshot.revision : null;},
    async edit(key,base,sub,change) {
      if (key!==item || !canChange() || base!==snapshot.revision || !eligibleEdit(snapshot,sub,change)) return false;
      return run(()=>transport.enqueueEdit(item,base,sub,change));
    },
    complete(key,sub,done) {
      if (key!==item || !canEdit() || !eligible(snapshot,sub,done)) return;
      const base=snapshot.revision;
      // Lock input before the first await; do not accept a second stale tap.
      return run(()=>transport.enqueue(item,base,sub,done));
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      window.removeEventListener("online",wake);
      window.removeEventListener("offline",wake);
      snapshot=pending=draft=undefined;
      if (display) display(item,{active:true});
      host.replaceChildren();
    }
  });
}
