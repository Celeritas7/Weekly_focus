// Isolated lifecycle preview adapter. Uses the real application card/add
// controls; the toolbar supplies board creation/closure and retained restore.
import {eligibleLifecycle} from "./wf-revision-lifecycle.mjs";

export function createRevisionLifecycleView({transport,board,host,current,online=()=>navigator.onLine}) {
  let snapshot,operation,error="",busy=false,mounted=false,again=false,display,actions;
  const inScope=()=>current();
  const ready=()=>inScope()&&!busy&&!error&&!operation&&!!snapshot;
  const base=()=>ready()?snapshot.revision:null;
  const element=(tag,label)=>{
    const e=document.createElement(tag);
    e.textContent=label;if(tag==="button")e.type="button";
    host.append(e);return e;
  };
  host.replaceChildren();
  element("b","Enrolled lifecycle preview");
  const status=element("output","Loading saved board…");
  status.id="lifecycle-view-status";status.setAttribute("aria-live","polite");
  const sync=element("button","Sync board");
  const create=element("button","Create reserved board");
  const add=element("button","Add project");
  const close=element("button","Close board");
  const discard=element("button","Keep saved board");
  const projects=element("div","");
  projects.id="lifecycle-view-projects";

  function paint() {
    if(!mounted)return;
    const scope=inScope();
    if(!scope)snapshot=operation=undefined;
    const p=snapshot?.payload;
    display(board,p);
    projects.replaceChildren();
    sync.disabled=!scope||busy;
    create.disabled=!ready()||!eligibleLifecycle(snapshot,{kind:"create_board"});
    add.disabled=!ready()||!p?.created||!!p.closed;
    close.disabled=!ready()||!eligibleLifecycle(snapshot,{kind:"close_board"});
    discard.hidden=operation?.status!=="review";
    discard.disabled=!scope||busy||!!error||!online()||!snapshot;
    if(p?.created&&!p.closed)for(const [id,m] of Object.entries(p.projects)) {
      const e=p.entries[id],button=document.createElement("button");
      button.type="button";
      button.textContent=(e.removed?"Restore ":"Open ")+m.name;
      button.dataset.lifecycleItem=id;
      button.disabled=e.removed?!ready():false;
      button.onclick=()=>{if(!inScope())return;
        if(e.removed)command(base(),{kind:"restore_project",item:id});
        else actions.open(id);
      };
      projects.append(button);
    }
    if(!scope)status.textContent="Account, board or enrollment changed.";
    else if(busy)status.textContent="Synchronizing board…";
    else if(operation?.status==="review")status.textContent="Review needed. Saved revision "+snapshot?.revision+
      ". Your edit: "+JSON.stringify(operation.intent.change)+
      ". Keep saved board, then repeat the action only after reviewing the current board.";
    else if(operation)status.textContent="Edit saved on this device. Pending: "+JSON.stringify(operation.intent.change);
    else if(!p)status.textContent="Connect to load the saved board.";
    else status.textContent=(p.closed?"Board closed · revision ":!p.created?"Reserved board · revision ":
      online()?"Synced · revision ":"Offline · saved revision ")+snapshot.revision;
    if(scope&&error)status.textContent+=" · "+error;
  }
  async function load() {
    const s=await transport.inspect();
    if(!inScope())throw Error("Scope changed");
    snapshot=s.snapshot;operation=s.operations[0];
  }
  async function run(action) {
    if(!inScope()){paint();return false;}
    if(busy){if(!action)again=true;return false;}
    busy=true;error="";let accepted=false;paint();
    try {
      if(action){await action();accepted=true;}
      do{again=false;await load();if(online())await transport.sync();await load();}while(again&&inScope());
    }catch(e){
      error=String(e?.message||e);
      try{if(inScope())await load();}catch{snapshot=operation=undefined;}
    }finally{busy=false;paint();if(again&&inScope()){again=false;run();}}
    return accepted&&inScope();
  }
  function command(observed,c) {
    if(observed===null||observed!==base()||!ready())return Promise.resolve(false);
    const e=snapshot.payload.entries[c.item];
    const change={...c,...(e&&!["create_project","create_board","close_board"].includes(c.kind)?{entryBase:e.revision}:{})};
    if(!eligibleLifecycle(snapshot,change))return Promise.resolve(false);
    return run(()=>transport.enqueue(observed,change));
  }
  const wake=()=>run();
  return Object.freeze({
    lifecycleEnabled:true,board,revision:base,command,
    supportsCompletion:()=>false,
    canCreateBoard:()=>ready()&&eligibleLifecycle(snapshot,{kind:"create_board"}),
    canCloseBoard:()=>ready()&&eligibleLifecycle(snapshot,{kind:"close_board"}),
    mountLifecycle(update,controls) {
      if(mounted)throw Error("Lifecycle preview already mounted");
      mounted=true;display=update;actions=controls;
      sync.onclick=wake;
      create.onclick=()=>actions.createBoard();
      add.onclick=()=>actions.add("app");
      close.onclick=()=>actions.closeBoard(board);
      discard.onclick=()=>{if(!discard.disabled&&operation?.status==="review")run(()=>transport.discard(operation.id,snapshot.revision));};
      window.addEventListener("online",wake);window.addEventListener("offline",wake);
      run();
    }
  });
}
