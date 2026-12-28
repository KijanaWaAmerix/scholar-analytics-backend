'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scrubText, scrubDeep } = require('../utils/scrubText');

test('Studocu stamps are removed from lesson text', () => {
  assert.equal(scrubText('Appreciate use of integers in real life situations. Page |.'), 'Appreciate use of integers in real life situations.');
  assert.equal(scrubText('Work out cubes by multiplication in real life situations Page | lOMoARcPSD|75135383.'), 'Work out cubes by multiplication in real life situations');
  assert.equal(scrubText('play creative games that involve integers. Scan to open on Studocu'), 'play creative games that involve integers.');
});

test('a whole design is cleaned at any depth, other text is untouched', () => {
  const d = scrubDeep({ strands: [{ sub_strands: [{ outcomes: ['a) Add. Page |.'], name: 'Integers' }] }] });
  assert.equal(d.strands[0].sub_strands[0].outcomes[0], 'a) Add.');
  assert.equal(d.strands[0].sub_strands[0].name, 'Integers');
  assert.equal(scrubText('Plain page 5 of the book'), 'Plain page 5 of the book');
});

test('other stamps and variants seen on copied curriculum PDFs', () => {
  const cases = {
    'Add. Downloaded by Jane Doe (jane@gmail.com) lOMoARcPSD|12345678': 'Add.',
    'x. Studocu is not sponsored or endorsed by any college or university': 'x.',
    'a Page | 12 b': 'a b',
    'Property of KICD. Not for sale': '',
    '© KICD 2024': '',
    'zero\u200bwidth': 'zerowidth',
    'Work out cubes. Page | lOMoARcPSD|75135383.\nb) next': 'Work out cubes.\nb) next',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(scrubText(from), to, from);
});

test('real wording with page numbers or a bar symbol is left alone', () => {
  for (const t of ['Read page 5 of the book', 'use the | symbol for absolute value', 'Page layout of a poster']) assert.equal(scrubText(t), t);
});

test('every design and notes file shipped with the app comes out clean', () => {
  const fs = require('fs'), path = require('path');
  const { SUSPECT } = require('../utils/scrubText');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.json') ? [path.join(d, e.name)] : []));
  const bad = [];
  const look = (n, f) => {
    if (typeof n === 'string') { if (SUSPECT.test(n)) bad.push(`${path.basename(f)}: ${n.slice(0, 60)}`); }
    else if (Array.isArray(n)) n.forEach((x) => look(x, f));
    else if (n && typeof n === 'object') Object.entries(n).forEach(([k, v]) => { if (k !== 'page' && k !== 'filePattern') look(v, f); });
  };
  walk(path.join(__dirname, '..', 'data')).forEach((f) => look(scrubDeep(JSON.parse(fs.readFileSync(f, 'utf8'))), f));
  assert.deepEqual(bad, []);
});
