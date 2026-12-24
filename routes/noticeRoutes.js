const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/noticeController');
const { protect, checkSchool } = require('../middleware/authMiddleware');

/* School users: banners and problem reports */
router.use(protect, checkSchool);
router.get('/announcements', ctrl.myAnnouncements);
router.get('/support',       ctrl.myTickets);
router.post('/support',      ctrl.createTicket);

module.exports = router;
