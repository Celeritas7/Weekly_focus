// Tapal source compatibility. Pure address mapping and conservative three-way
// merge; no database writes, storage access, logging, or old credential export.
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const kinds=["tapal_address","tapal_sender"];
export const TAPAL_COLUMNS="key,source,source_id,user_id,label,name,phone,line,city,district,state,pin,country,retired,updated_at";
const validId=id=>typeof id==="string"&&id.length>0&&Array.from(id).length<=180&&id===id.trim()&&!/[:\u0000-\u001f\u007f-\u009f]/.test(id);
const idText=v=>typeof v==="string"?v:Number.isSafeInteger(v)?String(v):"";
const clock=v=>Number.isSafeInteger(v)&&v>=0;
const n=v=>String(v==null?"":v).normalize("NFKC").trim();
function vNorm(_fd,v){return String(v==null?"":v).normalize("NFKC");}
  function jpAddrRow(a) {   // Tapal stores no country for addresses: JP if said so, if the pin looks like NNN-NNNN, or the state is a 都道府県
    var pin = vNorm(null, String(a.pin || "")).trim();
    var c = String(a.country || "").trim().toUpperCase();
    if (c === "IN" || c === "INDIA" || c === "BHARAT") return false;
    return c === "JP" || c === "JAPAN" || c === "\u65e5\u672c" || /^\u3012?\s*\d{3}-?\d{4}$/.test(pin) || /[\u90fd\u9053\u5e9c\u770c]$/.test(String(a.state || "").trim());   // a 7-digit postal code is Japanese (Indian PINs have 6)
  }
  export function tapalToVault(a) {
    function n(v) { return vNorm(null, v == null ? "" : String(v)).trim(); }
    var f, t = n(a.label) || n(a.name) || "Tapal address";
    if (jpAddrRow(a)) {
      var nm = n(a.name).split(/\s+/).filter(Boolean), pc = n(a.pin).replace(/^\u3012\s*/, "").replace(/\s+/g, "");
      if (/^\d{7}$/.test(pc)) pc = pc.slice(0, 3) + "-" + pc.slice(3);
      f = { ctry: "JP", t: t, first: nm.length > 1 ? nm.slice(0, -1).join(" ") : "", last: nm.length > 1 ? nm[nm.length - 1] : n(a.name),   // can't split safely → all of it in 姓
        postal_code: pc, prefecture: /[\u90fd\u9053\u5e9c\u770c]$/.test(n(a.state)) ? n(a.state) : "", city: [n(a.city), n(a.district)].filter(Boolean).join(""), ph: n(a.phone), note: n(a.notes) };
      var pe = jpPeel(a.line), sp = jpSplitLine(pe.rest);   // v128: a line that starts with 都道府県 / 市区町村 fills those fields when Tapal's own are empty
      if (pe.pref && !f.prefecture) f.prefecture = pe.pref;
      if (pe.city && (!f.city || /^[\x00-\x7f]+$/.test(f.city) || f.city === pe.city)) f.city = pe.city;   // a romaji city ("Saitama") gives way to the Japanese one
      f.street = sp.street; f.building = sp.building;
    } else {
      f = { ctry: "IN", t: t, name: n(a.name), house: n(a.line), city: n(a.city), district: n(a.district), state: n(a.state), pin: n(a.pin), ph: n(a.phone), note: n(a.notes) };
    }
    Object.keys(f).forEach(function (k) { if (f[k] === "") delete f[k]; });
    return f;
  }
  /* v127: a Japanese one-line address → 番地 and 建物名. Comma parts: the one with 丁目/番/1-1-22 is the street,
     the rest is the building. One part: the street runs up to the last word that looks like a street number. */
  /* v128: "埼玉県さいたま市南区文蔵2丁目11番15号 …" → prefecture 埼玉県, city さいたま市南区, rest 文蔵2丁目11番15号 … */
  function jpPeel(line) {
    var L = vNorm(null, line || "").trim(), out = { pref: "", city: "", rest: L };
    var m = /^(\u6771\u4eac\u90fd|\u5317\u6d77\u9053|\u4eac\u90fd\u5e9c|\u5927\u962a\u5e9c|[^\s\d,\u3001]{2,3}\u770c)/.exec(L);
    if (m) { out.pref = m[1]; L = L.slice(m[1].length); }
    var c = /^([^\s\d,\u3001]+?[\u5e02\u90e1](?:[^\s\d,\u3001]+?\u533a)?|[^\s\d,\u3001]+?\u533a)/.exec(L);   // ○○市 / ○○市○○区 / ○○郡 / 東京の○○区
    if (c && (m || /\u5e02/.test(c[1]))) { out.city = c[1]; L = L.slice(c[1].length); }
    out.rest = L.trim();
    return out;
  }
  function jpSplitLine(line) {
    var L = vNorm(null, line || "").trim(), ST = /(丁目|番地|\d番|\d+-\d+)/;
    if (!L) return { street: "", building: "" };
    var parts = L.split(/\s*[,、，]\s*/).filter(Boolean);
    if (parts.length > 1) {
      var st = parts.filter(function (x) { return ST.test(x); }), bd = parts.filter(function (x) { return !ST.test(x); });
      if (st.length) return { street: st.join(" "), building: bd.join(" ") };
    }
    var w = L.split(/\s+/), last = -1;
    w.forEach(function (x, i) { if (ST.test(x)) last = i; });
    if (last < 0) return /(\u53f7\u5ba4|\u5ba4$|\d+\u53f7$)/.test(L) ? { street: "", building: L } : { street: L, building: "" };   // only a building + room
    return { street: w.slice(0, last + 1).join(" "), building: w.slice(last + 1).join(" ") };
  }

