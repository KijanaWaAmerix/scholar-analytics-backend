const express = require('express');
const router = express.Router();
const ctrl    = require('../controllers/resultsController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

/* GET /api/results/class?classId=&examId= */
/* Reports are for administrators and for the class teacher of that class only */
const { isAdmin, canManageClass, deny } = require('../utils/classAccess');
const Student = require('../models/Student');
const adminOnly   = (req, res, next) => isAdmin(req.user) ? next() : deny(res, 'Only an administrator can print whole-grade reports.');
const ownClass    = async (req, res, next) => { try { return (await canManageClass(req.user, req.query.classId)) ? next() : deny(res, 'Only the class teacher of this class or an administrator can print its reports.'); } catch (e) { next(e); } };
const ownStudent  = async (req, res, next) => {
  try {
    if (isAdmin(req.user)) return next();
    const st = /^[a-f0-9]{24}$/i.test(req.params.studentId) ? await Student.findOne({ _id: req.params.studentId, school: req.user.school }).select('class').lean() : null;
    return st && await canManageClass(req.user, st.class) ? next() : deny(res, 'Only the class teacher of this learner\'s class or an administrator can print this report.');
  } catch (e) { next(e); }
};

router.get('/class', ownClass, ctrl.getClassResults);

/* GET /api/results/grade?grade=&term=&examName=&academicYear=
   Ranks every stream/class sharing the same grade together
   (e.g. "Grade 7 East" + "Grade 7 West" combined) */
router.get('/grade', adminOnly, ctrl.getGradeResults);

/* GET /api/results/student/:studentId */
router.get('/student/:studentId', ownStudent, ctrl.getStudentResults);

/* POST /api/results/import-marks */
router.post('/import-marks', ctrl.importMarksFromExcel);

module.exports = router;