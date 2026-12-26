/* The login and role checks, run against stand-in database models (no database needed). */
const test   = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const jwt    = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';

let USER = null;
let SCHOOL = null;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('/models/User'))   return { findById: () => ({ select: () => ({ lean: async () => USER }) }) };
  if (request.endsWith('/models/School')) return { findById: () => ({ lean: async () => SCHOOL }) };
  return originalLoad.call(this, request, parent, isMain);
};
const { protect, authorize, checkSchool } = require('../middleware/authMiddleware');

const run = async (mw, req) => {
  const out = { status: 200, body: null, nexted: false };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  await mw(req, res, () => { out.nexted = true; });
  return out;
};
const sign = (id, extra = {}) => jwt.sign({ id, ...extra }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
const reqFor = (token, baseUrl = '/api/students') => ({ headers: { authorization: `Bearer ${token}` }, baseUrl });

let n = 0;
const freshId = () => `user-${++n}`;     /* the middleware caches users for 30 s, so every test uses its own id */

test('a valid token for an active user passes and sets req.user', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1' };
  const req = reqFor(sign(id));
  const out = await run(protect, req);
  assert.equal(out.nexted, true);
  assert.equal(req.user.role, 'teacher');
});

test('a deactivated user is refused', async () => {
  const id = freshId();
  USER = { _id: id, isActive: false, role: 'teacher', school: 's1' };
  const out = await run(protect, reqFor(sign(id)));
  assert.equal(out.status, 403);
});

test('a token issued before the last password change is refused', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', passwordChangedAt: new Date(Date.now() + 60_000) };
  const out = await run(protect, reqFor(sign(id)));
  assert.equal(out.status, 401);
  assert.match(out.body.message, /password was changed/i);
});

test('a token issued after the password change still works', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', passwordChangedAt: new Date(Date.now() - 3600_000) };
  const out = await run(protect, reqFor(sign(id)));
  assert.equal(out.nexted, true);
});

test('a librarian can only reach the library', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'librarian', school: 's1' };
  assert.equal((await run(protect, reqFor(sign(id), '/api/students'))).status, 403);
  const id2 = freshId();
  USER = { _id: id2, isActive: true, role: 'librarian', school: 's1' };
  assert.equal((await run(protect, reqFor(sign(id2), '/api/library'))).nexted, true);
});

test('a role outside the allowed list is refused', async () => {
  const out = await run(authorize('admin', 'superadmin'), { user: { role: 'teacher' } });
  assert.equal(out.status, 403);
  assert.equal((await run(authorize('admin'), { user: { role: 'admin' } })).nexted, true);
});

test('a locked school is stopped with the code the website understands', async () => {
  SCHOOL = { status: 'locked', lockedReason: 'Unpaid' };
  const out = await run(checkSchool, { user: { role: 'teacher', school: 'locked-school' } });
  assert.equal(out.status, 403);
  assert.equal(out.body.errorCode, 'SCHOOL_LOCKED');
});

test('an active school passes and a superadmin skips the school check', async () => {
  SCHOOL = { status: 'active' };
  assert.equal((await run(checkSchool, { user: { role: 'teacher', school: 'active-school' } })).nexted, true);
  assert.equal((await run(checkSchool, { user: { role: 'superadmin' } })).nexted, true);
});

/* ── up to three devices ───────────────────────────────── */
const inAnHour = () => new Date(Date.now() + 3600e3);
test('every listed device is accepted, an unlisted one is refused', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessions: ['a', 'b', 'c'].map(sid => ({ sid, createdAt: new Date(), expiresAt: inAnHour() })) };
  for (const sid of ['a', 'b', 'c']) assert.equal((await run(protect, reqFor(sign(id, { sid })))).nexted, true, sid);
  assert.equal((await run(protect, reqFor(sign(id, { sid: 'd' })))).status, 401);
});
test('a logged-out token (no device listed any more) is refused', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessions: [] };
  assert.equal((await run(protect, reqFor(sign(id, { sid: 'gone' })))).status, 401);
});
test('the device list never reaches req.user', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessions: [{ sid: 'a', createdAt: new Date(), expiresAt: inAnHour() }] };
  const req = reqFor(sign(id, { sid: 'a' }));
  await run(protect, req);
  assert.equal(req.user.sessions, undefined);
});
test('the 4th login drops the oldest device; expired ones do not count', () => {
  const S = require('../utils/sessions');
  const at = m => new Date(Date.now() - m * 60e3);
  const user = { sessions: [
    { sid: 'old', createdAt: at(30), expiresAt: inAnHour() }, { sid: 'mid', createdAt: at(20), expiresAt: inAnHour() },
    { sid: 'new', createdAt: at(10), expiresAt: inAnHour() }, { sid: 'dead', createdAt: at(50), expiresAt: at(1) } ] };
  assert.deepEqual(S.live(user).map(x => x.sid).sort(), ['mid', 'new', 'old']);
  assert.deepEqual(S.withNew(user, { sid: 'fourth', createdAt: new Date(), expiresAt: inAnHour() }).map(x => x.sid), ['mid', 'new', 'fourth']);
  assert.equal(S.deviceLabel('Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36'), 'Chrome on Android');
});

/* ── one device at a time (accounts that signed in before the 3-device change) ── */
test('a second login replaces the first: the old device is refused', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessionId: 'new-device' };
  const out = await run(protect, reqFor(sign(id, { sid: 'old-device' })));
  assert.equal(out.status, 401);
  assert.equal(out.body.errorCode, 'SESSION_REPLACED');
});

test('the device that logged in last stays signed in', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessionId: 'this-device' };
  assert.equal((await run(protect, reqFor(sign(id, { sid: 'this-device' })))).nexted, true);
});

test('an older token with no device mark is refused once the account has a current login', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1', sessionId: 'current' };
  assert.equal((await run(protect, reqFor(sign(id)))).status, 401);
});

test('an account that has not logged in since the update still accepts its existing token', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'teacher', school: 's1' };
  assert.equal((await run(protect, reqFor(sign(id)))).nexted, true);
});

/* ── "view as school": read-only token ──────────────────── */
test('a view-as token can read but not change, and ignores the admin\'s device lock', async () => {
  const id = freshId();
  USER = { _id: id, isActive: true, role: 'admin', school: 's1', sessionId: 'real-device' };
  const tok = sign(id, { imp: true });
  const get = await run(protect, { ...reqFor(tok), method: 'GET' });
  assert.equal(get.nexted, true);
  assert.equal(get.status, 200);
  const put = await run(protect, { ...reqFor(tok), method: 'PUT' });
  assert.equal(put.status, 403);
  assert.equal(put.body.errorCode, 'READ_ONLY_VIEW');
  const del = await run(protect, { ...reqFor(tok), method: 'DELETE' });
  assert.equal(del.status, 403);
});

test('view-as can look at a locked school, a normal user cannot', async () => {
  SCHOOL = { status: 'locked', lockedReason: 'Unpaid' };
  const a = await run(checkSchool, { impersonating: true, user: { role: 'admin', school: 'locked-2' } });
  assert.equal(a.nexted, true);
  const b = await run(checkSchool, { user: { role: 'admin', school: 'locked-3' } });
  assert.equal(b.status, 403);
});
