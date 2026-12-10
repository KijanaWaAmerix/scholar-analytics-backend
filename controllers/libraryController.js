/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library controller
   File: backend/controllers/libraryController.js

   Librarian: issues books (a name and a count) to a class, receives them
              back, prints the lists and the not-returned list.
   Teacher / admin: writes each book's number as he gives it to one or two
              learners, and ticks the books that came back.
   Every file path is built here from the signed-in school.
═══════════════════════════════════════════════════════════ */

const mongoose = require('mongoose');
const Class    = require('../models/Class');
const Subject  = require('../models/Subject');
const Student  = require('../models/Student');
const { getObjectStore } = require('../utils/objectStore');
const lib = require('../utils/libraryStore');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const who  = (req) => ({ id: String(req.user._id), name: req.user.fullName || 'Staff' });

const store = (res) => {
  try { return getObjectStore(); } catch (e) { /* falls through */ }
  res.status(503).json({ success: false, message: 'The library storage is not set up yet.' });
  return null;
};

const fail = (res, err, next) => {
  if (err && err.status) return res.status(err.status).json({ success: false, code: err.code, message: err.message, holders: err.holders });
  return next(err);
};

/* The class and subject must both belong to this school, and the subject to that class */
const scope = async (req, res) => {
  const { classId, subjectId } = req.params;
  if (!isId(classId) || !isId(subjectId)) {
    res.status(400).json({ success: false, message: 'Choose a class and a subject.' });
    return null;
  }
  const [cls, subject] = await Promise.all([
    Class.findOne({ _id: classId, school: req.user.school }).select('name').lean(),
    Subject.findOne({ _id: subjectId, school: req.user.school, class: classId }).select('name').lean(),
  ]);
  if (!cls || !subject) {
    res.status(404).json({ success: false, message: 'Class or subject not found in your school.' });
    return null;
  }
  return { cls, subject, key: lib.keyFor(req.user.school, classId, subjectId) };
};

const view = (batch) => ({ ...batch, summary: lib.summarize(batch) });

/* ───── Librarian: classes and subjects to choose from ───── */
exports.options = async (req, res, next) => {
  try {
    const [classes, subjects] = await Promise.all([
      Class.find({ school: req.user.school }).select('name').sort({ name: 1 }).lean(),
      Subject.find({ school: req.user.school }).select('name class').sort({ name: 1 }).lean(),
    ]);
    res.json({
      success: true,
      classes: classes.map((c) => ({
        id: String(c._id), name: c.name,
        subjects: subjects.filter((s) => String(s.class) === String(c._id)).map((s) => ({ id: String(s._id), name: s.name })),
      })),
    });
  } catch (err) { fail(res, err, next); }
};

/* ───── Librarian: everything issued, in every class ───── */
exports.overview = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const keys = (await objects.list(`library/${req.user.school}/`, 1000)).filter((k) => k.endsWith('.json'));
    const [classes, subjects] = await Promise.all([
      Class.find({ school: req.user.school }).select('name').lean(),
      Subject.find({ school: req.user.school }).select('name').lean(),
    ]);
    const cn = Object.fromEntries(classes.map((c) => [String(c._id), c.name]));
    const sn = Object.fromEntries(subjects.map((s) => [String(s._id), s.name]));
    const files = await Promise.all(keys.map((k) => objects.getJson(k).catch(() => null)));

    const batches = [];
    keys.forEach((k, i) => {
      const [, , classId, rest] = k.split('/');
      const subjectId = String(rest || '').replace(/\.json$/, '');
      lib.normalise(files[i]).batches.forEach((b) => batches.push({
        ...view(b), classId, subjectId,
        className: cn[classId] || 'Class', subjectName: sn[subjectId] || 'Subject',
      }));
    });
    batches.sort((a, b) => (b.summary.pending > 0) - (a.summary.pending > 0)
      || String(a.className).localeCompare(b.className) || String(a.title).localeCompare(b.title));
    res.json({ success: true, pending: batches.reduce((n, b) => n + b.summary.pending, 0), batches });
  } catch (err) { fail(res, err, next); }
};

/* ───── Librarian: issue books to a class (a name and a count) ───── */
exports.issue = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.issue(file, { title: req.body.title, count: req.body.count, by: who(req) }));
    res.status(201).json({ success: true, message: `${out.added} books issued to ${sc.cls.name} ${sc.subject.name}.`, batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

exports.setCount = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.setCount(file, { batchId: req.params.batchId, count: req.body.count }));
    res.json({ success: true, message: 'Count updated.', batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

/* ───── Librarian: books are back and checked / not really back ───── */
exports.receive = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.receive(file, { batchId: req.params.batchId, loanIds: req.body.loanIds, by: who(req) }));
    const s = lib.summarize(out.batch);
    res.json({ success: true, message: `${out.received} received. ${s.returned} of ${s.learners} learners have returned their books.`, batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

exports.reject = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.reject(file, { batchId: req.params.batchId, loanIds: req.body.loanIds, note: req.body.note }));
    res.json({ success: true, message: 'Sent back to the teacher.' });
  } catch (err) { fail(res, err, next); }
};

/* ───── Teacher: the books issued to this class and subject ───── */
exports.getShelf = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const file = lib.normalise(await objects.getJson(sc.key));
    res.json({ success: true, class: sc.cls.name, subject: sc.subject.name, maxHolders: lib.MAX_HOLDERS, batches: file.batches.map(view) });
  } catch (err) { fail(res, err, next); }
};

