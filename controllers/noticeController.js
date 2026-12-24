const Announcement  = require('../models/Announcement');
const SupportTicket = require('../models/SupportTicket');

const isId = v => /^[a-f0-9]{24}$/i.test(String(v || ''));
const str  = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

/* ── School side ─────────────────────────────────────── */
exports.myAnnouncements = async (req, res, next) => {
  try {
    const now = new Date();
    const list = await Announcement.find({
      $and: [
        { $or: [{ schools: { $size: 0 } }, { schools: req.user.school }] },
        { $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }] },
      ],
    }).sort({ createdAt: -1 }).limit(5).select('title message level createdAt').lean();
    res.status(200).json({ success: true, announcements: list });
  } catch (e) { next(e); }
};

exports.createTicket = async (req, res, next) => {
  try {
    const subject = str(req.body.subject, 120);
    const message = str(req.body.message, 2000);
    if (!subject || !message) return res.status(400).json({ success:false, message:'Write a subject and a message.' });
    const open = await SupportTicket.countDocuments({ user: req.user._id, status: { $ne: 'closed' } });
    if (open >= 5) return res.status(429).json({ success:false, message:'You already have 5 open reports. Please wait for replies.' });
    const t = await SupportTicket.create({
      school: req.user.school, user: req.user._id, userName: req.user.fullName, subject, message,
    });
    res.status(201).json({ success: true, ticket: t });
  } catch (e) { next(e); }
};

exports.myTickets = async (req, res, next) => {
  try {
    const rows = await SupportTicket.find({ user: req.user._id }).sort({ updatedAt: -1 }).limit(20).lean();
    res.status(200).json({ success: true, tickets: rows });
  } catch (e) { next(e); }
};

/* ── Superadmin side ─────────────────────────────────── */
exports.listAnnouncements = async (req, res, next) => {
  try {
    const rows = await Announcement.find({}).sort({ createdAt: -1 }).limit(50).populate('schools', 'schoolName').lean();
    res.status(200).json({ success: true, announcements: rows });
  } catch (e) { next(e); }
};

exports.createAnnouncement = async (req, res, next) => {
  try {
    const title = str(req.body.title, 120), message = str(req.body.message, 1000);
    if (!title || !message) return res.status(400).json({ success:false, message:'Title and message are required.' });
    const level = ['info', 'warning', 'urgent'].includes(req.body.level) ? req.body.level : 'info';
    const schools = Array.isArray(req.body.schools) ? req.body.schools.filter(isId) : [];
    let expiresAt;
    if (req.body.days) {
      const d = Number(req.body.days);
      if (d > 0 && d <= 365) expiresAt = new Date(Date.now() + d * 864e5);
    }
    const a = await Announcement.create({ title, message, level, schools, expiresAt, createdBy: req.user._id });
    res.status(201).json({ success: true, announcement: a });
  } catch (e) { next(e); }
};

exports.deleteAnnouncement = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ success:false, message:'Bad id.' });
    await Announcement.findByIdAndDelete(req.params.id);
    res.status(200).json({ success: true });
  } catch (e) { next(e); }
};

exports.listTickets = async (req, res, next) => {
  try {
    const q = ['open', 'answered', 'closed'].includes(req.query.status) ? { status: req.query.status } : {};
    const rows = await SupportTicket.find(q).sort({ updatedAt: -1 }).limit(100).populate('school', 'schoolName').lean();
    res.status(200).json({ success: true, tickets: rows });
  } catch (e) { next(e); }
};

exports.replyTicket = async (req, res, next) => {
  try {
    const text = str(req.body.text, 2000);
    if (!text || !isId(req.params.id)) return res.status(400).json({ success:false, message:'Write a reply.' });
    const t = await SupportTicket.findByIdAndUpdate(req.params.id,
      { $push: { replies: { from: 'superadmin', text } }, status: 'answered' }, { new: true });
    if (!t) return res.status(404).json({ success:false, message:'Report not found.' });
    res.status(200).json({ success: true, ticket: t });
  } catch (e) { next(e); }
};

exports.closeTicket = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ success:false, message:'Bad id.' });
    const t = await SupportTicket.findByIdAndUpdate(req.params.id, { status: 'closed' }, { new: true });
    if (!t) return res.status(404).json({ success:false, message:'Report not found.' });
    res.status(200).json({ success: true });
  } catch (e) { next(e); }
};
