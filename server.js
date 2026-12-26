/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Main Server Entry Point
   File: backend/server.js
   Version: 2.0 — Production Ready
   Run: npm run dev
═══════════════════════════════════════════════════════════ */

/* ── Load environment variables FIRST ────────────────────── */
require('dotenv').config();

const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const compression = require('compression');
const crypto    = require('crypto');
const mongoose  = require('mongoose');
const rateLimit = require('express-rate-limit');
const connectDB = require('./config/database');

/* ── Connect to MongoDB ───────────────────────────────────── */
if (require.main === module) connectDB();

/* ── Create Express App ───────────────────────────────────── */
const app = express();

/* Render sits behind a reverse proxy. Without this, every visitor
   looks like the same IP address to the rate limiters below. */
app.set('trust proxy', 1);

/* ══════════════════════════════════════════════════════════
   MIDDLEWARE STACK
══════════════════════════════════════════════════════════ */

/* Squeeze JSON/text replies (3-5x smaller) so lists and reports reach slow phone connections faster */
app.use(compression());

/* 0. The web pages (Docker deployment: the pages and the API live on ONE address).
   Mounted before the API's security headers, whose strict script rules are meant for JSON, not pages. */
const path = require('path');
const fs   = require('fs');
const SITE_DIR = process.env.SITE_DIR || path.join(__dirname, 'site');
const SITE_ON  = fs.existsSync(path.join(SITE_DIR, 'pages', 'login.html'));
/* Headers for web pages. The pages use inline scripts and styles, so script-src needs 'unsafe-inline';
   what the policy still does: no scripts, styles, images or connections from any other website,
   so a stolen login token cannot be sent out, and the pages cannot be put in someone else's frame. */
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https://scholar-analytics-api.onrender.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');
const pageHeaders = (req, res, next) => {
  res.setHeader('Content-Security-Policy', PAGE_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
};

if (SITE_ON) {
  app.use(pageHeaders);
  app.use(express.static(SITE_DIR, {
    index: false,
    etag : true,
    setHeaders: (res, file) => {
      if (/[\\/]vendor[\\/]/.test(file))      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (/\.(html|js|css|json)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');   /* always check, so a new deploy shows at once */
    },
  }));
}

/* 1. Security headers */
app.use(helmet());

/* 2. CORS */
app.use(cors({
  origin: [
    'http://localhost:5500',
    'http://127.0.0.1:5500',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://scholar-analytics-frontend.vercel.app',
    'https://scholar-analytics-frontend-git-main-kijanawaamerix.vercel.app',
    'https://scholar-analytics-frontend-kijanawaamerix.vercel.app',
  ],
  credentials   : true,
  methods        : ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders : ['Content-Type','Authorization'],
  /* Tell the browser to remember the permission check for a day. Without this it asks
     before EVERY call (an extra round trip each time, painful on a phone connection). */
  maxAge         : 86400,
}));

/* 3. Rate limiting.
   A signed-in person is counted by their own login token, not by IP address:
   many phones and school networks share one public IP, and counting them
   together locked everybody out. Requests with no token are counted by IP. */
const limiter = rateLimit({
  windowMs       : 15 * 60 * 1000,
  /* people without a login token are counted by network address; this may be shared by many
     (the website passes calls on to this server), so the allowance is generous */
  max            : (req) => (req.headers.authorization ? 1500 : 600),
  keyGenerator   : (req) => {
    const h = req.headers.authorization;
    return h
      ? 'u:' + crypto.createHash('sha1').update(h).digest('hex')
      : 'ip:' + req.ip;
  },
  skip           : (req) => req.path === '/health' || req.method === 'OPTIONS',
  standardHeaders: true,
  legacyHeaders  : false,
  validate       : { keyGeneratorIpFallback: false },
  message        : {
    success : false,
    message : 'Too many requests. Please try again in a few minutes.',
  },
});

app.use('/api/', limiter);

/* Sign-in style limits are counted per ACCOUNT (the e-mail typed), not per network address,
   so one person mistyping a password never locks out a whole school behind the same address. */
const byAccount = (req) => {
  const email = req.body && typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 120) : '';
  return email ? 'e:' + email : 'ip:' + req.ip;
};

/* Stricter limit for sign-in style endpoints — 10 FAILED attempts per
   15 min. Successful requests are not counted, so normal use never
   trips it. */
const loginLimiter = rateLimit({
  windowMs              : 15 * 60 * 1000,
  max                   : 10,
  keyGenerator          : byAccount,
  validate              : { keyGeneratorIpFallback: false },
  skipSuccessfulRequests: true,
  standardHeaders       : true,
  legacyHeaders         : false,
  message               : {
    success   : false,
    message   : 'Too many login attempts. Try again in 15 minutes.',
    errorCode : 'TOO_MANY_ATTEMPTS',
  },
});

/* Reset-email limit — 5 requests per 15 min (all requests count, so
   nobody can spam an inbox with reset links). */
const resetEmailLimiter = rateLimit({
  windowMs       : 15 * 60 * 1000,
  max            : 5,
  keyGenerator   : byAccount,
  validate       : { keyGeneratorIpFallback: false },
  standardHeaders: true,
  legacyHeaders  : false,
  message        : {
    success   : false,
    message   : 'Too many reset requests. Try again in 15 minutes.',
    errorCode : 'TOO_MANY_ATTEMPTS',
  },
});

/* 4. Parse JSON request bodies */
app.use(express.json({ limit: '10mb' }));

/* 5. Parse URL-encoded bodies */
app.use(express.urlencoded({ extended: true }));

/* 6. Remove database operators and HTML from incoming data (see middleware/cleanInput.js) */
app.use(require('./middleware/cleanInput').cleanInput);

/* ══════════════════════════════════════════════════════════
   REQUEST LOGGER (development only)
══════════════════════════════════════════════════════════ */
if (process.env.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    const time = new Date().toLocaleTimeString('en-KE');
    console.log(`[${time}]  ${req.method.padEnd(7)} ${req.url}`);
    next();
  });
}

