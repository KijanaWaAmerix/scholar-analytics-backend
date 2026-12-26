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
const SmsLog   = require('../models/SmsLog');
const { getGrade } = require('../utils/gradingEngine');
const { firstKenyanMobile } = require('../utils/phone');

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

const level = (avg) => getGrade(Math.round(avg))?.grade || '';

const wording = {
  results: (c) => `${c.learner}: ${c.exam} mean ${level(c.avg)} (${c.avg}%)` +
    (c.showPosition && c.position ? `, position ${c.position}/${c.outOf}` : '') + `. Full report at school. - ${c.school}`,
  report_ready: (c) => `Dear Parent, ${c.learner}'s report for ${c.exam} is ready. Please collect it at school. - ${c.school}`,
  at_risk: (c) => `Dear Parent, ${c.learner} scored ${c.avg}% in ${c.exam}, below the expected standard. Please visit the school. - ${c.school}`,
};
const fillCustom = (tpl, c) => tpl.replace(/\{learner\}/gi, c.learner).replace(/\{school\}/gi, c.school).replace(/\{class\}/gi, c.className || '');

/* Works out who would get what. Used by both preview and send so they can never disagree. */
const plan = async (req) => {
  const school = req.user.school;
  const kind = String(req.body.kind || '');
  if (!['results', 'report_ready', 'at_risk', 'custom'].includes(kind)) return { error: 'Choose what to send.' };

  const schoolDoc = await School.findById(school).select('schoolName').lean();
  const schoolName = clean(schoolDoc?.schoolName || 'School', 40);
  const showPosition = req.body.showPosition === true;
  let exams = [], examLabel = '';

  if (kind !== 'custom') {
    const ids = Array.isArray(req.body.examIds) ? req.body.examIds : [];
    if (!ids.length || ids.length > 60 || !ids.every(isId)) return { error: 'Choose an exam.' };
    exams = await Exam.find({ _id: { $in: ids }, school }).select('name term academicYear class').lean();
    if (!exams.length) return { error: 'Exam not found.' };
    examLabel = `${exams[0].name} (Term ${exams[0].term} ${exams[0].academicYear})`;
  }

  let customText = '';
  if (kind === 'custom') {
    customText = clean(req.body.message, 480);
    if (customText.length < 5) return { error: 'Write the message (at least 5 characters).' };
  }

  /* the learners: of the chosen exams' classes, or of one class / the whole school for a free message */
  const sf = { school, isActive: true };
  if (kind === 'custom') {
    if (req.body.classId) { if (!isId(req.body.classId)) return { error: 'Invalid class.' }; sf.class = req.body.classId; }
  } else sf.class = { $in: exams.map(e => e.class) };
  const students = await Student.find(sf).select('fullName parentPhone class').populate('class', 'name').lean();

  /* marks → mean per learner, then position within the class */
  const stats = {};
  if (kind === 'results' || kind === 'at_risk') {
    const marks = await Mark.find({ school, exam: { $in: exams.map(e => e._id) }, absent: false, score: { $ne: null } })
      .select('student score').lean();
    marks.forEach(m => { const k = String(m.student); (stats[k] = stats[k] || []).push(m.score); });
  }
  const avgOf = (id) => stats[id] ? Math.round(stats[id].reduce((a, b) => a + b, 0) / stats[id].length * 10) / 10 : null;
  const byClass = {};
  students.forEach(s => { const a = avgOf(String(s._id)); if (a !== null) (byClass[String(s.class?._id)] = byClass[String(s.class?._id)] || []).push({ id: String(s._id), a }); });
  const pos = {};
  Object.values(byClass).forEach(list => { list.sort((x, y) => y.a - x.a); list.forEach((x, i) => { pos[x.id] = { position: i + 1, outOf: list.length }; }); });

  const out = [], noPhone = [], noResult = [], skippedPass = [];
  const seenPhone = new Set();
  for (const s of students) {
    const avg = avgOf(String(s._id));
    if (kind === 'results' && avg === null) { noResult.push(s.fullName); continue; }
    if (kind === 'at_risk') { if (avg === null) { noResult.push(s.fullName); continue; } if (avg >= PASS_MARK) { skippedPass.push(s.fullName); continue; } }
    const phone = firstKenyanMobile(s.parentPhone);
    if (!phone) { noPhone.push({ name: s.fullName, raw: s.parentPhone || '' }); continue; }
    const c = { learner: clean(s.fullName, 40), school: schoolName, exam: examLabel, avg, className: s.class?.name || '',
      showPosition, ...(pos[String(s._id)] || {}) };
    const message = kind === 'custom' ? fillCustom(customText, c) : wording[kind](c);
    /* one parent with two children gets both messages (they differ); an identical message to the same number is sent once */
    const key = phone + '|' + message;
    if (seenPhone.has(key)) continue;
    seenPhone.add(key);
    out.push({ student: s._id, name: s.fullName, phone, message, segments: segmentsOf(message) });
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
      school: p.school, kind: p.kind, exams: { $all: p.exams.map(e => e._id) }, createdAt: { $gte: since }, status: { $ne: 'stopped' },
    }).select('createdAt sent').lean() : null;
    res.status(200).json({
      success: true,
      recipients: p.out.length, segments,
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

/* ── SEND: confirmed; works in the background, progress is read from the log ── */
exports.send = async (req, res, next) => {
  try {
    if (req.body.confirm !== true) return res.status(400).json({ success: false, message: 'Confirm the preview first.' });
    if (!process.env.PING_API_KEY && !process.env.AT_API_KEY && process.env.SMS_DRY_RUN !== '1') {
      return res.status(503).json({ success: false, message: 'SMS is not set up on the server yet (missing PING_API_KEY).' });
    }
    const p = await plan(req);
    if (p.error) return res.status(400).json({ success: false, message: p.error });
    if (!p.out.length) return res.status(400).json({ success: false, message: 'No parent with a valid phone number to send to.' });

    const left = DAILY_LIMIT - await sentToday(p.school);
    if (p.out.length > left) {
      return res.status(429).json({ success: false, message: `Daily limit: this school can send ${Math.max(left, 0)} more message(s) today (${p.out.length} needed).` });
    }
    if (p.kind !== 'custom' && req.body.force !== true) {
      const dup = await SmsLog.findOne({ school: p.school, kind: p.kind, exams: { $all: p.exams.map(e => e._id) }, createdAt: { $gte: new Date(Date.now() - 24 * 3600 * 1000) }, status: { $ne: 'stopped' } }).lean();
      if (dup) return res.status(409).json({ success: false, code: 'ALREADY_SENT', message: 'This was already sent in the last 24 hours.' });
    }
    const running = await SmsLog.findOne({ school: p.school, status: 'sending', createdAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) } }).lean();
    if (running) return res.status(409).json({ success: false, message: 'Another send is still in progress. Wait for it to finish.' });

    const log = await SmsLog.create({
      school: p.school, user: req.user._id, userName: req.user.fullName, kind: p.kind,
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
    const rows = await SmsLog.find({ school: req.user.school }).sort({ createdAt: -1 }).limit(20).select('-failures').lean();
    res.status(200).json({ success: true, logs: rows });
  } catch (e) { next(e); }
};

exports.logOne = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid id.' });
    const row = await SmsLog.findOne({ _id: req.params.id, school: req.user.school }).lean();
    if (!row) return res.status(404).json({ success: false, message: 'Not found.' });
    res.status(200).json({ success: true, log: row });
  } catch (e) { next(e); }
};

/* ── test box in Settings ─────────────────────────────────── */
exports.sendTest = async (req, res, next) => {
  try {
    const phone = firstKenyanMobile(req.body.phone);
    const message = clean(req.body.message, 160);
    if (!phone || !message) return res.status(400).json({ success: false, message: 'Enter a valid Kenyan phone number and a message.' });
    const result = await SMS.sendSMS({ to: phone, message });
    res.status(200).json({ success: !!result.success, result: { success: !!result.success, error: result.error } });
  } catch (e) { next(e); }
};
