/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library controller
   File: backend/controllers/libraryController.js

   Teachers (and admins) give books and send them back.
   Librarians (only) check the returns and clear the students.
   Every file path is built here from the signed-in school, never
   from anything the browser sends.
═══════════════════════════════════════════════════════════ */

const mongoose = require('mongoose');
const Class    = require('../models/Class');
const Subject  = require('../models/Subject');
const Student  = require('../models/Student');
const { getObjectStore } = require('../utils/objectStore');
const lib = require('../utils/libraryStore');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const who  = (req) => ({ id: String(req.user._id), name: req.user.fullName || 'Teacher' });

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

/* GET /api/library/class/:classId/subject/:subjectId */
exports.getShelf = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const file = lib.normalise(await objects.getJson(sc.key));
    res.json({ success: true, class: sc.cls.name, subject: sc.subject.name, maxHolders: lib.MAX_HOLDERS, loans: file.loans });
  } catch (err) { fail(res, err, next); }
};

/* POST .../loans   body: { title, studentIds: [one or two] } */
exports.giveBook = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const ids = Array.isArray(req.body.studentIds) ? req.body.studentIds.map(String) : [];
    if (!ids.length || !ids.every(isId)) return res.status(400).json({ success: false, message: 'Choose the student.' });
    if (ids.length > lib.MAX_HOLDERS) return res.status(400).json({ success: false, message: `A book can be given to at most ${lib.MAX_HOLDERS} students.` });

    const found = await Student.find({ _id: { $in: ids }, school: req.user.school, class: req.params.classId }).select('fullName').lean();
    if (found.length !== new Set(ids).size) return res.status(400).json({ success: false, message: 'Every student must be in this class.' });
    const students = ids.map((id) => ({ id, name: found.find((s) => String(s._id) === id).fullName }));

    const out = await lib.mutate(objects, sc.key, (file) => lib.allocate(file, { title: req.body.title, students, by: who(req) }));
    res.status(201).json({ success: true, message: 'Book given.', loans: out.loans });
  } catch (err) { fail(res, err, next); }
};

/* POST .../loans/:loanId/return   (teacher: the book is back, librarian to check) */
exports.sendBack = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.requestReturn(file, req.params.loanId, who(req)));
    res.json({ success: true, message: 'Sent to the librarian to check.', loan: out.loan });
  } catch (err) { fail(res, err, next); }
};

/* DELETE .../loans/:loanId   (given by mistake) */
exports.undoLoan = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    await lib.mutate(objects, sc.key, (file) => lib.undo(file, req.params.loanId, who(req), req.user.role === 'admin'));
    res.json({ success: true, message: 'Removed.' });
  } catch (err) { fail(res, err, next); }
};

/* GET /api/library/overview   (librarian: every class, pending checks first) */
exports.overview = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const prefix = `library/${req.user.school}/`;
    const keys = (await objects.list(prefix, 1000)).filter((k) => k.endsWith('.json'));
    const [classes, subjects] = await Promise.all([
      Class.find({ school: req.user.school }).select('name').lean(),
      Subject.find({ school: req.user.school }).select('name').lean(),
    ]);
    const cn = Object.fromEntries(classes.map((c) => [String(c._id), c.name]));
    const sn = Object.fromEntries(subjects.map((s) => [String(s._id), s.name]));

    const rows = [];
    const files = await Promise.all(keys.map((k) => objects.getJson(k).catch(() => null)));
    keys.forEach((k, i) => {
      const [, , classId, rest] = k.split('/');
      const subjectId = String(rest || '').replace(/\.json$/, '');
      lib.normalise(files[i]).loans.forEach((l) => rows.push({ ...l, classId, subjectId, className: cn[classId] || 'Class', subjectName: sn[subjectId] || 'Subject' }));
    });
    rows.sort((a, b) => (a.status === b.status ? String(a.className).localeCompare(b.className) : a.status === 'return_pending' ? -1 : 1));
    res.json({ success: true, pending: rows.filter((r) => r.status === 'return_pending').length, loans: rows });
  } catch (err) { fail(res, err, next); }
};

/* POST .../loans/:loanId/confirm   |   .../reject   (librarian) */
exports.confirm = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.confirmReturn(file, req.params.loanId, who(req)));
    res.json({ success: true, message: `${out.loan.studentName} is cleared.`, loan: out.loan });
  } catch (err) { fail(res, err, next); }
};

exports.reject = async (req, res, next) => {
  try {
    const objects = store(res); if (!objects) return;
    const sc = await scope(req, res); if (!sc) return;
    const out = await lib.mutate(objects, sc.key, (file) => lib.rejectReturn(file, req.params.loanId, req.body.note));
    res.json({ success: true, message: 'Sent back to the teacher.', loan: out.loan });
  } catch (err) { fail(res, err, next); }
};