/* ══════════════════════════════════════════════════════════
   ROUTES
══════════════════════════════════════════════════════════ */

/* Health check */
app.get('/', (req, res, next) => {
  if (SITE_ON && /text\/html/.test(req.headers.accept || '')) return res.redirect('/pages/login.html');   /* a browser: the app */
  res.json({
    success : true,
    message : '🎓 Scholar Analytics API is running',
    version : '1.0.0',
    system  : 'CBC Kenya — KJSEA Grading',
    support : process.env.SUPPORT_EMAIL || 'dankibe1998@gmail.com',
  });
});

/* Which version of the web pages is inside this image (written by the Docker build) */
const FRONTEND_BUILD = (() => {
  try { return require('fs').readFileSync(require('path').join(process.env.SITE_DIR || require('path').join(__dirname, 'site'), 'BUILD_SHA'), 'utf8').trim(); }
  catch { return null; }
})();

app.get('/api/health', (req, res) => {
  res.json({
    success   : true,
    status    : 'healthy',
    timestamp : new Date().toISOString(),
    uptime    : `${Math.floor(process.uptime())} seconds`,
    database  : mongoose.connection.readyState === 1 ? 'connected' : 'not connected',
    frontend  : FRONTEND_BUILD,
  });
});

/* Auth */
/* Strict limits only on the endpoints that need them. Everything else
   under /api/auth (e.g. /me) uses the normal 100-per-15-min limit. */
app.use('/api/auth/login',           loginLimiter);
app.use('/api/auth/reset-password',  loginLimiter);
app.use('/api/auth/setup-account',   loginLimiter);
app.use('/api/auth/forgot-password', resetEmailLimiter);
app.use('/api/auth/request-reset-code', resetEmailLimiter);
app.use('/api/auth/verify-reset-code',  loginLimiter);
app.use('/api/auth',       require('./routes/authRoutes'));

