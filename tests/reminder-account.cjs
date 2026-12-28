// SEC1-C: real shipped Supabase SDK, pinned shared scripts, and actual
// Weekly Focus reminder, Auth callback, board switch and logout code.
// Native board/transport/Auth data are synthetic; never contact a real project.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const source=read('js/weekly-focus-app.js'),manifest=JSON.parse(read('.github/fixtures/sec1/manifest.json'));
const between=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return source.slice(i,j);};
const code=[
  between('  var taskReminderPanel = null;','  function detailHtml(id)'),
  between('  async function freshAuth(force)','  function syncNow()'),
  between('  function startBroadcast()','  function queue(qkey, op)'),
  between('  function resetBoardState()','  function createBoard()'),
  between('  async function signOutBoard()','  function fillCloud()')
].join('\n');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const boardA='board/a',boardB='board/b',key='study:MEDICINE/Neurology',sid='same-leaf';
const URL_BASE='https://wf-fixture.supabase.co';
const token=(owner,rev)=>['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',Buffer.from(JSON.stringify({sub:owner,role:'authenticated',exp:4102444800,rev})).toString('base64url'),'fixture-signature'].join('.');
const session=(owner,rev=1)=>owner?{user:{id:owner,email:owner+'@example.test'},access_token:token(owner,rev),expires_at:4102444800}:null;
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(predicate,label){for(let i=0;i<400;i++){const x=predicate();if(x)return x;await sleep(10);}assert.fail('Timed out: '+label);}
const panel=w=>w.document.querySelector('[data-akatsuki-broadcast-panel]')?.shadowRoot;
const alarm=w=>w.document.querySelector('[data-akatsuki-broadcast]')?.shadowRoot;
const button=(r,label)=>[...(r?.querySelectorAll('button')||[])].find(b=>b.textContent===label);
const due=(owner,id,title)=>({user_id:owner,id,title,category:'general',state:'scheduled',show_at:new Date(Date.now()-5000).toISOString(),due_at:new Date(Date.now()-5000).toISOString()});
const saves=f=>f.calls.filter(c=>c.name==='akatsuki_app_task_save');
const selectedKeys=['queue','held','cache','groups','week-rows','week-drafts','task-confirmed','board-confirmed'];

