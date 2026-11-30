// Synthetic only. The production shell never loads this seed or controller.
import {openRevisionCompletion} from "/js/wf-revision-completion.mjs";
import {createRevisionCompletionView} from "/js/wf-revision-completion-view.mjs";
import {openRevisionLifecycle} from "/js/wf-revision-lifecycle.mjs";
import {createRevisionLifecycleView} from "/js/wf-revision-lifecycle-view.mjs";
const {owner,board,epoch,item}=document.body.dataset;
window.enrolledScope=true;
window.loseReply=false;
const params=new URLSearchParams(location.search);
const allowEdits=params.get("edits")==="1", lifecycle=params.get("lifecycle")==="1";
const current=()=>window.enrolledScope===true;
const client={rpc(name,args){return {async setHeader(key,value){
  if(key!=="Authorization")throw Error("Missing pinned token");
  const reply=await window.fixtureRpc(name,args,value);
  if((name==="complete" || name==="edit_task" || name==="change_lifecycle") && window.loseReply)throw Error("lost commit reply");
  return reply;
}};}};
const scope={client,owner,board,epoch,token:"fixture-pinned-owner-a",current};
const host=document.getElementById("activation-view");
if(lifecycle){
  const transport=openRevisionLifecycle(scope);
  const previewSync=createRevisionLifecycleView({transport,board,host,current});
  window.__WF_SEED={apps:[],targets:[],entries:{},meta:{},previewSync};
}else{
  const transport=openRevisionCompletion({...scope,allowEdits});
  const previewSync=createRevisionCompletionView({transport,item,host,current,allowEdits});
  window.__WF_SEED={apps:[{id:item,name:"Enrolled sample checklist",group:"General"}],
    targets:[item],entries:{[item]:{active:true}},meta:{},previewSync};
}
window.__wfSb={auth:{onAuthStateChange(){},getSession:async()=>({data:{session:{
  user:{id:owner,email:"preview@example.invalid"},refresh_token:"preview"}}})}};
