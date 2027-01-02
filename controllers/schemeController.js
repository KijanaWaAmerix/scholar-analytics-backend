/* ═══════════════════════════════════════════════════════════
   SCHOLAR ANALYTICS — Scheme of Work Controller
   File: backend/controllers/schemeController.js
   v1: schedule only (weeks, dates, lessons, half-term).
       The lesson content (outcomes, activities, KIQs) is added
       in the next step by the Gemini module.
═══════════════════════════════════════════════════════════ */

const designs            = require('../data/curriculum');
const { generateScheme } = require('../utils/schemeScheduler');
const { getObjectStore } = require('../utils/objectStore');
const { getAi }          = require('../utils/ai');
const { getGemini }      = require('../utils/gemini');
const { getBackupAi }    = require('../utils/backupAi');
const { createContentStore, DESIGN_KEY, SUB_ID } = require('../utils/contentStore');
const { createLessonEngine, buildFallback, keepRelevantNotes, lessonBelongs, languageFor } = require('../utils/lessonContent');
const { runChecks }          = require('../utils/setupCheck');

/* Content store and engine are built on first use, so a missing setting
   never stops the server from starting */
let contentStore;
const getContentStore = () => {
  if (contentStore === undefined) {
    const objects = getObjectStore();
    contentStore = objects ? createContentStore(objects) : null;
  }
  return contentStore;
};

let engine;
const getEngine = () => {
  if (!engine) engine = createLessonEngine({ ai: getAi(), store: getContentStore() });
  return engine;
};

/* A design uploaded to storage replaces the one shipped in the code.
   Kept in memory for 10 minutes. */
const designCache = new Map();
const DESIGN_TTL = 10 * 60 * 1000;

const inflight = new Map();   /* two requests for the same design share one storage read */

const { scrubDeep } = require('../utils/scrubText');

const loadDesign = (key) => {
  if (typeof key !== 'string' || !DESIGN_KEY.test(key)) return Promise.resolve(null);
  const hit = designCache.get(key);
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.design);
  if (inflight.has(key)) return inflight.get(key);
  /* If storage never answers, give up after 30s and use the design shipped with the code,
     so the shared read can never stay stuck for later requests */
  const run = withTimeout(readDesign(key), 30 * 1000, 'Design read')
    .catch((err) => { console.error('Design read failed:', err.message); return designs[key] || null; })
    .then((d) => (d ? scrubDeep(d) : d))
    .finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
};

