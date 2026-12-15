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

// v215: Akatsuki on Left / Top, an Axon-style tree placed from measured card sizes.
const spec = (opens) => ({
  root: { w: 250, h: 64 },
  branches: [
    { id: "c:aka", w: 210, h: 44, open: opens[0], leaves: [{ w: 320, h: 110 }, { w: 320, h: 92 }] },
    { id: "c:lang", w: 210, h: 44, open: opens[1], leaves: [{ w: 320, h: 100 }] },
    { id: "c:hq", w: 210, h: 44, open: false, leaves: [] }
  ]
});
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxes = L => [L.root].concat(...L.branches.map(b => [b.head].concat(b.leaves)));

test("Left: Akatsuki, then categories, then apps in columns; categories sit at the middle of their apps", () => {
  const L = T.axonLayout(spec([true, false]), "left");
  const [aka, lang, hq] = L.branches;
  assert(aka.head.x > L.root.x + L.root.w, "categories right of Akatsuki");
  assert(aka.leaves.every(l => l.x > aka.head.x + aka.head.w), "apps right of their category");
  assert.equal(new Set(L.branches.map(b => b.head.x)).size, 1, "categories share one column");
  const mid = (aka.leaves[0].y + aka.leaves[0].h / 2 + aka.leaves[1].y + aka.leaves[1].h / 2) / 2;
  assert.equal(aka.head.y + aka.head.h / 2, mid);
  assert.equal(lang.leaves.length, 0); assert.ok(lang.fold, "a folded category keeps its + button");
  assert.equal(hq.fold, null, "an empty category has nothing to fold");
  assert(lang.head.y > aka.leaves[1].y && hq.head.y > lang.head.y, "top to bottom in order");
  const all = boxes(L);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert(!overlap(all[i], all[j]), "no two cards overlap");
  assert(all.every(b => b.x + b.w <= L.width && b.y + b.h <= L.height), "everything inside the canvas");
  assert.equal(L.links.length, 3 + 2, "one curve per category and per open app");
  assert(L.links.every(d => /^M[\d.]+ [\d.]+C/.test(d)), "S-curves");
  assert(L.rootFold.x > L.root.x + L.root.w - 1 && aka.fold.x > aka.head.x + aka.head.w - 1, "folds on the child side");
});

test("Top: Akatsuki above a row of categories, each category's apps stacked under it", () => {
  const L = T.axonLayout(spec([true, true]), "top");
  const [aka, lang, hq] = L.branches;
  assert(L.branches.every(b => b.head.y === aka.head.y), "categories share one row");
  assert(aka.head.y > L.root.y + L.root.h, "categories under Akatsuki");
  assert(lang.head.x > aka.head.x + aka.head.w && hq.head.x > lang.head.x + lang.head.w, "left to right in order");
  assert(aka.leaves[0].y > aka.head.y + aka.head.h && aka.leaves[1].y > aka.leaves[0].y + aka.leaves[0].h, "apps stack down");
  assert(lang.head.x >= aka.leaves[0].x + aka.leaves[0].w, "a column is as wide as its apps");
  const rc = L.root.x + L.root.w / 2, row = [aka.head.x, hq.head.x + hq.head.w];
  assert(Math.abs(rc - (row[0] + row[1]) / 2) <= 1, "Akatsuki centred over the row");
  const all = boxes(L);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert(!overlap(all[i], all[j]));
  assert(all.every(b => b.x + b.w <= L.width && b.y + b.h <= L.height));
  assert.equal(L.links.length, 3 + 3);
  assert(L.rootFold.y > L.root.y + L.root.h - 1, "Akatsuki's fold sits under it");
});

test("folding Akatsuki hides every branch but keeps its + button", () => {
  for (const dir of ["left", "top"]) {
    const s = spec([true, true]); s.rootOpen = false; s.hasBranches = true;
    const L = T.axonLayout(s, dir);
    assert.equal(L.branches.length, 0); assert.equal(L.links.length, 0); assert.ok(L.rootFold);
  }
});

test("the Akatsuki category opens first, else the first category with apps", () => {
  const g = (key, label, n) => ({ key, label, apps: Array(n).fill({}) });
  assert.equal(T.defaultOpen([g("c:p", "productivity", 2), g("c:a", "Akatsuki", 3)]), "c:a");
  assert.equal(T.defaultOpen([g("c:e", "Empty", 0), g("c:p", "productivity", 2)]), "c:p");
  assert.equal(T.defaultOpen([g("c:a", "Akatsuki", 0)]), null);
});

