/* Serves the web pages through this same server, so a phone needs only ONE address.
   Some mobile networks cannot reach the page host (vercel.app) but do reach this server.
   The pages are fetched from the real site on the server side (server to server always works)
   and handed on unchanged. Nothing is stored here except the big library files, in memory. */
const SITE_ORIGIN = (process.env.SITE_ORIGIN || 'https://scholar-analytics-frontend.vercel.app').replace(/\/+$/, '');
const TIMEOUT_MS  = 20 * 1000;
const CACHE_MAX   = 40 * 1024 * 1024;     /* bytes kept in memory */
const VENDOR_TTL  = 24 * 60 * 60 * 1000;  /* /vendor files never change for a given URL */

const cache = new Map();                   /* path -> { body, type, until } */
let cacheBytes = 0;

const remember = (key, body, type) => {
  if (body.length > 4 * 1024 * 1024 || cacheBytes + body.length > CACHE_MAX) return;
  const old = cache.get(key);
  if (old) cacheBytes -= old.body.length;
  cache.set(key, { body, type, until: Date.now() + VENDOR_TTL });
  cacheBytes += body.length;
};

/* headers that belong to the server's own API and would block the pages' scripts and fonts */
const API_ONLY_HEADERS = [
  'Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'Cross-Origin-Opener-Policy',
  'Cross-Origin-Resource-Policy', 'Cross-Origin-Embedder-Policy', 'Origin-Agent-Cluster',
];

const siteProxy = async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/api' || req.path.startsWith('/api/')) return next();
  /* '/' stays the JSON "API is running" check for monitors; browsers asking for a page get the site */
  if (req.path === '/' && !/text\/html/.test(req.headers.accept || '')) return next();

  const key = req.originalUrl;
  API_ONLY_HEADERS.forEach((h) => res.removeHeader(h));

  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) {
    res.set('Content-Type', hit.type).set('Cache-Control', 'public, max-age=86400');
    return res.status(200).send(req.method === 'HEAD' ? undefined : hit.body);
  }

  try {
    const up = await fetch(SITE_ORIGIN + key, {
      redirect: 'manual',
      headers: { accept: req.headers.accept || '*/*', 'accept-language': req.headers['accept-language'] || '' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    /* a redirect on the real site stays on this address */
    if (up.status >= 300 && up.status < 400 && up.headers.get('location')) {
      return res.redirect(up.status, up.headers.get('location').replace(SITE_ORIGIN, '') || '/');
    }

    const body = Buffer.from(await up.arrayBuffer());
    const type = up.headers.get('content-type') || 'application/octet-stream';
    res.status(up.status).set('Content-Type', type);
    const cc = up.headers.get('cache-control');
    if (cc) res.set('Cache-Control', cc);
    if (up.status === 200 && /^\/vendor\//.test(req.path)) remember(key, body, type);
    return res.send(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    console.error('Site proxy failed for', key, '-', err.message);
    return res.status(502).type('text/plain').send('The page could not be loaded just now. Please reload in a few seconds.');
  }
};

module.exports = { siteProxy, SITE_ORIGIN };
