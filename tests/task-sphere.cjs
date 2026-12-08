const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const sphere=import("../js/wf-revision-sphere.mjs");
const clone=x=>JSON.parse(JSON.stringify(x));
const OWNER="11111111-1111-1111-1111-111111111111",EPOCH="22222222-2222-2222-2222-222222222222";
function fixture(){
  const projects=[
    {id:"app:core",name:"\u00a0 Akatsuki \ufeff",core:true},
    {id:"app:a",name:"alpha"},{id:"app:b",name:"Éclair"},{id:"app:e",name:"Zebra"},
    {id:"app:f:part",name:"東京"},{id:"app:special",name:"special",special:true},
    {id:"app:hidden",name:"Hidden",hidden:true},{id:"study:c",name:"Study"},{id:"office:d",name:"Office"}
  ];
  const entries=Object.fromEntries(projects.map((p,i)=>[p.id,{active:true,rank:i+6,pri:i%2?"H":"M",ord:20-i,
    subtasks:[{id:"leaf",t:"Original task",done:false}],notes:"Original note",custom:{keep:[i]},u:"original clock"}]));
  entries["app:a"].sph=true;entries["app:a"].targetDone=true;entries["app:a"].rank=1;
  entries["app:b"].nom=true;entries["app:b"].rank=2;
  entries["app:e"].sph=true;entries["app:e"].rank=3;
  entries["app:f:part"].nom=true;entries["app:f:part"].rank=null;entries["app:f:part"].upd=true;
  entries["app:special"].targetDone=true;entries["study:c"].rank="keep non-app rank";
  return {projects,entries,targetOrder:["app:a","study:c","app:b","office:d","app:e"]};
}
function project(f){
  return {base:3,ready:true,targetOrder:f.targetOrder.slice(),projects:f.projects.map((p,i)=>{
    const e=f.entries[p.id],active=e.active===true&&!p.hidden;
    const numeric=x=>typeof x==="number"&&Number.isFinite(x)?x:null;
    return {id:p.id,name:p.name,core:!!p.core,available:active&&!p.core&&!p.special,rankable:active&&!p.core&&p.id.startsWith("app:"),
      state:{revision:i+2,sph:e.sph===true,nom:e.nom===true,targetDone:e.targetDone===true,rank:numeric(e.rank),upd:!!e.upd,
        pri:e.pri?({H:0,M:1,L:2}[e.pri]??null):3,ord:numeric(e.ord)}};
  })};
}

test("Sphere projection and typed intentions preserve exact dependency revisions and fallback order",async()=>{
  const {validateSphere,makeSphereChange,validSphereChange,eligibleSphereChange}=await sphere;
  const {validAncillaryChange,eligibleAncillaryChange}=await import("../js/wf-revision-mount.mjs");
  const scope={owner:OWNER,board:"weekly",epoch:EPOCH},observed={revision:12,payload:{}},p=project(fixture());
  const envelope={owner_id:OWNER,board_id:"weekly",epoch:EPOCH,revision:12,payload:p};
  const details=validateSphere([envelope],scope,observed),c=makeSphereChange(details,"sphere_place","app:f:part",{at:1});
  assert(c);assert(validSphereChange(c));assert(validAncillaryChange(c));assert(eligibleAncillaryChange(observed,c));
  assert.equal(c.base,3);assert.deepEqual(c.rows,p.projects.map(x=>({id:x.id,base:x.state.revision})));
  assert(c.order.includes("app:special"));assert(!c.order.includes("app:core"));assert(!c.order.includes("app:hidden"));
  assert.equal(JSON.stringify(c).includes("Original"),false);assert.equal(JSON.stringify(c).includes("Tokyo"),false);
  const snapshot=JSON.stringify(details);assert(eligibleSphereChange(details,c));assert.equal(JSON.stringify(details),snapshot);
  for(const bad of [{...c,base:0},{...c,base:Number.MAX_SAFE_INTEGER},{...c,at:5},{...c,at:0.5},
    {...c,rows:[]},{...c,rows:[...c.rows,c.rows[0]]},{...c,rows:c.rows.map((x,i)=>i?x:{...x,base:0})},
    {...c,order:[...c.order,c.order[0]]},{...c,order:["study:c"]},{...c,force:true},{...c,id:"app:cost-requests"},
    {...c,id:"app:bad\n"},{...c,kind:"replace_sphere"}])assert(!validAncillaryChange(bad));
  for(const bad of [{...c,base:4},{...c,rows:c.rows.slice().reverse()},
    {...c,rows:c.rows.map((x,i)=>i?x:{...x,base:x.base+1})},{...c,order:c.order.slice().reverse()}])
    assert(!eligibleSphereChange(details,bad));
  for(const patch of [{owner_id:EPOCH},{board_id:"other"},{epoch:OWNER},{revision:13},
    {payload:{...p,private:{secret:"retained"}}},{payload:{...p,targetOrder:["app:missing"]}},
    {payload:{...p,targetOrder:["app:a","app:a"]}},{payload:{...p,targetOrder:["app:core"]}},
    {payload:{...p,projects:[...p.projects,p.projects[0]]}},
    {payload:{...p,projects:p.projects.map((x,i)=>i?x:{...x,state:{...x.state,notes:"raw"}})}},
    {payload:{...p,projects:p.projects.map((x,i)=>i===1?{...x,state:{...x.state,pri:null}}:x)}}])
    assert.throws(()=>validateSphere([{...envelope,...patch}],scope,observed),/Sphere membership and order need review/);
  for(const held of [{...p,base:0,ready:false,targetOrder:null},{...p,ready:false,targetOrder:null}]){
    const d=validateSphere([{...envelope,payload:held}],scope,observed);assert.equal(makeSphereChange(d,"sphere_add","app:f:part"),null);
  }
  details.projects[0].name="changed copy";assert.notEqual(p.projects[0].name,"changed copy");
});

