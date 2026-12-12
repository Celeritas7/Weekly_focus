// OL-3C preparation only: no application imports this candidate yet.
// Server-side authorization (RLS/RPC/Storage) remains mandatory.
export class TechnicalSessionError extends Error {
  constructor(code, { uncertain = false, status = null } = {}) {
    super(code); this.name = 'TechnicalSessionError';
    this.code = code; this.uncertain = uncertain; this.status = status;
  }
}
const fail = (code, details) => { throw new TechnicalSessionError(code, details); };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const relation = /^[a-z][a-z0-9_]*$/;
function publicKey(key, ref) {
  if (typeof key !== 'string') return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  try {
    const chunks = key.split('.');
    if (chunks.length !== 3) return false;
    const claims = JSON.parse(atob(chunks[1].replace(/-/g, '+').replace(/_/g, '/')));
    return claims.role === 'anon' && claims.ref === ref;
  } catch { return false; }
}
export function createVerifiedRest({ projectRef, publishableKey, createClient, resources,
  fetchImpl = globalThis.fetch, onInvalidate = () => {} }) {
  if (typeof projectRef !== 'string' || !/^[a-z0-9]{20}$/.test(projectRef)
      || !publicKey(publishableKey, projectRef) || typeof createClient !== 'function'
      || typeof fetchImpl !== 'function' || typeof onInvalidate !== 'function')
    fail('TECHNICAL_CONFIGURATION_INVALID');
  const origin = 'https://' + projectRef + '.supabase.co';
  // Local storage is deliberately project-specific; never supply another project's client or token.
  const client = createClient(origin, publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
      storageKey: 'sb-' + projectRef + '-auth-token' }
  });
  const methods = new Map();
  for (const [name, allowed] of Object.entries(resources || {})) {
    if (!relation.test(name) || !Array.isArray(allowed) || !allowed.length
      || allowed.some(m => !['GET','HEAD','POST','PATCH','DELETE'].includes(m)))
      fail('TECHNICAL_RESOURCE_INVALID');
    methods.set(name, new Set(allowed));
  }
  let epoch = 0, closed = false, lastId = undefined, lastToken = undefined;
  function invalidate(reason, uid = null) {
    epoch++;
    // Synchronous notification: callers remove rendered private state before any
    // later request completes. Never expose a token or let UI exceptions undo fencing.
    try { onInvalidate(Object.freeze({ reason, uid })); } catch { /* fenced */ }
  }
  const listener = client.auth.onAuthStateChange((event, session) => {
    const id = session?.user?.id ?? null;
    const token = session?.access_token ?? null;
    // Invalidate logical operations on logout, login, or account changes, even A -> B -> A.
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' ||
        (lastId !== undefined && (lastId !== id || lastToken !== token))) invalidate(event, id);
    lastId = id; lastToken = token;
  });
  const leases = new WeakMap();
  async function session() {
    if (closed) fail('TECHNICAL_SESSION_CLOSED');
    let result;
    try { result = await client.auth.getSession(); }
    catch { fail('TECHNICAL_SESSION_UNAVAILABLE'); }
    const s = result?.data?.session;
    if (result?.error || !s?.access_token || !uuid.test(s?.user?.id || '') ||
        s.user.is_anonymous === true || s.access_token === publishableKey)
      fail('TECHNICAL_SIGN_IN_REQUIRED');
    return s;
  }
  async function assertCurrent(state) {
    const s = await session();
    if (epoch !== state.epoch || s.user.id !== state.uid || s.access_token !== state.token)
      fail('TECHNICAL_SESSION_CHANGED');
  }
  async function assert(lease) {
    const state = leases.get(lease);
    if (!state || closed) fail('TECHNICAL_LEASE_REQUIRED');
    await assertCurrent(state);
  }
  async function begin() {
    const s = await session(), e = epoch;
    let verified;
    try { verified = await client.auth.getUser(s.access_token); }
    catch { fail('TECHNICAL_VERIFICATION_FAILED'); }
    const u = verified?.data?.user;
    if (verified?.error || u?.id !== s.user.id || u.is_anonymous === true || !u.email_confirmed_at)
      fail('TECHNICAL_VERIFICATION_FAILED');
    const state = { uid: u.id, token: s.access_token, epoch: e };
    await assertCurrent(state);
    const lease = Object.freeze({ uid: u.id });
    leases.set(lease, state);
    return lease;
  }
  async function request(lease, name, { method = 'GET', query = '', prefer, range, body } = {}) {
    const state = leases.get(lease);
    if (!state || closed) fail('TECHNICAL_LEASE_REQUIRED');
    if (!methods.get(name)?.has(method) || typeof query !== 'string' ||
        query.startsWith('?') || /[\r\n#]/.test(query)) fail('TECHNICAL_RESOURCE_DENIED');
    const mutation = !['GET','HEAD'].includes(method);
    if (!mutation && body !== undefined) fail('TECHNICAL_BODY_INVALID');
    // No raw URL, headers, cookies, redirects, anonymous retry or automatic mutation retry.
    const url = origin + '/rest/v1/' + name + (query ? '?' + query : '');
    const headers = { apikey: publishableKey, Authorization: 'Bearer ' + state.token,
      Accept: 'application/json' };
    if (prefer !== undefined) {
      if (typeof prefer !== 'string' || /[\r\n]/.test(prefer)) fail('TECHNICAL_HEADER_INVALID');
      headers.Prefer = prefer;
    }
    if (range !== undefined) {
      if (typeof range !== 'string' || !/^\d+-\d+$/.test(range)) fail('TECHNICAL_HEADER_INVALID');
      headers.Range = range; headers['Range-Unit'] = 'items';
    }
    let payload;
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    await assertCurrent(state);
    let response, data;
    try {
      response = await fetchImpl(url, { method, headers, body: payload,
        credentials: 'omit', redirect: 'error', cache: 'no-store' });
      // Buffer before checking the session, so delayed reads cannot reach the caller after a switch.
      if (response.ok && method !== 'HEAD' && response.status !== 204) {
        const raw = await response.text();
        data = raw ? JSON.parse(raw) : null;
      } else data = null;
      await assertCurrent(state);
    } catch {
      fail(mutation ? 'TECHNICAL_WRITE_UNCONFIRMED' : 'TECHNICAL_READ_UNAVAILABLE',
        { uncertain: mutation });
    }
    if (!response.ok) fail('TECHNICAL_REQUEST_REJECTED',
      { status: response.status, uncertain: mutation && response.status >= 500 });
    const rawRange = response.headers.get('content-range') || '';
    const match = /\/(\d+)$/.exec(rawRange);
    return { data, status: response.status, total: match ? Number(match[1]) : null };
  }
  function release(lease) { leases.delete(lease); }
  function close() {
    if (closed) return;
    closed = true; invalidate('CLOSED'); listener?.data?.subscription?.unsubscribe();
  }
  return Object.freeze({ begin, request, assert, release, close });
}
