/* Report settings page: the admin sets the class teacher and the teachers of a class. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, admin, tt;
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => { if (!W.enabled) return; w = await W.setup(); admin = w.A.token; tt = w.A.teacherToken; });
after(async () => { if (W.enabled) await W.teardown(); });

test('admin sets class teacher and teachers; the name for report cards follows', { skip }, async () => {
  const id = String(w.A.cls._id), t = String(w.A.teacher._id);
  const r = await api('PUT', `/classes/${id}/staff`, admin, { classTeacher: t, teachers: [t] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const list = await api('GET', '/settings/class-teachers', admin);
  assert.equal(list.body.classes.find(c => c._id === id).classTeacherName, w.A.teacher.fullName);
  assert.equal((await api('GET', '/classes', tt)).body.classes.length, 1);
});

test('a teacher cannot change class staff', { skip }, async () => {
  const r = await api('PUT', `/classes/${w.A.cls._id}/staff`, tt, { classTeacher: null });
  assert.equal(r.status, 403);
});

test('people from another school or a bad id are refused', { skip }, async () => {
  const id = String(w.A.cls._id);
  assert.equal((await api('PUT', `/classes/${id}/staff`, admin, { classTeacher: String(w.B.teacher._id) })).status, 400);
  assert.equal((await api('PUT', `/classes/${id}/staff`, admin, { teachers: ['nope'] })).status, 400);
});

test('the class teacher can be cleared', { skip }, async () => {
  const r = await api('PUT', `/classes/${w.A.cls._id}/staff`, admin, { classTeacher: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.classTeacher, null);
});
