const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

const mkCursor = rows => ({ select: () => ({ lean: () => ({ cursor: () => (async function* () { for (const r of rows) yield r; })() }) }) });
function load(stubs) {
  const orig = Module._load;
  Module._load = function (req, ...r) { return stubs[req] || orig.call(this, req, ...r); };
  delete require.cache[require.resolve('../controllers/bulkExportController')];
  try { return require('../controllers/bulkExportController'); } finally { Module._load = orig; }
}
const res = () => { const r = { code: 200, out: '', h: {} }; r.status = c => { r.code = c; return r; }; r.json = b => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.h[k] = v; }; r.write = s => { r.out += s; }; r.end = s => { r.out += s || ''; r.ended = true; }; return r; };

test('bulk: validates ids, action and months', async () => {
  const calls = [];
  const c = load({ '../models/School': { updateMany: async (...a) => (calls.push(a), { modifiedCount: 2 }), find: async () => [] },
    '../models/User': {}, '../models/Class': {}, '../models/Subject': {}, '../models/Exam': {}, '../models/Student': {}, '../models/Mark': {} });
  let r = res(); await c.bulkSchools({ body: { ids: [], action: 'lock' } }, r);
  assert.strictEqual(r.code, 400);
  r = res(); await c.bulkSchools({ body: { ids: ['nope'], action: 'lock' } }, r);
  assert.strictEqual(r.code, 400);
  const id = 'a'.repeat(24);
  r = res(); await c.bulkSchools({ body: { ids: [id], action: 'delete' } }, r);
  assert.strictEqual(r.code, 400);
  r = res(); await c.bulkSchools({ body: { ids: [id], action: 'extend', months: 99 } }, r);
  assert.strictEqual(r.code, 400);
  r = res(); await c.bulkSchools({ body: { ids: [id, id], action: 'lock', reason: 'Unpaid' } }, r);
  assert.strictEqual(r.code, 200); assert.strictEqual(r.body.updated, 2);
  assert.deepStrictEqual(calls[0][0], { _id: { $in: [id] } });
  assert.strictEqual(calls[0][1].lockedReason, 'Unpaid');
});

test('export: streams valid JSON with every section', async () => {
  const id = 'b'.repeat(24);
  const c = load({
    '../models/School': { findById: () => ({ lean: async () => ({ _id: id, schoolName: 'St. Mary / "A"' }) }) },
    '../models/User': { find: () => mkCursor([{ email: 't@x.com' }]) },
    '../models/Class': { find: () => mkCursor([]) }, '../models/Subject': { find: () => mkCursor([]) },
    '../models/Exam': { find: () => mkCursor([{ name: 'E1' }]) },
    '../models/Student': { find: () => mkCursor([{ name: 'A' }, { name: 'B' }]) },
    '../models/Mark': { find: () => mkCursor([{ score: 50 }]) },
  });
  const r = res(); await c.exportSchool({ params: { id } }, r, console.error);
  const j = JSON.parse(r.out);
  assert.deepStrictEqual(Object.keys(j), ['exportedAt', 'school', 'users', 'classes', 'subjects', 'exams', 'students', 'marks']);
  assert.strictEqual(j.students.length, 2);
  assert.ok(/attachment; filename="St-Mary-A-backup-/.test(r.h['Content-Disposition']));
});
