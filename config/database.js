const mongoose = require('mongoose');

/* So the Render logs show when the database link drops and comes back */
mongoose.connection.on('disconnected', () => console.warn('[mongo] disconnected'));
mongoose.connection.on('reconnected',  () => console.log('[mongo] reconnected'));
mongoose.connection.on('error', (e) => console.error('[mongo] error:', e.message));

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS    : 30000,
      socketTimeoutMS             : 45000,
      tls                         : true,
      tlsAllowInvalidCertificates : true,
      tlsAllowInvalidHostnames    : true,
    });

    require('./ensureSuperAdmin')().catch((e) => console.error('[superadmin] sync failed:', e.message));

    console.log(`
╔════════════════════════════════════════╗
║   MongoDB Connected Successfully       ║
║   Host: ${conn.connection.host.substring(0,28).padEnd(28)}║
╚════════════════════════════════════════╝
    `);

  } catch (error) {
    console.error(`
╔════════════════════════════════════════╗
║   MongoDB Connection FAILED            ║
║   ${error.message.substring(0,36).padEnd(36)}║
╚════════════════════════════════════════╝
    `);
    process.exit(1);
  }
};

module.exports = connectDB;