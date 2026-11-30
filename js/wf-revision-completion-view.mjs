// A2B: UI controller for the narrow enrolled completion transport.
// The isolated seed mounts this through the existing checklist dispatcher.
// No production enrollment discovery, activation or legacy write fallback.
import {eligible,eligibleEdit,advancedGraph,eligibleAdvanced} from "./wf-revision-completion.mjs";

export function createRevisionCompletionView({transport,item,host,current,
    online=()=>navigator.onLine, allowEdits=false, allowAdvanced=false, engine}) {
  if (!transport || !item || !host || typeof current!=="function")
    throw Error("Verified completion view context required");
  const copy = v=>JSON.parse(JSON.stringify(v));
  let display, open, snapshot, pending, draft, busy=false, refreshAgain=false;
  let error="", disposed=false, mounted=false, scheduleTimer=null;
  const inScope=()=>!disposed && current();
  const idle=()=>inScope()&&!busy&&!error&&!pending&&!draft;
  const canEdit=()=>{
    if(allowAdvanced) return idle()&&!!advancedGraph(snapshot,engine)?.active.size;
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
    if(allowAdvanced) return idle()&&!!advancedGraph(snapshot,engine,true);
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
      draft.intent.field==="advanced" ? allowAdvanced===true &&
        !snapshot.payload.repeatChecklist && !snapshot.payload.checklistRuns?.length &&
        !["nextRun","scheduledRun","repeat","weeklySchedule"].includes(draft.intent.value.kind) &&
        eligibleAdvanced(snapshot,draft.intent.sub,draft.intent.value,engine) :
      allowEdits===true && eligibleEdit(snapshot,draft.intent.sub,draft.intent.value));
  const describe=(intent, saved=false)=>{
    const change=intent.value, rows=snapshot?.payload?.subtasks || [];
    const row=rows.find(t=>t.id===intent.sub);
    const name=t=>t?.t || t?.id || "(missing task)";
    if (change.kind==="done") return name(row)+": "+(saved ? (row?.done?"complete":"open") : change.value?"complete":"open");
    if (change.kind==="repeat"||change.kind==="weeklySchedule")
      return change.kind+": "+(saved ? !!(change.kind==="repeat"?snapshot?.payload?.repeatChecklist:snapshot?.payload?.nextWeeklyRun) : change.value);
    if (change.kind==="nextRun"||change.kind==="scheduledRun")
      return saved ? "Saved runs: "+(snapshot?.payload?.checklistRuns?.length||0) : "Start next checklist run";
    if (change.kind==="reparent") return name(row)+": parent "+(saved?row?.parentId||"root":change.parentId||"root");
    if (change.kind==="add"||change.kind==="addChild") return saved ? (row ? name(row) : "Task not present") : "Add "+change.title+(change.parentId?" under "+name(rows.find(t=>t.id===change.parentId)):"");
    if (change.kind==="reorder") return (saved ? rows.map(t=>t.id) : change.ids).map(id=>name(rows.find(t=>t.id===id))).join(" → ");
    if (change.kind==="edit") return name(row)+": "+JSON.stringify(saved ?
      Object.fromEntries(Object.keys(change.fields).map(k=>[k,row?.[k] ?? null])) : change.fields);
    return name(row)+": "+(saved ? (!row || row.del ? "removed" : row.archived ? "archived" : row.lat ? "parked" : "active") : change.kind);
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
  element("b",allowAdvanced ? "Enrolled nested and recurring checklist preview" : allowEdits ? "Enrolled checklist editing preview" : "Enrolled completion preview");
  const status=element("output","Load the saved checklist.","revision-view-status");
  status.setAttribute("aria-live","polite");
  const openButton=element("button","Open sample task");
  const syncButton=element("button","Sync now");
  const keep=element("button","Keep saved task");
  const retry=element("button","Apply my edit");
  keep.hidden=retry.hidden=true;
  openButton.disabled=true;
  let repeatButton, weeklyButton, nextButton, historyStatus;
  if(allowAdvanced) {
    repeatButton=element("button","Enable repeat checklist","revision-repeat");
    weeklyButton=element("button","Repeat Mondays (Japan time)","revision-weekly");
    nextButton=element("button","Start next run","revision-next-run");
    historyStatus=element("output","","revision-run-history");
  }
  function advancedCommand(sub,change,base=snapshot?.revision) {
    if(!canChange()||base!==snapshot?.revision||!eligibleAdvanced(snapshot,sub,change,engine)) return Promise.resolve(false);
    return run(()=>transport.enqueueAdvanced(item,base,sub,change));
  }

  function paint() {
    if (!mounted || disposed) return;
    if (!inScope()) {
      snapshot=pending=draft=undefined;
      display(item,{active:true});
      status.textContent="Account, board or enrollment changed.";
      openButton.disabled=syncButton.disabled=true;
      keep.hidden=retry.hidden=true;
      if(allowAdvanced) {
        repeatButton.disabled=weeklyButton.disabled=nextButton.disabled=true;
        historyStatus.textContent="";
      }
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
    if(allowAdvanced) {
      const p=snapshot?.payload, repeat=p?.repeatChecklist===true, weekly=!!p?.nextWeeklyRun;
      repeatButton.textContent=repeat?"Disable repeat checklist":"Enable repeat checklist";
      weeklyButton.textContent=weekly?"Cancel weekly recurrence":"Repeat Mondays (Japan time)";
      repeatButton.disabled=!canChange()||!eligibleAdvanced(snapshot,null,{kind:"repeat",value:!repeat},engine);
      weeklyButton.disabled=!canChange()||!eligibleAdvanced(snapshot,null,{kind:"weeklySchedule",value:!weekly},engine);
      nextButton.disabled=!canChange()||!eligibleAdvanced(snapshot,null,{kind:"nextRun"},engine);
      const runs=Array.isArray(p?.checklistRuns)?p.checklistRuns:[];
      historyStatus.textContent="Completed runs: "+runs.length+(weekly?" · Next Monday (JST): "+
        new Date(p.nextWeeklyRun).toLocaleDateString("en-CA",{timeZone:"Asia/Tokyo"}):"");
    }
    let message;
    if (busy) message="Synchronizing…";
    else if (draft) {
      const task=snapshot?.payload?.subtasks?.find(t=>t.id===draft.intent?.sub);
      message=["edit","advanced"].includes(draft.intent.field) ?
        "Review needed. Saved: "+describe(draft.intent,true)+". Your edit: "+describe(draft.intent)+
          (canRetry() ? "." : ". This edit cannot be reapplied; keep the saved checklist.") :
        draft.reason==="conflict" && task ?
        "Review needed. Saved task: "+(task.done?"complete":"open")+
          ". Your edit: "+(draft.intent.value?"complete":"open")+"." :
        "Review needed. The saved edit was refused; no fallback write was sent.";
    } else if (pending) message="Edit saved on this device."+(["edit","advanced"].includes(pending.intent.field) ? " Pending: "+describe(pending.intent)+"." : "");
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
    if (operations.length>1 || operations.some(o=>!["pending","review"].includes(o.status) || (o.intent?.field!=="done" && !(allowEdits===true && o.intent?.field==="edit") &&
        !(allowAdvanced===true && o.intent?.field==="advanced"))))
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
        // Only close a completed observed run on a connected device. The
        // transaction checks server time, epoch, base and graph again.
        if(allowAdvanced && online() && inScope() && !pending && !draft &&
           eligibleAdvanced(snapshot,null,{kind:"scheduledRun"},engine)) {
          await transport.enqueueAdvanced(item,snapshot.revision,null,{kind:"scheduledRun"});
          await transport.sync(item);
          await load();
        }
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
      if(allowAdvanced) {
        repeatButton.onclick=()=>advancedCommand(null,{kind:"repeat",value:snapshot?.payload?.repeatChecklist!==true});
        weeklyButton.onclick=()=>advancedCommand(null,{kind:"weeklySchedule",value:!snapshot?.payload?.nextWeeklyRun});
        nextButton.onclick=()=>advancedCommand(null,{kind:"nextRun"});
        const check=()=>{if(!document.hidden&&online()&&canChange()&&eligibleAdvanced(snapshot,null,{kind:"scheduledRun"},engine))run();};
        scheduleTimer=setInterval(check,60000);
      }
      run();
    },
    // Integration receipts only trigger a fresh pull, never display an
    // earlier committed payload. A busy view schedules its normal refresh.
    refresh() {return run();},
    supportsCompletion(key) {return key===item && canEdit();},
    editEnabled:allowEdits===true||allowAdvanced===true,
    advancedEnabled:allowAdvanced===true,
    supportsAdvanced(key) {return allowAdvanced===true&&key===item&&!!advancedGraph(snapshot,engine,true);},
    ...(allowAdvanced ? {archive(key,sub,value,base) {
      if(key!==item)return;
      return advancedCommand(sub,{kind:value?"archive":"restore"},base);
    }} : {}),
    editRevision(key) {return key===item && canChange() ? snapshot.revision : null;},
    async edit(key,base,sub,change) {
      if (key!==item) return false;
      if(allowAdvanced) return advancedCommand(sub,change,base);
      if (!canChange() || base!==snapshot.revision || !eligibleEdit(snapshot,sub,change)) return false;
      return run(()=>transport.enqueueEdit(item,base,sub,change));
    },
    complete(key,sub,done,observedBase=snapshot?.revision) {
      if (key!==item || !canEdit()) return;
      if(allowAdvanced) return advancedCommand(sub,{kind:"done",value:done},observedBase);
      if(!eligible(snapshot,sub,done))return;
      const base=snapshot.revision;
      // Lock input before the first await; do not accept a second stale tap.
      return run(()=>transport.enqueue(item,base,sub,done));
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      window.removeEventListener("online",wake);
      window.removeEventListener("offline",wake);
      if(scheduleTimer!==null)clearInterval(scheduleTimer);
      snapshot=pending=draft=undefined;
      if (display) display(item,{active:true});
      host.replaceChildren();
    }
  });
}
