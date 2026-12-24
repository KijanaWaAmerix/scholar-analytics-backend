const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/superAdminController');
const notice  = require('../controllers/noticeController');
const bulk    = require('../controllers/bulkExportController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { auditSuperAdmin } = require('../middleware/auditMiddleware');

router.use(protect);
router.use(authorize('superadmin'));
router.use(auditSuperAdmin);

router.get('/dashboard',              ctrl.getDashboard);

router.post('/schools/bulk',          bulk.bulkSchools);
router.post('/schools/:id/view-as',   ctrl.viewAsSchool);
router.get('/schools/:id/export',     bulk.exportSchool);
router.get('/schools',                ctrl.getSchools);
router.post('/schools',               ctrl.createSchool);
router.get('/schools/:id',            ctrl.getSchool);
router.put('/schools/:id',            ctrl.updateSchool);
router.patch('/schools/:id/lock',     ctrl.lockSchool);
router.patch('/schools/:id/unlock',   ctrl.unlockSchool);
router.patch('/schools/:id/extend',   ctrl.extendSubscription);
router.post('/schools/:id/reset-admin', ctrl.resetAdminPassword);

router.get('/users',                  ctrl.getAllUsers);
router.patch('/users/:id/toggle',     ctrl.toggleUser);
router.post('/users/:id/reset-password', ctrl.resetUserPassword);
router.post('/users/:id/signout',      ctrl.signOutUser);
router.get('/schools/:id/accounts',   ctrl.getSchoolAccounts);

router.get('/announcements',          notice.listAnnouncements);
router.post('/announcements',         notice.createAnnouncement);
router.delete('/announcements/:id',   notice.deleteAnnouncement);
router.get('/support',                notice.listTickets);
router.post('/support/:id/reply',     notice.replyTicket);
router.patch('/support/:id/close',    notice.closeTicket);

router.get('/payments',               ctrl.getPayments);
router.get('/audit',                  ctrl.getAudit);
router.get('/me/2fa',                 ctrl.twoFaStatus);
router.post('/me/2fa/setup',          ctrl.twoFaSetup);
router.post('/me/2fa/enable',         ctrl.twoFaEnable);
router.post('/me/2fa/disable',        ctrl.twoFaDisable);
router.put('/me',                     ctrl.updateMyCredentials);

router.post('/auto-lock-expired',     ctrl.autoLockExpired);

module.exports = router;