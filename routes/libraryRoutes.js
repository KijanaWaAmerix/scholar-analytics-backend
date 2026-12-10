/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library routes
   Mounted in server.js as:  app.use('/api/library', ...)
   Librarian only: issue books, receive them back, see every class.
   Teacher / admin: give numbered copies to learners, send them back.
═══════════════════════════════════════════════════════════ */

const express = require('express');
const router  = express.Router();
const c = require('../controllers/libraryController');
const { protect, checkSchool } = require('../middleware/authMiddleware');
const { authorize }            = require('../middleware/roleMiddleware');

router.use(protect, checkSchool);

const shelf = '/class/:classId/subject/:subjectId';
const batch = `${shelf}/batches`;

/* Librarian only */
router.get ('/options',                           authorize('librarian'), c.options);
router.get ('/overview',                          authorize('librarian'), c.overview);
router.post(batch,                                authorize('librarian'), c.issue);
router.post(`${batch}/:batchId/copies`,           authorize('librarian'), c.addCopies);
router.post(`${batch}/:batchId/remove-copy`,      authorize('librarian'), c.removeCopy);
router.post(`${batch}/:batchId/receive`,          authorize('librarian'), c.receive);
router.post(`${batch}/:batchId/reject`,           authorize('librarian'), c.reject);

/* Any teacher in the school */
router.get (shelf,                                authorize('teacher', 'admin'), c.getShelf);
router.post(`${batch}/:batchId/give`,             authorize('teacher', 'admin'), c.give);
router.post(`${batch}/:batchId/undo`,             authorize('teacher', 'admin'), c.undoGive);
router.post(`${batch}/:batchId/return`,           authorize('teacher', 'admin'), c.sendBack);

module.exports = router;
