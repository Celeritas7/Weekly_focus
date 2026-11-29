// C2: real Code UI and IndexedDB; isolated origin and synthetic cloud writes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright");

const origin = "http://localhost:41784";
const nestedText = "offline text — 日本語";
const assets = new Set(["/css/wf-code-browser.css", "/js/wf-code-hl.js", "/js/wf-zip.js", "/js/wf-code.js"]);

// Independently inspect the stored ZIP's central directory, local headers,
// and exact file bytes. Do not use the application's ZIP writer to read it.
function readStoredZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  assert.equal(buf.readUInt16LE(eocd + 20), 0);
  const count = buf.readUInt16LE(eocd + 10);
  const start = buf.readUInt32LE(eocd + 16);
  assert.equal(start + buf.readUInt32LE(eocd + 12), eocd);
  const entries = new Map();
  let pos = start;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50);
    assert.equal(buf.readUInt16LE(pos + 10), 0, "stored ZIP method");
    const size = buf.readUInt32LE(pos + 24);
    assert.equal(buf.readUInt32LE(pos + 20), size);
    const nameLen = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    const local = buf.readUInt32LE(pos + 42);
    assert.equal(buf.readUInt32LE(local), 0x04034b50);
    assert.equal(buf.readUInt16LE(local + 8), 0);
    assert.equal(buf.readUInt32LE(local + 22), size);
    const localNameLen = buf.readUInt16LE(local + 26);
    assert.equal(buf.subarray(local + 30, local + 30 + localNameLen).toString("utf8"), name);
    const data = local + 30 + localNameLen + buf.readUInt16LE(local + 28);
    assert(data + size <= start, "file bytes are before the central directory");
    assert(!entries.has(name), "no duplicate ZIP paths");
    entries.set(name, buf.subarray(data, data + size));
    pos += 46 + nameLen + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  assert.equal(pos, eocd);
  return entries;
}

