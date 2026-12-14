// Speech Gate (#5) — prevents zero-speech / hallucination calls from generating
// fabricated scores or fake reports. Pure module, unit-tested in speechGate.test.js.
//
// Exports MIN_WORDS = { call: 15, describe: 10 } so Wave 2 (Describing) shares
// the exact same contract.

const MIN_WORDS = Object.freeze({
  call: 15,
  describe: 10,
});

// Pure filler sounds removed before counting real words.
const FILLER_RE = /\b(?:u+m+|u+h+|e+h+|e+r+m*|a+h+|h+m+|m+m+|m+h+m+)\b/gi;

// Known Whisper / Gemini silence hallucination utterances (normalized lowercase,
// punctuation stripped). Matched as whole normalized text or repeated loops.
const HALLUCINATION_PHRASES = new Set([
  'yeah',
  'yes',
  'yep',
  'yup',
  'no',
  'nope',
  'ok',
  'okay',
  'bye',
  'bye bye',
  'goodbye',
  'thank you',
  'thank you very much',
  'thank you so much',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'thanks for listening',
  'thank you for listening',
  'please subscribe',
  'subscribe',
  'like and subscribe',
  'see you next time',
  'see you',
  'you',
  'i',
  'a',
  'the',
  'so',
  'well',
  'oh',
  'ah',
  'hm',
  'hmm',
  'mm',
  'uh',
  'um',
  'music',
  'applause',
  'silence',
  'inaudible',
  'subtitles by the amara org community',
]);

// Tokens that, if repeated over and over alone, indicate a silence loop
// ("yeah yeah yeah yeah", "thank you thank you thank you", "you you you").
const HALLUCINATION_TOKENS = new Set([
  'yeah', 'yes', 'yep', 'no', 'ok', 'okay', 'bye', 'goodbye',
  'thank', 'thanks', 'you', 'for', 'watching', 'listening',
  'please', 'subscribe', 'like', 'and', 'see', 'next', 'time',
  'very', 'much', 'so', 'oh', 'ah', 'hm', 'hmm', 'mm', 'uh', 'um',
  'music', 'applause', 'silence', 'inaudible',
]);

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, "'")
    .replace(/[^a-z0-9'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filter Groq Whisper verbose_json segments to drop silence/hallucination loops.
 * Drops any segment with:
 *   (no_speech_prob > 0.6 && avg_logprob < -1.0) OR compression_ratio > 2.4
 */
function filterWhisperSegments(verboseJson) {
  if (!verboseJson || typeof verboseJson !== 'object') return '';
  if (!Array.isArray(verboseJson.segments) || verboseJson.segments.length === 0) {
    return String(verboseJson.text || '').trim();
  }
  const kept = [];
  for (const seg of verboseJson.segments) {
    if (!seg || typeof seg !== 'object') continue;
    const noSpeech = Number(seg.no_speech_prob);
    const logprob = Number(seg.avg_logprob);
    const compRatio = Number(seg.compression_ratio);
    const isSilent = Number.isFinite(noSpeech) && Number.isFinite(logprob)
      && noSpeech > 0.6 && logprob < -1.0;
    const isCompressedLoop = Number.isFinite(compRatio) && compRatio > 2.4;
    if (isSilent || isCompressedLoop) continue;
    const t = String(seg.text || '').trim();
    if (t) kept.push(t);
  }
  return kept.join(' ').trim();
}

function isHallucinationOrLoop(normalized) {
  if (!normalized) return true;
  if (HALLUCINATION_PHRASES.has(normalized)) return true;

  const tokens = normalized.split(' ').filter(Boolean);
  if (!tokens.length) return true;

  // Every single token is a known silence-hallucination word (e.g. "yeah yeah",
  // "thank you thank you", "bye thank you yeah").
  if (tokens.every((t) => HALLUCINATION_TOKENS.has(t))) return true;

  // Repetition loop detection: 4+ tokens where one token repeats >= 65% of the
  // time and there are <= 2 distinct tokens (e.g. "hello hello hello hello").
  if (tokens.length >= 4) {
    const counts = new Map();
    for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
    const maxCount = Math.max(...counts.values());
    if (counts.size <= 2 && maxCount / tokens.length >= 0.65) return true;
  }

  return false;
}

/**
 * Assess whether a transcript has enough real spoken English to grade.
 * Returns: { status: 'no_speech' | 'too_little_speech' | 'ok', realWords, uniqueWords, reason }
 */
function assessSpeech({ transcript = '', verboseJson = null, source = 'call', modelNoSpeech = false } = {}) {
  if (modelNoSpeech === true) {
    return { status: 'no_speech', realWords: 0, uniqueWords: 0, reason: 'model-no-speech' };
  }

  const rawText = verboseJson ? filterWhisperSegments(verboseJson) : String(transcript || '');
  const normalized = normalizeText(rawText);

  if (isHallucinationOrLoop(normalized)) {
    return { status: 'no_speech', realWords: 0, uniqueWords: 0, reason: 'hallucination-or-silence' };
  }

  const withoutFillers = normalized.replace(FILLER_RE, ' ').replace(/\s+/g, ' ').trim();
  const words = withoutFillers ? withoutFillers.split(' ').filter((w) => /[a-z]/.test(w)) : [];
  const realWords = words.length;
  const uniqueWords = new Set(words).size;

  if (realWords === 0) {
    return { status: 'no_speech', realWords: 0, uniqueWords: 0, reason: 'empty' };
  }

  const floor = MIN_WORDS[source] ?? MIN_WORDS.call;
  if (realWords < floor) {
    return { status: 'too_little_speech', realWords, uniqueWords, reason: 'below-min-words' };
  }

  return { status: 'ok', realWords, uniqueWords, reason: 'ok' };
}

module.exports = {
  MIN_WORDS,
  HALLUCINATION_PHRASES,
  normalizeText,
  filterWhisperSegments,
  isHallucinationOrLoop,
  assessSpeech,
};
