import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createJapaneseSource, TECHNICAL_REF } from '../js/ol3c/japanese-source.mjs';

const script = fs.readFileSync(new URL('../js/japanese_source.js', import.meta.url), 'utf8');
const A = '10000000-0000-0000-0000-000000000001', B = '10000000-0000-0000-0000-000000000002';
const user = id => ({ id, is_anonymous: false, email_confirmed_at: '2026-01-01' });
const session = (id=A, token='fictional-a') => ({ user: user(id), access_token: token });
function fixture() {
  let current = session(), cb, verified = user(A), response;
  const calls = [], configs = [], verifications = [], storage = new Map();
  const state = { console, URL, JP_ANON_KEY: 'sb_publishable_fixture',
    localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
    document: { currentScript: { src: 'https://fixture.invalid/js/japanese_source.js' } },
    ghCfg: () => ({ user: A, key: 'wrong-other-project-key' }), ghWho: () => 'fixture-owner',
    ghCfgField: () => { throw Error('must not write unrelated app config'); },
    esc: String, renderGhost() {}, GH_PANEL: true,
    GH: { ext: { technicalOwner: A, items:[{ prompt:'retained fixture' }] },
      marks: { original: true }, strokes: [{ fictional: true }] } };
  state.window = state;
  const context = vm.createContext(state);
  vm.runInContext(script, context);
  const source = createJapaneseSource({ publishableKey: 'sb_publishable_fixture',
    createClient: (...args) => {
      configs.push(args);
      return { auth: {
        onAuthStateChange: fn => { cb=fn; return { data: { subscription: { unsubscribe() {} } } }; },
        getSession: async () => ({ data: { session:current } }),
        getUser: async token => { verifications.push(token); return { data: { user:verified } }; }
      } };
    },
    onInvalidate: e => context.jpInvalidate(e),
    fetchImpl: async (url, init) => {
      calls.push({url, init});
      if(response) return response(url,init);
      return new Response('[]', {status:200,headers:{'content-range':'0-0/12'}});
    }
  });
  context.sourceFixture = source;
  vm.runInContext("jpSourcePromise=Promise.resolve(sourceFixture);jpSourceConfig=JP.key", context);
  return { context, source, calls, configs, verifications, storage,
    inspect: code => vm.runInContext(code, context),
    event(name,s) { current=s; verified=s?.user; cb(name,s); },
    set current(s) { current=s; }, set verified(u) { verified=u; },
    reply(fn) { response=fn; } };
}

test('actual levels workflow uses one verified Technical identity with exact counts', async () => {
  const f=fixture(); await f.context.jpLoadTab();
  assert.equal(f.verifications.length,1);
  assert.equal(f.calls.length,7);
  assert.equal(f.inspect('JPS.levels.length'),5);
  assert.equal(f.inspect('JPS.levels[0].total'),12);
  assert.equal(f.configs[0][0],`https://${TECHNICAL_REF}.supabase.co`);
  assert.equal(f.configs[0][2].auth.detectSessionInUrl,false);
  for(const c of f.calls) assert.equal(c.init.headers.Authorization,'Bearer fictional-a');
  assert.equal(f.calls[0].init.headers.Prefer,'count=exact');
});

test('signed out and failed verification never make a data request', async () => {
  const f=fixture();f.current=null;await f.context.jpLoadTab();
  assert.equal(f.calls.length,0);assert.equal(f.inspect('JPS.err'),'TECHNICAL_SIGN_IN_REQUIRED');
  f.current=session();f.verified=user(B);await f.context.jpLoadTab();
  assert.equal(f.calls.length,0);assert.equal(f.inspect('JPS.err'),'TECHNICAL_VERIFICATION_FAILED');
});

test('a switch during the count loop cannot restore private cache or replay handwriting', async () => {
  const f=fixture(), strokes=f.context.GH.strokes, marks=f.context.GH.marks;
  f.reply(async()=>{f.event('SIGNED_IN',session(B,'fictional-b'));return new Response('[]',{headers:{'content-range':'0-0/8'}});});
  await f.context.jpLoadTab();
  assert.equal(f.calls.length,1);assert.equal(f.inspect('JPS.levels'),null);
  assert.equal(f.context.GH.ext.technicalHeld,true);
  assert.equal(f.context.GH.ext.items.length,0);assert.equal(f.context.GH.strokes.length,0);
  assert.equal(Object.keys(f.context.GH.marks).length,0);
  assert.equal(f.inspect(`jpSuspended.get('${A}').strokes`),strokes);
  assert.equal(f.inspect(`jpSuspended.get('${A}').marks`),marks);
  assert.equal(f.inspect(`jpSuspended.has('${A}')`),true);
});

