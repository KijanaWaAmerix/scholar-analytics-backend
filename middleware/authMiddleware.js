/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Auth Middleware
   File: backend/middleware/authMiddleware.js
═══════════════════════════════════════════════════════════ */

const jwt  = require('jsonwebtoken');
const User = require('../models/User');

/* Every request used to cost two round trips to the database (the user, then the school).
   Both are now remembered for 30 seconds. A deactivated user or locked school is
   therefore cut off within half a minute instead of instantly. */
const CACHE_MS = 30 * 1000;
const userCache   = new Map();
const { hasSession } = require('../utils/sessions');
const schoolCache = new Map();
const remember = (map, id, value) => {
  if (map.size > 2000) map.clear();
  map.set(String(id), { value, until: Date.now() + CACHE_MS });
};
const recall = (map, id) => {
  const hit = map.get(String(id));
  if (hit && hit.until > Date.now()) return hit.value;
  if (hit) map.delete(String(id));
  return null;
};

/* called when a user's login record changes (new login, password reset) so the change applies at once on this server */
exports.forgetUser = (id) => { userCache.delete(String(id)); };

/* ══════════════════════════════════════════════════════════
   PROTECT — verify JWT token
══════════════════════════════════════════════════════════ */
exports.protect = async (req, res, next) => {
  try {
    let token;

    /* Get token from Authorization header */
    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer ')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authenticated. Please log in.',
      });
    }

    /* Verify token */
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      return res.status(401).json({
        success: false,
        message: 'Session expired. Please log in again.',
      });
    }

    /* "View as school": a short read-only token issued by the superadmin */
    const imp = decoded.imp === true;
    if (imp && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return res.status(403).json({
        success: false,
        errorCode: 'READ_ONLY_VIEW',
        message: 'This is a read-only view. Exit it to make changes.',
      });
    }

    /* Find user */
    /* Account screens always read fresh, so edits show up straight away */
    const fresh = /^\/api\/(auth|users|superadmin)/.test(String(req.baseUrl || ''));
    let user = fresh ? null : recall(userCache, decoded.id);
    if (!user) {
      user = await User.findById(decoded.id)
        .select('-password +sessions')
        .lean();
      if (user && !fresh) remember(userCache, decoded.id, user);
    }

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User no longer exists.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Contact admin.',
      });
    }

    /* Up to 3 devices at a time: a fourth login signs out the oldest one */
    if (!imp && (decoded.sid || user.sessionId || (user.sessions && user.sessions.length)) && !hasSession(user, decoded.sid)) {
      return res.status(401).json({
        success  : false,
        errorCode: 'SESSION_REPLACED',
        message  : 'You were signed out: this account is signed in on three other devices, or it was signed out by an administrator.',
      });
    }

    /* A password change or reset ends every older login on every device */
    if (user.passwordChangedAt && decoded.iat * 1000 < new Date(user.passwordChangedAt).getTime() - 1000) {
      return res.status(401).json({
        success: false,
        message: 'Your password was changed. Please log in again.',
      });
    }

    /* A librarian account reaches the library and nothing else: no marks, no students, no schemes */
    if (user.role === 'librarian') {
      const base = String(req.baseUrl || '');
      if (!base.startsWith('/api/library') && !base.startsWith('/api/auth')) {
        return res.status(403).json({
          success: false,
          message: 'This account can only use the library.',
        });
      }
    }

    /* Attach user to request */
    const { sessions: _s, ...safeUser } = user;   /* device list stays out of req.user */
    req.user = safeUser;
    req.impersonating = imp;
    next();

  } catch (error) {
    console.error('Auth middleware error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Authentication error.',
    });
  }
};

/* ══════════════════════════════════════════════════════════
   AUTHORIZE — role-based access control
   Usage: authorize('admin', 'superadmin')
══════════════════════════════════════════════════════════ */
exports.authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Not authenticated.',
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Your role '${req.user.role}' is not authorized for this action.`,
      });
    }

    next();
  };
};

/* ══════════════════════════════════════════════════════════
   CHECK SCHOOL STATUS
   Blocks access if school is locked or suspended
══════════════════════════════════════════════════════════ */
exports.checkSchool = async (req, res, next) => {
  try {
    /* SuperAdmins bypass school checks */
    if (req.user?.role === 'superadmin') return next();

    if (!req.user?.school) {
      return res.status(403).json({
        success: false,
        message: 'No school associated with this account.',
      });
    }

    const School = require('../models/School');
    let school = recall(schoolCache, req.user.school);
    if (!school) {
      school = await School.findById(req.user.school).lean();
      if (school) remember(schoolCache, req.user.school, school);
    }

    if (!school) {
      return res.status(404).json({
        success: false,
        message: 'School not found.',
      });
    }

    if (!req.impersonating && (school.status === 'locked' || school.status === 'suspended')) {
      return res.status(403).json({
        success: false,
        message  : 'SCHOOL_LOCKED',
        errorCode: 'SCHOOL_LOCKED',     /* the website reads this to show the "account suspended" screen */
        reason   : school.lockedReason || 'Account suspended. Contact support.',
      });
    }

    next();

  } catch (error) {
    next(error);
  }
};