const mongoose = require('mongoose');

/* A notice shown as a banner. Empty `schools` = every school. */
const announcementSchema = new mongoose.Schema({
  title    : { type: String, trim: true, maxlength: 120, required: true },
  message  : { type: String, trim: true, maxlength: 1000, required: true },
  level    : { type: String, enum: ['info', 'warning', 'urgent'], default: 'info' },
  schools  : [{ type: mongoose.Schema.Types.ObjectId, ref: 'School' }],
  expiresAt: { type: Date },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('Announcement', announcementSchema);
