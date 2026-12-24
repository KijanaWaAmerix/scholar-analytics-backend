const test = require('node:test');
const assert = require('node:assert');
const { code, verify, base32Encode, newSecret } = require('../utils/totp');

test('RFC 6238 SHA-1 vectors (last 6 digits)', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.strictEqual(code(secret, 59 * 1000), '287082');
  assert.strictEqual(code(secret, 1111111109 * 1000), '081804');
  assert.strictEqual(code(secret, 2000000000 * 1000), '279037');
});

test('verify accepts neighbouring window, rejects others', () => {
  const s = newSecret(), now = 1700000000000;
  assert.ok(verify(s, code(s, now), now));
  assert.ok(verify(s, code(s, now - 30000), now));
  assert.ok(!verify(s, code(s, now - 120000), now));
  assert.ok(!verify(s, 'abcdef', now));
  assert.ok(!verify(s, '', now));
});