async function assertFolder(page, path) {
  const heading = page.locator(".wfc-folder-heading");
  await heading.waitFor();
  assert((await heading.innerText()).includes(path), "expected folder: " + path);
  assert.equal(await page.locator("[data-parent]").count(), path === "Folders" ? 0 : 1);
  assert.equal(await page.locator("#scrCode.wfc-viewing").count(), 0, "mobile shows folder list, not a file viewer");
}
async function assertFile(page, name, body) {
  await page.locator("#wfcName").waitFor();
  assert.equal(await page.inputValue("#wfcName"), name);
  assert.equal(await page.locator("#wfcLines .t").innerText(), body);
}
async function reloadCode(page, offline) {
  await page.reload();
  await page.waitForFunction(() => window.__wfCode && window.__wfCode.owner() === "fixture");
  assert.equal(await page.evaluate(() => window.fixtureOnlineAtInit), !offline);
  assert.equal(await page.evaluate(() => navigator.onLine), !offline);
}
async function downloadFolder(page) {
  await page.locator(".wfc-fold").filter({hasText: "example"}).locator("[data-fmenu]").click();
  const downloading = page.waitForEvent("download");
  await page.click("[data-fa=zip]");
  const download = await downloading;
  assert.equal(download.suggestedFilename(), "example.zip");
  assert.equal(await download.failure(), null);
  const entries = readStoredZip(fs.readFileSync(await download.path()));
  assert.deepEqual([...entries.keys()], ["example/", "example/child/", "example/child/nested.txt"]);
  assert.deepEqual(entries.get("example/"), Buffer.alloc(0));
  assert.deepEqual(entries.get("example/child/"), Buffer.alloc(0));
  assert.deepEqual(entries.get("example/child/nested.txt"), Buffer.from(nestedText, "utf8"));
}
async function ownedRows(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("wf-code");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("owned-snips", "readonly");
      const rows = tx.objectStore("owned-snips").getAll();
      tx.oncomplete = () => { db.close(); resolve(rows.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE, args: ["--no-sandbox"]});
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [], writes = [], cloud = new Map();
    let busy = 0, peak = 0;
    page.on("pageerror", e => errors.push(e.message));
    // Keep the synthetic server's write log across page reloads, including the
    // failed initial attempt. No request can reach a real Supabase project.
    await page.exposeBinding("fixtureWrite", async (_source, row, authorization) => {
      assert.equal(authorization, "Bearer token-fixture");
      assert.equal(row.user_id, "fixture");
      assert.equal(row.board_id, "wf-code");
      peak = Math.max(++busy, peak);
      const attempt = {row, at: Date.now(), failed: writes.length === 0};
      writes.push(attempt);
      await new Promise(resolve => setTimeout(resolve, 90));
      busy--;
      if (attempt.failed) return {error: {message: "Synthetic timeout"}};
      if(cloud.has(row.item_key))return {data:null};
      cloud.set(row.item_key, structuredClone(row));
      return {data:structuredClone(row)};
    });
    await page.exposeBinding("fixtureRead", async (_source, key, authorization) => {
      assert.equal(authorization,"Bearer token-fixture");return {data:key?structuredClone(cloud.get(key)||null):[...cloud.values()].map(r=>({item_key:r.item_key,updated_at:r.updated_at,code_revision:r.payload.codeRevision??null}))};
    });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { errors.push("Unexpected external request: " + url.origin); return route.abort(); }
      if (url.pathname === "/") return route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/wf-code-browser.css"><section id="scrChats"></section><div class="htabbar"></div><script src="/js/wf-code-hl.js"></script><script src="/js/wf-zip.js"></script><script src="/js/wf-code.js"></script>'});
      if (url.pathname === "/favicon.ico") return route.fulfill({status:204,body:""});
      if (!assets.has(url.pathname)) { errors.push("Unexpected fixture asset: " + url.pathname); return route.abort(); }
      return route.fulfill({contentType:url.pathname.endsWith("css")?"text/css":"text/javascript",body:fs.readFileSync("." + url.pathname)});
    });
    await page.addInitScript(() => {
      window.fixtureOnlineAtInit = navigator.onLine;
      window.__wfSb = {
        auth:{getSession: async () => ({data:{session:{user:{id:"fixture"},access_token:"token-fixture"}}}),onAuthStateChange(){}},
        from() {return {
          select(){return {eq(k,v){if(k==="item_key")this.key=v;return this},order(){return this},limit(){return this},gt(){return this},maybeSingle(){return this},
            setHeader(k,v){this.authorization=v;return this},abortSignal(){return this},
            then(resolve,reject){if(this.authorization!=="Bearer token-fixture")return Promise.reject(new Error("Unpinned synthetic read")).then(resolve,reject);return window.fixtureRead(this.key,this.authorization).then(resolve,reject);}}},
          upsert(row,options) {
            if(!options.ignoreDuplicates)throw Error("Unconditional Code create");
            let sent;
            return {select(){return this},maybeSingle(){return this},setHeader(k,v){this.authorization=v;return this},abortSignal(){return this},
              then(resolve,reject){
                if(this.authorization!=="Bearer token-fixture"||row.user_id!=="fixture")return Promise.reject(new Error("Unpinned synthetic write")).then(resolve,reject);
                if(!sent)sent=window.fixtureWrite(row,this.authorization);
                return sent.then(resolve,reject);
              }};
          }
        };}
      };
    });
    await page.goto(origin);
    await page.waitForFunction(()=>window.__wfCode && window.__wfCode.owner()==="fixture");
    await page.click("#wfcAdd");
    await page.click("#wfcPick");
    await page.setInputFiles("#wfcFiles",["one","two","three"].map(name=>({name:name+".js",mimeType:"text/plain",buffer:Buffer.from(name)})));
    await page.click("#wfcProgress");
    await page.waitForFunction(()=>document.querySelector("#wfcUploadBody").textContent.includes("Waiting to retry"));
    await page.waitForFunction(()=>document.querySelector("#wfcProgress").textContent.includes("3 of 3"));
    assert.equal(peak,1); assert.equal(writes.length,4); assert.equal(cloud.size,3);
    assert.ok(writes[1].at-writes[0].at>=3000, "serial upload honors retry backoff");
    await page.click("button[aria-label='Close uploads']");
    console.log("PASS batch uploads, serial retry and backoff");

    await context.setOffline(true);
    await page.waitForFunction(()=>navigator.onLine===false);
    await page.evaluate(text=>window.__wfCode.add("nested.txt",text,["example","child"]),nestedText);
    await assertFile(page,"nested.txt",nestedText);
    await page.waitForFunction(()=>document.querySelector("#wfcProgress").textContent.includes("4 saved on this device"));
    // Wait for both folder and file commits, not merely file-count UI.
    let before;
    for (let i=0; i<100; i++) {
      before=await ownedRows(page);
      if(before.length===6) break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.equal(before.length,6);
    assert(before.every(row=>row.owner==="fixture"));
    const outer=before.find(r=>r.kind==="folder"&&r.name==="example");
    const child=before.find(r=>r.kind==="folder"&&r.name==="child");
    const nested=before.find(r=>r.kind==="file"&&r.name==="nested.txt");
    assert(outer && child && nested);
    assert.equal(child.parent,outer.id); assert.equal(nested.folder,child.id);
    assert.equal(nested.code,nestedText);
    assert([outer,child,nested].every(r=>!r.synced));
    const offlineWriteCount=writes.length;

    await reloadCode(page,true);
    await assertFolder(page,"example / child");
    assert.equal(await page.locator(".wfc-file").count(),1);
    assert.deepEqual((await ownedRows(page)).sort((a,b)=>a.id.localeCompare(b.id)),before.sort((a,b)=>a.id.localeCompare(b.id)));
    await page.locator(".wfc-file").click();
    await assertFile(page,"nested.txt",nestedText);
    await page.click("[data-wfa=back]");
    await assertFolder(page,"example / child");
    await page.click("[data-parent]");
    await assertFolder(page,"example");
    await page.click("[data-parent]");
    await assertFolder(page,"Folders");
    await reloadCode(page,true);
    await assertFolder(page,"Folders");
    assert.equal(await page.locator(".wfc-file").count(),3);
    await page.locator(".wfc-fold").filter({hasText:"example"}).click();
    await assertFolder(page,"example");
    await page.locator(".wfc-fold").filter({hasText:"child"}).click();
    await assertFolder(page,"example / child");
    await reloadCode(page,true);
    await assertFolder(page,"example / child");
    await page.locator(".wfc-file").click();
    await assertFile(page,"nested.txt",nestedText);
    await page.click("[data-wfa=back]");
    await page.click("[data-parent]");
    await page.click("[data-parent]");
    await assertFolder(page,"Folders");
    console.log("PASS offline nested reopen, folder-only reopen, parent navigation and explicit root reopen");

    // Search across folders: file Back returns to its containing folder,
    // not the root or stale search results.
    await page.fill("#wfcQ","nested.txt");
    await page.waitForFunction(()=>document.querySelectorAll(".wfc-file").length===1 && document.querySelector(".wfc-file").textContent.includes("nested.txt"));
    await page.locator(".wfc-file").click();
    await assertFile(page,"nested.txt",nestedText);
    await page.click("[data-wfa=back]");
    await assertFolder(page,"example / child");
    assert.equal(await page.inputValue("#wfcQ"),"");
    await page.click("[data-parent]");
    await page.click("[data-parent]");
    await assertFolder(page,"Folders");
    await downloadFolder(page);
    assert.equal(writes.length,offlineWriteCount,"no upload occurs while offline");
    console.log("PASS search-to-folder return and exact offline ZIP bytes");

    await context.setOffline(false);
    await page.waitForFunction(()=>navigator.onLine===true);
    await page.waitForFunction(()=>document.querySelector("#wfcProgress").textContent.includes("4 of 4"));
    let after;
    for(let i=0;i<100;i++){
      after=await ownedRows(page);
      if(after.length===6 && after.every(r=>r.synced))break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.equal(after.length,6); assert(after.every(r=>r.owner==="fixture"&&r.synced));
    assert.equal(peak,1); assert.equal(cloud.size,6); assert.equal(writes.length,offlineWriteCount+3);
    assert.equal(cloud.get("fold:"+outer.id).payload.name,"example");
    assert.equal(cloud.get("fold:"+child.id).payload.parent,outer.id);
    const uploaded=cloud.get("code:"+nested.id).payload;
    assert.equal(uploaded.folder,child.id); assert.equal(uploaded.name,"nested.txt"); assert.equal(uploaded.code,nestedText);
    await downloadFolder(page);
    console.log("PASS reconnect sends original owner's two folders and exact file contents; ZIP paths and bytes match");

    await page.setViewportSize({width:1200,height:840});
    await page.waitForSelector(".wfc-root");
    await page.locator(".wfc-file").filter({hasText:"nested.txt"}).click();
    await assertFile(page,"nested.txt",nestedText);
    await reloadCode(page,false);
    await assertFile(page,"nested.txt",nestedText);
    assert.deepEqual(errors,[]);
    console.log("PASS desktop file reopen; no browser errors");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
