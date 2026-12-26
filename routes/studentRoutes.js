/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Student Routes
   File: backend/routes/studentRoutes.js
═══════════════════════════════════════════════════════════ */

const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/studentController');
const { protect, authorize, checkSchool } = require('../middleware/authMiddleware');

/* All routes require login */
/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

/* GET  /api/students         — get all students (with filters) */
router.get('/',          ctrl.getStudents);

/* GET  /api/students/stats   — get stats */
router.get('/stats',     ctrl.getStats);

/* GET  /api/students/:id     — get one student */
router.get('/:id',       ctrl.getStudent);

/* POST /api/students         — create student */
router.post('/',         authorize('admin','superadmin','teacher'), ctrl.createStudent);   /* teachers: own class only (checked in the controller) */

/* POST /api/students/bulk-import — bulk import */
router.post('/bulk-import', authorize('admin','superadmin'), ctrl.bulkImport);

/* PUT  /api/students/:id     — update student */
router.put('/:id',       authorize('admin','superadmin','teacher'), ctrl.updateStudent);

/* DELETE /api/students/:id   — delete student */
router.delete('/:id',    authorize('admin','superadmin','teacher'), ctrl.deleteStudent);

module.exports = router;