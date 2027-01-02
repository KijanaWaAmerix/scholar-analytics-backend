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

/* Across every shipped design: a sub-strand keeps notes that are about it and drops notes from its neighbours */
const designs = require('../data/curriculum');
const { keepRelevantNotes, lessonBelongs } = require('../utils/lessonContent');

test('notes are kept for their own sub-strand and dropped for the others, in every design', () => {
  let own = 0, ownKept = 0, cross = 0, leaked = 0;
  for (const d of Object.values(designs)) {
    const subs = (d.strands || []).flatMap((s) => s.sub_strands || []);
    const note = (b) => `${(b.outcomes || []).join('. ')}.\n\n${(b.experiences || []).join('. ')}.`;
    for (const a of subs) {
      if (note(a).length > 40) { own += 1; if (keepRelevantNotes(d, a, note(a)).kept > 0) ownKept += 1; }
      for (const b of subs) {
        if (a === b || note(b).length < 40) continue;
        cross += 1;
        if (keepRelevantNotes(d, a, note(b)).kept > 0) leaked += 1;
      }
    }
  }
  assert.ok(own > 100);
  assert.strictEqual(ownKept, own);                 /* nothing that belongs is thrown away */
  assert.ok(leaked / cross < 0.01, `${leaked} of ${cross} foreign blocks got through`);
});

test('water-hardness style mix-up: alloy text filed under another sub-strand is dropped', () => {
  const d = designs['grade8-integrated-science-design-2024'] || Object.values(designs).find((x) => /science/i.test(x.learning_area));
  const subs = d.strands.flatMap((s) => s.sub_strands);
  const a = subs[0];
  const foreign = subs.find((s) => s.id !== a.id && /cell|energy|fire/i.test(s.name));
  const foreignText = `${(foreign.outcomes || []).join('. ')}.\n\n${(foreign.experiences || []).join('. ')}.`;
  assert.strictEqual(keepRelevantNotes(d, a, foreignText).kept, 0);
});

test('a saved lesson about another sub-strand is flagged', () => {
  const d = Object.values(designs).find((x) => /science/i.test(x.learning_area));
  const subs = d.strands.flatMap((s) => s.sub_strands);
  const [a, b] = [subs[0], subs.find((s) => /cell/i.test(s.name)) || subs[5]];
  const lessonOf = (s) => ({ focus: s.name, outcomes: s.outcomes, development: [{ title: s.name, steps: s.experiences }] });
  assert.ok(lessonBelongs(d, a, lessonOf(a)));
  assert.ok(!lessonBelongs(d, a, lessonOf(b)));
});
