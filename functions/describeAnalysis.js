// Wave 2 (#7.5 + #9a): Gemini Flash-Lite Audio Describing Analysis,
// unified 4x25 scoring rubric, $4 budget/abuse guardrails, and 1-read CEFR
// histogram benchmark calculation.
// Pure helpers — zero Firestore imports; unit-tested in describeAnalysis.test.js.

const DESCRIBE_GEMINI_MODEL_DEFAULT = 'gemini-3.5-flash-lite';
const DESCRIBE_MAX_AUDIO_SECONDS = 90;
const DESCRIBE_MAX_AUDIO_BYTES = Math.round(2.5 * 1024 * 1024); // ~2.5 MB decoded across session parts
const DESCRIBE_MAX_OUTPUT_TOKENS = 2048;
const DESCRIBE_USER_DAILY_CAP = 8;
const DESCRIBE_GLOBAL_DAILY_USD = 0.25;
const DESCRIBE_GLOBAL_MONTHLY_USD = 3.5; // Safe margin inside the $4 balance

const RANKING_MIN_WORDS = 30;
const PERCENTILE_MIN_SAMPLES = 30;

const CEFR_REFERENCE_TARGETS = Object.freeze({
  A1: 48,
  A2: 58,
  B1: 68,
  B2: 78,
  C1: 86,
  C2: 92,
});

const LANG_NAMES = {
  az: 'Azerbaijani (natural Baku Azerbaijani, consistent informal "sən")',
  tr: 'Turkish (natural Istanbul Turkish, consistent informal "sen")',
  ru: 'Russian (natural everyday Russian, consistent informal "ты")',
  en: 'English (warm, clear, concise)',
};

function normalizeCefr(level) {
  const m = /\b(A1|A2|B1|B2|C1|C2)\b/i.exec(String(level || ''));
  return m ? m[1].toUpperCase() : 'B1';
}

function clamp(v, min, max, fallback = 0) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

// Budget & kill-switch check before spending a Gemini Describing Audio call.
function describeGeminiAllowed({
  flags = {},
  cfg = {},
  userDailyCalls = 0,
  globalDailyUsd = 0,
  globalMonthlyUsd = 0,
} = {}) {
  if (flags && flags.geminiEnabled === false) return { allowed: false, reason: 'flag-off' };
  if (cfg && cfg.describeGemini === false) return { allowed: false, reason: 'cfg-off' };
  const userCap = Number.isFinite(Number(cfg?.describeUserDailyCap))
    ? Number(cfg.describeUserDailyCap)
    : DESCRIBE_USER_DAILY_CAP;
  const dailyCap = Number.isFinite(Number(cfg?.describeDailyUsd))
    ? Number(cfg.describeDailyUsd)
    : DESCRIBE_GLOBAL_DAILY_USD;
  const monthlyCap = Number.isFinite(Number(cfg?.describeMonthlyUsd))
    ? Number(cfg.describeMonthlyUsd)
    : DESCRIBE_GLOBAL_MONTHLY_USD;
  if (Number(userDailyCalls) >= userCap) return { allowed: false, reason: 'user-daily-cap' };
  if (Number(globalDailyUsd) >= dailyCap) return { allowed: false, reason: 'global-daily-cap' };
  if (Number(globalMonthlyUsd) >= monthlyCap) return { allowed: false, reason: 'global-monthly-cap' };
  return { allowed: true, reason: 'ok' };
}

function describeGeminiModel(cfg) {
  const m = cfg && typeof cfg.describeGeminiModel === 'string' ? cfg.describeGeminiModel.trim() : '';
  return m || DESCRIBE_GEMINI_MODEL_DEFAULT;
}

