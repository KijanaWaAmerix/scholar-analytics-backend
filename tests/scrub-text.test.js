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
