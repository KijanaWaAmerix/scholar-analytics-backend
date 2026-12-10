/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library controller
   File: backend/controllers/libraryController.js

   Librarian: issues numbered books to a class, receives them back
              and counts issued versus returned.
   Teacher / admin: gives numbered copies to learners and sends them back.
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

/* ───── Librarian: issue books to a class ───── */
exports.issue = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const numbers = lib.makeNumbers(req.body);   /* validates prefix / year / range or a typed list */
    const out = await lib.mutate(objects, sc.key, (file) => lib.issueBatch(file, { title: req.body.title, numbers: { numbers }, by: who(req) }));
    res.status(201).json({ success: true, message: `${out.added} books issued to ${sc.cls.name} ${sc.subject.name}.`, batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

exports.addCopies = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const numbers = lib.makeNumbers(req.body);
    const out = await lib.mutate(objects, sc.key, (file) => lib.addCopies(file, { batchId: req.params.batchId, numbers: { numbers } }));
    res.json({ success: true, message: 'Books added.', batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

exports.removeCopy = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.removeCopy(file, { batchId: req.params.batchId, no: req.body.no }));
    res.json({ success: true, message: 'Removed.' });
  } catch (err) { fail(res, err, next); }
};

/* ───── Librarian: books are back and counted / not really back ───── */
exports.receive = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.receive(file, { batchId: req.params.batchId, numbers: req.body.numbers, by: who(req) }));
    const s = lib.summarize(out.batch);
    res.json({ success: true, message: `${out.received} received. ${s.received} of ${s.total} are back.`, batch: view(out.batch) });
  } catch (err) { fail(res, err, next); }
};

exports.reject = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.reject(file, { batchId: req.params.batchId, numbers: req.body.numbers, note: req.body.note }));
    res.json({ success: true, message: 'Sent back to the teacher.' });
  } catch (err) { fail(res, err, next); }
};

/* ───── Teacher: see the books issued to this class and subject ───── */
exports.getShelf = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const file = lib.normalise(await objects.getJson(sc.key));
    res.json({ success: true, class: sc.cls.name, subject: sc.subject.name, maxHolders: lib.MAX_HOLDERS, batches: file.batches.filter((b) => !b.completedOn).map(view) });
  } catch (err) { fail(res, err, next); }
};

/* POST .../batches/:batchId/give   body: { studentIds: [one or two], copyNo? } */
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

    const out = await lib.mutate(objects, sc.key, (file) => lib.give(file, {
      batchId: req.params.batchId, students, copyNo: req.body.copyNo ? String(req.body.copyNo) : '', by: who(req),
    }));
    res.status(201).json({ success: true, message: `${out.copy.no} given.`, copy: out.copy });
  } catch (err) { fail(res, err, next); }
};

exports.undoGive = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.undoGive(file, {
      batchId: req.params.batchId, no: req.body.no, studentId: req.body.studentId, by: who(req), isAdmin: req.user.role === 'admin',
    }));
    res.json({ success: true, message: 'Removed.' });
  } catch (err) { fail(res, err, next); }
};

exports.sendBack = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.sendBack(file, { batchId: req.params.batchId, numbers: req.body.numbers, by: who(req) }));
    res.json({ success: true, message: `${out.sent} book(s) sent to the librarian to check.` });
  } catch (err) { fail(res, err, next); }
};
