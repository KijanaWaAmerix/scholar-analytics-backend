/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Promote learners (year end)
   Learners move into NEW classes of the new year. Old classes, exams and marks are never changed or deleted,
   so last year's reports still print. Every run can be undone while the new classes have no marks yet.
═══════════════════════════════════════════════════════════ */
const Class   = require('../models/Class');
const Student = require('../models/Student');
const Subject = require('../models/Subject');
const Exam    = require('../models/Exam');
const Mark    = require('../models/Mark');
const User    = require('../models/User');
const PromotionBatch = require('../models/PromotionBatch');
const ReportCard = require('../models/ReportCard');
const AuditLog = require('../models/AuditLog');

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const YEAR = /^20\d\d$/;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/* "Grade 8 East" → "Grade 9 East" */
const nextName = (cls) => {
  const g = cls.grade, n = g + 1;
  const re = new RegExp(`\\b${g}\\b`);
  if (re.test(cls.name)) return cls.name.replace(re, String(n));
  return `Grade ${n}` + (cls.stream ? ' ' + cls.stream : '');
};

/* ── PLAN: what would happen to each class ─────────────────── */
exports.plan = async (req, res, next) => {
  try {
    const school = req.user.school;
    const toYear = String(req.query.toYear || '');
    const lastGrade = Math.min(12, Math.max(1, Number(req.query.lastGrade) || 9));
    if (!YEAR.test(toYear)) return res.status(400).json({ success: false, message: 'Enter the new year, e.g. 2027.' });

    const classes = await Class.find({ school, isActive: { $ne: false }, academicYear: { $ne: toYear } })
      .populate('classTeacher', 'fullName').sort({ grade: 1, name: 1 }).lean();
    const existing = await Class.find({ school, academicYear: toYear }).select('name').lean();
    const have = new Set(existing.map(c => c.name));
    const counts = await Student.aggregate([{ $match: { school, isActive: true, class: { $in: classes.map(c => c._id) } } }, { $group: { _id: '$class', n: { $sum: 1 } } }]);
    const cmap = Object.fromEntries(counts.map(c => [String(c._id), c.n]));
    const subj = await Subject.aggregate([{ $match: { school, isActive: true, class: { $in: classes.map(c => c._id) } } }, { $group: { _id: '$class', n: { $sum: 1 } } }]);
    const smap = Object.fromEntries(subj.map(c => [String(c._id), c.n]));

    const rows = classes.map(c => {
      const complete = c.grade >= lastGrade;
      const toName = complete ? null : nextName(c);
      return {
        _id: c._id, name: c.name, grade: c.grade, stream: c.stream || '', academicYear: c.academicYear,
        students: cmap[String(c._id)] || 0, subjects: smap[String(c._id)] || 0,
        classTeacher: c.classTeacher ? { _id: c.classTeacher._id, name: c.classTeacher.fullName } : null,
        action: (cmap[String(c._id)] || 0) === 0 ? 'skip' : complete ? 'complete' : 'promote',
        toName, toExists: toName ? have.has(toName) : false,
        repeatExists: have.has(c.name),
      };
    });
    const teachers = await User.find({ school, role: 'teacher', isActive: true }).select('fullName').sort({ fullName: 1 }).lean();
    const done = await PromotionBatch.findOne({ school, toYear, status: 'done' }).select('createdAt userName').lean();
    res.status(200).json({ success: true, toYear, lastGrade, classes: rows, teachers: teachers.map(t => ({ _id: t._id, name: t.fullName })), alreadyDone: done || null });
  } catch (e) { next(e); }
};

exports.classStudents = async (req, res, next) => {
  try {
    if (!isId(req.query.classId)) return res.status(400).json({ success: false, message: 'Invalid class.' });
    const rows = await Student.find({ school: req.user.school, class: req.query.classId, isActive: true })
      .select('fullName admissionNo gender').sort({ fullName: 1 }).lean();
    res.status(200).json({ success: true, students: rows });
  } catch (e) { next(e); }
};

