// Synthetic only. The production shell never loads this seed or controller.
import {openRevisionCompletion} from "/js/wf-revision-completion.mjs";
import {createRevisionCompletionView} from "/js/wf-revision-completion-view.mjs";
import {openRevisionLifecycle} from "/js/wf-revision-lifecycle.mjs";
import {createRevisionLifecycleView} from "/js/wf-revision-lifecycle-view.mjs";
import {openRevisionRoadmap,openRevisionCC} from "/js/wf-revision-integrations.mjs";
const {owner,board,epoch,item}=document.body.dataset;
window.enrolledScope=true;
window.loseReply=false;
const params=new URLSearchParams(location.search);
const integrations=params.get("integrations")==="1", allowAdvanced=params.get("advanced")==="1";
const allowEdits=integrations||params.get("edits")==="1", lifecycle=params.get("lifecycle")==="1";
const current=()=>window.enrolledScope===true;
const client={rpc(name,args){return {async setHeader(key,value){
  if(key!=="Authorization")throw Error("Missing pinned token");
  const reply=await window.fixtureRpc(name,args,value);
  if((name==="complete" || name==="edit_task" || name==="change_lifecycle" || name==="apply_roadmap" || name==="edit_advanced") && window.loseReply)throw Error("lost commit reply");
  return reply;
}};}};
const scope={client,owner,board,epoch,token:"fixture-pinned-owner-a",current};
const host=document.getElementById("activation-view");
if(lifecycle){
  const transport=openRevisionLifecycle(scope);
  const previewSync=createRevisionLifecycleView({transport,board,host,current});
  window.__WF_SEED={apps:[],targets:[],entries:{},meta:{},previewSync};
}else{
  const engine=allowAdvanced?window.WFTaskEngine:undefined;
  const transport=openRevisionCompletion({...scope,allowEdits,allowAdvanced,engine});
  let previewSync=createRevisionCompletionView({transport,item,host,current,allowEdits,allowAdvanced,engine});
  let mountRoadmap;
  if(integrations) {
    const view=previewSync;
    const roadmapWriter=openRevisionRoadmap({...scope,refresh:()=>view.refresh()});
    const ccWriter=openRevisionCC({board,epoch,current,client:{async rpc(name,args){
      const result=await window.fixtureCcRpc(name,args);
      if(name==="reflect_cc"&&window.loseCcReply)throw Error("lost CC commit reply");
      return result;
    }}});
    previewSync=Object.freeze({...view,roadmapWriter,ccWriter});
    mountRoadmap=handlers=>{
      const hub=window.Akatsuki(client,"wf",{consumeContext:()=>current()?scope:null,consumeCurrent:current});
      window.consumeRoadmap=()=>hub.consume(handlers);
      window.observeRoadmap=(key,sub)=>roadmapWriter.observe(key,sub);
    };
  }
  window.__WF_SEED={apps:[{id:item,name:"Enrolled sample checklist",group:"General"}],
    targets:[item],entries:{[item]:{active:true}},meta:{},previewSync,mountRoadmap};
}
window.__wfSb={auth:{onAuthStateChange(){},getSession:async()=>({data:{session:{
  user:{id:owner,email:"preview@example.invalid"},refresh_token:"preview"}}})}};
