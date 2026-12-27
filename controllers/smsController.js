/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Parent SMS
   Preview → confirm → send in the background → log.
   Parents' numbers come from Student.parentPhone.
═══════════════════════════════════════════════════════════ */
const SMS      = require('../utils/smsService');
const Student  = require('../models/Student');
const Mark     = require('../models/Mark');
const Exam     = require('../models/Exam');
const School   = require('../models/School');
const Class    = require('../models/Class');
const SmsLog   = require('../models/SmsLog');
const { getGrade } = require('../utils/gradingEngine');
const { firstKenyanMobile } = require('../utils/phone');
const { isAdmin, myClassIds, canManageClass, deny } = require('../utils/classAccess');

const PRICE_KES   = Number(process.env.SMS_PRICE_KES) || 0.20;   /* Ping Africa list price per SMS */
const DAILY_LIMIT = Number(process.env.SMS_DAILY_LIMIT) || 1500; /* messages per school per day */
const PASS_MARK   = 41;
const isId  = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/* GSM-7 text: 160 characters per SMS, 153 per part when it is longer. Anything else (emoji, some accents): 70 / 67. */
const segmentsOf = (text) => {
  const gsm = /^[\x20-\x7e\n£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€]*$/.test(text);
  const one = gsm ? 160 : 70, multi = gsm ? 153 : 67;
  return text.length <= one ? 1 : Math.ceil(text.length / multi);
};

/* Grades 7-9 use the KJSEA 8 levels (EE1..BE2). Grades 1-6 use the 4 primary levels, same ranges as the primary report card. */
const PRIMARY_LEVELS = [[75, 'EE'], [41, 'ME'], [21, 'AE'], [0, 'BE']];
const levelFor = (grade) => (avg) => {
  const v = Math.round(avg);
  if (Number(grade) >= 1 && Number(grade) <= 6) return (PRIMARY_LEVELS.find(([min]) => v >= min) || [0, ''])[1];
  return getGrade(v)?.grade || '';
};
const level = levelFor(7);

const pct = (n) => (Math.round(n * 10) / 10).toString().replace(/\.0$/, '');
/* Short names that fit an SMS, in the order of the report card */
const SUBJECT_ORDER = ['english', 'mathematics', 'kiswahili', 'environmental', 'science and tech', 'integrated science', 'social studies', 'christian religious education', 'creative arts', 'agriculture', 'pre technical', 'pre-technical'];
const SHORT = [
  [/^english/i, 'ENG'], [/^math/i, 'MATH'], [/^kiswahili/i, 'KISW'], [/integrated science/i, 'INT SCI'], [/^science(?! and tech| & tech)/i, 'SCI'],
  [/social stud/i, 'SOC STUD'], [/christian/i, 'CRE'], [/islamic/i, 'IRE'], [/hindu/i, 'HRE'], [/creative arts/i, 'CAS'],
  [/agricultur/i, 'AGRIC'], [/pre[\s-]*technical/i, 'PRE-TECH'], [/business/i, 'BUS STUD'], [/sign language/i, 'KSL'],
  [/environmental/i, 'ENV'], [/science and tech|science & tech/i, 'SCI TECH'], [/physical and health|physical & health/i, 'PHE'],
  [/indigenous/i, 'IND LANG'], [/religious/i, 'RE'], [/home science/i, 'HOME SCI'], [/literacy/i, 'LIT'], [/mathematical activ/i, 'MATH'],
  [/language activ/i, 'LANG'], [/^french|^german|^arabic|^mandarin/i, null],
];
const shortName = (name) => {
  const n = String(name || '').trim();
  for (const [re, abbr] of SHORT) if (re.test(n)) return abbr || n.slice(0, 6).toUpperCase();
  const words = n.split(/\s+/).filter(Boolean);
  if (n.length <= 8) return n.toUpperCase();
  return words.length > 1 ? words.map(w => w[0]).join('').toUpperCase().slice(0, 5) : n.slice(0, 6).toUpperCase();
};
const orderKey = (name) => { const i = SUBJECT_ORDER.findIndex(x => String(name).toLowerCase().startsWith(x)); return i < 0 ? 99 : i; };

