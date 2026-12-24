const mongoose = require('mongoose');

const replySchema = new mongoose.Schema({
  from: { type: String, enum: ['school', 'superadmin'], required: true },
  text: { type: String, trim: true, maxlength: 2000, required: true },
  at  : { type: Date, default: Date.now },
}, { _id: false });

const ticketSchema = new mongoose.Schema({
  school : { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  user   : { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: String,
  subject: { type: String, trim: true, maxlength: 120, required: true },
  message: { type: String, trim: true, maxlength: 2000, required: true },
  status : { type: String, enum: ['open', 'answered', 'closed'], default: 'open', index: true },
  replies: [replySchema],
}, { timestamps: true });

module.exports = mongoose.model('SupportTicket', ticketSchema);
