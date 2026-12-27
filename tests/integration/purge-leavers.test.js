/* Delete the learners who completed a year, with their marks, only after download + backup + typed phrase. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, admin, c9, c9b, gone, other, sub, ex;
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Class, Student, Subject, Exam, Mark } = W.models();
  const sc = w.A.school._id;
  c9 = await Class.create({ name: 'Grade 9 Z', grade: 9, school: sc, academicYear: '2026', isActive: false });
  c9b = await Class.create({ name: 'Grade 9 Y', grade: 9, school: sc, academicYear: '2026', isActive: false });
  const done = { isActive: false, exitReason: 'completed', completedYear: '2026' };
  gone = await Student.create({ fullName: '=Leaver One', class: c9._id, school: sc, ...done });
  other = await Student.create({ fullName: 'Leaver Two', class: c9b._id, school: sc, ...done });
  /* a learner who left earlier stays in Grade 9 Y, so that class must be kept */
  await Student.create({ fullName: 'Earlier Leaver', class: c9b._id, school: sc, isActive: false, exitReason: 'left', completedYear: null });
  sub = await Subject.create({ name: 'Maths 9', code: 'MA9', class: c9._id, school: sc });
  ex = await Exam.create({ name: 'End Term', term: 3, academicYear: '2026', class: c9._id, school: sc });
  await Mark.create({ exam: ex._id, subject: sub._id, class: c9._id, school: sc, student: gone._id, score: 66, grade: 'ME1', points: 6 });
  admin = w.A.token;
});
after(async () => { if (W.enabled) await W.teardown(); });

const body = (o = {}) => ({ year: '2026', downloaded: true, backupConfirmed: true, confirmText: 'DELETE 2026', ...o });

test('summary counts what would go', { skip }, async () => {
  const r = await api('GET', '/promotion/leavers/summary?year=2026', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.learners, 2);
  assert.equal(r.body.marks, 1);
  assert.deepEqual(r.body.classes, ['Grade 9 Z']);
});

test('export is a csv with the marks, and a name that starts with = is neutralised', { skip }, async () => {
  const r = await W.text('/api/promotion/leavers/export?year=2026', admin);
  const text = r.text;
  assert.equal(r.status, 200);
  assert.ok(text.includes("'=Leaver One"), text.slice(0, 300));
  assert.ok(text.includes('Maths 9') && text.includes('66'));
});

test('refused without download, backup or the typed phrase, and for a teacher', { skip }, async () => {
  assert.equal((await api('POST', '/promotion/leavers/delete', admin, body({ downloaded: false }))).status, 400);
  assert.equal((await api('POST', '/promotion/leavers/delete', admin, body({ backupConfirmed: false }))).status, 400);
  assert.equal((await api('POST', '/promotion/leavers/delete', admin, body({ confirmText: 'delete' }))).status, 400);
  assert.equal((await api('POST', '/promotion/leavers/delete', w.A.teacherToken, body())).status, 403);
  assert.equal((await api('POST', '/promotion/leavers/delete', w.B.token, body())).status, 404);   /* another school has none */
});

test('delete removes leavers, marks, and only the classes that end up empty; other learners are untouched', { skip }, async () => {
  const { Class, Student, Subject, Exam, Mark } = W.models();
  const r = await api('POST', '/promotion/leavers/delete', admin, body());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.learners, 2);
  assert.equal(r.body.marks, 1);
  assert.equal(await Student.countDocuments({ _id: { $in: [gone._id, other._id] } }), 0);
  assert.equal(await Mark.countDocuments({ student: gone._id }), 0);
  assert.equal(await Class.countDocuments({ _id: c9._id }), 0);
  assert.equal(await Exam.countDocuments({ _id: ex._id }), 0);
  assert.equal(await Subject.countDocuments({ _id: sub._id }), 0);
  assert.equal(await Class.countDocuments({ _id: c9b._id }), 1, 'a class that still has a learner is kept');
  assert.ok(await Student.exists({ _id: w.A.stu._id }), 'active learners untouched');
});
