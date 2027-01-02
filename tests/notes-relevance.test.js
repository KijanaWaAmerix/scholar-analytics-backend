const test = require('node:test');
const assert = require('node:assert');
const { matchNotes, noteItems, joinWrapped } = require('../utils/lessonContent');

const notes = [
  'Water hardness\nHard water contains dissolved calcium and magnesium salts. Soft water lathers easily with soap.',
  'Softening hard water\nTemporary hard water is softened by boiling. Permanent hard water is softened by adding washing soda.',
  'Alloys\nPure metals consist of a single type of atom. Alloyed metals are combinations of pure metals, with a physical structure and methods of mixing.',
].join('\n\n');

test('a block that shares only one word with the topic is not used', () => {
  const m = matchNotes(notes, 'Hard and soft water and methods of softening temporary hard water');
  assert.ok(m.text.includes('Temporary hard water'));
  assert.ok(!/alloy/i.test(m.text));
});

test('nothing is returned when no block really matches', () => {
  assert.strictEqual(matchNotes(notes, 'Photosynthesis in green plants methods').text, '');
});

test('lines wrapped in the middle of a sentence are joined', () => {
  const wrapped = 'Pure metals consist of a single type of atom and exhibit a uniform structure,\n- making them single-phase and easy to describe in class.';
  assert.strictEqual(joinWrapped(wrapped).split('\n').length, 1);
  assert.strictEqual(noteItems(wrapped).length, 1);
});
