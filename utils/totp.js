/* Time-based one-time codes (RFC 6238) for authenticator apps. No extra packages. */
const crypto = require('crypto');
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function base32Decode(str) {
  let bits = '';
  for (const c of String(str).replace(/=+$/, '').toUpperCase()) {
    const v = A.indexOf(c);
    if (v < 0) throw new Error('bad base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
const newSecret = () => base32Encode(crypto.randomBytes(20));

function code(secret, atMs = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30000)));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

/* accepts the previous, current and next 30-second code (clock drift) */
function verify(secret, token, atMs = Date.now()) {
  const t = String(token || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(t) || !secret) return false;
  for (const d of [-1, 0, 1]) {
    const c = code(secret, atMs + d * 30000);
    if (crypto.timingSafeEqual(Buffer.from(c), Buffer.from(t))) return true;
  }
  return false;
}

const otpauthUrl = (email, secret) =>
  'otpauth://totp/' + encodeURIComponent('Scholar Analytics:' + email) +
  '?secret=' + secret + '&issuer=' + encodeURIComponent('Scholar Analytics');

module.exports = { newSecret, code, verify, otpauthUrl, base32Encode, base32Decode };