const wording = {
  /* every subject, one per line (the full report stays at school) */
  results_full: (c) => [
    `${c.learner}, ${c.className}, ${c.examName} ${c.year}`,
    ...c.subjects.map(x => `${x.short} ${x.absent ? 'ABSENT' : x.score + '% ' + c.level(x.score)}`),
    `Total ${c.total}/${c.subjects.filter(x => !x.absent).length * 100}. Mean ${pct(c.avg)}% ${c.level(c.avg)}.` + (c.showPosition && c.position ? ` Position ${c.position}/${c.outOf}.` : ''),
    'Full report at school.',
    `- ${c.school}`,
  ].join('\n'),
  /* one exam: "Grace Wanjiru: End Term mean ME1 (68%), position 5/42. Full report at school. - School" */
  results: (c) => c.groups.length === 2
    ? `${c.learner} - ${c.groups[0].name}: ${c.groups[0].avg === null ? 'absent' : level(c.groups[0].avg) + ' ' + pct(c.groups[0].avg) + '%'}; ` +
      `${c.groups[1].name}: ${c.groups[1].avg === null ? 'absent' : level(c.groups[1].avg) + ' ' + pct(c.groups[1].avg) + '%'}` +
      (c.groups[0].avg !== null && c.groups[1].avg !== null ? ` (${c.groups[1].avg - c.groups[0].avg >= 0 ? '+' : ''}${pct(c.groups[1].avg - c.groups[0].avg)})` : '') +
      (c.showPosition && c.position ? `. Position ${c.position}/${c.outOf}` : '') + `. Report at school. - ${c.school}`
    : `${c.learner}: ${c.groups[0].name} mean ${level(c.avg)} (${pct(c.avg)}%)` +
      (c.showPosition && c.position ? `, position ${c.position}/${c.outOf}` : '') + `. Full report at school. - ${c.school}`,
  report_ready: (c) => `Dear Parent, ${c.learner}'s report for ${c.exam} is ready. Please collect it at school. - ${c.school}`,
  at_risk: (c) => `Dear Parent, ${c.learner} scored ${pct(c.avg)}% in ${c.exam}, below the expected standard. Please visit the school. - ${c.school}`,
};
const fillCustom = (tpl, c) => tpl.replace(/\{learner\}/gi, c.learner).replace(/\{school\}/gi, c.school).replace(/\{class\}/gi, c.className || '');

/* Works out who would get what. Used by both preview and send so they can never disagree. */
const scopeOf = (req) => req.body.classId || (Array.isArray(req.body.grades) ? 'g' + [...new Set(req.body.grades.map(Number))].sort((a, b) => a - b).join(',') : 'all');

