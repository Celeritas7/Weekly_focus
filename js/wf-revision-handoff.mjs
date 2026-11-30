// A2B-10: preserve the exact original owner/board queues; never infer a
// revision from legacy timestamps, replay whole rows, or adopt ownerless data.
const object=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function openLegacyHandoff({owner,board,epoch,current,storage=localStorage}) {
  const tuple=JSON.stringify([owner,board]),key="wf_revision_handoff_v1:"+JSON.stringify([owner,board,epoch]);
  const exact=["wf_outbox:"+owner+":"+board,"wf_held:"+owner+":"+board,
    ...["wf_task_confirmed","wf_board_confirmed","wf_week_confirmed","wf_week_draft_selection"].map(p=>p+":"+tuple),
    ...["akatsuki_outbox_wf","wf_ak_reply_outbox","wf_ak_pr_replies_v1"].map(p=>p+":scope:"+tuple),
    "wf_revision_outbox_v1:"+tuple];
  function check(){if(!current())throw Error("Handoff account or board changed");}
  function sources(){
    check();
    const names=new Set(exact);
    for(let i=0;i<storage.length;i++){
      const k=storage.key(i);
      if(typeof k!=="string"||!k.startsWith("wf_revision_outbox_v2:"))continue;
      let a;try{a=JSON.parse(k.slice("wf_revision_outbox_v2:".length));}catch{continue;}
      if(Array.isArray(a)&&a.length===3&&a[0]===owner&&a[1]===board&&a[2]!==epoch)names.add(k);
    }
    const rows=[];
    for(const name of [...names].sort()){
      const raw=storage.getItem(name);
      if(raw===null)continue;
      // Empty queues need no review. Unreadable values are retained exactly.
      let v;try{v=JSON.parse(raw);}catch{}
      if(Array.isArray(v)&&!v.length||object(v)&&!Object.keys(v).length)continue;
      if(name.startsWith("wf_revision_outbox_")&&object(v)&&Array.isArray(v.operations)&&!v.operations.length)continue;
      rows.push([name,raw]);
    }
    check();return rows;
  }
  function read(){
    check();
    const raw=storage.getItem(key);
    if(raw===null)return {owner,board,epoch,version:1,captures:[]};
    const s=JSON.parse(raw);
    if(!object(s)||s.owner!==owner||s.board!==board||s.epoch!==epoch||s.version!==1||
       !Array.isArray(s.captures)||s.captures.some(c=>!object(c)||!Array.isArray(c.rows)||
       typeof c.reviewed!=="boolean"||c.rows.some(r=>!Array.isArray(r)||r.length!==2||
         typeof r[0]!=="string"||typeof r[1]!=="string")))throw Error("Handoff evidence is unreadable; kept unchanged");
    return s;
  }
  function write(s){check();storage.setItem(key,JSON.stringify(s));check();}
  async function capture(){
    return navigator.locks.request(key,()=>{
      const rows=sources(),s=read(),last=s.captures.at(-1);
      if(!rows.length&&!last)return {clear:true,rows:[],captures:0};
      if(!last||!same(last.rows,rows)){
        // Even disappearance of previously retained evidence needs review.
        s.captures.push({rows,reviewed:false});write(s);
      }
      const c=s.captures.at(-1);
      return {clear:c.reviewed,rows:c.rows,captures:s.captures.length,history:s.captures};
    });
  }
  async function review(observed){
    return navigator.locks.request(key,()=>{
      const s=read(),last=s.captures.at(-1);
      if(!last||last.reviewed||!same(last.rows,observed)||!same(sources(),observed))
        throw Error("Legacy evidence changed; inspect it again");
      last.reviewed=true;write(s);
    });
  }
  function assertClear(){
    const rows=sources(),last=read().captures.at(-1);
    if(!last&&!rows.length)return;
    if(!last?.reviewed||!same(last.rows,rows))throw Error("Legacy evidence needs explicit review");
  }
  // Original keys, all captured versions and previous epochs remain intact.
  return Object.freeze({capture,review,assertClear});
}
