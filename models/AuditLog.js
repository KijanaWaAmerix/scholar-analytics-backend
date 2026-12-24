const mongoose = require('mongoose');

/* One row per superadmin change, or per login. Never holds passwords. */
const auditLogSchema = new mongoose.Schema({
  kind     : { type: String, enum: ['action', 'login'], default: 'action', index: true },
  actor    : { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actorEmail: String,
  action   : String,          // e.g. "PATCH /schools/:id/lock"
  targetId : String,
  school   : { type: mongoose.Schema.Types.ObjectId, ref: 'School', index: true },
  detail   : mongoose.Schema.Types.Mixed,
  ip       : String,
  userAgent: String,
  status   : Number,
}, { timestamps: { createdAt: true, updatedAt: false } });

auditLogSchema.index({ createdAt: -1 });
module.exports = mongoose.model('AuditLog', auditLogSchema);