const plan = async (req) => {
  const school = req.user.school;
  const kind = String(req.body.kind || '');
  if (!['results', 'results_full', 'report_ready', 'at_risk', 'custom'].includes(kind)) return { error: 'Choose what to send.' };
  if (req.body.classId && !isId(req.body.classId)) return { error: 'Invalid class.' };
  /* grades 1–12 chosen by the administrator (e.g. all of Grade 1 to Grade 9): every class of those grades */
  let gradeClassIds = null;
  if (req.body.grades !== undefined) {
    const gs = Array.isArray(req.body.grades) ? [...new Set(req.body.grades.map(Number))] : [];
    if (!gs.length || gs.length > 12 || !gs.every(g => Number.isInteger(g) && g >= 1 && g <= 12)) return { error: 'Choose at least one grade.' };
    gradeClassIds = (await Class.find({ school, grade: { $in: gs } }).select('_id').lean()).map(c => String(c._id));
    if (!gradeClassIds.length) return { error: 'There are no classes in those grades.' };
  }

  const schoolDoc = await School.findById(school).select('schoolName').lean();
  const schoolName = clean(schoolDoc?.schoolName || 'School', 40);
  const showPosition = req.body.showPosition === true;
  let exams = [], examLabel = '', groupDefs = [];

  if (kind !== 'custom') {
    /* one exam, or two to compare: each is a list of the same exam in several classes */
    const raw = Array.isArray(req.body.examGroups) ? req.body.examGroups : [req.body.examIds];
    if (!raw.length || raw.length > 2 || (kind !== 'results' && raw.length > 1)) return { error: kind === 'results' ? 'Choose one or two exams.' : 'Choose one exam.' };
    for (const g of raw) if (!Array.isArray(g) || !g.length || g.length > 60 || !g.every(isId)) return { error: 'Choose an exam.' };
    const all = raw.flat();
    exams = await Exam.find({ _id: { $in: all }, school }).select('name term academicYear class').lean();
    if (!exams.length) return { error: 'Exam not found.' };
    const byId = Object.fromEntries(exams.map(e => [String(e._id), e]));
    groupDefs = raw.map(g => g.map(id => byId[id]).filter(Boolean));
    if (groupDefs.some(g => !g.length)) return { error: 'Exam not found.' };
    examLabel = groupDefs.map(g => `${g[0].name} (Term ${g[0].term} ${g[0].academicYear})`).join(' + ');
  }

  let customText = '';
  if (kind === 'custom') {
    customText = clean(req.body.message, 480);
    if (customText.length < 5) return { error: 'Write the message (at least 5 characters).' };
  }

  /* the learners: of the chosen exams' classes (optionally one class), or of one class / the whole school for a free message */
  const sf = { school, isActive: true };
  if (kind === 'custom') {
    if (req.body.classId) sf.class = req.body.classId;
    else if (gradeClassIds) sf.class = { $in: gradeClassIds };
  }
  else {
    const classIds = exams.map(e => String(e.class));
    if (req.body.classId) { if (!classIds.includes(String(req.body.classId))) return { error: 'That exam does not exist for the chosen class.' }; sf.class = req.body.classId; }
    else sf.class = { $in: exams.map(e => e.class).filter(c => !gradeClassIds || gradeClassIds.includes(String(c))) };
  }
  const students = await Student.find(sf).select('fullName parentPhone class').populate('class', 'name grade').lean();

  /* marks → mean per learner per exam (group), then position within the class on the LAST exam */
  const gOf = {};
  groupDefs.forEach((g, gi) => g.forEach(e => { gOf[String(e._id)] = gi; }));
  const stats = {};
  if (kind === 'results' || kind === 'at_risk' || kind === 'results_full') {
    const marks = await Mark.find({ school, exam: { $in: exams.map(e => e._id) }, absent: false, score: { $ne: null } })
      .select('student exam score').lean();
    marks.forEach(m => {
      const k = String(m.student), gi = gOf[String(m.exam)];
      if (gi === undefined) return;
      stats[k] = stats[k] || groupDefs.map(() => []);
      stats[k][gi].push(m.score);
    });
  }
  /* results_full: each learner's subjects (name, score), absent ones shown as ABSENT */
  const subjOf = {};
  if (kind === 'results_full') {
    const sm = await Mark.find({ school, exam: { $in: exams.map(e => e._id) }, $or: [{ absent: true }, { score: { $ne: null } }] })
      .select('student subject score absent').populate('subject', 'name').lean();
    sm.forEach(m => {
      if (!m.subject?.name) return;
      const k = String(m.student);
      (subjOf[k] = subjOf[k] || []).push({ name: m.subject.name, short: shortName(m.subject.name), absent: !!m.absent, score: m.absent ? null : Math.round(m.score) });
    });
    Object.values(subjOf).forEach(l => l.sort((a, b) => orderKey(a.name) - orderKey(b.name) || a.name.localeCompare(b.name)));
  }
  const mean = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
  const avgsOf = (id) => stats[id] ? stats[id].map(mean) : groupDefs.map(() => null);
  const last = groupDefs.length - 1;
  const byClass = {};
  students.forEach(s => { const a = avgsOf(String(s._id))[last]; if (a !== null) (byClass[String(s.class?._id)] = byClass[String(s.class?._id)] || []).push({ id: String(s._id), a }); });
  const pos = {};
  Object.values(byClass).forEach(list => { list.sort((x, y) => y.a - x.a); list.forEach((x, i) => { pos[x.id] = { position: i + 1, outOf: list.length }; }); });

  const out = [], noPhone = [], noResult = [], skippedPass = [];
  const seenPhone = new Set();
  for (const s of students) {
    const avgs = avgsOf(String(s._id));
    const avg = avgs[last];
    const hasAny = avgs.some(a => a !== null);
    if ((kind === 'results' || kind === 'results_full') && !hasAny) { noResult.push(s.fullName); continue; }
    if (kind === 'results_full' && !(subjOf[String(s._id)] || []).some(x => !x.absent)) { noResult.push(s.fullName); continue; }
    if (kind === 'at_risk') { if (avg === null) { noResult.push(s.fullName); continue; } if (avg >= PASS_MARK) { skippedPass.push(s.fullName); continue; } }
    const phone = firstKenyanMobile(s.parentPhone);
    if (!phone) { noPhone.push({ name: s.fullName, raw: s.parentPhone || '' }); continue; }
    const c = { learner: clean(s.fullName, 40), school: schoolName, exam: examLabel, avg, className: s.class?.name || '', showPosition,
      groups: groupDefs.map((g, gi) => ({ name: clean(g[0].name, 20), avg: avgs[gi] })), ...(pos[String(s._id)] || {}) };
    if (kind === 'results_full') {
      c.level = levelFor(s.class?.grade);
      c.subjects = subjOf[String(s._id)] || [];
      c.total = c.subjects.reduce((a, x) => a + (x.absent ? 0 : x.score), 0);
      c.avg = c.subjects.some(x => !x.absent) ? c.total / c.subjects.filter(x => !x.absent).length : avg;
      c.examName = clean(groupDefs[0][0].name, 24); c.year = groupDefs[0][0].academicYear;
    }
    const message = kind === 'custom' ? fillCustom(customText, c) : wording[kind](c);
    /* one parent with two children gets both messages (they differ); an identical message to the same number is sent once */
    const key = phone + '|' + message;
    if (seenPhone.has(key)) continue;
    seenPhone.add(key);
    out.push({ student: s._id, name: s.fullName, phone, message, segments: segmentsOf(message), grade: s.class?.grade });
  }
  return { kind, exams, examLabel, out, noPhone, noResult, skippedPass, school, schoolName };
};