// Unified Gemini responseSchema (upper-case Gemini types, no additionalProperties).
const DESCRIBE_GEMINI_SCHEMA = {
  type: 'OBJECT',
  required: ['noSpeech', 'transcript', 'positive_first', 'best_sentence', 'rubric', 'upgrades', 'pronunciation_note', 'tips'],
  properties: {
    noSpeech: { type: 'BOOLEAN' },
    transcript: { type: 'STRING' },
    positive_first: { type: 'STRING' },
    best_sentence: { type: 'STRING' },
    rubric: {
      type: 'OBJECT',
      required: ['vocabulary', 'accuracy', 'fluency', 'delivery'],
      properties: {
        vocabulary: { type: 'INTEGER' },
        accuracy: { type: 'INTEGER' },
        fluency: { type: 'INTEGER' },
        delivery: { type: 'INTEGER' },
      },
    },
    upgrades: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['original', 'better', 'why'],
        properties: {
          original: { type: 'STRING' },
          better: { type: 'STRING' },
          why: { type: 'STRING' },
        },
      },
    },
    pronunciation_note: { type: 'STRING' },
    tips: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
};

function buildDescribeAudioPrompt({ lang = 'az', cefr = 'B1', transcriptHint = '', hasAudio = true } = {}) {
  const targetLang = LANG_NAMES[lang] || LANG_NAMES.az;
  const level = normalizeCefr(cefr);
  const inputNote = hasAudio
    ? 'Listen directly to the learner audio clip(s) and transcribe exactly what the learner actually spoke in English (do NOT invent speech).'
    : `Evaluate the learner's English transcript below (no audio attached; score delivery conservatively from rhythm/phrasing cues):\n"""\n${String(transcriptHint || '').slice(0, 4000)}\n"""`;

  return [
    'You are AInur, a warm, honest English speaking coach inside SpeakLab.',
    `Learner self-reported CEFR level: ${level}.`,
    `Write positive_first, upgrades[].why, pronunciation_note, and tips in ${targetLang}. Keep transcript, best_sentence, upgrades[].original, and upgrades[].better in English.`,
    inputNote,
    '',
    'CRITICAL RULES:',
    '1. SILENCE GUARD: If there is no real English speech (only silence, background noise, or filler fragments like "yeah" / "um"), set "noSpeech": true, "transcript": "", and all rubric scores to 0. NEVER fabricate a transcript or fake praise.',
    '2. POSITIVE FIRST (HONEST): In positive_first, write 1-2 encouraging sentences citing something REAL the learner actually did well (a specific word, structure, or clear detail they mentioned). Never invent compliments.',
    '3. UNIFIED 4x25 RUBRIC (each integer 0..25, honest for CEFR level):',
    '   - vocabulary (0-25): variety and natural word choice for describing the scene.',
    '   - accuracy (0-25): grammar, tense consistency, prepositions, sentence structure.',
    '   - fluency (0-25): flow, continuity, ability to connect ideas without breaking down.',
    '   - delivery (0-25): pronunciation clarity, stress, intonation (from audio when provided).',
    '4. BEST SENTENCE: Copy verbatim the strongest real English sentence the learner actually said (empty string if none).',
    '5. UPGRADES: Give 1-3 concrete, high-impact improvements quoting what the learner actually said ("original") → smoother natural English ("better") + brief 1-sentence reason ("why"). Never invent mistakes they did not say.',
    '6. TIPS: 1-2 short, practical tips for their very next 60-second description.',
  ].join('\n');
}

function sharesWords(quote, transcript) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const q = norm(quote);
  if (q.length < 2) return false;
  const t = new Set(norm(transcript));
  let hits = 0;
  for (const w of q) if (t.has(w)) hits += 1;
  return hits / q.length >= 0.5;
}

