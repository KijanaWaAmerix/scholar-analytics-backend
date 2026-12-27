const mongoose = require('mongoose');

/* One "Promote learners" run, with enough detail to undo it. */
const promotionBatchSchema = new mongoose.Schema({
  school  : { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  user    : { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  userName: String,
  toYear  : { type: String, required: true },
  status  : { type: String, enum: ['running', 'done', 'undone'], default: 'running' },
  createdClasses : [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }],
  archivedClasses: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Class' }],
  counts : { promoted: { type: Number, default: 0 }, repeated: { type: Number, default: 0 }, completed: { type: Number, default: 0 }, left: { type: Number, default: 0 } },
  items  : [{
    student  : { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
    fromClass: { type: mongoose.Schema.Types.ObjectId, ref: 'Class' },
    toClass  : { type: mongoose.Schema.Types.ObjectId, ref: 'Class', default: null },
    action   : { type: String, enum: ['promoted', 'repeated', 'completed', 'left'] },
    _id      : false,
  }],
  undoneAt: Date,
}, { timestamps: true });

module.exports = mongoose.model('PromotionBatch', promotionBatchSchema);
