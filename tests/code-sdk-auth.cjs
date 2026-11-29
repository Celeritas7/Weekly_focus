const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('shipped Supabase SDK retains the captured Code credential during asynchronous dispatch', async () => {
  const requests = [];
  const sandbox = {
    window: {}, document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; } },
    navigator: { onLine: true }, console, URL, URLSearchParams, Headers, Request, Response, AbortController,
    Blob, TextEncoder, TextDecoder, WebSocket, crypto: require('node:crypto').webcrypto,
    setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: async (url, options) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://fixture.supabase.co');
      assert.match(parsed.pathname, /^\/rest\/v1\/(weekly_focus_entries|wf_code_shares)$/);
      requests.push({ url: parsed, headers: new Headers(options.headers), body: options.body && JSON.parse(options.body) });
      return new Response(options.method === 'POST' ? '' : '[]', { status: options.method === 'POST' ? 201 : 200,
        headers: { 'content-type': 'application/json' } });
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('js/vendor/supabase-2.119.0.js', 'utf8'), sandbox);
  const client = sandbox.supabase.createClient('https://fixture.supabase.co', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: sandbox.fetch }
  });
  await client.auth.initialize();
  let sessionOwner = 'A', sessionReads = [];
  client.auth.getSession = async () => {
    sessionReads.push(sessionOwner);
    return { data: { session: { user: { id: sessionOwner }, access_token: 'token-' + sessionOwner } }, error: null };
  };
  sandbox.window.__wfSb = client;
  const source = fs.readFileSync('js/wf-code.js', 'utf8').replace('  if (document.readyState', `
    authClient = window.__wfSb; ownerReady = true;
    currentScope = {owner:'A',items,queue,deviceState};
    globalThis.fixture = {captureScope,connection,authorized};
    if (document.readyState`);
  vm.runInContext(source, sandbox);

  const context = sandbox.fixture.captureScope();
  const captured = await sandbox.fixture.connection(context);
  const row = { user_id: 'A', board_id: 'wf-code', item_key: 'code:one', payload: { code: 'A private draft' } };
  const queries = [
    client.from('weekly_focus_entries').upsert(row, { onConflict: 'user_id,board_id,item_key' }),
    client.from('weekly_focus_entries').select('item_key,updated_at').eq('user_id', 'A').eq('board_id', 'wf-code'),
    client.from('wf_code_shares').select('folder_id,token,enabled').eq('user_id', 'A')
  ].map(query => sandbox.fixture.authorized(query, captured));

  // The query has been prepared for A; the shared auth client now answers B
  // when the real SDK's lazy dispatch asks it for an access token.
  sessionOwner = 'B';
  for (const query of queries) assert.equal((await query).error, null);
  assert(sessionReads.includes('B'), 'the real SDK exercised the later session lookup');
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.headers.get('authorization'), 'Bearer token-A');
    assert.equal(request.headers.get('apikey'), 'synthetic-key');
    if (request.body) assert.equal(request.body.user_id, 'A');
    else assert.equal(request.url.searchParams.get('user_id'), 'eq.A');
  }
  assert.equal(requests[0].body.payload.code, 'A private draft');
});
