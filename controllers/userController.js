/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — School User Management (Admin)
   File: backend/controllers/userController.js

   Lets a SCHOOL ADMIN manage the teachers of THEIR OWN school:
     list users · create teacher (admin sets the password)
     edit teacher · activate / deactivate · reset password

   Safety rules enforced here:
     • Every query is scoped to req.user.school — an admin can never
       see or change another school's users.
     • Only role 'teacher' accounts can be changed. Admins and the
       SuperAdmin are never touched by these endpoints.
     • The role and school of a new account are set by the server,
       never taken from the request body.
═══════════════════════════════════════════════════════════ */

const crypto = require('crypto');
const User   = require('../models/User');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

/* Fields that are safe to send back to the browser */
const PUBLIC_FIELDS =
  'fullName email phone role isActive isAccountSetup lastLogin createdAt';

/* Random, easy-to-read password (no 0/O, 1/l/I) with upper, lower, digit */
const generatePassword = (length = 10) => {
  const upper  = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower  = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all    = upper + lower + digits;
  const pick   = (set) => set[crypto.randomInt(set.length)];

  const chars = [pick(upper), pick(lower), pick(digits)];
  while (chars.length < length) chars.push(pick(all));

  for (let i = chars.length - 1; i > 0; i--) {          // shuffle
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
};

const schoolOnly = (req, res) => {
  if (!req.user?.school) {
    res.status(403).json({
      success: false,
      message: 'No school is linked to this account.',
    });
    return false;
  }
  return true;
};

/* Find a TEACHER that belongs to the admin's school, or answer 404 */
const findOwnTeacher = async (req, res) => {
  const teacher = await User.findOne({
    _id   : req.params.id,
    school: req.user.school,
    role  : { $in: ['teacher', 'librarian'] },
  });

  if (!teacher) {
    res.status(404).json({
      success: false,
      message: 'Teacher not found in your school.',
    });
    return null;
  }
  return teacher;
};

const ClassModel = require('../models/Class');
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

/* Class teacher of: sets Class.classTeacher for the chosen classes (one class teacher per class) and frees
   the classes this teacher no longer has. Returns who each taken-over class belonged to before. */
const assignClasses = async (school, teacher, classIds) => {
  if (!Array.isArray(classIds) || teacher.role !== 'teacher') return [];
  const ids = [...new Set(classIds.filter(isId).map(String))].slice(0, 30);
  const valid = await ClassModel.find({ _id: { $in: ids }, school }).populate('classTeacher', 'fullName').select('name classTeacher classTeacherName').lean();
  const validIds = valid.map(c => c._id);
  const taken = valid.filter(c => c.classTeacher && String(c.classTeacher._id) !== String(teacher._id))
    .map(c => ({ className: c.name, from: c.classTeacher.fullName }));
  await ClassModel.updateMany({ school, classTeacher: teacher._id, _id: { $nin: validIds } }, { classTeacher: null });
  if (validIds.length) {
    await ClassModel.updateMany({ school, _id: { $in: validIds } }, { classTeacher: teacher._id });
    /* the name printed on report cards: fill it in when still empty */
    await ClassModel.updateMany({ school, _id: { $in: validIds }, $or: [{ classTeacherName: '' }, { classTeacherName: null }, { classTeacherName: { $exists: false } }] }, { classTeacherName: teacher.fullName });
  }
  return taken;
};
/* Classes taught: Class.teachers. Unlike class teacher, many teachers can teach one class. */
const assignTeaching = async (school, teacher, classIds) => {
  if (!Array.isArray(classIds) || teacher.role !== 'teacher') return;
  const ids = [...new Set(classIds.filter(isId).map(String))].slice(0, 60);
  const valid = await ClassModel.find({ _id: { $in: ids }, school }).select('_id').lean();
  const validIds = valid.map(c => c._id);
  await ClassModel.updateMany({ school, teachers: teacher._id, _id: { $nin: validIds } }, { $pull: { teachers: teacher._id } });
  if (validIds.length) await ClassModel.updateMany({ school, _id: { $in: validIds } }, { $addToSet: { teachers: teacher._id } });
};
const teachingOf = async (school, userIds) => {
  const rows = await ClassModel.find({ school, teachers: { $in: userIds } }).select('name grade teachers').sort({ grade: 1, name: 1 }).lean();
  const map = {};
  rows.forEach(c => (c.teachers || []).forEach(t => { (map[String(t)] = map[String(t)] || []).push({ _id: c._id, name: c.name, grade: c.grade }); }));
  return map;
};
const classesOf = async (school, userIds) => {
  const rows = await ClassModel.find({ school, classTeacher: { $in: userIds } }).select('name classTeacher').lean();
  const map = {};
  rows.forEach(c => { (map[String(c.classTeacher)] = map[String(c.classTeacher)] || []).push({ _id: c._id, name: c.name }); });
  return map;
};

const publicUser = (u) => ({
  _id           : u._id,
  fullName      : u.fullName,
  email         : u.email,
  phone         : u.phone || '',
  role          : u.role,
  isActive      : u.isActive,
  isAccountSetup: u.isAccountSetup,
  lastLogin     : u.lastLogin || null,
  createdAt     : u.createdAt,
});

/* ══════════════════════════════════════════════════════════
   1. LIST  — GET /api/users
══════════════════════════════════════════════════════════ */
exports.getSchoolUsers = async (req, res, next) => {
  try {
    if (!schoolOnly(req, res)) return;

    const users = await User.find({
      school: req.user.school,
      role  : { $in: ['admin', 'teacher', 'librarian'] },
    })
      .select(PUBLIC_FIELDS)
      .sort({ role: 1, fullName: 1 })
      .lean();

    const ids = users.map(u => u._id);
    const byUser = await classesOf(req.user.school, ids);
    const taught = await teachingOf(req.user.school, ids);
    res.status(200).json({ success: true, count: users.length, users: users.map(u => ({ ...u, classTeacherOf: byUser[String(u._id)] || [], teachesClasses: taught[String(u._id)] || [] })) });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   2. CREATE TEACHER  — POST /api/users/teachers
   Body: { fullName, email, phone?, password? }
   If no password is sent, a strong one is generated.
   The plain password is returned ONCE so the admin can hand it over.
══════════════════════════════════════════════════════════ */
const createStaff = (role, label, limit) => async (req, res, next) => {
  try {
    if (!schoolOnly(req, res)) return;

    if (limit && await User.countDocuments({ school: req.user.school, role }) >= limit) {
      return res.status(400).json({
        success: false,
        message: `A school can have at most ${limit} ${label} accounts.`,
      });
    }

    const fullName = String(req.body.fullName || '').trim();
    const email    = String(req.body.email    || '').toLowerCase().trim();
    const phone    = String(req.body.phone    || '').trim();
    let   password = String(req.body.password || '');

    if (!fullName || !email) {
      return res.status(400).json({
        success: false,
        message: `${label[0].toUpperCase()}${label.slice(1)} name and email are required.`,
      });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }

    const generated = !password;
    if (generated) password = generatePassword();

    if (password.length < MIN_PASSWORD) {
      return res.status(400).json({
        success: false,
        message: `Password must be at least ${MIN_PASSWORD} characters.`,
      });
    }

    if (await User.findOne({ email })) {
      return res.status(400).json({
        success: false,
        message: 'That email address is already registered.',
      });
    }

    /* The model's pre-save hook hashes the password */
    const teacher = await User.create({
      fullName,
      email,
      phone,
      password,
      role,
      school        : req.user.school,
      isActive      : true,
      isAccountSetup: true,       // can sign in straight away
    });

    const taken = await assignClasses(req.user.school, teacher, req.body.classIds);
    await assignTeaching(req.user.school, teacher, req.body.teachClassIds);

    res.status(201).json({
      success    : true,
      message    : `${label[0].toUpperCase()}${label.slice(1)} account created for ${fullName}.`,
      user       : publicUser(teacher),
      reassigned : taken,
      credentials: { email, password, generated },
    });
  } catch (error) {
    next(error);
  }
};

exports.createTeacher   = createStaff('teacher', 'teacher');
exports.createLibrarian = createStaff('librarian', 'librarian', 2);   /* two per school */

/* ══════════════════════════════════════════════════════════
   3. EDIT TEACHER  — PUT /api/users/:id
   Body: { fullName?, email?, phone? }
══════════════════════════════════════════════════════════ */
exports.updateTeacher = async (req, res, next) => {
  try {
    if (!schoolOnly(req, res)) return;

    const teacher = await findOwnTeacher(req, res);
    if (!teacher) return;

    if (req.body.fullName !== undefined) {
      const fullName = String(req.body.fullName).trim();
      if (!fullName) {
        return res.status(400).json({
          success: false,
          message: 'Teacher name cannot be empty.',
        });
      }
      teacher.fullName = fullName;
    }

    if (req.body.email !== undefined) {
      const email = String(req.body.email).toLowerCase().trim();
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid email address.',
        });
      }
      if (email !== teacher.email) {
        const taken = await User.findOne({ email, _id: { $ne: teacher._id } });
        if (taken) {
          return res.status(400).json({
            success: false,
            message: 'That email address is already registered.',
          });
        }
        teacher.email = email;
      }
    }

    if (req.body.phone !== undefined) {
      teacher.phone = String(req.body.phone).trim();
    }

    await teacher.save();
    const taken = await assignClasses(req.user.school, teacher, req.body.classIds);
    await assignTeaching(req.user.school, teacher, req.body.teachClassIds);

    res.status(200).json({
      success: true,
      message: 'Teacher details updated.',
      user   : publicUser(teacher),
      reassigned: taken,
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   4. ACTIVATE / DEACTIVATE  — PATCH /api/users/:id/toggle
   A deactivated teacher cannot sign in. Their marks, subjects and
   history stay intact, so nothing breaks.
══════════════════════════════════════════════════════════ */
exports.toggleTeacher = async (req, res, next) => {
  try {
    if (!schoolOnly(req, res)) return;

    const teacher = await findOwnTeacher(req, res);
    if (!teacher) return;

    teacher.isActive = !teacher.isActive;
    await teacher.save();

    res.status(200).json({
      success: true,
      message: teacher.isActive
        ? `${teacher.fullName} has been activated.`
        : `${teacher.fullName} has been deactivated.`,
      user   : publicUser(teacher),
    });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   5. RESET PASSWORD  — POST /api/users/:id/reset-password
   Body: { password? }   (blank = generate a strong one)
   Passwords are stored hashed, so they can never be "viewed" again —
   the admin sets a new one instead.
══════════════════════════════════════════════════════════ */
exports.resetTeacherPassword = async (req, res, next) => {
  try {
    if (!schoolOnly(req, res)) return;

    const teacher = await findOwnTeacher(req, res);
    if (!teacher) return;

    let password = String(req.body.password || '');
    const generated = !password;
    if (generated) password = generatePassword();

    if (password.length < MIN_PASSWORD) {
      return res.status(400).json({
        success: false,
        message: `Password must be at least ${MIN_PASSWORD} characters.`,
      });
    }

    teacher.password       = password;     // hashed by the pre-save hook
    teacher.isAccountSetup = true;
    await teacher.save();

    res.status(200).json({
      success    : true,
      message    : `Password reset for ${teacher.fullName}.`,
      credentials: { email: teacher.email, password, generated },
    });
  } catch (error) {
    next(error);
  }
};