async function fixture({compact=false}={}){
  const {Window}=await import('happy-dom'),w=new Window({url:'https://wf-fixture.test/Weekly_focus/'});
  const calls=[],natives=[],clients=[],holds=[],errors=[],toasts=[],statuses=[],nativeCalls=[],alarms={[A]:[],[B]:[]};
  const holdsByName=new Map(),reminders={[A]:[],[B]:[]};
  let reminderReadFailure=false,foreignStatus=null;
  let online=true,pending=0,confirmed=true,logout=null,refresh=null,signouts=0;
  Object.assign(w,{Request,Response,Headers,AbortController,TextEncoder,TextDecoder,WebSocket});
  Object.defineProperty(w.navigator,'onLine',{configurable:true,get:()=>online});
  w.console={...console,warn:(...a)=>errors.push(a.map(String).join(' '))};
  w.fetch=async(input,init)=>{
    const req=new Request(input,init),url=new URL(req.url),name=url.pathname.split('/').at(-1);
    assert.equal(url.origin,URL_BASE);assert.match(url.pathname,/^\/rest\/v1\//);
    const auth=req.headers.get('authorization');assert(auth?.startsWith('Bearer '));
    const claims=JSON.parse(Buffer.from(auth.slice(7).split('.')[1],'base64url').toString());
    assert([A,B].includes(claims.sub),'no anonymous or mutable native fallback');
    assert.equal(req.cache,'no-store');assert.equal(req.headers.get('x-akatsuki-app'),'wf');
    const call={owner:claims.sub,rev:claims.rev,name,method:req.method,cache:req.cache,query:Object.fromEntries(url.searchParams),args:req.method==='POST'?await req.json():null};
    calls.push(call);
    let data;
    if(name==='akatsuki_broadcast_feed')data=alarms[call.owner];
    else if(name==='akatsuki_broadcast_shown')data=null;
    else if(name==='akatsuki_broadcast_done'){alarms[call.owner]=alarms[call.owner].filter(r=>r.id!==call.args.p_id);data=null;}
    else if(name==='akatsuki_app_task_save')data='fixture-occurrence';
    else if(name==='akatsuki_task_status'){
      const filter=url.searchParams.get('source_task_id')||'';
      if(filter.startsWith('in.(')){
        assert.equal(url.searchParams.get('user_id'),'eq.'+call.owner);
        assert.equal(url.searchParams.get('source_app'),'eq.wf');
        assert.equal(url.searchParams.get('select'),'user_id,source_app,source_task_id,status,next_show_at');
        if(reminderReadFailure)return new Response(JSON.stringify({message:'fixture status unavailable'}),{status:403,headers:{'content-type':'application/json'}});
        const ids=JSON.parse('['+filter.slice(4,-1)+']');
        data=foreignStatus?[foreignStatus]:reminders[call.owner].filter(r=>ids.includes(r.source_task_id));
      }else data=reminders[call.owner].filter(r=>filter==='eq.'+r.source_task_id);
    }
    else if(['akatsuki_broadcasts','akatsuki_task_conditions','akatsuki_places','akatsuki_areas'].includes(name))data=[];
    else throw Error('Unexpected route '+name);
    const result=new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
    if(holdsByName.has(name)){const h=holdsByName.get(name);holdsByName.delete(name);h.call=call;await h.release.promise;}
    return result;
  };
  w.eval(read('js/vendor/supabase-2.119.0.js'));
  const sdk=w.supabase.createClient.bind(w.supabase);
  w.supabase={...w.supabase,createClient(url,key,options){
    if(options.accessToken){
      const client=sdk(url,key,options);clients.push({client,options});return client;
    }
    const native={listener:null,unsubscribed:false,auth:{
      onAuthStateChange(cb){native.listener=cb;return {data:{subscription:{unsubscribe(){native.unsubscribed=true;}}}};},
      refreshSession:async()=>refresh?refresh.promise:{data:{session:null},error:null},
      signOut:async()=>{signouts++;return logout?logout.promise:{error:null};}
    }};
    natives.push(native);return native;
  }};
  for(const file of manifest.files){
    const bytes=fs.readFileSync(path.join(root,'.github/fixtures/sec1',file.path));
    assert.equal(bytes.length,file.bytes);
    assert.equal(crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),file.gitBlobSha);
    if(!(compact&&file.source==='js/akatsuki-broadcast-panel.js'))w.eval(bytes.toString('utf8'));
  }
  if(compact){
    const bytes=fs.readFileSync(path.join(root,'.github/fixtures/a1-reminder-ux/akatsuki-broadcast-panel.js'));
    assert.equal(crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'a61481abc42eb2db67a2b49c6d9d8e297f18994f');
    w.eval(bytes.toString('utf8'));
  }
  w.fixtureNative={
    toasts,statuses,nativeCalls,pendingCount:()=>pending,confirm:()=>confirmed,
    keys:selectedKeys,cloud:{url:URL_BASE,key:'synthetic-key',board:boardA}
  };
  const fixtureCode=String.raw`(function(){
    "use strict";
    var d=window.fixtureNative,cloud={...d.cloud},sb=null,session=null,authSub=null,boardScope=0,FA_T=0;
    var flushing=false,boardWriteFlight=null,invFlight=null,synced0=false,offlineOpened=false,localLoaded=false,ENTER=false;
    var weekSelection=null,weekDraftSelections=new Map(),weekOwnedDrafts=new Map(),weekRecent=new Map(),weekSaving=false,weekLegacyBlocked=false;
    var state={apps:[],study:[],office:[]},itemIndex={},treeOpen=new Map(),TASK_LOCKS={},entries={},targetOrder=[],meta={},detailOpen={},outbox={};
    var invTs="",invPulled=false,firstPull=true,boardU=0,lastCloudSig="",boardPulled=false,boardDirty=false,REC_SIG={},recMigrating=false,TRASH={},HELD={},CONF={},STALE=false,SEEN={};
    function signedIn(){return !!(session&&session.user)}
    function cloudConfigured(){return !!(cloud&&cloud.url&&cloud.key&&cloud.board)}
    function syncReady(){return !!(sb&&cloudConfigured()&&signedIn())}
    function activeSubs(rows){return rows.filter(x=>!x.del&&!x.lat)}
    function subs(k){return entries[k]?.subtasks||[]}
    function toast(m){d.toasts.push(m)}
    function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
    function cloudSetStatus(m,err){d.statuses.push({m,err})}
    function pendingCount(){return d.pendingCount()}
    function confirm(m){d.nativeCalls.push("confirm");return d.confirm()}
    function obKey(){return d.keys[0]}function heldKey(){return d.keys[1]}function cacheKey(){return d.keys[2]}
    function fgScopeKey(){return d.keys[3]}function weekRowsKey(){return d.keys[4]}function weekDraftSelectionKey(){return d.keys[5]}
    function taskConfirmedKey(){return d.keys[6]}function boardConfirmedKey(){return d.keys[7]}
    function fgReset(){}function akReset(){d.nativeCalls.push("akReset")}function rebuildIndex(){}
    function renderAll(){}function renderAuthUI(){}function updateCloudStatus(){}function refreshGroupLists(){}function updateBoardUI(){}
    function closeBoardMenu(){}function lifecyclePreview(){return false}function storedUid(){return null}function offlineKnown(){return false}
    function offlineLocalOpen(){}function $(id){return null}function cloudSummary(){return ""}
    function initialSync(){synced0=true;d.nativeCalls.push("initialSync");return Promise.resolve()}
    function akStart(){d.nativeCalls.push("akStart")}function flushOutbox(){d.nativeCalls.push("flushOutbox");return Promise.resolve()}
    ${code}
    return {ensureClient,dropClient,openSubReminder,startBroadcast,signOutBoard,switchBoard,freshAuth,reminderButton,refreshReminderStatuses,resetReminderStatuses,
      currentReminderAccount,stopReminderAccount,reminderAccountCurrent,reminderEditorCurrent,
      get account(){return reminderAccount},get editor(){return reminderEditor},get session(){return session},
      get boardScope(){return boardScope},get board(){return cloud.board},get native(){return sb},
      setTasks(k,rows){entries[k]={subtasks:rows}},tasks(k){return subs(k)},
      get fence(){return reminderLogoutFence}};
  })()`;
  const api=w.eval(fixtureCode);
  function emit(owner,rev=1,event=owner?'SIGNED_IN':'SIGNED_OUT',native=natives.at(-1)){native.listener(event,session(owner,rev));}
  function hold(name){assert(!holdsByName.has(name));const h={call:null,release:deferred()};holds.push(h);holdsByName.set(name,h);return h;}
  const putTasks=(name)=>api.setTasks(key,[{id:sid,t:name,done:false},{id:'deleted',t:'Deleted',del:true},{id:'parked',t:'Parked',lat:true}]);
  const storeWork=()=>{for(const k of selectedKeys)w.localStorage.setItem(k,'retained');};
  return {w,api,calls,natives,clients,alarms,toasts,statuses,nativeCalls,errors,emit,hold,putTasks,storeWork,
    reminders,setReminderReadFailure:v=>{reminderReadFailure=v},setForeignStatus:v=>{foreignStatus=v},
    setOnline:v=>{online=v;},setPending:v=>{pending=v;},confirm:v=>{confirmed=v;},setLogout:v=>{logout=v;},setRefresh:v=>{refresh=v;},
    get signouts(){return signouts;},
    async close(){api.stopReminderAccount();api.dropClient();for(const h of holds)h.release.resolve();await w.happyDOM.abort();}};
}
async function ignoredQuery(q){try{const result=await q;assert(result.error,'retired request must not succeed');}catch(e){assert(e);}}

