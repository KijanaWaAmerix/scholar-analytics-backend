'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { auditOne } = require('../controllers/schemeController');

const sub = (id, o = {}) => ({ id, name: 'S' + id, lessons: 3, outcomes: ['a', 'b'], experiences: ['x'], key_inquiry_questions: ['q'],
  core_competencies: ['c'], values: ['v'], pcis: ['p'], resources: ['r'], assessment: ['t'], ...o });

test('a complete design is good', () => {
  const a = auditOne('k', { grade: 7, learning_area: 'Math', strands: [{ name: 'A', sub_strands: [sub('1.1'), sub('1.2')] }] });
  assert.equal(a.status, 'good');
  assert.equal(a.subStrands, 2);
  assert.equal(a.lessons, 6);
});

test('missing sections are counted and named', () => {
  const a = auditOne('k', { grade: 7, learning_area: 'Math', strands: [{ name: 'A', sub_strands: [sub('1.1', { values: [] }), sub('1.2', { values: [], pcis: [''] }), sub('1.3')] }] });
  const values = a.sections.find((s) => s.field === 'values');
  assert.equal(values.missing, 2);
  assert.equal(values.level, 'missing');
  assert.deepEqual(values.examples, ['1.1 S1.1', '1.2 S1.2']);
  assert.equal(a.sections.find((s) => s.field === 'pcis').missing, 1);
  assert.equal(a.status, 'poor');
});

test('a design with no sub-strands is missing', () => {
  assert.equal(auditOne('k', { grade: 7, strands: [] }).status, 'missing');
});
