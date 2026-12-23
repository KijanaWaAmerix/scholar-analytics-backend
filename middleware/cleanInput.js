/* Cleans what arrives from the outside, before any controller sees it.

   1. Database operators: keys that start with "$" or contain "." (or are __proto__ / constructor / prototype)
      are removed from the body, the query string and the URL parts. That blocks "NoSQL injection"
      ({"email":{"$gt":""}}) and prototype pollution of update paths.
   2. Names and titles may not carry HTML: "<" and ">" are removed from name-like fields, so a learner or
      school called <img onerror=...> can never be stored. (The pages also escape everything they show.) */

const NAME_KEYS = new Set([
  'fullName', 'firstName', 'lastName', 'middleName', 'name', 'schoolName', 'schoolMotto', 'motto', 'adminName',
  'teacherName', 'className', 'streamName', 'subjectName', 'examName', 'title', 'address', 'guardianName', 'parentName',
]);

const BAD_KEY = (k) => k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor' || k === 'prototype';

const clean = (node, key) => {
  if (typeof node === 'string') return key && NAME_KEYS.has(key) ? node.replace(/[<>]/g, '') : node;
  if (Array.isArray(node)) return node.map((v) => clean(v, key));
  if (node && typeof node === 'object') {
    const out = {};
    Object.keys(node).forEach((k) => { if (!BAD_KEY(k)) out[k] = clean(node[k], k); });
    return out;
  }
  return node;
};

const cleanInput = (req, res, next) => {
  if (req.body && typeof req.body === 'object') req.body = clean(req.body);
  if (req.query && typeof req.query === 'object') {
    const q = clean(req.query);
    Object.keys(req.query).forEach((k) => { delete req.query[k]; });
    Object.assign(req.query, q);
  }
  if (req.params && typeof req.params === 'object') req.params = clean(req.params);
  next();
};

module.exports = { cleanInput, clean };