function normalizeDescribeResult(raw, {
  realWords = 0,
  spokenSeconds = 0,
  transcript = '',
  engine = 'gemini-lite',
  model = DESCRIBE_GEMINI_MODEL_DEFAULT,
} = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const rub = r.rubric && typeof r.rubric === 'object' ? r.rubric : {};
  const vocabulary = clamp(rub.vocabulary, 0, 25, 14);
  const accuracy = clamp(rub.accuracy, 0, 25, 14);
  const fluency = clamp(rub.fluency, 0, 25, 14);
  const delivery = clamp(rub.delivery, 0, 25, 14);
  const overallScore = vocabulary + accuracy + fluency + delivery;

  const cleanTranscript = String(r.transcript || transcript || '').trim();
  const rawBest = String(r.best_sentence || '').trim().slice(0, 240);
  const bestSentence = rawBest && sharesWords(rawBest, cleanTranscript) ? rawBest : '';

  const upgrades = (Array.isArray(r.upgrades) ? r.upgrades : [])
    .filter((u) => u && typeof u.original === 'string' && typeof u.better === 'string' && u.original.trim() && u.better.trim())
    .slice(0, 3)
    .map((u) => ({
      original: u.original.trim().slice(0, 220),
      better: u.better.trim().slice(0, 220),
      why: String(u.why || '').trim().slice(0, 260),
    }));

  const tips = (Array.isArray(r.tips) ? r.tips : [])
    .map((t) => String(t || '').trim().slice(0, 220))
    .filter(Boolean)
    .slice(0, 3);

  const positiveFirst = String(r.positive_first || '').trim().slice(0, 360);
  const pronunciationNote = String(r.pronunciation_note || '').trim().slice(0, 320);
  const wordsCount = Number(realWords) || (cleanTranscript ? cleanTranscript.split(/\s+/).filter(Boolean).length : 0);
  const confidence = wordsCount >= 45 ? 'high' : wordsCount >= RANKING_MIN_WORDS ? 'medium' : 'low';

  // Backward-compatible callAnalysis fields so History, Lab, and TeacherStudent
  // render Describing reports with zero special-casing.
  const errorThemes = upgrades.length
    ? [{
        title: 'Natural phrasing',
        rule: upgrades[0].why || '',
        items: upgrades.map((u) => ({
          original: u.original,
          corrected: u.better,
          reason: u.why,
        })),
      }]
    : [];

  return {
    rubric: { vocabulary, accuracy, fluency, delivery },
    overallScore,
    scores: {
      vocabulary: vocabulary * 4,
      grammar: accuracy * 4,
      fluency: fluency * 4,
      pronunciation: delivery * 4,
    },
    positiveFirst,
    recap: positiveFirst,
    bestSentence,
    upgrades,
    feedback: upgrades.map((u) => ({ original: u.original, corrected: u.better, reason: u.why })),
    errorThemes,
    pronunciationNote,
    tips,
    realWords: wordsCount,
    confidence,
    speakingPace: spokenSeconds > 0 ? Math.round((wordsCount / spokenSeconds) * 60) : null,
    engine,
    engineModel: model,
    transcript: cleanTranscript,
  };
}

// Convert legacy DeepSeek/normalizeAnalysis output into the unified 4x25 schema
// when Gemini falls back to the text pipeline.
function adaptFallbackToDescribe(legacyAnalysis, { realWords = 0, spokenSeconds = 0, transcript = '' } = {}) {
  const a = legacyAnalysis && typeof legacyAnalysis === 'object' ? legacyAnalysis : {};
  const s = a.scores || {};
  const to25 = (pct) => clamp(Math.round((Number(pct) || 58) / 4), 0, 25, 14);
  const vocabulary = to25(s.vocabulary);
  const accuracy = to25(s.grammar);
  const fluency = to25(s.fluency);
  const delivery = clamp(Math.round((vocabulary + accuracy + fluency) / 3), 0, 25, 14);

  const upgrades = [];
  for (const theme of (a.errorThemes || [])) {
    for (const item of (theme.items || [])) {
      if (item.original && item.corrected) {
        upgrades.push({
          original: String(item.original).trim(),
          better: String(item.corrected).trim(),
          why: String(item.reason || theme.rule || '').trim(),
        });
      }
      if (upgrades.length >= 3) break;
    }
    if (upgrades.length >= 3) break;
  }

  return normalizeDescribeResult({
    transcript,
    positive_first: a.recap || (Array.isArray(a.strengths) ? a.strengths[0] : '') || '',
    best_sentence: '',
    rubric: { vocabulary, accuracy, fluency, delivery },
    upgrades,
    pronunciation_note: '',
    tips: Array.isArray(a.tips) ? a.tips : [],
  }, {
    realWords,
    spokenSeconds,
    transcript,
    engine: 'deepseek-fallback',
    model: 'deepseek',
  });
}

// ── 1-read CEFR histogram benchmark (#9a) ──────────────────────────────────
function bucketIndexForScore(score) {
  const s = clamp(score, 0, 100, 0);
  return Math.min(9, Math.floor(s / 10));
}

