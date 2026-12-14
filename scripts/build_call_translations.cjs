// Offline-only Call Room translation verifier & key extractor for Wave 4 (#2, #3).
// ZERO external API calls, ZERO API key reads ($0.00).
// Checks 100% key coverage across src/data/callTranslations/{az,tr,ru}.json
// against weeklyContent, debateTopics, tabooWords, describeFrames, topicImages,
// describeVideos, topicVideos, and guessQuestions.
//
// Usage:
//   node scripts/build_call_translations.cjs --check [--lang az|tr|ru|all]
//   node scripts/build_call_translations.cjs --missing <lang> [--out path.json]

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'src', 'data', 'callTranslations');

const GUESS_TALK_PROMPTS = [
  'Why did you choose that number?',
  'How did you work it out? Explain your thinking.',
  'Was the real answer bigger or smaller than you expected? Why?',
  'Which part of this surprised you most?',
  'Guess something else about it — and say why.',
];

function loadExport(relPath, exportName) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  const code = fs.readFileSync(full, 'utf8')
    .replace(/export\s+const\s+/g, 'const ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+default\s+[\s\S]*$/m, '')
    .replace(/^import\s+.*$/gm, '');
  return new Function(`${code}; return ${exportName};`)();
}

function collectAllStrings() {
  const all = new Set();
  const ruOnlyExtra = new Set();
  const add = (s) => {
    if (typeof s === 'string') {
      const t = s.trim();
      if (t) all.add(t);
    }
  };

  const wc = loadExport('src/data/weeklyContent.js', 'weeklyContent') || [];
  for (const d of wc) {
    for (const q of [...(d.questions?.easy || []), ...(d.questions?.hard || [])]) add(q);
  }
  const dt = loadExport('src/data/debateTopics.js', 'debateTopics') || [];
  for (const t of dt) {
    add(t.topic);
    add(t.sideA?.label);
    add(t.sideB?.label);
    for (const p of [...(t.sideA?.points || []), ...(t.sideB?.points || [])]) add(p);
  }
  const tw = loadExport('src/data/tabooWords.js', 'tabooWords') || [];
  for (const c of tw) {
    add(c.word);
    for (const w of (c.forbidden || [])) add(w);
  }
  const df = loadExport('src/data/describeFrames.js', 'describeFrames') || [];
  for (const g of df) {
    add(g.label);
    for (const f of (g.frames || [])) add(f);
  }
  const ti = loadExport('src/data/topicImages.js', 'topicImages') || {};
  for (const arr of Object.values(ti)) {
    if (!Array.isArray(arr)) continue;
    for (const img of arr) {
      for (const p of (img.prompts || [])) add(p);
    }
  }
  const dv = loadExport('src/data/describeVideos.js', 'describeVideos') || [];
  for (const v of dv) {
    for (const p of (v.prompts || [])) add(p);
    for (const st of (v.howTo?.steps || [])) add(st);
    for (const u of (v.howTo?.useful || [])) add(u);
  }
  const tv = loadExport('src/data/topicVideos.js', 'topicVideos') || {};
  for (const arr of Object.values(tv)) {
    if (!Array.isArray(arr)) continue;
    for (const v of arr) {
      for (const p of (v.prompts || [])) add(p);
      for (const st of (v.howTo?.steps || [])) add(st);
      for (const u of (v.howTo?.useful || [])) add(u);
    }
  }
  for (const tp of GUESS_TALK_PROMPTS) add(tp);
  const gq = loadExport('src/data/guessQuestions.js', 'guessQuestions') || [];
  for (const q of gq) {
    if (q.q && !q.ru) ruOnlyExtra.add(q.q.trim());
  }

  return {
    az: [...all],
    tr: [...all],
    ru: [...new Set([...all, ...ruOnlyExtra])],
  };
}

const args = process.argv.slice(2);
const byLang = collectAllStrings();

const missingIdx = args.indexOf('--missing');
if (missingIdx >= 0) {
  const lang = args[missingIdx + 1] || 'tr';
  const p = path.join(OUT_DIR, `${lang}.json`);
  const dict = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
  const missing = (byLang[lang] || []).filter((k) => !dict[k] || !String(dict[k]).trim());
  const outIdx = args.indexOf('--out');
  if (outIdx >= 0 && args[outIdx + 1]) {
    fs.writeFileSync(args[outIdx + 1], JSON.stringify(missing, null, 2), 'utf8');
  }
  console.log(`[missing ${lang}] ${missing.length} / ${(byLang[lang] || []).length}`);
  process.exit(0);
}

const langIdx = args.indexOf('--lang');
const target = langIdx >= 0 && args[langIdx + 1] ? args[langIdx + 1] : 'all';
const langs = target === 'all' ? ['az', 'tr', 'ru'] : [target];
let ok = true;
for (const lang of langs) {
  const p = path.join(OUT_DIR, `${lang}.json`);
  const dict = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
  const missing = byLang[lang].filter((k) => !dict[k] || !String(dict[k]).trim());
  console.log(`[check ${lang}] ${byLang[lang].length - missing.length}/${byLang[lang].length} present, missing=${missing.length}`);
  if (missing.length) ok = false;
}
process.exit(ok ? 0 : 1);
