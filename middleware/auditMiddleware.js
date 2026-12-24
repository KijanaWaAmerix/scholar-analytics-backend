const AuditLog = require('../models/AuditLog');

const SECRET = /pass|token|secret|code/i;

/* Remove anything that looks like a secret before it is stored. */
function clean(body) {
  const out = {};
  for (const k of Object.keys(body || {})) {
    if (SECRET.test(k)) continue;
    const v = body[k];
    out[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  }
  return out;
}

/* Logs every successful superadmin change (POST/PUT/PATCH/DELETE). */
function auditSuperAdmin(req, res, next) {
  if (req.method === 'GET') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const route = (req.route && req.route.path) || req.path;
    AuditLog.create({
      kind: 'action',
      actor: req.user && req.user._id,
      actorEmail: req.user && req.user.email,
      action: `${req.method} ${route}`,
      targetId: req.params && req.params.id,
      detail: clean(req.body),
      ip: req.ip,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
      status: res.statusCode,
    }).catch(() => {});
  });
  next();
}

module.exports = { auditSuperAdmin, clean };
