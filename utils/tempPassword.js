const crypto = require('crypto');

/* A readable one-time password (no look-alike letters), 10 characters, at least one capital, small letter and digit.
   crypto.randomInt: unpredictable. (The old "Reset1234" style had only 9000 possibilities.) */
const UP = 'ABCDEFGHJKLMNPQRSTUVWXYZ', LOW = 'abcdefghijkmnpqrstuvwxyz', NUM = '23456789';
const pick = (set) => set[crypto.randomInt(set.length)];

const tempPassword = () => {
  const chars = [pick(UP), pick(LOW), pick(NUM), pick(UP + LOW + NUM), pick(UP + LOW + NUM), pick(UP + LOW + NUM),
                 pick(UP + LOW + NUM), pick(UP + LOW + NUM), pick(LOW), pick(NUM)];
  for (let i = chars.length - 1; i > 0; i--) {                    /* shuffle */
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
};

module.exports = { tempPassword };