/* Core */
app.use('/api/students',   require('./routes/studentRoutes'));
app.use('/api/classes',    require('./routes/classRoutes'));
app.use('/api/subjects',   require('./routes/subjectRoutes'));
app.use('/api/exams',      require('./routes/examRoutes'));
app.use('/api/marks',      require('./routes/marksRoutes'));
app.use('/api/marks',      require('./routes/importRoutes'));
app.use('/api/results',    require('./routes/resultsRoutes'));
app.use('/api/settings',   require('./routes/settingsRoutes'));
app.use('/api/analytics',  require('./routes/analyticsRoutes'));
app.use('/api/schemes',    require('./routes/schemeRoutes'));
app.use('/api/papers',     require('./routes/paperRoutes'));
app.use('/api/sms',        require('./routes/smsRoutes'));
app.use('/api/promotion',  require('./routes/promotionRoutes'));
app.use('/api/library',    require('./routes/libraryRoutes'));
app.use('/api/users',      require('./routes/userRoutes'));
app.use('/api/notices',    require('./routes/noticeRoutes'));
app.use('/api/superadmin', require('./routes/superAdminRoutes'));

/* ══════════════════════════════════════════════════════════
   404 HANDLER
══════════════════════════════════════════════════════════ */
app.use((req, res) => {
  res.status(404).json({
    success : false,
    message : `Route ${req.originalUrl} not found on Scholar Analytics API`,
  });
});

/* ══════════════════════════════════════════════════════════
   GLOBAL ERROR HANDLER
══════════════════════════════════════════════════════════ */
app.use((err, req, res, next) => {

  console.error('─── Error ───────────────────────────────');
  console.error('Message:', err.message);
  console.error('─────────────────────────────────────────');

  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map(e => e.message);
    return res.status(400).json({
      success : false,
      message : messages[0],
      errors  : messages,
    });
  }

  if (err.code === 11000) {
    const field = Object.keys(err.keyValue)[0];
    return res.status(400).json({
      success : false,
      message : `${field} already exists. Please use a different value.`,
    });
  }

  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success : false,
      message : 'Invalid token. Please log in again.',
    });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success   : false,
      message   : 'Session expired. Please log in again.',
      errorCode : 'TOKEN_EXPIRED',
    });
  }

  if (err.name === 'CastError') {
    return res.status(400).json({
      success : false,
      message : `Invalid ID format: ${err.value}`,
    });
  }

  if (err.code === 'SCHOOL_LOCKED') {
    return res.status(403).json({
      success    : false,
      message    : err.message,
      errorCode  : 'SCHOOL_LOCKED',
      lockReason : err.lockReason || 'Account suspended',
    });
  }

  if (err.code === 'SUBSCRIPTION_EXPIRED') {
    return res.status(403).json({
      success   : false,
      message   : err.message,
      errorCode : 'SUBSCRIPTION_EXPIRED',
    });
  }

  const status = err.statusCode || 500;
  const hide   = status >= 500 && process.env.NODE_ENV === 'production';
  if (status >= 500) console.error(err.stack || err);          /* full detail stays in the server log */
  res.status(status).json({
    success   : false,
    message   : hide ? 'Something went wrong on the server. Please try again.' : (err.message || 'Internal server error'),
    errorCode : hide ? null : (err.code || null),
  });

});

/* ══════════════════════════════════════════════════════════
   START SERVER
══════════════════════════════════════════════════════════ */
const PORT = process.env.PORT || 5000;

if (require.main !== module) { module.exports = app; return; }

const server = app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════╗
║         SCHOLAR ANALYTICS API                ║
╠══════════════════════════════════════════════╣
║  Status  : Running ✅                        ║
║  Port    : ${PORT}                              ║
║  Mode    : ${(process.env.NODE_ENV || 'development').padEnd(32)}║
║  URL     : http://localhost:${PORT}              ║
║  Support : dankibe1998@gmail.com             ║
╚══════════════════════════════════════════════╝
  `);
});

/* Handle unhandled promise rejections */
/* Read the design list into memory now, so the first teacher after a restart does not wait for it */
setTimeout(() => {
  try { require('./controllers/schemeController').designList().catch(() => {}); } catch (e) { /* not critical */ }
}, 3000);

/* A stray failed promise must not take the whole API down (a restart means a minute of "loading").
   It is logged instead; real crashes (uncaughtException) still restart the server. */
process.on('unhandledRejection', (err) => {
  console.error('Unhandled Rejection:', err && err.message ? err.message : err);
});

/* Handle uncaught exceptions */
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err.message);
  process.exit(1);
});