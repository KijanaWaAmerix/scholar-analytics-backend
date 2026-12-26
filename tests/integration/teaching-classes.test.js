/* A teacher enters and downloads marks only for the classes ticked for them. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, other, admin, tt;
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Class } = W.models();
  other = await Class.create({ name: 'Grade 8 A', grade: 8, school: w.A.school._id, academicYear: '2026' });
  admin = w.A.token; tt = w.A.teacherToken;
});
after(async () => { if (W.enabled) await W.teardown(); });

const sheet = (token, classId) => api('GET', `/marks/sheet?classId=${classId}&examId=${w.A.exam._id}&subjectId=${w.A.subject._id}`, token);

test('a teacher with no ticked classes sees no classes and no marks', { skip }, async () => {
  const list = await api('GET', '/classes', tt);
  assert.equal(list.body.classes.length, 0);
  assert.equal((await sheet(tt, w.A.cls._id)).status, 403);
  assert.equal((await api('GET', `/marks/class?classId=${w.A.cls._id}&examId=${w.A.exam._id}`, tt)).status, 403);
  assert.equal((await api('POST', '/marks/bulk', tt, { examId: String(w.A.exam._id), subjectId: String(w.A.subject._id), classId: String(w.A.cls._id), marks: [{ studentId: String(w.A.stu._id), score: 50 }] })).status, 403);
});

test('admin ticks classes when editing the teacher; the teacher then reaches exactly those', { skip }, async () => {
  const r = await api('PUT', '/users/' + w.A.teacher._id, admin, { teachClassIds: [String(w.A.cls._id)] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const list = await api('GET', '/users', admin);
  const me = list.body.users.find(u => u._id === String(w.A.teacher._id));
  assert.deepEqual(me.teachesClasses.map(c => c.name), [w.A.cls.name]);
  assert.deepEqual((await api('GET', '/classes', tt)).body.classes.map(c => c._id), [String(w.A.cls._id)]);
  assert.equal((await sheet(tt, w.A.cls._id)).status, 200);
  assert.equal((await api('GET', `/marks/class?classId=${w.A.cls._id}&examId=${w.A.exam._id}`, tt)).status, 200);
  const save = await api('POST', '/marks/bulk', tt, { examId: String(w.A.exam._id), subjectId: String(w.A.subject._id), classId: String(w.A.cls._id), marks: [{ studentId: String(w.A.stu._id), score: 55 }] });
  assert.equal(save.status, 200, JSON.stringify(save.body));
});

test('a class that is not ticked stays closed, and ticking is per class', { skip }, async () => {
  assert.equal((await sheet(tt, other._id)).status, 403);
  assert.equal((await api('GET', `/marks/class?classId=${other._id}&examId=${w.A.exam._id}`, tt)).status, 403);
  await api('PUT', '/users/' + w.A.teacher._id, admin, { teachClassIds: [String(w.A.cls._id), String(other._id)] });
  assert.equal((await api('GET', '/classes', tt)).body.classes.length, 2);
  assert.notEqual((await sheet(tt, other._id)).status, 403);
});

test('unticking removes the access; admin always has it; other school ids are ignored', { skip }, async () => {
  await api('PUT', '/users/' + w.A.teacher._id, admin, { teachClassIds: [String(w.B.cls._id)] });
  assert.equal((await api('GET', '/classes', tt)).body.classes.length, 0);
  assert.equal((await sheet(tt, w.A.cls._id)).status, 403);
  assert.equal((await sheet(admin, w.A.cls._id)).status, 200);
});

test('the class teacher of a class can use its marks even if it was not ticked', { skip }, async () => {
  await api('PUT', '/users/' + w.A.teacher._id, admin, { teachClassIds: [], classIds: [String(w.A.cls._id)] });
  assert.equal((await sheet(tt, w.A.cls._id)).status, 200);
});