// Run the actual original app functions as the independent behavior oracle.
// The candidate planner is not used to construct expected transitions.
const original=fs.readFileSync(path.join(__dirname,"../js/weekly-focus-app.js"),"utf8");
function between(start,end){const at=original.indexOf(start);assert(at>=0,start);const stop=original.indexOf(end,at+start.length);assert(stop>at,end);return original.slice(at,stop);}
const targetSource=between("  var MAX_TARGETS = 5;","  function fgCreate(");
const sphereSource=between("  function sphFlag(","  function sphTile(");
const sortSource=between("  function flatSortActive(","  /* small category tag");
function member(name,end){return between("    "+name+": function",end).trim().replace(new RegExp("^"+name+":\\s*"),"").replace(/,\s*$/,"");}
const placeSource=member("place","    /* v133: nominee");
const orbitSource=member("orbit","    back: function");
const oneLine=name=>original.split("\n").find(l=>l.startsWith("  function "+name+"("));
function legacy(f,kind,id,fields){
  const ctx={f:clone(f),kind,id,fields:clone(fields),result:null};
  vm.runInNewContext(`
    var entries=f.entries,targetOrder=f.targetOrder,state={apps:f.projects.filter(x=>x.id.startsWith('app:'))};
    var getEntry=k=>entries[k]||{},itemById=k=>f.projects.find(x=>x.id===k),isCore=k=>!!itemById(k)?.core;
    var kindOf=k=>k.split(':')[0],isActive=x=>getEntry(x.id).active===true,fgArchived=k=>!!itemById(k)?.hidden;
    var activeItems=kind=>f.projects.filter(x=>kindOf(x.id)===kind&&isActive(x)&&!fgArchived(x.id));
    var isSpecialItem=x=>!!x.special,patch=(k,p)=>{entries[k]=Object.assign({},getEntry(k),p);};
    var save=()=>{},cloudPushBoard=()=>{},renderAll=()=>{},toast=()=>{},rankRole=()=>'',rankOf=()=>0;
    var PRI_RANK={H:0,M:1,L:2};
    ${oneLine("priRankOf")}
    ${oneLine("ordOf")}
    ${targetSource}
    ${sphereSource}
    ${sortSource}
    ${oneLine("sdNomWon")}
    function sdCommit(){save();cloudPushBoard();syncRanks();renderAll();}
    var place=${placeSource};
    var orbit=${orbitSource};
    if(kind==='sphere_add'){if(!inSphere(id)){sphereAdd(id);sdNomWon(id);}}
    else if(kind==='sphere_place')place(id,fields.at);
    else if(kind==='sphere_orbit')orbit(id);
    else if(kind==='sphere_remove'){if(inSphere(id))sphereRemove(id);}
    else if(kind==='set_app_rank')setRank(id,fields.rank);
    else if(kind==='set_target_done')patch(id,{targetDone:fields.on});
    else if(kind==='set_sphere_nomination'){if((getEntry(id).nom===true)!==fields.on)patch(id,{nom:fields.on});}
    result=JSON.stringify({entries,targetOrder});
  `,ctx);
  return JSON.parse(ctx.result);
}

