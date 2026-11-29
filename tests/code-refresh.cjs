const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("second device pages metadata, resumes downloads and protects local edits", async () => {
  const cloud = new Map(), device = {}, requests = [], saved = new Map();
  for (let i = 0; i < 105; i++) {
    const id = String(i).padStart(3, "0"), key = "code:" + id;
    const record = {id, owner:"fixture", kind:"file", name:id, u:1000, code:"unchanged", lang:"Text", synced:true,vers:[]};
    cloud.set(key, {item_key:key, updated_at:new Date(1000).toISOString(), payload:{...record}});
    device[id] = record;
  }
  for (const id of ["001","002","003","100"]) {
    const row = cloud.get("code:"+id);
    row.updated_at = new Date(2000).toISOString();
    Object.assign(row.payload,{u:2000,code:"new",del:id==="100"});
  }
  device["003"].synced = false;
  device["001"].vers=[{code:"device-only history",u:12,lang:"Text",extension:{keep:true}}];
  cloud.get("code:001").payload.vers=[];
  let failKey = "code:002";
  const client = { auth:{getSession:async()=>({data:{session:{user:{id:"fixture"},access_token:"fixture-token"}}})},
    from(){return { select(columns){
      const filters = {};
      return {
        eq(k,v){filters[k]=v;return this;}, order(){return this;}, limit(n){filters.limit=n;return this;},
        gt(k,v){filters.after=v;return this;},
        setHeader(name,value){assert.equal(name,"Authorization");assert.equal(value,"Bearer fixture-token");return this;},
        then(resolve){assert.equal(filters.user_id,"fixture");
          if(filters.single){assert.equal(columns,"payload,updated_at");requests.push(filters.item_key);
            return resolve(filters.item_key===failKey?{error:new Error("timeout")}:{data:cloud.get(filters.item_key)});}
          assert.equal(columns,"item_key,updated_at,code_revision:payload->>codeRevision");
          resolve({data:[...cloud.values()].filter(r=>r.item_key>(filters.after||"")).slice(0,filters.limit)
            .map(({item_key,updated_at,payload})=>({item_key,updated_at,code_revision:payload.codeRevision||null}))});},
        maybeSingle(){filters.single=true;return this;}
      };
    }};}
  };
  const c = {window:{__wfSb:client},document:{readyState:"loading",addEventListener(){},getElementById(){return null;}},
    navigator:{onLine:true}, device,saved,Blob,TextEncoder,crypto:require("node:crypto").webcrypto};
  const source = fs.readFileSync("js/wf-code.js","utf8").replace("  if (document.readyState",`
    items=device; readyToRefresh=true; put=async r=>saved.set(r.id,r);
    authClient=window.__wfSb; ownerReady=true; currentScope={owner:"fixture",items,queue,deviceState};
    loadShares=()=>{}; globalThis.run=pull; globalThis.status=()=>[lastRefresh,refreshMessage];
    if (document.readyState`);
  vm.runInNewContext(source,c);
  await c.run(); assert.equal(c.status()[0],0); assert.match(c.status()[1],/incomplete/);
  assert.equal(saved.get("001").code,"new"); assert.equal(saved.get("001").vers.length,2); assert.equal(saved.get("001").vers[0].code,"unchanged"); assert.equal(saved.get("001").vers[1].extension.keep,true); assert.deepEqual(requests,["code:001","code:002"]);
  failKey=""; requests.length=0; await c.run();
  assert.deepEqual(requests,["code:002","code:100"]); assert.equal(device["100"].del,true);
  assert.equal(device["003"].code,"unchanged"); assert.ok(c.status()[0]>0);
  requests.length=0; await c.run(); assert.deepEqual(requests,[]);
  // Identical timestamp, different token; a smaller device clock is not a stale cloud row.
  const same=cloud.get("code:001");same.payload={...same.payload,code:"other device",u:100,codeRevision:"a".repeat(32)};
  requests.length=0;await c.run();assert.deepEqual(requests,["code:001"]);assert.equal(device["001"].code,"other device"); assert.deepEqual(Array.from(device["001"].vers,v=>v.code),["new","unchanged","device-only history"]);
});


