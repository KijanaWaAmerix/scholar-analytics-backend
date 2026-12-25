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
      /* TLS follows the connection string: Atlas (mongodb+srv://) is always encrypted and its certificate is
         checked; a plain local database (docker-compose, tests) uses mongodb:// without TLS. */
      /* Certificate and host-name checks are ON. Emergency switch only: setting MONGO_TLS_INSECURE=true
         on the server turns the checks off again without a new deploy (rollback), and logs a warning. */
      ...(process.env.MONGO_TLS_INSECURE === 'true'
        ? { tlsAllowInvalidCertificates: true, tlsAllowInvalidHostnames: true }
        : {}),
    });
    if (process.env.MONGO_TLS_INSECURE === 'true') {
      console.warn('[mongo] WARNING: MONGO_TLS_INSECURE=true, certificate checks are OFF');
    }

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