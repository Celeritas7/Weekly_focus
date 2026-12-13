const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const E = require('../js/wf-task-engine.js');
const D = require('../js/wf-task-data.js');
const source = fs.readFileSync('js/weekly-focus-app.js', 'utf8');
const task = (id, parentId, done = false, extra = {}) => ({id,t:id,parentId,done,u:10,...extra});
const tree = () => [task('root',null),task('group','root'),task('a','group',true),task('b','group'),task('c','root',true)];
const by = (items,id) => items.find(n=>n.id===id);
const cmd = (items,action) => E.command(items,action,{now:50});

test('nested progress counts terminal work once: 2/3, and 3/4 with a standalone task',()=>{
  const a=tree(), p=E.progress(a,'root');
  assert.equal(p.done,2);assert.equal(p.total,3);assert.equal(p.pct,2/3);
  assert.deepEqual(new Set(p.blockerIds),new Set(['group','b']));
  const all=E.progress(a.concat(task('standalone',null,true)));
  assert.equal(all.done,3);assert.equal(all.total,4);
  assert.equal(E.progress(a).total,3);
});
test('no checklist, completed checklist, archived-only and broken references are distinct',()=>{
  assert.equal(E.progress([]).kind,'none');
  assert.equal(E.progress([task('leaf',null,true)],'leaf').pct,null);
  assert.equal(E.progress([task('p',null),task('a','p',true)],'p').pct,1);
  const archived=[task('p',null,true),task('a','p',false,{archived:true})];
  assert.equal(E.progress(archived,'p').kind,'empty-active');
  assert.equal(E.progress(archived).total,0);assert.equal(E.progress(archived).pct,null);
  assert.equal(E.progress(archived,'a').kind,'inactive');
  assert.equal(E.progress(archived,'missing').issues[0].code,'missing-task');
  assert.equal(E.progress([task('orphan','absent')]).kind,'unresolved');
});
test('parent stays open until every descendant and intermediate parent is done',()=>{
  let a=tree(); const snapshot=JSON.stringify(a);
  const rejected=cmd(a,{type:'done',id:'root',done:true});
  assert.equal(rejected.ok,false);assert(rejected.blockerIds.includes('b'));
  assert.equal(JSON.stringify(a),snapshot);
  a=cmd(a,{type:'done',id:'b',done:true}).items;
  assert.equal(E.progress(a,'root').pct,1);assert.equal(by(a,'root').done,false);
  assert.equal(E.completion(a,'root').allowed,false); // group still needs confirmation
  a=cmd(a,{type:'done',id:'group',done:true}).items;
  assert.equal(E.completion(a,'root').allowed,true);
  assert.equal(cmd(a,{type:'done',id:'root',done:true}).ok,true);
});
test('reopening a deep child atomically reopens ancestors and preserves history/identities',()=>{
  const a=tree().map(n=>({...n,done:true,u:500,src:{app:'fixture',id:n.id},history:[{at:2}],rating:4}));
  const result=cmd(a,{type:'done',id:'b',done:false});assert.equal(result.ok,true);
  assert.deepEqual(new Set(result.changedIds),new Set(['root','group','b']));
  for(const id of ['root','group','b']){assert.equal(by(result.items,id).done,false);assert.equal(by(result.items,id).u,501);}
  assert.equal(by(result.items,'c').u,500);assert(a.every(n=>n.done));
  for(const n of result.items){assert.deepEqual(n.src,by(a,n.id).src);assert.deepEqual(n.history,[{at:2}]);assert.equal(n.rating,4);}
});
test('archive excludes an entire branch regardless of order; restore reopens parents',()=>{
  let a=tree().reverse();a=cmd(a,{type:'archive',id:'group'}).items;
  assert.equal(E.progress(a,'root').total,1);assert.equal(E.completion(a,'root').allowed,true);
  a=cmd(a,{type:'done',id:'root',done:true}).items;
  const restored=cmd(a,{type:'restore',id:'group'});assert.equal(restored.ok,true);
  assert.equal(by(restored.items,'root').done,false);assert.equal(E.progress(restored.items,'root').total,3);
  assert.equal(by(restored.items,'b').id,'b');assert.equal(a.find(n=>n.id==='group').archived,true);
});
test('restoring a branch retains separately archived children; hidden edits are rejected',()=>{
  let a=tree();a=cmd(a,{type:'archive',id:'b'}).items;a=cmd(a,{type:'archive',id:'group'}).items;
  assert.equal(cmd(a,{type:'restore',id:'b'}).ok,false);
  assert.equal(cmd(a,{type:'done',id:'b',done:true}).ok,false);
  a=cmd(a,{type:'restore',id:'group'}).items;
  assert.equal(by(a,'b').archived,true);assert.equal(E.progress(a,'root').total,2);
});
test('parked branches still count and block completion but are not actionable',()=>{
  const a=tree();by(a,'group').lat=true;const g=E.analyze(a);
  assert.equal(E.progress(a,'root').total,3);assert.equal(E.completion(a,'root').allowed,false);
  assert.equal(g.active.has('b'),true);assert.equal(g.actionable.has('b'),false);
  assert.equal(cmd(a,{type:'done',id:'b',done:true}).ok,true); // existing For later action
});
test('bulk changes cannot complete only the parent but can confirm all completed work',()=>{
  const a=tree();let p=a.map(n=>({...n,done:n.id==='root'?true:n.done}));
  assert.equal(E.transition(a,p).ok,false);
  p=a.map(n=>({...n,done:true}));assert.equal(E.transition(a,p).ok,true);
  const hidden=[task('a',null,false,{archived:true})];
  assert.equal(E.transition(hidden,hidden.map(n=>({...n,done:true}))).ok,false);
});
test('adding or moving unfinished work into a done parent reopens its ancestry',()=>{
  const a=[task('root',null,true),task('group','root',true),task('outside',null)];
  let r=cmd(a,{type:'add',item:task('new','group')});assert.equal(r.ok,true);
  assert.equal(by(r.items,'root').done,false);assert.equal(by(r.items,'group').done,false);
  r=cmd(a,{type:'reparent',id:'outside',parentId:'group'});assert.equal(r.ok,true);
  assert.equal(by(r.items,'root').done,false);assert.equal(by(r.items,'outside').id,'outside');
  assert.equal(cmd(a,{type:'add',item:task('root',null)}).ok,false);
});
test('duplicate IDs, cycles, missing parents and invalid records are rejected without edits',()=>{
  for(const a of [[task('a','b'),task('b','a')],[task('a','a')],[task('a','gone')],
    [task('a',null),task('a',null)],[null],{bad:true}]){
    const snapshot=JSON.stringify(a);assert(E.analyze(a).issues.length);
    assert.equal(cmd(a,{type:'done',id:'a',done:true}).ok,false);assert.equal(JSON.stringify(a),snapshot);
  }
  assert.equal(cmd(tree(),{type:'reparent',id:'root',parentId:'b'}).ok,false);
});
test('soft deletion keeps records; hard deletion is rejected; replay is idempotent',()=>{
  const a=[task('a',null,false,{history:[{at:1}]})];
  assert.equal(E.transition(a,[]).ok,false);
  const r=cmd(a,{type:'remove',id:'a'});assert.equal(r.ok,true);assert.equal(r.items.length,1);
  assert.deepEqual(r.items[0].history,[{at:1}]);assert.equal(E.progress(r.items).pct,null);
  assert.equal(cmd(r.items,{type:'restore',id:'a'}).ok,false);
  const done=cmd(a,{type:'done',id:'a',done:true});
  const again=cmd(done.items,{type:'done',id:'a',done:true});assert.deepEqual(again.items,done.items);assert.deepEqual(again.changedIds,[]);
});
test('older edit payloads retain omitted metadata and relationship fields',()=>{
  const a=[task('p',null),task('a','p',false,{src:{id:'origin'},history:[{at:1}],notes:'keep'})];
  const r=E.transition(a,[a[0],{id:'a',t:'renamed'}],{now:100});assert.equal(r.ok,true);
  assert.equal(by(r.items,'a').parentId,'p');assert.equal(by(r.items,'a').notes,'keep');
  assert.deepEqual(by(r.items,'a').history,[{at:1}]);assert.deepEqual(by(r.items,'a').src,{id:'origin'});
  assert.equal(E.transition(a,a,{now:NaN}).ok,false);
});
test('deep trees and child-before-parent imports do not overflow the call stack',()=>{
  const a=Array.from({length:2500},(_,i)=>task(String(i),i?String(i-1):null,true)).reverse();
  assert.equal(E.progress(a).total,1);assert.equal(E.analyze(a).issues.length,0);
  const r=cmd(a,{type:'done',id:'2499',done:false});assert.equal(r.ok,true);
  assert.equal(r.changedIds.length,2500);assert(r.items.every(n=>!n.done));
});

