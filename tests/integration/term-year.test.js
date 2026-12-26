/* The term and year an admin enters in Settings: saved, validated, admin only. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const W = require('./world');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
let w;
const api = (m, p, token, body) => W.api(m, '/api' + p, { token, body });

before(async () => { if (W.enabled) w = await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

test('admin saves term and year and reads them back', { skip }, async () => {
  const r = await api('PUT', '/settings/school', w.A.token, { currentTerm: 2, currentYear: '2027' });
  assert.equal(r.status, 200);
  const g = await api('GET', '/settings', w.A.token);
  assert.equal(g.body.school.academic.currentTerm, 2);
  assert.equal(g.body.school.academic.currentYear, '2027');
});

test('bad term or year is refused and nothing changes', { skip }, async () => {
  assert.equal((await api('PUT', '/settings/school', w.A.token, { currentTerm: 4 })).status, 400);
  assert.equal((await api('PUT', '/settings/school', w.A.token, { currentYear: 'abcd' })).status, 400);
  const g = await api('GET', '/settings', w.A.token);
  assert.equal(g.body.school.academic.currentYear, '2027');
});

test('a teacher cannot change school settings', { skip }, async () => {
  assert.equal((await api('PUT', '/settings/school', w.A.teacherToken, { currentYear: '2030' })).status, 403);
});
