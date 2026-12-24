const mongoose = require('mongoose');

/* A subscription payment recorded by the superadmin (e.g. M-Pesa). */
const paymentSchema = new mongoose.Schema({
  school   : { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
  amount   : { type: Number, min: 0, default: 0 },
  method   : { type: String, default: 'mpesa' },
  reference: { type: String, trim: true, maxlength: 60 },
  months   : Number,
  plan     : String,
  paidAt   : { type: Date, default: Date.now },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('Payment', paymentSchema);