const sentToday = async (school) => {
  const since = new Date(); since.setHours(0, 0, 0, 0);
  const [r] = await SmsLog.aggregate([{ $match: { school, createdAt: { $gte: since } } }, { $group: { _id: null, n: { $sum: '$sent' } } }]);
  return r?.n || 0;
};

/* ── PREVIEW: nothing is sent ─────────────────────────────── */
exports.preview = async (req, res, next) => {
  try {
    const p = await plan(req);
    if (p.error) return res.status(400).json({ success: false, message: p.error });
    const segments = p.out.reduce((a, m) => a + m.segments, 0);
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const dup = p.kind !== 'custom' ? await SmsLog.findOne({
      school: p.school, kind: p.kind, scope: scopeOf(req), exams: { $all: p.exams.map(e => e._id) }, createdAt: { $gte: since }, status: { $ne: 'stopped' },
    }).select('createdAt sent').lean() : null;
    res.status(200).json({
      success: true,
      recipients: p.out.length, segments,
      byGrade: Object.entries(p.out.reduce((m, x) => { const g = x.grade ?? '?'; m[g] = (m[g] || 0) + 1; return m; }, {})).map(([grade, count]) => ({ grade, count })).sort((a, b) => a.grade - b.grade),
      estimatedCostKES: Math.round(segments * PRICE_KES * 100) / 100,
      sample: p.out[0]?.message || '',
      sampleLength: p.out[0]?.message.length || 0,
      noPhone: p.noPhone.slice(0, 200), noPhoneCount: p.noPhone.length,
      noResultCount: p.noResult.length, passedCount: p.skippedPass.length,
      alreadySent: dup ? { at: dup.createdAt, sent: dup.sent } : null,
      dailyLeft: Math.max(0, DAILY_LIMIT - await sentToday(p.school)),
    });
  } catch (e) { next(e); }
};

