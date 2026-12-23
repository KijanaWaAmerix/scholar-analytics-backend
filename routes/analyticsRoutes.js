const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/analyticsController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

router.get('/overview',            ctrl.getOverview);
router.get('/class-comparison',    ctrl.getClassComparison);
router.get('/trend',               ctrl.getTrend);
router.get('/subject-performance', ctrl.getSubjectPerformance);
router.get('/grade-distribution',  ctrl.getGradeDistribution);
router.get('/at-risk',             ctrl.getAtRisk);

module.exports = router;