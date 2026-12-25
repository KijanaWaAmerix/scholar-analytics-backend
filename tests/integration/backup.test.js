/* Backup then restore must give back exactly the same database. Needs a real MongoDB (MONGO_TEST_URI). */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const mongoose = require('mongoose');
const W = require('./world');
const { backup } = require('../../scripts/backup');
const { restore } = require('../../scripts/restore');

const skip = !W.enabled && 'MONGO_TEST_URI not set';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-backup-'));
before(async () => { if (W.enabled) await W.setup(); });
after(async () => { if (W.enabled) await W.teardown(); });

/* every document of every collection, in a stable order */
async function fingerprint() {
  const db = mongoose.connection.db;
  const out = {};
  for (const c of (await db.listCollections({}, { nameOnly: true }).toArray()).map(x => x.name).sort()) {
    const docs = await db.collection(c).find({}).sort({ _id: 1 }).toArray();
    if (docs.length) out[c] = JSON.stringify(docs);   /* empty collections hold no data to compare */
  }
  return out;
}

test('plain backup restores the exact same data (ids, dates, hashes)', { skip }, async () => {
  const file = path.join(tmp, 'plain.jsonl.gz');
  const want = await fingerprint();
  const counts = await backup(W_URI(), file);
  assert.ok(counts.students >= 4 && counts.users >= 5);
  await mongoose.connection.dropDatabase();
  assert.deepEqual(Object.keys(await fingerprint()), []);
  const loaded = await restore(W_URI(), file);
  assert.equal(loaded.students, counts.students);
  assert.deepEqual(await fingerprint(), want);
});

test('encrypted backup needs the right passphrase and restores correctly', { skip }, async () => {
  const file = path.join(tmp, 'secret.enc');
  const want = await fingerprint();
  await backup(W_URI(), file, 'correct horse battery');
  assert.ok(!fs.readFileSync(file).includes(Buffer.from('Learner A One')), 'student name visible in an encrypted file');
  await mongoose.connection.dropDatabase();
  await assert.rejects(() => restore(W_URI(), file, { passphrase: 'wrong' }), /Wrong passphrase/);
  await assert.rejects(() => restore(W_URI(), file), /encrypted/);
  await restore(W_URI(), file, { passphrase: 'correct horse battery' });
  assert.deepEqual(await fingerprint(), want);
});

test('restore never overwrites existing data unless told to', { skip }, async () => {
  const file = path.join(tmp, 'plain2.jsonl.gz');
  await backup(W_URI(), file);
  await assert.rejects(() => restore(W_URI(), file), /already has/);
  const r = await restore(W_URI(), file, { replace: true });
  assert.ok(r.students >= 4);
});

test('a cut-short backup file is refused', { skip }, async () => {
  const file = path.join(tmp, 'cut.jsonl.gz');
  await backup(W_URI(), file);
  const zlib = require('node:zlib');
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString().split('\n').filter(Boolean);
  fs.writeFileSync(file, zlib.gzipSync(text.slice(0, -1).join('\n')));   /* summary line missing */
  await assert.rejects(() => restore(W_URI(), file, { replace: true }), /incomplete/);
});

function W_URI() { return process.env.MONGO_TEST_URI; }
