const mongoose = require('mongoose');

/* One row per "Send to parents" action: who sent what to how many, and how it went. */
const smsLogSchema = new mongoose.Schema({
  school  : { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  user    : { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  kind    : { type: String, enum: ['results', 'results_full', 'report_ready', 'at_risk', 'custom'], required: true },
  exams   : [{ type: mongoose.Schema.Types.ObjectId, ref: 'Exam' }],
  scope   : { type: String, default: 'all' },        /* class id, or 'all' */
  label   : String,                                   /* "End Term 2 · Term 2 2026" */
  sample  : String,                                   /* the first message, as a parent saw it */
  total   : { type: Number, default: 0 },
  sent    : { type: Number, default: 0 },
  failed  : { type: Number, default: 0 },
  segments: { type: Number, default: 0 },             /* SMS units used (a long text counts more than one) */
  status  : { type: String, enum: ['sending', 'done', 'stopped'], default: 'sending' },
  stopReason: String,
  failures: [{ student: mongoose.Schema.Types.ObjectId, name: String, phone: String, error: String, _id: false }],
}, { timestamps: true });

smsLogSchema.index({ school: 1, createdAt: -1 });
module.exports = mongoose.model('SmsLog', smsLogSchema);
