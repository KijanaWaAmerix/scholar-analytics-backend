/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library (per class, per subject)
   File: backend/utils/libraryStore.js

   One small JSON file in the object store (Backblaze B2) for each
   school + class + subject:   library/<school>/<class>/<subject>.json

     { version, batches: [ batch ] }

   The librarian ISSUES A BATCH of numbered books to a class:
     "Top Scholar Maths — 35 books — MAT 1/2023 … MAT 35/2023"

   The teacher GIVES a numbered copy to one or two learners.
   The teacher SENDS BACK copies; the librarian RECEIVES them by number.
   A copy that is received clears its learners from the app (kept in the
   copy's past list). A copy can be shared by two learners at most.

   Copy status:
     issued         with the teacher, nobody holds it yet
     allocated      one or two learners hold it
     return_pending the teacher sent it back, the librarian has not checked it
     received       the librarian has it back

   Everything here works on plain objects, so it is easy to test.
═══════════════════════════════════════════════════════════ */

const crypto = require('crypto');

const MAX_HOLDERS = 2;
const MAX_COPIES  = 500;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, status: 400, ...extra });
const missing = (message) => Object.assign(new Error(message), { code: 'MISSING', status: 404 });

const keyOf = (title) =>
  String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim();

const emptyFile = () => ({ version: 0, batches: [] });

const normalise = (file) => {
  const f = file && typeof file === 'object' ? file : emptyFile();
  return { version: Number(f.version) || 0, batches: Array.isArray(f.batches) ? f.batches : [] };
};

/* "MAT 24/2023" — a prefix, a running number and an optional year */
const numberText = (prefix, n, year) => `${prefix} ${n}${year ? `/${year}` : ''}`;

const makeNumbers = ({ prefix, year, from, to, numbers }) => {
  if (Array.isArray(numbers) && numbers.length) {
    const list = numbers.map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (list.some((x) => x.length > 24)) throw fail('NUMBER', 'A book number is too long.');
    return list;
  }
  const pre = String(prefix || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(pre)) throw fail('NUMBER', 'Write the book code, for example MAT.');
  const yr = String(year || '').trim();
  if (yr && !/^\d{4}$/.test(yr)) throw fail('NUMBER', 'The year must be 4 digits, for example 2023.');
  const a = Number(from), b = Number(to);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a) throw fail('NUMBER', 'Write the first and last book number.');
  if (b - a + 1 > MAX_COPIES) throw fail('NUMBER', `At most ${MAX_COPIES} books at a time.`);
  const out = [];
  for (let n = a; n <= b; n++) out.push(numberText(pre, n, yr));
  return out;
};

const numKey = (no) => String(no).toUpperCase().replace(/\s+/g, ' ');

const newCopy = (no) => ({ no, status: 'issued', holders: [], past: [] });

const status = (copy) => (copy.holders.length ? 'allocated' : 'issued');

const findBatch = (f, id) => {
  const b = f.batches.find((x) => x.id === id);
  if (!b) throw missing('That book batch was not found.');
  return b;
};
const findCopy = (b, no) => {
  const c = b.copies.find((x) => numKey(x.no) === numKey(no));
  if (!c) throw missing(`Book ${no} is not in this batch.`);
  return c;
};

/* Librarian: issue books to a class. If the same title is still out, the new copies join it. */
const issueBatch = (file, { title, numbers, by }, now = new Date()) => {
  const f = normalise(file);
  const bookTitle = cleanTitle(title);
  const key = keyOf(bookTitle);
  if (bookTitle.length < 2 || !key) throw fail('TITLE', 'Write the name of the book.');
  if (bookTitle.length > 120) throw fail('TITLE', 'The book name is too long.');
  const list = makeNumbers(numbers);
  if (new Set(list.map(numKey)).size !== list.length) throw fail('DUPLICATE', 'The same book number appears twice.');

  let batch = f.batches.find((b) => b.key === key && !b.completedOn);
  if (batch) {
    const have = new Set(batch.copies.map((c) => numKey(c.no)));
    const clash = list.filter((x) => have.has(numKey(x)));
    if (clash.length) throw fail('DUPLICATE', `Already issued: ${clash.slice(0, 5).join(', ')}.`);
    if (batch.copies.length + list.length > MAX_COPIES) throw fail('NUMBER', `At most ${MAX_COPIES} books in one batch.`);
    batch.copies.push(...list.map(newCopy));
  } else {
    batch = {
      id: crypto.randomBytes(5).toString('hex'),
      title: bookTitle, key,
      issuedOn: now.toISOString(),
      issuedBy: String(by.id), issuedByName: String(by.name),
      copies: list.map(newCopy),
    };
    f.batches.push(batch);
  }
  return { file: f, batch, added: list.length };
};

