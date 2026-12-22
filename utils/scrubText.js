/* Text that download sites (Studocu) stamp onto copied curriculum PDFs ends up inside lessons:
   "Page |.", "Page | lOMoARcPSD|75135383.", "Scan to open on Studocu".
   It is removed here, once, so schemes, lesson plans and records of work never show it.
   Also repairs the one known lost word in the Grade 9 straight-line design. */
const JUNK = [
  /\bPage\s*\|\s*(?:lOMoARcPSD\s*\|\s*\d+)?\.?/gi,
  /lOMoARcPSD\s*\|\s*\d+\.?/gi,
  /Scan to open on Studocu/gi,
];

const scrubText = (value) => {
  if (typeof value !== 'string') return value;
  let t = value;
  if (!/Page\s*\||lOMoARcPSD|Studocu|value of y when is zero/i.test(t)) return t;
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

module.exports = { scrubText, scrubDeep };
