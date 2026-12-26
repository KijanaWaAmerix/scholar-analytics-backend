/* Devices signed in to one account: up to MAX_DEVICES at once.
   A fourth login signs out the device that has been signed in the longest. */
const jwt = require('jsonwebtoken');
const MAX_DEVICES = Number(process.env.MAX_DEVICES) || 3;

/* "Chrome on Android", "Safari on iPhone" ... enough for an admin to recognise a device */
const deviceLabel = (ua = '') => {
  ua = String(ua);
  if (/ScholarAnalytics|; wv\)/i.test(ua)) return 'Scholar Analytics app (Android)';
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iPhone/iPad'
    : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux|X11/i.test(ua) ? 'Linux' : 'Unknown device';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
};

/* sessions that have not expired and were not ended by a password change */
const live = (user, now = Date.now()) => {
  const cut = user?.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() - 1000 : 0;
  return (user?.sessions || []).filter(s =>
    s && s.sid && new Date(s.expiresAt).getTime() > now && new Date(s.createdAt).getTime() >= cut);
};

/* does this token's sid belong to a signed-in device? (users from before this change still have one sessionId) */
const hasSession = (user, sid) => !!sid && (live(user).some(s => s.sid === sid) || user.sessionId === sid);

/* the list to store after adding a new device */
const withNew = (user, entry) => {
  const list = live(user).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  list.push(entry);
  return list.slice(-MAX_DEVICES);
};

const entryFor = (sid, token, req) => {
  const exp = jwt.decode(token)?.exp;
  return {
    sid,
    device   : deviceLabel(req?.headers?.['user-agent']),
    ip       : String(req?.ip || '').slice(0, 64),
    createdAt: new Date(),
    expiresAt: new Date(exp ? exp * 1000 : Date.now() + 2 * 86400000),
  };
};

module.exports = { MAX_DEVICES, deviceLabel, live, hasSession, withNew, entryFor };
