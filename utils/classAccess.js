/* Who may manage a class: administrators, and the class teacher assigned to it (Class.classTeacher).
   Other teachers can still enter marks, but cannot see parent contacts, add/delete learners or print reports. */
const Class = require('../models/Class');

const isAdmin = (u) => !!u && (u.role === 'admin' || u.role === 'superadmin');

/* null = every class (admin); otherwise the ids of the classes this teacher is class teacher of */
const myClassIds = async (u) => {
  if (isAdmin(u)) return null;
  if (!u || u.role !== 'teacher') return [];
  const rows = await Class.find({ school: u.school, classTeacher: u._id }).select('_id').lean();
  return rows.map(c => String(c._id));
};

/* null = every class (admin); otherwise the classes a teacher teaches: ticked for them, or the class they are class teacher of */
const teachingClassIds = async (u) => {
  if (isAdmin(u)) return null;
  if (!u || u.role !== 'teacher') return [];
  const rows = await Class.find({ school: u.school, isActive: { $ne: false }, $or: [{ teachers: u._id }, { classTeacher: u._id }] }).select('_id').lean();
  return rows.map(c => String(c._id));
};

/* marks of a class: administrators, and teachers who teach that class */
const canTeachClass = async (u, classId) => {
  if (isAdmin(u)) return true;
  if (!classId || !/^[a-f0-9]{24}$/i.test(String(classId))) return false;
  const ids = await teachingClassIds(u);
  return ids.includes(String(classId));
};

const canManageClass = async (u, classId) => {
  if (isAdmin(u)) return true;
  if (!classId) return false;
  return (await myClassIds(u)).includes(String(classId));
};

const deny = (res, message) => res.status(403).json({ success: false, message: message || 'Only the class teacher of this class or an administrator can do this.' });

module.exports = { isAdmin, myClassIds, canManageClass, teachingClassIds, canTeachClass, deny };
