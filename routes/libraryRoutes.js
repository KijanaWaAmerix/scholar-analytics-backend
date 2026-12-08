/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Library routes
   Mounted in server.js as:  app.use('/api/library', ...)
   Teachers and admins give and send back books.
   Only a librarian can see every class and clear a return.
═══════════════════════════════════════════════════════════ */

const express = require('express');
const router  = express.Router();
const c = require('../controllers/libraryController');
const { protect, checkSchool } = require('../middleware/authMiddleware');
const { authorize }            = require('../middleware/roleMiddleware');

router.use(protect, checkSchool);

const shelf = '/class/:classId/subject/:subjectId';

/* Librarian only */
router.get ('/overview',                         authorize('librarian'), c.overview);
router.post(`${shelf}/loans/:loanId/confirm`,    authorize('librarian'), c.confirm);
router.post(`${shelf}/loans/:loanId/reject`,     authorize('librarian'), c.reject);

/* Any teacher in the school */
router.get   (shelf,                             authorize('teacher', 'admin'), c.getShelf);
router.post  (`${shelf}/loans`,                  authorize('teacher', 'admin'), c.giveBook);
router.post  (`${shelf}/loans/:loanId/return`,   authorize('teacher', 'admin'), c.sendBack);
router.delete(`${shelf}/loans/:loanId`,          authorize('teacher', 'admin'), c.undoLoan);

module.exports = router;
