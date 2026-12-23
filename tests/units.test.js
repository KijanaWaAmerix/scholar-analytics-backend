const test   = require('node:test');
const assert = require('node:assert/strict');
const { clean } = require('../middleware/cleanInput');
const { scrubText, scrubDeep } = require('../utils/scrubText');

test('database operators and dotted keys are removed', () => {
  const out = clean({ email: { $gt: '' }, 'a.b': 1, nested: { $where: 'x', ok: 2 }, list: [{ $ne: 1, v: 3 }] });
  assert.deepEqual(out, { email: {}, nested: { ok: 2 }, list: [{ v: 3 }] });
});

test('prototype keys are removed', () => {
  const out = clean(JSON.parse('{"__proto__":{"admin":true},"constructor":{"x":1},"safe":1}'));
  assert.deepEqual(Object.keys(out), ['safe']);
  assert.equal({}.admin, undefined);
});

test('HTML brackets are removed from names but not from other text', () => {
  const out = clean({ fullName: 'Ann <img src=x onerror=alert(1)>', schoolName: '<b>School</b>', remarks: 'score < 40' });
  assert.equal(out.fullName, 'Ann img src=x onerror=alert(1)');
  assert.equal(out.schoolName, 'bSchool/b');
  assert.equal(out.remarks, 'score < 40');
});

test('names inside lists of learners are cleaned too', () => {
  const out = clean({ students: [{ fullName: '<script>x</script>' }] });
  assert.equal(out.students[0].fullName, 'scriptx/script');
});

test('download-site stamps are removed from lessons', () => {
  assert.equal(scrubText('real life situations Page | lOMoARcPSD|75135383.'), 'real life situations');
  assert.equal(scrubText('IT devices. Scan to open on Studocu'), 'IT devices.');
  assert.equal(scrubText('plain text'), 'plain text');
  assert.deepEqual(scrubDeep({ a: ['x Page |.', 1] }), { a: ['x', 1] });
});
