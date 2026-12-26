/* Parent SMS: preview counts and cleans numbers, send only after confirm, school isolation, no double send. */
process.env.SMS_DRY_RUN = '1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w, t;
before(async () => {
  if (!W.enabled) return;
  w = await W.setup();
  const { Student, Mark } = W.models();
  await Student.findByIdAndUpdate(w.A.stu._id,  { parentPhone: '0722 123 456' });
  await Student.findByIdAndUpdate(w.A.stu2._id, { parentPhone: 'not a number' });
  await Student.findByIdAndUpdate(w.B.stu._id,  { parentPhone: '0711000000' });
  const base = { exam: w.A.exam._id, subject: w.A.subject._id, class: w.A.cls._id, school: w.A.school._id };
  await Mark.create({ ...base, student: w.A.stu._id,  score: 80, grade: 'EE2', points: 7 });
  await Mark.create({ ...base, student: w.A.stu2._id, score: 30, grade: 'AE2', points: 3 });
  t = (await W.login(w.A.admin.email)).body.token;
});
after(async () => { if (W.enabled) await W.teardown(); });

const body = (o = {}) => ({ kind: 'results', examIds: [String(w.A.exam._id)], ...o });
const post = (p, b, tok) => W.api('POST', '/api/sms/' + p, { token: tok || t, body: b });

test('preview: counts parents with a valid number, lists the others, estimates cost, sends nothing', { skip }, async () => {
  const r = await post('preview', body());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.recipients, 1);
  assert.equal(r.body.noPhoneCount, 1);
  assert.equal(r.body.noPhone[0].raw, 'not a number');
  assert.match(r.body.sample, /Learner A One: .*ME1|EE2/);
  assert.ok(r.body.estimatedCostKES > 0);
  const { SmsLog } = { SmsLog: require('../../models/SmsLog') };
  assert.equal(await SmsLog.countDocuments({}), 0, 'preview created a log or sent something');
});

test('send needs the confirm flag', { skip }, async () => {
  const r = await post('send', body());
  assert.equal(r.status, 400);
});

test('send: runs, logs, and the same send twice in a day is refused', { skip }, async () => {
  const r = await post('send', body({ confirm: true }));
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let log;
  for (let i = 0; i < 40; i++) {
    log = (await W.api('GET', '/api/sms/logs/' + r.body.logId, { token: t })).body.log;
    if (log.status !== 'sending') break;
    await new Promise(x => setTimeout(x, 100));
  }
  assert.equal(log.status, 'done');
  assert.equal(log.sent, 1);
  const again = await post('send', body({ confirm: true }));
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_SENT');
});

test('a teacher cannot send, and another school cannot read the log', { skip }, async () => {
  const tt = (await W.login(w.A.teacher.email)).body.token;
  assert.equal((await post('preview', body(), tt)).status, 403);
  const tb = (await W.login(w.B.admin.email)).body.token;
  const list = await W.api('GET', '/api/sms/logs', { token: tb });
  assert.equal(list.body.logs.length, 0, 'school B can see school A messages');
});

test('a free notice goes to a class and cannot reach another school', { skip }, async () => {
  const tok = (await W.login(w.A.admin.email)).body.token;
  const r = await post('preview', { kind: 'custom', message: 'Term ends on Friday. {learner} must clear fees.', classId: String(w.B.cls._id) }, tok);
  assert.equal(r.status, 200);
  assert.equal(r.body.recipients, 0, 'school A reached school B learners');
  const bad = await post('preview', { kind: 'custom', message: 'hi' }, tok);
  assert.equal(bad.status, 400);
});
