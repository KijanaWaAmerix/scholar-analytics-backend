/* Restore a file made by scripts/backup.js.
     MONGO_URI='...' node scripts/restore.js backup-file            (only into EMPTY collections)
     MONGO_URI='...' node scripts/restore.js backup-file --replace  (empties each collection in the file first)
   BACKUP_PASSPHRASE='...' is needed for an encrypted file. Nothing is deleted unless you pass --replace. */
require('dotenv').config();
const fs = require('fs'), zlib = require('zlib'), crypto = require('crypto');
const mongoose = require('mongoose');
const { EJSON } = mongoose.mongo.BSON;

function readBackup(file, passphrase) {
  let buf = fs.readFileSync(file);
  if (buf.subarray(0, 5).toString() === 'SABK1') {
    if (!passphrase) throw new Error('This file is encrypted: set BACKUP_PASSPHRASE');
    const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33), tag = buf.subarray(33, 49), enc = buf.subarray(49);
    const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(passphrase, salt, 32), iv);
    d.setAuthTag(tag);
    try { buf = Buffer.concat([d.update(enc), d.final()]); } catch { throw new Error('Wrong passphrase, or the file is damaged'); }
  }
  return zlib.gunzipSync(buf).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

async function restore(uri, file, { replace = false, passphrase } = {}) {
  const lines = readBackup(file, passphrase);
  const meta = lines.find(l => l.meta);
  if (!meta) throw new Error('Backup file is incomplete (no summary line): it may have been cut short');
  const byCol = {};
  for (const l of lines) if (l.c) (byCol[l.c] ||= []).push(EJSON.parse(l.d, { relaxed: false }));

  const own = mongoose.connection.readyState !== 1;   /* reuse a connection that is already open (tests) */
  if (own) await mongoose.connect(uri);
  const db = mongoose.connection.db;
  for (const name of Object.keys(byCol)) {
    const have = await db.collection(name).countDocuments({});
    if (have > 0 && !replace) throw new Error(`Collection "${name}" already has ${have} documents. Use an empty database, or pass --replace.`);
  }
  const result = {};
  for (const [name, docs] of Object.entries(byCol)) {
    if (replace) await db.collection(name).deleteMany({});
    for (let i = 0; i < docs.length; i += 500) await db.collection(name).insertMany(docs.slice(i, i + 500));
    result[name] = docs.length;
  }
  /* the numbers in the file's summary must match what was loaded */
  for (const [name, n] of Object.entries(meta.meta.counts)) {
    if ((result[name] || 0) !== n) throw new Error(`Count mismatch in ${name}: file says ${n}, loaded ${result[name] || 0}`);
  }
  if (own) await mongoose.disconnect();
  return result;
}

module.exports = { restore, readBackup };

if (require.main === module) {
  const uri = process.env.MONGO_URI, file = process.argv[2];
  if (!uri || !file) { console.error('Usage: MONGO_URI=... node scripts/restore.js <file> [--replace]'); process.exit(1); }
  restore(uri, file, { replace: process.argv.includes('--replace'), passphrase: process.env.BACKUP_PASSPHRASE })
    .then(r => { console.log('Restored:'); console.log(r); })
    .catch(e => { console.error('Restore FAILED:', e.message); process.exit(1); });
}
