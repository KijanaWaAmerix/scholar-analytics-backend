/* Kenyan mobile numbers → +2547XXXXXXXX / +2541XXXXXXXX, or null when it cannot be one. */
const toKenyanMobile = (raw) => {
  let d = String(raw ?? '').replace(/[\s\-().]/g, '');
  if (!d) return null;
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('254')) d = d.slice(3);
  else if (d.startsWith('0')) d = d.slice(1);
  if (!/^[17]\d{8}$/.test(d)) return null;          /* 7xx xxx xxx (Safaricom, Airtel) or 1xx xxx xxx */
  return '+254' + d;
};
/* a parent field sometimes holds two numbers ("0722…/0733…"): the first valid one is used */
const firstKenyanMobile = (raw) => {
  for (const part of String(raw ?? '').split(/[\/,;]| and | na /i)) {
    const n = toKenyanMobile(part);
    if (n) return n;
  }
  return null;
};
module.exports = { toKenyanMobile, firstKenyanMobile };