test("Sphere actions match the original executable app across membership, mixed-kind ranks and nominations",async()=>{
  const {makeSphereChange,planSphereChange}=await sphere;
  const cases=[
    ["sphere_place","app:f:part",{at:1}], ["sphere_place","app:b",{at:0}],
    ["sphere_orbit","app:a",{}], ["sphere_orbit","app:f:part",{}],
    ["sphere_add","app:f:part",{}], ["sphere_remove","study:c",{}], ["sphere_remove","app:a",{}],
    ["set_app_rank","app:f:part",{rank:2}], ["set_app_rank","app:a",{rank:6}],
    ["set_app_rank","app:b",{rank:100}], ["set_target_done","app:a",{on:false}],
    ["set_sphere_nomination","app:f:part",{on:false}]
  ];
  for(const emptySlots of [false,true])for(const [kind,id,fields] of cases){
    const f=fixture();if(emptySlots)f.targetOrder=["study:c","app:a"];
    const p=project(f),change=makeSphereChange(p,kind,id,fields),result={entries:clone(f.entries),targetOrder:f.targetOrder.slice()};
    if(change){const plan=planSphereChange(p,change);result.targetOrder=plan.targetOrder;for(const row of plan.changes)Object.assign(result.entries[row.id],row.fields);}
    assert.deepEqual(result,legacy(f,kind,id,fields),kind+" "+id+" vacancy="+emptySlots);
    assert.deepEqual(result.entries["app:core"],f.entries["app:core"]);
    assert.deepEqual(result.entries["app:hidden"],f.entries["app:hidden"]);
  }
  const f=fixture();f.targetOrder=[];f.entries["app:a"].sph=false;f.entries["app:b"].rank="legacy text";
  f.entries["app:b"].pri="M";f.entries["app:e"].rank=6.5;f.projects[3].name=f.projects[2].name;
  const p=project(f),c=makeSphereChange(p,"sphere_add","app:f:part"),plan=planSphereChange(p,c);
  const result={entries:clone(f.entries),targetOrder:plan.targetOrder};for(const row of plan.changes)Object.assign(result.entries[row.id],row.fields);
  assert.deepEqual(result,legacy(f,c.kind,c.id,{}));
});

test("Sphere no-op clicks do not normalize ranks and held projects cannot receive actions",async()=>{
  const {makeSphereChange,planSphereChange,eligibleSphereChange}=await sphere;
  const f=fixture(),p=project(f);p.projects.find(x=>x.id==="app:a").state.rank=999;
  for(const [kind,id,fields] of [["sphere_add","app:a",{}],["sphere_place","app:a",{at:0}],
    ["sphere_remove","app:f:part",{}],["set_target_done","app:a",{on:true}],
    ["set_sphere_nomination","app:b",{on:true}],["sphere_add","app:core",{}],
    ["sphere_place","app:special",{at:1}],["sphere_add","app:hidden",{}]])
    assert.equal(makeSphereChange(p,kind,id,fields),null,kind+" "+id);
  const orbit=clone(p);orbit.projects.find(x=>x.id==="app:f:part").state.sph=true;
  assert.equal(makeSphereChange(orbit,"sphere_orbit","app:f:part"),null);
  const c=makeSphereChange(p,"sphere_place","app:f:part",{at:2});assert(c);
  const altered=clone(p);altered.projects.find(x=>x.id==="app:special").state.revision++;
  assert(!eligibleSphereChange(altered,c));assert.equal(planSphereChange({...p,ready:false},c),null);
  const normal=makeSphereChange(p,"set_app_rank","app:a",{rank:1});assert(normal);
  assert(planSphereChange(p,normal).changes.some(x=>x.id==="app:a"&&x.fields.rank===1));
  // An unknown truthy priority makes the legacy comparator non-transitive.
  // Preserve that state for review instead of guessing a new fallback order.
  const unknown=clone(p);unknown.projects.find(x=>x.id==="app:b").state.pri=null;
  assert.equal(makeSphereChange(unknown,"sphere_place","app:f:part",{at:1}),null);
  assert.equal(planSphereChange(unknown,c),null);
});