const readDesign = async (key) => {
  let design = null;
  let failed = false;
  const store = getContentStore();
  if (store) {
    try { design = await store.getDesign(key); }
    catch (err) { failed = true; console.error('Design lookup failed:', err.message); }
  }
  design = design || designs[key] || null;
  /* Clean BEFORE it is remembered: the cached copy is what every later request gets
     (before, only the first request was cleaned, so "Page |." and the Studocu code came back) */
  if (design) design = scrubDeep(design);
  /* A storage hiccup is remembered for 15 seconds only, so one bad moment
     does not hide a design for ten minutes */
  designCache.set(key, { design, until: Date.now() + (failed ? 15 * 1000 : DESIGN_TTL) });
  return design;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isRealDate = (value) => {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

/* ══════════════════════════════════════════════════════════
   @route   GET /api/schemes/designs
   @desc    List the curriculum designs available and their
            sub-strands, so the teacher can pick where the
            scheme starts and ends
   @access  Admin, Teacher
══════════════════════════════════════════════════════════ */
/* The list is the same for everybody, so build it once, load the designs
   several at a time, and keep it for a few minutes. A restart no longer
   makes the first teacher wait for every design to be read one by one. */
const LIST_TTL = 5 * 60 * 1000;
let listCache = { until: 0, value: null, promise: null };

const buildDesignList = async () => {
  const keys = new Set(Object.keys(designs));
  const store = getContentStore();
  let storageProblem = '';
  if (store) {
    try { (await store.listDesignKeys()).forEach((k) => keys.add(k)); }
    catch (err) { console.error('Design list failed:', err.message); storageProblem = err.message; }
  } else {
    storageProblem = 'Storage is not set up on the server (the STORAGE_* settings are missing).';
  }

  const sorted = [...keys].sort();
  const loaded = new Array(sorted.length);
  let next = 0;
  const worker = async () => {
    while (next < sorted.length) {
      const i = next++;
      loaded[i] = await loadDesign(sorted[i]);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const list = [];
  sorted.forEach((key, i) => {
    const design = loaded[i];
    if (!design || !Array.isArray(design.strands)) return;
    list.push({
      key,
      grade           : design.grade,
      learningArea    : design.learning_area,
      lessonsPerWeek  : design.lessons_per_week,
      lessonMinutes   : design.lesson_minutes,
      source          : design.source,
      subStrands      : design.strands.flatMap((strand) =>
        strand.sub_strands.map((sub) => ({
          id         : sub.id,
          name       : sub.name,
          strandId   : strand.id,
          strand     : strand.name,
          lessons    : sub.lessons,
        }))
      ),
    });
  });
  return { list, storageProblem };
};

/* Gives up if storage never answers, so one stuck request can never freeze the list for good */
const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
});

let refreshing = null;
const refreshList = () => {
  if (refreshing) return refreshing;
  refreshing = withTimeout(buildDesignList(), 40 * 1000, 'Design list')
    .then((value) => {
      /* If designs went missing only because storage was slow for a moment, keep the
         good list we already had and look again in 15 seconds */
      if (listCache.value && value.list.length < listCache.value.list.length) {
        listCache = { until: Date.now() + 15 * 1000, value: listCache.value, promise: null };
        return listCache.value;
      }
      /* a storage hiccup is not remembered for long */
      listCache = { until: Date.now() + (value.storageProblem ? 15 * 1000 : LIST_TTL), value, promise: null };
      return value;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
};

/* Fresh list: served from memory. Expired list: the old copy is served at once
   while a new one is read in the background, so the page never waits on storage. */
const designList = () => {
  if (listCache.value && listCache.until > Date.now()) return Promise.resolve(listCache.value);
  if (listCache.value) {
    refreshList().catch((err) => console.error('Design list refresh failed:', err.message));
    return Promise.resolve(listCache.value);
  }
  return refreshList();
};

const getDesigns = async (req, res, next) => {
  try {
    const { list, storageProblem } = await designList();
    res.status(200).json({ success: true, count: list.length, designs: list, storageProblem });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   @route   POST /api/schemes/preview
   @desc    Lay out a scheme of work: which lesson falls in which
            week and on which date, with the half-term break shown
   @access  Admin, Teacher
   body: {
     designKey, startSubStrand, endSubStrand,
     termStart, termEnd, halfTermStart, halfTermEnd,   (YYYY-MM-DD)
     holidays?: [YYYY-MM-DD],
     lessonsPerDay?: { "1": 1, "2": 1, ... "5": 1 }    (1 = Monday)
   }
══════════════════════════════════════════════════════════ */
const previewScheme = async (req, res, next) => {
  try {
    const {
      designKey, startSubStrand, endSubStrand,
      termStart, termEnd, halfTermStart, halfTermEnd,
      holidays, lessonsPerDay, startLesson, endLesson, skipSubStrands, extraPerWeek, squeeze,
    } = req.body;

    const fail = (message) => res.status(400).json({ success: false, message });

    const design = await loadDesign(designKey);
    if (!design) return fail('Unknown curriculum design. Use GET /api/schemes/designs to see what is available.');

    if (!startSubStrand || !endSubStrand) {
      return fail('Please choose the sub-strand where the scheme starts and where it ends.');
    }

    /* Half term is optional, but if one half-term date is given the other is needed too */
    const noHalfTerm = !halfTermStart && !halfTermEnd;
    const dateFields = noHalfTerm ? { termStart, termEnd } : { termStart, termEnd, halfTermStart, halfTermEnd };
    for (const [name, value] of Object.entries(dateFields)) {
      if (!isRealDate(value)) return fail(`${name} must be a real date in YYYY-MM-DD format.`);
    }

    for (const [name, v] of [['startLesson', startLesson], ['endLesson', endLesson]]) {
      if (v !== undefined && v !== null && v !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 200)) {
        return fail(`${name} must be a whole lesson number, 1 or more.`);
      }
    }
    if (skipSubStrands !== undefined && (!Array.isArray(skipSubStrands) || skipSubStrands.length > 100 || !skipSubStrands.every((x) => typeof x === 'string'))) {
      return fail('skipSubStrands must be a list of sub-strand numbers such as "1.2".');
    }

    let holidayList = [];
    if (holidays !== undefined) {
      if (!Array.isArray(holidays) || holidays.length > 60 || !holidays.every(isRealDate)) {
        return fail('holidays must be a list of dates in YYYY-MM-DD format.');
      }
      holidayList = holidays;
    }

    if (extraPerWeek !== undefined && extraPerWeek !== null && extraPerWeek !== '' &&
        !(Number.isInteger(Number(extraPerWeek)) && Number(extraPerWeek) >= 0 && Number(extraPerWeek) <= 15)) {
      return fail('Extra lessons per week must be a whole number from 0 to 15.');
    }

    let perDay;
    if (lessonsPerDay !== undefined) {
      const ok =
        lessonsPerDay && typeof lessonsPerDay === 'object' && !Array.isArray(lessonsPerDay) &&
        Object.entries(lessonsPerDay).every(
          ([day, n]) => ['1', '2', '3', '4', '5'].includes(day) && Number.isInteger(n) && n >= 0 && n <= 8
        );
      if (!ok) return fail('lessonsPerDay must map days 1 (Monday) to 5 (Friday) to a whole number from 0 to 8.');
      perDay = lessonsPerDay;
    }

    let result;
    try {
      result = generateScheme({
        design, startSubStrand, endSubStrand,
        startLesson: startLesson ? Number(startLesson) : undefined,
        endLesson: endLesson ? Number(endLesson) : undefined,
        skipSubStrands: skipSubStrands || [],
        termStart, termEnd, halfTermStart, halfTermEnd,
        holidays: holidayList,
        extraPerWeek: Number(extraPerWeek) || 0,
        squeeze: squeeze === true,
        ...(perDay ? { lessonsPerDay: perDay } : {}),
      });
    } catch (err) {
      /* The scheduler throws plain Errors for bad input (unknown sub-strand,
         dates out of order, half-term outside the term) */
      return fail(err.message);
    }

    res.status(200).json({
      success : true,
      design  : { key: designKey, grade: design.grade, learningArea: design.learning_area },
      summary : result.summary,
      /* Each lesson row carries what the curriculum design already says for it (outcomes, experiences,
         inquiry questions, resources, assessment), so the scheme is complete without writing lessons. */
      rows    : scrubDeep(result.rows.map((r) => (r.type === 'LESSON'
        ? { ...r, fromDesign: buildFallback({ design, subStrandId: r.subStrandId, lessonNo: r.lessonInSubStrand }) }
        : r))),
    });

  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   @route   POST /api/schemes/content
   @desc    Lesson content for lessons from..to of one sub-strand.
            At most 5 lessons per request; the page asks in steps.
   @access  Admin, Teacher
   body: { designKey, subStrandId, from, to, source?: 'auto' | 'saved' }
   source 'saved' never calls Gemini: saved lessons, then the design only.
══════════════════════════════════════════════════════════ */
const getContent = async (req, res, next) => {
  try {
    const { designKey, subStrandId, from, to, source = 'auto', topic } = req.body;
    const fail = (message) => res.status(400).json({ success: false, message });
    if (!['auto', 'saved'].includes(source)) return fail('Unknown source.');

    const design = await loadDesign(designKey);
    if (!design) return fail('Unknown curriculum design.');
    if (typeof subStrandId !== 'string' || !SUB_ID.test(subStrandId)) return fail('Invalid sub-strand.');

    let result;
    try {
      /* A topic the teacher typed: find it in the notes and plan that lesson. Not saved. */
      if (typeof topic === 'string' && topic.trim()) {
        if (topic.length > 3000) return fail('The topic is too long. Keep it under 3000 characters.');
        result = await getEngine().getLessonByTopic({
          design, designKey, subStrandId, topic, lessonNo: Number.isInteger(from) && from >= 1 ? from : 1,
          lessonTo: Number.isInteger(to) && to >= 1 ? to : undefined, useAi: source !== 'saved',
        });
        return res.status(200).json({ success: true, ...scrubDeep(result) });
      }
      result = await getEngine().getLessons({ design, designKey, subStrandId, from, to, useAi: source !== 'saved' });
    } catch (err) {
      if (err.statusCode === 400) return fail(err.message);
      throw err;
    }

    res.status(200).json({ success: true, ...scrubDeep(result) });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   @route   DELETE /api/schemes/content
   @desc    Throw away the saved lessons of one sub-strand so they
            are written again (e.g. after better notes are added)
   @access  Superadmin
   body: { designKey, subStrandId }
══════════════════════════════════════════════════════════ */
const resetContent = async (req, res, next) => {
  try {
    const { designKey, subStrandId } = req.body;
    const store = getContentStore();
    if (!store) return res.status(503).json({ success: false, message: 'Storage is not set up.' });
    if (typeof designKey !== 'string' || !DESIGN_KEY.test(designKey) ||
        typeof subStrandId !== 'string' || !SUB_ID.test(subStrandId)) {
      return res.status(400).json({ success: false, message: 'Invalid design or sub-strand.' });
    }
    const removed = await store.deleteContent(designKey, subStrandId);
    res.status(200).json({ success: true, removed });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   @route   GET /api/schemes/status
   @desc    Try the storage and Gemini set-up and say what works
   @access  Admin, Superadmin
══════════════════════════════════════════════════════════ */
const getStatus = async (req, res, next) => {
  try {
    const checks = await runChecks({ store: getObjectStore(), ai: getGemini(), backup: getBackupAi() });
    res.status(200).json({ success: true, ...checks });
  } catch (error) {
    next(error);
  }
};

const getTopics = async (req, res, next) => {
  try {
    const { designKey, subStrandId } = req.body;
    const design = await loadDesign(designKey);
    if (!design) return res.status(400).json({ success: false, message: 'Unknown curriculum design.' });
    if (typeof subStrandId !== 'string' || !SUB_ID.test(subStrandId)) return res.status(400).json({ success: false, message: 'Invalid sub-strand.' });
    res.status(200).json({ success: true, ...scrubDeep(await getEngine().getTopics({ design, designKey, subStrandId })) });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ success: false, message: error.message });
    next(error);
  }
};

/* audit */

/* ══════════════════════════════════════════════════════════
   @route   GET /api/schemes/audit
   @desc    For every curriculum design: how complete it is for writing lesson plans.
            Counts, per section of the lesson plan, the sub-strands that have nothing for it,
            so the school knows which designs to re-import or fix.
   @access  Admin, Teacher
══════════════════════════════════════════════════════════ */
const AUDIT_FIELDS = [
  ['outcomes',              'Learning outcomes'],
  ['experiences',           'Learning experiences'],
  ['key_inquiry_questions', 'Key inquiry questions'],
  ['core_competencies',     'Core competencies'],
  ['values',                'Values'],
  ['pcis',                  'PCIs'],
  ['resources',             'Learning resources'],
  ['assessment',            'Assessment'],
];

const auditOne = (key, design) => {
  const subs = (design.strands || []).flatMap((st) => (st.sub_strands || []).map((sub) => ({ ...sub, _strand: st.name })));
  const has = (v) => Array.isArray(v) ? v.some((x) => String(x || '').trim()) : !!String(v || '').trim();
  const missing = {};
  const examples = {};
  AUDIT_FIELDS.forEach(([f]) => {
    const bad = subs.filter((sub) => !has(sub[f]));
    missing[f] = bad.length;
    examples[f] = bad.slice(0, 3).map((sub) => `${sub.id} ${sub.name}`);
  });
  const noLessons = subs.filter((sub) => !(Number(sub.lessons) > 0)).length;
  const fewOutcomes = subs.filter((sub) => has(sub.outcomes) && (sub.outcomes || []).length < 2).length;
  const estimated = (String(design.note || '').match(/estimated/gi) || []).length;
  const n = subs.length;
  /* a section is "weak" when more than a fifth of the sub-strands have nothing for it, "missing" when most do */
  const level = (c) => (n === 0 ? 'missing' : c === 0 ? 'ok' : c / n > 0.5 ? 'missing' : c / n > 0.2 ? 'weak' : 'few');
  /* resources and assessment have a standard list the lesson plan falls back on, so a gap there is shown but is not a defect */
  const FALLBACK = new Set(['resources', 'assessment']);
  const sections = AUDIT_FIELDS.map(([f, label]) => ({
    field: f, label, missing: missing[f], examples: examples[f],
    level: FALLBACK.has(f) && missing[f] ? 'default' : level(missing[f]),
  }));
  const rank = { ok: 0, default: 0, few: 1, weak: 2, missing: 3 };
  const worst = sections.reduce((m, x) => Math.max(m, rank[x.level]), 0);
  return {
    key,
    grade: design.grade,
    learningArea: design.learning_area,
    strands: (design.strands || []).length,
    subStrands: n,
    lessons: subs.reduce((t, sub) => t + (Number(sub.lessons) || 0), 0),
    lessonsPerWeek: design.lessons_per_week,
    lessonMinutes: design.lesson_minutes,
    noLessons, fewOutcomes, estimatedLessonCounts: estimated,
    sections,
    status: n === 0 ? 'missing' : (worst >= 3 || noLessons > n * 0.2) ? 'poor' : worst === 2 ? 'check' : 'good',
  };
};

const designAudit = async (req, res, next) => {
  try {
    const { list, storageProblem } = await designList();
    const out = [];
    for (const d of list) {
      const full = await loadDesign(d.key);
      if (full) out.push(auditOne(d.key, full));
    }
    const rank = (g) => (/^pp\s*1|^0$/i.test(String(g)) ? -2 : /^pp\s*2|^-1$/i.test(String(g)) ? -1 : Number(String(g).replace(/\D/g, '')) || 99);
    out.sort((a, b) => rank(a.grade) - rank(b.grade) || String(a.learningArea).localeCompare(String(b.learningArea)));
    res.status(200).json({ success: true, count: out.length, designs: out, storageProblem });
  } catch (error) {
    next(error);
  }
};

/* ══════════════════════════════════════════════════════════
   @route   GET /api/schemes/notes-audit?designKey=...
   @desc    For one design: which sub-strands have no notes, which have notes that are not about
            them, and which saved lessons are not about their sub-strand.
   @access  Admin, Teacher, Superadmin
══════════════════════════════════════════════════════════ */
const notesAudit = async (req, res, next) => {
  try {
    const designKey = String(req.query.designKey || '');
    const store = getContentStore();
    if (!store) return res.status(503).json({ success: false, message: 'Storage is not set up.' });
    const design = await loadDesign(designKey);
    if (!design) return res.status(400).json({ success: false, message: 'Unknown curriculum design.' });
    const lang = languageFor(design);
    const subs = (design.strands || []).flatMap((st) => (st.sub_strands || []).map((sub) => ({ ...sub, _strand: st.name })));

    const one = async (sub) => {
      let raw = '';
      try { raw = (await store.getNotes(designKey, sub.id)) || ''; } catch { /* counted as none */ }
      const k = keepRelevantNotes(design, sub, raw);
      const suspect = [];
      let stored = 0;
      for (let n = 1; n <= (Number(sub.lessons) || 0); n += 1) {
        let lesson = null;
        try { lesson = await store.getLesson(designKey, sub.id, lang, n); } catch { /* skip */ }
        if (!lesson) continue;
        stored += 1;
        if (!lessonBelongs(design, sub, lesson)) suspect.push(n);
      }
      const notes = !k.total ? 'none' : !k.kept ? 'unrelated' : k.dropped ? 'partly' : 'ok';
      return { id: sub.id, name: sub.name, strand: sub._strand, notes, blocks: k.total, kept: k.kept, dropped: k.dropped, storedLessons: stored, suspectLessons: suspect };
    };

    /* a few at a time, so one design never floods the storage */
    const rows = [];
    for (let i = 0; i < subs.length; i += 6) rows.push(...await Promise.all(subs.slice(i, i + 6).map(one)));

    const count = (f) => rows.filter(f).length;
    res.status(200).json({
      success: true, designKey, learningArea: design.learning_area, grade: design.grade,
      summary: {
        subStrands: rows.length, noNotes: count((r) => r.notes === 'none'), unrelated: count((r) => r.notes === 'unrelated'),
        partly: count((r) => r.notes === 'partly'), suspectLessons: rows.reduce((n, r) => n + r.suspectLessons.length, 0),
      },
      subStrands: rows,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { auditOne, notesAudit, designAudit, designList, getTopics, getDesigns, previewScheme, getContent, resetContent, getStatus, loadDesign, getContentStore };
