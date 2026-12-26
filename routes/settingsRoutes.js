const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/settingscontrollers');
const { protect, checkSchool } = require('../middleware/authMiddleware');

const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success:false, message:'Not authorized.' });
  }
  next();
};

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

router.get('/',         ctrl.getSettings);
router.put('/school',   authorize('admin', 'superadmin'), ctrl.updateSchoolInfo);
router.put('/password', ctrl.changePassword);

/* Class teacher + subject teacher names (Reports page) */
router.get('/class-teachers',          ctrl.getClassTeachers);
router.put('/class-teachers/:classId', ctrl.updateClassTeachers);

module.exports = router;