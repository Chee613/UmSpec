const test = require('node:test');
const assert = require('node:assert/strict');
const google = require('../background/google.js');
function environment(t) {
  const prior = { chrome: global.chrome, fetch: global.fetch, setTimeout: global.setTimeout };
  t.after(() => Object.assign(global, prior));
  global.chrome = {
    runtime: { getManifest: () => ({ oauth2: { client_id: '123-test.apps.googleusercontent.com' } }) },
    identity: { getAuthToken: async () => ({ token: 'google-test-token' }),
      removeCachedAuthToken: async () => {}, clearAllCachedAuthTokens: async () => {} }
  };
  global.setTimeout = callback => { callback(); return 0; };
}
test('transient transport failures retry safe reads but never replay an unsafe calendar create', async t => {
  environment(t);
  let reads = 0, creates = 0;
  global.fetch = async (url, options) => {
    if (new URL(url).pathname.includes('userinfo')) return Response.json({ sub: 'account', email: 'student@example.com' });
    if (options.method === 'POST') { creates++; throw new TypeError('connection lost'); }
    if (++reads === 1) throw new TypeError('connection lost');
    return Response.json({ files: [] });
  };
  await google.verifyAccount('account', 'drive');
  const result = await google.googleFetch('/drive/v3/files', {}, 'drive');
  assert.equal(result.status, 200);
  assert.equal(reads, 2);
  await assert.rejects(google.googleFetch('/calendar/v3/calendars', { method: 'POST' }, 'calendar'));
  assert.equal(creates, 1);
});
test('an excessively long provider retry delay returns an actionable error without blocking', async t => {
  environment(t);
  global.fetch = async url => new URL(url).pathname.includes('userinfo')
    ? Response.json({ sub: 'account', email: 'student@example.com' })
    : new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } });
  await google.verifyAccount('account', 'drive');
  await assert.rejects(google.googleFetch('/drive/v3/files', {}, 'drive'), { code: 'RETRY_LATER' });
});

test('a token refused twice asks the student to reconnect instead of reporting a raw 401', async t => {
  environment(t);
  let issued = 0, removed = 0, calls = 0;
  global.chrome.identity.getAuthToken = async () => ({ token: 'token-' + (++issued) });
  global.chrome.identity.removeCachedAuthToken = async () => { removed++; };
  global.fetch = async url => {
    if (new URL(url).pathname.includes('userinfo')) return Response.json({ sub: 'account', email: 'student@example.com' });
    calls++;
    return new Response('{}', { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="https://accounts.google.com/", error="invalid_token"' } });
  };
  await google.verifyAccount('account', 'calendar');
  await assert.rejects(google.googleFetch('/calendar/v3/users/me/calendarList', {}, 'calendar'), error =>
    error.code === 'RECONNECT_REQUIRED' && error.status === 401 && /connect Google Calendar again/.test(error.message) && /invalid_token/.test(error.message));
  assert.equal(calls, 2);
  assert.equal(removed, 2);
});
test('one refused token is replaced silently', async t => {
  environment(t);
  let issued = 1, calls = 0;
  global.chrome.identity.getAuthToken = async () => ({ token: 'token-' + issued });
  global.chrome.identity.removeCachedAuthToken = async () => { issued++; };
  global.fetch = async (url, options) => {
    if (new URL(url).pathname.includes('userinfo')) return Response.json({ sub: 'account', email: 'student@example.com' });
    calls++;
    return options.headers.get('Authorization') === 'Bearer token-1' ? new Response('{}', { status: 401 }) : Response.json({ items: [] });
  };
  await google.verifyAccount('account', 'calendar');
  assert.equal((await google.googleFetch('/calendar/v3/users/me/calendarList', {}, 'calendar')).status, 200);
  assert.equal(calls, 2);
});
test('Google reporting email as its userinfo scope URL still connects Drive', async t => {
  environment(t);
  global.chrome.identity.getAuthToken = async () => ({ token: 'scoped-token', grantedScopes: ['openid',
    'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/drive.file'] });
  global.fetch = async () => Response.json({ sub: 'account', email: 'student@example.com' });
  assert.equal((await google.connectGoogle('drive')).sub, 'account');
  global.chrome.identity.getAuthToken = async () => ({ token: 'partial-token', grantedScopes: ['openid', 'email'] });
  await assert.rejects(google.connectGoogle('drive'), { code: 'SCOPE_REQUIRED' });
});

test('one-click setup asks Google for Drive and Calendar on one consent screen', async t => {
  environment(t);
  const asked = [];
  global.chrome.identity.getAuthToken = async options => { asked.push(options); return { token: 'google-test-token' }; };
  global.fetch = async () => Response.json({ sub: 'account', email: 'student@example.com' });
  const account = await google.connectGoogle('all', true);
  assert.equal(account.sub, 'account');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].interactive, true);
  for (const scope of ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/calendar.app.created',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly']) assert.ok(asked[0].scopes.includes(scope), scope);
});