/* ── APPLY ─────────────────────────────────────────────────── */
exports.apply = async (req, res, next) => {
  let batch;
  try {
    const school = req.user.school;
    const toYear = String(req.body.toYear || '');
    const lastGrade = Math.min(12, Math.max(1, Number(req.body.lastGrade) || 9));
    const list = Array.isArray(req.body.classes) ? req.body.classes : [];
    if (!YEAR.test(toYear)) return res.status(400).json({ success: false, message: 'Enter the new year, e.g. 2027.' });
    if (!list.length || list.length > 200) return res.status(400).json({ success: false, message: 'Nothing to promote.' });
    if (req.body.backupConfirmed !== true) return res.status(400).json({ success: false, message: 'Confirm that a backup has been taken first.' });
    if (await PromotionBatch.findOne({ school, status: 'running', createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) } })) {
      return res.status(409).json({ success: false, message: 'A promotion is already running.' });
    }

    const teacherIds = new Set((await User.find({ school, role: 'teacher' }).select('_id').lean()).map(u => String(u._id)));
    batch = await PromotionBatch.create({ school, user: req.user._id, userName: req.user.fullName, toYear });
    const created = [], archived = [];
    const counts = { promoted: 0, repeated: 0, completed: 0, left: 0 };
    const items = [];
    const targetCache = {};
    const now = new Date();

    /* find or create the class a group of learners moves into, and copy the subject list into it */
    const target = async (from, name, grade, teacherOpt) => {
      const key = name + '|' + grade;
      if (targetCache[key]) return targetCache[key];
      let t = await Class.findOne({ school, name, academicYear: toYear });
      if (!t) {
        let ct = null, ctName = '';
        if (teacherOpt === 'keep') { ct = from.classTeacher || null; ctName = from.classTeacherName || ''; }
        else if (isId(teacherOpt) && teacherIds.has(String(teacherOpt))) { ct = teacherOpt; ctName = (await User.findById(teacherOpt).select('fullName').lean())?.fullName || ''; }
        t = await Class.create({ name, grade, stream: from.stream || null, school, academicYear: toYear, capacity: from.capacity || 45, classTeacher: ct, teachers: from.teachers || [], classTeacherName: ctName, isActive: true });
        created.push(t._id);
      }
      /* subjects: every active subject of the old class that the new class does not have yet */
      const mine = new Set((await Subject.find({ school, class: t._id }).select('code').lean()).map(x => x.code));
      const src = await Subject.find({ school, class: from._id, isActive: true }).lean();
      const add = src.filter(x => !mine.has(x.code)).map(x => ({
        name: x.name, code: x.code, school, class: t._id, learningArea: x.learningArea, maxScore: x.maxScore, isOptional: x.isOptional,
        teacher: teacherOpt === 'keep' ? (x.teacher || null) : null, isActive: true,
      }));
      if (add.length) await Subject.insertMany(add);
      return (targetCache[key] = t);
    };

    for (const entry of list) {
      if (!entry || !isId(entry.fromClassId)) continue;
      const action = ['promote', 'complete', 'skip'].includes(entry.action) ? entry.action : 'skip';
      if (action === 'skip') continue;
      const from = await Class.findOne({ _id: entry.fromClassId, school, isActive: { $ne: false } }).lean();
      if (!from || from.academicYear === toYear) continue;
      if (action === 'promote' && from.grade >= 12) continue;

      const learners = entry.learners && typeof entry.learners === 'object' ? entry.learners : {};
      const students = await Student.find({ school, class: from._id, isActive: true }).select('_id').lean();
      const teacherOpt = entry.classTeacher === 'none' ? 'none' : (isId(entry.classTeacher) ? entry.classTeacher : 'keep');
      const ops = [], touched = new Set();

      for (const s of students) {
        const o = learners[String(s._id)];
        let act = action === 'promote' ? 'promoted' : 'completed';
        if (o === 'repeat') act = 'repeated'; else if (o === 'left') act = 'left';

        let to = null;
        if (act === 'promoted') to = await target(from, clean(entry.toName, 60) || nextName(from), from.grade + 1, teacherOpt);
        if (act === 'repeated') to = await target(from, from.name, from.grade, teacherOpt);

        const hist = { class: from._id, className: from.name, academicYear: from.academicYear, movedAt: now, reason: act };
        const set = to ? { class: to._id } : { isActive: false, exitReason: act === 'completed' ? 'completed' : 'left', completedYear: act === 'completed' ? from.academicYear : null };
        ops.push({ updateOne: { filter: { _id: s._id, school, class: from._id, isActive: true }, update: { $set: set, $push: { classHistory: hist } } } });
        items.push({ student: s._id, fromClass: from._id, toClass: to ? to._id : null, action: act });
        counts[act === 'promoted' ? 'promoted' : act === 'repeated' ? 'repeated' : act === 'completed' ? 'completed' : 'left']++;
        touched.add(String(from._id));
      }
      if (ops.length) await Student.bulkWrite(ops, { ordered: false });
      /* the old class leaves the active lists once nobody active is left in it (it stays for history and reports) */
      if (!(await Student.exists({ school, class: from._id, isActive: true }))) {
        await Class.updateOne({ _id: from._id }, { isActive: false });
        archived.push(from._id);
      }
    }

    if (!items.length) {                       /* nothing changed (e.g. run twice): leave no record behind */
      await PromotionBatch.deleteOne({ _id: batch._id });
      return res.status(200).json({ success: true, batchId: null, counts, classesCreated: 0 });
    }
    batch.createdClasses = created; batch.archivedClasses = archived; batch.counts = counts; batch.items = items; batch.status = 'done';
    await batch.save();
    res.status(200).json({ success: true, batchId: batch._id, counts, classesCreated: created.length });
  } catch (e) {
    if (batch && batch.status === 'running') await PromotionBatch.updateOne({ _id: batch._id }, { status: 'done', counts: batch.counts }).catch(() => {});
    next(e);
  }
};

