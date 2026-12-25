/* Marks typed offline are sent later: retries must be safe and a newer server change must not be overwritten silently. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

const send = async (marks) => {
  const token = (await W.login(w.A.admin.email)).body.token;
  return W.api('POST', '/api/marks/bulk', { token, body: { examId: w.A.exam._id, subjectId: w.A.subject._id, classId: w.A.cls._id, marks } });
};

test('sending the same offline mark twice stores it once and changes nothing the second time', { skip }, async () => {
  const m = [{ studentId: w.A.stu._id, score: 66, editedAt: Date.now() }];
  const a = await send(m);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.results.saved + a.body.results.updated, 1);
  const b = await send(m);
  assert.equal(b.body.results.saved + b.body.results.updated, 0, 'retry rewrote the mark');
  assert.equal(b.body.results.unchanged, 1);
  const { Mark } = W.models();
  assert.equal(await Mark.countDocuments({ student: w.A.stu._id, exam: w.A.exam._id, subject: w.A.subject._id }), 1);
});

test('a mark changed on the server after the phone typed it is reported, not overwritten', { skip }, async () => {
  const typedOffline = Date.now() - 60 * 60 * 1000;                 /* typed an hour ago */
  await send([{ studentId: w.A.stu2._id, score: 50 }]);              /* someone saved 50 meanwhile */
  const r = await send([{ studentId: w.A.stu2._id, score: 20, editedAt: typedOffline }]);
  assert.equal(r.status, 200);
  assert.equal(r.body.results.conflicts.length, 1);
  assert.equal(r.body.results.conflicts[0].serverScore, 50);
  const { Mark } = W.models();
  assert.equal((await Mark.findOne({ student: w.A.stu2._id, exam: w.A.exam._id })).score, 50, 'older offline mark overwrote the newer one');
});

test('"keep mine" (force) and a newer offline edit do overwrite', { skip }, async () => {
  const { Mark } = W.models();
  const old = Date.now() - 60 * 60 * 1000;
  const forced = await send([{ studentId: w.A.stu2._id, score: 20, editedAt: old, force: true }]);
  assert.equal(forced.body.results.updated, 1);
  assert.equal((await Mark.findOne({ student: w.A.stu2._id, exam: w.A.exam._id })).score, 20);
  const newer = await send([{ studentId: w.A.stu2._id, score: 33, editedAt: Date.now() + 1000 }]);
  assert.equal(newer.body.results.updated, 1);
  assert.equal((await Mark.findOne({ student: w.A.stu2._id, exam: w.A.exam._id })).score, 33);
});

test('another school cannot be written to through an offline queue', { skip }, async () => {
  const r = await send([{ studentId: w.B.stu._id, score: 99, editedAt: Date.now() }]);
  assert.equal(r.body.results.saved + r.body.results.updated, 0);
  assert.equal(r.body.results.errors.length, 1);
});