/* POST .../batches/:batchId/give   body: { studentIds: [one or two], code } */
exports.give = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const ids = Array.isArray(req.body.studentIds) ? req.body.studentIds.map(String) : [];
    if (!ids.length || !ids.every(isId)) return res.status(400).json({ success: false, message: 'Choose the learner.' });
    if (ids.length > lib.MAX_HOLDERS) return res.status(400).json({ success: false, message: `A book can be given to at most ${lib.MAX_HOLDERS} learners.` });

    const found = await Student.find({ _id: { $in: ids }, school: req.user.school, class: req.params.classId }).select('fullName').lean();
    if (found.length !== new Set(ids).size) return res.status(400).json({ success: false, message: 'Every learner must be in this class.' });
    const students = ids.map((id) => ({ id, name: found.find((s) => String(s._id) === id).fullName }));

    const out = await lib.mutate(objects, sc.key, (file) => lib.give(file, { batchId: req.params.batchId, students, code: req.body.code, by: who(req) }));
    res.status(201).json({ success: true, message: `${out.loans[0].code} given.`, loans: out.loans });
  } catch (err) { fail(res, err, next); }
};

exports.undo = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.undo(file, { batchId: req.params.batchId, loanId: req.body.loanId, by: who(req), isAdmin: req.user.role === 'admin' }));
    res.json({ success: true, message: 'Removed.' });
  } catch (err) { fail(res, err, next); }
};

exports.sendBack = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.sendBack(file, { batchId: req.params.batchId, loanIds: req.body.loanIds, by: who(req) }));
    res.json({ success: true, message: `${out.sent} sent to the librarian to check.` });
  } catch (err) { fail(res, err, next); }
};

/* ───── Printed lists. The soft copy is saved in B2 and can be opened again any time. ─────
   POST .../batches/:batchId/snapshot   body: { kind: 'issued' | 'lost' }  (librarian, teacher, admin)
   The list is built here from the stored data, never from what the browser sends. */
exports.snapshot = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const kind = req.body.kind === 'lost' ? 'lost' : 'issued';
    const file = lib.normalise(await objects.getJson(sc.key));
    const batch = file.batches.find((b) => b.id === req.params.batchId);
    if (!batch) return res.status(404).json({ success: false, message: 'That book batch was not found.' });

    const now = new Date();
    const data = {
      kind,
      createdOn: now.toISOString(),
      createdBy: req.user.fullName || '',
      role: req.user.role,
      className: sc.cls.name,
      subjectName: sc.subject.name,
      title: batch.title,
      summary: lib.summarize(batch),
      rows: kind === 'lost' ? lib.notReturned(batch) : lib.sheetRows(batch),
    };
    const slug = `${now.toISOString().slice(0, 10)}-${kind}-${String(sc.cls.name + '-' + sc.subject.name + '-' + batch.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${now.getTime().toString(36)}`;
    await objects.putJson(lib.snapshotKey(req.user.school, slug), data);
    res.status(201).json({ success: true, name: slug, snapshot: data });
  } catch (err) { fail(res, err, next); }
};

/* GET /api/library/saved   (librarian: every saved list, newest first) */
exports.listSaved = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const prefix = `library-saved/${req.user.school}/`;
    const keys = (await objects.list(prefix, 500)).filter((k) => k.endsWith('.json')).sort().reverse().slice(0, 100);
    const files = await Promise.all(keys.map((k) => objects.getJson(k).catch(() => null)));
    const saved = [];
    keys.forEach((k, i) => {
      const d = files[i];
      if (!d) return;
      saved.push({ name: k.slice(prefix.length).replace(/\.json$/, ''), kind: d.kind, createdOn: d.createdOn, className: d.className, subjectName: d.subjectName, title: d.title, count: (d.rows || []).length });
    });
    res.json({ success: true, saved });
  } catch (err) { fail(res, err, next); }
};

exports.getSaved = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const name = String(req.params.name || '');
    if (!/^[a-z0-9-]{1,140}$/.test(name)) return res.status(400).json({ success: false, message: 'Not a saved list.' });
    const data = await objects.getJson(lib.snapshotKey(req.user.school, name));
    if (!data) return res.status(404).json({ success: false, message: 'That saved list was not found.' });
    res.json({ success: true, snapshot: data });
  } catch (err) { fail(res, err, next); }
};
