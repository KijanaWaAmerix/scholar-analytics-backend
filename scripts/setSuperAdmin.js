/* Create or update the superadmin login.
   Email and password are read from the shell, never stored in code:
     SA_EMAIL='you@example.com' SA_PASSWORD='YourStrongPass1' node scripts/setSuperAdmin.js
*/
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

(async () => {
  const email = (process.env.SA_EMAIL || '').trim().toLowerCase();
  const pass  = process.env.SA_PASSWORD || '';
  if (!email || pass.length < 10) { console.error('Set SA_EMAIL and SA_PASSWORD (10+ chars).'); process.exit(1); }
  await mongoose.connect(process.env.MONGO_URI);
  let u = await User.findOne({ role: 'superadmin' }).select('+password');
  if (!u) u = new User({ fullName: 'Scholar Analytics Admin', role: 'superadmin' });
  u.email = email; u.password = pass; u.isActive = true; u.isAccountSetup = true; u.sessionId = undefined;
  await u.save();
  console.log('Superadmin login set for', email);
  await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });
