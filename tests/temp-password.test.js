const test   = require('node:test');
const assert = require('node:assert/strict');
const { tempPassword } = require('../utils/tempPassword');

test('one-time passwords are 10 characters with a capital, a small letter and a digit', () => {
  for (let i = 0; i < 500; i++) {
    const p = tempPassword();
    assert.equal(p.length, 10);
    assert.match(p, /[A-Z]/);
    assert.match(p, /[a-z]/);
    assert.match(p, /[0-9]/);
    assert.doesNotMatch(p, /[0OIl1]/);
  }
});

test('one-time passwords do not repeat', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(tempPassword());
  assert.equal(seen.size, 2000);
});
