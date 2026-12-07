const {test}=require("node:test");
const assert=require("node:assert/strict");
const api=import("../js/wf-tapal-address.mjs");
const owner="synthetic-owner";
const row={key:"tapal_address:addr1",source:"tapal_address",source_id:"addr1",user_id:owner,label:"SYNTHETIC Home",name:"Fixture Name",
  line:"東京都新宿区西新宿2丁目8番1号, Fixture Building",city:"",district:"",state:"",pin:"１２３４５６７",phone:"",country:null,retired:false,updated_at:"2026-12-01T00:00:00Z"};
test("R057 maps JP and IN without changing the original source row",async()=>{
  const {sourceFromRow}=await api;
  const saved=JSON.stringify(row),jp=sourceFromRow(row);
  assert.equal(jp.base.ctry,"JP");assert.equal(jp.base.postal_code,"123-4567");assert.equal(jp.base.prefecture,"東京都");
  const india=sourceFromRow({...row,key:"tapal_sender:addr1",source:"tapal_sender",country:"IN",pin:"１２３４５６",line:"Fixture house"});
  assert.equal(india.base.ctry,"IN");assert.equal(india.base.pin,"123456");assert.equal(india.base.house,"Fixture house");
  assert.equal(JSON.stringify(row),saved);
  assert.throws(()=>sourceFromRow({...row,key:"tapal_sender:addr1"}));
  assert.throws(()=>sourceFromRow({...row,country:"US"}));
  assert.throws(()=>sourceFromRow({...row,source_id:""}));
});
test("source identity recognizes old prefixes, holds ambiguous or trashed copies",async()=>{
  const {sourceFromRow,findTapalMatches,sourceRef}=await api;
  const source=sourceFromRow(row),record={id:"vault1",src:{app:"tapal",kind:source.kind,id:source.id}};
  assert.deepEqual(sourceRef({app:"tapal",id:"tapal_address:addr1"}),{kind:"tapal_address",id:"addr1"});
  assert.equal(findTapalMatches(source,[],[record]).matches[0].trashed,true);
  assert.equal(findTapalMatches(source,[record,{...record,id:"vault2"}]).matches.length,2);
  assert.equal(findTapalMatches(source,[{src:{app:"tapal",id:""}}]).ambiguous,true);
  assert.equal(findTapalMatches(source,[{src:{app:"tapal",id:"addr1"}}]).matches.length,1);
  assert.equal(findTapalMatches(source,[{src:{app:"tapal",kind:"tapal_sender",id:"addr1"}}]).matches.length,0);
});
test("three-way refresh keeps manual edits, custom values, unknown fields and shape",async()=>{
  const {sourceFromRow,mergeTapal}=await api;
  const source=sourceFromRow(row),old={id:"vault1",cat:"addr",fold:"Personal",f:{...source.base,street:"Manual street",x:[{s:1,v:"SYNTHETIC_PRIVATE"}],old:{a1:"Original"},romaji:"Manual romaji",ph:"Manual phone"},src:{app:"tapal",kind:source.kind,id:source.id,at:source.at,base:JSON.stringify(source.base),extension:true}};
  const before=JSON.stringify(old);
  const incoming={...source,at:source.at+10,base:{...source.base,t:"New label",street:"Source street",ph:"Source phone",building:""}};
  const result=mergeTapal(old,incoming);
  assert.equal(result.changed,true);assert.equal(result.conflict,true);
  assert.equal(result.fields.t,"New label");assert.equal(result.fields.street,"Manual street");
  assert.equal(result.fields.ph,"Manual phone");assert.equal(result.fields.building,old.f.building);
  assert.deepEqual(result.fields.x,old.f.x);assert.deepEqual(result.fields.old,old.f.old);
  assert.equal(result.fields.romaji,"Manual romaji");assert.equal(JSON.stringify(old),before);
  assert.equal(mergeTapal(old,{...incoming,at:source.at-1}),null);
  assert.equal(mergeTapal(old,{...incoming,base:{ctry:"IN",t:"New"}}),null);
  assert.equal(mergeTapal({...old,src:{...old.src,base:"invalid"}},incoming),null);
  assert.equal(mergeTapal(old,source).sourceChanged,false);
});
test("read-only view is owner/token bound, rejects duplicates and stale account responses",async()=>{
  const {readTapalRows,TAPAL_COLUMNS}=await api;
  const calls=[];let active=true;
  const make=(data,after)=>({from(name){calls.push(["from",name]);return {select(cols){calls.push(["select",cols]);return this},eq(k,v){calls.push(["eq",k,v]);return this},order(k,v){calls.push(["order",k,v]);return this},range(a,b){calls.push(["range",a,b]);return this},async setHeader(k,v){calls.push(["header",k,v]);after?.();return {data,error:null}}}}});
  const scope={owner,token:"synthetic-token",current:()=>active};
  assert.equal((await readTapalRows(make([row,{...row,retired:true}]),scope)).length,1);
  assert.deepEqual(calls.slice(0,3),[["from","akatsuki_addresses"],["select",TAPAL_COLUMNS],["eq","user_id",owner]]);
  assert.deepEqual(calls.at(-1),["header","Authorization","Bearer synthetic-token"]);
  await assert.rejects(()=>readTapalRows(make([row,row]),scope),/Duplicate/);
  await assert.rejects(()=>readTapalRows(make([{...row,user_id:"other"}]),scope),/mismatch/);
  await assert.rejects(()=>readTapalRows(make([row],()=>{active=false}),scope),/unavailable/);
});
