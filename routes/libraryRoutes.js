/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library routes
   Mounted in server.js as:  app.use('/api/library', ...)
   Librarian only: issue books (name + count), receive them back, see every class.
   Teacher / admin: write each book's number as it is given, tick the returns.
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
router.get ('/saved',                             authorize('librarian'), c.listSaved);
router.get ('/saved/:name',                       authorize('librarian'), c.getSaved);
router.post(batch,                                authorize('librarian'), c.issue);
router.post(`${batch}/:batchId/count`,            authorize('librarian'), c.setCount);
router.post(`${batch}/:batchId/receive`,          authorize('librarian'), c.receive);
router.post(`${batch}/:batchId/reject`,           authorize('librarian'), c.reject);

/* Any teacher in the school */
router.get (shelf,                                authorize('teacher', 'admin'), c.getShelf);
router.post(`${batch}/:batchId/give`,             authorize('teacher', 'admin'), c.give);
router.post(`${batch}/:batchId/undo`,             authorize('teacher', 'admin'), c.undo);
router.post(`${batch}/:batchId/return`,           authorize('teacher', 'admin'), c.sendBack);

/* Printed lists: the librarian, a teacher or an admin can print and save */
router.post(`${batch}/:batchId/snapshot`,         authorize('librarian', 'teacher', 'admin'), c.snapshot);

module.exports = router;
