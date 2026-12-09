// Pure Special Flow ordering planner. Not mounted or authorized to write.
// The visible IDs must be derived from the complete original activeSubs view.
const validId=id=>typeof id==="string"&&id.length>0;
const unique=ids=>new Set(ids).size===ids.length;
export function planFlowMove(saved,visible,from,to){
  if(!Array.isArray(saved)||!Array.isArray(visible)||!saved.every(validId)||
    !visible.every(validId)||!unique(visible)||!unique(saved)||
    !visible.includes(from)||!visible.includes(to))return null;
  // Match original renderFlow ordering for unambiguous identities.
  const active=new Set(visible);
  const known=new Set(saved);
  const ordered=[...saved.filter(id=>active.has(id)),...visible.filter(id=>!known.has(id))];
  if(from===to)return {changed:false,sequence:saved.slice()};
  const next=ordered.slice();
  next.splice(next.indexOf(from),1);
  next.splice(next.indexOf(to),0,from);
  if(next.every((id,i)=>id===ordered[i]))return {changed:false,sequence:saved.slice()};
  // Keep invisible historical references in their existing slots. Append
  // newly visible identities as necessary, without dropping any saved ID.
  let cursor=0;
  const sequence=saved.map(id=>active.has(id)?next[cursor++]:id);
  sequence.push(...next.slice(cursor));
  return {changed:true,sequence};
}


// Identity-only command: the caller must supply the complete, scoped
// projection (including every eligible task and its owning row revision).
const revision=n=>Number.isSafeInteger(n)&&n>0&&n<Number.MAX_SAFE_INTEGER;
const exact=(x,fields)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===fields;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validFlowChange(c){
  return !!(exact(c,"base,from,kind,rows,to,visible")&&c.kind==="move_flow"&&revision(c.base)&&
    validId(c.from)&&validId(c.to)&&c.from!==c.to&&Array.isArray(c.visible)&&c.visible.length<=5000&&
    c.visible.every(validId)&&unique(c.visible)&&c.visible.includes(c.from)&&c.visible.includes(c.to)&&
    Array.isArray(c.rows)&&c.rows.length>0&&c.rows.length<=500&&
    c.rows.every(r=>exact(r,"base,id")&&validId(r.id)&&revision(r.base))&&unique(c.rows.map(r=>r.id)));
}
export function makeFlowChange(details,from,to){
  if(!details?.ready||!Array.isArray(details.rows)||!Array.isArray(details.visible))return null;
  const c={kind:"move_flow",base:details.base,rows:details.rows.map(r=>({id:r.id,base:r.base})),visible:details.visible.slice(),from,to};
  return eligibleFlowChange(details,c)?c:null;
}
export function eligibleFlowChange(details,c){
  return !!(details?.ready&&validFlowChange(c)&&details.base===c.base&&
    same(details.rows,c.rows)&&same(details.visible,c.visible)&&planFlowMove(details.saved,c.visible,c.from,c.to)?.changed);
}
