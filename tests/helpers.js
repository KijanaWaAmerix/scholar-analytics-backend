/* Shared set-up for the tests: a fake website folder and a running copy of the app. No database is needed. */
const fs   = require('fs');
const os   = require('os');
const path = require('path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret-test-secret';
process.env.NODE_ENV   = process.env.NODE_ENV   || 'production';

const site = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-site-'));
fs.mkdirSync(path.join(site, 'pages'));
fs.writeFileSync(path.join(site, 'pages', 'login.html'), '<html>login</html>');
process.env.SITE_DIR = site;

const start = () => new Promise((resolve) => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1', () => resolve({ app, server, base: `http://127.0.0.1:${server.address().port}` }));
});

module.exports = { start, site };
