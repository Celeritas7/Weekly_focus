/* ============================================================
   Weekly Focus v213 — App tree (Sphere → App tree)
   Akatsuki is the base and every app hangs off it as a branch.
   v214: branches are the categories (Weekly Focus app groups) by
   default, with each app's Hub status on its card; "Status" brings
   back the v213 status branches. Vertical or horizontal layout.
   This is the same tree as Akatsuki's Hub (R075): the status,
   priority and build order Aniket sets there, apps without a Hub
   card marked "Contract pending", Weekly Focus task counts.

   READ ONLY. Weekly Focus never writes the plan: status, priority,
   build order and name pairing are set in Akatsuki's Hub
   (akatsuki_app_plan). Three reads, all owner-scoped, all through
   akatsuki_* objects as the founding rules require:
     akatsuki_apps            Hub cards (signed contracts)
     akatsuki_app_plan        what he set in the Hub
     akatsuki_wf_app_progress read-only view over Weekly Focus
   build() is kept in step with Akatsuki js/akatsuki-app-tree.js
   (merge c5b35e7) so both apps group, pair and order the same way.
   Tapping an app opens that app's own Tree and Kanban window.
   ============================================================ */
(function () {
  "use strict";
  var PLAN = "akatsuki_app_plan", PROGRESS = "akatsuki_wf_app_progress", APPS = "akatsuki_apps";
  var HUB_URL = "https://celeritas7.github.io/Akatsuki/";
  var STATUS = [["ongoing", "Ongoing"], ["paused", "Paused"], ["idea", "Idea"], ["done", "Done"]];
  var STATUS_LABEL = {}; STATUS.forEach(function (s) { STATUS_LABEL[s[0]] = s[1]; });
  var PRIORITY_LABEL = { high: "High", medium: "Medium", low: "Low" };
  var WF_PRIORITY = { H: "high", M: "medium", L: "low" };
  var WEIGHT = { high: 3, medium: 2, low: 1 };
  var LIMIT = 500, CACHE = "wf_app_tree:";

  /* ---------------- model (same rules as Akatsuki's Hub) ---------------- */
  function normalizeName(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "").replace(/app$/, "");
  }
  function close(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }
  function wfKey(itemId) {
    var slug = String(itemId || "").toLowerCase().replace(/^app:/, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    return ("wf-" + (slug || "item")).slice(0, 40);
  }
  function days(value, now) {
    var t = value ? Date.parse(value) : NaN;
    return isFinite(t) ? Math.max(0, Math.floor((now - t) / 864e5)) : null;
  }
  function ago(value, now) {
    var n = days(value, now);
    if (n == null) return "no task activity";
    if (n === 0) return "active today";
    if (n === 1) return "active yesterday";
    if (n < 14) return "active " + n + " days ago";
    if (n < 60) return "active " + Math.round(n / 7) + " weeks ago";
    return "active " + Math.round(n / 30) + " months ago";
  }
  function isInt(n) { return typeof n === "number" && isFinite(n) && Math.floor(n) === n; }

  // hubApps: Hub cards [{id,name,role}]; plans: akatsuki_app_plan rows; wf: progress rows.
  function build(input) {
    input = input || {};
    var hubApps = input.hubApps || [], plans = input.plans || [], wf = input.wf || [], now = input.now || Date.now();
    var cards = hubApps.filter(function (a) { return a && a.id && (a.role || "app") !== "api"; });
    var services = hubApps.filter(function (a) { return a && a.role === "api"; }).map(function (a) { return a.name; });
    var planBy = new Map(plans.map(function (p) { return [p.app_key, p]; }));
    var wfBy = new Map(wf.map(function (w) { return [w.item_id, w]; }));
    var claimed = new Set(plans.map(function (p) { return p.wf_item_id; }).filter(Boolean));
    var cardKeys = new Set(cards.map(function (c) { return c.id; }));

    function pairOf(key, name) {
      var p = planBy.get(key);
      if (p && p.wf_item_id != null) {
        if (p.wf_item_id === "") return { item: null, how: "none" };
        return { item: wfBy.get(p.wf_item_id) || null, how: "stored", missing: !wfBy.has(p.wf_item_id) };
      }
      var n = normalizeName(name);
      var hits = wf.filter(function (w) { return !claimed.has(w.item_id) && close(normalizeName(w.name), n); });
      return hits.length === 1 ? { item: hits[0], how: "auto" } : { item: null, how: "unpaired" };
    }

    var apps = [];
    cards.forEach(function (c) { var pr = pairOf(c.id, c.name); apps.push({ key: c.id, name: c.name, contract: true, item: pr.item, how: pr.how, missing: pr.missing }); });
    plans.forEach(function (p) {
      if (cardKeys.has(p.app_key)) return;
      var item = p.wf_item_id ? wfBy.get(p.wf_item_id) || null
        : p.wf_item_id == null ? wf.find(function (w) { return wfKey(w.item_id) === p.app_key && !claimed.has(w.item_id); }) || null : null;
      apps.push({ key: p.app_key, name: p.name, contract: false, item: item, how: p.wf_item_id ? "stored" : item ? "auto" : "none", stored: true });
    });
    var pairedIds = new Set(apps.map(function (a) { return a.item && a.item.item_id; }).filter(Boolean));
    wf.forEach(function (w) {
      if (w.five_rank && !pairedIds.has(w.item_id)) {
        var key = wfKey(w.item_id);
        if (apps.some(function (a) { return a.key === key; })) return;
        apps.push({ key: key, name: w.name, contract: false, item: w, how: "auto", fromFive: true });
        pairedIds.add(w.item_id);
      }
    });

    var out = apps.map(function (a) {
      var p = planBy.get(a.key) || {}, w = a.item;
      var hubPriority = PRIORITY_LABEL[p.priority] ? p.priority : null;
      var wfPriority = w && WF_PRIORITY[w.wf_priority] || null;
      return {
        key: a.key, name: a.name, contract: a.contract,
        status: STATUS_LABEL[p.status] ? p.status : null,
        priority: hubPriority || wfPriority, priorityFrom: hubPriority ? "hub" : wfPriority ? "wf" : null,
        rank: isInt(p.rank) ? p.rank : null,
        five: w && w.five_rank || null,
        wfItemId: w ? w.item_id : null, wfName: w ? w.name : null, pairing: a.how, pairMissing: !!a.missing,
        open: w ? Number(w.open_tasks) || 0 : 0, done: w ? Number(w.done_tasks) || 0 : 0,
        last: w ? w.last_activity || null : null, lastLabel: w ? ago(w.last_activity, now) : "not paired with Weekly Focus",
        daysIdle: w ? days(w.last_activity, now) : null
      };
    });

    function byName(a, b) { return a.name.localeCompare(b.name); }
    function nz(v, d) { return v == null ? d : v; }
    var order = out.filter(function (a) { return a.status !== "done"; }).sort(function (a, b) {
      return nz(a.rank, 1e4) - nz(b.rank, 1e4) || nz(a.five, 99) - nz(b.five, 99) ||
        (WEIGHT[b.priority] || 0) - (WEIGHT[a.priority] || 0) || nz(a.daysIdle, 1e5) - nz(b.daysIdle, 1e5) || byName(a, b);
    });
    order.forEach(function (a, i) { a.buildPos = i + 1; });

    // Inside a branch: build order first (as on the Hub's Build order tab), then name.
    var groups = STATUS.map(function (s) { return { status: s[0], label: s[1] }; }).concat([{ status: null, label: "Status not set" }])
      .map(function (g) {
        return { status: g.status, label: g.label, apps: out.filter(function (a) { return a.status === g.status; })
          .sort(function (a, b) { return nz(a.buildPos, 1e4) - nz(b.buildPos, 1e4) || byName(a, b); }) };
      })
      .filter(function (g) { return g.apps.length; });

    return {
      apps: out, groups: groups, order: order, services: services,
      counts: {
        total: out.length,
        ongoing: out.filter(function (a) { return a.status === "ongoing"; }).length,
        pending: out.filter(function (a) { return !a.contract; }).length,
        unset: out.filter(function (a) { return !a.status; }).length
      }
    };
  }

  // v214: Akatsuki > category > app. cats = { list: [{id,name,hue,focus}] in the
  // Week board's group order, of(itemId) -> live group ids, archived(itemId) }.
  // An app in two groups shows under both, as on the Week board. Apps with no
  // Weekly Focus app or no live group sit under "No category"; apps whose only
  // groups are archived get their own branch so nothing drops out of the tree.
  function byCategory(model, cats) {
    cats = cats || {};
    var list = Array.isArray(cats.list) ? cats.list : [], known = new Set(list.map(function (c) { return c.id; }));
    var of = typeof cats.of === "function" ? cats.of : function () { return []; };
    var archived = typeof cats.archived === "function" ? cats.archived : function () { return false; };
    function nz(v, d) { return v == null ? d : v; }
    function sort(a, b) { return nz(a.buildPos, 1e4) - nz(b.buildPos, 1e4) || a.name.localeCompare(b.name); }
    var by = {}, none = [], arch = [];
    (model && model.apps || []).forEach(function (a) {
      var ids = a.wfItemId ? (of(a.wfItemId) || []).filter(function (id) { return known.has(id); }) : [];
      if (ids.length) ids.forEach(function (id) { (by[id] = by[id] || []).push(a); });
      else if (a.wfItemId && archived(a.wfItemId)) arch.push(a);
      else none.push(a);
    });
    var out = list.map(function (c) {
      return { id: c.id, label: String(c.name || "Untitled group"), hue: typeof c.hue === "number" ? c.hue : null, focus: !!c.focus, apps: (by[c.id] || []).slice().sort(sort) };
    });
    if (arch.length) out.push({ id: "archived", label: "In an archived group", hue: null, focus: false, apps: arch.sort(sort) });
    if (none.length) out.push({ id: "none", label: "No category", hue: null, focus: false, apps: none.sort(sort) });
    return out;
  }

  /* ---------------- reads ---------------- */
  function classify(error) {
    var message = String(error && error.message || ""), code = String(error && error.code || "");
    if (code === "42P01" || code === "PGRST205" || (/akatsuki_app_plan|akatsuki_wf_app_progress|akatsuki_apps/i.test(message) && /not find|does not exist/i.test(message)))
      return { status: "unavailable", message: "The app tree is not set up in the database yet. It comes with Akatsuki's App tree update (R075)." };
    if (code === "42501" || code === "PGRST301" || code === "PGRST302")
      return { status: "error", message: "The app tree could not be read for this account. Sign in again and refresh." };
    if (code === "WF_SCOPE") return { status: "error", message: "The app tree answer did not match this account, so it was not shown." };
    return { status: "error", message: "The app tree could not be loaded. Check your connection and try again." };
  }
  function load(client, owner) {
    if (!client || typeof client.from !== "function" || !owner) return Promise.reject(Object.assign(new Error("Sign in first"), { code: "42501" }));
    return Promise.all([
      client.from(APPS).select("user_id,id,name,role").eq("user_id", owner).limit(LIMIT),
      client.from(PLAN).select("user_id,app_key,name,status,priority,rank,wf_item_id").eq("user_id", owner).limit(LIMIT),
      client.from(PROGRESS).select("user_id,item_id,name,active,wf_priority,five_rank,open_tasks,done_tasks,last_activity").eq("user_id", owner).limit(LIMIT)
    ]).then(function (res) {
      res.forEach(function (r) {
        if (!r || r.error) throw (r && r.error) || new Error("No answer");
        if (!Array.isArray(r.data) || r.data.some(function (row) { return !row || row.user_id !== owner; })) throw Object.assign(new Error("scope"), { code: "WF_SCOPE" });
      });
      var strip = function (rows) { return rows.map(function (r) { var o = {}; Object.keys(r).forEach(function (k) { if (k !== "user_id") o[k] = r[k]; }); return o; }); };
      return { hubApps: strip(res[0].data), plans: strip(res[1].data), wf: strip(res[2].data) };
    });
  }
  function readCache(owner) {
    try { var c = JSON.parse(localStorage.getItem(CACHE + owner) || "null"); return c && c.owner === owner && c.data ? c : null; } catch (e) { return null; }
  }
  function writeCache(owner, data) {
    try { localStorage.setItem(CACHE + owner, JSON.stringify({ owner: owner, at: Date.now(), data: data })); } catch (e) {}
  }

  /* ---------------- view ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function when(ms) {
    var d = new Date(ms); if (isNaN(d)) return "earlier";
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  var root = null, host = null, model = null, owner = null, status = "idle", message = "", savedAt = null, request = 0;
  // v215: Layout is Left or Top (an Axon-style tree: levels in columns or rows,
  // curved links, a +/- fold on every parent, zoom and drag to move) or List
  // (the v213 rail). The v214 "horizontal" and "vertical" choices open as Left.
  var LAYOUTS = ["left", "top", "list"];
  var VIEW_KEY = "wf_app_tree_view", view = readView();
  function readView() {
    var v = {};
    try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || "{}") || {}; } catch (e) {}
    var fold = v.fold && typeof v.fold === "object" && !Array.isArray(v.fold) ? v.fold : {};
    return { group: v.group === "status" ? "status" : "category", layout: LAYOUTS.indexOf(v.layout) >= 0 ? v.layout : "left", fold: fold, rootShut: v.rootShut === true };
  }
  function saveView() { try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch (e) {} }
  function categories() {
    var c = null;
    try { c = host && typeof host.categories === "function" ? host.categories() : null; } catch (e) { c = null; }
    return c;
  }

  function appHtml(a, withStatus) {
    var tags = [];
    if (withStatus) tags.push('<span class="wat-tag wat-st wat-st-' + (a.status || "unset") + '"><span class="wat-sr">Status: </span>' + esc(STATUS_LABEL[a.status] || "No status") + "</span>");
    if (a.priority) tags.push('<span class="wat-tag wat-pri-' + a.priority + '">' + esc(PRIORITY_LABEL[a.priority]) + (a.priorityFrom === "wf" ? '<span class="wat-sr"> priority, from Weekly Focus</span>' : '<span class="wat-sr"> priority</span>') + "</span>");
    if (a.five) tags.push('<span class="wat-tag wat-five">★ Five #' + a.five + "</span>");
    if (!a.contract) tags.push('<span class="wat-tag wat-pending">Contract pending</span>');
    var meta = a.wfItemId ? a.open + " open · " + a.done + " done · " + a.lastLabel : "Not paired with a Weekly Focus app yet. Pair it in Akatsuki’s Hub.";
    var canOpen = !!a.wfItemId && !!(host && host.hasProject(a.wfItemId));
    if (a.wfItemId && !canOpen) meta = a.open + " open · " + a.done + " done · not on the board you have open";
    var pos = a.buildPos ? '<span class="wat-pos" title="Build order from Akatsuki’s Hub"><span class="wat-sr">Build order </span>' + a.buildPos + "</span>" : '<span class="wat-pos wat-pos-done" aria-hidden="true">✓</span>';
    var head = pos + '<span class="wat-name">' + esc(a.name) + "</span>";
    var body = (tags.length ? '<span class="wat-tags">' + tags.join("") + "</span>" : "") + '<span class="wat-meta">' + esc(meta) + "</span>";
    var main = canOpen
      ? '<button type="button" class="wat-open" data-wat-open="' + esc(a.wfItemId) + '" data-wat-view="tree" aria-label="' + esc(a.name + ": open its Tree") + '"><span class="wat-row">' + head + "</span>" + body + "</button>"
      : '<div class="wat-open wat-static"><span class="wat-row">' + head + "</span>" + body + "</div>";
    var side = canOpen ? '<div class="wat-views"><button type="button" class="wat-view" data-wat-open="' + esc(a.wfItemId) + '" data-wat-view="tree" aria-label="' + esc(a.name + " Tree") + '">Tree</button><button type="button" class="wat-view" data-wat-open="' + esc(a.wfItemId) + '" data-wat-view="kanban" aria-label="' + esc(a.name + " Kanban") + '">Kanban</button></div>' : "";
    return '<li class="wat-leaf' + (a.contract ? "" : " is-pending") + '" data-wat-app="' + esc(a.key) + '">' + main + side + "</li>";
  }

  /* ---------------- Axon-style layout (pure, tested in node) ----------------
     spec = { root: {w,h}, rootOpen, branches: [{ id, w, h, open, leaves: [{w,h}] }] }
     dir "left": Akatsuki on the left, categories in a column to its right, each
       open category's apps in a column to the right of that, stacked top to bottom.
     dir "top": Akatsuki on top, categories in a row under it, each open
       category's apps stacked under it on a rail.
     Fold circles sit just outside the parent on the child side; links leave from them. */
  var PAD = 32, GAP = 96, VGAP = 72, LGAP = 12, CGAP = 14, COLGAP = 44, INDENT = 44, FOLD = 14;
  function sCurve(x0, y0, x1, y1, vertical) {
    if (vertical) { var my = (y0 + y1) / 2; return "M" + x0 + " " + y0 + "C" + x0 + " " + my + " " + x1 + " " + my + " " + x1 + " " + y1; }
    var mx = (x0 + x1) / 2; return "M" + x0 + " " + y0 + "C" + mx + " " + y0 + " " + mx + " " + y1 + " " + x1 + " " + y1;
  }
  function axonLayout(spec, dir) {
    spec = spec || {};
    var r = spec.root || { w: 250, h: 64 }, list = spec.rootOpen === false ? [] : (spec.branches || []);
    var kids = spec.hasBranches != null ? !!spec.hasBranches : (spec.branches || []).length > 0;
    var out = { root: null, rootFold: null, branches: [], links: [], width: 0, height: 0 };
    var maxHead = list.reduce(function (m, b) { return Math.max(m, b.w); }, 0);
    var maxLeaf = list.reduce(function (m, b) { return b.open ? b.leaves.reduce(function (n, l) { return Math.max(n, l.w); }, m) : m; }, 0);
    if (dir === "top") {
      var rowY = PAD + r.h + VGAP, x = PAD, bottom = rowY;
      list.forEach(function (b) {
        var open = !!b.open && b.leaves.length > 0, head = { x: x, y: rowY, w: b.w, h: b.h }, leaves = [], ly = rowY + b.h + FOLD * 2 + 10;
        if (open) b.leaves.forEach(function (l) { leaves.push({ x: x + INDENT, y: ly, w: l.w, h: l.h }); ly += l.h + LGAP; });
        var fold = b.leaves.length ? { x: x + 22, y: rowY + b.h + FOLD } : null;
        out.branches.push({ id: b.id, open: open, head: head, fold: fold, leaves: leaves });
        bottom = Math.max(bottom, open ? ly - LGAP : rowY + b.h + (fold ? FOLD * 2 : 0));
        var colW = open ? Math.max(b.w, INDENT + leaves.reduce(function (n, l) { return Math.max(n, l.w); }, 0)) : b.w;
        x += colW + COLGAP;
      });
      var rowRight = list.length ? x - COLGAP : PAD + r.w;
      var rx = Math.max(PAD, Math.round((PAD + rowRight) / 2 - r.w / 2));
      out.root = { x: rx, y: PAD, w: r.w, h: r.h };
      out.rootFold = kids ? { x: rx + r.w / 2, y: PAD + r.h + FOLD } : null;
      out.branches.forEach(function (b) {
        out.links.push(sCurve(rx + r.w / 2, PAD + r.h + FOLD * 2, b.head.x + b.head.w / 2, b.head.y, true));
        b.leaves.forEach(function (l) {
          var sx = b.fold.x, sy = b.fold.y + FOLD, cy = l.y + Math.min(22, l.h / 2);
          out.links.push("M" + sx + " " + sy + "V" + (cy - 12) + "Q" + sx + " " + cy + " " + (sx + 12) + " " + cy + "H" + l.x);
        });
      });
      out.width = Math.max(rowRight, rx + r.w) + PAD;
      out.height = Math.max(bottom, PAD + r.h) + PAD;
      return out;
    }
    var xCat = PAD + r.w + FOLD * 2 + GAP, xApp = xCat + maxHead + FOLD * 2 + GAP, y = PAD;
    list.forEach(function (b) {
      var open = !!b.open && b.leaves.length > 0, leaves = [], cy;
      if (open) {
        var top = y, first = null, last = null;
        b.leaves.forEach(function (l) { leaves.push({ x: xApp, y: y, w: l.w, h: l.h }); var c = y + l.h / 2; if (first == null) first = c; last = c; y += l.h + LGAP; });
        cy = (first + last) / 2;
        if (cy - b.h / 2 < top) cy = top + b.h / 2;
        y = Math.max(y - LGAP, cy + b.h / 2) + 22;
      } else { cy = y + b.h / 2; y += b.h + CGAP; }
      var head = { x: xCat, y: cy - b.h / 2, w: b.w, h: b.h };
      out.branches.push({ id: b.id, open: open, head: head, fold: b.leaves.length ? { x: xCat + b.w + FOLD, y: cy } : null, leaves: leaves });
    });
    var rcy = out.branches.length ? (out.branches[0].head.y + out.branches[0].head.h / 2 + out.branches[out.branches.length - 1].head.y + out.branches[out.branches.length - 1].head.h / 2) / 2 : PAD + r.h / 2;
    rcy = Math.max(rcy, PAD + r.h / 2);
    out.root = { x: PAD, y: rcy - r.h / 2, w: r.w, h: r.h };
    out.rootFold = kids ? { x: PAD + r.w + FOLD, y: rcy } : null;
    out.branches.forEach(function (b) {
      var hc = b.head.y + b.head.h / 2;
      out.links.push(sCurve(PAD + r.w + FOLD * 2, rcy, b.head.x, hc, false));
      b.leaves.forEach(function (l) { out.links.push(sCurve(b.fold.x + FOLD, hc, l.x, l.y + l.h / 2, false)); });
    });
    var anyOpen = out.branches.some(function (b) { return b.open; });
    out.width = (anyOpen ? xApp + maxLeaf : list.length ? xCat + maxHead + FOLD * 2 : PAD + r.w + FOLD * 2) + PAD;
    out.height = Math.max(y, rcy + r.h / 2 + PAD, PAD * 2 + r.h);
    return out;
  }

  // Which branches start open: what he folded or opened last time, else the
  // "Akatsuki" category (or the first one with apps).
  function defaultOpen(branches) {
    var withApps = branches.filter(function (g) { return g.apps.length; });
    var aka = withApps.filter(function (g) { return /akatsuki/i.test(g.label); })[0];
    return aka ? aka.key : withApps[0] ? withApps[0].key : null;
  }
  function branchKey(g, byCat) { return (byCat ? "c:" : "s:") + (byCat ? g.id : (g.status || "unset")); }
  function isOpen(g, first) { var v = view.fold[g.key]; return typeof v === "boolean" ? v : g.key === first; }

  var cam = { z: 1, x: 0, y: 0, frame: "start", drag: null, pts: null }, last = null;
  function render() {
    if (!root) return;
    var c = model && model.counts;
    root.querySelector("#watTally").innerHTML = c
      ? '<span class="wat-tally">Ongoing <b>' + c.ongoing + "</b> of " + c.total + '</span><span class="wat-tally">Contract pending <b>' + c.pending + "</b></span>" +
        (c.unset ? '<span class="wat-tally">No status yet <b>' + c.unset + "</b></span>" : "")
      : "";
    var st = root.querySelector("#watStatus"), text = "";
    if (status === "signedout") text = "Sign in to see your app tree.";
    else if (status === "loading" && !model) text = "Loading your app tree…";
    else if (status === "loading") text = "Refreshing…";
    else if (message) text = message + (model && savedAt ? " Showing the copy saved " + when(savedAt) + "." : "");
    else if (model && c && c.unset) text = view.group === "status" ? "Set a status for each app in Akatsuki’s Hub to sort the branches." : c.unset + (c.unset === 1 ? " app has" : " apps have") + " no status yet. Set it in Akatsuki’s Hub.";
    st.textContent = text;
    st.className = "wat-status" + (status === "error" || status === "unavailable" ? " is-warn" : "");
    root.querySelector("#watRetry").hidden = !(status === "error" || status === "unavailable" || status === "offline");
    var tree = root.querySelector("#watTree"), next = root.querySelector("#watNext"), axon = view.layout !== "list";
    root.querySelector("#watAxonBar").hidden = !(model && axon);
    if (!model) { tree.innerHTML = ""; tree.hidden = true; next.hidden = true; paintControls(false); return; }
    tree.hidden = false;
    var up = model.order.filter(function (a) { return a.status !== "paused"; }).slice(0, 3);
    next.hidden = !up.length;
    next.innerHTML = up.length ? '<span class="wat-next-k">Next to build</span><ol>' + up.map(function (a) { return "<li>" + esc(a.name) + "</li>"; }).join("") + "</ol>" : "";
    var cats = view.group === "category" ? categories() : null;
    var byCat = !!cats;
    var branches = (byCat ? byCategory(model, cats) : model.groups).map(function (g) { return Object.assign({}, g, { key: branchKey(g, byCat) }); });
    var first = defaultOpen(branches), rootOpen = !(axon && view.rootShut);
    tree.className = "wat-tree is-" + view.layout + (axon ? " is-axon" : "") + (byCat ? " by-category" : " by-status");
    var nCats = branches.filter(function (g) { return g.id !== "none" && g.id !== "archived"; }).length;
    var rootHtml = '<div class="wat-root"><span class="wat-root-mark" aria-hidden="true">⬢</span><span><b>Akatsuki</b><small>the base · ' + c.total + (c.total === 1 ? " app" : " apps") +
      (byCat ? " · " + nCats + " categories" : "") + "</small></span></div>";
    var list = '<ul class="wat-branches" aria-label="' + (byCat ? "Apps by category" : "Apps by status") + '">' + (rootOpen ? branches.map(function (g) {
      var attr = byCat ? ' data-wat-cat="' + esc(g.id) + '"' + (g.hue != null ? ' style="--fh:' + g.hue + '"' : "") + (g.focus ? ' data-wat-focus="1"' : "") : ' data-wat-status="' + esc(g.status || "unset") + '"';
      var open = !axon || isOpen(g, first);
      var empty = '<span class="' + (axon ? "wat-sr" : "wat-empty") + '">No apps from the tree in this category.</span>';
      var leaves = !g.apps.length ? (axon ? "" : '<li class="wat-empty">No apps from the tree in this category.</li>') : open ? g.apps.map(function (a) { return appHtml(a, byCat); }).join("") : "";
      var fold = axon && g.apps.length ? '<button type="button" class="wat-fold" data-wat-fold="' + esc(g.key) + '" aria-expanded="' + open + '" aria-label="' + esc((open ? "Fold " : "Open ") + g.label) + '">' + (open ? "−" : "+") + "</button>" : "";
      return '<li class="wat-branch' + (open ? "" : " is-folded") + '" data-wat-key="' + esc(g.key) + '"' + attr + '><h3 class="wat-branch-head"><span>' + esc(g.label) + "</span><b>" + g.apps.length + "</b>" + (axon && !g.apps.length ? empty : "") + "</h3>" + fold +
        '<ul class="wat-leaves" aria-label="' + esc(g.label) + '">' + leaves + "</ul></li>";
    }).join("") : "") + "</ul>";
    var services = model.services.length ? '<p class="wat-services">Services on the hub: ' + esc(model.services.join(" · ")) + "</p>" : "";
    if (!axon) { tree.innerHTML = rootHtml + list + services; last = null; paintControls(byCat); return; }
    var rootFold = branches.length ? '<button type="button" class="wat-fold wat-fold-root" data-wat-fold-root="1" aria-expanded="' + rootOpen + '" aria-label="' + (rootOpen ? "Fold Akatsuki" : "Open Akatsuki") + '">' + (rootOpen ? "−" : "+") + "</button>" : "";
    var shut = rootOpen ? "" : '<p class="wat-shut">' + branches.length + (byCat ? " categories" : " branches") + " and " + c.total + " apps are folded. Press + on Akatsuki to open them.</p>";
    tree.innerHTML = '<div class="wat-canvas" id="watCanvas" tabindex="0" aria-label="App tree. Drag to move, use the zoom buttons or the + and − keys to zoom."><div class="wat-stage" id="watStage">' +
      '<svg class="wat-links" aria-hidden="true"></svg>' + rootHtml + rootFold + list + "</div></div>" + shut + services;
    last = { byCat: byCat, rootOpen: rootOpen };
    paintControls(byCat);
    place();
  }

  // Measure the cards, place them, draw the links, then frame the view.
  function place() {
    var canvas = root && root.querySelector("#watCanvas"), stage = canvas && canvas.querySelector("#watStage");
    if (!stage) return;
    var rEl = stage.querySelector(".wat-root"), bEls = Array.prototype.slice.call(stage.querySelectorAll(".wat-branch"));
    var rf = stage.querySelector("[data-wat-fold-root]");
    var spec = { root: { w: rEl.offsetWidth || 250, h: rEl.offsetHeight || 64 }, rootOpen: last.rootOpen, hasBranches: !!rf, branches: bEls.map(function (li) {
      var h = li.querySelector(".wat-branch-head");
      return { id: li.getAttribute("data-wat-key"), w: h.offsetWidth || 210, h: h.offsetHeight || 44, open: !li.classList.contains("is-folded"),
        leaves: Array.prototype.map.call(li.querySelectorAll(".wat-leaf"), function (l) { return { w: l.offsetWidth || 320, h: l.offsetHeight || 96 }; }),
        count: Number(h.querySelector("b").textContent) || 0 };
    }) };
    // a folded branch has no leaves in the page but can still be opened
    spec.branches.forEach(function (b) { if (!b.leaves.length && b.count) b.leaves = [{ w: 0, h: 0 }]; });
    var L = axonLayout(spec, view.layout);
    function at(el, x, y) { el.style.left = Math.round(x) + "px"; el.style.top = Math.round(y) + "px"; }
    at(rEl, L.root.x, L.root.y);
    if (rf && L.rootFold) at(rf, L.rootFold.x, L.rootFold.y);
    L.branches.forEach(function (b, i) {
      var li = bEls[i]; if (!li) return;
      at(li.querySelector(".wat-branch-head"), b.head.x, b.head.y);
      var f = li.querySelector(".wat-fold"); if (f && b.fold) at(f, b.fold.x, b.fold.y);
      Array.prototype.forEach.call(li.querySelectorAll(".wat-leaf"), function (el, j) { if (b.leaves[j]) at(el, b.leaves[j].x, b.leaves[j].y); });
    });
    var svg = stage.querySelector(".wat-links");
    svg.setAttribute("width", L.width); svg.setAttribute("height", L.height); svg.setAttribute("viewBox", "0 0 " + L.width + " " + L.height);
    svg.innerHTML = L.links.map(function (d) { return '<path d="' + d + '"></path>'; }).join("");
    stage.style.width = L.width + "px"; stage.style.height = L.height + "px";
    cam.w = L.width; cam.h = L.height; cam.root = L.root;
    if (cam.frame) frame(cam.frame); else paintCam();
  }

  function frame(kind) {
    var canvas = root && root.querySelector("#watCanvas");
    if (!canvas) return;
    var vw = canvas.clientWidth, vh = canvas.clientHeight;
    if (!vw || !vh || !cam.w) { cam.frame = kind; return; }   // not on screen yet; the resize watcher frames it
    var fit = Math.min(1, (vw - 24) / cam.w, (vh - 24) / cam.h);
    if (kind === "fit") cam.z = Math.max(0.2, fit);
    else cam.z = Math.max(Math.min(1, fit), Math.min(1, vw < 700 ? 0.55 : 0.7));
    var w = cam.w * cam.z, h = cam.h * cam.z, r = cam.root || { x: 0, y: 0, w: 0, h: 0 };
    cam.x = w <= vw ? (vw - w) / 2 : view.layout === "top" ? Math.min(12, vw / 2 - (r.x + r.w / 2) * cam.z) : 12;
    cam.y = h <= vh ? (vh - h) / 2 : view.layout === "top" ? 12 : Math.min(12, vh / 2 - (r.y + r.h / 2) * cam.z);
    cam.frame = null;
    paintCam();
  }
  function paintCam() {
    var stage = root && root.querySelector("#watStage"), pct = root && root.querySelector("#watZoomPct");
    if (stage) stage.style.transform = "translate(" + Math.round(cam.x) + "px," + Math.round(cam.y) + "px) scale(" + cam.z.toFixed(3) + ")";
    if (pct) pct.textContent = Math.round(cam.z * 100) + "%";
  }
  function zoomAt(k, px, py) {
    var canvas = root.querySelector("#watCanvas"); if (!canvas) return;
    if (px == null) { px = canvas.clientWidth / 2; py = canvas.clientHeight / 2; }
    var z = Math.max(0.2, Math.min(2, cam.z * k)), s = z / cam.z;
    cam.x = px - (px - cam.x) * s; cam.y = py - (py - cam.y) * s; cam.z = z; cam.frame = null;
    paintCam();
  }
  function setAll(open) {
    var cats = view.group === "category" ? categories() : null, byCat = !!cats;
    var branches = model ? (byCat ? byCategory(model, cats) : model.groups) : [];
    branches.forEach(function (g) { view.fold[branchKey(g, byCat)] = open; });
    view.rootShut = false; saveView(); cam.frame = "fit"; render();
  }

  function paintControls(byCat) {
    Array.prototype.forEach.call(root.querySelectorAll("[data-wat-set]"), function (b) {
      var k = b.getAttribute("data-wat-set"), v = b.getAttribute("data-wat-val");
      b.setAttribute("aria-pressed", String(view[k] === v));
    });
    var hint = root.querySelector("#watCatHint");
    if (hint) {
      var none = byCat && model && byCategory(model, categories()).filter(function (g) { return g.id === "none"; })[0];
      hint.hidden = !(none && none.apps.length);
      hint.textContent = none && none.apps.length ? none.apps.length + (none.apps.length === 1 ? " app has" : " apps have") + " no category. Add its Weekly Focus app to a group on the Week board, or pair it in Akatsuki’s Hub." : "";
    }
  }

  function refresh() {
    if (!root || !host) return;
    var ctx = host.context();
    if (!ctx) { request++; model = null; owner = null; status = "signedout"; message = ""; render(); return; }
    if (owner !== ctx.owner) { model = null; savedAt = null; owner = ctx.owner; var saved = readCache(ctx.owner); if (saved) { model = build(Object.assign({ now: Date.now() }, saved.data)); savedAt = saved.at; } }
    if (typeof navigator !== "undefined" && navigator.onLine === false) { status = "offline"; message = "You are offline. The app tree updates when you are back online."; render(); return; }
    var mine = ++request; status = "loading"; message = ""; render();
    load(ctx.client, ctx.owner).then(function (data) {
      if (mine !== request || !ctx.current()) return;
      writeCache(ctx.owner, data); savedAt = Date.now();
      model = build(Object.assign({ now: Date.now() }, data)); status = "ready"; message = ""; render();
    }, function (e) {
      if (mine !== request || !ctx.current()) return;
      var k = classify(e); status = k.status; message = k.message; render();
    });
  }

  // After a board load or sign-in: re-read when the account changed, else just repaint.
  function sync() {
    if (!root || !host) return;
    var ctx = host.context();
    if ((ctx ? ctx.owner : null) !== owner || (ctx && status === "signedout")) refresh(); else render();
  }

  function mount(container, h) {
    host = h;
    if (root && root.parentNode === container) return;
    root = document.createElement("div"); root.className = "wat"; root.id = "appTree";
    root.innerHTML =
      '<header class="wat-top"><div><div class="wat-eyebrow">All your apps</div><h2>App tree</h2>' +
        '<p class="wat-sub">Akatsuki is the base, your categories branch off it and every app hangs from its category. Statuses, priorities and build order are the ones you set in <a href="' + HUB_URL + '" target="_blank" rel="noopener">Akatsuki’s Hub</a>; change them there. Use + and − to fold a branch, drag to move around, and tap an app to open its Tree and Kanban.</p></div>' +
        '<div class="wat-right" id="watTally"></div></header>' +
      '<div class="wat-bar"><p class="wat-status" id="watStatus" role="status" aria-live="polite"></p><button type="button" class="tbtn" id="watRetry" hidden>Try again</button><button type="button" class="tbtn" id="watRefresh">Refresh</button></div>' +
      '<div class="wat-controls">' +
        '<div class="wat-seg" role="group" aria-label="Group apps by"><span class="wat-seg-k">Group by</span>' +
          '<button type="button" data-wat-set="group" data-wat-val="category" aria-pressed="false">Category</button>' +
          '<button type="button" data-wat-set="group" data-wat-val="status" aria-pressed="false">Status</button></div>' +
        '<div class="wat-seg" role="group" aria-label="Where Akatsuki sits"><span class="wat-seg-k">Akatsuki on</span>' +
          '<button type="button" data-wat-set="layout" data-wat-val="left" aria-pressed="false">Left</button>' +
          '<button type="button" data-wat-set="layout" data-wat-val="top" aria-pressed="false">Top</button>' +
          '<button type="button" data-wat-set="layout" data-wat-val="list" aria-pressed="false" aria-label="List view">List</button></div>' +
        '<div class="wat-axonbar" id="watAxonBar" hidden>' +
          '<button type="button" class="wat-pill" data-wat-all="open">Expand all</button>' +
          '<button type="button" class="wat-pill" data-wat-all="shut">Collapse all</button>' +
          '<div class="wat-seg wat-zoom" role="group" aria-label="Zoom"><button type="button" data-wat-zoom="out" aria-label="Zoom out">−</button><span class="wat-zoom-pct" id="watZoomPct" aria-live="polite">100%</span>' +
            '<button type="button" data-wat-zoom="in" aria-label="Zoom in">+</button><button type="button" data-wat-zoom="fit" class="wat-fit">Fit</button></div></div>' +
      '</div>' +
      '<p class="wat-hint" id="watCatHint" hidden></p>' +
      '<div class="wat-next" id="watNext" hidden></div>' +
      '<div class="wat-tree" id="watTree" hidden></div>';
    container.appendChild(root);
    root.addEventListener("click", function (e) {
      if (cam.moved) { cam.moved = false; if (e.target.closest("#watCanvas")) { e.preventDefault(); return; } }
      var b = e.target.closest("[data-wat-open]");
      if (b) { host.open(b.getAttribute("data-wat-open"), b, b.getAttribute("data-wat-view")); return; }
      var f = e.target.closest("[data-wat-fold]");
      if (f) { var k = f.getAttribute("data-wat-fold"); view.fold[k] = f.getAttribute("aria-expanded") !== "true"; saveView(); render(); refocus('[data-wat-fold="' + k + '"]'); return; }
      if (e.target.closest("[data-wat-fold-root]")) { view.rootShut = !view.rootShut; saveView(); cam.frame = "fit"; render(); refocus("[data-wat-fold-root]"); return; }
      var all = e.target.closest("[data-wat-all]");
      if (all) { setAll(all.getAttribute("data-wat-all") === "open"); return; }
      var z = e.target.closest("[data-wat-zoom]");
      if (z) { var how = z.getAttribute("data-wat-zoom"); if (how === "fit") frame("fit"); else zoomAt(how === "in" ? 1.2 : 1 / 1.2); return; }
      var set = e.target.closest("[data-wat-set]");
      if (set) { var key = set.getAttribute("data-wat-set"), val = set.getAttribute("data-wat-val"); if (view[key] !== val) { view[key] = val; saveView(); cam.frame = "start"; render(); } return; }
      if (e.target.closest("#watRetry,#watRefresh")) refresh();
    });
    // Drag to move (one finger or the mouse), pinch or Ctrl/⌘+wheel or the wheel to zoom.
    root.addEventListener("pointerdown", function (e) {
      var canvas = e.target.closest("#watCanvas"); if (!canvas) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!cam.pts) cam.moved = false;
      cam.pts = cam.pts || {}; cam.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(cam.pts);
      if (ids.length === 1) {
        if (e.target.closest("button,a")) { cam.pts = null; return; }
        cam.drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y };
      } else if (ids.length === 2) {
        var a = cam.pts[ids[0]], b = cam.pts[ids[1]]; cam.drag = null;
        cam.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: cam.z };
      }
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });
    root.addEventListener("pointermove", function (e) {
      if (!cam.pts || !cam.pts[e.pointerId]) return;
      cam.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var canvas = root.querySelector("#watCanvas"); if (!canvas) return;
      var ids = Object.keys(cam.pts);
      if (ids.length === 2 && cam.pinch) {
        var a = cam.pts[ids[0]], b = cam.pts[ids[1]], box = canvas.getBoundingClientRect();
        var d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        zoomAt(cam.pinch.z * d / cam.pinch.d / cam.z, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
        cam.moved = true; return;
      }
      if (!cam.drag) return;
      var dx = e.clientX - cam.drag.x, dy = e.clientY - cam.drag.y;
      if (!cam.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      cam.moved = true; canvas.classList.add("is-dragging");
      cam.x = cam.drag.cx + dx; cam.y = cam.drag.cy + dy; cam.frame = null; paintCam();
    });
    function end(e) {
      if (!cam.pts) return;
      delete cam.pts[e.pointerId];
      if (!Object.keys(cam.pts).length) { cam.pts = null; cam.drag = null; cam.pinch = null; }
      var canvas = root.querySelector("#watCanvas"); if (canvas) canvas.classList.remove("is-dragging");
    }
    root.addEventListener("pointerup", end); root.addEventListener("pointercancel", end);
    root.addEventListener("wheel", function (e) {
      var canvas = e.target.closest("#watCanvas"); if (!canvas) return;
      e.preventDefault();
      var box = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey || e.metaKey ? 0.01 : 0.002)), e.clientX - box.left, e.clientY - box.top);
    }, { passive: false });
    root.addEventListener("keydown", function (e) {
      if (!e.target.matches || !e.target.matches("#watCanvas")) return;
      var step = 60, k = e.key;
      if (k === "+" || k === "=") zoomAt(1.2); else if (k === "-" || k === "_") zoomAt(1 / 1.2); else if (k === "0") frame("fit");
      else if (k === "ArrowLeft") { cam.x += step; paintCam(); } else if (k === "ArrowRight") { cam.x -= step; paintCam(); }
      else if (k === "ArrowUp") { cam.y += step; paintCam(); } else if (k === "ArrowDown") { cam.y -= step; paintCam(); } else return;
      e.preventDefault();
    });
    // Frame the tree once it is on screen, and again when the window is turned or resized while untouched.
    if (typeof ResizeObserver === "function") {
      var size = { w: 0, h: 0 };
      new ResizeObserver(function () {
        var canvas = root.querySelector("#watCanvas"); if (!canvas) return;
        var w = canvas.clientWidth, h2 = canvas.clientHeight;
        if (w === size.w && h2 === size.h) return;
        size = { w: w, h: h2 };
        if (cam.frame) frame(cam.frame);
      }).observe(root);
    }
  }
  function refocus(sel) { var el = null; try { el = root.querySelector(sel); } catch (e) {} if (el) try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }

  var api = { build: build, byCategory: byCategory, axonLayout: axonLayout, defaultOpen: defaultOpen, load: load, classify: classify, normalizeName: normalizeName, close: close, wfKey: wfKey, ago: ago,
    mount: mount, refresh: refresh, render: render, sync: sync, STATUS: STATUS, HUB_URL: HUB_URL };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.WFAppTree = api;
})();
