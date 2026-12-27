const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/promotionController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

router.use(protect, checkSchool);
router.use((req, res, next) => {
  if (!req.user || !['admin', 'superadmin'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Only an administrator can promote learners.' });
  next();
});

router.get ('/plan',          ctrl.plan);
router.get ('/students',      ctrl.classStudents);
router.post('/apply',         ctrl.apply);
router.get ('/batches',       ctrl.batches);
router.post('/undo/:id',      ctrl.undo);
router.get ('/completed',     ctrl.completed);
router.get ('/leavers/summary', ctrl.leaversSummary);
router.get ('/leavers/export',  ctrl.leaversExport);
router.post('/leavers/delete',  ctrl.leaversDelete);

module.exports = router;