// Execute the real app adapters with synthetic records. The permissive writeIssue
// below exists only in this fixture to exercise rules behind the production gate.
function appContext(items,allowNested=true){
  const messages=[],writes=[];
  const c={TaskData:allowNested?{...D,writeIssue:()=>''}:D,TaskEngine:E,TASK_LOCKS:{},STALE:false,
    entries:{'app:test':{subtasks:D.copy(items),notes:'notes'}},toast:m=>messages.push(m),save:()=>{},cloudPushEntry:(...args)=>writes.push(args),
    renderCols:()=>{},renderPulse:()=>{},renderFive:()=>{},renderAll:()=>{},renderTodayScreen:()=>{},renderCalScreen:()=>{},
    key:'app:test',k:'app:test',LAT_OPEN:{},SP_OPEN:null,paintLifeSheet:()=>{},esc:s=>String(s).replace(/"/g,'&quot;'),
    akNotReady:()=>'',cloud:{board:'test'},nowISO:()=> '2026-11-15T00:00:00Z',rmItemKey:()=>true,akLog:()=>{},akRender:()=>{}};
  c.subs=k=>c.entries[k].subtasks;c.normSubs=D.normalize;
  vm.createContext(c);
  vm.runInContext(source.slice(source.indexOf('  function taskWriteIssue('),source.indexOf('  /* ---------------- inventory')),c);
  vm.runInContext(source.slice(source.indexOf('  function subCompletionAttrs('),source.indexOf('  /* ---- subtask identity')),c);
  return {c,messages,writes};
}
function handler(c,start,end,sid='root'){
  c.e={target:{closest:()=>({getAttribute:()=>sid})}};
  c.act={closest:()=>({getAttribute:()=>sid})};c.el={getAttribute:()=>sid};
  const i=source.indexOf(start);assert(i>=0);const j=source.indexOf(end,i+start.length);assert(j>i);
  vm.runInContext('function run(){'+source.slice(i,j)+'}\nrun();',c);
}
test('list/details, parked and Today/Calendar completion handlers all enforce the central rule',()=>{
  for(const [a,start,end] of [
    ['subtoggle','    if (a === "subtoggle") {','    if (a === "subdel")'],
    ['latdone','    if (a === "latpark" || a === "latback" || a === "latdone") {','    if (a === "medadd")'],
    ['sub2','      if (a === "sub2") {','      if (a === "tray")']]){
    const {c,writes}=appContext(tree());c.a=a;handler(c,start,end);
    assert.equal(writes.length,0,a);assert.equal(by(c.entries[c.k].subtasks,'root').done,false,a);
    c.entries[c.k].subtasks=tree().map(n=>({...n,done:true}));handler(c,start,end,'b');
    assert.equal(by(c.entries[c.k].subtasks,'root').done,false,a);assert.equal(writes.length,1,a);
  }
});
test('each completion handler uses only the revision-aware preview adapter with an explicit desired value',()=>{
  for(const [a,start,end] of [
    ['subtoggle','    if (a === "subtoggle") {','    if (a === "subdel")'],
    ['latdone','    if (a === "latpark" || a === "latback" || a === "latdone") {','    if (a === "medadd")'],
    ['sub2','      if (a === "sub2") {','      if (a === "tray")']]){
    const {c,writes}=appContext(tree(),false), calls=[];
    c.previewSync={supportsCompletion:key=>key===c.k,complete:(...args)=>calls.push(args)};
    c.a=a;handler(c,start,end,'root');assert.deepEqual(calls,[]);assert.equal(writes.length,0);
    handler(c,start,end,'b');assert.deepEqual(calls,[[c.k,'b',true]]);
    c.entries[c.k].subtasks=tree().map(n=>({...n,done:true}));
    handler(c,start,end,'b');assert.deepEqual(calls,[[c.k,'b',true],[c.k,'b',false]]);
    assert.equal(writes.length,0);assert(c.entries[c.k].subtasks.every(n=>n.done));
    c.STALE=true;handler(c,start,end,'b');assert.equal(calls.length,2);
    c.STALE=false;c.previewSync.supportsCompletion=()=>false;handler(c,start,end,'b');assert.equal(calls.length,2);
  }
});
test('Roadmap validates blocked and eligible parent completion before a storage attempt',()=>{
  const {c,writes}=appContext(tree());
  const i=source.indexOf('  function rmPlan('),j=source.indexOf('  function rmReply(',i);
  const d=source.indexOf('  function rmDefer('),e=source.indexOf('  function rmIdentity(',d);
  vm.runInContext(source.slice(d,e)+source.slice(i,j),c);
  const intent={kind:'task.done',sub:'root',createdAt:'2026-11-15T00:00:00Z',requestedAt:'2026-11-15T00:00:00Z'};
  assert(c.rmPlan(c.entries[c.k],intent,intent.createdAt).defer);assert.equal(writes.length,0);
  c.entries[c.k].subtasks=tree().map(n=>({...n,done:n.id!=='root'}));
  const plan=c.rmPlan(c.entries[c.k],intent,intent.createdAt);
  assert.equal(plan.outcome,'apply');assert.equal(by(plan.payload.subtasks,'root').done,true);
  assert.equal(by(c.entries[c.k].subtasks,'root').done,false);assert.equal(writes.length,0);
  assert.equal(c.rmPlan(plan.payload,intent,intent.createdAt).outcome,'already');
});
test('production keeps hierarchy read-only; ordinary flat tasks and weekly completion remain usable',()=>{
  const {c,writes}=appContext([task('a',null)],false);
  assert.equal(c.patch(c.k,{subtasks:[task('a',null,true)]}),true);
  assert.equal(c.patch(c.k,{subtasks:[task('a',null),task('b','a')]}),false);
  assert.equal(writes.length,1);
  assert.equal(c.patch(c.k,{targetDone:true}),true);assert.equal(c.entries[c.k].targetDone,true);
  assert.equal(c.entries[c.k].notes,'notes');
});
test('completion controls expose disabled semantics and every checklist renderer uses them',()=>{
  const {c}=appContext(tree());assert.match(c.subCompletionAttrs(c.k,tree()[0]),/disabled aria-disabled="true"/);
  assert.equal(c.subCompletionAttrs(c.k,tree()[2]),'');
  c.STALE=true;assert.match(c.subCompletionAttrs(c.k,tree()[2]),/disabled/);
  const renderLines=source.split('\n').filter(l=>/data-act="(?:subtoggle|latdone)"|data-hact="sub2"/.test(l));
  assert.equal(renderLines.length,8);assert(renderLines.every(l=>l.includes('subCompletionAttrs(')));
});
test('rejected new-item and expanded-editor saves retain the draft',()=>{
  const {c}=appContext(tree(),false), box={value:'Keep this draft',blur:()=>{throw Error('must not blur')}};
  c.uid=()=> 'new';c.detailFocus=()=>null;
  const i=source.indexOf('  function addSub('),j=source.indexOf('  function sizeNotes(',i);
  vm.runInContext(source.slice(i,j),c);
  c.addSub({closest:()=>({querySelector:()=>box})},c.k);assert.equal(box.value,'Keep this draft');
  let options;c.window={WFDetailUI:{}};c.WFDetailUI={openWriter:o=>{options=o}};c.labelFor=()=>({name:'Fixture'});
  c.startSubEdit({closest:()=>({getAttribute:()=> 'b'})},c.k);
  assert.throws(()=>options.save('Keep the edited draft'),/not saved/);
  assert.equal(by(c.entries[c.k].subtasks,'b').t,'b');
});
test('offline shell loads engine before app and caches the matching release',()=>{
  const html=fs.readFileSync('index.html','utf8'),sw=fs.readFileSync('sw.js','utf8');
  const release=source.match(/APP_BUILD = "v(\d+)"/)[1];
  assert(html.indexOf('js/wf-task-data.js')<html.indexOf('js/wf-task-engine.js'));
  assert(html.indexOf('js/wf-task-engine.js')<html.indexOf('js/weekly-focus-app.js'));
  for(const s of [html,sw])for(const f of ['wf-task-engine.js','wf-detail-ui.css'])assert(s.includes(f+'?v='+release));
});

test('Sphere blockers retain nested order and parked work, excluding archived branches',()=>{
  const tasks = [...tree(),task('hidden',null,false,{archived:true}),task('child','hidden'),
    task('later',null,false,{lat:true})];
  const summary = E.checklistSummary(tasks);
  assert.deepEqual([summary.done,summary.total],[2,4]);
  assert.deepEqual(summary.blockers.map(b=>[b.text,b.depth,b.parent,b.parked]),[
    ['root',0,true,false],['group',1,true,false],['b',2,false,false],['later',0,false,true]
  ]);
  assert.equal(E.checklistSummary([]).kind,'none');
  assert.equal(E.checklistSummary([task('a','missing')]).kind,'unresolved');
});

/* F1: stable weekly references, deduplicated leaf progress and review capture. */
const ref=(itemKey,taskId)=>({itemKey,taskId});
const project=(itemKey,subtasks,extra={})=>({itemKey,entry:{subtasks},...extra});
test('F1 linked parent, child and duplicate leaf count each original leaf once across projects',()=>{
  const sources=[project('app:a',tree()),project('app:b',[task('a',null,true)])];
  const refs=[ref('app:a','root'),ref('app:a','group'),ref('app:a','a'),ref('app:a','a'),ref('app:b','a')];
  const before=JSON.stringify([sources,refs]),p=E.referenceSummary(sources,refs);
  assert.equal(p.done,3);assert.equal(p.total,4);assert.equal(p.pct,.75);assert.equal(p.refs.length,4);
  assert.deepEqual(p.remaining.map(r=>[r.itemKey,r.taskId]),[['app:a','root'],['app:a','group'],['app:a','b']]);
  assert.equal(JSON.stringify([sources,refs]),before);
});
test('F1 selecting a single leaf includes itself, not its siblings; renamed task retains identity',()=>{
  const rows=tree(),p=E.referenceSummary([project('app:a',rows)],[ref('app:a','a')]);
  assert.equal(p.done,1);assert.equal(p.total,1);
  const renamed=rows.map(t=>t.id==='a'?{...t,t:'New display name'}:t);
  const next=E.referenceSummary([project('app:a',renamed)],[ref('app:a','a')]);
  assert.equal(next.refs[0].title,'New display name');assert.equal(next.refs[0].taskId,'a');assert.equal(next.total,1);
});
test('F1 archived/deleted branches are excluded and parked work remains in count',()=>{
  const rows=tree().concat(task('old','root',false,{archived:true}),task('hidden','old'),task('deleted','root',false,{del:true}),task('park','root',false,{lat:true}));
  const p=E.referenceSummary([project('app:a',rows)],[ref('app:a','root'),ref('app:a','hidden'),ref('app:a','deleted')]);
  assert.equal(p.done,2);assert.equal(p.total,4);assert.equal(p.inactive,2);
  assert(p.remaining.some(r=>r.taskId==='park'&&r.parked));
  assert(!p.remaining.some(r=>['old','hidden','deleted'].includes(r.taskId)));
  const restored=E.command(rows,{type:'restore',id:'old'},{now:100});
  assert(restored.ok);assert.equal(E.referenceSummary([project('app:a',restored.items)],[ref('app:a','root')]).total,5);
});
test('F1 parent wrappers are not leaves after archiving their last child and closure remains separate',()=>{
  const p=E.referenceSummary([project('app:a',[task('p',null),task('c','p',false,{archived:true})])],[ref('app:a','p')]);
  assert.equal(p.total,0);assert.equal(p.kind,'empty-active');assert.equal(p.refs[0].pending,true);
  const q=E.referenceSummary([project('app:a',[task('p',null),task('c','p',true)])],[ref('app:a','p')]);
  assert.equal(q.done,1);assert.equal(q.total,1);assert.equal(q.refs[0].pending,true);
  assert.deepEqual(q.remaining.map(r=>r.taskId),['p']);
});
test('F1 unavailable, invalid, legacy-derived and future-format references never guess a different task',()=>{
  const sources=[project('app:valid',[task('real',null,true),{t:'legacy title'}]),
    project('app:bad',[task('dup',null),task('dup',null)]),
    {itemKey:'app:future',entry:{taskSchemaVersion:99,subtasks:[task('x',null,true)]}}];
  const refs=[ref('app:valid','real'),ref('app:valid',D.legacyId('legacy title')),ref('app:missing','x'),ref('app:bad','dup'),ref('app:future','x')];
  const p=E.referenceSummary(sources,refs);
  assert.equal(p.kind,'unresolved');assert.equal(p.pct,null);assert.equal(p.unresolved,4);assert.equal(p.total,1);
  assert.deepEqual(E.referenceChoices(sources[0].entry).map(x=>x.id),['real']);
  assert.deepEqual(E.referenceChoices(sources[1].entry),[]);assert.deepEqual(E.referenceChoices(sources[2].entry),[]);
});
test('F1 project inactivity does not delete references or add archived progress',()=>{
  const p=E.referenceSummary([project('app:a',tree(),{inactive:true})],[ref('app:a','root')]);
  assert.equal(p.inactive,1);assert.equal(p.total,0);assert.equal(p.refs[0].title,'root');assert.equal(p.refs[0].kind,'inactive');
});
function referenceContext(){
  const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+a.length));
  const writes=[],goals=[{id:'g',name:'Goal'},{id:'h',name:'Other'}],items={'app:a':{id:'app:a',name:'Project A'},'app:b':{id:'app:b',name:'Project B'}};
  const c={TaskEngine:E,TaskData:D,meta:{goals},entries:{'app:a':{active:true,goals:['g'],subtasks:tree()},'app:b':{active:true,subtasks:[task('a',null)]}},
    itemIndex:items,itemById:k=>items[k],isActive:it=>c.entries[it.id]?.active===true,fgArchived:()=>false,
    goalById:id=>goals.find(g=>g.id===id)||null,goalList:()=>goals,
    selectedWeek:()=>c.week,week:'2026-11-18',weekEditorAvailable:()=>c.ready,ready:true,previewSync:null,
    save(){},cloudPushBoard(){writes.push(JSON.parse(JSON.stringify(c.meta.weekGoalRefs)));},$:()=>null,
    isWeekReview:(key,r)=>key.startsWith('__week_review:')&&r?.format===1&&Array.isArray(r.goals)&&Array.isArray(r.items)};
  vm.createContext(c);
  vm.runInContext(part('  function canonicalWeek(value)','  function weekIdentity(value)'),c);
  vm.runInContext(part('  function weekRefId(','  async function saveWeeklyReview()'),c);
  c.writes=writes;return c;
}
const plainRefs=x=>JSON.parse(JSON.stringify(x));
test('F1 weekly references persist canonical week and tuple identities without copying or editing tasks',()=>{
  const c=referenceContext(),before=JSON.stringify(c.entries);
  assert(c.weekRefAdd('g','app:a','root'));assert(c.weekRefAdd('g','app:a','a'));
  assert(!c.weekRefAdd('g','app:a','a'));assert(c.weekRefAdd('g','app:b','a'));
  assert.equal(c.meta.weekGoalRefs.length,3);assert.equal(c.writes.length,3);
  assert.equal(c.meta.weekGoalRefs[0].week,'2026-11-16');
  assert.equal(c.meta.weekGoalRefs[0].id,JSON.stringify(['2026-11-16','g','app:a','root']));
  assert.equal(JSON.stringify(c.entries),before);
  const first=c.meta.weekGoalRefs[0].id;c.week='2026-11-23';
  assert(!c.weekRefRemove(first));assert(c.weekRefAdd('g','app:a','root'));assert.equal(c.meta.weekGoalRefs.length,4);
  c.week='2026-11-20';assert(c.weekRefRemove(first));assert.equal(c.meta.weekGoalRefs.length,3);
  assert.equal(JSON.stringify(c.entries),before);
});
test('F1 stable weekly references hold invalid evidence, unavailable tasks and unsafe edit gates',()=>{
  const c=referenceContext(),bad=[{id:'wrong',week:'2026-11-16',goal:'g',itemKey:'app:a',taskId:'root'}];
  c.meta.weekGoalRefs=bad;assert.equal(c.weekRefRows(),null);assert(!c.weekRefAdd('g','app:a','root'));assert.equal(c.meta.weekGoalRefs,bad);
  delete c.meta.weekGoalRefs;c.ready=false;assert(!c.weekRefAdd('g','app:a','root'));
  c.ready=true;c.previewSync={};assert(!c.weekRefAdd('g','app:a','root'));c.previewSync=null;
  c.week='bad date';assert(!c.weekRefAdd('g','app:a','root'));c.week='2026-11-16';
  assert(!c.weekRefAdd('missing','app:a','root'));assert(!c.weekRefAdd('g','app:a','missing'));assert.equal(c.writes.length,0);
});
test('F1 scoped snapshot totals stay fixed after later task completion and explicit carry uses only still-open original references',()=>{
  const c=referenceContext();c.weekRefAdd('g','app:a','root');c.weekRefAdd('g','app:a','a');
  const snapshot={format:1,week:'2026-11-16',goals:plainRefs(c.weekRefProgress('2026-11-16',c.weekRefRows(),c.weekRefProjects())),items:[]};
  const key='__week_review:fixture';c.entries[key]=snapshot;const prior=JSON.stringify(snapshot);
  assert.equal(snapshot.goals[0].taskProgress.total,3);assert.equal(snapshot.goals[0].taskProgress.done,2);
  c.week='2026-11-23';assert.equal(c.weekRefCarry(key),1);assert.equal(c.weekRefCarry(key),0);
  assert.deepEqual(plainRefs(c.meta.weekGoalRefs.filter(r=>r.week==='2026-11-23').map(r=>r.taskId)),['root']);
  c.entries['app:a'].subtasks=c.entries['app:a'].subtasks.map(t=>({...t,done:true}));
  const live=c.weekRefProgress('2026-11-23',c.weekRefRows(),c.weekRefProjects());
  assert.equal(live[0].taskProgress.done,3);assert.equal(JSON.stringify(snapshot),prior);
  c.week='2026-11-30';assert.equal(c.weekRefCarry(key),0);assert.equal(JSON.stringify(snapshot),prior);
});
test('F1 unresolved goal and task links remain visible until explicitly unlinked',()=>{
  const c=referenceContext();c.weekRefAdd('g','app:a','root');
  c.goalById=()=>null;delete c.entries['app:a'];
  const progress=c.weekRefProgress('2026-11-16',c.weekRefRows(),c.weekRefProjects());
  assert.equal(progress.length,1);assert.equal(progress[0].taskProgress.kind,'unresolved');
  assert.equal(progress[0].taskProgress.refs[0].taskId,'root');assert.equal(c.meta.weekGoalRefs.length,1);
  assert(c.weekRefRemove(c.meta.weekGoalRefs[0].id));assert.equal(c.meta.weekGoalRefs.length,0);
});

