const express = require('express');
const router = express.Router();
const ctrl    = require('../controllers/resultsController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

/* GET /api/results/class?classId=&examId= */
router.get('/class', ctrl.getClassResults);

/* GET /api/results/grade?grade=&term=&examName=&academicYear=
   Ranks every stream/class sharing the same grade together
   (e.g. "Grade 7 East" + "Grade 7 West" combined) */
router.get('/grade', ctrl.getGradeResults);

/* GET /api/results/student/:studentId */
router.get('/student/:studentId', ctrl.getStudentResults);

/* POST /api/results/import-marks */
router.post('/import-marks', ctrl.importMarksFromExcel);

module.exports = router;