test("R1E retains complete device history and fingerprints the exact cloud row",async()=>{
  const source=fs.readFileSync("js/wf-code.js","utf8").replace("  if (document.readyState",
    "  globalThis.api={remoteRecord,payload,retainHistory,rememberCurrent,confirmedBase,matchesBase,conflictCopy};\n  if (document.readyState");
  const c={window:{},document:{readyState:"loading",addEventListener(){}},Blob,TextEncoder,crypto:require("node:crypto").webcrypto};
  vm.runInNewContext(source,c);
  const plain=x=>JSON.parse(JSON.stringify(x)), {api}=c;
  const large="L".repeat(8*1024*1024+1);
  const local={id:"f",owner:"A",kind:"file",name:"original.txt",code:"current",lang:"Text",u:1000,c:1,folder:"",synced:true,
    vers:[{code:large,u:900,lang:"Text",extra:{keep:true}},{code:"small",u:800,lang:"Python"}]};
  const remote={updated_at:new Date(2000).toISOString(),payload:{kind:"file",name:"renamed.txt",folder:"elsewhere",code:"current",lang:"Text",u:2000,c:1,del:false,vers:[local.vers[1]]}};
  const next=await api.remoteRecord(remote,"f","A","file",local);
  assert.equal(next.name,"renamed.txt");assert.equal(next.folder,"elsewhere");assert.equal(next.code,"current");assert.equal(next.vers.length,2);
  assert.equal(next.vers.find(v=>v.code===large).extra.keep,true);
  assert.deepEqual(plain(next.syncBase),plain(await api.confirmedBase(remote,true)));
  assert(await api.matchesBase(next.syncBase,remote));assert.equal(remote.payload.vers.length,1);
  const again=await api.remoteRecord(remote,"f","A","file",next);
  assert.deepEqual(plain(again.vers),plain(next.vers));
  next.historyProjection=1;next.codeRevision="b".repeat(32);
  const wire=api.payload(next);
  assert(Buffer.byteLength(JSON.stringify(wire))<=8*1024*1024);
  assert.equal(wire.vers.length,1);assert.equal(next.vers.length,2);assert(!("historyProjection" in wire));
  const copy=api.conflictCopy(next);assert.deepEqual(plain(copy.vers),plain(next.vers));
  for(let i=0;i<7;i++){api.rememberCurrent(next);next.code="replacement "+i;next.u++;}
  assert(next.vers.length>5);assert(next.vers.some(v=>v.code===large));assert(api.payload(next).vers.length<=5);
  for(const [id,owner] of [["f","B"],["other","A"]]){
    const other=await api.remoteRecord(remote,id,owner,"file",local);assert.equal(other.vers.length,1);
  }
  const tomb={...remote,payload:{...remote.payload,del:true,code:"",vers:[]}};
  const deleted=await api.remoteRecord(tomb,"f","A","file",local);
  assert(deleted.del);assert.equal(deleted.code,"");assert(deleted.vers.some(v=>v.code===large));assert(deleted.vers.some(v=>v.code==="current"));
  assert.equal(api.payload(deleted).vers.length,0);
});
test("R1E distinct snapshots with matching timestamps and unknown metadata survive",()=>{
  const source=fs.readFileSync("js/wf-code.js","utf8").replace("  if (document.readyState","  globalThis.retain=retainHistory;\n  if (document.readyState");
  const c={window:{},document:{readyState:"loading",addEventListener(){}}};
  vm.runInNewContext(source,c);
  const a={code:"a",u:1,lang:"Text",tag:"A"},b={code:"a",u:1,lang:"Text",tag:"B"};
  const record={id:"f",owner:"A",kind:"file",code:"new",lang:"Text",vers:[a]};
  const local={id:"f",owner:"A",kind:"file",code:"previous",lang:"Text",u:2,vers:[a,b]};
  const next=c.retain(record,local);
  assert.deepEqual(JSON.parse(JSON.stringify(next.vers)),[a,{code:"previous",u:2,lang:"Text"},b]);
});