const addCopies = (file, { batchId, numbers }) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const list = makeNumbers(numbers);
  const have = new Set(batch.copies.map((c) => numKey(c.no)));
  const clash = list.filter((x) => have.has(numKey(x)));
  if (clash.length) throw fail('DUPLICATE', `Already issued: ${clash.slice(0, 5).join(', ')}.`);
  if (batch.copies.length + list.length > MAX_COPIES) throw fail('NUMBER', `At most ${MAX_COPIES} books in one batch.`);
  batch.copies.push(...list.map(newCopy));
  delete batch.completedOn;
  return { file: f, batch };
};

/* Librarian: a copy was issued by mistake (only while nobody holds it) */
const removeCopy = (file, { batchId, no }) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const copy = findCopy(batch, no);
  if (copy.holders.length || copy.status === 'return_pending') throw fail('STATE', 'Learners still hold this book. Receive it first.');
  batch.copies = batch.copies.filter((c) => c !== copy);
  if (!batch.copies.length) f.batches = f.batches.filter((b) => b !== batch);
  return { file: f };
};

const numericTail = (no) => Number((String(no).match(/(\d+)(?:\s*\/\s*\d{4})?\s*$/) || [])[1]) || 0;

/* Teacher: give a copy to one or two learners. With no copy number, the next free copy is used. */
const give = (file, { batchId, students, copyNo, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  if (batch.completedOn) throw fail('STATE', 'All books of this batch are already back with the librarian.');

  const list = Array.isArray(students) ? students : [];
  if (!list.length) throw fail('STUDENT', 'Choose the learner.');
  if (list.length > MAX_HOLDERS) throw fail('FULL', `A book can be given to at most ${MAX_HOLDERS} learners.`);
  if (new Set(list.map((s) => String(s.id))).size !== list.length) throw fail('DUPLICATE', 'The same learner was chosen twice.');

  for (const s of list) {
    const has = batch.copies.find((c) => c.holders.some((h) => h.studentId === String(s.id)));
    if (has) throw fail('ALREADY_HAS', `${s.name} already has ${has.no}.`);
  }

  let copy;
  if (copyNo) {
    copy = findCopy(batch, copyNo);
  } else {
    copy = batch.copies
      .filter((c) => c.status === 'issued' && !c.holders.length)
      .sort((a, b) => numericTail(a.no) - numericTail(b.no))[0];
    if (!copy) throw fail('NONE_FREE', 'There is no free copy left. All books of this batch are with learners.');
  }
  if (copy.status === 'return_pending' || copy.status === 'received') throw fail('STATE', `${copy.no} has been sent back to the librarian.`);
  if (copy.holders.length + list.length > MAX_HOLDERS) {
    const names = copy.holders.map((h) => h.studentName).join(' and ');
    throw fail('FULL', `${copy.no} is already with ${names}. A book can be shared by ${MAX_HOLDERS} learners at most.`, { holders: copy.holders.map((h) => h.studentName) });
  }

  list.forEach((s) => copy.holders.push({
    studentId: String(s.id), studentName: String(s.name),
    givenOn: now.toISOString(), givenBy: String(by.id), givenByName: String(by.name),
  }));
  copy.status = 'allocated';
  return { file: f, copy, batch };
};

/* Teacher: take a learner off a copy that was given by mistake */
const undoGive = (file, { batchId, no, studentId, by, isAdmin }) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const copy = findCopy(batch, no);
  if (copy.status !== 'allocated') throw fail('STATE', 'Only the librarian can clear a book that was sent back.');
  const h = copy.holders.find((x) => x.studentId === String(studentId));
  if (!h) throw missing('That learner does not hold this book.');
  if (!isAdmin && h.givenBy !== String(by.id)) throw fail('OWNER', 'Only the teacher who gave this book can undo it.');
  copy.holders = copy.holders.filter((x) => x !== h);
  copy.status = status(copy);
  return { file: f, copy };
};

