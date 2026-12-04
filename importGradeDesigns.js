/* Import every curriculum design of a grade, one subject after another.
   Run on your own computer. No AI, no quota: the PDFs are read with plain code.

     node importGradeDesigns.js grade8                      (all subjects without a design yet)
     node importGradeDesigns.js grade8 --only english       (one subject)
     node importGradeDesigns.js grade8 --force              (read again, even if a design exists)
     node importGradeDesigns.js grade8 --upload             (also send good designs to storage)
     node importGradeDesigns.js grade8 --from "C:\\Users\\you\\Downloads"
                                                            (look in a folder for the PDFs you downloaded;
                                                             each is recognised by the subject on its cover)

   For each subject it uses, in this order:
     1. a PDF you saved as design-pdfs/<grade>-<subject>.pdf   (for example design-pdfs/grade8-english.pdf)
     2. a PDF found in the folder given with --from (matched by the cover page, any file name)
     3. the links listed in data/design-catalog/<grade>.json (first one that works)

   A design that passes every check is written to data/curriculum/ and the app picks it up.
   A design with problems is written to data/curriculum-review/ instead, so a broken one is
   never used by mistake. Fix it by hand, then move it to data/curriculum/.
   KICD designs are public documents. One download every 2.5 seconds. */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { designFromPdf, coverOf } = require('./utils/designReader');
const { validateDesign } = require('./utils/designImporter');
const { getObjectStore } = require('./utils/objectStore');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; ScholarAnalytics-DesignImporter/1.0; personal project)',
  Accept: 'application/pdf,*/*',
};

const fetchPdf = async (url) => {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.slice(0, 4).toString() !== '%PDF') throw new Error('not a PDF');
  return buffer;
};

