const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

function load(stubs) {
  const orig = Module._load;
  Module._load = function (req, ...r) { return stubs[req] || orig.call(this, req, ...r); };
  delete require.cache[require.resolve('../controllers/noticeController')];
  try { return require('../controllers/noticeController'); } finally { Module._load = orig; }
}
const res = () => { const r = { code: 200 }; r.status = c => { r.code = c; return r; }; r.json = b => { r.body = b; return r; }; return r; };

test('ticket needs subject+message and is capped at 5 open', async () => {
  let created = null, open = 0;
  const c = load({
    '../models/Announcement': {},
    '../models/SupportTicket': { countDocuments: async () => open, create: async d => (created = d) },
  });
  const user = { _id: 'u', school: 's', fullName: 'T' };
  let r = res(); await c.createTicket({ user, body: { subject: '', message: 'x' } }, r, console.error);
  assert.strictEqual(r.code, 400);
  r = res(); await c.createTicket({ user, body: { subject: 'Hi', message: 'Help' } }, r, console.error);
  assert.strictEqual(r.code, 201); assert.strictEqual(created.school, 's');
  open = 5; r = res(); await c.createTicket({ user, body: { subject: 'Hi', message: 'Help' } }, r, console.error);
  assert.strictEqual(r.code, 429);
});

test('announcement ignores bad school ids and clamps level', async () => {
  let saved = null;
  const c = load({
    '../models/Announcement': { create: async d => (saved = d) },
    '../models/SupportTicket': {},
  });
  const r = res();
  await c.createAnnouncement({ user: { _id: 'a' }, body: { title: 'T', message: 'M', level: 'evil', schools: ['abc', 'a'.repeat(24)], days: 7 } }, r, console.error);
  assert.strictEqual(saved.level, 'info');
  assert.deepStrictEqual(saved.schools, ['a'.repeat(24)]);
  assert.ok(saved.expiresAt > new Date());
});
