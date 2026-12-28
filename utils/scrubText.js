/* Text that download sites (Studocu) stamp onto copied curriculum PDFs ends up inside lessons:
   "Page |.", "Page | lOMoARcPSD|75135383.", "Scan to open on Studocu".
   It is removed here, once, so schemes, lesson plans and records of work never show it.
   Also repairs the one known lost word in the Grade 9 straight-line design. */
const JUNK = [
  /Downloaded by[^\n|]*?(?:\([^)\n]*\))?\s*lOMoARcPSD\s*\|?\s*\d*\.?/gi,
  /\bPage\s*\|\s*\d{1,3}\b\.?/gi,
  /\bPage\s*\|\s*(?:lOMoARcPSD\s*\|?\s*\d+)?\.?/gi,
  /lOMoARcPSD\s*\|?\s*\d*\.?/gi,
  /Scan to open on Studocu/gi,
  /Studocu is not sponsored or endorsed by any college or university\.?/gi,
  /\bStudocu\b/gi,
  /Property of (?:the )?KICD[^.\n]*\.?/gi,
  /\bNot for Sale\b\.?/gi,
  /(?:©|\(c\))\s*KICD\s*(?:20\d\d)?\.?/gi,
];
/* anything that tells us a text may carry a stamp (a quick test before the real clean-up) */
const SUSPECT = /Page\s*\||lOMoARcPSD|Studocu|Downloaded by|Property of|Not for Sale|KICD\s*(?:20\d\d)?\.?\s*$|©|\(c\)\s*KICD|[\u200b\ufeff\u00ad]|value of y when is zero/i;

const scrubText = (value) => {
  if (typeof value !== 'string') return value;
  let t = value;
  if (!SUSPECT.test(t)) return t;
  t = t.replace(/[\u200b\ufeff\u00ad]/g, '');
  JUNK.forEach((re) => { t = t.replace(re, ' '); });
  t = t.replace(/value of y when is zero/gi, 'value of y when x is zero');
  return t
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]+([,.;:])/g, '$1')
    .replace(/(^|\n)[ \t]+/g, '$1')
    .trim();
};

/* Same clean-up for every string inside a design (arrays and objects, any depth) */
const scrubDeep = (node) => {
  if (typeof node === 'string') return scrubText(node);
  if (Array.isArray(node)) return node.map(scrubDeep);
  if (node && typeof node === 'object') {
    const out = {};
    Object.keys(node).forEach((k) => { out[k] = scrubDeep(node[k]); });
    return out;
  }
  return node;
};

module.exports = { scrubText, scrubDeep, SUSPECT };