export const mappedKeys=Object.freeze({
  JP:Object.freeze(["t","first","last","postal_code","prefecture","city","street","building","ph"]),
  IN:Object.freeze(["t","name","house","city","district","state","pin","ph"])
});
export function sourceRef(src){
  if(!object(src)||src.app!=="tapal")return null;
  let id=idText(src.id),kind=kinds.includes(src.kind)?src.kind:null;
  for(const prefix of kinds){
    if(id.startsWith(prefix+":")){
      if(kind!==null&&kind!==prefix)return null;
      kind=prefix;id=id.slice(prefix.length+1);break;
    }
  }
  return validId(id)?{kind,id}:null;
}
export const sameSource=(a,b)=>!!a&&!!b&&a.id===b.id&&(a.kind===null||b.kind===null||a.kind===b.kind);
export function sourceFromRow(row,country){
  if(!object(row)||!kinds.includes(row.source))throw Error("Unrecognized Tapal source");
  const kind=row.source,id=idText(row.source_id);
  if(!validId(id)||row.key!==kind+":"+id)throw Error("Unverified Tapal source identity");
  const explicit=n(row.country).toUpperCase();
  if(!country&&explicit&&!["JP","JAPAN","日本","IN","INDIA","BHARAT"].includes(explicit))
    throw Error("Unsupported Tapal country");
  if(country!==undefined&&!["JP","IN"].includes(country))throw Error("Unsupported address country");
  const mapped=tapalToVault(country?{...row,country}:row),base={ctry:mapped.ctry};
  for(const k of mappedKeys[mapped.ctry])if(typeof mapped[k]==="string"&&mapped[k]!=="")base[k]=mapped[k];
  const at=row.updated_at?Date.parse(row.updated_at):0;
  if(!clock(at))throw Error("Unverified Tapal source time");
  return {kind,id,at,base};
}
export async function readTapalRows(client,{owner,token,current}){
  if(!client||typeof client.from!=="function"||typeof owner!=="string"||!owner||typeof token!=="string"||!token||!current())
    throw Error("Verified Tapal account required");
  // Existing R057 invoker view only. Pin the authenticated owner's token
  // and filter the owner explicitly; never read Tapal's own tables.
  const result=await client.from("akatsuki_addresses").select(TAPAL_COLUMNS).eq("user_id",owner)
    .order("key",{ascending:true}).range(0,999).setHeader("Authorization","Bearer "+token);
  if(!current()||!result||result.error||!Array.isArray(result.data)||result.data.length>=1000)
    throw Error("Tapal address list unavailable or incomplete");
  const seen=new Set(),rows=[];
  for(const row of result.data){
    if(!object(row)||row.user_id!==owner)throw Error("Tapal account mismatch");
    if(row.retired===true||row.archived===true||row.retired_at)continue;
    if(row.retired!==false)throw Error("Unverified Tapal retirement status");
    const source=sourceFromRow(row),key=source.kind+":"+source.id;
    if(seen.has(key))throw Error("Duplicate Tapal source identity");
    seen.add(key);rows.push({row,source});
  }
  return rows;
}
export function findTapalMatches(source,live,trash=[]){
  const matches=[];let ambiguous=false;
  for(const [records,trashed] of [[live,false],[trash,true]]){
    for(const record of records){
      if(!object(record)||record.src?.app!=="tapal")continue;
      const ref=sourceRef(record.src);
      if(!ref){ambiguous=true;continue;}
      if(sameSource(ref,source))matches.push({record,trashed,ref});
    }
  }
  return {matches,ambiguous};
}
// Missing/empty source fields do not erase a saved value. Only a field
// still equal to the old source baseline is eligible for an update.
export function mergeTapal(record,source){
  if(!object(record)||record.cat!=="addr"||!object(record.f)||!object(record.src)||
     record.src.app!=="tapal"||record.src.kind!==source.kind||record.src.id!==source.id||
     record.f.ctry!==source.base.ctry||!own(mappedKeys,record.f.ctry))return null;
  let old;try{old=JSON.parse(record.src.base);}catch{return null;}
  if(!object(old)||old.ctry!==record.f.ctry||!clock(source.at)||
     (record.src.at!==undefined&&(!clock(record.src.at)||record.src.at>source.at)))return null;
  const fields={...record.f};let changed=false,conflict=false,sourceChanged=false;
  for(const k of mappedKeys[record.f.ctry]){
    const previous=own(old,k)?old[k]:"",incoming=own(source.base,k)?source.base[k]:"";
    if(typeof previous!=="string"||typeof incoming!=="string")return null;
    if(previous===incoming)continue;
    sourceChanged=true;
    const current=own(fields,k)?fields[k]:"";
    if(current===previous&&incoming!==""){fields[k]=incoming;changed=true;}
    else if(current!==incoming)conflict=true;
  }
  return {fields,changed,conflict,sourceChanged};
}
