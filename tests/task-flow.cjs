const {test}=require("node:test");
const assert=require("node:assert/strict");
const flow=import("../js/wf-revision-flow.mjs");
test("Flow move retains historical IDs and matches original visible drag order",async()=>{
 const {planFlowMove}=await flow;
 const saved=["old","a","hidden","b"],visible=["b","c","a"];
 const result=planFlowMove(saved,visible,"c","a");
 assert.deepEqual(result,{changed:true,sequence:["old","c","hidden","a","b"]});
 assert.deepEqual(saved,["old","a","hidden","b"]);
 assert.deepEqual(visible,["b","c","a"]);
});
test("Flow rejects ambiguous and malformed identities",async()=>{
 const {planFlowMove}=await flow;
 for(const [saved,visible] of [[["a","a"],["a","b"]],[[],["a","a","b"]],[[null],["a","b"]],[null,["a","b"]],[[],["a",2]]])
 assert.equal(planFlowMove(saved,visible,"a","b"),null);
 assert.equal(planFlowMove([],["a","b"],"missing","b"),null);
});
test("Flow no-op does not materialize previously unsaved IDs",async()=>{
 const {planFlowMove}=await flow;
 assert.deepEqual(planFlowMove(["old"],["a","b"],"a","b"),{changed:false,sequence:["old"]});
 assert.deepEqual(planFlowMove([],["a","b"],"a","a"),{changed:false,sequence:[]});
});
test("Flow matches the original visible move for every pair",async()=>{
 const {planFlowMove}=await flow;
 const saved=["historical","c","b","older"],visible=["a","b","c","d"];
 for(const from of visible)for(const to of visible){
 const expected=["c","b","a","d"];
 if(from!==to){expected.splice(expected.indexOf(from),1);expected.splice(expected.indexOf(to),0,from);}
 const result=planFlowMove(saved,visible,from,to);
 const actual=[...result.sequence.filter(x=>visible.includes(x)),...visible.filter(x=>!result.sequence.includes(x))];
 assert.deepEqual(actual,expected);
 assert.deepEqual(result.sequence.filter(x=>!visible.includes(x)),["historical","older"]);
 }
});