/* Teacher: these copies are being taken back to the librarian (given or unused) */
const sendBack = (file, { batchId, numbers, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const list = (numbers || []).map(String);
  if (!list.length) throw fail('NUMBER', 'Choose the books to send back.');
  const copies = list.map((no) => findCopy(batch, no));
  const todo = copies.filter((c) => c.status === 'issued' || c.status === 'allocated');
  if (!todo.length) throw fail('STATE', 'These books are already waiting for the librarian.');
  todo.forEach((c) => {
    c.status = 'return_pending';
    c.sentOn = now.toISOString(); c.sentBy = String(by.id); c.sentByName = String(by.name);
  });
  return { file: f, sent: todo.length };
};

/* Librarian: the books are physically back and counted. The learners are cleared. */
const receive = (file, { batchId, numbers, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const list = (numbers || []).map(String);
  if (!list.length) throw fail('NUMBER', 'Tick the books you have received.');
  const copies = list.map((no) => findCopy(batch, no)).filter((c) => c.status !== 'received');
  if (!copies.length) throw fail('STATE', 'Those books are already received.');
  copies.forEach((c) => {
    c.past = [...(c.past || []), {
      holders: c.holders.map((h) => ({ studentId: h.studentId, studentName: h.studentName, givenOn: h.givenOn })),
      receivedOn: now.toISOString(), receivedBy: String(by.id), receivedByName: String(by.name),
    }].slice(-10);
    c.holders = [];
    c.status = 'received';
    c.receivedOn = now.toISOString();
    delete c.sentOn; delete c.sentBy; delete c.sentByName;
  });
  if (batch.copies.every((c) => c.status === 'received')) batch.completedOn = now.toISOString();
  return { file: f, received: copies.length, batch };
};

/* Librarian: the teacher said it was returned, but it was not (or it is damaged) */
const reject = (file, { batchId, numbers, note }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const copies = (numbers || []).map((no) => findCopy(batch, no)).filter((c) => c.status === 'return_pending');
  if (!copies.length) throw fail('STATE', 'None of these books is waiting to be checked.');
  copies.forEach((c) => {
    c.status = status(c);
    c.rejectNote = String(note || '').slice(0, 200);
    c.rejectedOn = now.toISOString();
    delete c.sentOn; delete c.sentBy; delete c.sentByName;
  });
  return { file: f, rejected: copies.length };
};

/* The counts the librarian wants: issued versus returned */
const summarize = (batch) => {
  const c = batch.copies;
  const count = (s) => c.filter((x) => x.status === s).length;
  return {
    total: c.length,
    free: count('issued'),
    allocated: count('allocated'),
    learners: c.reduce((n, x) => n + (x.status === 'allocated' || x.status === 'return_pending' ? x.holders.length : 0), 0),
    pending: count('return_pending'),
    received: count('received'),
    outstanding: c.length - count('received'),
  };
};

/* Save with a version check. One save at a time per file inside this server. */
const queues = new Map();
const mutate = async (store, key, change) => {
  const prev = queues.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    const current = normalise(await store.getJson(key));
    const out = change(current);
    out.file.version = current.version + 1;
    await store.putJson(key, out.file);
    return out;
  });
  queues.set(key, run.catch(() => {}));
  const result = await run;
  if (queues.size > 200) queues.clear();
  return result;
};

const keyFor = (school, cls, subject) => `library/${school}/${cls}/${subject}.json`;

module.exports = {
  MAX_HOLDERS, MAX_COPIES, keyOf, emptyFile, normalise, makeNumbers,
  issueBatch, addCopies, removeCopy, give, undoGive, sendBack, receive, reject, summarize, mutate, keyFor,
};
