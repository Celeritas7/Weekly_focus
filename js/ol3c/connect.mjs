import { createJapaneseSource, TECHNICAL_REF } from './japanese-source.mjs';
const status = document.querySelector('#status'), keyInput = document.querySelector('#key');
const keyName = 'ol3c-technical-public-key';
const redirectTo = new URL('technical-connect.html', location.href).href;
let source, client, configuredKey;
try { keyInput.value = localStorage.getItem(keyName) || ''; } catch { /* a key can still be entered */ }

function configured() {
  const key = keyInput.value.trim();
  if (client && key === configuredKey) return client;
  source?.close();
  source = createJapaneseSource({ publishableKey: key,
    createClient: (url, publicKey, options) => {
      client = window.supabase.createClient(url, publicKey, {
        ...options, auth: { ...options.auth, flowType: 'pkce', detectSessionInUrl: false }
      });
      return client;
    } });
  configuredKey = key;
  // This is only the public application key. No user token is copied between projects.
  localStorage.setItem(keyName, key);
  return client;
}
async function check() {
  try {
    configured();
    await source.run(() => {});
    status.textContent = 'Study account verified. Return to the study source and reload it.';
  } catch { status.textContent = 'A verified study connection is not available. Connect with your approved account and try again.'; }
}
document.querySelector('#check').addEventListener('click', check);
document.querySelector('#connect').addEventListener('click', async () => {
  try {
    const auth = configured().auth;
    const { data, error } = await auth.signInWithOAuth({ provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } } });
    const target = new URL(data?.url || '');
    if (error || target.origin !== `https://${TECHNICAL_REF}.supabase.co` || target.pathname !== '/auth/v1/authorize')
      throw Error('Unexpected sign-in destination');
    location.assign(target.href);
  } catch { status.textContent = 'Unable to open the study sign-in. Check the connection and try again.'; }
});

// Only this dedicated page consumes a Technical PKCE code. The Weekly Focus
// account code and General_apps client are never imported here.
const callback = new URL(location.href);
if (callback.searchParams.has('code')) {
  try {
    const { error } = await configured().auth.exchangeCodeForSession(callback.searchParams.get('code'));
    history.replaceState(null, '', redirectTo);
    if (error) throw error;
    await check();
  } catch {
    history.replaceState(null, '', redirectTo);
    status.textContent = 'The study sign-in could not be confirmed. Start a new connection.';
  }
}
