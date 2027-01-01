const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../js/wf-cc-bridge-v2.js'),'utf8');
const clone = v => JSON.parse(JSON.stringify(v));
const initial = () => ({
  user_id:'owner-a', board_id:'my_week', item_key:'app:test',
  updated_at:'2026-11-30T00:00:00.000Z',
  payload:{active:true, ccActive:false, subtasks:[{id:'leaf',done:false}], notes:'original', extra:{keep:true}}
});
function fixture() {
  const f = {owner:'owner-a', team:'coding', rows:[initial()], writes:[], map:null, hook:null, warnings:[], events:0, downloads:0,
    document:{readyState:'complete',visibilityState:'visible',addEventListener(k,fn){if(k==='visibilitychange')f.shown=fn;}}};
  const settings = new Map();
  function query(table) {
    let method='select', columns='*', filters=[], body, single=false;
    const q = {
      select(c){columns=c;return q;},
      eq(k,v){filters.push([k,v]);return q;},
      update(v){method='update';body=clone(v);return q;},
      upsert(v){method='upsert';body=clone(v);return q;},
      maybeSingle(){single=true;return q;},
      then(resolve,reject){return Promise.resolve().then(run).then(resolve,reject);}
    };
    function project(row) {
      if(columns==='*') return clone(row);
      const out={};
      for(const k of columns.split(',')) if(k in row) out[k]=clone(row[k]);
      return out;
    }
    function matches(r) {
      return filters.every(([k,v]) => k==='payload'
        ? JSON.stringify(r.payload)===v : r[k]===v);
    }
    function run(){
      if(table==='weekly_focus_entries'){
        if(method==='update'){
          const write={filters:clone(filters),body:clone(body),matched:0};
          f.writes.push(write);
          if(f.hook){const hook=f.hook;f.hook=null;hook(f);}
          const rows=f.rows.filter(r=>r.user_id===f.owner && matches(r));
          write.matched=rows.length;
          rows.forEach(r=>Object.assign(r,clone(body)));
          return {error:null,data:single?(rows[0]?project(rows[0]):null):null};
        }
        f.downloads++;
        const rows=f.rows.filter(r=>r.user_id===f.owner && matches(r)).map(project);
        return {error:null,data:single?(rows[0]||null):rows};
      }
      if(table==='command_centre_active_team')
        return {error:null,data:{active_team:f.team,base_team:null,interrupt_stack:[]}};
      if(table==='command_centre_brain_settings'){
        if(method==='upsert'){
          settings.set(body.key,clone(body.value));
          if(body.key==='wf_cc_bridge_map') f.map=clone(body.value);
          return {error:null,data:null};
        }
        const key=filters.find(([k])=>k==='key')?.[1];
        return {error:null,data:settings.has(key)?{value:clone(settings.get(key))}:null};
      }
      throw Error('Unexpected query '+table);
    }
    return q;
  }
  const window={__wfSb:{from:query},dispatchEvent(){f.events++;}};
  vm.runInNewContext(source,{
    window,document:f.document,setInterval:fn=>{f.timer=fn;return 1;},setTimeout:()=>1,
    CustomEvent:class{},console:{warn:(...a)=>f.warnings.push(a.map(String).join(' '))}
  });
  f.window=window;f.sync=()=>window.WF_CC_SYNC.now();
  return f;
}
test('CC reflection does not overwrite a concurrent task completion or note edit; next pass rereads', async()=>{
  const f=fixture();
  f.hook=()=>{f.rows[0].payload.subtasks[0].done=true;f.rows[0].payload.notes='new note';
    f.rows[0].updated_at='2026-11-30T00:01:00.000Z';};
  await f.sync();
  assert.equal(f.rows[0].payload.subtasks[0].done,true);
  assert.equal(f.rows[0].payload.notes,'new note');
  assert.equal(f.rows[0].payload.ccActive,false);
  assert.equal(f.writes[0].matched,0);
  assert.equal(f.map,null);
  assert.equal(f.events,0);
  await f.sync();
  assert.equal(f.rows[0].payload.ccActive,true);
  assert.equal(f.rows[0].payload.subtasks[0].done,true);
  assert.equal(f.rows[0].payload.notes,'new note');
  assert.deepEqual(f.rows[0].payload.extra,{keep:true});
  assert.equal(f.map.items['app:test'].lastCcActive,true);
  assert.equal(f.events,1);
  const count=f.writes.length;
  await f.sync();
  assert.equal(f.writes.length,count);
});
test('exact payload guard catches a change even when the timestamp is unchanged', async()=>{
  const f=fixture(); f.hook=()=>{f.rows[0].payload.notes='same timestamp edit';};
  await f.sync();
  assert.equal(f.writes[0].matched,0);
  assert.equal(f.rows[0].payload.notes,'same timestamp edit');
  assert.equal(f.rows[0].payload.ccActive,false);
  assert.equal(f.map,null);
});
test('account switch does not reflect an old owner snapshot into a new owner row', async()=>{
  const f=fixture();
  f.rows.push({...initial(),user_id:'owner-b',payload:{...initial().payload,notes:'other owner'}});
  f.hook=()=>{f.owner='owner-b';};
  await f.sync();
  assert.equal(f.writes[0].matched,0);
  assert.equal(f.rows[0].payload.ccActive,false);
  assert.equal(f.rows[1].payload.ccActive,false);
  assert.equal(f.rows[1].payload.notes,'other owner');
  assert.equal(f.map,null);
});
test('deleted entry is not recreated or reported as confirmed', async()=>{
  const f=fixture();f.hook=()=>{f.rows=[];};
  await f.sync();
  assert.equal(f.rows.length,0);
  assert.equal(f.writes[0].matched,0);
  assert.equal(f.map,null);
  assert.equal(f.events,0);
});
test('an incomplete observation is held rather than issuing an unguarded update', async()=>{
  const f=fixture();delete f.rows[0].updated_at;
  await f.sync();
  assert.equal(f.writes.length,0);
  assert.equal(f.map,null);
  assert.equal(f.events,0);
});
test('v224 a hidden tab makes no automatic pass; showing it runs one; a manual pass always runs', async()=>{
  const f=fixture();f.document.visibilityState='hidden';
  await f.timer();await f.shown();
  assert.equal(f.downloads,0);assert.equal(f.events,0);
  await f.sync();assert.equal(f.downloads,1);
  f.document.visibilityState='visible';
  await f.shown();assert.equal(f.downloads,2);await f.timer();assert.equal(f.downloads,3);
});
test("v224 the app's kept rows replace the download, and a stale copy still writes nothing", async()=>{
  const f=fixture(),asked=[];let kept=clone(f.rows);
  f.window.__wfBoardRows=async b=>{asked.push(b);return kept&&clone(kept);};
  f.rows[0].payload.notes='edited elsewhere';f.rows[0].updated_at='2026-11-30T00:01:00.000Z';
  await f.sync();
  assert.deepEqual(asked,['my_week']);assert.equal(f.downloads,0);
  assert.equal(f.writes[0].matched,0);assert.equal(f.rows[0].payload.notes,'edited elsewhere');assert.equal(f.events,0);
  kept=clone(f.rows);await f.sync();
  assert.equal(f.rows[0].payload.ccActive,true);assert.equal(f.rows[0].payload.notes,'edited elsewhere');assert.equal(f.downloads,0);
  kept=null;await f.sync();assert.equal(f.downloads,1,'signed out or another board: the bridge reads for itself');
});
test('v224 a failed kept-rows read holds the pass', async()=>{
  const f=fixture();f.window.__wfBoardRows=async()=>{throw Error('offline');};
  await f.sync();assert.equal(f.downloads,0);assert.equal(f.writes.length,0);assert.equal(f.events,0);assert.equal(f.warnings.length,1);
});
