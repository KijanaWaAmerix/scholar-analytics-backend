/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library (per class, per subject)
   File: backend/utils/libraryStore.js

   One small JSON file in the object store (Backblaze B2) for each
   school + class + subject:  library/<school>/<class>/<subject>.json

     { version, loans: [...], history: [...] }

   A loan is one book held by one student. A book (by title) can be
   held by at most two students at a time.

   Flow:  teacher gives the book  → status "issued"
          teacher sends it back   → status "return_pending"
          librarian checks it     → the student is cleared (kept in history)
                                    or sent back to "issued"

   Everything here works on plain objects, so it is easy to test.
═══════════════════════════════════════════════════════════ */

const crypto = require('crypto');

const MAX_HOLDERS = 2;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, status: 400, ...extra });

const keyOf = (title) =>
  String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim();

const emptyFile = () => ({ version: 0, loans: [], history: [] });

const normalise = (file) => {
  const f = file && typeof file === 'object' ? file : emptyFile();
  return {
    version: Number(f.version) || 0,
    loans  : Array.isArray(f.loans) ? f.loans : [],
    history: Array.isArray(f.history) ? f.history : [],
  };
};

/* Give one book to one or two students of the class */
const allocate = (file, { title, students, by }, now = new Date()) => {
  const f = normalise(file);
  const bookTitle = cleanTitle(title);
  const key = keyOf(bookTitle);
  if (bookTitle.length < 2 || !key) throw fail('TITLE', 'Write the name of the book.');
  if (bookTitle.length > 120) throw fail('TITLE', 'The book name is too long.');

  const list = Array.isArray(students) ? students : [];
  if (!list.length) throw fail('STUDENT', 'Choose the student.');
  if (list.length > MAX_HOLDERS) throw fail('FULL', `A book can be given to at most ${MAX_HOLDERS} students.`);
  const ids = new Set(list.map((s) => String(s.id)));
  if (ids.size !== list.length) throw fail('DUPLICATE', 'The same student was chosen twice.');

  const holders = f.loans.filter((l) => l.key === key);
  for (const s of list) {
    if (holders.some((l) => String(l.studentId) === String(s.id))) {
      throw fail('ALREADY_HAS', `${s.name} already has "${bookTitle}".`);
    }
  }
  if (holders.length + list.length > MAX_HOLDERS) {
    const names = holders.map((l) => l.studentName).join(' and ');
    throw fail('FULL', `"${bookTitle}" is already with ${names}. A book can be shared by ${MAX_HOLDERS} students at most.`, { holders: holders.map((l) => l.studentName) });
  }

  const made = list.map((s) => ({
    id: crypto.randomBytes(6).toString('hex'),
    title: bookTitle,
    key,
    studentId: String(s.id),
    studentName: String(s.name),
    status: 'issued',
    issuedOn: now.toISOString(),
    issuedBy: String(by.id),
    issuedByName: String(by.name),
  }));
  f.loans.push(...made);
  return { file: f, loans: made };
};

const find = (f, id) => {
  const loan = f.loans.find((l) => l.id === id);
  if (!loan) throw Object.assign(new Error('That loan was not found. It may already be cleared.'), { code: 'MISSING', status: 404 });
  return loan;
};

/* Teacher: the student has brought the book back, waiting for the librarian */
const requestReturn = (file, id, by, now = new Date()) => {
  const f = normalise(file);
  const loan = find(f, id);
  if (loan.status !== 'issued') throw fail('STATE', 'This book is already waiting for the librarian.');
  loan.status = 'return_pending';
  loan.returnSentOn = now.toISOString();
  loan.returnSentBy = String(by.id);
  loan.returnSentByName = String(by.name);
  return { file: f, loan };
};

/* Librarian: the book is back and checked, so the student is cleared */
const confirmReturn = (file, id, by, now = new Date()) => {
  const f = normalise(file);
  const loan = find(f, id);
  f.loans = f.loans.filter((l) => l.id !== id);
  const done = { ...loan, status: 'returned', returnedOn: now.toISOString(), checkedBy: String(by.id), checkedByName: String(by.name) };
  f.history.push(done);
  if (f.history.length > 500) f.history = f.history.slice(-500);
  return { file: f, loan: done };
};

/* Librarian: the book was not really returned (or is damaged) */
const rejectReturn = (file, id, note, now = new Date()) => {
  const f = normalise(file);
  const loan = find(f, id);
  if (loan.status !== 'return_pending') throw fail('STATE', 'This book is not waiting to be checked.');
  loan.status = 'issued';
  loan.rejectedOn = now.toISOString();
  loan.rejectNote = String(note || '').slice(0, 200);
  delete loan.returnSentOn; delete loan.returnSentBy; delete loan.returnSentByName;
  return { file: f, loan };
};

/* Teacher: given by mistake, take it back out (only while still "issued") */
const undo = (file, id, by, isAdmin = false) => {
  const f = normalise(file);
  const loan = find(f, id);
  if (loan.status !== 'issued') throw fail('STATE', 'Only the librarian can clear a book that was sent back.');
  if (!isAdmin && loan.issuedBy !== String(by.id)) throw fail('OWNER', 'Only the teacher who gave this book can undo it.');
  f.loans = f.loans.filter((l) => l.id !== id);
  return { file: f, loan };
};

/* Save with a version check. One save at a time per file inside this server;
   the version stops a stale copy from overwriting a newer one. */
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
  if (queues.get(key) && queues.size > 200) queues.clear();
  return result;
};

const keyFor = (school, cls, subject) => `library/${school}/${cls}/${subject}.json`;

module.exports = { MAX_HOLDERS, keyOf, emptyFile, normalise, allocate, requestReturn, confirmReturn, rejectReturn, undo, mutate, keyFor };
