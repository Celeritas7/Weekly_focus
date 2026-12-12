/* Weekly Focus — v98.6 Code tab (v210: folder delete asks keep/delete files, with Undo; v211: select several files and delete them). Read-only code library with folders.
   Drop files or whole folders (names kept), paste as a fallback. Colours for files up to 3,000 lines.
   Storage: IndexedDB on this device first, then the cloud — one row per file/folder in weekly_focus_entries,
   board_id "wf-code", item_key "code:<id>" (files, same as v98.5) or "fold:<id>" (folders).
   Same name + same folder → Replace (old copy kept in device History) / Keep both / Skip. Deletes are tombstones. */
(function () {
  "use strict";
  var BOARD = "wf-code", DB = "wf-code", STORE = "snips", OWNED_STORE = "owned-snips";
  var CLOUD_MAX = 8 * 1024 * 1024, HL_LINES = 3000, HL_BYTES = 400 * 1024, CHUNK = 1500, CLOUD_VERS = 5, MAX_FILE = 20 * 1024 * 1024;
  var LANGS = ["Text", "JavaScript", "TypeScript", "Python", "SQL", "HTML", "CSS", "JSON", "Shell", "Java", "C#"];
  var EXT = { JavaScript: "js", TypeScript: "ts", Python: "py", SQL: "sql", HTML: "html", CSS: "css", JSON: "json", Shell: "sh", Java: "java", "C#": "cs", Text: "txt" };
  var SKIP_DIRS = { ".git": 1, "node_modules": 1, ".next": 1, "__pycache__": 1 };
  var items = {}, db = null, pulling = false, syncErr = "", NC = {};
  var sel = { folder: "", file: "" }, q = "", openF = {}, ver = -1, findQ = "", hits = [], hitI = -1, src = [], pend = [], rendered = 0, renderTok = 0;
  var showFind = false, showHist = false, showMore = false, qT = null;
  var selMode = false, picked = new Set();   // v211: select several files and delete them together
  // Legacy snips have no trustworthy owner. Keep them untouched; new records
  // use [owner, id]. In-memory drafts also stay with their original owner.
  var owners = new Map(), currentScope = null, ownerReady = false, ownerEpoch = 0;
  var authClient = null, authSubscription = null, authRevision = 0, ownerAbort = null;
  var explicitlySignedOut = false;
  var storageReady = Promise.resolve(), legacyCount = 0, cancelDuplicate = null;
  var pickerTasks = {}, activeUpload = null;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  // Independent device revisions; a clock is not a concurrency token.
  function codeRevision() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),function(b){return b.toString(16).padStart(2,"0");}).join("");
  }
  function validRevision(v) { return typeof v === "string" && /^[a-f0-9]{32}$/.test(v); }
  function jsonCopy(v) { return JSON.parse(JSON.stringify(v)); }
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().filter(function(k){return v[k] !== undefined;}).map(function(k){
      return JSON.stringify(k) + ":" + canonical(v[k]);
    }).join(",") + "}";
    return JSON.stringify(v);
  }
  function sameJSON(a,b) { return canonical(a) === canonical(b); }
  function sameStamp(a,b) {
    return typeof a === "string" && typeof b === "string" && Number.isFinite(Date.parse(a)) && Date.parse(a) === Date.parse(b);
  }
  async function legacyHash(v) {
    if (!crypto.subtle) return null; // no weak fingerprint fallback
    var digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical(v)));
    return Array.from(new Uint8Array(digest),function(b){return b.toString(16).padStart(2,"0");}).join("");
  }
  async function confirmedBase(row,observed) {
    if (!row || !row.payload || typeof row.payload !== "object" || !Number.isFinite(Date.parse(row.updated_at))) return null;
    var token = validRevision(row.payload.codeRevision) ? row.payload.codeRevision : null;
    return {stamp:row.updated_at,token:token,hash:row.payload.codeRevision == null ? await legacyHash(row.payload) : null,observed:!!observed};
  }
  async function cachedBase(record) {
    if (!record.synced) return null;
    if (record.syncBase) return record.syncBase;
    var stamp = record.remoteStamp || (Number.isFinite(record.u) ? new Date(record.u).toISOString() : null);
    return confirmedBase({payload:payload(record),updated_at:stamp},true);
  }
  async function matchesBase(base,row) {
    if (!base || !row || !row.payload || !sameStamp(base.stamp,row.updated_at)) return false;
    if (base.token) return row.payload.codeRevision === base.token;
    return row.payload.codeRevision == null && !!base.hash && base.hash === await legacyHash(row.payload);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lines(s) { if (!s) return 1; var n = 1, i = -1; while ((i = s.indexOf("\n", i + 1)) >= 0) n++; return n; }
  function nLines(r) { var c = NC[r.id]; if (!c || c.u !== r.u) c = NC[r.id] = { u: r.u, n: lines(r.code) }; return c.n; }
  function bytes(s) { return new Blob([s || ""]).size; }
  function size(s) { var b = bytes(s); return b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(1) + " KB" : (b / 1048576).toFixed(2) + " MB"; }
  var MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
  function when(ms) { var d = new Date(ms); return d.getDate() + " " + MON[d.getMonth()] + " " + d.toTimeString().slice(0, 5); }
  function mobile() { return window.innerWidth <= 760; }
  function wrapOn() { var w = lsGet("wfc_wrap"); return w == null ? mobile() : w === "1"; }
  function sb() { return window.__wfSb || null; }
  function ownerSession(session) {
    if (session && session.user && session.user.id)
      return window.__wfRevisionMode===true&&session.user.is_anonymous===true?null:session;
    // Match the app's existing offline-session policy. An expired token can
    // yield null while the SDK retains the saved session after a failed refresh.
    // This only opens that owner's local store; connection() still gates sync.
    if (explicitlySignedOut || navigator.onLine !== false) return null;
    try {
      var saved = JSON.parse(lsGet("wf2_sb_auth") || "null");
      return saved && saved.user && saved.user.id && saved.refresh_token &&
        !(window.__wfRevisionMode===true&&saved.user.is_anonymous===true) ? saved : null;
    } catch (e) { return null; }
  }
  function captureScope() { return currentScope && ownerReady && authClient && sb() === authClient ? { state: currentScope, epoch: ownerEpoch, client: authClient, signal: ownerAbort && ownerAbort.signal } : null; }
  function isCurrent(ctx) { return !!ctx && currentScope === ctx.state && ownerReady && ownerEpoch === ctx.epoch && authClient === ctx.client && sb() === ctx.client; }
  function stateVisible(state) { return ownerReady && currentScope === state; }
  async function connection(ctx) {
    if (!isCurrent(ctx) || !ctx.client) return null;
    var revision = authRevision;
    var result = await ctx.client.auth.getSession();
    if (!isCurrent(ctx)) return null;
    if (revision !== authRevision) { var changed = new Error("Sign-in refreshed; retry with the current session."); changed.staleAuth = true; throw changed; }
    var session = result && result.data && result.data.session;
    if (!session || !session.user || session.user.id !== ctx.state.owner) {
      activateOwner(ownerSession(session)); return null;
    }
    if (!session.access_token) return null;
    if(window.__wfRevisionMode===true){
      if(session.user.is_anonymous===true||!window.__wfAncillary)throw Error("Code scope verification unavailable; device files retained");
      var transport=await window.__wfAncillary.openCode(ctx.state.owner,session.access_token,ctx.signal);
      if(!isCurrent(ctx)||revision!==authRevision||!transport){
        var changed=new Error("Code scope changed; retry with the current session.");changed.staleAuth=true;throw changed;
      }
      return {scope:ctx,token:session.access_token,transport:transport};
    }
    return { scope: ctx, token: session.access_token };
  }
  function authorized(query, request) {
    if (!request || !isCurrent(request.scope)) throw new Error("Account changed; work remains with its owner.");
    // Supabase may otherwise obtain the *next* session while dispatching a
    // thenable. Pin this request's credential as well as its row/filter owner.
    query = query.setHeader("Authorization", "Bearer " + request.token);
    return query.abortSignal && request.scope.signal ? query.abortSignal(request.scope.signal) : query;
  }
  function langOf(name, code) { var l = window.WFCodeHL.langFromName(name); return l === "Text" && code ? guess(code) : l; }
  function guess(s) {
    var h = s.slice(0, 3000);
    if (/^\s*[{\[]/.test(h) && /"\s*:/.test(h)) return "JSON";
    if (/<\/?(html|div|body|head|script|section)\b/i.test(h)) return "HTML";
    if (/\b(select|insert|update|create table|alter table)\b[\s\S]*\b(from|into|set|\()/i.test(h)) return "SQL";
    if (/^\s*(def |import |from \S+ import|class \w+\(?.*\)?:)/m.test(h)) return "Python";
    if (/:\s*(string|number|boolean)\b|interface \w+/.test(h)) return "TypeScript";
    if (/\b(function|const|let|var|=>)\b/.test(h)) return "JavaScript";
    if (/^#!\/bin\/(ba)?sh|^\s*(echo|cd|export|sudo) /m.test(h)) return "Shell";
    if (/[.#]?[\w-]+\s*\{[^}]*:[^}]*;/.test(h)) return "CSS";
    return "Text";
  }

  /* ---------- model ---------- */
  function norm(r) {
    if (!r.kind) r.kind = "file";
    if (r.kind === "file") { if (r.name == null) r.name = r.title || "Untitled"; r.folder = r.folder || ""; r.code = r.code || ""; r.lang = r.lang || langOf(r.name, r.code); r.vers = Array.isArray(r.vers) ? r.vers : []; }
    else { r.parent = r.parent || ""; r.name = r.name || "Folder"; }
    delete r.title; return r;
  }
  function all(kind, state) { var records = state ? state.items : items; return Object.keys(records).map(function (k) { return records[k]; }).filter(function (r) { return !r.del && r.kind === kind; }); }
  function folderOk(fid, state) { var records = state ? state.items : items; return !fid || (records[fid] && !records[fid].del && records[fid].kind === "folder"); }
  function byName(a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }); }
  function kids(pid, state) { return all("folder", state).filter(function (f) { return (folderOk(f.parent, state) ? f.parent : "") === pid; }).sort(byName); }
  function filesIn(fid, state) { return all("file", state).filter(function (f) { return (folderOk(f.folder, state) ? f.folder : "") === fid; }).sort(byName); }
  function path(fid, state) { var records = state ? state.items : items, p = [], g = 0; while (fid && records[fid] && g++ < 50) { p.unshift(records[fid].name); fid = folderOk(records[fid].parent, state) ? records[fid].parent : ""; } return p; }
  function pathLabel(fid, state) { var p = path(fid, state); return p.length ? p.join(" / ") : "All code"; }
  function countIn(fid) { var n = filesIn(fid).length; kids(fid).forEach(function (f) { n += countIn(f.id); }); return n; }
  function descFolders(fid) { var out = []; kids(fid).forEach(function (f) { out.push(f.id); out = out.concat(descFolders(f.id)); }); return out; }
  function uniqueName(name, fid, except, state) {
    var taken = {}; filesIn(fid, state).forEach(function (f) { if (f.id !== except) taken[f.name.toLowerCase()] = 1; });
    if (!taken[name.toLowerCase()]) return name;
    var m = /^(.*?)(\.[^.]*)?$/.exec(name), base = m[1], ext = m[2] || "";
    for (var i = 2; ; i++) { var n = base + " (" + i + ")" + ext; if (!taken[n.toLowerCase()]) return n; }
  }
  function cur() { var r = items[sel.file]; return r && !r.del && r.kind === "file" ? r : null; }
  function viewCode(r) { return ver >= 0 && r.vers[ver] ? r.vers[ver].code : r.code; }
  function viewLang(r) { return ver >= 0 && r.vers[ver] ? (r.vers[ver].lang || r.lang) : r.lang; }
  function ownerKey(key, owner) { return key + ":" + encodeURIComponent(owner); }
  function saveSel() { if (!currentScope || !ownerReady) return; lsSet(ownerKey("wfc_sel", currentScope.owner), JSON.stringify(sel)); lsSet(ownerKey("wfc_openf", currentScope.owner), JSON.stringify(openF)); }

  /* ---------- device storage ---------- */
  function openDb() { return new Promise(function (res, rej) {
    var r = indexedDB.open(DB, 2);
    r.onupgradeneeded = function () {
      var d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: "id" });
      if (!d.objectStoreNames.contains(OWNED_STORE)) d.createObjectStore(OWNED_STORE, { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
    };
    r.onblocked = function () { syncErr = "Close other Weekly Focus tabs to open saved Code files. Your files are kept."; paintOwner(); };
    r.onsuccess = function () {
      r.result.onversionchange = function () { r.result.close(); db = null; syncErr = "Reload to reopen Code storage. Your files are kept."; paintOwner(); };
      res(r.result);
    };
    r.onerror = function () { rej(r.error); };
  }); }
  function tx(mode, fn, store) { return new Promise(function (res, rej) {
    if (!db) { rej(new Error("Device storage unavailable")); return; }
    var name = store || OWNED_STORE, t = db.transaction(name, mode), out = fn(t.objectStore(name));
    t.oncomplete = function () { res(out && out.result); }; t.onabort = t.onerror = function () { rej(t.error); };
  }); }
  var put = function (r) {
    if (!r.owner) return Promise.reject(new Error("Code file owner is required"));
    return tx("readwrite", function (st) { st.put(r); });
  };
  function getAll(owner) { return tx("readonly", function (st) { return st.index("owner").getAll(owner); }); }
  var queue = new Set(), deviceState = new Map(), activeId = "", wakeTimer, retryAt = 0, failures = 0, retryId = "";
  function save(r, state) {
    state = state || (ownerReady && currentScope);
    if (!state || (r.owner && r.owner !== state.owner)) return false;
    r.owner = state.owner;
    r.u = Math.max(Date.now(), (r.u || 0) + 1);
    r.synced = false;
    // Later offline edits change the intent, never the observed base.
    if (!Object.prototype.hasOwnProperty.call(r,"syncBase")) r.syncBase = null;
    r.codeRevision = codeRevision();
    if (r.kind === "file") r.historyProjection = 1;
    delete r.cloudErr;
    state.items[r.id] = r;
    var revision = r.codeRevision;
    state.deviceState.set(r.id, "Saving on device");
    put(r).then(function () {
      if (state.items[r.id] !== r || r.codeRevision !== revision) return;
      state.deviceState.delete(r.id);
      enqueue(r.id, state);
      if (stateVisible(state)) paintFoot();
    }, function () {
      if (state.items[r.id] !== r || r.codeRevision !== revision) return;
      state.deviceState.set(r.id, "Device save failed");
      enqueue(r.id, state);
      if (stateVisible(state)) paintFoot();
    });
    return true;
  }
  function enqueue(id, state) {
    state = state || currentScope;
    var r = state && state.items[id];
    if (r && r.owner === state.owner && !r.synced && !r.cloudErr) state.queue.add(id);
    if (stateVisible(state)) scheduleUpload();
  }
  function scheduleUpload() {
    if (!ownerReady || !currentScope || activeUpload || wakeTimer || !queue.size || navigator.onLine === false) return;
    wakeTimer = setTimeout(drainUpload, Math.max(300, retryAt - Date.now()));
  }
  function keyFor(r) { return (r.kind === "folder" ? "fold:" : "code:") + r.id; }
  function currentEdit(state,r,revision) { return state.items[r.id] === r && r.codeRevision === revision; }
  function codeAddress(owner,key) { return {user_id:owner,board_id:BOARD,item_key:key}; }
  function addressed(query,owner,key) { return query.eq("user_id",owner).eq("board_id",BOARD).eq("item_key",key); }
  async function readCodeRow(ctx,request,key) {
    var res = request.transport ? await request.transport.read(key) :
      await authorized(addressed(ctx.client.from("weekly_focus_entries").select("payload,updated_at"),ctx.state.owner,key).maybeSingle(),request);
    if (!isCurrent(ctx)) throw new Error("Account changed");
    if (res.error) throw res.error;
    if (res.data && (!res.data.payload || typeof res.data.payload !== "object" || Array.isArray(res.data.payload))) throw new Error("Invalid remote Code row");
    return res.data || null;
  }
  function isConfirmed(row,sent) {
    return !!(row && row.payload && row.payload.codeRevision === sent.codeRevision && sameJSON(row.payload,sent));
  }
  async function writeCodeRow(ctx,request,snapshot) {
    var key = keyFor(snapshot), sent = payload(snapshot), remote = await readCodeRow(ctx,request,key);
    if (isConfirmed(remote,sent)) return {row:remote};
    // A pre-C7 queued upload may have committed. Only exact content is evidence.
    if (remote && !snapshot.syncBase && remote.payload.codeRevision == null) {
      var legacy = Object.assign({},sent); delete legacy.codeRevision;
      if (sameJSON(remote.payload,legacy)) return {row:remote};
    }
    var values = {payload:sent,updated_at:new Date(snapshot.u).toISOString()}, query, res;
    if (!remote) {
      if (snapshot.syncBase && snapshot.syncBase.observed) return {conflict:true,row:null};
      if(request.transport)res=await request.transport.insert(key,values);
      else query = ctx.client.from("weekly_focus_entries").upsert(Object.assign(codeAddress(ctx.state.owner,key),values),
        {onConflict:"user_id,board_id,item_key",ignoreDuplicates:true});
    } else {
      if (!(await matchesBase(snapshot.syncBase,remote))) return {conflict:true,row:remote};
      if (!isCurrent(ctx)) throw new Error("Account changed");
      var raw=null, legacyU=null;
      if(!snapshot.syncBase.token){
        raw=JSON.stringify(remote.payload);
        if(bytes(raw)>2048){
          // v210: a large legacy row is too big to send as an exact-payload filter, and treating it as a
          // conflict meant it could never be edited or deleted (deletes came back in All code). Its hash was
          // just matched above; guard the write on its timestamp, its missing revision and the legacy
          // writer's own change stamp (u), which every legacy save advances.
          if(!Number.isSafeInteger(remote.payload.u))return {conflict:true,row:remote};
          legacyU=String(remote.payload.u); raw=null;
        }
      }
      if(request.transport)res=await request.transport.replace(key,values,{stamp:remote.updated_at,
        revision:snapshot.syncBase.token||null,legacyPayload:raw,legacyU:legacyU});
      else{
        query = addressed(ctx.client.from("weekly_focus_entries").update(values),ctx.state.owner,key).eq("updated_at",remote.updated_at);
        if (snapshot.syncBase.token) query = query.eq("payload->>codeRevision",snapshot.syncBase.token);
        else if (legacyU !== null) query = query.is("payload->>codeRevision",null).eq("payload->>u",legacyU);
        else query = query.is("payload->>codeRevision",null).eq("payload",raw);
      }
    }
    if(!request.transport)res=await authorized(query.select("payload,updated_at").maybeSingle(),request);
    if (!isCurrent(ctx)) throw new Error("Account changed");
    if (res.error) throw res.error;
    if (isConfirmed(res.data,sent)) return {row:res.data};
    remote = await readCodeRow(ctx,request,key);
    if (isConfirmed(remote,sent)) return {row:remote};
    if ((!remote && !snapshot.syncBase) || (remote && await matchesBase(snapshot.syncBase,remote))) throw new Error("Code write not confirmed");
    return {conflict:true,row:remote};
  }
  // R1E: the wire payload is only a projection of the device's history.
  // Keep distinct full snapshots, including unknown version extensions.
  function historyUnion(groups) {
    var versions=[], seen=new Set();
    groups.forEach(function (group) {
      (Array.isArray(group) ? group : []).forEach(function (v) {
        var key=canonical(v);
        if (!seen.has(key)) { seen.add(key); versions.push(jsonCopy(v)); }
      });
    });
    return versions;
  }
  function retainHistory(record,local) {
    if (!local || local.owner!==record.owner || local.id!==record.id ||
        local.kind!=="file" || record.kind!=="file") return record;
    var previous=[];
    // Metadata-only changes don't manufacture a version of identical text.
    // A remote deletion hides the file, without erasing device history.
    if (!local.del && (record.del || local.code!==record.code || local.lang!==record.lang)) {
      var old={code:local.code,u:local.u,lang:local.lang};
      if (!(record.vers || []).some(function(v){
        return v && v.code===old.code && v.u===old.u && (v.lang || local.lang)===old.lang;
      })) previous.push(old);
    }
    record.vers=historyUnion([record.vers,previous,local.vers]);
    return record;
  }
  function rememberCurrent(r) {
    r.vers=historyUnion([[{code:r.code,u:r.u,lang:r.lang}],r.vers]);
  }
  async function remoteRecord(row,id,owner,kind,local) {
    var record = norm(Object.assign({},row.payload,{id:id,owner:owner,kind:kind,synced:true,remoteStamp:row.updated_at}));
    record.syncBase = await confirmedBase(row,true);
    delete record.cloudErr;
    // Fingerprint the exact remote row before enriching local history.
    return retainHistory(record,local);
  }
  function conflictName(s) {
    var suffix = " (" + (s.del ? "delete conflict " : "conflict ") + s.codeRevision.slice(0,12) + ")";
    if (s.kind === "folder") return s.name + suffix;
    var m = /^(.*?)(\.[^.]*)?$/.exec(s.name);
    return m[1] + suffix + (m[2] || "");
  }
  function conflictCopy(s) {
    var copy = jsonCopy(s);
    copy.id = "conflict-" + s.codeRevision; copy.name = conflictName(s);
    copy.codeConflict = {originId:s.id,originName:s.name,editRevision:s.codeRevision,action:s.del ? "delete" : "edit"};
    copy.del = false; copy.synced = false; copy.syncBase = null; delete copy.remoteStamp; delete copy.cloudErr;
    return copy;
  }
  // One device transaction preserves the draft before replacing the original.
  function putConflict(snapshot,copy,original) {
    var saved = null;
    return tx("readwrite",function(st){
      var get = st.get([snapshot.owner,snapshot.id]);
      get.onsuccess = function(){
        var old = get.result;
        if (!old || old.synced || old.codeRevision !== snapshot.codeRevision || old.u !== snapshot.u) return;
        var prior = st.get([copy.owner,copy.id]);
        prior.onsuccess = function(){
          if (prior.result && (!prior.result.codeConflict ||
            prior.result.codeConflict.editRevision !== snapshot.codeRevision ||
            prior.result.codeConflict.originId !== snapshot.id)) { st.transaction.abort(); return; }
          if (!prior.result) st.put(copy);
          st.put(original); saved = prior.result || copy;
        };
      };
    }).then(function(){return saved;});
  }
  async function preserveConflict(ctx,r,snapshot,row) {
    var state = ctx.state, revision = snapshot.codeRevision;
    if (!isCurrent(ctx) || !currentEdit(state,r,revision)) { enqueue(r.id,state); return; }
    var copy = conflictCopy(snapshot);
    var original = row ? await remoteRecord(row,snapshot.id,state.owner,snapshot.kind) :
      norm(Object.assign({},snapshot,{del:true,synced:true,syncBase:null,remoteStamp:null,code:"",vers:[]}));
    if (!isCurrent(ctx) || !currentEdit(state,r,revision)) { enqueue(r.id,state); return; }
    if (state.items[copy.id] && (!state.items[copy.id].codeConflict ||
      state.items[copy.id].codeConflict.editRevision !== revision)) throw new Error("Conflict copy identity collision");
    state.deviceState.set(r.id,"Preserving conflict on device");
    var keptCopy = await putConflict(snapshot,copy,original);
    if (!keptCopy) throw new Error("Conflict draft changed before device commit");
    // The originating account owns both rows, including across account switch.
    if (!state.items[copy.id]) state.items[copy.id] = keptCopy;
    enqueue(copy.id,state);
    if (currentEdit(state,r,revision)) {
      state.items[r.id] = original; state.queue.delete(r.id); state.deviceState.delete(r.id);
      if (stateVisible(state)) {
        delete NC[r.id]; delete NC[copy.id];
        if (sel.file === r.id && copy.kind === "file") open(copy.id);
        else { paintTree(); if (sel.file === r.id) { ver = -1; paintViewer(); } }
      }
    }
    if (stateVisible(state)) {
      paintOwner(); paintTree();
      toast(snapshot.del ? "Delete conflict: remote version kept; your local copy is preserved." :
        "Code conflict: both versions kept. Review the named conflict copy.");
    }
  }
  async function acknowledgeCode(ctx,r,snapshot,row) {
    var state = ctx.state, base = await confirmedBase(row,true);
    if (!isCurrent(ctx)) { enqueue(r.id,state); return; }
    if (!base) throw new Error("Code confirmation is missing its base");
    if (state.items[r.id] !== r) { enqueue(r.id,state); return; }
    var latest = r.codeRevision, same = latest === snapshot.codeRevision;
    // Advance a newer in-flight descendant only on a confirmed own commit.
    if (!same && !sameJSON(r.syncBase,snapshot.syncBase)) { enqueue(r.id,state); return; }
    r.syncBase = base; r.remoteStamp = row.updated_at;
    if (same) {
      r.synced = true;
      if (validRevision(row.payload.codeRevision)) r.codeRevision = row.payload.codeRevision;
      else delete r.codeRevision;
      if (r.del && r.kind === "file") { r.code = ""; r.vers = []; }
    }
    var savedRevision = r.codeRevision;
    try {
      await put(r);
      if (currentEdit(state,r,savedRevision)) {
        state.deviceState.delete(r.id);
        if (!r.synced) enqueue(r.id,state);
      }
    } catch(e) {
      if (currentEdit(state,r,savedRevision)) {
        state.deviceState.set(r.id,"Device save failed"); r.synced = false;
        if (!validRevision(r.codeRevision)) r.codeRevision = codeRevision();
        enqueue(r.id,state);
      }
    }
  }
  async function drainUpload() {
    wakeTimer = null;
    var ctx = captureScope();
    if (!isCurrent(ctx) || activeUpload || navigator.onLine === false) return;
    var id = queue.values().next().value; queue.delete(id);
    var state = ctx.state, r = state.items[id];
    if (!r || r.synced || deviceState.get(id) === "Saving on device") { scheduleUpload(); return; }
    activeId = id; activeUpload = ctx;
    try {
      if (r.owner !== state.owner) return;
      if (!r.del && r.kind === "file" && bytes(r.code) > CLOUD_MAX) { r.cloudErr = "Over 8 MB · device only"; return; }
      // Legacy pending identity must be saved before dispatch.
      var needsSave = !validRevision(r.codeRevision) || state.deviceState.has(id);
      if (!validRevision(r.codeRevision)) { r.codeRevision = codeRevision(); r.syncBase = null; }
      var revision = r.codeRevision;
      if (needsSave) {
        state.deviceState.set(id,"Saving on device");
        try { await put(r); }
        catch(e) {
          if (currentEdit(state,r,revision)) state.deviceState.set(id,"Device save failed");
          throw e;
        }
        if (!currentEdit(state,r,revision)) { enqueue(id,state); return; }
        state.deviceState.delete(id);
        if (!isCurrent(ctx)) { enqueue(id,state); return; }
      }
      var request = await connection(ctx);
      if (!request) { state.queue.add(id); if (isCurrent(ctx)) retryAt = Date.now() + 30000; return; }
      if (!currentEdit(state,r,revision)) { enqueue(id,state); return; }
      var snapshot = jsonCopy(r);
      if (bytes(JSON.stringify(payload(snapshot))) > CLOUD_MAX) { r.cloudErr = "Over 8 MB · device only"; return; }
      paintFoot();
      var result = await writeCodeRow(ctx,request,snapshot);
      if (!isCurrent(ctx)) { state.queue.add(id); return; }
      if (result.conflict) {
        if (currentEdit(state,r,revision)) await preserveConflict(ctx,r,snapshot,result.row);
        else enqueue(id,state);
      } else await acknowledgeCode(ctx,r,snapshot,result.row);
      if (isCurrent(ctx)) { failures = 0; retryAt = 0; retryId = ""; }
    } catch (e) {
      if (state.items[id] && !state.items[id].synced) state.queue.add(id);
      if (isCurrent(ctx)) {
        if (state.deviceState.get(id) === "Preserving conflict on device") state.deviceState.set(id,"Device save failed");
        retryId = id;
        retryAt = e.staleAuth ? 0 : Date.now() + Math.min(120000, 3000 * Math.pow(2, Math.min(failures++, 6)));
      }
    } finally {
      activeUpload = null; activeId = "";
      paintFoot(); paintTreeSoon(); scheduleUpload();
    }
  }

  /* ---------- account lifecycle ---------- */
  function paintOwner() {
    var label = $("wfcOwnerStatus");
    if (label) {
      var conflicts = ownerReady ? Object.values(items).filter(function(r){return r.codeConflict && !r.del;}).length : 0;
      label.textContent = syncErr || (ownerReady ? "Files for this account" + (conflicts ? " · " + conflicts + " preserved conflict " + (conflicts === 1 ? "copy" : "copies") : "") :
        currentScope ? "Opening this account's Code files…" : "Sign in to open your Code files.");
    }
    var add = $("wfcAdd"); if (add) add.disabled = !ownerReady;
    var recovery = $("wfcRecovery"); if (recovery) recovery.hidden = !legacyCount;
    var count = $("wfcLegacyCount"); if (count) count.textContent = legacyCount + " earlier saved items are kept separately on this device. Their owner is unknown, so they are not uploaded.";
    showRefresh();
  }
  function clearOwnerView() {
    if (cancelDuplicate) cancelDuplicate();
    clearTimeout(wakeTimer); wakeTimer = null; clearTimeout(qT); clearTimeout(treeT); clearTimeout(toastT);
    pulling = false; lastRefresh = 0; refreshMessage = ""; retryAt = 0; retryId = ""; failures = 0; activeId = "";
    sel = { folder: "", file: "" }; openF = {}; NC = {}; q = ""; ver = -1; src = []; pend = []; rendered = 0; renderTok++;
    showFind = showHist = showMore = false; selMode = false; picked.clear(); SHARES = {}; SHARES_ST = "unknown"; clearFind(); closePop();
    ["wfcAddMenu", "wfcUploads"].forEach(function (id) { var el = $(id); if (el && el.open) el.close(); });
    ["wfcUploadBody", "wfcModal", "wfcToast"].forEach(function (id) { var el = $(id); if (el) { el.innerHTML = ""; el.classList.remove("on"); el.onclick = el.onchange = null; } });
    var input = $("wfcQ"); if (input) input.value = "";
    var drop = $("wfcDrop"); if (drop) { drop.textContent = ""; drop.hidden = true; }
    var selection = window.getSelection && window.getSelection(); if (selection) selection.removeAllRanges();
  }
  function activateOwner(session) {
    var owner = session && session.user && session.user.id || "";
    if (currentScope && currentScope.owner === owner) {
      if (ownerReady) setTimeout(function () { scheduleUpload(); pull(); }, 0);
      return;
    }
    ownerEpoch++; if (ownerAbort) ownerAbort.abort(); ownerAbort = new AbortController(); ownerReady = false;
    if (owner && !owners.has(owner)) owners.set(owner, { owner: owner, items: Object.create(null), queue: new Set(), deviceState: new Map(), loaded: false });
    currentScope = owner ? owners.get(owner) : null;
    items = currentScope ? currentScope.items : Object.create(null);
    queue = currentScope ? currentScope.queue : new Set(); deviceState = currentScope ? currentScope.deviceState : new Map();
    clearOwnerView(); paintOwner(); paintTree(); paintViewer();
    if (!currentScope) return;
    var state = currentScope, epoch = ownerEpoch, client = authClient;
    // Do not await Supabase operations inside onAuthStateChange's callback.
    Promise.resolve().then(async function () {
      await storageReady;
      if (!state.loaded) {
        if (!state.loading) state.loading = getAll(state.owner).then(function (records) {
          return (async function(){
            for (var r of records || []) {
              if (r.owner !== state.owner) continue;
              var local = state.items[r.id];
              if (!local || (local.synced && (r.u || 0) > (local.u || 0))) {
                var record = norm(r);
                if (record.synced && !record.syncBase) record.syncBase = await cachedBase(record);
                state.items[r.id] = record;
              }
            }
          })();
        }).then(function(){ state.loaded = true; }).catch(function () { state.loadError = true; }).finally(function () { state.loading = null; });
        await state.loading;
      }
      if (currentScope !== state || ownerEpoch !== epoch || authClient !== client || sb() !== client) return;
      if (!state.loaded) { syncErr = "Could not open saved Code files. Reload to retry; your files are kept."; paintOwner(); return; }
      ownerReady = true;
      try { sel = Object.assign(sel, JSON.parse(lsGet(ownerKey("wfc_sel", owner)) || "{}")); openF = JSON.parse(lsGet(ownerKey("wfc_openf", owner)) || "{}") || {}; } catch (e) {}
      if (!folderOk(sel.folder)) sel.folder = "";
      var reopened = cur();
      // Phone: return to the containing folder, not a hidden file viewer.
      // Resolve only against the active owner's loaded records. Older saved
      // selections may have a file and an unrelated folder (including root).
      if (mobile()) {
        if (reopened) sel.folder = folderOk(reopened.folder) ? (reopened.folder || "") : "";
        sel.file = "";
      } else if (!reopened) sel.file = "";
      saveSel();
      Object.keys(items).forEach(function (id) { enqueue(id, state); });
      paintOwner(); paintTree(); paintViewer(); pull();
    });
  }
  function watchAuth() {
    var client = sb(); if (client === authClient) return;
    if (authSubscription) { authSubscription.unsubscribe(); authSubscription = null; }
    authClient = client; authRevision++; activateOwner(null);
    if (!client) return;
    var sub = client.auth.onAuthStateChange(function (event, session) {
      if (authClient !== client || sb() !== client) return;
      authRevision++;
      if (event === "SIGNED_OUT") { explicitlySignedOut = true; activateOwner(null); }
      else { if (session && session.user) explicitlySignedOut = false; activateOwner(ownerSession(session)); }
    });
    authSubscription = sub && sub.data && sub.data.subscription;
    var revision = authRevision;
    client.auth.getSession().then(function (r) {
      if (client === authClient && sb() === client && revision === authRevision) activateOwner(ownerSession(r && r.data && r.data.session));
    }).catch(function () { if (client === authClient && sb() === client && revision === authRevision) { activateOwner(ownerSession(null)); paintOwner(); } });
  }
  async function exportLegacy() {
    if (!legacyCount || !confirm("Download the earlier Code files on this device, including saved history and unsent changes? Use this recovery backup only for files you own or have permission to recover.")) return;
    try {
      var records = await tx("readonly", function (st) { return st.getAll(); }, STORE);
      var backup = { format: "weekly-focus-code-legacy-recovery", version: 1, exportedAt: new Date().toISOString(),
        records: records, navigation: { selection: lsGet("wfc_sel"), expanded: lsGet("wfc_openf") } };
      var url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" })), a = document.createElement("a");
      a.href = url; a.download = "weekly-focus-code-recovery.json"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (e) { toast("Could not read the recovery backup. The original files are still kept on this device."); }
  }

  /* ---------- cloud ---------- */
  function payload(r) {
    var p = r.kind === "folder" ? {kind:"folder",name:r.name,parent:r.parent || "",c:r.c,u:r.u,del:!!r.del} :
      {kind:"file",name:r.name,folder:r.folder || "",lang:r.lang,code:r.del ? "" : r.code,vers:r.del ? [] : r.vers.slice(),c:r.c,u:r.u,del:!!r.del};
    // Preserve pre-R1E pending wire projections for exact lost-reply matching.
    if (p.vers && r.historyProjection === 1) p.vers = p.vers.slice(0,CLOUD_VERS);
    if (validRevision(r.codeRevision)) p.codeRevision = r.codeRevision;
    if (r.codeConflict) p.codeConflict = r.codeConflict;
    while (p.vers && p.vers.length && bytes(JSON.stringify(p)) > CLOUD_MAX) p.vers.pop();
    return p;
  }
  var lastRefresh = 0, refreshMessage = "", readyToRefresh = false;
  function showRefresh() {
    var label = $("wfcRefreshStatus");
    if (!label) return;
    label.textContent = [navigator.onLine === false ? "Offline" : refreshMessage,
      lastRefresh ? "Last refreshed " + new Date(lastRefresh).toLocaleString() : ""].filter(Boolean).join(" · ");
    $("wfcRefresh").disabled = !ownerReady || !!pulling || navigator.onLine === false;
  }
  async function pull() {
    var ctx = captureScope();
    if (!readyToRefresh || !isCurrent(ctx) || pulling || navigator.onLine === false) return;
    pulling = ctx;
    var changed = false, openChanged = false;
    try {
      var request = await connection(ctx);
      if (!request) { if (isCurrent(ctx)) refreshMessage = "Sign in to refresh"; return; }
      refreshMessage = "Checking for changes"; showRefresh();
      var after = "", downloaded = 0;
      for (;;) {
        var page;
        if(request.transport)page=await request.transport.list(after);
        else{
          var query = ctx.client.from("weekly_focus_entries").select("item_key,updated_at,code_revision:payload->>codeRevision")
            .eq("user_id", ctx.state.owner).eq("board_id", BOARD).order("item_key").limit(100);
          if (after) query = query.gt("item_key", after);
          page=await authorized(query,request);
        }
        if (!isCurrent(ctx)) return;
        if (page.error) throw page.error;
        if (!page.data.length) break;
        for (var meta of page.data) {
          var key = meta.item_key, id = key.replace(/^(code|fold):/, ""), local = items[id];
          if (!id || !/^(code|fold):/.test(key)) continue;
          if (local && (!local.synced || activeId === id || (sameStamp(local.remoteStamp || (local.syncBase && local.syncBase.stamp) ||
              (Number.isFinite(local.u) ? new Date(local.u).toISOString() : null),meta.updated_at) &&
              (local.codeRevision || null) === (meta.code_revision || null)))) continue;
          var localClock = local && local.u, localRevision = local && local.codeRevision;
          // Each payload can be several MB. Fetch only one at a time.
          var detail = request.transport ? await request.transport.read(key) :
            await authorized(ctx.client.from("weekly_focus_entries").select("payload,updated_at")
              .eq("user_id", ctx.state.owner).eq("board_id", BOARD).eq("item_key", key).maybeSingle(), request);
          if (!isCurrent(ctx)) return;
          if (detail.error) throw detail.error;
          if (!detail.data) continue;
          if (items[id] !== local || (local && (!local.synced || activeId === id || local.u !== localClock || local.codeRevision !== localRevision))) continue;
          var row = detail.data;
          var record = await remoteRecord(row,id,ctx.state.owner,key.startsWith("fold:") ? "folder" : "file",local);
          if (!isCurrent(ctx) || items[id] !== local || (local && (!local.synced || activeId === id || local.u !== localClock || local.codeRevision !== localRevision))) continue;
          await put(record);
          if (!isCurrent(ctx)) return;
          // A local edit during this transaction queued its own, newer device write.
          if (items[id] !== local || (local && (!local.synced || activeId === id || local.u !== localClock || local.codeRevision !== localRevision))) continue;
          items[id] = record; changed = true;
          if (id === sel.file) openChanged = true;
          refreshMessage = "Received " + (++downloaded) + " changes"; showRefresh();
        }
        after = page.data[page.data.length - 1].item_key;
        if (page.data.length < 100) break;
      }
      lastRefresh = Date.now(); refreshMessage = "";
    } catch (e) {
      if (isCurrent(ctx)) {
        if (e.staleAuth) setTimeout(pull, 0);
        else refreshMessage = "Refresh incomplete · retry available";
      }
    } finally {
      if (pulling === ctx) {
        pulling = false; showRefresh();
        if (changed) { paintOwner(); paintTree(); }
        if (openChanged) { ver = -1; paintViewer(); }
        paintFoot();
      }
    }
    if (isCurrent(ctx)) loadShares(ctx);
  }

  /* ---------- adding files ---------- */
  function newFolder(name, parent, state) { var t = Date.now(), r = { id: uid(), kind: "folder", name: name, parent: parent || "", c: t, u: t, del: false, synced: false }; return save(r, state) ? r : null; }
  function ensurePath(base, dirs, state) {
    var fid = base;
    dirs.forEach(function (d) { var ex = kids(fid, state).filter(function (f) { return f.name.toLowerCase() === d.toLowerCase(); })[0]; fid = (ex || newFolder(d, fid, state)).id; if (stateVisible(state)) openF[fid] = 1; });
    return fid;
  }
  function newFile(name, code, fid, state) { var t = Date.now(), r = { id: uid(), kind: "file", name: name, folder: fid, lang: langOf(name, code), code: code, vers: [], c: t, u: t, del: false, synced: false }; return save(r, state) ? r : null; }
  function askDup(name, where, left) {
    return new Promise(function (res) {
      var m = $("wfcModal");
      m.innerHTML = '<div class="wfc-mbox"><div><b>' + esc(name) + '</b> is already in <b>' + esc(where) + '</b>.</div><div class="wfc-mbtns"><button class="tbtn primary" type="button" data-dup="replace">Replace</button><button class="tbtn" type="button" data-dup="both">Keep both</button><button class="tbtn" type="button" data-dup="skip">Skip</button></div>' +
        (left > 0 ? '<label class="wfc-all"><input type="checkbox" id="wfcDupAll"> Do the same for the next ' + left + ' file' + (left > 1 ? "s" : "") + '</label>' : "") + '<p class="wfc-mnote">Replace keeps the old copy in History.</p></div>';
      m.classList.add("on");
      function finish(result) { m.classList.remove("on"); m.innerHTML = ""; m.onclick = null; cancelDuplicate = null; res(result); }
      cancelDuplicate = function () { finish({ a: "both", all: false }); };
      m.onclick = function (e) { var b = e.target.closest("[data-dup]"); if (!b) return; var a = $("wfcDupAll"); finish({ a: b.getAttribute("data-dup"), all: !!(a && a.checked) }); };
    });
  }
  /* list: [{name, size, read: () => Promise<string>, dirs: []}] */
  async function importList(list, target, ctx) {
    ctx = ctx || captureScope();
    if (!ctx) { toast("Sign in before adding Code files."); return false; }
    var state = ctx.state;
    if (!list.length) return;
    if (list.length > 300 && !confirm("Add " + list.length + " files?")) return;
    var res = { add: 0, rep: 0, skip: 0, bad: 0 }, remember = null, lastId = "";
    if (isCurrent(ctx)) toast("Adding " + list.length + " file" + (list.length > 1 ? "s" : "") + "…");
    for (var i = 0; i < list.length; i++) {
      var it = list[i], text;
      if (it.size > MAX_FILE) { res.bad++; continue; }
      try { text = await it.read(); } catch (e) { res.bad++; continue; }
      if (text.slice(0, 8000).indexOf("\u0000") >= 0) { res.bad++; continue; }
      text = text.replace(/\r\n?/g, "\n");
      var fid = ensurePath(target, it.dirs || [], state), name = it.name;
      var ex = filesIn(fid, state).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
      if (ex) {
        if (ex.code === text) { res.skip++; lastId = ex.id; continue; }
        var act = isCurrent(ctx) ? (remember || await askDup(name, pathLabel(fid, state), list.length - i - 1)) : { a: "both" };
        if (!isCurrent(ctx)) act = { a: "both" };
        if (act.all) remember = act;
        if (act.a === "skip") { res.skip++; continue; }
        if (act.a === "replace") { rememberCurrent(ex); ex.code = text; save(ex, state); res.rep++; lastId = ex.id; continue; }
        name = uniqueName(name, fid, null, state);
      }
      lastId = newFile(name, text, fid, state).id; res.add++;
    }
    if (!isCurrent(ctx)) { if (stateVisible(state)) { paintTree(); paintFoot(); } return; }
    if (target) openF[target] = 1;
    var msg = []; if (res.add) msg.push(res.add + " added"); if (res.rep) msg.push(res.rep + " replaced"); if (res.skip) msg.push(res.skip + " unchanged/skipped"); if (res.bad) msg.push(res.bad + " not text or too big");
    toast(msg.join(" · ") || "Nothing added");
    if (list.length === 1 && lastId) { open(lastId); return; }
    saveSel(); paintTree();
  }
  function fileItem(f, dirs) { return { name: f.name, size: f.size, read: function () { return f.text(); }, dirs: dirs || [] }; }
  function fromInput(files) { return Array.prototype.filter.call(files || [], function (f) { return !/(^|\/)(\.git|node_modules|\.next|__pycache__)(\/|$)/.test(f.webkitRelativePath || ""); }).map(function (f) { var p = (f.webkitRelativePath || "").split("/").filter(Boolean); return fileItem(f, p.slice(0, -1)); }); }
  async function fromDrop(dt) {
    var out = [], entries = [], its = dt.items || [];
    for (var i = 0; i < its.length; i++) { var e = its[i].webkitGetAsEntry && its[i].webkitGetAsEntry(); if (e) entries.push(e); }
    if (!entries.length) return fromInput(dt.files);
    async function walk(e, dirs) {
      if (e.isFile) { var f = await new Promise(function (res, rej) { e.file(res, rej); }); out.push(fileItem(f, dirs)); }
      else if (e.isDirectory && !SKIP_DIRS[e.name]) {
        var rd = e.createReader(), batch;
        do { batch = await new Promise(function (res, rej) { rd.readEntries(res, rej); }); for (var j = 0; j < batch.length; j++) await walk(batch[j], dirs.concat(e.name)); } while (batch.length);
      }
    }
    for (var k = 0; k < entries.length; k++) await walk(entries[k], []);
    return out;
  }
  function pasteText(txt) {
    var ctx = captureScope(); if (!ctx) { toast("Sign in before adding Code files."); return; }
    txt = (txt || "").replace(/\r\n?/g, "\n"); if (!txt.trim()) return;
    var lang = guess(txt), d = new Date(), def = "pasted-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0") + "." + EXT[lang];
    var name = prompt("Name for this code (saves to " + pathLabel(sel.folder) + ")", def); if (name === null) return;
    name = name.trim() || def; if (!/\.\w+$/.test(name)) name += "." + EXT[lang];
    importList([{ name: name, size: txt.length, read: function () { return Promise.resolve(txt); }, dirs: [] }], sel.folder, ctx);
  }

  /* ---------- UI ---------- */
  var CAR = '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  var FOLD = '<svg class="wfc-fi" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h3.6l2 2.2h7.4A2.5 2.5 0 0 1 21 8.7v8.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"></path></svg>';
  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5"></path><path d="M16 7l5 5-5 5"></path><path d="M13.5 4l-3 16"></path></svg>';
  var MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
  var WFC_CSS = ".htabbar-in{grid-template-columns:repeat(7,minmax(0,1fr))!important}" +
    ".wfc{max-width:1320px;margin:0 auto;padding:14px 16px 100px}" +
    ".wfc-head{display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap;margin-bottom:12px}.wfc-head h2{margin:0;font-size:18px;font-weight:800;letter-spacing:-.01em}.wfc-head .sub{font-size:12px;color:var(--mid)}" +
    ".wfc-tools{display:flex;gap:6px;margin-left:auto;flex-wrap:wrap;align-items:center}" +
    ".wfc-search{flex:1 1 180px;width:240px;border:1px solid var(--hair);background:var(--card);border-radius:10px;padding:8px 11px;font:inherit;font-size:13px;outline:none}.wfc-search:focus{border-color:var(--brand-line)}" +
    ".wfc-grid{display:grid;grid-template-columns:300px minmax(0,1fr);gap:14px;align-items:start}" +
    ".wfc-side{display:flex;flex-direction:column;gap:8px;position:sticky;top:12px;max-height:calc(100vh - 140px)}" +
    ".wfc-drop{border:1.5px dashed #d9d6cf;border-radius:var(--r-md);padding:12px;font-size:12.5px;line-height:1.45;color:var(--mid);background:var(--card-2,#fafaf7);text-align:center;cursor:text;outline:none}" +
    ".wfc-drop b{color:var(--ink)}.wfc-drop:focus,.wfc-drop.hot{border-color:var(--brand);background:var(--brand-soft);color:var(--ink)}" +
    ".wfc-tree{display:flex;flex-direction:column;gap:1px;overflow:auto;background:var(--card);border:1px solid var(--hair);border-radius:var(--r-md);padding:6px;min-height:140px}" +
    ".wfc-row{display:flex;align-items:center;gap:6px;padding:5px 6px 5px calc(6px + var(--d,0) * 14px);border-radius:8px;font-size:13px;cursor:pointer;min-height:32px;user-select:none;-webkit-user-select:none}" +
    ".wfc-row:hover{background:var(--card-2,#fafaf7)}.wfc-row .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wfc-row em{font-style:normal;font-size:11px;color:var(--faint)}" +
    ".wfc-row.tgt{background:var(--brand-soft)}.wfc-root{font-weight:800;font-size:12px;letter-spacing:.02em}" +
    ".wfc-file{padding-left:calc(28px + var(--d,0) * 14px)}.wfc-file.on{background:var(--brand-soft);box-shadow:inset 0 0 0 1px var(--brand-line);font-weight:700}" +
    ".wfc-row.hot{box-shadow:inset 0 0 0 2px var(--brand)!important;background:var(--brand-soft)}" +
    ".wfc-car{border:0;background:none;padding:0;width:16px;height:16px;flex:0 0 16px;display:grid;place-items:center;color:var(--faint);cursor:pointer;transition:transform .12s}.wfc-car.open{transform:rotate(90deg)}" +
    ".wfc-fi{flex:0 0 auto;color:oklch(0.74 0.12 80)}" +
    ".wfc-pub{font-size:11px;margin-left:4px;flex:0 0 auto}" +
    ".wfc-share{max-width:460px}.wfc-sh-h{display:flex;align-items:center;justify-content:space-between;font-size:15px}.wfc-sh-x{border:0;background:none;font-size:20px;cursor:pointer;color:var(--mid)}" +
    ".wfc-sh-t{color:var(--mid);line-height:1.45}.wfc-sh-sw{display:flex;align-items:center;gap:8px;font-weight:700;cursor:pointer}.wfc-sh-sw input{width:18px;height:18px;accent-color:var(--brand)}" +
    ".wfc-sh-row{display:flex;gap:6px}.wfc-sh-row input{flex:1;min-width:0;border:1px solid var(--hair);border-radius:8px;padding:7px 9px;font:inherit;font-size:12.5px;background:var(--card-2,#fafaf7)}" +
    ".wfc-sh-row2{display:flex;align-items:center;justify-content:space-between;gap:8px}.wfc-sh-open{color:var(--brand);font-weight:700;font-size:13px}.wfc-sh-msg{font-size:12.5px;color:var(--mid)}.wfc-sh-msg.err{color:var(--pri-h,#c0392b)}" +
    ".wfc-dots{border:0;background:none;color:var(--mid);cursor:pointer;padding:0 6px;font-size:16px;line-height:1;opacity:0}.wfc-row:hover .wfc-dots,.wfc-dots:focus{opacity:1}@media(hover:none){.wfc-dots{opacity:1}}" +
    ".wfc-ext{flex:0 0 32px;font:700 9px/1 " + MONO + ";padding:4px 0;border-radius:4px;background:#eceae5;color:var(--mid);text-align:center;text-transform:uppercase}" +
    ".wfc-ext[data-l=JavaScript],.wfc-ext[data-l=TypeScript]{background:oklch(0.95 0.06 95);color:oklch(0.45 0.1 80)}.wfc-ext[data-l=Python]{background:oklch(0.95 0.04 240);color:oklch(0.45 0.12 240)}.wfc-ext[data-l=SQL]{background:oklch(0.95 0.04 200);color:oklch(0.45 0.1 200)}.wfc-ext[data-l=HTML]{background:oklch(0.95 0.04 30);color:oklch(0.5 0.15 30)}.wfc-ext[data-l=CSS]{background:oklch(0.95 0.04 283);color:oklch(0.5 0.15 283)}.wfc-ext[data-l=JSON]{background:oklch(0.95 0.03 150);color:oklch(0.45 0.1 150)}" +
    ".wfc-ns{width:6px;height:6px;border-radius:50%;background:var(--pri-m);flex:0 0 auto}" +
    ".wfc-hint{font-size:12px;color:var(--faint);padding:10px 8px;line-height:1.5}" +
    ".wfc-ed{background:var(--card);border:1px solid var(--hair);border-radius:var(--r-lg);box-shadow:var(--shadow-card);display:flex;flex-direction:column;overflow:hidden;min-width:0}" +
    ".wfc-bar{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--hair);flex-wrap:wrap}" +
    ".wfc-nm{flex:1 1 220px;min-width:0;display:flex;flex-direction:column;gap:1px}.wfc-name{border:0;outline:none;font:inherit;font-size:15px;font-weight:800;background:none;padding:2px 0;width:100%;min-width:0;border-bottom:1px solid transparent}.wfc-name:focus{border-bottom-color:var(--brand-line)}.wfc-crumb{font-size:11px;color:var(--mid);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".wfc-acts{display:flex;gap:6px;flex-wrap:wrap}.wfc-acts .tbtn.on{background:var(--brand-soft);color:var(--brand);border-color:var(--brand-line)}.wfc-back{display:none}" +
    ".wfc-sub{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--hair);background:var(--card-2,#fafaf7);flex-wrap:wrap;font-size:12.5px;color:var(--mid)}" +
    ".wfc-sub input,.wfc-sub select{border:1px solid var(--hair);border-radius:8px;padding:6px 8px;font:inherit;font-size:12.5px;background:#fff;outline:none;color:var(--ink)}.wfc-sub input:focus{border-color:var(--brand-line)}" +
    ".wfc-sub .grow{flex:1 1 160px;min-width:0}.wfc-sub .num{width:84px}.wfc-sub b{color:var(--ink)}" +
    ".wfc-ver{display:flex;flex-direction:column;align-items:stretch;gap:2px}.wfc-ver button.vr{display:flex;gap:10px;align-items:center;border:0;background:none;text-align:left;padding:6px 8px;border-radius:7px;font:inherit;font-size:12.5px;cursor:pointer;color:var(--ink)}.wfc-ver button.vr:hover{background:#fff}.wfc-ver button.vr.on{background:#fff;font-weight:700;box-shadow:var(--shadow-card)}.wfc-ver span{color:var(--mid)}" +
    ".wfc-old{background:oklch(0.96 0.04 80);color:#6b4e0f}" +
    ".wfc-view{position:relative;overflow:auto;height:calc(100vh - 250px);height:calc(100dvh - 250px);min-height:320px;background:#fff;font:12.5px/1.6 " + MONO + ";tab-size:4;-webkit-text-size-adjust:100%;color:var(--ink)}" +
    ".wfc-lines{width:max-content;min-width:100%;padding:8px 0 16px}" +
    ".wfc-lines .l{display:flex;min-height:1.6em}" +
    ".wfc-lines .l::before{content:attr(data-n);flex:0 0 auto;box-sizing:content-box;width:var(--gw);padding:0 10px 0 8px;margin-right:14px;text-align:right;color:#b4b2ab;position:sticky;left:0;background:#faf9f6;border-right:1px solid var(--hair);user-select:none;-webkit-user-select:none}" +
    ".wfc-lines .t{white-space:pre;padding-right:18px}" +
    ".wfc-wrap .wfc-lines{width:auto}.wfc-wrap .wfc-lines .t{white-space:pre-wrap;overflow-wrap:anywhere;flex:1;min-width:0}" +
    ".wfc-lines .l.flash .t{animation:wfcflash 1.4s ease}@keyframes wfcflash{0%,40%{background:oklch(0.93 0.08 95)}100%{background:transparent}}.wfc-lines .l.hitl{background:oklch(0.97 0.05 95)}" +
    "::highlight(wfc-find){background-color:oklch(0.92 0.1 95)}::highlight(wfc-cur){background-color:oklch(0.8 0.15 70)}" +
    ".hl-com{color:#8a8a91;font-style:italic}.hl-str{color:oklch(0.48 0.12 150)}.hl-kw{color:oklch(0.5 0.17 283);font-weight:600}.hl-num{color:oklch(0.55 0.15 50)}.hl-fn{color:oklch(0.47 0.13 240)}.hl-tag{color:oklch(0.5 0.16 20)}.hl-attr{color:oklch(0.48 0.12 230)}.hl-var{color:oklch(0.5 0.15 330)}" +
    ".wfc-foot{display:flex;align-items:center;gap:6px 12px;padding:8px 12px;border-top:1px solid var(--hair);font-size:11.5px;color:var(--mid);flex-wrap:wrap}.wfc-st{margin-left:auto;font-weight:700}.wfc-st.ok{color:var(--on)}.wfc-st.warn{color:var(--pri-h)}" +
    ".wfc-none{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:50vh;color:var(--mid);font-size:13px;text-align:center;padding:24px;line-height:1.5}.wfc-none b{color:var(--ink);font-size:15px}" +
    ".wfc-modal{position:fixed;inset:0;background:rgba(20,20,40,.25);display:none;align-items:center;justify-content:center;z-index:300;padding:16px}.wfc-modal.on{display:flex}" +
    ".wfc-mbox{background:#fff;border-radius:var(--r-lg);padding:18px;max-width:400px;width:100%;box-shadow:var(--shadow-pop);font-size:13.5px;display:flex;flex-direction:column;gap:12px;overflow-wrap:anywhere}.wfc-mbtns{display:flex;gap:6px;flex-wrap:wrap}.wfc-all{font-size:12.5px;color:var(--mid);display:flex;gap:6px;align-items:center}.wfc-mnote{margin:0;font-size:11.5px;color:var(--faint)}" +
    ".wfc-pop{position:fixed;z-index:290;background:#fff;border:1px solid var(--hair);border-radius:10px;box-shadow:var(--shadow-pop);padding:4px;display:flex;flex-direction:column;min-width:170px}.wfc-pop button{border:0;background:none;text-align:left;padding:9px 12px;border-radius:7px;font:inherit;font-size:13px;cursor:pointer;color:var(--ink)}.wfc-pop button:hover{background:var(--card-2,#fafaf7)}.wfc-pop button.danger{color:var(--pri-h)}" +
    ".wfc-toast{position:fixed;left:50%;bottom:92px;transform:translateX(-50%) translateY(10px);background:#1b1b1f;color:#fff;padding:9px 14px;border-radius:10px;font-size:12.5px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:310;max-width:calc(100vw - 32px)}.wfc-toast.on{opacity:1;transform:translateX(-50%)}.wfc-toast.act{pointer-events:auto;display:flex;align-items:center;gap:12px}.wfc-undo{background:none;border:0;color:#9ec5ff;font:inherit;font-weight:700;cursor:pointer;padding:2px 4px}.wfc-fdel{flex-direction:column;align-items:stretch}.wfc-fdel .tbtn{justify-content:center;text-align:center}.tbtn.wfc-danger{color:#fff;background:#c0392b;border-color:#c0392b}.tbtn.wfc-danger:disabled{opacity:.45}.wfc-selbtn{margin-left:auto;border:1px solid var(--line,#ddd);background:none;border-radius:6px;font:inherit;font-size:11px;font-weight:700;padding:2px 8px;cursor:pointer;color:inherit}.wfc-selbtn.on{background:var(--brand-soft,#eef);border-color:var(--brand-line,#99c)}.wfc-selbar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px;margin-bottom:4px;background:var(--brand-soft,#eef);border-radius:8px;font-size:12.5px;font-weight:700}.wfc-selbar span{margin-right:auto}.wfc-chk{flex:none;width:16px;height:16px;border:1.5px solid var(--faint,#999);border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;line-height:1}.wfc-file.picked{background:var(--brand-soft,#eef)}.wfc-file.picked .wfc-chk{background:#c0392b;border-color:#c0392b;color:#fff}.wfc-dlist{margin:0;padding-left:18px;font-size:12.5px;max-height:140px;overflow:auto}" +
    "@media(max-width:760px){.wfc{padding:10px 10px 90px}.wfc-grid{grid-template-columns:minmax(0,1fr)}.wfc-side{position:static;max-height:none}.wfc-tree{overflow:visible}" +
    "#scrCode.wfc-viewing .wfc-side,#scrCode.wfc-viewing .wfc-head{display:none}#scrCode:not(.wfc-viewing) .wfc-ed{display:none}" +
    ".wfc-back{display:inline-flex}.wfc-view{height:calc(100vh - 215px);height:calc(100dvh - 215px);font-size:12px}.wfc-row{min-height:44px;font-size:14px}.wfc-hide-m{display:none!important}.wfc-tools{margin-left:0;width:100%}.wfc-search{width:auto}.wfc-acts .tbtn{padding:6px 10px}.wfc-drop{padding:10px}}";

  function mount() {
    if ($("scrCode")) return true;
    var anchor = $("scrChats"), bar = document.querySelector(".htabbar-in") || document.querySelector(".htabbar");
    if (!anchor || !bar) return false;
    var old = $("wfcCss"); if (old) old.remove();
    var st = document.createElement("style"); st.id = "wfcCss"; st.textContent = WFC_CSS; document.head.appendChild(st);
    var sec = document.createElement("section"); sec.className = "screen"; sec.id = "scrCode"; sec.setAttribute("data-screen-label", "Code");
    sec.innerHTML = '<div class="wfc"><div class="wfc-head"><h2>Code</h2><button class="tbtn primary" type="button" id="wfcAdd" disabled>+ Add</button><input class="wfc-search" id="wfcQ" placeholder="Search files and code" aria-label="Search files and code"></div>' +
      '<p id="wfcOwnerStatus" role="status">Opening Code…</p><details id="wfcRecovery" hidden><summary>Earlier Code files on this device</summary><p id="wfcLegacyCount"></p><p>A recovery backup keeps the original files, history and unsent changes. It does not assign them to an account.</p><button class="tbtn" type="button" id="wfcExportLegacy">Download recovery backup</button></details>' +
      '<dialog id="wfcAddMenu"><form method="dialog"><button class="wfc-dismiss" aria-label="Close">×</button></form><strong id="wfcDestination"></strong><button id="wfcPick">Add files</button><button id="wfcAddDir">Import folder</button><button id="wfcNewF">New folder</button><button id="wfcPaste">Paste code</button></dialog>' +
      '<div class="wfc-grid"><div class="wfc-side"><div class="wfc-drop" id="wfcDrop" hidden contenteditable="true" spellcheck="false" aria-label="Paste code"></div><div class="wfc-tree" id="wfcTree"></div><button id="wfcProgress" hidden></button><div class="wfc-refresh"><small id="wfcRefreshStatus" role="status"></small><button class="tbtn" id="wfcRefresh" type="button">Refresh</button></div></div><div class="wfc-ed" id="wfcEd"></div></div></div>' +
      '<dialog id="wfcUploads"><form method="dialog"><button class="wfc-dismiss" aria-label="Close uploads">×</button></form><h2>Uploads</h2><div id="wfcUploadBody"></div></dialog>' +
      '<input type="file" id="wfcFiles" multiple hidden><input type="file" id="wfcDir" webkitdirectory multiple hidden><div class="wfc-modal" id="wfcModal"></div><div class="wfc-toast" id="wfcToast"></div>';
    anchor.insertAdjacentElement("afterend", sec);
    var tab = document.createElement("button"); tab.className = "htab"; tab.type = "button"; tab.setAttribute("data-screen", "scrCode"); tab.innerHTML = ICON + "Code";
    var ct = bar.querySelector('[data-screen="scrChats"]'); if (ct) ct.insertAdjacentElement("afterend", tab); else bar.appendChild(tab);
    tab.addEventListener("click", pull);
    wire(); return true;
  }
  var toastT = null;
  function toast(t) { var el = $("wfcToast"); if (!el) return; clearTimeout(undoT); el.classList.remove("act"); el.textContent = t; el.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove("on"); }, 2600); }
  var DROP_PH = "";
  function paintDrop() { var d = $("wfcDrop"); if (!d || document.activeElement === d) return; d.innerHTML = (mobile() ? "Tap <b>Add files</b>, or tap here and paste code" : "Drop files or folders here, or click and paste (Ctrl+V)") + "<br>Saves to <b>" + esc(pathLabel(sel.folder)) + "</b>"; DROP_PH = d.innerHTML; }

  var treeT = null;
  function paintTreeSoon() { clearTimeout(treeT); treeT = setTimeout(paintTree, 150); }
  function paintTree() {
    var box = $("wfcTree"); if (!box) return;
    if (!ownerReady) { box.innerHTML = '<div class="wfc-hint">' + (currentScope ? 'Opening this account’s files…' : 'Sign in to view your files. Saved work stays with its original account.') + '</div>'; paintUploads(); return; }
    var ql = q.trim().toLowerCase(), h = "";
    var match = ql ? function (f) { return f.name.toLowerCase().indexOf(ql) >= 0 || f.code.toLowerCase().indexOf(ql) >= 0; } : null;
    function has(fid) { return filesIn(fid).some(match) || kids(fid).some(function (k) { return has(k.id); }); }
    h += '<div class="wfc-row wfc-root' + (sel.folder === "" ? " tgt" : "") + '" data-fid="" style="--d:0"><span class="nm">ALL CODE</span>' + (isShared("") ? '<span class="wfc-pub" title="Shared by link">\ud83d\udd17</span>' : '') + '<em>' + all("file").length + '</em>' + SELBTN() + '<button type="button" class="wfc-dots" data-rmenu="1" aria-label="All code actions">\u22ef</button></div>';
    var browse = mobile() && !ql;
    if (!folderOk(sel.folder)) sel.folder = "";
    if (browse) {
      h = '<div class="wfc-folder-heading">' + (sel.folder ? '<button class="tbtn" data-parent>‹ Back</button> ' + esc(pathLabel(sel.folder)) : 'Folders') +
        SELBTN() + '<button class="wfc-dots" ' + (sel.folder ? 'data-fmenu="' + esc(sel.folder) + '"' : 'data-rmenu="1"') + ' aria-label="Folder actions">⋯</button></div>';
    }
    // Drop picks that are gone (deleted, or synced away from another device).
    picked.forEach(function (id) { var r = items[id]; if (!r || r.del || r.kind !== "file") picked.delete(id); });
    if (selMode) h += '<div class="wfc-selbar" role="toolbar" aria-label="Selected files"><span>' + picked.size + ' selected</span><button type="button" class="tbtn" data-sel="all">Select all shown</button>' +
      (picked.size ? '<button type="button" class="tbtn" data-sel="none">Clear</button>' : '') +
      '<button type="button" class="tbtn wfc-danger" data-sel="del"' + (picked.size ? '' : ' disabled') + '>Delete' + (picked.size ? ' ' + picked.size : '') + '</button><button type="button" class="tbtn" data-sel="done">Done</button></div>';
    var shown = 0;
    (function walk(fid, d) {
      kids(fid).forEach(function (f) {
        if (match && !has(f.id)) return;
        var open = match ? true : !!openF[f.id];
        h += '<div class="wfc-row wfc-fold' + (sel.folder === f.id ? " tgt" : "") + '" data-fid="' + f.id + '" style="--d:' + d + '"><button type="button" class="wfc-car' + (open ? " open" : "") + '" data-car="' + f.id + '" aria-label="' + (open ? "Close" : "Open") + ' folder">' + CAR + '</button>' + FOLD + '<span class="nm">' + esc(f.name) + '</span>' + (isShared(f.id) ? '<span class="wfc-pub" title="Shared by link">\ud83d\udd17</span>' : '') + '<em>' + countIn(f.id) + '</em><button type="button" class="wfc-dots" data-fmenu="' + f.id + '" aria-label="Folder actions">⋯</button></div>';
        if (!browse && open) walk(f.id, d + 1);
      });
      filesIn(fid).forEach(function (r) {
        if (match && !match(r)) return; shown++;
        var pk = picked.has(r.id);
        h += '<div class="wfc-row wfc-file' + (sel.file === r.id && !selMode ? " on" : "") + (pk ? " picked" : "") + '" data-id="' + r.id + '" draggable="' + !selMode + '" style="--d:' + (d - 1) + '"' + (selMode ? ' role="checkbox" aria-checked="' + pk + '"' : '') + '>' + (selMode ? '<span class="wfc-chk" aria-hidden="true">' + (pk ? '\u2713' : '') + '</span>' : '') + '<span class="wfc-ext" data-l="' + esc(r.lang) + '">' + esc((/\.(\w{1,4})$/.exec(r.name) || [, EXT[r.lang] || "txt"])[1]) + '</span><span class="nm">' + esc(r.name) + '</span>' + (r.synced ? "" : '<span class="wfc-ns" title="Not synced yet"></span>') + '<em>' + nLines(r).toLocaleString() + '</em></div>';
      });
    })(browse ? sel.folder : "", 1);
    if (match && !shown) h += '<div class="wfc-hint">No file matches “' + esc(q.trim()) + '”.</div>';
    else if (!all("file").length && !all("folder").length) h += '<div class="wfc-hint">No files yet. Use + Add to get started.</div>';
    box.classList.toggle("wfc-browse", browse); box.classList.toggle("wfc-selecting", selMode); box.innerHTML = h; paintDrop(); paintUploads();
  }

  function paintViewer() {
    var ed = $("wfcEd"), root = $("scrCode"); if (!ed) return;
    var r = cur(); renderTok++; clearFind();
    root.classList.toggle("wfc-viewing", !!r);
    if (!r) { ver = -1; ed.className = "wfc-ed"; ed.innerHTML = '<div class="wfc-none"><b>Pick a file to read it</b>Drop files or whole folders on the left; names and folders are kept.<br>Same name in the same folder? You choose Replace or Keep both.</div>'; return; }
    if (ver >= r.vers.length) ver = -1;
    var code = viewCode(r), n = lines(code), big = n > HL_LINES || code.length > HL_BYTES;
    ed.className = "wfc-ed" + (wrapOn() ? " wfc-wrap" : "");
    ed.innerHTML = '<div id="wfcTop"></div><div class="wfc-view" id="wfcView"><div class="wfc-lines" id="wfcLines" style="--gw:' + String(n).length + 'ch"></div></div><div class="wfc-foot"><span>' + n.toLocaleString() + ' lines · ' + size(code) + ' · ' + esc(viewLang(r)) + (big ? " · colours off for big files" : "") + '</span><span class="wfc-st" id="wfcSt"></span></div>';
    paintTop(); paintFoot();
    src = code.split("\n"); pend = window.WFCodeHL.lines(code, big ? "Text" : viewLang(r)); rendered = 0;
    renderChunk(renderTok);
    if (q.trim() && !findQ && code.toLowerCase().indexOf(q.trim().toLowerCase()) >= 0) { showFind = true; findQ = q.trim(); paintTop(); runFind(); }
  }
  function renderChunk(tok, upto) {
    var box = $("wfcLines"); if (!box || tok !== renderTok) return;
    var end = Math.min(pend.length, Math.max(rendered + CHUNK, upto || 0)), s = "";
    for (var i = rendered; i < end; i++) s += '<div class="l" data-n="' + (i + 1) + '"><span class="t">' + pend[i] + '</span></div>';
    box.insertAdjacentHTML("beforeend", s); rendered = end;
    if (rendered < pend.length && !upto) setTimeout(function () { renderChunk(tok); }, 16);
  }
  function ensure(n) { if (rendered < n) renderChunk(renderTok, n); }
  function paintTop() {
    var top = $("wfcTop"), r = cur(); if (!top || !r) return;
    var opts = '<option value="">All code (top)</option>';
    (function walk(fid, d) { kids(fid).forEach(function (f) { opts += '<option value="' + f.id + '"' + (r.folder === f.id ? " selected" : "") + '>' + "\u00a0\u00a0".repeat(d) + esc(f.name) + '</option>'; walk(f.id, d + 1); }); })("", 0);
    var h = '<div class="wfc-bar"><button class="tbtn wfc-back" type="button" data-wfa="back" aria-label="Back to files">‹ Files</button><div class="wfc-nm"><input class="wfc-name" id="wfcName" value="' + esc(r.name) + '" aria-label="File name"><span class="wfc-crumb">' + esc(pathLabel(folderOk(r.folder) ? r.folder : "")) + '</span></div>' +
      '<div class="wfc-acts"><button class="tbtn primary" type="button" data-wfa="copy">Copy</button><button class="tbtn' + (showFind ? " on" : "") + '" type="button" data-wfa="find">Find</button><button class="tbtn' + (wrapOn() ? " on" : "") + '" type="button" data-wfa="wrap">Wrap</button>' +
      (r.vers.length ? '<button class="tbtn' + (showHist ? " on" : "") + '" type="button" data-wfa="hist">History · ' + r.vers.length + '</button>' : "") +
      '<button class="tbtn' + (showMore ? " on" : "") + '" type="button" data-wfa="more">More</button></div></div>';
    if (showHist && r.vers.length) h += '<div class="wfc-sub"><span>History includes versions kept on this device. Large histories may not be fully uploaded.</span></div>';
    if (r.codeConflict) h += '<div class="wfc-sub wfc-old" role="status"><span>' +
      (r.codeConflict.action === "delete" ? "Delete was not applied. " : "Both versions were preserved. ") +
      'Conflict copy of <b>' + esc(r.codeConflict.originName) + '</b>. Review before replacing or deleting either copy.</span></div>';
    if (showMore) h += '<div class="wfc-sub"><span>Language</span><select id="wfcLang">' + LANGS.map(function (l) { return '<option' + (l === r.lang ? " selected" : "") + '>' + l + '</option>'; }).join("") + '</select><span>Folder</span><select id="wfcMove">' + opts + '</select><button class="tbtn" type="button" data-wfa="dl">Download</button><button class="tbtn" type="button" data-wfa="del">Delete</button></div>';
    if (showFind) h += '<div class="wfc-sub"><input class="grow" id="wfcFindQ" placeholder="Find in this file" value="' + esc(findQ) + '" autocomplete="off"><span id="wfcFindN">' + hitLabel() + '</span><button class="tbtn" type="button" data-wfa="prev" aria-label="Previous match">↑</button><button class="tbtn" type="button" data-wfa="next" aria-label="Next match">↓</button><input class="num" id="wfcLine" type="number" min="1" inputmode="numeric" placeholder="Line"><button class="tbtn" type="button" data-wfa="go">Go</button><button class="tbtn" type="button" data-wfa="closefind" aria-label="Close find">×</button></div>';
    if (showHist && r.vers.length) h += '<div class="wfc-sub wfc-ver"><button type="button" class="vr' + (ver < 0 ? " on" : "") + '" data-ver="-1"><b>Current</b><span>' + when(r.u) + ' · ' + nLines(r).toLocaleString() + ' lines</span></button>' + r.vers.map(function (v, i) { return '<button type="button" class="vr' + (ver === i ? " on" : "") + '" data-ver="' + i + '">Older ' + (i + 1) + '<span>' + when(v.u) + ' · ' + lines(v.code).toLocaleString() + ' lines</span></button>'; }).join("") + '</div>';
    if (ver >= 0) h += '<div class="wfc-sub wfc-old"><span>Viewing the copy from <b>' + when(r.vers[ver].u) + '</b>. Copy copies this one.</span><button class="tbtn" type="button" data-wfa="restore">Make this current</button><button class="tbtn" type="button" data-wfa="current">Back to current</button></div>';
    top.innerHTML = h;
  }
  function paintFoot() {
    paintUploads();
    var el = $("wfcSt"), r = cur(); if (!el || !r) return;
    el.textContent = fileState(r) + (r.synced && deviceState.has(r.id) ? " · Uploaded" : "");
  }
  function fileState(r) {
    if (deviceState.has(r.id)) return deviceState.get(r.id);
    if (r.synced) return "Uploaded";
    if (r.cloudErr) return r.cloudErr;
    if (r.id === activeId) return "Uploading now";
    if (r.id === retryId) return "Waiting to retry";
    return "Waiting";
  }
  function paintUploads() {
    var btn = $("wfcProgress"); if (!btn) return;
    var files = all("file"), total = files.length;
    btn.hidden = !total;
    if (!total && !$("wfcUploads").open) return;
    var uploaded = files.filter(function (r) { return r.synced; }).length;
    var saved = files.filter(function (r) { return db && !deviceState.has(r.id); }).length;
    var progress = '<progress value="' + uploaded + '" max="' + (total || 1) + '"></progress>';
    btn.innerHTML = '<b>' + uploaded + ' of ' + total + ' files uploaded ›</b>' + progress + '<small>' + saved + ' saved on this device</small>';
    if (!$("wfcUploads").open) return;
    var body = $("wfcUploadBody"), expanded = body.querySelector("details[open]");
    var groups = new Map();
    files.forEach(function (r) {
      var state = fileState(r);
      if (!groups.has(state)) groups.set(state, []);
      groups.get(state).push('<li>' + esc(r.name) + '</li>');
    });
    var html = '<b>' + saved + ' files saved on this device</b>' + progress;
    if (navigator.onLine === false) html += '<p>Offline · uploads resume when connected</p>';
    groups.forEach(function (rows, state) {
      var list = '<ul>' + rows.join("") + '</ul>';
      html += state === "Uploaded" ? '<details' + (expanded ? ' open' : '') + '><summary>Uploaded (' + rows.length + ')</summary>' + list + '</details>' :
        '<h3>' + esc(state) + ' (' + rows.length + ')</h3>' + list;
    });
    body.innerHTML = html;
  }

  /* ---------- find / go to line ---------- */
  function hitLabel() { return findQ ? (hits.length ? (hitI + 1) + " / " + hits.length + (hits.length >= 5000 ? "+" : "") : "No matches") : ""; }
  function clearFind() { hits = []; hitI = -1; findQ = ""; if (window.CSS && CSS.highlights) { CSS.highlights.delete("wfc-find"); CSS.highlights.delete("wfc-cur"); } }
  function runFind() {
    hits = []; hitI = -1; var ql = findQ.toLowerCase();
    if (ql) for (var i = 0; i < src.length && hits.length < 5000; i++) { var s = src[i].toLowerCase(), p = s.indexOf(ql); while (p >= 0 && hits.length < 5000) { hits.push([i, p]); p = s.indexOf(ql, p + ql.length); } }
    if (hits.length) goHit(0); else paintHits();
  }
  function goHit(i) { if (!hits.length) return; hitI = (i + hits.length) % hits.length; var h = hits[hitI]; ensure(h[0] + 1); scrollToLine(h[0], false); paintHits(); }
  function lineEl(i) { var b = $("wfcLines"); return b ? b.children[i] : null; }
  function mkRange(li, col, len) {
    var el = lineEl(li); if (!el) return null;
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pos = 0, node, r = document.createRange(), started = false;
    while ((node = w.nextNode())) { var L = node.nodeValue.length; if (!started && col < pos + L) { r.setStart(node, col - pos); started = true; } if (started && col + len <= pos + L) { r.setEnd(node, col + len - pos); return r; } pos += L; }
    return null;
  }
  function paintHits() {
    var n = $("wfcFindN"); if (n) n.textContent = hitLabel();
    Array.prototype.forEach.call(document.querySelectorAll("#wfcLines .hitl"), function (x) { x.classList.remove("hitl"); });
    if (window.CSS && CSS.highlights && window.Highlight) {
      var rs = [], c = null, L = findQ.length;
      for (var i = 0; i < hits.length && rs.length < 3000; i++) { if (hits[i][0] >= rendered) continue; var rg = mkRange(hits[i][0], hits[i][1], L); if (!rg) continue; if (i === hitI) c = rg; else rs.push(rg); }
      CSS.highlights.set("wfc-find", new Highlight(...rs)); if (c) CSS.highlights.set("wfc-cur", new Highlight(c)); else CSS.highlights.delete("wfc-cur");
    } else if (hitI >= 0) { var el = lineEl(hits[hitI][0]); if (el) el.classList.add("hitl"); }
  }
  function scrollToLine(i, flash) {
    ensure(i + 1); var el = lineEl(i), v = $("wfcView"); if (!el || !v) return;
    v.scrollTop = Math.max(0, el.offsetTop - v.clientHeight / 3);
    if (flash) { el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  }

  /* ---------- actions ---------- */
  function open(id) {
    sel.file = id; ver = -1; showHist = false; showMore = false; showFind = false;
    var r = cur();
    if (r) {
      if (mobile()) sel.folder = folderOk(r.folder) ? (r.folder || "") : "";
      if (folderOk(r.folder)) {
        var f = r.folder;
        while (f) { openF[f] = 1; f = items[f] && folderOk(items[f].parent) ? items[f].parent : ""; }
      }
    }
    saveSel(); paintTree(); paintViewer(); if (mobile()) window.scrollTo({ top: 0 });
  }
  function copyText(t, btn) {
    var ctx = captureScope();
    function done() { if (!isCurrent(ctx)) return; if (btn) { btn.textContent = "Copied ✓"; setTimeout(function () { btn.textContent = "Copy"; }, 1400); } toast("Copied " + lines(t).toLocaleString() + " lines"); }
    function fallback() { if (!isCurrent(ctx)) return; var ta = document.createElement("textarea"); ta.value = t; ta.style.cssText = "position:fixed;top:-1000px;opacity:0"; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) { toast("Couldn't copy. Select the text and copy instead."); } ta.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fallback); else fallback();
  }
  /* ---- v211: select several files (Select button, or Ctrl/⌘/Shift-click a file) and delete them together ---- */
  function SELBTN() { return '<button type="button" class="wfc-selbtn' + (selMode ? ' on' : '') + '" data-sel="toggle" aria-pressed="' + selMode + '">' + (selMode ? 'Done' : 'Select') + '</button>'; }
  function shownFileIds() { return Array.prototype.map.call(document.querySelectorAll("#wfcTree .wfc-file"), function (el) { return el.getAttribute("data-id"); }); }
  var lastPick = "";
  function pickFile(id, range) {
    if (range && lastPick) {
      var ids = shownFileIds(), a = ids.indexOf(lastPick), b = ids.indexOf(id);
      if (a >= 0 && b >= 0) { ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(function (x) { picked.add(x); }); paintTree(); return; }
    }
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    lastPick = id; paintTree();
  }
  function selAction(k) {
    if (k === "toggle") { selMode = !selMode; if (!selMode) picked.clear(); lastPick = ""; paintTree(); }
    else if (k === "done") { selMode = false; picked.clear(); lastPick = ""; paintTree(); }
    else if (k === "all") { shownFileIds().forEach(function (id) { picked.add(id); }); paintTree(); }
    else if (k === "none") { picked.clear(); paintTree(); }
    else if (k === "del") delPicked();
  }
  function delPicked() {
    var files = Array.from(picked).map(function (id) { return items[id]; }).filter(function (r) { return r && !r.del && r.kind === "file"; });
    if (!files.length) return;
    var n = files.length, nFiles = n + " file" + (n === 1 ? "" : "s"), m = $("wfcModal");
    var names = files.slice(0, 5).map(function (r) { return '<li>' + esc(r.name) + '</li>'; }).join("") + (n > 5 ? '<li>and ' + (n - 5) + ' more</li>' : '');
    m.innerHTML = '<div class="wfc-mbox" role="dialog" aria-modal="true" aria-label="Delete files"><div>Delete <b>' + nFiles + '</b>?</div><ul class="wfc-dlist">' + names + '</ul>' +
      '<div class="wfc-mbtns"><button class="tbtn wfc-danger" type="button" data-fdel="all">Delete ' + nFiles + '</button><button class="tbtn" type="button" data-fdel="cancel">Cancel</button></div>' +
      '<p class="wfc-mnote">This changes every device. You can undo it for a few seconds.</p></div>';
    m.classList.add("on");
    function finish() { m.classList.remove("on"); m.innerHTML = ""; m.onclick = null; document.removeEventListener("keydown", onKey, true); }
    function onKey(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(); } }
    document.addEventListener("keydown", onKey, true);
    m.onclick = function (e) {
      if (e.target === m) { finish(); return; }
      var b = e.target.closest("[data-fdel]"); if (!b) return;
      var a = b.getAttribute("data-fdel"); finish();
      if (a === "all") applyFilesDelete(files.map(function (r) { return r.id; }));
    };
    var first = m.querySelector("[data-fdel=cancel]"); if (first) first.focus();
  }
  function applyFilesDelete(ids) {
    var state = ownerReady && currentScope; if (!state) return;
    var recs = state.items, files = ids.map(function (id) { return recs[id]; }).filter(function (r) { return r && !r.del && r.kind === "file"; });
    if (!files.length) return;
    var snap = files.map(function (r) { return { id: r.id, folder: r.folder, name: r.name, code: r.code, vers: jsonCopy(r.vers || []), lang: r.lang }; });
    files.forEach(function (r) { r.del = true; save(r, state); picked.delete(r.id); });
    selMode = false; picked.clear(); lastPick = "";
    if (!cur()) sel.file = "";
    saveSel(); paintTree(); paintViewer();
    var n = files.length;
    undoToast("Deleted " + (n === 1 ? "“" + files[0].name + "”" : n + " files") + ".", function () {
      if (!stateVisible(state)) return;
      snap.forEach(function (s) {
        var r = recs[s.id]; if (!r || !r.del) return;
        // A synced delete clears the text on this device, so put back what was there.
        r.del = false; r.code = s.code; r.vers = s.vers; r.lang = s.lang;
        var fid = folderOk(s.folder, state) ? s.folder : "";
        r.folder = fid; r.name = uniqueName(s.name, fid, r.id, state); save(r, state);
      });
      saveSel(); paintTree(); paintViewer();
      toast("Restored " + (n === 1 ? "“" + snap[0].name + "”" : n + " files") + ".");
    });
  }
  /* ---- v210: deleting a folder asks what to do with its files (delete them too, or keep them in All code),
     then offers Undo for a few seconds. Folders and files are tombstones, so Undo writes them back. ---- */
  var undoT = null;
  function delFolder(fid) {
    var f = items[fid]; if (!f || f.del || f.kind !== "folder") return;
    var ids = [fid].concat(descFolders(fid)), files = all("file").filter(function (r) { return ids.indexOf(r.folder) >= 0; }), n = files.length, subs = ids.length - 1;
    var nFiles = n + " file" + (n === 1 ? "" : "s"), m = $("wfcModal");
    m.innerHTML = '<div class="wfc-mbox" role="dialog" aria-modal="true" aria-label="Delete folder"><div>Delete folder <b>' + esc(f.name) + '</b>?</div>' +
      (n ? '<div>It has ' + nFiles + (subs ? ' in it and its ' + subs + ' subfolder' + (subs === 1 ? "" : "s") : '') + '. What should happen to ' + (n === 1 ? 'it' : 'them') + '?</div>' : '') +
      '<div class="wfc-mbtns wfc-fdel">' + (n ? '<button class="tbtn wfc-danger" type="button" data-fdel="all">Delete folder and ' + nFiles + '</button><button class="tbtn" type="button" data-fdel="keep">Keep ' + (n === 1 ? 'the file' : 'the files') + ', move to All code</button>' :
        '<button class="tbtn wfc-danger" type="button" data-fdel="all">Delete folder</button>') + '<button class="tbtn" type="button" data-fdel="cancel">Cancel</button></div>' +
      '<p class="wfc-mnote">This changes every device. You can undo it for a few seconds.</p></div>';
    m.classList.add("on");
    function finish() { m.classList.remove("on"); m.innerHTML = ""; m.onclick = null; document.removeEventListener("keydown", onKey, true); }
    function onKey(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(); } }
    document.addEventListener("keydown", onKey, true);
    m.onclick = function (e) {
      if (e.target === m) { finish(); return; }
      var b = e.target.closest("[data-fdel]"); if (!b) return;
      var a = b.getAttribute("data-fdel"); finish();
      if (a === "all" || a === "keep") applyFolderDelete(fid, a);
    };
    var first = m.querySelector("[data-fdel=cancel]"); if (first) first.focus();
  }
  function applyFolderDelete(fid, mode) {
    var state = ownerReady && currentScope; if (!state) return;
    var recs = state.items, f = recs[fid]; if (!f || f.del) return;
    // Work out the folder set again: something may have synced while the dialog was open.
    var ids = [fid].concat(descFolders(fid)), files = all("file").filter(function (r) { return ids.indexOf(r.folder) >= 0; });
    var fileSnap = files.map(function (r) { return { id: r.id, folder: r.folder, name: r.name, code: r.code, vers: jsonCopy(r.vers || []), lang: r.lang }; });
    var label = f.name;
    if (mode === "keep") files.forEach(function (r) { r.name = uniqueName(r.name, "", r.id); r.folder = ""; save(r, state); });   // move first, so names are checked against All code
    else files.forEach(function (r) { r.del = true; save(r, state); });
    ids.forEach(function (id) { recs[id].del = true; save(recs[id], state); });
    if (ids.indexOf(sel.folder) >= 0) sel.folder = ""; if (!cur()) sel.file = "";
    saveSel(); paintTree(); paintViewer(); paintTop();
    var n = files.length, msg = mode === "keep" ? "Deleted “" + label + "”. " + n + " file" + (n === 1 ? "" : "s") + " moved to All code." :
      "Deleted “" + label + "”" + (n ? " and " + n + " file" + (n === 1 ? "" : "s") : "") + ".";
    undoToast(msg, function () {
      if (!stateVisible(state)) return;
      ids.forEach(function (id) { var x = recs[id]; if (x && x.del) { x.del = false; save(x, state); } });
      fileSnap.forEach(function (s) {
        var r = recs[s.id]; if (!r) return;
        // A synced delete clears the text on this device, so put back what was there.
        if (r.del) { r.del = false; r.code = s.code; r.vers = s.vers; r.lang = s.lang; }
        r.folder = s.folder; r.name = uniqueName(s.name, s.folder, r.id, state); save(r, state);
      });
      if (fid) { var p = fid; while (p) { openF[p] = 1; p = recs[p] && folderOk(recs[p].parent) ? recs[p].parent : ""; } }
      saveSel(); paintTree(); paintViewer(); paintTop();
      toast("Restored “" + label + "”.");
    });
  }
  function undoToast(t, undo) {
    var el = $("wfcToast"); if (!el) return;
    clearTimeout(toastT); clearTimeout(undoT);
    el.innerHTML = '<span>' + esc(t) + '</span><button type="button" class="wfc-undo">Undo</button>';
    el.classList.add("on", "act");
    var used = false;
    el.querySelector(".wfc-undo").onclick = function () { if (used) return; used = true; clearTimeout(undoT); el.classList.remove("on", "act"); undo(); };
    undoT = setTimeout(function () { el.classList.remove("on", "act"); el.innerHTML = ""; }, 7000);
  }
  /* ---- v120: download a folder as one .zip (stored, no compression; built in the browser, works offline) ---- */
  function zipBlob(entries) { return window.WFZip.blob(entries); }   // v121: the writer lives in wf-zip.js (the share page uses it too)
  function safeName(n) { return String(n || "untitled").replace(/[\\\/:*?"<>|]+/g, "_").replace(/^\.+$/, "_"); }
  function zipFolder(fid) {
    var f = items[fid]; if (!f) return;
    var enc = new TextEncoder(), list = [], nFiles = 0, root = safeName(f.name);
    (function walk(id, pre) {
      list.push({ path: pre + "/", u: (items[id] && items[id].u) || 0 });   // keeps empty folders too
      filesIn(id).forEach(function (r) { nFiles++; list.push({ path: pre + "/" + safeName(r.name), data: enc.encode(r.code || ""), u: r.u }); });
      kids(id).forEach(function (k) { walk(k.id, pre + "/" + safeName(k.name)); });
    })(fid, root);
    if (!nFiles) { toast("“" + f.name + "” has no files to download."); return; }
    var u = URL.createObjectURL(zipBlob(list)), a = document.createElement("a");
    a.href = u; a.download = root + ".zip"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
    toast("Downloading " + root + ".zip · " + nFiles + (nFiles === 1 ? " file" : " files"));
  }
  function countDeep(fid) { var n = filesIn(fid).length; kids(fid).forEach(function (k) { n += countDeep(k.id); }); return n; }
  /* ---- v121: share a folder (or All code) by link. Anyone with the link reads it live, read-only, via share.html.
     Links live in wf_code_shares (owner-only RLS); the public reads go through wf_code_shared_list / _file. ---- */
  var SHARES = {}, SHARES_ST = "unknown";   // folder_id ('' = All code) → { token, enabled }
  async function loadShares(ctx) {
    if(window.__wfRevisionMode===true)return; // Share authority is not qualified by Code admission.
    ctx = ctx || captureScope();
    try {
      var request = await connection(ctx); if (!request) return;
      var r = await authorized(ctx.client.from("wf_code_shares").select("folder_id,token,enabled").eq("user_id", ctx.state.owner), request);
      if (!isCurrent(ctx)) return;
      if (r.error) { SHARES_ST = /does not exist|could not find|PGRST205|42P01/i.test((r.error.code || "") + " " + (r.error.message || "")) ? "missing" : "error"; return; }
      SHARES = {}; (r.data || []).forEach(function (x) { SHARES[x.folder_id || ""] = { token: x.token, enabled: !!x.enabled }; });
      SHARES_ST = "ok"; paintTree();
    } catch (e) { if (isCurrent(ctx)) SHARES_ST = "error"; }
  }
  function isShared(fid) { var x = SHARES[fid || ""]; return !!(x && x.enabled); }
  function newToken() { var a = new Uint8Array(24); crypto.getRandomValues(a); return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function shareUrl(tok) {   // v122: WF_CONFIG.shareBase (a neutral address) wins; otherwise the address you're on
    var base = (window.WF_CONFIG && window.WF_CONFIG.shareBase) || "";
    return base ? base.replace(/#.*$/, "") + "#" + tok : new URL("share.html#" + tok, location.href).href;
  }
  async function shareWrite(fid, patch, ctx) {
    if(window.__wfRevisionMode===true)throw Error("Sharing changes are held pending separate qualification.");
    var request = await connection(ctx); if (!request) throw new Error("Sign in first.");
    var cur = SHARES[fid], row = { user_id: ctx.state.owner, folder_id: fid, token: (cur && cur.token) || newToken(), enabled: cur ? cur.enabled : true, updated_at: new Date().toISOString() };
    Object.keys(patch).forEach(function (k) { row[k] = patch[k]; });
    var r = await authorized(ctx.client.from("wf_code_shares").upsert(row, { onConflict: "user_id,folder_id" }), request);
    if (!isCurrent(ctx)) return;
    if (r.error) throw new Error(/does not exist|could not find/i.test(r.error.message || "") ? "Sharing needs the database update (migration 20261029_01) first." : r.error.message);
    SHARES[fid] = { token: row.token, enabled: row.enabled }; SHARES_ST = "ok"; paintTree();
  }
  function openShare(fid) {
    if(window.__wfRevisionMode===true){toast("Sharing changes are not enabled in this candidate.");return;}
    var ctx = captureScope(); if (!isCurrent(ctx)) return;
    var m = $("wfcModal"), f = fid ? items[fid] : null, label = fid ? (f ? f.name : "Folder") : "All code";
    function paint(msg, err) {
      if (!isCurrent(ctx)) return;
      var x = SHARES[fid], on = !!(x && x.enabled), url = x ? shareUrl(x.token) : "";
      m.innerHTML = '<div class="wfc-mbox wfc-share" data-sh="stay"><div class="wfc-sh-h"><b>Share \u201c' + esc(label) + '\u201d</b><button type="button" class="wfc-sh-x" data-sh="close" aria-label="Close">\u00d7</button></div>' +
        '<div class="wfc-sh-t">Anyone with the link sees ' + (fid ? 'this folder and everything inside it' : 'every file in your Code tab') + ', read-only, without signing in. They always see the current files.</div>' +
        '<label class="wfc-sh-sw"><input type="checkbox" id="wfcShOn"' + (on ? " checked" : "") + '> <span>' + (on ? "Link is on" : "Link is off") + '</span></label>' +
        (x ? '<div class="wfc-sh-row"><input type="text" id="wfcShUrl" readonly value="' + esc(url) + '"' + (on ? "" : " disabled") + '><button type="button" class="tbtn primary" data-sh="copy"' + (on ? "" : " disabled") + '>Copy</button></div>' +
          '<div class="wfc-sh-row2"><a class="wfc-sh-open" href="' + esc(url) + '" target="_blank" rel="noopener"' + (on ? "" : ' hidden') + '>Open the shared view \u2197</a><button type="button" class="tbtn" data-sh="new">New link</button></div>' : '') +
        '<div class="wfc-sh-msg' + (err ? " err" : "") + '" role="status">' + esc(msg || (on ? "Turning it off stops the link at once; turning it on again brings back the same link." : x ? "The link is off. Nobody can open it." : "Switch it on to make a link.")) + '</div></div>';
      m.classList.add("on");
    }
    function run(job, done) {
      paint("Saving\u2026"); job().then(function () { paint(done); }, function (e) { paint(e.message || "That didn't work.", true); });
    }
    m.onclick = function (e) {
      var a = e.target.closest("[data-sh]"), k = a && a.getAttribute("data-sh");
      if (e.target === m || k === "close") { m.classList.remove("on"); m.onclick = null; m.onchange = null; return; }
      if (k === "copy") { var i = $("wfcShUrl"); if (i) { navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(i.value).then(function () { paint("Link copied. Send it to your friend."); }, function () { i.select(); }) : i.select(); } }
      else if (k === "new") { if (confirm("Make a new link? The old one stops working right away.")) run(function () { return shareWrite(fid, { token: newToken(), enabled: true }, ctx); }, "New link made. The old one no longer works."); }
    };
    m.onchange = function (e) { if (e.target.id === "wfcShOn") { var v = e.target.checked; run(function () { return shareWrite(fid, { enabled: v }, ctx); }, v ? "Link is on. Copy it and send it." : "Link is off. Nobody can open it now."); } };
    paint(SHARES_ST === "missing" ? "Sharing needs the database update (migration 20261029_01) first." : "", SHARES_ST === "missing");
  }
  function rootMenu(btn) {
    closePop(); var b = btn.getBoundingClientRect(), p = document.createElement("div"); p.className = "wfc-pop"; p.id = "wfcPop";
    p.innerHTML = '<button type="button" data-fa="share">' + (isShared("") ? "\ud83d\udd17 Shared \u00b7 manage link" : "Share all code by link\u2026") + '</button><button type="button" data-fa="zipall">Download all as .zip \u00b7 ' + all("file").length + '</button>';
    p.style.top = Math.min(window.innerHeight - 120, b.bottom + 4) + "px"; p.style.left = Math.max(8, Math.min(window.innerWidth - 220, b.right - 210)) + "px";
    p.addEventListener("click", function (e) { var a = e.target.closest("[data-fa]"); if (!a) return; var k = a.getAttribute("data-fa"); closePop(); if (k === "share") openShare(""); else if (k === "zipall") zipAll(); });
    document.body.appendChild(p);
  }
  function zipAll() {
    var enc = new TextEncoder(), list = [], n = 0;
    (function walk(id, pre) {
      filesIn(id).forEach(function (r) { n++; list.push({ path: pre + safeName(r.name), data: enc.encode(r.code || ""), u: r.u }); });
      kids(id).forEach(function (k) { var pp = pre + safeName(k.name) + "/"; list.push({ path: pp, u: k.u }); walk(k.id, pp); });
    })("", "code/");
    if (!n) { toast("No files to download."); return; }
    list.unshift({ path: "code/", u: Date.now() });
    var u = URL.createObjectURL(zipBlob(list)), a = document.createElement("a"); a.href = u; a.download = "code.zip"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000); toast("Downloading code.zip \u00b7 " + n + (n === 1 ? " file" : " files"));
  }
  function closePop() { var p = $("wfcPop"); if (p) p.remove(); }
  function folderMenu(btn, fid) {
    closePop(); var b = btn.getBoundingClientRect(), p = document.createElement("div"); p.className = "wfc-pop"; p.id = "wfcPop";
    p.innerHTML = '<button type="button" data-fa="share">' + (isShared(fid) ? "\ud83d\udd17 Shared \u00b7 manage link" : "Share by link\u2026") + '</button><button type="button" data-fa="zip">Download as .zip · ' + countDeep(fid) + '</button><button type="button" data-fa="sub">New folder inside</button><button type="button" data-fa="ren">Rename</button><button type="button" class="danger" data-fa="del">Delete folder</button>';
    p.style.top = Math.min(window.innerHeight - 220, b.bottom + 4) + "px"; p.style.left = Math.max(8, Math.min(window.innerWidth - 180, b.right - 170)) + "px";
    p.addEventListener("click", function (e) {
      var a = e.target.closest("[data-fa]"); if (!a) return; var k = a.getAttribute("data-fa"), f = items[fid]; closePop(); if (!f) return;
      if (k === "zip") { zipFolder(fid); return; }
      if (k === "share") { openShare(fid); return; }
      if (k === "sub") { var nm = prompt("Name for the new folder inside “" + f.name + "”"); if (nm && nm.trim()) { var nf = newFolder(nm.trim(), fid); openF[fid] = 1; sel.folder = nf.id; saveSel(); paintTree(); } }
      else if (k === "ren") { var nn = prompt("Rename folder", f.name); if (nn && nn.trim()) { f.name = nn.trim(); save(f); paintTree(); paintTop(); } }
      else if (k === "del") delFolder(fid);
    });
    document.body.appendChild(p);
  }
  function moveFile(id, fid) { var r = items[id]; if (!r || (r.folder || "") === fid) return; r.folder = fid; r.name = uniqueName(r.name, fid, r.id); save(r); if (fid) openF[fid] = 1; saveSel(); paintTree(); if (id === sel.file) paintTop(); toast("Moved to " + pathLabel(fid)); }

  function wire() {
    var root = $("scrCode");
    root.addEventListener("click", function (e) {
      if (!ownerReady) return;
      if (e.target.closest("[data-parent]")) {
        sel.folder = items[sel.folder].parent || ""; saveSel(); paintTree(); return;
      }
      if (!e.target.closest("#wfcPop")) closePop();
      var car = e.target.closest("[data-car]"); if (car) { var cf = car.getAttribute("data-car"); openF[cf] = !openF[cf]; saveSel(); paintTree(); return; }
      var fm = e.target.closest("[data-fmenu]"); if (fm) { folderMenu(fm, fm.getAttribute("data-fmenu")); return; }
      var rm = e.target.closest("[data-rmenu]"); if (rm) { rootMenu(rm); return; }
      var sb0 = e.target.closest("[data-sel]"); if (sb0) { selAction(sb0.getAttribute("data-sel")); return; }
      var fr = e.target.closest(".wfc-fold,.wfc-root"); if (fr) { var fid = fr.getAttribute("data-fid") || ""; if (fid && sel.folder === fid) openF[fid] = !openF[fid]; else if (fid) openF[fid] = 1; sel.folder = fid; if (mobile()) { q = ""; $("wfcQ").value = ""; } saveSel(); paintTree(); return; }
      var fi = e.target.closest(".wfc-file");
      if (fi) {
        var fidv = fi.getAttribute("data-id");
        if (selMode || e.ctrlKey || e.metaKey || e.shiftKey) { if (!selMode) { selMode = true; picked.clear(); if (sel.file && e.shiftKey) { picked.add(sel.file); lastPick = sel.file; } } pickFile(fidv, e.shiftKey); return; }
        open(fidv); return;
      }
      var vr = e.target.closest("[data-ver]"); if (vr) { ver = +vr.getAttribute("data-ver"); var keep = showHist; paintViewer(); showHist = keep; paintTop(); return; }
      var a = e.target.closest("[data-wfa]"); if (!a) return; var k = a.getAttribute("data-wfa"), r = cur();
      if (k === "back") {
        if (mobile() && r) {
          // Search results and files moved while viewing return to the
          // current containing folder, rather than an unrelated listing.
          sel.folder = folderOk(r.folder) ? (r.folder || "") : "";
          q = ""; $("wfcQ").value = ""; clearTimeout(qT);
        }
        sel.file = ""; saveSel(); paintTree(); paintViewer(); return;
      }
      if (!r) return;
      if (k === "copy") copyText(viewCode(r), a);
      else if (k === "find") { showFind = !showFind; if (!showFind) { clearFind(); paintHits(); } paintTop(); var fq = $("wfcFindQ"); if (fq) fq.focus(); }
      else if (k === "closefind") { showFind = false; clearFind(); paintHits(); paintTop(); }
      else if (k === "next") goHit(hitI + 1);
      else if (k === "prev") goHit(hitI - 1);
      else if (k === "go") { var ln = parseInt(($("wfcLine") || {}).value, 10); if (ln > 0) scrollToLine(Math.min(ln, src.length) - 1, true); }
      else if (k === "wrap") { lsSet("wfc_wrap", wrapOn() ? "0" : "1"); var ed = $("wfcEd"); ed.classList.toggle("wfc-wrap", wrapOn()); paintTop(); }
      else if (k === "hist") { showHist = !showHist; paintTop(); }
      else if (k === "more") { showMore = !showMore; paintTop(); }
      else if (k === "current") { ver = -1; var kh = showHist; paintViewer(); showHist = kh; paintTop(); }
      else if (k === "restore") { var old = r.vers[ver]; rememberCurrent(r); r.code = old.code; r.lang = old.lang || r.lang; save(r); ver = -1; paintViewer(); paintTree(); toast("Restored that copy. The previous one is in History."); }
      else if (k === "dl") { var u = URL.createObjectURL(new Blob([viewCode(r)], { type: "text/plain" })), l = document.createElement("a"); l.href = u; l.download = r.name; document.body.appendChild(l); l.click(); setTimeout(function () { URL.revokeObjectURL(u); l.remove(); }, 800); }
      else if (k === "del") { if (confirm("Delete “" + r.name + "”? This removes it from every device.")) { r.del = true; save(r); sel.file = ""; saveSel(); paintTree(); paintViewer(); } }
    });
    root.addEventListener("input", function (e) {
      if (!ownerReady) return;
      var t = e.target, r = cur();
      if (t.id === "wfcQ") { q = t.value; clearTimeout(qT); qT = setTimeout(paintTree, 180); return; }
      if (t.id === "wfcFindQ") { findQ = t.value; clearTimeout(qT); qT = setTimeout(runFind, 160); return; }
      if (t.id === "wfcName" && r) { if (t.value.trim()) { r.name = t.value.trim(); save(r); paintTreeSoon(); } }
    });
    root.addEventListener("change", function (e) {
      var t = e.target, r = cur();
      if (t.id === "wfcFiles" || t.id === "wfcDir") {
        var task = pickerTasks[t.id] || { context: captureScope(), target: sel.folder };
        delete pickerTasks[t.id];
        var list = fromInput(t.files); t.value = "";
        if (task.context) importList(list, task.target, task.context);
        return;
      }
      if (!ownerReady) return;
      if (t.id === "wfcName" && r) { var nn = uniqueName(t.value.trim() || r.name, folderOk(r.folder) ? r.folder : "", r.id); if (nn !== t.value) { t.value = nn; toast("That name was taken here, so it's “" + nn + "”."); } r.name = nn; r.lang = langOf(nn, r.code); save(r); paintTree(); paintViewer(); }
      else if (t.id === "wfcLang" && r) { r.lang = t.value; save(r); paintTree(); var km = showMore; paintViewer(); showMore = km; paintTop(); }
      else if (t.id === "wfcMove" && r) moveFile(r.id, t.value);
    });
    root.addEventListener("keydown", function (e) {
      var t = e.target;
      if (t.id === "wfcFindQ" && e.key === "Enter") { e.preventDefault(); clearTimeout(qT); if (findQ !== t.value || !hits.length) { findQ = t.value; runFind(); } else goHit(hitI + (e.shiftKey ? -1 : 1)); }
      else if (t.id === "wfcLine" && e.key === "Enter") { e.preventDefault(); var ln = parseInt(t.value, 10); if (ln > 0) scrollToLine(Math.min(ln, src.length) - 1, true); }
      else if (t.id === "wfcName" && e.key === "Enter") { e.preventDefault(); t.blur(); }
      else if (t.id === "wfcDrop" && !(e.ctrlKey || e.metaKey) && e.key.length === 1) e.preventDefault();
    });
    document.addEventListener("keydown", function (e) {
      if (!root.classList.contains("on")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && cur()) { e.preventDefault(); showFind = true; paintTop(); var fq = $("wfcFindQ"); if (fq) { fq.focus(); fq.select(); } }
      else if (e.key === "Escape" && selMode && !$("wfcModal").classList.contains("on")) { selMode = false; picked.clear(); paintTree(); }
      else if (e.key === "Escape") { closePop(); if (showFind) { showFind = false; clearFind(); paintHits(); paintTop(); } }
    });
    /* selecting part of the code: copy exactly those characters (line numbers never come along) */
    root.addEventListener("copy", function (e) {
      var s = window.getSelection(); if (!s || !s.rangeCount || s.isCollapsed) return;
      var rg = s.getRangeAt(0), box = $("wfcLines"); if (!box || !box.contains(rg.commonAncestorContainer)) return;
      function pos(node, off) { var el = (node.nodeType === 1 ? node : node.parentElement); var l = el && el.closest(".l"); if (!l) return null; var idx = Array.prototype.indexOf.call(box.children, l), r2 = document.createRange(); r2.setStart(l, 0); r2.setEnd(node, off); return [idx, r2.toString().length]; }
      var a = pos(rg.startContainer, rg.startOffset), b = pos(rg.endContainer, rg.endOffset); if (!a || !b) return;
      var out = a[0] === b[0] ? src[a[0]].slice(a[1], b[1]) : [src[a[0]].slice(a[1])].concat(src.slice(a[0] + 1, b[0]), [src[b[0]].slice(0, b[1])]).join("\n");
      e.clipboardData.setData("text/plain", out); e.preventDefault();
    });
    var drop = $("wfcDrop");
    drop.addEventListener("focus", function () { drop.textContent = ""; drop.dataset.placeholder = "Paste code here"; });
    drop.addEventListener("blur", function () { drop.hidden = true; paintDrop(); });
    drop.addEventListener("paste", function (e) { e.preventDefault(); e.stopPropagation(); var txt = (e.clipboardData || window.clipboardData).getData("text/plain") || ""; drop.blur(); pasteText(txt); });
    document.addEventListener("paste", function (e) {
      if (!root.classList.contains("on")) return; var t = e.target; if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      var txt = (e.clipboardData || window.clipboardData).getData("text/plain"); if (txt && txt.trim()) { e.preventDefault(); pasteText(txt); }
    });
    /* drag: external files/folders in, or move a file between folders */
    function zone(e) { return e.target.closest && e.target.closest(".wfc-fold,.wfc-root"); }
    function clearHot() { Array.prototype.forEach.call(root.querySelectorAll(".hot"), function (x) { x.classList.remove("hot"); }); }
    root.addEventListener("dragstart", function (e) { var f = e.target.closest && e.target.closest(".wfc-file"), ctx = captureScope(); if (!f || !ctx) return; e.dataTransfer.setData("application/x-wfc", JSON.stringify({ id: f.getAttribute("data-id"), owner: ctx.state.owner, epoch: ctx.epoch })); e.dataTransfer.effectAllowed = "move"; });
    root.addEventListener("dragover", function (e) {
      var types = Array.prototype.slice.call(e.dataTransfer.types || []), internal = types.indexOf("application/x-wfc") >= 0, ext = types.indexOf("Files") >= 0;
      if (!internal && !ext) return; e.preventDefault(); clearHot();
      var z = zone(e); if (z) z.classList.add("hot"); else if (ext) drop.classList.add("hot");
    });
    root.addEventListener("dragleave", function (e) { if (!root.contains(e.relatedTarget)) clearHot(); });
    root.addEventListener("drop", async function (e) {
      var types = Array.prototype.slice.call(e.dataTransfer.types || []); if (types.indexOf("application/x-wfc") < 0 && types.indexOf("Files") < 0) return;
      e.preventDefault(); clearHot(); var z = zone(e), fid = z ? (z.getAttribute("data-fid") || "") : sel.folder;
      var ctx = captureScope(); if (!ctx) return;
      var id = e.dataTransfer.getData("application/x-wfc");
      if (id) { try { var dragged = JSON.parse(id); if (dragged.owner === ctx.state.owner && dragged.epoch === ctx.epoch) moveFile(dragged.id, fid); } catch (err) {} return; }
      var list = await fromDrop(e.dataTransfer); importList(list, fid, ctx);
    });
    var addMenu = $("wfcAddMenu");
    $("wfcAdd").onclick = function () { if (!ownerReady) return; $("wfcDestination").textContent = "Add to " + pathLabel(sel.folder); addMenu.showModal(); };
    $("wfcPick").onclick = function () { var ctx = captureScope(); if (!ctx) return; pickerTasks.wfcFiles = { context: ctx, target: sel.folder }; addMenu.close(); $("wfcFiles").click(); };
    $("wfcPaste").onclick = function () { addMenu.close(); drop.hidden = false; drop.focus(); };
    $("wfcProgress").onclick = function () { $("wfcUploads").showModal(); paintUploads(); };
    $("wfcAddDir").addEventListener("click", function () { var ctx = captureScope(); if (!ctx) return; pickerTasks.wfcDir = { context: ctx, target: sel.folder }; addMenu.close(); $("wfcDir").click(); });
    $("wfcNewF").addEventListener("click", function () { if (!ownerReady) return; addMenu.close(); var nm = prompt("Name for the new folder" + (sel.folder ? " inside “" + pathLabel(sel.folder) + "”" : "")); if (nm && nm.trim()) { var f = newFolder(nm.trim(), sel.folder); if (sel.folder) openF[sel.folder] = 1; sel.folder = f.id; saveSel(); paintTree(); } });
    $("wfcExportLegacy").onclick = exportLegacy;
    window.addEventListener("online", function () { scheduleUpload(); pull(); paintFoot(); });
    $("wfcRefresh").onclick = pull;
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && root.classList.contains("on")) pull();
    });
    window.addEventListener("offline", function () { showRefresh(); paintFoot(); });
    window.matchMedia("(max-width:760px)").addEventListener("change", paintTree);
    setInterval(function () { if (document.visibilityState === "visible" && root.classList.contains("on")) pull(); else Object.keys(items).forEach(function (id) { if (!items[id].synced) enqueue(id); }); }, 30000);
  }

  async function boot() {
    // Device-owned files remain available. Candidate cloud operations
    // require the fixed Code transport; boot never grants raw data authority.
    var tries = 0; while (!mount() && tries++ < 50) await new Promise(function (r) { setTimeout(r, 100); });
    if (!$("scrCode")) { console.warn("[code] couldn't mount the Code tab"); return; }
    storageReady = openDb().then(async function (opened) {
      db = opened; syncErr = "";
      legacyCount = await tx("readonly", function (st) { return st.count(); }, STORE);
      paintOwner();
    }).catch(function () { syncErr = "This browser could not open Code storage. Reload to retry; existing files are kept."; paintOwner(); });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    paintTree(); paintViewer();
    readyToRefresh = true; paintOwner(); window.addEventListener("wf-client-change", watchAuth); watchAuth();
    setInterval(watchAuth, 150);
    window.__wfCode = { zipBlob: zipBlob, files: function () { return all("file").length; }, folders: function () { return all("folder").length; }, pull: pull,
      owner: function () { return ownerReady && currentScope ? currentScope.owner : ""; },
      add: function (name, text, dirs) { return importList([{ name: name, size: text.length, read: function () { return Promise.resolve(text); }, dirs: dirs || [] }], sel.folder); } };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
