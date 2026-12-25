/* Learner list: newest-first option and school totals. Needs a real MongoDB. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('sort=newest lists the latest learner first; default stays A-Z; totals are right', { skip }, async () => {
  const { Student } = W.models();
  await Student.create({ fullName: 'Aaron Newest', class: w.A.cls._id, school: w.A.school._id, gender: 'male', isActive: false });
  const t = (await W.login(w.A.admin.email)).body.token;

  const newest = await W.api('GET', '/api/students?sort=newest&limit=2', { token: t });
  assert.equal(newest.status, 200);
  assert.equal(newest.body.students[0].fullName, 'Aaron Newest');
  assert.equal(newest.body.students.length, 2);

  const az = await W.api('GET', '/api/students?limit=3', { token: t });
  assert.deepEqual(az.body.students.map(s => s.fullName), ['Aaron Newest', 'Learner A One', 'Learner A Two']);

  const st = newest.body.stats;
  assert.deepEqual({ total: st.total, male: st.male, female: st.female, active: st.active, inactive: st.inactive },
    { total: 3, male: 2, female: 1, active: 2, inactive: 1 });
  assert.ok(!JSON.stringify(newest.body).includes('Learner B'));
});