/* F2: layout is a pure projection of the original task graph. */
test('F2 connects project, phases, batches, tasks and explicit checkpoints without altering source identities',()=>{
  const rows=[task('phase',null,false,{kind:'phase'}),task('batch','phase',false,{type:'batch'}),
    task('a','batch',true),task('b','batch'),task('review','phase',false,{checkpoint:true})];
  const entry={subtasks:rows,notes:'preserved'},before=JSON.stringify(entry);
  const m=E.diagramLayout(entry,[]);
  assert.equal(m.kind,'ready');assert.equal(m.nodes.length,6);assert.equal(m.edges.length,5);
  assert.deepEqual(m.nodes.map(n=>[n.id,n.kind]),[[null,'project'],['phase','phase'],['batch','batch'],['a','task'],['b','task'],['review','checkpoint']]);
  assert.deepEqual(m.edges.map(e=>[e.from,e.to]),[[null,'phase'],['phase','batch'],['batch','a'],['batch','b'],['phase','review']]);
  assert.equal(m.nodes[0].done,1);assert.equal(m.nodes[0].total,3);assert.equal(JSON.stringify(entry),before);
  assert(m.edges.every(e=>/^M[\d.]+ [\d.]+ H[\d.]+ V[\d.]+ H[\d.]+$/.test(e.path)));
});
test('F2 collapsed branches retain full counts and do not emit hidden connectors',()=>{
  const entry={subtasks:tree()},all=E.diagramLayout(entry,[]),fold=E.diagramLayout(entry,['group']);
  assert.deepEqual(fold.nodes.map(n=>n.id),[null,'root','group','c']);
  const g=fold.nodes.find(n=>n.id==='group');assert.equal(g.collapsed,true);assert.equal(g.done,1);assert.equal(g.total,2);
  assert.equal(fold.edges.length,3);assert(fold.height<all.height);assert.equal(fold.nodes[0].done,2);assert.equal(fold.nodes[0].total,3);
  const root=E.diagramLayout(entry,[null]);assert.equal(root.nodes.length,1);assert.equal(root.edges.length,0);assert.equal(root.nodes[0].total,3);
});
test('F2 diagram excludes inactive branches, retains parked tasks and distinguishes closure from progress',()=>{
  const rows=[task('p',null),task('done','p',true),task('old','p',false,{archived:true}),task('hidden','old'),
    task('deleted','p',false,{del:true}),task('park',null,false,{lat:true})];
  const m=E.diagramLayout({subtasks:rows},[]);
  assert.deepEqual(m.nodes.map(n=>n.id),[null,'p','done','park']);
  const p=m.nodes.find(n=>n.id==='p');assert.equal(p.total,1);assert.equal(p.done,1);assert.equal(p.open,1);assert.equal(p.status,'Open');
  assert.equal(m.nodes.find(n=>n.id==='park').status,'Parked');assert.equal(m.nodes[0].total,2);
  const empty=E.diagramLayout({subtasks:[task('p',null,false,{archived:true}),task('child','p')]},[]);
  assert.equal(empty.kind,'empty-active');assert.equal(empty.nodes.length,1);assert.equal(empty.nodes[0].total,0);
});
test('F2 legacy flat records remain flat; special IDs cannot collide with the virtual root',()=>{
  const entry={subtasks:[{t:'Phase 1 — from a legacy title'},task('null',null,true),task('__proto__',null),task('review:1',null,false,{type:'review'})]};
  const m=E.diagramLayout(entry,[]);assert.equal(m.nodes.length,5);assert.equal(m.edges.length,4);
  assert(m.nodes.slice(1).every(n=>n.depth===1&&n.parentId===null));
  assert.equal(m.nodes.find(n=>n.title==='Phase 1 — from a legacy title').kind,'task');
  assert.equal(m.nodes.find(n=>n.id==='null').id,'null');assert.equal(m.nodes.find(n=>n.id==='review:1').kind,'checkpoint');
});
test('F2 malformed or unsupported graphs are not projected into a misleading tree',()=>{
  for(const entry of [{taskSchemaVersion:99,subtasks:tree()},{subtasks:[task('a','missing')]},
    {subtasks:[task('a','b'),task('b','a')]},{subtasks:[task('a',null),task('a',null)]},{subtasks:'invalid'}]){
    const m=E.diagramLayout(entry,[]);assert.equal(m.kind,'unresolved');assert.deepEqual(m.nodes,[]);assert.deepEqual(m.edges,[]);
  }
  assert.equal(E.diagramLayout({},[]).kind,'none');
});
test('F2 iterative layout handles deep branches and keeps cards within nonoverlapping columns',()=>{
  const rows=Array.from({length:650},(_,i)=>task(String(i),i===0?null:String(i-1),i===649));
  const m=E.diagramLayout({subtasks:rows},[]);assert.equal(m.nodes.length,651);assert.equal(m.edges.length,650);
  assert.equal(m.nodes[0].total,1);assert.equal(m.nodes[0].done,1);
  assert(m.nodes.every(n=>n.x>=0&&n.y>=0&&n.x+m.cardWidth<=m.width&&n.y+m.cardHeight<=m.height));
  const shallow=E.diagramLayout({subtasks:tree()},[]);
  for(let i=0;i<shallow.nodes.length;i++)for(let j=i+1;j<shallow.nodes.length;j++){
    const a=shallow.nodes[i],b=shallow.nodes[j];assert(a.x+m.cardWidth<=b.x||b.x+m.cardWidth<=a.x||a.y+m.cardHeight<=b.y||b.y+m.cardHeight<=a.y);
  }
});
// Kanban (v212): one card per active task, columns from stored state only.
const kanbanProject = () => [
  task('ph1',null,false,{t:'Phase 1 — Prep',kind:'phase'}), task('v1','ph1',false,{t:'Book venue'}),
  task('v1a','v1',true,{t:'Call'}), task('v1b','v1',false,{t:'Confirm',when:'2099-01-02',urg:true}),
  task('ph2',null,false,{t:'Phase 2 — Run',kind:'phase'}), task('v2','ph2',false,{t:'Book venue'}),
  task('v2a','v2',false,{t:'Call'}), task('v2b','v2',false,{t:'Pay',lat:true}),
  task('cp','ph2',false,{t:'Review',kind:'checkpoint'}), task('gone','ph2',false,{t:'Old',archived:true}),
  task('gone2','gone',false,{t:'Under old'}), task('del',null,false,{t:'Deleted',del:true}),
  task('lot','ph2',false,{t:'Later batch',lat:true}), task('lot1','lot',false,{t:'Inside later'})
];
const cards = m => m.columns.flatMap(c=>c.cards.map(x=>({...x,column:c.id})));
test('Kanban columns are Open, Parked and Done; each active task appears once and inactive work is left out',()=>{
  const m=E.kanbanModel({subtasks:kanbanProject()});
  assert.equal(m.kind,'ready');
  assert.deepEqual(m.columns.map(c=>c.label),['Open','Parked','Done']);
  const all=cards(m), ids=all.map(c=>c.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.deepEqual(ids.sort(),['cp','lot','lot1','ph1','ph2','v1','v1a','v1b','v2','v2a','v2b'].sort());
  assert.equal(m.total,11);
  const col=id=>all.find(c=>c.id===id).column;
  assert.equal(col('v1a'),'done');assert.equal(col('v2b'),'parked');assert.equal(col('lot1'),'parked');assert.equal(col('v2a'),'open');
  assert.equal(all.find(c=>c.id==='lot1').parkedBy,'Later batch');
  assert.equal(all.find(c=>c.id==='cp').kind,'checkpoint');assert.equal(all.find(c=>c.id==='ph1').kind,'phase');
});
test('Kanban cards carry parent context so repeated names stay distinguishable, plus due date and branch progress',()=>{
  const all=cards(E.kanbanModel({subtasks:kanbanProject()}));
  const calls=all.filter(c=>c.title==='Call');
  assert.deepEqual(calls.map(c=>c.path.join(' › ')).sort(),['Phase 1 — Prep › Book venue','Phase 2 — Run › Book venue']);
  const venue=all.filter(c=>c.title==='Book venue');
  assert.deepEqual(venue.map(c=>c.progress),[{done:1,total:2},{done:0,total:2}]);
  const confirm=all.find(c=>c.id==='v1b');assert.equal(confirm.when,'2099-01-02');assert.equal(confirm.urgent,true);assert.equal(confirm.progress,null);
  assert.deepEqual(all.find(c=>c.id==='ph1').path,[]);
});
test('Kanban moves follow existing task actions only: done, reopen, park and bring back',()=>{
  const all=cards(E.kanbanModel({subtasks:kanbanProject()})), card=id=>all.find(c=>c.id===id);
  assert.deepEqual(card('v1b').moves.done,{allowed:true,action:'done'});
  assert.deepEqual(card('v1b').moves.parked,{allowed:true,action:'park'});
  assert.equal(card('v1').moves.done.allowed,false);assert.match(card('v1').moves.done.reason,/Finish 1 nested task first/);
  assert.deepEqual(card('v2b').moves.open,{allowed:true,action:'unpark'});
  assert.equal(card('lot1').moves.open.allowed,false);assert.match(card('lot1').moves.open.reason,/Bring back “Later batch” first/);
  assert.deepEqual(card('v1a').moves.open,{allowed:true,action:'reopen'});
  assert.equal(card('v1a').moves.parked.allowed,false);
});
test('Kanban branch filter scopes cards to one branch; unknown branches fall back to the whole project',()=>{
  const m=E.kanbanModel({subtasks:kanbanProject()},{branch:'v2'});
  assert.equal(m.branch,'v2');assert.deepEqual(cards(m).map(c=>c.id).sort(),['v2','v2a','v2b']);
  assert.deepEqual(m.branches.map(b=>[b.id,b.depth,b.parent]),[['ph1',0,''],['v1',1,'Phase 1 — Prep'],['ph2',0,''],['v2',1,'Phase 2 — Run'],['lot',1,'Phase 2 — Run']]);
  const all=E.kanbanModel({subtasks:kanbanProject()},{branch:'missing'});assert.equal(all.branch,null);assert.equal(all.total,11);
  assert.equal(E.kanbanModel({subtasks:kanbanProject()},{branch:'v1a'}).branch,null);
});
test('Kanban completion updates the correct Tree branch exactly once and leaves the same-named branch alone',()=>{
  const before=kanbanProject(), entry={subtasks:before};
  const venue1=E.branchProgress(entry,'v1'), venue2=E.branchProgress(entry,'v2'), all=E.branchProgress(entry,null);
  assert.deepEqual(venue1,{done:1,total:2});assert.deepEqual(venue2,{done:0,total:3-1});
  const r=cmd(before,{type:'done',id:'v1b',done:true});assert(r.ok);
  assert.deepEqual(r.changedIds,['v1b']);
  const after={subtasks:r.items};
  assert.deepEqual(E.branchProgress(after,'v1'),{done:2,total:2});
  assert.deepEqual(E.branchProgress(after,'v2'),venue2);
  assert.deepEqual(E.branchProgress(after,null),{done:all.done+1,total:all.total});
  const tree=E.diagramLayout(after,[]), root=tree.nodes[0];
  assert.equal(root.done,all.done+1);assert.equal(root.total,all.total);
  assert.equal(tree.nodes.filter(n=>n.title==='Book venue').map(n=>n.done).join(','),'2,0');
  assert.equal(cards(E.kanbanModel(after)).find(c=>c.id==='v1b').column,'done');
  // Parent, sibling order and every other field are untouched by the move.
  assert.deepEqual(r.items.map(n=>n.id),before.map(n=>n.id));
  const moved=by(r.items,'v1b');assert.equal(moved.parentId,'v1');assert.equal(moved.when,'2099-01-02');assert.equal(moved.urg,true);
});
test('Kanban stays truthful for flat, empty and malformed checklists',()=>{
  const flat=E.kanbanModel({subtasks:[{id:'a',t:'Write draft'},{id:'b',t:'Write draft',done:true}]});
  assert.equal(flat.kind,'ready');assert.deepEqual(flat.branches,[]);assert.deepEqual(cards(flat).map(c=>[c.id,c.column]),[['a','open'],['b','done']]);
  assert.equal(E.kanbanModel({subtasks:[{id:'x',t:'x',archived:true}]}).kind,'empty-active');
  assert.equal(E.kanbanModel({}).kind,'none');
  assert.equal(E.kanbanModel({subtasks:[task('a','b'),task('b','a')]}).kind,'unresolved');
});
