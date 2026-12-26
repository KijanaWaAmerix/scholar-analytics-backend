/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — SuperAdmin Controller
   File: backend/controllers/superAdminController.js
═══════════════════════════════════════════════════════════ */

const School  = require('../models/School');
const User    = require('../models/User');
const Student = require('../models/Student');
const Mark    = require('../models/Mark');
const AuditLog = require('../models/AuditLog');
const Payment  = require('../models/Payment');
const { forgetUser } = require('../middleware/authMiddleware');

/* ══════════════════════════════════════════════════════════
   DASHBOARD STATS
══════════════════════════════════════════════════════════ */
/* A value no token can carry: signs every existing session out. */
const S = require('../utils/sessions');
const revokedMarker = () => 'revoked-' + require('crypto').randomBytes(8).toString('hex');

exports.getDashboard = async (req, res, next) => {
  try {

    const [
      totalSchools,
      activeSchools,
      lockedSchools,
      trialSchools,
      totalUsers,
      totalStudents,
      totalMarks,
      recentSchools,
    ] = await Promise.all([
      School.countDocuments({}),
      School.countDocuments({ status: 'active'   }),
      School.countDocuments({ status: 'locked'   }),
      School.countDocuments({ status: 'trial'    }),
      User.countDocuments({ role: { $ne: 'superadmin' } }),
      Student.countDocuments({}),
      Mark.countDocuments({}),
      School.find({})
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
    ]);

    /* Schools expiring in next 30 days */
    const thirtyDaysFromNow = new Date();
    thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

    const expiringSoon = await School.countDocuments({
      status                  : 'active',
      'subscription.expiryDate': {
        $gte: new Date(),
        $lte: thirtyDaysFromNow,
      },
    });

    const extra = await dashboardExtras();

    res.status(200).json({
      success: true,
      ...extra,
      stats  : {
        totalSchools,
        activeSchools,
        lockedSchools,
        trialSchools,
        expiringSoon,
        totalUsers,
        totalStudents,
        totalMarks,
      },
      recentSchools,
    });

  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   GET ALL SCHOOLS
══════════════════════════════════════════════════════════ */
exports.getSchools = async (req, res, next) => {
  try {
    const { search, status, page = 1, limit = 20 } = req.query;

    const filter = {};
    if (status && status !== 'all') filter.status = status;
    if (search) {
      filter.$or = [
        { schoolName: { $regex: search, $options: 'i' } },
        { schoolEmail:{ $regex: search, $options: 'i' } },
      ];
    }

    const total   = await School.countDocuments(filter);
    const schools = await School.find(filter)
      .sort({ createdAt: -1 })
      .skip((Number(page)-1) * Number(limit))
      .limit(Number(limit))
      .lean();

    /* Enrich with counts */
    const enriched = await Promise.all(
      schools.map(async (s) => {
                const [students, users, admins, adminDoc] = await Promise.all([
          Student.countDocuments({ school: s._id }),
          User.countDocuments({ school: s._id, role:'teacher' }),
          User.countDocuments({ school: s._id, role:'admin' }),
          User.findOne({ school: s._id, role:'admin' }).select('fullName email').lean(),
        ]);
        const daysLeft = s.subscription?.expiryDate
          ? Math.ceil(
              (new Date(s.subscription.expiryDate) - new Date()) /
              (1000 * 60 * 60 * 24)
            )
          : null;

                return {
          ...s,
          students, users, admins, daysLeft,
          studentCount: students,
          adminEmail  : adminDoc?.email    || s.adminEmail || '',
          adminName   : adminDoc?.fullName || s.adminName  || '',
        };
      })
    );

    res.status(200).json({
      success: true,
      schools : enriched,
      pagination: {
        total,
        page : Number(page),
        pages: Math.ceil(total / Number(limit)),
      },
    });

  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   GET SINGLE SCHOOL
══════════════════════════════════════════════════════════ */
exports.getSchool = async (req, res, next) => {
  try {
    const school = await School.findById(req.params.id).lean();
    if (!school) {
      return res.status(404).json({ success:false, message:'School not found.' });
    }

    const [students, teachers, admin] = await Promise.all([
      Student.countDocuments({ school: school._id }),
      User.countDocuments({ school: school._id, role:'teacher' }),
      User.findOne({ school: school._id, role:'admin' })
        .select('fullName email lastLogin'),
    ]);

    res.status(200).json({
      success: true,
      school : { ...school, students, teachers, admin },
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   CREATE SCHOOL
   (Admin password is set directly by the superadmin in the form.
   The school is created first, then the admin account once; if the
   admin cannot be created the school is removed again.)
══════════════════════════════════════════════════════════ */
exports.createSchool = async (req, res, next) => {
  let school = null;
  try {
    const {
      schoolName, schoolMotto, schoolEmail,
      adminName, adminPassword,
      plan, expiryDate,
    } = req.body;

    const adminEmail = (req.body.adminEmail || '').toLowerCase().trim();

    if (!schoolName || !adminEmail || !adminName || !adminPassword) {
      return res.status(400).json({
        success: false,
        message: 'School name, admin name, admin email and admin password are required.',
      });
    }

    if (adminPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Admin password must be at least 8 characters.',
      });
    }

    /* Check email taken */
    const existing = await User.findOne({ email: adminEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `Email ${adminEmail} is already registered.`,
      });
    }

    /* 1. Create the school */
    school = await School.create({
      schoolName,
      schoolMotto,
      schoolEmail,
      status      : 'active',
      subscription: {
        plan      : plan || 'standard',
        expiryDate: expiryDate ? new Date(expiryDate) : undefined,
      },
    });

    /* 2. Create the admin ONCE (pre-save hook hashes the password) */
    await User.create({
      fullName      : adminName,
      email         : adminEmail,
      password      : adminPassword,
      role          : 'admin',
      school        : school._id,
      isActive      : true,
      isAccountSetup: true,
    });

    res.status(201).json({
      success: true,
      message: `School "${schoolName}" created successfully.`,
      school,
      admin  : { email: adminEmail },
    });

  } catch (error) {
    /* Don't leave a school behind with no admin */
    if (school) await School.findByIdAndDelete(school._id).catch(() => {});
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   LOCK SCHOOL
══════════════════════════════════════════════════════════ */
exports.lockSchool = async (req, res, next) => {
  try {
    const { reason } = req.body;

    const school = await School.findByIdAndUpdate(
      req.params.id,
      {
        status      : 'locked',
        lockedAt    : new Date(),
        lockedReason: reason || 'Locked by SuperAdmin',
      },
      { new: true }
    );

    if (!school) {
      return res.status(404).json({ success:false, message:'School not found.' });
    }

    res.status(200).json({
      success: true,
      message: `${school.schoolName} has been locked.`,
      school,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   UNLOCK SCHOOL
══════════════════════════════════════════════════════════ */
exports.unlockSchool = async (req, res, next) => {
  try {
    const school = await School.findByIdAndUpdate(
      req.params.id,
      {
        status      : 'active',
        lockedAt    : null,
        lockedReason: null,
      },
      { new: true }
    );

    if (!school) {
      return res.status(404).json({ success:false, message:'School not found.' });
    }

    res.status(200).json({
      success: true,
      message: `${school.schoolName} has been unlocked.`,
      school,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   EXTEND SUBSCRIPTION
══════════════════════════════════════════════════════════ */
exports.extendSubscription = async (req, res, next) => {
  try {
    const { months, plan } = req.body;
    const school           = await School.findById(req.params.id);

    if (!school) {
      return res.status(404).json({ success:false, message:'School not found.' });
    }

    /* Extend from today or from current expiry — whichever is later */
    const base = school.subscription?.expiryDate > new Date()
      ? new Date(school.subscription.expiryDate)
      : new Date();

    base.setMonth(base.getMonth() + Number(months || 12));

    school.subscription.expiryDate = base;
    school.subscription.autoLock   = false;
    if (plan) school.subscription.plan = plan;

    /* Auto unlock if was locked */
    if (school.status === 'locked' &&
        school.lockedReason?.includes('expired')) {
      school.status       = 'active';
      school.lockedAt     = null;
      school.lockedReason = null;
    }

    await school.save();

    /* Optional payment record (amount / M-Pesa code) */
    const amount = Number(req.body.amount);
    if (amount > 0 || req.body.reference) {
      await Payment.create({
        school: school._id,
        amount: amount > 0 ? amount : 0,
        reference: typeof req.body.reference === 'string' ? req.body.reference.slice(0, 60) : undefined,
        months: Number(months || 12),
        plan: school.subscription.plan,
        recordedBy: req.user._id,
      });
    }

    res.status(200).json({
      success   : true,
      message   : `Subscription extended to ${base.toDateString()}.`,
      school,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   UPDATE SCHOOL
══════════════════════════════════════════════════════════ */
exports.updateSchool = async (req, res, next) => {
  try {
    const {
      schoolName, schoolMotto, schoolEmail, status,
      adminName, adminPassword, plan, expiryDate,
    } = req.body;

    const school = await School.findById(req.params.id);
    if (!school) {
      return res.status(404).json({ success:false, message:'School not found.' });
    }

    /* ── 1. Check the admin changes FIRST so nothing is half-saved ── */
    const admin = await User.findOne({ school: school._id, role: 'admin' });

    let newAdminEmail = null;
    if (req.body.adminEmail !== undefined) {
      newAdminEmail = String(req.body.adminEmail || '').toLowerCase().trim();
      if (!newAdminEmail) {
        return res.status(400).json({ success:false, message:'Admin email cannot be empty.' });
      }
    }
    if (admin && newAdminEmail && newAdminEmail !== admin.email) {
      const taken = await User.findOne({ email: newAdminEmail, _id: { $ne: admin._id } });
      if (taken) {
        return res.status(400).json({
          success: false,
          message: `Email ${newAdminEmail} is already registered.`,
        });
      }
    }
    if (adminPassword && String(adminPassword).length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Admin password must be at least 8 characters.',
      });
    }

    /* ── 2. School details (only fields that were actually sent) ── */
    if (schoolName  !== undefined && String(schoolName).trim()) school.schoolName  = String(schoolName).trim();
    if (schoolMotto !== undefined) school.schoolMotto = schoolMotto;
    if (schoolEmail !== undefined) school.schoolEmail = schoolEmail;
    if (status) school.status = status;
    if (plan) school.set('subscription.plan', plan);
    if (expiryDate !== undefined) {
      school.set('subscription.expiryDate', expiryDate ? new Date(expiryDate) : undefined);
    }
    await school.save();

    /* ── 3. The school admin's login (name, email, password) ── */
    let adminChanged = false;
    if (admin) {
      if (adminName !== undefined && String(adminName).trim() &&
          String(adminName).trim() !== admin.fullName) {
        admin.fullName = String(adminName).trim();
        adminChanged = true;
      }
      if (newAdminEmail && newAdminEmail !== admin.email) {
        admin.email = newAdminEmail;
        adminChanged = true;
      }
      if (adminPassword) {
        admin.password       = adminPassword;   /* hashed by the pre-save hook */
        admin.isAccountSetup = true;
        adminChanged = true;
      }
      if (adminChanged) await admin.save();
    }

    res.status(200).json({
      success      : true,
      school,
      adminUpdated : adminChanged,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   RESET SCHOOL ADMIN PASSWORD
══════════════════════════════════════════════════════════ */
exports.resetAdminPassword = async (req, res, next) => {
  try {
    const admin = await User.findOne({
      school: req.params.id,
      role  : 'admin',
    });

    if (!admin) {
      return res.status(404).json({ success:false, message:'Admin not found.' });
    }

    const newPassword   = require('../utils/tempPassword').tempPassword();
    admin.password      = newPassword;
    admin.isAccountSetup= true;
    await admin.save();

    res.status(200).json({
      success    : true,
      message    : 'Admin password reset.',
      newPassword,
      adminEmail : admin.email,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   GET ALL USERS (across all schools)
══════════════════════════════════════════════════════════ */
/* a typed search is text, never a pattern */
const escapeRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

exports.getAllUsers = async (req, res, next) => {
  try {
    const { search, role, school, page=1, limit=30 } = req.query;

    const filter = { role: { $ne:'superadmin' } };
    if (role   && role   !== 'all') filter.role   = role;
    if (school && school !== 'all') filter.school = school;
    if (search) {
      filter.$or = [
        { fullName: { $regex:escapeRe(search), $options:'i' } },
        { email   : { $regex:escapeRe(search), $options:'i' } },
      ];
    }

    const total = await User.countDocuments(filter);
    const users = await User.find(filter)
      .populate('school','schoolName')
      .sort({ createdAt:-1 })
      .skip((Number(page)-1)*Number(limit))
      .limit(Number(limit))
      .select('-password -resetPasswordToken -accountSetupToken')
      .lean();

    res.status(200).json({
      success: true,
      users,
      pagination: { total, page:Number(page), pages:Math.ceil(total/Number(limit)) },
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   TOGGLE USER ACTIVE
══════════════════════════════════════════════════════════ */
exports.toggleUser = async (req, res, next) => {
  try {
    const user = await User.findOne({
      _id : req.params.id,
      role: { $ne:'superadmin' },
    });

    if (!user) {
      return res.status(404).json({ success:false, message:'User not found.' });
    }

    user.isActive = !user.isActive;
    await user.save({ validateBeforeSave:false });

    res.status(200).json({
      success  : true,
      isActive : user.isActive,
      message  : `User ${user.isActive ? 'activated' : 'deactivated'}.`,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   AUTO LOCK EXPIRED SCHOOLS
══════════════════════════════════════════════════════════ */
exports.autoLockExpired = async (req, res, next) => {
  try {
    const result = await School.updateMany(
      {
        status                  : 'active',
        'subscription.autoLock' : true,
        'subscription.expiryDate': { $lt: new Date() },
      },
      {
        $set: {
          status      : 'locked',
          lockedAt    : new Date(),
          lockedReason: 'Subscription expired — auto locked',
        },
      }
    );

    res.status(200).json({
      success: true,
      message: `${result.modifiedCount} school(s) auto-locked.`,
      count  : result.modifiedCount,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   ALL ACCOUNTS OF ONE SCHOOL (admin, teachers, librarians ...)
   Passwords are stored scrambled and can never be shown: use
   "set new password", which shows a fresh one once.
══════════════════════════════════════════════════════════ */
exports.getSchoolAccounts = async (req, res, next) => {
  try {
    const users = await User.find({ school: req.params.id, role: { $ne: 'superadmin' } })
      .select('fullName email phone role isActive isAccountSetup lastLogin createdAt sessionId +sessions passwordChangedAt')
      .sort({ role: 1, fullName: 1 })
      .lean();

    res.status(200).json({
      success : true,
      accounts: users.map(({ sessionId, sessions, passwordChangedAt, ...u }) => {
        const devices = S.live({ sessions, passwordChangedAt }).map(d => ({ device: d.device, ip: d.ip, since: d.createdAt }));
        const legacy  = !!sessionId && !String(sessionId).startsWith('revoked-') && !devices.length;
        return { ...u, deviceCount: devices.length || (legacy ? 1 : 0), maxDevices: S.MAX_DEVICES, devices, signedIn: devices.length > 0 || legacy };
      }),
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   SET A NEW PASSWORD FOR ANY ACCOUNT (shown once)
══════════════════════════════════════════════════════════ */
exports.resetUserPassword = async (req, res, next) => {
  try {
    const user = await User.findOne({ _id: req.params.id, role: { $ne: 'superadmin' } });
    if (!user) return res.status(404).json({ success:false, message:'Account not found.' });

    const newPassword    = require('../utils/tempPassword').tempPassword();
    user.password        = newPassword;      /* hashed on save; also ends the account's older logins */
    user.isAccountSetup  = true;
    user.sessionId       = revokedMarker();
    user.sessions        = [];
    await user.save();
    require('../middleware/authMiddleware').forgetUser(user._id);

    res.status(200).json({
      success    : true,
      message    : 'New password set. Share it with the user now: it will not be shown again.',
      newPassword,
      email      : user.email,
      fullName   : user.fullName,
    });
  } catch (error) {
    next(error);
  }
};


/* ══════════════════════════════════════════════════════════
   AUDIT TRAIL + LOGIN HISTORY  (GET /superadmin/audit?kind=&page=)
══════════════════════════════════════════════════════════ */
exports.getAudit = async (req, res, next) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 50;
    const q = {};
    if (['action', 'login'].includes(req.query.kind)) q.kind = req.query.kind;
    if (/^[a-f0-9]{24}$/i.test(req.query.school || '')) q.school = req.query.school;
    const [rows, total] = await Promise.all([
      AuditLog.find(q).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      AuditLog.countDocuments(q),
    ]);
    res.status(200).json({ success: true, total, page, pages: Math.ceil(total / limit), logs: rows });
  } catch (error) { next(error); }
};

/* ══════════════════════════════════════════════════════════
   CHANGE MY OWN EMAIL / PASSWORD  (PUT /superadmin/me)
   Needs the current password. Signs out every other device.
══════════════════════════════════════════════════════════ */
exports.updateMyCredentials = async (req, res, next) => {
  try {
    const { currentPassword, newEmail, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' ||
        (newEmail !== undefined && typeof newEmail !== 'string') ||
        (newPassword !== undefined && typeof newPassword !== 'string')) {
      return res.status(400).json({ success:false, message:'Invalid request.' });
    }
    if (!newEmail && !newPassword) {
      return res.status(400).json({ success:false, message:'Give a new email, a new password, or both.' });
    }
    const me = await User.findById(req.user._id).select('+password');
    if (!me || !(await me.comparePassword(currentPassword))) {
      return res.status(401).json({ success:false, message:'Current password is wrong.' });
    }
    if (newEmail) {
      const email = newEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success:false, message:'Enter a valid email.' });
      }
      const taken = await User.findOne({ email, _id: { $ne: me._id } });
      if (taken) return res.status(409).json({ success:false, message:'That email is already used.' });
      me.email = email;
    }
    if (newPassword) {
      if (newPassword.length < 10 || !/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
        return res.status(400).json({ success:false, message:'Password needs 10+ characters with a capital, a small letter and a number.' });
      }
      me.password = newPassword;
    }
    me.sessionId = revokedMarker();
    me.sessions  = [];
    await me.save();
    forgetUser(me._id);
    res.status(200).json({ success:true, message:'Updated. Please log in again.', email: me.email });
  } catch (error) { next(error); }
};


/* ══════════════════════════════════════════════════════════
   DASHBOARD EXTRAS: needs-attention list, revenue, growth
══════════════════════════════════════════════════════════ */
async function dashboardExtras() {
  const now = new Date();
  const in7 = new Date(now.getTime() + 7 * 864e5);
  const ago30 = new Date(now.getTime() - 30 * 864e5);
  const yearAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);

  const [expiring, expiredNotLocked, locked, lastLogins, pay, growth] = await Promise.all([
    School.find({ status: { $in: ['active', 'trial'] }, 'subscription.expiryDate': { $gte: now, $lte: in7 } })
      .select('schoolName subscription.expiryDate').lean(),
    School.find({ status: { $in: ['active', 'trial'] }, 'subscription.expiryDate': { $lt: now } })
      .select('schoolName subscription.expiryDate').lean(),
    School.find({ status: 'locked' }).select('schoolName lockedReason').limit(20).lean(),
    User.aggregate([
      { $match: { role: { $ne: 'superadmin' }, school: { $ne: null } } },
      { $group: { _id: '$school', last: { $max: '$lastLogin' } } },
    ]),
    Payment.aggregate([
      { $group: { _id: { y: { $year: '$paidAt' }, m: { $month: '$paidAt' } }, total: { $sum: '$amount' }, n: { $sum: 1 } } },
      { $sort: { '_id.y': -1, '_id.m': -1 } }, { $limit: 12 },
    ]),
    School.aggregate([
      { $match: { createdAt: { $gte: yearAgo } } },
      { $group: { _id: { y: { $year: '$createdAt' }, m: { $month: '$createdAt' } }, n: { $sum: 1 } } },
      { $sort: { '_id.y': 1, '_id.m': 1 } },
    ]),
  ]);

  const seen = new Map(lastLogins.map(x => [String(x._id), x.last]));
  const live = await School.find({ status: { $in: ['active', 'trial'] } }).select('schoolName').lean();
  const inactive = live
    .filter(sc => { const l = seen.get(String(sc._id)); return !l || l < ago30; })
    .slice(0, 20)
    .map(sc => ({ _id: sc._id, schoolName: sc.schoolName, lastLogin: seen.get(String(sc._id)) || null }));

  return {
    attention: {
      expiringIn7Days: expiring,
      expiredButOpen : expiredNotLocked,
      locked,
      inactive30Days : inactive,
    },
    revenueByMonth : pay,
    newSchoolsByMonth: growth,
  };
}
exports._dashboardExtras = dashboardExtras;

/* ══════════════════════════════════════════════════════════
   PAYMENTS  (GET /superadmin/payments?school=)
══════════════════════════════════════════════════════════ */
exports.getPayments = async (req, res, next) => {
  try {
    const q = {};
    if (/^[a-f0-9]{24}$/i.test(req.query.school || '')) q.school = req.query.school;
    const rows = await Payment.find(q).sort({ paidAt: -1 }).limit(200)
      .populate('school', 'schoolName').lean();
    const total = rows.reduce((a, r) => a + (r.amount || 0), 0);
    res.status(200).json({ success: true, total, payments: rows });
  } catch (error) { next(error); }
};


/* ══════════════════════════════════════════════════════════
   SIGN A USER OUT OF THEIR DEVICE  (POST /superadmin/users/:id/signout)
══════════════════════════════════════════════════════════ */
exports.signOutUser = async (req, res, next) => {
  try {
    const user = await User.findOne({ _id: req.params.id, role: { $ne: 'superadmin' } });
    if (!user) return res.status(404).json({ success:false, message:'User not found.' });
    user.sessionId = revokedMarker();
    user.sessions  = [];
    await user.save({ validateBeforeSave: false });
    forgetUser(user._id);
    res.status(200).json({ success:true, message:'User signed out.' });
  } catch (error) { next(error); }
};


/* ══════════════════════════════════════════════════════════
   TWO-STEP LOGIN for the superadmin
   POST /me/2fa/setup   -> secret (not active yet)
   POST /me/2fa/enable  {code}
   POST /me/2fa/disable {currentPassword, code}
══════════════════════════════════════════════════════════ */
const totp = require('../utils/totp');

exports.twoFaSetup = async (req, res, next) => {
  try {
    const me = await User.findById(req.user._id).select('+totpSecret');
    if (me.totpEnabled) return res.status(400).json({ success:false, message:'Two-step login is already on.' });
    me.totpSecret = totp.newSecret();
    await me.save({ validateBeforeSave: false });
    res.status(200).json({ success:true, secret: me.totpSecret, otpauth: totp.otpauthUrl(me.email, me.totpSecret) });
  } catch (e) { next(e); }
};

exports.twoFaEnable = async (req, res, next) => {
  try {
    const me = await User.findById(req.user._id).select('+totpSecret');
    if (!me.totpSecret || !totp.verify(me.totpSecret, req.body && req.body.code)) {
      return res.status(400).json({ success:false, message:'That code is wrong. Check the phone clock and try again.' });
    }
    me.totpEnabled = true;
    await me.save({ validateBeforeSave: false });
    res.status(200).json({ success:true, message:'Two-step login is on.' });
  } catch (e) { next(e); }
};

exports.twoFaDisable = async (req, res, next) => {
  try {
    const { currentPassword, code } = req.body || {};
    const me = await User.findById(req.user._id).select('+password +totpSecret');
    if (typeof currentPassword !== 'string' || !(await me.comparePassword(currentPassword)) ||
        !totp.verify(me.totpSecret, code)) {
      return res.status(401).json({ success:false, message:'Password or code is wrong.' });
    }
    me.totpEnabled = false;
    me.totpSecret = undefined;
    await me.save({ validateBeforeSave: false });
    res.status(200).json({ success:true, message:'Two-step login is off.' });
  } catch (e) { next(e); }
};

exports.twoFaStatus = async (req, res) => {
  res.status(200).json({ success:true, enabled: !!req.user.totpEnabled });
};


/* ══════════════════════════════════════════════════════════
   VIEW AS SCHOOL (read-only)  POST /superadmin/schools/:id/view-as
   Returns a 30-minute token for the school's admin that cannot change anything.
   Does not sign the real admin out. The call is written to the audit trail.
══════════════════════════════════════════════════════════ */
exports.viewAsSchool = async (req, res, next) => {
  try {
    const school = await School.findById(req.params.id).select('schoolName status subscription lockedReason').lean();
    if (!school) return res.status(404).json({ success:false, message:'School not found.' });
    const admin = await User.findOne({ school: school._id, role: 'admin', isActive: true })
      .select('fullName email role phone').lean();
    if (!admin) return res.status(404).json({ success:false, message:'This school has no active admin account.' });

    const jwt = require('jsonwebtoken');
    const token = jwt.sign(
      { id: admin._id, imp: true, by: String(req.user._id) },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '30m' }
    );
    res.status(200).json({
      success: true,
      token,
      user: { id: admin._id, fullName: admin.fullName, email: admin.email, role: admin.role, phone: admin.phone },
      school: { id: school._id, schoolName: school.schoolName, status: school.status },
      expiresInMinutes: 30,
    });
  } catch (e) { next(e); }
};
