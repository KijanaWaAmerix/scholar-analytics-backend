const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

test('dashboard extras: inactive and attention lists', async () => {
  const now = Date.now();
  const schools = [{ _id: 'a', schoolName: 'Active Sch' }, { _id: 'b', schoolName: 'Quiet Sch' }, { _id: 'c', schoolName: 'Never Sch' }];
  const chain = (rows) => ({ select: () => chain(rows), limit: () => chain(rows), lean: async () => rows });
  const stubs = {
    '../models/School': { find: (q) => chain(q.status === 'locked' ? [] : (q['subscription.expiryDate'] ? [] : schools)), aggregate: async () => [] },
    '../models/User': { aggregate: async () => [{ _id: 'a', last: new Date(now - 864e5) }, { _id: 'b', last: new Date(now - 60 * 864e5) }] },
    '../models/Payment': { aggregate: async () => [] },
    '../models/Student': {}, '../models/Mark': {}, '../models/AuditLog': {},
    '../middleware/authMiddleware': { forgetUser() {} },
  };
  const orig = Module._load;
  Module._load = function (req, ...r) { return stubs[req] || orig.call(this, req, ...r); };
  try {
    const { _dashboardExtras } = require('../controllers/superAdminController');
    const out = await _dashboardExtras();
    assert.deepStrictEqual(out.attention.inactive30Days.map(x => x.schoolName), ['Quiet Sch', 'Never Sch']);
  } finally { Module._load = orig; }
});
