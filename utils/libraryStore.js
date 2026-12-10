/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library (per class, per subject)
   File: backend/utils/libraryStore.js

   One small JSON file in the object store (Backblaze B2) for each
   school + class + subject:   library/<school>/<class>/<subject>.json

     { version, batches: [ batch ] }

   The librarian ISSUES BOOKS: a book name and a count
     "Scholar Maths Grade 7 — 35 books"
   The teacher GIVES a book to one or two learners and WRITES THE BOOK
   NUMBER from the book itself (for example MAT 24/2025). Two learners can
   share one book number. The number of different book numbers given can
   never be more than the count issued.
   At the end of the year the teacher TICKS the books that came back; the
   librarian checks them (RECEIVE) and can print or download the list of
   learners who did not return their books. That list is the "lost" list.

   Loan status:  out → pending (teacher ticked it) → returned (librarian)

   Everything here works on plain objects, so it is easy to test.
═══════════════════════════════════════════════════════════ */

const crypto = require('crypto');

const MAX_HOLDERS = 2;
const MAX_COUNT   = 1000;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, status: 400, ...extra });
const missing = (message) => Object.assign(new Error(message), { code: 'MISSING', status: 404 });

const keyOf = (title) =>
  String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const cleanTitle = (title) => String(title || '').replace(/\s+/g, ' ').trim();

/* "mat 24 / 2025" and "MAT 24/2025" are the same book */
const cleanCode = (code) => String(code || '').replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim().toUpperCase();

const emptyFile = () => ({ version: 0, batches: [] });

const normalise = (file) => {
  const f = file && typeof file === 'object' ? file : emptyFile();
  return { version: Number(f.version) || 0, batches: Array.isArray(f.batches) ? f.batches : [] };
};

const findBatch = (f, id) => {
  const b = f.batches.find((x) => x.id === id);
  if (!b) throw missing('That book batch was not found.');
  return b;
};

const codesIn = (batch) => new Set(batch.loans.map((l) => l.code));

const parseCount = (count) => {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT) throw fail('COUNT', `Write how many books are issued (1 to ${MAX_COUNT}).`);
  return n;
};

/* Librarian: issue books to a class. Issuing the same book again adds to its count. */
const issue = (file, { title, count, by }, now = new Date()) => {
  const f = normalise(file);
  const bookTitle = cleanTitle(title);
  const key = keyOf(bookTitle);
  if (bookTitle.length < 2 || !key) throw fail('TITLE', 'Write the name of the book.');
  if (bookTitle.length > 120) throw fail('TITLE', 'The book name is too long.');
  const n = parseCount(count);

  let batch = f.batches.find((b) => b.key === key && !b.closedOn);
  if (batch) {
    if (batch.count + n > MAX_COUNT) throw fail('COUNT', `At most ${MAX_COUNT} books in one batch.`);
    batch.count += n;
  } else {
    batch = {
      id: crypto.randomBytes(5).toString('hex'),
      title: bookTitle, key, count: n,
      issuedOn: now.toISOString(),
      issuedBy: String(by.id), issuedByName: String(by.name),
      loans: [],
    };
    f.batches.push(batch);
  }
  return { file: f, batch, added: n };
};

/* Librarian: correct the count (never below the numbers already given out) */
const setCount = (file, { batchId, count }) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const n = parseCount(count);
  const used = codesIn(batch).size;
  if (n < used) throw fail('COUNT', `${used} different book numbers have already been given out, so the count cannot be less than ${used}.`);
  batch.count = n;
  return { file: f, batch };
};