exports.batches = async (req, res, next) => {
  try {
    const rows = await PromotionBatch.find({ school: req.user.school }).sort({ createdAt: -1 }).limit(10).select('-items').lean();
    res.status(200).json({ success: true, batches: rows });
  } catch (e) { next(e); }
};

/* ── UNDO: only while the new classes have no exams or marks ── */
exports.undo = async (req, res, next) => {
  try {
    const school = req.user.school;
    if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid id.' });
    const b = await PromotionBatch.findOne({ _id: req.params.id, school });
    if (!b) return res.status(404).json({ success: false, message: 'Not found.' });
    if (b.status !== 'done') return res.status(400).json({ success: false, message: 'This promotion is already undone.' });
    const newer = await PromotionBatch.findOne({ school, status: 'done', createdAt: { $gt: b.createdAt } }).lean();
    if (newer) return res.status(409).json({ success: false, message: 'A newer promotion exists. Undo that one first.' });

    if (b.createdClasses.length && (await Exam.exists({ school, class: { $in: b.createdClasses } }) || await Mark.exists({ school, class: { $in: b.createdClasses } }))) {
      return res.status(409).json({ success: false, message: 'Exams or marks were already created in the new classes, so this can no longer be undone.' });
    }

    if (b.items.length) {
      const still = await Student.countDocuments({ school, _id: { $in: b.items.map(i => i.student) } });
      if (still < b.items.length) return res.status(409).json({ success: false, message: 'Some learners of this promotion were deleted afterwards (completed learners), so it can no longer be undone.' });
    }

    const ops = b.items.map(i => ({ updateOne: {
      filter: i.toClass ? { _id: i.student, school, class: i.toClass } : { _id: i.student, school, class: i.fromClass, isActive: false },
      update: { $set: { class: i.fromClass, isActive: true, exitReason: null, completedYear: null }, $pop: { classHistory: 1 } },
    } }));
    if (ops.length) await Student.bulkWrite(ops, { ordered: false });
    if (b.archivedClasses.length) await Class.updateMany({ _id: { $in: b.archivedClasses }, school }, { isActive: true });
    if (b.createdClasses.length) {
      /* a created class that still has learners (moved there by hand since) is kept */
      for (const cid of b.createdClasses) {
        if (await Student.exists({ school, class: cid })) continue;
        await Subject.deleteMany({ school, class: cid });
        await Class.deleteOne({ _id: cid, school });
      }
    }
    b.status = 'undone'; b.undoneAt = new Date(); await b.save();
    res.status(200).json({ success: true, restored: ops.length });
  } catch (e) { next(e); }
};

