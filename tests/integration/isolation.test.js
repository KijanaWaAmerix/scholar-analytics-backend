/* One school must never see or change another school's data. Needs a real MongoDB (MONGO_TEST_URI). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('students list shows only the own school', { skip }, async () => {
  const r = await W.api('GET', '/api/students', { token: w.A.token });
  assert.equal(r.status, 200);
  const names = JSON.stringify(r.body);
  assert.ok(names.includes('Learner A One'));
  assert.ok(!names.includes('Learner B'), 'school B learner leaked into school A list');
});

test("another school's learner cannot be read, changed or deleted", { skip }, async () => {
  const id = String(w.B.stu._id);
  assert.equal((await W.api('GET', '/api/students/' + id, { token: w.A.token })).status, 404);
  assert.equal((await W.api('PUT', '/api/students/' + id, { token: w.A.token, body: { fullName: 'Hacked' } })).status, 404);
  assert.equal((await W.api('DELETE', '/api/students/' + id, { token: w.A.token })).status, 404);
  const { Student } = W.models();
  assert.equal((await Student.findById(id)).fullName, 'Learner B One');
});

test("another school's marks sheet, class marks and results stay closed", { skip }, async () => {
  const q = `classId=${w.B.cls._id}&examId=${w.B.exam._id}&subjectId=${w.B.subject._id}`;
  for (const path of ['/api/marks/sheet?' + q, '/api/marks/class?' + q, '/api/results/class?' + q]) {
    const r = await W.api('GET', path, { token: w.A.token });
    const text = JSON.stringify(r.body);
    assert.ok(!text.includes('Learner B'), path + ' leaked school B learners');
    assert.ok(r.status >= 400 || !/Maths B/.test(text), path + ' leaked school B subject');
  }
  const st = await W.api('GET', '/api/results/student/' + w.B.stu._id, { token: w.A.token });
  assert.ok(st.status >= 400, 'results of a learner from another school were returned');
});

test('marks cannot be written for another school\'s learner, subject or class', { skip }, async () => {
  const { Mark } = W.models();
  const attempts = [
    { examId: w.A.exam._id, subjectId: w.A.subject._id, classId: w.A.cls._id, marks: [{ studentId: w.B.stu._id, score: 90 }] },
    { examId: w.A.exam._id, subjectId: w.B.subject._id, classId: w.A.cls._id, marks: [{ studentId: w.A.stu._id, score: 90 }] },
    { examId: w.A.exam._id, subjectId: w.A.subject._id, classId: w.B.cls._id, marks: [{ studentId: w.A.stu._id, score: 90 }] },
    { examId: w.B.exam._id, subjectId: w.A.subject._id, classId: w.A.cls._id, marks: [{ studentId: w.A.stu._id, score: 90 }] },
  ];
  for (const body of attempts) {
    await W.api('POST', '/api/marks/bulk', { token: w.A.token, body });
  }
  assert.equal(await Mark.countDocuments({}), 0, 'a cross-school mark was stored');
});

test('lists of classes, subjects, exams, users show only the own school', { skip }, async () => {
  for (const path of ['/api/classes', '/api/subjects', '/api/exams', '/api/users']) {
    const r = await W.api('GET', path, { token: w.A.token });
    const text = JSON.stringify(r.body);
    assert.ok(!/School B|Grade 7 B|Maths B|adminb@|teacherb@|Learner B/i.test(text), path + ' leaked school B data');
  }
});

test('a teacher cannot do admin-only things; nobody without a token gets in', { skip }, async () => {
  const r = await W.api('POST', '/api/students', { token: w.A.teacherToken, body: { fullName: 'X', class: w.A.cls._id } });
  assert.equal(r.status, 403);
  assert.equal((await W.api('GET', '/api/students')).status, 401);
  assert.equal((await W.api('GET', '/api/superadmin/schools', { token: w.A.token })).status, 403);
});

test('a locked school is stopped at the API, not only on the website', { skip }, async () => {
  const { School } = W.models();
  await School.findByIdAndUpdate(w.B.school._id, { status: 'locked', lockedReason: 'test' });
  const r = await W.api('GET', '/api/students', { token: w.B.token });
  assert.equal(r.status, 403);
  assert.equal(r.body.errorCode, 'SCHOOL_LOCKED');
  await School.findByIdAndUpdate(w.B.school._id, { status: 'active', lockedReason: null });
});
