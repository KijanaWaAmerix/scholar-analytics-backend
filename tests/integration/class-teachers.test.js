/* Class-teacher rights: parent contacts, add/delete learners, reports and SMS only for the assigned class (and admins). */
process.env.SMS_DRY_RUN = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, admin, other, tt;      /* other = a second class in school A */
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Class, Student } = W.models();
  other = await Class.create({ name: 'Grade 8 A', grade: 8, school: w.A.school._id, academicYear: '2026' });
  await Student.create({ fullName: 'Eighth Learner', class: other._id, school: w.A.school._id, parentPhone: '0788000000' });
  await Student.findByIdAndUpdate(w.A.stu._id, { parentPhone: '0722111222' });
  admin = w.A.token;
  tt = w.A.teacherToken;
});
after(async () => { if (W.enabled) await W.teardown(); });

const phonesOf = async (token, classId) => {
  const r = await api('GET', '/students?limit=100' + (classId ? '&class=' + classId : ''), token);
  return r.body.students || [];
};

test('before any assignment a teacher sees no parent contacts and cannot manage learners or reports', { skip }, async () => {
  const list = await phonesOf(tt);
  assert.ok(list.length >= 3);
  assert.ok(list.every(s => s.parentPhone === undefined && s.parentName === undefined), 'a plain teacher saw parent contacts');
  assert.equal((await api('POST', '/students', tt, { fullName: 'New One', classId: String(w.A.cls._id) })).status, 403);
  assert.equal((await api('DELETE', '/students/' + w.A.stu2._id, tt)).status, 403);
  assert.equal((await api('GET', '/sms/phones?classId=' + w.A.cls._id, tt)).status, 403);
  assert.equal((await api('GET', `/results/class?classId=${w.A.cls._id}&examId=${w.A.exam._id}`, tt)).status, 403);
  assert.equal((await api('POST', '/sms/preview', tt, { kind: 'custom', message: 'Hello parents', classId: String(w.A.cls._id) })).status, 403);
  assert.equal((await api('POST', '/users/teachers', tt, { fullName: 'X', email: 'x@y.zz' })).status, 403, 'a teacher added a teacher');
});

test('the admin makes the teacher class teacher of one class when saving the account', { skip }, async () => {
  const r = await api('PUT', '/users/' + w.A.teacher._id, admin, { classIds: [String(w.A.cls._id), String(w.B.cls._id)] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const users = (await api('GET', '/users', admin)).body.users;
  const me = users.find(u => String(u._id) === String(w.A.teacher._id));
  assert.deepEqual(me.classTeacherOf.map(c => c.name), ['Grade 7 A'], "another school's class was assigned");
  const mine = await api('GET', '/classes/mine', tt);
  assert.deepEqual(mine.body.classes.map(c => c.name), ['Grade 7 A']);
});

test('class teacher: sees contacts of own class only, can add and delete there only', { skip }, async () => {
  const own = await phonesOf(tt, w.A.cls._id);
  assert.equal(own.find(s => s.fullName === 'Learner A One').parentPhone, '0722111222');
  const all = await phonesOf(tt);
  assert.equal(all.find(s => s.fullName === 'Eighth Learner').parentPhone, undefined, 'contacts of another class leaked');

  const add = await api('POST', '/students', tt, { fullName: 'Added By Teacher', classId: String(w.A.cls._id), gender: 'female' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal((await api('POST', '/students', tt, { fullName: 'Wrong Class', classId: String(other._id) })).status, 403);
  assert.equal((await api('POST', '/students', tt, { fullName: 'Other School', classId: String(w.B.cls._id) })).status, 403);

  const del = await api('DELETE', '/students/' + add.body.student._id, tt);
  assert.equal(del.status, 200);
  const { Student } = W.models();
  const eighth = await Student.findOne({ fullName: 'Eighth Learner' });
  assert.equal((await api('DELETE', '/students/' + eighth._id, tt)).status, 403);
  assert.equal((await api('PUT', '/students/' + eighth._id, tt, { fullName: 'Hacked' })).status, 403);
  assert.equal((await api('PUT', '/students/' + w.A.stu2._id, tt, { classId: String(other._id) })).status, 403, 'moved a learner into a class that is not theirs');
});

test('class teacher: phone numbers, class reports and SMS for own class; not whole grade or school', { skip }, async () => {
  const save = await api('POST', '/sms/phones', tt, { classId: String(w.A.cls._id), phones: [{ studentId: String(w.A.stu2._id), phone: '0733 444 555' }] });
  assert.equal(save.body.saved, 1);
  assert.equal((await api('GET', '/sms/phones?classId=' + other._id, tt)).status, 403);
  assert.equal((await api('POST', '/sms/phones', tt, { classId: String(other._id), phones: [] })).status, 403);

  assert.equal((await api('GET', `/results/class?classId=${w.A.cls._id}&examId=${w.A.exam._id}`, tt)).status, 200);
  assert.equal((await api('GET', `/results/class?classId=${other._id}&examId=${w.A.exam._id}`, tt)).status, 403);
  assert.equal((await api('GET', '/results/grade?grade=7&term=1&examName=CAT%201&academicYear=2026', tt)).status, 403);
  assert.equal((await api('GET', '/results/student/' + w.A.stu._id, tt)).status !== 403, true, 'class teacher could not open own learner report');

  const own = await api('POST', '/sms/preview', tt, { kind: 'custom', message: 'Meeting on Friday {learner}', classId: String(w.A.cls._id) });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.recipients, 2);
  assert.equal((await api('POST', '/sms/preview', tt, { kind: 'custom', message: 'Meeting on Friday' })).status, 403, 'whole-school message by a class teacher');
  assert.equal((await api('POST', '/sms/preview', tt, { kind: 'custom', message: 'Meeting on Friday', classId: String(other._id) })).status, 403);
  assert.equal((await api('POST', '/sms/test', tt, { phone: '0722000000', message: 'hi' })).status, 403);
  assert.equal((await api('POST', '/users/teachers', tt, { fullName: 'X', email: 'x2@y.zz' })).status, 403);
});

test('removing the assignment takes the rights away; a class has one class teacher', { skip }, async () => {
  await api('PUT', '/users/' + w.A.teacher._id, admin, { classIds: [] });
  assert.equal((await api('GET', '/sms/phones?classId=' + w.A.cls._id, tt)).status, 403);
  const t2 = await api('POST', '/users/teachers', admin, { fullName: 'Second Teacher', email: 'second@test.example', classIds: [String(w.A.cls._id)] });
  assert.equal(t2.status, 201, JSON.stringify(t2.body));
  await api('PUT', '/users/' + w.A.teacher._id, admin, { classIds: [String(w.A.cls._id)] });
  assert.deepEqual((await api('PUT', '/users/' + w.A.teacher._id, admin, { classIds: [String(w.A.cls._id)] })).body.reassigned, []);
  const { Class } = W.models();
  assert.equal(String((await Class.findById(w.A.cls._id)).classTeacher), String(w.A.teacher._id));
});
