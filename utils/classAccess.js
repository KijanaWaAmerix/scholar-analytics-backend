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

const canManageClass = async (u, classId) => {
  if (isAdmin(u)) return true;
  if (!classId) return false;
  return (await myClassIds(u)).includes(String(classId));
};

const deny = (res, message) => res.status(403).json({ success: false, message: message || 'Only the class teacher of this class or an administrator can do this.' });

module.exports = { isAdmin, myClassIds, canManageClass, deny };
