/* The superadmin password lives ONLY in the server's settings (SA_PASSWORD on Render), never in the code,
   because this repository is public. On every start the stored superadmin password is made to match it,
   so it cannot drift and any old default password stops working. */
const User = require('../models/User');

module.exports = async () => {
  const wanted = process.env.SA_PASSWORD;
  if (!wanted) { console.warn('[superadmin] SA_PASSWORD is not set: superadmin password left unchanged'); return; }
  if (wanted.length < 8) { console.error('[superadmin] SA_PASSWORD is shorter than 8 characters: ignored'); return; }

  let user = await User.findOne({ role: 'superadmin' }).select('+password');
  if (!user) {
    await User.create({
      fullName: 'Scholar Analytics Admin',
      email   : (process.env.SA_EMAIL || 'dankibe1998@gmail.com').toLowerCase(),
      password: wanted, role: 'superadmin', isActive: true, isAccountSetup: true,
    });
    console.log('[superadmin] account created');
    return;
  }
  if (!(await user.comparePassword(wanted))) {
    user.password = wanted;          /* hashed by the model on save */
    user.isActive = true;
    await user.save();
    console.log('[superadmin] password updated from SA_PASSWORD');
  }
};
