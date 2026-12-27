/* "Results with all subjects": one line per subject, total, mean, optional position. */
process.env.SMS_DRY_RUN = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, t;
before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Student, Mark, Subject } = W.models();
  await Student.findByIdAndUpdate(w.A.stu._id, { parentPhone: '0722 123 456' });
  await Student.findByIdAndUpdate(w.A.stu2._id, { parentPhone: '0733 000 111' });
  const eng = await Subject.create({ name: 'English', code: 'ENG', class: w.A.cls._id, school: w.A.school._id });
  const ist = await Subject.create({ name: 'Integrated Science', code: 'SCI', class: w.A.cls._id, school: w.A.school._id });
  const base = { exam: w.A.exam._id, class: w.A.cls._id, school: w.A.school._id };
  /* learner One: Maths 26, English 55, Integrated Science 37  -> total 118/300, mean 39.3 */
  await Mark.create({ ...base, subject: w.A.subject._id, student: w.A.stu._id, score: 26, grade: 'AE2', points: 3 });
  await Mark.create({ ...base, subject: eng._id,          student: w.A.stu._id, score: 55, grade: 'ME2', points: 5 });
  await Mark.create({ ...base, subject: ist._id,          student: w.A.stu._id, score: 37, grade: 'AE1', points: 4 });
  /* learner Two: absent in English, 70 in Maths */
  await Mark.create({ ...base, subject: w.A.subject._id, student: w.A.stu2._id, score: 70, grade: 'ME1', points: 6 });
  await Mark.create({ ...base, subject: eng._id,          student: w.A.stu2._id, absent: true, score: null });
  t = (await W.login(w.A.admin.email)).body.token;
});
after(async () => { if (W.enabled) await W.teardown(); });

const pv = (o = {}) => W.api('POST', '/api/sms/preview', { token: t, body: { kind: 'results_full', examIds: [String(w.A.exam._id)], ...o } });

test('every subject on its own line, in report-card order, with total and mean', { skip }, async () => {
  const r = await pv({ classId: String(w.A.cls._id) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.recipients, 2);
  const lines = r.body.sample.split('\n');
  assert.ok(r.body.sample.includes('\n'), 'message has line breaks');
  assert.match(lines[0], /^Learner A (One|Two), Grade 7 A, CAT 1 2026$/);
  assert.ok(lines.some(l => /^ENG /.test(l)));
  assert.ok(lines.some(l => /^MATH|^MAT/.test(l)));
  assert.match(lines[lines.length - 3], /^Total \d+\/\d+\. Mean [\d.]+% (EE|ME|AE|BE)\d\.$/);
  assert.equal(lines[lines.length - 2], 'Full report at school.');
  assert.match(lines[lines.length - 1], /^- /);
  assert.ok(r.body.segments >= 2, 'long messages are counted as several parts');
});

test('position is optional and the send goes through', { skip }, async () => {
  const none = await pv({ classId: String(w.A.cls._id) });
  assert.ok(!/Position/.test(none.body.sample));
  const withPos = await pv({ classId: String(w.A.cls._id), showPosition: true });
  assert.match(withPos.body.sample, /Position \d\/2\./);
  const r = await W.api('POST', '/api/sms/send', { token: t, body: { kind: 'results_full', examIds: [String(w.A.exam._id)], classId: String(w.A.cls._id), confirm: true } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
});

test('only one exam can be chosen for the full-subject message', { skip }, async () => {
  const r = await W.api('POST', '/api/sms/preview', { token: t, body: { kind: 'results_full', examGroups: [[String(w.A.exam._id)], [String(w.A.exam._id)]] } });
  assert.equal(r.status, 400);
});

test('a teacher cannot send it', { skip }, async () => {
  const r = await W.api('POST', '/api/sms/preview', { token: w.A.teacherToken, body: { kind: 'results_full', examIds: [String(w.A.exam._id)] } });
  assert.equal(r.status, 403);
});

test('Grades 1-6 use the four primary levels (EE/ME/AE/BE), not EE1..BE2', { skip }, async () => {
  const { Class, Student, Subject, Exam, Mark } = W.models();
  const cls = await Class.create({ name: 'Grade 4 East', grade: 4, school: w.A.school._id, academicYear: '2026' });
  const sub = await Subject.create({ name: 'Mathematics', code: 'MAT4', class: cls._id, school: w.A.school._id });
  const sci = await Subject.create({ name: 'Science and Technology', code: 'SCT4', class: cls._id, school: w.A.school._id });
  const ex  = await Exam.create({ name: 'End Term', term: 3, academicYear: '2026', class: cls._id, school: w.A.school._id });
  const st  = await Student.create({ fullName: 'Brian Otieno', class: cls._id, school: w.A.school._id, gender: 'male', parentPhone: '0711 222 333' });
  const base = { exam: ex._id, class: cls._id, school: w.A.school._id, student: st._id };
  await Mark.create({ ...base, subject: sub._id, score: 82, grade: 'EE2', points: 7 });
  await Mark.create({ ...base, subject: sci._id, score: 47, grade: 'ME2', points: 5 });
  const r = await W.api('POST', '/api/sms/preview', { token: t, body: { kind: 'results_full', examIds: [String(ex._id)] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const lines = r.body.sample.split('\n');
  assert.equal(lines[0], 'Brian Otieno, Grade 4 East, End Term 2026');
  assert.ok(lines.includes('MATH 82% EE'), r.body.sample);
  assert.ok(lines.includes('SCI TECH 47% ME'), r.body.sample);
  assert.equal(lines[3], 'Total 129/200. Mean 64.5% ME.');
});

test('sending is blocked until Ping has an approved Sender ID (PING_SENDER_ID)', { skip }, async () => {
  const saved = { d: process.env.SMS_DRY_RUN, k: process.env.PING_API_KEY, s: process.env.PING_SENDER_ID };
  try {
    process.env.SMS_DRY_RUN = ''; process.env.PING_API_KEY = 'test-key'; delete process.env.PING_SENDER_ID;
    const st = await W.api('GET', '/api/sms/status', { token: t });
    assert.equal(st.status, 200);
    assert.equal(st.body.ready, false);
    assert.match(st.body.reason, /Sender ID/);
    const body = { kind: 'results_full', examIds: [String(w.A.exam._id)], classId: String(w.A.cls._id), confirm: true };
    const r = await W.api('POST', '/api/sms/send', { token: t, body });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /Sender ID/);
    assert.equal((await W.api('GET', '/api/sms/status', { token: w.A.teacherToken })).status, 403);
    process.env.PING_SENDER_ID = 'MYSCHOOL';
    assert.equal((await W.api('GET', '/api/sms/status', { token: t })).body.ready, true);
  } finally {
    for (const [k, v] of [['SMS_DRY_RUN', saved.d], ['PING_API_KEY', saved.k], ['PING_SENDER_ID', saved.s]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
