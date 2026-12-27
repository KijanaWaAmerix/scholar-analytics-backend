/* Year-end promotion: learners move to NEW classes, history and marks stay, undo works, other schools untouched. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, admin, c8, c9, s8, s9, adminB;
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Class, Student, Subject, Mark } = W.models();
  const sc = w.A.school._id;
  await Class.findByIdAndUpdate(w.A.cls._id, { classTeacher: w.A.teacher._id, classTeacherName: 'Teacher A' });   /* Grade 7 A */
  c8 = await Class.create({ name: 'Grade 8 A', grade: 8, school: sc, academicYear: '2026' });
  c9 = await Class.create({ name: 'Grade 9 A', grade: 9, school: sc, academicYear: '2026' });
  s8 = await Student.create({ fullName: 'Eighth Grader', class: c8._id, school: sc });
  s9 = await Student.create({ fullName: 'Ninth Grader', class: c9._id, school: sc });
  await Subject.create({ name: 'Maths 8', code: 'MAT', class: c8._id, school: sc });
  await Mark.create({ exam: w.A.exam._id, subject: w.A.subject._id, class: w.A.cls._id, school: sc, student: w.A.stu._id, score: 70, grade: 'ME1', points: 6 });
  admin = w.A.token;
  adminB = w.B.token;
});
after(async () => { if (W.enabled) await W.teardown(); });

const entries = () => [
  { fromClassId: String(w.A.cls._id), action: 'promote', classTeacher: 'keep', learners: { [String(w.A.stu2._id)]: 'repeat' } },
  { fromClassId: String(c8._id), action: 'promote', classTeacher: 'keep' },
  { fromClassId: String(c9._id), action: 'complete' },
];

test('plan suggests the next class, and Grade 9 as completed', { skip }, async () => {
  const r = await api('GET', '/promotion/plan?toYear=2027', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const by = Object.fromEntries(r.body.classes.map(c => [c.name, c]));
  assert.equal(by['Grade 7 A'].toName, 'Grade 8 A');
  assert.equal(by['Grade 8 A'].toName, 'Grade 9 A');
  assert.equal(by['Grade 9 A'].action, 'complete');
  assert.equal(by['Grade 7 A'].students, 2);
});

test('only an admin, and only with the backup confirmed', { skip }, async () => {
  assert.equal((await api('GET', '/promotion/plan?toYear=2027', w.A.teacherToken)).status, 403);
  const r = await api('POST', '/promotion/apply', admin, { toYear: '2027', classes: entries() });
  assert.equal(r.status, 400);
});

test('apply: promote, repeat, complete; subjects and class teacher carried; history and marks kept', { skip }, async () => {
  const { Class, Student, Subject, Mark } = W.models();
  const marksBefore = await Mark.countDocuments({});
  const r = await api('POST', '/promotion/apply', admin, { toYear: '2027', classes: entries(), backupConfirmed: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.counts, { promoted: 2, repeated: 1, completed: 1, left: 0 });

  const n8 = await Class.findOne({ name: 'Grade 8 A', academicYear: '2027' });
  const n9 = await Class.findOne({ name: 'Grade 9 A', academicYear: '2027' });
  const n7 = await Class.findOne({ name: 'Grade 7 A', academicYear: '2027' });
  assert.ok(n8 && n9 && n7, 'new classes missing');
  assert.equal(String(n8.classTeacher), String(w.A.teacher._id), 'class teacher not carried over');
  assert.equal(n8.grade, 8); assert.equal(n9.grade, 9);

  assert.equal(String((await Student.findById(w.A.stu._id)).class), String(n8._id), 'promoted learner not in the new class');
  assert.equal(String((await Student.findById(w.A.stu2._id)).class), String(n7._id), 'repeater should be in the new Grade 7 class');
  assert.equal(String((await Student.findById(s8._id)).class), String(n9._id));
  const done = await Student.findById(s9._id);
  assert.equal(done.isActive, false); assert.equal(done.exitReason, 'completed'); assert.equal(done.completedYear, '2026');
  assert.equal(done.classHistory.at(-1).className, 'Grade 9 A');
  assert.equal((await Student.findById(w.A.stu._id)).classHistory.at(-1).academicYear, '2026');

  assert.ok(await Subject.exists({ class: n9._id, code: 'MAT' }), 'subjects were not copied to the new class');
  assert.equal(await Mark.countDocuments({}), marksBefore, 'marks changed');
  assert.equal(String((await Mark.findOne({})).class), String(w.A.cls._id), 'old marks must stay on the old class');

  const visible = (await api('GET', '/classes', admin)).body.classes.map(c => c.name + c.academicYear).sort();
  assert.deepEqual(visible, ['Grade 7 A2027', 'Grade 8 A2027', 'Grade 9 A2027']);
  const all = (await api('GET', '/classes?archived=1', admin)).body.classes;
  assert.equal(all.length, 6, 'archived classes should be reachable');
});

test('running it again does nothing, and another school cannot touch these classes', { skip }, async () => {
  const again = await api('POST', '/promotion/apply', admin, { toYear: '2027', classes: entries(), backupConfirmed: true });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.counts, { promoted: 0, repeated: 0, completed: 0, left: 0 });
  const other = await api('POST', '/promotion/apply', adminB, { toYear: '2027', classes: entries(), backupConfirmed: true });
  assert.deepEqual(other.body.counts, { promoted: 0, repeated: 0, completed: 0, left: 0 });
  const { Student } = W.models();
  assert.equal((await Student.countDocuments({ school: w.B.school._id, isActive: true })), 2, 'school B learners changed');
});

test('completed list, then undo restores everything', { skip }, async () => {
  const comp = await api('GET', '/promotion/completed?year=2026', admin);
  assert.equal(comp.body.students.length, 1);
  assert.equal(comp.body.students[0].lastClass, 'Grade 9 A');
  const batches = (await api('GET', '/promotion/batches', admin)).body.batches;
  const real = batches.find(b => b.counts.promoted === 2);
  const u = await api('POST', '/promotion/undo/' + real._id, admin);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const { Class, Student } = W.models();
  assert.equal(String((await Student.findById(w.A.stu._id)).class), String(w.A.cls._id));
  const back = await Student.findById(s9._id);
  assert.equal(back.isActive, true); assert.equal(back.exitReason, null);
  assert.equal(await Class.countDocuments({ academicYear: '2027' }), 0);
  assert.equal((await api('GET', '/classes', admin)).body.classes.length, 3);
});

test('cannot undo after marks or exams exist in the new classes', { skip }, async () => {
  const { Exam } = W.models();
  const r = await api('POST', '/promotion/apply', admin, { toYear: '2027', classes: entries(), backupConfirmed: true });
  assert.equal(r.status, 200);
  const { Class } = W.models();
  const n8 = await Class.findOne({ name: 'Grade 8 A', academicYear: '2027' });
  await Exam.create({ name: 'Opener', term: 1, academicYear: '2027', class: n8._id, school: w.A.school._id });
  const u = await api('POST', '/promotion/undo/' + r.body.batchId, admin);
  assert.equal(u.status, 409);
});
