require('dotenv').config();
const mongoose = require('mongoose');
const User     = require('./models/User');

const run = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected...');

    const existing = await User.findOne({ role: 'superadmin' });

    if (existing) {
      console.log('SuperAdmin already exists:', existing.email);
      process.exit(0);
    }

    await User.create({
      fullName      : 'Scholar Analytics Admin',
      email         : 'dankibe1998@gmail.com',
      password      : process.env.SA_PASSWORD || (() => { throw new Error('Set SA_PASSWORD first'); })(),
      role          : 'superadmin',
      isActive      : true,
      isAccountSetup: true,
    });

    console.log('');
    console.log('✅ SuperAdmin created!');
    console.log('══════════════════════════════════');
    console.log('Email   : dankibe1998@gmail.com');
    console.log('Password: (the value of SA_PASSWORD)');
    console.log('══════════════════════════════════');

  } catch (error) {
    console.error('❌ Error:', error.message);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
};

run();