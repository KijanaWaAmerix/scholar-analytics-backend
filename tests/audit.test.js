const test = require('node:test');
const assert = require('node:assert');
const { clean } = require('../middleware/auditMiddleware');

test('audit log strips secrets', () => {
  const o = clean({ reason: 'x', newPassword: 'p', currentPassword: 'q', token: 't', days: 30 });
  assert.deepStrictEqual(o, { reason: 'x', days: 30 });
});
