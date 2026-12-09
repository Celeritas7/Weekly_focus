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
