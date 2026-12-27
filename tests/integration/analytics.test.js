/* Primary and Junior are reported separately in the trend. Needs a real MongoDB. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('trend?level= splits Grades 1-6 from Grades 7-9', { skip }, async () => {
  const M = W.models();
  const sid = w.A.school._id;
  const prim = await M.Class.create({ name: 'Grade 4 East', grade: 4, school: sid, academicYear: '2026' });
  const pSub = await M.Subject.create({ name: 'English', code: 'ENG', class: prim._id, school: sid });
  const pEx  = await M.Exam.create({ name: 'Primary CAT', term: 1, academicYear: '2026', class: prim._id, school: sid });
  const pStu = await M.Student.create({ fullName: 'Pupil P', class: prim._id, school: sid, gender: 'male' });
  await M.Mark.create({ student: pStu._id, exam: pEx._id, subject: pSub._id, class: prim._id, school: sid, score: 80, absent: false, grade: 'EE2', points: 7 });
  await M.Mark.create({ student: w.A.stu._id, exam: w.A.exam._id, subject: w.A.subject._id, class: w.A.cls._id, school: sid, score: 60, absent: false, grade: 'ME1', points: 6 });

  const t = await W.login(w.A.admin.email);
  const get = (q) => W.api('GET', '/api/analytics/trend' + q, { token: t.body.token });
  const all = await get('');
  const prm = await get('?level=primary');
  const jun = await get('?level=junior');
  assert.equal(all.body.trend.length, 2);
  assert.deepEqual(prm.body.trend.map(x => x.examName), ['Primary CAT']);
  assert.deepEqual(jun.body.trend.map(x => x.examName), ['CAT 1']);
  assert.equal(prm.body.level, 'primary');
  assert.equal(all.body.level, null);
  const junk = await get('?level[$ne]=x');
  assert.equal(junk.status, 200);
});
