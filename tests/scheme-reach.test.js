'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateScheme } = require('../utils/schemeScheduler');

const design = {
lessons_per_week: 5,
strands: [
  { id: '1', name: 'A', sub_strands: [{ id: '1.1', name: 'One', lessons: 10 }, { id: '1.2', name: 'Two', lessons: 10 }] },
  { id: '2', name: 'B', sub_strands: [{ id: '2.1', name: 'Three', lessons: 10 }] },
],
};
/* two plain weeks, Mon 2027-01-04 to Fri 2027-01-15: 10 slots */
const base = { design, startSubStrand: '1.1', endSubStrand: '2.1', termStart: '2027-01-04', termEnd: '2027-01-15' };

test('too long: shortBy and a reach suggestion', () => {
  const r = generateScheme(base);
  assert.equal(r.summary.fits, false);
  assert.equal(r.summary.lessonsPlaced, 10);
  assert.equal(r.summary.shortBy, 20);
  assert.equal(r.summary.reach.subStrandId, '1.1'); assert.equal(r.summary.reach.lessonInSubStrand, 10); assert.equal(r.summary.reach.lessonsPlaced, 10);
});

test('extra lessons per week add real slots', () => {
  const r = generateScheme({ ...base, extraPerWeek: 5 });
  assert.equal(r.summary.slotsAvailable, 20);
  assert.equal(r.summary.reach.subStrandId, '1.2'); assert.equal(r.summary.reach.lessonInSubStrand, 10); assert.equal(r.summary.reach.lessonsPlaced, 20);
  assert.equal(r.rows.filter((x) => x.extra).length, 10);
});

test('extra lessons are never put on holidays or in half term', () => {
  const r = generateScheme({ ...base, extraPerWeek: 3, holidays: ['2027-01-05'] });
  assert.equal(r.rows.filter((x) => x.date === '2027-01-05').length, 0);
});

test('squeeze places every lesson, in order, sharing periods', () => {
  const r = generateScheme({ ...base, squeeze: true });
  const lessons = r.rows.filter((x) => x.type === 'LESSON');
  assert.equal(r.summary.lessonsPlaced, 30);
  assert.equal(r.summary.fits, true);
  assert.equal(r.summary.squeezed, true);
  assert.deepEqual(lessons.map((x) => x.lessonNo), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.ok(lessons.every((x) => x.squeezed));
  const dates = lessons.map((x) => x.date);
  assert.deepEqual([...dates].sort(), dates);
  assert.equal(new Set(lessons.map((x) => x.date)).size, 10);
});

test('squeeze does nothing when the lessons already fit', () => {
  const r = generateScheme({ ...base, endSubStrand: '1.1', squeeze: true });
  assert.equal(r.summary.squeezed, false);
  assert.equal(r.rows.filter((x) => x.type === 'LESSON').length, 10);
});
