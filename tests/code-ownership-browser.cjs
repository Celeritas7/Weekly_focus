/* C1: shipped Code module, real IndexedDB, synthetic accounts and cloud only. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'http://localhost:41783';
const WAIT = 10000;
const clone = value => structuredClone(value);
const canonical = value => Array.isArray(value) ? '['+value.map(canonical).join(',')+']' : value && typeof value==='object' ? '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}' : JSON.stringify(value);
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sorted = records => records.slice().sort((a, b) => (a.owner || '').localeCompare(b.owner || '') || a.id.localeCompare(b.id));
const record = (owner, id, code, extra = {}) => ({
  owner, id, kind: 'file', name: id + '.txt', folder: '', lang: 'Text', code,
  vers: [], c: 1000, u: 1000, del: false, synced: true, ...extra
});
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function bounded(promise, message, ms = WAIT) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]); }
  finally { clearTimeout(timer); }
}

class Cloud {
  constructor() { this.rows = new Map(); this.shares = new Map(); this.requests = []; this.holds = []; this.losses=[]; }
  key(owner, key) { return owner + ':' + key; }
  file(owner, id, code, extra = {}) {
    const r = record(owner, id, code, extra), { owner: _, id: __, synced: ___, ...payload } = r;
    this.rows.set(this.key(owner, 'code:' + id), { user_id: owner, board_id: 'wf-code', item_key: 'code:' + id,
      payload, updated_at: new Date(r.u).toISOString() });
  }
  hold(predicate) {
    const hit = deferred(), release = deferred();
    const hold = { predicate, hit, release, used: false };
    this.holds.push(hold);
    return { get seen() { return bounded(hit.promise, 'Expected held cloud request was not made'); }, release: () => release.resolve() };
  }
  lose(predicate) { this.losses.push(predicate); }
  respond(req) {
    const owner = /^Bearer token-(.+)$/.exec(req.authorization || '')?.[1];
    if (!owner) return { error: { message: 'Synthetic missing authentication' } };
    if ((req.row && req.row.user_id !== owner) || (req.filters.user_id && req.filters.user_id !== owner)) {
      return { error: { message: 'Synthetic account mismatch' } };
    }
    if (req.table === 'weekly_focus_entries') {
      if (req.method === 'upsert') {
        assert.equal(req.ignoreDuplicates,true,'Code creation must be insert-only');
        assert.equal(req.row.board_id,'wf-code');
        const key=this.key(owner,req.row.item_key);
        if(this.rows.has(key))return {data:null};
        this.rows.set(key,clone(req.row));return {data:clone(req.row)};
      }
      if(req.method==='update'){
        assert.equal(req.filters.user_id,owner);assert.equal(req.filters.board_id,'wf-code');
        const key=this.key(owner,req.filters.item_key),old=this.rows.get(key);
        assert('updated_at' in req.filters && 'payload->>codeRevision' in req.filters,'Code update must be conditional');
        if(!old||old.updated_at!==req.filters.updated_at||
          (old.payload.codeRevision??null)!==req.filters['payload->>codeRevision']||
          ('payload' in req.filters&&canonical(old.payload)!==canonical(JSON.parse(req.filters.payload))))return {data:null};
        if(req.filters['payload->>codeRevision']===null)assert('payload' in req.filters,'Legacy update needs exact JSONB equality');
        const next={...old,...clone(req.values)};this.rows.set(key,next);return {data:clone(next)};
      }
      const rows = [...this.rows.values()].filter(r => r.user_id === owner && (!req.filters.board_id || r.board_id === req.filters.board_id))
        .filter(r => !req.filters.item_key || r.item_key === req.filters.item_key)
        .filter(r => !req.after || r.item_key > req.after).sort((a, b) => a.item_key.localeCompare(b.item_key));
      if (req.single) return { data: clone(rows[0] || null) };
      return { data: clone(rows.slice(0, req.limit || 100).map(r => req.columns === 'item_key,updated_at,code_revision:payload->>codeRevision'
        ? { item_key: r.item_key, updated_at: r.updated_at, code_revision:r.payload.codeRevision??null } : r)) };
    }
    if (req.table === 'wf_code_shares') {
      if (req.method === 'upsert') { this.shares.set(this.key(owner, req.row.folder_id), clone(req.row)); return {}; }
      return { data: clone([...this.shares.values()].filter(r => r.user_id === owner)) };
    }
    throw new Error('Unexpected synthetic table: ' + req.table);
  }
  async route(route) {
    const req = { ...route.request().postDataJSON(), authorization: route.request().headers().authorization || '' };
    this.requests.push(req);
    // Snapshot the server result before delaying its reply, including a committed write.
    const response = this.respond(req);
    const hold = this.holds.find(h => !h.used && h.predicate(req));
    if (hold) { hold.used = true; hold.hit.resolve(req); await hold.release.promise; }
    try {
      const lost=this.losses.findIndex(p=>p(req));
      if(lost>=0){this.losses.splice(lost,1);await route.abort('failed');return;}
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) });
    }
    catch (e) { if (!/closed|handled|canceled|cancelled|Invalid InterceptionId/i.test(e.message)) throw e; }
  }
  assertOwners() {
    for (const req of this.requests) {
      assert.match(req.authorization, /^Bearer token-[AB]$/, 'every cloud request has a synthetic owner credential');
      assert.equal(req.explicitAuthorization, req.authorization, 'request credentials are pinned before dispatch');
      const owner = req.authorization.slice('Bearer token-'.length);
      if (req.row) assert.equal(req.row.user_id, owner, 'write row and credential belong to the same account');
      if (req.filters.user_id) assert.equal(req.filters.user_id, owner, 'read filter and credential belong to the same account');
    }
  }
  releaseAll() { this.holds.forEach(h => h.release.resolve()); }
}

async function fixture(browser, { owner = 'A', holdInitial = false, legacy = [], owned = [], cloud = new Cloud(), width = 390, offline = false, sdkMode = '', persistedSession = null, lastUid = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', acceptDownloads: true });
  const errors = [], routes = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) { errors.push('Unexpected external request: ' + url.origin); return route.abort(); }
    if (url.pathname === '/__cloud') { const job = cloud.route(route); routes.push(job); return job; }
    if (url.pathname === '/seed') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Synthetic storage seed</title>' });
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/wf-code-browser.css"><section id="scrChats"></section><div class="htabbar"></div><script src="/js/wf-code-hl.js"></script><script src="/js/wf-zip.js"></script><script src="/js/wf-code.js"></script>' });
    if (!['/css/wf-code-browser.css', '/js/wf-code-hl.js', '/js/wf-zip.js', '/js/wf-code.js'].includes(url.pathname)) {
      errors.push('Unexpected fixture asset: ' + url.pathname); return route.abort();
    }
    return route.fulfill({ contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', body: fs.readFileSync(path.join(ROOT, url.pathname)) });
  });
  await context.addInitScript(({ owner, holdInitial }) => {
    window.__fixtureAuthDiagnostics = { onlineAtInit: navigator.onLine, checks: [], events: [] };
    const stored = localStorage.getItem('fixture:owner');
    let current = stored === null ? owner : JSON.parse(stored), callbacks = [], firstSession = true, heldNextSession = null;
    const session = id => id ? { user: { id, email: id + '@example.invalid' }, access_token: 'token-' + id,
      refresh_token: 'synthetic-' + id, expires_at: Math.floor(Date.now() / 1000) + 3600 } : null;
    window.__fixtureAuth = {
      switch(id, event) {
        window.__fixtureAuthDiagnostics.events.push({ event: event || (id ? 'SIGNED_IN' : 'SIGNED_OUT'), owner: id, online: navigator.onLine });
        window.__fixtureAuthDiagnostics.events = window.__fixtureAuthDiagnostics.events.slice(-10);
        current = id; localStorage.setItem('fixture:owner', JSON.stringify(id));
        for (const cb of callbacks) cb(event || (id ? 'SIGNED_IN' : 'SIGNED_OUT'), session(id));
      },
      holdSessionOnce(owner) { heldNextSession = { owner }; delete window.__releaseHeldSession; },
      setMode(mode) { localStorage.setItem('fixture:sdk-mode', mode); },
      emitNull(event) { for (const cb of callbacks) cb(event, null); },
      session, callbacks: () => callbacks.length
    };
    function query(table) {
      const q = { table, method: 'select', filters: {}, headers: {}, columns: '*', limit: 100 };
      let result;
      const builder = {
        select(columns) { q.columns = columns; return this; },
        upsert(row,options={}) { q.method = 'upsert'; q.row = structuredClone(row); q.ignoreDuplicates=!!options.ignoreDuplicates; return this; },
        update(values) { q.method='update';q.values=structuredClone(values);return this; },
        is(k,v) { q.filters[k]=v;return this; },
        eq(k, v) { q.filters[k] = v; return this; },
        order() { return this; },
        limit(n) { q.limit = n; return this; },
        gt(k, v) { q.after = v; return this; },
        maybeSingle() { q.single = true; return this; },
        setHeader(k, v) { q.headers[k.toLowerCase()] = v; return this; },
        // Deliberately permit a response after cancellation, as a response already
        // delivered by the network may race an account change. Generation guards
        // must still reject the response; cancellation alone is not the proof.
        abortSignal(signal) { q.signal = signal; return this; },
        then(resolve, reject) {
          if (!result) result = Promise.resolve().then(() => {
            const explicitAuthorization = q.headers.authorization || '';
            const authorization = explicitAuthorization || (current ? 'Bearer token-' + current : '');
            const { signal, headers, ...body } = q;
            return fetch('/__cloud', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: authorization },
              body: JSON.stringify({ ...body, explicitAuthorization }) }).then(r => r.json());
          });
          return result.then(resolve, reject);
        }
      };
      return builder;
    }
    window.__wfSb = {
      auth: {
        onAuthStateChange(cb) { callbacks.push(cb); return { data: { subscription: { unsubscribe() { callbacks = callbacks.filter(x => x !== cb); } } } }; },
        getSession() {
          const mode = localStorage.getItem('fixture:sdk-mode');
          window.__fixtureAuthDiagnostics.checks.push({ mode, owner: current, online: navigator.onLine, initial: firstSession });
          window.__fixtureAuthDiagnostics.checks = window.__fixtureAuthDiagnostics.checks.slice(-10);
          const captured = mode === 'null' ? null : session(current);
          if (heldNextSession) {
            const held = session(heldNextSession.owner); heldNextSession = null;
            return new Promise(resolve => { window.__releaseHeldSession = () => resolve({ data: { session: held } }); });
          }
          if (holdInitial && firstSession) {
            firstSession = false;
            return new Promise(resolve => { window.__resolveInitialSession = () => resolve({ data: { session: captured } }); });
          }
          firstSession = false;
          if (mode === 'error') return Promise.reject(new Error('Synthetic offline session refresh failure'));
          return Promise.resolve({ data: { session: captured } });
        }
      }, from: query
    };
    const completed = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...completed,
      set(handler) {
        completed.set.call(this, typeof handler !== 'function' ? handler : function (event) {
          if (window.__holdNextOwnedCommit && this.mode === 'readwrite' && this.objectStoreNames.contains('owned-snips')) {
            window.__holdNextOwnedCommit = false;
            window.__releaseOwnedCommit = () => handler.call(this, event);
          } else handler.call(this, event);
        });
      }
    });
    const fileText = File.prototype.text;
    File.prototype.text = function () {
      const value = fileText.call(this);
      if (!window.__holdNextFileRead) return value;
      window.__holdNextFileRead = false;
      return new Promise((resolve, reject) => { window.__releaseFileRead = () => value.then(resolve, reject); });
    };
  }, { owner, holdInitial });
  const page = await context.newPage(); page.setDefaultTimeout(WAIT); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', dialog => dialog.accept());
  await page.goto(ORIGIN + '/seed');
  if (legacy.length || owned.length) await page.evaluate(async ({ legacy, owned }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('wf-code', owned.length ? 2 : 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('snips', { keyPath: 'id' });
        if (owned.length) { const store = req.result.createObjectStore('owned-snips', { keyPath: ['owner', 'id'] }); store.createIndex('owner', 'owner'); }
      };
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    const stores = owned.length ? ['snips', 'owned-snips'] : ['snips'];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      legacy.forEach(r => tx.objectStore('snips').put(r)); owned.forEach(r => tx.objectStore('owned-snips').put(r));
      tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error);
    }); db.close();
    if (legacy.length) {
      localStorage.setItem('wfc_sel', JSON.stringify({ folder: 'legacy-folder', file: 'legacy-unsent' }));
      localStorage.setItem('wfc_openf', JSON.stringify({ 'legacy-folder': 1 }));
    }
  }, { legacy, owned });
  await page.evaluate(({ sdkMode, persistedSession, lastUid }) => {
    localStorage.setItem('fixture:sdk-mode', sdkMode);
    if (persistedSession) localStorage.setItem('wf2_sb_auth', JSON.stringify(persistedSession));
    if (lastUid) localStorage.setItem('wf2_last_uid', lastUid);
  }, { sdkMode, persistedSession, lastUid });
  if (offline) {
    await context.setOffline(true);
    // Require actual browser offline state before app boot. Routing synthetic
    // assets successfully does not prove navigator.onLine was emulated.
    await page.waitForFunction(() => navigator.onLine === false);
  }
  await page.goto(ORIGIN + '/');
  if (offline) {
    const state = await page.evaluate(() => ({ atInit: window.__fixtureAuthDiagnostics.onlineAtInit, current: navigator.onLine }));
    assert.equal(state.atInit, false, 'cold-offline app must begin with the browser reporting offline');
    assert.equal(state.current, false, 'cold-offline app must remain in actual browser offline state');
  }
  await page.waitForFunction(() => window.__wfCode && typeof window.__wfCode.owner === 'function');
  async function ready(id) {
    try { await page.waitForFunction(id => window.__wfCode.owner() === (id || ''), id); }
    catch (error) {
      const diagnostics = await bounded(page.evaluate(async () => {
        let saved, savedError;
        const raw = localStorage.getItem('wf2_sb_auth');
        try { saved = JSON.parse(raw || 'null'); } catch (error) { savedError = error.message; }
        const state = {
          online: navigator.onLine, owner: window.__wfCode?.owner(), files: window.__wfCode?.files(),
          status: document.getElementById('wfcOwnerStatus')?.textContent,
          savedSession: { present: raw !== null, owner: saved?.user?.id || '', refreshPresent: !!saved?.refresh_token,
            expiresAt: saved?.expires_at, parseError: savedError },
          sdkMode: localStorage.getItem('fixture:sdk-mode'), auth: window.__fixtureAuthDiagnostics,
          rememberedOwner: localStorage.getItem('wf2_last_uid'), stores: []
        };
        const databases = await indexedDB.databases();
        const existing = databases.find(db => db.name === 'wf-code');
        if (!existing) { state.databaseMissing = true; return state; }
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open('wf-code'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
        });
        try {
          state.databaseVersion = db.version;
          for (const name of db.objectStoreNames) {
            const store = db.transaction(name).objectStore(name);
            const summary = { name, keyPath: store.keyPath, indexes: [...store.indexNames] };
            summary.count = await new Promise((resolve, reject) => { const req = store.count(); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
            state.stores.push(summary);
          }
        } finally { db.close(); }
        return state;
      }), 'Owner readiness diagnostics exceeded 2 seconds', 2000).catch(error => ({ diagnosticError: error.message }));
      console.error('C1 owner readiness diagnostics ' + JSON.stringify({ expected: id || '', configuredOffline: offline,
        browserVersion: browser.version(), ...diagnostics, pageErrors: errors.slice(-10), cloudRequests: cloud.requests.length }));
      throw error;
    }
  }
  async function change(id, event) { await page.evaluate(({ id, event }) => window.__fixtureAuth.switch(id, event), { id, event }); await ready(id); }
  async function read(store = 'owned-snips') {
    return page.evaluate(store => new Promise((resolve, reject) => {
      const req = indexedDB.open('wf-code');
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(store)) { db.close(); return resolve([]); }
        const tx = db.transaction(store), r = tx.objectStore(store).getAll();
        tx.oncomplete = () => { db.close(); resolve(r.result); }; tx.onabort = tx.onerror = () => reject(tx.error);
      }; req.onerror = () => reject(req.error);
    }), store);
  }
  async function saved(predicate) {
    const until = Date.now() + WAIT;
    for (;;) { const values = await read(); if (predicate(values)) return values; if (Date.now() > until) throw new Error('Owned records did not reach the expected state'); await new Promise(r => setTimeout(r, 30)); }
  }
  return { page, context, cloud, errors, ready, change, read, saved,
    async close() { cloud.releaseAll(); await context.close(); await Promise.allSettled(routes); assert.deepEqual(errors, []); cloud.assertOwners(); }
  };
}

async function add(page, name, text, dirs = []) { await page.evaluate(({ name, text, dirs }) => window.__wfCode.add(name, text, dirs), { name, text, dirs }); }
async function noFiles(page) { assert.equal(await page.evaluate(() => window.__wfCode.files()), 0); assert.equal(await page.locator('.wfc-file').count(), 0); }
async function eventually(predicate, message) {
  const until = Date.now() + WAIT;
  while (!predicate()) { if (Date.now() > until) throw new Error(message); await new Promise(r => setTimeout(r, 30)); }
}
const scenarios = [];
function scenario(name, run) { scenarios.push({ name, run }); }

scenario('legacy records remain exact and recovery exports preserve versions and device-only content', async browser => {
  const legacy = [
    { id: 'legacy-folder', kind: 'folder', name: 'Legacy folder', parent: '', c: 11, u: 12, synced: false },
    { id: 'legacy-unsent', kind: 'file', title: 'Unsent legacy title', folder: 'legacy-folder', code: 'UNSENT LEGACY',
      vers: [{ code: 'OLDER LEGACY', u: 3, lang: 'Python', unknownVersionField: { keep: true } }], c: 4, u: 5, synced: false, custom: ['preserve', 1] },
    { id: 'legacy-large', kind: 'file', name: 'device-only.txt', folder: '', code: 'L'.repeat(8 * 1024 * 1024 + 1),
      vers: [{ code: 'large previous copy', u: 2 }], cloudErr: 'Over 8 MB · device only', c: 2, u: 6, synced: false },
    { id: 'legacy-deleted', kind: 'file', name: 'deleted.txt', code: '', vers: [], del: true, u: 7, synced: false }
  ];
  const f = await fixture(browser, { legacy });
  try {
    await f.ready('A'); await noFiles(f.page);
    assert.equal(digest(sorted(await f.read('snips'))), digest(sorted(legacy)), 'legacy storage is byte-for-byte equivalent JSON');
    assert.deepEqual(await f.read(), []);
    assert(await f.page.locator('#wfcRecovery').isVisible());
    await f.page.locator('#wfcRecovery summary').click();
    const downloadPromise = f.page.waitForEvent('download'); await f.page.click('#wfcExportLegacy');
    const download = await downloadPromise, exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(digest(sorted(exported.records)), digest(sorted(legacy)), 'recovery export includes every original record and version');
    assert.equal(exported.format, 'weekly-focus-code-legacy-recovery');
    assert.equal(exported.version, 1);
    assert.equal(exported.navigation.selection, JSON.stringify({ folder: 'legacy-folder', file: 'legacy-unsent' }));
    assert.equal(exported.navigation.expanded, JSON.stringify({ 'legacy-folder': 1 }));
    await f.change('B'); await noFiles(f.page);
    assert.equal(digest(sorted(await f.read('snips'))), digest(sorted(legacy)));
    assert.deepEqual(await f.read(), []);
    assert.equal(f.cloud.requests.filter(r => r.method === 'upsert').length, 0, 'unassigned legacy records are never uploaded');
    fs.mkdirSync(path.join(ROOT, 'test-results'), { recursive: true });
    await f.page.screenshot({ path: path.join(ROOT, 'test-results/code-ownership-legacy-recovery.png') });
  } finally { await f.close(); }
});

scenario('offline A to B to A keeps same-ID files, versions and pending uploads with their owner across reload', async browser => {
  const owned = [record('A', 'same', 'A original', { name: 'shared-name.txt', vers: [{ code: 'A older', u: 1, lang: 'Text' }] }),
    record('B', 'same', 'B original', { name: 'shared-name.txt', vers: [{ code: 'B older', u: 1, lang: 'Text' }] })];
  const cloud=new Cloud();for(const row of owned)cloud.file(row.owner,row.id,row.code,{name:row.name,vers:row.vers});
  const f = await fixture(browser, { owned,cloud });
  try {
    await f.ready('A'); await f.context.setOffline(true);
    await f.page.evaluate(() => { window.__pendingAdd = window.__wfCode.add('shared-name.txt', 'A offline revision'); });
    await f.page.click('[data-dup="replace"]'); await f.page.evaluate(() => window.__pendingAdd);
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.id === 'same' && r.code === 'A offline revision' && !r.synced));
    await f.change('B');
    await f.page.locator('.wfc-file').click(); assert.match(await f.page.locator('#wfcLines').innerText(), /B original/);
    assert(!((await f.page.locator('#scrCode').innerText()).includes('A offline revision')));
    await f.change('A'); await f.page.reload(); await f.ready('A');
    const before = await f.read(), a = before.find(r => r.owner === 'A'), b = before.find(r => r.owner === 'B');
    assert.equal(a.code, 'A offline revision'); assert.deepEqual(a.vers.map(v => v.code), ['A original', 'A older']);
    assert.equal(a.synced, false); assert.equal(b.code, 'B original'); assert.deepEqual(b.vers.map(v => v.code), ['B older']);
    await f.context.setOffline(false);
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.id === 'same' && r.synced));
    const writes = f.cloud.requests.filter(r => r.method === 'upsert'||r.method==='update');
    assert(writes.some(r => r.method==='update'&&r.filters.user_id === 'A' && r.values.payload.code === 'A offline revision'));
    assert(!writes.some(r => (r.row?.user_id||r.filters.user_id) === 'B'));
  } finally { await f.close(); }
});

scenario('an owned device-only file and its history survive switching and offline reload without upload', async browser => {
  const large = record('A', 'device-only', 'D'.repeat(8 * 1024 * 1024 + 1), { synced: false,
    cloudErr: 'Over 8 MB · device only', vers: [{ code: 'A device-only older copy', u: 3, lang: 'Text' }] });
  const f = await fixture(browser, { owned: [large] });
  try {
    await f.ready('A'); assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    await f.change('B'); await noFiles(f.page); await f.context.setOffline(true);
    await f.change('A'); await f.page.reload(); await f.ready('A');
    assert.equal(digest(sorted(await f.read())), digest([large]));
    assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    assert(!f.cloud.requests.some(r => r.method === 'upsert'), 'a device-only file is never uploaded by either account');
  } finally { await f.close(); }
});

scenario('a delayed local commit callback cannot enqueue the A draft under B', async browser => {
  const f = await fixture(browser);
  try {
    await f.ready('A'); await f.page.evaluate(() => { window.__holdNextOwnedCommit = true; });
    await add(f.page, 'delayed-commit.txt', 'A local commit draft');
    await f.page.waitForFunction(() => !!window.__releaseOwnedCommit); await f.change('B');
    await f.page.evaluate(() => window.__releaseOwnedCommit()); await noFiles(f.page);
    await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 350)));
    assert(!f.cloud.requests.some(r => r.method === 'upsert' && r.row.user_id === 'B'));
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A local commit draft');
    await f.change('A'); await f.saved(rows => rows.some(r => r.owner === 'A' && r.synced));
    assert(f.cloud.requests.some(r => r.method === 'upsert' && r.row.user_id === 'A'));
  } finally { await f.close(); }
});

scenario('an upload reply arriving during B cannot expose or overwrite A work in B', async browser => {
  const cloud = new Cloud(), hold = cloud.hold(r => r.method === 'upsert' && r.row.user_id === 'A');
  const f = await fixture(browser, { cloud });
  try {
    await f.ready('A'); await add(f.page, 'A-held.txt', 'A held upload'); await hold.seen;
    await f.change('B'); await noFiles(f.page);
    await f.context.setOffline(true); await add(f.page, 'B-draft.txt', 'B pending draft');
    const bBefore = (await f.saved(rows => rows.some(r => r.owner === 'B'))).filter(r => r.owner === 'B');
    hold.release();
    await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    assert.deepEqual((await f.read()).filter(r => r.owner === 'B'), bBefore);
    assert(!((await f.page.locator('#scrCode').innerText()).includes('A-held.txt')));
    await f.change('A');
    const rows = await f.read(); assert.equal(rows.find(r => r.owner === 'A').code, 'A held upload');
    assert.equal(rows.find(r => r.owner === 'B').code, 'B pending draft');
  } finally { await f.close(); }
});

scenario('a stale initial session cannot undo a newer sign-out or B sign-in', async browser => {
  for (const next of [null, 'B']) {
    const f = await fixture(browser, { owner: 'A', holdInitial: true });
    try {
      await f.page.waitForFunction(() => !!window.__resolveInitialSession && window.__fixtureAuth.callbacks() > 0);
      assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), '');
      assert(await f.page.locator('#wfcAdd').isDisabled());
      await f.change(next); await f.page.evaluate(() => window.__resolveInitialSession());
      await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
      assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), next || '');
      await noFiles(f.page);
      if (!next) assert(await f.page.locator('#wfcAdd').isDisabled());
      assert(!f.cloud.requests.some(r => r.authorization === 'Bearer token-A'));
    } finally { await f.close(); }
  }
});

scenario('late A metadata and detail responses cannot overwrite B with colliding file IDs', async browser => {
  for (const stage of ['metadata', 'detail']) {
    const cloud = new Cloud(); cloud.file('A', 'same', 'A cloud secret', { name: 'A-secret.txt', u: 2000 });
    cloud.file('B', 'same', 'B cloud content', { name: 'B-public-to-B.txt', u: 2000 });
    const hold = cloud.hold(r => r.table === 'weekly_focus_entries' && r.authorization === 'Bearer token-A'
      && (stage === 'metadata' ? r.columns === 'item_key,updated_at,code_revision:payload->>codeRevision' : r.single));
    const f = await fixture(browser, { cloud });
    try {
      await f.ready('A'); await hold.seen; await f.change('B');
      await f.saved(rows => rows.some(r => r.owner === 'B' && r.id === 'same'));
      const bBefore = (await f.read()).filter(r => r.owner === 'B'); hold.release();
      await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
      assert.deepEqual((await f.read()).filter(r => r.owner === 'B'), bBefore);
      assert(!((await f.page.locator('#scrCode').innerText()).includes('A-secret')));
      await f.page.locator('.wfc-file').click(); assert.match(await f.page.locator('#wfcLines').innerText(), /B cloud content/);
    } finally { await f.close(); }
  }
});

scenario('A to B to A rejects an earlier A download after a newer local A edit', async browser => {
  const cloud = new Cloud(), owned = [record('A', 'same', 'A initial', { name: 'same.txt' })];
  cloud.file('A', 'same', 'A stale cloud reply', { name: 'same.txt', u: 2000 });
  const hold = cloud.hold(r => r.authorization === 'Bearer token-A' && r.single);
  const f = await fixture(browser, { cloud, owned });
  try {
    await f.ready('A'); await hold.seen; await f.change('B'); await f.context.setOffline(true); await f.change('A');
    await f.page.evaluate(() => { window.__pendingAdd = window.__wfCode.add('same.txt', 'A newer offline edit'); });
    await f.page.click('[data-dup="replace"]'); await f.page.evaluate(() => window.__pendingAdd);
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.code === 'A newer offline edit'));
    hold.release(); await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    const a = (await f.read()).find(r => r.owner === 'A');
    assert.equal(a.code, 'A newer offline edit'); assert.equal(a.synced, false); assert.equal(a.vers[0].code, 'A initial');
  } finally { await f.close(); }
});

scenario('a file read started in A finishes only in A after switching to B', async browser => {
  const f = await fixture(browser);
  try {
    await f.ready('A'); await f.context.setOffline(true);
    await f.page.evaluate(() => { window.__holdNextFileRead = true; });
    await f.page.setInputFiles('#wfcFiles', { name: 'held-import.txt', mimeType: 'text/plain', buffer: Buffer.from('A imported draft') });
    await f.page.waitForFunction(() => !!window.__releaseFileRead);
    await f.change('B'); await f.page.evaluate(() => window.__releaseFileRead());
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.name === 'held-import.txt'));
    await noFiles(f.page);
    assert(!(await f.read()).some(r => r.owner === 'B'));
    await f.change('A'); assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A imported draft');
  } finally { await f.close(); }
});

scenario('a file chooser opened in A retains its owner when the selection arrives during B', async browser => {
  const f = await fixture(browser);
  try {
    await f.ready('A'); await f.context.setOffline(true);
    await f.page.click('#wfcAdd');
    const chosen = f.page.waitForEvent('filechooser'); await f.page.click('#wfcPick'); const chooser = await chosen;
    await f.change('B');
    await chooser.setFiles({ name: 'A-picker-result.txt', mimeType: 'text/plain', buffer: Buffer.from('A chooser draft') });
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.name === 'A-picker-result.txt'));
    await noFiles(f.page); assert(!(await f.read()).some(r => r.owner === 'B'));
    await f.change('A'); assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A chooser draft');
  } finally { await f.close(); }
});

scenario('an interrupted duplicate choice preserves both A contents without assigning either to B', async browser => {
  const f = await fixture(browser, { owned: [record('A', 'old', 'A original duplicate', { name: 'duplicate.txt' })] });
  try {
    await f.ready('A'); await f.context.setOffline(true);
    await f.page.evaluate(() => { window.__pendingAdd = window.__wfCode.add('duplicate.txt', 'A incoming duplicate').then(() => { window.__importFinished = true; }); });
    await f.page.locator('[data-dup="replace"]').waitFor(); await f.change('B');
    await f.page.waitForFunction(() => window.__importFinished);
    await f.saved(rows => rows.filter(r => r.owner === 'A').length === 2); await noFiles(f.page);
    const rows = await f.read(); assert.deepEqual(rows.filter(r => r.owner === 'A').map(r => r.code).sort(), ['A incoming duplicate', 'A original duplicate']);
    assert(!rows.some(r => r.owner === 'B'));
    assert.equal(await f.page.locator('#wfcModal.on').count(), 0);
  } finally { await f.close(); }
});

scenario('sign-out clears file, upload and share displays while retaining owned drafts', async browser => {
  const cloud = new Cloud(); cloud.shares.set(cloud.key('A', ''), { user_id: 'A', folder_id: '', token: 'A-secret-share-token', enabled: true });
  const f = await fixture(browser, { cloud, width: 1100, owned: [record('A', 'secret', 'A code secret', { name: 'A-secret-file.txt', synced: false })] });
  try {
    await f.ready('A'); await eventually(() => cloud.requests.some(r => r.table === 'wf_code_shares'), 'share list was not requested');
    await f.page.waitForFunction(() => !!document.querySelector('.wfc-pub'));
    await f.context.setOffline(true);
    await f.page.locator('.wfc-file').click(); assert.match(await f.page.locator('#wfcLines').innerText(), /A code secret/);
    await f.page.click('[data-rmenu]'); await f.page.click('[data-fa="share"]');
    assert.match(await f.page.inputValue('#wfcShUrl'), /A-secret-share-token/);
    await f.change(null);
    assert(await f.page.locator('#wfcAdd').isDisabled()); await noFiles(f.page);
    const text = await f.page.locator('#scrCode').textContent();
    for (const secret of ['A-secret-file.txt', 'A code secret', 'A-secret-share-token']) assert(!text.includes(secret));
    assert.equal(await f.page.locator('#wfcName,#wfcShUrl').count(), 0);
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A code secret');
    await f.change('B'); await noFiles(f.page); assert.equal(await f.page.locator('.wfc-pub').count(), 0);
    fs.mkdirSync(path.join(ROOT, 'test-results'), { recursive: true });
    await f.page.screenshot({ path: path.join(ROOT, 'test-results/code-ownership-account-b.png') });
  } finally { await f.close(); }
});

scenario('a delayed A share-list reply cannot restore A links in B', async browser => {
  const cloud = new Cloud(); cloud.shares.set(cloud.key('A', ''), { user_id: 'A', folder_id: '', token: 'A-old-share-token', enabled: true });
  const hold = cloud.hold(r => r.table === 'wf_code_shares' && r.authorization === 'Bearer token-A');
  const f = await fixture(browser, { cloud, width: 1100 });
  try {
    await f.ready('A'); await hold.seen; await f.change('B'); hold.release();
    await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    assert.equal(await f.page.locator('.wfc-pub').count(), 0);
    await f.page.click('[data-rmenu]'); await f.page.click('[data-fa="share"]');
    assert.equal(await f.page.locator('#wfcShUrl').count(), 0);
    assert(!((await f.page.locator('#wfcModal').textContent()).includes('A-old-share-token')));
  } finally { await f.close(); }
});

scenario('offline cold reopen uses the saved A session when SDK refresh returns null or fails', async browser => {
  for (const sdkMode of ['null', 'error']) {
    const persistedSession = { user: { id: 'A' }, access_token: 'expired-synthetic-A', refresh_token: 'synthetic-refresh-A', expires_at: 1 };
    const owned = [record('A', 'same', 'A unsent offline content', { name: 'offline.txt', synced: false, vers: [{ code: 'A prior version', u: 1, lang: 'Text' }] }),
      record('B', 'same', 'B isolated content', { name: 'offline.txt', vers: [{ code: 'B prior version', u: 1, lang: 'Text' }] })];
    const f = await fixture(browser, { offline: true, sdkMode, persistedSession, owned });
    try {
      await f.ready('A'); assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
      await f.page.locator('.wfc-file').click(); assert.match(await f.page.locator('#wfcLines').innerText(), /A unsent offline content/);
      await f.page.evaluate(() => { window.__pendingAdd = window.__wfCode.add('offline.txt', 'A edited after cold offline reopen'); });
      await f.page.click('[data-dup="replace"]'); await f.page.evaluate(() => window.__pendingAdd);
      await f.saved(rows => rows.some(r => r.owner === 'A' && r.code === 'A edited after cold offline reopen'));
      await f.page.reload(); await f.ready('A');
      const rows = await f.read(), a = rows.find(r => r.owner === 'A'), b = rows.find(r => r.owner === 'B');
      assert.equal(a.code, 'A edited after cold offline reopen'); assert.equal(a.synced, false);
      assert.deepEqual(a.vers.map(v => v.code), ['A unsent offline content', 'A prior version']);
      assert.deepEqual(b, owned[1]);
      assert.equal(f.cloud.requests.length, 0, 'offline identity opens only device storage, with no cloud requests');
      await f.page.evaluate(() => window.__fixtureAuth.setMode('')); await f.change('A'); await f.context.setOffline(false);
      await f.saved(values => values.some(r => r.owner === 'A' && r.code === 'A edited after cold offline reopen' && r.synced));
      assert(f.cloud.requests.some(r => r.method === 'upsert' && r.row.user_id === 'A' && r.row.payload.code === a.code));
      assert(!f.cloud.requests.some(r => r.authorization === 'Bearer token-B'));
    } finally { await f.close(); }
  }
});

scenario('a session lookup crossing offline preserves the saved owner and its newly unsent edit', async browser => {
  const persistedSession = { user: { id: 'A' }, access_token: 'expired-synthetic-A', refresh_token: 'synthetic-refresh-A', expires_at: 1 };
  const f = await fixture(browser, { persistedSession, owned: [record('A', 'crossing', 'A before disconnection', {
    name: 'crossing.txt', vers: [{ code: 'A earlier version', u: 1, lang: 'Text' }] })] });
  try {
    await f.ready('A');
    await eventually(() => f.cloud.requests.some(r => r.table === 'wf_code_shares'), 'initial owner refresh did not finish');
    await f.page.evaluate(() => {
      window.__fixtureAuth.holdSessionOnce(null);
      window.__crossingPull = window.__wfCode.pull();
    });
    await f.page.waitForFunction(() => !!window.__releaseHeldSession);
    await f.context.setOffline(true); await f.page.waitForFunction(() => navigator.onLine === false);
    await f.page.evaluate(() => { window.__pendingAdd = window.__wfCode.add('crossing.txt', 'A unsent edit during disconnection'); });
    await f.page.click('[data-dup="replace"]'); await f.page.evaluate(() => window.__pendingAdd);
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.code === 'A unsent edit during disconnection' && !r.synced));
    const requestsBeforeReply = f.cloud.requests.length;
    await f.page.evaluate(() => { window.__releaseHeldSession(); return window.__crossingPull; });
    assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), 'A', 'null lookup after disconnect must retain the saved offline owner');
    assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    assert.match(await f.page.locator('#wfcLines').innerText(), /A unsent edit during disconnection/);
    const a = (await f.read()).find(r => r.owner === 'A');
    assert.equal(a.synced, false); assert.deepEqual(a.vers.map(v => v.code), ['A before disconnection', 'A earlier version']);
    assert.equal(f.cloud.requests.length, requestsBeforeReply, 'offline reply processing must not send cloud requests');
    assert(!f.cloud.requests.some(r => r.method === 'upsert'));
    await f.change('A'); await f.context.setOffline(false);
    await f.saved(rows => rows.some(r => r.owner === 'A' && r.synced && r.code === 'A unsent edit during disconnection'));
    assert(f.cloud.requests.some(r => r.method === 'upsert' && r.row.user_id === 'A' && r.row.payload.code === a.code));
    // The same fallback must not reopen A after an explicit sign-out while a
    // second request's null session result is still pending.
    await f.page.evaluate(() => window.__wfCode.pull());
    await f.page.evaluate(() => {
      window.__fixtureAuth.holdSessionOnce(null);
      window.__signedOutPull = window.__wfCode.pull();
    });
    await f.page.waitForFunction(() => !!window.__releaseHeldSession);
    await f.context.setOffline(true); await f.page.waitForFunction(() => navigator.onLine === false);
    await f.change(null); const requestsBeforeSignOutReply = f.cloud.requests.length;
    await f.page.evaluate(() => { window.__releaseHeldSession(); return window.__signedOutPull; });
    assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), ''); await noFiles(f.page);
    assert(await f.page.locator('#wfcAdd').isDisabled());
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A unsent edit during disconnection');
    assert.equal(f.cloud.requests.length, requestsBeforeSignOutReply);
  } finally { await f.close(); }
});

scenario('explicit offline sign-out blocks saved-session fallback and late null authentication results', async browser => {
  const persistedSession = { user: { id: 'A' }, refresh_token: 'synthetic-refresh-A', expires_at: 1 };
  for (const holdInitial of [false, true]) {
    const f = await fixture(browser, { offline: true, sdkMode: 'null', persistedSession, holdInitial,
      owned: [record('A', 'draft', 'A preserved signed-out draft', { synced: false })] });
    try {
      if (!holdInitial) await f.ready('A');
      else await f.page.waitForFunction(() => !!window.__resolveInitialSession && window.__fixtureAuth.callbacks() > 0);
      await f.change(null);
      if (holdInitial) await f.page.evaluate(() => window.__resolveInitialSession());
      await f.page.evaluate(() => { window.__fixtureAuth.emitNull('INITIAL_SESSION'); window.__fixtureAuth.emitNull('TOKEN_REFRESHED'); });
      await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
      assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), ''); await noFiles(f.page);
      assert(await f.page.locator('#wfcAdd').isDisabled());
      assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A preserved signed-out draft');
      assert.equal(await f.page.evaluate(() => localStorage.getItem('wf2_sb_auth')), JSON.stringify(persistedSession));
      assert.equal(f.cloud.requests.length, 0);
    } finally { await f.close(); }
  }
});

scenario('a remembered user ID without a saved session cannot unlock Code offline', async browser => {
  const f = await fixture(browser, { owner: null, offline: true, sdkMode: 'null', lastUid: 'A',
    owned: [record('A', 'remembered', 'A must remain locked', { synced: false })] });
  try {
    await f.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), ''); await noFiles(f.page);
    assert(await f.page.locator('#wfcAdd').isDisabled());
    assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A must remain locked');
    assert.equal(f.cloud.requests.length, 0);
  } finally { await f.close(); }
});

scenario('a stale request session cannot retire A after a newer same-owner authentication event', async browser => {
  for (const [staleOwner, event] of [[null, 'SIGNED_IN'], ['B', 'TOKEN_REFRESHED']]) {
    const f = await fixture(browser, { owned: [record('A', 'stable', 'A preserved current content', { name: 'A-stable.txt' })] });
    try {
      await f.ready('A');
      await eventually(() => f.cloud.requests.some(r => r.table === 'wf_code_shares'), 'initial owner refresh did not finish');
      await f.page.evaluate(staleOwner => {
        window.__fixtureAuth.holdSessionOnce(staleOwner);
        window.__heldPull = window.__wfCode.pull();
      }, staleOwner);
      await f.page.waitForFunction(() => !!window.__releaseHeldSession);
      await f.change('A', event);
      await f.page.evaluate(() => { window.__releaseHeldSession(); return window.__heldPull; });
      assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), 'A', 'older getSession cannot undo the newer same-owner auth event');
      assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
      assert.match(await f.page.locator('#wfcTree').innerText(), /A-stable.txt/);
      assert.equal((await f.read()).find(r => r.owner === 'A').code, 'A preserved current content');
      f.cloud.file('A', 'current-after-auth', 'A current request succeeds', { u: 2000 });
      await f.page.evaluate(() => window.__wfCode.pull());
      await f.saved(rows => rows.some(r => r.owner === 'A' && r.id === 'current-after-auth' && r.code === 'A current request succeeds'));
      assert.equal(await f.page.evaluate(() => window.__wfCode.owner()), 'A');
      assert(!f.cloud.requests.some(r => r.authorization === 'Bearer token-B'));
    } finally { await f.close(); }
  }
});

scenario('same-account token refresh retains the offline draft and resumes its owned upload', async browser => {
  const f = await fixture(browser);
  try {
    await f.ready('A'); await f.context.setOffline(true); await add(f.page, 'token-refresh.txt', 'A refresh draft');
    await f.saved(rows => rows.some(r => r.owner === 'A' && !r.synced));
    await f.change('A', 'TOKEN_REFRESHED');
    assert.equal(await f.page.evaluate(() => window.__wfCode.files()), 1);
    await f.context.setOffline(false); await f.saved(rows => rows.some(r => r.owner === 'A' && r.synced));
    assert(f.cloud.requests.some(r => r.method === 'upsert' && r.row.user_id === 'A' && r.row.payload.code === 'A refresh draft'));
  } finally { await f.close(); }
});

async function offlineReplace(f,name,code) {
  await f.context.setOffline(true);
  await f.page.waitForFunction(()=>navigator.onLine===false);
  await f.page.evaluate(({name,code})=>{window.pendingReplace=window.__wfCode.add(name,code);},{name,code});
  await f.page.click('[data-dup="replace"]');await f.page.evaluate(()=>window.pendingReplace);
  return (await f.saved(rows=>rows.some(r=>r.code===code&&!r.synced))).find(r=>r.code===code);
}
async function online(f) {await f.context.setOffline(false);await f.page.waitForFunction(()=>navigator.onLine===true);}
scenario('C7 two offline devices preserve both code bodies, histories and stable conflict identity after reload', async browser=>{
  const cloud=new Cloud();cloud.file('A','shared','base',{name:'shared.txt',codeRevision:'1'.repeat(32),vers:[{code:'older',u:1,lang:'Text'}]});
  const a=await fixture(browser,{cloud,width:1100}),b=await fixture(browser,{cloud});
  try{
    await a.ready('A');await b.ready('A');
    await a.saved(rows=>rows.some(r=>r.id==='shared'&&r.syncBase?.token==='1'.repeat(32)));
    await b.saved(rows=>rows.some(r=>r.id==='shared'&&r.syncBase?.token==='1'.repeat(32)));
    const x=await offlineReplace(a,'shared.txt','desktop change'),y=await offlineReplace(b,'shared.txt','phone change');
    assert.equal(x.syncBase.token,'1'.repeat(32));assert.equal(y.syncBase.token,x.syncBase.token);
    assert.notEqual(x.codeRevision,y.codeRevision);
    await b.page.reload();await b.ready('A');assert.equal((await b.read()).find(r=>r.id==='shared').codeRevision,y.codeRevision);
    await online(a);await a.saved(rows=>rows.some(r=>r.id==='shared'&&r.synced&&r.code==='desktop change'));
    const winner=clone(cloud.rows.get(cloud.key('A','code:shared')));
    cloud.lose(req=>req.method==='upsert'&&req.row.item_key==='code:conflict-'+y.codeRevision);
    await online(b);
    const id='conflict-'+y.codeRevision;
    await b.saved(rows=>rows.some(r=>r.id===id&&r.synced));
    assert.deepEqual(cloud.rows.get(cloud.key('A','code:shared')),winner);
    const both=(await b.read()).filter(r=>r.owner==='A');assert.equal(both.length,2);
    const conflict=both.find(r=>r.id===id);assert.equal(conflict.code,'phone change');
    assert.deepEqual(conflict.vers.map(v=>v.code),['base','older']);assert.equal(conflict.codeConflict.originId,'shared');
    assert.equal(both.find(r=>r.id==='shared').code,'desktop change');
    assert.deepEqual(cloud.rows.get(cloud.key('A','code:'+id)).payload.vers,conflict.vers);
    assert.equal(cloud.requests.filter(q=>q.method==='upsert'&&q.row.item_key==='code:'+id).length,1,'lost acknowledgment is recognized by original token');
    assert.match(await b.page.locator('#wfcOwnerStatus').textContent(),/1 preserved conflict copy/);
    await a.page.evaluate(()=>window.__wfCode.pull());
    await a.saved(rows=>rows.some(r=>r.id===id&&r.code==='phone change'));
    await b.context.setOffline(true);await b.page.reload();await b.ready('A');
    assert.equal((await b.read()).filter(r=>r.owner==='A').length,2);
    await b.change('B');await noFiles(b.page);await b.change('A');
    assert.equal(await b.page.evaluate(()=>window.__wfCode.files()),2);
  }finally{await a.close();await b.close();}
});
scenario('C7 simultaneous stale reads use atomic revision predicate, even with identical timestamps',async browser=>{
  const cloud=new Cloud();cloud.file('A','race','base',{name:'race.txt',codeRevision:'2'.repeat(32)});
  const a=await fixture(browser,{cloud}),b=await fixture(browser,{cloud});
  try{
    for(const f of [a,b]){await f.ready('A');await f.saved(rows=>rows.some(r=>r.id==='race'));}
    const x=await offlineReplace(a,'race.txt','first edit'),y=await offlineReplace(b,'race.txt','second edit');
    // Hold a stale row snapshot after the cloud has read it. The other
    // device then commits; resuming must get a zero-row conditional update.
    const stale=cloud.hold(req=>req.method==='select'&&req.single&&req.filters.item_key==='code:race');
    await online(b);await stale.seen;
    await online(a);await a.saved(rows=>rows.some(r=>r.id==='race'&&r.synced&&r.code==='first edit'));
    const winner=cloud.rows.get(cloud.key('A','code:race'));
    // A distinct revision is authoritative even if its timestamp equals the
    // original timestamp (legacy wall-clock collisions or skew).
    winner.updated_at=new Date(1000).toISOString();
    stale.release();
    await b.saved(rows=>rows.some(r=>r.id==='conflict-'+y.codeRevision&&r.synced));
    assert.equal(winner.payload.code,'first edit');
    assert.equal(cloud.rows.get(cloud.key('A','code:race')).payload.codeRevision,x.codeRevision);
    const rejected=cloud.requests.find(req=>req.method==='update'&&req.values.payload.code==='second edit');
    assert(rejected);assert.equal(rejected.filters['payload->>codeRevision'],'2'.repeat(32));
    assert.equal(cloud.rows.get(cloud.key('A','code:conflict-'+y.codeRevision)).payload.code,'second edit');
  }finally{await a.close();await b.close();}
});
scenario('C7 delete versus edit keeps remote file and local pre-delete history',async browser=>{
  const cloud=new Cloud();cloud.file('A','delete-me','old text',{name:'delete-me.txt',codeRevision:'3'.repeat(32),vers:[{code:'older',u:1,lang:'Text'}]});
  const a=await fixture(browser,{cloud,width:1100}),b=await fixture(browser,{cloud,width:1100});
  try{
    for(const f of [a,b]){await f.ready('A');await f.saved(rows=>rows.some(r=>r.id==='delete-me'));}
    await a.context.setOffline(true);await a.page.locator('.wfc-file').click();
    await a.page.click('[data-wfa="more"]');
    await a.page.click('[data-wfa="del"]'); // fixture already accepts confirmation dialogs
    const deleted=(await a.saved(rows=>rows.some(r=>r.id==='delete-me'&&r.del&&!r.synced))).find(r=>r.id==='delete-me');
    assert.equal(deleted.code,'old text');assert.deepEqual(deleted.vers.map(v=>v.code),['older']);
    await offlineReplace(b,'delete-me.txt','remote edited');await online(b);
    await b.saved(rows=>rows.some(r=>r.id==='delete-me'&&r.synced&&r.code==='remote edited'));
    await online(a);await a.saved(rows=>rows.some(r=>r.codeConflict?.action==='delete'&&r.synced));
    assert.equal(cloud.rows.get(cloud.key('A','code:delete-me')).payload.code,'remote edited');
    const preserved=(await a.read()).find(r=>r.codeConflict?.action==='delete');
    assert.equal(preserved.code,'old text');assert.deepEqual(preserved.vers.map(v=>v.code),['older']);assert(!preserved.del);
    assert.equal(preserved.id,'conflict-'+deleted.codeRevision);
  }finally{await a.close();await b.close();}
});
scenario('C7 old pending edit without a base is preserved rather than overwriting a cloud row',async browser=>{
  const cloud=new Cloud();cloud.file('A','legacy','cloud latest',{name:'legacy.txt'});
  const f=await fixture(browser,{cloud,owned:[record('A','legacy','old unsent draft',{name:'legacy.txt',synced:false,vers:[{code:'old base',u:1,lang:'Text'}]})]});
  try{
    await f.ready('A');await f.saved(rows=>rows.some(r=>r.codeConflict?.originId==='legacy'&&r.synced));
    assert.equal(cloud.rows.get(cloud.key('A','code:legacy')).payload.code,'cloud latest');
    const preserved=(await f.read()).find(r=>r.codeConflict?.originId==='legacy');
    assert.equal(preserved.code,'old unsent draft');assert.deepEqual(preserved.vers.map(v=>v.code),['old base']);
    assert(!cloud.requests.some(q=>q.method==='update'&&q.filters.item_key==='code:legacy'));
  }finally{await f.close();}
});


scenario('R1E cloud truncation and metadata refresh preserve full owned history across offline reopen',async browser=>{
  const cloud=new Cloud(),large='H'.repeat(8*1024*1024+1),version={code:large,u:1,lang:'Text',extension:{preserved:true}};
  const current=record('A','history','small current',{name:'history.txt',u:1000,codeRevision:'a'.repeat(32),vers:[version,{code:'small old',u:2,lang:'Text'}]});
  cloud.file('A','history','small current',{name:'history.txt',codeRevision:'a'.repeat(32),vers:[]});
  cloud.file('B','history','B current',{name:'B.txt',codeRevision:'b'.repeat(32)});
  const f=await fixture(browser,{cloud,owned:[current],width:1100});
  try{
    await f.ready('A');
    await eventually(()=>cloud.requests.some(q=>q.table==='wf_code_shares'),'initial refresh did not finish');
    cloud.file('A','history','small current',{name:'renamed.txt',u:2000,codeRevision:'c'.repeat(32),vers:[]});
    await f.page.evaluate(()=>window.__wfCode.pull());
    let a=(await f.saved(rows=>rows.some(r=>r.owner==='A'&&r.name==='renamed.txt'))).find(r=>r.owner==='A');
    assert.equal(a.vers.length,2);assert.equal(a.vers[0].code.length,large.length);assert(a.vers[0].extension.preserved);
    assert.equal(a.syncBase.token,'c'.repeat(32));
    assert(!cloud.requests.some(q=>q.method==='update'||q.method==='upsert'),'refresh must not publish local-only history');
    await f.context.setOffline(true);await f.page.reload();await f.ready('A');
    a=(await f.read()).find(r=>r.owner==='A');assert.equal(digest(a.vers[0]),digest(version));
    await f.change('B');await noFiles(f.page);await f.change('A');
    assert.equal((await f.read()).find(r=>r.owner==='A').vers.length,2);
    const edited=await offlineReplace(f,'renamed.txt','replacement small');
    assert.equal(edited.vers.length,3);assert.equal(digest(edited.vers[1]),digest(version));
    await online(f);
    a=(await f.saved(rows=>rows.some(r=>r.owner==='A'&&r.synced&&r.code==='replacement small'))).find(r=>r.owner==='A');
    assert.equal(a.vers.length,3);assert.equal(digest(a.vers[1]),digest(version));
    const remote=cloud.rows.get(cloud.key('A','code:history'));
    assert.equal(remote.payload.code,'replacement small');assert(Buffer.byteLength(JSON.stringify(remote.payload))<=8*1024*1024);
    assert(remote.payload.vers.length<a.vers.length);
    remote.payload.name='moved.txt';remote.payload.codeRevision='d'.repeat(32);
    remote.updated_at=new Date(Date.parse(remote.updated_at)+1).toISOString();
    await f.page.evaluate(()=>window.__wfCode.pull());
    a=(await f.saved(rows=>rows.some(r=>r.owner==='A'&&r.name==='moved.txt'))).find(r=>r.owner==='A');
    assert(a.vers.some(v=>v.extension?.preserved));assert.equal(a.syncBase.token,'d'.repeat(32));
    cloud.assertOwners();
  }finally{await f.close();}
});


scenario('R1E shrinking a device-only file retains large history through conflict-copy refresh',async browser=>{
  const cloud=new Cloud(),large='D'.repeat(8*1024*1024+1);
  const owned=[record('A','large','current large placeholder',{name:'large.txt',code:large,synced:false,
    cloudErr:'Over 8 MB · device only',vers:[{code:'earlier version',u:1,lang:'Text'}]})];
  const f=await fixture(browser,{cloud,owned});
  try{
    await f.ready('A');
    await eventually(()=>cloud.requests.some(q=>q.table==='wf_code_shares'),'initial refresh did not finish');
    assert(!cloud.requests.some(q=>q.method==='upsert'||q.method==='update'));
    const draft=await offlineReplace(f,'large.txt','small replacement');
    assert.equal(draft.vers[0].code.length,large.length);assert.equal(draft.vers[1].code,'earlier version');
    // Another device independently claimed this ID. C7 must preserve the
    // complete available local history, not adopt or overwrite that row.
    cloud.file('A','large','server winner',{name:'large.txt',u:2000,codeRevision:'e'.repeat(32)});
    await online(f);
    const id='conflict-'+draft.codeRevision;
    let copy=(await f.saved(rows=>rows.some(r=>r.id===id&&r.synced))).find(r=>r.id===id);
    assert.equal(copy.code,'small replacement');assert.equal(copy.vers[0].code.length,large.length);
    const row=cloud.rows.get(cloud.key('A','code:'+id));
    assert.equal(row.payload.code,'small replacement');assert.equal(row.payload.vers.length,0);
    assert.equal(cloud.rows.get(cloud.key('A','code:large')).payload.code,'server winner');
    row.payload.name='renamed conflict.txt';row.payload.codeRevision='f'.repeat(32);
    row.updated_at=new Date(Date.parse(row.updated_at)+1).toISOString();
    await f.page.evaluate(()=>window.__wfCode.pull());
    copy=(await f.saved(rows=>rows.some(r=>r.id===id&&r.name==='renamed conflict.txt'))).find(r=>r.id===id);
    assert.equal(copy.codeConflict.originId,'large');assert.equal(copy.vers[0].code.length,large.length);
    assert.equal(copy.vers[1].code,'earlier version');assert.equal(copy.syncBase.token,'f'.repeat(32));
    await f.context.setOffline(true);await f.page.reload();await f.ready('A');
    copy=(await f.read()).find(r=>r.id===id);
    assert.equal(copy.vers[0].code.length,large.length);assert.equal(copy.vers[1].code,'earlier version');
    cloud.assertOwners();
  }finally{await f.close();}
});

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] });
  let completed = 0;
  try {
    for (const { name, run } of scenarios) {
      if (process.env.WF_CODE_CASE && !name.includes(process.env.WF_CODE_CASE)) continue;
      await bounded(run(browser), 'Scenario exceeded 30 seconds: ' + name, 30000); completed++; console.log('PASS ' + name);
    }
    assert(completed > 0, 'at least one C1 scenario ran');
    console.log('PASS ' + completed + ' Code ownership browser scenarios; synthetic cloud only, real IndexedDB');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
