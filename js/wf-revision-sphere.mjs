// Typed Sphere actions for the dormant revision candidate. The explicit
// fallback order retains the original browser localeCompare behavior; the
// server derives membership, displacement and numeric ranks independently.
export const SPHERE_KINDS=Object.freeze(["sphere_add","sphere_place","sphere_orbit","sphere_remove",
  "set_sphere_nomination","set_target_done","set_app_rank"]);
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const keys=x=>Object.keys(x).sort().join(",");
const copy=x=>JSON.parse(JSON.stringify(x));
const version=x=>Number.isSafeInteger(x)&&x>=0;
const mutable=x=>version(x)&&x>0&&x<Number.MAX_SAFE_INTEGER;
const number=x=>typeof x==="number"&&Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER;
const item=x=>typeof x==="string"&&/^(app|study|office):.+$/.test(x)&&x!=="app:cost-requests"&&
  Array.from(x).length<=256&&x===x.trim()&&!/[\u0000-\u001f\u007f-\u009f]/.test(x);
const unique=xs=>new Set(xs).size===xs.length;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const app=id=>id.startsWith("app:");

export function validSphereChange(c){
  if(!object(c)||!SPHERE_KINDS.includes(c.kind)||!item(c.id)||!mutable(c.base)||
    !Array.isArray(c.rows)||c.rows.length>500||!c.rows.length||c.rows.some(x=>!object(x)||keys(x)!=="base,id"||!item(x.id)||!mutable(x.base))||
    !unique(c.rows.map(x=>x.id))||!c.rows.some(x=>x.id===c.id)||
    !Array.isArray(c.order)||c.order.length>500||c.order.some(x=>!item(x)||!app(x)||!c.rows.some(r=>r.id===x))||!unique(c.order))return false;
  const expected="base,id,kind,order,rows";
  if(c.kind==="sphere_place")return keys(c)==="at,"+expected&&Number.isInteger(c.at)&&c.at>=0&&c.at<5;
  if(c.kind==="set_sphere_nomination"||c.kind==="set_target_done")
    return keys(c)==="base,id,kind,on,order,rows"&&typeof c.on==="boolean";
  if(c.kind==="set_app_rank")return keys(c)==="base,id,kind,order,rank,rows"&&app(c.id)&&
    Number.isInteger(c.rank)&&c.rank>=1&&c.rank<=1000000;
  return keys(c)===expected;
}

export function validateSphere(rows,{owner,board,epoch},observed){
  const row=Array.isArray(rows)&&rows.length===1?rows[0]:null,p=row?.payload;
  const fail=()=>{throw Error("Sphere membership and order need review");};
  if(!object(row)||row.owner_id!==owner||row.board_id!==board||row.epoch!==epoch||
    !mutable(observed?.revision)||row.revision!==observed.revision||!object(p)||
    keys(p)!=="base,projects,ready,targetOrder"||!version(p.base)||typeof p.ready!=="boolean"||
    !Array.isArray(p.projects)||p.projects.length>500||
    p.targetOrder!==null&&(!Array.isArray(p.targetOrder)||p.targetOrder.length>5||p.targetOrder.some(x=>!item(x))||!unique(p.targetOrder)))fail();
  for(const x of p.projects){
    if(!object(x)||keys(x)!=="available,core,id,name,rankable,state"||!item(x.id)||typeof x.name!=="string"||!x.name.trim()||
      ["available","core","rankable"].some(k=>typeof x[k]!=="boolean")||x.core&&(!app(x.id)||x.available||x.rankable)||
      x.rankable&&!app(x.id)||x.available&&app(x.id)&&!x.rankable)fail();
    const s=x.state;
    if(s===null){if(x.available)fail();continue;}
    if(!object(s)||keys(s)!=="nom,ord,pri,rank,revision,sph,targetDone,upd"||!version(s.revision)||s.revision<1||
      ["sph","nom","targetDone","upd"].some(k=>typeof s[k]!=="boolean")||
      ![null,0,1,2,3].includes(s.pri)||[s.rank,s.ord].some(n=>n!==null&&!number(n)))fail();
  }
  if(!unique(p.projects.map(x=>x.id))||p.projects.filter(x=>x.core).length>1)fail();
  if(p.ready&&(!mutable(p.base)||!Array.isArray(p.targetOrder)||p.projects.some(x=>x.state&&!mutable(x.state.revision)||x.rankable&&(!x.state||x.state.pri===null))||
    p.targetOrder.some(id=>!p.projects.some(x=>x.id===id&&x.available&&!x.core&&x.state))))fail();
  return copy(p);
}

// This is flatSortActive's fallback, excluding target membership. Stable
// input order is the original App inventory order, never identifier order.
export function sphereFallbackOrder(details){
  return details.projects.filter(x=>x.rankable).slice().sort((a,b)=>{
    const sa=a.state,sb=b.state;
    if(!sa||!sb)throw Error("Sphere rank state needs review");
    const flag=Number(!sa.upd)-Number(!sb.upd);if(flag)return flag;
    const priority=sa.pri===null||sb.pri===null?NaN:sa.pri-sb.pri;if(priority)return priority;
    const name=a.name.toLowerCase().localeCompare(b.name.toLowerCase());if(name)return name;
    if(sa.ord!==null&&sb.ord!==null)return sa.ord-sb.ord;
    if(sa.ord!==null)return -1;if(sb.ord!==null)return 1;return 0;
  }).map(x=>x.id);
}

