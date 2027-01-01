/* ============================================================
   Weekly Focus — app logic (vanilla, self-contained)
   Source of truth: Supabase (when connected) + localStorage cache.
   Inventory (apps + study topics) is managed ENTIRELY IN-APP:
   add / rename / re-group / delete. No files, no sample data, no
   boot-time overwrite — nothing silently erases your week.
   ============================================================ */
(function () {
  "use strict";
  var TaskData = window.WFTaskData, TaskEngine = window.WFTaskEngine;
  if (!TaskData || !TaskEngine) throw new Error("Task storage module did not load. Reopen Weekly Focus online.");

  /* ---------------- icons ---------------- */
  var IC = {
    chev: '<svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 2.6l2.85 5.9 6.5.8-4.8 4.5 1.25 6.4L12 17.7 6.2 20.6l1.25-6.4L2.65 9.3l6.5-.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4.5"/><path d="M5 4.5c4.2-2 6.3 2 10.5 0V13c-4.2 2-6.3-2-10.5 0z"/></svg>',
    timer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v3.5l2.5 1.5M9.5 2.5h5"/></svg>'
  };

  /* ---------------- helpers ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function hueFor(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function nowISO() { return new Date().toISOString(); }
  var APP_BUILD = "v224", BUILD_N = 224;   // v105: shown in the Cloud panel; compared with sw.js on the server and with the board row (old-build guard)

  /* ---------------- ring builder ---------------- */
  function ringSVG(pct, size, sw, cls) {
    var r = (size - sw) / 2, c = 2 * Math.PI * r, off = c * (1 - Math.max(0, Math.min(1, pct)));
    var ctr = size / 2;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' +
      '<circle class="' + cls.t + '" cx="' + ctr + '" cy="' + ctr + '" r="' + r + '" fill="none" stroke-width="' + sw + '"/>' +
      '<circle class="' + cls.f + '" cx="' + ctr + '" cy="' + ctr + '" r="' + r + '" fill="none" stroke-width="' + sw + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/></svg>';
  }

  /* ============================================================
     STATE + PERSISTENCE
     ============================================================ */
  var K = { entries: "wf2_entries", meta: "wf2_meta", targets: "wf2_targets", inv: "wf2_inv" };
  var state = { apps: [], study: [], office: [] };
  var itemIndex = {};               // id -> item (across apps + study)
  var invTs = "";                   // last-applied inventory timestamp (last-write-wins across devices)
  var invPulled = false;            // inventory query has succeeded at least once for this board (R010 readiness)
  var TASK_LOCKS = {};             // latest remote task format/identity safety checks
  var entries = {};                 // id -> { active, pri, objective, subtasks[], notes, targetDone } — loaded from Supabase
  var meta = {};                    // { weekOf, eowDone, eowCarry, eowNotes } — loaded from Supabase
  var targetOrder = [];             // The Five — loaded from Supabase
  var detailOpen = {};

  /* cloud state — the connection is baked into the build (config.js), NOT localStorage,
     so it can never be lost to storage eviction. Supabase is the source of truth. */
  var CLOUD_KEY = "wf2_cloud", OUTBOX_KEY = "wf2_outbox", BOARD_ITEM = "__board";
  var cloud = (window.WF_CONFIG && WF_CONFIG.url)
    ? { url: WF_CONFIG.url, key: WF_CONFIG.key, board: WF_CONFIG.board || "my-week" }
    : load(CLOUD_KEY);
  /* which board is selected is a tiny UI preference (NOT your data — that lives in
     Supabase). If it's ever evicted you just land back on the default board. */
  try { var _ab = localStorage.getItem("wf2_active_board"); if (_ab && window.WF_CONFIG) cloud.board = _ab; } catch (e) {}
  var outbox = {};                  // v104: write queue, mirrored to localStorage per user + board (saveOutbox / loadOutbox)
  var flushing = false, sb = null, session = null, authSub = null;
  var boardScope = 0; // invalidates outstanding reads/writes on every account or board change
  var lastCloudSig = "";            // signature of the last-rendered board — skip no-op re-renders
  var boardU = 0;                   // last local board write (ms) — stale pulls must not undo a fresh star
  var firstPull = true;             // animate the entrance only on the very first cloud load

  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  function loadArr(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch (e) { return []; } }
  /* Data is never written to localStorage — it lives in Supabase. save() is a no-op;
     every mutation is pushed to the database through the cloudPush* helpers below. */
  function save() {}
  function getEntry(k) { return entries[k] || {}; }
  function taskWriteIssue(k, next) { return TASK_LOCKS[k] || TaskData.writeIssue(entries[k]) || TaskData.writeIssue(next); }
  // A2B-10: a release-owned, disabled-by-default mount switch. Neither
  // URL parameters, local storage nor a discovered enrollment enable it.
  var REVISION_MOUNT_ENABLED = false;
  if(REVISION_MOUNT_ENABLED)Object.defineProperty(window,"__wfRevisionMode",{value:true});
  var previewSync = null; // Isolated seed or explicitly reviewed revision mount.
  var revisionMount=null, revisionOpening=null, legacyRoute=null, legacyView=false, scopeSignedOut=false;
  // The release switch enables discovery, not a blanket write permit.
  function legacyBoardRoute() {
    return !REVISION_MOUNT_ENABLED || !!(legacyRoute&&legacyRoute.ctx.current());
  }
  function legacyNetworkReady() {
    return !REVISION_MOUNT_ENABLED || !!(legacyBoardRoute()&&legacyRoute.online&&navigator.onLine);
  }
  function paintScopeHold(held) {
    var main=document.querySelector("main.app");
    if(main)main.inert=held;
    if(held){if(typeof tpClose==='function')tpClose();closeBuildSheet();closeAdd();closePicker();closeReminderEditor();
      if(typeof closeTaskDiagram==="function")closeTaskDiagram(false);if(typeof closeAllKanban==="function")closeAllKanban(false);
      document.querySelectorAll(".modal-bg.open:not(#cloudModal)").forEach(function(el){el.classList.remove("open");});
    }
  }
  function suspendLegacyRoute() {
    legacyRoute=null;stopReminderAccount();akReset();
    flushing=false;boardWriteFlight=null;taskFencePulls();
  }
  function retainLegacyScope() {
    if(!REVISION_MOUNT_ENABLED||!legacyBoardRoute())return true;
    if(!saveOutbox())return false;
    saveHeld();saveCacheNow();return true;
  }
  function revisionContext() {
    if(!sb||!session||!session.user||session.user.is_anonymous===true||!session.access_token||!cloud||!cloud.board)return null;
    var client=sb,owner=session.user.id,token=session.access_token,board=cloud.board,generation=boardScope;
    return {client:client,owner:owner,token:token,board:board,generation:generation,current:function(){
      return sb===client&&session&&session.user&&session.user.id===owner&&session.access_token===token&&
        cloud&&cloud.board===board&&boardScope===generation&&
        !(reminderLogoutFence&&reminderLogoutFence.client===client);
    }};
  }
  // Ancillary scopes use the current account/token, NOT the selected
  // board permit. Only a typed Code transport and a read-only CC review
  // escape this closure; the general client stays Auth-only in the window.
  function ancillaryContext(board,owner,token) {
    if(!REVISION_MOUNT_ENABLED||!sb||!session||!session.user||session.user.is_anonymous===true||
       session.user.id!==owner||session.access_token!==token||!token||scopeSignedOut||reminderLogoutFence)return null;
    var client=sb,revision=reminderAuthRevision;
    return {client:client,owner:owner,board:board,token:token,current:function(){
      return sb===client&&session&&session.user&&session.user.is_anonymous!==true&&
        session.user.id===owner&&session.access_token===token&&reminderAuthRevision===revision&&
        !scopeSignedOut&&!reminderLogoutFence;
    }};
  }
  if(REVISION_MOUNT_ENABLED)Object.defineProperty(window,"__wfAncillary",{value:Object.freeze({
    async openCode(owner,token,signal){
      var ctx=ancillaryContext("wf-code",owner,token);
      if(!ctx||!ctx.current()||!navigator.onLine)return null;
      var module=await import("./wf-revision-mount.mjs");
      if(!ctx.current()||!navigator.onLine)return null;
      return module.openScopedCodeTransport(Object.assign({},ctx,{signal:signal}));
    },
    async reviewCC(){
      var board=(window.WF_CONFIG&&WF_CONFIG.board)||"my_week";
      var ctx=ancillaryContext(board,session&&session.user&&session.user.id,session&&session.access_token);
      if(!ctx||!ctx.current()||!navigator.onLine)return {status:"review",board:board,scopeMode:"held",reason:"scope-unverified"};
      try{
        var module=await import("./wf-revision-mount.mjs");
        if(!ctx.current())throw Error("Scope changed");
        var result=await module.reviewCommandCentreScope(ctx);
        if(!ctx.current())throw Error("Scope changed");
        return result;
      }catch(e){return {status:"review",board:board,scopeMode:"held",reason:"scope-unavailable"};}
    }
  })});
  // A local-only permit belongs to the same saved owner and board generation.
  // It cannot become a network permit when connectivity or Auth changes.
  function ordinaryDraftContext() {
    if(!sb||!cloud||!cloud.board||scopeSignedOut||reminderLogoutFence)return null;
    var owner=session&&session.user?(session.user.is_anonymous===true?null:session.user.id):storedUid();
    if(!owner)return null;
    var client=sb,board=cloud.board,generation=boardScope;
    return {client:client,owner:owner,board:board,generation:generation,draftOnly:true,current:function(){
      var active=session&&session.user?(session.user.is_anonymous===true?null:session.user.id):storedUid();
      return !scopeSignedOut&&!reminderLogoutFence&&sb===client&&active===owner&&
        cloud&&cloud.board===board&&boardScope===generation;
    }};
  }
  function revisionHost() {
    var host=$("revisionMountHost");
    if(!host){
      host=document.createElement("aside");host.id="revisionMountHost";
      host.style.cssText="position:fixed;left:0;bottom:0;z-index:350;background:var(--card,#fff);color:var(--text,#222);padding:8px;max-width:min(100%,640px);max-height:40vh;overflow:auto;border:1px solid currentColor";
      document.body.append(host);
    }
    return host;
  }
  function renderRevisionBoard(board,saved) {
    if(!cloud||cloud.board!==board)return;
    state={apps:[],study:[],office:[]};entries={};targetOrder=[];meta={};
    if(saved&&saved.created&&!saved.closed)Object.keys(saved.projects).forEach(function(id){
      var entry=saved.entries[id];if(entry.removed)return;
      arrFor(kindOf(id)).push(deep(saved.projects[id]));entries[id]=deep(entry.payload);
    });
    rebuildIndex();if(BS_ID&&!itemById(BS_ID))closeBuildSheet();
    refreshGroupLists();renderAll();
  }
  function retireRevisionMount() {
    var hadScope=!!revisionMount;
    revisionOpening=null;
    var old=revisionMount;revisionMount=null;
    if(old&&old.view){previewSync=null;old.view.dispose();}
    var host=$("revisionMountHost");if(host)host.remove();
    closeBuildSheet();closeAdd();if(typeof closeTaskDiagram==="function")closeTaskDiagram(false);if(typeof closeAllKanban==="function")closeAllKanban(false);
    var taskModal=$("taskModal");if(taskModal)taskModal.classList.remove("open");
    // Close editors from a retired board without authorizing their drafts.
    document.querySelectorAll("dialog.wf-writer[open]").forEach(function(d){d.close();});
    if(hadScope&&cloud&&cloud.board)renderRevisionBoard(cloud.board,null);
  }
  async function mountRevisionBoard() {
    if(!REVISION_MOUNT_ENABLED)return;
    // A retirement in flight must not be bypassed by a periodic sync,
    // manual pull or connectivity event that restarts the old writer.
    if(ordinaryLifecycleFlight&&ordinaryLifecycleFlight.kind==="retire"&&ordinaryLifecycleFlight.ctx.current())return;
    var ctx=revisionContext(),draftCtx=navigator.onLine?null:ordinaryDraftContext(),opening=ctx||draftCtx;
    if(!opening||!opening.current())return;
    if(revisionMount&&revisionMount.ctx.current()){return revisionMount.view.refresh();}
    if(revisionOpening&&revisionOpening.current()&&!(revisionOpening.draftOnly&&navigator.onLine))return;
    if(!navigator.onLine&&legacyBoardRoute())return;
    if(revisionMount)retireRevisionMount();
    if(!legacyBoardRoute())paintScopeHold(true);
    revisionOpening=opening;
    var host=revisionHost();host.textContent="Verifying board access…";
    try {
      var module=await import("./wf-revision-mount.mjs");
      if(revisionOpening!==opening||!opening.current())return;
      if(!navigator.onLine&&draftCtx&&draftCtx.current()&&module.canOpenOrdinaryDraft(draftCtx)){
        // Local draft continuation is not server classification. It keeps
        // the original cache/outbox format and cannot dispatch any request.
        legacyRoute={ctx:draftCtx,online:false};legacyView=true;
        lastUid=draftCtx.owner;
        try{localStorage.setItem("wf2_last_uid",lastUid);}catch(e){}
        if(!localLoaded){
          loadOutbox();localLoaded=true;
          if(!loadLocal())throw Error("Saved ordinary board could not be reopened");
          ENTER=true;refreshGroupLists();renderAll();try{renderChats();}catch(e){}
        }
        revisionOpening=null;host.remove();paintScopeHold(false);updateCloudStatus();return;
      }
      if(!ctx||!ctx.current())throw Error("Connect to verify this board before editing");
      var revisionCtx=Object.assign({},ctx,{client:module.hostedRevisionClient(ctx.client)});
      var access=navigator.onLine?await module.resolveBoardAccess(revisionCtx):null;
      if(revisionOpening!==opening||!opening.current())return;
      if(access&&access.mode==="legacy"){
        // Only this fresh, exact scope response can open the ordinary board.
        // A new permit invalidates any outstanding request from an old token
        // or from before a reconnect. The original local view remains intact.
        // Refresh before replay after cold open, reconnect or token change.
        var renewed=!legacyBoardRoute()||!legacyRoute.online;
        if(renewed){suspendLegacyRoute();legacyRoute={ctx:ctx,online:true};}
        module.rememberOrdinaryDraft(revisionCtx,access);
        legacyView=true;revisionOpening=null;host.remove();paintScopeHold(false);updateCloudStatus();
        var permit=legacyRoute;
        return Promise.resolve(!renewed&&synced0?legacySyncNow():initialSync()).then(function(){
          if(legacyRoute===permit&&ctx.current()){scheduleBroadcast();akStart();}
        });
      }
      if(legacyView){
        // A previously ordinary board may have changed disposition. Keep its
        // pending work; do not automatically replace its view with an epoch.
        if(legacyBoardRoute())retainLegacyScope();
        suspendLegacyRoute();paintScopeHold(true);
        throw Error("Previous legacy board access changed; saved work held for recovery");
      }
      if(access&&access.mode==="mixed"){
        // A partial checklist projection is not the full application board.
        // Do not paint it into legacy state or enable any other writers.
        paintScopeHold(true);
        var mixed=module.createMixedCompletionView(Object.assign({},revisionCtx,{epoch:access.epoch,host:host,engine:TaskEngine}));
        revisionMount={ctx:ctx,view:mixed};revisionOpening=null;previewSync=null;
        updateCloudStatus();return;
      }
      if(access&&access.mode!=="revision")throw Error("Board access could not be verified");
      var binding=await module.discoverRevisionScope(revisionCtx);
      if(revisionOpening!==opening||!opening.current())return;
      paintScopeHold(false);renderRevisionBoard(ctx.board,null);
      var view=module.createMountedRevisionView(Object.assign({},revisionCtx,{epoch:binding.epoch,host:host,engine:TaskEngine}));
      revisionMount={ctx:ctx,view:view};revisionOpening=null;previewSync=view;
      view.mountLifecycle(renderRevisionBoard,{open:openBuildSheet,add:openAdd,createBoard:createBoard,closeBoard:deleteBoard});
      // This explicitly requested pull uses the real hub consume handler.
      // No automatic hub consumption/publication or CC credential is
      // provisioned by the mount. Hosted contract qualification is separate.
      if(typeof window.Akatsuki==="function"){
        var hub=window.Akatsuki(ctx.client,"wf",{consumeContext:function(){return ctx.current()?ctx:null;},
          consumeCurrent:function(){return ctx.current();},deferUnknown:true});
        var button=document.createElement("button");button.type="button";button.textContent="Review Roadmap deliveries";
        button.onclick=async function(){
          if(!ctx.current()||!navigator.onLine||button.disabled||previewSync!==view)return;
          button.disabled=true;
          try{
            await hub.consume({"task.done":function(r){return rmApply(r,"done");},"task.skipped":function(r){return rmApply(r,"lat");}});
          }catch(e){if(ctx.current())toast("Roadmap delivery held for confirmation.");}
          finally{if(ctx.current())button.disabled=false;}
        };host.append(button);
      }
      updateCloudStatus();
    }catch(e){
      if(revisionOpening===opening&&opening.current()){
        revisionOpening=null;suspendLegacyRoute();paintScopeHold(true);host.textContent="Revision mount held: "+String(e&&e.message||e);updateCloudStatus();
        var retry=document.createElement("button");retry.type="button";retry.textContent="Retry enrollment";retry.onclick=mountRevisionBoard;host.append(retry);
      }
    }
  }
  function scheduleRevisionMount() {
    if(revisionMount&&!revisionMount.ctx.current())retireRevisionMount();
    if(revisionOpening&&!revisionOpening.current())revisionOpening=null;
    if(legacyRoute&&!legacyRoute.ctx.current()){suspendLegacyRoute();paintScopeHold(true);}
    // Defer SDK requests until the native Auth callback has returned.
    setTimeout(mountRevisionBoard,0);
  }
  function lifecyclePreview() { return !!(previewSync && previewSync.lifecycleEnabled); }
  function lifecycleBase(source) {
    if (!lifecyclePreview()) return null;
    var base=previewSync.revision(), detail=source && source.closest("[data-lifecycle-base]");
    return detail && detail.getAttribute("data-lifecycle-base")!==String(base) ? null : base;
  }
  async function lifecycleCommand(base, change) {
    try {
      if (lifecyclePreview() && base!==null && await previewSync.command(base,change)) return true;
    } catch(e) { console.warn("[lifecycle preview]",e); }
    toast("Board edit not saved. Refresh or review the pending edit first.");
    return false;
  }
  function lifecycleAttrs() {
    return lifecyclePreview() && lifecycleBase(null)===null ? ' disabled aria-disabled="true"' : '';
  }
  function patch(k, p) {
    if (previewSync || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) { toast("This change is not enabled in the revision-aware view."); return false; }
    var previous = entries[k] || null, next = Object.assign({}, previous, p), issue = taskWriteIssue(k, next);
    if (STALE || issue) { toast(issue || "Update Weekly Focus before editing this newer board."); return false; }
    if (Object.prototype.hasOwnProperty.call(p, "subtasks")) {
      var result = TaskEngine.transition((entries[k] || {}).subtasks || [], p.subtasks, { now: Date.now() });
      if (!result.ok) { toast(result.reason); return false; }
      next.subtasks = result.items;
    }
    entries[k] = next; save(); cloudPushEntry(k, entries[k], previous); return true;
  }

  /* ---------------- inventory (in-app, Supabase-backed) ---------------- */
  function rebuildIndex() { CORE_MEMO = null; itemIndex = {}; state.apps.forEach(function (a) { itemIndex[a.id] = a; }); state.study.forEach(function (s) { itemIndex[s.id] = s; }); (state.office || []).forEach(function (o) { itemIndex[o.id] = o; }); }
  function itemById(id) { return itemIndex[id] || null; }
  function kindOf(id) { return id.indexOf("study:") === 0 ? "study" : id.indexOf("office:") === 0 ? "office" : "app"; }
  function arrFor(kind) { return kind === "study" ? state.study : kind === "office" ? state.office : state.apps; }

  /* Convert legacy file-shaped inventory (apps w/ category, study as folder tree)
     into the flat in-app shape. IDs are kept identical to the old item_keys
     (app:Name / study:DOM/.../Leaf) so existing curation reattaches untouched. */
  function normalizeInventory(rawApps, rawStudy) {
    var seedActive = {};
    /* IMPORTANT: keep every field the item carries (links, gen, flag, ord, …).
       This runs on every cloud pull, so rebuilding a bare {id,name,group}
       here silently erased per-item quick links and generation tags. */
    var apps = (rawApps || []).map(function (a) {
      if (a && a.id) return Object.assign({}, a, { name: a.name, group: a.group || "Other" });
      if (a && a.group === "Active") seedActive["app:" + a.name] = true;       // old status column
      var mA = Object.assign({}, a, { id: "app:" + (a && a.name), name: a && a.name, group: (a && a.category) || "Other" });
      delete mA.category; delete mA.status; return mA;
    });
    var study = [];
    if (Array.isArray(rawStudy) && rawStudy.length && rawStudy[0] && !rawStudy[0].children) {
      study = rawStudy.map(function (s) { return Object.assign({}, s, { id: s.id || ("study:" + s.name), name: s.name, group: s.group || "Other" }); });
    } else if (Array.isArray(rawStudy)) {
      rawStudy.forEach(function (dom) {                                         // old folder tree → flat leaves
        (function rec(node, anc) {
          var names = anc.concat([node.name]);
          if (!node.children || !node.children.length) {
            var path = dom.name + "/" + names.join("/");
            study.push({ id: "study:" + path, name: node.name, group: dom.name });
          } else node.children.forEach(function (c) { rec(c, names); });
        });
        (dom.children || []).forEach(function (c) {
          (function rec(node, anc) {
            var names = anc.concat([node.name]);
            if (!node.children || !node.children.length) study.push({ id: "study:" + dom.name + "/" + names.join("/"), name: node.name, group: dom.name });
            else node.children.forEach(function (k) { rec(k, names); });
          })(c, []);
        });
      });
    }
    return { apps: apps, study: study, seedActive: seedActive };
  }

  function setInventory(rawApps, rawStudy, applySeed) {
    var n = normalizeInventory(rawApps, rawStudy);
    state.apps = n.apps; state.study = n.study; rebuildIndex();
    if (applySeed) Object.keys(n.seedActive).forEach(function (id) { if (entries[id] == null || entries[id].active == null) entries[id] = Object.assign({ active: true }, entries[id]); });
  }
  function saveInv(pushUp) {
    if (lifecyclePreview() || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) return;
    invTs = nowISO();
    if (pushUp !== false) cloudPushInv();   // inventory lives in Supabase, not localStorage
  }
  /* No local inventory cache any more — the inventory is pulled from Supabase on
     sign-in. Kept as a no-op so existing call sites stay valid. */
  function loadInvLocal() { return false; }

  /* ---------------- CRUD ---------------- */
  function addItem(kind, name, group, goalId) {
    if (lifecyclePreview() || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) return null;
    name = (name || "").trim(); if (!name) return null;
    group = (group || "").trim() || (kind === "app" ? "Other" : "General");
    var id = kind + ":" + uid();
    arrFor(kind).push({ id: id, name: name, group: group }); rebuildIndex();
    patch(id, goalId ? { active: true, goals: [goalId] } : { active: true });
    saveInv(); renderAll(); return id;
  }
  function renameItem(id, name) { if (lifecyclePreview() || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) return; var it = itemById(id); if (!it) return; it.name = (name || "").trim() || it.name; CORE_MEMO = null; saveInv(); }
  function regroupItem(id, group) { if (lifecyclePreview() || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) return; var it = itemById(id); if (!it) return; it.group = (group || "").trim() || it.group; saveInv(); renderAll(); }
  function deleteItem(id) {
    if (lifecyclePreview() || (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())) return;
    var issue = taskWriteIssue(id); if (STALE || issue) { toast(issue || "Update Weekly Focus before deleting from this newer board."); return; }
    var arr = arrFor(kindOf(id)), i = arr.findIndex(function (x) { return x.id === id; });
    if (i >= 0) arr.splice(i, 1);
    var previous = entries[id] || null;
    rebuildIndex(); removeTarget(id); delete entries[id]; delete detailOpen[id];
    save(); saveInv(); cloudDeleteEntry(id, previous); renderAll();
  }

  /* ---------------- model accessors ---------------- */
  function isActive(item) { var e = entries[item.id]; return !!(e && e.active === true); }
  function priOf(id) { var e = entries[id]; return (e && e.pri) || null; }
  function priRankOf(id) { var e = entries[id]; return (e && e.pri) ? PRI_RANK[e.pri] : 3; }
  function activeItems(kind) { return arrFor(kind).filter(function (x) { return isActive(x) && !fgArchived(x.id); }); }
  function backlogItems(kind) { return arrFor(kind).filter(function (x) { return !isActive(x) && !fgArchived(x.id); }); }

  var APP_CATS = ["General Purpose", "Mechanical", "Language Study", "Other"];
  /* build-tool tag on apps: which generator made it */
  var GEN_TAGS = ["Claude AI", "Claude Design", "Cowork"];
  var GEN_CLASS = { "Claude AI": "gen-cai", "Claude Design": "gen-cd", "Cowork": "gen-cw" };
  function genChip(it) { return (it && it.gen) ? '<span class="genchip ' + (GEN_CLASS[it.gen] || "") + '">' + esc(it.gen) + '</span>' : ""; }
  var CAT_CLASS = { "General Purpose": "cat-gp", "Mechanical": "cat-mech", "Language Study": "cat-lang", "Other": "cat-other" };
  var PRI_RANK = { H: 0, M: 1, L: 2 };

  /* view: false = flat list, categories shown as tags on cards (default);
           true  = classic category sections. Persisted UI preference. */
  var VIEW_GROUPED = false;
  try { VIEW_GROUPED = localStorage.getItem("wf2_view_grouped") === "1"; } catch (e) {}
  /* ---- v90 · Focus groups ------------------------------------------------------------------------
     Temporary groups of apps, stored in Supabase so Claude can manage them too (docs/FOCUS-GROUPS.md):
     weekly_focus_groups (one row per group) + weekly_focus_group_apps (one row per app; one group per app).
     Archiving a group hides its apps everywhere (Week, Today, The Five) without touching their entries.
     Restore brings them back; they leave The Five on archive, so star again after restoring. */
  var FG = { groups: [], map: {}, warned: false }, FG_OPEN = null, FG_ARCH_OPEN = false, VIEW_FOCUS = false, FG_COLL = {};
  var FG_SCOPE = null, FG_READY = false, FG_MUTATION = 0, FG_READ = 0;
  try {
    var vfSaved = localStorage.getItem("wf2_view_focus");   // device-wide layout preference, not group navigation
    VIEW_FOCUS = vfSaved === null ? localStorage.getItem("wf2_view_grouped") !== "1" : vfSaved === "1";
  } catch (e) {}
  // Never infer ownership from wf2_last_uid or the old unowned wf_fg_cache /
  // wf_fg_collapsed. Those legacy values stay intact for manual recovery.
  function fgOwner() { return signedIn() ? session.user.id : (offlineKnown() ? storedUid() : null); }
  function fgScopeKey() {
    var owner = fgOwner();
    return owner && cloud && cloud.board ? "wf_fg_scope:" + JSON.stringify([owner, cloud.board]) : null;
  }
  function fgReset() {
    FG = { groups: [], map: {}, warned: false }; FG_SCOPE = null; FG_READY = false;
    FG_MUTATION++; FG_READ++;
    FG_OPEN = null; FG_ARCH_OPEN = false; FG_COLL = {}; FG_PEEK = {};
    FGS = { open: false, gid: null, q: "", ung: false };
    closeFgSheet();
    var hd = $("fgsHead"), bd = $("fgsBody");
    if (hd) hd.textContent = ""; if (bd) bd.textContent = "";
  }
  function fgCanEdit() {
    return !STALE && (!!window.__WF_SEED ||
      (FG_READY && FG_SCOPE && FG_SCOPE === fgScopeKey() && fgOwner() === obUid()));
  }
  function fgRequireEdit() {
    if (fgCanEdit()) return true;
    toast(STALE ? "Update Weekly Focus before editing groups." : "Focus groups are not ready for this account and board. Sync once online to edit them.");
    return false;
  }
  function fgIsOperation(op) {
    return !!op && (op.table === "weekly_focus_groups" || op.table === "weekly_focus_group_apps");
  }
  function fgOperationInScope(op, owner, board) {
    var row = op.method === "delete" ? op.match : op.row;
    return !!row && row.board_id === board && (row.user_id == null || row.user_id === owner);
  }
  // Existing outboxes already have an account/board key. Overlay only those
  // addressed to this scope, including deletes, without consuming any queue entry.
  function fgOverlayPending(groups, map) {
    var owner = fgOwner(), board = cloud.board, deleted = new Set();
    Object.keys(outbox).forEach(function (qk) {
      var op = outbox[qk];
      if (!fgIsOperation(op) || !fgOperationInScope(op, owner, board) || op.table !== "weekly_focus_groups") return;
      var row = op.method === "delete" ? op.match : op.row, gid = row.id;
      if (!gid) return;
      groups = groups.filter(function (g) { return g.id !== gid; });
      if (op.method === "delete") deleted.add(gid);
      else groups.push(Object.assign({}, row));
    });
    Object.keys(outbox).forEach(function (qk) {
      var op = outbox[qk];
      if (!fgIsOperation(op) || !fgOperationInScope(op, owner, board) || op.table !== "weekly_focus_group_apps") return;
      var row = op.method === "delete" ? op.match : op.row, k = row.item_key, gid = row.group_id;
      if (!k || !gid) return;
      var ids = (map[k] || []).filter(function (x) { return x !== gid; });
      if (op.method !== "delete" && !deleted.has(gid)) ids.push(gid);
      if (ids.length) map[k] = ids; else delete map[k];
    });
    if (deleted.size) Object.keys(map).forEach(function (k) {
      var ids = map[k].filter(function (gid) { return !deleted.has(gid); });
      if (ids.length) map[k] = ids; else delete map[k];
    });
    return { groups: groups, map: map };
  }
  function fgLoadLocal() {
    fgReset();
    var key = fgScopeKey(); if (!key) return false;
    FG_SCOPE = key;
    try {
      var c = load(key);
      if (c.v === 1 && Array.isArray(c.groups)) {
        FG.groups = c.groups; FG.map = fgNormMap(c.map);
        FG_COLL = c.collapsed && typeof c.collapsed === "object" ? c.collapsed : {};
        FG_READY = true;
      }
    } catch (e) {}
    var pending = fgOverlayPending(FG.groups, FG.map);
    FG.groups = pending.groups; FG.map = pending.map;
    return FG_READY || FG.groups.length > 0 || Object.keys(FG.map).length > 0;
  }
  function fgSaveLocal() {
    if (!FG_READY || !FG_SCOPE || FG_SCOPE !== fgScopeKey()) return;
    try { localStorage.setItem(FG_SCOPE, JSON.stringify({ v: 1, groups: FG.groups, map: FG.map, collapsed: FG_COLL })); }
    catch (e) { console.warn("[fg] could not store the scoped offline group cache", e && e.message); }
  }
  function fgById(id) { for (var i = 0; i < FG.groups.length; i++) if (FG.groups[i].id === id) return FG.groups[i]; return null; }
  /* v91: an app can sit in several groups. FG.map[k] = [groupId, …]. It hides only when EVERY group it is in is archived. */
  function fgNormMap(m) { var o = {}; Object.keys(m || {}).forEach(function (k) { var v = m[k]; v = Array.isArray(v) ? v : v ? [v] : []; if (v.length) o[k] = v; }); return o; }
  function fgIds(k) { return FG.map[k] || []; }
  function fgHas(k, gid) { return fgIds(k).indexOf(gid) >= 0; }
  function fgGroupsOf(k) { return fgIds(k).map(fgById).filter(Boolean); }
  function fgLiveOf(k) { return fgGroupsOf(k).filter(function (g) { return !g.archived_at; }).sort(fgSort); }
  function fgOf(k) { return fgLiveOf(k)[0] || null; }
  function fgArchived(k) { var gs = fgGroupsOf(k); return gs.length > 0 && gs.every(function (g) { return !!g.archived_at; }); }
  function fgSet(k, gid, on) {
    if (!fgRequireEdit() || !itemById(k) || (on && !fgById(gid))) return false;
    var ids = fgIds(k).slice(), i = ids.indexOf(gid);
    if (on && i < 0) ids.push(gid); else if (!on && i >= 0) ids.splice(i, 1); else return false;
    if (ids.length) FG.map[k] = ids; else delete FG.map[k];
    fgPushMember(k, gid, on); return true;
  }
  function fgSort(a, b) { return (b.focus ? 1 : 0) - (a.focus ? 1 : 0) || (a.ord || 0) - (b.ord || 0) || String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()); }
  function fgLive() { return FG.groups.filter(function (g) { return !g.archived_at; }).sort(fgSort); }
  function fgHue(g) { return typeof g.hue === "number" ? g.hue : hueFor(String(g.name || "")); }
  function fgMembers(gid) { return Object.keys(FG.map).filter(function (k) { return fgHas(k, gid) && itemById(k); }); }
  function fgSigOf(groups, map) {
    return JSON.stringify([groups.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; }).map(function (g) { return [g.id, g.name, g.note || "", g.hue == null ? null : g.hue, g.ord || 0, !!g.focus, g.archived_at || null]; }),
      Object.keys(map).sort().map(function (k) { return [k, (map[k] || []).slice().sort()]; })]);
  }

  /* ---------------- subtask progress ---------------- */
  function subs(k) { var a = getEntry(k).subtasks; return Array.isArray(a) ? a : []; }
  function subCompletionAttrs(k, x) {
    var issue = checklistIssue(k);
    if (!issue && !x.done) issue = TaskEngine.completion(subs(k), x.id).reason;
    return issue ? ' disabled aria-disabled="true" data-completion-blocked="1" title="' + esc(issue) + '"' : '';
  }
  function checklistIssue(k) {
    if (STALE) return "Update Weekly Focus before editing this newer board.";
    if (previewSync) return typeof previewSync.supportsCompletion === "function" && previewSync.supportsCompletion(k) ? "" : "This checklist is not enabled in the sync preview.";
    return taskWriteIssue(k);
  }
  // One validated completion command for all task surfaces. The preview uses
  // only its revision-aware adapter; production keeps its guarded flat writer.
  function completeChecklistTask(k, sid, button) {
    if (!k || !sid || (button && button.disabled)) return false;
    var issue = checklistIssue(k);
    if (issue) { toast(issue); return false; }
    var rows = normSubs(subs(k));
    var task = rows.find(function (x) { return String(x.id) === String(sid); });
    if (!task) { toast("This task no longer exists."); return false; }
    var done = !task.done, result = TaskEngine.command(rows, { type: "done", id: sid, done: done });
    if (!result.ok) { toast(result.reason); return false; }
    if (previewSync) {
      if(previewSync.advancedEnabled) {
        var base=previewBaseFor(k,button);if(base===null)return false;
        previewSync.complete(k,sid,done,base);
      }else previewSync.complete(k, sid, done);
      return true;
    }
    if (!patch(k, { subtasks: result.items })) return false;
    renderAll();
    if (SP_OPEN === k) paintLifeSheet();
    return true;
  }
  // One park / bring-back action for the checklist strip and the Kanban.
  function setTaskParked(key, lsid, park, source) {
    if (previewSync) {
      if (park) LAT_OPEN[key] = true;
      previewEdit(key,previewBaseFor(key,source),lsid,{kind:park ? "park" : "unpark"});
      return true;
    }
    var cur = null;
    normSubs(subs(key)).forEach(function (x) { if (String(x.id) === String(lsid)) cur = x; });
    if (!cur) return false;
    var pat = park ? { lat: true, latAt: Date.now() } : { lat: false, latAt: 0, rv: "" };
    if (park) LAT_OPEN[key] = true;
    if (!patch(key, { subtasks: normSubs(subs(key)).map(function (x) { return String(x.id) === String(lsid) ? Object.assign({}, x, pat, { u: Date.now() }) : x; }) })) return false;
    renderAll();
    toast(park ? "Parked \u2014 in \u201cFor later\u201d, out of Today and the calendar." : "Back in the list.");
    return true;
  }
  // Only the isolated enrolled view can submit typed edits. A refusal
  // must never fall through to the legacy whole-payload patch.
  function previewEditBase(k) {
    return previewSync && typeof previewSync.editRevision === "function" ? previewSync.editRevision(k) : null;
  }
  function previewEditAttrs(k) {
    return previewSync && previewEditBase(k) === null ? ' disabled aria-disabled="true"' : '';
  }
  function previewBaseFor(k, source) {
    var base=previewEditBase(k), detail=source && source.closest("[data-preview-edit-base]");
    return detail && String(base)!==detail.getAttribute("data-preview-edit-base") ? null : base;
  }
  async function previewEdit(k, base, sub, change) {
    try {
      if (previewSync && base !== null && typeof previewSync.edit === "function" &&
          await previewSync.edit(k,base,sub,change)) return true;
    } catch(e) { console.warn("[revision preview]", e); }
    toast("Edit not saved. Refresh or review the pending edit first.");
    return false;
  }
  function previewMove(k, base, ids) {
    // Reorder visible slots; preserve parked rows and tombstones in place.
    // The server requires the complete authoritative permutation.
    var all = subs(k).map(function (x) { return x.id; });
    var seen = new Set(ids), cursor = 0;
    var next = all.map(function (id) { return seen.has(id) ? ids[cursor++] : id; });
    if (cursor !== ids.length || seen.size !== ids.length) return;
    if (next.every(function (id,i) { return id === all[i]; })) return;
    return previewEdit(k,base,null,{kind:"reorder",ids:next});
  }
  function pilotParkingAttrs(k) { return previewEditAttrs(k); }
  function taskReadOnlyHtml(k) {
    if (!STALE && previewSync && previewSync.supportsAdvanced && previewSync.supportsAdvanced(k))
      return '<p class="task-readonly">Finish active subtasks before completing their parent. Reopening or restoring unfinished work reopens its ancestors.</p>';
    if (!STALE && previewSync && previewSync.supportsRepeat && previewSync.supportsRepeat(k))
      return '<p class="task-readonly">Complete each branch after finishing its subtasks. Parking, bringing back and revisit-date changes are unavailable in the sync preview.</p>';
    var issue = STALE ? "Update Weekly Focus before editing this newer board." : taskWriteIssue(k);
    return issue ? '<p class="task-readonly" role="status">' + esc(issue) + '</p>' : '';
  }
  function subProgress(k) { var p = TaskEngine.progress(subs(k)); return p.kind === "checklist" ? p : null; }

  /* ---- subtask identity + cross-device merge ----
     Each subtask carries: { id, t, done, u (last-edit ms), del (tombstone) }.
     Merge is a union by id with per-subtask last-write-wins, so subtasks added on
     different devices both survive; a delete sets del+u (high) so it wins over a
     stale copy instead of being resurrected. Legacy subtasks (no id) get a stable
     id derived from their text so the same legacy item dedupes across devices. */
  function subLegacyId(t) { var s = String(t || ""), h = 5381; for (var i = 0; i < s.length; i++) { h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; } return "l_" + h.toString(36); }
  /* ---- v97 (R022/R006): task contexts come from akatsuki_vocab (ns = 'context'), read on sign-in.
     Stored per subtask as ctx: ['@train', …]. The last good read is cached so the chips work offline.
     Rows are [id, label, short, aliasOf]. label = meta.label, order = meta.ord, fallback = id without '@'.
     A row with meta.alias_of is hidden from pickers and read as its canonical id. */
  var CTX_CACHE = "wf_ctx_vocab", CTX = loadArr(CTX_CACHE);
  function ctxLoad() {
    if (!sb) return;
    sb.from("akatsuki_vocab").select("id,meta").eq("ns", "context").then(function (r) {
      if (r.error) { console.warn("[ctx] akatsuki_vocab read failed", r.error.message); return; }
      var rows = (r.data || []).map(function (v, i) { var m = v.meta || {}, id = String(v.id), sh = id.replace(/^@/, ""); return { o: typeof m.ord === "number" ? m.ord : 1000 + i, r: [id, String(m.label || sh), sh, m.alias_of ? String(m.alias_of) : ""] }; })
        .sort(function (a, b) { return a.o - b.o; }).map(function (x) { return x.r; });
      if (!rows.length || JSON.stringify(rows) === JSON.stringify(CTX)) return;
      CTX = rows; try { localStorage.setItem(CTX_CACHE, JSON.stringify(rows)); } catch (e) {}
      try { renderAll(); } catch (e) {}
    }, function (e) { console.warn("[ctx] akatsuki_vocab read failed", e && e.message); });
  }
  function ctxRow(id) { for (var i = 0; i < CTX.length; i++) if (CTX[i][0] === id) return CTX[i]; return null; }
  function ctxLabel(id) { var r = ctxRow(id); return r ? r[1] : id; }
  function ctxShort(id) { var r = ctxRow(id); return r ? r[2] : String(id).replace(/^@/, ""); }
  function ctxCanon(id) { var r = ctxRow(id); return r && r[3] ? r[3] : id; }
  function ctxPick() { return CTX.filter(function (c) { return !c[3]; }); }
  /* keeps every id, known or not: before the vocab arrives CTX is empty, and dropping ids here would wipe them on the next merge push */
  function ctxNorm(a) { if (!Array.isArray(a)) return []; var out = []; a.forEach(function (c) { c = ctxCanon(String(c || "").trim()); if (c && out.indexOf(c) < 0) out.push(c); }); return out; }
  function normSubs(arr) { return TaskData.normalize(arr, ctxNorm); }
  function mergeSubs(a, b) { return TaskData.merge(a, b, ctxNorm); }
  function visibleSubs(arr) {
    var rows = normSubs(arr);
    if (rows.some(function (x) { return x.archived || x.parentId != null; })) {
      var graph = TaskEngine.analyze(rows);
      if (!graph.issues.length) return rows.filter(function (x) { return graph.active.has(String(x.id)); });
    }
    return rows.filter(function (x) { return !x.del; });
  }
  /* v64 (phase 9): parked tasks — "for later". They stay in the list's count but never nag:
     no Today row, no overdue banner, no calendar dot, no agenda, no flow. */
  function activeSubs(arr) { return visibleSubs(arr).filter(function (s) { return !s.lat; }); }
  function parkedSubs(arr) { return visibleSubs(arr).filter(function (s) { return !!s.lat; }); }
  function agoLabel(ts) {
    if (!ts) return "parked";
    var d = Math.floor((Date.now() - ts) / 86400000);
    if (d <= 0) return "parked today";
    if (d === 1) return "parked yesterday";
    if (d < 30) return "parked " + d + " days ago";
    var m = Math.round(d / 30); return "parked " + m + (m === 1 ? " month" : " months") + " ago";
  }
  function subsKey(arr) { return TaskData.signature(arr, ctxNorm); }
  function subsDiffer(a, b) { return subsKey(a) !== subsKey(b); }

  /* ---------------- v108 · the core: Akatsuki ----------------
     Akatsuki is the truth the rest of the week orbits, so it sits at the centre of the sphere: always in it,
     never one of the Five, never in orbit, never on the picker's table. It is only shown while it has open tasks. */
  var CORE_MEMO = null;   // v113: looked up once per app-list change (isCore runs inside every rank sort)
  function coreId() {
    if (CORE_MEMO && CORE_MEMO.apps === state.apps && CORE_MEMO.n === state.apps.length) return CORE_MEMO.id;
    var a = (state.apps || []).filter(function (x) { return (x.name || "").trim().toLowerCase() === "akatsuki"; })[0];
    CORE_MEMO = { apps: state.apps, n: state.apps.length, id: a ? a.id : null }; return CORE_MEMO.id;
  }
  function isCore(k) { return !!k && k === coreId(); }
  function coreOpen() { var k = coreId(); return k ? activeSubs(subs(k)).filter(function (s) { return !s.done; }) : []; }

  /* ---------------- targets (The Five) ---------------- */
  var MAX_TARGETS = 5;
  function isTarget(k) { return targetOrder.indexOf(k) >= 0; }
  function addTarget(k) { if (isCore(k) || isTarget(k) || targetOrder.length >= MAX_TARGETS) return false; targetOrder.push(k); sphFlag(k); save(); cloudPushBoard(); return true; }
  function addTargetAt(k, at) {
    if (isCore(k) || isTarget(k)) return false;
    if (typeof at !== "number" || at < 0) return addTarget(k);
    if (targetOrder.length >= MAX_TARGETS) targetOrder.pop();   // last Can drops back to Will
    targetOrder.splice(Math.min(at, targetOrder.length), 0, k); sphFlag(k); save(); cloudPushBoard(); return true;
  }
  function removeTarget(k) { var i = targetOrder.indexOf(k); if (i >= 0) { targetOrder.splice(i, 1); if (entries[k]) patch(k, { targetDone: false }); save(); cloudPushBoard(); } }
  function targetDone(k) { return getEntry(k).targetDone === true; }
  function pruneTargets() { targetOrder = targetOrder.filter(function (k) { var it = itemById(k); return it && isActive(it) && !fgArchived(k) && !isCore(k); }); }   // v108: the core never holds a target slot
  function labelFor(k) { var it = itemById(k); return it ? { name: it.name, crumb: it.group } : { name: k, crumb: "" }; }
  /* ---- Ranked Five (v51): rank = position. 1 = Must, 2-5 = Can, 6 = Will ---- */
  function rankedApps() {
    var five = targetOrder.filter(function (k) { return kindOf(k) === "app"; });
    var rest = flatSortActive(activeItems("app")).map(function (a) { return a.id; }).filter(function (k) { return five.indexOf(k) < 0 && !isCore(k); });
    rest.sort(function (a, b) { var sa = sphTier(a), sb = sphTier(b); if (sa !== sb) return sa - sb;   // v111: orbit apps come before apps outside the sphere; v218: inner orbit before the outer ring
      var ra = getEntry(a).rank, rb = getEntry(b).rank, na = typeof ra === "number", nb = typeof rb === "number"; if (na && nb) return ra - rb; if (na) return -1; if (nb) return 1; return 0; });
    return five.concat(rest);
  }
  /* explicit rank: 1-5 lands in The Five at that slot; 6+ orders the rest. Persisted as entries[id].rank
     (per-item Supabase row) so it can be edited from Claude / SQL too. The Five order is targetOrder on __board. */
  /* v111: an emptied slot stays empty. Ranks 1-5 are the Five's apps in order (gaps allowed); everything else is 6, 7, …
     so an app outside the Five never shows a target rank. setRank only reorders: it never pulls a new app into the Five. */
  function fiveApps() { return targetOrder.filter(function (k) { return kindOf(k) === "app"; }); }
  function setRank(id, n) {
    if (isCore(id)) { toast(labelFor(id).name + " is the core of the sphere \u2014 it has no rank"); return; }
    n = Math.max(1, Math.round(n) || 1);
    var five = fiveApps().filter(function (k) { return k !== id; }), nonApps = targetOrder.filter(function (k) { return kindOf(k) !== "app"; });
    var rest = rankedApps().filter(function (k) { return k !== id && five.indexOf(k) < 0; });
    targetOrder.forEach(sphFlag);   // v101: whoever gets pushed out of the five stays in the sphere
    if (n <= MAX_TARGETS) five.splice(Math.min(n - 1, five.length), 0, id);
    else rest.splice(Math.min(n - MAX_TARGETS - 1, rest.length), 0, id);
    while (five.length + nonApps.length > MAX_TARGETS) rest.unshift(five.pop());   // a full Five drops its last app to 6
    targetOrder = five.concat(nonApps); five.forEach(sphFlag);
    if (isTarget(id)) outerOff(id);   // v219: like every other way into the Five, so a later push-out lands in orbit
    five.forEach(function (k, i) { if (getEntry(k).rank !== i + 1) patch(k, { rank: i + 1 }); });
    rest.forEach(function (k, j) { var e = getEntry(k); if (e.rank !== MAX_TARGETS + 1 + j) patch(k, { rank: MAX_TARGETS + 1 + j }); if (e.targetDone) patch(k, { targetDone: false }); });
    save(); cloudPushBoard(); renderAll();
    var r = rankOf(id), role = rankRole(r); toast(labelFor(id).name + " \u2192 #" + r + (role ? " \u00b7 " + role : ""));
  }
  function syncRanks() { var nf = fiveApps().length; rankedApps().forEach(function (k, i) { var r = i < nf ? i + 1 : MAX_TARGETS + 1 + (i - nf); if (getEntry(k).rank !== r) patch(k, { rank: r }); }); }
  function fgCreate(name) {
    if (!fgRequireEdit()) return null;
    var ord = FG.groups.reduce(function (m, g) { return Math.max(m, g.ord || 0); }, 0) + 1;
    var g = { id: "g_" + uid(), name: name, note: null, hue: null, ord: ord, focus: false, archived_at: null };
    FG.groups.push(g); fgPushGroup(g); return g;
  }
  function fgAssign(k, gid) {   // chip popover: toggle one group; "" = leave every group
    if (!fgRequireEdit() || !itemById(k) || (gid && !fgById(gid))) return;
    if (!gid) { fgIds(k).slice().forEach(function (x) { fgSet(k, x, false); }); renderAll(); toast(labelFor(k).name + " → no group"); return; }
    var on = !fgHas(k, gid); fgSet(k, gid, on); renderAll();
    var g = fgById(gid); toast(labelFor(k).name + (on ? " → " : " out of ") + (g ? g.name : "group"));
  }
  function fgArchive(g, on) {
    if (!fgRequireEdit() || fgById(g.id) !== g) return;
    var n = fgMembers(g.id).length;
    g.archived_at = on ? nowISO() : null; fgPushGroup(g);
    if (on) { pruneTargets(); save(); cloudPushBoard(); }
    renderAll();
    toast(on ? "“" + g.name + "” archived — " + n + " app" + (n === 1 ? "" : "s") + " hidden. Restore from Archived groups." : "“" + g.name + "” restored — " + n + " app" + (n === 1 ? "" : "s") + " back.");
  }
  function fgDelete(g) {
    if (!fgRequireEdit() || fgById(g.id) !== g) return;
    FG_MUTATION++;
    Object.keys(FG.map).forEach(function (k) { if (fgHas(k, g.id)) { var ids = fgIds(k).filter(function (x) { return x !== g.id; }); if (ids.length) FG.map[k] = ids; else delete FG.map[k]; } delete outbox["fgm:" + k + "|" + g.id]; });
    FG.groups = FG.groups.filter(function (x) { return x.id !== g.id; }); fgSaveLocal();
    if (FG_SCOPE && FG_SCOPE === fgScopeKey()) queue("fg:" + g.id, { method: "delete", table: "weekly_focus_groups", match: { user_id: fgOwner(), board_id: cloud.board, id: g.id } });   // members cascade
    renderAll(); toast("Group deleted — its apps are ungrouped.");
  }
  /* v90a · Assign sheet: pick a group, tap apps to add/remove. One list, search, "add all shown". */
  var FGS = { open: false, gid: null, q: "", ung: false };
  function fgsApps() {
    var q = FGS.q.trim().toLowerCase();
    return arrFor("app").filter(function (a) {
      if (isSpecialItem(a)) return false;
      if (FGS.ung && fgIds(a.id).length && !fgHas(a.id, FGS.gid)) return false;
      return !q || a.name.toLowerCase().indexOf(q) >= 0 || String(a.group || "").toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { var ra = rankOf(a.id) || 999, rb = rankOf(b.id) || 999; return ra - rb || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
  }
  function openFgSheet(gid) {
    if (!fgRequireEdit()) return;
    var live = fgLive(); if (!live.length) { var nm = prompt("Name your first group"); if (!nm || !nm.trim()) return; var created = fgCreate(nm.trim()); if (!created) return; gid = created.id; }
    FGS.open = true; FGS.gid = gid || (fgLive()[0] || {}).id; FGS.q = "";
    paintFgSheet(); var m = $("fgSheet"); if (m) m.classList.add("open");
    var sheetScope = boardScope;
    setTimeout(function () { if (sheetScope !== boardScope || !FGS.open) return; var i = $("fgsQ"); if (i && window.matchMedia("(pointer:fine)").matches) i.focus(); }, 60);
  }
  function closeFgSheet() { FGS.open = false; var m = $("fgSheet"); if (m) m.classList.remove("open"); }
  function paintFgSheet() {
    if (!FGS.open) return; var hd = $("fgsHead"), bd = $("fgsBody"); if (!hd || !bd) return;
    hd.innerHTML = '<span class="bs-rk" id="fgsN"></span><div class="bs-t"><div class="bs-cr">Focus groups \u00b7 assign</div><div class="bs-nm">Tap to add \u00b7 tap a ticked app to take it out \u00b7 an app can be in several groups</div></div><span></span><button type="button" class="bs-x" data-act="fgsclose" title="Close">\u00d7</button>';
    bd.innerHTML = '<div class="fgs-top"><div class="fgp-list" id="fgsTabs"></div><div class="fgs-bar"><input type="search" id="fgsQ" class="fgs-q" placeholder="Search apps or category" autocomplete="off"><button type="button" class="tbtn" id="fgsUng" data-act="fgsung">Hide grouped elsewhere</button><button type="button" class="tbtn primary" id="fgsAll" data-act="fgsall"></button></div></div><div id="fgsList"></div>';
    var qi = $("fgsQ"); qi.value = FGS.q; qi.oninput = function () { FGS.q = qi.value; paintFgsList(); };
    paintFgsTabs(); paintFgsList();
  }
  function paintFgsTabs() {
    var t = $("fgsTabs"); if (!t) return; var live = fgLive();
    if (!fgById(FGS.gid) || fgById(FGS.gid).archived_at) FGS.gid = live.length ? live[0].id : null;
    t.innerHTML = live.map(function (g) { return '<button type="button" class="fgp-b' + (g.id === FGS.gid ? " on" : "") + '" data-act="fgstab" data-fg="' + esc(g.id) + '" style="--fh:' + fgHue(g) + '">' + esc(g.name) + ' <span class="fgs-c">' + fgMembers(g.id).length + '</span></button>'; }).join("") +
      '<button type="button" class="fgp-b add" data-act="fgnew">+ New group\u2026</button>';
  }
  function paintFgsList() {
    var host = $("fgsList"); if (!host) return;
    var g = fgById(FGS.gid), rows = fgsApps(), inN = 0, outN = 0;
    host.innerHTML = rows.length ? rows.map(function (a) {
      var on = !!(g && fgHas(a.id, g.id)), others = fgGroupsOf(a.id).filter(function (x) { return !g || x.id !== g.id; }), r = rankOf(a.id);
      if (on) inN++; else outN++;
      return '<button type="button" class="fgs-row' + (on ? " on" : "") + (isActive(a) ? "" : " back") + '" data-act="fgstog" data-app="' + esc(a.id) + '"' + (g ? ' style="--fh:' + fgHue(g) + '"' : '') + '>' +
        '<span class="fgs-ck"></span><span class="fgs-rk">' + (r || "") + '</span>' +
        '<span class="fgs-t"><span class="fgs-nm">' + esc(a.name) + '</span><span class="fgs-m">' + gtagHtml("app", a.group) + (isActive(a) ? "" : '<span class="fgs-bk">backlog</span>') + '</span></span>' +
        (others.length ? '<span class="fgs-ins">' + others.map(function (x) { return '<span class="fgs-in' + (x.archived_at ? " arch" : "") + '" style="--fh:' + fgHue(x) + '" title="' + (x.archived_at ? "archived group" : "also in this group") + '">' + esc(x.name) + '</span>'; }).join("") + '</span>' : '<span></span>') + '</button>';
    }).join("") : '<div class="fg-empty">No apps match.</div>';
    var n = $("fgsN"); if (n) n.textContent = g ? fgMembers(g.id).length : 0;
    var all = $("fgsAll"); if (all) { var rm = !!g && !outN && inN > 0; all.textContent = !g ? "Add all" : rm ? "Remove all shown (" + inN + ")" : "Add all shown (" + outN + ")"; all.classList.toggle("rm", rm); all.disabled = !g || (!outN && !inN); }
    var u = $("fgsUng"); if (u) u.classList.toggle("on", FGS.ung);
  }
  function fgsToggle(k) {
    var g = fgById(FGS.gid); if (!g) return;
    fgSet(k, g.id, !fgHas(k, g.id)); renderCols(); paintFgsTabs(); paintFgsList();
  }
  function fgsAddAll() {
    var g = fgById(FGS.gid); if (!g) return; var shown = fgsApps(), n = 0;
    var rm = shown.length && shown.every(function (a) { return fgHas(a.id, g.id); });   // all ticked → button removes
    shown.forEach(function (a) { if (fgSet(a.id, g.id, !rm)) n++; });
    renderCols(); paintFgsTabs(); paintFgsList();
    if (n) toast(rm ? n + " app" + (n === 1 ? "" : "s") + " taken out of " + g.name : n + " app" + (n === 1 ? "" : "s") + " \u2192 " + g.name);
  }
  function fgChip(id) {
    if (!VIEW_FOCUS || kindOf(id) !== "app") return "";
    var g = fgOf(id);
    return '<button type="button" class="fgchip' + (g ? "" : " none") + (FG_OPEN === id ? " open" : "") + '" data-act="fgpick"' + (g ? ' style="--fh:' + fgHue(g) + '"' : '') + ' title="' + (g ? "In " + fgLiveOf(id).map(function (x) { return esc(x.name); }).join(", ") + " — tap to change groups" : "Add to a focus group") + '">' + (g ? (fgLiveOf(id).length > 1 ? "⇄ " + fgLiveOf(id).length + " groups" : "⇄ Groups") : "+ group") + '</button>';
  }
  function fgPopHtml(id) {
    var cur = fgIds(id);
    return '<div class="fgpop"><span class="fgp-l">Groups — tap to add or remove</span><div class="fgp-list">' +
      fgLive().map(function (g) { return '<button type="button" class="fgp-b' + (fgHas(id, g.id) ? " on" : "") + '" data-act="fgset" data-fg="' + esc(g.id) + '" style="--fh:' + fgHue(g) + '">' + esc(g.name) + '</button>'; }).join("") +
      '<button type="button" class="fgp-b none' + (cur.length ? "" : " on") + '" data-act="fgset" data-fg="">No group</button>' +
      '<button type="button" class="fgp-b add" data-act="fgnew">+ New group…</button></div></div>';
  }
  /* v102: a group with nothing in the sphere auto-collapses to one line; tapping it opens it for this session */
  var FG_PEEK = {};
  function fgSphN(gid) { return fgMembers(gid).filter(function (k) { var it = itemById(k); return it && isActive(it) && inSphere(k); }).length; }
  function fgAuto(gid, sN) { return sphereOn() && !sN && !FG_PEEK[gid] && !FG_COLL[gid]; }
  function fgIsColl(gid, sN) { return !!FG_COLL[gid] || fgAuto(gid, sN); }
  function fgSphTag(sN) { return sphereOn() ? '<span class="fg-sph' + (sN ? " on" : "") + '">' + sN + ' in sphere</span>' : ''; }
  function sphFirst(list) { return list.filter(function (it) { return inSphere(it.id); }).concat(list.filter(function (it) { return !inSphere(it.id); })); }
  function fgHead(g, n, sN) {
    var d = document.createElement("div"); sN = sN || 0;
    if (!g) { d.className = "fg-head none"; d.innerHTML = '<span class="fg-nm">No group</span><span class="fg-n">' + n + '</span>' + fgSphTag(sN); return d; }
    var coll = fgIsColl(g.id, sN);
    d.className = "fg-head" + (g.focus ? " focus" : "") + (coll ? " coll" : ""); d.style.setProperty("--fh", fgHue(g));
    d.innerHTML = '<button type="button" class="fg-cv" data-act="fgcoll" data-fg="' + esc(g.id) + '" title="' + (coll ? "Expand" : "Collapse") + '">▾</button>' +
      '<span class="fg-nm" data-act="fgcoll" data-fg="' + esc(g.id) + '">' + esc(g.name) + '</span><span class="fg-n">' + n + '</span>' + fgSphTag(sN) + (g.focus ? '<span class="fg-tag">Focus</span>' : '') +
      '<span class="fg-acts"><button type="button" class="fg-ib add" data-act="fgadd" data-fg="' + esc(g.id) + '" title="Add apps to this group">+ Apps</button><button type="button" class="fg-ib' + (g.focus ? " on" : "") + '" data-act="fgfocus" data-fg="' + esc(g.id) + '" title="' + (g.focus ? "Remove focus" : "Put this group in focus — shows first") + '">★</button>' +
      '<button type="button" class="fg-ib" data-act="fgren" data-fg="' + esc(g.id) + '" title="Rename">\u270e</button>' +
      '<button type="button" class="fg-ib arch" data-act="fgarch" data-fg="' + esc(g.id) + '" title="Archive group — hides its apps everywhere">Archive</button></span>';
    return d;
  }
  function fgRenderActive(host, active) {
    var by = {};
    flatSortActive(active).forEach(function (it) { var gs = fgLiveOf(it.id); if (!gs.length) (by[""] = by[""] || []).push(it); gs.forEach(function (g) { (by[g.id] = by[g.id] || []).push(it); }); });
    fgLive().forEach(function (g) {
      var items = sphFirst(by[g.id] || []), sN = items.filter(function (it) { return inSphere(it.id); }).length;   // v102: sphere apps first
      host.appendChild(fgHead(g, items.length, sN));
      if (fgIsColl(g.id, sN)) return;
      if (g.note) { var nt = document.createElement("div"); nt.className = "fg-note"; nt.textContent = g.note; host.appendChild(nt); }
      if (!items.length) { var em = document.createElement("div"); em.className = "fg-empty"; em.textContent = "No apps on the Week board in this group."; host.appendChild(em); }
      items.forEach(function (it) { host.appendChild(itemCard(it.id)); });
    });
    var rest = sphFirst(by[""] || []);
    if (rest.length) { host.appendChild(fgHead(null, rest.length, rest.filter(function (it) { return inSphere(it.id); }).length)); rest.forEach(function (it) { host.appendChild(itemCard(it.id)); }); }
  }
  function fgTail(host) {
    if (VIEW_FOCUS) { var bar = document.createElement("div"); bar.className = "fg-tailbar"; bar.innerHTML = '<button type="button" class="fg-new main" data-act="fgassign">Assign apps to groups\u2026</button><button type="button" class="fg-new" data-act="fgnew">+ New group</button>'; host.appendChild(bar); }
    var arch = FG.groups.filter(function (g) { return g.archived_at; }).sort(fgSort); if (!arch.length) return;
    var hid = arch.reduce(function (s, g) { return s + fgMembers(g.id).length; }, 0);
    var w = document.createElement("div"); w.className = "fg-arch" + (FG_ARCH_OPEN ? " open" : "");
    w.innerHTML = '<button type="button" class="fg-arch-h" data-act="fgarchtog"><span class="fa-l">Archived groups</span><span class="fa-n">' + arch.length + '</span><span class="fa-h">' + hid + ' app' + (hid === 1 ? "" : "s") + ' hidden · ' + (FG_ARCH_OPEN ? "hide" : "show") + '</span></button>' +
      (FG_ARCH_OPEN ? arch.map(function (g) { var n = fgMembers(g.id).length; return '<div class="fg-arow" style="--fh:' + fgHue(g) + '"><span class="fg-dot"></span><span class="fg-an">' + esc(g.name) + '</span><span class="fg-ac">' + n + ' app' + (n === 1 ? "" : "s") + '</span><button type="button" class="tbtn" data-act="fgrest" data-fg="' + esc(g.id) + '">Restore</button><button type="button" class="fg-x" data-act="fgdel" data-fg="' + esc(g.id) + '" title="Delete group (apps stay, ungrouped)">×</button></div>'; }).join("") : "");
    host.appendChild(w);
  }
  var RANK_OPEN = null;
  function rankPopHtml(id) {
    var n = rankedApps().length, cur = rankOf(id), out = '<div class="rankpop" data-rankpop="' + esc(id) + '"><span class="rp-l">Move to rank</span><div class="rp-grid">';
    for (var i = 1; i <= n; i++) out += '<button type="button" class="rp-b' + (i === cur ? " on" : "") + (i === 1 ? " must" : i === 6 ? " will" : "") + '" data-rank="' + i + '">' + i + '</button>';
    return out + '</div><span class="rp-h">1 Must \u00b7 2\u20135 Can \u00b7 6 Will</span></div>';
  }
  function rankOf(id) { var nf = fiveApps().length, i = rankedApps().indexOf(id); return i < 0 ? 0 : i < nf ? i + 1 : MAX_TARGETS + 1 + (i - nf); }
  function rankRole(r) { return r === 1 ? "Must" : r >= 2 && r <= 5 ? "Can" : r === 6 ? "Will" : ""; }
  function willId() { return rankedApps()[5] || null; }
  function rankBadge(id) {
    var r = rankOf(id); if (!r) return "";
    var role = rankRole(r);
    return '<button type="button" class="rk' + (role ? " rk-" + role.toLowerCase() : "") + (RANK_OPEN === id ? " open" : "") + '" data-act="rank" title="' + (role ? role + " \u2014 rank " + r : "Rank " + r) + ' \u2014 tap to change">' + r + '</button>' + (RANK_OPEN === id ? rankPopHtml(id) : "");
  }
  /* ---- v101 Sphere: any number of apps / topics this week. The top five by rank ARE The Five (targetOrder);
     the rest sit under "Also in the sphere". Membership = entries[id].sph — a per-item row, never the __board blob.
     Items outside the sphere stay in their columns, faint. ---- */
  function sphFlag(k) { if (getEntry(k).sph !== true) patch(k, { sph: true }); }
  /* v218: the outer ring (medium priority). Still in the sphere (sph), marked entries[id].orb2 — a per-item flag, synced like sph */
  function isOuter(k) { return getEntry(k).orb2 === true; }
  function outerOff(k) { if (isOuter(k)) patch(k, { orb2: false }); }
  function sphTier(k) { return getEntry(k).sph !== true ? 2 : isOuter(k) ? 1 : 0; }
  function inSphere(k) { return isCore(k) || isTarget(k) || getEntry(k).sph === true; }
  function sphereExtras() {
    var ra = rankedApps();
    return activeItems("app").concat(activeItems("study"), activeItems("office"))
      .filter(function (x) { return !isSpecialItem(x) && !isTarget(x.id) && !isCore(x.id) && getEntry(x.id).sph === true; })
      .map(function (x) { return x.id; })
      .sort(function (a, b) { var ta = sphTier(a), tb = sphTier(b); if (ta !== tb) return ta - tb; var ia = ra.indexOf(a), ib = ra.indexOf(b); if (ia < 0) ia = 1e6; if (ib < 0) ib = 1e6; return ia - ib || labelFor(a).name.toLowerCase().localeCompare(labelFor(b).name.toLowerCase()); });
  }
  function sphereCount() { return targetOrder.length + sphereExtras().length; }
  function sphereOn() { return targetOrder.length > 0 || sphereExtras().length > 0; }
  function sphereAdd(k, at) {
    if (isCore(k)) return false;
    if (isTarget(k) || (inSphere(k) && typeof at !== "number")) return false;
    targetOrder.forEach(sphFlag);   // pre-v101 targets join the sphere so a push to 6+ never drops them
    sphFlag(k); outerOff(k);
    if (typeof at === "number" && at < MAX_TARGETS) addTargetAt(k, at);
    else if (targetOrder.length < MAX_TARGETS) addTarget(k);
    syncRanks(); return true;
  }
  function sphereRemove(k) {
    if (isCore(k)) return;
    removeTarget(k); if (getEntry(k).sph) patch(k, { sph: false }); outerOff(k);
    syncRanks();
  }
  function sphTile(k) {
    var lab = labelFor(k), prog = subProgress(k), kd = kindOf(k), nx = nextSub(k);
    return '<div class="sph-t k-' + kd + '" data-key="' + esc(k) + '" draggable="true">' +
      '<div class="sph-th">' + (kd === "app" ? rankBadge(k) : '<span class="sph-k">' + (kd === "study" ? "Study" : "Office") + '</span>') +
      '<span class="sph-cr">' + esc(lab.crumb || "") + '</span></div>' +
      '<button type="button" class="sph-x" data-act="sphrm" title="Take out of the sphere">\u00d7</button>' +
      '<div class="sph-nm">' + esc(lab.name) + '</div>' + (nx ? '<div class="sph-nx">' + esc(nx) + '</div>' : '') +
      (prog ? '<div class="tbar"><i style="width:' + Math.round(prog.pct * 100) + '%"></i></div><div class="sph-m">' + prog.done + '/' + prog.total + ' subtasks</div>' : '') + '</div>';
  }
  /* ---- v139 · GOALS. A goal is what apps are built for ("Pass JLPT N2", "Grow at Persol"). Goals are their own list,
     separate from the Week tab's groups: meta.goals = [{id, name, ord}] on the board row, and each app's goals are
     entries[id].goals = [goalId, …] (an app can serve several goals). Both sync like the rest of the board.
     Below the Five the sphere apps are packed by goal: one tile per goal = its lead app (planet) + the goal's other sphere
     apps as moons; an app serving several goals appears in each. A goal with an app in the Five rides on that target card
     instead. At most SPH_SHOW tiles show below the Five (Five + 5 = 10 on screen); the rest fold away. ---- */
  var SPH_SHOW = 5, SPH_MORE_OPEN = false;
  function goalList() { if (!Array.isArray(meta.goals)) return []; return meta.goals.filter(function (g) { return g && g.id && g.name; }).slice().sort(function (a, b) { return (a.ord || 0) - (b.ord || 0) || String(a.name).localeCompare(String(b.name)); }); }
  function goalById(id) { var l = goalList(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function goalHue(g) { return hueFor(String(g.name || "")); }
  function goalsOf(k) { var e = getEntry(k).goals; return (Array.isArray(e) ? e : []).map(goalById).filter(Boolean); }
  function goalMembers(gid) { return Object.keys(itemIndex).filter(function (k) { var e = getEntry(k).goals; return Array.isArray(e) && e.indexOf(gid) >= 0; }); }
  function goalSet(k, gid, on) {
    var cur = (Array.isArray(getEntry(k).goals) ? getEntry(k).goals : []).filter(goalById), i = cur.indexOf(gid);
    if (on && i < 0) cur.push(gid); else if (!on && i >= 0) cur.splice(i, 1); else return false;
    if (!on && meta.fgLead && meta.fgLead[gid] === k) { meta.fgLead = Object.assign({}, meta.fgLead); delete meta.fgLead[gid]; save(); cloudPushBoard(); }   // v149: no longer serving it, so no longer its lead
    patch(k, { goals: cur }); return true;
  }
  function goalAdd(name) {
    name = String(name || "").trim().slice(0, 80); if (!name) return null;
    var ex = goalList().filter(function (g) { return g.name.toLowerCase() === name.toLowerCase(); })[0]; if (ex) return ex.id;
    var gl = Array.isArray(meta.goals) ? meta.goals.slice() : [], ord = gl.reduce(function (m, g) { return Math.max(m, g.ord || 0); }, 0) + 1;
    var g = { id: "go_" + uid(), name: name, ord: ord }; gl.push(g); meta.goals = gl; save(); cloudPushBoard(); return g.id;
  }
  function goalRename(id, name) { name = String(name || "").trim().slice(0, 80); if (!name) return; meta.goals = (meta.goals || []).map(function (g) { return g.id === id ? Object.assign({}, g, { name: name }) : g; }); save(); cloudPushBoard(); }
  function goalDelete(id) {
    goalMembers(id).forEach(function (k) { goalSet(k, id, false); });
    meta.goals = (meta.goals || []).filter(function (g) { return g.id !== id; });
    if (meta.fgLead && meta.fgLead[id]) { meta.fgLead = Object.assign({}, meta.fgLead); delete meta.fgLead[id]; }
    save(); cloudPushBoard();
  }
  /* v146 · LINKS on a goal: Claude chats, Claude Code sessions and plain web pages that serve the goal too.
     meta.goals[i].links = [{id, kind: "chat"|"code"|"web", t, url, cid?}] (cid = a saved chat from the Chats tab). Syncs with meta.goals. */
  function linkKind(u) { u = String(u || ""); if (/^https?:\/\/(www\.)?(claude\.ai\/code\b|code\.claude\.com)/i.test(u)) return "code"; if (/^https?:\/\/(www\.)?claude\.ai\//i.test(u)) return "chat"; return "web"; }
  function cleanUrl(u) {
    u = String(u || "").trim(); if (!u) return "";
    if (!/^https?:\/\//i.test(u)) { if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(u)) u = "https://" + u; else return ""; }
    try { var x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch (e) { return ""; }
  }
  function linkDefName(url, kind) { if (kind === "chat") return "Claude chat"; if (kind === "code") return "Claude Code session"; try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return "Link"; } }
  function goalLinks(gid) { var g = goalById(gid); return g && Array.isArray(g.links) ? g.links.filter(function (l) { return l && l.id && l.url; }) : []; }
  function goalLinksSet(gid, fn) { meta.goals = (meta.goals || []).map(function (g) { return g && g.id === gid ? Object.assign({}, g, { links: fn(Array.isArray(g.links) ? g.links.slice() : []) }) : g; }); save(); cloudPushBoard(); }
  function goalLinkAdd(gid, url, t, cid) {
    if (!goalById(gid)) return null; url = cleanUrl(url); if (!url) return null;
    var ex = goalLinks(gid).filter(function (l) { return l.url === url; })[0]; if (ex) return ex.id;
    var kind = linkKind(url), l = { id: "gl_" + uid(), kind: kind, t: String(t || "").trim().slice(0, 120) || linkDefName(url, kind), url: url };
    if (cid) l.cid = String(cid);
    goalLinksSet(gid, function (a) { a.push(l); return a; }); return l.id;
  }
  function goalLinkDel(gid, lid) { goalLinksSet(gid, function (a) { return a.filter(function (l) { return !l || l.id !== lid; }); }); }
  function sphLive(k) { var it = itemById(k); return !!it && inSphere(k) && !isCore(k) && isActive(it) && !isSpecialItem(it); }
  function goalSphere(gid) { return goalMembers(gid).filter(sphLive); }
  function sphOrder() { return targetOrder.concat(sphereExtras()); }
  function pkgLeadOf(g, mem) {
    var L = meta.fgLead && meta.fgLead[g.id]; if (L && mem.indexOf(L) >= 0) return L;
    var o = sphOrder(); return mem.slice().sort(function (a, b) { var ia = o.indexOf(a), ib = o.indexOf(b); return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib); })[0];
  }
  /* v157: show selected goals; keep the complete list in the shared picker. */
  function goalRowHtml(k) {
    if (isCore(k)) return "";
    var selected = goalsOf(k).map(function (g) {
      return '<span class="goal-chip on goal-selected" data-selected-goal="' + esc(g.id) + '" style="--gh:' + goalHue(g) + '">' + esc(g.name) + '</span>';
    }).join("");
    return '<div class="goal-row" role="group" aria-label="Goals">' + selected + '<button type="button" class="goal-chip add" data-act="goalpick" aria-haspopup="dialog" aria-label="Choose goals for ' + esc(labelFor(k).name) + '">+ New goal</button></div>';
  }
  function detailFocus(k, selector) {
    var sheet = $("bsBody");
    if (BS_ID === k && sheet) return sheet.querySelector(selector);
    var item = document.querySelector('[data-key="' + cssEsc(k) + '"]');
    return item && item.querySelector(selector);
  }
  function openAppGoals(k, source, after) {
    if (!itemById(k) || !window.WFDetailUI) return;
    WFDetailUI.openGoals({
      name: labelFor(k).name, source: source,
      goals: function () { var on = goalsOf(k).map(function (g) { return g.id; }); return goalList().map(function (g) {
        return { id: g.id, name: g.name, selected: on.indexOf(g.id) >= 0, lead: !!(meta.fgLead && meta.fgLead[g.id] === k) };
      }); },
      toggle: function (gid, on) { if (goalById(gid)) goalSet(k, gid, on); },
      create: function (name) { var gid = goalAdd(name); if (gid) goalSet(k, gid, true); return gid; },
      toggleLead: function (gid, on) {
        if (!goalById(gid) || !goalsOf(k).some(function (g) { return g.id === gid; })) return;
        meta.fgLead = Object.assign({}, meta.fgLead || {});
        if (on) meta.fgLead[gid] = k; else if (meta.fgLead[gid] === k) delete meta.fgLead[gid];
        save(); cloudPushBoard();
      },
      onClose: function () { renderAll(); if (after) after(); },
      returnFocus: function () {
        if (source && source.isConnected) return source;
        return document.querySelector('.sd-info:not([hidden]) [data-sd="gset"], .sd-rv:not([hidden]) [data-sd="gset"]') || detailFocus(k, '[data-act="goalpick"]');
      }
    });
  }
  function spherePackages() {
    var o = sphOrder(), pos = function (k) { var i = o.indexOf(k); return i < 0 ? 1e6 : i; }, tiles = [], covered = {};
    goalList().forEach(function (g) {
      var m = goalSphere(g.id); if (!m.length) return;
      m.forEach(function (k) { covered[k] = 1; });
      if (m.some(isTarget)) return;   // rides on its target card in the Five
      var lead = pkgLeadOf(g, m);
      tiles.push({ g: g, lead: lead, moons: m.filter(function (k) { return k !== lead; }).sort(function (a, b) { return pos(a) - pos(b); }), pos: pos(lead) });
    });
    sphereExtras().forEach(function (k) { if (!covered[k]) tiles.push({ g: null, lead: k, moons: [], pos: pos(k) }); });
    return tiles.sort(function (a, b) { return a.pos - b.pos || (a.g ? 0 : 1) - (b.g ? 0 : 1); });
  }
  /* moons riding on a target card: the other sphere apps serving the target's goals (not other targets) */
  function targetMoons(k) {
    var seen = {}, out = [];
    goalsOf(k).forEach(function (g) { goalSphere(g.id).forEach(function (m) { if (m !== k && !isTarget(m) && !seen[m]) { seen[m] = 1; out.push(m); } }); });
    return out;
  }
  function moonChips(ks, max) {
    max = max || 4;
    ks = ks.filter(function (m) { return getEntry(m).gdim !== true; }).concat(ks.filter(function (m) { return getEntry(m).gdim === true; }));   // v150: inactive apps last, dimmed
    return ks.slice(0, max).map(function (m) { return '<button type="button" class="sph-moon k-' + kindOf(m) + (getEntry(m).gdim === true ? ' dim' : '') + '" data-act="pkgopen" data-key="' + esc(m) + '" title="Open ' + esc(labelFor(m).name) + '">' + esc(labelFor(m).name) + '</button>'; }).join("") +
      (ks.length > max ? '<span class="sph-moon more">+' + (ks.length - max) + '</span>' : '');
  }
  /* v148: a goal's links (Claude chats, Claude Code sessions, web pages) as small chips on the board: goal tiles and Five cards */
  var GL_ICO = { chat: "\ud83d\udcac", code: "</>", web: "\ud83d\udd17" };
  function goalLinkChips(ls, max) {
    max = max || 3;
    ls = ls.filter(function (l) { return !l.off; }).concat(ls.filter(function (l) { return l.off; }));   // v150: inactive links last, dimmed
    return ls.slice(0, max).map(function (l) { var kd = GL_ICO[l.kind] ? l.kind : "web";
        return '<a class="sph-glink gl-' + kd + (l.off ? ' off' : '') + '" href="' + esc(l.url) + '" target="_blank" rel="noopener" draggable="false" title="' + esc(l.t + " \u2014 " + l.url) + '"><span class="gl-i" aria-hidden="true">' + esc(GL_ICO[kd]) + '</span><span class="gl-t">' + esc(l.t) + '</span></a>'; }).join("") +
      (ls.length > max ? '<span class="sph-moon more" title="All links are in the Sphere Draft, By goal">+' + (ls.length - max) + '</span>' : '');
  }
  function linksOfGoals(gs) { var seen = {}, out = []; gs.forEach(function (g) { goalLinks(g.id).forEach(function (l) { if (!seen[l.url]) { seen[l.url] = 1; out.push(l); } }); }); return out; }
  function pkgTile(t) {
    if (!t.g) return sphTile(t.lead);
    var g = t.g, n = t.moons.length;
    return '<div class="sph-pk" style="--fh:' + goalHue(g) + '">' +
      '<div class="sph-pkh"><span class="sph-pkn" title="Goal">◎ ' + esc(g.name) + '</span>' +
        (n ? '<button type="button" class="sph-pkb" data-act="pkglead" data-goal="' + esc(g.id) + '" title="Make the next app the lead">⇄ lead</button>' : '') + '</div>' +
      sphTile(t.lead) +
      (n ? '<div class="sph-moons" aria-label="Also serving this goal">' + moonChips(t.moons, 6) + '</div>' : '') +
      (function () { var gl = goalLinks(g.id); return gl.length ? '<div class="sph-moons sph-glinks" aria-label="Links for ' + esc(g.name) + '">' + goalLinkChips(gl, 4) + '</div>' : ''; })() + '</div>';
  }
  function renderSphereMore() {
    var mh = $("sphereMore"); if (!mh) return;
    var ex = sphereExtras(), full = targetOrder.length >= MAX_TARGETS;
    var add = full ? '<button type="button" class="sph-add" data-act="tpick">+ Add to sphere<br><span>or drag a card up here</span></button>' : '';
    if (!ex.length) { mh.innerHTML = add ? '<div class="sph-grid sph-grid-solo">' + add + '</div>' : ''; return; }
    var tiles = spherePackages(), shown = SPH_MORE_OPEN ? tiles : tiles.slice(0, SPH_SHOW), rest = tiles.length - SPH_SHOW, np = tiles.filter(function (t) { return t.g; }).length;
    mh.innerHTML = '<div class="sph-div"><span class="sph-dl">Also in the sphere</span><i></i><span class="sph-dh">' + ex.length + ' apps' + (np ? ' · ' + np + ' goal' + (np === 1 ? '' : 's') : '') + ' · rank one 1–5 or drag it into the top row to make it a target</span></div>' +
      '<div class="sph-grid">' + shown.map(pkgTile).join("") + (rest <= 0 || SPH_MORE_OPEN ? add : '') + '</div>' +
      (rest > 0 ? '<button type="button" class="sph-morebtn" data-act="sphmore" aria-expanded="' + (SPH_MORE_OPEN ? "true" : "false") + '">' + (SPH_MORE_OPEN ? "Show less" : "+" + rest + " more · " + tiles.slice(SPH_SHOW).map(function (t) { return t.g ? t.g.name : labelFor(t.lead).name; }).slice(0, 4).join(", ") + (rest > 4 ? "…" : "")) + '</button>' : '');
  }

  /* ============================================================
     RENDER
     ============================================================ */
  /* ---- liveliness state (entrance, detail-open, ring count-up, drag) ---- */
  var ENTER = false;        // one-shot: entrance-animate the next full render
  var OPENING = null;       // id whose detail panel should play the open animation
  var lastPctShown = 0;     // previous hero-ring value, for the count-up + sweep
  var DRAG = { id: null, type: null, kind: null };

  function renderAll() {
    var hadCore = targetOrder.some(isCore); pruneTargets(); if (hadCore && (boardPulled || !cloudConfigured())) { save(); cloudPushBoard(); }
    renderPulse(); renderFive(); renderCols(); renderMeta(); renderHome(); renderTaskDiagram(false); renderAllKanban(false); if (FGS.open) { paintFgsTabs(); paintFgsList(); }
    if (window.WFSphereDraft && window.WFSphereDraft.isOpen()) window.WFSphereDraft.refresh();   // v107: a sync pull while the draft is open
    if (window.WFAppTree && sphereViewId === "sphereAppTree") window.WFAppTree.sync();   // v213: tap-through follows the board just loaded
    if (ENTER) { ENTER = false; setTimeout(function () { var ns = document.querySelectorAll(".wf-enter"); for (var i = 0; i < ns.length; i++) ns[i].classList.remove("wf-enter"); }, 720); }
    lastCloudSig = boardSig();
  }

  function renderPulse() {
    var done = targetOrder.filter(targetDone).length, total = targetOrder.length;
    var pct = total ? done / total : 0;
    var el = $("pulse");
    var msg;
    if (!total) msg = "Pull apps into the sphere below \u2014 its top five by rank are this week\u2019s targets.";
    else if (done === total) msg = "<b>Every target cleared.</b> Re-curate for next week, or print the sheet.";
    else msg = "<b>" + done + " of " + total + "</b> targets done. Stay on the five \u2014 everything else is just noise.";
    el.innerHTML =
      '<div class="ring">' + ringSVG(pct, 96, 9, { t: "track", f: "fill" }) +
        '<div class="center"><span class="pct">' + Math.round(pct * 100) + '%</span><span class="pctlbl">Week</span></div></div>' +
      '<div class="pulse-copy"><h2>This Week\'s Focus</h2><p>' + msg + '</p>' +
        '<div class="pulse-stats">' +
          '<div class="pstat"><span class="n">' + done + '/' + total + '</span><span class="l">Targets</span></div>' +
          '<div class="pstat apps"><span class="n">' + activeItems("app").length + '</span><span class="l">Apps active</span></div>' +
          '<div class="pstat study"><span class="n">' + activeItems("study").length + '</span><span class="l">Topics active</span></div>' +
        '</div></div>';
    // count the percentage up, and sweep the ring from its previous value
    var pctEl = el.querySelector(".pct");
    if (pctEl) animateCount(pctEl, Math.round(lastPctShown * 100), Math.round(pct * 100));
    var fill = el.querySelector(".ring .fill");
    if (fill) { var rr = (96 - 9) / 2, cc = 2 * Math.PI * rr; fill.style.strokeDashoffset = (cc * (1 - lastPctShown)).toFixed(1); requestAnimationFrame(function () { requestAnimationFrame(function () { fill.style.strokeDashoffset = (cc * (1 - pct)).toFixed(1); }); }); }
    lastPctShown = pct;
  }

  /* v108: the core bar only appears while Akatsuki has open tasks: on Today above Build, on the Week tab above the Five */
  function coreBarIn(id, before) {
    var cb = $(id); if (cb || !before || !before.parentNode) return cb;
    cb = document.createElement("button"); cb.type = "button"; cb.id = id; cb.className = "core-bar"; cb.setAttribute("data-act", "coreopen");
    before.parentNode.insertBefore(cb, before); return cb;
  }
  var logosWired = false;
  function renderCore() {
    if (window.WFLogos) {   // v109: logos come from Akatsuki's store (or the app's own site until it exists)
      if (!logosWired) { logosWired = true; window.WFLogos.onChange(function () { renderCore(); if (window.WFSphereDraft && window.WFSphereDraft.isOpen()) window.WFSphereDraft.refresh(); }); }
      window.WFLogos.refresh(state.apps);
    }
    var bb = $("buildBand"), k = coreId(), o = coreOpen(), lg = k && window.WFLogos ? window.WFLogos.logoFor(itemById(k)) : null;
    [coreBarIn("coreBar", $("fiveGrid")), coreBarIn("coreBarToday", bb && bb.previousElementSibling)].forEach(function (cb) {
      if (!cb) return;
      cb.hidden = !k; if (cb.hidden) return;   // v145: always shown while there is a core; dimmed when it has nothing open
      var clear = !o.length; cb.classList.toggle("core-dim", clear);
      cb.setAttribute("aria-label", labelFor(k).name + ", core of the sphere: " + (clear ? "all clear" : o.length + " open") + ". Open it");
      cb.innerHTML = '<span class="core-moon" aria-hidden="true">' + (lg && lg.url ? '<img src="' + esc(lg.url) + '" alt="" referrerpolicy="no-referrer">' : lg && lg.emoji ? esc(lg.emoji) : '') + '</span><span class="core-txt"><span class="core-k">Core \u00b7 ' + esc(labelFor(k).name) + '</span>' +
        '<span class="core-next">' + (clear ? "Nothing open \u2014 tap to add the next phase" : "Next: " + esc(o[0].t || "")) + '</span></span><span class="core-n">' + (clear ? "All clear" : o.length + " open") + '</span>';
    });
  }
  function renderFive() {
    renderCore();
    var grid = $("fiveGrid"); grid.innerHTML = "";
    if (ENTER) grid.classList.add("wf-enter");
    targetOrder.forEach(function (k, i) {
      var lab = labelFor(k), done = targetDone(k), prog = subProgress(k);
      var card = document.createElement("div");
      card.className = "tcard" + (done ? " done" : "") + (i === 0 && kindOf(k) === "app" ? " must" : "");
      card.setAttribute("data-tkey", k);
      card.setAttribute("draggable", "true");
      card.setAttribute("data-tkind", kindOf(k));
      var m = lab.crumb ? esc(lab.crumb) : (kindOf(k) === "app" ? "App" : "Study");
      var sv = visibleSubs(subs(k)), svShow = sv.slice(0, 5);
      var subList = sv.length ? '<ul class="tsubs" data-key="' + esc(k) + '">' + svShow.map(function (x) {
        return '<li data-sid="' + esc(x.id) + '"><button class="sub-check' + (x.done ? " on" : "") + '" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(k, x) + '></button><span class="tsub-text" title="' + esc(x.t || "") + '">' + esc(x.t || "subtask") + '</span></li>';
      }).join("") + (sv.length > svShow.length ? '<li class="tmore">+' + (sv.length - svShow.length) + ' more</li>' : '') + '</ul>' : '';
      card.innerHTML =
        '<span class="tghost">' + (i + 1) + '</span>' +
        '<div class="thead">' + (kindOf(k) === "app" ? '<button type="button" class="tnum tnum-btn" data-act="rank" data-key="' + esc(k) + '" title="Tap to change rank">0' + (i + 1) + '</button>' + (RANK_OPEN === k ? rankPopHtml(k) : '') : '<span class="tnum">0' + (i + 1) + '</span>') + (kindOf(k) === "app" && rankRole(i + 1) ? '<span class="trole trole-' + rankRole(i + 1).toLowerCase() + '">' + rankRole(i + 1) + '</span>' : '') + '<span class="trule"></span>' + (prog ? '<span class="tprog-n">' + prog.done + '/' + prog.total + '</span>' : '') + '</div>' +
        '<button class="tcheck' + (done ? " on" : "") + '" data-act="tdone" title="Mark done"></button>' +
        '<div class="ttitle">' + esc(lab.name) + '</div>' +
        '<div class="tmeta">' + m + '</div>' +
        (prog ? '<div class="tbar"><i style="width:' + Math.round(prog.pct * 100) + '%"></i></div>' : '') +
        subList +
        (function () { var tm = targetMoons(k), gs = goalsOf(k), gl = linksOfGoals(gs); return gs.length || tm.length ? '<div class="tmoons"><span class="tmoons-k">\u25ce ' + esc(gs.map(function (g) { return g.name; }).join(" \u00b7 ")) + '</span>' + moonChips(tm, 4) + (gl.length ? '<span class="tglinks">' + goalLinkChips(gl, 3) + '</span>' : '') + '</div>' : ''; })() +
        '<button class="tdrop" data-act="tdrop" title="Take out of the sphere">\u00d7</button>';
      grid.appendChild(card);
    });
    if (targetOrder.length < MAX_TARGETS) {
      var add = document.createElement("div");
      add.className = "tcard empty"; add.setAttribute("data-act", "tpick");
      add.innerHTML = '<span class="plus">+</span><span class="etxt">Add to sphere</span>';
      grid.appendChild(add);
    }
    var sc = sphereCount();   // v101: the Will card is gone — rank 6+ lives under "Also in the sphere"
    $("fiveCount").textContent = targetOrder.length + "/" + MAX_TARGETS + (sc > targetOrder.length ? " \u00b7 " + sc + " in sphere" : "");
    renderSphereMore();
  }

  /* ---- scheduled tasks: date (+ optional time) on Special subtasks ---- */
  var WF_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var WF_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function fmtTime(t) { var h = parseInt(t.slice(0, 2), 10), m = t.slice(3, 5), ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return h + ":" + m + " " + ap; }
  function whenInfo(w) {
    var ds = w.slice(0, 10), tm = w.length > 10 ? w.slice(11, 16) : "";
    var d = new Date(ds + "T00:00:00"), now = new Date();
    if (isNaN(d)) return null;
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = Math.round((d - today) / 86400000);
    var lbl = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
      : (diff > 1 && diff < 7) ? WF_DOW[d.getDay()] : WF_MON[d.getMonth()] + " " + d.getDate();
    var time = tm ? fmtTime(tm) : "";
    /* deadline zone (build 17): overdue, past its time today, or inside the
       final 3 hours before a timed deadline \u2192 the task turns ASAP-red. */
    var minsLeft = null, pastDue = diff < 0;
    if (diff === 0 && tm) {
      minsLeft = (parseInt(tm.slice(0, 2), 10) * 60 + parseInt(tm.slice(3, 5), 10)) - (now.getHours() * 60 + now.getMinutes());
      if (minsLeft < 0) pastDue = true;
    }
    var asap = pastDue || (diff === 0 && (!tm || minsLeft <= 180));
    return {
      diff: diff, day: d.getDate(), dow: WF_DOW[d.getDay()], time: time,
      hasTime: !!tm, minsLeft: minsLeft, pastDue: pastDue, asap: asap,
      label: lbl + (time ? " \u00b7 " + time : ""),
      rel: diff < 0 ? (-diff) + "d overdue" : pastDue ? "past due" : diff === 0 ? "today" : diff === 1 ? "tomorrow" : "in " + diff + " days",
      cls: pastDue ? " over" : diff === 0 ? " today" : "",
      full: WF_DOW[d.getDay()] + ", " + WF_MON[d.getMonth()] + " " + d.getDate() + (time ? " at " + time : "")
    };
  }
  function renderUrgentDeadlines() {
    var rows = [];
    ["app","study","office"].forEach(function (kind) {
      activeItems(kind).forEach(function (item) {
        var tasks = subs(item.id);
        if (!tasks.some(function (t) { return t && t.when && (t.urg || t.dl); })) return;
        var graph = TaskEngine.analyze(tasks);
        graph.actionable.forEach(function (id) {
          var task = graph.byId.get(id);
          if (task.done || !(task.urg || task.dl) || typeof task.when !== "string" || !task.when) return;
          var due = whenInfo(task.when);
          if (due && due.diff <= 0) rows.push({ item:item, task:task, due:due,
            parent:task.parentId == null ? null : graph.byId.get(String(task.parentId)) });
        });
      });
    });
    rows.sort(function (a,b) {
      return Number(b.due.pastDue) - Number(a.due.pastDue) || a.task.when.localeCompare(b.task.when) ||
        a.item.name.localeCompare(b.item.name);
    });
    $("urgentCount").textContent = rows.length;
    $("urgentCount").classList.toggle("has-due", rows.length > 0);
    var html = rows.length ? rows.map(function (r) {
      var address = esc(JSON.stringify([r.item.id,r.task.id]));
      return '<li><strong>' + esc(r.task.t || "Untitled task") + '</strong><small>' +
        esc([r.item.name,r.parent && (r.parent.t || "Untitled task"),r.due.rel,r.due.time].filter(Boolean).join(" · ")) +
        '</small><div><button type="button" class="tbtn" data-due-settings="' + address + '">Task settings</button> ' +
        '<button type="button" class="tbtn" data-due-reminder="' + address + '">Reminder / snooze</button></div></li>';
    }).join("") : "";
    var host = $("urgentRows");
    var markup = html ? '<ul>' + html + '</ul>' : '<p>No urgent deadlines due today or overdue.</p>';
    if (host._deadlineMarkup !== markup) { host.innerHTML = markup; host._deadlineMarkup = markup; }
  }
  function whenChipHtml(x,k) {
    if (!x.when) return '<button class="sub-when add" data-act="whenedit"' + previewEditAttrs(k) + ' title="Add a date">' + IC.cal + '</button>';
    var v = whenView(x);
    if (!v) return '<button class="sub-when add" data-act="whenedit"' + previewEditAttrs(k) + ' title="Add a date">' + IC.cal + '</button>';
    return '<button class="sub-when' + (x.done ? " done" : v.cls) + '" data-act="whenedit"' + previewEditAttrs(k) + ' title="' + esc(v.w.full) + ' \u2014 click to change">' + esc(v.label) + '</button>';
  }
  /* ---- task metadata (build 17): mode tag + urgent flag ---- */
  var spReveal = {};   // per-card: temporarily reveal tasks hidden by the mode filter
  function subModeOk(md, mode) { md = md || "b"; return md === "b" || md === (mode === "office" ? "o" : "p"); }
  function subRank(x) {
    if (x.done) return 6;
    var v = whenView(x);
    if (v && v.w.pastDue) return 0;   // overdue outranks everything \u2014 even urgent
    if (x.urg) return 1;
    if (!v) return 5;
    return v.asap ? 2 : v.soon ? 3 : 4;
  }
  function subModeTag(x) {
    var md = x.md || "b";
    if (md === "b") return "";
    return '<span class="sub-mode ' + md + '">' + (md === "o" ? "Office" : "Personal") + "</span>";
  }
  /* SINGLE SOURCE OF TRUTH for tags: add a key+label here and it appears everywhere —
     task chips, chat sections, chat chips, and the Week tag-filter bar (built from this list). */
  var SUB_TAGS = { ca: "Claude AI", cd: "Claude Design", cw: "Cowork", td: "3D Model" };
  var TAG_KEYS = Object.keys(SUB_TAGS);
  function subTagBtn(x,k) {
    var tg = x.tag && SUB_TAGS[x.tag] ? x.tag : "";
    return '<button class="sub-tag ' + (tg || "none") + '" data-act="tagcycle"' + previewEditAttrs(k) + ' title="' + (tg ? SUB_TAGS[tg] + " \u2014 tap to change / clear" : "Tag this task: " + TAG_KEYS.map(function (k) { return SUB_TAGS[k]; }).join(" / ")) + '">' + (tg ? SUB_TAGS[tg] : "+ tag") + "</button>";
  }
  function subCtxBtn(x,k) {
    var c = x.ctx || [];
    return '<button class="sub-ctx' + (c.length ? "" : " none") + '" data-act="ctxedit"' + previewEditAttrs(k) + ' title="' + esc(c.length ? c.map(ctxLabel).join(", ") + " \u2014 tap to change" : "Where can this be done? Tap to add a context") + '">' + (c.length ? c.map(function (id) { return '<span>@' + esc(ctxShort(id)) + '</span>'; }).join("") : "@") + '</button>';
  }
  function subCtxChips(x) { return (x.ctx || []).map(function (id) { return '<span class="hchip ctx" title="' + esc(ctxLabel(id)) + '">@' + esc(ctxShort(id)) + '</span>'; }).join(""); }
  var LAT_OPEN = {};
  function latBtn(x,k) { return '<button class="sub-lat" data-act="latpark"' + pilotParkingAttrs(k) + ' title="Park this for later \u2014 it leaves the list but stays in the count">\u23f8</button>'; }
  function latStripHtml(id) {
    var pk = parkedSubs(subs(id)); if (!pk.length) return "";
    var open = !!LAT_OPEN[id];
    pk.sort(function (a, b) { return (b.latAt || 0) - (a.latAt || 0); });
    return '<div class="lat-strip' + (open ? " open" : "") + '"><button type="button" class="lat-head" data-act="latstrip">' + (open ? "\u25be" : "\u25b8") + ' For later <b>(' + pk.length + ')</b></button>' +
      (open ? '<ul class="lat-list">' + pk.map(function (x) {
        return '<li data-sid="' + esc(x.id) + '"><span class="lat-t">' + esc(x.t || "task") + '</span>' +
          '<span class="lat-when">' + esc(agoLabel(x.latAt)) + (x.when ? " \u00b7 " + esc(hFmt(String(x.when).slice(0, 10))) : "") + '</span>' +
          (x.ctx && x.ctx.length ? subCtxChips(x) : "") +
          '<label class="lat-rvw' + (x.rv ? " on" : "") + '" title="Revisit on \u2014 set a date to come back to this">' + (x.rv ? "\u21bb " + esc(hFmt(x.rv)) : "\u21bb revisit") + '<input type="date" data-latrv="1"' + pilotParkingAttrs(id) + ' value="' + esc(x.rv || "") + '"></label>' +
          '<button class="lat-act" data-act="latback"' + pilotParkingAttrs(id) + ' title="Put it back in the list">Bring back</button>' +
          '<button class="lat-act done" data-act="latdone"' + subCompletionAttrs(id, x) + '>' + (x.done ? "Reopen" : "Done") + '</button></li>';
      }).join("") + '</ul>' : "") + '</div>';
  }
  function subFlagBtn(x,k) {
    return '<button class="sub-flag' + (x.urg ? " on" : "") + '" data-act="urgtoggle"' + previewEditAttrs(k) + ' title="' + (x.urg ? "Urgent \u2014 tap to clear" : "Mark urgent \u2014 pins it on top in red") + '">' + IC.flag + "</button>";
  }

  /* ---- dated view of a task. Countdown-deadline (dl) tasks escalate:
     "N days left" \u2014 amber inside 7 days, red/ASAP inside 2. ---- */
  function whenView(x) {
    if (!x.when) return null;
    var w = whenInfo(x.when); if (!w) return null;
    var v = { w: w, label: w.label, rel: w.rel, cls: w.cls, asap: w.asap, soon: false };
    if (x.dl && w.diff > 0) {
      v.label = w.diff + (w.diff === 1 ? " day left" : " days left");
      v.rel = v.label;
      if (w.diff <= 2) { v.asap = true; v.cls = " over"; }
      else if (w.diff <= 7) { v.soon = true; v.cls = " soon"; }
      else v.cls = "";
    }
    return v;
  }

  /* ---- mode hours: when single-mode tasks are live on the Today screen ---- */
  function modeHours() {
    var h = meta.hours || {};
    return { p: Array.isArray(h.p) ? h.p : ["19:00", "22:00"], o: Array.isArray(h.o) ? h.o : ["09:00", "18:00"] };
  }
  function hhmmNow() { var n = new Date(); return String(n.getHours()).padStart(2, "0") + ":" + String(n.getMinutes()).padStart(2, "0"); }
  function inWindow(md) {
    if (!md || md === "b") return true;
    var r = modeHours()[md], n = hhmmNow();
    if (!r || !r[0] || !r[1]) return true;
    return r[0] <= r[1] ? (n >= r[0] && n <= r[1]) : (n >= r[0] || n <= r[1]);
  }
  function fmtRange(r) { return fmtTime(r[0]) + "\u2013" + fmtTime(r[1]); }
  function openHours() {
    var h = modeHours();
    $("hrOs").value = h.o[0]; $("hrOe").value = h.o[1];
    $("hrPs").value = h.p[0]; $("hrPe").value = h.p[1];
    $("hoursModal").classList.add("open");
  }
  function saveHours() {
    meta.hours = {
      o: [$("hrOs").value || "09:00", $("hrOe").value || "18:00"],
      p: [$("hrPs").value || "19:00", $("hrPe").value || "22:00"]
    };
    save(); cloudPushBoard();
    $("hoursModal").classList.remove("open");
    renderHome(); toast("Hours saved.");
  }

  /* ---- task sheet: date + time + mode + urgent in one tap-friendly editor ---- */
  var TSK = { key: null, sid: null, date: "", time: "", md: "b", urg: false, loc: "" };
  var TK_TIMES = ["", "09:00", "12:00", "15:00", "18:00", "21:00"];
  function openTaskSheet(key, sid, source) {
    var editBase = previewBaseFor(key,source);
    if (previewSync && editBase === null) { toast("Refresh or review the pending edit first."); return; }
    var x = null; normSubs(subs(key)).forEach(function (s) { if (s.id === sid) x = s; });
    if (!x) return;
    TSK = { key: key, sid: sid, date: (x.when || "").slice(0, 10), time: (x.when || "").length > 10 ? x.when.slice(11, 16) : "", md: x.md || "b", urg: !!x.urg, dl: !!x.dl, loc: x.loc || "", ctx: (x.ctx || []).slice() };
    TSK.editBase = editBase;
    $("tkName").textContent = x.t || "task";
    renderTaskSheet();
    // The enrolled full card may sit above the Sphere Draft (z-index 320).
    // Its task settings must receive real pointer events above that card.
    // Keep the ordinary production modal stacking unchanged until mounting.
    if (previewSync) $("taskModal").style.zIndex = "400";
    $("taskModal").classList.add("open");
  }
  function tkDateChips() {
    var out = [{ v: "", l: "No date" }], d = new Date();
    for (var i = 0; i < 7; i++) {
      out.push({ v: hIso(d), l: i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" }) });
      d.setDate(d.getDate() + 1);
    }
    return out;
  }
  function renderTaskSheet() {
    var dc = tkDateChips();
    var known = dc.some(function (c) { return c.v === TSK.date; });
    $("tkDates").innerHTML = dc.map(function (c) {
      return '<button type="button" class="chip' + (c.v === TSK.date ? " on" : "") + '" data-tkdate="' + c.v + '">' + c.l + "</button>";
    }).join("") + '<label class="chip pickc' + (!known && TSK.date ? " on" : "") + '">' + (!known && TSK.date ? esc(hFmt(TSK.date)) : "Pick\u2026") + '<input type="date" id="tkDateInput" value="' + esc(TSK.date) + '"></label>';
    var knownT = TK_TIMES.indexOf(TSK.time) >= 0;
    var dis = TSK.date ? "" : " disabled";
    $("tkTimes").innerHTML = TK_TIMES.map(function (t) {
      return '<button type="button" class="chip' + (t === TSK.time ? " on" : "") + '" data-tktime="' + t + '"' + dis + ">" + (t ? fmtTime(t) : "No time") + "</button>";
    }).join("") + '<label class="chip pickc' + (!knownT ? " on" : "") + '"' + dis + ">" + (!knownT && TSK.time ? fmtTime(TSK.time) : "Pick\u2026") + '<input type="time" id="tkTimeInput" value="' + esc(TSK.time) + '"' + dis + "></label>";
    $("tkMode").innerHTML = [["p", "Personal"], ["o", "Office"], ["b", "Both"]].map(function (m) {
      return '<button type="button" class="chip' + (TSK.md === m[0] ? " on" : "") + '" data-tkmd="' + m[0] + '">' + m[1] + "</button>";
    }).join("");
    var lel = $("tkLoc");
    if (lel) {
      var lsg = locSuggestions();
      if (TSK.loc && lsg.map(function (l) { return l.toLowerCase(); }).indexOf(TSK.loc.toLowerCase()) < 0) lsg.push(TSK.loc);
      lel.innerHTML = '<button type="button" class="chip' + (!TSK.loc ? " on" : "") + '" data-tkloc="">No place</button>' +
        lsg.map(function (l) { return '<button type="button" class="chip' + (l.toLowerCase() === TSK.loc.toLowerCase() ? " on" : "") + '" data-tkloc="' + esc(l) + '">' + esc(l) + "</button>"; }).join("") +
        '<button type="button" class="chip" data-tklocnew="1">+ New…</button>';
    }
    var cel = $("tkCtx");
    if (cel) cel.innerHTML = ctxPick().map(function (c) { var on = (TSK.ctx || []).indexOf(c[0]) >= 0; return '<button type="button" class="chip ctxchip' + (on ? " on" : "") + '" data-tkctx="' + c[0] + '" title="' + esc(c[1]) + '">' + esc(c[0]) + "</button>"; }).join("");
    var ub = $("tkUrg");
    ub.classList.toggle("on", TSK.urg);
    ub.innerHTML = IC.flag + "<span>" + (TSK.urg ? "Urgent \u2014 pinned on top in red" : "Mark as urgent") + "</span>";
    var db = $("tkDl");
    if (db) {
      var dlOn = !!(TSK.dl && TSK.date);
      db.classList.toggle("on", dlOn);
      if (TSK.date) db.removeAttribute("disabled"); else db.setAttribute("disabled", "");
      db.innerHTML = IC.timer + "<span>" + (dlOn ? "Countdown on \u2014 escalates as the date nears" : TSK.date ? "Add countdown \u2014 escalate as the date nears" : "Pick a date to add a countdown") + "</span>";
    }
    var di = $("tkDateInput"); if (di) di.onchange = function () { TSK.date = di.value; if (!TSK.date) TSK.time = ""; renderTaskSheet(); };
    var ti = $("tkTimeInput"); if (ti) ti.onchange = function () { TSK.time = ti.value; renderTaskSheet(); };
  }
  function saveTaskSheet() {
    var when = TSK.date ? TSK.date + (TSK.time ? "T" + TSK.time : "") : "";
    if (previewSync) {
      var edit = TSK, fields = {when:when,md:edit.md,urg:edit.urg,dl:!!(edit.dl && edit.date),loc:edit.loc || "",ctx:ctxNorm(edit.ctx)};
      if (edit.saving) return;
      edit.saving = true; $("tkSave").disabled = true;
      previewEdit(edit.key,edit.editBase,edit.sid,{kind:"edit",fields:fields}).then(function (ok) {
        edit.saving = false; $("tkSave").disabled = false;
        if (ok && TSK === edit) $("taskModal").classList.remove("open");
      });
      return;
    }
    if (!patch(TSK.key, { subtasks: normSubs(subs(TSK.key)).map(function (x) { return x.id === TSK.sid ? Object.assign({}, x, { when: when, md: TSK.md, urg: TSK.urg, dl: !!(TSK.dl && TSK.date), loc: TSK.loc || "", ctx: ctxNorm(TSK.ctx), u: Date.now() }) : x; }) })) return;
    $("taskModal").classList.remove("open");
    renderCols(); renderHome();
    toast("Task updated.");
  }
  function wireTaskSheet() {
    var tm = $("taskModal"); if (!tm) return;
    tm.addEventListener("click", function (e) {
      if (e.target === tm) { tm.classList.remove("open"); return; }
      var b = e.target.closest("[data-tkdate],[data-tktime],[data-tkmd],[data-tkloc],[data-tklocnew],[data-tkctx]");
      if (!b) return;
      if (b.hasAttribute("data-tkctx")) { var cid = b.getAttribute("data-tkctx"); TSK.ctx = TSK.ctx || []; var ci2 = TSK.ctx.indexOf(cid); if (ci2 >= 0) TSK.ctx.splice(ci2, 1); else TSK.ctx.push(cid); }
      else if (b.hasAttribute("data-tklocnew")) { var nl = (prompt("Place name (e.g. Home, Shin-\u014ckubo):") || "").trim(); if (nl) TSK.loc = previewSync ? nl : addMetaLoc(nl); }
      else if (b.hasAttribute("data-tkloc")) TSK.loc = b.getAttribute("data-tkloc");
      else if (b.hasAttribute("data-tkdate")) { TSK.date = b.getAttribute("data-tkdate"); if (!TSK.date) TSK.time = ""; }
      else if (b.hasAttribute("data-tktime")) TSK.time = b.getAttribute("data-tktime");
      else TSK.md = b.getAttribute("data-tkmd");
      renderTaskSheet();
    });
    $("tkUrg").onclick = function () { TSK.urg = !TSK.urg; renderTaskSheet(); };
    var dlb = $("tkDl"); if (dlb) dlb.onclick = function () { TSK.dl = !TSK.dl; renderTaskSheet(); };
    $("tkSave").onclick = saveTaskSheet;
    $("tkClose").onclick = function () { $("taskModal").classList.remove("open"); };
  }

  /* ---- Special: life-admin errands, always visible, never in the columns ---- */
  function isSpecialItem(it) { return !!it && (it.group || "").trim().toLowerCase() === "special"; }
  /* ---- v41: tag filter (All / Claude AI / Claude Design / Cowork) ---- */
  var TAG_FILTER = "";
  try { TAG_FILTER = localStorage.getItem("wf-tagfilter") || ""; } catch (e) {}
  /* v63: context filter — "Show: @train" on Week + Today. One situation at a time, remembered per device. */
  var CTX_FILTER = ""; try { CTX_FILTER = localStorage.getItem("wf-ctxfilter") || ""; } catch (e) {}
  if (CTX_FILTER && CTX.length && !ctxRow(CTX_FILTER)) CTX_FILTER = "";   // only once the vocab is known
  var CTXPOP = false;
  function ctxBarHtml() {
    var on = !!CTX_FILTER;
    return '<button type="button" class="ctxshow' + (on ? " on" : "") + '" data-ctxpick="1" title="Show only tasks doable in this context">Show: <b>' + (on ? esc(CTX_FILTER) : "everything") + '</b><span class="cfb-car">\u25be</span></button>' +
      (CTXPOP ? '<div class="ctxpop"><button type="button" class="ctxopt' + (on ? "" : " on") + '" data-ctxset="">Everything<small>no context filter</small></button>' +
        ctxPick().map(function (c) { return '<button type="button" class="ctxopt' + (c[0] === CTX_FILTER ? " on" : "") + '" data-ctxset="' + c[0] + '">' + esc(c[0]) + '<small>' + esc(c[1]) + '</small></button>'; }).join("") + '</div>' : "");
  }
  function renderCtxBars() { ["ctxBarWeek", "ctxBarToday"].forEach(function (id) { var el = $(id); if (el) el.innerHTML = ctxBarHtml(); }); }
  function ctxOk(x) { return !CTX_FILTER || (x.ctx || []).indexOf(CTX_FILTER) >= 0; }
  document.addEventListener("click", function (e) {
    var st = e.target.closest("[data-ctxset]");
    if (st) { CTX_FILTER = st.getAttribute("data-ctxset") || ""; try { localStorage.setItem("wf-ctxfilter", CTX_FILTER); } catch (x) {} CTXPOP = false; renderCtxBars(); applyTagFilter(); renderHome(); return; }
    if (e.target.closest("[data-ctxpick]")) { CTXPOP = !CTXPOP; renderCtxBars(); return; }
    if (CTXPOP && !e.target.closest(".ctxbar")) { CTXPOP = false; renderCtxBars(); }
  });
  function applyTagFilter() {
    renderCtxBars();
    var tfBar = $("tagFilter");
    if (tfBar) tfBar.querySelectorAll("[data-tf]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-tf") === TAG_FILTER); });
    var scr = $("scrWeek"); if (!scr) return;
    var active = !!(TAG_FILTER || CTX_FILTER);
    scr.classList.toggle("tag-filtered", active);
    if (!active) {
      scr.querySelectorAll(".tf-hide").forEach(function (el) { el.classList.remove("tf-hide"); });
      return;
    }
    scr.querySelectorAll("[data-key]").forEach(function (card) {
      if (!card.classList.contains("item") && !card.classList.contains("sp-card")) return;
      var key = card.getAttribute("data-key"), match = {}, any = false;
      normSubs(subs(key)).forEach(function (x) { if (!x.del && (!TAG_FILTER || x.tag === TAG_FILTER) && ctxOk(x)) { match[x.id] = 1; any = true; } });
      card.classList.toggle("tf-hide", !any);
      if (any) card.querySelectorAll("li[data-sid]").forEach(function (li) { li.classList.toggle("tf-hide", !match[li.getAttribute("data-sid")]); });
    });
    scr.querySelectorAll(".cat-head").forEach(function (h) {
      var vis = false, el = h.nextElementSibling;
      while (el && !el.classList.contains("cat-head")) { if ((el.classList.contains("item") || el.classList.contains("sp-card")) && !el.classList.contains("tf-hide")) { vis = true; break; } el = el.nextElementSibling; }
      h.classList.toggle("tf-hide", !vis);
    });
  }
  function renderCols() { renderUrgentDeadlines(); renderColumn("app"); renderColumn("study"); renderColumn("office"); renderSpecial(); applyTagFilter(); refreshBuildSheet(); renderBuildBand(); }
  function spordOf(id) { var e = entries[id]; return (e && e.spord != null) ? e.spord : null; }
  function specialSorted() {
    var items = activeItems("app").concat(activeItems("study")).filter(isSpecialItem).filter(function (it) { return !getEntry(it.id).arch; });
    items.sort(function (a, b) {
      var oa = spordOf(a.id), ob = spordOf(b.id);
      if (oa != null && ob != null) return oa - ob;
      if (oa != null) return -1; if (ob != null) return 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return items;
  }
  function archivedSpecial() { return activeItems("app").concat(activeItems("study")).filter(isSpecialItem).filter(function (it) { return !!getEntry(it.id).arch; }); }
  var SP_SHOW_ARCH = false;
  /* ---- Timeline mode (Special): day-grouped note log + dated tasks.
     Notes ride on a reserved "__timeline" entry row — synced like everything else. ---- */
  var TL_ITEM = "__timeline", IB_ITEM = "__inbox";
  var SP_VIEW = "cards"; try { SP_VIEW = localStorage.getItem("wf2_special_view") || (localStorage.getItem("wf2_special_tl") === "1" ? "tl" : "cards"); } catch (e) {}
  var TL_SHOW_DONE = false;
  var TL_LOC = ""; try { TL_LOC = localStorage.getItem("wf2_tl_loc") || ""; } catch (e) {}
  var FLOW_GROUP = "seq"; try { FLOW_GROUP = localStorage.getItem("wf2_flow_group") || "seq"; } catch (e) {}
  var FLOW_FOCUS = ""; try { FLOW_FOCUS = localStorage.getItem("wf2_flow_focus") || ""; } catch (e) {}
  var FLOW_IDS = [];
  var TL_NEW_LOC = "";
  function ibItems() { var e = entries[IB_ITEM]; return (e && Array.isArray(e.items)) ? e.items : []; }
  function ibSave(items) { entries[IB_ITEM] = Object.assign({}, entries[IB_ITEM], { items: items, u: Date.now() }); save(); cloudPushEntry(IB_ITEM, entries[IB_ITEM]); }
  function nowLocalTs() { var d = new Date(); return tlDayKey(d) + "T" + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); }
  function locSuggestions() {
    var seen = {}, out = [];
    function add(n) { n = (n || "").trim(); if (!n) return; var k = n.toLowerCase(); if (!seen[k]) { seen[k] = 1; out.push(n); } }
    add("Home"); add("Out");
    metaLocs().forEach(function (n) { add(n); });
    placeList().forEach(function (p) { add(p.name); });
    tlNotes().forEach(function (n) { add(n.loc); });
    ibItems().forEach(function (n) { add(n.loc); });
    specialSorted().forEach(function (it) { activeSubs(subs(it.id)).forEach(function (x) { add(x.loc); }); });
    return out;
  }
  function metaLocs() { return Array.isArray(meta.locs) ? meta.locs : []; }
  function addMetaLoc(name) {
    name = (name || "").trim(); if (!name) return "";
    var known = ["home", "out"];
    placeList().forEach(function (p) { known.push((p.name || "").toLowerCase()); });
    metaLocs().forEach(function (n) { known.push((n || "").toLowerCase()); });
    if (known.indexOf(name.toLowerCase()) < 0) {
      if (!Array.isArray(meta.locs)) meta.locs = [];
      meta.locs.push(name); save(); cloudPushBoard();
    }
    return name;
  }
  function locChipHtml(loc) {
    if (!loc) return "";
    return '<span class="tl-locchip" style="--sp-h:' + hueFor(loc) + '">' + esc(loc) + '</span>';
  }
  function tlNewLocSel() {
    var opts = locSuggestions();
    if (TL_NEW_LOC && opts.map(function (l) { return l.toLowerCase(); }).indexOf(TL_NEW_LOC.toLowerCase()) < 0) opts.push(TL_NEW_LOC);
    return '<select id="tlNewLoc" title="Place for this note"><option value="">\ud83d\udccd No place</option>' +
      opts.map(function (l) { return '<option value="' + esc(l) + '"' + (l === TL_NEW_LOC ? " selected" : "") + '>' + esc(l) + '</option>'; }).join("") +
      '<option value="__newloc__">\u2795 New place\u2026</option></select>';
  }
  function tlNotes() { var e = entries[TL_ITEM]; return (e && Array.isArray(e.notes)) ? e.notes : []; }
  function tlSave(notes) { entries[TL_ITEM] = Object.assign({}, entries[TL_ITEM], { notes: notes, u: Date.now() }); save(); cloudPushEntry(TL_ITEM, entries[TL_ITEM]); }
  function tlDayKey(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function tlDayLabel(k) {
    var t0 = new Date(), t1 = new Date(), y1 = new Date();
    t1.setDate(t1.getDate() + 1); y1.setDate(y1.getDate() - 1);
    if (k === tlDayKey(t0)) return "Today";
    if (k === tlDayKey(t1)) return "Tomorrow";
    if (k === tlDayKey(y1)) return "Yesterday";
    var p = k.split("-"), d = new Date(+p[0], +p[1] - 1, +p[2]);
    var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return DOW[d.getDay()] + " " + d.getDate() + " " + MON[d.getMonth()];
  }
  function paintTlSeg() {
    var c = $("spViewCards"), t = $("spViewTl"), i = $("spViewInbox");
    if (c) c.classList.toggle("on", SP_VIEW === "cards");
    if (t) t.classList.toggle("on", SP_VIEW === "tl");
    var fl0 = $("spViewFlow"); if (fl0) fl0.classList.toggle("on", SP_VIEW === "flow");
    if (i) { i.classList.toggle("on", SP_VIEW === "inbox"); var n = ibItems().length; i.textContent = "Inbox" + (n ? " (" + n + ")" : ""); }
  }
  function renderTimeline(items, host) {
    var today = tlDayKey(new Date());
    var all = [], usedLocs = [], seenLoc = {};
    function markLoc(l) { l = (l || "").trim(); if (l && !seenLoc[l.toLowerCase()]) { seenLoc[l.toLowerCase()] = 1; usedLocs.push(l); } }
    tlNotes().forEach(function (n) { markLoc(n.loc); all.push({ type: "note", n: n, k: (n.ts || "").slice(0, 10) || today, done: !!n.done, loc: (n.loc || "").trim() }); });
    items.forEach(function (it) {
      visibleSubs(subs(it.id)).forEach(function (x) {
        if (!x.when) return;
        markLoc(x.loc);
        all.push({ type: "task", it: it, x: x, k: x.when.slice(0, 10), done: !!x.done, loc: (x.loc || "").trim() });
      });
    });
    metaLocs().forEach(markLoc);   // user-created places show in the bar even before a task uses them
    if (TL_LOC && !seenLoc[TL_LOC.toLowerCase()]) TL_LOC = "";
    var groups = {}, pastHidden = 0, doneHidden = 0, locHidden = 0, dayTot = {}, dayDone = {};
    all.forEach(function (r) {
      if (TL_LOC && r.loc.toLowerCase() !== TL_LOC.toLowerCase()) { locHidden++; return; }
      dayTot[r.k] = (dayTot[r.k] || 0) + 1; if (r.done) dayDone[r.k] = (dayDone[r.k] || 0) + 1;
      if (r.done && !TL_SHOW_DONE) { doneHidden++; return; }
      if (r.k < today && !TL_SHOW_DONE && r.type !== "task") { pastHidden++; return; }  // overdue tasks stay visible; only past notes/done hide
      (groups[r.k] = groups[r.k] || []).push(r);
    });
    var keys = Object.keys(groups).sort();
    var hid = pastHidden + doneHidden;
    var locbar = usedLocs.length ? '<div class="tl-locbar"><button type="button" class="tl-locbtn' + (!TL_LOC ? " on" : "") + '" data-tlloc="">All places</button>' +
      usedLocs.map(function (l) { return '<button type="button" class="tl-locbtn' + (TL_LOC.toLowerCase() === l.toLowerCase() ? " on" : "") + '" data-tlloc="' + esc(l) + '" style="--sp-h:' + hueFor(l) + '"><span class="gdot"></span>' + esc(l) + '</button>'; }).join("") + '</div>' : "";
    var html = '<div class="tl">' +
      '<div class="tl-add"><input id="tlNew" placeholder="Log a note — lands under Today…">' + tlNewLocSel() + '<button id="tlAddBtn" type="button">Add</button>' +
      '<button class="tl-showdone' + (TL_SHOW_DONE ? " on" : "") + '" id="tlShowDone" type="button">' + (TL_SHOW_DONE ? "Hide done & past" : "Show done & past" + (hid ? " (" + hid + ")" : "")) + '</button></div>' + locbar;
    if (!keys.length) html += '<div class="tl-empty">' + (TL_LOC ? "Nothing at “" + esc(TL_LOC) + "” — switch place, or tag more tasks with it." : "Nothing on the timeline yet — log a note above, or put a date on a Special task and it shows up here.") + '</div>';
    keys.forEach(function (k) {
      var isPast = k < today;
      var od = isPast && groups[k].some(function (r) { return r.type === "task" && !r.done; });
      var tot = dayTot[k] || 0, dn = dayDone[k] || 0;
      html += '<div class="tl-day' + (k === today ? " now" : od ? " past od" : isPast ? " past" : "") + '"><span class="tl-dot"></span><span class="tl-dl">' + tlDayLabel(k) + (od ? " \u00b7 overdue" : "") + '</span>' + (tot > 1 ? '<span class="tl-cnt' + (dn === tot ? " all" : "") + '">' + dn + '/' + tot + '</span>' : '') + '</div>';
      groups[k].sort(function (a, b) {
        var ta = a.type === "note" ? (a.n.ts || "") : (a.x.when || "");
        var tb = b.type === "note" ? (b.n.ts || "") : (b.x.when || "");
        return ta < tb ? -1 : ta > tb ? 1 : 0;
      });
      groups[k].forEach(function (r) {
        if (r.type === "note") {
          var tm = (r.n.ts || "").length > 10 ? (r.n.ts || "").slice(11, 16) : "";
          html += '<div class="tl-row note' + (r.n.done ? " done" : "") + '" data-nid="' + esc(r.n.id) + '">' +
            '<button class="sub-check' + (r.n.done ? " on" : "") + '" data-tlact="done" aria-label="done" title="Mark done"></button>' +
            '<span class="tl-txt">' + esc(r.n.t) + '</span>' +
            locChipHtml(r.loc) +
            (tm ? '<span class="tl-time">' + tm + '</span>' : '') +
            '<button class="sub-del" data-tlact="del" title="Delete note">×</button></div>';
        } else {
          var v = whenView(r.x), tmv = r.x.when.length > 10 ? r.x.when.slice(11, 16) : "";
          html += '<div class="tl-row task' + (r.x.done ? " done" : "") + '" data-key="' + esc(r.it.id) + '" data-sid="' + esc(r.x.id) + '" style="--sp-h:' + hueFor(r.it.name) + '">' +
            '<button class="sub-check' + (r.x.done ? " on" : "") + '" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(r.it.id, r.x) + '></button>' +
            '<span class="tl-txt">' + esc(r.x.t || "task") + '</span>' +
            locChipHtml(r.loc) +
            '<span class="tl-src">' + esc(r.it.name) + '</span>' +
            (tmv ? '<span class="tl-time">' + tmv + '</span>' : (v && !r.x.done ? '<span class="tl-chip' + (v.w.pastDue ? " od" : "") + '">' + esc(v.rel) + '</span>' : '')) +
            '</div>';
        }
      });
    });
    html += '</div>';
    host.innerHTML = html;
  }
  /* ---- Inbox: a holding pool for pasted tasks awaiting place + day ---- */
  function renderInbox(host) {
    var items = ibItems(), sugg = locSuggestions();
    function locSel(cur, id) {
      var opts = sugg.slice();
      if (cur && opts.map(function (l) { return l.toLowerCase(); }).indexOf(cur.toLowerCase()) < 0) opts.push(cur);
      return '<select class="ib-loc" data-ibid="' + esc(id) + '"><option value="">\ud83d\udccd No place</option>' +
        opts.map(function (l) { return '<option value="' + esc(l) + '"' + (l === cur ? " selected" : "") + '>' + esc(l) + '</option>'; }).join("") +
        '<option value="__newloc__">\u2795 New place\u2026</option></select>';
    }
    var html = '<div class="ib">' +
      '<div class="ib-paste"><textarea id="ibPaste" rows="4" placeholder="Paste or type tasks — one per line. They wait here until you give them a place and a day."></textarea>' +
      '<button id="ibAddBtn" type="button">Add to inbox</button></div>';
    if (!items.length) html += '<div class="tl-empty">Inbox is empty — paste a brain-dump above; assign each line a place and a day when you’re ready.</div>';
    items.forEach(function (n) {
      html += '<div class="ib-row" data-ibrow="' + esc(n.id) + '">' +
        '<span class="ib-txt">' + esc(n.t) + '</span>' +
        locSel((n.loc || ""), n.id) +
        '<input type="date" class="ib-date" data-ibid="' + esc(n.id) + '" value="' + esc(n.day || "") + '" title="Day (optional — blank lands under Today)">' +
        '<button class="ib-send" data-ibact="send" type="button" title="Move onto the timeline">→ Timeline</button>' +
        '<button class="sub-del" data-ibact="del" type="button" title="Delete">×</button></div>';
    });
    html += '</div>';
    host.innerHTML = html;
  }

  function wireTimeline() {
    var host = $("specialHost"); if (!host) return;
    function tlAddFromInput() {
      var inp = $("tlNew"); if (!inp) return;
      var t = (inp.value || "").trim(); if (!t) return;
      var sel = $("tlNewLoc"); if (sel) TL_NEW_LOC = sel.value;
      var notes = tlNotes().slice();
      notes.push({ id: uid(), t: t, ts: nowLocalTs(), done: false, loc: TL_NEW_LOC || "" });
      tlSave(notes); renderSpecial();
      var again = $("tlNew"); if (again) again.focus();
    }
    host.addEventListener("click", function (e) {
      if (e.target.id === "spArchToggle") { SP_SHOW_ARCH = !SP_SHOW_ARCH; renderSpecial(); return; }
      var fg = e.target.closest("[data-flgrp]");
      if (fg) { FLOW_GROUP = fg.getAttribute("data-flgrp"); FLOW_FOCUS = ""; try { localStorage.setItem("wf2_flow_group", FLOW_GROUP); localStorage.setItem("wf2_flow_focus", ""); } catch (x5) {} renderSpecial(); return; }
      var ff = e.target.closest("[data-flfocus]");
      if (ff) { FLOW_FOCUS = ff.getAttribute("data-flfocus"); try { localStorage.setItem("wf2_flow_focus", FLOW_FOCUS); } catch (x6) {} renderSpecial(); return; }
      if (e.target.id === "flExit") { FLOW_FOCUS = ""; try { localStorage.setItem("wf2_flow_focus", ""); } catch (x7) {} renderSpecial(); return; }
      if (e.target.id === "flCopy") { flowCopyPrompt(); return; }
      if (e.target.id === "tlAddBtn") { tlAddFromInput(); return; }
      if (e.target.closest && e.target.closest("#tlShowDone")) { TL_SHOW_DONE = !TL_SHOW_DONE; renderSpecial(); return; }
      var lc = e.target.closest && e.target.closest("[data-tlloc]");
      if (lc) { TL_LOC = lc.getAttribute("data-tlloc") || ""; try { localStorage.setItem("wf2_tl_loc", TL_LOC); } catch (x3) {} renderSpecial(); return; }
      if (e.target.id === "ibAddBtn") {
        var ta2 = $("ibPaste"); if (!ta2) return;
        var lines = (ta2.value || "").split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (!lines.length) return;
        var cur = ibItems().slice();
        lines.forEach(function (t) { cur.push({ id: uid(), t: t }); });
        ibSave(cur); renderSpecial();
        toast(lines.length + (lines.length === 1 ? " task" : " tasks") + " in the inbox.");
        return;
      }
      var ib = e.target.closest && e.target.closest("[data-ibact]");
      if (ib) {
        var row2 = ib.closest("[data-ibrow]"); if (!row2) return;
        var iid = row2.getAttribute("data-ibrow"), act2 = ib.getAttribute("data-ibact");
        if (act2 === "del") { ibSave(ibItems().filter(function (x) { return x.id !== iid; })); renderSpecial(); return; }
        if (act2 === "send") {
          var it2 = null; ibItems().forEach(function (x) { if (x.id === iid) it2 = x; });
          if (!it2) return;
          var notes2 = tlNotes().slice();
          notes2.push({ id: uid(), t: it2.t, ts: it2.day || nowLocalTs(), done: false, loc: it2.loc || "" });
          tlSave(notes2);
          ibSave(ibItems().filter(function (x) { return x.id !== iid; }));
          SP_VIEW = "tl"; try { localStorage.setItem("wf2_special_view", "tl"); } catch (x4) {}
          renderSpecial();
          toast("On the timeline — " + (it2.day ? tlDayLabel(it2.day) : "today") + ".");
          return;
        }
      }
      var nb = e.target.closest && e.target.closest("[data-tlact]"); if (!nb) return;
      var row = nb.closest("[data-nid]"); if (!row) return;
      var nid = row.getAttribute("data-nid"), act = nb.getAttribute("data-tlact");
      var notes = tlNotes().slice();
      if (act === "done") notes = notes.map(function (n) { return n.id === nid ? Object.assign({}, n, { done: !n.done }) : n; });
      if (act === "del") notes = notes.filter(function (n) { return n.id !== nid; });
      tlSave(notes); renderSpecial();
    });
    host.addEventListener("keydown", function (e) { if (e.target.id === "tlNew" && e.key === "Enter") { e.preventDefault(); tlAddFromInput(); } });
    var flDrag = null;
    host.addEventListener("dragstart", function (e) { if (SP_VIEW !== "flow") return; var s = e.target.closest(".fl-step"); if (!s) return; flDrag = s.getAttribute("data-sid"); s.classList.add("dragging"); });
    host.addEventListener("dragend", function () { flDrag = null; host.querySelectorAll(".dragging, .dropgap").forEach(function (n) { n.classList.remove("dragging"); n.classList.remove("dropgap"); }); });
    host.addEventListener("dragover", function (e) { if (!flDrag) return; var s = e.target.closest(".fl-step"); if (!s) return; e.preventDefault(); host.querySelectorAll(".dropgap").forEach(function (n) { n.classList.remove("dropgap"); }); s.classList.add("dropgap"); });
    host.addEventListener("drop", function (e) {
      if (!flDrag) return; var s = e.target.closest(".fl-step"); if (!s) return; e.preventDefault();
      var to = s.getAttribute("data-sid");
      if (to && to !== flDrag) {
        var ids = FLOW_IDS.slice(), fi = ids.indexOf(flDrag);
        if (fi > -1) { ids.splice(fi, 1); var ti = ids.indexOf(to); ids.splice(ti < 0 ? ids.length : ti, 0, flDrag); meta.seq = ids; save(); cloudPushBoard(); }
      }
      flDrag = null; renderSpecial();
    });
    host.addEventListener("change", function (e) {
      var t = e.target;
      if (t.id === "tlNewLoc") {
        if (t.value === "__newloc__") { var nlt = (prompt("New place name (e.g. Motoyawata):") || "").trim(); TL_NEW_LOC = nlt ? addMetaLoc(nlt) : TL_NEW_LOC; renderSpecial(); return; }
        TL_NEW_LOC = t.value; return;
      }
      if (t.classList && t.classList.contains("ib-loc")) { var id1 = t.getAttribute("data-ibid"); var lv = t.value; if (lv === "__newloc__") { lv = (prompt("New place name (e.g. Motoyawata):") || "").trim(); if (!lv) { renderSpecial(); return; } lv = addMetaLoc(lv); } ibSave(ibItems().map(function (x) { return x.id === id1 ? Object.assign({}, x, { loc: lv }) : x; })); renderSpecial(); return; }
      if (t.classList && t.classList.contains("ib-date")) { var id2 = t.getAttribute("data-ibid"); ibSave(ibItems().map(function (x) { return x.id === id2 ? Object.assign({}, x, { day: t.value }) : x; })); return; }
    });
    function setView(v) {
      SP_VIEW = v;
      try { localStorage.setItem("wf2_special_view", v); } catch (x) {}
      renderSpecial();
    }
    var c = $("spViewCards"), t = $("spViewTl"), i = $("spViewInbox");
    if (c) c.onclick = function () { setView("cards"); };
    if (t) t.onclick = function () { setView("tl"); };
    if (i) i.onclick = function () { setView("inbox"); };
    var f2 = $("spViewFlow"); if (f2) f2.onclick = function () { setView("flow"); };
  }

  /* ---- Flow: every open Special subtask merged into one working sequence.
     Order lives in meta.seq (board-level, synced) — Claude can rewrite it in Supabase
     and the app just shows the new order. Group by place / list / urgency; Focus
     locks the view to one group until exited (persisted per device). ---- */
  function flowUrgOf(r) {
    if (r.x.urg) return "asap";
    var v = !r.x.done ? whenView(r.x) : null;
    if (v && (v.w.pastDue || v.asap)) return "asap";
    if (r.x.when) return "soon";
    return "later";
  }
  function flowCopyPrompt() {
    var lines = [];
    specialSorted().forEach(function (it) {
      visibleSubs(subs(it.id)).forEach(function (x) {
        if (x.done) return;
        lines.push('- id "' + x.id + '": ' + (x.t || "task") + " [list: " + it.name + ((x.loc || "").trim() ? ", place: " + x.loc : "") + (x.when ? ", due: " + x.when : "") + (x.urg ? ", ASAP" : "") + "]");
      });
    });
    var board = (typeof cloud !== "undefined" && cloud && cloud.board) ? cloud.board : "my_week";
    var txt = "Here are my open Special tasks in Weekly Focus. Decide the best working sequence (deadlines first, then unblockers, pair errands by place, quick wins last) and update meta.seq on the __board row of board \"" + board + "\" in Supabase — an array of these ids, first = do first. Briefly explain the order.\n\n" + lines.join("\n");
    function fb() { var ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Prompt copied — paste it to Claude."); } catch (e2) { window.prompt("Copy this prompt:", txt); } document.body.removeChild(ta); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { toast("Prompt copied — paste it to Claude."); }, fb); else fb();
  }
  function renderFlow(items, host) {
    var rows = [];
    items.forEach(function (it) { activeSubs(subs(it.id)).forEach(function (x) { rows.push({ it: it, x: x }); }); });
    var saved = Array.isArray(meta.seq) ? meta.seq : [];
    var by = {}; rows.forEach(function (r) { by[r.x.id] = r; });
    var ordered = [], seen = {};
    saved.forEach(function (id) { if (by[id] && !seen[id]) { ordered.push(by[id]); seen[id] = 1; } });
    rows.forEach(function (r) { if (!seen[r.x.id]) { ordered.push(r); seen[r.x.id] = 1; } });
    FLOW_IDS = ordered.map(function (r) { return r.x.id; });
    var UL = { asap: "ASAP / overdue", soon: "Scheduled", later: "Whenever" };
    var groups;
    if (FLOW_GROUP === "seq") groups = [{ key: "", label: "", rows: ordered }];
    else {
      var map = {}, order = [];
      ordered.forEach(function (r) {
        var k = FLOW_GROUP === "loc" ? ((r.x.loc || "").trim() || "No place") : FLOW_GROUP === "list" ? r.it.name : flowUrgOf(r);
        var kk = k.toLowerCase();
        if (!map[kk]) { map[kk] = { key: k, label: FLOW_GROUP === "urg" ? UL[k] : k, rows: [] }; order.push(kk); }
        map[kk].rows.push(r);
      });
      if (FLOW_GROUP === "urg") order.sort(function (a, b) { var R = { asap: 0, soon: 1, later: 2 }; return R[a] - R[b]; });
      groups = order.map(function (kk) { return map[kk]; });
    }
    var focused = null;
    if (FLOW_FOCUS && FLOW_GROUP !== "seq") {
      groups.forEach(function (g) { if (g.key.toLowerCase() === FLOW_FOCUS.toLowerCase()) focused = g; });
      if (!focused) { FLOW_FOCUS = ""; try { localStorage.setItem("wf2_flow_focus", ""); } catch (e1) {} }
    }
    var show = focused ? [focused] : groups;
    var doneN = ordered.filter(function (r) { return r.x.done; }).length;
    function segBtn(g, lbl) { return '<button type="button" class="fl-gbtn' + (FLOW_GROUP === g ? " on" : "") + '" data-flgrp="' + g + '">' + lbl + '</button>'; }
    var html = '<div class="fl">';
    if (focused) {
      var fdn = focused.rows.filter(function (r) { return r.x.done; }).length;
      html += '<div class="fl-focus"><div><div class="fl-ft">\u25c9 Focus \u2014 ' + esc(focused.label) + '</div><div class="fl-fp">' + fdn + '/' + focused.rows.length + (fdn === focused.rows.length ? ' \u2014 group done \ud83c\udf89' : ' done \u00b7 everything else is hidden until you exit') + '</div></div><button type="button" class="fl-exit" id="flExit">EXIT FOCUS</button></div>';
    } else {
      html += '<div class="fl-bar"><span class="fl-prog">' + doneN + '/' + ordered.length + ' done</span><div class="fl-seg">' + segBtn("seq", "Sequence") + segBtn("loc", "Place") + segBtn("list", "Category") + segBtn("urg", "Urgency") + '</div><button type="button" class="fl-ai" id="flCopy" title="Copy the open tasks as a prompt for Claude — Claude writes the new order to Supabase and it appears here">\u2726 Copy prompt for Claude</button></div>';
    }
    if (!ordered.length) html += '<div class="tl-empty">No tasks in Special lists yet \u2014 the flow sequences every subtask across them.</div>';
    var nowSeen = false;
    show.forEach(function (g) {
      if (g.label && !focused) {
        var gdn = g.rows.filter(function (r) { return r.x.done; }).length;
        var hue = FLOW_GROUP === "urg" ? (g.key === "asap" ? 25 : g.key === "soon" ? 85 : 283) : hueFor(g.key);
        html += '<div class="fl-ghead" style="--sp-h:' + hue + '"><span class="fl-gdot"></span><span class="fl-gt">' + esc(g.label) + '</span><span class="fl-gcnt">' + gdn + '/' + g.rows.length + '</span><button type="button" class="fl-gfoc" data-flfocus="' + esc(g.key) + '">\u25c9 Focus</button></div>';
      }
      g.rows.forEach(function (r, i) {
        var x = r.x, isDone = !!x.done, isNow = !isDone && !nowSeen; if (isNow) nowSeen = true;
        var v = !isDone ? whenView(x) : null, od = !!(v && v.w.pastDue);
        html += '<div class="fl-step' + (isDone ? " done" : isNow ? " now" : "") + (i === g.rows.length - 1 ? " last" : "") + '" draggable="true" data-key="' + esc(r.it.id) + '" data-sid="' + esc(x.id) + '">' +
          '<div class="fl-rail"><span class="fl-num">' + (isDone ? "\u2713" : FLOW_IDS.indexOf(x.id) + 1) + '</span><span class="fl-line"></span></div>' +
          '<div class="fl-row"><span class="fl-grip" title="Drag to reorder">\u283f</span><button class="sub-check' + (isDone ? " on" : "") + '" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(r.it.id, x) + '></button>' +
          '<span class="fl-txt">' + esc(x.t || "task") + '</span>' +
          '<span class="fl-src" style="--sp-h:' + hueFor(r.it.name) + '">' + esc(r.it.name) + '</span>' +
          (FLOW_GROUP !== "loc" ? locChipHtml((x.loc || "").trim()) : '') +
          (od ? '<span class="fl-chip od">' + esc(v.rel) + '</span>' : (x.urg && !isDone) ? '<span class="fl-chip od">ASAP</span>' : v ? '<span class="fl-chip">' + esc(v.rel) + '</span>' : '') +
          (isNow ? '<span class="fl-next">\u25b6 UP NEXT</span>' : '') +
          '</div></div>';
      });
    });
    html += '<div class="fl-foot">Order + tasks sync via Supabase — ask Claude to re-sequence (copy the prompt above) and the new order appears here on every device.</div></div>';
    host.innerHTML = html;
  }

  function renderSpecial() {
    var sec = $("specialSec"), host = $("specialHost"); if (!sec || !host) return;
    host.classList.toggle("fullview", SP_VIEW !== "cards");
    host.classList.toggle("tiles", SP_VIEW === "cards");
    var items = specialSorted();
    sec.style.display = "";
    paintTlSeg();
    var asb2 = $("addSpecialBtn"); if (asb2) asb2.style.display = SP_VIEW === "cards" ? "" : "none";
    if (SP_VIEW === "tl") {
      var ag0 = $("spAgenda"); if (ag0) ag0.style.display = "none";
      renderTimeline(items, host);
      var cnt0 = $("specialCount"); if (cnt0) cnt0.textContent = "";
      return;
    }
    if (SP_VIEW === "inbox") {
      var ag1 = $("spAgenda"); if (ag1) ag1.style.display = "none";
      renderInbox(host);
      var cnt1 = $("specialCount"); if (cnt1) cnt1.textContent = "";
      return;
    }
    if (SP_VIEW === "flow") {
      var ag2 = $("spAgenda"); if (ag2) ag2.style.display = "none";
      renderFlow(items, host);
      var cnt2 = $("specialCount"); if (cnt2) cnt2.textContent = "";
      return;
    }
    renderAgenda(items);
    /* v62: special lists as tiles (monogram · count pill · progress bar) + one Archive tile; editor opens as the Life sheet */
    var totDone = 0, tot = 0, th = "";
    items.forEach(function (it) {
      var id = it.id, sv = visibleSubs(subs(id)), done = sv.filter(function (x) { return x.done; }).length;
      totDone += done; tot += sv.length;
      var pk = sv.filter(function (x) { return x.lat; }).length;
      var od = sv.filter(function (x) { if (x.done || x.lat) return false; var v = whenView(x); return !!(v && v.w && v.w.pastDue); }).length;
      var pct = sv.length ? Math.round(done / sv.length * 100) : 0;
      th += '<button type="button" class="sp-tile' + (sv.length && done === sv.length ? " all" : "") + '" data-key="' + esc(id) + '" data-kind="' + kindOf(id) + '" data-act="spopen" style="--h:' + hueFor(it.name) + ';--p:' + pct + '%">' +
        '<span class="sp-grip" data-act="spgrip" title="Drag to reorder">\u22ee\u22ee</span>' +
        '<span class="spt-mono">' + spMono(it.name) + '</span>' +
        '<span class="spt-name">' + esc(it.name) + '</span>' +
        '<span class="spt-foot">' + (sv.length ? '<span class="spt-count' + (done === sv.length ? " all" : "") + '">' + done + '/' + sv.length + '</span>' : '<span class="spt-count empty">empty</span>') +
        (od ? '<span class="spt-flag">' + od + ' overdue</span>' : '') +
        (pk ? '<span class="spt-park">\u23f8 ' + pk + '</span>' : '') + '</span>' +
        '<span class="spt-fill"><i></i></span></button>';
    });
    var arch = archivedSpecial();
    var parkTot = 0; items.forEach(function (it) { parkTot += parkedSubs(subs(it.id)).length; });
    th += '<button type="button" class="sp-tile arch" data-act="sparchopen" title="Archived lists and parked tasks"><span class="spt-mono">\u25a4</span><span class="spt-name">Archive</span><span class="spt-foot"><span class="spt-count">' + arch.length + (arch.length === 1 ? ' list' : ' lists') + '</span>' + (parkTot ? '<span class="spt-park">\u23f8 ' + parkTot + ' parked</span>' : '') + '</span></button>';
    th += '<button type="button" class="sp-tile medit" data-act="meditopen" title="Meditation notes"><span class="spt-mono">\u25cc</span><span class="spt-name">Meditation</span><span class="spt-foot"><span class="spt-count">' + meditArr().length + (meditArr().length === 1 ? ' note' : ' notes') + '</span>' + (meditIn("later").length ? '<span class="spt-park">\u23f8 ' + meditIn("later").length + ' later</span>' : '') + '</span></button>';
    host.innerHTML = th;
    var cnt = $("specialCount"); if (cnt) cnt.textContent = tot ? totDone + "/" + tot : "";
    refreshLifeSheet();
  }

  /* ---- v64 (phase 4): meditation notes — meta.medit, synced with the board like Vault.
     { id, ts, t, mood, rv (revisit-on), g: "later"|"recent"|"arch" } ---- */
  var MOODS = ["calm", "restless", "heavy", "clear", "tired", "light"];
  function meditArr() { if (!Array.isArray(meta.medit)) meta.medit = []; return meta.medit; }
  function meditGrp(n) { var g = n && n.g; return g === "later" || g === "arch" ? g : "recent"; }
  function meditIn(g) { return meditArr().filter(function (n) { return meditGrp(n) === g; }); }
  function meditSave() { save(); cloudPushBoard(); }
  var MED_MOOD = "", MED_RV = "";
  function meditSheetHtml() {
    var groups = [["later", "For later", "things to come back to"], ["recent", "Recent", "the running log"], ["arch", "Archive", "kept, out of the way"]];
    var h = '<div class="med-add"><textarea id="medNew" rows="2" placeholder="What came up? \u2014 a line is enough"></textarea>' +
      '<div class="med-moods">' + MOODS.map(function (m) { return '<button type="button" class="chip' + (MED_MOOD === m ? " on" : "") + '" data-medmood="' + m + '">' + m + '</button>'; }).join("") +
      '<input id="medMoodOther" class="med-other" placeholder="other\u2026" value="' + esc(MOODS.indexOf(MED_MOOD) < 0 ? MED_MOOD : "") + '"></div>' +
      '<div class="med-addrow"><label class="med-rv">Revisit on <input type="date" id="medRv" value="' + esc(MED_RV) + '"></label><button type="button" class="sub-addbtn" data-act="medadd">Add note</button></div></div>';
    groups.forEach(function (g) {
      var rows = meditIn(g[0]).slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      if (!rows.length && g[0] === "arch") return;
      h += '<div class="ls-sec">' + g[1] + ' <small>' + g[2] + '</small><span class="ls-secn">' + rows.length + '</span></div>';
      h += rows.length ? '<div class="med-list">' + rows.map(function (n) {
        return '<div class="med-note" data-medid="' + esc(n.id) + '"><div class="med-top"><span class="med-date">' + esc(medDate(n.ts)) + '</span>' +
          (n.mood ? '<span class="med-mood">' + esc(n.mood) + '</span>' : '') +
          (n.rv ? '<span class="med-rvchip">revisit ' + esc(hFmt(n.rv)) + '</span>' : '') +
          '<button class="sub-del" data-act="meddel" title="Delete">\u00d7</button></div>' +
          '<div class="med-t">' + esc(n.t || "") + '</div>' +
          '<div class="med-acts">' + (g[0] !== "later" ? '<button type="button" class="lat-act" data-act="medmove" data-medg="later">For later</button>' : '') +
          (g[0] !== "recent" ? '<button type="button" class="lat-act" data-act="medmove" data-medg="recent">Recent</button>' : '') +
          (g[0] !== "arch" ? '<button type="button" class="lat-act" data-act="medmove" data-medg="arch">Archive</button>' : '') + '</div></div>';
      }).join("") + '</div>' : '<div class="med-none">Nothing here.</div>';
    });
    return h;
  }
  function medDate(ts) { var d = new Date(ts || Date.now()); return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); }

  /* ---- v62: Life sheet — the special-list editor, opened from a tile ---- */
  var SP_OPEN = null;
  function spMono(n) { var w = String(n || "").replace(/[^A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf ]/g, " ").split(/\s+/).filter(Boolean); var m = w.length > 1 ? (w[0][0] + w[1][0]) : (w[0] || "").slice(0, 2); return esc(m.toUpperCase() || "\u2022"); }
  function spRowsHtml(it) {
    var id = it.id, sv = visibleSubs(subs(id)), mode = getMode();
    sv = sv.filter(function (x) { return !x.lat; });
    var svMatch = sv.filter(function (x) { return subModeOk(x.md, mode); });
    var hiddenN = sv.length - svMatch.length;
    var svShown = (spReveal[id] ? sv : svMatch).slice().sort(function (a, b) { return subRank(a) - subRank(b); });
    var rows = svShown.map(function (x) {
      var v = !x.done ? whenView(x) : null;
      var od = !!(v && v.w.pastDue);
      var liCls = x.done ? "" : od ? " od" : x.urg ? " urg" : (v && v.asap ? " asap" : "");
      var metaBits = subModeTag(x) + (x.when ? whenChipHtml(x,id) : "");
      return '<li data-sid="' + esc(x.id) + '" class="spli' + liCls + '"><button class="sub-check' + (x.done ? " on" : "") + '" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(id, x) + '></button>' +
        '<span class="sub-text-editable' + (x.t ? "" : " empty") + '" data-act="subedit-start" title="Click to edit">' + (x.t ? esc(x.t) : "subtask") + '</span>' + subTagBtn(x,id) + subCtxBtn(x,id) + reminderButton(id,x.id) +
        (x.when ? "" : whenChipHtml(x,id)) + subFlagBtn(x,id) + latBtn(x,id) +
        '<button class="sub-del sub-delete-btn" data-act="subdel" title="Delete">\u00d7</button>' +
        (metaBits ? '<span class="sub-meta">' + metaBits + "</span>" : "") + "</li>";
    }).join("");
    if (hiddenN > 0) rows += '<li class="sub-hidden-note"><button data-act="spreveal">' + (spReveal[id] ? "Hide" : "Show") + " " + hiddenN + " " + (mode === "office" ? "personal" : "office") + " task" + (hiddenN === 1 ? "" : "s") + "</button></li>";
    return rows;
  }
  function openLifeSheet(id) { SP_OPEN = id; paintLifeSheet(); var s = $("lifeSheet"); if (s) s.classList.add("open"); }
  function closeLifeSheet() { SP_OPEN = null; var s = $("lifeSheet"); if (s) s.classList.remove("open"); }
  function refreshLifeSheet() {
    if (!SP_OPEN) return;
    var box = $("lsBody"); if (!box) return;
    if (box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    paintLifeSheet();
  }
  function paintLifeSheet() {
    var head = $("lsHead"), body = $("lsBody"), box = $("lsBox"); if (!head || !body || !box) return;
    if (SP_OPEN === "@med") {
      box.style.setProperty("--h", 265);
      head.innerHTML = '<span class="spt-mono" style="background:oklch(0.55 0.12 265)">\u25cc</span><div class="bs-t"><div class="bs-cr">Life</div><div class="bs-nm">Meditation</div></div><span class="bs-n">' + meditArr().length + '</span><button class="bs-x" data-act="lsclose" title="Close">\u00d7</button>';
      body.innerHTML = meditSheetHtml();
      return;
    }
    if (SP_OPEN === "@arch") {
      var arch = archivedSpecial();
      box.style.setProperty("--h", 0);
      head.innerHTML = '<span class="spt-mono grey">\u25a4</span><div class="bs-t"><div class="bs-cr">Life</div><div class="bs-nm">Archive</div></div><span class="bs-n">' + arch.length + '</span><button class="bs-x" data-act="lsclose" title="Close">\u00d7</button>';
      body.innerHTML = arch.length ? '<div class="ls-arch">' + arch.map(function (it2) {
        var sv2 = visibleSubs(subs(it2.id)), dn2 = sv2.filter(function (x) { return x.done; }).length;
        return '<div class="ls-archrow" data-key="' + esc(it2.id) + '" style="--h:' + hueFor(it2.name) + '"><span class="spt-mono">' + spMono(it2.name) + '</span><span class="ls-an">' + esc(it2.name) + '</span>' + (sv2.length ? '<span class="ls-ac">' + dn2 + '/' + sv2.length + '</span>' : '') + '<button type="button" class="sp-arch-btn" data-act="spunarch" title="Bring it back to the grid">Unarchive</button></div>';
      }).join("") + '</div>'
        : '<div class="tl-empty">Nothing archived yet \u2014 open a list and tap \u201cArchive list\u201d.</div>';
      var pkRows = specialSorted().map(function (it3) { var n = parkedSubs(subs(it3.id)).length; return n ? { it: it3, n: n } : null; }).filter(Boolean);
      if (pkRows.length) body.innerHTML += '<div class="ls-sec">Parked tasks</div><div class="ls-arch">' + pkRows.map(function (p) {
        return '<div class="ls-archrow" style="--h:' + hueFor(p.it.name) + '"><span class="spt-mono">' + spMono(p.it.name) + '</span><span class="ls-an">' + esc(p.it.name) + '</span><span class="ls-ac">\u23f8 ' + p.n + '</span><button type="button" class="sp-arch-btn" data-act="spopen" data-spid="' + esc(p.it.id) + '">Open list</button></div>';
      }).join("") + '</div>';
      body.innerHTML += '<div class="ls-note">Archived lists and parked tasks stay in the cloud. Parked tasks live in their own list\u2019s \u201cFor later\u201d strip \u2014 open the list to bring one back.</div>';
      return;
    }
    var it = itemById(SP_OPEN); if (!it) { closeLifeSheet(); return; }
    var id = it.id, sv = visibleSubs(subs(id)), done = sv.filter(function (x) { return x.done; }).length, open = !!detailOpen[id];
    box.style.setProperty("--h", hueFor(it.name));
    head.innerHTML = '<span class="spt-mono">' + spMono(it.name) + '</span><div class="bs-t"><div class="bs-cr">Special list</div><div class="bs-nm">' + esc(it.name) + '</div></div>' +
      (sv.length ? '<span class="bs-n">' + done + '/' + sv.length + '</span>' : '<span></span>') + '<button class="bs-x" data-act="lsclose" title="Close">\u00d7</button>';
    body.innerHTML = '<div class="ls-card' + (open ? " open" : "") + '" data-key="' + esc(id) + '" data-kind="' + kindOf(id) + '" style="--sp-h:' + hueFor(it.name) + '">' +
      (open ? detailHtml(id) : '<ul class="subs sp-subs">' + spRowsHtml(it) + '</ul><div class="sub-add"><input class="sub-new" data-act="subnew" placeholder="Add a task\u2026"><button class="sub-addbtn" data-act="subadd">Add</button></div>' + latStripHtml(id)) +
      '<div class="ls-acts"><button type="button" class="sp-arch-btn" data-act="sparch" title="Hides this list but keeps it in the cloud">Archive list</button><button type="button" class="sp-arch-btn" data-act="open">' + (open ? "Back to tasks" : "Details & notes") + '</button></div></div>';
  }

  /* ---- Coming up: grouped by source list (topic cards) ---- */
  function renderAgenda(items) {
    var ag = $("spAgenda"); if (!ag) return;
    var mode = getMode(), rows = [];
    items.forEach(function (it) {
      activeSubs(subs(it.id)).forEach(function (x) {
        if (x.done || !subModeOk(x.md, mode)) return;
        var v = whenView(x);
        if (!v && !x.urg) return;
        rows.push({ key: it.id, card: it.name, hue: hueFor(it.name), sub: x, v: v });
      });
    });
    function rk(r) { return r.v && r.v.w.pastDue ? 0 : r.sub.urg ? 1 : 2; }
    rows.sort(function (a, b) {
      var ra = rk(a), rb = rk(b);
      if (ra !== rb) return ra - rb;
      var aw = a.sub.when || "9999", bw = b.sub.when || "9999";
      return aw < bw ? -1 : aw > bw ? 1 : 0;
    });
    ag.style.display = rows.length ? "" : "none";
    if (!rows.length) { ag.innerHTML = ""; return; }
    // group by source list, keeping row order; topics ordered by their most urgent row
    var groups = [], byName = {};
    rows.forEach(function (r) {
      var g = byName[r.card];
      if (!g) { g = byName[r.card] = { name: r.card, hue: r.hue, key: r.key, rows: [] }; groups.push(g); }
      g.rows.push(r);
    });
    ag.innerHTML = groups.map(function (g) {
      var body = g.rows.map(function (r) {
        var v = r.v, w = v && v.w, urg = !!r.sub.urg;
        var od = !!(w && w.pastDue);
        var cls = od ? " odrow" : urg ? " urgrow" : v.cls;
        var cal = w ? '<span class="ag-cal' + (urg && !od ? " flagged" : "") + '"><i>' + w.dow + '</i><b>' + w.day + '</b></span>'
                    : '<span class="ag-cal flag">' + IC.flag + '</span>';
        return '<div class="ag-item' + cls + '" data-key="' + esc(r.key) + '" data-sid="' + esc(r.sub.id) + '" style="--sp-h:' + r.hue + '">' +
          cal +
          '<div class="ag-txt"><span class="ag-name">' + esc(r.sub.t || "task") + '</span>' +
          (w && w.time ? '<span class="ag-src">' + w.time + '</span>' : '') + '</div>' +
          '<span class="ag-chip">' + esc(od ? v.rel.toUpperCase() : urg ? "ASAP" : v.rel) + '</span>' +
          '<button class="sub-check" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(r.key, r.sub) + '></button>' +
          '</div>';
      }).join("");
      return '<div class="ag-topic" style="--sp-h:' + g.hue + '">' +
        '<div class="ag-topic-head"><span class="ag-topic-dot"></span>' + esc(g.name) + '<span class="ag-topic-n">' + g.rows.length + '</span></div>' +
        body + '</div>';
    }).join("");
  }

  /* ---- a column (apps or study) ---- */
  function renderColumn(kind) {
    var ids = kind === "app"
      ? { host: "appsActive", back: "appsBacklog", wrap: "appsBacklogWrap", bn: "appsBacklogN", n: "appsN", noun: "app" }
      : kind === "office"
      ? { host: "officeActive", back: "officeBacklog", wrap: "officeBacklogWrap", bn: "officeBacklogN", n: "officeN", noun: "office task" }
      : { host: "studyActive", back: "studyBacklog", wrap: "studyBacklogWrap", bn: "studyBacklogN", n: "studyN", noun: "topic" };
    if (!$(ids.host)) return;
    var host = $(ids.host), back = $(ids.back);
    host.innerHTML = ""; back.innerHTML = "";
    if (ENTER) host.classList.add("wf-enter");
    var arr = arrFor(kind), active = activeItems(kind).filter(function (x) { return !isSpecialItem(x); }), backlog = backlogItems(kind);
    $(ids.n).textContent = active.length;

    if (!arr.length) host.innerHTML = emptyZone("No " + ids.noun + "s yet. Tap <b>+ Add " + ids.noun + "</b> below to create your first one." + (cloudConfigured() ? "" : "<br><span class='ez-dim'>Connect <b>Cloud</b> to sync across your devices.</span>"));
    else if (!active.length) host.innerHTML = emptyZone("Nothing active. Switch a " + ids.noun + " on from the backlog, or add a new one.");
    else if (kind === "app" && VIEW_FOCUS) fgRenderActive(host, active);
    else if (VIEW_GROUPED) groupItems(active, kind, true).forEach(function (g) {
      host.appendChild(catHead(kind, g.group, g.items.length));
      g.items.forEach(function (it) { host.appendChild(itemCard(it.id)); });
    });
    else flatSortActive(active).forEach(function (it) { host.appendChild(itemCard(it.id)); });

    if (kind === "app") fgTail(host);
    var colEl = host.closest(".col"); if (colEl) colEl.classList.toggle("sph-on", sphereOn());   // v101: outside the sphere = faint
    $(ids.wrap).style.display = backlog.length ? "" : "none";
    $(ids.bn).textContent = backlog.length;
    function brow(it) {
      var li = document.createElement("li"); li.className = "brow"; li.setAttribute("data-key", it.id); li.setAttribute("draggable", "true");
      var eB = getEntry(it.id), holdMs = eB.holdUntil ? eB.holdUntil - Date.now() : 0;
      li.innerHTML = '<button class="tgl tgl-sm" data-act="on" title="Bring into This Week"><span class="knob"></span></button>' +
        '<span class="bname">' + esc(it.name) + '</span>' +
        (holdMs > 0 ? '<span class="holdchip" title="On hold \u2014 returns to This Week automatically">\u23F8 ' + fmtHold(holdMs) + (typeof eB.holdRank === "number" && eB.holdRank >= 0 ? ' \u00b7 #' + (eB.holdRank + 1) : '') + '</span>' : '') +
        (VIEW_GROUPED ? '' : gtagHtml(kind, it.group)) + genChip(it) +
        '<button class="brow-del" data-act="del" title="Delete forever">' + IC.trash + '</button>';
      return li;
    }
    if (backlog.length) {
      if (VIEW_GROUPED) groupItems(backlog, kind, false).forEach(function (g) {
        back.appendChild(catHead(kind, g.group, g.items.length));
        var ul = document.createElement("ul"); ul.className = "brows";
        g.items.forEach(function (it) { ul.appendChild(brow(it)); });
        back.appendChild(ul);
      });
      else {
        var ul2 = document.createElement("ul"); ul2.className = "brows";
        backlog.slice().sort(function (a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); })
          .forEach(function (it) { ul2.appendChild(brow(it)); });
        back.appendChild(ul2);
      }
    }
  }
  function groupItems(arr, kind, sortPri) {
    var groups = [];
    if (kind === "app") groups = APP_CATS.slice();
    arr.forEach(function (a) { if (groups.indexOf(a.group) < 0) groups.push(a.group); });
    if (kind !== "app") groups.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
    return groups.map(function (gr) {
      var items = arr.filter(function (a) { return a.group === gr; });
      items.sort(sortPri
        ? function (a, b) {
            var sa = isTarget(a.id) ? 0 : 1, sb2 = isTarget(b.id) ? 0 : 1;   // starred first
            if (sa !== sb2) return sa - sb2;
            var fa = getEntry(a.id).upd ? 0 : 1, fb = getEntry(b.id).upd ? 0 : 1;   // flagged next
            if (fa !== fb) return fa - fb;
            var oa = ordOf(a.id), ob = ordOf(b.id);
            if (oa != null && ob != null) return oa - ob;
            if (oa != null) return -1; if (ob != null) return 1;
            return (priRankOf(a.id) - priRankOf(b.id)) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
          }
        : function (a, b) { return a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
      return { group: gr, items: items };
    }).filter(function (g) { return g.items.length; });
  }
  function catHead(kind, group, n) {
    var d = document.createElement("div");
    if (kind === "app") { d.className = "cat-head " + (CAT_CLASS[group] || "cat-other"); }
    else { d.className = "cat-head"; d.style.color = "oklch(0.55 0.13 " + hueFor(group) + ")"; }
    d.innerHTML = '<span class="cat-dot"></span>' + esc(group) + ' <span class="cat-n">' + n + '</span>';
    return d;
  }
  function emptyZone(html) { return '<div class="empty-zone">' + html + '</div>'; }

  /* flat view: starred (The Five) first in Five order, then flagged (pending
     update), then priority, then name, then manual order */
  function flatSortActive(arr) {
    return arr.slice().sort(function (a, b) {
      var sa = isTarget(a.id) ? 0 : 1, sb2 = isTarget(b.id) ? 0 : 1;
      if (sa !== sb2) return sa - sb2;
      if (!sa) return targetOrder.indexOf(a.id) - targetOrder.indexOf(b.id);
      var fa = getEntry(a.id).upd ? 0 : 1, fb = getEntry(b.id).upd ? 0 : 1;
      if (fa !== fb) return fa - fb;
      var pd = priRankOf(a.id) - priRankOf(b.id);
      if (pd) return pd;
      var nd = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      if (nd) return nd;
      var oa = ordOf(a.id), ob = ordOf(b.id);
      if (oa != null && ob != null) return oa - ob;
      if (oa != null) return -1; if (ob != null) return 1;
      return 0;
    });
  }

  /* small category tag shown on cards in flat view */
  function gtagHtml(kind, group) {
    if (!group || (group || "").trim().toLowerCase() === "special") return "";
    var cls = kind === "app" ? (CAT_CLASS[group] || "cat-other") : "";
    var style = kind === "app" ? "" : ' style="color:oklch(0.55 0.13 ' + hueFor(group) + ')"';
    return '<span class="gtag ' + cls + '"' + style + '><span class="gdot"></span>' + esc(group) + '</span>';
  }

  /* ---- shared item card ---- */
  function itemCard(id) {
    var open = !!detailOpen[id], prog = subProgress(id), pri = priOf(id);
    var li = document.createElement("div");
    li.className = "item" + (pri ? " pri-" + pri : "") + (open ? " open" : "") + (inSphere(id) ? " insph" : "");
    li.setAttribute("data-key", id); li.setAttribute("data-kind", kindOf(id));
    if (!open) li.setAttribute("draggable", "true");   // collapsed cards drag; open ones are being edited
    var ring = prog
      ? '<div class="miniring" title="' + prog.done + ' of ' + prog.total + ' subtasks done">' + ringSVG(prog.pct, 26, 3.5, { t: "mt", f: "mf" }) + '<span class="mn">' + prog.done + '/' + prog.total + '</span></div>'
      : '';
    var starOn = inSphere(id), tIx = targetOrder.indexOf(id);
    var updOn = !!getEntry(id).upd;
    var it = itemById(id);
    li.innerHTML =
      '<div class="item-row">' +
        '<div class="item-grip" data-act="open">' +
          (kindOf(id) === "app" ? rankBadge(id) : '') + '<div class="iwrap-name"><div class="iname">' + esc(it ? it.name : id) + '</div>' + (!VIEW_GROUPED && it ? gtagHtml(kindOf(id), it.group) : '') + genChip(it) + fgChip(id) + '</div>' +
        '</div>' +
        '<div class="item-actions">' + ring +
          '<button class="updflag' + (updOn ? " on" : "") + '" data-act="flagupd" title="' + (updOn ? "Update pending — click to clear" : "Flag a pending update / prompt for Claude") + '">' + IC.flag + '</button>' +
          '<button type="button" class="orb' + (starOn ? " on" : "") + '" data-act="star" title="' + (tIx >= 0 ? "Target #" + (tIx + 1) + " in the sphere \u2014 tap to take out" : starOn ? "In the sphere \u2014 tap to take out" : "Pull into the sphere") + '">\u25CE</button>' +
          '<button class="caret-btn" data-act="open">' + IC.chev + '</button>' +
          '<button class="tgl on" data-act="off" title="Move to backlog"><span class="knob"></span></button>' +
        '</div>' +
      '</div>' +
      (FG_OPEN === id ? fgPopHtml(id) : '') + detailHtml(id);
    return li;
  }
  function nextSub(id) { var a = activeSubs(subs(id)).filter(function (x) { return !x.done; }); return a.length ? (a[0].t || "") : ""; }
  function priName(p) { return p === "H" ? "High" : p === "M" ? "Medium" : "Low"; }
  function archivePanelHtml(item, tasks) {
    var editable = previewSync && previewSync.archive;
    if (!editable && !tasks.some(function (s) { return s && s.archived; })) return "";
    var graph = TaskEngine.analyze(tasks);
    if (graph.issues.length) return "";
    var rows = [];
    graph.order.forEach(function (id) {
      var node = graph.byId.get(id);
      if (node.del || (node.parentId != null && !graph.active.has(String(node.parentId)))) return;
      if (!editable && !node.archived) return;
      var action = node.archived ? "Restore" : "Archive";
      rows.push('<li>' + esc(node.t || "Untitled task") + (editable ?
        ' <button type="button" class="tbtn" data-archive-item="' + esc(item) + '" data-archive-id="' +
        esc(id) + '" data-archive-value="' + (!node.archived) + '"' +
        (previewSync.advancedEnabled ? previewEditAttrs(item) : '') + '>' + action + '</button>' : '') + '</li>');
    });
    return rows.length ? '<details><summary>' + (editable ? "Archive / restore tasks" : "Archived branches") +
      '</summary><ul>' + rows.join("") + '</ul></details>' : "";
  }
  // Disclosure state is local to this board. Viewing a branch never queues an edit.
  var treeOpen = new Map();
  document.addEventListener("toggle", function (event) {
    var node = event.target;
    if (!node.matches || !node.matches("details[data-tree-key]") || !node.isConnected) return;
    var key = node.dataset.treeKey;
    if (node.open) treeOpen.set(key, true); else treeOpen.delete(key);
  }, true);
  function taskTreeHtml(item, raw) {
    var graph = TaskEngine.analyze(raw), html = [];
    function disclosure(id) {
      var key = JSON.stringify([item,id]);
      return '<details data-tree-key="' + esc(key) + '"' + (treeOpen.has(key) ? ' open' : '') + '>';
    }
    html.push(disclosure(null), '<summary>Task tree</summary>');
    if (graph.issues.length) return html.join("") + '<p>Check the checklist references to view this tree.</p></details>';
    if (!graph.active.size) return html.join("") + '<p>' + (graph.nodes.length ? 'No active checklist items' : 'No checklist') + '</p></details>';
    var totals = new Map(), depth = 0;
    // Children follow parents in graph.order, so one reverse pass builds branch totals.
    for (var i = graph.order.length - 1; i >= 0; i--) {
      var k = graph.order[i];
      if (!graph.active.has(k)) continue;
      var node = graph.byId.get(k), count = totals.get(k) || {done:0,total:0,children:0};
      if (!graph.children.get(k).length) { count.done = node.done ? 1 : 0; count.total = 1; }
      totals.set(k,count);
      if (node.parentId != null) {
        var parent = String(node.parentId), sum = totals.get(parent) || {done:0,total:0,children:0};
        sum.done += count.done; sum.total += count.total; sum.children++; totals.set(parent,sum);
      }
    }
    var depths = new Map();
    html.push('<ul>');
    graph.order.forEach(function (key) {
      if (!graph.active.has(key)) return;
      var task = graph.byId.get(key), level = task.parentId == null ? 0 : depths.get(String(task.parentId))+1;
      while (depth > level) { html.push('</ul></details></li>'); depth--; }
      depths.set(key,level);
      var counts = totals.get(key), status = task.done ? 'Done' : 'Open';
      if (!graph.actionable.has(key)) status += ' · Parked';
      var label = '<span class="tree-label">' + esc(task.t || 'Untitled task') + '</span> <small>' + status +
        (counts.children ? ' · ' + counts.done + '/' + counts.total : '') + '</small>';
      html.push('<li>');
      if (counts.children) { html.push(disclosure(key), '<summary>',label,'</summary><ul>'); depth++; }
      else html.push(label,'</li>');
    });
    while (depth--) html.push('</ul></details></li>');
    html.push('</ul></details>');
    return html.join("");
  }
  /* F2 + F3: one accessible project workspace with two views of the same
     checklist. Tree answers "how does this fit?"; Kanban answers "what needs
     attention next?". Drawing, zoom, collapse, view and branch filter are
     page-local. Kanban moves run only the existing task actions (complete or
     reopen, park or bring back) and their existing save, retry and conflict
     handling; nothing here writes task data directly. */
  var taskDiagram=null, taskDiagramReturn=null, kanbanDrag=null, taskModalWatch=null;
  var KANBAN_KIND={project:"Project",phase:"Phase",batch:"Batch",branch:"Branch",task:"Task",checkpoint:"Checkpoint"};
  var KANBAN_MARK={project:"■",phase:"■",batch:"■",branch:"■",task:"○",checkpoint:"◆"};
  function taskDiagramButton(item) {
    return '<button type="button" class="tbtn wf-diagram-launch" data-task-diagram="'+esc(item)+'">Tree diagram</button>'+
      '<button type="button" class="tbtn wf-diagram-launch" data-task-diagram="'+esc(item)+'" data-diagram-view="kanban">Kanban</button>';
  }
  function closeTaskDiagram(restore) {
    var old=taskDiagram, dialog=$("taskDiagramDialog"); taskDiagram=null; kanbanDrag=null;
    if (restore!==false) taskDiagramReturn=null;
    if (dialog && dialog.open) dialog.close();
    ["taskDiagramCanvas","taskDiagramTitle","taskDiagramSummary","taskDiagramStatus","taskKanbanBoard","taskKanbanAvail"].forEach(function(id){var el=$(id);if(el)el.textContent="";});
    if (restore!==false && old) {
      var source=old.source&&old.source.isConnected?old.source:Array.from(document.querySelectorAll("[data-task-diagram]")).find(function(b){return b.getAttribute("data-task-diagram")===old.item&&!b.disabled&&b.getClientRects().length;});
      if(source)source.focus();
    }
  }
  function openTaskDiagram(item,source,view) {
    if (!itemById(item) || !entries[item]) { toast("This project is not available in the current board."); return; }
    var dialog=$("taskDiagramDialog");
    if (!dialog || typeof dialog.showModal!=="function") { toast("Use the task outline in this browser."); return; }
    if (dialog.open) closeTaskDiagram(false);
    taskDiagramReturn=null;
    taskDiagram={item:item,scope:boardScope,view:view==="kanban"?"kanban":"tree",branch:null,branchApplied:null,
      collapsed:new Set(),scale:1,fit:true,source:source,model:null,signature:null,focusCard:null};
    dialog.showModal(); renderTaskDiagram(true); $("taskDiagramClose").focus();
  }
  // Returning from the existing task details keeps project, view, filter,
  // collapsed branches and zoom exactly as they were.
  function reopenTaskDiagram(saved) {
    var dialog=$("taskDiagramDialog");
    if (!saved || !dialog || dialog.open || saved.scope!==boardScope || !itemById(saved.item) || !entries[saved.item]) return;
    var card=saved.focusCard;
    taskDiagram=saved;taskDiagram.signature=null;taskDiagram.focusCard=null;
    dialog.showModal(); renderTaskDiagram(true);
    if (!focusKanbanCard(card)) $("taskDiagramClose").focus();
  }
  function setProjectView(view) {
    var d=taskDiagram; if (!d) return;
    d.view=view==="kanban"?"kanban":"tree";
    renderTaskDiagram(true);
    var tab=$(d.view==="kanban"?"taskViewKanban":"taskViewTree"); if (tab) tab.focus();
  }
  function scaleTaskDiagram(value,fit) {
    if (!taskDiagram || !taskDiagram.model) return;
    var viewport=$("taskDiagramViewport"),stage=$("taskDiagramStage"),canvas=$("taskDiagramCanvas"),m=taskDiagram.model;
    if (!m.width || !m.height) { stage.style.width="0px";stage.style.height="0px";$("taskDiagramZoom").textContent="—";return; }
    var old=taskDiagram.scale||1, cx=(viewport.scrollLeft+viewport.clientWidth/2)/old,cy=(viewport.scrollTop+viewport.clientHeight/2)/old;
    var fitted=Math.min(1,(Math.max(1,viewport.clientWidth-4))/m.width,(Math.max(1,viewport.clientHeight-4))/m.height);
    var scale=fit?fitted:Math.max(Math.min(.05,fitted),Math.min(2.5,value));
    taskDiagram.scale=scale;taskDiagram.fit=fit;
    canvas.style.width=m.width+"px";canvas.style.height=m.height+"px";
    canvas.style.transform="scale("+scale+")";
    stage.style.width=Math.ceil(m.width*scale)+"px";stage.style.height=Math.ceil(m.height*scale)+"px";
    if (fit) { viewport.scrollLeft=0; viewport.scrollTop=0; }
    else { viewport.scrollLeft=cx*scale-viewport.clientWidth/2;viewport.scrollTop=cy*scale-viewport.clientHeight/2; }
    $("taskDiagramZoom").textContent=(Math.round(scale*1000)/10)+"%";
  }
  function branchCollapse(entry,branch) {
    var nodes=TaskEngine.diagramLayout(entry,[]).nodes, byId=new Map(), keep=new Set();
    nodes.forEach(function(n){byId.set(n.id,n);});
    if (!byId.has(branch)) return [];
    for (var up=branch; up!==null && byId.has(up); up=byId.get(up).parentId) keep.add(up);
    nodes.forEach(function(n){
      for (var up=n.id; up!==null && byId.has(up); up=byId.get(up).parentId) if (up===branch) { keep.add(n.id); return; }
    });
    return nodes.filter(function(n){return n.id!==null&&n.hasChildren&&!keep.has(n.id);}).map(function(n){return n.id;});
  }
  function renderTaskDiagram(force) {
    var d=taskDiagram;if (!d) return;
    if (d.scope!==boardScope || !itemById(d.item) || !entries[d.item]) { closeTaskDiagram(false);return; }
    var entry=entries[d.item], name=labelFor(d.item).name;
    var signature=TaskData.canonical([name,entry.taskSchemaVersion,entry.subtasks]);
    if (!force && signature===d.signature) return;
    d.signature=signature;
    var dialog=$("taskDiagramDialog"), focused=document.activeElement;
    var focusedCard=focused&&$("taskKanbanBoard").contains(focused)?focused.closest("[data-kanban-card]"):null;
    if (focusedCard&&!d.focusCard) d.focusCard=focusedCard.getAttribute("data-kanban-card");
    // Shared header: project, view tabs and the branch filter both views use.
    var km=TaskEngine.kanbanModel(entry,{branch:d.branch});
    if (d.branch!==null && km.branch===null) { d.branch=null; d.branchApplied=null; }
    $("taskDiagramTitle").textContent=name;
    $("taskDiagramKicker").textContent="Project views";
    var kanban=d.view==="kanban";
    dialog.classList.toggle("is-kanban",kanban);
    [["taskViewTree",!kanban],["taskViewKanban",kanban]].forEach(function(t){var b=$(t[0]);b.setAttribute("aria-selected",String(t[1]));b.tabIndex=t[1]?0:-1;});
    var select=$("taskViewBranch");
    var seen={};km.branches.forEach(function(b){seen[b.title]=(seen[b.title]||0)+1;});
    select.innerHTML='<option value="">Whole project</option>'+km.branches.map(function(b){
      var label=b.title+(seen[b.title]>1&&b.parent?" (in "+b.parent+")":"");
      return '<option value="'+esc(b.id)+'"'+(b.id===d.branch?' selected':'')+'>'+"\u2003".repeat(Math.min(b.depth,6))+esc(label)+'</option>';}).join("");
    select.value=d.branch===null?"":d.branch;
    select.disabled=!km.branches.length;
    $("taskDiagramViewport").hidden=kanban;$("taskKanban").hidden=!kanban;
    document.querySelector("#taskDiagramDialog .wf-diagram-tools").hidden=kanban;
    $("taskDiagramFoot").hidden=kanban;
    var scoped=d.branch!==null?TaskEngine.branchProgress(entry,d.branch):null;
    var branchName=scoped?(km.branches.find(function(b){return b.id===d.branch;})||{}).title:"";
    if (kanban) { renderKanban(d,entry,km,name,scoped,branchName); return; }
    if (d.branch!==null && d.branchApplied!==d.branch) { d.collapsed=new Set(branchCollapse(entry,d.branch)); d.fit=true; }
    d.branchApplied=d.branch;
    var canvas=$("taskDiagramCanvas");
    var focusId=focused&&canvas.contains(focused)?focused.getAttribute("data-diagram-toggle"):null;
    var m=TaskEngine.diagramLayout(entry,Array.from(d.collapsed));d.model=m;
    var message=m.kind==="unresolved"?"Task references or format need review. The original checklist is unchanged.":
      m.kind==="empty-active"?"No active checklist items. Archived and deleted branches are not included.":
      m.kind==="none"?"No checklist yet. Add tasks using the existing checklist controls.":
      "Connected view of the existing checklist. Branch progress counts active terminal tasks once; closure is separate.";
    $("taskDiagramStatus").textContent=message;
    var root=m.nodes[0];
    $("taskDiagramSummary").textContent=scoped&&scoped.total?"“"+branchName+"”: "+scoped.done+" of "+scoped.total+" complete · "+Math.round(scoped.done/scoped.total*100)+"%":
      root&&root.total?root.done+" of "+root.total+" complete · "+Math.round(root.done/root.total*100)+"%":"No active leaf total";
    ["taskDiagramFit","taskDiagramMinus","taskDiagramPlus","taskDiagramActual","taskDiagramExpand","taskDiagramCollapse"].forEach(function(id){$(id).disabled=!m.nodes.length;});
    if (!m.nodes.length) { canvas.innerHTML="";scaleTaskDiagram(d.scale,d.fit);return; }
    canvas.innerHTML='<svg class="wf-diagram-edges" aria-hidden="true" width="'+m.width+'" height="'+m.height+'" viewBox="0 0 '+m.width+' '+m.height+'">'+
      m.edges.map(function(e){return '<path d="'+e.path+'"/>';}).join("")+'</svg>'+
      m.nodes.map(function(n){
        var title=n.id===null?name:n.title, ratio=n.total?Math.round(n.done/n.total*100):0;
        var state=n.open&&n.done===n.total&&n.total?" · closure open":"";
        return '<article class="wf-diagram-node kind-'+n.kind+(n.status==="Complete"?" is-complete":n.status==="Parked"?" is-parked":"")+(n.id!==null&&n.id===d.branch?" is-focus":"")+'" data-diagram-node="'+esc(JSON.stringify(n.id))+'" style="left:'+n.x+'px;top:'+n.y+'px;width:'+m.cardWidth+'px;height:'+m.cardHeight+'px" aria-label="'+esc(KANBAN_KIND[n.kind]+' '+title+'; '+n.status)+'">'+
          '<div class="wf-diagram-node-top"><span><span aria-hidden="true">'+KANBAN_MARK[n.kind]+' </span>'+KANBAN_KIND[n.kind]+'</span><span>'+esc(n.status)+'</span></div>'+
          '<div class="wf-diagram-node-title" title="'+esc(title)+'">'+esc(title)+'</div>'+
          '<div class="wf-diagram-node-bottom"><span>'+esc((n.total?n.done+'/'+n.total:'No leaves')+state)+'</span>'+
          (n.hasChildren?'<button type="button" data-diagram-toggle="'+esc(JSON.stringify(n.id))+'" aria-expanded="'+(!n.collapsed)+'" aria-label="'+esc((n.collapsed?"Expand ":"Collapse ")+title)+'">'+(n.collapsed?"+":"−")+'</button>':"")+'</div>'+
          (n.total?'<progress max="100" value="'+ratio+'" aria-label="'+esc(title+" leaf progress")+'"></progress>':"")+'</article>';
      }).join("");
    scaleTaskDiagram(d.scale,d.fit);
    if (focusId!==null) {
      Array.from(canvas.querySelectorAll("[data-diagram-toggle]")).some(function(b){if(b.getAttribute("data-diagram-toggle")!==focusId)return false;b.focus({preventScroll:true});return true;});
    }
  }
  // Whether the existing actions can save on this board right now. Kanban
  // uses exactly the gates the checklist buttons use; it adds none and
  // removes none. A reason is shown once above the board.
  function kanbanAvailability(k) {
    var revisionHold=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true&&!legacyBoardRoute()&&!previewSync;
    var held=revisionHold?"This change is not enabled in the revision-aware view.":"";
    var done=held||checklistIssue(k), park;
    if (held || STALE) park=held||"Update Weekly Focus before editing this newer board.";
    else if (previewSync) park=previewSync.editEnabled&&previewEditBase(k)!==null?"":"Parking and bringing back are not enabled in this sync view.";
    else park=taskWriteIssue(k);
    return {done:done,park:park};
  }
  function kanbanMoveLabel(to,action) {
    return to==="done"?"Mark done":to==="parked"?"Park":action==="unpark"?"Bring back":"Reopen";
  }
  function kanbanWhen(card) {
    var w=card.when?whenInfo(card.when):null;
    if (!w) return "";
    var late=!card.done&&w.pastDue;
    return '<span class="wf-kchip'+(late?" is-late":"")+'" title="'+esc(w.full||"")+'">'+(late?"Overdue · ":"Due ")+esc(w.label)+'</span>';
  }
  function kanbanCardHtml(card,avail,extra) {
    var why=[], moves=Object.keys(card.moves).map(function(to){
      var mv=card.moves[to], gate=mv.action==="park"||mv.action==="unpark"?avail.park:avail.done;
      if (!mv.allowed) { if (card.column!=="done") why.push(kanbanMoveLabel(to,mv.action)+": "+mv.reason); return ""; }
      return '<button type="button" class="tbtn" data-kanban-move="'+to+'"'+(gate?' disabled aria-disabled="true" title="'+esc(gate)+'"':'')+
        ' aria-label="'+esc(kanbanMoveLabel(to,mv.action)+": "+card.title)+'">'+kanbanMoveLabel(to,mv.action)+'</button>';
    }).join("");
    var movable=Object.keys(card.moves).some(function(to){var mv=card.moves[to];return mv.allowed&&!(mv.action==="park"||mv.action==="unpark"?avail.park:avail.done);});
    var meta=[kanbanWhen(card)];
    if (card.urgent) meta.push('<span class="wf-kchip is-urgent">Urgent</span>');
    if (card.countdown) meta.push('<span class="wf-kchip">Countdown</span>');
    if (card.progress) meta.push('<span class="wf-kchip">'+card.progress.done+'/'+card.progress.total+' done</span>');
    if (card.parkedBy) meta.push('<span class="wf-kchip">Parked with “'+esc(card.parkedBy)+'”</span>');
    var ratio=card.progress&&card.progress.total?Math.round(card.progress.done/card.progress.total*100):null;
    return '<article class="wf-kcard kind-'+card.kind+'" data-kanban-card="'+esc(card.id)+'"'+(extra&&extra.item?' data-kanban-item="'+esc(extra.item)+'"':'')+' draggable="'+movable+'">'+
      '<div class="wf-kcard-top"><span><span aria-hidden="true">'+KANBAN_MARK[card.kind]+' </span>'+KANBAN_KIND[card.kind]+'</span>'+
      (extra&&extra.app?'<span class="wf-kapp" style="--kh:'+extra.hue+'">'+esc(extra.app)+'</span>':'')+'</div>'+
      '<button type="button" class="wf-kcard-title" data-kanban-open="'+esc(card.id)+'" aria-label="'+esc("Open task details: "+card.title+(card.path.length?" in "+card.path.join(" › "):""))+'">'+esc(card.title)+'</button>'+
      '<div class="wf-kcard-path">'+(card.path.length?esc(card.path.join(" › ")):"Top level")+'</div>'+
      (meta.join("")?'<div class="wf-kcard-meta">'+meta.join("")+'</div>':'')+
      (ratio!==null?'<progress max="100" value="'+ratio+'" aria-label="'+esc(card.title+" leaf progress")+'"></progress>':'')+
      (why.length?'<div class="wf-kcard-why">'+esc(why.join(" "))+'</div>':'')+
      (moves?'<div class="wf-kcard-moves">'+moves+'</div>':'')+'</article>';
  }
  function kanbanAvailNote(avail) {
    if (avail.done&&avail.park) return (avail.done===avail.park?avail.done:avail.done+" "+avail.park)+" The board stays readable; use the checklist when editing is available.";
    if (avail.park) return "You can mark tasks done or reopen them here. "+avail.park;
    if (avail.done) return "You can park or bring back tasks here. "+avail.done;
    if (previewSync) return "Moves are sent through the sync view. Pending moves show in its status.";
    return navigator.onLine?"Moves save on this device first, then sync as usual.":"Offline: moves save on this device and sync when you reconnect.";
  }
  function renderKanban(d,entry,km,name,scoped,branchName) {
    var avail=kanbanAvailability(d.item), board=$("taskKanbanBoard");
    var counts=km.columns.map(function(c){return c.cards.length+" "+c.label.toLowerCase();}).join(" · ");
    $("taskDiagramSummary").textContent=(scoped?"“"+branchName+"”: ":"")+km.total+(km.total===1?" task":" tasks")+" · "+counts;
    $("taskDiagramStatus").textContent=km.kind==="unresolved"?"Task references or format need review. The original checklist is unchanged.":
      "One card per active task. Archived and deleted tasks are not shown; parked includes Roadmap skips.";
    $("taskKanbanAvail").textContent=km.kind==="ready"?kanbanAvailNote(avail):"";
    if (km.kind!=="ready") {
      board.innerHTML='<p class="wf-kanban-empty">'+(km.kind==="unresolved"?"This checklist needs review before it can be shown as cards.":
        km.kind==="empty-active"?"No active checklist items. Archived and deleted branches are not included.":"No checklist yet. Add tasks using the existing checklist controls.")+'</p>';
      return;
    }
    board.innerHTML=km.columns.map(function(col){
      return '<section class="wf-kcol is-'+col.id+'" data-kanban-column="'+col.id+'" aria-labelledby="kanbanHead-'+col.id+'">'+
        '<h3 class="wf-kcol-head" id="kanbanHead-'+col.id+'"><span>'+col.label+'</span><span class="n">'+col.cards.length+'</span></h3>'+
        (col.cards.length?col.cards.map(function(c){return kanbanCardHtml(c,avail);}).join(""):'<p class="wf-kanban-empty">No tasks</p>')+'</section>';
    }).join("");
    if (d.focusCard) { var id=d.focusCard; d.focusCard=null; focusKanbanCard(id); }
  }
  function focusKanbanCard(id) {
    if (id==null) return false;
    var b=Array.from(document.querySelectorAll("#taskKanbanBoard [data-kanban-open]")).find(function(x){return x.getAttribute("data-kanban-open")===String(id);});
    if (b) b.focus({preventScroll:false});
    return !!b;
  }
  function kanbanCard(k,id) {
    var m=TaskEngine.kanbanModel(entries[k],{}), out=null;
    m.columns.forEach(function(c){c.cards.forEach(function(card){if(card.id===String(id))out=card;});});
    return out;
  }
  // One move on one project's checklist through the existing task actions.
  // Returns null when the move was refused before any action ran.
  function runKanbanMove(k,id,to,before) {
    var card=kanbanCard(k,id), mv=card&&card.moves[to];
    if (!card) { toast("This task no longer exists."); return null; }
    if (!mv || !mv.allowed) { toast(mv?mv.reason:"That move is not available."); return null; }
    var avail=kanbanAvailability(k), park=mv.action==="park"||mv.action==="unpark", issue=park?avail.park:avail.done;
    if (issue) { toast(issue); return null; }
    before(card);
    return park?setTaskParked(k,card.id,mv.action==="park",null):completeChecklistTask(k,card.id,null);
  }
  function kanbanMoveGate(k,id,to) {
    var card=kanbanCard(k,id), mv=card&&card.moves[to];
    if (!mv||!mv.allowed) return false;
    var avail=kanbanAvailability(k);
    return !(mv.action==="park"||mv.action==="unpark"?avail.park:avail.done);
  }
  function kanbanMove(id,to) {
    var d=taskDiagram; if (!d) return false;
    var ok=runKanbanMove(d.item,id,to,function(card){d.focusCard=card.id;});
    if (ok===null) return false;
    if (taskDiagram===d) renderTaskDiagram(true);
    return ok;
  }
  function openKanbanTask(id) {
    var d=taskDiagram; if (!d) return;
    var tm=$("taskModal");
    d.focusCard=String(id); taskDiagramReturn=d;
    closeTaskDiagram(false);
    // The project card may sit above the Sphere (z-index 320); the task
    // details opened from Kanban must show above it, then go back as they were.
    d.taskModalZ=tm.style.zIndex; tm.style.zIndex="400";
    openTaskSheet(d.item,String(id),null);
    if (!tm.classList.contains("open")) { tm.style.zIndex=d.taskModalZ; taskDiagramReturn=null; reopenTaskDiagram(d); }
  }
  // Keyboard: arrows move between cards (up/down) and columns (left/right).
  function wireKanbanKeys(board) {
    board.addEventListener("keydown",function(e){
      var t=e.target.closest("[data-kanban-open]");
      if(!t||["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].indexOf(e.key)<0)return;
      var cols=Array.from(board.querySelectorAll("[data-kanban-column]")),col=t.closest("[data-kanban-column]");
      var ci=cols.indexOf(col),items=Array.from(col.querySelectorAll("[data-kanban-open]")),ii=items.indexOf(t),next=null;
      if(e.key==="ArrowUp")next=items[ii-1];
      else if(e.key==="ArrowDown")next=items[ii+1];
      else{
        var step=e.key==="ArrowLeft"?-1:1;
        for(var c=ci+step;c>=0&&c<cols.length&&!next;c+=step){var other=Array.from(cols[c].querySelectorAll("[data-kanban-open]"));next=other[Math.min(ii,other.length-1)];}
      }
      if(next){e.preventDefault();next.focus();}
    });
  }
  function wireTaskDiagram() {
    var dialog=$("taskDiagramDialog"); if (!dialog) return;
    document.addEventListener("click",function(e){
      var b=e.target.closest("[data-task-diagram]");if(b)openTaskDiagram(b.getAttribute("data-task-diagram"),b,b.getAttribute("data-diagram-view"));
    });
    $("taskDiagramClose").addEventListener("click",function(){closeTaskDiagram();});
    // Consume Escape inside the topmost dialog before the document-level
    // shortcuts can also close the underlying project card or Sphere sheet.
    dialog.addEventListener("keydown",function(e){
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeTaskDiagram();}
    });
    dialog.addEventListener("cancel",function(e){e.preventDefault();closeTaskDiagram();});
    $("taskDiagramCanvas").addEventListener("click",function(e){
      var b=e.target.closest("[data-diagram-toggle]");if(!b||!taskDiagram)return;
      var id=JSON.parse(b.getAttribute("data-diagram-toggle"));
      if(taskDiagram.collapsed.has(id))taskDiagram.collapsed.delete(id);else taskDiagram.collapsed.add(id);
      renderTaskDiagram(true);
    });
    $("taskDiagramExpand").addEventListener("click",function(){if(taskDiagram){taskDiagram.collapsed.clear();renderTaskDiagram(true);}});
    $("taskDiagramCollapse").addEventListener("click",function(){if(taskDiagram){taskDiagram.collapsed=new Set(TaskEngine.diagramLayout(entries[taskDiagram.item],[]).nodes.filter(function(n){return n.id!==null&&n.hasChildren;}).map(function(n){return n.id;}));renderTaskDiagram(true);}});
    $("taskDiagramFit").addEventListener("click",function(){scaleTaskDiagram(1,true);});
    $("taskDiagramActual").addEventListener("click",function(){scaleTaskDiagram(1,false);});
    $("taskDiagramMinus").addEventListener("click",function(){if(taskDiagram)scaleTaskDiagram(taskDiagram.scale/1.25,false);});
    $("taskDiagramPlus").addEventListener("click",function(){if(taskDiagram)scaleTaskDiagram(taskDiagram.scale*1.25,false);});
    window.addEventListener("resize",function(){if(taskDiagram&&taskDiagram.fit&&taskDiagram.view!=="kanban")scaleTaskDiagram(1,true);});
    // View tabs: click, or arrow keys between the two tabs.
    Array.from(dialog.querySelectorAll("[data-project-view]")).forEach(function(tab){
      tab.addEventListener("click",function(){setProjectView(tab.getAttribute("data-project-view"));});
      tab.addEventListener("keydown",function(e){
        if(e.key==="ArrowLeft"||e.key==="ArrowRight"||e.key==="Home"||e.key==="End"){
          e.preventDefault();setProjectView(taskDiagram&&taskDiagram.view==="kanban"?"tree":"kanban");
        }
      });
    });
    $("taskViewBranch").addEventListener("change",function(e){
      if(!taskDiagram)return;
      taskDiagram.branch=e.target.value||null;taskDiagram.branchApplied=null;
      if(taskDiagram.branch===null){taskDiagram.collapsed.clear();taskDiagram.fit=true;}
      renderTaskDiagram(true);
    });
    var board=$("taskKanbanBoard");
    board.addEventListener("click",function(e){
      var mv=e.target.closest("[data-kanban-move]");
      if(mv){if(!mv.disabled)kanbanMove(mv.closest("[data-kanban-card]").getAttribute("data-kanban-card"),mv.getAttribute("data-kanban-move"));return;}
      var open=e.target.closest("[data-kanban-open]");
      if(open)openKanbanTask(open.getAttribute("data-kanban-open"));
    });
    wireKanbanKeys(board);
    // Drag and drop on pointer devices; every drop has a button alternative.
    board.addEventListener("dragstart",function(e){
      var card=e.target.closest&&e.target.closest("[data-kanban-card]");
      if(!card||card.getAttribute("draggable")!=="true")return;
      kanbanDrag=card.getAttribute("data-kanban-card");card.classList.add("is-dragging");
      e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",kanbanDrag);
    });
    board.addEventListener("dragend",function(){kanbanDrag=null;board.querySelectorAll(".is-dragging,.is-drop").forEach(function(x){x.classList.remove("is-dragging","is-drop");});});
    function dropTarget(e){
      var col=kanbanDrag&&taskDiagram&&e.target.closest("[data-kanban-column]");if(!col)return null;
      var card=kanbanCard(taskDiagram.item,kanbanDrag),to=col.getAttribute("data-kanban-column"),mv=card&&card.moves[to];
      if(!mv||!mv.allowed)return null;
      var avail=kanbanAvailability(taskDiagram.item);
      return (mv.action==="park"||mv.action==="unpark"?avail.park:avail.done)?null:col;
    }
    board.addEventListener("dragover",function(e){
      var col=dropTarget(e);if(!col)return;e.preventDefault();
      board.querySelectorAll(".is-drop").forEach(function(x){if(x!==col)x.classList.remove("is-drop");});col.classList.add("is-drop");
    });
    board.addEventListener("drop",function(e){
      var col=dropTarget(e);if(!col)return;e.preventDefault();
      var id=kanbanDrag;kanbanDrag=null;kanbanMove(id,col.getAttribute("data-kanban-column"));
    });
    // After the existing task details close, come back to the same view.
    var tm=$("taskModal");
    if(tm&&typeof MutationObserver==="function")taskModalWatch=new MutationObserver(function(){
      if(taskDiagramReturn&&!tm.classList.contains("open")){var saved=taskDiagramReturn;taskDiagramReturn=null;tm.style.zIndex=saved.taskModalZ||"";reopenTaskDiagram(saved);}
      if(allKanbanReturn&&!tm.classList.contains("open")){var back=allKanbanReturn;allKanbanReturn=null;tm.style.zIndex=back.taskModalZ||"";reopenAllKanban(back);}
    }).observe(tm,{attributes:true,attributeFilter:["class"]});
  }

  /* v216: one Kanban for all the apps in the App tree (Sphere → App tree).
     Tabs: "All apps", then one per app, each with its task count. Every card
     comes from that app's own checklist (the same kanbanModel the project
     Kanban uses) and every move runs the same existing task actions, with
     their save, retry and conflict handling. Nothing here writes task data
     directly, and the Hub plan is never written. */
  var allKanban=null, allKanbanReturn=null, allKanbanDrag=null;
  var ALLK_COLUMNS=[{id:"open",label:"Open"},{id:"parked",label:"Parked"},{id:"done",label:"Done"}];
  // apps: [{item, name}] in the tree's order. Only projects on this board, once each.
  function allKanbanApps(list) {
    var seen={}, out=[];
    (Array.isArray(list)?list:[]).forEach(function(a){
      var k=a&&a.item; if(!k||seen[k]||!itemById(k)||!entries[k]) return;
      seen[k]=1; out.push({item:k,name:String(a.name||labelFor(k).name)});
    });
    return out;
  }
  function allKanbanHue(i) { return (210+i*47)%360; }
  function openAllKanban(list,item,source) {
    var dialog=$("allKanbanDialog");
    if (!dialog || typeof dialog.showModal!=="function") { toast("Use each project’s Kanban in this browser."); return; }
    var apps=allKanbanApps(list);
    if (!apps.length) { toast("None of the apps in the tree are on the board you have open."); return; }
    if (dialog.open) closeAllKanban(false);
    allKanbanReturn=null;
    allKanban={apps:apps,tab:item&&apps.some(function(a){return a.item===item;})?item:"all",scope:boardScope,source:source||null,focus:null,signature:null};
    dialog.showModal(); renderAllKanban(true);
    var tab=document.querySelector('#allKanbanTabs [aria-selected="true"]'); (tab||$("allKanbanClose")).focus();
  }
  function closeAllKanban(restore) {
    var old=allKanban, dialog=$("allKanbanDialog"); allKanban=null; allKanbanDrag=null;
    if (restore!==false) allKanbanReturn=null;
    if (dialog && dialog.open) dialog.close();
    ["allKanbanTabs","allKanbanSummary","allKanbanStatus","allKanbanAvail","allKanbanBoard"].forEach(function(id){var el=$(id);if(el)el.textContent="";});
    if (restore!==false && old) {
      var source=old.source&&old.source.isConnected&&old.source.getClientRects().length?old.source:document.querySelector("[data-wat-kanban-all]");
      if (source) try { source.focus({preventScroll:true}); } catch(e) { source.focus(); }
    }
  }
  function reopenAllKanban(saved) {
    var dialog=$("allKanbanDialog");
    if (!saved || !dialog || dialog.open || saved.scope!==boardScope) return;
    saved.apps=allKanbanApps(saved.apps); if (!saved.apps.length) return;
    var focus=saved.focus; allKanban=saved; saved.signature=null; saved.focus=null;
    dialog.showModal(); renderAllKanban(true);
    if (!focusAllKanbanCard(focus)) $("allKanbanClose").focus();
  }
  function allKanbanCounts(cols) { return cols.map(function(c){return c.cards.length+" "+c.label.toLowerCase();}).join(" · "); }
  function renderAllKanban(force) {
    var a=allKanban; if (!a) return;
    if (a.scope!==boardScope) { closeAllKanban(false); return; }
    a.apps=allKanbanApps(a.apps);
    if (!a.apps.length) { closeAllKanban(false); return; }
    if (a.tab!=="all" && !a.apps.some(function(x){return x.item===a.tab;})) a.tab="all";
    var signature=TaskData.canonical([a.tab,a.apps.map(function(x){var e=entries[x.item];return [x.item,x.name,e.taskSchemaVersion,e.subtasks];})]);
    if (!force && signature===a.signature) return;
    a.signature=signature;
    var board=$("allKanbanBoard"), focused=document.activeElement;
    var fc=focused&&board.contains(focused)?focused.closest("[data-kanban-card]"):null;
    if (fc && !a.focus) a.focus={item:fc.getAttribute("data-kanban-item"),id:fc.getAttribute("data-kanban-card")};
    var models=a.apps.map(function(x,i){return {app:x,hue:allKanbanHue(i),km:TaskEngine.kanbanModel(entries[x.item],{}),avail:kanbanAvailability(x.item)};});
    var total=models.reduce(function(n,m){return n+m.km.total;},0);
    var tabs=[{id:"all",label:"All apps",n:total}].concat(models.filter(function(m){return m.km.total||m.app.item===a.tab;})
      .map(function(m){return {id:m.app.item,label:m.app.name,n:m.km.total,hue:m.hue};}));
    var tabFocus=focused&&focused.closest&&focused.closest("#allKanbanTabs [data-allk-tab]");
    $("allKanbanTabs").innerHTML=tabs.map(function(t){
      var on=t.id===a.tab;
      return '<button type="button" role="tab" data-allk-tab="'+esc(t.id)+'" aria-selected="'+on+'" tabindex="'+(on?0:-1)+'" aria-controls="allKanbanBoard"'+
        (t.hue!=null?' style="--kh:'+t.hue+'"':'')+'>'+(t.hue!=null?'<i aria-hidden="true"></i>':'')+'<span>'+esc(t.label)+'</span> <span class="n">'+t.n+'</span></button>';
    }).join("");
    if (tabFocus) { var again=document.querySelector('#allKanbanTabs [aria-selected="true"]'); if (again) again.focus(); }
    var shown=a.tab==="all"?models:models.filter(function(m){return m.app.item===a.tab;});
    var cols=ALLK_COLUMNS.map(function(c){return {id:c.id,label:c.label,cards:[]};});
    shown.forEach(function(m){
      if (m.km.kind!=="ready") return;
      m.km.columns.forEach(function(col){
        var into=cols.filter(function(c){return c.id===col.id;})[0];
        col.cards.forEach(function(card){into.cards.push({m:m,card:card});});
      });
    });
    var n=cols.reduce(function(s,c){return s+c.cards.length;},0);
    var withTasks=shown.filter(function(m){return m.km.total;}).length;
    $("allKanbanSummary").textContent=(a.tab==="all"?n+(n===1?" task":" tasks")+" across "+withTasks+(withTasks===1?" app":" apps"):shown[0].app.name+": "+n+(n===1?" task":" tasks"))+" · "+allKanbanCounts(cols);
    var review=shown.filter(function(m){return m.km.kind==="unresolved";}).map(function(m){return m.app.name;});
    var quiet=a.tab==="all"?models.length-withTasks-review.length:0;
    $("allKanbanStatus").textContent=(review.length?review.join(", ")+(review.length===1?" needs":" need")+" its checklist reviewed before it can show as cards. ":"")+
      "One card per active task, from each app’s own checklist. Archived and deleted tasks are not shown"+(quiet>0?"; "+quiet+(quiet===1?" app in the tree has":" apps in the tree have")+" no tasks yet.":".");
    var notes=[];
    shown.forEach(function(m){ if (m.km.kind==="ready") { var t=kanbanAvailNote(m.avail); if (notes.indexOf(t)<0) notes.push(t); } });
    $("allKanbanAvail").textContent=notes.length>1?"Some apps can’t save moves here right now. A greyed-out move button says why.":notes[0]||"";
    var chip=a.tab==="all";
    board.innerHTML=cols.map(function(col){
      return '<section class="wf-kcol is-'+col.id+'" data-kanban-column="'+col.id+'" aria-labelledby="allKanbanHead-'+col.id+'">'+
        '<h3 class="wf-kcol-head" id="allKanbanHead-'+col.id+'"><span>'+col.label+'</span><span class="n">'+col.cards.length+'</span></h3>'+
        (col.cards.length?col.cards.map(function(x){return kanbanCardHtml(x.card,x.m.avail,{item:x.m.app.item,app:chip?x.m.app.name:"",hue:x.m.hue});}).join(""):'<p class="wf-kanban-empty">No tasks</p>')+'</section>';
    }).join("");
    if (a.focus) { var f=a.focus; a.focus=null; focusAllKanbanCard(f); }
  }
  function allKanbanCardEl(f) {
    if (!f) return null;
    return Array.from(document.querySelectorAll("#allKanbanBoard [data-kanban-card]")).find(function(c){
      return c.getAttribute("data-kanban-item")===String(f.item)&&c.getAttribute("data-kanban-card")===String(f.id);
    })||null;
  }
  function focusAllKanbanCard(f) {
    var c=allKanbanCardEl(f), b=c&&c.querySelector("[data-kanban-open]");
    if (b) b.focus({preventScroll:false});
    return !!b;
  }
  function setAllKanbanTab(id) {
    var a=allKanban; if (!a) return;
    a.tab=id; renderAllKanban(true);
    var tab=document.querySelector('#allKanbanTabs [aria-selected="true"]'); if (tab) tab.focus();
  }
  function allKanbanMove(k,id,to) {
    var a=allKanban; if (!a) return false;
    var ok=runKanbanMove(k,id,to,function(card){a.focus={item:k,id:card.id};});
    if (ok===null) return false;
    if (allKanban===a) renderAllKanban(true);
    return ok;
  }
  function openAllKanbanTask(k,id) {
    var a=allKanban; if (!a) return;
    var tm=$("taskModal");
    a.focus={item:k,id:String(id)}; allKanbanReturn=a;
    closeAllKanban(false);
    a.taskModalZ=tm.style.zIndex; tm.style.zIndex="400";
    openTaskSheet(k,String(id),null);
    if (!tm.classList.contains("open")) { tm.style.zIndex=a.taskModalZ; allKanbanReturn=null; reopenAllKanban(a); }
  }
  function wireAllKanban() {
    var dialog=$("allKanbanDialog"); if (!dialog) return;
    $("allKanbanClose").addEventListener("click",function(){closeAllKanban();});
    dialog.addEventListener("keydown",function(e){ if(e.key==="Escape"){e.preventDefault();e.stopPropagation();closeAllKanban();} });
    dialog.addEventListener("cancel",function(e){e.preventDefault();closeAllKanban();});
    var tabs=$("allKanbanTabs");
    tabs.addEventListener("click",function(e){ var t=e.target.closest("[data-allk-tab]"); if(t) setAllKanbanTab(t.getAttribute("data-allk-tab")); });
    tabs.addEventListener("keydown",function(e){
      var list=Array.from(tabs.querySelectorAll("[data-allk-tab]")), i=list.indexOf(document.activeElement), j=-1;
      if (i<0) return;
      if (e.key==="ArrowRight") j=(i+1)%list.length; else if (e.key==="ArrowLeft") j=(i-1+list.length)%list.length;
      else if (e.key==="Home") j=0; else if (e.key==="End") j=list.length-1; else return;
      e.preventDefault(); setAllKanbanTab(list[j].getAttribute("data-allk-tab"));
    });
    var board=$("allKanbanBoard");
    board.addEventListener("click",function(e){
      var card=e.target.closest("[data-kanban-card]"); if (!card) return;
      var k=card.getAttribute("data-kanban-item"), id=card.getAttribute("data-kanban-card");
      var mv=e.target.closest("[data-kanban-move]");
      if (mv) { if (!mv.disabled) allKanbanMove(k,id,mv.getAttribute("data-kanban-move")); return; }
      if (e.target.closest("[data-kanban-open]")) openAllKanbanTask(k,id);
    });
    wireKanbanKeys(board);
    board.addEventListener("dragstart",function(e){
      var card=e.target.closest&&e.target.closest("[data-kanban-card]");
      if (!card||card.getAttribute("draggable")!=="true") return;
      allKanbanDrag={item:card.getAttribute("data-kanban-item"),id:card.getAttribute("data-kanban-card")}; card.classList.add("is-dragging");
      e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("text/plain",allKanbanDrag.id);
    });
    board.addEventListener("dragend",function(){allKanbanDrag=null;board.querySelectorAll(".is-dragging,.is-drop").forEach(function(x){x.classList.remove("is-dragging","is-drop");});});
    function dropTarget(e) {
      var col=allKanbanDrag&&allKanban&&e.target.closest("[data-kanban-column]"); if (!col) return null;
      return kanbanMoveGate(allKanbanDrag.item,allKanbanDrag.id,col.getAttribute("data-kanban-column"))?col:null;
    }
    board.addEventListener("dragover",function(e){
      var col=dropTarget(e); if (!col) return; e.preventDefault();
      board.querySelectorAll(".is-drop").forEach(function(x){if(x!==col)x.classList.remove("is-drop");}); col.classList.add("is-drop");
    });
    board.addEventListener("drop",function(e){
      var col=dropTarget(e); if (!col) return; e.preventDefault();
      var d=allKanbanDrag; allKanbanDrag=null; allKanbanMove(d.item,d.id,col.getAttribute("data-kanban-column"));
    });
  }

  var taskReminderPanel = null;
  // SEC1-C: the alarm belongs to an authenticated client/account; the
  // editor additionally belongs to the board generation. Neither uses the
  // mutable native client to authorize reminder requests.
  var reminderAccount = null, reminderEditor = null, reminderAuthRevision = 0, reminderLogoutFence = null;
  function reminderOwner() {
    if (!syncReady() || reminderLogoutFence && reminderLogoutFence.client===sb) return null;
    var u=session && session.user, token=session && session.access_token;
    return u && typeof u.id==="string" && u.id && u.is_anonymous!==true &&
      typeof token==="string" && token ? u.id : null;
  }
  function reminderAccountCurrent(scope) {
    return !!(scope && reminderAccount===scope && scope.native===sb &&
      scope.owner===reminderOwner() && scope.url===cloud.url && scope.key===cloud.key);
  }
  function reminderEditorCurrent(scope) {
    return !!(scope && reminderEditor===scope && reminderAccountCurrent(scope.account) &&
      scope.generation===boardScope && scope.board===cloud.board);
  }
  function closeReminderEditor() {
    var panel=taskReminderPanel;
    reminderEditor=null;taskReminderPanel=null;
    try { if(panel)panel.unmount(); } catch(e) {}
  }
  function stopReminderAccount() {
    var scope=reminderAccount;
    reminderAccount=null;closeReminderEditor();resetReminderStatuses();
    if(!scope)return;
    clearTimeout(scope.timer);
    var feed=scope.feed;scope.feed=null;scope.client=null;
    try { if(feed)feed.stop(); } catch(e) {}
  }
  function currentReminderAccount() {
    var owner=reminderOwner();
    if(reminderAccount && !reminderAccountCurrent(reminderAccount))stopReminderAccount();
    if(!owner)return null;
    if(!reminderAccount)reminderAccount={owner:owner,native:sb,url:cloud.url,key:cloud.key,feed:null,client:null,timer:null};
    return reminderAccount;
  }
  function reminderTransport(scope,current) {
    // Same project, same signed-in owner, separate non-persisted transport.
    // The SDK's deferred token lookup must never borrow another account.
    return window.supabase.createClient(scope.url,scope.key,{
      accessToken:async function(){
        if(!current())throw Error("Reminder account or board changed. Reopen after signing in.");
        return session.access_token;
      },
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
      global:{headers:{"x-akatsuki-app":"wf"},fetch:async function(input,init){
        if(!current())throw Error("Reminder account or board changed. Reopen after signing in.");
        if(navigator.onLine===false)throw Error("Reminders need a live connection. Reconnect and try again.");
        var response=await fetch(input,Object.assign({},init,{cache:"no-store"}));
        if(!current())throw Error("Reminder account or board changed. Reopen after signing in.");
        return response;
      }}
    });
  }
  async function openSubReminder(key,sid) {
    var account=null,editor=null,generation=boardScope,board=cloud&&cloud.board;
    try {
      account=currentReminderAccount();
      if(!account || !board)throw Error("Sign in to your board before setting a reminder.");
      if(!window.AkatsukiBroadcastPanel)throw Error("Reminder editor did not load. Reopen online.");
      var task=activeSubs(subs(key)).find(function(x){return x.id===sid;});
      if(!task)throw Error("This checklist item is no longer available.");
      if(!reminderEditorCurrent(reminderEditor) || !taskReminderPanel){
        closeReminderEditor();
        editor={account:account,board:board,generation:generation};
        reminderEditor=editor;
        var current=function(){return reminderEditorCurrent(editor);};
        var client=reminderTransport(account,current);
        taskReminderPanel=window.AkatsukiBroadcastPanel(client,{
          app:"wf",hideLauncher:true,isCurrent:current,compactReminderEditor:true,
          onSaved:function(){if(current()){toast("Reminder saved");scheduleReminderStatuses(true);}}
        }).mount();
      }else editor=reminderEditor;
      if(!reminderEditorCurrent(editor))return;
      await taskReminderPanel.openTask({sourceTaskId:JSON.stringify([board,key,sid]),title:String(task.t||"Checklist task").slice(0,120),type:"do",category:"general",url:"https://celeritas7.github.io/Weekly_focus/",body:"Reminder for a Weekly Focus checklist item. Reminder completion is separate from the checklist checkbox."});
    }catch(error){
      if(generation===boardScope && board===(cloud&&cloud.board) &&
        (!account||reminderAccountCurrent(account)) && (!editor||reminderEditorCurrent(editor)))toast(error.message||String(error));
    }
  }

  // A1: read only the reminder addresses present in rendered checklist rows.
  // No localStorage, task mutation, native-client fallback, or unscoped reads.
  var reminderStatusView=null,reminderStatusTimer=null,reminderStatusForce=false;
  function reminderStatusNodes() {
    return typeof document!=="undefined" && document.querySelectorAll ?
      Array.from(document.querySelectorAll("[data-wf-reminder-address]")) : [];
  }
  function reminderStatusCurrent(view) {
    return !!(view && reminderStatusView===view && reminderAccountCurrent(view.account) &&
      view.board===cloud.board && view.generation===boardScope && navigator.onLine!==false);
  }
  function reminderStatusPresentation(row,unavailable) {
    if(unavailable)return {label:"Reminder · check",state:"unknown",hint:"Reminder status unavailable. Open to check."};
    if(!row || row.status==="registered")return {label:"Reminder",state:"none",hint:"Open reminder settings"};
    var labels={scheduled:"Scheduled",pending:"Reminder due",snoozed:"Snoozed",paused:"Paused",
      waiting_for_conditions:"Waiting for conditions",waiting_for_arrival:"Waiting for arrival",
      done:"Reminder done",skipped:"Reminder skipped",cancelled:"Reminder cancelled",triggered:"Reminder triggered"};
    if(!Object.prototype.hasOwnProperty.call(labels,row.status))
      return {label:"Reminder · check",state:"unknown",hint:"Open to check reminder status"};
    var label=labels[row.status];
    if((row.status==="scheduled" || row.status==="snoozed") && typeof row.next_show_at==="string") {
      var date=new Date(row.next_show_at);
      if(Number.isFinite(date.getTime())) {
        var day=date.toDateString()===new Date().toDateString()?"":date.toLocaleDateString(undefined,{month:"short",day:"numeric"})+" ";
        label+=" · "+day+date.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit",hour12:false});
      }
    }
    return {label:label,state:row.status,hint:"Reminder: "+label+". Open reminder settings."};
  }
  function reminderStatusFor(address) {
    var view=reminderStatusView;
    if(navigator.onLine===false)return {label:"Reminder",state:"unknown",hint:"Reminders need a live connection."};
    return reminderStatusCurrent(view)?reminderStatusPresentation(view.rows.get(address),view.unavailable):
      reminderStatusPresentation(null,false);
  }
  function paintReminderStatuses() {
    reminderStatusNodes().forEach(function(button){
      var p=reminderStatusFor(button.getAttribute("data-wf-reminder-address"));
      if(button.textContent!==p.label)button.textContent=p.label;
      button.setAttribute("data-reminder-state",p.state);
      button.setAttribute("title",p.hint);button.setAttribute("aria-label",p.hint);
    });
  }
  function resetReminderStatuses() {
    if(reminderStatusTimer!==null)clearTimeout(reminderStatusTimer);
    reminderStatusTimer=null;reminderStatusForce=false;reminderStatusView=null;
    paintReminderStatuses();
  }
  // PostgREST quoted IN values must escape the quotes/backslashes inside each
  // JSON address. The SDK's .in() wrapper does not escape those inner quotes.
  function reminderStatusFilter(ids) { return "("+ids.map(function(id){return JSON.stringify(id);}).join(",")+")"; }
  async function refreshReminderStatuses(force) {
    var nodes=reminderStatusNodes();
    if(!nodes.length){resetReminderStatuses();return;}
    var account=currentReminderAccount(),board=cloud&&cloud.board;
    if(!account||!board||navigator.onLine===false){resetReminderStatuses();return;}
    var ids=Array.from(new Set(nodes.map(function(button){return button.getAttribute("data-wf-reminder-address");}).filter(function(id){
      try{var parts=JSON.parse(id);return Array.isArray(parts)&&parts.length===3&&parts.every(function(p){return typeof p==="string"&&p.length>0;})&&parts[0]===board&&JSON.stringify(parts)===id;}catch(e){return false;}
    }))).sort();
    if(!ids.length){resetReminderStatuses();return;}
    var view=reminderStatusView;
    if(!reminderStatusCurrent(view)) {
      resetReminderStatuses();
      view={account:account,board:board,generation:boardScope,rows:new Map(),unavailable:false,signature:null,checkedAt:0,pending:null,version:0,client:null};
      reminderStatusView=view;
    }
    var signature=JSON.stringify(ids);
    if(!force && view.signature===signature && Date.now()-view.checkedAt<45000){paintReminderStatuses();return;}
    if(!force && view.pending===signature)return;
    var version=++view.version;view.pending=signature;
    var current=function(){return reminderStatusCurrent(view);};
    try {
      if(!view.client)view.client=reminderTransport(account,current);
      var rows=new Map(),batch=[];
      // Bound URL length and result size; these are exact source identities,
      // not titles or an account-wide reminder scan.
      async function readBatch() {
        if(!batch.length)return;
        var requested=new Set(batch);
        var result=await view.client.from("akatsuki_task_status")
          .select("user_id,source_app,source_task_id,status,next_show_at")
          .eq("user_id",account.owner).eq("source_app","wf")
          .filter("source_task_id","in",reminderStatusFilter(batch));
        if(!current()||view.version!==version)return;
        if(result.error||!Array.isArray(result.data))throw Error("Reminder status unavailable");
        for(var row of result.data) {
          if(!row||row.user_id!==account.owner||row.source_app!=="wf"||!requested.has(row.source_task_id)||rows.has(row.source_task_id))
            throw Error("Unexpected reminder status");
          rows.set(row.source_task_id,row);
        }
      }
      for(var id of ids) {
        if(batch.length && (batch.length>=20 || encodeURIComponent(reminderStatusFilter(batch.concat(id))).length>4000)) {
          await readBatch();if(!current()||view.version!==version)return;batch=[];
        }
        batch.push(id);
      }
      await readBatch();if(!current()||view.version!==version)return;
      view.rows=rows;view.unavailable=false;
    } catch(e) {
      if(!current()||view.version!==version)return;
      view.rows=new Map();view.unavailable=true;
    }
    if(current()&&view.version===version) {
      view.signature=signature;view.checkedAt=Date.now();view.pending=null;paintReminderStatuses();
    }
  }
  function scheduleReminderStatuses(force) {
    if(typeof document==="undefined" || !document.querySelectorAll || typeof setTimeout!=="function")return;
    reminderStatusForce=reminderStatusForce||!!force;
    if(reminderStatusTimer!==null)return;
    reminderStatusTimer=setTimeout(function(){
      var requestedForce=reminderStatusForce;reminderStatusTimer=null;reminderStatusForce=false;
      if(document.visibilityState!=="hidden")refreshReminderStatuses(requestedForce);
    },150);
  }
  function wireReminderStatuses() {
    window.addEventListener("online",function(){scheduleReminderStatuses(true);});
    window.addEventListener("offline",resetReminderStatuses);
    window.addEventListener("focus",function(){scheduleReminderStatuses(true);});
    document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")scheduleReminderStatuses(true);});
    setInterval(function(){if(document.visibilityState==="visible")scheduleReminderStatuses(false);},60000);
  }
  function reminderButton(key,sid) {
    var address=JSON.stringify([cloud&&cloud.board,key,sid]),p=reminderStatusFor(address);
    scheduleReminderStatuses(false);
    return '<button type="button" class="wf-reminder-button" data-act="subreminder" data-wf-reminder-address="'+esc(address)+'" data-reminder-state="'+esc(p.state)+'" title="'+esc(p.hint)+'" aria-label="'+esc(p.hint)+'">'+esc(p.label)+'</button>';
  }
  function revisionRunToolsHtml(key) {
    if(!previewSync||typeof previewSync.runControls!=="function")return "";
    var c=previewSync.runControls(key);if(!c)return "";
    function btn(kind,label,allowed){return '<button type="button" class="tbtn" data-act="revisionrun" data-run-kind="'+kind+'"'+(!allowed?' disabled':'')+'>'+label+'</button>';}
    return '<div class="sub-tools">'+btn("repeat",c.repeat?"Disable repeat checklist":"Enable repeat checklist",c.canRepeat)+
      btn("weeklySchedule",c.weekly?"Cancel weekly recurrence":"Repeat Mondays (Japan time)",c.canWeekly)+
      btn("nextRun","Start next run",c.canNext)+'<small>Completed runs: '+c.count+
      (c.next?' · Next Monday (JST): '+esc(new Date(c.next).toLocaleDateString("en-CA",{timeZone:"Asia/Tokyo"})):'')+'</small></div>';
  }
  function advancedTaskTools(item,x) {
    if(!previewSync || !previewSync.advancedEnabled)return "";
    var g=TaskEngine.analyze(subs(item)), attrs=previewEditAttrs(item), sid=String(x.id);
    if(g.issues.length || !g.active.has(sid))return "";
    var options='<option value=""'+(x.parentId==null?' selected':'')+'>Root checklist</option>';
    g.order.forEach(function(parent){
      if(!g.active.has(parent)||parent===sid)return;
      // Same engine validates cycles before any parent is offered.
      if(!TaskEngine.command(subs(item),{type:"reparent",id:sid,parentId:parent}).ok)return;
      options+='<option value="'+esc(parent)+'"'+(String(x.parentId)===parent?' selected':'')+'>'+esc(g.byId.get(parent).t||parent)+'</option>';
    });
    return '<button type="button" class="tbtn" data-act="subchild"'+attrs+'>Add child</button>'+
      '<label class="sub-parent">Parent <select aria-label="Parent task" data-advanced-parent="'+esc(sid)+'"'+attrs+'>'+options+'</select></label>';
  }
  function detailHtml(id) {
    var e = getEntry(id), it = itemById(id), pri = priOf(id);
    var editAttrs=previewEditAttrs(id), lifeAttrs=lifecycleAttrs();
    var rows = activeSubs(subs(id)).map(function (x) {   // backfill ids so data-sid matches the handlers
      var t = x.t || "";
      return '<li class="sub-row" data-sid="' + esc(x.id) + '"><span class="sub-grip" title="Drag to reorder">\u22ee\u22ee</span><button class="sub-check' + (x.done ? " on" : "") + '" data-act="subtoggle" aria-label="done"' + subCompletionAttrs(id, x) + '></button>' +
        '<button type="button" class="sub-text-editable' + (t ? "" : " empty") + '" data-act="subedit-start" title="Edit checklist item" aria-haspopup="dialog"' + editAttrs + '>' + (t ? esc(t) : "subtask") + '</button><div class="sub-tools">' + subTagBtn(x,id) + subCtxBtn(x,id) + reminderButton(id,x.id) +
        (isSpecialItem(it) ? whenChipHtml(x,id) : '') + latBtn(x,id) + advancedTaskTools(id,x) +
        (previewSync && previewSync.editEnabled ? '<button type="button" data-act="subup" aria-label="Move task up"' + editAttrs + '>↑</button><button type="button" data-act="subdown" aria-label="Move task down"' + editAttrs + '>↓</button>' : '') +
        '<button class="sub-del sub-delete-btn" data-act="subdel" title="Delete" aria-label="Delete checklist item"' + editAttrs + '>\u00d7</button></div></li>';
    }).join("");
    var priCtl = '<div class="pri-row"><span class="pri-lbl">Priority</span>' +
      '<div class="pri-seg">' + ["H", "M", "L"].map(function (p) {
        return '<button class="pseg pseg-' + p + (p === pri ? " on" : "") + '" data-pri="' + p + '"' + lifeAttrs + '>' + priName(p) + '</button>';
      }).join("") + '</div></div>';
    var listId = "grp-" + kindOf(id);
    var lks = (it && Array.isArray(it.links)) ? it.links : [];
    var linkRows = lks.map(function (l, ix) {
      var u = String(l.url || ""), loc = isLocalPath(u), host = loc ? "Local folder" : u.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0], b = hostBadge(u);
      return '<li class="lrow' + (loc ? " folder" : "") + '" data-lix="' + ix + '" style="--lk:oklch(0.55 ' + b.c + ' ' + b.h + ');--lk-soft:oklch(0.975 0.02 ' + b.h + ')">' +
        '<span class="lr-badge">' + b.t + '</span>' +
        '<span class="lr-txt" data-act="linkedit" title="Click to edit"><span class="lr-label">' + esc(l.label || (loc ? u : host)) + '</span><span class="lr-host">' + esc(host) + '</span></span>' +
        '<button class="lr-edit" data-act="linkedit" title="Edit">\u270e</button>' +
        (loc ? '<button class="lr-open" data-act="linkopen" title="Open folder (needs launcher) or copy path">Open</button>' : '<a class="lr-open" href="' + esc(u) + '" target="_blank" rel="noopener" title="Open in new tab">\u2197</a>') +
        '<button class="lr-del" data-act="linkdel" title="Remove link">\u00d7</button></li>';
    }).join("");
    var linksRow = '<div class="links-block"><span class="notes-lbl">\u2197 Quick links</span>' +
      (linkRows ? '<ul class="lrows">' + linkRows + '</ul>' + lkAllHtml(lks) : '<div class="lr-none">No links yet \u2014 add the app, repo, doc or a PC folder you jump to.</div>') +
      '<div class="lr-add"><input class="lr-name" placeholder="Label (e.g. Live app)"><input class="lr-url" placeholder="https://\u2026  or  C:\\path\\to\\folder"><button class="lr-addbtn" data-act="linkadd">Add</button></div></div>';
    var genSel = kindOf(id) !== "app" ? '' : '<select class="mg-gen" data-act="gen" title="Which tool generated this app">' +
      '<option value="">Made with\u2026</option>' +
      GEN_TAGS.map(function (g) { return '<option value="' + esc(g) + '"' + (it && it.gen === g ? " selected" : "") + '>' + esc(g) + '</option>'; }).join("") + '</select>';
    var manage = '<div class="manage-row">' +
      '<input class="mg-name" data-act="rename"' + lifeAttrs + ' value="' + esc(it ? it.name : "") + '" placeholder="Name">' +
      '<input class="mg-group" data-act="group"' + lifeAttrs + ' list="' + listId + '" value="' + esc(it ? it.group : "") + '" placeholder="Group">' + genSel +
      '<button class="mg-del" data-act="del"' + lifeAttrs + ' title="' + (lifecyclePreview() ? "Remove project (restorable)" : "Delete forever") + '">' + IC.trash + '</button>' +
      '</div>';
    return '<div class="detail' + (id === OPENING ? ' opening' : '') + '"' + (previewSync ? ' data-preview-edit-base="' + previewEditBase(id) + '"' : '') + (lifecyclePreview() ? ' data-lifecycle-base="' + lifecycleBase(null) + '"' : '') + '>' + priCtl +
      '<input class="obj" data-act="obj"' + lifeAttrs + ' placeholder="Objective \u2014 what does done look like?" value="' + esc(e.objective || "") + '">' +
      goalRowHtml(id) + taskReadOnlyHtml(id) + revisionRunToolsHtml(id) +
      '<div class="wf-task-tree">' + taskTreeHtml(id, e.subtasks) + taskDiagramButton(id) + '</div>' + archivePanelHtml(id, subs(id)) +
      '<ul class="subs">' + rows + '</ul>' +
      '<div class="sub-add"><textarea class="sub-new" rows="2" data-act="subnew" aria-label="New checklist item" placeholder="Add a task or improvement\u2026"' + editAttrs + '></textarea><button class="sub-addbtn" data-act="subadd"' + editAttrs + '>Add</button></div>' +
      latStripHtml(id) +
      '<div class="notes-block"><div class="notes-heading"><span class="notes-lbl">\u270e Notes</span><button type="button" class="notes-expand" data-act="notesexpand"' + lifeAttrs + ' aria-haspopup="dialog">Expand editor</button></div>' +
      '<textarea class="notes" data-act="notes"' + lifeAttrs + ' rows="5" aria-label="App notes" placeholder="Longer notes \u2014 thinking, blockers, links\u2026">' + esc(e.notes || "") + '</textarea><p class="notes-hint">' + (lifecyclePreview() ? "Notes save when you finish editing." : "Notes save as you type.") + '</p></div>' +
      linksRow +
      manage +
    '</div>';
  }

  function refreshGroupLists() {
    [["grp-app", "app"], ["grp-study", "study"], ["grp-office", "office"]].forEach(function (pair) {
      var dl = $(pair[0]); if (!dl) return;
      var groups = {}; if (pair[1] === "app") APP_CATS.forEach(function (g) { groups[g] = 1; });
      arrFor(pair[1]).forEach(function (it) { groups[it.group] = 1; });
      dl.innerHTML = Object.keys(groups).map(function (g) { return '<option value="' + esc(g) + '">'; }).join("");
    });
  }

  /* ---- meta (week + eow) ---- */
  var WEEK_PREFIX = "__week_review:";
  var weekSelection = null, weekDraftSelections = new Map(), weekOwnedDrafts = new Set();
  var weekRecent = new Map(), weekSaving = false, weekLegacyBlocked = false;
  var weekConfirmed = new Map(), weekSyncKey = null, weekExplicitSelections = new Map();
  var entryReadStarted = 0, entryReadApplied = 0;
  function weekResetSync() {
    weekConfirmed.clear(); weekSyncKey=null; weekExplicitSelections.clear();
    entryReadStarted=0; entryReadApplied=0;
  }

  // A week is a Monday-based civil date, independent of device timezone.
  // Never silently interpret ambiguous historical free-text labels.
  function canonicalWeek(value) {
    var s = String(value || "").trim();
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s)) return null;
    var d = new Date(s + "T00:00:00Z");
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== s) return null;
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0,10);
  }
  function weekIdentity(value) {
    var date = canonicalWeek(value);
    return date ? "date:" + date : "label:" + String(value || "").trim();
  }
  function isWeekReview(key, r) {
    return key.startsWith(WEEK_PREFIX) && r && r.format === 1 &&
      Array.isArray(r.goals) && Array.isArray(r.items);
  }
  function isWeekDraft(key, r) {
    return key.startsWith(WEEK_PREFIX + "draft:") && r && r.format === 1 &&
      r.type === "weekly-draft" && ((typeof r.week === "string" && canonicalWeek(r.week) === r.week) ||
        (r.week === null && r.recovered === true && typeof r.legacyWeek === "string")) &&
      Number.isSafeInteger(r.revision) && r.revision > 0;
  }
  // Saved time is provenance, not content identity. Canonical JSON also survives
  // JSONB key reordering. Arrays (goal/target/task order) retain their meaning.
  function weekReviewSignature(r) {
    var content = Object.assign({}, r, {week: weekIdentity(r.week)});
    delete content.savedAt;
    return TaskData.canonical(content);
  }
  async function weekReviewKey(r) {
    var bytes = new TextEncoder().encode(weekReviewSignature(r));
    var hash = await crypto.subtle.digest("SHA-256", bytes);
    return WEEK_PREFIX + "v2:" + canonicalWeek(r.week) + ":" +
      Array.from(new Uint8Array(hash), function (n) { return n.toString(16).padStart(2,"0"); }).join("");
  }
  function weekHistoryGroups(source) {
    var groups = new Map();
    Object.keys(source).sort(function (a,b) {
      return String((source[a] || {}).savedAt || "").localeCompare(String((source[b] || {}).savedAt || "")) || a.localeCompare(b);
    }).forEach(function (key) {
      var r = source[key];
      if (!isWeekReview(key,r)) return;
      var id = weekIdentity(r.week), group = groups.get(id);
      if (!group) {
        group = {id:id, label:canonicalWeek(r.week) || String(r.week || "").trim() || "Unlabeled week",
          variants:[], signatures:new Set(), newest:""};
        groups.set(id,group);
      }
      group.newest = String(r.savedAt || "");
      var sig = weekReviewSignature(r);
      if (group.signatures.has(sig)) return; // keep the earliest identical capture, not two weeks
      group.signatures.add(sig);
      group.variants.push(key);
    });
    return Array.from(groups.values()).sort(function (a,b) {
      return b.newest.localeCompare(a.newest) || b.id.localeCompare(a.id);
    });
  }
  function currentWeekOwner() {
    return signedIn() ? session.user.id : (offlineKnown() ? storedUid() : null);
  }
  function weekEditorAvailable() {
    return !STALE && (window.__WF_SEED ||
      (currentWeekOwner() && cloud && cloud.board &&
        ((boardPulled && invPulled) || (localLoaded && CONF.inv != null))));
  }
  function weekSelectionKey() {
    var owner = currentWeekOwner();
    return owner && cloud && cloud.board ? "wf_week_selection:" + owner + ":" + cloud.board : null;
  }
  function weekScopedKey(prefix) {
    var owner=currentWeekOwner();
    return owner && cloud && cloud.board ? prefix+":"+JSON.stringify([owner,cloud.board]) : null;
  }
  function weekRowsKey() { return weekScopedKey("wf_week_confirmed"); }
  function weekDraftSelectionKey() { return weekScopedKey("wf_week_draft_selection"); }
  function weekValidRow(key,row) { return isWeekDraft(key,row) || isWeekReview(key,row); }
  // Draft writer keys are per editing session. Revisions order that writer's
  // records; immutable review provenance is retained after confirmation.
  function weekPrefer(key,known,incoming) {
    if (!weekValidRow(key,known)) return incoming;
    if (!weekValidRow(key,incoming)) return known;
    if (isWeekDraft(key,known) && isWeekDraft(key,incoming))
      return incoming.revision>known.revision ? incoming : known;
    return known;
  }
  function weekLoadSync() {
    var key=weekRowsKey();
    if (!key || weekSyncKey===key) return;
    weekSyncKey=key; weekConfirmed.clear(); weekExplicitSelections.clear();
    try {
      var rows=JSON.parse(localStorage.getItem(key)||"{}");
      Object.keys(rows||{}).forEach(function (k) { if (weekValidRow(k,rows[k])) weekConfirmed.set(k,rows[k]); });
    } catch(e) { console.warn("[week] confirmed cache could not be read",e.message); }
    try {
      var selections=JSON.parse(localStorage.getItem(weekDraftSelectionKey())||"[]");
      if (Array.isArray(selections)) selections.forEach(function (pair) {
        if (!Array.isArray(pair) || pair.length!==2 || (pair[0]!==null && canonicalWeek(pair[0])!==pair[0]) ||
            typeof pair[1]!=="string" || !(pair[1]==="@blank" || pair[1]==="@legacy" || pair[1].startsWith(WEEK_PREFIX+"draft:"))) return;
        weekExplicitSelections.set(pair[0],pair[1]); weekDraftSelections.set(pair[0],pair[1]);
      });
    } catch(e) { console.warn("[week] draft selection could not be read",e.message); }
  }
  function weekPersistConfirmed() {
    var key=weekRowsKey(); if (!key || key!==weekSyncKey) return false;
    try { localStorage.setItem(key,JSON.stringify(Object.fromEntries(weekConfirmed))); return true; }
    catch(e) { console.warn("[week] confirmed cache could not be stored",e.message); return false; }
  }
  function weekConfirm(key,row) {
    weekLoadSync();
    if (!weekValidRow(key,row)) return false;
    weekConfirmed.set(key,weekPrefer(key,weekConfirmed.get(key),row));
    return weekPersistConfirmed();
  }
  function weekAcceptRemote(map) {
    weekLoadSync();
    var changed=false;
    Object.keys(map).forEach(function (key) {
      if (!weekValidRow(key,map[key])) return;
      var old=weekConfirmed.get(key), next=weekPrefer(key,old,map[key]);
      if (old!==next) { weekConfirmed.set(key,next); changed=true; }
    });
    if (changed) weekPersistConfirmed();
  }
  function weekRememberDraft(week,key) {
    weekLoadSync(); weekDraftSelections.set(week,key);
    weekExplicitSelections.set(week,key);
    var storageKey=weekDraftSelectionKey();
    if (storageKey) try { localStorage.setItem(storageKey,JSON.stringify(Array.from(weekExplicitSelections))); }
    catch(e) { toast("This device could not remember the selected draft."); }
  }
  function weekPendingValue(key,remote,op) {
    var pending=op.row.payload;
    if (op.method==="week-insert" && isWeekReview(key,remote) &&
        weekReviewSignature(remote)===weekReviewSignature(pending)) return remote;
    if (op.method==="week-draft" && isWeekDraft(key,remote) && remote.revision>pending.revision) return remote;
    return pending;
  }
  function weekReplayAllowed(key,op) {
    weekLoadSync();
    if (op.row.board_id!==cloud.board) return false;
    var known=weekConfirmed.get(key), pending=op.row.payload;
    if (!weekValidRow(key,known)) return true;
    if (op.method==="week-draft" && isWeekDraft(key,known) && isWeekDraft(key,pending))
      return known.revision<pending.revision || (known.revision===pending.revision && TaskData.canonical(known)===TaskData.canonical(pending));
    if (op.method==="week-insert" && isWeekReview(key,known) && isWeekReview(key,pending))
      return weekReviewSignature(known)===weekReviewSignature(pending);
    return false;
  }
  function selectedWeek() {
    if (weekSelection !== null) return weekSelection;
    var key = weekSelectionKey();
    if (key) {
      try {
        var stored = localStorage.getItem(key);
        if (stored !== null) { weekSelection = stored; return stored; }
      } catch (e) {}
    }
    return String(meta.weekOf || "");
  }
  function rememberWeek(value) {
    weekSelection = value;
    var key = weekSelectionKey();
    if (key) {
      try { localStorage.setItem(key, value); }
      catch (e) { toast("This device could not remember the selected week."); }
    }
  }
  function setSelectedWeek(value) {
    rememberWeek(value);
    renderWeekDraft(); renderWeekRefs();
  }
  function legacyWeekDraft() {
    return {wins:String(meta.eowDone || ""), carry:String(meta.eowCarry || ""), notes:String(meta.eowNotes || "")};
  }
  function weekDraftOptions(week) {
    return Object.keys(entries).filter(function (key) {
      return isWeekDraft(key,entries[key]) && (entries[key].week === week || entries[key].week === null);
    }).sort(function (a,b) {
      return String(entries[b].savedAt).localeCompare(String(entries[a].savedAt)) || b.localeCompare(a);
    });
  }
  function renderWeekDraft() {
    weekLoadSync();
    var raw = selectedWeek(), week = canonicalWeek(raw), keys = weekDraftOptions(week);
    var legacy = legacyWeekDraft(), hasLegacy = !!(legacy.wins || legacy.carry || legacy.notes);
    var choice = $("weekDraftChoice"), selected = weekDraftSelections.get(week);
    var matchesLegacy = hasLegacy && weekIdentity(meta.weekOf) === weekIdentity(raw);
    var unavailable = weekExplicitSelections.has(week) && !(selected === "@blank" || (selected === "@legacy" && hasLegacy) || keys.includes(selected));
    if (!unavailable && !(selected === "@blank" || (selected === "@legacy" && hasLegacy) || keys.includes(selected))) {
      // Unassigned recovery notes require an explicit selection; do not
      // automatically attribute them to the currently selected date.
      selected = keys.find(function (key) { return entries[key].week === week && week !== null; }) ||
        (matchesLegacy ? "@legacy" : "@blank");
    }
    // Pin an existing/explicitly selected draft, not the automatic empty
    // placeholder shown before the first cloud pull.
    if (selected !== "@blank" || weekDraftSelections.has(week)) weekDraftSelections.set(week,selected);
    choice.innerHTML = '<option value="@blank">New blank draft</option>' +
      (unavailable ? '<option value="' + esc(selected) + '">Selected draft unavailable — retained</option>' : "") +
      (hasLegacy ? '<option value="@legacy">' + esc("Legacy board notes · " + (meta.weekOf || "unassigned")) + '</option>' : "") +
      keys.map(function (key,i) {
        var r = entries[key];
        return '<option value="' + esc(key) + '">' + esc((r.recovered ? "Recovered legacy draft" : "Draft " + (keys.length-i)) +
          (r.week === null ? " · unassigned: " + (r.legacyWeek || "no date") : "") + " · " +
          new Date(r.savedAt).toLocaleString() + (weekOwnedDrafts.has(key) ? " · this editor" : "")) + '</option>';
      }).join("");
    choice.value = selected; choice.disabled = !weekEditorAvailable();
    var draft = selected === "@legacy" ? legacy : (entries[selected] || {});
    // Old text-only dates remain visible for copying, but new writes require a valid date.
    var editable = !!week && !!weekEditorAvailable() && !unavailable;
    [["eowDone","wins"],["eowCarry","carry"],["eowNotes","notes"]].forEach(function (pair) {
      var el = $(pair[0]), value = String(draft[pair[1]] || "");
      if (el.value !== value) el.value = value;
      el.readOnly = !editable;
    });
    $("weekDraftStatus").textContent = unavailable ? "Your selected draft is not available in this copy yet. Reconnect or explicitly choose another draft." :
      !week ? "Enter a valid YYYY-MM-DD date to edit a weekly draft." :
      "Week of " + week + ". " + (keys.length ? keys.length + " preserved draft" + (keys.length === 1 ? "" : "s") + ". " : "") +
      "Editing another draft creates your own copy; existing versions are kept.";
    $("saveWeekProgress").disabled = !editable;
  }
  function storeWeekRow(key,payload,immutable,deferFlush) {
    // Use the original user/board-scoped durable queue. Never write a legacy
    // board blob for a new weekly draft. The existing composite PK isolates
    // identical keys on different accounts and boards.
    entries[key] = payload;
    if (window.__WF_SEED) return true;
    weekRecent.set(key,payload);
    outbox["entry:" + key] = {table:"weekly_focus_entries",
      method:immutable ? "week-insert" : "week-draft", onConflict:"user_id,board_id,item_key",
      row:{board_id:cloud.board,item_key:key,payload:payload,updated_at:nowISO()}};
    var durable = saveOutbox();
    if (durable && !deferFlush) flushOutbox();
    updateCloudStatus(); saveCache();
    return durable;
  }
  function editWeekDraft() {
    var week = canonicalWeek(selectedWeek());
    if (!week || !weekEditorAvailable()) { toast("Wait for your board and enter a valid week before editing."); return; }
    weekLoadSync();
    var key = weekDraftSelections.get(week);
    if (weekExplicitSelections.has(week) && key!=="@blank" && !(key==="@legacy" && Object.values(legacyWeekDraft()).some(Boolean)) && !weekDraftOptions(week).includes(key)) return;
    if (!weekOwnedDrafts.has(key)) {
      // Each editing session forks a selected remote/legacy draft. No other
      // device or concurrent page is authorized to reuse this writer key.
      if (!crypto.randomUUID) { toast("This browser cannot create a safe draft identity. Copy your text before leaving."); return; }
      key = WEEK_PREFIX + "draft:" + week + ":" + crypto.randomUUID();
      weekOwnedDrafts.add(key);
      weekRememberDraft(week,key);
    }
    var old = entries[key];
    var draft = {format:1,type:"weekly-draft",week:week,revision:old ? old.revision+1 : 1,
      savedAt:nowISO(),wins:$("eowDone").value,carry:$("eowCarry").value,notes:$("eowNotes").value};
    if (!storeWeekRow(key,draft,false)) toast("Draft is in this open page but could not be stored on this device. Copy it before closing.");
    renderWeekDraft();
  }
  // Upgrade only explicitly pending legacy week fields, not the board's
  // confirmed notes. Persist a separate recovery draft before removing those
  // fields from the old whole-board write. All unrelated dirty keys remain.
  var WEEK_LEGACY_FIELDS = ["weekOf","eowDone","eowCarry","eowNotes"];
  function preserveLegacyWeekDraft(source,map) {
    if (!source || typeof source !== "object") return null;
    var raw = String(source.weekOf || ""), date = canonicalWeek(raw);
    var draft = {format:1,type:"weekly-draft",week:date,recovered:true,legacyWeek:raw,
      revision:1,savedAt:nowISO(),wins:String(source.eowDone || ""),
      carry:String(source.eowCarry || ""),notes:String(source.eowNotes || "")};
    var existing = Object.keys(map).find(function (key) {
      var r = map[key];
      return isWeekDraft(key,r) && r.week === date &&
        (date !== null || r.legacyWeek === raw) && r.wins === draft.wins &&
        r.carry === draft.carry && r.notes === draft.notes;
    });
    if (existing) return !outbox["entry:" + existing] || saveOutbox() ? existing : null;
    if (!crypto.randomUUID) return null;
    var key = WEEK_PREFIX + "draft:" + (date || "unassigned") + ":" + crypto.randomUUID();
    if (!storeWeekRow(key,draft,false,true)) return null;
    map[key] = draft;
    return key;
  }
  function recoverLegacyWeekIntent(map) {
    if (!map[BOARD_ITEM] || !map[BOARD_ITEM].meta) return true;
    var pending = outbox["entry:" + BOARD_ITEM], held = HELD.dk || {};
    var dirty = (pending && pending.dk) || [];
    var oldFields = dirty.filter(function (k) { return WEEK_LEGACY_FIELDS.includes(k); });
    var heldFields = WEEK_LEGACY_FIELDS.filter(function (k) { return Object.prototype.hasOwnProperty.call(held,k); });
    if (!oldFields.length && !heldFields.length) { weekLegacyBlocked = false; return true; }
    var sources = [];
    if (oldFields.length) sources.push({value:pending.row && pending.row.payload && pending.row.payload.meta,fields:oldFields});
    if (heldFields.length) {
      var heldValue = Object.assign({},CONF.meta || meta);
      heldFields.forEach(function (k) { heldValue[k] = held[k].v; });
      sources.push({value:heldValue,fields:heldFields});
    }
    var saved = [];
    for (var i=0;i<sources.length;i++) {
      var key = preserveLegacyWeekDraft(sources[i].value,map);
      if (!key) {
        weekLegacyBlocked = true;
        OB_ERR = "Could not preserve an unsent legacy weekly draft. Board upload paused; the original queue is kept.";
        updateCloudStatus();
        return false;
      }
      saved.push(key);
    }
    // If there was no new selection preference, restore the locally intended
    // week. Recovery of an ambiguous label stays unassigned and selectable.
    var last = sources[sources.length-1], chosen = selectedWeek();
    if (weekSelection === null && last.fields.includes("weekOf")) {
      rememberWeek(String(last.value.weekOf || "")); chosen = selectedWeek();
    }
    var date = canonicalWeek(chosen), current = weekDraftSelections.get(date), recovered = map[saved[saved.length-1]];
    if (recovered && recovered.week === date && (!current || current === "@legacy")) {
      weekRememberDraft(date,saved[saved.length-1]);
    }
    if (oldFields.length) {
      pending.dk = dirty.filter(function (k) { return !WEEK_LEGACY_FIELDS.includes(k); });
      if (!pending.dk.length) delete outbox["entry:" + BOARD_ITEM];
      saveOutbox(); // the recovery draft was already durably queued
    }
    heldFields.forEach(function (k) { delete held[k]; });
    if (heldFields.length) saveHeld();
    weekLegacyBlocked = false;
    return true;
  }
  function overlayRecentWeeks(map) {
    // Retain the accepted/confirmed floor even after recent protection retires.
    weekConfirmed.forEach(function (known,key) { map[key]=weekPrefer(key,known,map[key]); });
    Object.keys(entries).forEach(function (key) {
      var local=entries[key]; if (!weekValidRow(key,local)) return;
      if (!weekValidRow(key,map[key])) map[key]=local;
      else if (isWeekDraft(key,local) && isWeekDraft(key,map[key]) && local.revision>map[key].revision) map[key]=local;
    });
    weekRecent.forEach(function (local,key) {
      var remote=map[key];
      if (isWeekDraft(key,local)) {
        if (isWeekDraft(key,remote) && remote.revision>=local.revision) weekRecent.delete(key);
        else map[key]=local;
      } else if (isWeekReview(key,remote) && weekReviewSignature(remote)===weekReviewSignature(local)) {
        weekRecent.delete(key);
      } else if (!weekValidRow(key,remote)) map[key]=local;
    });
  }
  /* F1: explicit weekly goal scope uses original project/task addresses.
     Existing app-level goals, target ranks and draft writer identities stay
     unchanged. A week is the existing Monday-based civil-date identity. */
  function weekRefId(week,goal,item,task) { return JSON.stringify([week,goal,item,task]); }
  function weekRefRows() {
    var rows=meta.weekGoalRefs;
    if (rows===undefined) return [];
    if (!Array.isArray(rows)) return null;
    var ids=new Set();
    for (var r of rows) {
      if (!r || typeof r!=="object" || !["week","goal","itemKey","taskId"].every(function(k){return typeof r[k]==="string" && !!r[k];}) ||
          canonicalWeek(r.week)!==r.week || !/^(app|study|office):/.test(r.itemKey) ||
          r.id!==weekRefId(r.week,r.goal,r.itemKey,r.taskId) || ids.has(r.id)) return null;
      ids.add(r.id);
    }
    return rows;
  }
  function weekRefProjects() {
    return Object.keys(itemIndex).filter(function(k){return /^(app|study|office):/.test(k);}).map(function(k){
      var it=itemById(k);
      return {itemKey:k,entry:entries[k],name:it.name,inactive:!isActive(it)||fgArchived(k)};
    });
  }
  function weekRefProgress(week,rows,projects) {
    var groups=new Map();
    rows.filter(function(r){return r.week===week;}).forEach(function(r){
      if (!groups.has(r.goal)) groups.set(r.goal,[]);
      groups.get(r.goal).push(r);
    });
    return Array.from(groups,function(pair){
      var goal=goalById(pair[0]), p=TaskEngine.referenceSummary(projects,pair[1]);
      var names=new Map(projects.map(function(x){return [x.itemKey,x.name];}));
      p.refs=p.refs.map(function(r){return Object.assign({},r,{project:names.get(r.itemKey)||r.itemKey});});
      p.remaining=p.remaining.map(function(r){return Object.assign({},r,{project:names.get(r.itemKey)||r.itemKey});});
      if (!goal) { p.kind="unresolved"; p.pct=null; }
      p.format=1;
      return {id:pair[0],name:goal?goal.name:"Unavailable goal ("+pair[0]+")",taskProgress:p};
    });
  }
  function weekRefEditable(week) {
    return !!week && weekEditorAvailable() && !previewSync && weekRefRows()!==null;
  }
  function weekRefSave(rows) {
    meta.weekGoalRefs=rows; save(); cloudPushBoard(); renderWeekRefs();
  }
  function weekRefAdd(goal,item,task) {
    var week=canonicalWeek(selectedWeek()),rows=weekRefRows();
    if (!weekRefEditable(week) || !goalById(goal)) return false;
    var project=weekRefProjects().find(function(p){return p.itemKey===item && !p.inactive;});
    if (!project || !TaskEngine.referenceChoices(project.entry).some(function(x){return x.id===task;})) return false;
    var id=weekRefId(week,goal,item,task);
    if (rows.some(function(r){return r.id===id;})) return false;
    weekRefSave(rows.concat([{id:id,week:week,goal:goal,itemKey:item,taskId:task}]));
    return true;
  }
  function weekRefRemove(id) {
    var week=canonicalWeek(selectedWeek()),rows=weekRefRows();
    if (!weekRefEditable(week) || !rows.some(function(r){return r.id===id&&r.week===week;})) return false;
    weekRefSave(rows.filter(function(r){return r.id!==id;})); return true;
  }
  function weekRefCarryCandidates(review,week,rows,projects) {
    if (!review || !Array.isArray(review.goals) || !canonicalWeek(review.week) || canonicalWeek(review.week)>=week) return [];
    var result=[],seen=new Set(rows.map(function(r){return r.id;}));
    review.goals.forEach(function(g){
      if (!g || !goalById(g.id) || !g.taskProgress || g.taskProgress.format!==1 || !Array.isArray(g.taskProgress.refs)) return;
      g.taskProgress.refs.forEach(function(r){
        if (!r || r.pending!==true || typeof r.itemKey!=="string" || typeof r.taskId!=="string") return;
        var current=TaskEngine.referenceSummary(projects,[r]).refs[0];
        if (!current || current.kind!=="checklist" || !current.pending) return;
        var id=weekRefId(week,g.id,r.itemKey,r.taskId);
        if (seen.has(id)) return;
        seen.add(id); result.push({id:id,week:week,goal:g.id,itemKey:r.itemKey,taskId:r.taskId});
      });
    });
    return result;
  }
  function weekRefCarry(key) {
    var week=canonicalWeek(selectedWeek()),rows=weekRefRows(),review=entries[key];
    if (!weekRefEditable(week) || !isWeekReview(key,review)) return 0;
    var additions=weekRefCarryCandidates(review,week,rows,weekRefProjects());
    if (additions.length) weekRefSave(rows.concat(additions));
    return additions.length;
  }
  function weekRefProgressText(p) {
    if (p.kind==="unresolved") return "References need review";
    if (!Number.isSafeInteger(p.total) || !Number.isSafeInteger(p.done) || p.done<0 || p.total<p.done) return "References need review";
    if (!p.total) return "No active checklist items";
    return p.done+" of "+p.total+" complete · "+Math.round(p.done/p.total*100)+"%";
  }
  function renderWeekRefs() {
    var host=$("weekRefPanel"); if (!host) return;
    var week=canonicalWeek(selectedWeek()),rows=weekRefRows(),projects=weekRefProjects();
    var editable=weekRefEditable(week), goal=$("weekRefGoal"), project=$("weekRefProject"), task=$("weekRefTask"), carry=$("weekRefSource");
    function options(el,items,label) {
      var old=el.value;
      el.innerHTML='<option value="">'+esc(label)+'</option>'+items.map(function(x){return '<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>';}).join("");
      if (items.some(function(x){return x.id===old;})) el.value=old;
      el.disabled=!editable || !items.length;
    }
    options(goal,goalList(),"Choose goal");
    options(project,projects.filter(function(p){return !p.inactive && TaskEngine.referenceChoices(p.entry).length;}).map(function(p){return {id:p.itemKey,name:p.name};}),"Choose project");
    var selected=projects.find(function(p){return p.itemKey===project.value;});
    options(task,selected?TaskEngine.referenceChoices(selected.entry).map(function(x){return {id:x.id,name:(x.depth?"—".repeat(Math.min(x.depth,8))+" ":"")+x.text};}):[],"Choose task or branch");
    $("weekRefAdd").disabled=!editable || !goal.value || !project.value || !task.value;
    var diagramButton=$("weekRefDiagram");if(diagramButton){diagramButton.disabled=!selected;diagramButton.setAttribute("data-task-diagram",selected?selected.itemKey:"");}
    var choices=Object.keys(entries).filter(function(k){
      return editable && isWeekReview(k,entries[k]) && weekRefCarryCandidates(entries[k],week,rows,projects).length;
    }).sort(function(a,b){return String(entries[b].savedAt).localeCompare(String(entries[a].savedAt));}).map(function(k){
      return {id:k,name:"Week of "+canonicalWeek(entries[k].week)+" · "+new Date(entries[k].savedAt).toLocaleString()};
    });
    options(carry,choices,"Choose saved review");
    $("weekRefCarry").disabled=!editable || !carry.value;
    $("weekRefStatus").textContent=rows===null?"Stored weekly references need review; original data retained.":
      !week?"Enter a valid week date above.":!editable?"Weekly references are read-only until the board is ready.":
      "Week of "+week+". Linked goals use their selected task scope; other goals keep whole-project progress.";
    var groups=week && rows!==null?weekRefProgress(week,rows,projects):[];
    $("weekRefList").innerHTML=groups.length?groups.map(function(g){
      var p=g.taskProgress, bar=p.pct===null?"":'<progress max="100" value="'+Math.round(p.pct*100)+'" aria-label="'+esc(g.name+' linked task progress')+'"></progress>';
      return '<article class="week-ref-card"><strong>'+esc(g.name)+'</strong><div class="week-ref-count">'+esc(weekRefProgressText(p))+'</div>'+bar+
        (p.kind==="checklist" && p.done===p.total && p.remaining.length?' <small>All linked leaves complete; parent closure is still open.</small>':'')+
        (p.remaining.length?' <small>'+p.remaining.length+' unfinished task or branch'+(p.remaining.length===1?"":"es")+' (including parent blockers)</small>':'')+
        '<ul>'+p.refs.map(function(r){
          var id=weekRefId(week,g.id,r.itemKey,r.taskId), status=r.kind==="unresolved"?"Unavailable":r.kind==="inactive"?"Inactive / archived":r.pending?"Open":"Complete";
          return '<li><span>'+esc(r.project+' · '+r.title)+' <small>'+status+'</small></span><button type="button" class="tbtn" data-week-ref-remove="'+esc(id)+'"'+(editable?"":" disabled")+' aria-label="'+esc("Unlink "+r.title)+'">Unlink</button></li>';
        }).join("")+'</ul></article>';
    }).join(""):'<p class="week-ref-empty">No explicit task references for this week. Add existing tasks without copying them.</p>';
  }
  async function saveWeeklyReview() {
    var week = canonicalWeek(selectedWeek());
    if (!week || !weekEditorAvailable()) {
      toast("Enter a valid week and wait for your board to load."); $("weekInput").focus(); return;
    }
    if (weekSaving) return;
    var refRows=weekRefRows();
    if (refRows===null) { toast("Weekly task references need review. Your draft is kept."); return; }
    var scope = boardScope;
    var ids = new Set(targetOrder);
    sdRows().forEach(function (r) { if (r.goals.length) ids.add(r.id); });
    var items = Array.from(ids, function (id) {
      var progress = TaskEngine.checklistSummary(getEntry(id).subtasks);
      return { id: id, name: labelFor(id).name, goals: goalsOf(id).map(function (g) { return g.id; }),
        rank: targetOrder.indexOf(id) + 1, targetDone: targetDone(id), kind: progress.kind,
        done: progress.done, total: progress.total, remaining: progress.blockers.map(function (b,i) {
          return { id: progress.blockerIds[i], text: b.text };
        }) };
    });
    var goals=goalList().map(function(g){return {id:g.id,name:g.name};});
    weekRefProgress(week,refRows,weekRefProjects()).forEach(function(scoped){
      var g=goals.find(function(x){return x.id===scoped.id;});
      if (g) g.taskProgress=scoped.taskProgress; else goals.push(scoped);
    });
    var snapshot = { format: 1, week: week, savedAt: nowISO(), goals: goals,
      items: items, wins: $("eowDone").value, carry: $("eowCarry").value, notes: $("eowNotes").value };
    weekSaving = true;
    try {
      var group = weekHistoryGroups(entries).find(function (g) { return g.id === weekIdentity(week); });
      var existing = group && group.variants.find(function (key) {
        return weekReviewSignature(entries[key]) === weekReviewSignature(snapshot);
      });
      var saved = existing || await weekReviewKey(snapshot);
      if (scope !== boardScope || !weekEditorAvailable()) return;
      if (!existing && !entries[saved] && !storeWeekRow(saved,snapshot,true)) {
        toast("Review is in this open page but could not be stored on this device. Keep your draft before closing.");
      }
      renderWeekHistory(weekIdentity(week),saved); renderWeekRefs();
      $("weekHistory").open = true;
    } catch (e) { if (scope === boardScope) toast("Could not save this review. Your draft is kept; try again."); }
    finally { if (scope === boardScope) weekSaving = false; }
  }
  function historyCount(items) {
    if (items.some(function (r) { return r.kind === "unresolved"; })) return "Checklist needs review";
    var done = 0, total = 0;
    items.forEach(function (r) { done += Number(r.done) || 0; total += Number(r.total) || 0; });
    return total ? done + " of " + total + " complete" :
      items.some(function (r) { return r.kind === "empty-active"; }) ? "No active checklist items" : "No checklist";
  }
  function renderWeekHistory(selected, selectedVersion) {
    var groups = weekHistoryGroups(entries), choice = $("weekHistoryChoice"), current = selected || choice.value;
    var versions = $("weekHistoryVersion"), version = selectedVersion || versions.value;
    $("weekHistoryCount").textContent = "(" + groups.length + ")";
    choice.parentElement.hidden = !groups.length;
    choice.innerHTML = groups.map(function (group) {
      return '<option value="' + esc(group.id) + '">' + esc(group.label +
        (group.variants.length > 1 ? " · " + group.variants.length + " versions" : "")) + '</option>';
    }).join("");
    if (groups.some(function (g) { return g.id === current; })) choice.value = current;
    var group = groups.find(function (g) { return g.id === choice.value; });
    var keys = group ? group.variants : [];
    versions.parentElement.hidden = keys.length < 2;
    versions.innerHTML = keys.map(function (key,i) {
      return '<option value="' + esc(key) + '">' + esc("Version " + (i+1) + " · " +
        new Date(entries[key].savedAt).toLocaleString()) + '</option>';
    }).join("");
    if (keys.includes(version)) versions.value = version;
    var r = entries[versions.value];
    if (!r) { $("weekHistoryBody").textContent = "No weekly reviews saved yet."; return; }
    var items = r.items.filter(function (x) { return x && Array.isArray(x.goals) && Array.isArray(x.remaining); });
    var targets = items.filter(function (x) { return x.rank; }).sort(function (a,b) { return a.rank-b.rank; });
    function list(rows) { return '<ul>' + rows.join("") + '</ul>'; }
    function section(name, rows) { return rows.length ? '<h4>' + name + '</h4>' + list(rows) : ""; }
    var linkedRemaining=[];
    var goals = r.goals.filter(Boolean).map(function (g) {
      var p=g.taskProgress;
      if (p && p.format===1 && Array.isArray(p.refs) && Array.isArray(p.remaining)) {
        p.remaining.forEach(function(b){if(b)linkedRemaining.push('<li>'+esc(g.name+' · '+b.project+' · '+b.text)+'</li>');});
        return '<li>'+esc(g.name+' · '+weekRefProgressText(p)+' (linked tasks)')+'</li>';
      }
      if (p!==undefined) return '<li>'+esc(g.name+' · Linked-task history needs a compatible app')+'</li>';
      return '<li>' + esc(g.name) + ' · ' + historyCount(items.filter(function (x) { return x.goals.includes(g.id); })) + '</li>';
    });
    var remaining = items.filter(function (x) { return x.remaining.length; }).map(function (x) {
      return '<li>' + esc(x.name) + list(x.remaining.filter(Boolean).map(function (b) { return '<li>' + esc(b.text) + '</li>'; })) + '</li>';
    });
    $("weekHistoryBody").innerHTML = section("Goal progress", goals) + section("Weekly targets",targets.map(function (x) {
      return '<li>' + esc(x.name) + ' · ' + (x.targetDone ? 'Marked done' : 'Open') + '</li>';
    })) + section("Unfinished linked tasks at review",linkedRemaining) + section("Unfinished at review", remaining) + [["What got done",r.wins],["Carry over",r.carry],["Notes and decisions",r.notes]].map(function (pair) {
      return pair[1] ? '<h4>' + pair[0] + '</h4><p>' + esc(pair[1]) + '</p>' : '';
    }).join("");
  }
  function renderMeta() {
    renderWeekHistory();
    var value = selectedWeek();
    if ($("weekInput").value !== value) $("weekInput").value = value;
    renderWeekDraft(); renderWeekRefs();
  }

  /* ============================================================
     TARGET PICKER
     ============================================================ */
  function openPicker() {
    if (window.WFSphereDraft) {
      showScreen("scrSphere", "sphereVisual");
      $("sphereViewSwitch").querySelector('[data-sphere-view="sphereVisual"]').focus({ preventScroll: true });
      return;
    }
    var body = $("pickBody"); body.innerHTML = "";
    var rows = [];
    activeItems("app").forEach(function (a) { if (isSpecialItem(a) || isCore(a.id)) return; rows.push({ key: a.id, name: a.name, crumb: a.group, tag: "App", color: catColor(a.group) }); });
    activeItems("study").forEach(function (s) { if (isSpecialItem(s)) return; rows.push({ key: s.id, name: s.name, crumb: s.group, tag: "Study", color: "oklch(0.55 0.13 " + hueFor(s.group) + ")" }); });
    activeItems("office").forEach(function (o) { if (isSpecialItem(o)) return; rows.push({ key: o.id, name: o.name, crumb: o.group, tag: "Office", color: "var(--office)" }); });
    if (!rows.length) { body.innerHTML = '<div class="modal-empty">No active items yet.<br>Switch on an app or topic first, then pull it into the sphere.</div>'; }
    else rows.forEach(function (r) {
      var taken = inSphere(r.key);
      var b = document.createElement("button");
      b.className = "pick" + (taken ? " taken" : ""); b.setAttribute("data-pick", r.key);
      b.innerHTML = '<span class="pdot" style="background:' + r.color + '"></span>' +
        '<span class="ptxt"><span class="pname">' + esc(r.name) + '</span><br><span class="pcrumb">' + esc(r.crumb) + '</span></span>' +
        '<span class="ptag" style="background:' + r.color + '">' + r.tag + '</span>';
      body.appendChild(b);
    });
    $("pickModal").classList.add("open");
  }
  function closePicker() { $("pickModal").classList.remove("open"); }
  function catColor(cat) { return ({ "General Purpose": "var(--cat-gp)", "Mechanical": "var(--cat-mech)", "Language Study": "var(--cat-lang)" })[cat] || "var(--cat-other)"; }

  /* ---- v107 · Sphere Draft host (js/wf-sphere-draft.js draws the game; these are the only moves it can make).
     Every move goes through the sphere's own functions, then renderAll(): membership stays per item (entries[id].sph),
     The Five stay targetOrder on __board, so sync (v104) needs nothing new. ---- */
  var SD_PRI = { H: "high", M: "medium", L: "low" };
  function sdRows() {
    var now = Date.now(), rows = [];
    ["app", "study", "office"].forEach(function (kind) {
      activeItems(kind).forEach(function (it) {
        if (isSpecialItem(it) || isCore(it.id)) return;
        var pr = TaskEngine.checklistSummary(getEntry(it.id).subtasks), last = 0;
        visibleSubs(subs(it.id)).forEach(function (s) { if (s.u > last) last = s.u; });
        rows.push({ id: it.id, kind: kind, name: it.name, group: (it.group || "").trim() || "Unsorted",
          pri: SD_PRI[getEntry(it.id).pri] || "", done: pr.done, total: pr.total, checklist: pr, next: nextSub(it.id),
          age: last ? Math.max(0, Math.floor((now - last) / 864e5)) : null, logo: window.WFLogos ? window.WFLogos.logoFor(it) : null,
          open: activeSubs(subs(it.id)).filter(function (x) { return !x.done; }).map(function (x) { return x.t || ""; }).slice(0, 40),
          notes: typeof getEntry(it.id).notes === "string" ? getEntry(it.id).notes.slice(0, 1200) : "",
          nom: getEntry(it.id).nom === true, idea: getEntry(it.id).idea === true,
          goals: goalsOf(it.id).map(function (g) { return g.id; }), gdim: getEntry(it.id).gdim === true });   // v150: inactive in its goals (shown dimmed)   // v139: the goals this app serves   // v133: nominated for the Five (per-item flag, synced like sph)
      });
    });
    return rows;
  }
  function sdCommit() { save(); cloudPushBoard(); syncRanks(); renderAll(); }
  function sdNomWon(k) { if (isTarget(k) && getEntry(k).nom === true) patch(k, { nom: false }); }   // v133: a nominee placed in the Five has won
  var SD_HOST = {
    max: MAX_TARGETS,
    core: function () { var k = coreId(); if (!k) return null; var o = coreOpen(); return { id: k, name: labelFor(k).name, open: o.length, next: o.length ? (o[0].t || "") : "", logo: window.WFLogos ? window.WFLogos.logoFor(itemById(k)) : null }; },
    openCore: function () { var k = coreId(); if (!k) return; closePicker(); openBuildSheet(k); },
    openCard: function (k) { if (!itemById(k)) return; openBuildSheet(k, true); },   // v147: the full card opens over the Sphere Draft; closing it returns there
    rows: sdRows,
    pickGoals: openAppGoals,
    /* v117: Set logo (apps only). Writes go to Akatsuki's shared logo store through wf-logos.js. */
    logo: {
      info: function (k) { var it = itemById(k); return it && window.WFLogos && window.WFLogos.info ? window.WFLogos.info(it) : null; },
      upload: function (k, f) { return window.WFLogos.setUpload(itemById(k), f); },
      emoji: function (k, e) { return window.WFLogos.setEmoji(itemById(k), e); },
      site: function (k) { return window.WFLogos.useSite(itemById(k)); }
    },
    state: function () { var ex = sphereExtras(); return { five: targetOrder.slice(), orbit: ex.filter(function (k) { return !isOuter(k); }), outer: ex.filter(isOuter) }; },
    add: function (k) { if (inSphere(k)) return; sphereAdd(k); sdNomWon(k); renderAll(); },
    /* slot i (0-based): a target moves within the Five; anything else is placed there and the last target drops to orbit */
    place: function (k, i) {
      var from = targetOrder.indexOf(k);
      if (from >= 0) { if (from === i) return; targetOrder.splice(from, 1); targetOrder.splice(Math.min(i, targetOrder.length), 0, k); sdCommit(); return; }
      sphereAdd(k, Math.min(i, targetOrder.length)); sdNomWon(k); renderAll();
    },
    /* v133: nominee for the Five. The debate happens in Claude; the winner is placed here as usual */
    /* v134: an app whose build has not started yet. It becomes a normal app (active, so it shows on the board),
       tagged idea, nominated straight away. Its note goes into the card's notes. */
    idea: function (name, group, note) {
      var id = addItem("app", name, (group || "").trim() || "Not started yet"); if (!id) return null;
      var p = { nom: true, idea: true }; note = (note || "").trim(); if (note) p.notes = note;
      patch(id, p); renderAll(); return id;
    },
    /* v139: goals for the draft (grouping, tagging) and the debate message */
    goalList: function () { return goalList().map(function (g) { return { id: g.id, name: g.name, hue: goalHue(g), links: goalLinks(g.id), lead: (meta.fgLead && meta.fgLead[g.id]) || "", apps: goalMembers(g.id).filter(function (k) { var it = itemById(k); return it && isActive(it); }).length }; }); },
    appAdd: function (name, gid) {
      if (gid && !goalById(gid)) return { error: "This goal is no longer available." };
      var normalizedName = name.toLowerCase();
      if (gid && normalizedName === "akatsuki") return { error: "Akatsuki is the Sphere’s core app. You can add it from the Week board." };
      var matches = state.apps.filter(function (app) { return app.name.trim().toLowerCase() === normalizedName; });
      if (!matches.length) {
        addItem("app", name, "", gid);
        return { name: name, created: true };
      }
      if (!gid) return { error: "An app with this name already exists." };
      if (matches.length > 1) return { error: "Several apps have this name. Use Link existing to choose one." };
      var app = matches[0];
      if (isSpecialItem(app) || isCore(app.id) || fgArchived(app.id)) {
        return { error: "This app already exists outside the Sphere list." };
      }
      var goalIds = goalsOf(app.id).map(function (goal) { return goal.id; });
      if (!isActive(app) || goalIds.indexOf(gid) < 0) {
        if (goalIds.indexOf(gid) < 0) goalIds.push(gid);
        patch(app.id, { active: true, goals: goalIds });
        renderAll();
      }
      return { name: app.name, created: false };
    },
    goalAdd: function (name) { var id = goalAdd(name); renderAll(); return id; },
    goalRename: function (id, name) { goalRename(id, name); renderAll(); },
    goalDelete: function (id) { goalDelete(id); renderAll(); },
    /* v146: links on a goal (Claude chats, Claude Code sessions, web pages) and the saved chats to pick from */
    /* v149: the goal's lead app (the one to build first for it). Same setting as the board's "⇄ lead": meta.fgLead[goalId] */
    goalLeadSet: function (gid, k) { if (!goalById(gid)) return; meta.fgLead = Object.assign({}, meta.fgLead || {}); if (k && itemById(k)) meta.fgLead[gid] = k; else delete meta.fgLead[gid]; save(); cloudPushBoard(); renderAll(); },
    /* v150: active / inactive. An inactive app (entries[k].gdim) or link (links[i].off) stays visible in its goals, dimmed */
    appDim: function (k, on) { if (!itemById(k)) return; patch(k, { gdim: !!on }); renderAll(); },
    goalLinkOff: function (gid, lid, off) { goalLinksSet(gid, function (a) { return a.map(function (l) { return l && l.id === lid ? Object.assign({}, l, { off: !!off }) : l; }); }); renderAll(); },
    goalLinkAdd: function (gid, url, t, cid) { var id = goalLinkAdd(gid, url, t, cid); if (id) renderAll(); return id; },
    goalLinkDel: function (gid, lid) { goalLinkDel(gid, lid); renderAll(); },
    linkKind: linkKind,
    chats: function () { return (Array.isArray(meta.cchats) ? meta.cchats : []).filter(function (c) { return c && c.id && c.url; }).map(function (c) { return { id: c.id, t: c.t || "Untitled discussion", url: c.url, fold: c.fold || "" }; }); },
    goalToggle: function (k, gid) { if (!itemById(k) || !goalById(gid)) return; var on = goalsOf(k).every(function (g) { return g.id !== gid; }); goalSet(k, gid, on); renderAll(); return on; },
    goalReport: function () { return goalList().map(function (g) { var mem = goalMembers(g.id).filter(function (k) { var it = itemById(k); return it && isActive(it) && !isCore(k); });
      return { name: g.name, sphere: mem.filter(function (k) { return inSphere(k); }).map(function (k) { return labelFor(k).name; }), table: mem.filter(function (k) { return !inSphere(k); }).map(function (k) { return labelFor(k).name; }), links: goalLinks(g.id).map(function (l) { return { t: l.t, kind: l.kind }; }), lead: (function () { var L = meta.fgLead && meta.fgLead[g.id]; return L && mem.indexOf(L) >= 0 ? labelFor(L).name : ""; })() }; }); },
    groups: function () { var g = {}; state.apps.forEach(function (a) { if (a.group) g[a.group] = 1; }); return Object.keys(g).sort(); },
    nominate: function (k, on) { if (isCore(k) || !itemById(k)) return; on = !!on; if ((getEntry(k).nom === true) !== on) patch(k, { nom: on }); renderAll(); },
    /* orbit: a target only leaves the Five when an orbit item can take its slot (a free slot always pulls the next one up) */
    orbit: function (k) {
      /* v131: a new item goes straight to orbit, even while the Five has a free slot (before: it took the slot) */
      if (!inSphere(k)) { if (isCore(k)) return "orbit"; targetOrder.forEach(sphFlag); sphFlag(k); outerOff(k); sdCommit(); return "orbit"; }
      if (!isTarget(k)) { if (isOuter(k)) { outerOff(k); sdCommit(); } return "orbit"; }
      targetOrder.splice(targetOrder.indexOf(k), 1);   // v111: its slot stays empty
      sphFlag(k); if (entries[k] && entries[k].targetDone) patch(k, { targetDone: false });
      if (kindOf(k) === "app") patch(k, { rank: 9999 });   // after every other app, so the rank list agrees
      sdCommit(); return "orbit";
    },
    back: function (k) { if (!inSphere(k)) return; sphereRemove(k); renderAll(); },
    /* v218: the outer ring. Same moves as orbit; the item keeps sph and gets orb2 */
    outer: function (k) {
      if (isCore(k) || !itemById(k)) return null;
      if (!inSphere(k)) targetOrder.forEach(sphFlag);
      if (isTarget(k)) {
        targetOrder.splice(targetOrder.indexOf(k), 1);
        if (entries[k] && entries[k].targetDone) patch(k, { targetDone: false });
        if (kindOf(k) === "app") patch(k, { rank: 9999 });
      }
      sphFlag(k); if (!isOuter(k)) patch(k, { orb2: true });
      sdCommit(); return "outer";
    },
    snapshot: function () { var sph = {}, orb2 = {}; sdRows().forEach(function (r) { sph[r.id] = getEntry(r.id).sph === true; orb2[r.id] = isOuter(r.id); }); return { five: targetOrder.slice(), sph: sph, orb2: orb2 }; },
    restore: function (s) {
      Object.keys(s.sph).forEach(function (k) { var want = s.sph[k], has = getEntry(k).sph === true; if (want !== has && itemById(k)) patch(k, { sph: want }); });
      Object.keys(s.orb2 || {}).forEach(function (k) { var want = s.orb2[k], has = isOuter(k); if (want !== has && itemById(k)) patch(k, { orb2: want }); });
      targetOrder = s.five.filter(function (k) { var it = itemById(k); return it && isActive(it); });
      sdCommit();
    }
  };

  /* ============================================================
     ADD-ITEM MODAL
     ============================================================ */
  var addKind = "app", lifecycleAddBase = null;
  function openAdd(kind) {
    if ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())&&!lifecyclePreview()){toast("Verify the enrolled board first.");return;}
    if (lifecyclePreview()) {
      lifecycleAddBase=lifecycleBase(null);
      if (lifecycleAddBase===null) { toast("Refresh or review the pending board edit first."); return; }
      $("addModal").style.zIndex="400";
    }
    addKind = kind;
    $("addTitle").textContent = kind === "app" ? "Add app" : kind === "office" ? "Add office task" : "Add topic";
    $("addName").value = ""; $("addGroup").value = "";
    $("addName").setAttribute("placeholder", kind === "app" ? "e.g. LedgerLite" : kind === "office" ? "e.g. Quarterly deck" : "e.g. Kanji");
    $("addGroup").setAttribute("placeholder", kind === "app" ? "Category (e.g. General Purpose)" : kind === "office" ? "Area (e.g. Meetings)" : "Subject (e.g. Japanese)");
    $("addGroup").setAttribute("list", "grp-" + kind);
    $("addModal").classList.add("open");
    setTimeout(function () { $("addName").focus(); }, 30);
  }
  function closeAdd() { $("addModal").classList.remove("open"); }
  function commitAdd() {
    var name = $("addName").value.trim(); if (!name) { $("addName").focus(); return; }
    if (lifecyclePreview()) {
      var kind=addKind, group=$("addGroup").value.trim() || (kind==="app"?"Other":"General");
      var button=$("addSave"); if(button.disabled)return;button.disabled=true;
      lifecycleCommand(lifecycleAddBase,{kind:"create_project",item:kind+":"+crypto.randomUUID(),name:name,group:group}).then(function(ok){
        button.disabled=false;if(ok)closeAdd();
      });
      return;
    }
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return;
    addItem(addKind, name, $("addGroup").value);
    toast((addKind === "app" ? "App" : addKind === "office" ? "Office task" : "Topic") + " added \u2014 it\u2019s active this week.");
    $("addName").value = ""; $("addGroup").value = ""; $("addName").focus();
  }

  /* ============================================================
     EVENTS
     ============================================================ */
  function keyOf(el) { var n = el.closest("[data-key]"); return n ? n.getAttribute("data-key") : null; }

  document.addEventListener("click", function (e) {
    var pk = e.target.closest("[data-pick]");
    if (pk) { var k = pk.getAttribute("data-pick"); if (inSphere(k)) sphereRemove(k); else sphereAdd(k); renderAll(); openPicker(); return; }   // v101: picker toggles sphere membership, no limit
    var rp = e.target.closest("[data-rank]");
    if (rp) { var rpid = rp.closest("[data-rankpop]").getAttribute("data-rankpop"); RANK_OPEN = null; setRank(rpid, +rp.getAttribute("data-rank")); return; }
    if (RANK_OPEN && !e.target.closest(".rankpop") && !e.target.closest("[data-act=\"rank\"]")) { RANK_OPEN = null; renderCols(); renderFive(); }
    if (FG_OPEN && !e.target.closest(".fgpop") && !e.target.closest("[data-act=\"fgpick\"]")) { FG_OPEN = null; renderCols(); }
    var seg = e.target.closest("[data-pri]");
    if (seg) {
      if(lifecyclePreview()){lifecycleCommand(lifecycleBase(seg),{kind:"edit_entry",item:keyOf(seg),fields:{pri:seg.getAttribute("data-pri")}});return;}
      patch(keyOf(seg), { pri: seg.getAttribute("data-pri") }); renderCols(); return;
    }
    var act = e.target.closest("[data-act]");
    if (!act) return;
    var a = act.getAttribute("data-act");

    if (a === "tpick") { openPicker(); return; }
    if (a === "coreopen") { var ck = coreId(); if (ck) openBuildSheet(ck); return; }
    if (a === "pickclose") { closePicker(); return; }
    if (a === "tdone") {
      var tk = act.closest("[data-tkey]").getAttribute("data-tkey");
      var wasAll = targetOrder.length && targetOrder.every(targetDone);
      patch(tk, { targetDone: !targetDone(tk) });
      renderPulse(); renderFive();
      var nowAll = targetOrder.length && targetOrder.every(targetDone);
      if (nowAll && !wasAll) celebrate();
      toastMaybeDone(); return;
    }
    if (a === "tdrop") { var tdk = act.closest("[data-tkey]").getAttribute("data-tkey"); sphereRemove(tdk); renderAll(); toast(labelFor(tdk).name + " taken out of the sphere"); return; }
    if (a === "goalpick") { openAppGoals(keyOf(act), act); return; }
    if (a === "notesexpand") {
      var nk = keyOf(act); if (!nk || !window.WFDetailUI) return;
      var lifeBase=lifecycleBase(act);if(lifecyclePreview() && lifeBase===null)return;
      WFDetailUI.openWriter({ title: "Edit notes", subtitle: labelFor(nk).name, value: getEntry(nk).notes || "", source: act,
        returnFocus: function () { return detailFocus(nk, '[data-act="notesexpand"]'); },
        save: function (value) {
          if(lifecyclePreview())return lifecycleCommand(lifeBase,{kind:"edit_entry",item:nk,fields:{notes:value}}).then(function(ok){if(!ok)throw Error("Notes draft not saved; retain your text.");});
          if (!patch(nk, { notes: value })) throw new Error("Notes were not saved. Keep this editor open and copy your draft before updating."); renderCols(); }
      }); return;
    }
    if (a === "goaltog" || a === "goalnew") {   // v143: goals on the app card
      var gk = keyOf(act); if (!gk || !itemById(gk)) return;
      var gid = act.getAttribute("data-goal");
      if (a === "goalnew") { var gnm = prompt("New goal \u2014 what is this app for? (e.g. Pass JLPT N2)", ""); if (!gnm || !gnm.trim()) return; gid = goalAdd(gnm); if (!gid) return; if (goalsOf(gk).some(function (g) { return g.id === gid; })) { renderAll(); refreshBuildSheet(); return; } }
      var gon = goalsOf(gk).every(function (g) { return g.id !== gid; }); goalSet(gk, gid, gon); renderAll(); refreshBuildSheet();
      var gg = goalById(gid); toast(labelFor(gk).name + (gon ? " now serves " : " no longer serves ") + (gg ? gg.name : "that goal")); return;
    }
    if (a === "pkgopen") { var pk = act.getAttribute("data-key"); if (pk && itemById(pk)) openBuildSheet(pk); return; }
    if (a === "sphmore") { SPH_MORE_OPEN = !SPH_MORE_OPEN; renderSphereMore(); return; }
    if (a === "pkglead") {
      var lg = goalById(act.getAttribute("data-goal")); if (!lg) return;
      var lm = goalSphere(lg.id); if (lm.length < 2) return;
      var cur = pkgLeadOf(lg, lm), o = sphOrder(); lm.sort(function (x, y) { var ix = o.indexOf(x), iy = o.indexOf(y); return (ix < 0 ? 1e6 : ix) - (iy < 0 ? 1e6 : iy); });
      meta.fgLead = Object.assign({}, meta.fgLead || {}); meta.fgLead[lg.id] = lm[(lm.indexOf(cur) + 1) % lm.length]; save(); cloudPushBoard(); renderSphereMore();
      toast(labelFor(meta.fgLead[lg.id]).name + " leads " + lg.name); return;
    }
    if (a === "sphrm") { var srk = keyOf(act); if (srk) { sphereRemove(srk); renderAll(); toast(labelFor(srk).name + " taken out of the sphere"); } return; }

    var key = keyOf(act);
    if (lifecyclePreview() && key && /^(off|on|sparch|spunarch|flagupd|del)$/.test(a)) {
      var base=lifecycleBase(act);if(base===null)return;
      if(a==="del"){
        var project=itemById(key);
        if(project&&confirm("Remove "+project.name+"? Its notes and checklist will be retained for restoration."))
          lifecycleCommand(base,{kind:"remove_project",item:key});
      }else{
        var fields=a==="off"||a==="on"?{active:a==="on"}:a==="flagupd"?{upd:!getEntry(key).upd}:{arch:a==="sparch"};
        lifecycleCommand(base,{kind:"edit_entry",item:key,fields:fields});
      }
      return;
    }
    if (previewSync && /^(subadd|subdel|subedit-start|whenedit|ctxedit|urgtoggle|tagcycle|latpark|latback|subup|subdown)$/.test(a) &&
        (act.disabled || previewBaseFor(key,act) === null)) { toast("Refresh or review the pending edit first."); return; }
    if (a === "subreminder") { var reminderRow=act.closest('[data-sid]'); if(key && reminderRow) openSubReminder(key,reminderRow.getAttribute('data-sid')); return; }
    if (a === "rank") { RANK_OPEN = RANK_OPEN === key ? null : key; renderCols(); renderFive(); return; }
    if (/^fg(pick|set|new|assign|stab|stog|sall|sung|focus|ren|arch|rest|del|add)$/.test(a) && !fgRequireEdit()) return;
    if (a === "fgpick") { FG_OPEN = FG_OPEN === key ? null : key; renderCols(); return; }
    if (a === "fgset") { FG_OPEN = null; fgAssign(key, act.getAttribute("data-fg")); return; }
    if (a === "fgnew") { FG_OPEN = null; var fgn = prompt("New group name"); if (fgn && fgn.trim()) { var ng = fgCreate(fgn.trim()); if (!ng) return; if (FGS.open) { FGS.gid = ng.id; renderCols(); paintFgsTabs(); paintFgsList(); } else if (key) fgAssign(key, ng.id); else renderAll(); } else renderCols(); return; }
    if (a === "fgassign") { openFgSheet(null); return; }
    if (a === "fgsclose") { closeFgSheet(); return; }
    if (a === "fgstab") { FGS.gid = act.getAttribute("data-fg"); paintFgsTabs(); paintFgsList(); return; }
    if (a === "fgstog") { fgsToggle(act.getAttribute("data-app")); return; }
    if (a === "fgsall") { fgsAddAll(); return; }
    if (a === "fgsung") { FGS.ung = !FGS.ung; paintFgsList(); return; }
    if (a === "fgarchtog") { FG_ARCH_OPEN = !FG_ARCH_OPEN; renderCols(); return; }
    if (/^fg(coll|focus|ren|arch|rest|del|add)$/.test(a)) {
      var fgg = fgById(act.getAttribute("data-fg")); if (!fgg) return;
      if (a === "fgadd") { openFgSheet(fgg.id); return; }
      if (a === "fgcoll") {   // v102: open an auto-collapsed group for this session, else toggle as before
        var sN0 = fgSphN(fgg.id);
        if (fgAuto(fgg.id, sN0)) FG_PEEK[fgg.id] = true;
        else if (FG_PEEK[fgg.id] && !FG_COLL[fgg.id] && sphereOn() && !sN0) delete FG_PEEK[fgg.id];
        else { FG_COLL[fgg.id] = !FG_COLL[fgg.id]; fgSaveLocal(); }
        renderCols(); return;
      }
      if (a === "fgfocus") { fgg.focus = !fgg.focus; fgPushGroup(fgg); renderCols(); return; }
      if (a === "fgren") { var rn = prompt("Rename group", fgg.name); if (rn && rn.trim()) { fgg.name = rn.trim(); fgPushGroup(fgg); renderCols(); } return; }
      if (a === "fgarch") { fgArchive(fgg, true); return; }
      if (a === "fgrest") { fgArchive(fgg, false); return; }
      if (a === "fgdel") { if (confirm("Delete the group \u201c" + fgg.name + "\u201d? Its apps stay, ungrouped.")) fgDelete(fgg); return; }
    }
    if (a === "open") { detailOpen[key] = !detailOpen[key]; OPENING = detailOpen[key] ? key : null; renderCols(); OPENING = null; return; }
    if (a === "off") {
      /* flagged or starred blocks go on a 24h hold: parked in the backlog, auto-return tomorrow */
      var eOff = getEntry(key), hold = !!eOff.upd || isTarget(key), rk = isTarget(key) ? targetOrder.indexOf(key) : -1;
      patch(key, hold ? { active: false, holdUntil: Date.now() + 864e5, holdStar: isTarget(key), holdRank: rk } : { active: false });
      removeTarget(key); detailOpen[key] = false; renderAll();
      if (hold) { var nxt = kindOf(key) === "app" && rk === 0 ? rankedApps()[0] : null; toast("On hold \u2014 back in 24 hours" + (rk >= 0 ? " at #" + (rk + 1) : "") + "." + (nxt ? " " + labelFor(nxt).name + " is Must now." : "")); }
      return;
    }
    if (a === "on") { var eOn = getEntry(key); patch(key, { active: true, holdUntil: null, holdStar: false, holdRank: null }); if (eOn.holdStar) addTargetAt(key, eOn.holdRank); renderAll(); return; }
    if (a === "linkopen") {
      var itO = itemById(key), rowO = e.target.closest(".lrow"), lO = itO && rowO && (itO.links || [])[+rowO.getAttribute("data-lix")];
      if (lO) openLocalPath(lO.url);
      return;
    }
    if (a === "linkall") { lkOpenAll(itemById(key)); return; }
    if (a === "lktype") { lkToggleType(act.getAttribute("data-lkt")); return; }
    if (a === "linkdel") {
      var itL = itemById(key), row = e.target.closest(".lrow");
      if (itL && row) { var ix = +row.getAttribute("data-lix"); itL.links = (itL.links || []).filter(function (_, i2) { return i2 !== ix; }); saveInv(); renderCols(); renderHome(); }
      return;
    }
    if (a === "linkedit") { startLinkEdit(act.closest(".lrow"), key); return; }
    if (a === "linkadd") { addLinkFrom(act, key); return; }
    if (a === "spopen") { openLifeSheet(act.getAttribute("data-spid") || key); return; }
    if (a === "meditopen") { openLifeSheet("@med"); return; }
    if (a === "latstrip") { LAT_OPEN[key] = !LAT_OPEN[key]; renderCols(); return; }
    if (a === "latpark" || a === "latback" || a === "latdone") {
      var lli = act.closest("[data-sid]"); if (!lli) return;
      var lsid = lli.getAttribute("data-sid");
      if (a === "latdone") { completeChecklistTask(key, lsid, act); return; }
      if (act.disabled) return;
      setTaskParked(key, lsid, a === "latpark", act);
      return;
    }
    if (a === "medadd") {
      var ta = $("medNew"); if (!ta) return;
      var mt = ta.value.trim(); if (!mt) { ta.focus(); return; }
      var oth = $("medMoodOther"), mo = MED_MOOD || (oth ? oth.value.trim() : "");
      var rvel = $("medRv");
      meditArr().push({ id: uid(), ts: Date.now(), t: mt, mood: mo, rv: rvel && rvel.value ? rvel.value : "", g: (rvel && rvel.value) ? "later" : "recent" });
      MED_MOOD = ""; MED_RV = "";
      meditSave(); paintLifeSheet(); renderSpecial();
      toast("Noted.");
      return;
    }
    if (a === "meddel" || a === "medmove") {
      var mrow = act.closest("[data-medid]"); if (!mrow) return;
      var mid = mrow.getAttribute("data-medid");
      if (a === "meddel") { meta.medit = meditArr().filter(function (n) { return n.id !== mid; }); }
      else { var mg = act.getAttribute("data-medg"); meditArr().forEach(function (n) { if (n.id === mid) { n.g = mg; n.u = Date.now(); } }); }
      meditSave(); paintLifeSheet(); renderSpecial();
      return;
    }
    if (a === "sparchopen") { openLifeSheet("@arch"); return; }
    if (a === "lsclose") { closeLifeSheet(); return; }
    if (a === "spgrip") return;
    if (a === "sparch") { patch(key, { arch: true }); if (SP_OPEN === key) closeLifeSheet(); toast("Archived \u2014 it\u2019s in the Archive tile, still in the cloud."); renderAll(); return; }
    if (a === "spunarch") { patch(key, { arch: false }); renderAll(); return; }
    if (a === "flagupd") { var wasUpd = !!getEntry(key).upd; patch(key, { upd: !wasUpd }); toast(wasUpd ? "Update flag cleared." : "Flagged \u2014 pending update for Claude."); renderAll(); return; }
    if (a === "star") {   // v101: the ◎ button — in / out of the sphere
      if (isCore(key)) { toast(labelFor(key).name + " is the core of the sphere \u2014 always in it"); return; }
      var snm = labelFor(key).name;
      if (inSphere(key)) { sphereRemove(key); renderAll(); toast(snm + " back to faint"); }
      else { sphereAdd(key); renderAll(); var six = targetOrder.indexOf(key); toast(snm + (six >= 0 ? " \u2192 target #" + (six + 1) : " pulled into the sphere")); }
      return;
    }
    if (a === "del") {
      var it = itemById(key); if (!it) return;
      if (confirm("Delete \u201c" + it.name + "\u201d permanently? This removes it and its notes/subtasks from every device.")) deleteItem(key);
      return;
    }
    if (a === "subtoggle") {
      var row = act.closest("[data-sid]");
      if (row) completeChecklistTask(key, row.getAttribute("data-sid"), act);
      return;
    }
    if (a === "subdel") {
      var sid2 = e.target.closest("[data-sid]").getAttribute("data-sid");
      if (previewSync) { previewEdit(key,previewBaseFor(key,act),sid2,{kind:"remove"}); return; }
      var subs_norm = normSubs(subs(key));   // backfill ids
      patch(key, { subtasks: subs_norm.map(function (x) { return x.id === sid2 ? Object.assign({}, x, { del: true, u: Date.now() }) : x; }) }); renderCols(); renderPulse(); renderFive(); return;
    }
    if (a === "subup" || a === "subdown") {
      if (!previewSync) return;
      var moveRow=act.closest("[data-sid]"), moveIds=activeSubs(subs(key)).map(function(x){return x.id;});
      var pos=moveIds.indexOf(moveRow.getAttribute("data-sid")), to=pos+(a==="subup"?-1:1);
      if (pos>=0 && to>=0 && to<moveIds.length) {
        var moved=moveIds[pos]; moveIds[pos]=moveIds[to]; moveIds[to]=moved;
        previewMove(key,previewBaseFor(key,act),moveIds);
      }
      return;
    }
    if (a === "revisionrun") {
      if(!previewSync||!previewSync.runControls||act.disabled)return;
      var c=previewSync.runControls(key),kind=act.getAttribute("data-run-kind"),base=previewBaseFor(key,act);
      if(!c||base===null)return;
      if(kind==="repeat")previewEdit(key,base,null,{kind:kind,value:!c.repeat});
      else if(kind==="weeklySchedule")previewEdit(key,base,null,{kind:kind,value:!c.weekly});
      else if(kind==="nextRun")previewEdit(key,base,null,{kind:kind});
      return;
    }
    if (a === "subchild") {
      if(!previewSync||!previewSync.advancedEnabled||!window.WFDetailUI||act.disabled)return;
      var parentRow=act.closest("[data-sid]"),parent=parentRow&&parentRow.getAttribute("data-sid"),base=previewBaseFor(key,act);
      if(!parent||base===null)return;
      WFDetailUI.openWriter({title:"Add child task",subtitle:labelFor(key).name,value:"",source:act,
        placeholder:"Describe the child task…",
        returnFocus:function(){return detailFocus(key,'[data-sid="'+cssEsc(parent)+'"] [data-act="subchild"]');},
        save:function(value){
          if(!value.trim())throw Error("Enter a child task title.");
          return previewEdit(key,base,crypto.randomUUID(),{kind:"addChild",title:value.trim(),parentId:parent}).then(function(ok){
            if(!ok)throw Error("This child draft was not saved. Refresh and review the checklist.");
          });
        }});
      return;
    }
    if (a === "subedit-start") { startSubEdit(act, key); return; }
    if (a === "whenedit" || a === "ctxedit") { var wli = act.closest("[data-sid]"); if (wli) openTaskSheet(key, wli.getAttribute("data-sid"),act); return; }
    if (a === "urgtoggle") {
      var uli = act.closest("[data-sid]");
      if (uli) {
        var usid = uli.getAttribute("data-sid");
        if (previewSync) { var ut=subs(key).find(function(x){return x.id===usid;}); if(ut) previewEdit(key,previewBaseFor(key,act),usid,{kind:"edit",fields:{urg:!ut.urg}}); return; }
        patch(key, { subtasks: normSubs(subs(key)).map(function (x) { return x.id === usid ? Object.assign({}, x, { urg: !x.urg, u: Date.now() }) : x; }) });
        renderCols(); renderHome();
      }
      return;
    }
    if (a === "tagcycle") {
      var tli = act.closest("[data-sid]");
      if (tli) {
        var tsid = tli.getAttribute("data-sid"), tord = [""].concat(TAG_KEYS);
        if (previewSync) { var tt=subs(key).find(function(x){return x.id===tsid;}); if(tt) previewEdit(key,previewBaseFor(key,act),tsid,{kind:"edit",fields:{tag:tord[(tord.indexOf(tt.tag || "")+1)%tord.length] || null}}); return; }
        patch(key, { subtasks: normSubs(subs(key)).map(function (x) { if (x.id !== tsid) return x; var ci = tord.indexOf(x.tag || ""); return Object.assign({}, x, { tag: tord[(ci + 1) % tord.length] || null, u: Date.now() }); }) });
        renderCols(); renderHome();
      }
      return;
    }
    if (a === "spreveal") { spReveal[key] = !spReveal[key]; renderCols(); return; }
    if (a === "subadd") { addSub(act, key); return; }
  });

  /* ---- quick links: 24h holds + structured add ---- */
  function fmtHold(ms) { var h = Math.ceil(ms / 36e5); return h >= 2 ? "back in " + h + "h" : "back in " + Math.max(1, Math.ceil(ms / 6e4)) + "m"; }
  function addLinkFrom(btn, key) {
    var blk = btn.closest(".links-block"); if (!blk) return;
    var lab = blk.querySelector(".lr-name"), url = blk.querySelector(".lr-url");
    var u = (url.value || "").trim(); if (!u) { url.focus(); return; }
    if (!isLocalPath(u) && !/^https?:\/\//i.test(u)) u = "https://" + u;
    var it = itemById(key); if (!it) return;
    var host = isLocalPath(u) ? "Local folder" : u.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0];
    it.links = (Array.isArray(it.links) ? it.links : []).concat([{ label: (lab.value || "").trim() || (isLocalPath(u) ? u : host), url: u }]);
    saveInv(); renderCols(); renderHome(); toast("Link added.");
  }
  /* click a link's label / host / pencil to edit it in place.
     Enter or Save commits; Escape or x cancels without saving. */
  function startLinkEdit(row, key) {
    if (!row || row.classList.contains("editing")) return;
    var it = itemById(key); if (!it) return;
    var ix = +row.getAttribute("data-lix");
    var l = (Array.isArray(it.links) ? it.links : [])[ix]; if (!l) return;
    row.classList.add("editing");
    row.innerHTML =
      '<input class="lr-ename" placeholder="Label" value="' + esc(l.label || "") + '">' +
      '<input class="lr-eurl" placeholder="https://\u2026" inputmode="url" value="' + esc(l.url || "") + '">' +
      '<button class="lr-esave" type="button">Save</button>' +
      '<button class="lr-ecancel" type="button" title="Cancel">\u00d7</button>';
    var nameEl = row.querySelector(".lr-ename"), urlEl = row.querySelector(".lr-eurl");
    var settled = false;
    function cancel() { if (settled) return; settled = true; renderCols(); }
    function save() {
      if (settled) return;
      var u = (urlEl.value || "").trim();
      if (!u) { urlEl.focus(); return; }
      if (!isLocalPath(u) && !/^https?:\/\//i.test(u)) u = "https://" + u;
      var host = isLocalPath(u) ? "Local folder" : u.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0];
      var cur = itemById(key);
      if (!cur || !Array.isArray(cur.links) || !cur.links[ix]) { cancel(); return; }
      settled = true;
      cur.links[ix] = { label: (nameEl.value || "").trim() || (isLocalPath(u) ? u : host), url: u };
      saveInv(); renderCols(); renderHome(); toast("Link updated.");
    }
    row.querySelector(".lr-esave").addEventListener("click", save);
    row.querySelector(".lr-ecancel").addEventListener("click", cancel);
    row.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); save(); }
      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    });
    nameEl.focus(); nameEl.select();
  }

  function releaseHolds() {
    var now = Date.now(), freed = 0;
    Object.keys(entries).forEach(function (k) {
      var en = entries[k];
      if (!en || en.active || !en.holdUntil || en.holdUntil > now) return;
      var wasStar = !!en.holdStar, hr = en.holdRank;
      patch(k, { active: true, holdUntil: null, holdStar: false, holdRank: null });
      if (wasStar && !fgArchived(k)) addTargetAt(k, hr);   // v90: never let an archived-group app bump a Can out of The Five
      freed++;
    });
    if (freed) { renderAll(); toast(freed === 1 ? "Hold expired \u2014 back in This Week at its old rank." : freed + " holds expired \u2014 back in This Week at their old ranks."); }
  }
  document.addEventListener("change", function (e) {
    if (!(e.target.getAttribute && e.target.getAttribute("data-act") === "gen")) return;
    var it = itemById(keyOf(e.target)); if (!it) return;
    it.gen = e.target.value || ""; saveInv(); renderCols();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.classList && (e.target.classList.contains("lr-url") || e.target.classList.contains("lr-name"))) {
      e.preventDefault();
      var blk = e.target.closest(".links-block"), btn = blk && blk.querySelector(".lr-addbtn");
      if (btn) addLinkFrom(btn, keyOf(e.target));
      return;
    }
    var a = e.target.getAttribute && e.target.getAttribute("data-act");
    if (a === "subnew" && e.key === "Enter" && !e.isComposing && (e.target.tagName !== "TEXTAREA" || e.ctrlKey || e.metaKey)) { e.preventDefault(); addSub(e.target, keyOf(e.target)); }
    if (e.target.id === "addName" && e.key === "Enter") { e.preventDefault(); commitAdd(); }
    if (e.key === "Escape") { if (BS_ID && $("buildSheet").classList.contains("over-sd")) return; closePicker(); closeAdd(); }   // v147: Esc on a card opened from the draft closes only the card
  });

  function addSub(fromEl, key) {
    var box = fromEl.closest(".sub-add").querySelector(".sub-new");
    var v = (box.value || "").trim(); if (!v) return;
    if (previewSync) {
      var base=previewBaseFor(key,fromEl);
      if (base===null) { toast("Refresh or review the pending edit first."); return; }
      box.blur();
      previewEdit(key,base,crypto.randomUUID(),{kind:"add",title:v}).then(function(ok){
        var next=detailFocus(key,".sub-new");
        if (ok) {box.value="";if(next)next.value="";}
        else if(next && Array.isArray(getEntry(key).subtasks)) {next.value=v;next.focus();}
      });
      return;
    }
    if (!patch(key, { subtasks: subs(key).concat([{ id: uid(), t: v, done: false, u: Date.now() }]) })) return;
    box.value = ""; box.blur();
    renderCols(); renderPulse(); renderFive();
    var node = detailFocus(key, ".sub-new"); if (node) node.focus();
  }
  function cssEsc(s) { return s.replace(/(["\\])/g, "\\$1"); }

  /* v156: a long checklist comment gets a full-width editor with explicit Save/Cancel. */
  function startSubEdit(span, key) {
    var li = span.closest("[data-sid]"); if (!li || !window.WFDetailUI) return;
    var sid = li.getAttribute("data-sid"), cur = "", base=previewBaseFor(key,span);
    if (previewSync && base===null) return;
    normSubs(subs(key)).forEach(function (x) { if (x.id === sid) cur = x.t || ""; });
    WFDetailUI.openWriter({ title: "Edit checklist item", subtitle: labelFor(key).name, value: cur, source: span,
      placeholder: "Describe the task or improvement…",
      returnFocus: function () { return detailFocus(key, '[data-sid="' + cssEsc(sid) + '"] [data-act="subedit-start"]'); },
      save: function (value) {
        if (value !== cur) {
          var blank = !value.trim();
          if (previewSync) return previewEdit(key,base,sid,blank ? {kind:"remove"} : {kind:"edit",fields:{t:value}}).then(function(ok){
            if (!ok) throw new Error("This draft was not saved. Copy or cancel it, then refresh the checklist.");
          });
          if (!patch(key, { subtasks: normSubs(subs(key)).map(function (x) {
            return x.id === sid ? Object.assign({}, x, blank ? { del: true, u: Date.now() } : { t: value, u: Date.now() }) : x;
          }) })) throw new Error("This edit was not saved. Keep your draft before updating or repairing the checklist.");
        }
        renderCols(); renderPulse(); renderFive();
      }
    });
  }
  function sizeNotes(input) {
    if (!input || !input.offsetParent) return;
    input.style.height = "auto"; input.style.height = Math.min(360, Math.max(150, input.scrollHeight + 2)) + "px";
  }
  document.addEventListener("focusin", function (e) { if (e.target.matches && e.target.matches("textarea.notes")) sizeNotes(e.target); });

  /* live text inputs */
  document.addEventListener("input", function (e) {
    var a = e.target.getAttribute && e.target.getAttribute("data-act"); if (!a) return;
    var key = keyOf(e.target);
    if (lifecyclePreview() && /^(obj|notes|rename|group|links)$/.test(a)) { if(a==="notes")sizeNotes(e.target);return; }
    if (a === "obj") patch(key, { objective: e.target.value });
    else if (a === "notes") { patch(key, { notes: e.target.value }); sizeNotes(e.target); }
    else if (a === "rename") renameItem(key, e.target.value);
    else if (a === "links") { var itk = itemById(key); if (itk) { itk.links = parseLinksText(e.target.value); saveInv(); renderHome(); } }
    else if (a === "week") setSelectedWeek(e.target.value);
    else if (a === "eowDone" || a === "eowCarry" || a === "eowNotes") editWeekDraft();
  });
  // Commit the actual card fields against their displayed board revision.
  document.addEventListener("change", function(e){
    if(!lifecyclePreview())return;
    var el=e.target,a=el.getAttribute&&el.getAttribute("data-act");
    var field={obj:"objective",notes:"notes",rename:"name",group:"group"}[a];
    if(!field)return;
    var key=keyOf(el),base=lifecycleBase(el),value=el.value;
    if(a==="rename"||a==="group")value=value.trim();
    var fields={};fields[field]=value;
    el.blur();
    lifecycleCommand(base,{kind:a==="rename"||a==="group"?"edit_project":"edit_entry",item:key,fields:fields}).then(function(ok){
      if(!ok){var next=detailFocus(key,'[data-act="'+a+'"]');if(next&&!next.disabled)next.value=value;}
    });
  });
  /* group changes apply on commit (change), not each keystroke, to avoid re-render churn */
  document.addEventListener("change", function (e) {
    if(lifecyclePreview())return;
    if (e.target.getAttribute && e.target.getAttribute("data-act") === "group") { var key = keyOf(e.target); if (key) { detailOpen[key] = true; regroupItem(key, e.target.value); } }
  });

  /* ---- disclosure ---- */
  function wireDisclosure(headId, wrapId) { var h = $(headId); if (h) h.addEventListener("click", function () { $(wrapId).classList.toggle("open"); }); }

  document.addEventListener("click", function (e) { if (e.target.closest("#wishAdd")) wishAddFromInput(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && e.target && e.target.id === "wishInp") { e.preventDefault(); wishAddFromInput(); } });
  document.addEventListener("click", function (e) { if (e.target.id === "buildSheet") closeBuildSheet(); if (e.target.id === "wishSheet") closeWishSheet(); if (e.target.id === "fgSheet") closeFgSheet(); if (e.target.id === "lifeSheet") closeLifeSheet(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && SP_OPEN) closeLifeSheet(); });
  document.addEventListener("change",function(e){
    var el=e.target.closest&&e.target.closest("[data-advanced-parent]");
    if(!el||el.disabled||!previewSync||!previewSync.advancedEnabled)return;
    var key=keyOf(el),base=previewBaseFor(key,el),sub=el.getAttribute("data-advanced-parent"),parent=el.value||null;
    el.blur();previewEdit(key,base,sub,{kind:"reparent",parentId:parent});
  });
  document.addEventListener("change", function (e) {
    var rvi = e.target.closest ? e.target.closest("[data-latrv]") : null; if (!rvi || rvi.disabled) return;
    var li = rvi.closest("[data-sid]"), card = rvi.closest("[data-key]");
    if (!li || !card) return;
    var k2 = card.getAttribute("data-key"), s2 = li.getAttribute("data-sid"), v2 = rvi.value || "";
    if (previewSync) { var base=previewBaseFor(k2,rvi); rvi.blur(); previewEdit(k2,base,s2,{kind:"edit",fields:{rv:v2}}); return; }
    patch(k2, { subtasks: normSubs(subs(k2)).map(function (x) { return x.id === s2 ? Object.assign({}, x, { rv: v2, u: Date.now() }) : x; }) });
    renderAll();
    toast(v2 ? "Revisit " + hFmt(v2) + "." : "Revisit date cleared.");
  });
  document.addEventListener("click", function (e) {
    var mb = e.target.closest("[data-medmood]"); if (!mb) return;
    var mv = mb.getAttribute("data-medmood");
    var ta = $("medNew"), keep = ta ? ta.value : "", rvel = $("medRv");
    MED_MOOD = MED_MOOD === mv ? "" : mv; MED_RV = rvel ? rvel.value : "";
    paintLifeSheet();
    var ta2 = $("medNew"); if (ta2) { ta2.value = keep; ta2.focus(); }
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && WS_SHOP) closeWishSheet(); if (e.key === "Enter" && e.target && e.target.id === "wsMoveNew") { e.preventDefault(); var g = e.target.parentNode.querySelector("[data-hact=wmovenew]"); if (g) g.click(); } if (e.key === "Enter" && e.target && e.target.id === "wsInp") { e.preventDefault(); var b = e.target.parentNode.querySelector("[data-hact=wsadd]"); if (b) b.click(); } });
  document.addEventListener("dragstart", function (e) { var c = e.target.closest && e.target.closest("[data-wid]"); if (!c) return; var id=c.getAttribute("data-wid"); P_DRAG=pAssignment(id); if (!P_DRAG) { e.preventDefault(); return; } e.dataTransfer.setData("text/plain",id); WISH_SEL=null; P_SELECT=null; document.body.classList.add("wdrag"); });
  document.addEventListener("dragend", function () { P_DRAG=null; document.body.classList.remove("wdrag"); });
  document.addEventListener("dragover", function (e) { var t = e.target.closest && e.target.closest("[data-wshop],#wishTray"); if (!t) return; e.preventDefault(); t.classList.add("drop"); });
  document.addEventListener("dragleave", function (e) { var t = e.target.closest && e.target.closest("[data-wshop],#wishTray"); if (t) t.classList.remove("drop"); });
  document.addEventListener("drop", function (e) { var t = e.target.closest && e.target.closest("[data-wshop],#wishTray"); if (!t) return; e.preventDefault(); t.classList.remove("drop"); document.body.classList.remove("wdrag"); var id = e.dataTransfer.getData("text/plain"); var intent=P_DRAG; P_DRAG=null; if (id) wAssign(id, t.id === "wishTray" ? "" : t.getAttribute("data-wshop"),intent); });
  window.addEventListener("resize", function () { if (WISH_VIEW === "flow") wPlaceWalker(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && BS_ID) closeBuildSheet(); if (e.key === "Escape" && FGS.open) closeFgSheet(); if ((e.key === "Enter" || e.key === " ") && e.target && e.target.classList && e.target.classList.contains("bhero")) { e.preventDefault(); openBuildSheet(e.target.getAttribute("data-hkey")); } });

  /* ---- toast ---- */
  var toastT;
  function toast(msg) { var el = $("toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove("show"); }, 2200); }
  function toastMaybeDone() { if (targetOrder.length && targetOrder.every(targetDone)) toast("\uD83C\uDF89 All five targets cleared this week."); }

  /* ============================================================
     CLOUD SYNC — Supabase Auth + RLS, outbox two-way sync.
     Inventory is one row per board (apps + study jsonb columns).
     Per-item curation is one row per item_key. Board-level state
     (The Five + week/EOW notes) rides on a synthetic "__board" row.
     ============================================================ */
  function cloudConfigured() { return ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true) || !(typeof previewSync !== "undefined" && previewSync && previewSync.lifecycleEnabled)) && !!(cloud && cloud.url && cloud.key && cloud.board); }
  function signedIn() { return !!(session && session.user); }
  function syncReady() { return (!(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true) || legacyNetworkReady()) && !!(sb && cloudConfigured() && signedIn()); }
  function looksSecret(k) { return /^sb_secret_/i.test(k) || /service_role/i.test(k); }
  function saveCloud() {}    // connection is baked into config.js — nothing to persist
  /* v104 (R2): the outbox survives reloads. Stored per user + board BEFORE sending; an entry is removed only after the server
     confirms it. Whole-document blobs (inventory, Timeline, Inbox) are NOT stored — replaying a stale copy days later could
     overwrite newer edits from another device. The __board row IS stored: it carries the keys it changed (dk) and is merged per key. */
  var OB_ERR = null, OB_SKIP = { inv: 1 };
  function obUid() {
    if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true&&legacyBoardRoute())return legacyRoute.ctx.owner;
    if (session && session.user) return session.user.id; try { return localStorage.getItem("wf2_last_uid"); } catch (e) { return null; }
  }
  function obKey() { var u = obUid(); return u && cloud && cloud.board ? "wf_outbox:" + u + ":" + cloud.board : null; }
  function obKeep(q) { return !OB_SKIP[q] && q !== "entry:" + TL_ITEM && q !== "entry:" + IB_ITEM; }
  function saveOutbox() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return false;
    var k = obKey(); if (!k) return false;
    var keep = {}; Object.keys(outbox).forEach(function (q) { if (obKeep(q)) keep[q] = outbox[q]; });
    try {
      // Do not replace unreadable recovery evidence with an empty or partial
      // in-memory queue after loadOutbox refused it.
      var raw=localStorage.getItem(k), stored=JSON.parse(raw===null ? "{}" : raw);
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) throw new Error("Invalid stored queue");
      if (Object.keys(keep).length) localStorage.setItem(k, JSON.stringify(keep)); else localStorage.removeItem(k);
      return true;
    }
    catch (e) { OB_ERR = "this device couldn’t store unsent changes (" + ((e && e.name) || "storage") + ")"; return false; }
  }
  function loadOutbox() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return;
    var k = obKey(); if (!k) return;
    try {
      var raw = localStorage.getItem(k), s = JSON.parse(raw===null ? "{}" : raw), n = 0;
      if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("Invalid stored queue");
      Object.keys(s).forEach(function (q) { if (!(q in outbox) && obKeep(q)) { outbox[q] = s[q]; n++; } });   // anything queued in memory this session is newer
      if (n) console.info("[wf] v104: restored " + n + " unsent change" + (n > 1 ? "s" : "") + " from this device");
    } catch (e) { OB_ERR = "This device's stored queue could not be read; kept for recovery."; return; }
    saveOutbox();
  }

  /* v105: this device keeps a copy of the last board it pulled (per user + board, "wf_cache:<user>:<board>") so the app
     opens offline with real content instead of an empty board. The Vault is NOT in it: its records only ever live in the
     cloud and, while unsent, in the outbox. Unsent whole-document edits (app list, Timeline, Inbox, board keys edited
     before the first pull) are kept in HELD ("wf_held:<user>:<board>") next to the cloud copy they were made on (base),
     and merged three-way on top of the next pull — so a reload, offline or not, loses nothing. */
  var HELD = {}, CONF = { inv: null, tl: null, ib: null, meta: null, t: null }, localLoaded = false;
  function lsKey(p) { var u = obUid(); return u && cloud && cloud.board ? p + ":" + u + ":" + cloud.board : null; }
  function cacheKey() { return lsKey("wf_cache"); }
  function heldKey() { return lsKey("wf_held"); }
  function heldSet(slot, v, baseV, sub) {   // the first write keeps the base it was made on; later writes only move the value
    var h = sub ? (HELD[slot] = HELD[slot] || {}) : HELD, k = sub || slot;
    if (!h[k]) h[k] = { v: deep(v), base: baseV == null ? null : deep(baseV) }; else h[k].v = deep(v);
    saveHeld();
  }
  function heldClear(slot, sub) { if (sub) { if (HELD[slot]) delete HELD[slot][sub]; } else delete HELD[slot]; saveHeld(); }
  function heldCount() { var n = 0; ["inv", "tl", "ib"].forEach(function (x) { if (HELD[x]) n++; }); return n + Object.keys(HELD.dk || {}).length; }
  function heldPending() {   // held edits not also represented by a queued upload
    var n = 0; if (HELD.inv && !outbox.inv) n++; if (HELD.tl && !outbox["entry:" + TL_ITEM]) n++; if (HELD.ib && !outbox["entry:" + IB_ITEM]) n++;
    return n + Object.keys(HELD.dk || {}).length;
  }
  function saveHeld() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return;
    var k = heldKey(); if (!k) return;
    try { if (heldCount()) localStorage.setItem(k, JSON.stringify(HELD)); else localStorage.removeItem(k); }
    catch (e) { OB_ERR = "this device couldn’t store unsent changes (" + ((e && e.name) || "storage") + ")"; }
  }
  /* v221: three-way merge of anything stored in a whole document (board keys, app list, Timeline, Inbox).
     base = the cloud copy this device's edit was made on. Only one side changed → that side. Both changed → lists merge
     per item and objects per field; the same field changed on both sides takes this device's (the latest save). */
  function mergeSame(a, b) { return TaskData.canonical(a) === TaskData.canonical(b); }
  function mergeObj(x) { return !!x && typeof x === "object" && !Array.isArray(x); }
  function merge3Value(base, local, remote) {
    if (mergeSame(local, base) || mergeSame(local, remote)) return remote;
    if (mergeSame(remote, base)) return local;
    if (Array.isArray(local) && Array.isArray(remote)) return merge3(base, local, remote);
    if (!mergeObj(local) || !mergeObj(remote)) return local;
    var B = mergeObj(base) ? base : {}, out = {};
    Object.keys(Object.assign({}, remote, local)).forEach(function (k) { var v = merge3Value(B[k], local[k], remote[k]); if (v !== undefined) out[k] = v; });
    return out;
  }
  function mergeKey(x) { return mergeObj(x) && x.id != null ? "i:" + x.id : "j:" + TaskData.canonical(x); }
  function merge3(base, local, remote) {
    if (!Array.isArray(local)) return remote;
    base = Array.isArray(base) ? base : []; remote = Array.isArray(remote) ? remote : [];
    function index(list) { var m = new Map(); list.forEach(function (x) { var k = mergeKey(x); if (!m.has(k)) m.set(k, x); }); return m; }
    var B = index(base), L = index(local), R = index(remote), keep = new Map();
    R.forEach(function (x, k) { if (L.has(k)) keep.set(k, merge3Value(B.get(k), L.get(k), x)); else if (!B.has(k)) keep.set(k, x); });   // in the base but not here = deleted on this device
    L.forEach(function (x, k) { if (!R.has(k) && (!B.has(k) || !mergeSame(x, B.get(k)))) keep.set(k, x); });   // deleted in the cloud, unless this device has just added or edited it
    // The side that reordered the shared items sets the order; the other side's new items follow their neighbour.
    function shared(m) { return Array.from(m.keys()).filter(function (k) { return B.has(k) && L.has(k) && R.has(k); }).join("\n"); }
    var mine = shared(L) !== shared(B), order = Array.from((mine ? L : R).keys()).filter(function (k) { return keep.has(k); }), prev = null;
    (mine ? R : L).forEach(function (x, k) {
      if (!keep.has(k)) return;
      if (order.indexOf(k) < 0) order.splice(prev === null ? (mine ? 0 : order.length) : order.indexOf(prev) + 1, 0, k);
      prev = k;
    });
    return order.map(function (k) { return keep.get(k); });
  }
  function mergeTargets(base, local, remote) {   // the Five stays five: this device's picks keep their slots
    var out = merge3Value(base || [], local, remote), isApp = function (k) { return kindOf(k) === "app"; };
    for (var i = out.length - 1; i >= 0 && out.filter(isApp).length > 5; i--) if (isApp(out[i]) && local.indexOf(out[i]) < 0) { out = out.slice(); out.splice(i, 1); }
    return out;
  }
  function cacheOut() {
    var m = Object.assign({}, CONF.meta || SNAP.meta || {}); delete m.cvault; m.cchats = deep(meta.cchats || []);
    var sig = {}, tr = {}, en = {};
    Object.keys(REC_SIG).forEach(function (k) { if (k.indexOf("__c:") === 0) sig[k] = REC_SIG[k]; });
    Object.keys(TRASH).forEach(function (k) { if (k.indexOf("__c:") === 0) tr[k] = TRASH[k]; });
    Object.keys(entries).forEach(function (k) { if (!recKey(k)) en[k] = entries[k]; });
    if (CONF.tl) en[TL_ITEM] = CONF.tl; if (CONF.ib) en[IB_ITEM] = CONF.ib;
    var inv = CONF.inv || { apps: state.apps, study: state.study, office: state.office || [] };
    return { v: 1, at: Date.now(), build: APP_BUILD, inv: inv, invTs: invTs, entries: en, meta: m, t: CONF.t || SNAP.t || targetOrder, sig: sig, trash: tr };
  }
  var cacheT = null;
  function saveCache() { clearTimeout(cacheT); cacheT = setTimeout(saveCacheNow, 800); }   // debounced: flushOutbox runs per keystroke
  function saveCacheNow() {
    clearTimeout(cacheT); cacheT = null;
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return;
    var k = cacheKey(); if (!k || !boardPulled || !invPulled) return;
    try { localStorage.setItem(k, JSON.stringify(cacheOut())); } catch (e) { console.warn("[wf] v105: couldn’t store this device’s copy of the board (" + ((e && e.name) || "storage") + ")"); }
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden" && cacheT) saveCacheNow(); });
  window.addEventListener("pagehide", function () { if (cacheT) saveCacheNow(); });
  /* v105: offline with an EXPIRED token the library answers "no session" (it can't refresh), which used to mean the sign-in
     screen. If this device holds a stored session for a known user, the app opens on its local copy instead and the real
     session comes back with the first refresh once online. */
  function storedUid() { try { var j = JSON.parse(localStorage.getItem("wf2_sb_auth") || "null"); return j && j.user && j.refresh_token ? j.user.id : null; } catch (e) { return null; } }
  function offlineKnown() { return !signedIn() && !navigator.onLine && !!storedUid(); }
  var synced0 = false, offlineOpened = false;
  function offlineLocalOpen() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)return; // No legacy cache can authorize an enrollment.
    if (offlineOpened || localLoaded) return; offlineOpened = true;
    var u = storedUid(); if (!u) return;
    lastUid = u; try { localStorage.setItem("wf2_last_uid", u); } catch (e) {}
    loadOutbox(); localLoaded = true;
    if (loadLocal()) { ENTER = true; refreshGroupLists(); renderAll(); try { renderChats(); } catch (e) {} }
    updateCloudStatus(); console.info("[wf] v105: offline open with an expired session — showing this device’s copy; sync resumes when the token refreshes online");
  }
  function loadLocal() {   // on open, before any pull: the last pulled copy + this device's unsent edits on top
    var groupLocal = fgLoadLocal(); // scoped outbox is loaded before the group cache and the first render
    weekLoadSync();
    var confirmedTasks = {};
    try { confirmedTasks = taskRestoreConfirmed(); }
    catch (e) { OB_ERR = "Confirmed tasks could not be read; local recovery data kept."; }
    var confirmedBoard=null;
    try { confirmedBoard=boardRestoreConfirmed(); }
    catch(e) { OB_ERR="Board confirmation could not be read; local recovery data kept."; }
    var k = cacheKey(), hk = heldKey(); if (!k) return groupLocal;
    var c = null, h = null;
    try { c = JSON.parse(localStorage.getItem(k) || "null"); } catch (e) {}
    try { h = JSON.parse(localStorage.getItem(hk) || "null"); } catch (e) {}
    HELD = (h && typeof h === "object") ? h : {};
    if (!c || c.v !== 1) {
      if (confirmedBoard || outbox["entry:"+BOARD_ITEM] || heldCount() || weekConfirmed.size || Object.keys(confirmedTasks).length || akPurchaseRepliesAvailable() || Object.keys(outbox).some(function (key) { return key.startsWith("entry:" + WEEK_PREFIX); })) {
        boardOverlayConfirmed(confirmedBoard); taskOverlayConfirmed(entries,confirmedTasks); overlayRecentWeeks(entries); applyHeld(); applyOutboxLocal(); akRestorePurchaseReplies(); return true;
      }
      return groupLocal;
    }
    var ce = c.entries || {};
    CONF.inv = deep(c.inv); CONF.tl = ce[TL_ITEM] ? deep(ce[TL_ITEM]) : null; CONF.ib = ce[IB_ITEM] ? deep(ce[IB_ITEM]) : null; CONF.meta = deep(c.meta || {}); CONF.t = deep(Array.isArray(c.t) ? c.t : []);
    state.apps = (c.inv && c.inv.apps) || []; state.study = (c.inv && c.inv.study) || []; state.office = (c.inv && c.inv.office) || []; rebuildIndex(); invTs = c.invTs || "";
    entries = ce; meta = c.meta || {}; delete meta.cvault; targetOrder = deep(CONF.t);
    SNAP.meta = deep(meta); SNAP.t = deep(targetOrder); SNAP.tl = CONF.tl ? deep(CONF.tl) : null; SNAP.ib = CONF.ib ? deep(CONF.ib) : null; SNAP.inv = { apps: state.apps.length, study: state.study.length };
    REC_SIG = Object.assign({}, c.sig || {}); TRASH = Object.assign({}, c.trash || {});
    SEEN.ent = Object.keys(ce).length > 0 || Object.keys(CONF.meta || {}).length > 0; SEEN.inv = state.apps.length > 0 || state.study.length > 0;   // v106
    // Synchronously retained acknowledgments can be newer than the board cache.
    boardOverlayConfirmed(confirmedBoard); taskOverlayConfirmed(entries,confirmedTasks); overlayRecentWeeks(entries); applyHeld(); applyOutboxLocal(); akRestorePurchaseReplies();
    console.info("[wf] v105: opened from this device’s copy (" + new Date(c.at).toLocaleString() + ")" + (heldCount() ? " with " + heldCount() + " unsent edit(s) on top" : ""));
    return true;
  }
  function applyHeld() {
    if (HELD.inv && HELD.inv.v) { var iv = HELD.inv.v; state.apps = iv.apps || []; state.study = iv.study || []; state.office = iv.office || []; rebuildIndex(); }
    if (HELD.tl && HELD.tl.v) entries[TL_ITEM] = deep(HELD.tl.v);
    if (HELD.ib && HELD.ib.v) entries[IB_ITEM] = deep(HELD.ib.v);
    Object.keys(HELD.dk || {}).forEach(function (k) { if (k === "__t") targetOrder = deep(HELD.dk[k].v); else meta[k] = deep(HELD.dk[k].v); });
  }
  /* unsent per-key rows (the outbox) are shown too: item entries, chats and Vault records added or deleted offline, board keys this device changed */
  function applyOutboxLocal() {
    Object.keys(outbox).forEach(function (q) {
      var op = outbox[q]; if (!op) return;
      if (q.indexOf("del:") === 0) {
        var deletedKey=q.slice(4);
        if (!TaskData.writeIssue(entries[deletedKey])) delete entries[deletedKey];
        return;
      }
      if (q.indexOf("entry:") !== 0 || !op.row) return;
      var k = op.row.item_key, p = op.row.payload || {};
      if (rmItemKey(k) && TaskData.writeIssue(entries[k])) return; // keep a confirmed newer format read-only offline
      if (k === BOARD_ITEM) {
        if (!boardOpValid(op,false)) return;
        op.dk.forEach(function (dk) {
          if (dk === "__t") targetOrder=deep(p.targetOrder);
          else if (Object.prototype.hasOwnProperty.call(p.meta,dk)) meta[dk]=deep(p.meta[dk]);
          else delete meta[dk];
        }); return;
      }
      if (recKey(k)) {
        var K = k.indexOf("__v:") === 0 ? RECK[0] : RECK[1], id = k.slice(K.p.length);
        if (!Array.isArray(meta[K.f])) meta[K.f] = [];
        meta[K.f] = meta[K.f].filter(function (x) { return !(x && String(x.id) === id); });
        if (p.del) { REC_SIG[k] = "del"; if (p.r) TRASH[k] = { r: p.r, del: p.del, n: K.n }; }
        else if (p.r) { meta[K.f].push(deep(p.r)); REC_SIG[k] = JSON.stringify(p.r); }
        return;
      }
      if (k === TL_ITEM || k === IB_ITEM) return;   // never in the outbox — HELD carries them
      if (k.startsWith(WEEK_PREFIX) && (op.method==="week-draft" || op.method==="week-insert")) entries[k]=deep(weekPendingValue(k,entries[k],op));
      else entries[k] = deep(p);
    });
  }

  /* v105: old-build guard. (1) The board row carries the build that wrote it (b); a device running an OLDER build than the
     one that last saved the board stops uploading whole documents (board row, app list) until it updates — an old build
     doesn't know the newer shape and would flatten it. (2) When online, sw.js on the server is compared with this file;
     a newer build shows an Update bar (this is what kept v104 invisible behind a cached v102.1). */
  var STALE = false, UPD_AT = 0, STALE_T = 0;
  function staleToast(m) { if (Date.now() - STALE_T < 30000) return; STALE_T = Date.now(); toast(m); }
  function buildNum(x) { var m = /v(\d+)/.exec(String(x || "")); return m ? +m[1] : 0; }
  function buildBar(msg) {
    var b = $("wfBuildBar");
    if (!b) { b = document.createElement("div"); b.id = "wfBuildBar"; b.style.cssText = "position:fixed;left:12px;right:12px;bottom:calc(72px + env(safe-area-inset-bottom));z-index:9000;margin:0 auto;max-width:560px;padding:10px 12px 10px 16px;border-radius:12px;background:#161620;color:#fff;font-size:13px;line-height:1.4;display:flex;gap:12px;align-items:center;box-shadow:0 8px 28px rgba(0,0,0,.28)"; document.body.appendChild(b); }
    b.innerHTML = '<span style="flex:1;min-width:0">' + msg + '</span><button type="button" class="tbtn primary" id="wfBuildGo">Update</button>';
    $("wfBuildGo").onclick = function () { b.textContent = "Updating\u2026"; updateNow(); };
  }
  function updateNow() {
    var did = false, done = function () { if (did) return; did = true; location.reload(); };
    if (!("serviceWorker" in navigator)) return done();
    navigator.serviceWorker.getRegistration().then(function (r) {
      if (!r) return done();
      return r.update().then(function () { var w = r.installing || r.waiting; if (!w) return done(); w.addEventListener("statechange", function () { if (w.state === "activated" || w.state === "redundant") done(); }); setTimeout(done, 8000); });
    }).catch(done);
  }
  function checkBuild(force) {
    if (!navigator.onLine || location.protocol.indexOf("http") !== 0) return;
    if (!force && Date.now() - UPD_AT < 3600e3) return; UPD_AT = Date.now();
    fetch("sw.js?nocache=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.text() : ""; }).then(function (t) {
      var n = buildNum((/weekly-focus-v[\d.-]+/.exec(t) || [""])[0]);
      if (n > BUILD_N) buildBar("Weekly Focus v" + n + " is on the server \u2014 this device still runs " + APP_BUILD + ".");
    }).catch(function () {});
  }
  function noteBoardBuild(b) {
    var n = buildNum(b); if (n <= BUILD_N || STALE) return;
    STALE = true; console.warn("[wf] v105 guard: the board was last saved by v" + n + "; this device runs " + APP_BUILD + " — uploads are paused until it updates");
    buildBar("This device runs " + APP_BUILD + ", but your board was last saved by v" + n + ". Board and app-list edits stay on this device until it updates."); updateCloudStatus();
  }
  /* v106: an EMPTY answer for a board this device has already seen is never trusted. It is exactly what a read without a
     valid sign-in looks like (row-level security returns no rows and no error), e.g. the first read after coming back
     online before the token has refreshed. v105 took it as a new board: it re-uploaded every row from this device's copy
     (the "⚠ 99 not synced") and merged unsent app-list edits against an empty list. Now: keep this device's copy, upload
     nothing, refresh the sign-in, and the next pull decides. */
  var EMPTY_T = 0, FA_T = 0, SEEN = { ent: false, inv: false };   // SEEN: this board has returned real rows before (pull or local copy) — only then is an empty answer suspicious
  function boardKnown(what) { return what === "inv" ? SEEN.inv : SEEN.ent; }
  function emptyWarn(what) {
    console.warn("[wf] v106: the cloud answered an empty " + what + " for a board this device has seen \u2014 not trusted. Keeping this device\u2019s copy; nothing uploaded.");
    if (Date.now() - EMPTY_T > 60000) { EMPTY_T = Date.now(); toast("The cloud answered with an empty board \u2014 keeping this device\u2019s copy and retrying."); }
    freshAuth(true);
  }
  /* v106: never read or write with an expired token. Called before every pull. */
  async function freshAuth(force) {
    if (!sb || !session || !navigator.onLine) return;
    var exp = (session.expires_at || 0) * 1000;
    if (force && Date.now() - FA_T < 60000) force = false;   // a forced refresh at most once a minute
    if (force || (exp && exp < Date.now() + 60000)) {
      FA_T = Date.now(); var scope = boardScope, owner = session.user.id, client=sb, revision=reminderAuthRevision;
      try { var r = await client.auth.refreshSession(); if (client===sb && revision===reminderAuthRevision && scope === boardScope &&
        session && session.user.id === owner && r && r.data && r.data.session && r.data.session.user.id === owner) {
        session = r.data.session;scheduleBroadcast();
      } } catch (e) {}
    }
  }
  function legacySyncNow() {
    var origin=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED?legacyRoute:null;
    return freshAuth().then(function () {
      if (!syncReady() || origin&&origin!==legacyRoute) return;
      return Promise.all([flushOutbox(),cloudPullInventory(false),cloudPullEntries(),cloudPullGroups()]);
    });
  }
  function syncNow() { if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)return mountRevisionBoard(); return legacySyncNow(); }

  function startBroadcast() {
    var scope=currentReminderAccount();
    if(!scope||scope.feed||!window.AkatsukiBroadcast)return;
    try {
      var current=function(){return reminderAccountCurrent(scope);};
      scope.client=reminderTransport(scope,current);
      scope.feed=window.AkatsukiBroadcast(scope.client,"wf",{owner:scope.owner,isCurrent:current});
      scope.feed.start();
    } catch(e) {
      try{if(scope.feed)scope.feed.stop();}catch{}
      scope.feed=null;scope.client=null;
      console.warn("[wf] Reminder overlay could not start");
    }
  }
  function scheduleBroadcast() {
    var scope=currentReminderAccount();
    if(!scope||scope.feed||!window.AkatsukiBroadcast)return;
    clearTimeout(scope.timer);
    scope.timer=setTimeout(function(){if(reminderAccountCurrent(scope))startBroadcast();},0);
  }
  // Optional cross-app downloads may finish before or after the local app.
  // Never hold up sign-in, rendering, or service-worker installation.
  document.addEventListener("load",function(e){
    if(e.target&&/\/akatsuki-broadcast\.js(?:[?#]|$)/.test(e.target.src||""))scheduleBroadcast();
  },true);
  function ensureClient() {
    if (sb) return sb;
    if (!cloudConfigured() || typeof window.supabase === "undefined") return null;
    sb = window.supabase.createClient(cloud.url, cloud.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "wf2_sb_auth" },
      global: { headers: { "x-akatsuki-app": "wf" } }
    });
    window.__wfSb = (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true) ? Object.freeze({auth:sb.auth}) : sb; // Login keeps Auth; legacy writers never borrow the enrolled data client.
    window.dispatchEvent(new Event("wf-client-change"));
    var authClient=sb;
    var sub = authClient.auth.onAuthStateChange(function (event, sess) {
      // An unsubscribed or replaced client can still have a queued callback.
      if(authClient!==sb)return;
      ++reminderAuthRevision;
      var uidNow=sess&&sess.user?sess.user.id:null, closing=reminderLogoutFence;
      if(closing&&closing.client===authClient){
        if(event==="SIGNED_OUT"&&!uidNow){closing.signedOutRevision=reminderAuthRevision;reminderLogoutFence=null;}
        else if(uidNow&&uidNow!==closing.owner || closing.confirmed&&event==="SIGNED_IN"&&uidNow)reminderLogoutFence=null;
        else if(closing.confirmed&&uidNow)return;
      }
      if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED&&legacyRoute&&legacyBoardRoute()&&
         (!sess||!sess.user||sess.user.id!==legacyRoute.ctx.owner))retainLegacyScope();
      if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true){
        if(event==="SIGNED_OUT")scopeSignedOut=true;
        else if(uidNow)scopeSignedOut=false;
      }
      session = sess || null;
      if(typeof tpCloseIfStale==='function')tpCloseIfStale();
      if(reminderAccount&&!reminderAccountCurrent(reminderAccount))stopReminderAccount();
      if (event === "SIGNED_OUT" || (uidNow && lastUid && uidNow !== lastUid)) { resetBoardState(); ENTER = true; renderAll(); }   // v100
      if (uidNow) { lastUid = uidNow; try { localStorage.setItem("wf2_last_uid", uidNow); } catch (e) {} }
      renderAuthUI(); updateCloudStatus();
      if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){scheduleRevisionMount();return;}
      scheduleBroadcast(); // defer all optional reminder transport work until after this Auth callback
      var cm = $("cloudModal"); if (cm && cm.classList.contains("open")) cloudSetStatus(cloudSummary());
      if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && syncReady()) Promise.resolve(initialSync()).then(akStart);
      else if (event === "TOKEN_REFRESHED" && syncReady()) { if (!synced0) Promise.resolve(initialSync()).then(akStart); else flushOutbox(); }   // v105: an offline open with an expired token syncs here, once the token refreshes
      else if (event === "INITIAL_SESSION" && !uidNow && !navigator.onLine && storedUid()) offlineLocalOpen();   // v105
    });
    authSub = sub && sub.data ? sub.data.subscription : null;
    return sb;
  }
  function dropClient() {
    if(typeof tpClose==='function')tpClose();
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){retireRevisionMount();suspendLegacyRoute();legacyView=false;paintScopeHold(false);}
    stopReminderAccount();reminderLogoutFence=null;++reminderAuthRevision;
    akReset();
    var sub=authSub;authSub=null;sb=null;window.__wfSb=null;session=null;
    if(sub){try{sub.unsubscribe();}catch(e){}}
    window.dispatchEvent(new Event("wf-client-change"));
  }

  function queue(qkey, op) { if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return; outbox[qkey] = op; saveOutbox(); flushOutbox(); updateCloudStatus(); }
  /* ---- v102 guards: never let one save empty a list the cloud still has. SNAP = last copy seen in the cloud. ---- */
  var SNAP = { meta: null, inv: null, tl: null, ib: null, t: null };
  var GUARD_KEYS = { wish: "Wishlist", places: "Places", routines: "Routines", links: "Dev links" };   // v103: Vault / Chats are per-record rows — guarded in recSync (no batch deletes), so deleting the last record is allowed
  function gLen(v) { return Array.isArray(v) ? v.length : (v && typeof v === "object") ? Object.keys(v).length : 0; }
  function deep(v) { try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; } }
  function gAllow() { return window.__wfAllowEmpty === true; }   // console override for a deliberate wipe
  function gBlocked(what) { console.warn("[wf] v102 guard blocked a save that would empty: " + what); toast("Blocked: that save would have emptied " + what + ". The cloud copy is kept."); setTimeout(function () { try { renderAll(); if (typeof renderChats === "function") renderChats(); } catch (e) {} }, 0); }
  function guardMeta() {
    if (!SNAP.meta || gAllow()) return [];
    var hit = [];
    Object.keys(GUARD_KEYS).forEach(function (k) { if (gLen(SNAP.meta[k]) > 0 && gLen(meta[k]) === 0) { meta[k] = deep(SNAP.meta[k]); hit.push(GUARD_KEYS[k]); } });
    return hit;
  }
  /* v102: export the whole board to a .json file — a button in the Cloud panel + automatically once a day on desktop */
  function exportBoard(auto) {
    var day = new Date().toISOString().slice(0, 10);
    var data = { exportedAt: nowISO(), build: APP_BUILD, board: cloud.board, account: session && session.user ? session.user.email : null,
      targetOrder: targetOrder, meta: meta, trash: TRASH, entries: entries, inventory: { apps: state.apps, study: state.study, office: state.office || [] },
      groups: (typeof FG !== "undefined" && FG) ? { groups: FG.groups, members: FG.map } : null };
    var blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "weekly-focus-" + cloud.board + "-" + day + ".json";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    try { localStorage.setItem("wf2_last_export", day); } catch (e) {}
    toast(auto ? "Daily backup saved to Downloads" : "Board exported to Downloads");
  }
  /* v102.1: the daily file is per DEVICE — only devices where "Daily backup on this device" is ticked download it.
     The setting lives in this browser's localStorage, not in the cloud, so each device decides for itself. */
  function autoExportOn() {
    try { return localStorage.getItem("wf2_auto_export") === "1"; } catch (e) { return false; }   // off by default — tick it per device
  }
  function paintAutoExport() { var cb = $("cloudAutoExport"); if (cb) cb.checked = autoExportOn(); paintTrash(); }
  /* v104 (R5): deleted Vault records + chats, restorable for 30 days. Lives under Daily backup in the Cloud panel. */
  function trashTitle(t) { var r = (t && t.r) || {}; return String((r.f && r.f.t) || r.t || "Untitled"); }
  function paintTrash() {
    var cb = $("cloudAutoExport"), lab = cb && cb.closest("label"); if (!lab) return;
    var host = $("recTrash");
    if (!host) { host = document.createElement("div"); host.id = "recTrash"; host.style.cssText = "margin-top:12px;padding-top:10px;border-top:1px solid rgba(0,0,0,.08);font-size:12.5px;color:var(--mid)"; lab.parentNode.insertBefore(host, lab.nextSibling); }
    var ks = Object.keys(TRASH).sort(function (a, b) { return TRASH[b].del - TRASH[a].del; });
    host.innerHTML = "<b>Deleted Vault items &amp; chats</b> — " + (ks.length ? "kept 30 days" : boardPulled ? "none in the last 30 days." : "loads with the next sync.") + ks.map(function (k) {
      var t = TRASH[k];
      return '<div style="display:flex;align-items:center;gap:8px;margin-top:6px"><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(t.n + " · " + trashTitle(t)) + '</span><span>' + esc(new Date(t.del).toLocaleDateString()) + '</span><button type="button" class="tbtn" data-rrest="' + esc(k) + '">Restore</button></div>';
    }).join("");
  }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("[data-rrest]"); if (!b) return;
    var k = b.getAttribute("data-rrest"), t = TRASH[k]; if (!t || !t.r) return;
    var K = k.indexOf("__v:") === 0 ? RECK[0] : RECK[1], id = k.slice(K.p.length);
    if (!Array.isArray(meta[K.f])) meta[K.f] = [];
    if (!meta[K.f].some(function (x) { return x && String(x.id) === id; })) meta[K.f].push(deep(t.r));
    delete TRASH[k]; saveChats(); try { renderChats(); } catch (x) {}
    paintTrash(); toast("Restored ✓ " + trashTitle(t));
  });
  document.addEventListener("change", function (e) {
    if (!e.target || e.target.id !== "cloudAutoExport") return;
    try { localStorage.setItem("wf2_auto_export", e.target.checked ? "1" : "0"); } catch (x) {}
    toast(e.target.checked ? "Daily backup on \u2014 this device will save a .json on the first sync each day." : "Daily backup off on this device. Export board still works any time.");
    if (e.target.checked) autoExport();
  });
  function autoExport() {
    if (!autoExportOn()) return;
    if (!window.matchMedia || !window.matchMedia("(pointer:fine)").matches) return;   // desktop only — phones would pop a share sheet
    if (!boardPulled || !invPulled) return;
    var day = new Date().toISOString().slice(0, 10);
    try { if (localStorage.getItem("wf2_last_export") === day) return; } catch (e) { return; }
    if (!(gLen(meta.cvault) || gLen(meta.cchats) || state.apps.length)) return;   // never "back up" an empty board
    exportBoard(true);
  }
  document.addEventListener("click", function (e) { if (!e.target) return; if (e.target.id === "cloudExport") exportBoard(false); if (e.target.id === "cloudPill" || e.target.closest("#cloudPill")) setTimeout(paintAutoExport, 0); });
  function blobField(key) { return key === TL_ITEM ? "notes" : "items"; }
  function mergeById(remote, local) {
    var out = (remote || []).slice(), seen = {};
    out.forEach(function (x) { seen[x && x.id != null ? "i:" + x.id : "j:" + JSON.stringify(x)] = 1; });
    (local || []).forEach(function (x) { var k = x && x.id != null ? "i:" + x.id : "j:" + JSON.stringify(x); if (!seen[k]) { out.push(x); seen[k] = 1; } });
    return out;
  }
  function cloudPushEntry(key, payload, previous, automatic) {
    if ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute()) || !cloudConfigured()) return;
    var taskIssue = taskWriteIssue(key, payload);
    if (taskIssue) { OB_ERR = taskIssue; return; }
    if (key === TL_ITEM || key === IB_ITEM) {   // v102: Timeline / Inbox — held until pulled, and never emptied by one save
      var hs = key === TL_ITEM ? "tl" : "ib";
      if (!boardPulled) { heldSet(hs, payload, CONF[hs]); updateCloudStatus(); return; }   // v105: kept on this device, merged on top of the first pull
      var f = blobField(key), snap = key === TL_ITEM ? SNAP.tl : SNAP.ib;
      if (snap && gLen(snap[f]) > 0 && gLen(payload && payload[f]) === 0 && !gAllow()) { entries[key] = deep(snap); save(); gBlocked(key === TL_ITEM ? "Timeline notes" : "Inbox"); return; }
      if (key === TL_ITEM) SNAP.tl = deep(payload); else SNAP.ib = deep(payload);
      heldSet(hs, payload, CONF[hs]);   // v105: survives a reload until the upload is confirmed (the outbox never stores these)
      payload = deep(payload);   // v221: later edits must not change what is being merged and sent
    }
    if (rmItemKey(key)) {
      if (automatic && rmPending(key)) return; // convergence must not replace a queued explicit intent
      rmSoon();
    }
    var op = { table: "weekly_focus_entries", onConflict: "user_id,board_id,item_key", row: { board_id: cloud.board, item_key: key, payload: payload, updated_at: nowISO() } };
    if (rmItemKey(key)) taskQueueIntent(op,key,previous,automatic);
    if (recKey(key)) { var waiting = outbox["entry:" + key]; op.recBase = waiting ? waiting.recBase : (previous || null); }   // v222: the cloud's copy this edit was made on; kept only while the edit is unsent
    queue("entry:" + key, op);
  }
  function cloudDeleteEntry(key, previous) {
    if ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute()) || !cloudConfigured()) return;
    if (taskWriteIssue(key)) { OB_ERR = taskWriteIssue(key); return; }
    var op = { method: "delete", table: "weekly_focus_entries", match: { board_id: cloud.board, item_key: key } };
    if (rmItemKey(key)) taskQueueIntent(op,key,previous,false);
    delete outbox["entry:" + key];                    // drop any pending upsert for it
    queue("del:" + key, op);
  }
  /* v100: never push the __board row before it has been pulled — an empty in-memory meta would overwrite
     chats, Vault, wishlist etc. in the cloud. The edit is held and pushed right after the first pull. */
  var boardPulled = false, boardDirty = false;   // v105: board keys edited before the first pull live in HELD.dk (persisted), re-applied on top of the pull
  function cloudPushBoard(force) {
    // This legacy writer is also exercised independently by the cross-app tests.
    if((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute()) || typeof previewSync !== "undefined" && previewSync && previewSync.lifecycleEnabled)return;
    if (!boardPulled) {
      boardDirty = true; var cm = CONF.meta || {};
      Object.keys(meta).forEach(function (k) { if (k !== "cvault" && k !== "cchats" && k !== "vord" && k !== "cord" && JSON.stringify(meta[k]) !== JSON.stringify(cm[k])) heldSet("dk", meta[k], cm[k], k); });
      if (JSON.stringify(targetOrder) !== JSON.stringify(CONF.t || SNAP.t || [])) heldSet("dk", targetOrder, CONF.t || SNAP.t || [], "__t");
      updateCloudStatus(); return;
    }
    if (STALE) { recSync(); staleToast("This device runs an older build than the one that last saved this board \u2014 board edits wait here until you update."); return; }   // v105 guard: records are per key and still go up
    var hit = guardMeta(); if (hit.length) { save(); gBlocked(hit.join(", ")); }   // v102: emptied lists are put back from the cloud copy before saving
    recSync();   // v103: Vault / Chats records go up as their own rows
    /* v104 (R4): note WHICH top-level keys this device changed (dk). The next pull keeps only those local and takes every
       other key from the cloud. Nothing changed → nothing is sent. */
    var prevOp = outbox["entry:" + BOARD_ITEM], dk = {}, base = SNAP.meta || {};
    ((prevOp && prevOp.dk) || []).forEach(function (k) { dk[k] = 1; });
    Object.keys(meta).concat(Object.keys(base)).forEach(function (k) { if (k !== "cvault" && k !== "cchats" && JSON.stringify(meta[k]) !== JSON.stringify(base[k])) dk[k] = 1; });
    if (JSON.stringify(targetOrder) !== JSON.stringify(SNAP.t || [])) dk.__t = 1;
    if (!force && !Object.keys(dk).length) return;
    if (!cloudConfigured()) return;
    boardU=Date.now();
    var payload=deep({targetOrder:targetOrder,meta:boardMetaOut(),u:boardU,b:APP_BUILD});
    var issue=taskWriteIssue(BOARD_ITEM,payload); if (issue) { OB_ERR=issue; return; }
    // Capture identity, dirty keys and detached payload before queue() can
    // start the upload. Later user edits must not mutate the submitted row.
    queue("entry:"+BOARD_ITEM,{table:"weekly_focus_entries",onConflict:"user_id,board_id,item_key",
      row:{board_id:cloud.board,item_key:BOARD_ITEM,payload:payload,updated_at:nowISO()},
      dk:Object.keys(dk),boardOpId:crypto.randomUUID()});
    SNAP.meta = deep(meta); SNAP.t = deep(targetOrder);
  }
  /* ---- v103: Vault + Chats — one row per record ("__v:<id>" / "__c:<id>"), so a save touches only the record changed.
     Payload { r: record, u } or a tombstone { del: true, u } (purged after 30 days). REC_SIG = last copy of each record
     seen in / sent to the cloud ("del" = tombstone). Order lives on the board as meta.vord / meta.cord. ---- */
  var RECK = [{ p: "__v:", f: "cvault", o: "vord", n: "Vault" }, { p: "__c:", f: "cchats", o: "cord", n: "Chats" }];
  var REC_SIG = {}, recMigrating = false, REC_TTL = 30 * 864e5, TRASH = {};   // v104: TRASH = soft-deleted records (restorable)
  function recKey(k) { return typeof k === "string" && (k.indexOf("__v:") === 0 || k.indexOf("__c:") === 0); }
  function boardMetaOut() {
    if (recMigrating) return meta;   // old copies stay on the board until every record row is confirmed in the cloud
    var m = Object.assign({}, meta); delete m.cvault; delete m.cchats; return m;
  }
  function recLast(k) { try { return JSON.parse(REC_SIG[k]); } catch (e) { return null; } }   // null = new, or a tombstone
  /* v222: a refresh updates a record in place. An open rename, link or folder box holds on to the record object; swapping
     the object made what was typed go to a copy nobody reads. */
  function recAdopt(cur, next) {
    next = deep(next); if (!cur || cur === next) return next;
    Object.keys(cur).forEach(function (k) { if (!(k in next)) delete cur[k]; });
    return Object.assign(cur, next);
  }
  function recRebase(key, remote) {   // the queued edit or delete of one record, merged onto the cloud's copy of it
    var op = outbox["entry:" + key], mine = op.row.payload, K = key.indexOf("__v:") === 0 ? RECK[0] : RECK[1];
    if (!mergeObj(remote.r) || mergeSame(remote.r, op.recBase)) return false;
    var next = mine.del || !mergeObj(mine.r) ? remote.r : merge3Value(op.recBase, mine.r, remote.r);   // a delete stands; Restore then has the newest text
    op.recBase = deep(remote.r);
    if (mergeSame(next, mine.r)) return false;
    op.row.payload = Object.assign({}, mine, { r: deep(next) });
    if (mine.del) TRASH[key] = { r: deep(next), del: mine.del, n: K.n };
    else (meta[K.f] || []).forEach(function (x) { if (x && K.p + x.id === key) { recAdopt(x, next); REC_SIG[key] = JSON.stringify(x); } });
    return true;
  }
  function recSync() {   // v104: also runs before the first pull — a record row is per key, so it can't overwrite anything else
    var now = Date.now(), kept = [];
    RECK.forEach(function (K) {
      if (!Array.isArray(meta[K.f])) meta[K.f] = [];
      var arr = meta[K.f], seen = {}, gone = [];
      arr.forEach(function (x) {
        if (!x || typeof x !== "object") return;
        if (x.id == null || x.id === "") x.id = uid();
        var k = K.p + x.id, s = JSON.stringify(x); seen[k] = 1;
        if (REC_SIG[k] !== s) { var was = recLast(k); REC_SIG[k] = s; cloudPushEntry(k, { r: deep(x), u: now }, was); }
      });
      Object.keys(REC_SIG).forEach(function (k) { if (k.indexOf(K.p) === 0 && !seen[k] && REC_SIG[k] !== "del") gone.push(k); });
      if (gone.length > 1 && !gAllow()) {   // every delete in the app removes exactly one record — losing several in one save is a fault, so put them back
        gone.forEach(function (k) { try { arr.push(JSON.parse(REC_SIG[k])); } catch (e) {} });
        kept.push(gone.length + " " + K.n + " records");
      } else gone.forEach(function (k) {   // v104 (R3): soft delete — the row keeps the record next to del, so it can be restored
        var last = recLast(k);
        REC_SIG[k] = "del"; cloudPushEntry(k, { r: last, del: now, u: now }, last); if (last) TRASH[k] = { r: last, del: now, n: K.n };
      });
      meta[K.o] = arr.map(function (x) { return x && x.id; }).filter(function (v) { return v != null; });
    });
    if (kept.length) {
      save(); console.warn("[wf] v103 guard blocked deleting " + kept.join(", ") + " in one save");
      toast("Blocked: that save would have deleted " + kept.join(" and ") + " at once. They’re kept.");
      setTimeout(function () { try { renderChats(); } catch (e) {} }, 0);
    }
  }
  /* merge pulled record rows into meta.cvault / meta.cchats. local = this device's arrays, legacy = arrays still on an old __board */
  function recApply(rows, local, legacy) {
    var now = Date.now(), migrate = false; TRASH = {};
    RECK.forEach(function (K) {
      var byId = {}, loc = Array.isArray(local[K.f]) ? local[K.f] : [], held = {};
      loc.forEach(function (x) { if (x && x.id != null) held[x.id] = x; });
      function fresh(x) { return x && x.id != null && !((K.p + x.id) in REC_SIG) && !((K.p + x.id) in rows); }
      (Array.isArray(legacy[K.f]) ? legacy[K.f] : []).forEach(function (x) { if (fresh(x)) { byId[x.id] = x; migrate = true; } });
      loc.forEach(function (x) { if (fresh(x)) byId[x.id] = x; });   // made on this device, not in the cloud yet
      Object.keys(REC_SIG).forEach(function (k) { if (k.indexOf(K.p) === 0 && !(k in rows)) delete REC_SIG[k]; });
      Object.keys(rows).forEach(function (k) {
        if (k.indexOf(K.p) !== 0) return;
        var p = rows[k] || {}, id = k.slice(K.p.length);
        if (p.del) {
          delete byId[id]; REC_SIG[k] = "del";
          var dAt = typeof p.del === "number" ? p.del : (p.u || 0);
          if (now - dAt > REC_TTL && !outbox["entry:" + k]) { delete REC_SIG[k]; cloudDeleteEntry(k); return; }
          if (p.r && typeof p.r === "object") TRASH[k] = { r: p.r, del: dAt, n: K.n };
          return;
        }
        if (!p.r || typeof p.r !== "object") return;
        byId[id] = recAdopt(held[id], p.r); REC_SIG[k] = JSON.stringify(byId[id]);
      });
      var ord = Array.isArray(meta[K.o]) ? meta[K.o] : loc.map(function (x) { return x && x.id; }), pos = {};
      ord.forEach(function (id, i) { if (id != null) pos[String(id)] = i; });
      var list = Object.keys(byId).map(function (id, i) { return { x: byId[id], s: pos[id] != null ? pos[id] : 1e6 + i }; });
      list.sort(function (a, b) { return a.s - b.s; });
      meta[K.f] = list.map(function (o) { return o.x; });
    });
    if (migrate) { recMigrating = true; console.info("[wf] v103: moving Vault / Chats records off the board row into their own rows"); }
  }
  function cloudPushInv() {
    if ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute()) || !cloudConfigured()) return;
    if (!invPulled) { heldSet("inv", { apps: state.apps, study: state.study, office: state.office || [] }, CONF.inv); updateCloudStatus(); return; }   // v105: kept on this device, merged three-way on top of the first pull (was: lost + "please redo")
    if (STALE) { heldSet("inv", { apps: state.apps, study: state.study, office: state.office || [] }, CONF.inv); staleToast("Older build \u2014 the app list stays on this device until you update."); return; }
    if (SNAP.inv && !gAllow() && ((SNAP.inv.apps > 0 && !state.apps.length) || (SNAP.inv.study > 0 && !state.study.length))) { gBlocked("your app / study list"); invTs = ""; cloudPullInventory(true); return; }
    SNAP.inv = { apps: state.apps.length, study: state.study.length };
    heldSet("inv", { apps: state.apps, study: state.study, office: state.office || [] }, CONF.inv);   // v105: survives a reload until confirmed
    invSeq++;
    queue("inv", { table: "weekly_focus_inventory", onConflict: "user_id,board_id", row: { board_id: cloud.board, apps: deep(state.apps), study: deep(state.study), office: deep(state.office || []), updated_at: invTs || nowISO() } });
  }

  /* v221: the board row, app list, Timeline and Inbox are whole documents. Uploading this device's copy as it is would undo
     whatever another device saved since this one last read it. So: read the cloud row, merge the queued edit onto it, and
     write only if the row is still the one that was read; if not, start again from the new row. */
  var invSeq = 0, invFlight = null;
  function invDoc(r) { var n = normalizeInventory(r.apps, r.study); return { apps: n.apps, study: n.study, office: Array.isArray(r.office) ? r.office : [] }; }
  function invRebase(remote) {   // remote = null when the cloud has no app list yet
    var op = outbox.inv, held = HELD.inv || {}, local = invDoc((op && op.row) || held.v || state), base = invDoc((remote && (held.base || CONF.inv)) || {});
    var next = remote ? { apps: merge3Value(base.apps, local.apps, remote.apps), study: merge3Value(base.study, local.study, remote.study), office: merge3Value(base.office, local.office, remote.office) } : local;
    var changed = !mergeSame(next, { apps: state.apps, study: state.study, office: state.office || [] });
    CONF.inv = deep(remote || invDoc({})); HELD.inv = { v: deep(next), base: deep(CONF.inv) }; saveHeld();
    if (op) Object.assign(op.row, deep(next));
    if (changed) { setInventory(next.apps, next.study, false); state.office = next.office; rebuildIndex(); }
    SNAP.inv = { apps: state.apps.length, study: state.study.length };
    return changed;
  }
  function boardMerged(b) {   // the cloud's board with this device's queued keys merged on top
    var op = outbox["entry:" + BOARD_ITEM], mine = (op && op.row && op.row.payload) || {}, base = CONF.meta || {}, m = Object.assign({}, b.meta);
    var t = Array.isArray(b.targetOrder) ? b.targetOrder : null;
    ((op && op.dk) || []).forEach(function (k) {
      if (k === "__t") { if (Array.isArray(mine.targetOrder)) t = t ? mergeTargets(CONF.t, mine.targetOrder, t) : mine.targetOrder; return; }
      var v = merge3Value(base[k], (mine.meta || {})[k], m[k]);
      if (v === undefined) delete m[k]; else m[k] = v;
    });
    return { meta: m, t: t };
  }
  function boardRebase(b) {
    noteBoardBuild(b.b);
    if (STALE) throw new Error("This board was saved by a newer version; update to upload.");
    b = { meta: mergeObj(b.meta) ? b.meta : {}, targetOrder: Array.isArray(b.targetOrder) ? b.targetOrder : [] };
    if (mergeSame(boardSnapshot(b), boardSnapshot({ meta: CONF.meta || {}, targetOrder: CONF.t || [] }))) return false;
    var op = outbox["entry:" + BOARD_ITEM], next = boardMerged(b), own = { cvault: meta.cvault, cchats: meta.cchats };
    meta = deep(next.meta); delete meta.cvault; delete meta.cchats;   // Vault / Chats live in their own rows
    Object.keys(own).forEach(function (k) { if (own[k] !== undefined) meta[k] = own[k]; });
    targetOrder = deep(next.t); CONF.meta = deep(b.meta); CONF.t = deep(b.targetOrder); SNAP.meta = deep(meta); SNAP.t = deep(targetOrder);
    op.row.payload = deep({ targetOrder: targetOrder, meta: boardMetaOut(), u: Date.now(), b: APP_BUILD }); op.boardOpId = crypto.randomUUID();
    return true;
  }
  function listRebase(key, remote) {   // Timeline / Inbox
    var hs = key === TL_ITEM ? "tl" : "ib", f = blobField(key), op = outbox["entry:" + key], base = (HELD[hs] && HELD[hs].base) || CONF[hs] || {}, mine = op.row.payload;
    if (mergeSame(remote, base)) return false;
    var next = Object.assign({}, remote, mine); next[f] = merge3(base[f], mine[f], remote[f]);
    op.row.payload = next; entries[key] = deep(next); CONF[hs] = deep(remote); HELD[hs] = { v: deep(next), base: deep(remote) }; saveHeld();
    if (hs === "tl") SNAP.tl = deep(next); else SNAP.ib = deep(next);
    return true;
  }
  function checkedDoc(q) { return q === "inv" || q === "entry:" + BOARD_ITEM || q === "entry:" + TL_ITEM || q === "entry:" + IB_ITEM || (q.indexOf("entry:") === 0 && recKey(q.slice(6))); }
  async function docWrite(q) {   // → the operation that went up and the exact row that was stored
    var ctx = rmScope(), isInv = q === "inv", key = isInv ? null : q.slice(6), isBoard = key === BOARD_ITEM;
    rmAssertScope(ctx);
    var table = isInv ? "weekly_focus_inventory" : "weekly_focus_entries", at = { user_id: ctx.owner, board_id: ctx.board }; if (!isInv) at.item_key = key;
    for (var n = 0; n < 4; n++) {
      var got = await rmQuery(ctx, ctx.client.from(table).select(isInv ? "apps,study,office,updated_at" : "payload,updated_at").match(at).maybeSingle());
      rmAssertScope(ctx);
      if (!got || got.error) throw (got && got.error) || new Error("The cloud copy could not be checked; kept unsent.");
      var op = outbox[q], seen = got.data, changed = false;   // an edit made while reading replaced the queued one
      if (!op || STALE) throw new Error("Upload superseded or update required; kept unsent.");
      if (seen) {
        if (isInv) { var remote = invDoc(seen); if (!mergeSame(remote, invDoc((HELD.inv && HELD.inv.base) || CONF.inv || {}))) changed = invRebase(remote); }
        else changed = isBoard ? boardRebase(seen.payload || {}) : recKey(key) ? recRebase(key, seen.payload || {}) : listRebase(key, seen.payload || {});
      }
      if (isBoard) {
        if (!boardOpValid(op, false)) throw new Error("Board queue scope or format mismatch; kept unsent.");
        if (!op.boardOpId) op.boardOpId = crypto.randomUUID();
        if (!saveOutbox()) throw new Error(OB_ERR || "Board queue could not be stored; kept unsent.");
      }
      var sent = deep(op), row = Object.assign({}, sent.row, at, { updated_at: nowISO() }), write;
      if (changed) { syncRender(); if (!isBoard && !isInv) { saveOutbox(); try { renderChats(); } catch (e) {} } }
      if (seen) { write = ctx.client.from(table).update(row).match(at); write = seen.updated_at == null ? write.is("updated_at", null) : write.eq("updated_at", seen.updated_at); }
      else write = ctx.client.from(table).upsert(row, { onConflict: op.onConflict, ignoreDuplicates: true });
      var done = await rmQuery(ctx, write.select("updated_at"));
      rmAssertScope(ctx);
      if (!done || done.error) throw (done && done.error) || new Error("Upload could not be confirmed; kept unsent.");
      if ((done.data || []).length === 1) { sent.row = row; return { op: op, sent: sent }; }
    }
    throw new Error("Another device kept saving at the same moment; will retry.");
  }

  async function flushOutbox() {
    if (!syncReady() || flushing) return;
    var scoped=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true,permit=scoped?rmScope():null;
    function active(){return !scoped||rmCurrent(permit);}
    function pin(query){return scoped?rmQuery(permit,query):query;}
    try { taskRestoreConfirmed(); }
    catch (e) { OB_ERR = "Task confirmation recovery could not be read; queue retained."; updateCloudStatus(); return; }
    flushing = true;
    var uidv = session.user.id, keys = Object.keys(outbox), scope = boardScope;
    for (var i = 0; i < keys.length; i++) {
      if (scope !== boardScope || !active()) return;
      var op = outbox[keys[i]];
      if(scoped&&op){
        var address=op.row||op.match;
        if(!address||address.board_id!==permit.board||(address.user_id!=null&&address.user_id!==permit.owner)){
          OB_ERR="Queued operation does not match the verified legacy board; retained.";continue;
        }
      }
      if (!op || (keys[i] === "entry:" + BOARD_ITEM && (!boardPulled || weekLegacyBlocked)) || (keys[i] === "inv" && !invPulled)) continue;   // v104 (R1): a whole-document write never goes up before its first pull
      if (STALE) continue;   // hold every queued write until this client updates
      if ((op.table === "weekly_focus_groups" || op.table === "weekly_focus_group_apps") &&
          (FG_SCOPE !== fgScopeKey() || !fgOperationInScope(op, uidv, cloud.board))) {
        OB_ERR = "A Focus-group change has an unmatched account or board; kept unsent."; continue;
      }
      // Inspect the remote task format before replaying offline task edits/deletes.
      if (!boardPulled && op.table === "weekly_focus_entries" && /^(app|study|office):/.test(op.row ? op.row.item_key : op.match.item_key)) continue;
      var taskIssue = op.table === "weekly_focus_entries" ? taskWriteIssue(op.row ? op.row.item_key : op.match.item_key, op.row && op.row.payload) : "";
      if (taskIssue) { OB_ERR = taskIssue; continue; }
      if ((op.method==="week-draft" || op.method==="week-insert") && !weekReplayAllowed(op.row.item_key,op)) {
        OB_ERR="A weekly record has a newer or conflicting confirmed version. Pending draft kept for recovery."; continue;
      }
      var flight=null;
      try {
        var r, taskKey = op.table === "weekly_focus_entries" && (op.row || op.match).item_key;
        if (taskKey && /^(app|study|office):/.test(taskKey) && rmItemKey(taskKey)) {
          // A later confirmation may replace this task's previous checkpoint
          // only after the new operation is itself durable. Give legacy queue
          // records an identity before dispatch, including deletes and no-ops.
          if (!op.taskOpId) op.taskOpId = crypto.randomUUID();
          if (!taskValidPair(taskQueuePair(outbox,taskKey),taskKey)) throw new Error("Task queue scope or format mismatch; kept unsent.");
          if (!saveOutbox()) throw new Error(OB_ERR || "Task queue could not be stored; kept unsent.");
          var confirmed = await taskLocalWrite(op,keys[i]);
          if (scope !== boardScope || !active()) return;
          taskLocalConfirmed(taskKey,op,confirmed,keys[i]);
          r = {error:null};
        } else if (keys[i] === "entry:" + BOARD_ITEM) {
          boardRestoreConfirmed();
          if (outbox[keys[i]]!==op) continue; // recovered transition owns this slot
          if (!boardOpValid(op,false)) throw new Error("Board queue scope or format mismatch; kept unsent.");
          flight={scope:scope}; boardWriteFlight=flight; taskFencePulls();   // no board read may be applied between the check and the write
          var board=await docWrite(keys[i]); op=board.op; r={error:null};
          boardConfirmWrite(op,board.sent); // durable before any dequeue
        } else if (checkedDoc(keys[i])) {
          if (keys[i]==="inv") { flight={inv:true}; invFlight=flight; }
          var doc=await docWrite(keys[i]); op=doc.op; r={error:null};
          if (op.recBase!==undefined) {
            taskFencePulls();   // a read that began before this save must not put the older record back
            if (outbox[keys[i]] && outbox[keys[i]]!==op) outbox[keys[i]].recBase=deep(doc.sent.row.payload.r);
          }
          if (keys[i]==="inv") { invSeq++; if (invTs && outbox.inv===op) invTs=doc.sent.row.updated_at; }
        } else if (op.method === "delete") r = await pin(sb.from(op.table).delete().match(Object.assign({ user_id: uidv }, op.match)));
        else r = await pin(sb.from(op.table).upsert(Object.assign({ user_id: uidv }, op.row), {
          onConflict: op.onConflict, ignoreDuplicates: op.method === "week-insert"
        }));
        if (scope !== boardScope || !active()) return;
        if (r.error) throw r.error;
        if (op.method === "week-insert") {
          // Insert-only: even a lost response followed by replay cannot replace
          // the first capture. Confirm the stored content before dequeuing.
          var confirmation = await pin(sb.from(op.table).select("payload").match({
            user_id:uidv,board_id:op.row.board_id,item_key:op.row.item_key
          }).maybeSingle());
          if (scope !== boardScope || !active()) return;
          if (confirmation.error) throw confirmation.error;
          var stored = confirmation.data && confirmation.data.payload;
          if (!isWeekReview(op.row.item_key,stored) || weekReviewSignature(stored) !== weekReviewSignature(op.row.payload)) {
            throw new Error("Weekly review identity could not be confirmed; the local capture is kept.");
          }
          if (!weekConfirm(op.row.item_key,stored)) throw new Error("Review confirmed in cloud, but local receipt could not be stored; queue retained.");
          if (outbox[keys[i]] === op) { entries[op.row.item_key] = weekConfirmed.get(op.row.item_key); weekRecent.set(op.row.item_key,entries[op.row.item_key]); }
        } else if (op.method==="week-draft") {
          if (!weekConfirm(op.row.item_key,op.row.payload)) throw new Error("Draft confirmed in cloud, but local receipt could not be stored; queue retained.");
          if (outbox[keys[i]]===op) entries[op.row.item_key]=weekPrefer(op.row.item_key,weekConfirmed.get(op.row.item_key),entries[op.row.item_key]);
        }
        if (outbox[keys[i]] === op) delete outbox[keys[i]];   // v104: a newer edit queued while this one was in flight stays queued
        if (op.table === "weekly_focus_groups" || op.table === "weekly_focus_group_apps") FG_MUTATION++; // invalidate reads begun before this acknowledgment
        if (keys[i] === "inv") { CONF.inv = { apps: deep(op.row.apps), study: deep(op.row.study), office: deep(op.row.office || []) }; if (!outbox.inv) heldClear("inv"); else if (HELD.inv) { HELD.inv.base = deep(CONF.inv); saveHeld(); } }   // v105: confirmed → it is the cloud copy now
        else if (keys[i] === "entry:" + TL_ITEM || keys[i] === "entry:" + IB_ITEM) { var hs2 = keys[i] === "entry:" + TL_ITEM ? "tl" : "ib"; CONF[hs2] = deep(op.row.payload); if (!outbox[keys[i]]) heldClear(hs2); else if (HELD[hs2]) { HELD[hs2].base = deep(CONF[hs2]); saveHeld(); } }
        if (!saveOutbox()) throw new Error(OB_ERR || "Local queue update could not be stored.");
        OB_ERR = null;
      } catch (e) { if (scope !== boardScope || !active()) return; if (navigator.onLine) { OB_ERR = String((e && (e.message || e.code)) || "upload failed"); console.warn("[wf] upload failed (" + keys[i] + "): " + OB_ERR); } continue; }
      finally {
        if (flight && invFlight===flight) invFlight=null;
        if (flight && boardWriteFlight===flight) {
          boardWriteFlight=null;
          if (scope===boardScope) taskFencePulls(); // even an uncertain response invalidates in-flight reads
        }
      }
    }
    flushing = false; updateCloudStatus(); saveCache();
    if (recMigrating && !Object.keys(outbox).some(function (k) { return k.indexOf("entry:__v:") === 0 || k.indexOf("entry:__c:") === 0; })) {
      recMigrating = false; console.info("[wf] v103: all records are in their own rows — clearing the old copy off the board row"); cloudPushBoard(true);
    }
  }

  function boardSig() { return JSON.stringify({ e: entries, t: targetOrder, m: meta }); }
  function fgPushGroup(g) {
    if (!fgCanEdit()) return;
    FG_MUTATION++; g.updated_at = nowISO();
    if (FG_SCOPE && FG_SCOPE === fgScopeKey())
      queue("fg:" + g.id, { table: "weekly_focus_groups", onConflict: "user_id,board_id,id", row: { user_id: fgOwner(), board_id: cloud.board, id: g.id, name: g.name, note: g.note || null, hue: typeof g.hue === "number" ? g.hue : null, ord: g.ord || 0, focus: !!g.focus, archived_at: g.archived_at || null, updated_at: g.updated_at } });
    fgSaveLocal();
  }
  function fgPushMember(k, gid, on) {
    if (!fgCanEdit()) return;
    FG_MUTATION++;
    if (FG_SCOPE && FG_SCOPE === fgScopeKey())
      queue("fgm:" + k + "|" + gid, on ? { table: "weekly_focus_group_apps", onConflict: "user_id,board_id,item_key,group_id", row: { user_id: fgOwner(), board_id: cloud.board, item_key: k, group_id: gid, updated_at: nowISO() } }
                                       : { method: "delete", table: "weekly_focus_group_apps", match: { user_id: fgOwner(), board_id: cloud.board, item_key: k, group_id: gid } });
    fgSaveLocal();
  }
  async function cloudPullGroups() {
    if (!syncReady() || !FG_SCOPE || FG_SCOPE !== fgScopeKey()) return;
    var scope = boardScope, board = cloud.board, owner = fgOwner(), key = FG_SCOPE, client = sb;
    var scoped=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true,permit=scoped?rmScope():null;
    var read = ++FG_READ, mutation = FG_MUTATION;
    function current() {
      return scope === boardScope && client === sb && signedIn() && key === FG_SCOPE && key === fgScopeKey() &&
        read === FG_READ && mutation === FG_MUTATION && (!scoped||rmCurrent(permit));
    }
    // R2E: both tables have scoped primary keys. Use all remaining key
    // columns for deterministic ordering; an exact count avoids mistaking a
    // shorter server-imposed page limit for the end of the result.
    async function readAll(table, columns, keys) {
      var rows = [], seen = new Set(), total = null, PAGE = 500;
      while (current()) {
        var q = client.from(table).select(columns, { count: "exact" }).eq("user_id", owner).eq("board_id", board);
        keys.forEach(function (k) { q = q.order(k, { ascending: true }); });
        q=q.range(rows.length, rows.length + PAGE - 1);
        var page = await (scoped?rmQuery(permit,q):q);
        if (!current()) return null;
        if (!page || page.error) throw (page && page.error) || new Error("Missing Focus group page");
        if (!Array.isArray(page.data) || !Number.isSafeInteger(page.count) || page.count < 0)
          throw new Error("Unverified Focus group page count");
        if (total === null) total = page.count;
        if (total !== page.count || page.data.length > PAGE || rows.length + page.data.length > total)
          throw new Error("Focus group result changed during pagination");
        for (var r of page.data) {
          var parts = keys.map(function (k) { return r && r[k]; });
          if (parts.some(function (v) { return typeof v !== "string" || !v; }))
            throw new Error("Invalid Focus group row identity");
          var identity = JSON.stringify(parts);
          if (seen.has(identity)) throw new Error("Repeated Focus group row during pagination");
          seen.add(identity); rows.push(r);
        }
        if (rows.length === total) return rows;
        if (!page.data.length) throw new Error("Incomplete Focus group page");
      }
      return null; // a newer read, mutation, or scope transition owns the view
    }
    try {
      var a = await readAll("weekly_focus_groups", "id,name,note,hue,ord,focus,archived_at,updated_at", ["id"]);
      if (!current() || !a) return;
      var b = await readAll("weekly_focus_group_apps", "item_key,group_id", ["item_key", "group_id"]);
      if (!current() || !b) return;
      var ids = new Set(a.map(function (g) { return g.id; })), map = Object.create(null);
      b.forEach(function (r) {
        if (!ids.has(r.group_id)) throw new Error("Membership references a group missing from this refresh");
        (map[r.item_key] = map[r.item_key] || []).push(r.group_id);
      });
      var next = fgOverlayPending(a, map);
      var changed = !FG_READY || fgSigOf(next.groups, next.map) !== fgSigOf(FG.groups, FG.map);
      if (!current()) return;
      // Do not expose a partial or unpersisted replacement snapshot. Keep
      // the existing envelope, the latest navigation state and pending edits.
      localStorage.setItem(key, JSON.stringify({ v: 1, groups: next.groups, map: next.map, collapsed: FG_COLL }));
      FG.groups = next.groups; FG.map = next.map; FG_READY = true; FG.warned = false;
      if (changed) syncRender();
    } catch (e) { if (current() && !FG.warned) { FG.warned = true; console.warn("[fg] focus groups not synced — keeping this account/board's last copy", e && e.message); } }
  }

  // Preserve in-progress typing across a sync-driven re-render: the never-saved
  // "Add subtask" box, plus whatever field is focused (value + caret).
  function syncRender() {
    var active = document.activeElement, snaps = [];
    document.querySelectorAll("input[data-act], textarea[data-act]").forEach(function (el) {
      var a = el.getAttribute("data-act"), focused = el === active;
      if (a !== "subnew" && !focused) return;
      var kEl = el.closest("[data-key]"), sEl = el.closest("[data-sid]");
      var ss = null, se = null; try { ss = el.selectionStart; se = el.selectionEnd; } catch (e) {}
      snaps.push({ a: a, key: kEl ? kEl.getAttribute("data-key") : null, sid: sEl ? sEl.getAttribute("data-sid") : null, val: el.value, focused: focused, ss: ss, se: se });
    });
    renderAll();
    snaps.forEach(function (s) {
      var els = document.querySelectorAll('[data-act="' + s.a + '"]'), el = null;
      for (var i = 0; i < els.length; i++) {
        var kEl = els[i].closest("[data-key]"), sEl = els[i].closest("[data-sid]");
        if ((kEl ? kEl.getAttribute("data-key") : null) === s.key && (sEl ? sEl.getAttribute("data-sid") : null) === s.sid) { el = els[i]; break; }
      }
      if (!el) return;
      if (el.value !== s.val) el.value = s.val;
      if (s.focused) { try { el.focus(); if (s.ss != null) el.setSelectionRange(s.ss, s.se); } catch (e) {} }
    });
    lastCloudSig = boardSig();
  }

  async function cloudPullEntries() {
    if (!syncReady() || boardWriteFlight) return false;
    var ctx=rmScope(); if (!ctx) return false;
    var read=++entryReadStarted, rows=[], seen=new Set(), total=null, PAGE=500;
    function current() {
      return rmCurrent(ctx) && !boardWriteFlight && read>=entryReadApplied;
    }
    // R3C: the scoped PK is (user_id, board_id, item_key). Count the
    // complete filtered relation; a short page is not proof of absence.
    // Accumulate only temporary rows until the exact total is verified.
    var readIssue="Board refresh incomplete; previous local data kept.";
    try {
      // v224 (egress): an unchanged board is not downloaded again. The kept rows go through the same merge below.
      var kept=await boardRowsKept(ctx);
      if (!current()) return false;
      if (kept) kept.forEach(function (row) { rows.push(deep(row)); });
      while (!kept && current()) {
        var page=await rmQuery(ctx,ctx.client.from("weekly_focus_entries")
          .select(BOARD_COLS,{count:"exact"})
          .eq("user_id",ctx.owner).eq("board_id",ctx.board)
          .order("item_key",{ascending:true}).range(rows.length,rows.length+PAGE-1));
        if (!current()) return false;
        if (!page || page.error) throw (page && page.error) || new Error("Missing board page");
        if (!Array.isArray(page.data) || !Number.isSafeInteger(page.count) || page.count<0)
          throw new Error("Unverified board row count");
        if (total===null) total=page.count;
        if (page.count!==total || page.data.length>PAGE || rows.length+page.data.length>total)
          throw new Error("Board result changed during pagination");
        for (var row of page.data) {
          if (!taskObject(row) || row.user_id!==ctx.owner || row.board_id!==ctx.board ||
              typeof row.item_key!=="string" || !row.item_key ||
              Object.prototype.hasOwnProperty.call(Object.prototype,row.item_key) ||
              !taskObject(row.payload))
            throw new Error("Invalid board row or scope");
          if (seen.has(row.item_key)) throw new Error("Repeated board row during pagination");
          seen.add(row.item_key); rows.push(row);
        }
        if (rows.length===total) break;
        if (!page.data.length) throw new Error("Incomplete board page");
      }
      if (!current()) return false;
      if (!kept) boardRowsKeep(ctx,new Map(rows.map(function (row) { return [row.item_key,deep(row)]; }))); // a copy: the merge below edits its rows
    } catch(e) {
      if (current()) {
        OB_ERR=readIssue;
        console.warn("[wf] board refresh held; incomplete or unverified pages",e && e.message);
        updateCloudStatus();
      }
      return false;
    }
    try {
      // Even an exact empty response is suspicious for a known board.
      // A checkpoint-only cold open may not yet have a complete cache.
      if (!rows.length && (boardKnown("ent") || Object.keys(taskReadConfirmed()).length ||
          boardReadConfirmed())) { emptyWarn("board"); updateCloudStatus(); return false; }
      // A reconnect can reload a durable queue whose successful dequeue
      // was interrupted. Repair that transition before re-identifying it
      // as a pending edit in the cloud merge.
      if (outbox["entry:"+BOARD_ITEM]) {
        try { boardRestoreConfirmed(); }
        catch(e) { OB_ERR="Board confirmation recovery held; previous view kept."; updateCloudStatus(); return; }
      }
      if (rows.length >= PAGE) console.info("[wf] pulled " + rows.length + " verified entry rows (paged)");
      if (rows.length) SEEN.ent = true;
      var map = {}, remoteSubsBy = {}; TASK_LOCKS = {};
      rows.forEach(function (row) {
        // C6 journal rows are immutable server evidence, not editable board
        // entries or part of the task merge/outbox/export lifecycle.
        if (row.item_key.startsWith(RM_JOURNAL)) return;
        var p = row.payload; map[row.item_key] = p; TASK_LOCKS[row.item_key] = TaskData.writeIssue(p); remoteSubsBy[row.item_key] = normSubs(p.subtasks);
      });
      // A complete, non-fenced read can supersede an earlier confirmation.
      // Save its raw task state before pending edits/deletes overlay the map.
      var confirmedTaskRows=taskAcceptConfirmedRemote(map);
      weekAcceptRemote(map); overlayRecentWeeks(map);
      var REM = {}; REM[TL_ITEM] = map[TL_ITEM] ? deep(map[TL_ITEM]) : null; REM[IB_ITEM] = map[IB_ITEM] ? deep(map[IB_ITEM]) : null;   // v105: the cloud copy, before local overlays
      Object.keys(outbox).forEach(function (qk) {                 // pending local writes win (scalars); subtasks merged below
        if (qk.indexOf("entry:") === 0 && !TASK_LOCKS[outbox[qk].row.item_key] && outbox[qk].row.item_key !== BOARD_ITEM) {
          var op = outbox[qk], key = op.row.item_key, remote = map[key];
          if (op.method==="week-insert" || op.method==="week-draft") map[key]=weekPendingValue(key,remote,op);
          else map[key] = op.row.payload;
        }   // v104: the board row is merged per key below
        if (qk.indexOf("del:") === 0 && !TASK_LOCKS[qk.slice(4)]) { delete map[qk.slice(4)]; delete remoteSubsBy[qk.slice(4)]; }
      });
      // Before merging the legacy board, recover explicitly pending old
      // review notes without replacing the cloud's confirmed legacy notes.
      if (!recoverLegacyWeekIntent(map)) return;
      if (map[BOARD_ITEM]) {
        var pendingBoard=outbox["entry:"+BOARD_ITEM];
        if (pendingBoard && !boardOpValid(pendingBoard,false)) {
          OB_ERR="Pending board queue needs recovery; refresh held."; updateCloudStatus(); return;
        }
        try { boardAcceptConfirmedRemote(map[BOARD_ITEM]); }
        catch(e) { OB_ERR="Updated board metadata could not be stored; previous offline confirmation kept."; updateCloudStatus(); return; }
      }
      entryReadApplied=read; // never apply an older completed refresh over this one
      var recRows = {}, recLocal = { cvault: meta.cvault, cchats: meta.cchats }, recLegacy = {};   // v103
      Object.keys(map).forEach(function (k) { if (recKey(k)) { recRows[k] = map[k]; delete map[k]; delete remoteSubsBy[k]; } });
      if (map[BOARD_ITEM] && map[BOARD_ITEM].meta) recLegacy = { cvault: map[BOARD_ITEM].meta.cvault, cchats: map[BOARD_ITEM].meta.cchats };
      if (map[BOARD_ITEM]) {   // v104 (R4): per top-level key — a key with an unsent local change keeps the local value, every other key takes the cloud's
        var b = map[BOARD_ITEM], bRm = b.meta || {}, bNext = boardMerged(b);   // v221: merged per item, against the copy the queued edit was made on
        SNAP.meta = deep(bRm); SNAP.t = deep(Array.isArray(b.targetOrder) ? b.targetOrder : []); delete map[BOARD_ITEM];
        CONF.meta = deep(bRm); CONF.t = deep(SNAP.t); noteBoardBuild(b.b);   // v105
        if (bNext.t) targetOrder = bNext.t;
        meta = bNext.meta; boardU = b.u || 0;
      }
      delete meta.cvault; delete meta.cchats; recApply(recRows, recLocal, recLegacy);   // v103
      SNAP.meta = SNAP.meta || {}; SNAP.meta.cvault = deep(meta.cvault); SNAP.meta.cchats = deep(meta.cchats);
      var bQ = outbox["entry:" + BOARD_ITEM];   // v104: the queued board write now carries the cloud's other keys, so it can't overwrite them
      if (bQ && bQ.row && boardOpValid(bQ,false)) {
        bQ.row.payload=deep({targetOrder:targetOrder,meta:boardMetaOut(),u:Date.now(),b:bQ.row.payload.b});
        bQ.row.updated_at=nowISO(); bQ.boardOpId=crypto.randomUUID(); saveOutbox();
      }
      CONF.meta = CONF.meta || {};
      if (!boardPulled && HELD.dk && Object.keys(HELD.dk).length) {   // v105: a pre-pull edit lands on top of the pulled board — merged three-way
        Object.keys(HELD.dk).forEach(function (k) { var h = HELD.dk[k], l = h.v, c = k === "__t" ? targetOrder : meta[k], m = k === "__t" ? mergeTargets(h.base, l, c) : merge3Value(h.base, l, c); if (k === "__t") targetOrder = m; else meta[k] = m; });
        delete HELD.dk; saveHeld(); boardDirty = true;
      }
      var cmo = $("cloudModal"); if (cmo && cmo.classList.contains("open")) setTimeout(paintTrash, 0);   // v105: the Deleted list refreshes while the panel is open
      var wasPulled = boardPulled; boardPulled = true;
      akRestorePurchaseReplies(); // durable Cost decisions survive a stale board/cache snapshot
      if (!wasPulled && boardDirty) { boardDirty = false; cloudPushBoard(); }   // v100: a pre-pull edit goes up only now, on top of the real meta
      recSync();   // v103: push records made here before the pull + any being moved off an old board row
      Object.keys(map).forEach(function (k) {                     // union-merge subtasks: remote ∪ local-current
        if (k === BOARD_ITEM || k.startsWith(WEEK_PREFIX)) return;
        // Keep the raw payload and unsent outbox intact; never normalize-and-write an
        // ambiguous or newer task format merely because this device pulled it.
        if (taskWriteIssue(k, map[k])) return;
        var remoteBase = map[k], coordinated = /^(app|study|office):/.test(k) && rmItemKey(k);
        // Do not turn a pending snapshot or a pre-completion cache into a new
        // implicit task intent. Explicit changes are rebased by the writer.
        if (coordinated && (rmPending(k) || Object.prototype.hasOwnProperty.call(confirmedTaskRows,k) || remoteBase[RM_MARKERS] || (entries[k] || {})[RM_MARKERS])) return;
        var remoteSubs = remoteSubsBy[k] || [];
        var merged = mergeSubs(remoteSubs, normSubs((entries[k] || {}).subtasks));
        map[k] = Object.assign({}, map[k], { subtasks: merged });
        if (subsDiffer(remoteSubs, merged)) cloudPushEntry(k, map[k], remoteBase, true);   // legacy convergence requires an unchanged baseline
      });
      entries = map; save();
      SNAP.tl = map[TL_ITEM] ? deep(map[TL_ITEM]) : SNAP.tl; SNAP.ib = map[IB_ITEM] ? deep(map[IB_ITEM]) : SNAP.ib;   // v102
      [TL_ITEM, IB_ITEM].forEach(function (hk) {   // v105: an unsent Timeline / Inbox edit (pre-pull, or from before a reload) is merged three-way on top of the cloud list
        var hs = hk === TL_ITEM ? "tl" : "ib", f = blobField(hk);
        CONF[hs] = REM[hk];
        if (!HELD[hs] || outbox["entry:" + hk]) return;
        var held = HELD[hs], merged = merge3((held.base || {})[f], (held.v || {})[f], (REM[hk] || {})[f]);
        entries[hk] = Object.assign({}, REM[hk], held.v, { u: Date.now() }); entries[hk][f] = merged;
        heldClear(hs); save(); cloudPushEntry(hk, entries[hk]);
      });
      saveCache();   // v105
      setTimeout(autoExport, 1500);   // v102: daily backup file (desktop)
      // Only touch the DOM when the board actually changed — otherwise the 15s
      // poll / tab-return needlessly rebuilds everything and flashes. Animate the
      // entrance only on the first load, never on a routine background sync.
      if (firstPull || boardSig() !== lastCloudSig) {
        if (firstPull) { firstPull = false; ENTER = true; }
        syncRender();
      }
      if (OB_ERR===readIssue) OB_ERR=null;
      updateCloudStatus(); return true;
    } catch (e) { updateCloudStatus(); return false; }
  }
  /* v224 (egress): one copy of the board's cloud rows, shared by the 15 s sync, Roadmap planning and the Command
     Centre bridge. A light list of item_key + updated_at decides whether it still matches; payloads are downloaded
     again only when it does not (or after an hour, for a row changed without a new updated_at). Every key is
     compared, not just the newest time: devices stamp updated_at themselves, and a deleted row must show too.
     Kept rows are never edited: callers that change rows take a copy. */
  var boardRows=null, BOARD_ROWS_MAX=3600000, BOARD_COLS="user_id,board_id,item_key,payload,updated_at";
  async function boardRowsRead(ctx,columns) {
    var rows=new Map(), total=null, PAGE=500;
    while (true) {
      var page=await rmQuery(ctx,ctx.client.from("weekly_focus_entries").select(columns,{count:"exact"})
        .eq("user_id",ctx.owner).eq("board_id",ctx.board)
        .order("item_key",{ascending:true}).range(rows.size,rows.size+PAGE-1));
      rmAssertScope(ctx);
      if (!page || page.error) throw (page && page.error) || new Error("Missing board page");
      if (!Array.isArray(page.data) || !Number.isSafeInteger(page.count) || page.count<0) throw new Error("Unverified board row count");
      if (total===null) total=page.count;
      if (page.count!==total || rows.size+page.data.length>total) throw new Error("Board result changed during pagination");
      page.data.forEach(function (row) {
        if (!taskObject(row) || typeof row.item_key!=="string" || !row.item_key || rows.has(row.item_key)) throw new Error("Invalid board row");
        rows.set(row.item_key,row);
      });
      if (rows.size===total) return rows;
      if (!page.data.length) throw new Error("Incomplete board page"); // a short read is never proof of deletion
    }
  }
  function boardRowsSig(rows) {   // null when a row has no time: such a read is used once and never kept
    var sig=[], ok=true; rows.forEach(function (row,key) { if (typeof row.updated_at!=="string" || !row.updated_at) ok=false; sig.push([key,row.updated_at]); });
    return ok ? JSON.stringify(sig) : null;
  }
  function boardRowsKeep(ctx,rows) {
    var sig=boardRowsSig(rows); boardRows=sig===null ? null : {ctx:ctx,at:Date.now(),sig:sig,rows:rows}; return rows;
  }
  async function boardRowsKept(ctx) {   // the kept rows if the cloud still matches them, else null; throws when it cannot tell
    var held=boardRows && rmCurrent(boardRows.ctx) && Date.now()-boardRows.at<BOARD_ROWS_MAX ? boardRows : null;
    return held && boardRowsSig(await boardRowsRead(ctx,"item_key,updated_at"))===held.sig ? held.rows : null;
  }
  async function boardRowsNow(ctx) {
    return (await boardRowsKept(ctx)) || boardRowsKeep(ctx,await boardRowsRead(ctx,BOARD_COLS));
  }
  // For wf-cc-bridge-v2.js. null = not signed in, or another board: the bridge then reads for itself.
  window.__wfBoardRows = async function (board) {
    var ctx=rmScope(); if (!ctx || ctx.board!==board) return null;
    return Array.from((await boardRowsNow(ctx)).values()).map(deep);
  };

  async function cloudPullInventory(force) {
    if (!syncReady()) return false;
    if (invFlight) return false;   // v221: an upload is checking and writing this row; the next pull reads the result
    var scope = boardScope, board = cloud.board, seq = invSeq;
    var scoped=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true,permit=scoped?rmScope():null;
    try {
      var query=sb.from("weekly_focus_inventory").select("apps,study,office,updated_at").eq("board_id", board);
      if(scoped)query=rmQuery(permit,query.eq("user_id",permit.owner));
      var r = await query.limit(1);
      if (scope !== boardScope||scoped&&!rmCurrent(permit)) return false;
      if (r.error) throw r.error;
      if (invFlight || (invPulled && seq !== invSeq)) return false;   // v221: the list changed here while this answer was on its way
      if (!(r.data || []).length && boardKnown("inv")) { emptyWarn("app list"); return false; }
      if ((r.data || []).length && (((r.data[0].apps || []).length) || ((r.data[0].study || []).length))) SEEN.inv = true;   // v106   // v106: never merge unsent edits against an untrusted empty list
      invPulled = true;
      var rows = r.data || [];
      if (HELD.inv || outbox.inv) {   // unsent app-list edits (pre-pull, still queued, or from before a reload) land on top of the cloud list, three-way
        var moved = invRebase(rows.length ? invDoc(rows[0]) : null);
        if (!outbox.inv && !STALE) { invTs = nowISO(); cloudPushInv(); }
        if (moved) { ENTER = true; syncRender(); refreshGroupLists(); }
        saveCache(); return true;
      }
      CONF.inv = rows.length ? deep(invDoc(rows[0])) : { apps: [], study: [], office: [] };   // v105
      SNAP.inv = { apps: CONF.inv.apps.length, study: CONF.inv.study.length };   // v102
      if (!rows.length) { saveCache(); return false; }
      var remoteTs = rows[0].updated_at || "";
      if (force || !invTs || (remoteTs && Date.parse(remoteTs) !== Date.parse(invTs))) {   // v221: any other stamp is another save — device clocks are not compared
        setInventory(rows[0].apps, rows[0].study, false);
        state.office = Array.isArray(rows[0].office) ? rows[0].office : []; rebuildIndex();
        invTs = remoteTs || nowISO();
        ENTER = true; syncRender(); refreshGroupLists();
      }
      saveCache(); return true;
    } catch (e) { return false; }
  }
  function initialSync() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true&&!legacyBoardRoute())return mountRevisionBoard();
    var origin=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED?legacyRoute:null;
    function stillHere(){return !origin||origin===legacyRoute&&legacyBoardRoute();}
    synced0 = true;
    loadOutbox();   // v104: unsent changes from before a reload go up after the first pull
    if (!localLoaded) {   // v105: show this device's copy right away (offline too); the pull below replaces it
      localLoaded = true;
      if (loadLocal()) { ENTER = true; refreshGroupLists(); renderAll(); try { renderChats(); } catch (e) {} updateCloudStatus(); }
    }
    // CLOUD-FIRST: a fresh device adopts the cloud copy; a device with local
    // data keeps it and seeds the cloud only if the board is empty.
    var fresh = !state.apps.length && !state.study.length && !state.office.length;
    return freshAuth().then(function () { if(stillHere())return cloudPullInventory(fresh); }).then(function(){if(stillHere())return cloudPullEntries();}).then(function(){if(stillHere())return cloudPullGroups();}).then(function(){if(stillHere())return flushOutbox();});   // v106: fresh token before the first read
  }
  /* ---- Akatsuki R010 · v86: requests live on the Wishlist (Routines tab) ----------------------
     IN  (Cost -> WF): request.created/changed land as wish items, id 'cost_' + request id, shop = preferred_shop
         (else Unsorted). Replies to Cost: tick -> done, un-tick -> open, delete -> cancelled.
     OUT (WF -> Cost): the ¥ badge publishes one purchase_request {id, items:[{name}], source:'own', preferred_shop?} (idempotent
         on the wish id). Cost replies pending | approved | rejected | logged; logged ticks the item.
         A missing route/kind marks the item 'blocked' (no retry loop); other failures retry every 30s.
     The v85 Life list app:cost-requests is migrated into the Wishlist once, then removed.
     Logging: ?akdebug in the URL or localStorage wf_ak_debug = "1". */
  var AK_KEY = "app:cost-requests", AK_FROM = "cost", AK_KIND = "request.created", AK_CHG = "request.changed";
  var AK_REPLY_BOX = "wf_ak_reply_outbox", AK_CUR = "wf_ak_reply_cursor";
  var AK_DEBUG = (function () { try { return /[?&]akdebug\b/.test(location.search) || localStorage.getItem("wf_ak_debug") === "1"; } catch (e) { return false; } })();
  function akLog() { if (AK_DEBUG) console.info.apply(console, ["[ak]"].concat([].slice.call(arguments))); }
  var akHub = null, akStop = null, akPoll = null, akTickStop = null, akReplyBusy = null, akPollBusy = null;
  var akPushBusy = new Set();
  function akSid(id) { return "cost_" + String(id); }
  function akTitle(p) {
    var t = String(p.item || "").trim() || "(untitled request)";
    var q = p.quantity != null ? Number(p.quantity) : null;
    if (q != null && !isNaN(q) && q !== 1) t += " \u00d7" + q + (p.unit ? " " + p.unit : "");
    else if (p.unit && q === 1) t += " (1 " + p.unit + ")";
    return t;
  }
  function akWish(id) { var hit = null; wishArr().forEach(function (w) { if (w.id === id) hit = w; }); return hit; }
  function akMeta(m) { m = m || {}; return { source: m.source || null, budget_cap: m.budget_cap != null ? m.budget_cap : null, currency: m.currency || null, expense_id: m.expense_id || null }; }
  function akNewWish(id, p, clock, addr) {
    var t = akTitle(p), shop = p.preferred_shop ? wishShopName(String(p.preferred_shop).trim()) : "";
    return { id: akSid(id), shop: shop, t: t, at: Date.now(), done: false,
      need: p.needed_by ? String(p.needed_by).slice(0, 10) : "", notes: p.notes ? String(p.notes) : "",
      ak: { dir: "in", id: String(id), addr: addr || null, t0: t, s0: shop, v: clock || "", meta: akMeta(p) } };
  }
  function akAddr(sid) { return { board_id: cloud.board || "my-week", doc: "wish", wish_id: sid }; }
  /* Ready = inventory + entries (incl. the __board row that carries meta.wish) pulled for this board. */
  function akNotReady() {
    if (!syncReady()) return "not signed in";
    if (!state || !Array.isArray(state.apps)) return "inventory.apps missing";
    if (!invPulled) return "inventory not pulled";
    if (firstPull) return "entries not pulled";
    return "";
  }
  function akSrcId(r) { var a = r.src_addr || {}; var id = a.id != null ? a.id : a.request_id; return id == null ? null : id; }
  function akRender() { try { renderAll(); renderWish(); renderHome(); } catch (e) { console.error("[ak] render after apply failed (data is applied)", e); } }
  /* v85 -> v86: Life 'Requests' subtasks become Wishlist items; the Life list is removed. */
  function akMigrateLife() {
    var e = entries[AK_KEY], inInv = state.apps.some(function (x) { return x.id === AK_KEY; });
    if (!e && !inInv) return;
    var n = 0;
    normSubs((e && e.subtasks) || []).forEach(function (x) {
      if (x.del || akWish(x.id)) return;
      var shop = x.loc ? wishShopName(String(x.loc).trim()) : "";
      var w = { id: x.id, shop: shop, t: x.t, at: x.u || Date.now(), done: !!x.done, doneAt: x.done ? (x.u || Date.now()) : null, need: x.when ? String(x.when).slice(0, 10) : "", notes: "" };
      if (String(x.id).indexOf("cost_") === 0) {
        var src = x.src || {}, m = src.meta || {};
        w.notes = m.notes ? String(m.notes) : "";
        w.ak = { dir: "in", id: String(src.id || String(x.id).slice(5)), addr: src.addr || null, t0: src.t0 || x.t, s0: shop, v: src.v || "", meta: akMeta(m) };
      }
      wishArr().push(w); n++;
    });
    saveWish();
    if (e) { delete entries[AK_KEY]; save(); cloudDeleteEntry(AK_KEY); }
    if (inInv) { state.apps = state.apps.filter(function (x) { return x.id !== AK_KEY; }); rebuildIndex(); saveInv(); }
    akLog("migrated " + n + " Life requests into the Wishlist");
    akRender();
  }
  function akOnCreated(r) {
    akLog("request.created in", { seq: r.seq, src_addr: r.src_addr, payload: r.payload });
    var wait = akNotReady(); if (wait) { akLog("seq " + r.seq + " deferred: " + wait); return { defer: wait }; }
    var id = akSrcId(r); if (id == null) throw new Error("request.created without src_addr.id");
    akMigrateLife();
    var sid = akSid(id);
    if (!akWish(sid)) { wishArr().push(akNewWish(id, r.payload || {}, r.src_clock, r.src_addr)); saveWish(); akRender(); }
    akLog("seq " + r.seq + " applied as " + sid);
    return { addr: akAddr(sid) };
  }
  function akOnChanged(r) {
    akLog("request.changed in", { seq: r.seq, src_addr: r.src_addr });
    var wait = akNotReady(); if (wait) { akLog("seq " + r.seq + " deferred: " + wait); return { defer: wait }; }
    var id = akSrcId(r); if (id == null) throw new Error("request.changed without src_addr.id");
    akMigrateLife();
    var p = r.payload || {}, sid = akSid(id), stamp = p.updated_at ? String(p.updated_at) : (r.src_clock || ""), w = akWish(sid);
    if (!w) {                                                                // changed arrived before created
      if (p.status === "cancelled") return { addr: akAddr(sid) };
      w = akNewWish(id, p, stamp, r.src_addr);
      if (p.status === "done") { w.done = true; w.doneAt = Date.now(); }
      wishArr().push(w); saveWish(); akRender(); return { addr: akAddr(sid) };
    }
    var a = w.ak || (w.ak = { dir: "in", id: String(id), t0: w.t, s0: w.shop || "", v: "", meta: {} });
    if (a.v && stamp && stamp <= a.v) return { addr: akAddr(sid) };        // older or same snapshot
    a.v = stamp;
    if (p.item != null) { var nt = akTitle(p); if (w.t === a.t0) w.t = nt; a.t0 = nt; }   // Cost owns the title until WF edits it
    if (p.preferred_shop !== undefined) { var ns = p.preferred_shop ? wishShopName(String(p.preferred_shop).trim()) : ""; if (String(w.shop || "") === String(a.s0 || "")) w.shop = ns; a.s0 = ns; }
    if (p.needed_by !== undefined) w.need = p.needed_by ? String(p.needed_by).slice(0, 10) : "";
    if (p.notes !== undefined) w.notes = p.notes ? String(p.notes) : "";
    if (p.expense_id != null) a.meta = Object.assign({}, a.meta || {}, { expense_id: p.expense_id });
    if (p.status === "done" && !w.done) { w.done = true; w.doneAt = Date.now(); }
    else if (p.status === "open" && w.done) { w.done = false; w.doneAt = null; }
    if (p.status === "cancelled") meta.wish = wishArr().filter(function (x) { return x.id !== sid; });
    saveWish(); akRender();
    return { addr: akAddr(sid) };
  }
  /* Malformed rows (explicit throw) reject; anything else unexpected defers to the next poll. */
  function akSafe(fn) {
    return async function (r) {
      try { return await fn(r); }
      catch (e) {
        if (/without src_addr/.test(e.message)) throw e;
        console.error("[ak] handler error \u2014 seq " + (r && r.seq) + " left pending", e);
        return { defer: "handler error: " + e.message };
      }
    };
  }
  // Local replies can be queued with an expired but stored authenticated
  // session. A last-UID hint alone is never sufficient.
  function akLocalScope() {
    var owner = signedIn() ? session.user.id : (offlineKnown() ? storedUid() : null);
    return owner && cloud && cloud.board ? {owner:owner,board:cloud.board,generation:boardScope} : null;
  }
  function akLocalCurrent(ctx) {
    var now=akLocalScope();
    return !!(ctx && now && ctx.owner===now.owner && ctx.board===now.board && ctx.generation===now.generation);
  }
  function akStorageKey(prefix,ctx) { return prefix+":scope:"+JSON.stringify([ctx.owner,ctx.board]); }
  function akReadBox(ctx) {
    if (!ctx) return [];
    var raw=localStorage.getItem(akStorageKey(AK_REPLY_BOX,ctx)), rows=raw==null?[]:JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error("Invalid owned reply queue; retained for recovery");
    return rows;
  }
  function akWriteBox(ctx,rows) { localStorage.setItem(akStorageKey(AK_REPLY_BOX,ctx),JSON.stringify(rows)); }
  /* akatsuki_reply matches src_addr by jsonb equality, so reply with Cost's exact original address. */
  async function akOrigAddr(msg,ctx) {
    rmAssertScope(ctx);
    if (msg.addr) return msg.addr;
    var r = await rmQuery(ctx,ctx.client.from("akatsuki_requests").select("seq,src_addr").eq("to_app", "wf").eq("from_app", AK_FROM).eq("kind", AK_KIND).order("seq", { ascending: false }).limit(500));
    rmAssertScope(ctx);
    if (r.error) throw r.error;
    var hit = (r.data || []).filter(function (row) { var a = row.src_addr || {}; var v = a.id != null ? a.id : a.request_id; return v != null && String(v) === String(msg.id); })[0];
    if (!hit) throw new Error("no hub row for cost id " + msg.id);
    return hit.src_addr;
  }
  async function akSend(msg,ctx,hub) {
    rmAssertScope(ctx);
    if (!hub || hub !== akHub) throw new Error("no current hub");
    var addr = await akOrigAddr(msg,ctx);
    rmAssertScope(ctx);
    var seq = await hub.reply(AK_FROM, AK_KIND, addr, { status: msg.status, at: msg.at });
    rmAssertScope(ctx);
    akLog("replied " + msg.status + " for cost " + msg.id + " (seq " + seq + ")");
    return seq;
  }
  async function akFlushReplies() {
    var ctx=rmScope(),hub=akHub;
    if (!ctx || !hub || !navigator.onLine || akReplyBusy) return;
    akReplyBusy=ctx;
    try {
      for (var msg of akReadBox(ctx)) {
        if (!rmCurrent(ctx) || hub!==akHub) break;
        if (!msg || msg.owner!==ctx.owner || msg.board!==ctx.board) continue;
        try {
          await akSend(msg,ctx,hub);
          if (!rmCurrent(ctx)) break;
          akWriteBox(ctx,akReadBox(ctx).filter(function (row) { return JSON.stringify(row)!==JSON.stringify(msg); }));
        } catch(e) { if (!rmCurrent(ctx)) break; console.warn("[ak] reply kept pending",e.message); }
      }
    } catch(e) { console.warn("[ak] could not read owned replies",e.message); }
    finally { if (akReplyBusy===ctx) akReplyBusy=null; }
  }
  function akReplyIn(w, status) {
    if (!w || !w.ak || w.ak.dir !== "in") return;
    var ctx=akLocalScope(); if (!ctx) { toast("Sign in before sending a Cost reply."); return; }
    var msg = { owner:ctx.owner,board:ctx.board,id: w.ak.id, addr: w.ak.addr || null, status: status, at: new Date().toISOString() };
    try {
      var box=akReadBox(ctx).filter(function (row) { return !(row && row.owner===ctx.owner && row.board===ctx.board && row.id===msg.id); });
      akWriteBox(ctx,box.concat([msg]));
    } catch(e) { toast("Could not keep the Cost reply on this device."); console.warn("[ak] reply storage failed",e.message); return; }
    akFlushReplies();
  }
  /* ---- OUT: WF -> Cost · purchase_request (same route Sukkiri uses) ----
     One publish per item, idempotent on the wish id; no request.changed. Cost decides and replies
     {status: pending | approved | rejected | logged}. logged = bought -> ticks the item.
     A contract error (route/kind not declared) stops the retry loop; anything else retries every 30s. */
  var AK_PR = "purchase_request", AK_PR_CUR = "wf_ak_pr_cursor", AK_PR_LOG = "wf_ak_pr_replies_v1";
  /* Request id = wish id while a request is open; a re-send after Cost answered (rejected/logged/cancelled)
     or after a withdraw bumps ak.rev -> '<wish-id>-2', '-3'… so the hub opens a fresh row instead of landing on the old one.
     Only a manual retry of a 'blocked' send keeps the same id. */
  var AK_ANSWERED = { rejected: 1, logged: 1, cancelled: 1 };
  function akReqId(w) { var r = w.ak && w.ak.rev; return r ? w.id + "-" + (r + 1) : w.id; }
  function akOutAddr(w) { return { board_id: cloud.board || "my-week", item_key: "wish", sub_id: akReqId(w) }; }
  async function akPush(w, quiet) {
    var a = w && w.ak; if (!a || a.dir !== "out" || !a.on || a.pub) return;
    var local=akLocalScope(); if (!local) return;
    // Older board-owned wish intents have known ownership through the board,
    // unlike the legacy global transport queue. Never retry another scope.
    if ((a.owner && a.owner!==local.owner) || (a.board && a.board!==local.board)) return;
    a.owner=local.owner; a.board=local.board;
    // A reply proves this request reached Cost. Retrying its earlier publish
    // must not replace the decision with a transport-only pending/sent label.
    var replySeq=akPurchaseSeq(a.rseq,true);
    if (replySeq===null) return;
    if (replySeq>0) { a.pub=true; a.pend=false; saveWish(); akRender(); return; }
    var rid = akReqId(w), p = { id: rid, items: [{ name: w.t }], source: "own" };
    var addr=akOutAddr(w),hub=akHub,ctx=rmScope();
    var busyKey=JSON.stringify([local.owner,local.board,local.generation,rid]);
    if (akPushBusy.has(busyKey)) return;
    if (String(w.shop || "").trim()) p.preferred_shop = String(w.shop).trim();
    a.st="pending"; a.pend=true; saveWish();
    if (!ctx || !hub) { akRender(); if (!quiet) toast("Saved — sends to Cost once you’re signed in"); return; }
    akPushBusy.add(busyKey);
    function current() { return rmCurrent(ctx) && hub===akHub && akWish(w.id)===w && w.ak===a && a.on && akReqId(w)===rid; }
    try {
      var result = await hub.publish({ to: AK_FROM, kind: AK_PR, addr: addr, payload: p, key: "wf:" + AK_PR + ":" + rid });
      if (!current()) return;
      if (akPurchaseSeq(a.rseq,true)>replySeq) { a.pub=true; a.pend=false; }
      else if (result && result.status === "queued") { if (!quiet) toast("Offline — sends to Cost when back online"); }
      else { a.pub = true; a.pend = false; if (akPurchaseSeq(a.rseq,true)===replySeq) a.st = "sent"; akLog("sent " + AK_PR + " " + rid + " → cost", result && (result.seq || result.status)); if (!quiet) toast("Sent to Cost"); }
    } catch (e) {
      if (!current()) return;
      if (akPurchaseSeq(a.rseq,true)>replySeq) { a.pub=true; a.pend=false; }
      else if (/does not declare|no route/.test(e.message)) { a.st = "blocked"; a.pend = false; console.warn("[ak] " + AK_PR + " wf → cost not open:", e.message); if (!quiet) toast("Akatsuki hasn’t opened WF → Cost yet"); }
      else { a.st = "pending"; a.pend = true; console.warn("[ak] send to Cost failed — will retry:", e.message); if (!quiet) toast("Couldn’t reach Cost — will retry"); }
    } finally { akPushBusy.delete(busyKey); }
    if (current()) { saveWish(); akRender(); }
  }
  function akEdit(w) { /* purchase_request has no change message; WF edits stay local */ }
  function akTick(w) { if (w && w.ak && w.ak.dir === "in") akReplyIn(w, w.done ? "done" : "open"); }
  function akRemoved(w) { if (w && w.ak && w.ak.dir === "in") akReplyIn(w, "cancelled"); }
  function akRetry() { wishArr().forEach(function (w) { if (w.ak && w.ak.dir === "out" && w.ak.on && !w.ak.pub && w.ak.pend) akPush(w, true); }); }
  function akYen(id) {
    var pv = pById(id); if (pv) { toast("From " + pSender(pv.pr) + " \u2014 Cost buys it (" + pStatus(pv.pr) + ")"); return; }
    var w = akWish(id); if (!w || !akLocalScope()) return;
    if (w.ak && w.ak.dir === "in") { toast("Requested by " + akSrcLabel(w) + " \u2014 Cost is buying it"); return; }
    if (w.done) { toast("Already bought"); return; }
    var a = w.ak;
    if (a && a.on && a.st === "blocked") { a.pend = true; akPush(w, false); return; }                 // manual retry, same id
    if (a && a.on && !AK_ANSWERED[a.st]) {                                                          // still open at Cost
      if (!confirm("Withdraw \u201c" + w.t + "\u201d from Cost? (Cost keeps its copy if already approved.)")) return;
      a.on = false; a.pub = false; a.pend = false; a.st = ""; saveWish(); akRender(); return;
    }
    var rev = a ? (a.rev || 0) + 1 : 0;                                    // any re-send (answered or withdrawn) -> new hub row
    w.ak = { dir: "out", on: true, pub: false, pend: false, st: "", rev: rev, stAt: new Date().toISOString() };
    akPush(w, false);
  }
  /* R2D: the reply journal and its cursor are one atomic local write. The
     legacy scalar is only a compatibility mirror, never proof of durability.
     Replay owns reply fields only; it cannot recreate a missing wish. */
  function akPurchaseSeq(value,zero) {
    if (zero && value==null) return 0;
    if (typeof value!=="number" && (typeof value!=="string" || !/^(0|[1-9]\d*)$/.test(value))) return null;
    var n=Number(value); return Number.isSafeInteger(n) && n>=(zero ? 0 : 1) ? n : null;
  }
  function akPurchaseCursor(ctx) {
    var raw=localStorage.getItem(akStorageKey(AK_PR_CUR,ctx)), seq=raw===null ? 0 : akPurchaseSeq(raw,true);
    if (seq===null) throw new Error("Invalid Cost reply cursor; preserved for recovery");
    return seq;
  }
  function akPurchaseCompletion(value) {
    return taskObject(value) && typeof value.hasAt==="boolean" &&
      (value.hasAt ? Object.prototype.hasOwnProperty.call(value,"at") &&
        (value.at===null || typeof value.at==="string" || typeof value.at==="number" && Number.isFinite(value.at)) : !Object.prototype.hasOwnProperty.call(value,"at"));
  }
  function akPurchaseRequest(ctx,address) {
    if (!taskObject(address) || address.board_id!==ctx.board) return null;
    var value=address.sub_id!=null ? address.sub_id : address.wish_id;
    if ((typeof value!=="string" && !(typeof value==="number" && Number.isSafeInteger(value))) || !String(value) ||
        address.sub_id!=null && address.wish_id!=null && String(address.sub_id)!==String(address.wish_id)) return null;
    return String(value);
  }
  function akReadPurchaseReplies(ctx) {
    if (!akLocalCurrent(ctx)) throw new Error("Cost reply scope changed");
    akPurchaseCursor(ctx); // do not replace malformed legacy evidence either
    var raw=localStorage.getItem(akStorageKey(AK_PR_LOG,ctx));
    if (raw===null) return {v:1,owner:ctx.owner,board:ctx.board,cursor:0,events:[]};
    var journal=JSON.parse(raw), seen=new Set();
    if (!taskObject(journal) || journal.v!==1 || journal.owner!==ctx.owner || journal.board!==ctx.board ||
        akPurchaseSeq(journal.cursor,true)!==journal.cursor || !Array.isArray(journal.events)) throw new Error("Invalid Cost reply journal; preserved for recovery");
    journal.events.forEach(function (event) {
      if (!taskObject(event) || akPurchaseSeq(event.seq,false)!==event.seq || event.seq>journal.cursor || seen.has(event.seq) ||
          typeof event.request!=="string" || !event.request || typeof event.status!=="string" || !event.status || typeof event.at!=="string" ||
          akPurchaseRequest(ctx,event.addr)!==event.request ||
          !taskObject(event.reply) || event.reply.status!==event.status || (event.reply.at==null ? "" : event.reply.at)!==event.at ||
          (event.status==="logged" ? !akPurchaseCompletion(event.completion) : event.completion!==null)) throw new Error("Invalid stored Cost reply; preserved for recovery");
      seen.add(event.seq);
    });
    return journal;
  }
  function akPurchaseWish(ctx,request) {
    var matches=(Array.isArray(meta.wish) ? meta.wish : []).filter(function (w) {
      return taskObject(w) && (typeof w.id==="string" || typeof w.id==="number" && Number.isSafeInteger(w.id)) && !!String(w.id) &&
        taskObject(w.ak) && w.ak.dir==="out" && String(akReqId(w))===request;
    });
    if (matches.length!==1) return null;
    var w=matches[0], a=w.ak;
    return (!a.owner || a.owner===ctx.owner) && (!a.board || a.board===ctx.board) ? w : null;
  }
  function akApplyPurchaseReplies(ctx,journal) {
    if (!akLocalCurrent(ctx) || STALE || previewSync) return false;
    var dirty=false;
    journal.events.slice().sort(function (a,b) { return a.seq-b.seq; }).forEach(function (event) {
      var w=akPurchaseWish(ctx,event.request), seq=w && akPurchaseSeq(w.ak.rseq,true);
      if (!w || seq===null || seq>=event.seq || !["logged","approved","rejected","pending"].includes(event.status)) return;
      if (event.status==="logged") {
        if (!w.done) {
          w.done=true;
          if (event.completion.hasAt) w.doneAt=event.completion.at; else delete w.doneAt;
        }
        w.ak.st="logged";
      } else if (event.status==="approved") w.ak.st="approved";
      else if (event.status==="rejected") { w.ak.on=false; w.ak.pend=false; w.ak.st="rejected"; }
      else w.ak.st="sent";
      w.ak.pub=true; w.ak.pend=false; // every recognized reply proves delivery
      w.ak.rat=event.at; w.ak.rseq=event.seq; dirty=true;
      akLog("cost " + event.status + " for " + w.id);
    });
    if (dirty) taskFencePulls();
    return dirty;
  }
  function akPurchaseRepliesAvailable() {
    try { var ctx=akLocalScope(); return !!(ctx && akReadPurchaseReplies(ctx).events.length); }
    catch (e) { OB_ERR="Cost reply recovery could not be read; saved evidence kept."; return false; }
  }
  function akRestorePurchaseReplies() {
    var ctx=akLocalScope(); if (!ctx) return false;
    try {
      var dirty=akApplyPurchaseReplies(ctx,akReadPurchaseReplies(ctx));
      if (dirty) saveWish();
      return dirty;
    } catch (e) { OB_ERR="Cost reply recovery could not be applied; saved evidence kept."; console.warn("[ak] reply recovery held",e.message); return false; }
  }
  /* Cost's decisions on purchase_requests WF sent. A new journal replays from
     zero once; per-request rseq protects already applied decisions/user undo. */
  async function akPollReplies() {
    var ctx=rmScope(),hub=akHub;
    if (!ctx || !hub || akNotReady() || akPollBusy || STALE || previewSync) return;
    akPollBusy=ctx;
    try {
      var journal=akReadPurchaseReplies(ctx), since=journal.cursor;
      // Retry durable effects even if the next network poll is interrupted.
      if (akApplyPurchaseReplies(ctx,journal)) { saveWish(); akRender(); }
      var rows=await hub.replies(AK_PR,since);
      if (!rmCurrent(ctx) || hub!==akHub) return;
      if (!Array.isArray(rows)) throw new Error("Invalid Cost reply batch");
      var events=new Map(journal.events.map(function (event) { return [event.seq,event]; })), max=since;
      rows.forEach(function (r) {
        if (!taskObject(r)) throw new Error("Invalid Cost reply row");
        var seq=akPurchaseSeq(r.reply_seq,false), ad=r.src_addr, rp=r.reply;
        if (seq===null) throw new Error("Invalid Cost reply sequence");
        if (typeof ad==="string") ad=JSON.parse(ad);
        if (!taskObject(ad) || typeof ad.board_id!=="string" || !ad.board_id) throw new Error("Invalid Cost reply address");
        max=Math.max(max,seq);
        if (ad.board_id!==ctx.board) return;
        if (typeof rp==="string") rp=JSON.parse(rp);
        var wid=akPurchaseRequest(ctx,ad);
        if (wid===null ||
            !taskObject(rp) || typeof rp.status!=="string" || !rp.status || rp.at!=null && typeof rp.at!=="string") throw new Error("Invalid Cost reply content");
        var event={seq:seq,request:String(wid),status:rp.status,at:rp.at || "",addr:deep(ad),reply:deep(rp)}, old=events.get(seq);
        if (old) {
          var identity=Object.assign({},old); delete identity.completion;
          if (!rmSame(identity,event)) throw new Error("Conflicting Cost replies share a sequence; retained for review");
          return; // reuse the original completion, including after manual undo
        }
        var w=akPurchaseWish(ctx,event.request);
        event.completion=event.status!=="logged" ? null : w && w.done ?
          (Object.prototype.hasOwnProperty.call(w,"doneAt") && w.doneAt!==undefined ? {hasAt:true,at:w.doneAt} : {hasAt:false}) : {hasAt:true,at:Date.now()};
        if (event.completion && !akPurchaseCompletion(event.completion)) throw new Error("Cost completion time needs review");
        events.set(seq,event);
      });
      var next={v:1,owner:ctx.owner,board:ctx.board,cursor:max,events:Array.from(events.values()).sort(function (a,b) { return a.seq-b.seq; })};
      if (!rmCurrent(ctx) || hub!==akHub) return;
      if (!rmSame(journal,next) || localStorage.getItem(akStorageKey(AK_PR_LOG,ctx))===null) {
        localStorage.setItem(akStorageKey(AK_PR_LOG,ctx),JSON.stringify(next));
      }
      if (!rmCurrent(ctx) || hub!==akHub) return;
      if (akApplyPurchaseReplies(ctx,next)) { saveWish(); akRender(); }
      if (max>akPurchaseCursor(ctx)) localStorage.setItem(akStorageKey(AK_PR_CUR,ctx),String(max));
    } catch (e) {
      if (rmCurrent(ctx) && hub===akHub) { OB_ERR="Cost reply confirmation pending; saved replies and cursor kept."; console.warn("[ak] purchase replies held",e.message); }
    } finally { if (akPollBusy===ctx) akPollBusy=null; }
  }
  /* ---- badges ---- */
  function akSrcLabel(w) { var s = w.ak && w.ak.meta && w.ak.meta.source; s = s ? String(s) : "Cost"; return s.charAt(0).toUpperCase() + s.slice(1); }
  function akState(w) {
    var a = w.ak; if (!a) return "off"; if (a.dir === "in") return "in";
    if (!a.on) return a.st === "rejected" ? "rejected" : "off";
    if (a.st === "blocked") return "blocked"; if (a.pend || !a.pub) return "pending";
    return a.st === "logged" ? "logged" : a.st === "approved" ? "approved" : "sent";
  }
  var AK_LBL = { off: "\u00a5", sent: "\u00a5 sent", approved: "\u00a5 approved", logged: "\u00a5 logged", pending: "\u00a5 waiting", blocked: "\u00a5 blocked", rejected: "\u00a5 rejected" };
  var AK_TIP = { off: "Send to Cost", sent: "Sent to Cost \u2014 waiting for a decision \u00b7 tap to withdraw", approved: "Cost approved it \u2014 tap to withdraw", logged: "Cost logged the purchase", pending: "Sending to Cost\u2026 retrying", blocked: "WF \u2192 Cost route not open in Akatsuki \u2014 tap to retry", rejected: "Cost rejected it \u2014 tap to send again as a new request" };
  var P_ST = { pending: "", approved: " \u00b7 approved", logged: " \u00b7 logged", rejected: " \u00b7 rejected" };
  function akBadge(w) {
    if (w && w.ext) {
      var st = pStatus(w.pr), fresh = st === "pending" && !w.pr.plan_shop;
      return '<span class="wak ext ' + st + (fresh ? " new" : "") + '" role="button" data-hact="wyen" data-hkey="' + esc(w.id) + '" title="From ' + esc(pSender(w.pr)) + ' \u00b7 Cost buys it">' + esc(pSender(w.pr)) + (fresh ? " \u00b7 new" : P_ST[st] || "") + '</span>';
    }
    var s = akState(w);
    if (s === "in") return '<span class="wak in" role="button" data-hact="wyen" data-hkey="' + esc(w.id) + '" title="Requested via Cost">' + esc(akSrcLabel(w)) + '</span>';
    return '<span class="wak ' + s + '" role="button" data-hact="wyen" data-hkey="' + esc(w.id) + '" title="' + AK_TIP[s] + '">' + AK_LBL[s] + '</span>';
  }
  // Do not inspect, purge, relabel or flush the legacy unowned transport.
  // Dispose listeners and UI on every scope transition.
  function akReset() {
    if (akStop) akStop(); akStop=null;
    if (akTickStop) akTickStop(); akTickStop=null;
    clearInterval(akPoll); akPoll=null;
    clearTimeout(rmT); rmT=null;
    rmBusy=false; rmBlocked={}; rmErr={}; rmDoneLogged=false; rmFairness=null; boardRows=null;
    akReplyBusy=null; akPollBusy=null; akPushBusy.clear();
    if (window.wf) {
      if (window.wf.banner) window.wf.banner.stop();
      window.wf.banner=null; window.wf.hub=null; window.wf.purchases=null;
    }
    akHub=null; window.__wfAk=null;
    PB={rows:[],shops:null,shAt:0,at:0,busy:false,err:"",views:{},closed:{},review:null,planBusy:false};
    WISH_SEL=null; P_SELECT=null; P_DRAG=null; P_MOVE=null; WS_MOVE=null; WS_DET=null;
  }
  function akStart() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())return;
    var origin=rmScope();
    if (akStop || typeof window.Akatsuki !== "function" || !origin) return;
    var capture=function () { return rmCurrent(origin) ? rmScope() : null; };
    akHub = window.Akatsuki(sb, "wf", { log: akLog, consumeContext: capture, consumeCurrent: rmCurrent, outboundContext:capture, outboundCurrent:rmCurrent,
      outboundValidate:rmValidatePublication, outboundAccepted:rmAcceptPublication });
    var hub=akHub;
    window.wf = window.wf || {}; window.wf.hub = hub;
    if (typeof window.WfPurchases === "function") window.wf.purchases = window.WfPurchases(sb, hub, {context:capture,current:rmCurrent});
    else console.warn("[ak] wf-purchase-adapter.js not loaded — Wishlist shows WF items only");
    akLog("listening as wf on board " + cloud.board);
    window.__wfAk = hub;
    akStop = hub.listen({ "request.created": akSafe(akOnCreated), "request.changed": akSafe(akOnChanged),
      "task.done": akSafe(function (r) { return rmApply(r, "done"); }), "task.skipped": akSafe(function (r) { return rmApply(r, "lat"); }) }, 30000);
    if (typeof window.AkatsukiBanner === "function" && !window.wf.banner) {
      try { var tb = document.querySelector(".htabbar"), tbh = tb && tb.offsetHeight ? tb.offsetHeight : 64;
        window.wf.banner = window.AkatsukiBanner(sb, "wf", { hub:hub,current:()=>rmCurrent(origin),storageKey:akStorageKey("akatsuki_banner_wf",origin),roadmapUrl: (window.WF_CONFIG && WF_CONFIG.roadmapUrl) || null, bottom: tbh + 8, reserve: true, log: akLog }); window.wf.banner.start(); }
      catch (e) { console.warn("[ak banner] not started", e.message); }
    }
    ctxLoad();
    var tick = function () {
      if (!rmCurrent(origin) || hub!==akHub || akNotReady()) return;
      akMigrateLife(); akFlushReplies(); akRetry();
      Promise.resolve(hub.flush()).catch(function (e) { console.warn("[ak] outbox flush failed", e.message); }).then(function () { if (rmCurrent(origin) && hub===akHub) rmSync(); });
      akPollReplies().catch(function (e) { console.warn("[ak] reply poll failed", e.message); });
      if (!PB.at || (document.visibilityState === "visible" && pWishlistOpen())) pRefresh();
    };
    var visible=function () { if (document.visibilityState === "visible") tick(); };
    tick(); akPoll = setInterval(tick, 30000);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", visible);
    akTickStop=function () { window.removeEventListener("online",tick);document.removeEventListener("visibilitychange",visible); };
  }
  /* ---- v97 (R022): WF -> Roadmap · task.upsert for every app: / study: / office: subtask ----
     One row per subtask, sent only when its payload changed (hash gate per board, per device).
     A subtask whose item was deleted goes out once more as del:true. At most 50 per run; the 30 s tick continues.
     v98: the hub client returns { status:'queued', error } instead of throwing on a non-contract error — that is
     NOT a send. Only a row with a seq (or a non-queued status) is marked seen. The hub outbox is flushed every tick.
     The seen cache moved to _v2 so every subtask is backfilled once more after this fix. */
  var RM_SKIP = { __board: 1, __timeline: 1, __inbox: 1 }, RM_SEEN = "wf_rm_task_seen_v3", rmBlocked = {}, rmBusy = false, rmT = null, rmDoneLogged = false, rmErr = {};
  function rmItemKey(k) { return !!k && !RM_SKIP[k] && k !== AK_KEY && /^(app|study|office):/.test(k); }
  /* v98.3 (R022 after STEP2b): title only, trimmed. A legacy hash (old {t,title} shape) counts as already sent,
     so dropping t does not resend the backfill. A blank title is never published: skipped, or del:true if it went out before. */
  function rmLegacyHash(p) { var o = { id: p.id, t: p.title, title: p.title }; Object.keys(p).forEach(function (k) { if (k !== "id" && k !== "title") o[k] = p[k]; }); return JSON.stringify(o); }
  function rmDelPayload(old) {
    var clock=Number(old.u || 0);
    if (!Number.isSafeInteger(clock) || clock<0 || clock===Number.MAX_SAFE_INTEGER) throw new Error("Roadmap deletion clock needs review");
    var p = Object.assign({}, old, { del: true, u: clock+1 });
    if (p.title == null) p.title = String(p.t || "").trim(); delete p.t; return p;
  }
  window.__wfSub = function (itemKey, subId) { var hit = null; normSubs((entries[itemKey] || {}).subtasks).forEach(function (s) { if (s.id === subId) hit = s; }); return hit ? { item: (entries[itemKey] || {}).name || itemKey, sub: hit } : "not found"; };
  /* v98.4: a subtask with nothing in it (no text, date, place, tag, context, source) is a leftover — delete it. */
  function rmSweepBlank() {
    var any = false;
    Object.keys(entries).forEach(function (k) {
      if (STALE || taskWriteIssue(k)) return;
      var arr = (entries[k] || {}).subtasks; if (!Array.isArray(arr) || !arr.length) return;
      var hit = false, out = normSubs(arr).map(function (s) {
        if (s.del || String(s.t || "").trim() || s.when || String(s.loc || "").trim() || String(s.tag || "").trim() || (s.ctx || []).length || s.src) return s;
        hit = true; return Object.assign({}, s, { del: true, u: Date.now() });
      });
      if (hit) { any = true; patch(k, { subtasks: out }); console.info("[wf] removed blank subtask(s) in " + k); }
    });
    if (any) { try { renderCols(); renderPulse(); renderFive(); } catch (e) {} }
  }
  function rmPayload(s) { return { id: s.id, title: String(s.t || "").trim(), done: !!s.done, ctx: s.ctx || [], urg: !!s.urg, dl: !!s.dl, lat: !!s.lat, latAt: s.latAt || 0, when: s.when ? String(s.when).slice(0, 10) : "", del: !!s.del, u: s.u || 0 }; }
  function rmSeenKey(ctx,key,id) { return JSON.stringify([ctx.board,key,String(id)]); }
  function rmPublicationPayload(p) {
    return taskObject(p) && (typeof p.id==="string" || typeof p.id==="number" && Number.isFinite(p.id)) && !!String(p.id) &&
      (typeof p.title==="string" || p.title==null && typeof p.t==="string") && (p.t==null || typeof p.t==="string") &&
      ["done","urg","dl","lat","del"].every(function (k) { return typeof p[k]==="boolean"; }) &&
      Array.isArray(p.ctx) && p.ctx.every(function (x) { return typeof x==="string"; }) && typeof p.when==="string" &&
      Number.isSafeInteger(p.u) && p.u>=0 && Number.isSafeInteger(p.latAt) && p.latAt>=0 &&
      Object.keys(p).every(function (k) { return ["id","title","t","done","ctx","urg","dl","lat","latAt","when","del","u"].includes(k); });
  }
  function rmReadSeen(ctx) {
    rmAssertScope(ctx);
    var raw=localStorage.getItem(akStorageKey(RM_SEEN,ctx)), saved=JSON.parse(raw===null ? "{}" : raw), rows={};
    if (!taskObject(saved)) throw new Error("Roadmap publication history could not be read; preserved for recovery");
    Object.keys(saved).forEach(function (key) {
      var o=saved[key], p=o && (o.source || o.p);
      if (!taskObject(o) || !rmItemKey(o.k) || !rmPublicationPayload(p) ||
          (o.source!=null && !rmPublicationPayload(o.source)) ||
          (o.p!=null && (!rmPublicationPayload(o.p) || String(o.p.id)!==String(p.id))) ||
          (o.h!=null && (typeof o.h!=="string" || !o.p || o.h!==JSON.stringify(o.p) && o.h!==rmLegacyHash(o.p)))) throw new Error("Invalid Roadmap publication history; preserved for recovery");
      var address=rmSeenKey(ctx,o.k,p.id);
      if (key!==address && key!==ctx.board+"|"+o.k+"|"+p.id) throw new Error("Roadmap publication address mismatch");
      // Read old scoped delimiter keys, but never remove or overwrite them.
      // Tuple keys cannot collide when an item/subtask ID itself contains '|'.
      if (!rows[address] || key===address) rows[address]=o;
    });
    return {saved:saved,rows:rows};
  }
  function rmSeen(ctx) { return rmReadSeen(ctx).rows; }
  function rmRecordPublication(ctx,key,p,accepted) {
    var state=rmReadSeen(ctx), address=rmSeenKey(ctx,key,p.id), old=state.rows[address] || {k:key};
    var next=Object.assign({},old,accepted ? {h:JSON.stringify(p),p:deep(p)} : {source:deep(p)});
    if (!rmSame(state.saved[address],next)) {
      state.saved[address]=next;
      localStorage.setItem(akStorageKey(RM_SEEN,ctx),JSON.stringify(state.saved));
    }
    return true;
  }
  function rmPublicationPending(key) {
    var stored=taskReadStoredQueue(); // malformed/unreadable queues hold publication too
    return rmPending(key) || !!(stored["entry:"+key] || stored["del:"+key]);
  }
  async function rmReadPublication(ctx,key) {
    var fence=entryReadApplied;
    function current() { return rmCurrent(ctx) && !STALE && !previewSync && !akNotReady() &&
      entryReadApplied===fence && !taskWriteIssue(key) && !rmPublicationPending(key); }
    if (!rmItemKey(key) || !current()) return null;
    var row=await rmRead(ctx,key);
    if (!current()) return null;
    if (row && (!taskObject(row.payload) || TaskData.writeIssue(row.payload))) throw new Error("Roadmap source needs a supported task format");
    return {row:row,current:current};
  }
  /* v223 (egress): planning uses the board's kept rows, one paged read instead of one request per item.
     This only plans. rmValidatePublication still reads the one row fresh before each publish. */
  function rmPlanSource(rows,key) {
    if (!rmItemKey(key) || taskWriteIssue(key) || rmPublicationPending(key)) return null;
    var row=rows.get(key) || null;
    if (row && (!taskObject(row.payload) || TaskData.writeIssue(row.payload))) throw new Error("Roadmap source needs a supported task format");
    return {row:row};
  }
  function rmProjection(ctx,key,id,row,seen) {
    var found=normSubs(row && row.payload.subtasks).find(function (s) { return String(s.id)===String(id); });
    if (found && String(found.t || "").trim()) return rmPayload(found);
    var old=seen[rmSeenKey(ctx,key,id)], previous=old && (old.source || old.p);
    if (!previous) return null;
    return previous.del ? deep(previous) : rmDelPayload(previous);
  }
  async function rmValidatePublication(ctx,p) {
    var a=p && p.src_addr;
    if (!a || p.from_app!=="wf" || p.to_app!=="rm" || p.kind!=="task.upsert" || a.board_id!==ctx.board ||
        !rmItemKey(a.item_key) || !rmPublicationPayload(p.payload) || String(a.sub_id)!==String(p.payload.id) ||
        p.src_clock!==String(p.payload.u)) return false;
    var source=await rmReadPublication(ctx,a.item_key);
    if (!source || !rmSame(p.payload,rmProjection(ctx,a.item_key,a.sub_id,source.row,rmSeen(ctx)))) return false;
    // The transport calls this synchronously in its address lane immediately
    // before RPC. A task commit/read or queued edit during the await invalidates
    // the proof. Persist the confirmed source before a possibly lost first reply.
    return function () {
      if (!source.current() || !rmSame(p.payload,rmProjection(ctx,a.item_key,a.sub_id,source.row,rmSeen(ctx)))) return false;
      return rmRecordPublication(ctx,a.item_key,p.payload,false);
    };
  }
  function rmAcceptedPublication(result) {
    return !!(result && ["pending","skipped","closed"].includes(result.status) &&
      (typeof result.seq==="number" ? Number.isSafeInteger(result.seq) && result.seq>0 : typeof result.seq==="string" && /^[1-9]\d{0,18}$/.test(result.seq)));
  }
  function rmAcceptPublication(ctx,p,result) {
    rmAssertScope(ctx);
    if (!rmAcceptedPublication(result)) return false;
    // Actual acceptance remains history even if a newer edit appeared while
    // sending. Merge into fresh storage before the exact transport row drains.
    return rmRecordPublication(ctx,p.src_addr.item_key,p.payload,true);
  }
  // R3D: rotate by stable address, not by the changing array index. The
  // cursor is scheduling-only, scoped to the active board generation.
  var rmFairness=null;
  function rmSoon() { clearTimeout(rmT); rmT = setTimeout(rmSync, 1500); }
  async function rmSync() {
    var ctx=rmScope(),hub=akHub;
    if (!ctx || !hub || rmBusy || STALE || akNotReady()) return;
    if (document.visibilityState === "hidden") return; // v223: no planning reads in the background; showing the tab runs a tick
    rmBusy = ctx;
    try {
      rmSweepBlank();
      var rows = await boardRowsNow(ctx);
      if (!rmCurrent(ctx) || hub!==akHub || STALE || previewSync || akNotReady()) return;
      var board = ctx.board, seen = rmSeen(ctx), jobs = [], n = 0, q = 0;
      var keys=new Set(Object.keys(entries).filter(rmItemKey));
      Object.keys(seen).forEach(function (key) { keys.add(seen[key].k); });
      for (var k of keys) {
        if (!rmCurrent(ctx) || hub!==akHub) return;
        try {
          var source=rmPlanSource(rows,k);
          if (!source) continue;
          var ids=new Set(normSubs(source.row && source.row.payload.subtasks).map(function (s) { return String(s.id); }));
          Object.keys(seen).forEach(function (key) { var o=seen[key]; if (o.k===k) ids.add(String((o.source || o.p).id)); });
          ids.forEach(function (id) {
            var key=rmSeenKey(ctx,k,id), p=rmProjection(ctx,k,id,source.row,seen), o=seen[key];
            if (p && (!o || (o.h!==JSON.stringify(p) && o.h!==rmLegacyHash(p)))) jobs.push({k:k,p:p});
          });
        } catch (e) { if (!rmCurrent(ctx) || hub!==akHub) return; console.warn("[rm] task source held for confirmation",k,e.message); }
      }
      if (!rmFairness || !rmCurrent(rmFairness.ctx)) rmFairness={ctx:ctx,last:null};
      var fairness=rmFairness;
      jobs.forEach(function(j){ j.address=rmSeenKey(ctx,j.k,j.p.id); });
      jobs.sort(function(a,b){ return a.address<b.address ? -1 : a.address>b.address ? 1 : 0; });
      var start=fairness.last===null ? 0 : jobs.findIndex(function(j){return j.address>fairness.last;});
      if (start<0) start=0;
      var attempts=0;
      for (var i=0; i<jobs.length && attempts<50; i++) {
        if (!rmCurrent(ctx) || hub!==akHub) return;
        var j=jobs[(start+i)%jobs.length], pre=j.k.split(":")[0];
        if (rmBlocked[pre]) continue;
        fairness.last=j.address; attempts++;
        try {
          var res = await hub.publish({ to: "rm", kind: "task.upsert", addr: { board_id: board, item_key: j.k, sub_id: j.p.id }, clock: j.p.u, payload: j.p });
          if (!rmCurrent(ctx) || hub!==akHub) return;
          if (!rmAcceptedPublication(res)) { if (!q++) console.warn("[rm] task.upsert not accepted — held in the hub outbox, retried next tick", res && res.error || "(unconfirmed)"); continue; }
          n++; // the transport durably recorded acceptance before dequeue
        } catch (e) {
          if (!rmCurrent(ctx) || hub!==akHub) return;
          if (e.contract || /unknown kind|does not declare|no route|missing required/.test(e.message || "")) { rmBlocked[pre] = 1; rmErr[e.code || "contract"] = (rmErr[e.code || "contract"] || 0) + 1; console.warn("[rm] task.upsert for " + pre + ": refused by the hub (contract) — retried next load", e.code, e.message); }
          else if (e.refused) { rmErr[e.code || "refused"] = (rmErr[e.code || "refused"] || 0) + 1; console.warn("[rm] task.upsert refused (" + e.code + ") — sign in again; retried next tick", e.message); }
          else console.warn("[rm] task.upsert failed — retried next tick", e.message);
        }
      }
      if (!rmCurrent(ctx) || hub!==akHub) return;
      if (!jobs.length && !rmDoneLogged) { rmDoneLogged = true; console.info("[rm] backfill done \u00b7 " + Object.keys(seen).length + " task.upsert rows sent from this device" + (Object.keys(rmErr).length ? " \u00b7 errors " + JSON.stringify(rmErr) : " \u00b7 no errors")); }
      if (n) console.info("[rm] published " + n + " task.upsert (" + attempts + " attempted this tick)");
    } catch (e) { if (rmCurrent(ctx) && hub===akHub) console.warn("[rm] publication held; history preserved",e.message); }
    finally { if (rmBusy===ctx) rmBusy=false; }
  }
  /* C6: a hub reply is a durable outcome, never a local optimistic patch.
     The existing flat-task writer remains in use. Journal rows use the
     existing owner/board/item PK; no new RPC, schema or pilot activation. */
  var RM_JOURNAL = "__rm_request:", RM_MARKERS = "wfRoadmapCommits";
  /* R3A: preserve accepted ordinary board metadata independently of the
     debounced full cache (which may not yet have inventory). The queue
     transition survives cold reopen. Vault/Chats bodies stay in their
     existing record storage or unsent migration outbox. */
  var boardWriteFlight = null;
  function boardConfirmOwner() {
    var owner=session && session.user ? session.user.id : (offlineKnown() ? storedUid() : null);
    return owner && owner===obUid() && cloud && cloud.board ? owner : null;
  }
  function boardConfirmedKey() {
    var owner=boardConfirmOwner();
    return owner ? "wf_board_confirmed:"+JSON.stringify([owner,cloud.board]) : null;
  }
  function boardPayloadValid(p) {
    return taskObject(p) && taskObject(p.meta) && Array.isArray(p.targetOrder);
  }
  function boardOpValid(op,requireId) {
    var owner=boardConfirmOwner(), row=op && op.row;
    return !!(owner && taskObject(op) && op.table==="weekly_focus_entries" &&
      (op.method==null || op.method==="upsert") && taskObject(row) &&
      row.board_id===cloud.board && row.item_key===BOARD_ITEM &&
      (row.user_id==null || row.user_id===owner) && boardPayloadValid(row.payload) &&
      Array.isArray(op.dk) && op.dk.every(function(k){return typeof k==="string" && !!k;}) &&
      new Set(op.dk).size===op.dk.length &&
      (!requireId && op.boardOpId==null || typeof op.boardOpId==="string" && /^[a-f0-9-]{36}$/.test(op.boardOpId)));
  }
  function boardSnapshot(p) {
    if (!boardPayloadValid(p)) throw new Error("Invalid board metadata snapshot; confirmation kept.");
    var m=deep(p.meta); delete m.cvault; delete m.cchats;
    return {meta:m,targetOrder:deep(p.targetOrder)};
  }
  function boardHasRecords(p) {
    return Object.prototype.hasOwnProperty.call(p.meta,"cvault") ||
      Object.prototype.hasOwnProperty.call(p.meta,"cchats");
  }
  function boardProof(op,requireId) {
    if (op===null) return null;
    if (!boardOpValid(op,requireId)) throw new Error("Board queue scope or format mismatch; kept unsent.");
    var clean=deep(op), records=boardHasRecords(clean.row.payload);
    delete clean.row.payload.meta.cvault; delete clean.row.payload.meta.cchats;
    // Every new or rebased operation has a distinct ID. Legacy migration
    // record bodies are retained only in the original unsent queue.
    return {op:clean,records:records};
  }
  function boardProofValid(proof) {
    return proof===null || taskObject(proof) && typeof proof.records==="boolean" &&
      boardOpValid(proof.op,true) && !boardHasRecords(proof.op.row.payload);
  }
  function boardReadConfirmed() {
    var key=boardConfirmedKey(); if (!key) return null;
    var raw=localStorage.getItem(key); if (raw===null) return null;
    var saved=JSON.parse(raw);
    if (!taskObject(saved) || saved.v!==1 || saved.owner!==boardConfirmOwner() || saved.board!==cloud.board ||
        !boardPayloadValid(saved.snapshot) || boardHasRecords(saved.snapshot) ||
        !boardProofValid(saved.before) || !boardProofValid(saved.after)) {
      throw new Error("Invalid board confirmation; original evidence kept for recovery.");
    }
    return saved;
  }
  function boardStoreConfirmed(saved) {
    var key=boardConfirmedKey();
    if (!key) throw new Error("Board confirmation scope unavailable; queue retained.");
    try { localStorage.setItem(key,JSON.stringify(saved)); }
    catch(e) { throw new Error("Confirmed board metadata could not be preserved on this device; queue retained."); }
  }
  function boardRestoreConfirmed() {
    var saved=boardReadConfirmed(); if (!saved) return null;
    var q="entry:"+BOARD_ITEM, memory=outbox[q] || null, durable=taskReadStoredQueue()[q] || null;
    var a=boardProof(memory,false), b=boardProof(durable,false);
    if ((!rmSame(a,saved.before) && !rmSame(a,saved.after)) ||
        (!rmSame(b,saved.before) && !rmSame(b,saved.after))) return saved;
    if (!rmSame(a,saved.after)) {
      if (!saved.after) delete outbox[q];
      else if (!saved.after.records) outbox[q]=deep(saved.after.op);
      else if (rmSame(b,saved.after)) outbox[q]=deep(durable);
      else throw new Error("Pending legacy board record migration needs recovery; queue retained.");
    }
    if (!rmSame(b,saved.after)) saveOutbox(); // transition covers a failed cleanup
    return saved;
  }
  function boardOverlayConfirmed(saved) {
    if (!saved) return;
    var chats=meta.cchats;
    meta=deep(saved.snapshot.meta);
    if (chats!==undefined) meta.cchats=chats;
    CONF.meta=deep(saved.snapshot.meta); CONF.t=deep(saved.snapshot.targetOrder);
    targetOrder=deep(CONF.t); SNAP.meta=deep(meta); SNAP.t=deep(targetOrder);
    SEEN.ent=true;
  }
  function boardAcceptConfirmedRemote(payload) {
    var saved=boardReadConfirmed(); if (!saved) return;
    var snapshot=boardSnapshot(payload);
    if (!rmSame(snapshot,saved.snapshot)) {
      saved.snapshot=snapshot;
      boardStoreConfirmed(saved);
    }
  }
  function boardConfirmWrite(op,submitted) {
    var q="entry:"+BOARD_ITEM, latest=outbox[q] || null;
    var before=boardProof(taskReadStoredQueue()[q] || null,true);
    var after=boardProof(latest===op ? null : latest,true);
    if (after && after.records && !rmSame(before,after))
      throw new Error("Newer legacy board record migration is not yet durable; queue retained.");
    boardStoreConfirmed({v:1,owner:boardConfirmOwner(),board:cloud.board,
      snapshot:boardSnapshot(submitted.row.payload),before:before,after:after});
    CONF.meta=deep(submitted.row.payload.meta); CONF.t=deep(submitted.row.payload.targetOrder);
  }

  function rmScope() {
    var scoped=typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true;
    return (!scoped||legacyNetworkReady()) && signedIn() && sb && session.access_token && cloud && cloud.board ?
      {generation:boardScope,owner:session.user.id,board:cloud.board,client:sb,token:session.access_token,...(scoped?{permit:legacyRoute}: {})} : null;
  }
  function rmCurrent(ctx) {
    return !!(ctx && signedIn() && ctx.generation === boardScope && ctx.owner === session.user.id &&
      ctx.board === cloud.board && ctx.client === sb&&
      (!(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true)||
       legacyNetworkReady()&&ctx.permit===legacyRoute&&ctx.token===session.access_token));
  }
  function rmAssertScope(ctx) {
    if (!rmCurrent(ctx)) throw new Error("Account or board changed");
  }
  function rmDefer(message) { return {defer:message}; }
  function rmIdentity(r,field,ctx) {
    var a = r && r.src_addr;
    if (typeof a === "string") { try { a=JSON.parse(a); } catch (e) { return null; } }
    var seq = r && r.seq;
    if (typeof seq === "number" && !Number.isSafeInteger(seq)) return null;
    seq = String(seq == null ? "" : seq);
    if (!/^[1-9]\d{0,18}$/.test(seq) || r.from_app !== "rm" || r.to_app !== "wf" ||
      r.kind !== (field === "done" ? "task.done" : "task.skipped") || (field !== "done" && field !== "lat") ||
      !a || typeof a.board_id !== "string" || !a.board_id || !rmItemKey(a.item_key) ||
      (typeof a.sub_id !== "string" && typeof a.sub_id !== "number") || !String(a.sub_id)) return null;
    var created = Date.parse(r.created_at), requested = Date.parse(r.payload && r.payload.at);
    if (!Number.isFinite(created) || !Number.isFinite(requested)) return null;
    return {seq:seq,kind:r.kind,board:a.board_id,item:a.item_key,sub:String(a.sub_id),
      createdAt:new Date(created).toISOString(),requestedAt:new Date(requested).toISOString()};
  }
  function rmSame(a,b) { return TaskData.canonical(a) === TaskData.canonical(b); }
  function rmAddress(ctx,key) { return {user_id:ctx.owner,board_id:ctx.board,item_key:key}; }
  function rmQuery(ctx,query) {
    rmAssertScope(ctx);
    return query.setHeader("Authorization","Bearer " + ctx.token);
  }
  async function rmRead(ctx,key,confirmedTask) {
    var result = await rmQuery(ctx,ctx.client.from("weekly_focus_entries").select("payload,updated_at").match(rmAddress(ctx,key)).maybeSingle());
    rmAssertScope(ctx);
    if (!result || result.error) throw new Error("Roadmap read failed");
    if (confirmedTask && (!Object.prototype.hasOwnProperty.call(result,"data") ||
        result.data!==null && (!taskObject(result.data) || !taskObject(result.data.payload))))
      throw new Error("Roadmap task confirmation returned an invalid snapshot.");
    return result.data || null;
  }
  function rmKey(intent,type) { return RM_JOURNAL + intent.seq + ":" + type; }
  function rmJournal(row,intent,type) {
    var p = row && row.payload;
    if (!p || p.format !== 1 || p.type !== type || !rmSame(p.intent,intent)) throw new Error("Roadmap journal identity mismatch");
    return p;
  }
  async function rmStore(ctx,key,payload) {
    // Do not update a prior claim or reply even after a lost response.
    var result = await rmQuery(ctx,ctx.client.from("weekly_focus_entries").upsert(
      Object.assign(rmAddress(ctx,key),{payload:payload,updated_at:nowISO()}),
      {onConflict:"user_id,board_id,item_key",ignoreDuplicates:true}));
    rmAssertScope(ctx);
    if (result.error) throw new Error("Roadmap journal write failed");
    var row = await rmRead(ctx,key);
    if (!row) throw new Error("Roadmap journal was not confirmed");
    return row;
  }
  async function rmHash(payload) {
    var bytes = new TextEncoder().encode(TaskData.canonical(payload));
    var digest = await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(digest),function (b) { return b.toString(16).padStart(2,"0"); }).join("");
  }
  function rmPending(key) { return !!(outbox["entry:"+key] || outbox["del:"+key]); }

  /* R1D: ordinary flat-task writes carry the snapshot the user actually edited.
     Never replace a row merely because a newer local clock or queued snapshot
     exists. Both writers use the existing owner/board PK and exact JSONB CAS. */
  function taskHasBase(op) { return Object.prototype.hasOwnProperty.call(op,"taskBase"); }
  function taskQueueIntent(op,key,previous,automatic) {
    var pending = outbox["entry:"+key] || outbox["del:"+key];
    op.taskOpId = crypto.randomUUID();
    op.taskOwner = pending ? pending.taskOwner || obUid() : obUid();
    if (pending) {
      if (pending.taskAuto && !automatic) {
        // The user edited the displayed projection, not the older cloud
        // baseline. Keep the original automatic proposal intact, especially
        // for pre-R2A queues that may already contain mixed user changes.
        op.taskCarry = deep(pending);
        if (previous !== undefined) op.taskBase = deep(previous);
      } else {
        if (taskHasBase(pending)) op.taskBase = deep(pending.taskBase);
        if (pending.taskCarry) op.taskCarry = deep(pending.taskCarry);
        if (pending.taskAuto) op.taskAuto = true;
      }
    } else if (previous !== undefined) {
      op.taskBase = deep(previous);
      if (automatic) op.taskAuto = true;
    }
  }
  /* R2B: localStorage cannot atomically replace the board cache and outbox.
     One scoped checkpoint retains the accepted raw state (null is deletion)
     and the exact queue transition before any confirmed intent is removed.
     It is offline recovery state, not a new cloud writer or revision token. */
  function taskConfirmedKey() {
    var owner = obUid();
    return owner && cloud && cloud.board ? "wf_task_confirmed:"+JSON.stringify([owner,cloud.board]) : null;
  }
  function taskObject(value) { return !!value && typeof value === "object" && !Array.isArray(value); }
  function taskQueuePair(queue,key) { return {entry:queue["entry:"+key] || null,del:queue["del:"+key] || null}; }
  function taskValidPair(pair,key) {
    return taskObject(pair) && Object.keys(pair).length===2 && ["entry","del"].every(function (slot) {
      if (!Object.prototype.hasOwnProperty.call(pair,slot)) return false;
      var op=pair[slot]; if (op===null) return true;
      var address=op && (slot==="del" ? op.match : op.row);
      return taskObject(op) && op.table==="weekly_focus_entries" &&
        (slot==="del" ? op.method==="delete" : op.method==null || op.method==="upsert") &&
        taskObject(address) && address.item_key===key && address.board_id===cloud.board &&
        (address.user_id==null || address.user_id===obUid()) &&
        (op.taskOwner==null || op.taskOwner===obUid()) &&
        (op.taskOpId==null || (typeof op.taskOpId==="string" && /^[a-f0-9-]{36}$/.test(op.taskOpId))) &&
        (slot==="del" || taskObject(address.payload));
    });
  }
  function taskReadStoredQueue() {
    var key=obKey(); if (!key) throw new Error("Task queue scope is unavailable");
    var raw=localStorage.getItem(key), queue=JSON.parse(raw===null ? "{}" : raw);
    if (!taskObject(queue)) throw new Error("Invalid stored task queue");
    return queue;
  }
  function taskReadConfirmed() {
    var key=taskConfirmedKey(); if (!key) return {};
    var raw=localStorage.getItem(key); if (raw===null) return {};
    var saved=JSON.parse(raw);
    if (!taskObject(saved) || saved.v!==1 || saved.owner!==obUid() || saved.board!==cloud.board || !taskObject(saved.rows)) {
      throw new Error("Task confirmation scope or format mismatch");
    }
    Object.keys(saved.rows).forEach(function (key) {
      var row=saved.rows[key];
      if (!/^(app|study|office):/.test(key) || !rmItemKey(key) || !taskObject(row) ||
          !(row.payload===null || taskObject(row.payload)) ||
          !taskValidPair(row.before,key) || !taskValidPair(row.after,key)) {
        throw new Error("Invalid task confirmation record");
      }
    });
    return saved.rows;
  }
  function taskStoreConfirmed(rows) {
    var key=taskConfirmedKey(); if (!key) throw new Error("Task confirmation scope is unavailable");
    try { localStorage.setItem(key,JSON.stringify({v:1,owner:obUid(),board:cloud.board,rows:rows})); }
    catch (e) { throw new Error("Confirmed task could not be preserved on this device; queue retained."); }
  }
  function taskOverlayConfirmed(map,rows) {
    Object.keys(rows).forEach(function (key) {
      if (rows[key].payload===null) delete map[key];
      else map[key]=deep(rows[key].payload);
    });
  }
  function taskRestoreConfirmed() {
    var rows=taskReadConfirmed();
    if (!Object.keys(rows).length) return rows;
    var stored=taskReadStoredQueue(), persist=false;
    Object.keys(rows).forEach(function (key) {
      var row=rows[key], pair=taskQueuePair(outbox,key), durablePair=taskQueuePair(stored,key);
      // Match both slots together. A newly queued operation has a new ID and
      // must never be consumed by an older, otherwise identical confirmation.
      if (!rmSame(pair,row.before) && !rmSame(pair,row.after)) return;
      if (!rmSame(durablePair,row.before) && !rmSame(durablePair,row.after)) return;
      if (!rmSame(pair,row.after)) {
        ["entry","del"].forEach(function (slot) {
          if (row.after[slot]===null) delete outbox[slot+":"+key];
          else outbox[slot+":"+key]=deep(row.after[slot]);
        });
        taskOverlayConfirmed(entries,{[key]:row});
        if (!TaskData.writeIssue(row.payload)) {
          if (row.after.entry) entries[key]=deep(row.after.entry.row.payload);
          if (row.after.del) delete entries[key];
        }
      }
      if (!rmSame(durablePair,row.after)) persist=true;
    });
    if (persist) saveOutbox(); // checkpoint still covers a failed cleanup
    return rows;
  }
  function taskAcceptConfirmedRemote(map) {
    var rows=taskReadConfirmed(), changed=false;
    Object.keys(rows).forEach(function (key) {
      var payload=Object.prototype.hasOwnProperty.call(map,key) ? map[key] : null;
      if (!rmSame(rows[key].payload,payload)) { rows[key].payload=deep(payload); changed=true; }
    });
    if (changed) {
      try { taskStoreConfirmed(rows); }
      catch (e) { OB_ERR="Updated task state could not be stored; previous offline confirmation kept."; throw e; }
    }
    return rows;
  }
  function taskAdvancePending(latest,op) {
    // The user edited the submitted local view, not unseen remote fields.
    if (op.row && taskHasBase(latest)) {
      latest.taskBase=deep(op.row.payload);
      delete latest.taskAuto;
      if (latest.taskCarry && rmSame(latest.taskCarry,op.taskCarry || op)) delete latest.taskCarry;
    }
  }
  function taskAutoRecoveryKey(ctx,key) {
    return "wf_task_auto_recovery:"+JSON.stringify([ctx.owner,ctx.board,key]);
  }
  function taskArchiveCarry(ctx,key,carry) {
    rmAssertScope(ctx);
    var address=carry && carry.row;
    if (!carry || carry.taskAuto!==true || carry.table!=="weekly_focus_entries" ||
        !address || address.item_key!==key || address.board_id!==ctx.board ||
        (address.user_id!=null && address.user_id!==ctx.owner) ||
        (carry.taskOwner!=null && carry.taskOwner!==ctx.owner)) taskConflict();
    // A successfully separated intent must not silently consume the previous
    // automatic snapshot. Store its complete original queue record, once,
    // in the originating scope before any network mutation or dequeue.
    var storageKey=taskAutoRecoveryKey(ctx,key);
    try {
      var raw=localStorage.getItem(storageKey), rows=raw===null?[]:JSON.parse(raw);
      if (!Array.isArray(rows)) throw new Error("Invalid recovery archive");
      if (!rows.some(function(row){return rmSame(row,carry);})) {
        rows.push(deep(carry));
        localStorage.setItem(storageKey,JSON.stringify(rows));
      }
    } catch(e) {
      throw new Error("Could not preserve earlier automatic task proposal; explicit edit kept unsent.");
    }
  }
  function taskCarryUnchanged(op,current) {
    var carry=op.taskCarry;
    return !!(carry && taskHasBase(carry) && carry.taskBase && current &&
      !current[RM_MARKERS] && !(carry.row.payload || {})[RM_MARKERS] &&
      rmSame(carry.taskBase,current));
  }
  function taskContent(s) {
    var value=Object.assign({},s); delete value.u; return value;
  }
  function taskNextClock(local,remote,base) {
    // Client clocks are not revision tokens. But an actual accepted edit
    // must still be newer than its observed task clocks, including skew.
    var u=Math.max(Date.now(),Number(local)||0,(Number(remote)||0)+1,(Number(base)||0)+1);
    if (!Number.isSafeInteger(u) || u<=Number(remote||0)) taskConflict();
    return u;
  }
  function taskConflict() { throw new Error("Task changed in cloud; pending local edit kept for review."); }
  function taskFields(base,local,remote,raw,skip) {
    var next = Object.assign(Object.create(null),raw);
    new Set(Object.keys(base).concat(Object.keys(local))).forEach(function (field) {
      if (skip.includes(field) || rmSame(base[field],local[field])) return;
      if (!rmSame(base[field],remote[field]) && !rmSame(local[field],remote[field])) taskConflict();
      if (Object.prototype.hasOwnProperty.call(local,field)) next[field]=deep(local[field]);
      else delete next[field];
    });
    return next;
  }
  function taskComparable(payload) {
    return payload && Object.assign({},payload,{subtasks:normSubs(payload.subtasks)});
  }
  function taskRebase(base,local,remote) {
    if (!base || !remote || !local) taskConflict();
    if ([base,local,remote].some(function (p) { return TaskData.writeIssue(p); })) taskConflict();
    var next = taskFields(base,local,remote,remote,["subtasks",RM_MARKERS]);
    // Compare normalized values (legacy defaults are not user changes), but
    // start from raw remote records so untouched extensions/history survive.
    var bn=normSubs(base.subtasks), ln=normSubs(local.subtasks), rn=normSubs(remote.subtasks);
    var index=function (list) { return new Map(list.map(function (s) { return [String(s.id),s]; })); };
    var B=index(bn), L=index(ln), R=index(rn);
    var raw=new Map((remote.subtasks || []).map(function (s) { return [String(s.id || TaskData.legacyId(s.t)),s]; }));
    if (bn.some(function (s) { return !L.has(String(s.id)); })) taskConflict(); // keep tombstones
    ln.forEach(function (l) {
      var id=String(l.id), b=B.get(id), c=R.get(id);
      if (!b) {
        if (c && !rmSame(taskContent(l),taskContent(c))) taskConflict();
        if (!c) raw.set(id,Object.assign({},deep(l),{u:taskNextClock(l.u,0,0)}));
        return;
      }
      // Clock-only differences are not an edit. In particular, a retry
      // after the server accepted the same fields must not bump u again.
      if (rmSame(taskContent(b),taskContent(l))) return;
      if (!c) taskConflict();
      var merged=taskFields(b,l,c,raw.get(id),["u"]);
      var proposed=normSubs([Object.assign({},merged,{id:c.id})])[0];
      if (rmSame(taskContent(proposed),taskContent(c))) return;
      // Materialize the observed stable legacy identity before a title
      // change; never derive a replacement identity from the new title.
      merged.id=c.id;
      merged.u=taskNextClock(l.u,c.u,b.u);
      raw.set(id,merged);
    });
    var ids=function (list) { return list.map(function (s) { return String(s.id); }); };
    var common=function (list) { return ids(list).filter(function (id) { return B.has(id) && L.has(id) && R.has(id); }); };
    var bo=common(bn), lo=common(ln), ro=common(rn);
    var reordered=!rmSame(bo,lo);
    if (reordered && !rmSame(bo,ro) && !rmSame(lo,ro)) taskConflict();
    var order=reordered ? ids(ln).concat(ids(rn)) : ids(rn).concat(ids(ln));
    if (!rmSame(bn,ln)) next.subtasks=Array.from(new Set(order)).filter(function (id) { return raw.has(id); }).map(function (id) { return raw.get(id); });
    if (TaskData.writeIssue(next) || !TaskEngine.transition(rn,normSubs(next.subtasks),{now:Date.now()}).ok) taskConflict();
    return next;
  }
  function taskFencePulls() { entryReadApplied=++entryReadStarted; }
  async function taskLocalWrite(op,qkey) {
    var ctx=rmScope(), address=op.row || op.match, key=address.item_key;
    if (!ctx || ctx.board!==address.board_id || (address.user_id!=null && address.user_id!==ctx.owner) ||
        (op.taskOwner!=null && op.taskOwner!==ctx.owner)) throw new Error("Task operation belongs to another account or board; kept unsent.");
    var remote=await rmRead(ctx,key);
    function ready() {
      rmAssertScope(ctx);
      if (STALE || outbox[qkey]!==op) throw new Error("Task edit superseded or update required; kept unsent.");
    }
    ready();
    var current=remote && remote.payload, desired=op.row && op.row.payload;
    if (TaskData.writeIssue(current) || TaskData.writeIssue(desired)) taskConflict();
    if (op.taskCarry) taskArchiveCarry(ctx,key,op.taskCarry);
    var carryUnchanged=taskCarryUnchanged(op,current);
    if (op.method==="delete") {
      if (!remote) return null;
      if (!taskHasBase(op) || (!carryUnchanged && !rmSame(taskComparable(op.taskBase),taskComparable(current)))) taskConflict();
      // Deletion is explicit, but cannot remove the only evidence of an
      // applied Roadmap request before its separate receipt is confirmed.
      var markers=current[RM_MARKERS] || {};
      for (var seq of Object.keys(markers)) {
        var m=markers[seq], row=await rmRead(ctx,RM_JOURNAL+seq+":receipt");
        if (!m || !m.intent || m.intent.seq!==seq || !row) taskConflict();
        var receipt=rmJournal(row,m.intent,"receipt");
        if (!rmValidReceipt(receipt) || !rmSame(receipt.reply,m.reply)) taskConflict();
      }
      ready();
      var deleted=await rmQuery(ctx,ctx.client.from(op.table).delete().match(rmAddress(ctx,key))
        .eq("updated_at",remote.updated_at).eq("payload",JSON.stringify(current)).select("item_key").maybeSingle());
      rmAssertScope(ctx);
      if (deleted.error || !deleted.data || deleted.data.item_key!==key) taskConflict();
      return null;
    }
    if (remote && rmSame(current,desired)) return current; // lost response / no-op
    if (!taskHasBase(op)) throw new Error("Older queued task snapshot has no edit baseline; kept for recovery.");
    var next;
    if (!remote) {
      if (op.taskBase!==null || desired[RM_MARKERS]) taskConflict();
      next=deep(desired);
      ready();
      var inserted=await rmQuery(ctx,ctx.client.from(op.table).upsert(
        Object.assign(rmAddress(ctx,key),{payload:next,updated_at:nowISO()}),
        {onConflict:"user_id,board_id,item_key",ignoreDuplicates:true}));
      rmAssertScope(ctx);
      if (inserted.error) throw inserted.error;
      var stored=await rmRead(ctx,key);
      if (!stored || !rmSame(stored.payload,next)) taskConflict();
      return stored.payload;
    }
    if (!op.taskBase) taskConflict();
    if (op.taskAuto) {
      // Automatic legacy convergence is not an observed user edit. Never
      // rebase it across a changed row or a Roadmap marker.
      if (!rmSame(op.taskBase,current) || current[RM_MARKERS] || desired[RM_MARKERS]) taskConflict();
      next=desired;
    } else {
      // Only an exact, unmarked automatic baseline can carry the old
      // convergence changes forward. Otherwise apply just the user's
      // observed delta, while retaining the separated proposal for recovery.
      next=taskRebase(carryUnchanged ? op.taskCarry.taskBase : op.taskBase,desired,current);
    }
    if (rmSame(next,current)) return current;
    ready();
    var result=await rmQuery(ctx,ctx.client.from(op.table).update({payload:next,updated_at:nowISO()})
      .match(rmAddress(ctx,key)).eq("updated_at",remote.updated_at)
      .eq("payload",JSON.stringify(current)).select("payload,updated_at").maybeSingle());
    rmAssertScope(ctx);
    if (result.error) throw result.error;
    if (!result.data || !rmSame(result.data.payload,next)) taskConflict();
    return result.data.payload;
  }
  function taskLocalConfirmed(key,op,payload,qkey) {
    taskFencePulls();
    var latest=outbox["entry:"+key] || outbox["del:"+key];
    var rows=taskReadConfirmed(), before=taskQueuePair(taskReadStoredQueue(),key), after=deep(taskQueuePair(outbox,key));
    if (latest && latest!==op) taskAdvancePending(after[outbox["entry:"+key]===latest ? "entry" : "del"],op);
    if (outbox[qkey]===op) after[qkey.startsWith("del:") ? "del" : "entry"]=null;
    if (!taskValidPair(before,key) || !taskValidPair(after,key)) throw new Error("Task confirmation queue scope mismatch; queue retained.");
    rows[key]={payload:deep(payload),before:deep(before),after:after};
    taskStoreConfirmed(rows); // synchronous, before memory changes or dequeue
    if (latest && latest!==op) {
      // Edits made while the request was in flight are relative to the
      // submitted local snapshot, not to remote fields the user never saw.
      taskAdvancePending(latest,op);
      return;
    }
    if (payload===null) delete entries[key];
    else entries[key]=deep(payload);
  }

  function rmPlan(payload,intent,at) {
    if (!payload) return {outcome:"unknown"};
    var issue = TaskData.writeIssue(payload);
    if (issue) return rmDefer(issue);
    var list = normSubs(payload.subtasks), hit = list.find(function (s) { return String(s.id) === intent.sub; });
    if (!hit) return {outcome:"unknown"};
    if (hit.del) return {outcome:"stale"};
    var field = intent.kind === "task.done" ? "done" : "lat";
    if (hit[field]) return {outcome:"already"};
    // The live sender has no observed revision. A task changed since the
    // original request cannot be safely rebased; keep the request pending.
    if (Number(hit.u || 0) > Math.min(Date.parse(intent.createdAt),Date.parse(intent.requestedAt))) {
      return rmDefer("Task changed after the Roadmap request; review required");
    }
    var graph = TaskEngine.analyze(list);
    if (graph.issues.length || !graph.active.has(String(hit.id))) return rmDefer("Task is not editable");
    var up = field === "done" ? {done:true} : {lat:true,latAt:Date.parse(at)};
    var result = TaskEngine.transition(list,list.map(function (s) {
      return String(s.id) === intent.sub ? Object.assign({},s,up) : s;
    }),{now:Date.parse(at)});
    if (!result.ok || result.changedIds.some(function (id) { return String(id) !== intent.sub; })) {
      return rmDefer(result.reason || "Roadmap cannot change other tasks");
    }
    var changed = result.items.find(function (s) { return String(s.id) === intent.sub; });
    if (!changed || changed[field] !== true) return rmDefer("Task change was not validated");
    // Preserve all unrelated raw records and extensions, including notes and
    // history. Normalize only the addressed legacy identity if necessary.
    var next = Object.assign({},payload,{subtasks:payload.subtasks.map(function (s) {
      return String(s.id || TaskData.legacyId(s.t)) === intent.sub ?
        Object.assign({},s,up,{id:changed.id,u:changed.u}) : s;
    })});
    return {outcome:"apply",payload:next};
  }
  function rmReply(claim) {
    return {status:claim.outcome === "apply" ? "applied" : claim.outcome,at:claim.at};
  }
  function rmValidClaim(claim) {
    return ["apply","already","unknown","stale"].includes(claim.outcome) &&
      Number.isFinite(Date.parse(claim.at)) &&
      (claim.outcome !== "apply" || (typeof claim.baseAt === "string" && Number.isFinite(Date.parse(claim.baseAt)) &&
        /^[a-f0-9]{64}$/.test(claim.baseHash)));
  }
  function rmValidReceipt(receipt) {
    return receipt.reply && ["applied","already","unknown","stale"].includes(receipt.reply.status) &&
      Number.isFinite(Date.parse(receipt.reply.at));
  }
  function rmMarker(payload,seq) {
    var markers = payload && payload[RM_MARKERS];
    return markers && Object.prototype.hasOwnProperty.call(markers,seq) ? markers[seq] : null;
  }
  /* R3B: the immutable receipt proves the original outcome, not the
     current state of its task. Read the current authoritative row before
     acknowledging an applied/already receipt, including old receipt replay.
     Never replay the original completion over a later reopen or deletion. */
  async function rmConfirmIncoming(ctx,intent,receipt) {
    rmAssertScope(ctx);
    if (receipt.reply.status!=="applied" && receipt.reply.status!=="already") return {reply:receipt.reply};
    var key=intent.item, fence=entryReadApplied;
    function ready() {
      rmAssertScope(ctx);
      if (STALE || previewSync || fence!==entryReadApplied || (flushing && rmPending(key)))
        throw new Error("Task state changed during Roadmap checkpoint confirmation; retry.");
    }
    ready();
    var current=await rmRead(ctx,key,true);
    ready();
    var payload=current===null ? null : current.payload;
    var rows=taskReadConfirmed(), prior=rows[key];
    var durable=taskQueuePair(taskReadStoredQueue(),key), memory=taskQueuePair(outbox,key);
    if (!taskValidPair(durable,key) || !taskValidPair(memory,key))
      throw new Error("Roadmap checkpoint queue scope mismatch; recovery retained.");
    var before=durable, after=memory;
    if (prior &&
        (rmSame(durable,prior.before) || rmSame(durable,prior.after)) &&
        (rmSame(memory,prior.before) || rmSame(memory,prior.after))) {
      // Preserve an earlier ordinary acknowledgment's failed-dequeue proof.
      // It is not a new user edit merely because the durable queue still
      // contains its old bytes.
      before=prior.before; after=prior.after;
    } else if (!rmSame(durable,memory) && !memory.entry && !memory.del) {
      // Never consume an unmatched durable intent merely because memory
      // lacks it. The originating queue needs to be restored first.
      throw new Error("Unmatched durable task edit; Roadmap confirmation held.");
    }
    var record={payload:deep(payload),before:deep(before),after:deep(after)};
    if (!rmSame(prior,record)) {
      rows[key]=record;
      taskStoreConfirmed(rows); // synchronous, before changing view/queue or acknowledging
    }
    taskFencePulls();
    var repaired=!rmSame(memory,after);
    if (repaired) {
      ["entry","del"].forEach(function(slot) {
        if (after[slot]===null) delete outbox[slot+":"+key];
        else outbox[slot+":"+key]=deep(after[slot]);
      });
    }
    if (!rmSame(durable,after)) saveOutbox(); // confirmation retains the exact transition on failure
    // Existing pending edits keep their displayed value and original rebase
    // baseline. Restore a known repaired transition using the same R2B rule.
    // A newer unsupported remote format is raw/read-only even with pending work.
    var previous=entries[key];
    if (TaskData.writeIssue(payload) || !rmPending(key) || repaired) {
      if (payload===null) delete entries[key]; else entries[key]=deep(payload);
      if (repaired && !TaskData.writeIssue(payload)) {
        if (after.entry) entries[key]=deep(after.entry.row.payload);
        if (after.del) delete entries[key];
      }
    }
    saveCache();
    if (!rmSame(previous,entries[key])) { akRender(); rmSoon(); }
    return {reply:receipt.reply};
  }
  async function rmFinish(ctx,intent,claim) {
    var reply = rmReply(claim), key = rmKey(intent,"receipt");
    var row = await rmStore(ctx,key,{format:1,type:"receipt",intent:intent,reply:reply});
    var receipt = rmJournal(row,intent,"receipt");
    if (!rmValidReceipt(receipt) || !rmSame(receipt.reply,reply)) throw new Error("Roadmap reply identity mismatch");
    rmAssertScope(ctx);
    return await rmConfirmIncoming(ctx,intent,receipt);
  }
  async function rmApply(r,field) {
    // Explicit isolated enrollment only. Never fall through to the legacy
    // CAS/journal writer after an unavailable or unversioned request.
    if (previewSync && previewSync.roadmapWriter) {
      try {
        if (STALE) return rmDefer("Update required");
        var enrolledIntent=rmIdentity(r,field,null);
        if (!enrolledIntent) return rmDefer("Roadmap request identity or timestamp missing");
        enrolledIntent.base=r.payload && r.payload.observed_revision;
        enrolledIntent.epoch=r.payload && r.payload.enrollment_epoch;
        return await previewSync.roadmapWriter.handle(enrolledIntent);
      } catch(e) { return rmDefer("Roadmap confirmation pending"); }
    }
    var wait = akNotReady();
    if (wait) return rmDefer(wait);
    if (STALE || previewSync) return rmDefer("This writer is not enabled");
    var ctx = rmScope(), intent = ctx && rmIdentity(r,field,ctx);
    if (!intent) return rmDefer("Roadmap request identity or timestamp missing");
    if (intent.board !== ctx.board) return rmDefer("Requested board is not open");
    var key = intent.item;
    try {
      // Receipt is checked before the current task state. A later reopen,
      // deletion or unrelated edit must not turn a replay into a new command.
      var receiptRow = await rmRead(ctx,rmKey(intent,"receipt"));
      if (receiptRow) {
        var receipt = rmJournal(receiptRow,intent,"receipt");
        if (!rmValidReceipt(receipt)) return rmDefer("Invalid stored Roadmap receipt");
        return await rmConfirmIncoming(ctx,intent,receipt);
      }
      var claimRow = await rmRead(ctx,rmKey(intent,"intent")), claim;
      if (claimRow) claim = rmJournal(claimRow,intent,"intent");
      else {
        if (rmPending(key)) return rmDefer("Task has unsent local edits");
        var first = await rmRead(ctx,key);
        if (rmPending(key)) return rmDefer("Task has unsent local edits");
        var at = nowISO(), plan = rmPlan(first && first.payload,intent,at);
        if (plan.defer) return plan;
        var proposed = {format:1,type:"intent",intent:intent,outcome:plan.outcome,at:at};
        if (plan.outcome === "apply") {
          if (taskWriteIssue(key) || !first.updated_at) return rmDefer("Task writer is not ready");
          proposed.baseAt = first.updated_at;
          proposed.baseHash = await rmHash(first.payload);
        }
        rmAssertScope(ctx);
        if (STALE || rmPending(key)) return rmDefer("Task has unsent changes or needs an update");
        claimRow = await rmStore(ctx,rmKey(intent,"intent"),proposed);
        claim = rmJournal(claimRow,intent,"intent");
      }
      if (!rmValidClaim(claim)) return rmDefer("Invalid stored Roadmap intent");
      // A non-mutating answer reflects the durable claim's observation.
      if (claim.outcome !== "apply") return await rmFinish(ctx,intent,claim);

      var remote = await rmRead(ctx,key);
      var marker = rmMarker(remote && remote.payload,intent.seq);
      var expected = {intent:intent,baseHash:claim.baseHash,reply:rmReply(claim)};
      if (marker) {
        if (!rmSame(marker,expected)) return rmDefer("Roadmap commit marker mismatch");
        return await rmFinish(ctx,intent,claim);
      }
      // If an earlier commit is no longer visible, never recreate it from a
      // newer snapshot. A lost response is resolved by evidence, not guessing.
      if (!remote || remote.updated_at !== claim.baseAt || await rmHash(remote.payload) !== claim.baseHash) {
        // Another delivery may have finalized while this read was in flight.
        var late = await rmRead(ctx,rmKey(intent,"receipt"));
        if (late) {
          var known = rmJournal(late,intent,"receipt");
          if (rmValidReceipt(known)) return await rmConfirmIncoming(ctx,intent,known);
        }
        return rmDefer("Original Roadmap task snapshot changed; review required");
      }
      rmAssertScope(ctx);
      if (STALE || rmPending(key) || taskWriteIssue(key)) return rmDefer("Task has unsent changes or is not editable");
      var next = rmPlan(remote.payload,intent,claim.at);
      if (next.outcome !== "apply") return rmDefer(next.defer || "Original task change is no longer valid");
      var existing = remote.payload[RM_MARKERS];
      if (existing != null && (typeof existing !== "object" || Array.isArray(existing))) return rmDefer("Unrecognized Roadmap commit metadata");
      next.payload[RM_MARKERS] = Object.assign({},existing || {},{[intent.seq]:expected});
      // Compare both the timestamp and exact JSONB baseline. A concurrent
      // writer or deleted row yields no rows; never upsert/recreate the task.
      var result = await rmQuery(ctx,ctx.client.from("weekly_focus_entries")
        .update({payload:next.payload,updated_at:nowISO()})
        .match(rmAddress(ctx,key)).eq("updated_at",remote.updated_at)
        .eq("payload",JSON.stringify(remote.payload)).select("payload,updated_at").maybeSingle());
      rmAssertScope(ctx);
      if (result.error) return rmDefer("Roadmap task write failed; retry will check the original intent");
      var committed = result.data;
      if (!committed || !rmSame(rmMarker(committed.payload,intent.seq),expected)) {
        // A competing delivery may have won the conditional update.
        return rmDefer("Roadmap task commit not confirmed; retry will check durable evidence");
      }
      taskFencePulls(); // reject pulls started before the confirmed conditional write
      // The receipt path now confirms the current authoritative task,
      // not this potentially superseded conditional-write response.
      var answer = await rmFinish(ctx,intent,claim);
      akLog("seq " + intent.seq + " confirmed in storage");
      return answer;
    } catch (e) {
      // The hub must retain the request, including when a response was lost,
      // an account changed, or a journal write could not be confirmed.
      return rmDefer("Roadmap confirmation pending");
    }
  }
  function pendingCount() { return (typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute() && !legacyView) ? (typeof revisionMount!=="undefined"&&revisionMount ? revisionMount.view.pendingCount() : 0) : Object.keys(outbox).length + heldPending(); }   // v105: held whole-document edits count too
  function updateCloudStatus() {
    var el = $("cloudPill"); if (!el) return;
    var banner = $("signinBanner");
    if (banner) banner.style.display = (cloudConfigured() && !signedIn() && !offlineKnown()) ? "" : "none";
    if((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())&&signedIn()){el.className="cloud-pill warn";el.textContent="Revision board";el.title="See the revision board status and review controls.";return;}
    if (!cloudConfigured()) { el.className = "cloud-pill off"; el.textContent = "\u2601 Cloud off"; return; }
    if (!signedIn()) {
      if (offlineKnown()) { var n0 = pendingCount(); el.className = "cloud-pill warn"; el.textContent = "\u2601 Offline" + (n0 ? " \u00b7 " + n0 : ""); el.title = "Offline \u2014 showing this device\u2019s copy. Sync resumes when you\u2019re back online."; return; }   // v105
      el.className = "cloud-pill auth"; el.textContent = "\u2601 Sign in"; return;
    }
    var n = pendingCount();
    if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true&&legacyBoardRoute()&&navigator.onLine&&!legacyNetworkReady()){
      el.className="cloud-pill warn";el.textContent="Verify board access";el.title="Local drafts retained; synchronization requires fresh board verification.";return;
    }
    if (!navigator.onLine) { el.className = "cloud-pill warn"; el.textContent = "\u2601 Offline" + (n ? " \u00b7 " + n : ""); }
    else if (n && OB_ERR) { el.className = "cloud-pill warn"; el.textContent = "\u26a0 " + n + " not synced"; }   // v104
    else if (n) { el.className = "cloud-pill warn"; el.textContent = "\u2601 Syncing " + n + "\u2026"; }
    else if (!boardPulled) { el.className = "cloud-pill warn"; el.textContent = "\u2601 Loading board\u2026"; }   // v104 (R1)
    else { el.className = "cloud-pill ok"; el.textContent = "\u2601 Synced"; }
    el.title = "Board " + cloud.board + " \u00b7 " + (session.user.email || "signed in") + " \u2014 tap for details" + (OB_ERR && n ? " \u00b7 last error: " + OB_ERR : "");   // v100: wrong account is spottable at a glance
  }
  function renderAuthUI() {
    var inEl = $("authSignedIn"), outEl = $("authSignedOut"); if (!inEl || !outEl) return;
    if (signedIn()) { inEl.style.display = ""; outEl.style.display = "none"; var who = $("authWho"); if (who) who.textContent = session.user.email || "your account"; }
    else { inEl.style.display = "none"; outEl.style.display = ""; }
  }
  function startCloud() {
    ensureClient(); renderAuthUI(); updateCloudStatus();
    var bt = document.querySelector("#cloudModal .buildtag"); if (bt) { bt.textContent = "build " + APP_BUILD + " \u00b7 opens offline \u00b7 active / inactive"; bt.title = bt.textContent; }   // v105
    checkBuild(true);
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") checkBuild(false); });
    window.addEventListener("online", function () { checkBuild(false); });
    setInterval(function () { if (document.visibilityState === "visible" && navigator.onLine && syncReady()) syncNow(); }, 15000);
    window.addEventListener("online", function () { if ((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)&&signedIn())mountRevisionBoard();else if (syncReady()) syncNow(); else if (sb && storedUid()) { try { sb.auth.getSession(); } catch (e) {} } updateCloudStatus(); });   // v105: getSession() refreshes an expired token → TOKEN_REFRESHED → first sync
    window.addEventListener("offline", function(){
      if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED&&legacyRoute){legacyRoute.online=false;flushing=false;boardWriteFlight=null;taskFencePulls();stopReminderAccount();akReset();}
      updateCloudStatus();
    });
    window.addEventListener("beforeunload", function (e) {   // v104: changes are kept on this device, but say so if they haven't reached the cloud
      if (!cloudConfigured() || !pendingCount()) return;
      flushOutbox(); e.preventDefault(); e.returnValue = "Changes not synced yet"; return e.returnValue;
    });
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && syncReady()) syncNow(); });
  }
  function cloudSetStatus(html, warn) { var el = $("cloudStatus"); if (!el) return; el.innerHTML = html; el.className = "dstatus" + (warn ? " warn" : ""); }
  function cloudSummary() {
    if (!cloudConfigured()) return "Cloud is off. Enter your project details above, then <b>Save connection</b>.";
    if((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true && !legacyBoardRoute())&&signedIn())return "Revision-aware board. Use the board review controls; legacy writes are held.";
    if (!signedIn()) return "Connected to board <b>" + esc(cloud.board) + "</b> \u2014 not signed in on this device yet. Enter your email below, then type the <b>6-digit code</b> from the email.";
    var n = pendingCount();
    var empty = !state.apps.length && !state.study.length && !(state.office || []).length && !Object.keys(entries).length;
    return "Syncing board <b>" + esc(cloud.board) + "</b> as <b>" + esc(session.user.email || "you") + "</b>." + (n ? " " + n + " change" + (n > 1 ? "s" : "") + " waiting to upload." : " Everything is up to date.") + (n && OB_ERR ? " Last error: <b>" + esc(OB_ERR) + "</b>" : "") +
      (empty ? "<br><b>This board is empty for this account.</b> If you expected data here, you may be signed in with a different email than the one that holds it \u2014 sign out and sign back in with that email." : "");
  }
  function urlLooksRight(u) { return /^https:\/\/[a-z0-9-]+\.supabase\.(co|in|net)$/i.test(u); }
  async function testConnection() {
    try {
      var r = await fetch(cloud.url + "/auth/v1/health", { headers: { apikey: cloud.key } });
      if (r.status === 401 || r.status === 403) return { ok: false, msg: "Reached your project, but it <b>rejected the key</b>. Copy the <b>anon / publishable</b> key again from Supabase \u2192 Settings \u2192 API." };
      if (!r.ok) return { ok: false, msg: "The project answered HTTP " + r.status + " \u2014 double-check the Project URL." };
      return { ok: true };
    } catch (e) {
      return { ok: false, msg: "Couldn\u2019t reach <b>" + esc(cloud.url) + "</b>. That\u2019s usually a typo \u2014 compare it letter-by-letter with Supabase \u2192 Settings \u2192 API (it must look like <code>https://abcdwxyz12345678ijkl.supabase.co</code>)." };
    }
  }
  async function saveConnection() {
    var next = { url: $("cfUrl").value.trim().replace(/\/+$/, ""), key: $("cfKey").value.trim(), board: ($("cfBoard").value.trim() || "my-week") };
    if (next.key && looksSecret(next.key)) { cloudSetStatus("That looks like a <b>secret</b> key. Use the <b>publishable</b> (<code>sb_publishable_\u2026</code>) or legacy <b>anon</b> (<code>eyJ\u2026</code>) key \u2014 never a secret / service_role key.", true); return false; }
    if (!next.url || !next.key) { cloudSetStatus("Enter your Supabase Project URL and key, then save.", true); return false; }
    if (!urlLooksRight(next.url)) { cloudSetStatus("That doesn\u2019t look like a Supabase project URL. It must be exactly the <b>Project URL</b> from Settings \u2192 API, like <code>https://abcdwxyz12345678ijkl.supabase.co</code> \u2014 check it for typos.", true); return false; }
    var changed = !cloud || cloud.url !== next.url || cloud.key !== next.key;
    if(cloud&&cloud.board!==next.board)closeReminderEditor();
    cloud = next; saveCloud();
    if (changed) dropClient();
    cloudSetStatus("Checking the connection\u2026");
    var t = await testConnection();
    if (!t.ok) { cloudSetStatus(t.msg, true); updateCloudStatus(); return false; }
    ensureClient(); renderAuthUI(); updateCloudStatus();
    if (syncReady()) { initialSync(); cloudSetStatus("Connection verified \u2713 \u2014 board <b>" + esc(cloud.board) + "</b> is syncing."); }
    else cloudSetStatus("Connection verified \u2713 Now enter your email below and type the <b>6-digit code</b> from the email to start syncing board <b>" + esc(cloud.board) + "</b>.");
    return true;
  }
  async function signOutBoard() {
    var client=sb,generation=boardScope,owner=session&&session.user?session.user.id:null;
    if(reminderLogoutFence&&reminderLogoutFence.pending)return;
    if (client && syncReady() && navigator.onLine) { try { await flushOutbox(); } catch (e) {} }   // preserve the existing pre-logout flush/confirmation
    if(client!==sb||generation!==boardScope||owner!==(session&&session.user?session.user.id:null)||
      reminderLogoutFence&&reminderLogoutFence.pending)return;
    var n=pendingCount();
    if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED&&legacyBoardRoute()&&!retainLegacyScope()){cloudSetStatus("Could not retain pending work; sign-out held.",true);return;}
    if((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)&&n&&!confirm("Sign out? Pending edits and original evidence stay on this device."))return;
    if(!(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)&&n&&!confirm(n+(n>1?" changes haven\u2019t":" change hasn\u2019t")+" reached the cloud yet"+(navigator.onLine?"":" (you\u2019re offline)")+".\n\nSigning out now discards "+(n>1?"them":"it")+" on this device. Sign out anyway?")){
      cloudSetStatus("Still signed in. "+n+" change"+(n>1?"s":"")+" waiting to upload \u2014 "+(navigator.onLine?"retrying now.":"they go up when you\u2019re back online."),true);
      flushOutbox();return;
    }
    var gone=(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)?[]:[obKey(),heldKey(),cacheKey(),fgScopeKey(),weekRowsKey(),weekDraftSelectionKey(),taskConfirmedKey(),boardConfirmedKey()];
    var closing={client:client,owner:owner,pending:true,confirmed:false,revision:++reminderAuthRevision,signedOutRevision:null};
    reminderLogoutFence=closing;stopReminderAccount();if(typeof tpClose==='function')tpClose();
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){retireRevisionMount();suspendLegacyRoute();paintScopeHold(true);}
    try {
      if(client){var result=await client.auth.signOut();if(result&&result.error)throw result.error;}
    }catch(e){
      closing.pending=false;
      if(client===sb&&reminderLogoutFence===closing)cloudSetStatus("Sign-out could not be confirmed. Reminders are closed. Your saved work is kept; retry sign-out or reload.",true);
      return;
    }
    closing.pending=false;closing.confirmed=true;
    // A new login/board must never be reset by a late old sign-out reply.
    if(client!==sb||reminderAuthRevision!==(closing.signedOutRevision===null?closing.revision:closing.signedOutRevision)||
      session&&(generation!==boardScope||owner!==session.user.id))return;
    gone.forEach(function(k){try{if(k)localStorage.removeItem(k);}catch(e){}});
    session=null;resetBoardState();renderAll();renderAuthUI();updateCloudStatus();
    cloudSetStatus("Signed out. Sync pauses until you sign in again \u2014 your data stays in the cloud under the account you used.");
  }
  function fillCloud() {}   // connection fields are gone — the build is pre-wired via config.js
  function wireCloud() {
    function openCloudPanel() { $("cloudModal").classList.add("open"); renderAuthUI(); updateCloudStatus(); cloudSetStatus(cloudSummary()); paintAutoExport(); }   // v105: every way in paints the Deleted list too
    var _bc = $("btnCloud"); if (_bc) _bc.onclick = openCloudPanel;
    var _cp = $("cloudPill"); if (_cp) _cp.onclick = openCloudPanel;
    $("cloudClose").onclick = function () { $("cloudModal").classList.remove("open"); };
    $("cloudModal").addEventListener("click", function (e) { if (e.target === this) this.classList.remove("open"); });
    var bsi = $("bannerSignIn"); if (bsi) bsi.onclick = function () { openCloudPanel(); var ce = $("cfEmail"); if (ce) ce.focus(); };
    $("cloudSignIn").onclick = async function () {
      ensureClient(); if (!sb) { cloudSetStatus("Couldn\u2019t load the Supabase client (offline?). Check your connection and try again.", true); return; }
      var email = ($("cfEmail").value || "").trim();
      if (!email) { cloudSetStatus("Enter your email to get a sign-in code.", true); return; }
      try {
        var r = await sb.auth.signInWithOtp({ email: email, options: { emailRedirectTo: window.location.href } }); if (r.error) throw r.error;
        var _or = $("otpRow"), _ob = $("otpBtns"); if (_or) _or.style.display = ""; if (_ob) _ob.style.display = "";
        cloudSetStatus("Email sent to <b>" + esc(email) + "</b>. Type the <b>6-digit code</b> from it below \u2014 no need to open the link.");
        var _co = $("cfOtp"); if (_co) { _co.value = ""; _co.focus(); }
      }
      catch (e) { cloudSetStatus("Couldn\u2019t send the code: " + esc(e.message || String(e)), true); }
    };
    var _cv = $("cloudVerify"); if (_cv) _cv.onclick = async function () {
      ensureClient(); if (!sb) { cloudSetStatus("Couldn\u2019t load the Supabase client (offline?). Check your connection and try again.", true); return; }
      var email = ($("cfEmail").value || "").trim(), code = ($("cfOtp") ? $("cfOtp").value || "" : "").trim();
      if (!email) { cloudSetStatus("Enter your email above first.", true); return; }
      if (!code) { cloudSetStatus("Type the 6-digit code from the email.", true); return; }
      cloudSetStatus("Checking the code\u2026");
      try { var r = await sb.auth.verifyOtp({ email: email, token: code, type: "email" }); if (r.error) throw r.error; cloudSetStatus("Signed in \u2713 \u2014 loading your week\u2026"); }
      catch (e) { cloudSetStatus("That code didn\u2019t work: " + esc(e.message || String(e)) + " \u2014 codes expire after a few minutes; hit <b>Send code</b> again for a fresh one.", true); }
    };
    $("cloudPull").onclick = function () {
      if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){mountRevisionBoard();return;}
      if (!syncReady()) { cloudSetStatus("Connect and sign in first \u2014 then Pull fetches your other device\u2019s data.", true); return; }
      cloudSetStatus("Pulling latest from the cloud\u2026");
      cloudPullInventory(true).then(function (got) {
        return cloudPullEntries().then(function (boardGot) {
          if (!boardGot) cloudSetStatus("Board refresh not completed — keeping this device’s board. Retry Pull.",true);
          else if (!got) cloudSetStatus("Board entries refreshed; inventory was empty or could not be refreshed.",true);
          else cloudSetStatus("Up to date — inventory and tasks refreshed from the cloud.",false);
        });
      });
    };
    $("cloudSignOut").onclick = signOutBoard;
  }

  /* ============================================================
     LIVELINESS — ring count-up, confetti, drag-and-drop
     ============================================================ */
  function ordOf(id) { var e = entries[id]; return (e && typeof e.ord === "number") ? e.ord : null; }

  function animateCount(el, from, to) {
    from = from || 0; if (from === to) { el.textContent = to + "%"; return; }
    var start = null, dur = 520;
    requestAnimationFrame(function step(ts) {
      if (start == null) start = ts;
      var p = Math.min(1, (ts - start) / dur), eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * eased) + "%";
      if (p < 1) requestAnimationFrame(step); else el.textContent = to + "%";
    });
  }

  function celebrate() {
    var colors = ["var(--brand)", "var(--study)", "var(--on)", "var(--pri-m)", "var(--pri-h)", "var(--cat-gp)"];
    for (var i = 0; i < 90; i++) {
      (function (i) {
        var p = document.createElement("div"); p.className = "confetti-piece";
        var size = 7 + Math.random() * 7, dur = 1.6 + Math.random() * 1.4, delay = Math.random() * 0.25;
        p.style.left = (Math.random() * 100) + "vw";
        p.style.width = size + "px"; p.style.height = (size * 1.5) + "px";
        p.style.background = colors[i % colors.length];
        p.style.borderRadius = (Math.random() < 0.4 ? "50%" : "2px");
        p.style.transform = "translateY(-20px) rotate(" + (Math.random() * 360) + "deg)";
        p.style.animation = "wf-confetti " + dur + "s cubic-bezier(.25,.6,.4,1) " + delay + "s forwards";
        document.body.appendChild(p);
        setTimeout(function () { p.remove(); }, (dur + delay) * 1000 + 200);
      })(i);
    }
  }

  /* Insertion point: the not-dragging element nearest *after* the pointer. */
  function afterEl(container, coord, axis, selector) {
    var els = Array.prototype.slice.call(container.querySelectorAll(selector + ":not(.dragging)"));
    var best = { dist: -Infinity, el: null };
    els.forEach(function (el) {
      var box = el.getBoundingClientRect();
      var c = axis === "x" ? coord - box.left - box.width / 2 : coord - box.top - box.height / 2;
      if (c < 0 && c > best.dist) best = { dist: c, el: el };
    });
    return best.el;
  }
  function clearHot() { var ns = document.querySelectorAll(".dropzone-hot"); for (var i = 0; i < ns.length; i++) ns[i].classList.remove("dropzone-hot"); }

  function reorderActiveItem(kind, dragId, beforeId) {
    var it0 = itemById(dragId); if (!it0) return; var grp = it0.group;
    var pool = VIEW_GROUPED
      ? activeItems(kind).filter(function (x) { return x.group === grp; })
      : activeItems(kind).filter(function (x) { return !isSpecialItem(x); });
    pool = flatSortActive(pool);   // mirrors render order in both views
    var ids = pool.map(function (x) { return x.id; });
    var from = ids.indexOf(dragId); if (from >= 0) ids.splice(from, 1);
    var at = ids.length;
    if (beforeId && itemById(beforeId) && (!VIEW_GROUPED || itemById(beforeId).group === grp)) { var bi = ids.indexOf(beforeId); if (bi >= 0) at = bi; }
    ids.splice(at, 0, dragId);
    ids.forEach(function (id, i) { patch(id, { ord: i }); });
    save();
  }

  /* Flat / Groups view toggle */
  function wireViewToggle() {
    var f = $("viewFlatBtn"), g = $("viewGroupBtn"), fo = $("viewFocusBtn");
    if (!f || !g) return;
    if (VIEW_FOCUS) VIEW_GROUPED = false;
    function paint() { f.classList.toggle("on", !VIEW_GROUPED && !VIEW_FOCUS); g.classList.toggle("on", VIEW_GROUPED); if (fo) fo.classList.toggle("on", VIEW_FOCUS); }
    function set(v, focus) {
      VIEW_GROUPED = v; VIEW_FOCUS = !!focus; FG_OPEN = null;
      try { localStorage.setItem("wf2_view_grouped", v ? "1" : "0"); localStorage.setItem("wf2_view_focus", focus ? "1" : "0"); } catch (e) {}
      paint(); renderColumn("app"); renderColumn("study"); renderColumn("office");
    }
    f.onclick = function () { set(false, false); };
    g.onclick = function () { set(true, false); };
    if (fo) fo.onclick = function () { set(false, true); };
    paint();
  }

  /* ---- detail checklist: pointer-based subtask reorder via the row grip ---- */
  function wireSubDrag() {
    var dragLi = null, list = null, dragBase = null;
    document.addEventListener("pointerdown", function (e) {
      var g = e.target.closest ? e.target.closest(".subs .sub-grip") : null; if (!g) return;
      dragBase=previewBaseFor(keyOf(g),g); if (previewSync && dragBase===null) return;
      dragLi = g.closest("li[data-sid]"); list = dragLi ? dragLi.parentNode : null; if (!dragLi) return;
      dragLi.classList.add("dragging");
      try { g.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault();
    });
    document.addEventListener("pointermove", function (e) {
      if (!dragLi) return;
      var over = document.elementFromPoint(e.clientX, e.clientY);
      var li = over && over.closest ? over.closest("li[data-sid]") : null;
      if (!li || li === dragLi || li.parentNode !== list) return;
      var r = li.getBoundingClientRect();
      list.insertBefore(dragLi, e.clientY < r.top + r.height / 2 ? li : li.nextSibling);
    });
    function endSubDrag(event) {
      if (!dragLi) return;
      var key = keyOf(dragLi);
      dragLi.classList.remove("dragging"); dragLi = null;
      var ids = Array.prototype.map.call(list.querySelectorAll("li[data-sid]"), function (n) { return n.getAttribute("data-sid"); });
      list = null;
      if (!key) return;
      if (previewSync) { if (event.type!=="pointercancel") previewMove(key,dragBase,ids); renderCols(); return; }
      var all = normSubs(subs(key)), by = {};
      all.forEach(function (s) { by[s.id] = s; });
      var next = ids.map(function (id) { return by[id]; }).filter(Boolean);
      all.forEach(function (s) { if (ids.indexOf(s.id) < 0) next.push(s); });   // keep tombstones + filtered rows
      patch(key, { subtasks: next });
      renderCols(); renderFive(); renderHome();
    }
    document.addEventListener("pointerup", endSubDrag);
    document.addEventListener("pointercancel", endSubDrag);
  }

  /* ---- Special: pointer-based reorder (works on touch too) ---- */
  function wireSpecialDrag() {
    var host = $("specialHost"); if (!host) return;
    var dragEl = null;
    host.addEventListener("pointerdown", function (e) {
      var g = e.target.closest(".sp-grip"); if (!g) return;
      dragEl = g.closest(".sp-tile"); if (!dragEl) return;
      dragEl.classList.add("dragging");
      try { g.setPointerCapture(e.pointerId); } catch (x) {}
      e.preventDefault();
    });
    host.addEventListener("pointermove", function (e) {
      if (!dragEl) return;
      var over = document.elementFromPoint(e.clientX, e.clientY);
      var card = over && over.closest ? over.closest(".sp-tile[data-key]") : null;
      if (!card || card === dragEl || card.parentNode !== host) return;
      var r = card.getBoundingClientRect();
      var before = (e.clientY < r.top + r.height / 2) || (e.clientY < r.bottom && e.clientX < r.left + r.width / 2);
      host.insertBefore(dragEl, before ? card : card.nextSibling);
    });
    function endSpDrag() {
      if (!dragEl) return;
      dragEl.classList.remove("dragging"); dragEl = null;
      var ids = Array.prototype.map.call(host.querySelectorAll(".sp-tile[data-key]"), function (n) { return n.getAttribute("data-key"); });
      ids.forEach(function (id, i) { patch(id, { spord: i }); });
      save(); renderSpecial();
    }
    host.addEventListener("pointerup", endSpDrag);
    host.addEventListener("pointercancel", endSpDrag);
  }

  function wireDragDrop() {
    document.addEventListener("dragstart", function (e) {
      if (!e.target.closest) return;
      var t = e.target.closest("[data-tkey]");
      if (t && t.getAttribute("draggable") === "true") { DRAG = { id: t.getAttribute("data-tkey"), type: "target", kind: null }; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", DRAG.id); } catch (x) {} t.classList.add("dragging"); return; }
      var st = e.target.closest(".sph-t[data-key]");   // v101: an "Also in the sphere" tile drags like a column card
      if (st) { var sid0 = st.getAttribute("data-key"); DRAG = { id: sid0, type: "item", kind: kindOf(sid0) }; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", sid0); } catch (x) {} st.classList.add("dragging"); return; }
      var it = e.target.closest(".item[data-key]") || e.target.closest(".brow[data-key]");
      if (it && it.getAttribute("draggable") === "true") {
        var id = it.getAttribute("data-key"); DRAG = { id: id, type: "item", kind: kindOf(id) };
        e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", id); } catch (x) {} it.classList.add("dragging");
        var w = $(DRAG.kind === "app" ? "appsBacklogWrap" : "studyBacklogWrap"); if (w) { w.style.display = ""; w.classList.add("drag-reveal"); }
      }
    });
    document.addEventListener("dragend", function () {
      var d = document.querySelectorAll(".dragging"); for (var i = 0; i < d.length; i++) d[i].classList.remove("dragging");
      var r = document.querySelectorAll(".drag-reveal"); for (var j = 0; j < r.length; j++) r[j].classList.remove("drag-reveal");
      clearHot(); var wasItem = DRAG.type === "item"; DRAG = { id: null, type: null, kind: null };
      if (wasItem) { renderCols(); }
    });

    // The Five — drag to reorder
    var grid = $("fiveGrid");
    grid.addEventListener("dragover", function (e) { if (DRAG.type !== "target" && DRAG.type !== "item") return; e.preventDefault(); });
    grid.addEventListener("drop", function (e) {
      if (DRAG.type !== "target" && DRAG.type !== "item") return; e.preventDefault();
      var before = afterEl(grid, e.clientX, "x", ".tcard[data-tkey]");
      var cur = targetOrder.slice(), from = cur.indexOf(DRAG.id);
      if (from < 0) {   // v101: an "Also in the sphere" tile or a column card dropped into the top row → target at that slot
        var at0 = before ? cur.indexOf(before.getAttribute("data-tkey")) : cur.length; if (at0 < 0) at0 = cur.length;
        var dit = itemById(DRAG.id); if (!dit) return;
        if (!isActive(dit)) patch(DRAG.id, { active: true });
        sphereAdd(DRAG.id, at0); ENTER = false; renderAll();
        var dix = targetOrder.indexOf(DRAG.id); toast(dit.name + (dix >= 0 ? " \u2192 target #" + (dix + 1) : " pulled into the sphere"));
        return;
      }
      cur.splice(from, 1);
      var at = before ? cur.indexOf(before.getAttribute("data-tkey")) : cur.length; if (at < 0) at = cur.length;
      cur.splice(at, 0, DRAG.id); targetOrder = cur; save(); cloudPushBoard(); syncRanks(); renderFive(); renderCols();
    });

    var smore = $("sphereMore");   // v101: drop a column card under the top row → into the sphere
    if (smore) {
      smore.addEventListener("dragover", function (e) { if (DRAG.type !== "item") return; e.preventDefault(); smore.classList.add("dropzone-hot"); });
      smore.addEventListener("dragleave", function (e) { if (!smore.contains(e.relatedTarget)) smore.classList.remove("dropzone-hot"); });
      smore.addEventListener("drop", function (e) {
        if (DRAG.type !== "item") return; e.preventDefault(); smore.classList.remove("dropzone-hot");
        var sit = itemById(DRAG.id); if (!sit) return;
        if (!isActive(sit)) patch(DRAG.id, { active: true });
        sphereAdd(DRAG.id); ENTER = false; renderAll(); toast(sit.name + " pulled into the sphere");
      });
    }

    // Active columns — drop to activate (if needed) + reorder
    [["appsActive", "app"], ["studyActive", "study"]].forEach(function (pair) {
      var host = $(pair[0]), kind = pair[1];
      host.addEventListener("dragover", function (e) { if (DRAG.type !== "item" || DRAG.kind !== kind) return; e.preventDefault(); host.classList.add("dropzone-hot"); });
      host.addEventListener("dragleave", function (e) { if (!host.contains(e.relatedTarget)) host.classList.remove("dropzone-hot"); });
      host.addEventListener("drop", function (e) {
        if (DRAG.type !== "item" || DRAG.kind !== kind) return; e.preventDefault(); host.classList.remove("dropzone-hot");
        var before = afterEl(host, e.clientY, "y", ".item[data-key]");
        if (!isActive(itemById(DRAG.id))) patch(DRAG.id, { active: true });
        reorderActiveItem(kind, DRAG.id, before ? before.getAttribute("data-key") : null);
        ENTER = false; renderAll();
      });
    });

    // Backlog — drop to deactivate
    [["appsBacklogWrap", "app"], ["studyBacklogWrap", "study"]].forEach(function (pair) {
      var zone = $(pair[0]), kind = pair[1]; if (!zone) return;
      zone.addEventListener("dragover", function (e) { if (DRAG.type !== "item" || DRAG.kind !== kind) return; e.preventDefault(); zone.classList.add("dropzone-hot"); });
      zone.addEventListener("dragleave", function (e) { if (!zone.contains(e.relatedTarget)) zone.classList.remove("dropzone-hot"); });
      zone.addEventListener("drop", function (e) {
        if (DRAG.type !== "item" || DRAG.kind !== kind) return; e.preventDefault(); zone.classList.remove("dropzone-hot");
        patch(DRAG.id, { active: false }); removeTarget(DRAG.id); detailOpen[DRAG.id] = false;
        if (entries[DRAG.id]) delete entries[DRAG.id].ord;
        renderAll();
      });
    });
  }

  /* ============================================================
     BOARDS — multiple named focus contexts. Each board_id keeps its
     own inventory + per-item priorities/targets in Supabase, so
     switching boards swaps your whole focus. Zero schema change:
     board_id is already part of every row's primary key.
     ============================================================ */
  function updateBoardUI() { var el = $("boardName"); if (el) el.textContent = cloud.board || "my-week"; }

  /* v100: drop everything in memory that belongs to the current account/board. Used when switching
     boards AND on sign-out / account change — otherwise the old account's data (incl. meta.cvault)
     survives in memory and cloudPullEntries would seed it into the next account's empty board. */
  function resetBoardState() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){retireRevisionMount();suspendLegacyRoute();legacyView=false;paintScopeHold(false);}
    boardScope++;closeReminderEditor();if(typeof tpClose==='function')tpClose();resetReminderStatuses();flushing = false; boardWriteFlight=null; invFlight = null;
    fgReset(); if (typeof akReset === "function") akReset(); synced0 = false; offlineOpened = false;
    weekSelection = null; weekDraftSelections.clear(); weekOwnedDrafts.clear(); weekRecent.clear(); weekSaving = false; weekLegacyBlocked = false; if (typeof weekResetSync === "function") weekResetSync();
    state = { apps: [], study: [], office: [] }; itemIndex = {}; rebuildIndex();
    if (typeof closeTaskDiagram==="function") closeTaskDiagram(false);
    if (typeof closeAllKanban==="function") closeAllKanban(false);
    treeOpen.clear(); TASK_LOCKS = {}; entries = {}; targetOrder = []; meta = {}; detailOpen = {}; outbox = {}; invTs = ""; invPulled = false; firstPull = true; boardU = 0; lastCloudSig = ""; boardPulled = false; boardDirty = false; REC_SIG = {}; recMigrating = false; TRASH = {}; HELD = {}; CONF = { inv: null, tl: null, ib: null, meta: null, t: null }; localLoaded = false; STALE = false; SEEN = { ent: false, inv: false };   // v105 / v106
  }
  var lastUid = null;   // v100: user id of the last pull — a different account must start from a clean board
  function switchBoard(name) {
    if(lifecyclePreview()&&!(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)){closeBoardMenu();toast("This isolated preview is pinned to its reserved board.");return;}
    name = (name || "").trim(); if (!name || name === cloud.board) { closeBoardMenu(); return; }
    if(typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true&&legacyBoardRoute()&&!retainLegacyScope()){toast("Could not retain this board's pending edits. Board switch held.");return;}
    cloud.board = name;
    try { localStorage.setItem("wf2_active_board", name); } catch (e) {}
    resetBoardState();
    ENTER = true; updateBoardUI(); refreshGroupLists(); renderAll(); updateCloudStatus(); closeBoardMenu();
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){mountRevisionBoard();return;}
    if (syncReady()) Promise.resolve(initialSync()).then(akStart); // pulls THIS board before restarting integrations
    else if (offlineKnown()) offlineLocalOpen(); // reopen only this owner/board's saved copy
  }

  // Candidate ordinary lifecycle is intentionally separate from the
  // deployed legacy create/delete behavior and revision-aware lifecycle.
  var ordinaryLifecycleFlight=null;
  async function ordinaryBoardAction(kind,name) {
    var ctx=revisionContext();
    if(!ctx||!ctx.current()||!legacyNetworkReady()||
       ordinaryLifecycleFlight&&ordinaryLifecycleFlight.ctx.current()){
      toast("Verify an ordinary board online first.");return;
    }
    if(name===(window.WF_CONFIG&&WF_CONFIG.board)||kind==="retire"&&name!==ctx.board){
      toast("This board cannot be changed here.");return;
    }
    if(kind==="retire"){
      if(!boardPulled||!invPulled||flushing||boardWriteFlight||pendingCount()||!retainLegacyScope()){
        toast("Board retirement held. Sync and retain pending work first.");return;
      }
      if(!confirm("Remove empty board "+name+" from the board list? Only a new, unused board can be retired. Its identity and records stay protected."))return;
      if(!ctx.current()||!legacyNetworkReady()||pendingCount()||flushing||boardWriteFlight)return;
      // Stop the local writer before sending the retirement request.
      suspendLegacyRoute();paintScopeHold(true);
    }
    closeBoardMenu();
    var flight={ctx:ctx,kind:kind};ordinaryLifecycleFlight=flight;
    var status="unconfirmed";
    try {
      var module=await import("./wf-revision-mount.mjs");
      if(!ctx.current()||!navigator.onLine)return;
      status=await module.changeOrdinaryBoard(Object.assign({},ctx,{client:module.hostedRevisionClient(ctx.client)}),
        {board:name,kind:kind,operation:crypto.randomUUID()});
      if(!ctx.current())return;
      if(kind==="create"&&(status==="created"||status==="replayed")){
        toast("New board confirmed.");switchBoard(name);return;
      }
      if(kind==="retire"&&(status==="retired"||status==="replayed")){
        var names=(await listBoards()).filter(function(b){return b!==name;});
        if(!ctx.current())return;
        toast("Empty board retired. Saved evidence retained.");
        if(names.length){
          var preferred=window.WF_CONFIG&&WF_CONFIG.board;
          switchBoard(names.includes(preferred)?preferred:names[0]);return;
        }
        // No automatic creation of a replacement board.
        var host=revisionHost();host.textContent="Board retired. Select another board when available.";
        updateCloudStatus();return;
      }
      toast(status==="local-held"?"Board change held: local recovery evidence retained.":
        status==="held"?"Board change held: existing, protected or nonempty scope.":
        status==="exists"?"That board name already exists.":
        "Board change not confirmed. Refresh the board list before trying again.");
    }catch(e){if(ctx.current())toast("Board change not confirmed; retained work unchanged.");}
    finally{
      if(ordinaryLifecycleFlight===flight)ordinaryLifecycleFlight=null;
      if(kind==="retire"&&ctx.current()&&status!=="retired"&&status!=="replayed"){
        // A refusal or lost response must not resume the old permit.
        // Fresh read_scope will either re-admit the ordinary board or hold it.
        mountRevisionBoard();
      }
    }
  }

  function createBoard() {
    if(lifecyclePreview()){
      closeBoardMenu();
      if(previewSync.canCreateBoard())lifecycleCommand(lifecycleBase(null),{kind:"create_board"});
      else toast("The reserved board cannot be created again.");
      return;
    }
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){
      if(!legacyNetworkReady()){toast("Verify an ordinary board online first.");return;}
      var candidate=(prompt("New ordinary board name:")||"").trim();
      if(candidate)ordinaryBoardAction("create",candidate);
      return;
    }
    var name = (prompt("New board name (e.g. Job hunt, App dev, Study):") || "").trim();
    if (!name) return;
    switchBoard(name);
    if (syncReady()) { cloudPushInv(); flushOutbox(); }   // materialise the empty board so it lists
    toast("Board \u201c" + name + "\u201d created.");
  }

  async function deleteBoard(name) {
    if(lifecyclePreview()){
      if(name!==previewSync.board||!previewSync.canCloseBoard())return;
      var base=lifecycleBase(null);
      if(confirm("Close board "+name+"? Every project and checklist will be retained as a tombstone. This board cannot be reopened here.")){
        closeBoardMenu();await lifecycleCommand(base,{kind:"close_board"});
      }
      return;
    }
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){
      return ordinaryBoardAction("retire",name);
    }
    if (!confirm("Delete board \u201c" + name + "\u201d and everything in it? This can\u2019t be undone.")) return;
    if (syncReady()) {
      try { await sb.from("weekly_focus_inventory").delete().match({ user_id: session.user.id, board_id: name }); } catch (e) {}
      try { await sb.from("weekly_focus_entries").delete().match({ user_id: session.user.id, board_id: name }); } catch (e) {}
    }
    if (cloud.board === name) switchBoard((window.WF_CONFIG && WF_CONFIG.board) || "my-week");
    else openBoardMenu();
    toast("Board \u201c" + name + "\u201d deleted.");
  }

  async function listBoards() {
    if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true){
      var ctx=revisionContext();if(!ctx||!navigator.onLine)return [cloud.board];
      try{
        var module=await import("./wf-revision-mount.mjs");
        var names=await module.listRevisionBoards(Object.assign({},ctx,{client:module.hostedRevisionClient(ctx.client)}));
        if(!ctx.current())return [];
        // The server filters logically retired ordinary boards. Never fall
        // back to the raw inventory listing if the new endpoint is missing.
        try {
          var ordinary=await module.listInventoryBoards(Object.assign({},ctx,{client:module.hostedRevisionClient(ctx.client)}));
          if(!ctx.current())return [];
          names=names.concat(ordinary);
        } catch(e){if(!ctx.current())return [];}
        return Array.from(new Set(names)).sort();
      }catch(e){return ctx.current()?[ctx.board]:[];}
    }
    if(lifecyclePreview())return [previewSync.board];
    var set = {}; set[cloud.board] = 1;
    if (syncReady()) {
      try { var r = await sb.from("weekly_focus_inventory").select("board_id"); (r.data || []).forEach(function (x) { set[x.board_id] = 1; }); } catch (e) {}
    }
    return Object.keys(set).sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
  }

  function closeBoardMenu() { var m = $("boardMenu"); if (m) m.hidden = true; }
  async function openBoardMenu() {
    var m = $("boardMenu"); if (!m) return;
    m.innerHTML = '<div class="bm-load">Loading\u2026</div>'; m.hidden = false;
    var originScope=boardScope,originOwner=session&&session.user&&session.user.id;
    var boards = await listBoards();
    if((typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)&&(originScope!==boardScope||originOwner!==(session&&session.user&&session.user.id))){closeBoardMenu();return;}
    m.innerHTML = "";
    boards.forEach(function (b) {
      var row = document.createElement("div"); row.className = "bm-item" + (b === cloud.board ? " on" : "");
      row.innerHTML = '<button class="bm-pick" data-board="' + esc(b) + '">' + (b === cloud.board ? "\u2713 " : "") + esc(b) + '</button>' +
        '<button class="bm-del" data-delboard="' + esc(b) + '" title="Delete board"' + (typeof REVISION_MOUNT_ENABLED!=="undefined"&&REVISION_MOUNT_ENABLED===true&&(b!==cloud.board||(!lifecyclePreview()&&!legacyNetworkReady()))?" disabled":"") + '>' + IC.trash + '</button>';
      m.appendChild(row);
    });
    var add = document.createElement("button"); add.className = "bm-new"; add.id = "bmNew"; add.textContent = "+ New board";
    if(lifecyclePreview())add.disabled=!previewSync.canCreateBoard();
    else if(typeof REVISION_MOUNT_ENABLED !== "undefined" && REVISION_MOUNT_ENABLED===true)add.disabled=!legacyNetworkReady();
    m.appendChild(add);
  }

  function wireBoards() {
    var btn = $("boardBtn"); if (!btn) return;
    btn.onclick = function (e) { e.stopPropagation(); var m = $("boardMenu"); if (m.hidden) openBoardMenu(); else closeBoardMenu(); };
    $("boardMenu").addEventListener("click", function (e) {
      var pick = e.target.closest("[data-board]"); if (pick) { switchBoard(pick.getAttribute("data-board")); return; }
      var del = e.target.closest("[data-delboard]"); if (del) { e.stopPropagation(); deleteBoard(del.getAttribute("data-delboard")); return; }
      if (e.target.id === "bmNew") { createBoard(); }
    });
    document.addEventListener("click", function (e) { var p = $("boardPick"); if (p && !p.contains(e.target)) closeBoardMenu(); });
  }


  /* ============================================================
     HOME SCREENS (build 16) — Today / Calendar / Routines tabs +
     Personal–Office mode. The Week tab is the untouched curation
     space; these screens are mode-filtered views over the same data.
     Storage map (NO new tables):
       mode            localStorage "wf2_mode"  (per device)
       scheduled task  entries["sched:<YYYY-MM-DD>:<itemId>"] = { done }
       routine defs    meta.routines = [{ id, name, days[], mode, links[] }]
       routine state   entries["routine:<id>"] = { streak, doneDate, prev }
     ============================================================ */
  var MODE_KEY = "wf2_mode";
  function getMode() { try { return localStorage.getItem(MODE_KEY) || "personal"; } catch (e) { return "personal"; } }
  function setMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch (e) {} }
  function modeOf(itemId) { return kindOf(itemId) === "office" ? "office" : "personal"; }

  var HIC = {
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.5-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.5 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/></svg>',
    check: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 5"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2"/><path d="M14 10a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2"/></svg>',
    flame: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 4-3 5.5-3 9a3 3 0 0 0 6 .2c1.2 1 2 2.5 2 4.3A5 5 0 0 1 7 16c0-5 5-7 5-14z"/></svg>',
    pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3.5l3.5 3.5L8 19.5 3.5 20.5 4.5 16z"/></svg>'
  };

  function hIso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function hTodayIso() { return hIso(new Date()); }
  function hFmt(iso) { var d = new Date(iso + "T00:00:00"); return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); }

  var hSel = hTodayIso(), hMonthMode = false, hAnchor = new Date(), schedKind = "app";

  /* ---- links: stored as [{label,url}]; edited as "Label | https://url" lines ---- */
  function parseLinksText(text) {
    return String(text || "").split("\n").map(function (line) {
      line = line.trim(); if (!line) return null;
      var i = line.indexOf("|");
      var label = i >= 0 ? line.slice(0, i).trim() : "", url = (i >= 0 ? line.slice(i + 1) : line).trim();
      if (!/^https?:\/\//i.test(url)) return null;
      return { label: label || url.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0], url: url };
    }).filter(Boolean);
  }
  function linksToText(links) {
    return (Array.isArray(links) ? links : []).map(function (l) { return (l.label || "") + " | " + (l.url || ""); }).join("\n");
  }
  /* v47: quick links live in the card detail only — Today rows stay clean. Routines still show theirs via routineLinkChips. */
  function linkChips(links) { return ""; }
  function routineLinkChips(links) {
    return (Array.isArray(links) ? links : []).map(function (l) {
      return '<a class="linkchip" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + HIC.link + esc(l.label || "link") + "</a>";
    }).join("");
  }

  /* ---- scheduled tasks: entries["sched:<date>:<itemId>"] ---- */
  function schedList(dateIso, mode) {
    var pre = "sched:" + dateIso + ":", out = [];
    Object.keys(entries).forEach(function (k) {
      if (k.indexOf(pre) !== 0) return;
      var itemId = k.slice(pre.length);
      if (mode && modeOf(itemId) !== mode) return;
      if (fgArchived(itemId)) return;   // v90: archived-group apps leave the calendar too
      out.push({ key: k, itemId: itemId, done: !!(entries[k] && entries[k].done) });
    });
    out.sort(function (a, b) { var an = labelFor(a.itemId).name.toLowerCase(), bn = labelFor(b.itemId).name.toLowerCase(); return an < bn ? -1 : an > bn ? 1 : 0; });
    return out;
  }

  /* ---- v59: dated Special sub-tasks belong on the calendar too.
     The Today screen reads x.when directly; the calendar used to read only
     entries["sched:..."], so every dated/overdue task was invisible here. ---- */
  function datedSubs(dateIso, mode) {
    var out = [];
    activeItems("app").concat(activeItems("study")).filter(isSpecialItem).forEach(function (it) {
      activeSubs(subs(it.id)).forEach(function (x) {
        if (!x.when || String(x.when).slice(0, 10) !== dateIso) return;
        if (mode && !subModeOk(x.md, mode)) return;
        var v = whenView(x), w = v && v.w;
        out.push({ it: it, x: x, v: v, w: w, od: !!(w && w.pastDue && !x.done), asap: !x.done && (x.urg || (v && v.asap)), soon: !!(v && v.soon && !x.done) });
      });
    });
    out.sort(function (a, b) {
      function rk(o) { return o.x.done ? 3 : o.od ? 0 : o.asap ? 1 : 2; }
      var ra = rk(a), rb = rk(b); if (ra !== rb) return ra - rb;
      return String(a.x.when) < String(b.x.when) ? -1 : 1;
    });
    return out;
  }
  /* every open dated sub-task, oldest first — drives the overdue jump banner */
  function overdueSubs(mode) {
    var out = [];
    activeItems("app").concat(activeItems("study")).filter(isSpecialItem).forEach(function (it) {
      visibleSubs(subs(it.id)).forEach(function (x) {
        if (x.done || !x.when) return;
        if (mode && !subModeOk(x.md, mode)) return;
        var v = whenView(x); if (!v || !v.w.pastDue) return;
        out.push({ iso: String(x.when).slice(0, 10), diff: v.w.diff });
      });
    });
    out.sort(function (a, b) { return a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0; });
    return out;
  }

  function hTaskRow(o) {
    var it = itemById(o.itemId), k = kindOf(o.itemId);
    var chip = k === "study" ? "Study" : k === "office" ? "Office" : "App";
    var role = o.rank ? rankRole(o.rank) : "";
    return '<div class="trow' + (o.done ? " done" : "") + (o.will ? " will" : "") + (o.rank === 1 ? " must" : "") + '">' +
      (o.will ? '<span class="hcheck hwill" aria-hidden="true"></span>' : '<button class="hcheck' + (o.done ? " on" : "") + '" data-hact="' + o.act + '" data-hkey="' + esc(o.key || o.itemId) + '" aria-label="Toggle done">' + HIC.check + "</button>") +
      '<div class="tmain"><div class="hname">' + esc(labelFor(o.itemId).name) + "</div>" +
      '<div class="hsub">' + (o.rank ? '<span class="hchip rank rk-' + (role || "x").toLowerCase() + '">#' + o.rank + (role ? " " + role : "") + "</span>" : "") + '<span class="hchip ' + k + '">' + chip + "</span>" +
      (o.star ? '<span class="hstar" title="Weekly target">\u2605</span>' : "") +
      linkChips(it && it.links) + "</div></div>" +
      (o.removable ? '<button class="hdel" data-hact="sdel" data-hkey="' + esc(o.key) + '" aria-label="Remove">' + IC.trash + "</button>" : "") +
      "</div>";
  }

  /* ============================================================
     PLACES (build 17) — condition-based lists (e.g. Shin-Ōkubo
     shopping). A place = name + optional coords + checklist.
     It surfaces on Today when: planned for today (tap a plan chip)
     OR the device is detected within ~700 m of the spot.
       place defs   meta.places = [{ id, name, lat, lng, items:[{id,t}] }]
       place state  entries["place:<id>"] = { plan, done:{itemId:true} }
     Geo: one position fix when the app opens / on the 📍 button —
     no continuous tracking.
     ============================================================ */
  function placeList() { return Array.isArray(meta.places) ? meta.places : []; }
  var nearIds = {};   // placeId -> distance (m), from the last geo fix
  function havM(la1, lo1, la2, lo2) {
    var R = 6371000, r = Math.PI / 180;
    var a = Math.sin((la2 - la1) * r / 2), b = Math.sin((lo2 - lo1) * r / 2);
    var h = a * a + Math.cos(la1 * r) * Math.cos(la2 * r) * b * b;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  var GEO_KEY = "wf2_geo";   // "1" once the user has opted in via the 📍 button
  function geoCheck(manual) {
    if (!navigator.geolocation) { if (manual) toast("No location support on this device."); return; }
    if (!manual && localStorage.getItem(GEO_KEY) !== "1") return;
    var withCoords = placeList().filter(function (p) { return p.lat != null && p.lng != null; });
    if (!withCoords.length) { if (manual) toast("No place has a location yet — edit one and tap \u201cUse my location\u201d."); return; }
    navigator.geolocation.getCurrentPosition(function (pos) {
      localStorage.setItem(GEO_KEY, "1");
      var changed = false, near = {};
      withCoords.forEach(function (p) {
        var d = havM(pos.coords.latitude, pos.coords.longitude, p.lat, p.lng);
        if (d <= (p.rad || 700)) near[p.id] = Math.round(d);
      });
      changed = JSON.stringify(near) !== JSON.stringify(nearIds);
      nearIds = near;
      if (manual) toast(Object.keys(near).length ? "You're near " + placeList().filter(function (p) { return near[p.id] != null; }).map(function (p) { return p.name; }).join(", ") + " — list is on Today." : "No saved place nearby.");
      if (changed || manual) { renderTodayScreen(); renderPlaces(); }
    }, function () { if (manual) toast("Couldn't get your location — check the browser's location permission."); }, { maximumAge: 120000, timeout: 8000, enableHighAccuracy: false });
  }
  /* ---- weekly check-in nudge: "Going to Shin-\u014ckubo?" ---- */
  function placeNudges(t) {
    var now = new Date(), out = [];
    placeList().forEach(function (p) {
      if (!p.ask || p.ask.d == null) return;
      if (now.getDay() !== p.ask.d) return;
      if (hhmmNow() < (p.ask.t || "18:00")) return;
      var st = getEntry("place:" + p.id);
      if (st.askedDate === t || st.plan === t) return;
      out.push(p);
    });
    return out;
  }
  function nudgeCard(p) {
    return '<div class="nudge">' + HIC.pin +
      '<span class="nudge-q">Going to <b>' + esc(p.name) + "</b>?</span>" +
      '<button class="chip on" data-hact="plyes" data-hkey="' + esc(p.id) + '">Yes, today</button>' +
      '<button class="chip" data-hact="plno" data-hkey="' + esc(p.id) + '">Not this time</button></div>';
  }

  function placeActive(p, t) {
    var st = getEntry("place:" + p.id);
    return st.plan === t || nearIds[p.id] != null;
  }
  function placeCard(p, t, onToday) {
    var st = getEntry("place:" + p.id), dn = st.done || {};
    var items = Array.isArray(p.items) ? p.items : [];
    var doneN = items.filter(function (i) { return dn[i.id]; }).length;
    var near = nearIds[p.id] != null;
    var planned = st.plan === t;
    var why = near ? '<span class="hchip nearby">' + HIC.pin + "you're nearby" + "</span>" : planned ? '<span class="hchip planned">planned today</span>' : "";
    var list = items.map(function (i) {
      return '<label class="plitem' + (dn[i.id] ? " done" : "") + '"><button class="sub-check' + (dn[i.id] ? " on" : "") + '" data-hact="plitem" data-hkey="' + esc(p.id) + '" data-hsid="' + esc(i.id) + '" aria-label="done"></button><span>' + esc(i.t) + "</span></label>";
    }).join("");
    var wl = wishFor(p.name);
    if (wl.length) list += '<div class="pl-wish"><span class="pl-wk">Wishlist</span>' + wl.map(wishItemRow).join("") + '</div>';
    if (!list) list = '<span class="pl-none">List is empty \u2014 edit the place to add items.</span>';
    var plans = onToday ? "" :
      '<div class="pl-plan">' +
      '<button class="chip' + (planned ? " on" : "") + '" data-hact="plplan" data-hkey="' + esc(p.id) + '">' + (planned ? "Planned today \u2713" : "Going today") + "</button>" +
      (doneN ? '<button class="chip" data-hact="plreset" data-hkey="' + esc(p.id) + '">Uncheck all</button>' : "") +
      "</div>";
    return '<div class="place-card' + ((near || planned) ? " live" : "") + '">' +
      '<div class="pl-head"><span class="pl-name">' + HIC.pin + esc(p.name) + "</span>" + why +
      '<span class="pl-count">' + doneN + "/" + items.length + "</span>" +
      '<button class="redit" data-hact="pledit" data-hkey="' + esc(p.id) + '" title="Edit place">' + HIC.pen + "</button></div>" +
      '<div class="pl-items">' + list + "</div>" + plans + "</div>";
  }
  function renderPlaces() {
    var host = $("placeRows"); if (!host) return;
    var t = hTodayIso();
    host.innerHTML = placeList().map(function (p) { return placeCard(p, t, false); }).join("") ||
      '<div class="hs-empty">No places yet — add Shin-Ōkubo and its shopping list below.</div>';
  }

  /* ---- place editor ---- */
  /* ---- dev links: quick-open Claude chats / repos / local folders. meta.links is board-synced. ---- */
  function linkList() { return Array.isArray(meta.links) ? meta.links : []; }
  function isWebUrl(u) { return /^https?:\/\//i.test(u); }
  /* v47: local paths open through the same launcher Cerebrum uses (squad_launcher.ps1 on localhost:9876). Falls back to copying the path. */
  var LAUNCHER = "http://localhost:9876", LAUNCHER_OK = null;
  function isLocalPath(u) { u = String(u || ""); return /^[A-Za-z]:\\/.test(u) || /^\\\\/.test(u); }
  function pingLauncher() {
    if (!/^https?:$/.test(location.protocol) && location.protocol !== "file:") return;
    fetch(LAUNCHER + "/ping").then(function (r) { LAUNCHER_OK = r.ok; }, function () { LAUNCHER_OK = false; }).then(function () { document.documentElement.classList.toggle("wf-launcher", !!LAUNCHER_OK); });
  }
  function openLocalPath(p) {
    fetch(LAUNCHER + "/open", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paths: [p], path: p }) })
      .then(function (r) { if (r.ok) { LAUNCHER_OK = true; toast("Opening on your PC\u2026"); } else throw 0; })
      .catch(function () { LAUNCHER_OK = false; document.documentElement.classList.remove("wf-launcher"); lkCopy(p); });
  }
  var HOST_BADGES = [[/claude\.ai/i, "Ai", 0.15, 40], [/github/i, "Gh", 0.03, 265], [/supabase/i, "Sb", 0.14, 160], [/vercel/i, "\u25b2", 0.02, 265], [/youtu/i, "Yt", 0.2, 25], [/google|gmail|docs\./i, "G", 0.15, 250], [/notion/i, "N", 0.02, 265], [/chatgpt|openai/i, "Gp", 0.1, 170], [/udemy/i, "Ud", 0.18, 300]];
  function hostBadge(u) {
    if (isLocalPath(u)) return { t: "\ud83d\udcc1", c: 0.13, h: 75 };
    var host = String(u || "").replace(/^https?:\/\/(www\.)?/i, "").split("/")[0];
    for (var i = 0; i < HOST_BADGES.length; i++) if (HOST_BADGES[i][0].test(host)) return { t: HOST_BADGES[i][1], c: HOST_BADGES[i][2], h: HOST_BADGES[i][3] };
    var hs = 0; for (var j = 0; j < host.length; j++) hs = (hs * 31 + host.charCodeAt(j)) % 360;
    var core = host.replace(/\.(com|io|org|net|app|dev|ai|co|in)$/i, "").split(".").pop() || "?";
    return { t: esc(core.slice(0, 1).toUpperCase() + core.slice(1, 2)), c: 0.12, h: hs };
  }
  /* ---- v119 · Open all: every quick link of a card in one click, filtered by kind of link.
     The kind comes from the address, not the label, so "Cladue AI" and "Claude AI" count the same.
     Unticked kinds are kept in meta.lkOff (board-synced, so the filter is the same on every device). ---- */
  var LK_TYPES = [{ k: "design", l: "Claude design" }, { k: "ai", l: "Claude AI" }, { k: "code", l: "Claude Code" }, { k: "app", l: "Live app" },
    { k: "repo", l: "GitHub" }, { k: "folder", l: "PC folder" }, { k: "other", l: "Other" }];
  function lkType(u) {
    u = String(u || "").trim(); if (isLocalPath(u)) return "folder";
    var m = /^https?:\/\/(?:www\.)?([^\/?#]+)(\/[^?#]*)?/i.exec(u); if (!m) return "";
    var host = m[1].toLowerCase(), path = m[2] || "/";
    if (host.indexOf(".") < 0 && host !== "localhost") return "";   // placeholders like https://111 never open
    if (host === "claude.ai") return /^\/design\b/.test(path) ? "design" : /^\/code\b/.test(path) ? "code" : "ai";
    if (/\.github\.io$/.test(host)) return "app";
    if (host === "github.com") return "repo";
    return "other";
  }
  function lkOff() { return Array.isArray(meta.lkOff) ? meta.lkOff : []; }
  function lkPicks(links) { var off = lkOff(); return (links || []).filter(function (l) { var t = lkType(l && l.url); return t && off.indexOf(t) < 0; }); }
  function lkAllHtml(links) {
    var have = {}; (links || []).forEach(function (l) { var t = lkType(l && l.url); if (t) have[t] = (have[t] || 0) + 1; });
    var kinds = LK_TYPES.filter(function (x) { return have[x.k]; }); if (!kinds.length) return "";
    var n = lkPicks(links).length, off = lkOff();
    return '<div class="lk-all"><button type="button" class="lk-allbtn" data-act="linkall"' + (n ? "" : " disabled") + ' title="Open every ticked kind of link at once">Open all \u00b7 ' + n + '</button>' +
      '<span class="lk-kinds" title="Tap a kind to include or skip it. The choice applies to every card and syncs across your devices.">' + kinds.map(function (x) {
        var on = off.indexOf(x.k) < 0;
        return '<button type="button" class="lk-kind' + (on ? " on" : "") + '" data-act="lktype" data-lkt="' + x.k + '" aria-pressed="' + on + '">' + (on ? "\u2713 " : "") + esc(x.l) + (have[x.k] > 1 ? " \u00b7 " + have[x.k] : "") + '</button>';
      }).join("") + '</span></div>';
  }
  function lkToggleType(t) {
    if (!t) return; var off = lkOff().slice(), i = off.indexOf(t);
    if (i >= 0) off.splice(i, 1); else off.push(t);
    meta.lkOff = off; save(); cloudPushBoard(); renderAll();
  }
  /* must run straight from the click: browsers only allow new tabs inside a user gesture */
  function lkOpenAll(it) {
    var picks = lkPicks(it && it.links); if (!picks.length) { toast("Nothing ticked to open."); return; }
    var opened = 0, blocked = 0, folders = 0;
    picks.forEach(function (l) {
      var u = String(l.url).trim();
      if (isLocalPath(u)) { folders++; openLocalPath(u); return; }
      var w = null; try { w = window.open(u, "_blank"); } catch (e) {}
      if (w) { try { w.opener = null; } catch (e) {} opened++; } else blocked++;
    });
    if (blocked) toast("Your browser blocked " + blocked + " of " + (opened + blocked) + " tabs. Allow pop-ups for this site (address bar icon), then tap Open all again.");
    else if (opened) toast("Opened " + opened + (opened === 1 ? " tab" : " tabs") + (folders ? " and sent " + folders + (folders === 1 ? " folder" : " folders") + " to your PC" : "") + ".");
  }
  function lkCopy(t) {
    function fb() { var ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast("Path copied — paste it in Explorer."); } catch (e2) { window.prompt("Copy this path:", t); } document.body.removeChild(ta); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { toast("Path copied — paste it in Explorer."); }, fb); else fb();
  }
  function renderLinks() {
    var host = $("lkList"); if (!host) return;
    var ls = linkList();
    host.innerHTML = ls.length ? ls.map(function (l) {
      var web = isWebUrl(l.url);
      return '<div class="lk-row" data-lkid="' + esc(l.id) + '"><span class="lk-ic">' + (web ? "\ud83c\udf10" : "\ud83d\udcc1") + '</span>' +
        (web ? '<a class="lk-t" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.t || l.url) + '</a>' : '<span class="lk-t">' + esc(l.t || l.url) + '</span>') +
        '<span class="lk-u" title="' + esc(l.url) + '">' + esc(l.url) + '</span>' +
        (web ? '<a class="tbtn lk-open" href="' + esc(l.url) + '" target="_blank" rel="noopener">Open</a>' : '<button type="button" class="tbtn" data-lkact="copy">Copy path</button>') +
        '<button type="button" class="sub-del" data-lkact="del" title="Remove">\u00d7</button></div>';
    }).join("") : '<div class="lk-empty">No links yet — add your Claude chat, GitHub repo, and project folders below.</div>';
  }

  var plEditing = null, plAskSel = null;
  function openPlaceEd(id) {
    plEditing = id || null;
    var p = id ? placeList().find(function (x) { return x.id === id; }) : null;
    $("plTitle").textContent = p ? "Edit place" : "Add place";
    $("plName").value = p ? p.name : "";
    $("plCoords").value = p && p.lat != null ? p.lat + ", " + p.lng : "";
    $("plItems").value = p ? (p.items || []).map(function (i) { return i.t; }).join("\n") : "";
    plAskSel = p && p.ask ? p.ask.d : null;
    $("plAskT").value = p && p.ask && p.ask.t ? p.ask.t : "18:00";
    Array.prototype.forEach.call($("plAskDays").children, function (b) { b.classList.toggle("on", plAskSel === +b.getAttribute("data-hday")); });
    $("plDelete").style.display = p ? "" : "none";
    $("placeModal").classList.add("open");
    setTimeout(function () { $("plName").focus(); }, 30);
  }
  function savePlaceEd() {
    var name = $("plName").value.trim(); if (!name) { $("plName").focus(); return; }
    var old = plEditing ? placeList().find(function (x) { return x.id === plEditing; }) : null;
    var oldItems = old ? (old.items || []) : [];
    var m = $("plCoords").value.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    var items = $("plItems").value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean).map(function (txt) {
      var keep = oldItems.find(function (i) { return i.t === txt; });
      return { id: keep ? keep.id : "pi" + Math.random().toString(36).slice(2, 8), t: txt };
    });
    var p = { id: plEditing || "pl" + Date.now().toString(36), name: name, items: items };
    if (m) { p.lat = parseFloat(m[1]); p.lng = parseFloat(m[2]); }
    if (plAskSel != null) p.ask = { d: plAskSel, t: $("plAskT").value || "18:00" };
    if (!Array.isArray(meta.places)) meta.places = [];
    var i = meta.places.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) meta.places[i] = p; else meta.places.push(p);
    save(); cloudPushBoard();
    $("placeModal").classList.remove("open");
    renderPlaces(); renderTodayScreen();
    toast("Place saved.");
  }
  function deletePlaceEd() {
    if (!plEditing) return;
    if (!confirm("Delete this place and its list?")) return;
    meta.places = placeList().filter(function (x) { return x.id !== plEditing; });
    delete entries["place:" + plEditing]; save(); cloudDeleteEntry("place:" + plEditing); cloudPushBoard();
    $("placeModal").classList.remove("open");
    renderPlaces(); renderTodayScreen();
    toast("Place deleted.");
  }

  /* ---------------- SCREEN: TODAY ---------------- */
  /* Routines scheduled today \u2014 commute-friendly: they ignore mode hours
     and sit just below the priority tasks, above the weekly targets. */
  function effStreak(r, st, t) {
    return (st.doneDate === t || st.doneDate === prevScheduledIso(r, t)) ? (st.streak || 0) : 0;
  }
  function streakChip(n) {
    return n > 0 ? '<span class="streak" title="Current streak">' + HIC.flame + n + " day" + (n === 1 ? "" : "s") + "</span>" : "";
  }
  function hRoutineRow(r, isDone, eff) {
    return '<div class="trow rtn' + (isDone ? " done" : "") + '">' +
      '<button class="hcheck' + (isDone ? " on" : "") + '" data-hact="rtoggle2" data-hkey="' + esc(r.id) + '" aria-label="Toggle done">' + HIC.check + "</button>" +
      '<div class="tmain"><div class="hname">' + esc(r.name) + "</div>" +
      '<div class="hsub"><span class="hchip rtn">' + esc((r.cat || "").trim() || "Routine") + "</span>" + streakChip(eff) + routineLinkChips(r.links) + "</div></div></div>";
  }
  /* Special tasks that belong on today's plate: urgent (even undated),
     due today, or overdue \u2014 filtered by the current mode. */
  function todaySpecialRows(mode) {
    var out = [];
    activeItems("app").concat(activeItems("study")).filter(isSpecialItem).forEach(function (it) {
      activeSubs(subs(it.id)).forEach(function (x) {
        if (!subModeOk(x.md, mode)) return;
        var v = whenView(x), w = v && v.w;
        var overdue = !!(w && w.pastDue && !x.done);
        var isToday = !!(w && w.diff === 0);
        var soon = !!(v && v.soon && !x.done);   // countdown deadline inside 7 days
        if (!(x.urg || isToday || overdue || soon)) return;
        out.push({ it: it, x: x, v: v, w: w, od: overdue, asap: !x.done && (x.urg || (v && v.asap)), soon: soon });
      });
    });
    out.sort(function (a, b) {
      function rk(o) { return o.x.done ? 6 : o.od ? 0 : o.x.urg ? 1 : o.asap ? 2 : o.soon ? 3 : 4; }
      var ra = rk(a), rb = rk(b); if (ra !== rb) return ra - rb;
      var aw = a.x.when || "9999", bw = b.x.when || "9999";
      return aw < bw ? -1 : aw > bw ? 1 : 0;
    });
    return out;
  }
  var trayOpen = false;
  function hSubRow(r, dim) {
    var v = r.v;
    var odDays = r.od ? Math.max(0, -(r.w.diff)) : 0;
    var chip = r.od ? "" : v ? '<span class="hwhen' + (r.x.done ? "" : v.cls) + '">' + esc(v.label) + "</span>" : "";
    return '<div class="trow' + (r.x.done ? " done" : "") + (r.od ? " od" : r.asap ? " asap" : "") + (r.soon ? " soon" : "") + (dim ? " dim" : "") + '">' +
      '<button class="hcheck' + (r.x.done ? " on" : "") + '" data-hact="sub2" data-hkey="' + esc(r.it.id) + '" data-hsid="' + esc(r.x.id) + '" aria-label="Toggle done"' + subCompletionAttrs(r.it.id, r.x) + '>' + HIC.check + "</button>" +
      '<div class="tmain"><div class="hname">' + esc(r.x.t || "task") + "</div>" +
      '<div class="hsub">' +
      (r.od ? '<span class="hchip odflag">OVERDUE' + (odDays > 0 ? " \u00b7 " + odDays + (odDays === 1 ? " day" : " days") : " \u00b7 today") + "</span>" : r.asap ? '<span class="hchip asapflag">' + IC.flag + "ASAP</span>" : "") +
      '<span class="hsrc">' + esc(r.it.name) + "</span>" + chip + subModeTag(r.x) + subCtxChips(r.x) + "</div></div></div>";
  }
  /* ---- Build band (v52): ranked apps at the top of Today. Must + Can x4 + Will ---- */
  function bandOn() { return getMode() !== "office"; }
  function bHue(id) { var n = labelFor(id).name || String(id), h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0; return h % 360; }
  function bMono(id) { var n = String(labelFor(id).name || "").replace(/[^A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/g, ""); return n ? esc(n.slice(0, 2)) : "\u2022"; }
  function bFill(id) { var p = subProgress(id); return p ? Math.round(p.pct * 100) : (targetDone(id) ? 100 : 0); }
  function bTile(id, o) {
    var pr = subProgress(id), nx = nextSub(id), done = targetDone(id);
    return '<button type="button" class="btile' + (done ? " done" : "") + '" style="--h:' + bHue(id) + ';--fill:' + bFill(id) + '%" data-hact="bopen" data-hkey="' + esc(id) + '">' +
      '<div class="bt-top">' + (o.rank ? '<span class="bt-rk">' + o.rank + '</span>' : '') + '<span class="bt-gl">' + bMono(id) + '</span>' +
      (pr ? '<span class="bt-pill' + (done ? "" : " soft") + '">' + (done ? "\u2713 " : "") + pr.done + '/' + pr.total + '</span>' : (o.star ? '<span class="bt-pill soft">\u2605 target</span>' : '')) + '</div>' +
      (o.role ? '<div class="bt-role">' + o.role + '</div>' : '') +
      '<div class="bt-nm">' + esc(labelFor(id).name) + '</div>' +
      '<div class="bt-nx">' + (done ? "done for the week" : nx ? esc(nx) : "no open subtasks") + '</div></button>';
  }
  function renderBuildBand() {
    var host = $("buildBand"); if (!host) return;
    var head = host.previousElementSibling;
    if (!bandOn()) { host.style.display = "none"; if (head) head.style.display = "none"; renderStudyBand(); return; }
    host.style.display = ""; if (head) head.style.display = "";
    var ranked = rankedApps();
    if (!ranked.length) {
      if ($("buildCount")) $("buildCount").textContent = "";
      host.innerHTML = '<div class="bb-none">No apps in This Week yet \u2014 star up to five on the Week board inside Sphere and they show up here, ranked.</div>';
      renderStudyBand(); return;
    }
    if ($("buildCount")) $("buildCount").textContent = "#1 of " + ranked.length;
    var fiveA = fiveApps(), m0 = fiveA[0], cans = fiveA.slice(1, 5), will = ranked[fiveA.length] || null;   // v111: empty slots stay empty
    if (will && getEntry(will).sph !== true) will = null;   // v113: "next in line" is an orbit app, never one outside the sphere
    if (!m0) { host.innerHTML = '<div class="bb-none">No targets this week \u2014 open Sphere and add your targets there.</div>'; renderStudyBand(); return; }
    var pr = subProgress(m0), nx = nextSub(m0), done0 = targetDone(m0);
    var h = '<div class="btile bhero' + (done0 ? " done" : "") + '" role="button" tabindex="0" style="--h:' + bHue(m0) + ';--fill:' + bFill(m0) + '%" data-hact="bopen" data-hkey="' + esc(m0) + '">' +
      '<span class="bt-rk big">1</span>' +
      '<div class="bh-main"><div class="bt-role must">Must</div><div class="bt-nm">' + esc(labelFor(m0).name) + '</div>' +
      '<div class="bt-nx">' + (done0 ? "done for the week \u2713" : nx ? 'next \u00b7 <b>' + esc(nx) + '</b>' : "no open subtasks \u2014 open it and add the next phase") + '</div></div>' +
      '<div class="bh-acts">' + (pr ? '<span class="bt-pill soft">' + pr.done + ' / ' + pr.total + '</span>' : '') +
      '<button type="button" class="bt-b go" data-hact="bopen" data-hkey="' + esc(m0) + '">Open</button>' +
      '<button type="button" class="bt-b hold" data-hact="bhold" data-hkey="' + esc(m0) + '" title="Park it for 24 hours \u2014 it returns at this rank">Hold 24h</button></div></div>';
    if (cans.length) h += '<div class="bb-cans">' + cans.map(function (id, i) { return bTile(id, { rank: i + 2, role: "Can" }); }).join("") + '</div>';
    if (will) h += '<div class="bb-will" data-hact="bopen" data-hkey="' + esc(will) + '"><span class="bb-wrk">6</span><span class="bb-wtx">Will \u00b7 <b>' + esc(labelFor(will).name) + '</b>' + (nextSub(will) ? ' \u2014 ' + esc(nextSub(will)) : '') + '</span><span class="bb-wt">next in line</span></div>';
    host.innerHTML = h;
    renderStudyBand();
  }
  /* ---- Study band (v55): starred Study targets, directly under Build ---- */
  function studyTargets() { return targetOrder.filter(function (k) { return kindOf(k) === "study" && modeOf(k) === getMode(); }); }
  function renderStudyBand() {
    var host = $("studyBand"); if (!host) return;
    var head = host.previousElementSibling, st = studyTargets();
    if (!st.length) { host.style.display = "none"; if (head) head.style.display = "none"; return; }
    host.style.display = ""; if (head) head.style.display = "";
    var d = st.filter(targetDone).length;
    if ($("studyCount")) $("studyCount").textContent = d + " of " + st.length;
    host.innerHTML = '<div class="bb-study">' + st.map(function (id) { return bTile(id, { star: true }); }).join("") + '</div>';
  }

  /* ---- Build sheet: the Week-tab detail panel, opened over Today ---- */
  var BS_ID = null;
  function openBuildSheet(id, overDraft) {
    if (!itemById(id)) return;
    BS_ID = id; detailOpen[id] = true;
    paintBuildSheet();
    $("buildSheet").classList.toggle("over-sd", !!overDraft && !!(window.WFSphereDraft && window.WFSphereDraft.isOpen()));
    $("buildSheet").classList.add("open");
  }
  function paintBuildSheet() {
    var id = BS_ID; if (!id) return;
    var lab = labelFor(id), r = rankOf(id), role = rankRole(r), pr = subProgress(id);
    $("bsBox").style.setProperty("--h", bHue(id));
    $("bsHead").innerHTML = '<span class="bs-rk' + (r === 1 ? " must" : "") + '">' + (r || bMono(id)) + '</span>' +
      '<div class="bs-t"><div class="bs-cr">' + esc(lab.crumb || "App") + (role ? " \u00b7 " + role : "") + '</div><div class="bs-nm">' + esc(lab.name) + '</div></div>' +
      (pr ? '<span class="bs-n">' + pr.done + '/' + pr.total + '</span>' : '<span></span>') +
      '<button class="bs-x" data-hact="bclose" title="Close">\u00d7</button>';
    $("bsBody").innerHTML = '<div class="item open bs-item" data-key="' + esc(id) + '" data-kind="' + kindOf(id) + '">' + detailHtml(id) + '</div>';
    requestAnimationFrame(function () { sizeNotes($("bsBody").querySelector(".notes")); });
  }
  function closeBuildSheet() { if (BS_ID) detailOpen[BS_ID] = false; BS_ID = null; var b = $("buildSheet"); if (!b) return; var od = b.classList.contains("over-sd"); b.classList.remove("open", "over-sd"); if (od && window.WFSphereDraft && window.WFSphereDraft.isOpen()) window.WFSphereDraft.refresh(); }
  function refreshBuildSheet() {
    if (!BS_ID) return;
    var box = $("bsBody"); if (!box) return;
    if (box.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    paintBuildSheet();
  }

  function renderTodayScreen() {
    var host = $("todayRows"); if (!host) return;
    var mode = getMode(), t = hTodayIso();
    var rows = [], total = 0, done = 0;
    /* 0 \u2014 weekly place check-ins (e.g. "Going to Shin-\u014ckubo?" on Friday evening) */
    placeNudges(t).forEach(function (p) { rows.push(nudgeCard(p)); });
    /* 1 \u2014 urgent / due / overdue Special tasks (window-suppressed unless ASAP) */
    var live = [], tray = [];
    var ctxHidden = 0;
    todaySpecialRows(mode).forEach(function (r) { if (!ctxOk(r.x)) { ctxHidden++; return; } (!r.asap && !r.od && !inWindow(r.x.md) ? tray : live).push(r); });
    if (CTX_FILTER) rows.push('<div class="ctxnote">Showing <b>' + esc(CTX_FILTER) + '</b> \u2014 ' + esc(ctxLabel(CTX_FILTER).toLowerCase()) + (ctxHidden ? ' \u00b7 ' + ctxHidden + ' task' + (ctxHidden === 1 ? "" : "s") + ' hidden' : '') + '</div>');
    /* overdue banner \u2014 the guilt trip is the point */
    var odRows = live.filter(function (r) { return r.od; });
    if (odRows.length) {
      var maxD = Math.max.apply(null, odRows.map(function (r) { return Math.max(1, -(r.w.diff)); }));
      rows.push('<div class="od-banner">' + IC.flag + "<b>" + odRows.length + " overdue</b><span>" +
        (maxD >= 2 ? "oldest has waited " + maxD + " days \u2014 " : "") +
        "one tap each and the slate is clean.</span></div>");
    }
    live.forEach(function (r) { total++; if (r.x.done) done++; rows.push(hSubRow(r)); });
    /* 2 \u2014 place lists: planned for today, or you're near the spot */
    placeList().forEach(function (p) { if (placeActive(p, t)) rows.push(placeCard(p, t, true)); });
    /* 3 \u2014 routines scheduled today (tests etc. \u2014 doable on the commute, so no hour-tray) */
    var dow = new Date().getDay();
    var rlist = routineList().filter(function (r) { return (r.mode || "personal") === mode && (r.days || []).indexOf(dow) >= 0; });
    rlist.sort(function (a, b) {
      var ad = getEntry("routine:" + a.id).doneDate === t ? 1 : 0, bd = getEntry("routine:" + b.id).doneDate === t ? 1 : 0;
      return ad - bd || String(a.cat || "").toLowerCase().localeCompare(String(b.cat || "").toLowerCase()) || String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
    });
    rlist.forEach(function (r) {
      var st = getEntry("routine:" + r.id), isDone = st.doneDate === t;
      total++; if (isDone) done++;
      rows.push(hRoutineRow(r, isDone, effStreak(r, st, t)));
    });
    /* 4 \u2014 weekly targets */
    targetOrder.forEach(function (id) {
      if (modeOf(id) !== mode) return;
      if (kindOf(id) === "app" && bandOn()) return;   // apps live in the Build band above
      if (kindOf(id) === "study") return;             // study targets live in the Study band
      total++; if (targetDone(id)) done++;
      rows.push(hTaskRow({ itemId: id, done: targetDone(id), star: true, act: "ttoggle", rank: kindOf(id) === "app" ? rankOf(id) : 0 }));
    });
    /* 5 \u2014 tasks scheduled onto today from the Calendar tab */
    schedList(t, mode).forEach(function (s) {
      if (targetOrder.indexOf(s.itemId) >= 0) return;
      total++; if (s.done) done++;
      rows.push(hTaskRow({ key: s.key, itemId: s.itemId, done: s.done, act: "stoggle" }));
    });
    /* 6 \u2014 tray: single-mode tasks waiting for their hours */
    if (tray.length) {
      tray.forEach(function (r) { total++; if (r.x.done) done++; });
      var hrs = modeHours()[mode === "office" ? "o" : "p"];
      rows.push('<button class="htray" data-hact="tray">' + (trayOpen ? "Hide" : "Show") + " " + tray.length + " task" + (tray.length === 1 ? "" : "s") + " waiting for " + mode + " hours (" + fmtRange(hrs) + ")</button>");
      if (trayOpen) tray.forEach(function (r) { rows.push(hSubRow(r, true)); });
    }
    var cnt = $("todayCount"); if (cnt) cnt.textContent = done + "/" + total;
    host.innerHTML = rows.join("") || '<div class="hs-empty">Nothing on today\u2019s plate \u2014 star a weekly target or schedule a task from the Calendar tab.</div>';
    var now = new Date();
    var dw = $("todayDow"); if (dw) dw.textContent = now.toLocaleDateString("en-GB", { weekday: "long" });
    var dd = $("todayDate"); if (dd) dd.textContent = now.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  }

  /* ---------------- SCREEN: CALENDAR ---------------- */
  function hDcell(d, otherMonth) {
    var dIso = hIso(d), mode = getMode(), tasks = schedList(dIso, mode), dsubs = datedSubs(dIso, mode);
    var anyOd = dsubs.some(function (r) { return r.od; });
    var dots = dsubs.slice(0, 3).map(function (r) { return '<i class="' + (r.od ? "od" : r.asap ? "asap" : "sp") + '"></i>'; })
      .concat(tasks.slice(0, 3).map(function (s) { var k = kindOf(s.itemId); return "<i" + (k !== "app" ? ' class="' + k + '"' : "") + "></i>"; })).slice(0, 4).join("");
    return '<button class="dcell' + (dIso === hTodayIso() ? " today" : "") + (dIso === hSel ? " sel" : "") + (otherMonth ? " othermonth" : "") + (anyOd ? " hasod" : "") + '" data-hact="day" data-hkey="' + dIso + '">' +
      '<span class="dw">' + d.toLocaleDateString("en-GB", { weekday: "narrow" }) + "</span>" +
      '<span class="dn">' + d.getDate() + "</span>" +
      '<span class="dots">' + dots + "</span>" +
      "</button>";
  }
  function renderCalScreen() {
    var strip = $("hWeekstrip"); if (!strip) return;
    var sel = new Date(hSel + "T00:00:00");
    var monday = new Date(sel); monday.setDate(sel.getDate() - ((sel.getDay() + 6) % 7));
    var sHtml = "";
    for (var i = 0; i < 7; i++) { var d = new Date(monday); d.setDate(monday.getDate() + i); sHtml += hDcell(d, false); }
    strip.innerHTML = sHtml;

    var grid = $("hMonthgrid"), gHtml = "";
    var first = new Date(hAnchor.getFullYear(), hAnchor.getMonth(), 1);
    var start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
    for (var j = 0; j < 42; j++) {
      var dd = new Date(start); dd.setDate(start.getDate() + j);
      gHtml += hDcell(dd, dd.getMonth() !== hAnchor.getMonth());
    }
    grid.innerHTML = gHtml;
    $("hCalMonth").textContent = (hMonthMode ? hAnchor : sel).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    $("hCalCard").classList.toggle("month", hMonthMode);
    $("hCalExpand").textContent = hMonthMode ? "Week" : "Month";

    $("hDayLabel").textContent = hSel === hTodayIso() ? "Today \u2014 " + hFmt(hSel) : hFmt(hSel);
    var mode = getMode(), tasks = schedList(hSel, mode), dsubs = datedSubs(hSel, mode);
    var nAll = tasks.length + dsubs.length;
    $("hDayN").textContent = nAll ? nAll + (nAll === 1 ? " task" : " tasks") : "free";
    var dayHtml = dsubs.map(function (r) { return hSubRow(r); }).join("") +
      tasks.map(function (s) { return hTaskRow({ key: s.key, itemId: s.itemId, done: s.done, act: "stoggle", removable: true }); }).join("");
    /* overdue tasks sit on dates you may not be looking at — offer a jump */
    var od = overdueSubs(mode), odHere = dsubs.filter(function (r) { return r.od; }).length;
    var odBanner = "";
    if (od.length && od.length > odHere) {
      var oldest = od[0], away = Math.max(1, -oldest.diff);
      odBanner = '<button class="od-banner cal-od" data-hact="odjump" data-hkey="' + oldest.iso + '">' + IC.flag +
        "<b>" + od.length + " overdue</b><span>oldest has waited " + away + (away === 1 ? " day" : " days") + " \u2014 tap to open that day</span></button>";
    }
    $("hDayRows").innerHTML = odBanner + (dayHtml || '<div class="hs-empty">No tasks on this day.</div>');
  }
  function hNavCal(dir) {
    if (hMonthMode) hAnchor = new Date(hAnchor.getFullYear(), hAnchor.getMonth() + dir, 1);
    else { var d = new Date(hSel + "T00:00:00"); d.setDate(d.getDate() + dir * 7); hSel = hIso(d); }
    renderCalScreen();
  }

  /* ---- schedule sheet ---- */
  function openSched() {
    schedKind = getMode() === "office" ? "office" : "app";
    $("schedDate").textContent = hFmt(hSel);
    renderSchedSheet();
    $("schedModal").classList.add("open");
  }
  function renderSchedSheet() {
    var tabs = $("schedTabs");
    Array.prototype.forEach.call(tabs.children, function (b) { b.classList.toggle("on", b.getAttribute("data-hkind") === schedKind); });
    var body = $("schedBody"), rows = "";
    arrFor(schedKind).forEach(function (it) {
      if (isSpecialItem(it)) return;
      var added = !!entries["sched:" + hSel + ":" + it.id];
      var color = schedKind === "app" ? catColor(it.group) : "oklch(0.55 0.13 " + hueFor(it.group) + ")";
      rows += '<button class="pick' + (added ? " added" : "") + '" data-hact="spick" data-hkey="' + esc(it.id) + '">' +
        '<span class="pdot" style="background:' + color + '"></span>' +
        '<span class="ptxt"><span class="pname">' + esc(it.name) + '</span><br><span class="pcrumb">' + esc(it.group) + "</span></span>" +
        (added ? '<span class="ptag" style="background:var(--on)">Added</span>' : "") +
        "</button>";
    });
    body.innerHTML = rows || '<div class="modal-empty">Nothing in this pool yet.<br>Add items on the Week board inside Sphere first.</div>';
  }

  /* ---------------- SCREEN: ROUTINES ---------------- */
  function routineList() { return Array.isArray(meta.routines) ? meta.routines : []; }
  function routineCats() {
    var seen = {}, out = [];
    routineList().forEach(function (r) { var c = (r.cat || "").trim(); if (c && !seen[c.toLowerCase()]) { seen[c.toLowerCase()] = 1; out.push(c); } });
    return out.sort();
  }
  function prevScheduledIso(r, fromIso) {
    var d = new Date(fromIso + "T00:00:00");
    for (var i = 1; i <= 7; i++) { d.setDate(d.getDate() - 1); if ((r.days || []).indexOf(d.getDay()) >= 0) return hIso(d); }
    return null;
  }
  /* 14-day history strip: did the tests actually happen every day? */
  function histStrip(r, st, t) {
    var hist = Array.isArray(st.hist) ? st.hist : [];
    var cells = "", d = new Date(t + "T00:00:00");
    d.setDate(d.getDate() - 13);
    for (var i = 0; i < 14; i++) {
      var iso = hIso(d), sched = (r.days || []).indexOf(d.getDay()) >= 0;
      var dDone = hist.indexOf(iso) >= 0 || st.doneDate === iso;
      var cls = dDone ? "d" : !sched ? "off" : iso === t ? "p" : "m";
      var tip = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) + (dDone ? " \u2014 done" : !sched ? "" : iso === t ? " \u2014 today" : " \u2014 missed");
      cells += '<i class="' + cls + '" title="' + esc(tip) + '"></i>';
      d.setDate(d.getDate() + 1);
    }
    return '<span class="rhist" title="Last 14 days">' + cells + "</span>";
  }
  function renderRoutinesScreen() {
    var host = $("routineRows"); if (!host) return;
    var mode = getMode(), t = hTodayIso(), dow = new Date().getDay();
    var DL = ["M", "T", "W", "T", "F", "S", "S"];
    var list = routineList().filter(function (r) { return (r.mode || "personal") === mode; });
    list.sort(function (a, b) {
      var at = (a.days || []).indexOf(dow) >= 0 ? 0 : 1, bt = (b.days || []).indexOf(dow) >= 0 ? 0 : 1;
      return at - bt || String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
    });
    var todayN = 0, doneN = 0, html = "";
    /* group by category \u2014 e.g. "Quick tests", "Written tests"; uncategorised last */
    var cats = [], byCat = {};
    list.forEach(function (r) {
      var c = (r.cat || "").trim();
      if (!byCat[c]) { byCat[c] = []; cats.push(c); }
      byCat[c].push(r);
    });
    cats.sort(function (a, b) { return (a === "") - (b === "") || a.toLowerCase().localeCompare(b.toLowerCase()); });
    cats.forEach(function (c) {
      if (c || cats.length > 1) html += '<div class="rcat">' + (c ? esc(c) : "Other") + '<span class="rcat-n">' + byCat[c].length + "</span></div>";
      byCat[c].forEach(function (r) {
      var isToday = (r.days || []).indexOf(dow) >= 0;
      var st = getEntry("routine:" + r.id);
      var isDone = st.doneDate === t;
      var eff = effStreak(r, st, t);
      if (isToday) { todayN++; if (isDone) doneN++; }
      var dots = DL.map(function (l, i) {
        var jsDay = (i + 1) % 7;
        return "<i" + ((r.days || []).indexOf(jsDay) >= 0 ? ' class="on"' : "") + ">" + l + "</i>";
      }).join("");
      html += '<div class="rrow' + (isToday ? "" : " offday") + (isDone && isToday ? " done" : "") + '">' +
        '<button class="hcheck' + (isDone ? " on" : "") + '" data-hact="rtoggle" data-hkey="' + esc(r.id) + '" aria-label="Toggle done">' + HIC.check + "</button>" +
        '<div class="rmain"><span class="rname">' + esc(r.name) + "</span>" +
        '<div class="rmeta">' + streakChip(eff) + routineLinkChips(r.links) + "</div>" +
        histStrip(r, st, t) +
        '<span class="daydots">' + dots + "</span></div>" +
        '<button class="redit" data-hact="redit" data-hkey="' + esc(r.id) + '" title="Edit routine">' + HIC.pen + "</button>" +
        "</div>";
      });
    });
    var cnt = $("routineCount"); if (cnt) cnt.textContent = doneN + "/" + todayN;
    host.innerHTML = html || '<div class="hs-empty">No ' + esc(mode) + ' routines yet \u2014 add one below.</div>';
  }
  function toggleRoutine(id) {
    var r = routineList().find(function (x) { return x.id === id; }); if (!r) return;
    var rk = "routine:" + id, st = getEntry(rk), t = hTodayIso();
    var hist = Array.isArray(st.hist) ? st.hist.slice() : [];
    if (st.doneDate === t) {
      var prev = st.prev || {};
      patch(rk, { doneDate: prev.doneDate || null, streak: prev.streak || 0, prev: null, hist: hist.filter(function (d) { return d !== t; }) });
    } else {
      var cont = !!(st.doneDate && st.doneDate === prevScheduledIso(r, t));
      if (hist.indexOf(t) < 0) hist.push(t);
      hist.sort(); if (hist.length > 120) hist = hist.slice(hist.length - 120);
      patch(rk, { prev: { doneDate: st.doneDate || null, streak: st.streak || 0 }, doneDate: t, streak: cont ? (st.streak || 0) + 1 : 1, hist: hist });
    }
    renderRoutinesScreen(); renderTodayScreen();
  }

  /* ---- routine editor ---- */
  var rtEditing = null, rtDaySel = [];
  function openRoutineEd(id) {
    rtEditing = id || null;
    var r = id ? routineList().find(function (x) { return x.id === id; }) : null;
    $("rtTitle").textContent = r ? "Edit routine" : "Add routine";
    $("rtName").value = r ? r.name : "";
    rtDaySel = r ? (r.days || []).slice() : [1, 2, 3, 4, 5];
    var rMode = r ? (r.mode || "personal") : getMode();
    $("rtCat").value = r ? (r.cat || "") : "";
    $("rtCatList").innerHTML = routineCats().map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join("");
    Array.prototype.forEach.call($("rtDays").children, function (b) { b.classList.toggle("on", rtDaySel.indexOf(+b.getAttribute("data-hday")) >= 0); });
    Array.prototype.forEach.call($("rtMode").children, function (b) { b.classList.toggle("on", b.getAttribute("data-hmode") === rMode); });
    $("rtLinks").value = r ? linksToText(r.links) : "";
    $("rtDelete").style.display = r ? "" : "none";
    $("routineModal").classList.add("open");
    setTimeout(function () { $("rtName").focus(); }, 30);
  }
  function closeRoutineEd() { $("routineModal").classList.remove("open"); }
  function saveRoutineEd() {
    var name = $("rtName").value.trim(); if (!name) { $("rtName").focus(); return; }
    var modeBtn = $("rtMode").querySelector(".on");
    var r = {
      id: rtEditing || uid(),
      name: name,
      days: rtDaySel.slice().sort(),
      cat: $("rtCat").value.trim(),
      mode: modeBtn ? modeBtn.getAttribute("data-hmode") : "personal",
      links: parseLinksText($("rtLinks").value)
    };
    if (!Array.isArray(meta.routines)) meta.routines = [];
    var i = meta.routines.findIndex(function (x) { return x.id === r.id; });
    if (i >= 0) meta.routines[i] = r; else meta.routines.push(r);
    save(); cloudPushBoard();
    closeRoutineEd(); renderRoutinesScreen();
    toast("Routine saved.");
  }
  function deleteRoutineEd() {
    if (!rtEditing) return;
    if (!confirm("Delete this routine and its streak?")) return;
    meta.routines = routineList().filter(function (x) { return x.id !== rtEditing; });
    delete entries["routine:" + rtEditing]; save(); cloudDeleteEntry("routine:" + rtEditing); cloudPushBoard();
    closeRoutineEd(); renderRoutinesScreen();
    toast("Routine deleted.");
  }

  /* ---------------- live info cards (weather + trains via info-feeds.js) ---------------- */
  function renderFeeds() {
    if (!window.WF_FEEDS || !$("wxMain")) return;
    WF_FEEDS.loadWeather().then(function (wx) {
      var t = wx.today; if (!t) return;
      $("wxMain").textContent = t.label + " \u00b7 " + t.tMax + "\u00b0 / " + t.tMin + "\u00b0";
      $("wxSub").textContent = t.rainy ? "carry an umbrella" : "no rain expected";
      $("wxCard").classList.toggle("warn", !!t.rainy);
    }).catch(function () {
      $("wxMain").textContent = "Offline";
      $("wxSub").textContent = "couldn\u2019t reach the forecast";
    });
    var nt = WF_FEEDS.nextTrains();
    if (nt.trains && nt.trains.length) {
      var first = nt.trains[0];
      $("trainMain").textContent = first.time + " \u00b7 in " + first.inMin + " min";
      $("trainSub").textContent = nt.label + (nt.trains[1] ? " \u00b7 then " + nt.trains[1].time : "");
    } else {
      $("trainMain").textContent = "No trains";
      $("trainSub").textContent = nt.note || "outside timetable window";
    }
    WF_FEEDS.checkDelays().then(function (d) {
      var bad = Object.keys(d).filter(function (k) { return !d[k].ok; });
      if (bad.length) {
        $("trainCard").classList.add("warn");
        var names = bad.map(function (k) { return WF_FEEDS.LINE_NAMES[k]; }).join(", ");
        $("trainSub").textContent = names + ": " + (d[bad[0]].text || "delays reported").slice(0, 60);
      } else $("trainCard").classList.remove("warn");
    }).catch(function () {});
  }

  /* ---------------- MODE + TABS + WIRING ---------------- */
  function renderHome() {
    if (!$("scrToday")) return;
    renderBuildBand(); renderTodayScreen(); renderCalScreen(); renderRoutinesScreen(); renderWish(); renderPlaces(); renderChats();
  }

  function applyMode(mode, focusSeg) {
    setMode(mode);
    document.body.setAttribute("data-mode", mode);
    renderCols();   // build 17: Special section + agenda on the Week tab follow the mode too
    var seg = $("modeSeg"); if (!seg) return;
    seg.setAttribute("data-active", mode);
    Array.prototype.forEach.call(seg.querySelectorAll(".seg"), function (btn) {
      var on = btn.getAttribute("data-mode") === mode;
      btn.setAttribute("aria-checked", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
      if (on && focusSeg) btn.focus();
    });
    renderHome();
  }

  /* ---- v40: Claude Chats — saved discussions with their claude.ai links ---- */
  function chatsArr() { if (!Array.isArray(meta.cchats)) meta.cchats = []; return meta.cchats; }
  /* v41: chats live inside the Week tab's folders (the manually added groups on apps/study/office).
     Folder list is derived from item groups, so new folders appear here automatically. */
  var CHAT_VIEW = "";
  var CHAT_NEWFOLD = ""; /* folder picked (via chips) for the next save */
  try { CHAT_VIEW = localStorage.getItem("wf-chatview") || ""; } catch (e) {}
  function saveChatView() { try { localStorage.setItem("wf-chatview", CHAT_VIEW); } catch (e) {} }
  /* stable color per folder name */
  /* v60: a folder can override its auto colour (meta.cfoldHue[lowercase name] = hue) */
  function foldHueOv() { if (!meta.cfoldHue || typeof meta.cfoldHue !== "object") meta.cfoldHue = {}; return meta.cfoldHue; }
  function foldHue(n) { n = n || ""; var ov = foldHueOv()[n.toLowerCase()]; if (ov != null && !isNaN(+ov)) return +ov; var h = 0; for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360; return h; }
  function chatHue(c) { return c && c.hue != null && !isNaN(+c.hue) ? +c.hue : foldHue((c && c.fold) || "Unsorted"); }
  function chatById(id) { var r = null; chatsArr().forEach(function (c) { if (c.id === id) r = c; }); return r; }
  var CHUES = [20, 45, 85, 145, 175, 210, 255, 290, 320];
  function hueSwatches(act, attrs, cur, autoLbl) {
    var a = Object.keys(attrs).map(function (k) { return ' data-' + k + '="' + esc(attrs[k]) + '"'; }).join("");
    var has = cur != null && !isNaN(+cur);
    return CHUES.map(function (h) { return '<button type="button" class="hsw' + (has && +cur === h ? " on" : "") + '" style="--h:' + h + '" data-chact="' + act + '"' + a + ' data-hue="' + h + '" aria-label="Colour ' + h + '"></button>'; }).join("") +
      '<button type="button" class="hsw auto' + (has ? "" : " on") + '" data-chact="' + act + '"' + a + ' data-hue="">' + esc(autoLbl) + '</button>';
  }
  var CHAT_FOLDHUE_OPEN = false;
  /* v60: chat tile — solid folder colour, first line + star; tap opens the detail sheet */
  function ctileHtml(c) {
    var h = chatHue(c), tg = c.tag && SUB_TAGS[c.tag] ? SUB_TAGS[c.tag] : "";
    return '<button type="button" class="ctile' + (c.star ? " starred" : "") + '" style="--h:' + h + '" data-cact="csheet" data-cid="' + esc(c.id) + '">' +
      '<span class="ct-top"><span class="ct-fold">' + esc(c.fold || "Unsorted") + '</span>' + (c.star ? '<span class="ct-star">\u2605</span>' : '') + '</span>' +
      '<span class="ct-t">' + esc(c.t || "Untitled discussion") + '</span>' +
      '<span class="ct-bot">' + (tg ? '<span class="ct-tag">' + esc(tg) + '</span>' : '') + (c.url ? '<span class="ct-open">Open \u2197</span>' : '<span class="ct-open dim">no link yet</span>') + '</span></button>';
  }
  /* v60: chat detail sheet */
  var CS_ID = null;
  function openChatSheet(id) { CS_ID = id; paintChatSheet(); var m = $("chatSheet"); if (m) m.classList.add("open"); }
  function closeChatSheet() { var m = $("chatSheet"); if (m) m.classList.remove("open"); CS_ID = null; }
  function csBtn(act, lbl, on) { return '<button type="button" class="cs-b' + (on ? " on" : "") + '" data-chact="' + act + '">' + lbl + '</button>'; }
  function paintChatSheet() {
    var c = chatById(CS_ID), hd = $("csHead"), bd = $("csBody"), box = $("csBox"); if (!c || !hd || !bd) { closeChatSheet(); return; }
    var h = chatHue(c), fl = c.fold || "Unsorted", em = foldEmo(fl) || "\ud83d\udcac";
    if (box) box.style.setProperty("--h", h);
    hd.innerHTML = '<span class="wsem">' + em + '</span><div class="wst-t"><div class="wscr">' + esc(fl) + (c.star ? " \u00b7 starred" : "") + '</div><div class="wsnm">' + esc(c.t || "Untitled discussion") + '</div></div><button type="button" class="bs-x" data-chact="csclose" title="Close">\u00d7</button>';
    var tg = c.tag && SUB_TAGS[c.tag] ? SUB_TAGS[c.tag] : "";
    bd.innerHTML =
      (c.url ? '<a class="cs-open" href="' + esc(c.url) + '" target="_blank" rel="noopener">Open chat \u2197<span>' + esc(c.url.replace(/^https?:\/\//, "")) + '</span></a>' : '<button type="button" class="cs-open none" data-chact="cslink">+ Add the claude.ai link</button>') +
      '<div class="cs-acts">' + csBtn("csstar", (c.star ? "\u2605 Unstar" : "\u2606 Star"), c.star) + csBtn("csmove", "Move") + csBtn("csrename", "Rename") + csBtn("cslink", c.url ? "Edit link" : "Add link") + csBtn("cscopy", "Copy link") + csBtn("cstag", tg ? "Tag \u00b7 " + esc(tg) : "Tag", !!tg) + '</div>' +
      '<div class="wtk" style="margin-top:14px">Tile colour</div><div class="cf-hues in-sheet">' + hueSwatches("cshue", {}, c.hue, "Folder colour") + '</div>' +
      '<div class="wsfoot"><span class="cs-meta">' + (c.u ? "updated " + new Date(c.u).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "") + '</span><button type="button" class="tbtn danger" data-chact="csdel" style="margin-left:auto">Delete</button></div>';
  }
  /* keyword -> emoji per folder name; first match wins, folder svg as fallback */
  var FOLD_EMO = [[/cod|dev|program|app|software/i, "\ud83d\udcbb"], [/academ|thesis|research|univ|college/i, "\ud83c\udf93"], [/math|ai\b|_ai|ml|data/i, "\ud83e\udde0"], [/language|vocab|german|english|study/i, "\ud83d\udcda"], [/financ|money|invest|budget/i, "\ud83d\udcb0"], [/health|fit|gym|med/i, "\ud83e\ude7a"], [/mechan|hardware|robot|cad/i, "\u2699\ufe0f"], [/roadmap|plan|goal/i, "\ud83e\udded"], [/design|art|draw|ui/i, "\ud83c\udfa8"], [/3d|model|print/i, "\ud83e\uddca"], [/office|work|team|meet/i, "\ud83d\udcbc"], [/home|house|family/i, "\ud83c\udfe1"], [/travel|trip/i, "\u2708\ufe0f"], [/music|audio/i, "\ud83c\udfb5"], [/game/i, "\ud83c\udfae"], [/general|misc|other|unsorted/i, "\ud83d\uddc2\ufe0f"]];
  function foldEmo(n) { for (var i = 0; i < FOLD_EMO.length; i++) if (FOLD_EMO[i][0].test(n || "")) return FOLD_EMO[i][1]; return ""; }
  /* folders sectioned by Week-tab column (Apps / Study / Office), same as the board */
  function chatFolderSections() {
    var seen = {}, secs = [{ k: "app", label: "Apps", fs: [] }, { k: "study", label: "Study", fs: [] }, { k: "office", label: "Office", fs: [] }];
    secs.forEach(function (s) { (arrFor(s.k) || []).forEach(function (it) { var g = (it.group || "").trim(); if (g && !seen[g.toLowerCase()]) { seen[g.toLowerCase()] = 1; s.fs.push(g); } }); });
    var extra = [];
    sharedRecordFolds().forEach(function (g) { g = (g || "").trim(); if (g && !seen[g.toLowerCase()]) { seen[g.toLowerCase()] = 1; extra.push(g); } });
    if (extra.length) secs.push({ k: "other", label: "My folders", fs: extra });
    return secs;
  }
  function chatCustomFolds() { if (!Array.isArray(meta.cfolders)) meta.cfolders = []; return meta.cfolders; }
  function sharedRecordFolds() {
    return chatCustomFolds().concat(chatsArr().map(function(c){return c.fold || "";}),
      vaultArr().map(function(v){return vfoldOf(v);}));
  }
  function chatFolderList() {
    var seen = {}, out = [];
    [state.apps, state.study, state.office || []].forEach(function (arr) { (arr || []).forEach(function (it) { var g = (it.group || "").trim(); if (g && !seen[g.toLowerCase()]) { seen[g.toLowerCase()] = 1; out.push(g); } }); });
    sharedRecordFolds().forEach(function (g) { g = (g || "").trim(); if (g && !seen[g.toLowerCase()]) { seen[g.toLowerCase()] = 1; out.push(g); } });
    out.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
    return out;
  }
  function saveChats() {   // v103: only the changed record goes up; the board row only when the order changed
    save(); if (!cloudConfigured()) return;
    if (!boardPulled) { recSync(); boardDirty = true; return; }   // v104: the record itself goes up now; the order waits for the pull
    cloudPushBoard();   // v104: records go up via recSync; the board row only if a key on it (e.g. the order) actually changed
  }

  /* ============================================================
     WISHLIST (v53) — "buy this at that shop". meta.wish rides on
     the __board row, synced like the Vault. One line per item.
     ============================================================ */
  function wishArr() { if (!Array.isArray(meta.wish)) meta.wish = []; return meta.wish; }
  /* ---- v88 · R016 purchase board (wf-purchase-adapter.js) ----------------------------------
     The Wishlist also shows wf.purchases.board(): every open purchase_request to Cost, all senders,
     plus ones logged in the last 30 days. WF's own ¥ items (from_app 'wf') merge with the local item by
     payload.id. Box = boxOf(row): Cost's real shop once logged (display only), else plan_shop, else Unsorted.
     Boxes come from wf.purchases.shops() (Cost's list); a drop calls planShop / clearPlan.
     Other senders' items: read-only except the shop; delete = hide() on this device. */
  var PB = { rows: [], shops: null, shAt: 0, at: 0, busy: false, err: "", views: {}, closed: {}, review:null, planBusy:false };
  /* v96: Wishlist is a shop assigner, not a purchase record — Cost keeps the history. Open = reply->>'status' is null. */
  function pOpen(r) { return !!r && (r.reply==null || typeof r.reply==="object" && !Array.isArray(r.reply) && r.reply.status==null); }
  // A malformed reply can hold planning, but cannot prove a Cost decision
  // or prune a locally retained sender wish.
  function pDecided(r) { return !!(r && r.reply && typeof r.reply==="object" && !Array.isArray(r.reply) && typeof r.reply.status==="string" && r.reply.status); }
  function pApi() { return window.wf && window.wf.purchases; }
  function pShopNames() { var names=Array.isArray(PB.shops) ? PB.shops.filter(function (x) { return x && typeof x.name==="string" && x.name.trim() && PB.shops.filter(function (s) { return s && s.name===x.name; }).length===1; }).map(function (x) { return x.name; }) : []; return names.length?names:null; }
  /* Cost's spelling of a shop name; "" when Cost's list is loaded and the name isn't on it. */
  function pCanon(name) {
    var n = String(name || "").trim(), L = pShopNames(); if (!n || !L) return n;
    var low = n.toLowerCase(); for (var i = 0; i < L.length; i++) if (L[i].toLowerCase() === low) return L[i];
    return "";
  }
  var P_SENDER = { wf: "Weekly Focus", sukkiri: "Sukkiri", exercise: "Exercise", cost: "Cost" };
  function pSender(r) { var a = String((r && r.from_app) || ""); return P_SENDER[a] || (a ? a.charAt(0).toUpperCase() + a.slice(1) : "Other"); }
  function pStatus(r) { return (r && r.reply && r.reply.status) || "pending"; }
  function pItems(r) { var p = (r && r.payload) || {}; return Array.isArray(p.items) ? p.items : (p.item ? [{ name: p.item, qty: p.quantity }] : []); }
  function pTitle(r) {
    var t = pItems(r).map(function (x) { var n = String(x.name || x.item || "").trim(), q = x.qty != null ? x.qty : x.quantity; return n && q != null && Number(q) !== 1 ? n + " \u00d7" + q : n; }).filter(Boolean).join(", ");
    return t || "(request)";
  }
  function pView(r) {
    var api = pApi(), st = pStatus(r), logged = st === "logged";
    return { id: "p:" + encodeURIComponent(JSON.stringify([r.seq,api.keyOf(r)])), t: pTitle(r), shop: api.boxOf(r) || "", done: logged,
      doneAt: logged ? (Date.parse((r.reply && r.reply.at) || r.created_at) || Date.now()) : null, at: Date.parse(r.created_at) || 0, pr: r, ext: true };
  }
  function pById(id) { return PB.views[id] || null; }
  /* Local items + board rows, for rendering only. Handlers look the real item up again by id. */
  function wishAll() {
    var api = pApi(), rows = api ? PB.rows : [], own = Object.create(null), used = new Set(), out = [];
    rows.forEach(function (r) { if (r.from_app === "wf" && r.src_addr && r.src_addr.board_id===cloud.board && r.payload && r.payload.id != null) { var key=String(r.payload.id); own[key]=Object.prototype.hasOwnProperty.call(own,key) ? null : r; } });
    wishArr().forEach(function (w) {
      var r = w.ak && w.ak.dir === "out" ? own[akReqId(w)] : null;
      if (!r) { out.push(w); return; }
      used.add(r);
      out.push(Object.assign({}, w, { pr:r, shop:api.boxOf(r)||"", t:pTitle(r) }));
    });
    PB.views = {};
    rows.forEach(function (r) { if (used.has(r)) return; var v = pView(r); PB.views[v.id] = v; out.push(v); });
    return out.filter(function (w) { return !w.done; });
  }
  function pWishlistOpen() { var h = $("wishRows"); return !!(h && h.offsetParent !== null); }
  async function pRefresh(force) {
    var api = pApi(),ctx=rmScope(); if (!ctx || !api || akNotReady() || PB.busy) return;
    PB.busy = true;
    try {
      var needShops = force || !PB.shops || Date.now() - PB.shAt > 10 * 60e3;
      var res = await Promise.all([api.board(), needShops ? api.shops() : Promise.resolve(PB.shops)]);
      if (!rmCurrent(ctx) || api!==pApi()) return;
      var hid = api.hidden();
      var all = res[0] || []; PB.closed = {};
      all.forEach(function (r) { if (pDecided(r) && r.from_app === "wf" && r.src_addr && r.src_addr.board_id===ctx.board && r.payload && r.payload.id != null) PB.closed[String(r.payload.id)] = 1; });
      PB.rows = all.filter(function (r) { return pOpen(r) && !hid.has(api.keyOf(r)); });
      if (needShops) { PB.shops = res[1] || []; PB.shAt = Date.now(); }
      PB.at = Date.now(); PB.err = "";
      akLog("purchase board: " + PB.rows.length + " rows, " + (PB.shops || []).length + " Cost shops");
    } catch (e) { if (!rmCurrent(ctx) || api!==pApi()) return; PB.err = e.message; console.warn("[ak] purchase board failed", e.message); }
    if (!rmCurrent(ctx) || api!==pApi()) return;
    PB.busy = false;
    try { renderWish(); renderHome(); } catch (e) {}
  }
  /* A drop only opens a review. The snapshot displayed below is immutable;
     refresh/render cannot submit it or change its revision. */
  function pPlanRender() { renderWish(); renderHome(); }
  async function pPlan(row, shop) {
    var api=pApi(),ctx=rmScope();
    if (!ctx || !api || !row || PB.rows.indexOf(row)<0) { toast("Purchase list changed — select it again"); return; }
    if (PB.planBusy || PB.review) { toast("Finish or cancel the purchase review first"); return; }
    PB.planBusy=true;
    try {
      var review=shop!==null ? await api.planShop(row,shop,PB.shops) : await api.clearPlan(row);
      if (!rmCurrent(ctx) || api!==pApi()) return;
      if (PB.rows.indexOf(row)<0) { toast("Purchase list changed during review — select it again"); return; }
      PB.review=review;
      if (WS_SHOP) closeWishSheet();
      toast("Review the exact Cost request and confirm the shop change");
    } catch(e) {
      if (!rmCurrent(ctx) || api!==pApi()) return;
      toast("Shop not changed — "+e.message);
    } finally {
      if (rmCurrent(ctx) && api===pApi()) { PB.planBusy=false; pPlanRender(); }
    }
  }
  function pReviewHtml() {
    var api=pApi(); if (!api) return "";
    var h="", pending=[];
    function detail(s) {
      return '<pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:18rem;overflow:auto;font-size:.8em">' + esc(JSON.stringify(s,null,2)) + '</pre>';
    }
    function change(c) { return c.op==="put" ? c.value.shop : "Unsorted (clear plan)"; }
    if (PB.review) {
      var v=PB.review;
      h+='<section class="wpb" style="display:block" aria-label="Review purchase plan"><strong>Review before changing planned shop</strong><p>Only the planned shop changes. Cost keeps purchase decisions and the sender keeps item, quantity and price.</p><p>New shop: '+esc(change(v.change))+'</p><p>Exact current source and plan revision:</p>'+detail(v.snapshot)+
        '<button type="button" class="tbtn primary" data-hact="pplanconfirm">Confirm reviewed change</button> <button type="button" class="tbtn" data-hact="pplancancel">Cancel</button></section>';
    }
    try { pending=api.pending(); }
    catch(e) { return h+'<p class="wpb-err">Purchase journal needs recovery; stored requests kept. '+esc(e.message)+'</p>'; }
    pending.forEach(function (v) {
      var uncertain=v.state==="pending", label=uncertain?"Awaiting exact confirmation":v.state==="conflict"?"Revision conflict — review required":"Rejected — "+v.response.rejection_code;
      h+='<section class="wpb" style="display:block" aria-label="Retained purchase plan"><strong>'+esc(label)+'</strong><p>'+esc(v.params.p_target.key)+' · #'+esc(String(v.params.p_target.seq))+' → '+esc(change(v.params.p_change))+'</p>'+
        '<details><summary>Original reviewed request and exact payload</summary>'+detail(v.review)+detail(v.params)+'</details>'+
        (uncertain?'<button type="button" class="tbtn primary" data-hact="pplanretry" data-hkey="'+esc(v.id)+'">Retry exact request</button>':
        '<details><summary>Current server state</summary>'+detail(v.response.current)+'</details><p>After acknowledging, select the item again to review a new change. No automatic retry or revision refresh.</p><button type="button" class="tbtn" data-hact="pplanack" data-hkey="'+esc(v.id)+'">Acknowledge and review again</button>')+'</section>';
    });
    return h;
  }
  async function pPlanAction(action,id) {
    var api=pApi(),ctx=rmScope(); if (!api || !ctx || PB.planBusy) return;
    if (action==="pplancancel") { PB.review=null; pPlanRender(); return; }
    if (action==="pplanack") {
      try { api.acknowledge(id); toast("Review a fresh change if still needed"); }
      catch(e) { toast(e.message); }
      pPlanRender(); return;
    }
    var review=PB.review;
    if (action==="pplanconfirm" && !review) return;
    PB.planBusy=true;
    try {
      var result=action==="pplanconfirm" ? await api.submit(review) : await api.retry(id);
      if (!rmCurrent(ctx) || api!==pApi()) return;
      if (result.status==="saved") { toast("Planned shop confirmed by Cost"); pRefresh(true); }
      else if (result.status==="conflict") toast("Purchase changed — retained for explicit review");
      else if (result.status==="rejected") toast("Shop change rejected — review the retained outcome");
      else toast("Purchase confirmation pending");
    } catch(e) {
      if (!rmCurrent(ctx) || api!==pApi()) return;
      toast("Shop not confirmed — review retained requests. "+e.message);
    } finally {
      if (rmCurrent(ctx) && api===pApi()) { if (action==="pplanconfirm") PB.review=null; PB.planBusy=false; pPlanRender(); }
    }
  }
  function pRowOf(w) { return w ? (w.ext ? w.pr : (wishAll().filter(function (v) { return v.id === w.id; })[0] || {}).pr || null) : null; }
  function saveWish() { save(); cloudPushBoard(); }
  function wishParse(text) {
    var out = [];
    String(text || "").split(/\r?\n/).forEach(function (line) {
      line = line.trim(); if (!line) return;
      var ix = line.indexOf(":"), shop = "", rest = line;
      if (ix > 0) { shop = line.slice(0, ix).trim(); rest = line.slice(ix + 1); }
      rest.split(",").forEach(function (t) {
        t = t.trim().replace(/^[-\u2022*]\s*/, ""); if (!t) return;
        out.push({ id: uid(), shop: shop ? wishShopName(shop) : "", t: t, at: Date.now(), done: false });
      });
    });
    return out;
  }
  /* keep one casing per shop: reuse an existing name, a Place name, else as typed */
  function wishShopName(s) {
    var cn = pShopNames() ? pCanon(s) : ""; if (cn) return cn;
    var low = s.toLowerCase(), hit = null;
    wishArr().forEach(function (w) { if (!hit && String(w.shop || "").toLowerCase() === low) hit = w.shop; });
    if (!hit) placeList().forEach(function (p) { if (!hit && String(p.name || "").toLowerCase() === low) hit = p.name; });
    return hit || s;
  }
  function wishAddFromInput() {
    var el = $("wishInp"); if (!el) return;
    var items = wishParse(el.value);
    if (!items.length) { el.focus(); return; }
    wishArr().push.apply(wishArr(), items);
    el.value = ""; saveWish(); renderWish(); renderHome();
    var offList = pShopNames() ? items.filter(function (w) { return w.shop && !pCanon(w.shop); }) : [];
    if (offList.length) { toast("“" + offList[0].shop + "” isn’t one of Cost’s shops — added to Unsorted"); return; }
    toast(items.length === 1 ? (items[0].shop ? "Added to " + items[0].shop : "Added to Unsorted \u2014 drag it onto a box") : items.length + " items added");
  }
  function wishPrune() {
    wishArr().forEach(function (w) { if (String(w.shop || "").toLowerCase() === "anywhere") w.shop = ""; });
    var before = wishArr().length;
    meta.wish = wishArr().filter(function (w) { return !w.done && !(w.ak && w.ak.dir === "out" && PB.closed[akReqId(w)]); });
    return meta.wish.length !== before;
  }
  function pDisplayShop(w) { return w.pr ? String(w.shop || "") : pCanon(w.shop); }
  function wishFor(shopName) {
    var low = String(shopName || "").toLowerCase();
    return wishAll().filter(function (w) { return !w.done && !!low && (w.pr ? pDisplayShop(w)===shopName : pDisplayShop(w).toLowerCase()===low); });
  }
  /* ---- v54: boxes · journey · unsorted tray · shop sheet ---- */
  /* v96: boxes exist only while they hold something to plan; picking a shop files the selected item or opens its sheet */
  var SP_Q = "";
  function openShopPick() { SP_Q = ""; paintShopPick(); var m = $("shopPickModal"); if (m) m.classList.add("open"); var i = $("spSearch"); if (i) { i.value = ""; setTimeout(function () { i.focus(); }, 50); } }
  function closeShopPick() { var m = $("shopPickModal"); if (m) m.classList.remove("open"); }
  function paintShopPick() {
    var bd = $("spBody"); if (!bd) return;
    var L = pShopNames() || [], q = SP_Q.trim().toLowerCase(), shown = {};
    wShops().forEach(function (x) { shown[x.name.toLowerCase()] = 1; });
    var list = L.filter(function (n) { return !q || n.toLowerCase().indexOf(q) >= 0; });
    var cnt = $("spCount"); if (cnt) cnt.textContent = list.length + " of " + L.length + " shops";
    if (!L.length) { bd.innerHTML = '<div class="bb-none">Cost\u2019s shop list hasn\u2019t loaded yet \u2014 tap \u21bb in the Wishlist and try again.</div>'; return; }
    bd.innerHTML = list.length ? '<div class="sp-grid">' + list.map(function (n) {
      var has = shown[n.toLowerCase()];
      return '<button type="button" class="sp-opt' + (has ? " on" : "") + '" style="--h:' + wHue(n) + '" data-sp="' + esc(n) + '">' + wEmo(n) + ' <span>' + esc(n) + '</span>' + (has ? '<b>has items</b>' : '') + '</button>';
    }).join("") + '</div>' : '<div class="bb-none">No Cost shop matches \u201c' + esc(SP_Q.trim()) + '\u201d. Shops are added in Cost; tap \u21bb here afterwards.</div>';
  }
  var WISH_VIEW = "boxes", WISH_SEL = null, WS_SHOP = null, WS_MOVE = null, WS_DET = null;
  var P_SELECT=null, P_DRAG=null, P_MOVE=null;
  /* v86: item detail (needed-by, notes, request source/budget) — hidden until the item is tapped in its shop sheet */
  function wDetHtml(w) {
    if (w.ext) {
      var r = w.pr, p = r.payload || {}, st = pStatus(r);
      var lines = pItems(r).map(function (x) {
        var q = x.qty != null ? x.qty : x.quantity, pr = x.price != null ? x.price : x.est_price;
        return '<li>' + esc(String(x.name || x.item || "")) + (q != null ? ' \u00d7' + esc(String(q)) : '') + (pr != null ? ' <span class="wsd-p">\u00a5' + esc(String(pr)) + '</span>' : '') + '</li>';
      }).join("");
      var box = pApi().boxOf(r);
      return '<div class="wsdet"><div class="wsd-src">From ' + esc(pSender(r)) + ' \u00b7 Cost buys it \u00b7 ' + esc(st) +
        (st === "logged" && r.reply && r.reply.shop ? ' at ' + esc(r.reply.shop) : '') + '</div>' +
        (lines ? '<ul class="wsd-items">' + lines + '</ul>' : '') +
        (p.note || p.notes ? '<div class="wsd-src">' + esc(String(p.note || p.notes)) + '</div>' : '') +
        '<div class="wsd-src">' + (st === "logged" ? "Shown at the shop Cost used." : "You can change the shop; everything else belongs to " + esc(pSender(r)) + ".") + (box ? "" : " Not in a shop yet.") + '</div>' +
        '<div class="wsd-act"><button type="button" class="tbtn" data-hact="wdet" data-hkey="' + esc(w.id) + '">Close</button></div></div>';
    }
    var a = w.ak || null, m = (a && a.meta) || {}, s = akState(w);
    var src = s === "in" ? "Requested by " + akSrcLabel(w) + " \u00b7 Cost buys it" : s === "off" ? "WF only \u2014 tap \u00a5 to send to Cost" : AK_TIP[s];
    var bud = m.budget_cap != null ? " \u00b7 budget " + (!m.currency || m.currency === "JPY" ? "\u00a5" : m.currency + " ") + m.budget_cap : "";
    return '<div class="wsdet"><div class="wsd-src">' + esc(src + bud) + '</div>' +
      '<label class="wsd-f"><span>Needed by</span><input type="date" id="wdNeed" value="' + esc(w.need || "") + '"></label>' +
      '<textarea id="wdNotes" rows="2" placeholder="Notes">' + esc(w.notes || "") + '</textarea>' +
      '<div class="wsd-act"><button type="button" class="tbtn" data-hact="wdet" data-hkey="' + esc(w.id) + '">Close</button><button type="button" class="tbtn primary" data-hact="wdsave" data-hkey="' + esc(w.id) + '">Save</button></div></div>';
  }
  var WEMO = { medical: "\ud83d\udc8a", pharmacy: "\ud83d\udc8a", nitori: "\ud83d\udecb\ufe0f", daiso: "\ud83e\uddfa", amazon: "\ud83d\udce6", "don quijote": "\ud83d\udc27", uniqlo: "\ud83d\udc55", muji: "\ud83e\uddf4", ikea: "\ud83e\ude91", supermarket: "\ud83d\uded2", konbini: "\ud83c\udfea" };
  function wEmo(n) { return WEMO[String(n || "").toLowerCase()] || "\ud83d\udecd\ufe0f"; }
  function wHue(n) { var h = 0; n = String(n || ""); for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0; return h % 360; }
  function wishFlow() { if (!meta.wishFlow || !Array.isArray(meta.wishFlow.stops)) meta.wishFlow = { name: "Next run", stops: [] }; return meta.wishFlow; }
  function wShops(withEmpty) {
    var m = Object.create(null), order = [], L = pShopNames();
    if (L && withEmpty) L.forEach(function (n) { var k = n; if (!m[k]) { m[k] = { name: n, open: 0, all: 0, items: [] }; order.push(k); } });
    wishAll().forEach(function (w) {
      var n = pDisplayShop(w); if (!n) return;
      var k = n; if (!m[k]) { m[k] = { name: n, open: 0, all: 0, items: [] }; order.push(k); }
      m[k].all++; if (!w.done) m[k].open++; m[k].items.push(w);
    });
    return order.map(function (k) { return m[k]; });
  }
  function wShop(name) { return wShops(true).find(function (s) { return s.name===name; }) || null; }
  function wOpenOf(name) { var s = wShop(name); return s ? s.open : 0; }
  function wTileHtml(s, stopState) {
    var near = wishNear(s.name);
    var tag = near ? "nearby" : s.open ? "to buy" : "empty";
    return '<button type="button" class="wtile' + (near ? " near" : "") + (WISH_SEL ? " target" : "") + '" style="--h:' + wHue(s.name) + ';--fill:0%" data-hact="wtile" data-hkey="' + esc(s.name) + '" data-wshop="' + esc(s.name) + '">' +
      '<span class="wcnt">' + s.open + '</span><span class="wem">' + wEmo(s.name) + '</span><span class="wnm">' + esc(s.name) + '</span><span class="wtag">' + tag + '</span></button>';
  }
  function wChipHtml(w) { return '<button type="button" class="wchip' + (WISH_SEL === w.id ? " sel" : "") + '"' + (w.notes || w.need ? ' title="' + esc([w.need ? "by " + w.need : "", w.notes || ""].filter(Boolean).join(" \u00b7 ")) + '"' : '') + ' draggable="true" data-hact="wchip" data-hkey="' + esc(w.id) + '" data-wid="' + esc(w.id) + '"><span class="g">\u283f</span>' + esc(w.t) + akBadge(w) + '</button>'; }
  function renderWishTray() {
    var host = $("wishTray"); if (!host) return;
    var un = wishAll().filter(function (w) { return !w.done && !pDisplayShop(w); });
    if (!un.length) { host.style.display = "none"; host.innerHTML = ""; return; }
    host.style.display = "";
    host.innerHTML = '<div class="wtk">Unsorted <b>' + un.length + '</b><span class="wth">' + (WISH_SEL ? "now tap a box to file it" : "drag onto a box, or tap then tap the box") + '</span></div><div class="wchips">' + un.map(wChipHtml).join("") + '</div>';
  }
  function renderWish() {
    var host = $("wishRows"); if (!host) return;
    if (wishPrune()) saveWish();
    var S = wShops().filter(function (s) { return s.open > 0; }), open = wishAll();
    var Sx = pShopNames() && WISH_SEL ? wShops(true).filter(function (x) { return !x.open; }) : [];   /* every Cost shop as a target while filing */
    if ($("wishCount")) $("wishCount").textContent = open.length ? open.length + " to buy" : "";
    var seg = $("wishSeg"); if (seg) Array.prototype.forEach.call(seg.children, function (b) { b.classList.toggle("on", b.getAttribute("data-hkey") === WISH_VIEW); });
    renderWishTray();
    var h = "";
    if (WISH_VIEW === "boxes") {
      S.sort(function (a, b) { return (wishNear(b.name) - wishNear(a.name)) || (b.open - a.open) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()); });
      /* the Add shop tile shows even with no boxes, so an unsorted request (e.g. from Sukkiri) can still get a box */
      h = (S.length || Sx.length || pShopNames()) ? '<div class="wtiles' + (WISH_SEL ? " showall" : "") + '">' + S.map(function (s) { return wTileHtml(s); }).join("") +
          Sx.map(function (s) { return wTileHtml(s).replace('class="wtile', 'class="wtile empty'); }).join("") +
          (pShopNames() ? '<button type="button" class="wtile addshop" data-hact="wshopadd" title="Pick one of Cost\u2019s shops"><span class="wplus">+</span><span class="wnm">Add shop</span><span class="wtag">from Cost\u2019s list</span></button>' : '') + '</div>'
        : '<div class="bb-none">Cost\u2019s shop list hasn\u2019t loaded yet \u2014 tap \u21bb to load it, then add a shop.</div>';
    } else {
      var fl = wishFlow();
      fl.stops = fl.stops.filter(function (n) { return !!wShop(n); });
      var stops = fl.stops, cur = -1;
      for (var i = 0; i < stops.length; i++) if (wOpenOf(stops[i]) > 0) { cur = i; break; }
      var tot = 0; wishAll().forEach(function (w) { if (stops.some(function (n) { return n.toLowerCase() === pDisplayShop(w).toLowerCase(); })) tot++; });
      h += '<div class="wfl-h"><span class="wfl-n">' + esc(fl.name || "Next run") + '</span><span class="wfl-s">' + (stops.length ? stops.length + " stop" + (stops.length > 1 ? "s" : "") + " \u00b7 " + tot + " to buy" : "no stops yet \u2014 add from the pool below") + '</span>' +
        (stops.length ? '<button type="button" class="tbtn" data-hact="wflclear">Clear route</button>' : '') + '</div>';
      h += '<div class="wjscroll"><div class="wjourney" id="wJourney"><div class="wtrack"><div class="wfillbar' + ((cur <= 0 && !stops.some(function (n) { return wOpenOf(n) === 0; })) ? " empty" : "") + '" id="wFillbar"></div><span class="wwalker" id="wWalker">' + (cur < 0 && stops.length ? "\ud83c\udfc1" : "\ud83d\udeb6") + '</span></div>' +
        stops.map(function (n, i) {
          var s = wShop(n), st = s.open === 0 ? "done" : i === cur ? "cur" : "";
          return '<div class="wstop ' + st + '"><span class="wnode"></span><span class="wnum">' + (st === "done" ? "\u2713" : (i + 1)) + '</span>' + wTileHtml(s, st) +
            '<div class="wst-row"><span class="wst">' + (st === "done" ? "Done" : st === "cur" ? "You are here" : i === cur + 1 ? "Next" : "&nbsp;") + '</span>' +
            (i > 0 ? '<button type="button" class="wmv" data-hact="wflmv" data-hkey="' + i + '|-1" title="Move earlier">\u2039</button>' : '') +
            (i < stops.length - 1 ? '<button type="button" class="wmv" data-hact="wflmv" data-hkey="' + i + '|1" title="Move later">\u203a</button>' : '') + '</div></div>';
        }).join("") + '</div></div>';
      if (stops.length && cur < 0) h += '<div class="wfin">\ud83c\udfc1 Route complete \u2014 everything bought.</div>';
      var pool = S.filter(function (s) { return s.open > 0 && !stops.some(function (n) { return n.toLowerCase() === s.name.toLowerCase(); }); });
      h += '<div class="wpool"><div class="wtk">Shops not on this route \u00b7 tap to add as a stop</div><div class="wchips">' + (pool.length ? pool.map(function (s) { return '<button type="button" class="wshopchip" data-hact="wfladd" data-hkey="' + esc(s.name) + '">' + esc(s.name) + '<b>' + s.open + '</b></button>'; }).join("") : '<span class="wnone">' + (S.length ? "Everything with items is on the route." : "Add some items first.") + '</span>') + '</div></div>';
    }
    if (pApi()) h = '<div class="wpb">' + (PB.err ? '<span class="wpb-err">Cost list didn\u2019t load \u2014 ' + esc(PB.err) + '</span>' : PB.at ? '<span>Cost \u00b7 ' + PB.rows.length + ' request' + (PB.rows.length === 1 ? "" : "s") + ' \u00b7 ' + new Date(PB.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + '</span>' : '<span>Loading Cost\u2019s list\u2026</span>') +
      '<button type="button" class="wpb-r" data-hact="wpbref" title="Refresh from Cost">\u21bb</button></div>' + h;
    host.innerHTML = pReviewHtml()+h;
    if (WISH_VIEW === "flow") requestAnimationFrame(wPlaceWalker);
    if (WS_SHOP) paintWishSheet();
  }
  function wPlaceWalker() {
    var j = $("wJourney"), w = $("wWalker"), fb = $("wFillbar"); if (!j || !w || !fb) return;
    var tr = j.querySelector(".wtrack"), els = j.querySelectorAll(".wstop");
    if (!els.length) { w.style.display = "none"; fb.style.width = "0"; fb.classList.add("empty"); return; }
    w.style.display = "";
    var tl = tr.getBoundingClientRect();
    function cx(e) { var r = e.getBoundingClientRect(); return r.left + r.width / 2 - tl.left; }
    var cur = -1, lastDone = -1;
    for (var i = 0; i < els.length; i++) { if (els[i].classList.contains("cur")) cur = i; if (els[i].classList.contains("done")) lastDone = i; }
    var target = cur >= 0 ? els[cur] : els[els.length - 1];
    w.style.left = cx(target) + "px";
    var wpx = cur >= 0 ? (lastDone >= 0 ? cx(els[Math.min(lastDone, cur)]) : 0) : cx(els[els.length - 1]);
    if (cur < 0 && lastDone < 0) wpx = 0;
    fb.style.width = wpx + "px"; fb.classList.toggle("empty", wpx === 0);
  }
  function wishItemRow(w) {
    return '<label class="witem' + (w.done ? " done" : "") + '"><button class="sub-check' + (w.done ? " on" : "") + '" data-hact="wtog" data-hkey="' + esc(w.id) + '" aria-label="Bought"></button>' +
      '<span class="wtx">' + esc(w.t) + '</span>' + (w.ak || w.ext ? akBadge(w) : '') +   /* v88d: sender tag on other apps' items too */
      (w.done && w.doneAt ? '<span class="wdate">' + new Date(w.doneAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + '</span>' : '<span class="wdate">' + esc(w.shop || "Unsorted") + '</span>') +
      '<button class="sub-del" data-hact="wdel" data-hkey="' + esc(w.id) + '" title="Remove">\u00d7</button></label>';
  }
  /* shop sheet */
  function openWishSheet(name) { WS_SHOP = name; WS_MOVE = null; P_MOVE=null; WS_DET = null; paintWishSheet(); var m = $("wishSheet"); if (m) m.classList.add("open"); }
  function closeWishSheet() {
    var m = $("wishSheet"); if (m) m.classList.remove("open");
    if (WS_SHOP && WISH_VIEW === "flow") { var st = wishFlow().stops, i = -1; st.forEach(function (n, k) { if (n.toLowerCase() === WS_SHOP.toLowerCase()) i = k; });
      if (i >= 0 && wOpenOf(WS_SHOP) === 0) { var nx = null; for (var k = i + 1; k < st.length; k++) if (wOpenOf(st[k]) > 0) { nx = st[k]; break; } toast(nx ? "Stop cleared \u2192 walking to " + nx : "Route complete \ud83c\udfc1"); } }
    WS_SHOP = null; WS_MOVE = null; P_MOVE=null; WS_DET = null;
  }
  function paintWishSheet() {
    var name = WS_SHOP, s = wShop(name), hd = $("wsHead"), bd = $("wsBody"); if (!hd || !bd) return;
    var items = s ? s.items.slice() : [], open = s ? s.open : 0, near = wishNear(name), pl = wishPlace(name), un = wishAll().filter(function (w) { return !pDisplayShop(w); });
    var st = wishFlow().stops, fi = -1; st.forEach(function (n, k) { if (n.toLowerCase() === String(name).toLowerCase()) fi = k; });
    var inFlow = WISH_VIEW === "flow" && fi >= 0, nx = null; if (inFlow) for (var k = fi + 1; k < st.length; k++) if (wOpenOf(st[k]) > 0) { nx = st[k]; break; }
    $("wsBox").style.setProperty("--h", wHue(name));
    hd.innerHTML = '<span class="wsem">' + wEmo(name) + '</span><div class="wst-t"><div class="wscr">' + (inFlow ? "stop " + (fi + 1) + " of " + st.length + (open ? " \u00b7 you are here" : " \u00b7 done") : near ? "nearby" : open ? open + " to buy" : "empty") + '</div><div class="wsnm">' + esc(name) + '</div></div>' +
      '<button type="button" class="bs-x" data-hact="wsclose" title="Close">\u00d7</button>';
    items.sort(function (a, b) { return (a.done - b.done) || ((a.at || 0) - (b.at || 0)); });
    bd.innerHTML = '<div class="wsitems">' + (items.length ? items.map(function (w) {
      var row = '<div class="wsit' + (w.done ? " done" : "") + (w.ext ? " ext" : "") + (WS_MOVE === w.id || WS_DET === w.id ? " moving" : "") + '"><button type="button" class="wsck" data-hact="wtog" data-hkey="' + esc(w.id) + '" aria-label="Bought"></button><span class="wst" role="button" data-hact="wdet" data-hkey="' + esc(w.id) + '" title="Details">' + esc(w.t) + '</span>' + akBadge(w) +
        '<button type="button" class="wsmv' + (WS_MOVE === w.id ? " on" : "") + '" data-hact="wmove" data-hkey="' + esc(w.id) + '" title="Move to another shop">' + (WS_MOVE === w.id ? "Cancel" : "Move") + '</button><button type="button" class="sub-del" data-hact="wdel" data-hkey="' + esc(w.id) + '">\u00d7</button></div>';
      if (WS_MOVE === w.id) {
        var others = wShops(true).filter(function (x) { return x.name!==name; });
        row += '<div class="wsmove"><span class="wtk" style="margin:0 6px 0 0">Move to</span>' +
          others.map(function (x) { return '<button type="button" class="wshopchip" style="--h:' + wHue(x.name) + '" data-hact="wmoveto" data-hkey="' + esc(w.id) + '|' + esc(x.name) + '">' + wEmo(x.name) + ' ' + esc(x.name) + '</button>'; }).join("") +
          '<button type="button" class="wshopchip un" data-hact="wmoveto" data-hkey="' + esc(w.id) + '|">\u2b06 Unsorted tray</button>' +
          (w.pr || pShopNames() ? '' : '<span class="wsnew"><input id="wsMoveNew" placeholder="new shop\u2026" autocomplete="off"><button type="button" class="tbtn" data-hact="wmovenew" data-hkey="' + esc(w.id) + '">Go</button></span>') + '</div>';
      }
      if (WS_DET === w.id) row += wDetHtml(w);
      return row;
    }).join("") : '<div class="wnone" style="padding:14px 0;text-align:center">Nothing here yet \u2014 file something from Unsorted or add below. The box shows on the board once it holds an item.</div>') + '</div>' +
      (un.length ? '<div class="wsmove"><span class="wtk" style="margin:0 6px 0 0">From Unsorted</span>' + un.map(function (u) { return '<button type="button" class="wshopchip" data-hact="wmoveto" data-hkey="' + esc(u.id) + '|' + esc(name) + '">' + esc(u.t) + '</button>'; }).join("") + '</div>' : '') +
      '<div class="wsadd"><input id="wsInp" placeholder="Add an item to ' + esc(name) + '\u2026" autocomplete="off"><button type="button" class="tbtn primary" data-hact="wsadd" data-hkey="' + esc(name) + '">Add</button></div>' +
      '<div class="wsfoot">' + (inFlow
        ? '<button type="button" class="tbtn" data-hact="wflskip" data-hkey="' + fi + '">Skip this stop</button><button type="button" class="tbtn wsdone" data-hact="wsdoneall" data-hkey="' + esc(name) + '">Done here' + (nx ? " \u2192 " + esc(nx) : "") + '</button>'
        : (pl ? '<span class="hchip planned">Place \u00b7 ' + esc(pl.name) + '</span>' : '<button type="button" class="tbtn" data-hact="wmkplace" data-hkey="' + esc(name) + '">+ Make a Place</button>') + (pShopNames() ? '' : '<button type="button" class="tbtn" data-hact="wrename" data-hkey="' + esc(name) + '">Rename shop</button>')) + '</div>';
  }
  // Capture the actual row at the beginning of an interaction. A board
  // refresh or scope transition invalidates a delayed drop/tap/move.
  function pAssignment(id) {
    var pv=pById(id), w=pv || wishArr().find(function (x) { return x.id===id; });
    if (!w) return null;
    return {id:id,generation:boardScope,board:cloud.board,api:pApi(),row:pv?pv.pr:pRowOf(w),local:pv?null:w};
  }
  function wAssign(id,shop,intent) {
    WISH_SEL=null; P_SELECT=null;
    if (!intent || intent.id!==id || intent.generation!==boardScope || intent.board!==cloud.board || intent.api!==pApi()) {
      toast("Selection changed — select the item again"); renderWish(); return;
    }
    var now=pAssignment(id);
    if (!now || now.row!==intent.row || now.local!==intent.local) {
      toast("Purchase list changed — select the item again"); renderWish(); return;
    }
    if (now.row) { pPlan(now.row,shop===""?null:shop); return; }
    var w=now.local;
    if (!w) return;
    if (w.ak && w.ak.dir==="out" && (w.ak.on || w.ak.pub)) { toast("Refresh the Cost request before changing its planned shop"); renderWish(); return; }
    w.shop=shop?wishShopName(shop):""; saveWish(); akEdit(w);
    renderWish(); renderHome(); toast(w.t+" → "+(w.shop||"Unsorted"));
  }
  function wishPlace(name) { var low = String(name || "").toLowerCase(), hit = null; placeList().forEach(function (p) { if (String(p.name || "").toLowerCase() === low) hit = p; }); return hit; }
  function wishNear(name) { var p = wishPlace(name); return !!(p && (nearIds[p.id] != null || (getEntry("place:" + p.id).plan === hTodayIso()))); }
  var FOLD_MODAL_CB = null;
  function openFoldModal(title, cur, cb) {
    var m = $("chatFoldModal"); if (!m) return;
    FOLD_MODAL_CB = cb;
    $("cfmTitle").textContent = title;
    var html = '<div class="cfm-grid top"><button type="button" class="cfm-opt none' + (!cur ? " on" : "") + '" data-cfm="">\ud83d\uddc2\ufe0f Unsorted</button><button type="button" class="cfm-opt newf" data-cfm="@new">+ New folder</button></div>';
    chatFolderSections().forEach(function (s) {
      if (!s.fs.length) return;
      html += '<div class="cfm-cat">' + esc(s.label) + '</div><div class="cfm-grid">' + s.fs.map(function (f) {
        var h = foldHue(f), on = cur === f, e2 = foldEmo(f);
        return '<button type="button" class="cfm-opt' + (on ? " on" : "") + '" data-cfm="' + esc(f) + '" style="' + (on ? 'background:oklch(0.55 0.16 ' + h + ');border-color:transparent;color:#fff' : 'color:oklch(0.45 0.16 ' + h + ');border-color:oklch(0.87 0.05 ' + h + ')') + '">' + (e2 ? e2 + " " : "") + esc(f) + (on ? " \u2713" : "") + '</button>';
      }).join("") + '</div>';
    });
    $("cfmBody").innerHTML = html;
    m.classList.add("open");
  }
  function closeFoldModal() { var m = $("chatFoldModal"); if (m) m.classList.remove("open"); FOLD_MODAL_CB = null; }
  /* ---- v46: Vault — personal records inside Chats, one template per category ---- */
  /* v92 · Addresses: structured + half-width. Country switch picks the shape (same as Bank).
     Records saved before v92 have no ctry and keep the old one-box shape ("_") until edited and given a country;
     the old text is then kept in f.old. Every address field is NFKC-normalised on save; "全角" copies full-width. */
  var V_ADDR_OLD = [{ k: "t", l: "Label (Home, Office\u2026)" }, { k: "name", l: "Name" }, { k: "a1", l: "Street / building", tp: "ta" }, { k: "city", l: "City & PIN" }, { k: "ph", l: "Phone" }, { k: "note", l: "Notes", tp: "ta" }];
  var V_ADDR_IN = [{ k: "t", l: "Label (Home, Office\u2026)" }, { k: "name", l: "Name" }, { k: "house", l: "House / flat / building" }, { k: "street", l: "Street / area / landmark" }, { k: "city", l: "City / town" }, { k: "district", l: "District" }, { k: "state", l: "State" }, { k: "pin", l: "PIN code (6 digits)", cl: "PIN" }, { k: "ph", l: "Phone" }, { k: "note", l: "Notes", tp: "ta" }];
  var V_ADDR_JP = [{ k: "t", l: "Label (Home, Office\u2026)" }, { k: "last", l: "\u59d3 Surname", cl: "\u59d3", zk: 1 }, { k: "first", l: "\u540d Given name", cl: "\u540d", zk: 1 }, { k: "last_kana", l: "\u30bb\u30a4 Surname in katakana", cl: "\u30bb\u30a4", kt: 1 }, { k: "first_kana", l: "\u30e1\u30a4 Given name in katakana", cl: "\u30e1\u30a4", kt: 1 }, { k: "name", l: "Name (old, one box)", lg: 1 }, { k: "postal_code", l: "\u90f5\u4fbf\u756a\u53f7 Postal code (336-0027)", cl: "\u3012", zk: 1, pc: 1 }, { k: "prefecture", l: "\u90fd\u9053\u5e9c\u770c Prefecture", zk: 1 }, { k: "city", l: "\u4f4f\u6240(\u5e02\u533a\u753a\u6751) City / ward", zk: 1 }, { k: "street", l: "\u4f4f\u6240(\u756a\u5730) Street & block no.", zk: 1 }, { k: "building", l: "\u5efa\u7269\u540d + \u90e8\u5c4b\u756a\u53f7 Building & room", zk: 1 }, { k: "romaji", l: "Romaji \u2014 full address for non-JP forms", tp: "ta" }, { k: "ph", l: "Phone", zk: 1 }, { k: "note", l: "Notes", tp: "ta" }];
  var VCATS = [
    { k: "vchat", l: "Chats", one: "chat", emo: "\ud83d\udcac", hue: 255, fs: [{ k: "t", l: "Topic" }, { k: "url", l: "Chat link", tp: "url" }, { k: "note", l: "Notes", tp: "ta" }] },
    { k: "addr", l: "Addresses", one: "address", emo: "\ud83c\udfe0", hue: 145, ctry: true, legacy: true, fs: V_ADDR_OLD, fsBy: { _: V_ADDR_OLD, IN: V_ADDR_IN, JP: V_ADDR_JP } },
    { k: "link", l: "Links", one: "link", emo: "\ud83d\udd17", hue: 210, fs: [{ k: "t", l: "Label" }, { k: "url", l: "URL", tp: "url" }, { k: "note", l: "Notes", tp: "ta" }] },
    { k: "login", l: "Logins & passwords", one: "login", emo: "\ud83d\udd11", hue: 45, sb: "Password", sl: "Copy the password only", fs: [{ k: "t", l: "Site / app" }, { k: "user", l: "Username / email", cl: "User" }, { k: "pw", l: "Password", tp: "pass" }, { k: "url", l: "Login page", tp: "url" }, { k: "note", l: "Notes", tp: "ta" }] },
    /* v61: Keys is shape-switched by its own Type field — same mechanism Bank uses for country. */
    { k: "keys", l: "Keys", one: "key", emo: "\ud83d\udddd\ufe0f", hue: 285, sb: "Key", sl: "Copy the key only", shape: "kind", fs: [{ k: "t", l: "Label (what this key is for)" }, { k: "kind", l: "Type", tp: "sel", opts: ["API key", "API / integration (multi\u2011field)", "License / product key", "Recovery codes", "SSH key", "Wi\u2011Fi password", "Access token", "Other"], cl: "Type" }, { k: "val", l: "Key", tp: "pass" }, { k: "acct", l: "Account / service", cl: "Account" }, { k: "exp", l: "Expires (optional)", cl: "Expires" }, { k: "note", l: "Notes", tp: "ta" }], fsBy: { _: [{ k: "t", l: "Label (what this key is for)" }, { k: "kind", l: "Type", tp: "sel", opts: ["API key", "API / integration (multi\u2011field)", "License / product key", "Recovery codes", "SSH key", "Wi\u2011Fi password", "Access token", "Other"], cl: "Type" }, { k: "val", l: "Key", tp: "pass" }, { k: "acct", l: "Account / service", cl: "Account" }, { k: "exp", l: "Expires (optional)", cl: "Expires" }, { k: "note", l: "Notes", tp: "ta" }], "API / integration (multi\u2011field)": [{ k: "t", l: "Label (what this key is for)" }, { k: "kind", l: "Type", tp: "sel", opts: ["API key", "API / integration (multi\u2011field)", "License / product key", "Recovery codes", "SSH key", "Wi\u2011Fi password", "Access token", "Other"], cl: "Type" }, { k: "url", l: "Application URL", tp: "url", cl: "Application URL" }, { k: "appid", l: "Application ID", cl: "Application ID" }, { k: "akey", l: "Access key", tp: "pass", cl: "Access key" }, { k: "affid", l: "Affiliate ID", cl: "Affiliate ID" }, { k: "acct", l: "Account / service", cl: "Account" }, { k: "exp", l: "Expires (optional)", cl: "Expires" }, { k: "note", l: "Notes", tp: "ta" }] } },
    { k: "bank", l: "Bank details", one: "account", emo: "\ud83c\udfe6", hue: 160, sb: "Account no", sl: "Copy the account number only", ctry: true, fs: [{ k: "t", l: "Label (bank & account)" }, { k: "holder", l: "Account holder", cl: "Account holder" }, { k: "acc", l: "Account number", tp: "pass" }, { k: "ifsc", l: "IFSC / SWIFT", cl: "IFSC" }, { k: "branch", l: "Branch", cl: "Branch" }, { k: "note", l: "Notes", tp: "ta" }], fsBy: {
      IN: [{ k: "t", l: "Label (bank & account)" }, { k: "holder", l: "Account holder", cl: "Account holder" }, { k: "acc", l: "Account number", tp: "pass" }, { k: "ifsc", l: "IFSC / SWIFT", cl: "IFSC" }, { k: "branch", l: "Branch", cl: "Branch" }, { k: "note", l: "Notes", tp: "ta" }],
      JP: [{ k: "t", l: "Label (bank & account)" }, { k: "bank", l: "Bank name \u9280\u884c\u540d", cl: "Bank" }, { k: "bcode", l: "Bank code \u91d1\u878d\u6a5f\u95a2\u30b3\u30fc\u30c9 (4 digits)", cl: "Bank code" }, { k: "branch", l: "Branch name \u652f\u5e97\u540d", cl: "Branch" }, { k: "brcode", l: "Branch code \u652f\u5e97\u30b3\u30fc\u30c9 (3 digits)", cl: "Branch code" }, { k: "type", l: "Account type \u53e3\u5ea7\u7a2e\u76ee", tp: "sel", opts: ["\u666e\u901a Futsu (ordinary)", "\u5f53\u5ea7 Toza (checking)", "\u8caf\u84c4 Chochiku (savings)"], cl: "Type" }, { k: "acc", l: "Account number \u53e3\u5ea7\u756a\u53f7 (7 digits)", tp: "pass" }, { k: "holder", l: "Account holder \u53e3\u5ea7\u540d\u7fa9 (katakana)", cl: "Holder" }, { k: "swift", l: "SWIFT / BIC (only for transfers from abroad)", cl: "SWIFT" }, { k: "baddr", l: "Branch address in English (only for transfers from abroad)", cl: "Branch address", tp: "ta" }, { k: "note", l: "Notes", tp: "ta" }]
    } },
    { k: "implink", l: "Important links", one: "link", emo: "\ud83d\udccc", hue: 20, fs: [{ k: "t", l: "Label (Netbanking, Tax portal\u2026)" }, { k: "url", l: "URL", tp: "url" }, { k: "note", l: "Notes", tp: "ta" }] },
    /* v87: Prompts — long text for Claude etc. tp:"big" = tall monospace editor, 3-line preview, body-only copy */
    { k: "prompt", l: "Prompts", one: "prompt", emo: "\ud83d\udcdd", hue: 95, pb: "body", pl: "Copy the prompt only", fs: [{ k: "t", l: "Title" }, { k: "tool", l: "For", tp: "sel", opts: ["Claude Chat", "Claude Code", "Other"], cl: "For" }, { k: "body", l: "Prompt", tp: "big" }, { k: "note", l: "Notes", tp: "ta" }] },
    { k: "card", l: "Cards", one: "card", emo: "\ud83d\udcb3", hue: 305, sb: "Number + CVV", sl: "Copy the card number and CVV only", fs: [{ k: "t", l: "Card label (HDFC Visa\u2026)" }, { k: "num", l: "Card number", tp: "pass" }, { k: "nm", l: "Name on card" }, { k: "exp", l: "Expiry (MM/YY)", cl: "Exp" }, { k: "cvv", l: "CVV", tp: "pass", cl: "CVV" }, { k: "note", l: "Notes", tp: "ta" }] }
  ];
  function vcat(k) { for (var i = 0; i < VCATS.length; i++) if (VCATS[i].k === k) return VCATS[i]; return null; }
  function vaultArr() { if (!Array.isArray(meta.cvault)) meta.cvault = []; return meta.cvault; }
  var VREVEAL = {};
  /* v53: one Bank folder, country chosen per record (tag on the block) */
  var VCTRY = [{ k: "IN", l: "India" }, { k: "JP", l: "Japan" }];
  function vctryL(k) { for (var i = 0; i < VCTRY.length; i++) if (VCTRY[i].k === k) return VCTRY[i].l; return "India"; }
  function vctryOf(it) { var v = it && it.f && it.f.ctry; return v === "JP" ? "JP" : "IN"; }
  function vIsLegacy(c, it) { if (!c || !c.legacy) return false; var f = (it && it.f) || {}; return f.ctry === "" || (!f.ctry && !!(f.a1 || f.city)); }
  /* v92 · Store half-width, copy full-width. toZenkaku: ASCII ! .. ~ shift by 0xFEE0 ('-' becomes U+FF0D), space becomes U+3000. */
  function toZenkaku(s) { return String(s || "").replace(/[\x21-\x7e]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) + 0xFEE0); }).replace(/ /g, "\u3000"); }
  function vNorm(fd, v) {
    v = String(v == null ? "" : v); try { v = v.normalize("NFKC"); } catch (e) {}
    if (fd && fd.kt) v = v.replace(/[\u3041-\u3096]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) + 0x60); });   // hiragana → katakana
    if (fd && fd.pc) { v = v.replace(/^\u3012\s*/, "").replace(/\s+/g, ""); if (/^\d{7}$/.test(v)) v = v.slice(0, 3) + "-" + v.slice(3); }
    return v;
  }
  /* ---- v118 · Phase 5: copy helpers for Japanese addresses ----
     日本語 / English per record (remembered on this device in wf_vlang), 番地 as 1-1-22 ⇄ 1丁目1番22号,
     postal code in two halves (336 / 0025), phone as 090-1234-5678 / +81 90-1234-5678 / digits only.
     Only how a value is shown and copied changes; the stored value stays as typed. */
  var VLANG_KEY = "wf_vlang";
  function vLangMap() { try { return JSON.parse(localStorage.getItem(VLANG_KEY) || "{}") || {}; } catch (e) { return {}; } }
  function vLang(it) { return vLangMap()[it && it.id] === "en" ? "en" : "ja"; }
  function vSetLang(it, l) { var m = vLangMap(); m[it.id] = l === "en" ? "en" : "ja"; try { localStorage.setItem(VLANG_KEY, JSON.stringify(m)); } catch (e) {} }
  function vNfkc(v) { v = String(v == null ? "" : v); try { v = v.normalize("NFKC"); } catch (e) {} return v; }
  function jpPhoneDigits(v) {
    var d = vNfkc(v).replace(/[^\d+]/g, "");
    if (/^\+81/.test(d) || /^81\d{9,10}$/.test(d)) d = "0" + d.replace(/^\+?81/, "").replace(/^0/, "");
    return d.replace(/\D/g, "");
  }
  /* 0120 / 0800 → 4-3-3 / 4-3-4 · 050 070 080 090 (11 digits) → 3-4-4 · Tokyo 03 / Osaka 06 → 2-4-4 · other landlines → 3-3-4 */
  function jpPhone(v) {
    var d = jpPhoneDigits(v); if (!/^0\d{9,10}$/.test(d)) return "";
    if (/^0(120|800)/.test(d)) return d.slice(0, 4) + "-" + d.slice(4, 7) + "-" + d.slice(7);
    if (d.length === 11) return d.slice(0, 3) + "-" + d.slice(3, 7) + "-" + d.slice(7);
    if (/^0[36]/.test(d)) return d.slice(0, 2) + "-" + d.slice(2, 6) + "-" + d.slice(6);
    return d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6);
  }
  function jpPostalParts(v) { var d = vNfkc(v).replace(/\D/g, ""); return d.length === 7 ? [d.slice(0, 3), d.slice(3)] : null; }
  /* 番地: only the last block of three numbers is converted, so a town name or a room number is left alone */
  function toChome(s) { return vNfkc(s).replace(/(^|[^\d\-])(\d+)-(\d+)-(\d+)(?=$|[^\d\-])/, "$1$2\u4e01\u76ee$3\u756a$4\u53f7"); }
  function toHyphen(s) { return vNfkc(s).replace(/(\d+)\u4e01\u76ee(\d+)\u756a\u5730?(\d+)\u53f7?/, "$1-$2-$3"); }
  function vIsJpAddr(c, it) { return !!c && c.k === "addr" && vShapeOf(c, it) === "JP"; }
  /* "郵便番号 Postal code (336-0027)" → 郵便番号 in 日本語, "Postal code (336-0027)" in English */
  function vLbl(fd, lang) {
    var l = String(fd.l || ""), i = l.search(/[A-Za-z]/);
    if (/^[^\x00-\x7f]/.test(l) && i > 0) return lang === "en" ? l.slice(i) : l.slice(0, i).trim();   // "建物名 + 部屋番号 Building & room"
    return fd.k === "ph" && lang === "ja" ? "\u96fb\u8a71" : l;
  }
  /* the value as shown and copied (Copy, 全角, Copy all) */
  function vView(c, it, k) {
    var raw = String(((it && it.f) || {})[k] || ""); if (!vIsJpAddr(c, it)) return raw;
    var lang = vLang(it);
    if (k === "street") return lang === "ja" ? toChome(raw) : toHyphen(raw);
    if (k === "ph") { var p = jpPhone(raw); return !p ? raw : lang === "en" ? "+81 " + p.slice(1) : p; }
    return raw;
  }
  /* the extra copy buttons a field gets on a Japanese address */
  function vJpActs(it, fd) {
    var raw = String(((it && it.f) || {})[fd.k] || ""), lang = vLang(it), b = "";
    if (fd.k === "postal_code") { var pp = jpPostalParts(raw); if (pp) b += '<button class="v-ico jp" data-vact="copyjp" data-vf="pc0" title="Copy the first half (' + pp[0] + ') for forms with two boxes">' + pp[0] + '</button><button class="v-ico jp" data-vact="copyjp" data-vf="pc1" title="Copy the second half (' + pp[1] + ')">' + pp[1] + '</button>'; }
    if (fd.k === "street") { var other = lang === "ja" ? toHyphen(raw) : toChome(raw), shown = lang === "ja" ? toChome(raw) : toHyphen(raw); if (other !== shown) b += '<button class="v-ico jp" data-vact="copyjp" data-vf="st" title="Copy as ' + esc(other) + '">' + (lang === "ja" ? "1-1-22" : "\u4e01\u76ee") + '</button>'; }
    if (fd.k === "ph" && jpPhone(raw)) b += '<button class="v-ico jp" data-vact="copyjp" data-vf="ph" title="Copy the digits only (' + jpPhoneDigits(raw) + ')">' + (lang === "ja" ? "\u6570\u5b57\u306e\u307f" : "Digits") + '</button>';
    return b;
  }
  function vJpCopy(it, which) {
    var f = (it && it.f) || {}, lang = vLang(it);
    if (which === "pc0" || which === "pc1") { var pp = jpPostalParts(f.postal_code); return pp ? pp[which === "pc0" ? 0 : 1] : ""; }
    if (which === "st") return lang === "ja" ? toHyphen(f.street) : toChome(f.street);
    if (which === "ph") return jpPhoneDigits(f.ph);
    return "";
  }
  function vShapeOf(c, it) { if (!c) return ""; if (c.ctry) return vIsLegacy(c, it) ? "_" : vctryOf(it); if (c.shape) return String(((it && it.f) || {})[c.shape] || ""); return ""; }
  /* v220: what a Japanese bank record still lacks for a normal transfer inside Japan. SWIFT and the branch address are optional. */
  function vBankGaps(c, it) {
    if (!c || c.k !== "bank" || vShapeOf(c, it) !== "JP") return [];
    var f = (it && it.f) || {}, has = function (k) { return !!String(f[k] || "").trim(); }, out = [], n = vNfkc(f.acc).replace(/\D/g, "").length;
    if (!has("branch")) out.push("Branch name \u652f\u5e97\u540d missing");
    if (!has("brcode")) out.push("Branch code missing (3 digits)");
    if (!has("bcode")) out.push("Bank code missing (4 digits)");
    if (!has("acc")) out.push("Account number missing");
    else if (n !== 7) out.push("Account number has " + n + (n === 1 ? " digit" : " digits") + "; transfers use 7" + (n === 10 && !has("brcode") ? ". The first 3 may be the branch code" : ""));
    return out;
  }
  function vGapsHtml(c, it) {
    var g = vBankGaps(c, it); if (!g.length) return "";
    return '<div class="v-warn"><ul>' + g.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join("") + '</ul><button type="button" class="v-ico" data-vact="edit">Fill in</button></div>';
  }
  function vfs(c, it) { if (!c) return []; if (!c.fsBy) return c.fs || []; return c.fsBy[vShapeOf(c, it)] || c.fsBy._ || c.fsBy.IN || c.fs || []; }
  /* v61: free-form extra fields on any record — f.x = [{l,v,s}] */
  function vXs(it) { var a = ((it && it.f) || {}).x; return Array.isArray(a) ? a : []; }
  function vMigrate() {
    var ch = false;
    vaultArr().forEach(function (x) { if (x.cat === "bankjp") { x.cat = "bank"; x.f = x.f || {}; x.f.ctry = "JP"; x.u = Date.now(); ch = true; } });
    if (ch) saveChats();
  }
  function vIn(k) { return vaultArr().filter(function (it) { return it.cat === k; }); }
  /* v60: optional folder on a vault record — shows on that Chats folder's Vault strip; central Vault stays the union */
  function vfoldOf(it) { return String((it && it.fold) || "").trim(); }
  function vaultInFold(f) { f = String(f || "").toLowerCase(); return vaultArr().filter(function (it) { return vfoldOf(it).toLowerCase() === f; }); }
  function vMask(v) { v = String(v || ""); return v.length > 4 ? "\u2022\u2022\u2022\u2022 " + v.slice(-4) : "\u2022\u2022\u2022\u2022"; }
  /* views: @vault · @vault:<cat> · @vaultf:<folder> · @vaultf:<folder>:<cat> */
  function vaultHtml() {
    var mf = /^@vaultf:([^:]*)(?::(.+))?$/.exec(CHAT_VIEW), m = mf ? null : /^@vault:(.+)$/.exec(CHAT_VIEW);
    var fold = mf ? mf[1] : null, catK = mf ? (mf[2] || null) : (m ? m[1] : null), c = catK ? vcat(catK) : null;
    var scoped = fold != null, pool = scoped ? vaultInFold(fold) : vaultArr();
    var fLabel = fold || "Unsorted", fh = foldHue(fLabel);
    var scopeTag = scoped ? '<span class="v-scope" style="color:oklch(0.45 0.16 ' + fh + ')">\u00b7 ' + esc(fLabel) + '</span>' : '';
    function inCat(k) { return pool.filter(function (it) { return it.cat === k; }); }
    if (!c) {
      var backKey = scoped ? (fold || "@un") : "@back", backLbl = scoped ? "\u2190 " + esc(fLabel) : "\u2190 Folders";
      var h = '<li class="chat-back"><button type="button" class="tbtn" data-cfold="' + esc(backKey) + '">' + backLbl + '</button><span class="cf-open-name" style="color:oklch(0.4 0.05 265)"><span class="cf-emo sm">\ud83d\udd10</span>Vault' + scopeTag + '</span><span class="chat-sec-n">' + pool.length + '</span></li>';
      h += '<li class="chat-grid">' + VCATS.map(function (cc) {
        var n = inCat(cc.k).length, on = n > 0;
        var st = on ? ' style="background:oklch(0.975 0.02 ' + cc.hue + ');border-color:oklch(0.88 0.06 ' + cc.hue + ')"' : '';
        var cst = on ? ' style="background:oklch(0.55 0.16 ' + cc.hue + ');color:#fff"' : '';
        return '<button type="button" class="chat-fcard' + (on ? "" : " empty") + '" data-cfold="' + (scoped ? '@vaultf:' + esc(fold) + ':' : '@vault:') + cc.k + '"' + st + '><span class="cf-emo">' + cc.emo + '</span><span class="cf-name">' + esc(cc.l) + '</span><span class="cf-count"' + cst + '>' + (on ? n + (n === 1 ? " item" : " items") : "empty") + '</span></button>';
      }).join("") + '</li>';
      h += scoped ? '<li class="vault-note">Only records filed under <b>' + esc(fLabel) + '</b>. The Vault card on the Chats home still shows everything.</li>'
        : '<li class="vault-note">' + (boardPulled ? 'Kept only in the cloud, never on this device. Keep truly critical secrets in a dedicated password manager.' : navigator.onLine ? 'Loading the Vault from the cloud\u2026' : 'You\u2019re offline. The Vault is never kept on this device, so it fills in once you have signal. Records you add now are kept and sent then.') + '</li>';
      return h;
    }
    var rows = inCat(c.k).slice().sort(function (a, b) { return (b.u || 0) - (a.u || 0); });
    var back = scoped ? '@vaultf:' + fold : '@vault';
    var h2 = '<li class="chat-back"><button type="button" class="tbtn" data-cfold="' + esc(back) + '">\u2190 Vault</button><span class="cf-open-name" style="color:oklch(0.45 0.16 ' + c.hue + ')"><span class="cf-emo sm">' + c.emo + '</span>' + esc(c.l) + scopeTag + '</span><span class="chat-sec-n">' + rows.length + '</span>' + (c.k === "addr" ? '<button type="button" class="tbtn vault-impbtn" data-vact="imptapal" title="Copy the addresses Tapal keeps into the Vault (via Akatsuki). Run it again to pick up changes.">Import from Tapal</button>' : '') + '<button type="button" class="tbtn primary vault-addbtn" data-vact="add" data-vcat="' + c.k + '" data-vfold="' + esc(fold || "") + '">+ Add ' + esc(c.one) + '</button></li>';
    h2 += rows.length ? rows.map(function (it) { return vRowHtml(c, it); }).join("") : '<li class="chat-empty">Nothing here yet \u2014 tap \u201c+ Add ' + esc(c.one) + '\u201d and fill the template.</li>';
    return h2;
  }
  /* ---- v126: Import from Tapal (via Akatsuki). Tapal owns the addresses; the Vault keeps a copy tagged
     src {app:"tapal", kind, id, at}. Reading goes through Akatsuki's shared view, never Tapal's own tables.
     Re-running updates a copy only if it was not edited in WF since the last import. ---- */
  /* v127: a Japanese one-line address → 番地 and 建物名. Comma parts: the one with 丁目/番/1-1-22 is the street,
     the rest is the building. One part: the street runs up to the last word that looks like a street number. */
  /* v128: "埼玉県さいたま市南区文蔵2丁目11番15号 …" → prefecture 埼玉県, city さいたま市南区, rest 文蔵2丁目11番15号 … */
  function jpPeel(line) {
    var L = vNorm(null, line || "").trim(), out = { pref: "", city: "", rest: L };
    var m = /^(\u6771\u4eac\u90fd|\u5317\u6d77\u9053|\u4eac\u90fd\u5e9c|\u5927\u962a\u5e9c|[^\s\d,\u3001]{2,3}\u770c)/.exec(L);
    if (m) { out.pref = m[1]; L = L.slice(m[1].length); }
    var c = /^([^\s\d,\u3001]+?[\u5e02\u90e1](?:[^\s\d,\u3001]+?\u533a)?|[^\s\d,\u3001]+?\u533a)/.exec(L);   // ○○市 / ○○市○○区 / ○○郡 / 東京の○○区
    if (c && (m || /\u5e02/.test(c[1]))) { out.city = c[1]; L = L.slice(c[1].length); }
    out.rest = L.trim();
    return out;
  }
  function jpSplitLine(line) {
    var L = vNorm(null, line || "").trim(), ST = /(丁目|番地|\d番|\d+-\d+)/;
    if (!L) return { street: "", building: "" };
    var parts = L.split(/\s*[,、，]\s*/).filter(Boolean);
    if (parts.length > 1) {
      var st = parts.filter(function (x) { return ST.test(x); }), bd = parts.filter(function (x) { return !ST.test(x); });
      if (st.length) return { street: st.join(" "), building: bd.join(" ") };
    }
    var w = L.split(/\s+/), last = -1;
    w.forEach(function (x, i) { if (ST.test(x)) last = i; });
    if (last < 0) return /(\u53f7\u5ba4|\u5ba4$|\d+\u53f7$)/.test(L) ? { street: "", building: L } : { street: L, building: "" };   // only a building + room
    return { street: w.slice(0, last + 1).join(" "), building: w.slice(last + 1).join(" ") };
  }
  /* Review data stays in memory and is bound to the original account,
     board and record snapshot. The legacy writer is otherwise unchanged. */
  var TP = null, TP_LOAD = null;
  function tpClose() {
    TP = null; TP_LOAD = null;
    var modal = $("tapalModal");
    if (modal) { modal.classList.remove("open"); modal.replaceChildren(); modal.onclick = null; modal.onchange = null; }
  }
  function tpCloseIfStale(){if((TP&&!TP.ctx.current())||(TP_LOAD&&!TP_LOAD.current()))tpClose();}
  function tpReady() {
    return navigator.onLine && syncReady() && legacyNetworkReady() && boardPulled && !STALE && !recMigrating &&
      !Object.keys(outbox).some(function(k){return k === "entry:" + BOARD_ITEM || k.indexOf("__v:") >= 0 || k.indexOf("__c:") >= 0;}) &&
      !Object.keys(HELD.dk || {}).some(function(k){return ['cvault','vord','cchats','cord'].includes(k);}) &&
      ['vord','cord'].every(function(k){var list=k==='vord'?vaultArr():chatsArr();return !Array.isArray(meta[k])||meta[k].every(function(id){return list.some(function(rec){return String(rec.id)===String(id);});});});
  }
  function tpMatches(module, source) {
    return module.findTapalMatches(source, vaultArr(), Object.keys(TRASH).filter(function(k){return k.indexOf("__v:") === 0;})
      .map(function(k){return TRASH[k].r;}));
  }
  function tpReview(module, item) {
    var a = item.row, source = item.source, found = tpMatches(module, source);
    var o = {a:a, source:source, kind:source.kind, id:source.id, ctry:source.base.ctry,
      f:Object.assign({},source.base), ex:null, fingerprint:null, on:false, blocked:false};
    function status(k,n,on,blocked){o.status=k;o.note=n;o.on=on;o.blocked=blocked;return o;}
    if(found.ambiguous || found.matches.length>1)return status("edited","Ambiguous source reference — held",false,true);
    if(!found.matches.length)return status("new",source.kind==="tapal_sender"?"Your sender address":"New",source.kind!=="tapal_sender",false);
    var match=found.matches[0];o.ex=match.record;o.fingerprint=JSON.stringify(o.ex);
    if(match.trashed)return status("edited","Already in Trash — restore the original record first",false,true);
    // Do not display an unknown extension or custom secret in the review.
    o.f=Object.assign({},o.ex.f || {});o.ctry=o.f.ctry==="JP"?"JP":"IN";
    var merged=module.mergeTapal(o.ex,source);
    if(!merged)return status("edited","Existing format or source baseline needs manual review",false,true);
    o.f=merged.fields;
    if(!merged.sourceChanged)return status("same","Already in the Vault — local edits retained",false,true);
    if(!merged.changed)return status("edited","No safe source-field update — local values retained",false,true);
    return status("upd",merged.conflict?"Some fields changed locally — tick to update unchanged fields only":"Changed in Tapal — update unchanged fields",!merged.conflict,false);
  }
  async function vImportTapal(btn) {
    var ctx=revisionContext();
    if(!ctx || !ctx.current() || !tpReady()) { toast("Connect and finish pending Vault changes before importing from Tapal."); return; }
    if(TP_LOAD)return;
    tpClose();TP_LOAD=ctx;
    if(btn){btn.disabled=true;btn.textContent="Loading…";}
    try {
      var module=await import("./wf-tapal-address.mjs");
      if(TP_LOAD!==ctx||!ctx.current()||!tpReady())return;
      var rows=await module.readTapalRows(ctx.client,ctx);
      if(TP_LOAD!==ctx||!ctx.current()||!tpReady())return;
      if(!rows.length){toast("Tapal has no addresses to import.");return;}
      rows.sort(function(x,y){return (x.source.kind===y.source.kind?0:x.source.kind==="tapal_sender"?1:-1) ||
        String(x.row.label||x.row.name||"").localeCompare(String(y.row.label||y.row.name||""));});
      TP={ctx:ctx,module:module,rows:rows.map(function(item){return tpReview(module,item);})};
      tpOpen();
    } catch(e) {
      if(TP_LOAD===ctx&&ctx.current())toast("Could not verify Tapal addresses. Nothing was imported.");
    } finally {
      if(TP_LOAD===ctx)TP_LOAD=null;
      if(btn&&document.contains(btn)){btn.disabled=false;btn.textContent="Import from Tapal";}
    }
  }
  function tpFields(ctry) { return (ctry === "JP" ? V_ADDR_JP : V_ADDR_IN).filter(function (fd) { return !fd.lg && fd.k !== "romaji" && fd.k !== "note"; }); }
  function tpCard(o, i) {
    var a = o.a, raw = [["Label", a.label], ["Name", a.name], ["Address line", a.line], ["City", a.city], ["District", a.district], ["State", a.state], ["PIN", a.pin], ["Phone", a.phone], ["Country", a.country]]
      .filter(function (x) { return String(x[1] || "").trim(); }).map(function (x) { return '<div><span>' + esc(x[0]) + '</span>' + esc(x[1]) + '</div>'; }).join("");
    var fields = tpFields(o.ctry).map(function (fd) {
      return '<label class="tp-f"><span>' + esc(fd.l) + '</span><input type="text" data-tpk="' + fd.k + '" value="' + esc(o.blocked ? "" : (o.f[fd.k] || "")) + '" autocomplete="off"' + (o.blocked ? " disabled" : "") + '></label>';
    }).join("");
    return '<div class="tp-card' + (o.on ? " on" : "") + '" data-tpi="' + i + '">' +
      '<div class="tp-top"><label class="tp-pick"><input type="checkbox" data-tpon="' + i + '"' + (o.on ? " checked" : "") + (o.blocked ? " disabled" : "") + '> <b>' + esc(a.label || a.name || "Address") + '</b></label>' +
        '<span class="tp-st tp-' + o.status + '">' + esc(o.note) + '</span>' +
        '<span class="tp-seg">' + ["IN", "JP"].map(function (c) { return '<button type="button" data-tpc="' + c + '" class="' + (o.ctry === c ? "on" : "") + '"' + (o.ex || o.blocked ? " disabled" : "") + '>' + (c === "JP" ? "Japan" : "India") + '</button>'; }).join("") + '</span></div>' +
      '<div class="tp-cols"><div class="tp-raw"><h5>In Tapal (as typed)</h5>' + raw + '</div><div class="tp-new"><h5>Saved in the Vault as</h5>' + fields + '</div></div></div>';
  }
  function tpCount() { var n = TP.rows.filter(function (o) { return o.on; }).length, b = $("tpSave"); if (b) { b.textContent = n ? "Save " + n + " to the Vault" : "Nothing ticked"; b.disabled = !n; } }
  function tpRead(i) {
    var o = TP.rows[i], card = document.querySelector('.tp-card[data-tpi="' + i + '"]');
    if (!card || o.blocked) return null;
    var f = Object.assign({},o.f), valid=true;
    tpFields(o.ctry).forEach(function(fd){
      var el=card.querySelector('[data-tpk="'+fd.k+'"]');
      if(!el){valid=false;return;}
      var original=String(o.f[fd.k] == null ? "" : o.f[fd.k]);
      if(o.ex && el.value===original && String(o.ex.f[fd.k] == null ? '' : o.ex.f[fd.k])===original)return; // preserve unchanged older values
      var v=vNorm(fd,el.value).trim();
      if((fd.k==="pin"&&v&&!/^\d{6}$/.test(v))||(fd.k==="postal_code"&&v&&!/^\d{3}-\d{4}$/.test(v)))valid=false;
      if(v || o.ex) f[fd.k]=v;
      else delete f[fd.k];
    });
    if(!String(f.t||"").trim())valid=false;
    return valid?f:null;
  }
  function tpOpen() {
    var m = $("tapalModal");
    if (!m) { m = document.createElement("div"); m.className = "modal-bg"; m.id = "tapalModal"; document.body.appendChild(m); }
    m.innerHTML = '<div class="modal tp-modal" role="dialog" aria-modal="true" aria-labelledby="tpT"><div class="modal-head"><h3 id="tpT">Import from Tapal — review</h3>' +
      '<p>Left: the address as it is in Tapal. Right: what the Vault will keep. Review any changes, switch India / Japan for new copies only, and untick what you don’t want. Existing local edits and custom fields are kept. Nothing is saved until you press Save.</p></div>' +
      '<div class="modal-body tp-body">' + TP.rows.map(tpCard).join("") + '</div>' +
      '<div class="modal-foot"><button type="button" class="tbtn" id="tpCancel">Cancel</button><button type="button" class="tbtn primary" id="tpSave"></button></div></div>';
    m.classList.add("open"); tpCount();
    m.onclick = function (e) {
      if (e.target.id === "tpCancel" || e.target === m) { tpClose(); return; }
      if (!TP || !TP.ctx.current()) { tpClose(); return; }
      var cb = e.target.closest("[data-tpc]");
      if (cb) {
        var card = cb.closest(".tp-card"), i = +card.getAttribute("data-tpi"), o = TP.rows[i], c = cb.getAttribute("data-tpc"); if (o.ctry === c || o.ex || o.blocked) return;
        if(!confirm("Change the new copy's address format? Unsubmitted review edits in this card will be reset."))return;
        o.source = TP.module.sourceFromRow(o.a,c); o.ctry=c; o.f=Object.assign({},o.source.base);
        card.outerHTML = tpCard(o, i); return;
      }
      if (e.target.id === "tpSave") tpSave();
    };
    m.onchange = function (e) { var t = e.target; if (t.hasAttribute("data-tpon")) { var i = +t.getAttribute("data-tpon"); if (!TP || TP.rows[i].blocked) return; TP.rows[i].on = t.checked; t.closest(".tp-card").classList.toggle("on", t.checked); tpCount(); } };
  }
  function tpSave() {
    if(!TP || !TP.ctx.current()){tpClose();return;}
    if(!tpReady()){toast("Pending Vault changes or connection interrupted. Review held; nothing imported.");return;}
    var plan=[],now=Date.now(),reserved=new Set(vaultArr().map(function(r){return String(r.id);}));
    (Array.isArray(meta.vord)?meta.vord:[]).forEach(function(id){reserved.add(String(id));});
    Object.keys(TRASH).filter(function(k){return k.indexOf("__v:")===0;}).forEach(function(k){reserved.add(k.slice(4));});
    for(var i=0;i<TP.rows.length;i++){
      var o=TP.rows[i];if(!o.on)continue;
      var fields=tpRead(i),found=tpMatches(TP.module,o.source);
      if(!fields || o.blocked){toast("Check the selected address fields and postal codes. Nothing imported.");return;}
      if(found.ambiguous||found.matches.length!==(o.ex?1:0)||
        (o.ex&&(found.matches[0].trashed||JSON.stringify(found.matches[0].record)!==o.fingerprint))){
        toast("The Vault changed during review. Reopen import; nothing imported.");return;
      }
      var record=o.ex?found.matches[0].record:null,id=record?record.id:null;
      if(!record){
        for(var j=0;j<20;j++){id=uid();if(!reserved.has(id))break;id=null;}
        if(!id){toast("Could not reserve a new record identity. Nothing imported.");return;}
        reserved.add(id);
      }
      var stamp=Math.max(now,record&&Number.isSafeInteger(record.u)?record.u+1:now);
      if(!Number.isSafeInteger(stamp)){toast("Record clock needs review. Nothing imported.");return;}
      var src=Object.assign({},record?record.src:{app:"tapal",kind:o.source.kind,id:o.source.id},
        {at:o.source.at,imp:stamp,base:JSON.stringify(o.source.base)});
      plan.push({record:record,id:id,fields:fields,stamp:stamp,src:src});
    }
    if(!TP.ctx.current()||!tpReady()){toast("Vault changed; import held.");return;}
    var added=0,updated=0;
    plan.forEach(function(p){
      if(p.record){p.record.f=p.fields;p.record.u=p.stamp;p.record.src=p.src;updated++;}
      else{vaultArr().push({id:p.id,cat:"addr",f:p.fields,fold:null,u:p.stamp,src:p.src});added++;}
    });
    tpClose();
    if(added||updated){saveChats();renderChats();}
    toast([added&&added+" added",updated&&updated+" updated"].filter(Boolean).join(" · ")||"Nothing saved.");
  }
  function vRowHtml(c, it) {
    var f = it.f || {};
    var hasSec = false;
    var FS = vfs(c, it);
    FS.forEach(function (fd) { if (fd.tp === "pass" && String(f[fd.k] || "").trim()) hasSec = true; });
    vXs(it).forEach(function (r) { if (r.s && String(r.v || "").trim()) hasSec = true; });
    var jp = vIsJpAddr(c, it), lang = jp ? vLang(it) : "";
    var body = FS.filter(function (fd) { return fd.k !== "t" && String(f[fd.k] || "").trim(); }).map(function (fd) {
      var raw = jp ? vView(c, it, fd.k) : f[fd.k], sec = fd.tp === "pass", open = VREVEAL[it.id + "|" + fd.k];
      var val = sec && !open ? vMask(raw) : esc(raw);
      var acts = "";
      if (fd.tp === "big") {
        var big = String(raw), wc = big.trim() ? big.trim().split(/\s+/).length : 0, more = big.split("\n").length > 3 || big.length > 240;
        return '<div class="v-f big' + (open ? " open" : "") + '"><span class="v-k">' + esc(fd.l) + ' <i>' + wc + ' words</i></span><pre class="v-big">' + esc(big) + '</pre>' +
          (more ? '<button class="v-ico v-more" data-vact="reveal" data-vf="' + fd.k + '">' + (open ? "Show less" : "Show all") + '</button>' : '') + '</div>';
      }
      if (sec) acts += '<button class="v-ico" data-vact="reveal" data-vf="' + fd.k + '" title="' + (open ? "Hide again" : "Show the real value") + '">' + (open ? "Hide" : "Show") + '</button>';
      acts += '<button class="v-ico" data-vact="copy" data-vf="' + fd.k + '" title="Copy this field">Copy</button>';
      if (jp) acts += vJpActs(it, fd);
      if (fd.zk && vShapeOf(c, it) === "JP") acts += '<button class="v-ico zk" data-vact="copyzk" data-vf="' + fd.k + '" title="Copy as full-width \u5168\u89d2 for Japanese forms \u2014 stored value stays half-width">\u5168\u89d2</button>';
      if (fd.tp === "url") acts += '<a class="tbtn chat-open v-open" href="' + esc(/^https?:\/\//i.test(raw) ? raw : "https://" + raw) + '" target="_blank" rel="noopener">Open \u2197</a>';
      return '<div class="v-f' + (fd.tp === "ta" ? " ta" : "") + '"><span class="v-k">' + esc(jp ? vLbl(fd, lang) : fd.l) + '</span><span class="v-v' + (sec ? " sec" : "") + '">' + val + '</span><span class="v-acts">' + acts + '</span></div>';
    }).join("");
    body += vXs(it).map(function (r, i) {
      if (!String(r.v || "").trim()) return "";
      var op = VREVEAL[it.id + "|x" + i], sc = !!r.s, vv = sc && !op ? vMask(r.v) : esc(r.v);
      var ac = (sc ? '<button class="v-ico" data-vact="reveal" data-vf="x' + i + '" title="' + (op ? "Hide again" : "Show the real value") + '">' + (op ? "Hide" : "Show") + '</button>' : "") + '<button class="v-ico" data-vact="copy" data-vf="x' + i + '" title="Copy this field">Copy</button>';
      return '<div class="v-f"><span class="v-k">' + esc(r.l || "Field") + '</span><span class="v-v' + (sc ? " sec" : "") + '">' + vv + '</span><span class="v-acts">' + ac + '</span></div>';
    }).join("");
    var vfo = vfoldOf(it), vfh = foldHue(vfo);
    var head = '<div class="v-head"><span class="v-emo">' + c.emo + '</span><span class="v-title">' + esc(f.t || "Untitled") + '</span>' +
      (vfo ? '<span class="v-fold" style="color:oklch(0.45 0.16 ' + vfh + ');background:oklch(0.96 0.03 ' + vfh + ')">' + esc(vfo) + '</span>' : '') +
      (c.ctry && !vIsLegacy(c, it) ? '<span class="v-ctry ctry-' + vctryOf(it).toLowerCase() + '">' + esc(vctryL(vctryOf(it))) + '</span>' : '') +
      (jp ? '<button class="v-lang" data-vact="vlang" title="Switch labels, \u756a\u5730 and phone between Japanese and English forms (remembered for this record on this device)"><b' + (lang === "ja" ? ' class="on"' : '') + '>\u65e5\u672c\u8a9e</b><b' + (lang === "en" ? ' class="on"' : '') + '>EN</b></button>' : '') +
      (it.src && it.src.app === "tapal" ? '<span class="v-src" title="Copied from Tapal. Import from Tapal again to pick up changes made there.">from Tapal</span>' : '') +
      (vIsLegacy(c, it) ? '<span class="v-ctry legacy" title="Saved before v92 \u2014 Edit and pick a country to split it into fields">Old format</span>' : '') +
      (c.pb && String(f[c.pb] || "").trim() ? '<button class="v-cta pri" data-vact="copybody" title="' + esc(c.pl || "Copy the text only") + '">Copy ' + esc(c.one) + '</button>' : '') +
      '<button class="v-cta" data-vact="copyall" title="Copy the whole record' + (hasSec ? " \u2014 without secrets" : "") + '">Copy all</button>' +
      (hasSec ? '<button class="v-cta sec" data-vact="copysec" title="' + esc(c.sl || "Copy the secret only") + ' \u2014 clipboard clears after 60s">' + esc(c.sb || "Secret") + '</button>' : '') +
      '<button class="v-ico" data-vact="edit" title="Edit this item">Edit</button><button class="sub-del" data-vact="vdel" title="Delete">\u00d7</button></div>';
    return '<li class="vault-item" data-vid="' + esc(it.id) + '" style="border-color:oklch(0.9 0.04 ' + c.hue + ')">' + head + vGapsHtml(c, it) + (body ? '<div class="v-fields">' + body + '</div>' : "") + '</li>';
  }
  var VM_OLD = null, VM_CAT = null, VM_ID = null, VM_CTRY = null, VM_FOLD = "", VM_RET = "", VM_SHAPE = "", VM_X = [], VM_WAS = null;
  function vmRef() { var c = vcat(VM_CAT), o = { ctry: VM_CTRY }; if (c && c.shape) o[c.shape] = VM_SHAPE; return { f: o }; }
  function vmXHtml() {
    return '<div class="vm-xhead"><span>Extra fields</span><button type="button" class="tbtn" id="vmXAdd">+ Add field</button></div>' +
      (VM_X.length ? VM_X.map(function (r, i) {
        return '<div class="vm-xrow"><input class="vm-xl" id="vmX_l' + i + '" type="text" autocomplete="off" placeholder="Field name" value="' + esc(r.l || "") + '"><input class="vm-xv" id="vmX_v' + i + '" type="text" autocomplete="off" placeholder="Value" value="' + esc(r.v || "") + '"><button type="button" class="vm-xs' + (r.s ? " on" : "") + '" data-xsec="' + i + '" title="' + (r.s ? "Secret \u2014 masked until you tap Show" : "Plain \u2014 tap to mask this value") + '">' + (r.s ? "\ud83d\udd12" : "\ud83d\udd13") + '</button><button type="button" class="sub-del" data-xdel="' + i + '" title="Remove this field">\u00d7</button></div>';
      }).join("") : '<div class="vm-xnone">Nothing extra \u2014 add a field for anything the template above doesn\u2019t cover.</div>');
  }
  function vmXRead() { VM_X = VM_X.map(function (r, i) { var l = $("vmX_l" + i), v = $("vmX_v" + i); return { l: l ? l.value : r.l, v: v ? v.value : r.v, s: r.s ? 1 : 0 }; }); }
  function vmXPaint() { var w = $("vmXWrap"); if (w) w.innerHTML = vmXHtml(); }
  function vmFoldBtnHtml() {
    var fh = VM_FOLD ? foldHue(VM_FOLD) : 0, fe = VM_FOLD ? foldEmo(VM_FOLD) : "";
    return '<button type="button" class="vm-fold' + (VM_FOLD ? " on" : "") + '" id="vmFold"' + (VM_FOLD ? ' style="color:oklch(0.45 0.16 ' + fh + ');border-color:oklch(0.8 0.08 ' + fh + ');background:oklch(0.97 0.02 ' + fh + ')"' : '') + '>' + (VM_FOLD ? (fe ? fe + " " : "") + esc(VM_FOLD) : "Not filed \u2014 central Vault only") + ' <span class="cfb-car">\u25be</span></button>';
  }
  function openVaultModal(catK, it, fold) {
    var c = vcat(catK), m = $("vaultModal"); if (!c || !m) return;
    var reopen = VM_CAT === catK && m.classList.contains("open");
    if (!reopen) { VM_RET = CHAT_VIEW; VM_WAS = it && it.id ? deep(it) : null; }
    VM_CAT = catK; VM_ID = it ? it.id : null;
    VM_FOLD = fold != null ? String(fold) : (reopen ? VM_FOLD : vfoldOf(it));
    $("vmTitle").textContent = ((it && it.id) ? "Edit " : "Add ") + c.one;
    var f = (it && it.f) || {};
    var wasLegacy = reopen && c.legacy && VM_CTRY === "";
    VM_CTRY = c.ctry ? (vIsLegacy(c, it) ? "" : vctryOf(it)) : null;
    if (wasLegacy && VM_CTRY) { VM_OLD = { a1: f.a1 || "", city: f.city || "" }; f = Object.assign({}, f); delete f.a1; delete f.city; }   // one-box text → reference only
    else if (!reopen) VM_OLD = c.legacy ? (vIsLegacy(c, it) ? { a1: f.a1 || "", city: f.city || "" } : (f.old || null)) : null;
    if (c.k === "addr" && VM_CTRY === "JP" && !f.last && !f.first && String(f.name || "").trim()) {   // "Aniket Mangaonkar" → 名 Aniket, 姓 Mangaonkar
      var np = String(f.name).trim().split(/\s+/); f = Object.assign({}, f);
      f.first = np.length > 1 ? np.slice(0, -1).join(" ") : np[0]; f.last = np.length > 1 ? np[np.length - 1] : "";
    }
    VM_SHAPE = c.shape ? String(f[c.shape] || "") : "";
    VM_X = vXs(it).map(function (r) { return { l: r.l, v: r.v, s: r.s ? 1 : 0 }; });
    var ctrySeg = c.ctry ? '<div class="cfield"><label>Country</label><div class="v-ctryseg">' + VCTRY.map(function (x) {
      return '<button type="button" class="vcseg' + (x.k === VM_CTRY ? " on" : "") + '" data-vctry="' + x.k + '">' + esc(x.l) + '</button>';
    }).join("") + '</div><span class="cf-hint">' + (VM_CTRY ? 'picks the fields below \u2014 shown as a tag on the saved record' : 'Old one-box format \u2014 pick a country to split it into separate fields') + '</span></div>' : '';
    if (VM_CTRY && VM_OLD && (VM_OLD.a1 || VM_OLD.city)) ctrySeg += '<div class="cfield vm-old"><label>Old address text \u2014 for reference, kept with the record</label><div class="vm-oldtx">' + esc(VM_OLD.a1) + (VM_OLD.city ? "\n" + esc(VM_OLD.city) : "") + '</div></div>';
    var foldRow = '<div class="cfield"><label>Folder</label>' + vmFoldBtnHtml() + '<span class="cf-hint">also appears on that folder\u2019s Vault strip</span></div>';
    $("vmBody").innerHTML = foldRow + ctrySeg + vfs(c, vmRef()).map(function (fd) {
      if (fd.lg && !String(f[fd.k] || "").trim()) return "";
      var v = esc(f[fd.k] || "");
      var inp = fd.tp === "big" ? '<textarea id="vmF_' + fd.k + '" class="vm-big" rows="12" spellcheck="false" placeholder="Paste the whole prompt here">' + v + '</textarea><span class="cf-hint vm-wc" data-wc-for="vmF_' + fd.k + '">' + (String(f[fd.k] || "").trim() ? String(f[fd.k]).trim().split(/\s+/).length : 0) + ' words</span>' :
        fd.tp === "ta" ? '<textarea id="vmF_' + fd.k + '" rows="2">' + v + '</textarea>' :
        fd.tp === "sel" ? '<select id="vmF_' + fd.k + '"><option value="">\u2014</option>' + (fd.opts || []).map(function (o) { return '<option value="' + esc(o) + '"' + (o === (f[fd.k] || "") ? " selected" : "") + '>' + esc(o) + '</option>'; }).join("") + '</select>' :
        '<input id="vmF_' + fd.k + '" type="text" autocomplete="off" value="' + v + '">';
      if (c.k === "addr" && VM_CTRY === "JP" && fd.k === "street") inp += '<button type="button" class="tbtn vm-split" data-vmsplit="1" title="Moves the building and room (and a leading 都道府県 / 市区町村) out of this line into their own fields">Split building &amp; room out</button>';   // v129
      return '<div class="cfield"><label>' + esc(fd.l) + '</label>' + inp + (c.shape === fd.k ? '<span class="cf-hint">picks the fields below</span>' : "") + '</div>';
    }).join("") + '<div id="vmXWrap" class="vm-x">' + vmXHtml() + '</div>';
    $("vmDelete").style.display = it ? "" : "none";
    m.classList.add("open");
    setTimeout(function () { var fi = $("vmF_t"); if (fi) fi.focus(); }, 50);
  }
  /* v222: the form shows a record as it was when opened. Saving takes only what was changed in the form; everything else
     comes from the record as it is now, which another device may have updated meanwhile. */
  function vmMerge(keys, norm, opened, form, now) {
    if (!opened) return form;
    function shown(rec) {   // the record as the form would hand it back if nothing were typed
      var f = deep((rec && rec.f) || {});
      keys.forEach(function (k) { f[k] = norm(k, f[k] == null ? "" : f[k]); });
      var x = (Array.isArray(f.x) ? f.x : []).map(function (r) { return { l: String(r.l || "").trim() || "Field", v: String(r.v || "").trim(), s: r.s ? 1 : 0 }; });
      if (x.length) f.x = x; else delete f.x;
      return { f: f, fold: (rec && rec.fold) || null };
    }
    var next = merge3Value(shown(opened), form, shown(now || opened));
    if (next.f && Array.isArray(next.f.x) && !next.f.x.length) delete next.f.x;
    return next;
  }
  function closeVaultModal() { var m = $("vaultModal"); if (m) m.classList.remove("open"); VM_CAT = VM_ID = null; }
  function vCopyText(c, it, secretsOnly) {
    var f = it.f || {}, lines = [];
    if (!secretsOnly && String(f.t || "").trim()) lines.push(String(f.t).trim());
    if (!secretsOnly && c.ctry && !vIsLegacy(c, it)) lines.push("Country: " + vctryL(vctryOf(it)));
    vfs(c, it).forEach(function (fd) {
      if (fd.k === "t") return;
      var v = String(f[fd.k] || "").trim(); if (!v) return;
      if (secretsOnly !== (fd.tp === "pass")) return;
      if (fd.tp === "big") { lines.push("", String(f[fd.k]).replace(/\s+$/, ""), ""); return; }
      if (vIsJpAddr(c, it)) v = vView(c, it, fd.k).trim();   // v118: 番地 and phone in the record's 日本語 / English form
      lines.push(fd.cl ? fd.cl + ": " + v : v);
    });
    vXs(it).forEach(function (r) {
      var xv = String(r.v || "").trim(); if (!xv) return;
      if (secretsOnly !== !!r.s) return;
      lines.push((String(r.l || "").trim() || "Field") + ": " + xv);
    });
    return lines.join("\n");
  }
  var VCLR = null;
  function vArmClear(txt) {
    if (VCLR) clearTimeout(VCLR);
    VCLR = setTimeout(function () {
      VCLR = null;
      try {
        navigator.clipboard.readText().then(function (cur) {
          if (cur === txt) navigator.clipboard.writeText(" ").then(function () { toast("Clipboard cleared"); }, function () {});
        }, function () {});
      } catch (e) {}
    }, 60000);
  }
  function vCopy(txt, secret) {
    txt = String(txt || ""); if (!txt) { toast("Nothing to copy"); return; }
    function ok() { toast(secret ? "Copied \u2014 clears in 60s" : "Copied \u2713"); if (secret) vArmClear(txt); }
    try { navigator.clipboard.writeText(txt).then(ok, function () { toast("Couldn't copy"); }); }
    catch (e) { var ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); ok(); } catch (e2) {} document.body.removeChild(ta); }
  }

  function renderChats() {
    vMigrate();
    var host = $("chatList"); if (!host) return;
    var arr = chatsArr().slice().sort(function (a, b) { return (b.u || 0) - (a.u || 0); });
    var n = $("chatCount"); if (n) n.textContent = arr.length || "";
    var folders = chatFolderList();
    var fbtn = $("chatFoldBtn");
    if (fbtn) {
      var feB = CHAT_NEWFOLD ? foldEmo(CHAT_NEWFOLD) : "";
      var hB = CHAT_NEWFOLD ? foldHue(CHAT_NEWFOLD) : 0;
      fbtn.innerHTML = '<span class="cfb-k">Save into</span><span class="cfb-v' + (CHAT_NEWFOLD ? "" : " none") + '"' + (CHAT_NEWFOLD ? ' style="color:oklch(0.45 0.16 ' + hB + ');background:oklch(0.96 0.03 ' + hB + ')"' : '') + '>' + (feB ? feB + " " : "") + esc(CHAT_NEWFOLD || "Unsorted") + '</span><span class="cfb-car">\u25be</span>';
    }
    if (!arr.length) { host.innerHTML = ''; } /* grid still renders below so folders stay visible */
    function foldChip(c) {
      if (!c.fold) return '<button class="fold-chip none" data-cact="fold" title="File into a folder">file \u2192</button>';
      var h = foldHue(c.fold);
      return '<button class="fold-chip" data-cact="fold" title="Move to another folder" style="color:oklch(0.45 0.16 ' + h + ');border-color:oklch(0.85 0.06 ' + h + ')">' + esc(c.fold) + '</button>';
    }
    function rowHtml(c) {
      var tg = c.tag && SUB_TAGS[c.tag] ? c.tag : "";
      return '<li class="chat-row' + (c.star ? " starred" : "") + '" data-cid="' + esc(c.id) + '">' +
        '<button class="chat-starbtn' + (c.star ? " on" : "") + '" data-cact="star" title="' + (c.star ? "Unstar" : "Star \u2014 pin to the Starred section") + '">' + (c.star ? "\u2605" : "\u2606") + '</button>' +
        '<div class="chat-main"><span class="chat-topic" data-cact="edit" title="Click to edit">' + esc(c.t || "Untitled discussion") + '</span>' +
        '<button class="sub-tag ' + (tg || "none") + '" data-cact="ctag" title="' + (tg ? SUB_TAGS[tg] + " \u2014 tap to change / clear" : "Tag this chat") + '">' + esc(tg ? SUB_TAGS[tg] : "+ tag") + '</button>' + foldChip(c) + '</div>' +
        '<button class="tbtn chat-editlink" data-cact="editlink" title="Edit the saved link">\u270e link</button>' +
        (c.url ? '<a class="tbtn chat-open" href="' + esc(c.url) + '" target="_blank" rel="noopener">Open chat \u2197</a>' : '') +
        '<button class="sub-del" data-cact="del" title="Delete">\u00d7</button></li>';
    }
    /* folder-card grid up front (Week-tab groups); tap a card to open its chats */
    var FOLD_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path></svg>';
    function chatsIn(f) { return arr.filter(function (c) { return ((c.fold || "").trim()) === f; }); }
    var starred = arr.filter(function (c) { return c.star; });
    if (CHAT_VIEW === "@vault" || CHAT_VIEW.indexOf("@vault:") === 0 || CHAT_VIEW.indexOf("@vaultf:") === 0) { host.innerHTML = vaultHtml(); return; }
    if (CHAT_VIEW) {
      var isStar = CHAT_VIEW === "@star";
      var fName = (CHAT_VIEW === "@un" || isStar) ? "" : CHAT_VIEW;
      var rows = isStar ? starred : chatsIn(fName);
      var hOpen = isStar ? 85 : foldHue(fName || "Unsorted");
      var em0 = isStar ? "\u2b50" : foldEmo(fName || "Unsorted");
      var html2 = '<li class="chat-back"><button type="button" class="tbtn" data-cfold="@back">\u2190 Folders</button><span class="cf-open-name" style="color:oklch(0.5 0.16 ' + hOpen + ')">' + (em0 ? '<span class="cf-emo sm">' + em0 + '</span>' : FOLD_IC) + esc(isStar ? "Starred" : (fName || "Unsorted")) + '</span><span class="chat-sec-n">' + rows.length + '</span>' +
        (isStar ? '' : '<button type="button" class="tbtn cf-huebtn' + (CHAT_FOLDHUE_OPEN ? " on" : "") + '" data-chact="fhue" title="Folder colour"><span class="cf-huedot" style="background:oklch(0.55 0.16 ' + hOpen + ')"></span>Colour</button>') + '</li>';
      if (!isStar && CHAT_FOLDHUE_OPEN) html2 += '<li class="cf-hues">' + hueSwatches("fhueset", { fold: fName || "Unsorted" }, foldHueOv()[(fName || "Unsorted").toLowerCase()], "Auto") + '</li>';
      if (!isStar) {
        var vf = vaultInFold(fName).length;
        html2 += '<li class="cvault"><button type="button" data-cfold="@vaultf:' + esc(fName) + '"><span class="cv-em">\ud83d\udd10</span><span><span class="cv-t">Vault</span><span class="cv-s"> \u00b7 ' + (vf ? "records filed under " + esc(fName || "Unsorted") : "nothing filed here yet") + '</span></span><span class="cv-n">' + (vf ? vf + (vf === 1 ? " item" : " items") : "open") + '</span></button></li>';
      }
      html2 += rows.length ? '<li class="ctiles">' + rows.map(ctileHtml).join("") + '</li>' : '<li class="chat-empty">' + (isStar ? "No starred chats yet \u2014 open any chat tile and tap \u2606 Star to pin it here." : "Nothing in this folder yet \u2014 move a chat here, or pick this folder when saving.") + '</li>';
      host.innerHTML = html2; return;
    }
    var unsorted = chatsIn("");
    /* card: colored by folder, active folders first (most recent chat wins), empty ones quiet + dashed */
    function fcard(label, key, nIn, nVault) {
      var h = foldHue(label), on = nIn > 0 || nVault > 0;
      var countLabel = [nIn ? nIn + (nIn === 1 ? " chat" : " chats") : "", nVault ? nVault + " Vault" : ""].filter(Boolean).join(" · ") || "empty";
      var cardSt = on ? ' style="background:oklch(0.975 0.02 ' + h + ');border-color:oklch(0.88 0.06 ' + h + ')"' : '';
      var icSt = on ? ' style="color:oklch(0.55 0.16 ' + h + ')"' : '';
      var cntSt = on ? ' style="background:oklch(0.55 0.16 ' + h + ');color:#fff"' : '';
      var em = foldEmo(label);
      return '<button type="button" class="chat-fcard' + (on ? "" : " empty") + '" data-cfold="' + esc(key) + '"' + cardSt + '>' + (em ? '<span class="cf-emo">' + em + '</span>' : '<span class="cf-ic"' + icSt + '>' + FOLD_IC + '</span>') + '<span class="cf-name">' + esc(label) + '</span><span class="cf-count"' + cntSt + '>' + esc(countLabel) + '</span></button>';
    }
    function lastU(f) { var m = 0; chatsIn(f).forEach(function (c) { if ((c.u || 0) > m) m = c.u; }); return m; }
    var html = "";
    var vn = vaultArr().length;
    html += '<li class="chat-grid"><button type="button" class="chat-fcard vaultcard" data-cfold="@vault"><span class="cf-emo">\ud83d\udd10</span><span class="cf-name">Vault</span><span class="cf-count">' + (vn ? vn + (vn === 1 ? " item" : " items") : "logins \u00b7 cards \u00b7 more") + '</span></button>' + (starred.length ? '<button type="button" class="chat-fcard starcard" data-cfold="@star"><span class="cf-emo">\u2b50</span><span class="cf-name">Starred</span><span class="cf-count">' + starred.length + (starred.length === 1 ? " chat" : " chats") + '</span></button>' : '') + '</li>';
    chatFolderSections().forEach(function (s) {
      if (!s.fs.length) return;
      var fs = s.fs.slice().sort(function (a, b) {
        var na = chatsIn(a).length, nb = chatsIn(b).length;
        if (!!na !== !!nb) return na ? -1 : 1;
        var d = lastU(b) - lastU(a); if (d) return d;
        return a.toLowerCase().localeCompare(b.toLowerCase());
      });
      html += '<li class="chat-cat">' + esc(s.label) + '</li><li class="chat-grid">' + fs.map(function (f) { return fcard(f, f, chatsIn(f).length, vaultInFold(f).length); }).join("") + '</li>';
    });
    var unVault = vaultInFold("").length;
    if (unsorted.length || unVault) html += '<li class="chat-cat">Not filed yet</li><li class="chat-grid">' + fcard("Unsorted", "@un", unsorted.length, unVault) + '</li>';
    host.innerHTML = html + (arr.length ? "" : '<li class="chat-empty">No discussions saved yet. Add a topic and paste the claude.ai chat link above \u2014 it lands in the folder you pick.</li>');
  }
  function wireChats() {
    /* deep-link: ?addchat=<url>&topic=<name> saves a discussion on load (for one-tap save from a Claude chat) */
    try {
      var qp = new URLSearchParams(window.location.search), au = qp.get("addchat");
      if (au) {
        var at = (qp.get("topic") || "").trim();
        if (!/^https?:\/\//i.test(au)) au = "https://" + au;
        var dup = chatsArr().some(function (c) { return c.url === au; });
        if (!dup) { chatsArr().push({ id: uid(), t: at || "Untitled discussion", url: au, u: Date.now() }); saveChats(); }
        history.replaceState(null, "", window.location.pathname);
        renderChats(); showScreen("scrChats"); toast(dup ? "Already saved." : "Discussion saved \u2713");
      }
    } catch (e) {}
    var btn = $("chatAddBtn"); if (!btn) return;
    btn.onclick = function () {
      var t = ($("chatTopic").value || "").trim(), u = ($("chatUrl").value || "").trim();
      if (!t && !u) { $("chatTopic").focus(); return; }
      var f = CHAT_NEWFOLD || null;
      if (u && !/^https?:\/\//i.test(u)) u = "https://" + u;
      chatsArr().push({ id: uid(), t: t || "Untitled discussion", url: u, fold: f, u: Date.now() });
      CHAT_VIEW = f || "@un"; saveChatView(); CHAT_NEWFOLD = "";
      $("chatTopic").value = ""; $("chatUrl").value = ""; saveChats(); renderChats(); toast("Discussion saved.");
    };
    /* mobile: Enter/Go on the keyboard saves too */
    ["chatTopic", "chatUrl"].forEach(function (idn) {
      var el2 = $(idn); if (!el2) return;
      el2.setAttribute("enterkeyhint", "go");
      el2.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); btn.click(); } });
    });
    var fpk = $("chatFoldBtn");
    if (fpk) fpk.onclick = function () {
      openFoldModal("Save the next chat into\u2026", CHAT_NEWFOLD, function (v) { CHAT_NEWFOLD = v; renderChats(); });
    };
    var spm = $("shopPickModal");
    if (spm) {
      spm.addEventListener("click", function (e) {
        if (e.target === spm || e.target.closest("#spClose")) { closeShopPick(); return; }
        var ob = e.target.closest("[data-sp]"); if (!ob) return;
        var n = ob.getAttribute("data-sp"); closeShopPick();
        if (WISH_SEL) { wAssign(WISH_SEL, n, P_SELECT); return; }
        openWishSheet(n);
      });
      spm.addEventListener("input", function (e) { if (e.target && e.target.id === "spSearch") { SP_Q = e.target.value; paintShopPick(); } });
      spm.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { closeShopPick(); return; }
        if (e.key === "Enter" && e.target && e.target.id === "spSearch") { e.preventDefault(); var f = spm.querySelector(".sp-opt:not(.on):not([disabled])"); if (f) f.click(); }
      });
    }
    var cfm = $("chatFoldModal");
    if (cfm) {
      cfm.addEventListener("click", function (e) {
        if (e.target === cfm || e.target.closest("#cfmClose")) { closeFoldModal(); return; }
        var ob = e.target.closest("[data-cfm]"); if (!ob) return;
        var v = ob.getAttribute("data-cfm");
        if (v === "@new") {
          var nm = (prompt("New folder name:") || "").trim(); if (!nm) return;
          var ex = chatFolderList().filter(function (f) { return f.toLowerCase() === nm.toLowerCase(); })[0];
          if (!ex) chatCustomFolds().push(nm);
          v = ex || nm; saveChats();
        }
        var cb = FOLD_MODAL_CB; closeFoldModal(); if (cb) cb(v);
      });
    }
    var vm = $("vaultModal");
    if (vm) vm.addEventListener("click", function (e) {
      if (e.target === vm || e.target.closest("#vmClose")) { closeVaultModal(); return; }
      if (e.target.closest("#vmFold")) {
        openFoldModal("File this record under\u2026", VM_FOLD, function (v) { VM_FOLD = v || ""; var b = $("vmFold"); if (b) b.outerHTML = vmFoldBtnHtml(); });
        return;
      }
      if (e.target.closest("#vmDelete")) {
        if (VM_ID && confirm("Delete this item?")) { var did = VM_ID; meta.cvault = vaultArr().filter(function (x) { return x.id !== did; }); saveChats(); closeVaultModal(); renderChats(); }
        return;
      }
      var vcb = e.target.closest("[data-vctry]");
      if (vcb) {
        var cc = vcat(VM_CAT); if (!cc) return;
        var tmp = {};
        vfs(cc, vmRef()).forEach(function (fd) { var el3 = $("vmF_" + fd.k); if (el3) tmp[fd.k] = el3.value; });
        tmp.ctry = vcb.getAttribute("data-vctry");
        vmXRead(); tmp.x = VM_X;
        openVaultModal(VM_CAT, { id: VM_ID, f: tmp });
        return;
      }
      if (e.target.closest("#vmXAdd")) { vmXRead(); VM_X.push({ l: "", v: "", s: 0 }); vmXPaint(); var nf = $("vmX_l" + (VM_X.length - 1)); if (nf) nf.focus(); return; }
      var xdb = e.target.closest("[data-xdel]");
      if (xdb) { vmXRead(); VM_X.splice(+xdb.getAttribute("data-xdel"), 1); vmXPaint(); return; }
      var xsb = e.target.closest("[data-xsec]");
      if (xsb) { vmXRead(); var xsi = +xsb.getAttribute("data-xsec"); if (VM_X[xsi]) VM_X[xsi].s = VM_X[xsi].s ? 0 : 1; vmXPaint(); return; }
      if (e.target.closest("[data-vmsplit]")) {   // v129: 番地 line → 都道府県 / 市区町村 (if empty) + 番地 + 建物名
        var stEl = $("vmF_street"), bdEl = $("vmF_building"), prEl = $("vmF_prefecture"), ciEl = $("vmF_city");
        if (!stEl || !stEl.value.trim()) { toast("Nothing in 番地 to split."); return; }
        var pe = jpPeel(stEl.value), sp = jpSplitLine(pe.rest), moved = [];
        if (pe.pref && prEl && !prEl.value.trim()) { prEl.value = pe.pref; moved.push("都道府県"); }
        if (pe.city && ciEl && !ciEl.value.trim()) { ciEl.value = pe.city; moved.push("市区町村"); }
        var peeled = (!pe.pref || (prEl && prEl.value.trim() === pe.pref)) && (!pe.city || (ciEl && ciEl.value.trim() === pe.city));   // drop 都道府県/市区町村 from 番地 only when their own fields hold them
        var newSt = peeled ? sp.street : jpSplitLine(stEl.value).street;
        if (sp.building && bdEl) { bdEl.value = bdEl.value.trim() ? bdEl.value.trim() + " " + sp.building : sp.building; moved.push("建物名"); }
        if (newSt !== stEl.value.trim()) stEl.value = newSt;
        toast(moved.length ? "Moved to " + moved.join(", ") + " \u2014 check, then Save." : "Couldn\u2019t find a building or room to move. Edit it by hand.");
        return;
      }
      if (e.target.closest("#vmSave")) {
        var c = vcat(VM_CAT); if (!c) { closeVaultModal(); return; }
        var prevIt = null; if (VM_ID) vaultArr().forEach(function (x) { if (x.id === VM_ID) prevIt = x; });
        var f = deep(((prevIt || VM_WAS || {}).f) || {}), any = false;
        vfs(c, vmRef()).forEach(function (fd) { var el2 = $("vmF_" + fd.k); var v = el2 ? (fd.tp === "big" ? el2.value.replace(/\s+$/, "") : el2.value.trim()) : ""; if (c.k === "addr") v = vNorm(fd, v).trim(); if (v.trim()) any = true; f[fd.k] = v; });
        if (c.ctry) { if (VM_CTRY) f.ctry = VM_CTRY; else if (!c.legacy) f.ctry = "IN"; }
        if (c.legacy && VM_CTRY && VM_OLD && (VM_OLD.a1 || VM_OLD.city)) { f.old = VM_OLD; delete f.a1; }
        if (c.k === "addr" && VM_CTRY === "JP" && (String(f.last || "").trim() || String(f.first || "").trim())) delete f.name;   // 姓/名 replace the one-box name
        vmXRead();
        var xrows = VM_X.filter(function (r) { return String(r.v || "").trim() || String(r.l || "").trim(); }).map(function (r) { var xv = String(r.v || "").trim(); if (c.k === "addr" && !r.s) xv = vNorm(null, xv).trim(); return { l: String(r.l || "").trim() || "Field", v: xv, s: r.s ? 1 : 0 }; });
        if (xrows.length) { f.x = xrows; any = true; } else { delete f.x; }
        if (!any) { closeVaultModal(); return; }
        var fold2 = VM_FOLD || null;
        var revived = false;   // v104
        if (VM_ID && VM_WAS && VM_WAS.id === VM_ID) {
          var byKey = {}; vfs(c, vmRef()).forEach(function (fd) { byKey[fd.k] = fd; });
          var mg = vmMerge(Object.keys(byKey), function (k, v) { v = String(v); v = byKey[k].tp === "big" ? v.replace(/\s+$/, "") : v.trim(); return c.k === "addr" ? vNorm(byKey[k], v).trim() : v; }, VM_WAS, { f: f, fold: fold2 }, prevIt);
          f = mg.f; fold2 = mg.fold || null;
        }
        if (VM_ID && prevIt) { prevIt.f = f; prevIt.fold = fold2; prevIt.u = Date.now(); }
        else if (VM_ID) { vaultArr().push({ id: VM_ID, cat: VM_CAT, f: f, fold: fold2, u: Date.now() }); revived = true; }
        else {
          vaultArr().push({ id: uid(), cat: VM_CAT, f: f, fold: fold2, u: Date.now() });
          var ret = VM_RET || "";
          if (/^@vaultf:[^:]*$/.test(ret)) ret += ":" + VM_CAT; else if (!/^@vault(f)?:/.test(ret)) ret = "@vault:" + VM_CAT;
          CHAT_VIEW = ret; saveChatView();
        }
        saveChats(); closeVaultModal(); renderChats(); toast(revived ? "Saved \u2713 \u2014 it had been deleted on another device, so it\u2019s back." : "Saved \u2713");
      }
    });
    if (vm) vm.addEventListener("input", function (e) {
      var ta = e.target.closest("textarea.vm-big"); if (!ta) return;
      var wc = vm.querySelector('[data-wc-for="' + ta.id + '"]'); if (wc) wc.textContent = (ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0) + " words";
    });
    if (vm) vm.addEventListener("change", function (e) {
      var cs = vcat(VM_CAT); if (!cs || !cs.shape || !cs.fsBy) return;
      var sel = e.target.closest("#vmF_" + cs.shape); if (!sel) return;
      var tmp2 = {}; vfs(cs, vmRef()).forEach(function (fd) { var el5 = $("vmF_" + fd.k); if (el5) tmp2[fd.k] = el5.value; });
      tmp2[cs.shape] = sel.value; vmXRead(); tmp2.x = VM_X;
      openVaultModal(VM_CAT, { id: VM_ID, f: tmp2 });
    });
    $("chatList").addEventListener("click", function (e) {
      var vb = e.target.closest("[data-vact]");
      if (vb) {
        var va = vb.getAttribute("data-vact");
        if (va === "add") { openVaultModal(vb.getAttribute("data-vcat"), null, vb.getAttribute("data-vfold") || ""); return; }
        if (va === "imptapal") { vImportTapal(vb); return; }
        var vrow = e.target.closest("[data-vid]"); if (!vrow) return;
        var vid = vrow.getAttribute("data-vid"), vit = null;
        vaultArr().forEach(function (x) { if (x.id === vid) vit = x; }); if (!vit) return;
        if (va === "edit") { openVaultModal(vit.cat, vit); return; }
        if (va === "vdel") { if (confirm("Delete \u201c" + ((vit.f || {}).t || "this item") + "\u201d?")) { meta.cvault = vaultArr().filter(function (x) { return x.id !== vid; }); saveChats(); renderChats(); } return; }
        var vc = vcat(vit.cat);
        if (va === "copyall") { if (vc) vCopy(vCopyText(vc, vit, false), false); return; }
        if (va === "copybody") { if (vc && vc.pb) vCopy(String((vit.f || {})[vc.pb] || ""), false); return; }
        if (va === "copysec") { if (vc) vCopy(vCopyText(vc, vit, true), true); return; }
        var vf = vb.getAttribute("data-vf");
        if (va === "copyzk") { vCopy(toZenkaku(vView(vc, vit, vf)), false); return; }
        if (va === "copyjp") { vCopy(vJpCopy(vit, vf), false); return; }
        if (va === "vlang") { vSetLang(vit, vLang(vit) === "ja" ? "en" : "ja"); renderChats(); return; }
        if (va === "reveal") { var vkk = vid + "|" + vf; VREVEAL[vkk] = !VREVEAL[vkk]; renderChats(); return; }
        if (va === "copy") {
          var mx = /^x(\d+)$/.exec(vf);
          if (mx) { var xr = vXs(vit)[+mx[1]] || {}; vCopy(String(xr.v || ""), !!xr.s); return; }
          var vfd = null; if (vc) vfs(vc, vit).forEach(function (x) { if (x.k === vf) vfd = x; }); vCopy(vc ? vView(vc, vit, vf) : String((vit.f || {})[vf] || ""), !!(vfd && vfd.tp === "pass")); return;
        }
        return;
      }
      var fh = e.target.closest("[data-cfold]");
      if (fh) { var fk2 = fh.getAttribute("data-cfold"); CHAT_VIEW = fk2 === "@back" ? "" : fk2; saveChatView(); renderChats(); return; }
      var el = e.target.closest("[data-cact]"); if (!el) return;
      var row = e.target.closest("[data-cid]"); if (!row) return;
      var cid = row.getAttribute("data-cid"), arr = chatsArr(), act2 = el.getAttribute("data-cact");
      if (act2 === "csheet") { openChatSheet(cid); return; }
      if (act2 === "del") { meta.cchats = arr.filter(function (c) { return c.id !== cid; }); saveChats(); renderChats(); return; }
      if (act2 === "star") { arr.forEach(function (x) { if (x.id === cid) { x.star = !x.star; x.u = Date.now(); } }); saveChats(); renderChats(); return; }
      if (act2 === "fold") {
        var cf = null; arr.forEach(function (x) { if (x.id === cid) cf = x; }); if (!cf) return;
        openFoldModal("Move \u201c" + (cf.t || "this chat") + "\u201d to\u2026", cf.fold || "", function (v) { cf.fold = v || null; cf.u = Date.now(); saveChats(); renderChats(); });
        return;
      }
      if (act2 === "ctag") {
        var ct = null; arr.forEach(function (x) { if (x.id === cid) ct = x; }); if (!ct) return;
        var tord2 = [""].concat(TAG_KEYS), ci2 = tord2.indexOf(ct.tag && SUB_TAGS[ct.tag] ? ct.tag : "");
        ct.tag = tord2[(ci2 + 1) % tord2.length] || null; ct.u = Date.now(); saveChats(); renderChats(); return;
      }
      if (act2 === "editlink") {
        var cl = null; arr.forEach(function (x) { if (x.id === cid) cl = x; }); if (!cl) return;
        var inp2 = document.createElement("input"); inp2.className = "chat-topic-edit"; inp2.value = cl.url || ""; inp2.placeholder = "https://claude.ai/chat/\u2026"; inp2.setAttribute("enterkeyhint", "done");
        var done2 = false;
        function fin2(saveIt) { if (done2) return; done2 = true; if (saveIt) { var u2 = inp2.value.trim(); if (u2 && !/^https?:\/\//i.test(u2)) u2 = "https://" + u2; cl.url = u2; cl.u = Date.now(); saveChats(); } renderChats(); }
        inp2.addEventListener("keydown", function (ev) { if (ev.key === "Enter") fin2(true); else if (ev.key === "Escape") fin2(false); });
        inp2.addEventListener("blur", function () { fin2(true); });
        var wr2 = document.createElement("span"); wr2.className = "chat-editwrap";
        var ok2 = document.createElement("button"); ok2.type = "button"; ok2.className = "chat-ok"; ok2.textContent = "\u2713 Save";
        ok2.addEventListener("pointerdown", function (ev) { ev.preventDefault(); fin2(true); });
        wr2.appendChild(inp2); wr2.appendChild(ok2);
        row.querySelector(".chat-main").appendChild(wr2); el.style.display = "none"; inp2.focus(); inp2.select();
        return;
      }
      if (act2 === "edit") {
        var c = null; arr.forEach(function (x) { if (x.id === cid) c = x; }); if (!c) return;
        var inp = document.createElement("input"); inp.className = "chat-topic-edit"; inp.value = c.t || ""; inp.setAttribute("enterkeyhint", "done");
        var done = false;
        function fin(saveIt) { if (done) return; done = true; if (saveIt && inp.value.trim()) { c.t = inp.value.trim(); c.u = Date.now(); saveChats(); } renderChats(); }
        inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") fin(true); else if (ev.key === "Escape") fin(false); });
        inp.addEventListener("blur", function () { fin(true); });
        var wr = document.createElement("span"); wr.className = "chat-editwrap";
        var ok = document.createElement("button"); ok.type = "button"; ok.className = "chat-ok"; ok.textContent = "\u2713 Save";
        ok.addEventListener("pointerdown", function (ev) { ev.preventDefault(); fin(true); });
        wr.appendChild(inp); wr.appendChild(ok);
        el.replaceWith(wr); inp.focus(); inp.select();
      }
    });
  }
  var sphereViewId = "sphereVisual";
  /* v213: Sphere → App tree. Akatsuki at the root, every app a branch, read
     from Akatsuki's Hub plan (status, priority, build order) and never written
     here. Tapping an app opens that project's own Tree / Kanban window. */
  var APP_TREE_HOST = {
    context: function () {
      if (window.__WF_SEED) { // preview/demo hook — never defined in the deployed app
        var t = window.__WF_SEED.appTree;
        return t && t.client ? { client: t.client, owner: t.owner, current: function () { return true; } } : null;
      }
      return revisionContext();
    },
    hasProject: function (id) { return !!itemById(id) && !!entries[id]; },
    // v214: the tree's categories are the Week board's app groups (read only).
    categories: function () {
      return {
        list: fgLive().map(function (g) { return { id: g.id, name: g.name, hue: fgHue(g), focus: !!g.focus }; }),
        of: function (id) { return fgLiveOf(id).map(function (g) { return g.id; }); },
        archived: function (id) { return fgArchived(id); }
      };
    },
    open: function (id, source, view) { openTaskDiagram(id, source, view === "kanban" ? "kanban" : "tree"); },
    // v216: an app's tasks for the tree, read from its own checklist (the
    // Kanban model: saved order, parent, depth, column). Read only.
    tasks: function (id) {
      if (!itemById(id) || !entries[id]) return null;
      var km = TaskEngine.kanbanModel(entries[id], {}), byId = {}, out = [];
      km.columns.forEach(function (c) { c.cards.forEach(function (card) { byId[card.id] = card; }); });
      // kanbanModel splits the saved order by column; the diagram keeps it whole (parents before children)
      TaskEngine.diagramLayout(entries[id], []).nodes.forEach(function (n) { if (n.id !== null && byId[n.id]) out.push(byId[n.id]); });
      return { kind: km.kind, tasks: out.map(function (c) {
        return { id: c.id, title: c.title, parentId: c.parentId, depth: c.depth, column: c.column, progress: c.progress, when: c.when, urgent: c.urgent };
      }) };
    },
    openTask: function (id, taskId, source) {
      if (!itemById(id) || !entries[id]) { toast("This project is not available in the current board."); return; }
      openTaskSheet(id, String(taskId), null);
    },
    // v216: the all-apps Kanban, on one app's tab when an app is given.
    kanban: function (apps, id, source) { openAllKanban(apps, id, source); }
  };
  function showScreen(id, view) {
    var draft = window.WFSphereDraft;
    if (!$(id)) id = "scrSphere";
    if (view) sphereViewId = view;
    if (sphereViewId === "sphereAppTree" && (!window.WFAppTree || !$("sphereAppTree"))) sphereViewId = "sphereVisual";
    var appTree = sphereViewId === "sphereAppTree";
    var visual = !!draft && sphereViewId === "sphereVisual";
    if (draft && draft.isOpen() && (id !== "scrSphere" || !visual)) draft.close();
    Array.prototype.forEach.call(document.querySelectorAll(".screen"), function (s) { s.classList.toggle("on", s.id === id); });
    Array.prototype.forEach.call(document.querySelectorAll(".htab"), function (t) {
      var on = t.getAttribute("data-screen") === id;
      t.classList.toggle("on", on);
      if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
    });
    if (id === "scrSphere") {
      var shown = appTree ? "sphereAppTree" : visual ? "sphereVisual" : "scrWeek";
      $("sphereVisual").hidden = shown !== "sphereVisual";
      $("scrWeek").hidden = shown !== "scrWeek";
      if ($("sphereAppTree")) $("sphereAppTree").hidden = shown !== "sphereAppTree";
      $("urgentDeadlines").hidden = appTree;
      $("sphereViewSwitch").querySelectorAll("button").forEach(function (b) {
        var v = b.getAttribute("data-sphere-view");
        b.disabled = (v === "sphereVisual" && !draft) || (v === "sphereAppTree" && !window.WFAppTree);
        b.setAttribute("aria-pressed", String(v === shown));
      });
      if (visual && !draft.isOpen()) draft.open(SD_HOST, $("sphereVisual"));
      if (appTree) { window.WFAppTree.mount($("sphereAppTree"), APP_TREE_HOST); window.WFAppTree.refresh(); }
    }
    window.scrollTo({ top: 0 });
  }

  function wireHome() {
    if (!$("scrToday")) return;

    /* bottom tabs */
    document.querySelector(".htabbar").addEventListener("click", function (e) {
      var tab = e.target.closest(".htab[data-screen]");
      if (tab) showScreen(tab.getAttribute("data-screen"));
    });
    $("sphereViewSwitch").addEventListener("click", function (e) {
      var button = e.target.closest("[data-sphere-view]");
      if (button) showScreen("scrSphere", button.getAttribute("data-sphere-view"));
    });
    showScreen("scrSphere");

    /* mode segmented pill (click + roving-tabindex arrows) */
    var seg = $("modeSeg");
    var radios = Array.prototype.slice.call(seg.querySelectorAll(".seg"));
    radios.forEach(function (btn) {
      btn.addEventListener("click", function () { if (getMode() !== btn.getAttribute("data-mode")) applyMode(btn.getAttribute("data-mode"), true); });
    });
    seg.addEventListener("keydown", function (e) {
      var idx = radios.findIndex(function (b) { return b.getAttribute("data-mode") === getMode(); });
      var next = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % radios.length;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + radios.length) % radios.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = radios.length - 1;
      if (next !== null) { e.preventDefault(); applyMode(radios[next].getAttribute("data-mode"), true); }
    });
    applyMode(getMode());

    /* calendar nav + schedule sheet */
    $("hCalPrev").onclick = function () { hNavCal(-1); };
    $("hCalNext").onclick = function () { hNavCal(1); };
    $("hCalExpand").onclick = function () { hMonthMode = !hMonthMode; hAnchor = new Date(hSel + "T00:00:00"); renderCalScreen(); };
    $("hAddSched").onclick = openSched;

    /* mode hours + task sheet (build 17) */
    var hb = $("hoursBtn"); if (hb) hb.onclick = openHours;
    var hsv = $("hrSave"); if (hsv) hsv.onclick = saveHours;
    var hcl = $("hrClose"); if (hcl) hcl.onclick = function () { $("hoursModal").classList.remove("open"); };
    var hmm = $("hoursModal"); if (hmm) hmm.addEventListener("click", function (e) { if (e.target === hmm) hmm.classList.remove("open"); });
    wireTaskSheet();
    $("schedTabs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-hkind]"); if (!b) return;
      schedKind = b.getAttribute("data-hkind"); renderSchedSheet();
    });
    $("schedClose").onclick = function () { $("schedModal").classList.remove("open"); };
    $("schedModal").addEventListener("click", function (e) { if (e.target === this) this.classList.remove("open"); });

    /* routine editor */
    $("addRoutineBtn").onclick = function () { openRoutineEd(null); };
    $("rtDays").addEventListener("click", function (e) {
      var b = e.target.closest("[data-hday]"); if (!b) return;
      var d = +b.getAttribute("data-hday"), i = rtDaySel.indexOf(d);
      if (i >= 0) rtDaySel.splice(i, 1); else rtDaySel.push(d);
      b.classList.toggle("on", i < 0);
    });
    $("rtMode").addEventListener("click", function (e) {
      var b = e.target.closest("[data-hmode]"); if (!b) return;
      Array.prototype.forEach.call($("rtMode").children, function (x) { x.classList.toggle("on", x === b); });
    });
    $("rtSave").onclick = saveRoutineEd;
    $("rtDelete").onclick = deleteRoutineEd;
    $("rtClose").onclick = closeRoutineEd;
    $("routineModal").addEventListener("click", function (e) { if (e.target === this) closeRoutineEd(); });

    /* places */
    $("addPlaceBtn").onclick = function () { openPlaceEd(null); };
    $("plSave").onclick = savePlaceEd;
    $("plDelete").onclick = deletePlaceEd;
    $("plClose").onclick = function () { $("placeModal").classList.remove("open"); };
    $("placeModal").addEventListener("click", function (e) { if (e.target === this) this.classList.remove("open"); });
    var blk = $("btnLinks");
    if (blk) blk.onclick = function () { renderLinks(); $("linksModal").classList.add("open"); };
    $("lkClose").onclick = function () { $("linksModal").classList.remove("open"); };
    $("lkAdd").onclick = function () {
      var n = ($("lkName").value || "").trim(), u = ($("lkUrl").value || "").trim();
      if (!u) { toast("Paste a link or folder path first."); return; }
      if (!Array.isArray(meta.links)) meta.links = [];
      meta.links.push({ id: uid(), t: n || u, url: u });
      save(); cloudPushBoard();
      $("lkName").value = ""; $("lkUrl").value = "";
      renderLinks(); toast("Added — synced to the board.");
    };
    ["lkName", "lkUrl"].forEach(function (id) { var el = $(id); if (el) el.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("lkAdd").click(); } }); });
    $("linksModal").addEventListener("click", function (e) {
      if (e.target === this) { this.classList.remove("open"); return; }
      var b = e.target.closest("[data-lkact]"); if (!b) return;
      var row = b.closest("[data-lkid]"), lid = row && row.getAttribute("data-lkid");
      var l = null; linkList().forEach(function (x) { if (x.id === lid) l = x; });
      if (!l) return;
      if (b.getAttribute("data-lkact") === "copy") { if (isLocalPath(l.url)) openLocalPath(l.url); else lkCopy(l.url); return; }
      if (b.getAttribute("data-lkact") === "del") { meta.links = linkList().filter(function (x) { return x.id !== lid; }); save(); cloudPushBoard(); renderLinks(); }
    });
    $("plHere").onclick = function () {
      if (!navigator.geolocation) { toast("No location support on this device."); return; }
      $("plGeoHint").textContent = "Getting your location\u2026";
      navigator.geolocation.getCurrentPosition(function (pos) {
        localStorage.setItem(GEO_KEY, "1");
        $("plCoords").value = pos.coords.latitude.toFixed(5) + ", " + pos.coords.longitude.toFixed(5);
        $("plGeoHint").textContent = "Saved \u2014 the list will surface when you're within ~700 m of here.";
      }, function () { $("plGeoHint").textContent = "Couldn't get a fix \u2014 allow location access and try again."; }, { timeout: 8000 });
    };
    var gb = $("geoBtn"); if (gb) gb.onclick = function () { geoCheck(true); };
    geoCheck(false);   // silent check on open if the user opted in before
    document.addEventListener("visibilitychange", function () { if (!document.hidden) geoCheck(false); });
    /* minute tick: lets check-in nudges + ASAP states appear without a reload */
    setInterval(function () { renderTodayScreen(); renderUrgentDeadlines(); }, 60000);
    pingLauncher(); setInterval(pingLauncher, 60000);
    var pad = $("plAskDays");
    if (pad) pad.addEventListener("click", function (e) {
      var b = e.target.closest("[data-hday]"); if (!b) return;
      var d = +b.getAttribute("data-hday");
      plAskSel = plAskSel === d ? null : d;
      Array.prototype.forEach.call(pad.children, function (x) { x.classList.toggle("on", plAskSel === +x.getAttribute("data-hday")); });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        closeRoutineEd();
        ["schedModal", "taskModal", "hoursModal", "placeModal", "linksModal"].forEach(function (id) { var m = $(id); if (m) m.classList.remove("open"); });
      }
    });

    /* v60: chat sheet + folder colour actions */
    document.addEventListener("click", function (e) {
      var csm = $("chatSheet");
      if (csm && e.target === csm) { closeChatSheet(); return; }
      var el = e.target.closest("[data-chact]"); if (!el) return;
      var a = el.getAttribute("data-chact");
      if (a === "fhue") { CHAT_FOLDHUE_OPEN = !CHAT_FOLDHUE_OPEN; renderChats(); return; }
      if (a === "fhueset") {
        var fk = String(el.getAttribute("data-fold") || "Unsorted").toLowerCase(), hv = el.getAttribute("data-hue");
        if (hv === "") delete foldHueOv()[fk]; else foldHueOv()[fk] = +hv;
        CHAT_FOLDHUE_OPEN = false; saveChats(); renderChats(); return;
      }
      if (a === "csclose") { closeChatSheet(); return; }
      var c = chatById(CS_ID); if (!c) return;
      function bump() { c.u = Date.now(); saveChats(); renderChats(); paintChatSheet(); }
      if (a === "csstar") { c.star = !c.star; bump(); return; }
      if (a === "csmove") {
        openFoldModal("Move \u201c" + (c.t || "this chat") + "\u201d to\u2026", c.fold || "", function (v) { c.fold = v || null; CHAT_VIEW = v || "@un"; saveChatView(); bump(); toast("Moved to " + (v || "Unsorted")); });
        return;
      }
      if (a === "csrename") { var nn = prompt("Rename this chat", c.t || ""); if (nn == null) return; nn = nn.trim(); if (!nn) return; c.t = nn; bump(); return; }
      if (a === "cslink") { var nu = prompt("claude.ai chat link", c.url || ""); if (nu == null) return; nu = nu.trim(); if (nu && !/^https?:\/\//i.test(nu)) nu = "https://" + nu; c.url = nu; bump(); return; }
      if (a === "cscopy") { if (!c.url) { toast("No link saved yet"); return; } vCopy(c.url, false); return; }
      if (a === "cstag") { var tord = [""].concat(TAG_KEYS), ci = tord.indexOf(c.tag && SUB_TAGS[c.tag] ? c.tag : ""); c.tag = tord[(ci + 1) % tord.length] || null; bump(); return; }
      if (a === "cshue") { var hv2 = el.getAttribute("data-hue"); if (hv2 === "") delete c.hue; else c.hue = +hv2; bump(); return; }
      if (a === "csdel") { if (!confirm("Delete \u201c" + (c.t || "this chat") + "\u201d?")) return; meta.cchats = chatsArr().filter(function (x) { return x.id !== c.id; }); saveChats(); closeChatSheet(); renderChats(); return; }
    });

    /* home-screen actions (separate namespace from the board's data-act) */
    document.addEventListener("click", function (e) {
      var el = e.target.closest("[data-hact]"); if (!el) return;
      var a = el.getAttribute("data-hact"), k = el.getAttribute("data-hkey");
      if (["pplanconfirm","pplancancel","pplanretry","pplanack"].includes(a)) { pPlanAction(a,k); return; }
      if (a === "wpbref") { pRefresh(true); toast("Refreshing from Cost\u2026"); return; }
      if ((a === "wtog" || a === "wdsave") && pById(k)) { toast("Only Cost can close this \u2014 it ticks when Cost logs it"); return; }
      if (a === "wdel" && pById(k)) { var hv = pById(k); if (!confirm("Hide \u201c" + hv.t + "\u201d on this device? It stays open in Cost.")) return; pApi().hide(hv.pr); var hk = pApi().keyOf(hv.pr); PB.rows = PB.rows.filter(function (r) { return pApi().keyOf(r) !== hk; }); renderWish(); renderHome(); toast("Hidden here \u2014 still open in Cost"); return; }
      if (a === "wtog") { var tw = akWish(k); if (tw) { tw.done = !tw.done; tw.doneAt = tw.done ? Date.now() : null; } saveWish(); akTick(tw); renderWish(); renderHome(); return; }
      if (a === "wyen") { e.stopPropagation(); akYen(k); return; }
      if (a === "wdet") { WS_DET = WS_DET === k ? null : k; WS_MOVE = null; P_MOVE=null; paintWishSheet(); return; }
      if (a === "wdsave") { var dw2 = akWish(k); if (!dw2) return; var dn = $("wdNeed"), dt = $("wdNotes"); dw2.need = dn ? dn.value : (dw2.need || ""); dw2.notes = dt ? dt.value.trim() : (dw2.notes || ""); WS_DET = null; saveWish(); akEdit(dw2); renderWish(); toast("Saved"); return; }
      if (a === "wdel") { var dw = akWish(k); meta.wish = wishArr().filter(function (w) { return w.id !== k; }); saveWish(); akRemoved(dw); renderWish(); renderHome(); return; }
      if (a === "wshopadd") { openShopPick(); return; }
      if (a === "wview") { WISH_VIEW = k === "flow" ? "flow" : "boxes"; WISH_SEL = null; P_SELECT=null; renderWish(); return; }
      if (a === "wchip") { WISH_SEL = WISH_SEL === k ? null : k; P_SELECT=WISH_SEL?pAssignment(k):null; renderWish(); if (WISH_SEL) toast("Now tap a box to file it"); return; }
      if (a === "wtile") { if (WISH_SEL) { wAssign(WISH_SEL, k, P_SELECT); return; } openWishSheet(k); return; }
      if (a === "wsclose") { closeWishSheet(); return; }
      if (a === "wsadd") { var wi = $("wsInp"), wt = wi ? wi.value.trim() : ""; if (!wt) return; wishArr().push({ id: uid(), shop: wishShopName(k), t: wt, at: Date.now(), done: false }); saveWish(); renderWish(); renderHome(); return; }
      if (a === "wsdoneall") { var dall = []; wishArr().forEach(function (w) { if (String(w.shop || "").toLowerCase() === k.toLowerCase() && !w.done) { w.done = true; w.doneAt = Date.now(); dall.push(w); } }); saveWish(); dall.forEach(akTick); closeWishSheet(); renderWish(); renderHome(); return; }
      if (a === "wmove") { WS_MOVE=WS_MOVE===k?null:k; P_MOVE=WS_MOVE?pAssignment(k):null; paintWishSheet(); return; }
      if (a === "wmoveto") { var mp=k.split("|"), mid=mp[0], mto=mp.slice(1).join("|"), intent=WS_MOVE===mid?P_MOVE:pAssignment(mid); WS_MOVE=null; P_MOVE=null; wAssign(mid,mto,intent); if (WS_SHOP) paintWishSheet(); return; }
      if (a === "wmovenew") { var ni=$("wsMoveNew"),nv=ni?ni.value.trim():""; if (!nv) { if (ni) ni.focus(); return; } var intent=P_MOVE; WS_MOVE=null; P_MOVE=null; wAssign(k,nv,intent); return; }
      if (a === "wrename") { var rn = prompt("Rename shop", k); if (!rn || !rn.trim() || rn.trim() === k) return; rn = rn.trim(); var rnw = []; wishArr().forEach(function (w) { if (!(w.ak && w.ak.dir==="out" && (w.ak.on || w.ak.pub)) && !pRowOf(w) && String(w.shop || "").toLowerCase() === k.toLowerCase()) { w.shop = rn; rnw.push(w); } }); rnw.forEach(akEdit); wishFlow().stops = wishFlow().stops.map(function (n) { return n.toLowerCase() === k.toLowerCase() ? rn : n; }); saveWish(); WS_SHOP = rn; renderWish(); return; }
      if (a === "wfladd") { if (!wishFlow().stops.some(function (n) { return n.toLowerCase() === k.toLowerCase(); })) wishFlow().stops.push(k); saveWish(); renderWish(); toast(k + " added as stop " + wishFlow().stops.length); return; }
      if (a === "wflclear") { wishFlow().stops = []; saveWish(); renderWish(); return; }
      if (a === "wflskip") { wishFlow().stops.splice(+k, 1); saveWish(); closeWishSheet(); renderWish(); return; }
      if (a === "wflmv") { var pp = k.split("|"), fi2 = +pp[0], dd = +pp[1], sa = wishFlow().stops, ti = fi2 + dd; if (ti < 0 || ti >= sa.length) return; var tmp = sa[fi2]; sa[fi2] = sa[ti]; sa[ti] = tmp; saveWish(); renderWish(); return; }
      if (a === "wmkplace") { closeWishSheet(); openPlaceEd(null); var pn = $("plName"); if (pn) pn.value = k; return; }
      if (a === "bopen") { openBuildSheet(k); return; }
      if (a === "bclose") { closeBuildSheet(); return; }
      if (a === "bhold") {
        var rkH = isTarget(k) ? targetOrder.indexOf(k) : -1;
        patch(k, { active: false, holdUntil: Date.now() + 864e5, holdStar: isTarget(k), holdRank: rkH });
        removeTarget(k); if (BS_ID === k) closeBuildSheet(); renderAll();
        var nx2 = rankedApps()[0];
        toast("On hold \u2014 back in 24 hours" + (rkH >= 0 ? " at #" + (rkH + 1) : "") + "." + (nx2 ? " " + labelFor(nx2).name + " is Must now." : ""));
        return;
      }
      if (a === "day") { hSel = k; renderCalScreen(); return; }
      if (a === "odjump") { hSel = k; hAnchor = new Date(k + "T00:00:00"); renderCalScreen(); return; }
      if (a === "ttoggle") { patch(k, { targetDone: !targetDone(k) }); renderPulse(); renderFive(); renderTodayScreen(); return; }
      if (a === "stoggle") { patch(k, { done: !(entries[k] && entries[k].done) }); renderTodayScreen(); renderCalScreen(); return; }
      if (a === "sub2") {
        completeChecklistTask(k, el.getAttribute("data-hsid"), el);
        return;
      }
      if (a === "tray") { trayOpen = !trayOpen; renderTodayScreen(); return; }
      if (a === "sdel") { delete entries[k]; save(); cloudDeleteEntry(k); renderTodayScreen(); renderCalScreen(); toast("Removed from that day."); return; }
      if (a === "spick") {
        var sk = "sched:" + hSel + ":" + k;
        if (entries[sk]) { toast("Already scheduled that day."); return; }
        patch(sk, { done: false });
        renderSchedSheet(); renderCalScreen(); renderTodayScreen();
        toast("Scheduled for " + hFmt(hSel) + ".");
        return;
      }
      if (a === "rtoggle") { toggleRoutine(k); return; }
      if (a === "rtoggle2") { toggleRoutine(k); return; }
      if (a === "plitem") {
        var pk = "place:" + k, pst = getEntry(pk), dnm = Object.assign({}, pst.done || {});
        var pid = el.getAttribute("data-hsid");
        if (dnm[pid]) delete dnm[pid]; else dnm[pid] = true;
        patch(pk, { done: dnm });
        renderPlaces(); renderTodayScreen(); return;
      }
      if (a === "plplan") {
        var pk2 = "place:" + k, pst2 = getEntry(pk2), tt = hTodayIso();
        patch(pk2, { plan: pst2.plan === tt ? null : tt });
        renderPlaces(); renderTodayScreen(); return;
      }
      if (a === "plreset") { patch("place:" + k, { done: {} }); renderPlaces(); renderTodayScreen(); return; }
      if (a === "plyes") { patch("place:" + k, { plan: hTodayIso(), askedDate: hTodayIso() }); renderPlaces(); renderTodayScreen(); return; }
      if (a === "plno") { patch("place:" + k, { askedDate: hTodayIso() }); renderTodayScreen(); return; }
      if (a === "pledit") { openPlaceEd(k); return; }
      if (a === "redit") { openRoutineEd(k); return; }
    });

    /* live weather + train cards */
    renderFeeds();
    setInterval(function () { if (document.visibilityState === "visible") renderFeeds(); }, 120000);
  }

  /* ============================================================
     INIT
     ============================================================ */
  function init() {
    wireTaskDiagram();
    wireAllKanban();
    wireReminderStatuses();
    document.addEventListener("click", function (event) {
      var button = event.target.closest("[data-archive-id]");
      if (button && !button.disabled && previewSync && previewSync.archive) {
        var key=button.dataset.archiveItem;
        if(previewSync.advancedEnabled) {
          var base=previewBaseFor(key,button);
          if(base!==null)previewSync.archive(key,button.dataset.archiveId,button.dataset.archiveValue==="true",base);
        } else previewSync.archive(key,button.dataset.archiveId,button.dataset.archiveValue === "true");
      }
    });
    $("urgentDeadlines").addEventListener("click", function (e) {
      var button = e.target.closest("[data-due-settings],[data-due-reminder]");
      if (!button) return;
      var address = JSON.parse(button.dataset.dueSettings || button.dataset.dueReminder);
      if (button.hasAttribute("data-due-settings")) openTaskSheet(address[0],address[1]);
      else openSubReminder(address[0],address[1]);
    });
    ["weekRefGoal","weekRefTask","weekRefSource"].forEach(function(id){$(id).addEventListener("change",renderWeekRefs);});
    $("weekRefProject").addEventListener("change",function(){$("weekRefTask").value="";renderWeekRefs();});
    $("weekRefAdd").addEventListener("click",function(){
      if (!weekRefAdd($("weekRefGoal").value,$("weekRefProject").value,$("weekRefTask").value)) toast("This reference is already linked or unavailable.");
    });
    $("weekRefCarry").addEventListener("click",function(){var n=weekRefCarry($("weekRefSource").value);toast(n?n+" unfinished reference"+(n===1?"":"s")+" carried forward.":"No unfinished references to carry.");});
    $("weekRefList").addEventListener("click",function(e){var b=e.target.closest("[data-week-ref-remove]");if(b)weekRefRemove(b.getAttribute("data-week-ref-remove"));});
    $("saveWeekProgress").addEventListener("click", saveWeeklyReview);
    $("weekHistoryChoice").addEventListener("change", function () { renderWeekHistory(); });
    $("weekHistoryVersion").addEventListener("change", function () { renderWeekHistory(); });
    $("weekDraftChoice").addEventListener("change", function () {
      var week = canonicalWeek(selectedWeek());
      if (weekEditorAvailable()) { weekRememberDraft(week,this.value); renderWeekDraft(); }
    });
    if (window.WFStartup) window.WFStartup.step("Preparing the Sphere");
    setTimeout(releaseHolds, 3000); setInterval(releaseHolds, 30000);   // 24h holds
    wireDisclosure("appsBacklogHead", "appsBacklogWrap");
    wireDisclosure("studyBacklogHead", "studyBacklogWrap");
    wireDisclosure("officeBacklogHead", "officeBacklogWrap");
    var _ag = $("spAgenda"); if (_ag) _ag.addEventListener("click", function (e) {
      if (e.target.closest("[data-act]")) return;   // done-checkbox keeps its own behavior
      var row = e.target.closest(".ag-item"); if (!row) return;
      var key = row.getAttribute("data-key"), sid = row.getAttribute("data-sid");
      spReveal[key] = true; detailOpen[key] = false;
      openLifeSheet(key);
      var bb = $("lsBody"), li = bb ? bb.querySelector('li[data-sid="' + sid + '"]') : null;
      if (!li) return;
      var r = li.getBoundingClientRect(), br = bb.getBoundingClientRect();
      bb.scrollTop += r.top - br.top - 60;
      li.classList.add("sp-hilite");
      setTimeout(function () { li.classList.remove("sp-hilite"); }, 1600);
    });
    var _tf = $("tagFilter");
    if (_tf) {
      /* filter buttons are generated from SUB_TAGS, so new tags show up here automatically */
      _tf.innerHTML = '<button type="button" data-tf="">All</button>' + TAG_KEYS.map(function (k) { return '<button type="button" data-tf="' + k + '">' + esc(SUB_TAGS[k]) + '</button>'; }).join("");
      applyTagFilter();
    }
    if (_tf) _tf.addEventListener("click", function (e) {
      var b = e.target.closest("[data-tf]"); if (!b) return;
      TAG_FILTER = b.getAttribute("data-tf") || "";
      try { localStorage.setItem("wf-tagfilter", TAG_FILTER); } catch (e2) {}
      applyTagFilter();
    });
    wireChats();
    $("btnPrint").onclick = function () { window.print(); };
    $("addAppBtn").onclick = function () { openAdd("app"); };
    $("addStudyBtn").onclick = function () { openAdd("study"); };
    var aob = $("addOfficeBtn"); if (aob) aob.onclick = function () { openAdd("office"); };
    var asb = $("addSpecialBtn"); if (asb) asb.onclick = function () { openAdd("app"); $("addTitle").textContent = "Add special list"; $("addGroup").value = "Special"; };
    var smb = $("specialModeBtn");
    function applySpecialMode(on) { document.body.classList.toggle("special-mode", !!on); if (smb) smb.textContent = on ? "Exit focus" : "Focus"; if (on) { var ss = $("specialSec"); if (ss) ss.classList.remove("collapsed"); } renderSpecial(); }
    if (smb) {
      smb.onclick = function () {
        var on = !document.body.classList.contains("special-mode");
        try { localStorage.setItem("wf2_special_mode", on ? "1" : ""); } catch (e) {}
        applySpecialMode(on);
      };
      try { if (localStorage.getItem("wf2_special_mode") === "1") applySpecialMode(true); } catch (e) {}
    }
    wireSpecialDrag();
    wireSubDrag();
    wireTimeline();
    wireViewToggle();
    var shb = $("specialHideBtn");
    if (shb) {
      shb.onclick = function () {
        var ss = $("specialSec"), c = !ss.classList.contains("collapsed");
        try { localStorage.setItem("wf2_special_collapsed", c ? "1" : ""); } catch (e) {}
        ss.classList.toggle("collapsed", c);
      };
      try { if (localStorage.getItem("wf2_special_collapsed") === "1") $("specialSec").classList.add("collapsed"); } catch (e) {}
    }
    $("addSave").onclick = commitAdd;
    $("addClose").onclick = closeAdd;
    $("addModal").addEventListener("click", function (e) { if (e.target === this) closeAdd(); });
    $("pickClose").onclick = closePicker;
    $("pickModal").addEventListener("click", function (e) { if (e.target === this) closePicker(); });
    wireCloud();
    wireBoards();
    updateBoardUI();
    wireDragDrop();

    refreshGroupLists();
    ENTER = true;
    renderAll();           // renders empty until your Supabase data arrives
    if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) {} }
    wireHome();            // Today / Calendar / Routines tabs + mode toggle (build 16)
    if (window.__WF_SEED) { // preview/demo hook \u2014 never defined in the deployed app
      try {
        var SD = window.__WF_SEED;
        state.apps = SD.apps || []; state.study = SD.study || []; state.office = SD.office || [];
        rebuildIndex(); entries = SD.entries || {}; targetOrder = SD.targets || []; meta = SD.meta || {};
        if (SD.fg) { FG.groups = SD.fg.groups || []; FG.map = fgNormMap(SD.fg.map); FG_READY = true; }
        ENTER = true; refreshGroupLists(); renderAll();
        if (SD.previewSync) {
          previewSync = SD.previewSync;
          // Test-only host wires the same handler used by akStart. No
          // production hub or sender is started by the seeded preview.
          if (previewSync.roadmapWriter && typeof SD.mountRoadmap==="function")
            SD.mountRoadmap({"task.done":function(r){return rmApply(r,"done");},
              "task.skipped":function(r){return rmApply(r,"lat");}});
          if(lifecyclePreview()){
            cloud.board=previewSync.board;updateBoardUI();
            previewSync.mountLifecycle(function(board,saved){
              state={apps:[],study:[],office:[]};entries={};targetOrder=[];meta={};
              if(saved && saved.created && !saved.closed)Object.keys(saved.projects).forEach(function(id){
                var entry=saved.entries[id];if(entry.removed)return;
                arrFor(kindOf(id)).push(deep(saved.projects[id]));entries[id]=deep(entry.payload);
              });
              rebuildIndex();if(BS_ID&&!itemById(BS_ID))closeBuildSheet();
              refreshGroupLists();renderAll();
            },{open:openBuildSheet,add:openAdd,createBoard:createBoard,closeBoard:deleteBoard});
          }else previewSync.mount(function (key, payload) {
            if (!itemById(key)) return;
            entries[key] = payload;
            renderAll(); refreshBuildSheet();
            if (SP_OPEN === key) paintLifeSheet();
          }, openBuildSheet);
        }
      } catch (e) {}
    } else {
      if (window.WFStartup) window.WFStartup.step("Starting saved sign-in");
      startCloud();        // connects with the baked-in config, then loads your week once signed in
    }
    if (window.WFStartup) window.WFStartup.appReady();
  }

  // Deferred scripts run while readyState is interactive. Wait for the later
  // Sphere/logo modules before the first render, just as the parser-blocking
  // scripts did before startup recovery was added.
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", init, { once: true }); else init();
})();

