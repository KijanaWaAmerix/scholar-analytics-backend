/* Login, password reset, marks entry, results and query sanitising against a real MongoDB. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
/* One device at a time means every login replaces the previous token, so each test signs in fresh. */
const fresh = async (u) => (await W.login(u.email)).body.token;
before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('login: right password works, wrong one and operator tricks do not', { skip }, async () => {
  assert.equal((await W.login(w.A.admin.email)).status, 200);
  assert.equal((await W.login(w.A.admin.email, 'wrong-password-1')).status, 401);
  const op = await W.api('POST', '/api/auth/login', { body: { email: { $gt: '' }, password: { $gt: '' } } });
  assert.ok(op.status === 400 || op.status === 401, 'operator login was not refused: ' + op.status);
  assert.equal(op.body.token, undefined);
});

test('a new login signs the old device out (one device at a time)', { skip }, async () => {
  const first  = (await W.login(w.A.teacher.email)).body.token;
  const second = (await W.login(w.A.teacher.email)).body.token;
  assert.equal((await W.api('GET', '/api/auth/me', { token: second })).status, 200);
  const old = await W.api('GET', '/api/auth/me', { token: first });
  assert.equal(old.status, 401);
  assert.equal(old.body.errorCode, 'SESSION_REPLACED');
});

test('password reset: link works once, new password works, old one and old sessions stop', { skip }, async () => {
  const { User } = W.models();
  const before = (await W.login(w.A.teacher.email)).body.token;
  const u = await User.findById(w.A.teacher._id);
  const raw = u.generateToken();                       /* the same token the e-mail link carries */
  await u.save({ validateBeforeSave: false });

  const bad = await W.api('POST', '/api/auth/reset-password/' + 'f'.repeat(40), { body: { password: 'NewPassw0rd!x1', confirmPassword: 'NewPassw0rd!x1' } });
  assert.ok(bad.status >= 400);
  const ok = await W.api('POST', '/api/auth/reset-password/' + raw, { body: { password: 'NewPassw0rd!x1', confirmPassword: 'NewPassw0rd!x1' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await W.login(w.A.teacher.email, 'NewPassw0rd!x1')).status, 200);
  assert.equal((await W.login(w.A.teacher.email, W.PASS)).status, 401);
  assert.equal((await W.api('GET', '/api/auth/me', { token: before })).status, 401, 'old session survived a password reset');
  const again = await W.api('POST', '/api/auth/reset-password/' + raw, { body: { password: 'Another1Passw0rd!', confirmPassword: 'Another1Passw0rd!' } });
  assert.ok(again.status >= 400, 'reset link worked twice');
});

test('marks entry then results: saved, graded and ranked', { skip }, async () => {
  const body = { examId: w.A.exam._id, subjectId: w.A.subject._id, classId: w.A.cls._id,
    marks: [{ studentId: w.A.stu._id, score: 80 }, { studentId: w.A.stu2._id, score: 45 }] };
  const tt = await fresh(w.A.admin);
  const save = await W.api('POST', '/api/marks/bulk', { token: tt, body });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  assert.equal(save.body.results.saved, 2);
  assert.deepEqual(save.body.results.errors, []);

  const bad = await W.api('POST', '/api/marks/bulk', { token: tt, body: { ...body, marks: [{ studentId: w.A.stu._id, score: 140 }] } });
  assert.equal(bad.body.results.saved + bad.body.results.updated, 0, 'a score over 100 was stored');

  const res = await W.api('GET', `/api/results/class?classId=${w.A.cls._id}&examId=${w.A.exam._id}`, { token: tt });
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  const text = JSON.stringify(res.body);
  assert.ok(text.includes('Learner A One') && text.includes('Learner A Two'));
  assert.ok(text.indexOf('Learner A One') < text.indexOf('Learner A Two'), 'higher score should rank first');
});

test('a closed exam refuses marks', { skip }, async () => {
  const { Exam } = W.models();
  await Exam.findByIdAndUpdate(w.A.exam._id, { isOpen: false });
  const r = await W.api('POST', '/api/marks/bulk', { token: await fresh(w.A.admin), body: { examId: w.A.exam._id, subjectId: w.A.subject._id, classId: w.A.cls._id, marks: [{ studentId: w.A.stu._id, score: 10 }] } });
  assert.equal(r.status, 400);
  await Exam.findByIdAndUpdate(w.A.exam._id, { isOpen: true });
});

test('search text is treated as text, not as a database pattern or operator', { skip }, async () => {
  const t = await fresh(w.A.admin);
  const all = JSON.stringify((await W.api('GET', '/api/students', { token: t })).body);
  assert.ok(all.includes('Learner A One'));
  for (const q of ['search=.*', 'search=(a+)+$', 'search[$ne]=x', 'search[$regex]=.*', 'class[$ne]=x', 'gender[$ne]=x', 'status[$gt]=', 'page[$gt]=0']) {
    const r = await W.api('GET', '/api/students?' + q, { token: t });
    assert.ok(r.status < 500, q + ' caused a server error: ' + r.status);
    assert.ok(!JSON.stringify(r.body).includes('Learner B'), q + ' leaked school B');
  }
  const star = await W.api('GET', '/api/students?search=.*', { token: t });
  assert.ok(!JSON.stringify(star.body).includes('Learner A One'), '".*" matched everything: it was used as a pattern');
  const slow = Date.now();
  await W.api('GET', '/api/students?search=' + encodeURIComponent('(a+)+$') + 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', { token: t });
  assert.ok(Date.now() - slow < 2000, 'search took too long (regex attack)');
});

test('object-shaped values in a body cannot rewrite other fields', { skip }, async () => {
  const r = await W.api('POST', '/api/auth/login', { body: { email: w.A.admin.email, password: W.PASS, role: 'superadmin', '$where': 'sleep(5000)' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.role, 'admin');
});

test('health shows the database is connected', { skip }, async () => {
  const r = await W.api('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.database, 'connected');
});
