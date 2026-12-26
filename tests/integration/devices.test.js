/* Up to three devices per account; the fourth login signs out the oldest. Superadmin sees the count. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
const me = token => W.api('GET', '/api/auth/me', { token });
const tokenOf = async email => (await W.login(email)).body.token;

before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('three devices stay signed in together; a fourth login signs out the oldest', { skip }, async () => {
  const email = w.A.teacher.email;
  const t1 = await tokenOf(email), t2 = await tokenOf(email), t3 = await tokenOf(email);
  for (const t of [t1, t2, t3]) assert.equal((await me(t)).status, 200, 'one of three devices was refused');
  const t4 = await tokenOf(email);
  const old = await me(t1);
  assert.equal(old.status, 401);
  assert.equal(old.body.errorCode, 'SESSION_REPLACED');
  for (const t of [t2, t3, t4]) assert.equal((await me(t)).status, 200);
});

test('logging out ends only that device', { skip }, async () => {
  const email = w.A.teacher.email;
  const a = await tokenOf(email), b = await tokenOf(email);
  assert.equal((await W.api('POST', '/api/auth/logout', { token: a })).status, 200);
  assert.equal((await me(a)).status, 401, 'a logged-out token still works');
  assert.equal((await me(b)).status, 200);
});

test('superadmin sees how many devices each account is signed in on', { skip }, async () => {
  const email = w.A.teacher.email;
  await tokenOf(email); await tokenOf(email);
  const root = await tokenOf('root@test.example');
  const r = await W.api('GET', `/api/superadmin/schools/${w.A.school._id}/accounts`, { token: root });
  assert.equal(r.status, 200);
  const t = r.body.accounts.find(a => a.email === email);
  assert.equal(t.maxDevices, 3);
  assert.ok(t.deviceCount >= 1 && t.deviceCount <= 3);
  assert.equal(t.devices.length, t.deviceCount);
  assert.equal(t.signedIn, true);
  assert.equal(t.sessions, undefined);
  assert.equal(t.sid, undefined);
  assert.equal(JSON.stringify(r.body).includes('"sid"'), false, 'a session id leaked');
  const none = r.body.accounts.find(a => a.email === w.A.admin.email);
  assert.ok(none.deviceCount >= 1);
});

test('superadmin sign-out ends every device of that account', { skip }, async () => {
  const email = w.A.teacher.email;
  const a = await tokenOf(email), b = await tokenOf(email);
  const root = await tokenOf('root@test.example');
  assert.equal((await W.api('POST', `/api/superadmin/users/${w.A.teacher._id}/signout`, { token: root })).status, 200);
  assert.equal((await me(a)).status, 401);
  assert.equal((await me(b)).status, 401);
  const r = await W.api('GET', `/api/superadmin/schools/${w.A.school._id}/accounts`, { token: root });
  assert.equal(r.body.accounts.find(x => x.email === email).deviceCount, 0);
  assert.equal((await me(await tokenOf(email))).status, 200, 'cannot sign in again after sign-out');
});

test('changing the password keeps only the device that changed it', { skip }, async () => {
  const email = w.A.admin.email;
  const other = await tokenOf(email), mine = await tokenOf(email);
  const r = await W.api('PUT', '/api/settings/password', { token: mine, body: { currentPassword: W.PASS, newPassword: 'Another-Passw0rd-9' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await me(other)).status, 401);
  assert.equal((await me(r.body.token)).status, 200);
});
