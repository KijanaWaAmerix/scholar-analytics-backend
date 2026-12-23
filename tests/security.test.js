const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('fs');
const path   = require('path');
const jwt    = require('jsonwebtoken');
const { start } = require('./helpers');

let ctx;
test.before(async () => { ctx = await start(); });
test.after(() => ctx.server.close());

const call = (p, opts = {}) => fetch(ctx.base + p, opts);
const json = (body) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/* ── every route behind a login ─────────────────────────── */
const PUBLIC = new Set([
  'POST /api/auth/login', 'POST /api/auth/forgot-password', 'POST /api/auth/request-reset-code',
  'POST /api/auth/verify-reset-code', 'POST /api/auth/reset-password/:token', 'POST /api/auth/setup-account/:token',
  'GET /api/health', 'GET /',
]);

test('every API route refuses a request with no login', async () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const mounts = [...server.matchAll(/app\.use\('(\/api\/[a-z-]+)',\s*require\('\.\/routes\/([A-Za-z]+)'\)\)/g)];
  assert.ok(mounts.length >= 15, `expected many mounted routers, found ${mounts.length}`);
  let checked = 0;
  const open = [];
  for (const [, prefix, file] of mounts) {
    const router = require(`../routes/${file}`);
    for (const layer of router.stack.filter((l) => l.route)) {
      for (const method of Object.keys(layer.route.methods)) {
        const routePath = `${prefix}${layer.route.path === '/' ? '' : layer.route.path}`;
        if (PUBLIC.has(`${method.toUpperCase()} ${routePath}`)) continue;
        const res = await call(routePath.replace(/:[A-Za-z]+/g, 'x'), { method: method.toUpperCase() });
        checked++;
        if (res.status !== 401) open.push(`${method.toUpperCase()} ${routePath} -> ${res.status}`);
      }
    }
  }
  assert.ok(checked > 60, `only ${checked} routes were checked`);
  assert.deepEqual(open, [], `routes reachable without a login:\n${open.join('\n')}`);
});

/* ── login tokens ───────────────────────────────────────── */
test('a token signed with another algorithm is refused', async () => {
  const forged = jwt.sign({ id: '64b000000000000000000001' }, process.env.JWT_SECRET, { algorithm: 'HS512' });
  const res = await call('/api/students', { headers: { authorization: `Bearer ${forged}` } });
  assert.equal(res.status, 401);
});

test('an unsigned token is refused', async () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: '64b000000000000000000001' })}.`;
  const res = await call('/api/students', { headers: { authorization: `Bearer ${none}` } });
  assert.equal(res.status, 401);
});

test('an expired token is refused', async () => {
  const old = jwt.sign({ id: '64b000000000000000000001' }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: -10 });
  const res = await call('/api/students', { headers: { authorization: `Bearer ${old}` } });
  assert.equal(res.status, 401);
});

/* ── bad input ──────────────────────────────────────────── */
test('login rejects database operators instead of running them', async () => {
  const res = await call('/api/auth/login', json({ email: { $gt: '' }, password: 'x' }));
  assert.equal(res.status, 400);
});

test('login rejects a non-text password', async () => {
  const res = await call('/api/auth/login', json({ email: 'a@b.co', password: { $ne: 1 } }));
  assert.equal(res.status, 400);
});

test('a broken JSON body gives a clean error, not a stack trace', async () => {
  const res = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  const text = await res.text();
  assert.ok(res.status >= 400 && res.status < 500);
  assert.ok(!/node_modules|\n\s+at /.test(text));
});

/* ── headers ────────────────────────────────────────────── */
test('API answers carry security headers', async () => {
  const res = await call('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('content-security-policy'));
});

test('web pages carry a content-security policy that blocks other websites and framing', async () => {
  const res = await call('/pages/login.html');
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-ancestors 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*https?:/);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('unknown API routes answer 404 in JSON', async () => {
  const res = await call('/api/nothing-here');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /json/);
});

test('health check reports the database state without secrets', async () => {
  const body = await (await call('/api/health')).json();
  assert.ok(['connected', 'not connected'].includes(body.database));
  assert.ok(!JSON.stringify(body).match(/mongodb|secret|password/i));
});
