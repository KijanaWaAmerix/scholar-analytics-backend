/* Shared setup for tests that need a REAL MongoDB (set MONGO_TEST_URI). Two schools, each with its own data. */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret-integration-test-secret';
process.env.NODE_ENV   = 'test';

const mongoose = require('mongoose');
const http     = require('http');

const URI = process.env.MONGO_TEST_URI;
const enabled = !!URI;

let server, base;
const models = () => ({
  School : require('../../models/School'),
  User   : require('../../models/User'),
  Class  : require('../../models/Class'),
  Subject: require('../../models/Subject'),
  Exam   : require('../../models/Exam'),
  Student: require('../../models/Student'),
  Mark   : require('../../models/Mark'),
});

const PASS = 'Passw0rd!Passw0rd';

async function api(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, body: json };
}

async function login(email, password = PASS) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  return r;
}

async function setup() {
  await mongoose.connect(URI);
  await mongoose.connection.dropDatabase();
  const M = models();
  await Promise.all(Object.values(M).map(m => m.init()));

  const future = new Date(Date.now() + 200 * 864e5);
  const world = {};
  for (const key of ['A', 'B']) {
    const school = await M.School.create({ schoolName: 'School ' + key, status: 'active', subscription: { plan: 'standard', expiryDate: future } });
    const admin  = await M.User.create({ fullName: 'Admin ' + key, email: `admin${key}@test.example`.toLowerCase(), password: PASS, role: 'admin', school: school._id, isActive: true, isAccountSetup: true });
    const teacher = await M.User.create({ fullName: 'Teacher ' + key, email: `teacher${key}@test.example`.toLowerCase(), password: PASS, role: 'teacher', school: school._id, isActive: true, isAccountSetup: true });
    const cls    = await M.Class.create({ name: 'Grade 7 ' + key, grade: 7, school: school._id, academicYear: '2026' });
    const subject = await M.Subject.create({ name: 'Maths ' + key, code: 'MAT', class: cls._id, school: school._id });
    const exam   = await M.Exam.create({ name: 'CAT 1', term: 1, academicYear: '2026', class: cls._id, school: school._id });
    const stu    = await M.Student.create({ fullName: 'Learner ' + key + ' One', class: cls._id, school: school._id, gender: 'male' });
    const stu2   = await M.Student.create({ fullName: 'Learner ' + key + ' Two', class: cls._id, school: school._id, gender: 'female' });
    world[key] = { school, admin, teacher, cls, subject, exam, stu, stu2 };
  }
  await M.User.create({ fullName: 'Root', email: 'root@test.example', password: PASS, role: 'superadmin', isActive: true, isAccountSetup: true });

  const app = require('../../server');
  server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;

  for (const key of ['A', 'B']) {
    const r = await login(world[key].admin.email);
    if (r.status !== 200) throw new Error('setup login failed: ' + JSON.stringify(r.body));
    world[key].token = r.body.token;
    const t = await login(world[key].teacher.email);
    world[key].teacherToken = t.body.token;
  }
  return world;
}

async function teardown() {
  if (server) await new Promise(r => server.close(r));
  await mongoose.disconnect();
}

/* a plain-text answer (csv downloads) */
async function text(path, token) {
  const res = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
  return { status: res.status, text: await res.text() };
}

module.exports = { enabled, setup, teardown, api, text, login, models, PASS };
