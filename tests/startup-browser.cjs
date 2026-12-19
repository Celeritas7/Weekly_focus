/* Real app shell and login, isolated synthetic sessions. No production requests. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {chromium} = require('playwright');
const root=path.resolve(__dirname,'..');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const relative=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\//,'')||'index.html';
  if(relative==='js/config.js'){res.writeHead(200,{'Content-Type':'text/javascript'});return res.end("window.WF_CONFIG={url:'https://fixture.supabase.co',key:'synthetic-key',board:'fixture'};");}
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
  fs.readFile(file,(err,data)=>{res.writeHead(err?404:200,{'Content-Type':types[path.extname(file)]||'text/plain'});res.end(err?'Not found':data);});
});
let browser,origin;
async function fixture(mode,{width=390,missingEngine=false,slowDependency=false}={}){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const allowed=new Set(['wf-detail-ui.js','wf-task-data.js','wf-task-engine.js','weekly-focus-app.js','wf-sphere-draft.js','wf-login.js','wf-app-tree.js']);
  await context.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(slowDependency&&u.pathname.includes('/Akatsuki/'))return; // intentionally unresolved script download
    if(u.origin!==origin)return route.fulfill({status:200,contentType:'text/javascript',body:''});
    if(missingEngine&&u.pathname.endsWith('/wf-task-engine.js'))return route.abort();
    if(u.pathname.endsWith('.js')&&!allowed.has(path.basename(u.pathname)))return route.fulfill({status:200,contentType:'text/javascript',body:''});
    return route.continue();
  });
  await context.addInitScript(mode=>{
    const session={user:{id:'fixture',email:'fixture@example.invalid'},refresh_token:'synthetic-only'};
    localStorage.setItem('wf_pending_fixture','keep draft');
    window.__WF_SEED={apps:[{id:'app:fixture',name:'Mobile fixture',group:'General'}],study:[],office:[],targets:['app:fixture'],
      entries:{'app:fixture':{active:true,goals:['g'],subtasks:[{id:'one',t:'Synthetic task',done:false},{id:'two',t:'Finished task',done:true}],notes:'Preserve notes'}},meta:{goals:[{id:'g',name:'Fixture goal'},{id:'empty',name:'Empty goal'}]}};
    if(mode==='sphere-context') localStorage.setItem('wf_ctx_vocab',JSON.stringify([['@train','Train','train','']]));
    if(mode==='deadlines') {
      const now=new Date(), today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
      window.__WF_SEED.entries['app:fixture'].subtasks=[
        {id:'group',t:'Submit application'}, {id:'old',parentId:'group',t:'Send form',dl:true,when:'2020-01-01'},
        {id:'today',t:'Call office',urg:true,when:today}, {id:'later',urg:true,when:'2099-01-01'},
        {id:'finished',done:true,dl:true,when:today},{id:'plain',when:today},
        {id:'inactive',archived:true},{id:'hidden',parentId:'inactive',dl:true,when:today}
      ];
    }
    if(mode==='tree') window.__WF_SEED.entries['app:fixture'].subtasks=[
      {id:'p',t:'Plan route'}, {id:'inner',parentId:'p',t:'Compare trains'},
      {id:'a',parentId:'inner',t:'Check fare',done:true},{id:'b',parentId:'inner',t:'Check schedule'},
      {id:'old',parentId:'p',t:'Archived option',archived:true}
    ];
    if(mode==='diagram'){
      window.__WF_SEED.entries['app:fixture'].subtasks=[
        {id:'p',t:'Batch 1 — Route planning',kind:'phase'},{id:'inner',parentId:'p',t:'Compare trains',kind:'batch'},
        {id:'a',parentId:'inner',t:'Check fare',done:true},{id:'b',parentId:'inner',t:'Check schedule'},
        {id:'review',parentId:'p',t:'Review 1',kind:'checkpoint'},
        {id:'old',parentId:'p',t:'Archived option',archived:true}
      ];
    }
    if(mode==='kanban'||mode==='kanbanpreview'){
      // One realistic project: two phases, nested subtasks, repeated names
      // under different parents, mixed open, parked and completed work.
      window.__WF_SEED.entries['app:fixture'].subtasks=[
        {id:'ph1',t:'Phase 1 — Prep',kind:'phase'},{id:'v1',parentId:'ph1',t:'Book venue'},
        {id:'v1a',parentId:'v1',t:'Call',done:true},{id:'v1b',parentId:'v1',t:'Confirm',when:'2099-01-02',urg:true},
        {id:'ph2',t:'Phase 2 — Run',kind:'phase'},{id:'v2',parentId:'ph2',t:'Book venue'},
        {id:'v2a',parentId:'v2',t:'Call'},{id:'v2b',parentId:'v2',t:'Pay',lat:true},
        {id:'cp',parentId:'ph2',t:'Review',kind:'checkpoint'},{id:'old',parentId:'ph2',t:'Archived option',archived:true}
      ];
    }
    if(mode==='kanbanpreview'){
      // Test stand-in for the revision-aware sync view: it applies the same
      // validated completion command and hands the result back to the app.
      window.__completes=[];
      window.__WF_SEED.previewSync={supportsCompletion:()=>true,editEnabled:false,advancedEnabled:false,
        mount(cb){this.cb=cb;},
        complete(k,sid,done){const e=window.__WF_SEED.entries[k],r=window.WFTaskEngine.command(e.subtasks,{type:'done',id:sid,done});
          window.__completes.push(sid);if(r.ok)this.cb(k,Object.assign({},e,{subtasks:r.items}));}};
    }
    if(mode==='kanbanflat') window.__WF_SEED.entries['app:fixture'].subtasks=[
      {id:'one',t:'Write draft'},{id:'two',t:'Send draft',when:'2099-03-01'},{id:'three',t:'Write draft',done:true}
    ];
    if(mode==='apptree'){
      // Sphere → App tree: Hub cards, the plan set in Akatsuki's Hub and the
      // read-only Weekly Focus view. The stand-in client can only select;
      // any write would throw and fail the test through pageerror.
      window.__WF_SEED.apps.push({id:'app:kanban',name:'Kanban fixture',group:'General'});
      window.__WF_SEED.entries['app:kanban']={active:true,subtasks:[{id:'k1',t:'Draw cards'},{id:'k2',t:'Old card',lat:true}]};
      window.__treeReads=[];
      const rows={
        akatsuki_apps:[{user_id:'fixture',id:'mobile',name:'Mobile fixture',role:'app'},{user_id:'fixture',id:'rm',name:'Roadmap',role:'app'},{user_id:'fixture',id:'meteo',name:'Open-Meteo',role:'api'}],
        akatsuki_app_plan:[{user_id:'fixture',app_key:'mobile',name:'Mobile fixture',status:'ongoing',priority:'high',rank:1,wf_item_id:null},
          {user_id:'fixture',app_key:'wf-kanban',name:'Kanban fixture',status:'ongoing',priority:null,rank:2,wf_item_id:'app:kanban'},
          {user_id:'fixture',app_key:'wf-elsewhere',name:'Elsewhere app',status:'paused',priority:null,rank:null,wf_item_id:'app:elsewhere'}],
        akatsuki_wf_app_progress:[{user_id:'fixture',item_id:'app:fixture',name:'Mobile fixture',active:true,wf_priority:'M',five_rank:1,open_tasks:1,done_tasks:1,last_activity:new Date().toISOString()},
          {user_id:'fixture',item_id:'app:kanban',name:'Kanban fixture',active:true,wf_priority:'L',five_rank:null,open_tasks:1,done_tasks:0,last_activity:null},
          {user_id:'fixture',item_id:'app:elsewhere',name:'Elsewhere app',active:true,wf_priority:null,five_rank:null,open_tasks:3,done_tasks:0,last_activity:null}]
      };
      // v214: the Week board's app groups are the tree's categories.
      window.__WF_SEED.fg={groups:[{id:'g-prod',name:'productivity',hue:200,focus:true,ord:0},{id:'g-lang',name:'Language study',hue:30,ord:1},{id:'g-health',name:'Health',hue:140,ord:2}],
        map:{'app:fixture':['g-prod'],'app:kanban':['g-prod'],'app:elsewhere':['g-lang']}};
      window.__WF_SEED.appTree={owner:'fixture',client:{from(table){
        const q={select(cols){q.cols=cols;return q;},eq(k,v){q.eq=[k,v];return q;},
          limit(){window.__treeReads.push([table,q.eq]);return Promise.resolve({data:rows[table]||[],error:null});}};
        return q;}}};
    }
    window.__wfSb={auth:{onAuthStateChange(callback){window.__authEvent=callback},getSession(){
      if(mode==='pending')return new Promise(resolve=>{window.__resolveSession=resolve});
      return Promise.resolve({data:{session:mode==='signedout'?null:session}});
    }}};
  },mode);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/',{waitUntil:slowDependency?'commit':'load'});
  return {context,page,errors};
}
async function run(name,fn){await fn();console.log('PASS '+name);}
// No seed hook or fake auth client: exercise the shipped SDK, app, Code tab,
// service worker and user/board cache. Every external request stays isolated.
async function realFixture(cached=false,expired=false){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'allow'});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin===origin)return route.continue();
    if(u.pathname.includes('/Akatsuki/'))return; // keep optional downloads pending
    if(expired&&u.hostname==='fixture.supabase.co'&&u.pathname.startsWith('/auth/'))return;
    if(u.hostname==='fixture.supabase.co')return route.fulfill({status:503,contentType:'application/json',body:'{"message":"Synthetic offline backend"}'});
    return route.abort();
  });
  if(cached)await context.addInitScript(expired=>{
    if(localStorage.getItem('fixture_initialized'))return;
    const uid='00000000-0000-4000-8000-000000000001',exp=Math.floor(Date.now()/1000)+(expired?-600:3600);
    const jwt=[btoa(JSON.stringify({alg:'HS256',typ:'JWT'})),btoa(JSON.stringify({sub:uid,exp,role:'authenticated'})),'synthetic'].join('.');
    localStorage.setItem('wf2_sb_auth',JSON.stringify({access_token:jwt,refresh_token:'synthetic',token_type:'bearer',expires_at:exp,expires_in:3600,user:{id:uid,email:'fixture@example.invalid'}}));
    const apps=Array.from({length:65},(_,i)=>({id:'app:cached-'+i,name:'Saved app '+i,group:'General Purpose'})),entries={};
    apps.forEach((a,i)=>{entries[a.id]={active:true,notes:'Saved note '+i,subtasks:Array.from({length:5},(_,j)=>({id:'task-'+j,t:'Existing task '+j,done:j===0}))};});
    localStorage.setItem('wf_cache:'+uid+':fixture',JSON.stringify({v:1,at:Date.now(),inv:{apps,study:[],office:[]},entries,meta:{},t:apps.slice(0,5).map(a=>a.id)}));
    localStorage.setItem('wf_outbox:'+uid+':fixture',JSON.stringify({'entry:app:cached-0':{row:{item_key:'app:cached-0',payload:{...entries['app:cached-0'],notes:'Unsent note'}}}}));
    localStorage.setItem('fixture_initialized','1');
  },expired);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
  return {context,page,errors};
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{});
  fs.mkdirSync('test-results',{recursive:true});
  await run('mobile stalled session keeps visible recovery and later recovers',async()=>{
    const {context,page,errors}=await fixture('pending',{width:360});
    await page.locator('#wfStartup').waitFor({state:'visible'});
    await page.getByText('Opening is taking longer than expected.',{exact:false}).waitFor({timeout:15000});
    assert(await page.getByRole('button',{name:'Update app files',exact:true}).isVisible());
    assert.equal(await page.locator('.topbar').isVisible(),false);
    await page.screenshot({path:'test-results/startup-stalled-mobile.png'});
    await page.evaluate(()=>window.__resolveSession({data:{session:{user:{id:'fixture'},refresh_token:'synthetic-only'}}}));
    await page.locator('#wfStartup').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>localStorage.getItem('wf_pending_fixture')),'keep draft');
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('valid session opens the real Sphere screen on mobile',async()=>{
    const {context,page,errors}=await fixture('signedin');
    await page.locator('#wfStartup').waitFor({state:'hidden'});
    assert(await page.locator('#scrSphere').isVisible());
    await page.locator('.sd-slot[data-sdk="app:fixture"]').waitFor({state:'visible'});
    assert.equal(await page.locator('body').evaluate(el=>el.classList.contains('wf-locked')),false);
    await page.screenshot({path:'test-results/startup-signedin-mobile.png'});
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('Sphere goal and bubble show checklist progress on desktop and phone layouts',async()=>{
    for (const width of [360, 1152]) {
      const {context,page}=await fixture('signedin',{width});
      const card=page.locator('#sdGrid section[data-goal="g"]');
      const summary=card.locator('summary');
      await summary.click();
      assert.match(await summary.innerText(),/1 of 2 complete/);
      assert(await card.getByText('Synthetic task',{exact:true}).isVisible());
      assert.equal(await card.getByText('Finished task',{exact:true}).count(),0);
      assert(await page.locator('#sdGrid section[data-goal="empty"]').getByText('No checklist').isVisible());
      await card.getByRole('button',{name:/Mobile fixture.*Show details/i}).click();
      const panel=page.locator('#sdInfoCard');
      await panel.locator('.sd-progress summary').click();
      assert(await panel.getByText('Synthetic task',{exact:true}).isVisible());
      await context.close();
    }
  });
  await run('urgent panel filters nested deadlines and opens task settings',async()=>{
    const {context,page}=await fixture('deadlines',{width:360});
    const panel=page.locator('#urgentDeadlines');
    await panel.locator('summary').click();
    assert.equal(await panel.locator('#urgentCount').innerText(),'2');
    assert.match(await panel.locator('li').first().innerText(),/Send form/);
    assert.match(await panel.locator('li').first().innerText(),/Submit application/);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await panel.locator('#urgentCount').evaluate(el=>getComputedStyle(el).animationName),'none');
    await panel.getByRole('button',{name:'Task settings'}).first().click();
    assert.equal(await page.locator('#tkName').innerText(),'Send form');
    await context.close();
  });
  await run('Sphere task context picker accepts clicks above the full card',async()=>{
    for(const width of [360,1152]){
      const {context,page}=await fixture('sphere-context',{width});
      await page.locator('#sdGrid section[data-goal="g"] .sd-bub').click();
      await page.getByRole('button',{name:'Open the full card to edit'}).click();
      const picker=page.locator('#bsBody [data-sid="one"] [data-act="ctxedit"]').first();
      await picker.click();
      const train=page.locator('#tkCtx [data-tkctx="@train"]');
      await train.click();
      await page.locator('#tkSave').click();
      await page.locator('#taskModal').waitFor({state:'hidden'});
      await picker.click();
      assert(await train.evaluate(el=>el.classList.contains('on')));
      await page.locator('#tkClose').click();
      assert(await page.locator('#buildSheet').isVisible());
      await context.close();
    }
  });
  await run('task tree expands nested branches at phone and desktop widths',async()=>{
    for(const width of [360,1152]){
      const {context,page}=await fixture('tree',{width});
      await page.locator('#sdGrid section[data-goal="g"] .sd-bub').click();
      await page.getByRole('button',{name:'Open the full card to edit'}).click();
      const tree=page.locator('#bsBody .wf-task-tree');
      await tree.getByText('Task tree',{exact:true}).click();
      const parent=tree.locator('summary').filter({hasText:'Plan route'});
      assert.match(await parent.innerText(),/1\/2/);
      await parent.click();
      await tree.getByText('Compare trains',{exact:true}).click();
      assert(await tree.getByText('Check fare',{exact:true}).isVisible());
      assert(await tree.getByText('Check schedule',{exact:true}).isVisible());
      assert.equal(await tree.getByText('Archived option').count(),0);
      await parent.click();
      assert.equal(await tree.getByText('Check schedule',{exact:true}).isVisible(),false);
      await context.close();
    }
  });
  await run('Arrow-style task diagram shows connected hierarchy, branch progress and zoom at phone and desktop widths',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('diagram',{width});
      const before=await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries));
      await page.locator('#sdGrid section[data-goal="g"] .sd-bub').click();
      await page.getByRole('button',{name:'Open the full card to edit'}).click();
      const launch=page.locator('#bsBody .wf-task-tree').getByRole('button',{name:'Tree diagram',exact:true});
      await launch.click();
      const dialog=page.locator('#taskDiagramDialog'),canvas=page.locator('#taskDiagramCanvas'),view=page.locator('#taskDiagramViewport');
      await dialog.waitFor({state:'visible'});
      assert.equal(await canvas.locator('.wf-diagram-node').count(),6);
      assert.equal(await canvas.locator('.wf-diagram-edges path').count(),5);
      assert.equal(await canvas.locator('.kind-checkpoint').count(),1);
      assert.match(await canvas.locator('.kind-checkpoint').innerText(),/Review 1/);
      assert.match(await page.locator('#taskDiagramSummary').innerText(),/1 of 3 complete/);
      assert.equal(await canvas.getByText('Archived option').count(),0);
      await page.locator('#taskDiagramActual').click();
      assert.equal(await page.locator('#taskDiagramZoom').innerText(),'100%');
      assert(await view.evaluate(el=>el.scrollWidth>el.clientWidth));
      await dialog.getByRole('button',{name:'Zoom in',exact:true}).click();
      assert.equal(await page.locator('#taskDiagramZoom').innerText(),'125%');
      await dialog.getByRole('button',{name:'Zoom out',exact:true}).click();
      assert.equal(await page.locator('#taskDiagramZoom').innerText(),'100%');
      await page.locator('#taskDiagramFit').click();
      assert(await view.evaluate(el=>el.scrollWidth<=el.clientWidth+2&&el.scrollHeight<=el.clientHeight+2));
      await canvas.getByRole('button',{name:'Collapse Batch 1 — Route planning',exact:true}).click();
      assert.equal(await canvas.locator('.wf-diagram-node').count(),2);
      assert.equal(await canvas.locator('.wf-diagram-edges path').count(),1);
      assert.match(await page.locator('#taskDiagramSummary').innerText(),/1 of 3 complete/);
      await canvas.getByRole('button',{name:'Expand Batch 1 — Route planning',exact:true}).click();
      assert.equal(await canvas.locator('.wf-diagram-node').count(),6);
      await page.locator('#taskDiagramCollapse').click();
      assert.equal(await canvas.locator('.wf-diagram-node').count(),2);
      await page.locator('#taskDiagramExpand').click();
      assert.equal(await canvas.locator('.wf-diagram-node').count(),6);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.equal(await canvas.locator('.wf-diagram-node').count(),0);
      assert(await launch.evaluate(el=>el===document.activeElement));
      assert.equal(await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries)),before);
      await page.locator('#bsBody .wf-task-tree').getByText('Task tree',{exact:true}).click();
      assert(await page.locator('#bsBody .wf-task-tree').getByText('Batch 1 — Route planning',{exact:true}).isVisible());
      assert.deepEqual(errors,[]);
      await context.close();
    }
  });
  async function openProjectView(page,view){
    await page.locator('#sdGrid section[data-goal="g"] .sd-bub').click();
    await page.getByRole('button',{name:'Open the full card to edit'}).click();
    const launch=page.locator('#bsBody .wf-task-tree').getByRole('button',{name:view==='kanban'?'Kanban':'Tree diagram',exact:true});
    await launch.click();await page.locator('#taskDiagramDialog').waitFor({state:'visible'});
    return launch;
  }
  const kanbanTitles=(page,col)=>page.locator('[data-kanban-column="'+col+'"] .wf-kcard-title').allInnerTexts();
  await run('Tree and Kanban switch on one project, keep the branch filter and open the existing task details',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('kanban',{width});
      const before=await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries));
      const launch=await openProjectView(page,'kanban');
      const dialog=page.locator('#taskDiagramDialog'),board=page.locator('#taskKanbanBoard');
      assert.equal(await page.getByRole('tab',{name:'Kanban'}).getAttribute('aria-selected'),'true');
      assert.equal(await page.locator('#taskDiagramViewport').isVisible(),false);
      assert.deepEqual(await page.locator('.wf-kcol-head > span:first-child').allInnerTexts(),['Open','Parked','Done']);
      assert.equal(await board.locator('.wf-kcard').count(),9);
      assert.deepEqual(await kanbanTitles(page,'done'),['Call']);
      assert.deepEqual(await kanbanTitles(page,'parked'),['Pay']);
      assert.equal(await board.getByText('Archived option').count(),0);
      const calls=await board.locator('.wf-kcard',{has:page.locator('.wf-kcard-title',{hasText:/^Call$/})}).locator('.wf-kcard-path').allInnerTexts();
      assert.deepEqual(calls.sort(),['Phase 1 — Prep › Book venue','Phase 2 — Run › Book venue']);
      // Nested checklists stay read-only in production: moves are shown but unavailable, with the reason once.
      assert.match(await page.locator('#taskKanbanAvail').innerText(),/Nested or recurring task editing is not enabled yet/);
      assert.equal(await board.locator('[data-kanban-move]:not([disabled])').count(),0);
      assert.match(await board.locator('[data-kanban-card="v1b"]').innerText(),/Urgent/);
      await page.screenshot({path:'test-results/kanban-'+width+'.png'});
      assert.match((await page.locator('#taskViewBranch option').allInnerTexts()).join('|'),/Book venue \(in Phase 1 — Prep\)\|.*Book venue \(in Phase 2 — Run\)/);
      await page.locator('#taskViewBranch').selectOption('v2');
      assert.equal(await page.locator('#taskViewBranch').inputValue(),'v2');
      assert.deepEqual((await board.locator('.wf-kcard-title').allInnerTexts()).sort(),['Book venue','Call','Pay']);
      await page.getByRole('tab',{name:'Tree'}).click();
      assert.equal(await page.locator('#taskViewBranch').inputValue(),'v2');
      assert.equal(await page.locator('#taskKanban').isVisible(),false);
      assert.match(await page.locator('#taskDiagramSummary').innerText(),/“Book venue”: 0 of 2 complete/);
      assert.equal(await page.locator('.wf-diagram-node.is-focus').count(),1);
      assert(await page.getByRole('button',{name:'Expand Phase 1 — Prep',exact:true}).isVisible());
      await page.screenshot({path:'test-results/kanban-tree-'+width+'.png'});
      // Arrow keys move between the two view tabs.
      await page.getByRole('tab',{name:'Tree'}).focus();await page.keyboard.press('ArrowRight');
      assert.equal(await page.getByRole('tab',{name:'Kanban'}).getAttribute('aria-selected'),'true');
      assert.equal(await page.locator('#taskViewBranch').inputValue(),'v2');
      await page.locator('#taskViewBranch').selectOption('');
      assert.equal(await board.locator('.wf-kcard').count(),9);
      // Keyboard: arrows move between cards and columns.
      await board.locator('[data-kanban-open="ph1"]').focus();await page.keyboard.press('ArrowDown');
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-kanban-open')),'v1');
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-kanban-open')),'v2b');
      // Opening a card leads to the existing task details, then back to the same view.
      await board.locator('[data-kanban-open="v1b"]').click();
      await page.locator('#taskModal.open').waitFor();
      assert.equal(await page.locator('#tkName').innerText(),'Confirm');
      assert.equal(await dialog.isVisible(),false);
      await page.locator('#tkClose').click();
      await dialog.waitFor({state:'visible'});
      assert.equal(await page.getByRole('tab',{name:'Kanban'}).getAttribute('aria-selected'),'true');
      assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-kanban-open')),'v1b');
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
      assert(await launch.evaluate(el=>el===document.activeElement));
      assert(await page.locator('#bsBody ul.subs').isVisible());
      assert.equal(await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries)),before);
      assert.deepEqual(errors,[]);await context.close();
    }
  });
  await run('completing a nested task from Kanban updates the matching Tree branch exactly once',async()=>{
    const {context,page,errors}=await fixture('kanbanpreview',{width:1280});
    await openProjectView(page,'tree');
    const node=title=>page.locator('.wf-diagram-node').filter({has:page.locator('.wf-diagram-node-title',{hasText:new RegExp('^'+title+'$')})});
    assert.match(await page.locator('#taskDiagramSummary').innerText(),/1 of 5 complete/);
    assert.deepEqual(await node('Book venue').locator('.wf-diagram-node-bottom span').allInnerTexts(),['1/2','0/2']);
    await page.getByRole('tab',{name:'Kanban'}).click();
    assert.match(await page.locator('#taskKanbanAvail').innerText(),/You can mark tasks done or reopen them here/);
    const confirm=page.locator('[data-kanban-card="v1b"]');
    assert.equal(await confirm.getByRole('button',{name:'Park: Confirm'}).isDisabled(),true);
    await confirm.getByRole('button',{name:'Mark done: Confirm'}).click();
    await page.locator('[data-kanban-column="done"] [data-kanban-card="v1b"]').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.__completes),['v1b']);
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-kanban-open')),'v1b');
    await page.getByRole('tab',{name:'Tree'}).click();
    assert.match(await page.locator('#taskDiagramSummary').innerText(),/2 of 5 complete/);
    assert.deepEqual(await node('Book venue').locator('.wf-diagram-node-bottom span').allInnerTexts(),['2/2 · closure open','0/2']);
    assert.equal(await node('Confirm').getAttribute('class').then(c=>c.includes('is-complete')),true);
    assert.equal(await page.locator('.wf-diagram-node.is-complete').count(),2);
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('flat checklist Kanban moves use the existing done, park and bring-back actions by tap, keyboard and drag',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('kanbanflat',{width});
      await openProjectView(page,'kanban');
      const board=page.locator('#taskKanbanBoard'),entry=()=>page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries['app:fixture'].subtasks));
      assert.match(await page.locator('#taskKanbanAvail').innerText(),/Moves save on this device first/);
      assert.equal(await page.locator('#taskViewBranch').isDisabled(),true);
      await board.locator('[data-kanban-card="one"]').getByRole('button',{name:'Mark done: Write draft'}).click();
      assert.deepEqual(await kanbanTitles(page,'done'),['Write draft','Write draft']);
      await page.getByRole('tab',{name:'Tree'}).click();
      assert.match(await page.locator('#taskDiagramSummary').innerText(),/2 of 3 complete/);
      await page.getByRole('tab',{name:'Kanban'}).click();
      // Keyboard alternative: focus the move button and press Enter.
      await board.locator('[data-kanban-card="one"]').getByRole('button',{name:'Reopen: Write draft'}).focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await kanbanTitles(page,'open'),['Write draft','Send draft']);
      if(width===1280){
        await board.locator('[data-kanban-card="two"]').dragTo(board.locator('[data-kanban-column="parked"]'));
      }else await board.locator('[data-kanban-card="two"]').getByRole('button',{name:'Park: Send draft'}).tap();
      await board.locator('[data-kanban-column="parked"] [data-kanban-card="two"]').waitFor();
      let rows=JSON.parse(await entry());
      assert.equal(rows.find(r=>r.id==='two').lat,true);assert.equal(rows.find(r=>r.id==='two').when,'2099-03-01');
      assert.deepEqual(rows.map(r=>r.id),['one','two','three']);
      await board.locator('[data-kanban-card="two"]').getByRole('button',{name:'Bring back: Send draft'}).click();
      await board.locator('[data-kanban-column="open"] [data-kanban-card="two"]').waitFor();
      rows=JSON.parse(await entry());assert.equal(!!rows.find(r=>r.id==='two').lat,false);
      assert.deepEqual(rows.map(r=>[r.id,!!r.done]),[['one',false],['two',false],['three',true]]);
      assert.deepEqual(errors,[]);await context.close();
    }
  });
  await run('weekly reviews keep historical counts, notes and original task identities',async()=>{
    const {context,page}=await fixture('signedin');
    await page.locator('[data-sphere-view="scrWeek"]').click();
    const save=page.locator('#saveWeekProgress'), history=page.locator('#weekHistoryBody');
    await page.locator('#weekInput').fill('2026-11-16');
    await page.locator('#eowCarry').fill('Continue reading');
    await save.click();
    await history.getByText('Fixture goal · 1 of 2 complete').waitFor();
    assert.match(await history.innerText(), /Fixture goal · 1 of 2 complete/);
    assert.match(await history.innerText(), /Continue reading/);
    await save.click();
    assert.equal(await page.locator('#weekHistoryChoice option').count(),1);
    // A different day within the same civil week is not a second week.
    await page.locator('#weekInput').fill('2026-11-20');
    assert.equal(await page.locator('#eowCarry').inputValue(),'Continue reading');
    await page.locator('#eowNotes').fill('A conflicting review note');
    await save.click();
    await page.locator('#weekHistoryVersion option').nth(1).waitFor({state:'attached'});
    assert.equal(await page.locator('#weekHistoryChoice option').count(),1);
    assert.equal(await page.locator('#weekHistoryVersion option').count(),2);
    assert.match(await history.innerText(), /A conflicting review note/);
    await page.locator('#weekHistoryVersion').selectOption({index:0});
    assert.doesNotMatch(await history.innerText(), /A conflicting review note/);
    await page.locator('#weekInput').fill('2026-11-23');
    assert.equal(await page.locator('#eowCarry').inputValue(),'');
    await page.locator('#fiveGrid [data-sid="one"] [data-act="subtoggle"]').click();
    await page.locator('#eowCarry').fill('Ready to publish');
    await save.click();
    await history.getByText('Fixture goal · 2 of 2 complete').waitFor();
    assert.match(await history.innerText(), /Fixture goal · 2 of 2 complete/);
    const previous=page.locator('#weekHistoryChoice option').filter({hasText:'2026-11-16'});
    await page.locator('#weekHistoryChoice').selectOption(await previous.getAttribute('value'));
    assert.match(await history.innerText(), /Fixture goal · 1 of 2 complete/);
    assert.match(await history.innerText(), /Synthetic task/);
    assert.match(await history.innerText(), /Continue reading/);
    assert.equal(await page.locator('#fiveGrid [data-sid="one"]').count(),1);
    await context.close();
  });
  await run('weekly goal task references deduplicate branches, preserve saved history and carry original identities',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('tree',{width});
      await page.locator('[data-sphere-view="scrWeek"]').click();
      await page.locator('#weekInput').fill('2026-11-16');
      await page.locator('#weekRefGoal').selectOption('g');
      await page.locator('#weekRefProject').selectOption('app:fixture');
      await page.locator('#weekRefTask').selectOption('p');
      await page.locator('#weekRefAdd').click();
      await page.locator('#weekRefTask').selectOption('a');
      await page.locator('#weekRefAdd').click();
      const panel=page.locator('#weekRefPanel'),list=page.locator('#weekRefList');
      assert.match(await list.innerText(),/1 of 2 complete · 50%/);
      assert.equal(await list.locator('[data-week-ref-remove]').count(),2);
      assert.equal(await page.locator('#weekRefTask option[value="old"]').count(),0);
      assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
      await page.locator('#eowNotes').fill('Keep the historical scope');
      await page.locator('#saveWeekProgress').click();
      const history=page.locator('#weekHistoryBody');
      await history.getByText('Fixture goal · 1 of 2 complete · 50% (linked tasks)',{exact:true}).waitFor();
      await page.locator('#weekInput').fill('2026-11-23');
      assert.equal(await list.locator('[data-week-ref-remove]').count(),0);
      await page.locator('#weekRefSource').selectOption({index:1});
      await page.locator('#weekRefCarry').click();
      assert.equal(await list.locator('[data-week-ref-remove]').count(),1);
      assert.match(await list.innerText(),/Plan route/);
      assert.match(await list.innerText(),/1 of 2 complete · 50%/);
      assert.equal(await page.locator('#eowNotes').inputValue(),'');
      await list.locator('[data-week-ref-remove]').click();
      assert.equal(await list.locator('[data-week-ref-remove]').count(),0);
      await page.locator('#weekInput').fill('2026-11-20');
      assert.equal(await list.locator('[data-week-ref-remove]').count(),2);
      assert.match(await history.innerText(),/Keep the historical scope/);
      assert.match(await history.innerText(),/1 of 2 complete · 50%/);
      assert.deepEqual(errors,[]);
      await context.close();
    }
  });
  await run('signed-out session shows login and keeps private app UI hidden',async()=>{
    const {context,page,errors}=await fixture('signedout');
    await page.getByRole('button',{name:'Continue with Google'}).waitFor();
    assert.equal(await page.locator('.topbar').isVisible(),false);assert.deepEqual(errors,[]);await context.close();
  });
  await run('late session cannot undo a newer sign-out',async()=>{
    const {context,page}=await fixture('pending');
    await page.waitForFunction(()=>typeof window.__authEvent==='function');
    await page.evaluate(()=>{window.__authEvent('SIGNED_OUT',null);window.__resolveSession({data:{session:{user:{id:'fixture'}}}});});
    await page.getByRole('button',{name:'Continue with Google'}).waitFor();
    assert.equal(await page.locator('.topbar').isVisible(),false);await context.close();
  });
  await run('missing task module shows an actionable recovery message',async()=>{
    const {context,page}=await fixture('signedin',{missingEngine:true});
    await page.getByText('An app file could not start.',{exact:false}).waitFor();
    assert(await page.getByRole('button',{name:'Update app files',exact:true}).isEnabled());
    assert.equal(await page.locator('.topbar').isVisible(),false);await context.close();
  });
  await run('stalled optional downloads no longer block Sphere or sign-in',async()=>{
    const {context,page}=await fixture('signedin',{slowDependency:true});
    await page.locator('#wfStartup').waitFor({state:'hidden',timeout:5000});
    await page.locator('.sd-slot[data-sdk="app:fixture"]').waitFor({state:'visible'});await context.close();
  });
  await run('existing goal picker and notes fixtures still pass at all three widths',async()=>{
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();await page.goto(origin+'/tests/details.html');
    await page.waitForFunction(()=>document.querySelector('#results').textContent.split('\n').length===3,{},{timeout:15000});
    const result=await page.locator('#results').innerText();assert.equal((result.match(/PASS/g)||[]).length,3,result);await context.close();
  });
  await run('shipped auth library reaches sign-in and installs offline files with optional network stalled',async()=>{
    const {context,page,errors}=await realFixture();
    await page.getByRole('button',{name:'Continue with Google'}).waitFor({timeout:10000});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:10000});
    assert.equal(await page.evaluate(()=>document.readyState),'interactive'); // optional scripts still pending
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('real saved session opens 65 apps, retains unsent notes and reopens offline',async()=>{
    const {context,page,errors}=await realFixture(true);
    await page.locator('.sd-slot[data-sdk="app:cached-0"]').waitFor({state:'visible',timeout:10000});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:10000});
    const key='wf_outbox:00000000-0000-4000-8000-000000000001:fixture';
    const before=await page.evaluate(k=>localStorage.getItem(k),key);assert(before.includes('Unsent note'));
    await page.screenshot({path:'test-results/startup-cached-mobile.png'});
    await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.sd-slot[data-sdk="app:cached-0"]').waitFor({state:'visible',timeout:10000});
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),before);
    // C5: use the actual shipped SDK, cached board, and installed worker.
    // Saving a review while disconnected must persist both the draft and
    // immutable snapshot without altering the pre-existing pending task edit.
    await page.locator('[data-sphere-view="scrWeek"]').click();
    await page.locator('#weekInput').fill('2026-11-26');
    await page.locator('#eowNotes').fill('Unsent weekly draft survives reload');
    await page.locator('#saveWeekProgress').click();
    await page.locator('#weekHistoryBody').getByText('Unsent weekly draft survives reload',{exact:true}).waitFor();
    const saved=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    const draftKey=Object.keys(saved).find(k=>k.startsWith('entry:__week_review:draft:'));
    const reviewKey=Object.keys(saved).find(k=>k.startsWith('entry:__week_review:v2:'));
    assert(draftKey && reviewKey);
    assert.equal(saved[reviewKey].row.payload.week,'2026-11-23');
    assert.equal(saved[reviewKey].method,'week-insert');
    assert.deepEqual(saved['entry:app:cached-0'],JSON.parse(before)['entry:app:cached-0']);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.sd-slot[data-sdk="app:cached-0"]').waitFor({state:'visible',timeout:10000});
    await page.locator('[data-sphere-view="scrWeek"]').click();
    assert.equal(await page.locator('#weekInput').inputValue(),'2026-11-26');
    assert.equal(await page.locator('#eowNotes').inputValue(),'Unsent weekly draft survives reload');
    assert.equal(await page.locator('#weekHistoryCount').innerText(),'(1)');
    await page.locator('#weekHistory summary').click();
    assert.match(await page.locator('#weekHistoryBody').innerText(),/Unsent weekly draft survives reload/);
    const restored=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    assert.deepEqual(restored[reviewKey],saved[reviewKey]);assert.deepEqual(restored[draftKey],saved[draftKey]);
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('Kanban move on a cached board saves offline, survives reload and stays pending after reconnect',async()=>{
    const {context,page,errors}=await realFixture(true);
    await page.locator('.sd-slot[data-sdk="app:cached-1"]').waitFor({state:'visible',timeout:10000});
    // The offline reload below needs the service worker in control first, as in the saved-session test above.
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:10000});
    const key='wf_outbox:00000000-0000-4000-8000-000000000001:fixture';
    await context.setOffline(true);
    await page.locator('.sd-slot[data-sdk="app:cached-1"]').click();
    await page.getByRole('button',{name:'Open the full card to edit'}).click();
    await page.locator('#bsBody .wf-task-tree').getByRole('button',{name:'Kanban',exact:true}).click();
    await page.locator('#taskDiagramDialog').waitFor({state:'visible'});
    assert.match(await page.locator('#taskKanbanAvail').innerText(),/Offline: moves save on this device and sync when you reconnect/);
    await page.locator('[data-kanban-card="task-2"]').getByRole('button',{name:'Mark done: Existing task 2'}).click();
    await page.locator('[data-kanban-column="done"] [data-kanban-card="task-2"]').waitFor();
    const pending=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    const op=pending['entry:app:cached-1'];assert(op,'cached-1 edit is queued');
    assert.deepEqual(op.row.payload.subtasks.map(t=>[t.id,!!t.done]),[['task-0',true],['task-1',false],['task-2',true],['task-3',false],['task-4',false]]);
    assert.equal(op.row.payload.notes,'Saved note 1');
    assert(pending['entry:app:cached-0'].row.payload.notes==='Unsent note','earlier pending edit kept');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.sd-slot[data-sdk="app:cached-1"]').waitFor({state:'visible',timeout:10000});
    await page.locator('.sd-slot[data-sdk="app:cached-1"]').click();
    await page.getByRole('button',{name:'Open the full card to edit'}).click();
    await page.locator('#bsBody .wf-task-tree').getByRole('button',{name:'Kanban',exact:true}).click();
    await page.locator('[data-kanban-column="done"] [data-kanban-card="task-2"]').waitFor();
    await context.setOffline(false);
    await page.waitForTimeout(1500);
    const after=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    assert.deepEqual(after['entry:app:cached-1'].row.payload.subtasks,op.row.payload.subtasks);
    await page.getByRole('tab',{name:'Tree'}).click();
    assert.match(await page.locator('#taskDiagramSummary').innerText(),/2 of 5 complete/);
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('Sphere App tree shows Akatsuki > category > app > task on the Left (Axon-style), folds, zooms and moves, turns to Top and List, switches to status branches, and opens each app\'s Tree and the all-apps Kanban at phone and desktop widths',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('apptree',{width});
      const before=await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries));
      const tab=page.locator('#sphereViewSwitch').getByRole('button',{name:'App tree',exact:true});
      await tab.click();
      const tree=page.locator('#appTree');
      await tree.locator('.wat-root').waitFor({state:'visible'});
      assert.equal(await tab.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('#sphereVisual').isVisible(),false);
      assert.equal(await page.locator('#scrWeek').isVisible(),false);
      const pressed=async(name)=>tree.getByRole('button',{name,exact:true}).getAttribute('aria-pressed');
      assert.equal(await pressed('Category'),'true');assert.equal(await pressed('Left'),'true');
      assert.equal(await page.locator('#watTree').getAttribute('class'),'wat-tree is-left is-axon by-category');
      assert.match(await tree.locator('.wat-root').innerText(),/Akatsuki[\s\S]*4 apps[\s\S]*3 categories/);
      // Categories in the Week board's group order; only the first category with apps starts open.
      assert.deepEqual(await tree.locator('.wat-branch-head span:not(.wat-sr)').allInnerTexts(),['productivity','Language study','Health','No category']);
      assert.deepEqual(await tree.locator('.wat-branch[data-wat-cat="g-prod"] .wat-name').allInnerTexts(),['Mobile fixture','Kanban fixture']);
      assert.deepEqual((await tree.locator('.wat-branch[data-wat-cat="g-prod"] .wat-st').allInnerTexts()).map(t=>t.replace(/^Status:\s*/,'')),['Ongoing','Ongoing']);
      assert.equal(await tree.locator('[data-wat-app="wf-elsewhere"]').count(),0,'Language study starts folded');
      assert.equal(await tree.getByRole('button',{name:'Open Language study',exact:true}).getAttribute('aria-expanded'),'false');
      assert.equal(await tree.getByRole('button',{name:'Fold productivity',exact:true}).getAttribute('aria-expanded'),'true');
      assert.equal(await tree.locator('.wat-branch[data-wat-cat="g-health"] .wat-fold').count(),0,'an empty category has no fold button');
      // v216: an app's tasks start folded behind its "+ n".
      assert.equal(await tree.locator('.wat-task').count(),0);
      assert.equal(await tree.getByRole('button',{name:'Open the tasks of Mobile fixture (2 tasks)',exact:true}).getAttribute('aria-expanded'),'false');
      // Expand all opens every branch.
      await tree.getByRole('button',{name:'Expand all',exact:true}).click();
      assert.match(await tree.locator('[data-wat-app="wf-elsewhere"] .wat-st').innerText(),/Paused/);
      assert.match(await tree.locator('[data-wat-app="rm"] .wat-st').innerText(),/No status/);
      assert.match(await tree.locator('.wat-branch[data-wat-cat="g-health"]').innerText(),/No apps from the tree in this category/);
      assert.match(await tree.locator('#watCatHint').innerText(),/1 app has no category/);
      const mobile=tree.locator('[data-wat-app="mobile"]');
      assert.match(await mobile.innerText(),/High/);assert.match(await mobile.innerText(),/Five #1/);
      assert.match(await mobile.innerText(),/1 open · 1 done · active today/);
      assert.equal(await mobile.locator('.wat-pending').count(),0);
      assert.equal(await tree.locator('[data-wat-app="wf-kanban"] .wat-pending').count(),1);
      assert.match(await tree.locator('[data-wat-app="wf-elsewhere"]').innerText(),/not on the board you have open/);
      assert.equal(await tree.locator('[data-wat-app="wf-elsewhere"] button').count(),0);
      assert.match(await tree.locator('[data-wat-app="rm"]').innerText(),/Pair it in Akatsuki/);
      assert.equal(await tree.locator('[data-wat-app="rm"] .wat-fold-app').count(),0,'an unpaired app has no tasks to open');
      // v216: Expand all opens each app's tasks too, in checklist order, with their state.
      assert.deepEqual(await mobile.locator('.wat-task-t').allInnerTexts(),['Synthetic task','Finished task']);
      assert.deepEqual(await mobile.locator('.wat-task-st').allInnerTexts(),['Open','Done']);
      assert.deepEqual(await tree.locator('[data-wat-app="wf-kanban"] .wat-task-st').allInnerTexts(),['Open','Parked']);
      assert.match(await tree.locator('#watNext').innerText(),/Next to build[\s\S]*Mobile fixture[\s\S]*Kanban fixture/i);
      assert.match(await tree.innerText(),/Services on the hub: Open-Meteo/);
      assert.deepEqual((await page.evaluate(()=>window.__treeReads)).map(r=>r[0]).sort(),['akatsuki_app_plan','akatsuki_apps','akatsuki_wf_app_progress']);
      assert(await page.evaluate(()=>window.__treeReads.every(r=>r[1][0]==='user_id'&&r[1][1]==='fixture')));
      const rect=(loc)=>loc.evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}));
      const canvasBox=async()=>(await rect(tree.locator('#watCanvas')))[0];
      const inside=async()=>{const c=await canvasBox(),s=(await rect(tree.locator('#watStage')))[0];return s.x>=c.x-2&&s.y>=c.y-2&&s.x+s.w<=c.x+c.w+2&&s.y+s.h<=c.y+c.h+2;};
      const fits=()=>tree.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth+1&&el.scrollWidth<=el.clientWidth+1);
      // Expand all fits the whole tree in the canvas; Left: Akatsuki, then a column of categories, then apps.
      assert(await inside(),'Expand all fits the tree in view');
      let root=(await rect(tree.locator('.wat-root')))[0], heads=await rect(tree.locator('.wat-branch-head'));
      assert(heads.every(h=>Math.abs(h.x-heads[0].x)<2),'categories share one column');
      assert(heads[1].y>heads[0].y,'categories run top to bottom');
      assert(heads[0].x>=root.x+root.w-1,'categories sit right of Akatsuki');
      assert((await mobile.boundingBox()).x>=heads[0].x+heads[0].w-1,'apps sit right of their category');
      assert.equal(await tree.locator('.wat-links path').count(),4+4+2+2,'a curve to every category, every app and every task');
      const tasksBox=await rect(mobile.locator('.wat-task')),mobileBox=await mobile.boundingBox();
      assert(tasksBox.every(t=>t.x>=mobileBox.x+mobileBox.width-1),'tasks sit right of their app');
      assert(tasksBox[1].y>=tasksBox[0].y+tasksBox[0].h-1,'tasks run top to bottom');
      // Fold and open one app's tasks.
      await tree.getByRole('button',{name:'Fold the tasks of Mobile fixture (2 tasks)',exact:true}).click();
      assert.equal(await mobile.locator('.wat-task').count(),0);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('wf_app_tree_view')).fold['a:mobile']),false);
      await tree.getByRole('button',{name:'Open the tasks of Mobile fixture (2 tasks)',exact:true}).click();
      assert.equal(await mobile.locator('.wat-task').count(),2);
      assert(await inside(),'still fits after folding an app');
      assert(await fits(),'the tree never makes the page wider');
      await page.screenshot({path:'test-results/app-tree-left-'+width+'.png',fullPage:true});
      // Zoom buttons and Fit.
      const pct=async()=>parseInt(await tree.locator('#watZoomPct').innerText(),10);
      const z0=await pct();
      await tree.getByRole('button',{name:'Zoom in',exact:true}).click();
      assert(await pct()>z0,'zoom in');
      await tree.getByRole('button',{name:'Zoom out',exact:true}).click();
      await tree.getByRole('button',{name:'Zoom out',exact:true}).click();
      assert(await pct()<z0,'zoom out');
      await tree.getByRole('button',{name:'Fit',exact:true}).click();
      assert.equal(await pct(),z0);assert(await inside());
      // Drag the empty canvas to move the tree.
      const spot=await tree.locator('#watCanvas').evaluate(c=>{c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();
        // elementFromPoint only sees the viewport, so look inside the part of the canvas on screen.
        const top=Math.max(r.top,0),bottom=Math.min(r.bottom,window.innerHeight),left=Math.max(r.left,0),right=Math.min(r.right,window.innerWidth);
        for(let y=top+6;y<bottom-6;y+=12)for(let x=left+6;x<right-6;x+=12){const el=document.elementFromPoint(x,y);if(el&&c.contains(el)&&!el.closest('button,a,.wat-root,.wat-branch-head,.wat-leaf'))return {x,y};}return null;});
      assert(spot,'the canvas has empty space to drag');
      const t0=await tree.locator('#watStage').evaluate(s=>s.style.transform);
      await page.mouse.move(spot.x,spot.y);await page.mouse.down();await page.mouse.move(spot.x-40,spot.y-30,{steps:5});await page.mouse.up();
      assert.notEqual(await tree.locator('#watStage').evaluate(s=>s.style.transform),t0,'dragging moves the tree');
      // Fold one branch, then Collapse all, and fold Akatsuki itself.
      await tree.getByRole('button',{name:'Fold productivity',exact:true}).click();
      assert.equal(await tree.locator('.wat-branch[data-wat-cat="g-prod"] .wat-leaf').count(),0);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('wf_app_tree_view')).fold['c:g-prod']),false);
      await tree.getByRole('button',{name:'Open productivity',exact:true}).click();
      assert.equal(await tree.locator('.wat-branch[data-wat-cat="g-prod"] .wat-leaf').count(),2);
      await tree.getByRole('button',{name:'Collapse all',exact:true}).click();
      assert.equal(await tree.locator('.wat-leaf').count(),0);
      await tree.getByRole('button',{name:'Fold Akatsuki',exact:true}).click();
      assert.equal(await tree.locator('.wat-branch').count(),0);
      assert.match(await tree.innerText(),/4 categories and 4 apps are folded/);
      await tree.getByRole('button',{name:'Open Akatsuki',exact:true}).click();
      await tree.getByRole('button',{name:'Expand all',exact:true}).click();
      // Top: Akatsuki above a row of categories, apps stacked under their category.
      await tree.getByRole('button',{name:'Top',exact:true}).click();
      assert.equal(await pressed('Top'),'true');assert.equal(await pressed('Left'),'false');
      assert.equal(await page.locator('#watTree').getAttribute('class'),'wat-tree is-top is-axon by-category');
      await tree.getByRole('button',{name:'Fit',exact:true}).click();
      root=(await rect(tree.locator('.wat-root')))[0];heads=await rect(tree.locator('.wat-branch-head'));
      assert(heads.every(h=>Math.abs(h.y-heads[0].y)<2),'categories share one row');
      assert(heads[1].x>heads[0].x,'categories run left to right');
      assert(heads[0].y>=root.y+root.h-1,'categories sit under Akatsuki');
      const ml=await mobile.boundingBox();
      assert(ml.y>=heads[0].y+heads[0].h-1&&ml.x>=heads[0].x-1,'apps hang under their category');
      const topTasks=await rect(mobile.locator('.wat-task'));
      assert(topTasks[0].y>=ml.y+ml.height-1&&topTasks[0].x>ml.x,'tasks hang under their app');
      assert(await inside());assert(await fits());
      await page.screenshot({path:'test-results/app-tree-top-'+width+'.png',fullPage:true});
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('wf_app_tree_view')).layout),'top');
      // List: the v213 rail. Branches side by side on desktop, stacked on the phone.
      await tree.getByRole('button',{name:'List view',exact:true}).click();
      assert.equal(await page.locator('#watTree').getAttribute('class'),'wat-tree is-list by-category');
      const boxes=await rect(tree.locator('.wat-branch'));
      if(width>=900){assert(Math.abs(boxes[0].y-boxes[1].y)<2,'desktop branches share a row');assert(boxes[1].x>boxes[0].x+boxes[0].w-2);}
      else {assert(boxes[1].y>=boxes[0].y+boxes[0].h-2,'phone branches stack');assert(Math.abs(boxes[0].x-boxes[1].x)<2);}
      assert(await fits(),'tree never wider than the screen');
      assert((await mobile.boundingBox()).width<=width,'leaf fits the screen');
      assert.equal(await tree.locator('#watAxonBar').isVisible(),false);
      await page.screenshot({path:'test-results/app-tree-list-'+width+'.png',fullPage:true});
      // Status branches are still one tap away.
      await tree.getByRole('button',{name:'Status',exact:true}).click();
      assert.deepEqual(await tree.locator('.wat-branch-head span').allInnerTexts(),['Ongoing','Paused','Status not set']);
      assert.deepEqual(await tree.locator('.wat-branch[data-wat-status="ongoing"] .wat-name').allInnerTexts(),['Mobile fixture','Kanban fixture']);
      assert.equal(await tree.locator('.wat-st').count(),0);
      await tree.getByRole('button',{name:'Category',exact:true}).click();
      // List view keeps an app's tasks under its card.
      assert.deepEqual(await mobile.locator('.wat-task-t').allInnerTexts(),['Synthetic task','Finished task']);
      // v216: an app's Kanban opens the all-apps Kanban on that app's tab.
      await tree.getByRole('button',{name:'Kanban fixture Kanban, with all apps',exact:true}).click();
      const all=page.locator('#allKanbanDialog');await all.waitFor({state:'visible'});
      const tabs=page.locator('#allKanbanTabs [role="tab"]');
      assert.deepEqual((await tabs.allInnerTexts()).map(t=>t.replace(/\s+/g,' ').trim()),['All apps 4','Mobile fixture 2','Kanban fixture 2']);
      assert.equal(await page.locator('#allKanbanTabs [aria-selected="true"]').innerText().then(t=>t.replace(/\s+/g,' ').trim()),'Kanban fixture 2');
      const allCol=col=>page.locator('#allKanbanBoard [data-kanban-column="'+col+'"] .wf-kcard-title').allInnerTexts();
      assert.deepEqual(await allCol('open'),['Draw cards']);assert.deepEqual(await allCol('parked'),['Old card']);
      assert.equal(await page.locator('#allKanbanBoard .wf-kapp').count(),0,'one app: no app labels');
      await page.locator('#allKanbanTabs').getByRole('tab',{name:/^All apps/}).click();
      assert.deepEqual(await allCol('open'),['Synthetic task','Draw cards']);
      assert.deepEqual(await allCol('parked'),['Old card']);assert.deepEqual(await allCol('done'),['Finished task']);
      assert.deepEqual(await page.locator('#allKanbanBoard [data-kanban-column="open"] .wf-kapp').allInnerTexts(),['Mobile fixture','Kanban fixture']);
      assert.match(await page.locator('#allKanbanSummary').innerText(),/4 tasks across 2 apps · 2 open · 1 parked · 1 done/);
      // Arrow keys move between tabs.
      await page.locator('#allKanbanTabs [aria-selected="true"]').focus();await page.keyboard.press('ArrowRight');
      assert.match(await page.locator('#allKanbanTabs [aria-selected="true"]').innerText(),/Mobile fixture/);
      assert.deepEqual(await allCol('open'),['Synthetic task']);
      await page.screenshot({path:'test-results/app-tree-kanban-'+width+'.png'});
      await page.locator('#allKanbanClose').click();await all.waitFor({state:'hidden'});
      const dialog=page.locator('#taskDiagramDialog');
      // ... and from the Axon-style tree too.
      await tree.getByRole('button',{name:'Left',exact:true}).click();
      await tree.getByRole('button',{name:'Fit',exact:true}).click();
      await mobile.getByRole('button',{name:'Mobile fixture: open its Tree',exact:true}).click();
      await dialog.waitFor({state:'visible'});
      assert.equal(await page.locator('#taskDiagramTitle').innerText(),'Mobile fixture');
      assert.equal(await page.getByRole('tab',{name:'Tree'}).getAttribute('aria-selected'),'true');
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
      assert(await tree.isVisible(),'back on the App tree after closing');
      await page.locator('#sphereViewSwitch').getByRole('button',{name:'Sphere view',exact:true}).click();
      assert.equal(await tree.isVisible(),false);assert(await page.locator('#sphereVisual').isVisible());
      assert.equal(await page.evaluate(()=>JSON.stringify(window.__WF_SEED.entries)),before);
      assert.deepEqual(errors,[]);await context.close();
    }
  });
  await run('App tree opens an old Horizontal or Vertical choice as Akatsuki on Left, and keeps a folded branch folded',async()=>{
    const {context,page,errors}=await fixture('apptree',{width:390});
    await page.evaluate(()=>localStorage.setItem('wf_app_tree_view',JSON.stringify({group:'category',layout:'horizontal',fold:{'c:g-prod':false,'c:g-lang':true}})));
    await page.reload();
    await page.locator('#sphereViewSwitch').getByRole('button',{name:'App tree',exact:true}).click();
    const tree=page.locator('#appTree');await tree.locator('.wat-root').waitFor({state:'visible'});
    assert.equal(await tree.getByRole('button',{name:'Left',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await tree.locator('.wat-branch[data-wat-cat="g-prod"] .wat-leaf').count(),0);
    assert.equal(await tree.locator('[data-wat-app="wf-elsewhere"]').count(),1);
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('All-apps Kanban moves a card with the existing task action, opens task details and comes back, and the tree follows',async()=>{
    for(const width of [390,1280]){
      const {context,page,errors}=await fixture('apptree',{width});
      await page.locator('#sphereViewSwitch').getByRole('button',{name:'App tree',exact:true}).click();
      const tree=page.locator('#appTree');await tree.locator('.wat-root').waitFor({state:'visible'});
      const open=tree.getByRole('button',{name:'Kanban · all apps',exact:true});
      await open.click();
      const all=page.locator('#allKanbanDialog');await all.waitFor({state:'visible'});
      assert.match(await page.locator('#allKanbanTabs [aria-selected="true"]').innerText(),/All apps/);
      assert.match(await page.locator('#allKanbanAvail').innerText(),/Moves save on this device first/);
      const board=page.locator('#allKanbanBoard'),allCol=col=>board.locator('[data-kanban-column="'+col+'"] .wf-kcard-title').allInnerTexts();
      const card=(item,id)=>board.locator('[data-kanban-item="'+item+'"][data-kanban-card="'+id+'"]');
      if(width===1280) await card('app:kanban','k1').dragTo(board.locator('[data-kanban-column="parked"]'));
      else await card('app:kanban','k1').getByRole('button',{name:'Park: Draw cards'}).click();
      await board.locator('[data-kanban-column="parked"] [data-kanban-card="k1"]').waitFor();
      assert.deepEqual(await allCol('parked'),['Draw cards','Old card']);
      let rows=await page.evaluate(()=>window.__WF_SEED.entries['app:kanban'].subtasks);
      assert.equal(rows.find(r=>r.id==='k1').lat,true);
      assert.deepEqual(await page.evaluate(()=>window.__WF_SEED.entries['app:fixture'].subtasks.map(r=>[r.id,!!r.done,!!r.lat])),[['one',false,false],['two',true,false]],'other apps untouched');
      await card('app:fixture','one').getByRole('button',{name:'Mark done: Synthetic task'}).click();
      await board.locator('[data-kanban-column="done"] [data-kanban-card="one"]').waitFor();
      assert.equal(await page.evaluate(()=>window.__WF_SEED.entries['app:fixture'].subtasks.find(r=>r.id==='one').done),true);
      assert.match(await page.locator('#allKanbanTabs').innerText(),/All apps\s*4/);
      // A card's title opens the existing task details; closing them comes back to the board.
      await card('app:kanban','k2').locator('[data-kanban-open]').click();
      await page.locator('#taskModal.open').waitFor();
      assert.equal(await page.locator('#tkName').innerText(),'Old card');
      assert.equal(await all.isVisible(),false);
      await page.locator('#tkClose').click();
      await all.waitFor({state:'visible'});
      assert.equal(await page.evaluate(()=>document.activeElement&&document.activeElement.getAttribute('data-kanban-open')),'k2');
      await page.keyboard.press('Escape');await all.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>document.activeElement&&document.activeElement.getAttribute('data-wat-kanban-all')),'1','focus back on the Kanban button');
      // The tree shows the moves.
      await tree.getByRole('button',{name:'Expand all',exact:true}).click();
      assert.deepEqual(await tree.locator('[data-wat-app="wf-kanban"] .wat-task-st').allInnerTexts(),['Parked','Parked']);
      assert.deepEqual(await tree.locator('[data-wat-app="mobile"] .wat-task-st').allInnerTexts(),['Done','Done']);
      // A task in the tree opens the same task details.
      await tree.locator('[data-wat-app="mobile"]').getByRole('button',{name:'Open task details: Finished task',exact:true}).click();
      await page.locator('#taskModal.open').waitFor();
      assert.equal(await page.locator('#tkName').innerText(),'Finished task');
      assert.deepEqual(errors,[]);await context.close();
    }
  });
  await run('App tree without a signed-in data account asks to sign in instead of failing',async()=>{
    const {context,page,errors}=await fixture('signedin',{width:390});
    await page.locator('#sphereViewSwitch').getByRole('button',{name:'App tree',exact:true}).click();
    await page.locator('#watStatus').getByText('Sign in to see your app tree.').waitFor();
    assert.equal(await page.locator('#watTree').isVisible(),false);
    assert.deepEqual(errors,[]);await context.close();
  });
  await run('stalled real auth refresh reports its stage and Update app files responds without deleting data',async()=>{
    const {context,page}=await realFixture(true,true);
    await page.getByText('Opening is taking longer than expected.',{exact:false}).waitFor({timeout:15000});
    assert.equal(await page.locator('#wfStartupDetail').innerText(),'Waiting for sign-in response');
    const before=await page.evaluate(()=>localStorage.getItem('wf2_sb_auth'));
    await Promise.all([page.waitForEvent('domcontentloaded',{timeout:20000}),page.getByRole('button',{name:'Update app files',exact:true}).click()]);
    assert.equal(await page.evaluate(()=>localStorage.getItem('wf2_sb_auth')),before);
    await context.close();
  });
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{if(browser)await browser.close();server.close();});
