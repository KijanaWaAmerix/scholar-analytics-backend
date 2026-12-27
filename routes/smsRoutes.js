const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/smsController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

const authorize = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ success:false, message:'Not authorized.' });
  }
  next();
};

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);
/* Sending and the message log: administrators only.
   Parents' phone numbers: administrators and the class teacher of that class (the controller checks the class). */
router.get ('/phones',   authorize('admin','superadmin','teacher'), ctrl.phonesList);
router.post('/phones',   authorize('admin','superadmin','teacher'), ctrl.phonesSave);

router.use(authorize('admin','superadmin'));
router.get ('/status',   ctrl.status);
router.post('/test',     ctrl.sendTest);
router.post('/preview',  ctrl.preview);
router.post('/send',     ctrl.send);
router.get ('/logs',     ctrl.logs);
router.get ('/logs/:id', ctrl.logOne);

module.exports = router;