/* Can this server send an SMS right now? Ping Africa will not send without an approved Sender ID, which we hold in PING_SENDER_ID. */
const smsReady = () => {
  if (process.env.SMS_DRY_RUN === '1') return { ready: true };
  if (process.env.PING_API_KEY) {
    return process.env.PING_SENDER_ID ? { ready: true }
      : { ready: false, reason: 'Sending is paused: the school has no approved Sender ID yet. It will switch on once the Sender ID is approved and added.' };
  }
  if (process.env.AT_API_KEY) return { ready: true };
  return { ready: false, reason: 'SMS is not set up yet.' };
};
exports.status = (req, res) => res.status(200).json({ success: true, ...smsReady() });

/* ── SEND: confirmed; works in the background, progress is read from the log ── */
exports.send = async (req, res, next) => {
  try {
    if (req.body.confirm !== true) return res.status(400).json({ success: false, message: 'Confirm the preview first.' });
    const st = smsReady();
    if (!st.ready) return res.status(409).json({ success: false, ready: false, message: st.reason });
    const p = await plan(req);
    if (p.error) return res.status(400).json({ success: false, message: p.error });
    if (!p.out.length) return res.status(400).json({ success: false, message: 'No parent with a valid phone number to send to.' });

    const left = DAILY_LIMIT - await sentToday(p.school);
    if (p.out.length > left) {
      return res.status(429).json({ success: false, message: `Daily limit: this school can send ${Math.max(left, 0)} more message(s) today (${p.out.length} needed).` });
    }
    if (p.kind !== 'custom' && req.body.force !== true) {
      const dup = await SmsLog.findOne({ school: p.school, kind: p.kind, scope: scopeOf(req), exams: { $all: p.exams.map(e => e._id) }, createdAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) }, status: { $ne: 'stopped' } }).lean();
      if (dup) return res.status(409).json({ success: false, code: 'ALREADY_SENT', message: 'This was already sent in the last 24 hours.' });
    }
    const running = await SmsLog.findOne({ school: p.school, status: 'sending', createdAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) } }).lean();
    if (running) return res.status(409).json({ success: false, message: 'Another send is still in progress. Wait for it to finish.' });

    const log = await SmsLog.create({
      school: p.school, user: req.user._id, userName: req.user.fullName, kind: p.kind, scope: scopeOf(req),
      exams: p.exams.map(e => e._id), label: p.kind === 'custom' ? 'Notice' : p.examLabel,
      sample: p.out[0].message, total: p.out.length,
    });
    res.status(202).json({ success: true, logId: log._id, total: p.out.length });

    /* background: one by one, a short pause between messages, stop if credits run out */
    setImmediate(async () => {
      let sent = 0, failed = 0, segments = 0, consecutive = 0, stop = '';
      const failures = [];
      for (const m of p.out) {
        let r;
        try { r = await SMS.sendSMS({ to: m.phone, message: m.message }); } catch (e) { r = { success: false, error: e.message }; }
        if (r?.success) { sent++; segments += m.segments; consecutive = 0; }
        else {
          failed++; consecutive++;
          if (failures.length < 300) failures.push({ student: m.student, name: m.name, phone: m.phone, error: String(r?.error || 'failed').slice(0, 120) });
          if (/credit|balance|insufficient/i.test(String(r?.error))) { stop = 'Out of SMS credits. Top up and send again to the rest.'; break; }
          if (consecutive >= 10) { stop = 'Stopped after 10 failures in a row. Check the SMS provider.'; break; }
        }
        if ((sent + failed) % 10 === 0) await SmsLog.updateOne({ _id: log._id }, { sent, failed, segments }).catch(() => {});
        await new Promise(r2 => setTimeout(r2, 120));
      }
      await SmsLog.updateOne({ _id: log._id }, { sent, failed, segments, failures, status: stop ? 'stopped' : 'done', stopReason: stop || undefined }).catch(() => {});
    });
  } catch (e) { next(e); }
};