export function makeSphereChange(details,kind,id,fields={}){
  if(!details?.ready||details.projects.some(x=>x.rankable&&(!x.state||x.state.pri===null)))return null;
  const change={kind,id,base:details.base,rows:details.projects.filter(x=>x.state).map(x=>({id:x.id,base:x.state.revision})),
    order:sphereFallbackOrder(details),...fields};
  return eligibleSphereChange(details,change)?change:null;
}

// Only owned fields are planned. Unknown source fields never enter this
// projection or the durable queue. SQL performs the corresponding transition
// against its original records and compares every participating revision.
export function planSphereChange(details,change){
  if(!details?.ready||!validSphereChange(change)||details.base!==change.base||
    !Array.isArray(details.targetOrder)||!Array.isArray(details.projects)||
    details.projects.some(x=>x.rankable&&(!x.state||x.state.pri===null)))return null;
  const rows=details.projects.filter(x=>x.state).map(x=>({id:x.id,base:x.state.revision}));
  if(!same(rows,change.rows)||!same(sphereFallbackOrder(details),change.order))return null;
  const project=details.projects.find(x=>x.id===change.id);
  if(!project?.available||project.core||!project.state)return null;
  const before=new Map(details.projects.filter(x=>x.state).map(x=>[x.id,x.state]));
  const states=new Map(Array.from(before,([id,s])=>[id,{...s}]));
  const force=new Set();let five=details.targetOrder.slice();
  const id=change.id,st=states.get(id),target=()=>five.includes(id),inside=()=>target()||st.sph;
  const set=(key,field,value)=>{states.get(key)[field]=value;};
  const flagTargets=()=>five.forEach(key=>set(key,"sph",true));
  function ranked(){
    const targets=five.filter(app),rest=change.order.filter(key=>!targets.includes(key));
    rest.sort((a,b)=>{
      const sa=states.get(a),sb=states.get(b),sphere=Number(!sa.sph)-Number(!sb.sph);if(sphere)return sphere;
      if(sa.rank!==null&&sb.rank!==null)return sa.rank-sb.rank;
      if(sa.rank!==null)return -1;if(sb.rank!==null)return 1;return 0;
    });
    return targets.concat(rest);
  }
  const sync=()=>{const n=five.filter(app).length;ranked().forEach((key,i)=>set(key,"rank",i<n?i+1:6+i-n));};
  switch(change.kind){
    case "sphere_add":
      if(inside())return null;
      flagTargets();st.sph=true;if(five.length<5)five.push(id);sync();
      if(target()&&st.nom)st.nom=false;
      break;
    case "sphere_place":{
      const from=five.indexOf(id);
      if(from>=0){
        if(from===change.at)return null;
        five.splice(from,1);five.splice(Math.min(change.at,five.length),0,id);sync();
      }else{
        flagTargets();st.sph=true;if(five.length>=5)five.pop();five.splice(Math.min(change.at,five.length),0,id);sync();
        if(st.nom)st.nom=false;
      }
      break;
    }
    case "sphere_orbit":
      if(!inside()){flagTargets();st.sph=true;sync();}
      else if(target()){
        five.splice(five.indexOf(id),1);st.sph=true;if(st.targetDone)st.targetDone=false;
        if(app(id))st.rank=9999;sync();
      }else return null;
      break;
    case "sphere_remove":
      if(!inside())return null;
      if(target()){five.splice(five.indexOf(id),1);st.targetDone=false;force.add(id+"|targetDone");}
      if(st.sph)st.sph=false;sync();
      break;
    case "set_sphere_nomination":
      if(st.nom===change.on)return null;st.nom=change.on;break;
    case "set_target_done":
      if(!target()||st.targetDone===change.on)return null;st.targetDone=change.on;break;
    case "set_app_rank":{
      if(!app(id)||!project.rankable)return null;
      const apps=five.filter(key=>app(key)&&key!==id),other=five.filter(key=>!app(key));
      const rest=ranked().filter(key=>key!==id&&!apps.includes(key));
      flagTargets();
      if(change.rank<=5)apps.splice(Math.min(change.rank-1,apps.length),0,id);
      else rest.splice(Math.min(change.rank-6,rest.length),0,id);
      while(apps.length+other.length>5)rest.unshift(apps.pop());
      five=apps.concat(other);apps.forEach(key=>set(key,"sph",true));
      apps.forEach((key,i)=>set(key,"rank",i+1));
      rest.forEach((key,i)=>{set(key,"rank",6+i);if(states.get(key).targetDone)set(key,"targetDone",false);});
      break;
    }
    default:return null;
  }
  const changes=[];
  for(const [key,s] of states){
    const old=before.get(key),fields={};
    for(const field of ["sph","rank","targetDone","nom"])
      if(s[field]!==old[field]||force.has(key+"|"+field))fields[field]=s[field];
    if(Object.keys(fields).length)changes.push({id:key,fields});
  }
  if(same(five,details.targetOrder)&&!changes.length)return null;
  return {targetOrder:five,changes};
}

export function eligibleSphereChange(details,change){return !!planSphereChange(details,change);}