/* ── Completed learners (e.g. Grade 9 leavers) for printing ── */
exports.completed = async (req, res, next) => {
  try {
    const f = { school: req.user.school, exitReason: 'completed' };
    if (req.query.year) { if (!YEAR.test(String(req.query.year))) return res.status(400).json({ success: false, message: 'Invalid year.' }); f.completedYear = String(req.query.year); }
    const rows = await Student.find(f).select('fullName admissionNo assessmentNo upiNumber gender completedYear classHistory').sort({ fullName: 1 }).lean();
    res.status(200).json({ success: true, students: rows.map(s => ({
      _id: s._id, fullName: s.fullName, admissionNo: s.admissionNo || '', assessmentNo: s.assessmentNo || '', upiNumber: s.upiNumber || '',
      gender: s.gender || '', year: s.completedYear, lastClass: s.classHistory?.length ? s.classHistory[s.classHistory.length - 1].className : '',
    })) });
  } catch (e) { next(e); }
};


/* ═══════════════════════════════════════════════════════════
   Delete the learners who completed (e.g. Grade 9 leavers of a year) and everything about them.
   Order for the administrator: see the numbers, DOWNLOAD the file, confirm a backup, type the phrase.
   What goes: the learners, their marks and report cards; and each class they were in, with its exams
   and subjects, but only when no other learner is left in that class.
═══════════════════════════════════════════════════════════ */
const leaversOf = async (school, year) => {
  const students = await Student.find({ school, exitReason: 'completed', completedYear: year }).select('fullName admissionNo assessmentNo upiNumber gender class').lean();
  const ids = students.map(s => s._id);
  const classIds = [...new Set(students.map(s => String(s.class)).filter(Boolean))];
  /* a class can be removed only when every learner still in it is one of the leavers being deleted */
  const stay = classIds.length ? await Student.aggregate([{ $match: { school, class: { $in: classIds.map(id => new (require('mongoose').Types.ObjectId)(id)) }, _id: { $nin: ids } } }, { $group: { _id: '$class' } }]) : [];
  const keep = new Set(stay.map(x => String(x._id)));
  const removable = classIds.filter(id => !keep.has(id));
  return { students, ids, classIds, removable };
};
const yearOf = (v) => { const y = String(v || ''); return YEAR.test(y) ? y : null; };

exports.leaversSummary = async (req, res, next) => {
  try {
    const school = req.user.school, year = yearOf(req.query.year);
    if (!year) return res.status(400).json({ success: false, message: 'Enter the year, e.g. 2026.' });
    const L = await leaversOf(school, year);
    const [marks, cards, exams, subjects, classes] = await Promise.all([
      Mark.countDocuments({ school, student: { $in: L.ids } }),
      ReportCard.countDocuments({ school, student: { $in: L.ids } }),
      Exam.countDocuments({ school, class: { $in: L.removable } }),
      Subject.countDocuments({ school, class: { $in: L.removable } }),
      Class.find({ school, _id: { $in: L.removable } }).select('name').lean(),
    ]);
    res.status(200).json({ success: true, year, learners: L.ids.length, marks, reportCards: cards, exams, subjects, classes: classes.map(c => c.name) });
  } catch (e) { next(e); }
};

const csvCell = (v) => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;      /* a spreadsheet must never run a typed value as a formula */
  return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};