test('SEC1-C starts only after current Auth; same-owner refresh preserves alarm/editor and exact shared task address',async()=>{
  const f=await fixture(),{w,api,calls,clients}=f;
  try{
    api.startBroadcast();assert.equal(clients.length,0);
    api.ensureClient();api.startBroadcast();assert.equal(clients.length,0);
    f.emit(A);f.putTasks('Original checklist');
    await until(()=>calls.some(c=>c.name==='akatsuki_broadcast_feed'),'owner A feed');
    const owner=api.account,handle=owner.feed;assert.equal(clients.length,1);
    await api.openSubReminder(key,sid);
    const p=panel(w),save=await until(()=>button(p,'Add task'),'source editor');
    const title=p.querySelector('input[placeholder="What needs doing"]');
    assert.equal(title.value,'Original checklist');assert.equal(p.querySelector('select[aria-label="Repeat"]').value,'0');
    title.value='Unsaved same-account draft';
    f.emit(A,2,'TOKEN_REFRESHED');
    assert.equal(api.account,owner);assert.equal(api.account.feed,handle);assert.equal(panel(w),p);assert.equal(clients.length,2);
    assert.equal(title.value,'Unsaved same-account draft');
    save.click();const request=await until(()=>saves(f)[0],'save under refreshed token');
    assert.equal(request.owner,A);assert.equal(request.rev,2);assert.equal(request.args.p_source_app,'wf');
    assert.equal(request.args.p_source_task_id,JSON.stringify([boardA,key,sid]));assert.equal(request.args.p_title,'Unsaved same-account draft');assert.equal(request.args.p_repeat_days,0);
    assert.equal(api.tasks(key)[0].done,false);
    assert(clients.every(x=>x.options.auth.persistSession===false&&x.options.auth.autoRefreshToken===false));
    assert.equal(calls.filter(c=>c.name==='akatsuki_broadcast_feed').length,1);
    await api.openSubReminder(key,'deleted');assert.match(f.toasts.at(-1),/no longer available/);
    await api.openSubReminder(key,'parked');assert.match(f.toasts.at(-1),/no longer available/);
  }finally{await f.close();}
});
test('SEC1-C old feed and editor acknowledgement cannot cross A→B→A; stale lazy SDK requests are denied before dispatch',async()=>{
  const f=await fixture(),{w,api,calls,clients}=f;
  try{
    f.alarms[A]=[due(A,'a-alarm','Owner A private')];f.alarms[B]=[due(B,'b-alarm','Owner B private')];
    api.ensureClient();const first=f.hold('akatsuki_broadcast_feed');f.emit(A);f.putTasks('Private A task');
    await until(()=>first.call,'held owner A feed');const old=api.account;
    await api.openSubReminder(key,sid);const p=panel(w),save=await until(()=>button(p,'Add task'),'A editor');
    const ack=f.hold('akatsuki_app_task_save');save.click();await until(()=>ack.call,'held A save acknowledgement');
    assert.equal(ack.call.owner,A);
    const oldEditorClient=clients.at(-1).client,oldFeedClient=old.client;
    const lazy=oldEditorClient.rpc('akatsuki_app_task_save',{p_title:'stale intent'});
    f.emit(B);f.putTasks('Private B task');
    assert(!api.reminderAccountCurrent(old));assert.equal(panel(w),undefined);
    await until(()=>alarm(w)?.textContent.includes('Owner B private'),'B feed');
    first.release.resolve();ack.release.resolve();await sleep(40);
    assert(!alarm(w).textContent.includes('Owner A private'));assert.equal(panel(w),undefined);
    const n=calls.length;save.click();await ignoredQuery(lazy);
    await ignoredQuery(oldFeedClient.rpc('akatsuki_broadcast_done',{p_id:'a-alarm',p_app:'wf'}));
    assert.equal(calls.length,n);assert.equal(saves(f).length,1);
    const b=api.account;f.emit(A,3);f.putTasks('Returned A task');
    await until(()=>alarm(w)?.textContent.includes('Owner A private'),'new A epoch');
    assert.notEqual(api.account,old);assert(!api.reminderAccountCurrent(old));assert(!api.reminderAccountCurrent(b));
    const staleDone=button(alarm(w),'Done');f.emit(null);
    assert.equal(alarm(w),undefined);assert.equal(panel(w),undefined);assert.equal(api.account,null);
    const count=calls.length;staleDone.click();await sleep(30);assert.equal(calls.length,count);
    assert.equal(f.alarms[A][0].id,'a-alarm');
  }finally{await f.close();}
});
test('SEC1-C actual board switch retires the editor and its transport, not the same-owner feed',async()=>{
  const f=await fixture(),{w,api,calls,clients}=f;
  try{
    api.ensureClient();f.emit(A);f.putTasks('Board A checklist');
    await until(()=>api.account?.feed,'A feed');const account=api.account,handle=account.feed;
    const status=f.hold('akatsuki_task_status'),opening=api.openSubReminder(key,sid);
    await until(()=>status.call,'held A board status');const oldEditor=api.editor,oldClient=clients.at(-1).client;
    const stale=oldClient.rpc('akatsuki_app_task_save',{p_title:'wrong-board intent'});
    api.switchBoard(boardB);f.putTasks('Board B checklist');
    assert.equal(api.account,account);assert.equal(api.account.feed,handle);assert(!api.reminderEditorCurrent(oldEditor));assert.equal(panel(w),undefined);
    status.release.resolve();await opening;assert.equal(panel(w),undefined);
    const n=calls.length;await ignoredQuery(stale);assert.equal(calls.length,n);
    await api.openSubReminder(key,sid);
    const save=await until(()=>button(panel(w),'Add task'),'B board editor');
    assert.equal(panel(w).querySelector('input[placeholder="What needs doing"]').value,'Board B checklist');
    save.click();const request=await until(()=>saves(f)[0],'board B save');
    assert.equal(request.args.p_source_task_id,JSON.stringify([boardB,key,sid]));assert.equal(request.owner,A);
    assert.equal(api.tasks(key)[0].done,false);
  }finally{await f.close();}
});
test('SEC1-C dropClient invalidates pending refresh and unsubscribed callbacks; a new client can start only its own feed',async()=>{
  const f=await fixture(),{w,api,calls,natives}=f;
  try{
    api.ensureClient();f.emit(A);f.putTasks('A checklist');
    await until(()=>api.account?.feed,'A feed');
    const old=api.account,native=natives[0],d=deferred();f.setRefresh(d);
    const refreshing=api.freshAuth(true);
    await api.openSubReminder(key,sid);await until(()=>button(panel(w),'Add task'),'A editor');
    api.dropClient();assert(native.unsubscribed);assert(!api.reminderAccountCurrent(old));assert.equal(panel(w),undefined);assert.equal(alarm(w),undefined);
    api.ensureClient();assert.equal(natives.length,2);f.emit(B);f.putTasks('B checklist');
    await until(()=>calls.some(c=>c.owner===B&&c.name==='akatsuki_broadcast_feed'),'B feed');
    d.resolve({data:{session:session(A,9)},error:null});await refreshing;
    f.emit(A,10,'TOKEN_REFRESHED',native);
    assert.equal(api.session.user.id,B);assert.equal(api.account.owner,B);assert.equal(api.account.native,natives[1]);
    assert.equal(panel(w),undefined);
  }finally{await f.close();}
});
test('SEC1-C explicit sign-out preserves confirmation and failed work, closes reminders before request, late result cannot reset new account',async()=>{
  const f=await fixture(),{w,api}=f;
  try{
    api.ensureClient();f.emit(A);f.putTasks('A checklist');f.storeWork();
    await until(()=>api.account?.feed,'A feed');const a=api.account;
    await api.openSubReminder(key,sid);await until(()=>button(panel(w),'Add task'),'A editor');
    f.setPending(1);f.confirm(false);await api.signOutBoard();
    assert.equal(f.signouts,0);assert.equal(api.account,a);assert(panel(w));
    f.confirm(true);const failure=deferred();f.setLogout(failure);
    const first=api.signOutBoard();await until(()=>f.signouts===1,'first sign-out');
    assert.equal(api.account,null);assert.equal(panel(w),undefined);
    f.emit(A,2,'TOKEN_REFRESHED');assert.equal(api.account,null);
    failure.resolve({error:{message:'fixture failure'}});await first;
    assert.match(f.statuses.at(-1).m,/could not be confirmed/);
    assert(selectedKeys.every(k=>w.localStorage.getItem(k)==='retained'));assert.equal(api.account,null);
    const success=deferred();f.setLogout(success);
    const second=api.signOutBoard();await until(()=>f.signouts===2,'retry sign-out');
    f.emit(null);f.emit(B);f.putTasks('B current checklist');
    await until(()=>api.account?.owner===B&&api.account.feed,'B feed after new login');
    success.resolve({error:null});await second;
    assert.equal(api.session.user.id,B);assert.equal(api.account.owner,B);assert.equal(api.tasks(key)[0].t,'B current checklist');
    assert(selectedKeys.every(k=>w.localStorage.getItem(k)==='retained'),'late logout did not delete local keys');
  }finally{await f.close();}
});
test('SEC1-C successful explicit logout retains native selected-key cleanup; offline reminder actions cannot silently queue',async()=>{
  const f=await fixture(),{w,api,calls}=f;
  try{
    api.ensureClient();f.emit(A);f.putTasks('A checklist');f.storeWork();
    await until(()=>api.account?.feed,'A feed');await api.openSubReminder(key,sid);
    const save=await until(()=>button(panel(w),'Add task'),'online editor');
    f.setOnline(false);const n=calls.length;save.click();
    await until(()=>panel(w)?.textContent.includes('live connection'),'offline error');
    assert.equal(calls.length,n);assert.equal(saves(f).length,0);
    assert.equal(panel(w).querySelector('input[placeholder="What needs doing"]').value,'A checklist');
    f.setOnline(true);const success=deferred();f.setLogout(success);
    const closing=api.signOutBoard();await until(()=>f.signouts===1,'sign-out');
    f.emit(null);success.resolve({error:null});await closing;
    assert.equal(api.session,null);assert.equal(api.account,null);assert.equal(panel(w),undefined);
    assert(selectedKeys.every(k=>w.localStorage.getItem(k)===null));
    assert.match(f.statuses.at(-1).m,/Signed out/);
  }finally{await f.close();}
});
test('SEC1-C signed-out and native-only startup wiring; release and shared identities preserved',()=>{
  assert(!source.includes('window.__wfBroadcast'));
  assert.match(source,/if\(authClient!==sb\)return;/);
  assert.match(source,/scheduleBroadcast\(\); \/\/ defer all optional reminder transport/);
  assert.match(source,/boardScope\+\+;closeReminderEditor\(\)/);
  assert.match(source,/sourceTaskId:JSON\.stringify\(\[board,key,sid\]\)/);
  const build=read('js/weekly-focus-app.js').match(/APP_BUILD = "v(\d+)"/)[1];
  assert(Number(build)>=195);
  assert(read('index.html').includes('js/weekly-focus-app.js?v='+build));
  assert(read('sw.js').includes('weekly-focus-v'+build));
  console.log('PASS SEC1-C Weekly Focus actual SDK and shared scripts: account, board, client and logout retirement; no native task mutation or cache fallback');
});

