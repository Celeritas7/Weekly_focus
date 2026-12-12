// v210: folder delete choice (delete files / keep them in All code), Undo, and
// large legacy rows (no codeRevision, payload over 2 KB) that used to turn every
// delete into a "delete conflict" and reappear in All code.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

function boot() {
  const commits = [], requests = [], timers = [], els = {};
  let now = 5000;
  const copy = x => JSON.parse(JSON.stringify(x)), cloud = new Map();
  function el() {
    const e = { innerHTML: "", textContent: "", cls: new Set(), onclick: null, buttons: {},
      classList: { add: (...a) => a.forEach(x => e.cls.add(x)), remove: (...a) => a.forEach(x => e.cls.delete(x)) },
      querySelector(sel) { return e.buttons[sel] || (e.buttons[sel] = { focus() {}, onclick: null }); } };
    return e;
  }
  els.wfcToast = el(); els.wfcModal = el();
  const c = {
    document: { readyState: "loading", addEventListener() {}, removeEventListener() {}, getElementById: id => els[id] || null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: { onLine: true }, window: {}, Blob, TextEncoder, crypto: require("node:crypto").webcrypto,
    Date: class extends Date { static now() { return now; } },
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {}
  };
  c.window.__wfSb = { auth: { getSession: async () => ({ data: { session: { user: { id: "fixture" }, access_token: "t" } } }) },
    from() {
      const filters = {}; let values, row, method = "read";
      const b = { select() { return b; }, eq(k, v) { filters[k] = v; return b; }, is(k, v) { filters[k] = v; return b; }, maybeSingle() { return b; },
        upsert(r) { method = "insert"; row = copy(r); return b; }, update(p) { method = "update"; values = copy(p); return b; },
        setHeader() { return b; },
        then(resolve) {
          const key = row ? row.item_key : filters.item_key, old = cloud.get(key);
          if (method === "read") return resolve({ data: old ? copy(old) : null });
          requests.push({ method, filters: { ...filters } });
          if (method === "update") {
            // Apply the filters the way PostgREST would.
            const ok = old && filters.updated_at === old.updated_at &&
              (filters["payload->>codeRevision"] === null ? old.payload.codeRevision == null : old.payload.codeRevision === filters["payload->>codeRevision"]) &&
              (!("payload->>u" in filters) || String(old.payload.u) === filters["payload->>u"]) &&
              (!("payload" in filters) || JSON.stringify(old.payload) === filters.payload);
            if (!ok) return resolve({ data: null });
            row = { ...old, ...values };
          } else if (old) return resolve({ data: null });
          cloud.set(key, copy(row)); resolve({ data: copy(row) });
        } };
      return b;
    } };
  const source = fs.readFileSync("js/wf-code.js", "utf8").replace("  if (document.readyState", `
    put = r => new Promise(resolve => commits.push(resolve));
    db = {}; paintTreeSoon = function () {};
    authClient = window.__wfSb; ownerReady = true;
    currentScope = {owner:"fixture",items,queue,deviceState};
    globalThis.fixture = {save,items,remoteRecord,delFolder,applyFolderDelete,all,filesIn,applyFilesDelete,delPicked,pickFile,selAction,picked};
    if (document.readyState`);
  c.commits = commits;
  vm.runInNewContext(source, c);
  const flush = () => new Promise(r => setImmediate(r));
  async function settle() {
    for (let i = 0, idle = 0; i < 5000 && idle < 50; i++) {
      await new Promise(r => setTimeout(r, 0));
      if (commits.length) { commits.splice(0).forEach(f => f()); idle = 0; continue; }
      const t = timers.findIndex(x => x.delay !== 7000 && x.delay !== 2600);
      if (t >= 0) { const [x] = timers.splice(t, 1); now += x.delay; x.fn(); idle = 0; continue; }
      idle++;
    }
  }
  return { c, f: c.fixture, cloud, requests, els, settle, timers };
}

async function seed(t, recs) {
  for (const r of recs) {
    const key = (r.kind === "folder" ? "fold:" : "code:") + r.id, { id, ...p } = r;
    const row = { item_key: key, user_id: "fixture", board_id: "wf-code", updated_at: new Date(1000 + r.u).toISOString(), payload: p };
    t.cloud.set(key, row);
    t.f.items[id] = await t.f.remoteRecord(row, id, "fixture", r.kind);
  }
}
const big = "B".repeat(5000);
const legacyFile = (id, folder, u) => ({ id, kind: "file", name: id + ".js", folder, lang: "JavaScript", code: big + id, vers: [], c: 1, u, del: false });

test("delete folder and its files: large legacy files really get deleted, and Undo brings them back with their text", async () => {
  const t = boot();
  await seed(t, [{ id: "F", kind: "folder", name: "Old", parent: "", c: 1, u: 10, del: false },
    { id: "S", kind: "folder", name: "Sub", parent: "F", c: 1, u: 11, del: false },
    legacyFile("a", "F", 20), legacyFile("b", "S", 21), legacyFile("keepme", "", 22)]);
  t.f.applyFolderDelete("F", "all");
  await t.settle();
  for (const k of ["code:a", "code:b", "fold:F", "fold:S"]) assert.equal(t.cloud.get(k).payload.del, true, k + " deleted in cloud");
  assert.equal(t.cloud.get("code:keepme").payload.del, false);
  assert.equal([...t.cloud.keys()].filter(k => k.includes("conflict")).length, 0, "no conflict copies");
  assert.ok(t.requests.some(r => r.filters["payload->>u"] === "20"), "large legacy row guarded by its u stamp");
  assert.equal(t.f.filesIn("").map(r => r.id).join(), "keepme", "nothing new in All code");
  assert.equal(t.f.items.a.code, "", "synced delete clears the device copy");
  // Undo
  assert.match(t.els.wfcToast.innerHTML, /Undo/);
  t.els.wfcToast.buttons[".wfc-undo"].onclick();
  await t.settle();
  assert.equal(t.cloud.get("code:a").payload.del, false);
  assert.equal(t.cloud.get("code:a").payload.code, big + "a", "text restored");
  assert.equal(t.cloud.get("code:b").payload.folder, "S");
  assert.equal(t.cloud.get("fold:S").payload.del, false);
  assert.equal(t.f.filesIn("").map(r => r.id).join(), "keepme");
});

test("keep files: they move to All code with unique names, folders go, Undo puts them back", async () => {
  const t = boot();
  await seed(t, [{ id: "F", kind: "folder", name: "Old", parent: "", c: 1, u: 10, del: false },
    legacyFile("x", "F", 20), { ...legacyFile("y", "", 21), name: "x.js" }]);
  t.f.applyFolderDelete("F", "keep");
  await t.settle();
  assert.equal(t.cloud.get("fold:F").payload.del, true);
  assert.equal(t.cloud.get("code:x").payload.del, false);
  assert.equal(t.cloud.get("code:x").payload.folder, "");
  assert.equal(t.cloud.get("code:x").payload.name, "x (2).js");
  t.els.wfcToast.buttons[".wfc-undo"].onclick();
  await t.settle();
  assert.equal(t.cloud.get("fold:F").payload.del, false);
  assert.equal(t.cloud.get("code:x").payload.folder, "F");
  assert.equal(t.cloud.get("code:x").payload.name, "x.js");
});

test("the dialog offers delete / keep / cancel, and Cancel changes nothing", async () => {
  const t = boot();
  await seed(t, [{ id: "F", kind: "folder", name: "Old", parent: "", c: 1, u: 10, del: false }, legacyFile("x", "F", 20)]);
  t.f.delFolder("F");
  const m = t.els.wfcModal;
  assert.match(m.innerHTML, /data-fdel="all"[^>]*>Delete folder and 1 file/);
  assert.match(m.innerHTML, /data-fdel="keep"/);
  assert.match(m.innerHTML, /data-fdel="cancel"/);
  m.onclick({ target: { closest: () => ({ getAttribute: () => "cancel" }) } });
  await t.settle();
  assert.equal(t.f.items.F.del, false); assert.equal(t.f.items.x.del, false);
  assert.equal(t.requests.length, 0);
  t.f.delFolder("F");
  m.onclick({ target: { closest: () => ({ getAttribute: () => "all" }) } });
  await t.settle();
  assert.equal(t.cloud.get("code:x").payload.del, true);
});

test("v211: pick several files and delete them together, conflict copies included; Undo restores them", async () => {
  const t = boot();
  const rev = "c".repeat(32);
  await seed(t, [{ id: "F", kind: "folder", name: "Gone", parent: "", c: 1, u: 10, del: true },
    { id: "conflict-" + rev, kind: "file", name: "index (delete conflict cccccccccccc).html", folder: "F", lang: "HTML", code: big, vers: [], c: 1, u: 30, del: false,
      codeRevision: rev, codeConflict: { originId: "a", originName: "index.html", editRevision: rev, action: "delete" } },
    legacyFile("a", "F", 20), legacyFile("keep", "", 22)]);
  // Both orphans show in All code because their folder is gone.
  assert.equal(t.f.filesIn("").map(r => r.id).sort().join(), ["a", "conflict-" + rev, "keep"].sort().join());
  t.f.selAction("toggle");
  t.f.pickFile("a"); t.f.pickFile("conflict-" + rev);
  assert.equal(t.f.picked.size, 2);
  t.f.delPicked();
  const m = t.els.wfcModal;
  assert.match(m.innerHTML, /Delete 2 files/);
  m.onclick({ target: { closest: () => ({ getAttribute: () => "all" }) } });
  await t.settle();
  assert.equal(t.cloud.get("code:a").payload.del, true);
  assert.equal(t.cloud.get("code:conflict-" + rev).payload.del, true);
  assert.equal([...t.cloud.keys()].filter(k => k.includes("conflict-") && k !== "code:conflict-" + rev).length, 0, "no new conflict copies");
  assert.equal(t.f.filesIn("").map(r => r.id).join(), "keep");
  assert.equal(t.f.picked.size, 0);
  t.els.wfcToast.buttons[".wfc-undo"].onclick();
  await t.settle();
  assert.equal(t.cloud.get("code:a").payload.del, false);
  assert.equal(t.cloud.get("code:a").payload.code, big + "a");
  assert.equal(t.cloud.get("code:a").payload.folder, "", "folder is gone, so it comes back in All code");
  assert.equal(t.cloud.get("code:conflict-" + rev).payload.del, false);
});