(async () => {
  const args = process.argv.slice(2);
  const upload = args.includes('--upload');
  const force = args.includes('--force');
  const onlyAt = args.indexOf('--only');
  const only = onlyAt >= 0 ? args[onlyAt + 1] : null;
  const gradeKey = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');

  const catalogFile = path.join(__dirname, 'data', 'design-catalog', `${gradeKey}.json`);
  if (!gradeKey || !fs.existsSync(catalogFile)) {
    const have = fs.readdirSync(path.join(__dirname, 'data', 'design-catalog')).map((f) => f.replace(/\.json$/, ''));
    console.error('Usage: node importGradeDesigns.js <grade> [--only subject] [--force] [--upload]');
    console.error('Grades with a list: ' + have.join(', '));
    process.exit(1);
  }
  const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  const store = upload ? getObjectStore() : null;
  if (upload && !store) { console.error('Storage settings are missing (STORAGE_*).'); process.exit(1); }

  const curriculumDir = path.join(__dirname, 'data', 'curriculum');
  const reviewDir = path.join(__dirname, 'data', 'curriculum-review');
  const pdfDir = path.join(__dirname, 'design-pdfs');
  fs.mkdirSync(reviewDir, { recursive: true });

  /* PDFs in a folder: read each cover page and keep the newest one for each subject */
  const fromAt = args.indexOf('--from');
  const fromDir = fromAt >= 0 ? args[fromAt + 1] : null;
  const gradeNumber = Number.isInteger(catalog.gradeNumber) ? catalog.gradeNumber : Number(String(catalog.grade).replace(/\D/g, ''));
  const fromFolder = new Map();
  if (fromDir) {
    if (!fs.existsSync(fromDir)) { console.error(`Folder not found: ${fromDir}`); process.exit(1); }
    const files = fs.readdirSync(fromDir).filter((f) => /\.pdf$/i.test(f))
      .map((f) => ({ f, full: path.join(fromDir, f), time: fs.statSync(path.join(fromDir, f)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    console.log(`\nLooking at ${files.length} PDF file(s) in ${fromDir}`);
    for (const file of files) {
      try {
        const buffer = fs.readFileSync(file.full);
        if (buffer.slice(0, 4).toString() !== '%PDF') continue;
        const cover = await coverOf(buffer);
        /* Pre-Primary: a cover can leave the level off (Creative Activities), then the file name says PP1 */
        const nameSaysLevel = catalog.filePattern && new RegExp(catalog.filePattern, 'i').test(file.f);
        if (cover.grade !== gradeNumber && !(cover.grade === null && nameSaysLevel)) continue;
        const area = (cover.area || file.f.replace(/\.pdf$/i, '')).toLowerCase().replace(/[^a-z]/g, '');
        const word = (sub) => sub.name.toLowerCase().replace(/[^a-z ]/g, '').split(' ')[0].slice(0, 5);
        let match = catalog.subjects.find((sub) => area.includes(word(sub)));
        /* Pre-Primary: a cover that names only the level ("PRE PRIMARY EDUCATION") is matched by its file name */
        let byName = false;
        if (!match && catalog.filePattern) {
          const fileArea = file.f.replace(/\.pdf$/i, '').toLowerCase().replace(/[^a-z]/g, '');
          match = catalog.subjects.find((sub) => fileArea.includes(word(sub)));
          byName = !!match;
        }
        if (!match) { console.log(`  skipped ${file.f}: cover says "${cover.area}", no subject in the list`); continue; }
        const key = `${catalog.grade}-${match.slug}`;
        if (fromFolder.has(key)) { console.log(`  skipped ${file.f}: a newer file for ${match.name} is already chosen`); continue; }
        fromFolder.set(key, { buffer, name: file.f, areaHint: byName ? match.name : '' });
        console.log(`  ${file.f} -> ${match.name}`);
      } catch (err) {
        /* not a design (a scheme of work, a form...) */
      }
    }
  }

  const exists = (key) =>
    fs.existsSync(path.join(curriculumDir, `${key}.json`)) ||
    (key === 'grade8-integrated-science' && fs.existsSync(path.join(curriculumDir, 'grade8-integrated-science-design-2024.json')));

  console.log(`\n=== ${catalog.label} designs ===`);
  const summary = [];

  for (const subject of catalog.subjects) {
    if (only && subject.slug !== only) continue;
    const key = `${catalog.grade}-${subject.slug}`;
    console.log(`\n--- ${subject.name} (${key}) ---`);

    if (exists(key) && !force) {
      console.log('  already have it (use --force to read it again)');
      summary.push([subject.name, 'already have', '']);
      continue;
    }

    /* 1. a PDF saved by hand, 2. the links */
    let pdf = null;
    let where = '';
    let areaHint = '';
    const saved = path.join(pdfDir, `${key}.pdf`);
    if (fs.existsSync(saved)) { pdf = fs.readFileSync(saved); where = saved; console.log('  using your saved file'); }
    else if (fromFolder.has(key)) { pdf = fromFolder.get(key).buffer; where = fromFolder.get(key).name; areaHint = fromFolder.get(key).areaHint; console.log(`  using ${where} from your folder`); }
    for (const url of pdf ? [] : subject.urls) {
      try {
        pdf = await fetchPdf(url);
        where = url;
        console.log('  downloaded ' + url.split('/').pop());
        break;
      } catch (err) {
        console.log(`  not available: ${url.split('/').pop()} (${err.message})`);
      }
      await sleep(2500);
    }
    if (!pdf) {
      console.log(`  no PDF found. Download the ${subject.name} design from ${catalog.page} and run again with --from <the folder it is in> (or save it as design-pdfs/${key}.pdf).`);
      summary.push([subject.name, 'no PDF', 'save it as design-pdfs/' + key + '.pdf']);
      continue;
    }

    try {
      const read = await designFromPdf(pdf, {
        gradeFallback: catalog.filePattern ? gradeNumber : undefined,
        areaHint,
        source: `KICD ${catalog.levelName || 'Junior School'} Curriculum Design (${path.basename(where)})`,
        lessonsPerWeek: subject.lessonsPerWeek,
        lessonMinutes: catalog.lessonMinutes || 40,
      });
      const { design } = read;
      /* Hand-typed corrections for a sub-strand the reader cannot split (page layout with overlapping boxes) */
      const fixFile = path.join(__dirname, 'data', 'design-fixes', `${key}.json`);
      if (fs.existsSync(fixFile)) {
        const fixes = JSON.parse(fs.readFileSync(fixFile, 'utf8'));
        for (const [id, patch] of Object.entries(fixes)) {
          const sub = design.strands.flatMap((s) => s.sub_strands).find((x) => x.id === id);
          if (!sub) { console.log(`  fix for ${id} skipped: no such sub-strand`); continue; }
          Object.assign(sub, patch);
          delete sub.lessons_estimated;
          read.problems = read.problems.filter((p) => !new RegExp(`^Sub-strand ${id.replace('.', '\\.')}\\b`).test(p));
          console.log(`  applied your correction for sub-strand ${id} (data/design-fixes/${key}.json)`);
        }
        design.total_suggested_lessons = design.strands.reduce((n, s) => n + s.sub_strands.reduce((m, x) => m + (x.lessons || 0), 0), 0);
      }
      const problems = [...read.problems, ...validateDesign(design)];
      if (design.grade !== gradeNumber) {
        problems.push(`The PDF says grade ${design.grade}, expected ${catalog.grade}. Is it the right file?`);
      }

      /* Make sure it is the right subject: the cover's learning area should start like the name */
      const word = subject.name.toLowerCase().replace(/[^a-z ]/g, '').split(' ')[0].slice(0, 5);
      if (!String(design.learning_area).toLowerCase().replace(/[^a-z]/g, '').includes(word)) {
        problems.push(`The cover says "${design.learning_area}" but this should be ${subject.name}. Is it the right file?`);
      }

      read.notes.forEach((n) => console.log('  note: ' + n));
      const counts = design.strands.flatMap((s) => s.sub_strands);
      console.log(`  ${design.learning_area}, ${catalog.label}: ${design.strands.length} strands, ${counts.length} sub-strands, ${design.total_suggested_lessons} lessons`);

      if (problems.length) {
        const file = path.join(reviewDir, `${key}.json`);
        fs.writeFileSync(file, JSON.stringify(design, null, 2) + '\n');
        console.log('  NEEDS A LOOK, written to data/curriculum-review/ (not used by the app):');
        problems.forEach((p) => console.log('   - ' + p));
        summary.push([subject.name, 'needs a look', `${problems.length} problem(s), see data/curriculum-review/${key}.json`]);
      } else {
        fs.writeFileSync(path.join(curriculumDir, `${key}.json`), JSON.stringify(design, null, 2) + '\n');
        console.log(`  OK, written to data/curriculum/${key}.json`);
        if (upload) { await store.putJson(`designs/${key}.json`, design); console.log(`  uploaded designs/${key}.json`); }
        summary.push([subject.name, upload ? 'done and uploaded' : 'done', `${counts.length} sub-strands`]);
      }
    } catch (err) {
      console.log('  failed: ' + err.message);
      summary.push([subject.name, 'failed', err.message]);
    }
    await sleep(2500);
  }

  console.log('\nSummary');
  summary.forEach((r) => console.log('  ' + r.filter(Boolean).join(' | ')));
  console.log('\nRead each new design once against its PDF. Learning resources (appendix) are not copied.');
})().catch((e) => { console.error(e.message); process.exit(1); });