/* Teacher: give a book (with its written number) to one or two learners */
const give = (file, { batchId, students, code, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const no = cleanCode(code);
  if (no.length < 1) throw fail('CODE', 'Write the number printed on the book.');
  if (no.length > 24) throw fail('CODE', 'The book number is too long.');

  const list = Array.isArray(students) ? students : [];
  if (!list.length) throw fail('STUDENT', 'Choose the learner.');
  if (list.length > MAX_HOLDERS) throw fail('FULL', `A book can be given to at most ${MAX_HOLDERS} learners.`);
  if (new Set(list.map((s) => String(s.id))).size !== list.length) throw fail('DUPLICATE', 'The same learner was chosen twice.');

  for (const s of list) {
    const has = batch.loans.find((l) => l.studentId === String(s.id) && l.status !== 'returned');
    if (has) throw fail('ALREADY_HAS', `${s.name} already has ${has.code}.`);
  }

  const holders = batch.loans.filter((l) => l.code === no && l.status !== 'returned');
  if (holders.length + list.length > MAX_HOLDERS) {
    const names = holders.map((l) => l.studentName).join(' and ');
    throw fail('FULL', `${no} is already with ${names}. A book can be shared by ${MAX_HOLDERS} learners at most.`, { holders: holders.map((l) => l.studentName) });
  }
  if (!codesIn(batch).has(no) && codesIn(batch).size >= batch.count) {
    throw fail('ALL_GIVEN', `All ${batch.count} books issued by the librarian have been given out. Ask the librarian to issue more.`);
  }

  const made = list.map((s) => ({
    id: crypto.randomBytes(6).toString('hex'),
    code: no, studentId: String(s.id), studentName: String(s.name),
    status: 'out',
    givenOn: now.toISOString(), givenBy: String(by.id), givenByName: String(by.name),
  }));
  batch.loans.push(...made);
  return { file: f, loans: made, batch };
};

const findLoan = (batch, id) => {
  const l = batch.loans.find((x) => x.id === id);
  if (!l) throw missing('That entry was not found.');
  return l;
};

/* Teacher: given by mistake, remove it (only while the book is still out) */
const undo = (file, { batchId, loanId, by, isAdmin }) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const loan = findLoan(batch, loanId);
  if (loan.status !== 'out') throw fail('STATE', 'Only the librarian can clear a book that was sent back.');
  if (!isAdmin && loan.givenBy !== String(by.id)) throw fail('OWNER', 'Only the teacher who gave this book can undo it.');
  batch.loans = batch.loans.filter((l) => l !== loan);
  return { file: f };
};

/* Teacher: tick the books (and the learners) that were returned */
const sendBack = (file, { batchId, loanIds, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const ids = (loanIds || []).map(String);
  if (!ids.length) throw fail('PICK', 'Tick the learners who returned their books.');
  const loans = ids.map((id) => findLoan(batch, id)).filter((l) => l.status === 'out');
  if (!loans.length) throw fail('STATE', 'These books are already waiting for the librarian.');
  loans.forEach((l) => { l.status = 'pending'; l.sentOn = now.toISOString(); l.sentBy = String(by.id); l.sentByName = String(by.name); });
  return { file: f, sent: loans.length };
};

/* Librarian: books are back and checked. The learners are cleared. */
const receive = (file, { batchId, loanIds, by }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const ids = (loanIds || []).map(String);
  if (!ids.length) throw fail('PICK', 'Tick the books you have received.');
  const loans = ids.map((id) => findLoan(batch, id)).filter((l) => l.status !== 'returned');
  if (!loans.length) throw fail('STATE', 'Those books are already received.');
  loans.forEach((l) => { l.status = 'returned'; l.returnedOn = now.toISOString(); l.checkedBy = String(by.id); l.checkedByName = String(by.name); });
  return { file: f, received: loans.length, batch };
};

/* Librarian: it was ticked, but the book did not come back */
const reject = (file, { batchId, loanIds, note }, now = new Date()) => {
  const f = normalise(file);
  const batch = findBatch(f, batchId);
  const loans = (loanIds || []).map((id) => findLoan(batch, String(id))).filter((l) => l.status === 'pending');
  if (!loans.length) throw fail('STATE', 'None of these is waiting to be checked.');
  loans.forEach((l) => {
    l.status = 'out'; l.rejectNote = String(note || '').slice(0, 200); l.rejectedOn = now.toISOString();
    delete l.sentOn; delete l.sentBy; delete l.sentByName;
  });
  return { file: f, rejected: loans.length };
};

/* The counts the librarian wants: issued versus given versus returned */
const summarize = (batch) => {
  const count = (s) => batch.loans.filter((l) => l.status === s).length;
  const given = codesIn(batch).size;
  const stillOut = batch.loans.filter((l) => l.status !== 'returned');
  return {
    issued: batch.count,
    given,
    notGiven: Math.max(0, batch.count - given),
    learners: batch.loans.length,
    out: count('out'),
    pending: count('pending'),
    returned: count('returned'),
    notReturned: stillOut.length,
  };
};

/* The list of learners who still have books (the lost / not returned list) */
const notReturned = (batch) =>
  batch.loans.filter((l) => l.status !== 'returned')
    .sort((a, b) => a.studentName.localeCompare(b.studentName))
    .map((l) => ({ code: l.code, studentName: l.studentName, givenOn: l.givenOn, status: l.status }));

/* Rows for a printed list */
const sheetRows = (batch) =>
  batch.loans.slice().sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }) || a.studentName.localeCompare(b.studentName))
    .map((l) => ({ code: l.code, studentName: l.studentName, givenOn: l.givenOn, status: l.status, returnedOn: l.returnedOn || '' }));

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
const snapshotKey = (school, name) => `library-saved/${school}/${name}.json`;

module.exports = {
  MAX_HOLDERS, MAX_COUNT, keyOf, cleanCode, emptyFile, normalise,
  issue, setCount, give, undo, sendBack, receive, reject, summarize, notReturned, sheetRows, mutate, keyFor, snapshotKey,
};
