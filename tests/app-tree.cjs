/* v213-v214 · Sphere → App tree. Model rules match Akatsuki's Hub (R075); reads only. v214 adds categories. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const T = require("../js/wf-app-tree.js");
const source = fs.readFileSync("js/wf-app-tree.js", "utf8");
const NOW = Date.parse("2026-12-13T12:00:00Z");
const day = n => new Date(NOW - n * 864e5).toISOString();

const hubApps = [
  { id: "wf", name: "Weekly Focus", role: "app" }, { id: "cost", name: "Cost Management", role: "app" },
  { id: "chatak", name: "Chatak", role: "app" }, { id: "rm", name: "Roadmap", role: "app" },
  { id: "weather", name: "Open-Meteo", role: "api" }
];
const wf = [
  { item_id: "app:wf", name: "Weekly focus", active: true, wf_priority: "H", five_rank: 3, open_tasks: 4, done_tasks: 9, last_activity: day(0) },
  { item_id: "app:cost", name: "Cost_management", active: true, wf_priority: "M", five_rank: null, open_tasks: 2, done_tasks: 5, last_activity: day(3) },
  { item_id: "app:chatak", name: "Chatak app", active: true, wf_priority: "L", five_rank: 4, open_tasks: 1, done_tasks: 1, last_activity: day(40) },
  { item_id: "app:kg", name: "KG chart", active: true, wf_priority: "H", five_rank: 1, open_tasks: 7, done_tasks: 2, last_activity: day(1) },
  { item_id: "app:astro", name: "Astrocyte", active: true, wf_priority: null, five_rank: null, open_tasks: 0, done_tasks: 0, last_activity: null }
];
const plans = [
  { app_key: "cost", name: "Cost Management", status: "ongoing", priority: "high", rank: 1, wf_item_id: null },
  { app_key: "chatak", name: "Chatak", status: "paused", priority: null, rank: null, wf_item_id: null },
  { app_key: "rm", name: "Roadmap", status: "ongoing", priority: null, rank: 2, wf_item_id: "" },
  { app_key: "wf-astro", name: "Astrocyte", status: "idea", priority: null, rank: null, wf_item_id: "app:astro" }
];
const model = () => T.build({ hubApps, plans, wf, now: NOW });

test("Akatsuki is the root: every app is a leaf under a status branch", () => {
  const m = model();
  assert.deepEqual(m.groups.map(g => g.label), ["Ongoing", "Paused", "Idea", "Status not set"]);
  assert.deepEqual(m.groups[0].apps.map(a => a.name), ["Cost Management", "Roadmap"]);
  assert.deepEqual(m.groups[1].apps.map(a => a.name), ["Chatak"]);
  assert.deepEqual(m.groups[2].apps.map(a => a.name), ["Astrocyte"]);
  assert.deepEqual(m.groups[3].apps.map(a => a.name).sort(), ["KG chart", "Weekly Focus"]);
  assert.deepEqual(m.counts, { total: 6, ongoing: 2, pending: 2, unset: 2 });
  assert.deepEqual(m.services, ["Open-Meteo"]);
});

test("contract pending = no Hub card; Five apps join on their own", () => {
  const m = model(), by = Object.fromEntries(m.apps.map(a => [a.name, a]));
  assert.equal(by["Weekly Focus"].contract, true);
  assert.equal(by["KG chart"].contract, false);
  assert.equal(by["KG chart"].five, 1);
  assert.equal(by["Astrocyte"].contract, false);
  assert.equal(by["Astrocyte"].wfItemId, "app:astro");
});

test("name pairing follows the Hub: close names match, a stored choice wins, an empty choice pairs nothing", () => {
  const by = Object.fromEntries(model().apps.map(a => [a.key, a]));
  assert.equal(by.cost.wfItemId, "app:cost");     // "Cost_management" ≈ "Cost Management"
  assert.equal(by.chatak.wfItemId, "app:chatak"); // "Chatak app" ≈ "Chatak"
  assert.equal(by.wf.wfItemId, "app:wf");
  assert.equal(by.rm.wfItemId, null);             // paired with nothing on purpose
  assert.equal(by.rm.lastLabel, "not paired with Weekly Focus");
  assert.equal(T.normalizeName("Calender_app"), "calender");
  assert.equal(T.close("calender", "calendar"), true);
  assert.equal(T.close("cost", "coat"), false);   // short names must match exactly
});

test("priority from the Hub first, else Weekly Focus; build order from rank, Five, priority, recent work", () => {
  const m = model(), by = Object.fromEntries(m.apps.map(a => [a.key, a]));
  assert.equal(by.cost.priority, "high"); assert.equal(by.cost.priorityFrom, "hub");
  assert.equal(by.chatak.priority, "low"); assert.equal(by.chatak.priorityFrom, "wf");
  assert.deepEqual(m.order.map(a => a.name), ["Cost Management", "Roadmap", "KG chart", "Weekly Focus", "Chatak", "Astrocyte"]);
  assert.deepEqual(m.order.map(a => a.buildPos), [1, 2, 3, 4, 5, 6]);
  assert.equal(by.cost.lastLabel, "active 3 days ago");
  assert.equal(by.chatak.lastLabel, "active 6 weeks ago");
});

test("done apps leave the build order but stay on their branch", () => {
  const m = T.build({ hubApps, wf, now: NOW, plans: plans.concat([{ app_key: "wf", name: "Weekly Focus", status: "done", priority: null, rank: null, wf_item_id: null }]) });
  assert(!m.order.some(a => a.key === "wf"));
  const done = m.groups.find(g => g.status === "done");
  assert.deepEqual(done.apps.map(a => a.name), ["Weekly Focus"]);
  assert.equal(done.apps[0].buildPos, undefined);
});

test("an empty plan still shows a tree: Hub cards plus the Five, all without status", () => {
  const m = T.build({ hubApps, plans: [], wf, now: NOW });
  assert.deepEqual(m.groups.map(g => g.label), ["Status not set"]);
  assert.equal(m.counts.unset, m.counts.total);
});

function fakeClient(tables, calls) {
  return { from(table) {
    const q = { table, filters: [], select(cols) { q.cols = cols; return q; }, eq(k, v) { q.filters.push([k, v]); return q; },
      limit(n) { q.n = n; calls.push(q); return Promise.resolve(tables[table] || { data: [], error: null }); } };
    return q;
  } };
}

test("load reads three akatsuki_* objects for this owner only and returns them without user ids", async () => {
  const calls = [];
  const client = fakeClient({
    akatsuki_apps: { data: [{ user_id: "u1", id: "wf", name: "Weekly Focus", role: "app" }], error: null },
    akatsuki_app_plan: { data: [{ user_id: "u1", app_key: "wf", name: "Weekly Focus", status: "ongoing" }], error: null },
    akatsuki_wf_app_progress: { data: [{ user_id: "u1", item_id: "app:wf", name: "Weekly focus" }], error: null }
  }, calls);
  const data = await T.load(client, "u1");
  assert.deepEqual(calls.map(c => c.table).sort(), ["akatsuki_app_plan", "akatsuki_apps", "akatsuki_wf_app_progress"]);
  assert(calls.every(c => c.filters.length === 1 && c.filters[0][0] === "user_id" && c.filters[0][1] === "u1"));
  assert(calls.every(c => /^user_id,/.test(c.cols)));
  assert.equal(data.hubApps[0].user_id, undefined);
  assert.equal(data.plans[0].status, "ongoing");
});

test("load refuses another account's rows and explains missing tables", async () => {
  const other = fakeClient({ akatsuki_app_plan: { data: [{ user_id: "someone-else", app_key: "x", name: "X" }], error: null } }, []);
  await assert.rejects(T.load(other, "u1"), e => e.code === "WF_SCOPE");
  assert.equal(T.classify({ code: "WF_SCOPE" }).status, "error");
  const missing = fakeClient({ akatsuki_wf_app_progress: { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.akatsuki_wf_app_progress'" } } }, []);
  const err = await T.load(missing, "u1").catch(e => e);
  assert.equal(T.classify(err).status, "unavailable");
  await assert.rejects(T.load(null, "u1"));
  await assert.rejects(T.load(fakeClient({}, []), ""));
});

test("Weekly Focus only reads the tree: no write calls in the module", () => {
  assert.doesNotMatch(source, /\.(upsert|insert|update|delete|rpc)\s*\(/);
  assert.match(source, /akatsuki_app_plan/);
});

// v214: Akatsuki > category > app, categories = the Week board's app groups.
const cats = (map, list, archivedIds = []) => ({
  list, of: id => map[id] || [], archived: id => archivedIds.includes(id)
});
const LIST = [
  { id: "g-prod", name: "productivity", hue: 200, focus: true },
  { id: "g-lang", name: "Language study", hue: 30 },
  { id: "g-health", name: "Health", hue: 140 }
];

test("categories: branches follow the Week board's group order, apps sorted by build order, status stays on each app", () => {
  const out = T.byCategory(model(), cats({ "app:wf": ["g-prod"], "app:cost": ["g-prod"], "app:kg": ["g-lang"], "app:chatak": ["g-lang"] }, LIST));
  assert.deepEqual(out.map(g => g.label), ["productivity", "Language study", "Health", "No category"]);
  assert.deepEqual(out[0].apps.map(a => a.name), ["Cost Management", "Weekly Focus"]);
  assert.deepEqual(out[0].apps.map(a => a.status), ["ongoing", null]);
  assert.deepEqual(out[1].apps.map(a => a.name), ["KG chart", "Chatak"]);
  assert.equal(out[0].hue, 200); assert.equal(out[0].focus, true);
  assert.deepEqual(out[2].apps, []);                 // an empty category still shows as a branch
  assert.deepEqual(out[3].apps.map(a => a.name), ["Roadmap", "Astrocyte"]); // unpaired, or paired but in no group
});

test("categories: an app in two groups shows under both; archived-only apps keep their own branch; unknown ids are ignored", () => {
  const out = T.byCategory(model(), cats({ "app:wf": ["g-prod", "g-lang", "g-gone"], "app:astro": [] }, LIST, ["app:astro"]));
  assert.ok(out[0].apps.some(a => a.name === "Weekly Focus"));
  assert.ok(out[1].apps.some(a => a.name === "Weekly Focus"));
  assert.deepEqual(out.find(g => g.id === "archived").apps.map(a => a.name), ["Astrocyte"]);
  const none = out.find(g => g.id === "none").apps.map(a => a.name);
  assert.ok(none.includes("Roadmap") && !none.includes("Astrocyte") && !none.includes("Weekly Focus"));
  const total = out.reduce((n, g) => n + g.apps.length, 0);
  assert.equal(total, model().apps.length + 1);     // Weekly Focus counted twice, nothing dropped
});

test("categories: no groups at all puts every app under No category", () => {
  const out = T.byCategory(model(), cats({}, []));
  assert.deepEqual(out.map(g => g.id), ["none"]);
  assert.equal(out[0].apps.length, model().apps.length);
  assert.deepEqual(T.byCategory(null, null), []);
});