/* v216: an app's tasks inside the tree */
const tasks = [
  { id: "1", title: "Plan", parentId: null, column: "open" },
  { id: "2", title: "Draft", parentId: "1", column: "done" },
  { id: "3", title: "Review", parentId: "1", column: "open" },
  { id: "4", title: "Polish", parentId: "3", column: "parked" },
  { id: "5", title: "Ship", parentId: null, column: "open" },
  { id: "6", title: "Orphan", parentId: "gone", column: "open" }
];

test("tasks show in saved order; a folded task hides everything under it", () => {
  const all = T.visibleTasks(tasks, () => true);
  assert.deepEqual(all.map(e => e.task.id), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(all.map(e => e.depth), [0, 1, 1, 2, 0, 0]);
  assert.deepEqual(all.map(e => e.parent), [-1, 0, 0, 2, -1, -1]);
  assert.deepEqual(all.map(e => e.children), [2, 0, 1, 0, 0, 0]);
  const shut1 = T.visibleTasks(tasks, t => t.id !== "1");
  assert.deepEqual(shut1.map(e => e.task.id), ["1", "5", "6"]);
  assert.equal(shut1[0].open, false);
  const shut3 = T.visibleTasks(tasks, t => t.id !== "3");
  assert.deepEqual(shut3.map(e => e.task.id), ["1", "2", "3", "5", "6"]);
  assert.deepEqual(T.visibleTasks([], () => true), []);
});

const withTasks = (dir) => {
  const s = spec([true, false]);
  s.branches[0].leaves[0] = { w: 320, h: 110, hasTasks: true, open: true,
    tasks: [{ w: 250, h: 52, depth: 0, parent: -1 }, { w: 250, h: 52, depth: 1, parent: 0 }, { w: 250, h: 52, depth: 0, parent: -1 }] };
  s.branches[0].leaves[1] = { w: 320, h: 92, hasTasks: true, open: false, tasks: [] };
  return s;
};
const allBoxes = L => boxes(L).concat(...L.branches.map(b => [].concat(...b.leaves.map(l => l.tasks || []))));

test("Left: an open app's tasks sit in a column to the right of the apps; subtasks are indented", () => {
  const L = T.axonLayout(withTasks("left"), "left");
  const [a0, a1] = L.branches[0].leaves;
  assert.equal(a0.tasks.length, 3); assert.equal(a1.tasks.length, 0);
  assert.ok(a0.fold && a1.fold, "both apps have a + because both have tasks");
  assert(a0.fold.x > a0.x + a0.w, "the + sits right of the app");
  assert(a0.tasks.every(t => t.x > a0.fold.x), "tasks right of the +");
  assert.equal(a0.tasks[1].x - a0.tasks[0].x, 28, "a subtask is indented");
  assert(a1.y >= a0.tasks[2].y + a0.tasks[2].h, "the next app starts below the open app's tasks");
  const all = allBoxes(L);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert(!overlap(all[i], all[j]), "no two cards overlap");
  assert(all.every(b => b.x + b.w <= L.width && b.y + b.h <= L.height), "inside the stage");
  // root->2 categories... 3 categories + 2 apps + 3 task links
  assert.equal(L.links.length, 3 + 2 + 3);
});

test("Top: an open app's tasks stack under it, past its +", () => {
  const L = T.axonLayout(withTasks("top"), "top");
  const [a0, a1] = L.branches[0].leaves;
  assert(a0.fold.y > a0.y + a0.h, "the + sits under the app");
  assert(a0.tasks[0].y > a0.fold.y, "tasks under the +");
  assert(a0.tasks.every(t => t.x > a0.x), "tasks indented from the app");
  assert(a1.y > a0.tasks[2].y + a0.tasks[2].h, "the next app comes after the tasks");
  const all = allBoxes(L);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert(!overlap(all[i], all[j]), "no two cards overlap");
  assert(all.every(b => b.x + b.w <= L.width && b.y + b.h <= L.height), "inside the stage");
  assert.equal(L.links.length, 3 + 2 + 3);
});

test("apps without tasks lay out exactly as before", () => {
  for (const dir of ["left", "top"]) {
    const L = T.axonLayout(spec([true, true]), dir);
    assert(L.branches.every(b => b.leaves.every(l => l.fold === null && l.tasks.length === 0)));
  }
});

test("the tree still writes nothing: tasks and the all-apps Kanban go through the host", () => {
  assert(!/\.(upsert|insert|update|delete|rpc)\(/.test(source));
  assert(/host\.tasks\(/.test(source) && /host\.kanban\(/.test(source) && /host\.openTask\(/.test(source));
});
