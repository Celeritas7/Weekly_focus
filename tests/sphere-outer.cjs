// v219: leaving the outer ring. Runs the real ring functions from the app and the real review decision from the Sphere.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync("js/weekly-focus-app.js", "utf8"), draft = fs.readFileSync("js/wf-sphere-draft.js", "utf8");
const part = (source, a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start + a.length);
  assert(start >= 0 && end > start, a); return source.slice(start, end);
};
const id = x => (x === x.toUpperCase() ? "study:" : "app:") + x, ids = s => [...s].map(id);
/* Lower-case letters are apps, upper-case ones are study topics. */
function sphere(five, orbit, outer) {
  const items = ids("abcdefghST").map(k => ({ id: k, name: k, group: "" })), noop = () => {};
  const c = {
    entries: {}, targetOrder: ids(five), items, isCore: () => false, itemById: k => items.find(i => i.id === k),
    isActive: () => true, fgArchived: () => false, isSpecialItem: () => false, flatSortActive: x => x,
    kindOf: k => k.split(":")[0], activeItems: kind => items.filter(i => i.id.startsWith(kind + ":")),
    labelFor: k => ({ name: k, crumb: "" }), rankOf: () => 0, rankRole: () => "", sdRows: () => items, sdNomWon: noop,
    toast: noop, save: noop, cloudPushBoard: noop, renderAll: noop, sdCommit: () => c.syncRanks(),
    // the review card's own surroundings
    RV: null, ST: null, hist: [], reduce: true, $: () => null, rvRender: noop, setTimeout: noop
  };
  c.getEntry = k => c.entries[k] || {};
  c.patch = (k, p) => { c.entries[k] = Object.assign({}, c.entries[k], p); };
  vm.createContext(c);
  vm.runInContext(part(app, "  var MAX_TARGETS = 5;", "  function fgCreate(name)"), c);
  vm.runInContext(part(app, "  function sphFlag(k)", "  function sphTile(k)"), c);
  vm.runInContext("var H = {" + part(app, "    state: function () { var ex = sphereExtras();", "    add: function (k)") +
    part(app, "    orbit: function (k) {", "  /* ============================================================\n     ADD-ITEM MODAL"), c);
  vm.runInContext(part(draft, "  function where(k)", "  function hasOuter()") + part(draft, "  function rvDecide(c)", "  function rvBack()") +
    "function pull() { ST = H.state(); } pull();", c);
  ids(five + orbit).forEach(k => c.patch(k, { sph: true }));
  ids(outer).forEach(k => c.patch(k, { sph: true, orb2: true }));
  c.syncRanks(); c.pull();
  const show = list => list.map(k => k.split(":")[1]).sort().join("");
  c.rings = () => { const s = c.H.state(); return { five: show(s.five), orbit: show(s.orbit), outer: show(s.outer) }; };
  c.review = (x, choice) => { c.RV = { ids: [id(x)], i: 0, log: [] }; c.rvDecide(choice); return c.RV.log[0]; };
  return c;
}

test("ranking an outer-ring app into the Five clears its outer mark, so it later drops to orbit", () => {
  const c = sphere("abcde", "f", "g");
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "f", outer: "g" });
  c.setRank(id("g"), 5);
  assert.deepEqual(c.rings(), { five: "abcdg", orbit: "ef", outer: "" });
  assert.equal(c.getEntry(id("g")).orb2, false);
  c.setRank(id("h"), 5);
  assert.deepEqual(c.rings(), { five: "abcdh", orbit: "efg", outer: "" });
});

test("an outer-ring app that does not reach the Five stays in the outer ring", () => {
  const c = sphere("abcde", "f", "g");
  c.setRank(id("g"), 6);
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "f", outer: "g" });
  // Two study topics hold slots, so only three apps fit and rank 5 has no room.
  const full = sphere("abcST", "f", "g");
  full.setRank(id("g"), 5);
  assert.deepEqual(full.rings(), { five: "STabc", orbit: "f", outer: "g" });
});

test("review: \"In orbit\" moves an outer-ring app to orbit as one Undo step", () => {
  const c = sphere("abcde", "f", "g"), d = c.review("g", "in");
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "fg", outer: "" });
  assert.equal(d.changed, true); assert.equal(c.hist.length, 1);
  c.H.restore(c.hist.pop());
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "f", outer: "g" });
});

test("review: the other choices keep their meaning", () => {
  const c = sphere("abcde", "f", "g");
  assert.equal(c.review("f", "in").changed, false);
  assert.equal(c.review("g", "skip").changed, false);
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "f", outer: "g" });
  c.review("h", "in"); c.review("g", "out");
  assert.deepEqual(c.rings(), { five: "abcde", orbit: "fh", outer: "" });
});
