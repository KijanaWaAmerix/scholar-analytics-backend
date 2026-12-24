const School  = require('../models/School');
const User    = require('../models/User');
const Class   = require('../models/Class');
const Subject = require('../models/Subject');
const Exam    = require('../models/Exam');
const Student = require('../models/Student');
const Mark    = require('../models/Mark');

const isId = v => /^[a-f0-9]{24}$/i.test(String(v || ''));

/* ══════════════════════════════════════════════════════════
   BULK ACTION  POST /superadmin/schools/bulk
   { ids:[..], action:'lock'|'unlock'|'extend', reason?, months? }
══════════════════════════════════════════════════════════ */
exports.bulkSchools = async (req, res, next) => {
  try {
    const { action } = req.body || {};
    const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.filter(isId))] : [];
    if (!ids.length || ids.length > 200) {
      return res.status(400).json({ success:false, message:'Choose between 1 and 200 schools.' });
    }
    let done = 0;

    if (action === 'lock') {
      const reason = typeof req.body.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200) : 'Locked by SuperAdmin';
      const r = await School.updateMany({ _id: { $in: ids } },
        { status: 'locked', lockedAt: new Date(), lockedReason: reason });
      done = r.modifiedCount ?? r.nModified ?? 0;

    } else if (action === 'unlock') {
      const r = await School.updateMany({ _id: { $in: ids } },
        { status: 'active', lockedAt: null, lockedReason: null });
      done = r.modifiedCount ?? r.nModified ?? 0;

    } else if (action === 'extend') {
      const months = Number(req.body.months);
      if (!(months >= 1 && months <= 36)) {
        return res.status(400).json({ success:false, message:'Months must be 1 to 36.' });
      }
      const schools = await School.find({ _id: { $in: ids } });
      for (const sc of schools) {
        const base = sc.subscription?.expiryDate > new Date() ? new Date(sc.subscription.expiryDate) : new Date();
        base.setMonth(base.getMonth() + months);
        sc.subscription.expiryDate = base;
        sc.subscription.autoLock = false;
        if (sc.status === 'locked' && sc.lockedReason?.includes('expired')) {
          sc.status = 'active'; sc.lockedAt = null; sc.lockedReason = null;
        }
        await sc.save();
        done++;
      }
    } else {
      return res.status(400).json({ success:false, message:'Unknown action.' });
    }

    res.status(200).json({ success:true, message:`${done} school(s) updated.`, updated: done });
  } catch (e) { next(e); }
};

/* ══════════════════════════════════════════════════════════
   EXPORT ONE SCHOOL  GET /superadmin/schools/:id/export
   Streams one JSON file. Contains no passwords.
══════════════════════════════════════════════════════════ */
exports.exportSchool = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ success:false, message:'Bad id.' });
    const school = await School.findById(req.params.id).lean();
    if (!school) return res.status(404).json({ success:false, message:'School not found.' });

    const safe = String(school.schoolName || 'school').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'school';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}-backup-${new Date().toISOString().slice(0,10)}.json"`);

    const q = { school: school._id };
    res.write('{"exportedAt":' + JSON.stringify(new Date()) + ',"school":' + JSON.stringify(school));

    const part = async (name, Model, query, select) => {
      res.write(',"' + name + '":[');
      let first = true;
      const cur = Model.find(query).select(select || '').lean().cursor();
      for await (const doc of cur) {
        res.write((first ? '' : ',') + JSON.stringify(doc));
        first = false;
      }
      res.write(']');
    };

    await part('users',    User,    q, '-password -totpSecret -sessionId -resetPasswordToken -resetPasswordExpire -resetCodeHash -resetCodeExpire -resetCodeAttempts -accountSetupToken');
    await part('classes',  Class,   q);
    await part('subjects', Subject, q);
    await part('exams',    Exam,    q);
    await part('students', Student, q);
    await part('marks',    Mark,    q);
    res.end('}');
  } catch (e) {
    if (res.headersSent) return res.end();   // too late for a JSON error; file will be incomplete
    next(e);
  }
};