test('A1 compact editor and checklist status use confirmed exact addresses, preserve checkbox and handle unavailable/cross-scope results',async()=>{
  const f=await fixture({compact:true}),{w,api,calls}=f;
  const address=(board,item=key,leaf=sid)=>JSON.stringify([board,item,leaf]);
  const row=(owner,id,status,next)=>({user_id:owner,source_app:'wf',source_task_id:id,status,next_show_at:next});
  const render=(item=key,leaf=sid)=>{
    let host=w.document.getElementById('statusFixture');
    if(!host){host=w.document.createElement('div');host.id='statusFixture';w.document.body.appendChild(host);}
    host.innerHTML=api.reminderButton(item,leaf);return host.firstElementChild;
  };
  try{
    api.ensureClient();f.emit(A);f.putTasks('Original checklist');await until(()=>api.account?.feed,'A feed');
    let control=render();await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder');
    await api.openSubReminder(key,sid);const p=panel(w),save=await until(()=>button(p,'Save reminder'),'compact form');
    assert(p.textContent.includes('Set reminder'));assert(p.textContent.includes('Weekly Focus · Not scheduled'));assert(!p.textContent.includes('purchase or expense'));
    button(p,'In 10 min').click();
    const ack=f.hold('akatsuki_app_task_save');save.click();const request=await until(()=>ack.call,'pending save');
    assert.equal(request.args.p_source_task_id,address(boardA));assert.equal(request.args.p_repeat_days,0);assert.equal(save.textContent,'Saving…');
    f.reminders[A]=[row(A,address(boardA),'scheduled',request.args.p_due_at)];
    ack.release.resolve();await until(()=>p.textContent.includes('Reminder saved'),'saved confirmation');await until(()=>control.textContent.startsWith('Scheduled ·'),'confirmed checklist status');
    assert(f.toasts.includes('Reminder saved'));assert.equal(api.tasks(key)[0].done,false);assert.equal(saves(f).length,1);
    button(p,'Close').click();
    f.reminders[A]=[row(A,address(boardA),'done',null),row(A,address(boardB),'paused',null)];
    await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder done');assert.equal(api.tasks(key)[0].done,false);
    f.setReminderReadFailure(true);await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder · check');
    f.setReminderReadFailure(false);f.setForeignStatus(row(B,address(boardA),'scheduled',request.args.p_due_at));await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder · check');
    f.setForeignStatus(null);await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder done');
    // Exercise quotes, backslashes and commas in the full identity filter.
    const unusual='app:a,"b"\\c';api.setTasks(unusual,[{id:sid,t:'Another item',done:false}]);control=render(unusual);
    f.reminders[A].push(row(A,address(boardA,unusual),'paused',null));await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Paused');
    control=render();const delayed=f.hold('akatsuki_task_status');const pending=api.refreshReminderStatuses(true);await until(()=>delayed.call,'held old board status');
    assert.equal(delayed.call.query.source_task_id,'in.('+JSON.stringify(address(boardA))+')');
    api.switchBoard(boardB);f.putTasks('Board B checklist');control=render();await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Paused');
    delayed.release.resolve();await pending;assert.equal(control.textContent,'Paused');
    f.setOnline(false);api.resetReminderStatuses();assert.equal(control.textContent,'Reminder');assert.match(control.title,/live connection/);
    const before=calls.length;await api.refreshReminderStatuses(true);assert.equal(calls.length,before);
    f.setOnline(true);f.emit(B);f.putTasks('Owner B checklist');control=render();await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder');
    f.reminders[B]=[row(B,address(boardB),'pending',null)];await api.refreshReminderStatuses(true);assert.equal(control.textContent,'Reminder due');
    f.emit(null);assert.equal(control.textContent,'Reminder');assert.equal(saves(f).length,1);
  }finally{await f.close();}
});