test('a previously rendered source disappears synchronously on sign-out without clearing local work', () => {
  const f=fixture();f.storage.set('unrelated-outbox','retained');
  f.inspect("JPS.levels=[{level:'N1'}];JPS.done={fixture:1}");
  f.event('SIGNED_OUT',null);
  assert.equal(f.inspect('JPS.levels'),null);assert.equal(f.inspect('JPS.done'),null);
  assert.equal(f.context.GH.ext.technicalHeld,true);assert.equal(f.storage.get('unrelated-outbox'),'retained');
});

test('repeated invalidation does not overwrite the retained handwriting with an empty held sheet', () => {
  const f=fixture(), original=f.context.GH.ext, strokes=f.context.GH.strokes;
  f.event('SIGNED_OUT',null);f.event('SIGNED_IN',session(B,'fictional-b'));
  assert.equal(f.inspect(`jpSuspended.get('${A}').ext`),original);
  assert.equal(f.inspect(`jpSuspended.get('${A}').strokes`),strokes);
  assert.equal(f.inspect('jpSuspended.size'),1);
  assert.equal(f.context.GH.ext.items.length,0);
});

test('unrelated hub and imported local sheets remain active across Technical invalidation', () => {
  for(const src of ['hub','lex_import']){
    const f=fixture(), marks=f.context.GH.marks, strokes=f.context.GH.strokes;
    const ext={label:'Local sheet',items:[{src,prompt:'Local work'}]};
    f.context.GH.ext=ext;
    f.event('SIGNED_OUT',null);
    assert.equal(f.context.GH.ext,ext);assert.equal(f.context.GH.marks,marks);assert.equal(f.context.GH.strokes,strokes);
    assert.equal(f.inspect('jpSuspended.size'),0);
  }
});

test('the full read lease stops a follow-up after rotation and cannot be reused', async () => {
  const f=fixture();let captured;
  await assert.rejects(f.source.run(async op=>{captured=op;await op.get('japanese_unified_words?select=id');
    f.event('TOKEN_REFRESHED',session(A,'fictional-rotated'));await op.get('japanese_user_reviews?select=kanji');
  }),e=>e.code==='TECHNICAL_SESSION_CHANGED');
  assert.equal(f.calls.length,1);
  await assert.rejects(captured.get('japanese_unified_words'),e=>e.code==='TECHNICAL_LEASE_REQUIRED');
});

test('views are exact allowlisted read dependencies; arbitrary endpoints are denied', async () => {
  const f=fixture();
  await f.source.run(async op=>{
    await op.get('japanese_v_words_per_day?select=level',true);
    for(const path of ['rpc/private_function','unknown_table','japanese_unified_words?x=1#fragment','https://example.invalid'])
      await assert.rejects(op.get(path),e=>e.code==='TECHNICAL_RESOURCE_DENIED');
  });
  assert.equal(f.calls.length,1);
});

test('server denial never retries an anonymous fallback or substitutes unrelated app key', async () => {
  const f=fixture();f.reply(async()=>new Response(null,{status:403}));
  await f.context.jpLoadTab();assert.equal(f.calls.length,1);
  assert.equal(f.inspect('JPS.err'),'TECHNICAL_REQUEST_REJECTED');
  f.inspect("JP.key=''");assert.equal(f.inspect('jpKey()'),'');
});

test('server denial without an Auth event clears rendered JP data and retains its pending work', async () => {
  const f=fixture(), ext=f.context.GH.ext, marks=f.context.GH.marks, strokes=f.context.GH.strokes;
  f.inspect("JPS.levels=[{level:'N1',total:10}];JPS.done={fixture:1}");
  f.reply(async()=>new Response(null,{status:403}));
  await f.context.jpStartTopic('fixture-topic','Fixture');
  assert.equal(f.inspect('JPS.levels'),null);assert.equal(f.inspect('JPS.done'),null);
  assert.equal(f.context.GH.ext.technicalHeld,true);assert.equal(f.context.GH.ext.items.length,0);
  assert.equal(f.inspect(`jpSuspended.get('${A}').ext`),ext);
  assert.equal(f.inspect(`jpSuspended.get('${A}').marks`),marks);
  assert.equal(f.inspect(`jpSuspended.get('${A}').strokes`),strokes);
  assert.equal(f.inspect('JPS.err'),'TECHNICAL_REQUEST_REJECTED');assert.equal(f.calls.length,1);
});

test('the live Weekly Focus entry and worker do not enable this retained module', () => {
  const index=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const worker=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  assert.doesNotMatch(index,/japanese_source\.js|ol3c\//);
  assert.doesNotMatch(worker,/japanese_source\.js|ol3c\//);
  assert.doesNotMatch(script,/fetch\(|Authorization:|ghCfg\(\)\.key/);
});
