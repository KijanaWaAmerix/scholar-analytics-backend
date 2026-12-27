/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Class Routes
   File: backend/routes/classRoutes.js
   Change: seed-defaults route removed
═══════════════════════════════════════════════════════════ */

const express = require('express');
const router  = express.Router();

const {
  myClasses,
  getAllClasses,
  getClass,
  createClass,
  updateClass,
  deleteClass,
  setClassStaff,
} = require('../controllers/classController');

const { protect, checkSchool }   = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/roleMiddleware');

/* a locked or suspended school is stopped here for every school route, not only in the website */
router.use(protect, checkSchool);

router.get('/mine', myClasses);

/* GET  /api/classes */
/* POST /api/classes */
router.route('/')
  .get(getAllClasses)
  .post(authorize('admin', 'superadmin'), createClass);

router.put('/:id/staff', authorize('admin', 'superadmin'), setClassStaff);

/* GET    /api/classes/:id */
/* PUT    /api/classes/:id */
/* DELETE /api/classes/:id */
router.route('/:id')
  .get(getClass)
  .put(authorize('admin', 'superadmin'), updateClass)
  .delete(authorize('admin', 'superadmin'), deleteClass);

module.exports = router;