exports.logs = async (req, res, next) => {
  try {
    const lf = { school: req.user.school }; if (!isAdmin(req.user)) lf.user = req.user._id;
    const rows = await SmsLog.find(lf).sort({ createdAt: -1 }).limit(20).select('-failures').lean();
    res.status(200).json({ success: true, logs: rows });
  } catch (e) { next(e); }
};

exports.logOne = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid id.' });
    const lf = { _id: req.params.id, school: req.user.school }; if (!isAdmin(req.user)) lf.user = req.user._id;
    const row = await SmsLog.findOne(lf).lean();
    if (!row) return res.status(404).json({ success: false, message: 'Not found.' });
    res.status(200).json({ success: true, log: row });
  } catch (e) { next(e); }
};

/* ── test box in Settings ─────────────────────────────────── */
exports.sendTest = async (req, res, next) => {
  try {
    if (!isAdmin(req.user)) return deny(res, 'Only an administrator can send a test SMS.');
    const phone = firstKenyanMobile(req.body.phone);
    const message = clean(req.body.message, 160);
    if (!phone || !message) return res.status(400).json({ success: false, message: 'Enter a valid Kenyan phone number and a message.' });
    const result = await SMS.sendSMS({ to: phone, message });
    res.status(200).json({ success: !!result.success, result: { success: !!result.success, error: result.error } });
  } catch (e) { next(e); }
};


/* ── Parent phone numbers of one class: list and save ─────── */
exports.phonesList = async (req, res, next) => {
  try {
    const { classId } = req.query;
    if (!isId(classId)) return res.status(400).json({ success: false, message: 'Choose a class.' });
    if (!(await canManageClass(req.user, classId))) return deny(res);
    const rows = await Student.find({ school: req.user.school, class: classId, isActive: true })
      .select('fullName admissionNo parentName parentPhone').sort({ fullName: 1 }).lean();
    res.status(200).json({ success: true, students: rows.map(r => ({
      _id: r._id, fullName: r.fullName, admissionNo: r.admissionNo || '', parentName: r.parentName || '',
      parentPhone: r.parentPhone || '', valid: !!firstKenyanMobile(r.parentPhone),
    })) });
  } catch (e) { next(e); }
};

exports.phonesSave = async (req, res, next) => {
  try {
    const { classId, phones } = req.body;
    if (!isId(classId) || !Array.isArray(phones) || phones.length > 500) return res.status(400).json({ success: false, message: 'Invalid request.' });
    if (!(await canManageClass(req.user, classId))) return deny(res);
    const ids = phones.map(p => p && p.studentId);
    if (!ids.every(isId)) return res.status(400).json({ success: false, message: 'Invalid learner.' });
    const mine = new Set((await Student.find({ _id: { $in: ids }, school: req.user.school, class: classId }).select('_id').lean()).map(x => String(x._id)));
    const bad = [];
    let saved = 0;
    for (const p of phones) {
      if (!mine.has(String(p.studentId))) { bad.push({ studentId: p.studentId, error: 'Learner not in this class.' }); continue; }
      const raw = clean(p.phone, 40);
      if (raw === '') { await Student.updateOne({ _id: p.studentId, school: req.user.school }, { $unset: { parentPhone: 1 } }); saved++; continue; }
      const num = firstKenyanMobile(raw);
      if (!num) { bad.push({ studentId: p.studentId, error: 'Not a valid Kenyan mobile number.' }); continue; }
      await Student.updateOne({ _id: p.studentId, school: req.user.school }, { parentPhone: num });
      saved++;
    }
    res.status(200).json({ success: true, saved, errors: bad });
  } catch (e) { next(e); }
};