/* One row per learner per mark: the whole record in a file the school keeps */
exports.leaversExport = async (req, res, next) => {
  try {
    const school = req.user.school, year = yearOf(req.query.year);
    if (!year) return res.status(400).json({ success: false, message: 'Enter the year, e.g. 2026.' });
    const L = await leaversOf(school, year);
    const marks = await Mark.find({ school, student: { $in: L.ids } }).select('student exam subject score absent grade').lean();
    const [exams, subjects, classes] = await Promise.all([
      Exam.find({ school, _id: { $in: [...new Set(marks.map(m => String(m.exam)))] } }).select('name term academicYear').lean(),
      Subject.find({ school, _id: { $in: [...new Set(marks.map(m => String(m.subject)))] } }).select('name').lean(),
      Class.find({ school, _id: { $in: L.classIds } }).select('name').lean(),
    ]);
    const E = Object.fromEntries(exams.map(x => [String(x._id), x])), S = Object.fromEntries(subjects.map(x => [String(x._id), x.name])), C = Object.fromEntries(classes.map(x => [String(x._id), x.name]));
    const byStu = {}; marks.forEach(m => { (byStu[String(m.student)] = byStu[String(m.student)] || []).push(m); });
    const head = ['Learner', 'Admission No', 'Assessment No', 'UPI', 'Gender', 'Class', 'Exam year', 'Term', 'Exam', 'Subject', 'Score', 'Grade'];
    const lines = [head.join(',')];
    L.students.slice().sort((a, b) => String(a.fullName).localeCompare(String(b.fullName))).forEach(st => {
      const base = [st.fullName, st.admissionNo, st.assessmentNo, st.upiNumber, st.gender, C[String(st.class)] || ''];
      const ms = byStu[String(st._id)] || [];
      if (!ms.length) lines.push([...base, '', '', '', '', '', ''].map(csvCell).join(','));
      ms.forEach(m => { const e = E[String(m.exam)] || {}; lines.push([...base, e.academicYear, e.term, e.name, S[String(m.subject)] || '', m.absent ? 'ABSENT' : m.score, m.grade].map(csvCell).join(',')); });
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="learners-completed-${year}.csv"`);
    res.status(200).send('\ufeff' + lines.join('\r\n'));
  } catch (e) { next(e); }
};

exports.leaversDelete = async (req, res, next) => {
  try {
    const school = req.user.school, year = yearOf(req.body?.year);
    if (!year) return res.status(400).json({ success: false, message: 'Enter the year, e.g. 2026.' });
    if (req.body.downloaded !== true) return res.status(400).json({ success: false, message: 'Download the file first and confirm that you have it.' });
    if (req.body.backupConfirmed !== true) return res.status(400).json({ success: false, message: 'Confirm that a backup has been taken first.' });
    if (String(req.body.confirmText || '').trim().toUpperCase() !== `DELETE ${year}`) return res.status(400).json({ success: false, message: `Type DELETE ${year} to confirm.` });
    if (await PromotionBatch.findOne({ school, status: 'running', createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) } })) {
      return res.status(409).json({ success: false, message: 'A promotion is running. Try again in a few minutes.' });
    }
    const L = await leaversOf(school, year);
    if (!L.ids.length) return res.status(404).json({ success: false, message: `No learners completed in ${year}.` });

    const marks   = await Mark.deleteMany({ school, student: { $in: L.ids } });
    const cards   = await ReportCard.deleteMany({ school, student: { $in: L.ids } });
    const learners = await Student.deleteMany({ school, _id: { $in: L.ids }, exitReason: 'completed', completedYear: year });
    let exams = 0, subjects = 0, classes = 0;
    for (const cid of L.removable) {
      if (await Student.exists({ school, class: cid })) continue;           /* someone arrived meanwhile: keep the class */
      const ex = await Exam.find({ school, class: cid }).select('_id').lean();
      const free = [];
      for (const e of ex) if (!(await Mark.exists({ school, exam: e._id }))) free.push(e._id);
      exams += (await Exam.deleteMany({ school, _id: { $in: free } })).deletedCount;
      if (free.length === ex.length) {
        subjects += (await Subject.deleteMany({ school, class: cid })).deletedCount;
        classes += (await Class.deleteOne({ _id: cid, school })).deletedCount;
      }
    }
    const result = { learners: learners.deletedCount, marks: marks.deletedCount, reportCards: cards.deletedCount, exams, subjects, classes };
    AuditLog.create({ kind: 'action', actor: req.user._id, actorEmail: req.user.email, action: 'DELETE /promotion/leavers', detail: { school: String(school), year, ...result }, ip: req.ip, status: 200 }).catch(() => {});
    res.status(200).json({ success: true, ...result });
  } catch (e) { next(e); }
};
