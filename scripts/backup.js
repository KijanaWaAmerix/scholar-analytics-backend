/* Full database backup to ONE file (every collection, exact types kept).
     MONGO_URI='...' node scripts/backup.js [output-file]
   Optional: BACKUP_PASSPHRASE='...'  encrypts the file (AES-256-GCM). The file holds student data and
   password hashes: keep it private, and never put an unencrypted copy in a public place.            */
require('dotenv').config();
const fs = require('fs'), zlib = require('zlib'), crypto = require('crypto');
const mongoose = require('mongoose');
const { EJSON } = mongoose.mongo.BSON;

async function backup(uri, outFile, passphrase) {
  const own = mongoose.connection.readyState !== 1;   /* reuse a connection that is already open (tests) */
  if (own) await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const cols = (await db.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).filter(n => !n.startsWith('system.'));
  const gz = zlib.createGzip();
  const chunks = [];
  gz.on('data', c => chunks.push(c));
  const done = new Promise(r => gz.on('end', r));
  const counts = {};
  for (const name of cols) {
    counts[name] = 0;
    for await (const doc of db.collection(name).find({})) {
      gz.write(JSON.stringify({ c: name, d: EJSON.stringify(doc, { relaxed: false }) }) + '\n');
      counts[name]++;
    }
  }
  gz.write(JSON.stringify({ meta: { at: new Date().toISOString(), counts } }) + '\n');
  gz.end(); await done;
  let buf = Buffer.concat(chunks);
  if (passphrase) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([c.update(buf), c.final()]);
    buf = Buffer.concat([Buffer.from('SABK1'), salt, iv, c.getAuthTag(), enc]);
  }
  fs.writeFileSync(outFile, buf, { mode: 0o600 });
  if (own) await mongoose.disconnect();
  return counts;
}

module.exports = { backup };

if (require.main === module) {
  const uri = process.env.MONGO_URI;
  if (!uri) { console.error('Set MONGO_URI'); process.exit(1); }
  const out = process.argv[2] || `scholar-backup-${new Date().toISOString().slice(0, 10)}${process.env.BACKUP_PASSPHRASE ? '.enc' : '.jsonl.gz'}`;
  backup(uri, out, process.env.BACKUP_PASSPHRASE).then(c => {
    console.log('Backup written to', out); console.log(c);
  }).catch(e => { console.error('Backup FAILED:', e.message); process.exit(1); });
}
