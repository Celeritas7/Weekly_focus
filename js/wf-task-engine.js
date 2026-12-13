/* Nested task rules. Pure and immutable; storage/ownership/reminders belong to adapters. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./wf-task-data.js"));
  else root.WFTaskEngine = factory(root.WFTaskData);
})(typeof globalThis !== "undefined" ? globalThis : this, function (Data) {
  "use strict";
  if (!Data) throw new Error("Task data module is required");
  function analyze(items) {
    var issues = Data.inspect(items), nodes = Data.normalize(items), byId = new Map(), children = new Map();
    nodes.forEach(function (n) { byId.set(String(n.id), n); children.set(String(n.id), []); });
    nodes.forEach(function (n) {
      if (n.parentId == null) return;
      var parent = String(n.parentId);
      if (!byId.has(parent)) issues.push({ code: "missing-parent", id: n.id, parentId: n.parentId });
      else children.get(parent).push(String(n.id));
    });
    // Iterative walks handle imported order and deep trees without call-stack overflow.
    var finished = new Set();
    nodes.forEach(function (n) {
      var id = String(n.id), path = new Set();
      while (byId.has(id) && !finished.has(id)) {
        if (path.has(id)) { issues.push({ code: "cycle", id: id }); break; }
        path.add(id); var parent = byId.get(id).parentId;
        if (parent == null) break;
        id = String(parent);
      }
      path.forEach(function (key) { finished.add(key); });
    });
    var order = [], active = new Set(), actionable = new Set();
    if (!issues.length) {
      var stack = nodes.filter(function (n) { return n.parentId == null; }).map(function (n) { return String(n.id); }).reverse();
      while (stack.length) {
        var key = stack.pop(), node = byId.get(key), parentKey = node.parentId == null ? null : String(node.parentId);
        order.push(key);
        if (!node.del && !node.archived && (parentKey === null || active.has(parentKey))) {
          active.add(key);
          if (!node.lat && (parentKey === null || actionable.has(parentKey))) actionable.add(key);
        }
        var kids = children.get(key);
        for (var i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
      }
    }
    return { nodes: nodes, byId: byId, children: children, order: order, active: active, actionable: actionable, issues: issues };
  }
  function descendants(graph, id) {
    var out = [], stack = (graph.children.get(String(id)) || []).slice().reverse();
    while (stack.length) {
      var key = stack.pop();
      if (!graph.active.has(key)) continue;
      out.push(key); var kids = graph.children.get(key);
      for (var i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return out;
  }
  function completion(items, id) {
    var g = analyze(items), key = String(id), blocked = [];
    if (!g.issues.length && g.active.has(key)) blocked = descendants(g, key).filter(function (k) { return !g.byId.get(k).done; });
    return { allowed: !g.issues.length && g.active.has(key) && !blocked.length, blockerIds: blocked, issues: g.issues,
      reason: g.issues.length ? "Repair the checklist references first." : !g.active.has(key) ? "This task is archived, deleted or unavailable." : blocked.length ? "Finish the nested subtasks first." : "" };
  }
  function progress(items, id) {
    return graphProgress(analyze(items), id);
  }
  function graphProgress(g, id) {
    var scoped = id != null, key = String(id);
    var result = { done: 0, total: 0, pct: null, kind: "none", blockerIds: [], issues: g.issues };
    if (scoped && !g.byId.has(key)) result.issues.push({ code: "missing-task", id: id });
    if (result.issues.length) { result.kind = "unresolved"; return result; }
    if (scoped && !g.active.has(key)) { result.kind = "inactive"; return result; }
    var ids = scoped ? descendants(g, key) : g.order.filter(function (k) { return g.active.has(k); });
    // Wrappers do not turn into new work units when their last child is archived.
    var leaves = ids.filter(function (k) { return !g.children.get(k).length; });
    result.total = leaves.length;
    result.done = leaves.filter(function (k) { return g.byId.get(k).done; }).length;
    result.blockerIds = ids.filter(function (k) { return !g.byId.get(k).done; });
    result.pct = result.total ? result.done / result.total : null;
    result.kind = result.total ? "checklist" : (scoped ? g.children.get(key).length > 0 : g.nodes.length > 0) ? "empty-active" : "none";
    return result;
  }
  function checklistSummary(items) {
    var graph = analyze(items), result = graphProgress(graph), depth = new Map();
    result.blockers = [];
    graph.order.forEach(function (id) {
      if (!graph.active.has(id)) return;
      var task = graph.byId.get(id);
      var level = task.parentId == null ? 0 : depth.get(String(task.parentId)) + 1;
      depth.set(id, level);
      if (!task.done) result.blockers.push({ text: task.t || "Untitled task", depth: level,
        parent: graph.children.get(id).length > 0, parked: !graph.actionable.has(id) });
    });
    return result;
  }
  // Weekly goal references address existing tasks; they do not copy tasks,
  // change completion, or relax the guarded production checklist writer.
  function refId(value) {
    return (typeof value==="string" && value.length>0) ||
      (typeof value==="number" && Number.isSafeInteger(value));
  }
  function referenceGraph(entry) {
    if (!entry || (entry.taskSchemaVersion!=null &&
        (!Number.isInteger(entry.taskSchemaVersion) || entry.taskSchemaVersion<1 ||
          entry.taskSchemaVersion>Data.writerVersion))) return null;
    var graph=analyze(entry.subtasks), stable=new Set();
    (Array.isArray(entry.subtasks)?entry.subtasks:[]).forEach(function(node) {
      if (node && refId(node.id) && node.id) stable.add(String(node.id));
    });
    return graph.issues.length ? null : {graph:graph,stable:stable};
  }
  function referenceChoices(entry) {
    var source=referenceGraph(entry); if (!source) return [];
    var g=source.graph, depths=new Map(), out=[];
    g.order.forEach(function(id) {
      var node=g.byId.get(id), depth=node.parentId==null?0:depths.get(String(node.parentId))+1;
      depths.set(id,depth);
      if (g.active.has(id) && source.stable.has(id)) out.push({id:id,text:node.t||"Untitled task",depth:depth});
    });
    return out;
  }
  function referenceSummary(projects,references) {
    var index=new Map((projects||[]).map(function(p){return [p.itemKey,p];}));
    var graphs=new Map(), covered=new Set(), leaves=new Set(), blockers=new Map(), refSeen=new Set();
    var result={kind:"none",done:0,total:0,pct:null,refs:[],remaining:[],inactive:0,unresolved:0};
    (references||[]).forEach(function(ref) {
      var item=ref.itemKey, id=String(ref.taskId), address=JSON.stringify([item,id]);
      if (refSeen.has(address)) return;
      refSeen.add(address);
      var project=index.get(item), state={itemKey:item,taskId:id,title:id,kind:"unresolved",pending:false};
      if (project && !graphs.has(item)) graphs.set(item,referenceGraph(project.entry));
      var source=graphs.get(item), g=source && source.graph, node=g && g.byId.get(id);
      if (!node || !source.stable.has(id)) {
        result.unresolved++;
      } else {
        state.title=node.t||"Untitled task";
        if (project.inactive || !g.active.has(id)) { state.kind="inactive"; result.inactive++; }
        else {
          var ids=[id].concat(descendants(g,id));
          state.kind="checklist"; state.pending=ids.some(function(k){return !g.byId.get(k).done;});
          ids.forEach(function(k){
            var t=g.byId.get(k), key=JSON.stringify([item,k]);
            if (covered.has(key)) return;
            covered.add(key);
            if (!g.children.get(k).length && !leaves.has(key)) {
              leaves.add(key); result.total++; if (t.done) result.done++;
            }
            if (!t.done) blockers.set(key,{itemKey:item,taskId:k,text:t.t||"Untitled task",
              parent:g.children.get(k).length>0,parked:!g.actionable.has(k)});
          });
        }
      }
      result.refs.push(state);
    });
    result.remaining=Array.from(blockers.values());
    result.kind=result.unresolved?"unresolved":result.total?"checklist":result.refs.length?"empty-active":"none";
    result.pct=result.kind==="checklist"?result.done/result.total:null;
    return result;
  }
  // F2: pure left-to-right layout over the existing active task graph.
  // Hidden branches retain their full leaf totals; no parent is inferred
  // from its title or position. The virtual project root has a null ID.
  function diagramLayout(entry, collapsed) {
    var source=referenceGraph(entry), cardWidth=248, cardHeight=124, gapX=72, gapY=24, pad=20;
    var result={kind:"unresolved",nodes:[],edges:[],width:0,height:0,cardWidth:cardWidth,cardHeight:cardHeight};
    if (!source) return result;
    var g=source.graph, counts=new Map(), roots=[], hidden=new Set(collapsed||[]);
    g.order.slice().reverse().forEach(function(id) {
      if (!g.active.has(id)) return;
      var node=g.byId.get(id), kids=g.children.get(id).filter(function(k){return g.active.has(k);});
      var total={done:0,total:0,open:node.done?0:1};
      if (!g.children.get(id).length) { total.total=1; total.done=node.done?1:0; }
      kids.forEach(function(k){var c=counts.get(k);total.done+=c.done;total.total+=c.total;total.open+=c.open;});
      counts.set(id,total);
    });
    roots=g.order.filter(function(id){return g.active.has(id)&&g.byId.get(id).parentId==null;});
    var rootTotal={done:0,total:0,open:0};
    roots.forEach(function(id){var c=counts.get(id);rootTotal.done+=c.done;rootTotal.total+=c.total;rootTotal.open+=c.open;});
    var map=new Map(), stack=[{id:null,parent:null,depth:0}], ordered=[];
    while(stack.length){
      var f=stack.pop(), id=f.id, task=id===null?null:g.byId.get(id), kids=id===null?roots:g.children.get(id).filter(function(k){return g.active.has(k);});
      var total=id===null?rootTotal:counts.get(id);
      var tag=task && (task.kind||task.type), checkpoint=task&&(task.checkpoint===true||tag==="checkpoint"||tag==="review"||tag==="milestone");
      var kind=id===null?"project":checkpoint?"checkpoint":tag==="phase"?"phase":tag==="batch"?"batch":g.children.get(id).length?"branch":"task";
      var status=id===null?(total.open?"Open":total.total?"Complete":"No active tasks"):
        !g.actionable.has(id)?"Parked":task.done?(total.open?"Marked done; branch open":"Complete"):"Open";
      var node={id:id,parentId:f.parent,depth:f.depth,title:task?String(task.t||"Untitled task"):"",kind:kind,status:status,
        done:total.done,total:total.total,open:total.open,hasChildren:kids.length>0,collapsed:kids.length>0&&hidden.has(id),
        children:[],x:pad+f.depth*(cardWidth+gapX),y:0};
      map.set(id,node);ordered.push(node);
      if(id!==null)map.get(f.parent).children.push(id);
      if(!node.collapsed)for(var i=kids.length-1;i>=0;i--)stack.push({id:kids[i],parent:id,depth:f.depth+1});
    }
    // Assign terminal visible rows in preorder, then center each parent on
    // the span of its visible descendants. Iterative passes handle deep trees.
    var row=0;
    ordered.forEach(function(n){if(!n.children.length)n.y=pad+(row++)*(cardHeight+gapY);});
    ordered.slice().reverse().forEach(function(n){
      if(n.children.length)n.y=(map.get(n.children[0]).y+map.get(n.children[n.children.length-1]).y)/2;
    });
    var width=0,height=0;
    ordered.forEach(function(n){
      width=Math.max(width,n.x+cardWidth+pad);height=Math.max(height,n.y+cardHeight+pad);
      if(n.id===null)return;
      var p=map.get(n.parentId),x1=p.x+cardWidth,y1=p.y+cardHeight/2,x2=n.x,y2=n.y+cardHeight/2,mid=(x1+x2)/2;
      result.edges.push({from:p.id,to:n.id,path:"M"+x1+" "+y1+" H"+mid+" V"+y2+" H"+x2});
    });
    result.kind=roots.length?"ready":g.nodes.length?"empty-active":"none";
    result.nodes=ordered;result.width=width;result.height=height;
    return result;
  }
  // Kanban: one card per active task, in saved checklist order. Columns are
  // only the states Weekly Focus stores: open, parked (lat on the task or an
  // ancestor; Roadmap "skipped" is stored the same way) and done. Archived
  // and deleted branches stay out, as they do in the tree and checklist.
  // Moves name the existing task action; the app decides whether writes are
  // available (format, sync mode) before running one.
  var KANBAN_COLUMNS=[{id:"open",label:"Open"},{id:"parked",label:"Parked"},{id:"done",label:"Done"}];
  function kanbanKind(task, hasChildren) {
    var tag=task.kind||task.type;
    if (task.checkpoint===true||tag==="checkpoint"||tag==="review"||tag==="milestone") return "checkpoint";
    return tag==="phase"?"phase":tag==="batch"?"batch":hasChildren?"branch":"task";
  }
  function kanbanModel(entry, options) {
    var opts=options||{}, source=referenceGraph(entry);
    var result={kind:"unresolved",columns:KANBAN_COLUMNS.map(function(c){return {id:c.id,label:c.label,cards:[]};}),
      branches:[],branch:null,total:0};
    if (!source) return result;
    var g=source.graph, counts=new Map(), depth=new Map();
    g.order.slice().reverse().forEach(function(id){
      if (!g.active.has(id)) return;
      var node=g.byId.get(id), c={done:0,total:0};
      if (!g.children.get(id).length) { c.total=1; c.done=node.done?1:0; }
      g.children.get(id).forEach(function(k){var x=counts.get(k);if(x){c.done+=x.done;c.total+=x.total;}});
      counts.set(id,c);
    });
    var branch=opts.branch==null?null:String(opts.branch), scope=null;
    if (branch!==null && g.active.has(branch) && g.children.get(branch).some(function(k){return g.active.has(k);})) {
      scope=new Set([branch].concat(descendants(g,branch)));result.branch=branch;
    }
    g.order.forEach(function(id){
      if (!g.active.has(id)) return;
      var task=g.byId.get(id), parent=task.parentId==null?null:String(task.parentId);
      var level=0;for (var hop=parent; hop!==null && g.byId.has(hop) && level<=g.order.length; level++) hop=g.byId.get(hop).parentId==null?null:String(g.byId.get(hop).parentId);
      depth.set(id,level);
      var kids=g.children.get(id).filter(function(k){return g.active.has(k);});
      if (kids.length) result.branches.push({id:id,title:String(task.t||"Untitled task"),depth:level,
        parent:parent===null?"":String(g.byId.get(parent).t||"Untitled task")});
      if (scope && !scope.has(id)) return;
      var path=[], up=parent, parkedBy=null;
      while (up!==null) {
        var anc=g.byId.get(up); path.unshift(String(anc.t||"Untitled task"));
        if (anc.lat && parkedBy===null) parkedBy=String(anc.t||"Untitled task");
        up=anc.parentId==null?null:String(anc.parentId);
      }
      var parked=!g.actionable.has(id), column=task.done?"done":parked?"parked":"open";
      var c=counts.get(id), blockers=task.done?[]:descendants(g,id).filter(function(k){return !g.byId.get(k).done;});
      var finish=blockers.length?{allowed:false,reason:"Finish "+blockers.length+" nested "+(blockers.length===1?"task":"tasks")+" first."}:{allowed:true,action:"done"};
      var moves={};
      if (column==="open") { moves.done=finish; moves.parked={allowed:true,action:"park"}; }
      else if (column==="parked") {
        moves.open=task.lat?{allowed:true,action:"unpark"}:{allowed:false,reason:"Bring back “"+parkedBy+"” first."};
        moves.done=finish;
      } else {
        moves.open={allowed:true,action:"reopen"};
        moves.parked={allowed:false,reason:"Reopen it before parking."};
      }
      var card={id:id,title:String(task.t||"Untitled task"),kind:kanbanKind(task,kids.length>0),column:column,
        path:path,parentId:parent,depth:depth.get(id),done:!!task.done,directlyParked:!!task.lat,parkedBy:task.lat?null:parkedBy,
        when:task.when?String(task.when):"",urgent:!!task.urg,countdown:!!(task.dl&&task.when),
        progress:kids.length?{done:c.done,total:c.total}:null,moves:moves};
      result.columns.forEach(function(col){if(col.id===column)col.cards.push(card);});
      result.total++;
    });
    result.kind=result.total?"ready":g.nodes.length?"empty-active":"none";
    return result;
  }
  // Each eligible leaf counts once for the selected branch (or the project).
  function branchProgress(entry, branch) {
    var source=referenceGraph(entry); if (!source) return null;
    var g=source.graph, key=branch==null?null:String(branch);
    if (key!==null && !g.active.has(key)) return null;
    var ids=key===null?g.order.filter(function(k){return g.active.has(k);}):descendants(g,key);
    var leaves=ids.filter(function(k){return !g.children.get(k).length;});
    return {done:leaves.filter(function(k){return g.byId.get(k).done;}).length,total:leaves.length};
  }
  function failed(items, reason, blockers, issues) {
    return { ok: false, items: Data.copy(items), changedIds: [], reason: reason, blockerIds: blockers || [], issues: issues || [] };
  }
  function transition(before, proposed, options) {
    var old = analyze(before), inputIssues = Data.inspect(proposed), opts = options || {};
    if (inputIssues.length) return failed(before, "Repair the checklist references first.", [], inputIssues);
    var next = analyze((proposed || []).map(function (n) {
      var previous = old.byId.get(String(n.id || Data.legacyId(n.t)));
      // Omission by an older editor cannot erase provenance, history or relationships.
      return Object.assign(Object.create(null), previous || {}, Data.copy(n));
    }));
    if (old.issues.length || next.issues.length) return failed(before, "Repair the checklist references first.", [], old.issues.concat(next.issues));
    if (old.nodes.some(function (n) { return !next.byId.has(String(n.id)); })) return failed(before, "Keep removed tasks as tombstones so their identity and history survive.");
    var blocked = new Set();
    next.nodes.forEach(function (n) {
      var key = String(n.id), previous = old.byId.get(key);
      if (!n.done || (previous && previous.done)) return;
      // Hidden branches cannot be marked done through bulk or forged UI actions.
      if (!next.active.has(key)) { blocked.add(key); return; }
      descendants(next, key).forEach(function (child) { if (!next.byId.get(child).done) blocked.add(child); });
    });
    if (blocked.size) return failed(before, "Finish the active nested subtasks before completing their parent.", Array.from(blocked));
    // Propagate unfinished descendants upward once, bottom-up. Never auto-complete.
    next.order.slice().reverse().forEach(function (key) {
      var n = next.byId.get(key);
      if (!next.active.has(key) || n.done || n.parentId == null) return;
      var parent = next.byId.get(String(n.parentId));
      if (parent && next.active.has(String(parent.id))) parent.done = false;
    });
    var clock = Number(opts.now == null ? Date.now() : opts.now);
    if (!Number.isFinite(clock) || clock < 0) return failed(before, "Invalid task edit time.");
    next.nodes.concat(old.nodes).forEach(function (n) { var u = Number(n.u); if (Number.isFinite(u)) clock = Math.max(clock, u + 1); });
    var changed = [];
    next.nodes.forEach(function (n) {
      var previous = old.byId.get(String(n.id));
      if (!previous || Data.canonical(previous) !== Data.canonical(n)) { n.u = clock; changed.push(n.id); }
    });
    return { ok: true, items: next.nodes, changedIds: changed, blockerIds: [], issues: [], reason: "" };
  }
  function command(items, action, options) {
    var g = analyze(items), op = action || {}, key = String(op.id), node = g.byId.get(key);
    if (g.issues.length) return failed(items, "Repair the checklist references first.", [], g.issues);
    if (op.type === "add") {
      if (!op.item || !op.item.id || g.byId.has(String(op.item.id))) return failed(items, "A new task needs its own stable ID.");
      if (op.item.parentId != null && !g.active.has(String(op.item.parentId))) return failed(items, "The parent task is unavailable.");
      return transition(items, g.nodes.concat([Data.copy(op.item)]), options);
    }
    if (!node) return failed(items, "This task no longer exists.");
    if (op.type !== "restore" && !g.active.has(key)) return failed(items, "Restore this branch before editing it.");
    if (op.type === "restore" && (node.del || (node.parentId != null && !g.active.has(String(node.parentId))))) return failed(items, "Restore the parent branch first; deleted records need explicit recovery.");
    var patch;
    if (op.type === "done") patch = { done: !!op.done };
    else if (op.type === "archive") patch = { archived: true };
    else if (op.type === "restore") patch = { archived: false };
    else if (op.type === "remove") patch = { del: true };
    else if (op.type === "reparent") {
      if (op.parentId != null && !g.active.has(String(op.parentId))) return failed(items, "The parent task is unavailable.");
      patch = { parentId: op.parentId == null ? null : op.parentId };
    } else return failed(items, "Unknown task action.");
    return transition(items, g.nodes.map(function (n) { return String(n.id) === key ? Object.assign(n, patch) : n; }), options);
  }
  return Object.freeze({ analyze: analyze, completion: completion, progress: progress, checklistSummary: checklistSummary, referenceChoices: referenceChoices, referenceSummary: referenceSummary, diagramLayout: diagramLayout, kanbanModel: kanbanModel, branchProgress: branchProgress, transition: transition, command: command });
});