function bucketKeyForScore(score) {
  return `b${bucketIndexForScore(score)}`;
}

// Compute percentile & honest comparison view strictly from ONE histogram doc
// (zero collection scans!). Never fabricates fake users.
function computeBenchmarkView({
  score = 0,
  realWords = 0,
  cefr = 'B1',
  histogramDoc = null,
  ghostAttempts = [],
} = {}) {
  const level = normalizeCefr(cefr);
  const targetScore = CEFR_REFERENCE_TARGETS[level] || 68;
  const cleanScore = clamp(score, 0, 100, 0);
  const words = Number(realWords) || 0;

  if (words < RANKING_MIN_WORDS) {
    return {
      cefr: level,
      eligible: false,
      mode: 'locked_short',
      minWords: RANKING_MIN_WORDS,
      realWords: words,
      targetScore,
      percentile: null,
      totalSamples: Number(histogramDoc?.totalSamples) || 0,
      peers: [],
    };
  }

  const h = histogramDoc && typeof histogramDoc === 'object' ? histogramDoc : {};
  const buckets = h.buckets && typeof h.buckets === 'object' ? h.buckets : {};
  let total = 0;
  for (let i = 0; i < 10; i += 1) {
    total += Math.max(0, Number(buckets[`b${i}`]) || 0);
  }
  const totalSamples = Math.max(total, Number(h.totalSamples) || 0);

  // Real consented historical peer attempts (if loaded in describeGhosts/{cefr}).
  const cleanGhosts = (Array.isArray(ghostAttempts) ? ghostAttempts : [])
    .filter((g) => g && g.consented === true && typeof g.displayName === 'string' && Number.isFinite(Number(g.score)))
    .slice(0, 6)
    .map((g) => ({
      name: g.displayName.trim(),
      score: clamp(g.score, 0, 100, 0),
      city: typeof g.city === 'string' ? g.city.trim() : '',
      isYou: false,
    }));

  const peers = cleanGhosts.length
    ? [...cleanGhosts, { name: '__YOU__', score: cleanScore, city: '', isYou: true }]
        .sort((a, b) => b.score - a.score || (b.isYou ? 1 : -1))
    : [];

  if (totalSamples < PERCENTILE_MIN_SAMPLES) {
    return {
      cefr: level,
      eligible: true,
      mode: 'founding',
      sampleNumber: Math.max(1, totalSamples),
      targetScore,
      percentile: null,
      totalSamples,
      peers,
    };
  }

  const myBucket = bucketIndexForScore(cleanScore);
  let below = 0;
  for (let i = 0; i < myBucket; i += 1) {
    below += Math.max(0, Number(buckets[`b${i}`]) || 0);
  }
  const same = Math.max(0, Number(buckets[`b${myBucket}`]) || 0);
  // Midpoint interpolation within the learner's 10-point bucket.
  const within = (cleanScore % 10) / 10;
  const pct = Math.max(1, Math.min(99, Math.round(((below + same * within) / totalSamples) * 100)));

  return {
    cefr: level,
    eligible: true,
    mode: 'percentile',
    percentile: pct,
    targetScore,
    totalSamples,
    peers,
  };
}

module.exports = {
  DESCRIBE_GEMINI_MODEL_DEFAULT,
  DESCRIBE_MAX_AUDIO_SECONDS,
  DESCRIBE_MAX_AUDIO_BYTES,
  DESCRIBE_MAX_OUTPUT_TOKENS,
  DESCRIBE_USER_DAILY_CAP,
  DESCRIBE_GLOBAL_DAILY_USD,
  DESCRIBE_GLOBAL_MONTHLY_USD,
  RANKING_MIN_WORDS,
  PERCENTILE_MIN_SAMPLES,
  CEFR_REFERENCE_TARGETS,
  DESCRIBE_GEMINI_SCHEMA,
  normalizeCefr,
  describeGeminiAllowed,
  describeGeminiModel,
  buildDescribeAudioPrompt,
  normalizeDescribeResult,
  adaptFallbackToDescribe,
  bucketIndexForScore,
  bucketKeyForScore,
  computeBenchmarkView,
};
