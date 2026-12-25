/* Makes typed text safe to use inside a database pattern ("a.*" is searched as the letters, not as a pattern). */
module.exports = (v, max = 60) =>
  String(typeof v === 'string' ? v : '').slice(0, max).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
