// Wave 5 (#9b): Deterministic spoken phrase matcher, zero-cost Web Speech
// playback helper, and deck builders for Say It Better + Echo Sprint.

const CONTRACTIONS = [
  [/\bi'm\b/g, 'i am'],
  [/\byou're\b/g, 'you are'],
  [/\bhe's\b/g, 'he is'],
  [/\bshe's\b/g, 'she is'],
  [/\bit's\b/g, 'it is'],
  [/\bwe're\b/g, 'we are'],
  [/\bthey're\b/g, 'they are'],
  [/\bdon't\b/g, 'do not'],
  [/\bdoesn't\b/g, 'does not'],
  [/\bdidn't\b/g, 'did not'],
  [/\bcan't\b/g, 'cannot'],
  [/\bwon't\b/g, 'will not'],
  [/\bi'd\b/g, 'i would'],
  [/\bi've\b/g, 'i have'],
  [/\bi'll\b/g, 'i will'],
  [/\blet's\b/g, 'let us'],
];

export function normalizeWords(text) {
  let s = String(text || '').toLowerCase().replace(/[’`]/g, "'");
  for (const [re, rep] of CONTRACTIONS) s = s.replace(re, rep);
  return s
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Compare learner's transcribed speech against a target English sentence.
 * Returns { scorePct, matched, missed, passed, tokens } where `tokens` marks
 * each target word as hit/miss for real-time visual feedback.
 */
export function matchSpokenPhrase(spoken, target, passThreshold = 70) {
  const targetRaw = String(target || '').trim().split(/\s+/).filter(Boolean);
  const spokenSet = new Set(normalizeWords(spoken));
  if (!targetRaw.length) {
    return { scorePct: 0, matched: 0, missed: 0, passed: false, tokens: [] };
  }

  let matched = 0;
  const tokens = targetRaw.map((raw) => {
    const parts = normalizeWords(raw);
    const hit = parts.length > 0 && parts.every((p) => spokenSet.has(p));
    if (hit) matched += 1;
    return { word: raw, hit };
  });

  const scorePct = Math.round((matched / targetRaw.length) * 100);
  return {
    scorePct,
    matched,
    missed: targetRaw.length - matched,
    passed: scorePct >= passThreshold,
    tokens,
  };
}

/**
 * Extract up to 3 real learner sentence fixes from a callAnalysis or describeAnalysis doc.
 * Zero invented sentences — returns [] if none exist so caller can explicitly label fallback.
 */
export function extractSayItBetterItems(analysis, limit = 3) {
  if (!analysis || typeof analysis !== 'object') return [];
  const out = [];
  const seen = new Set();
  const push = (original, better, why = '') => {
    const o = String(original || '').trim();
    const b = String(better || '').trim();
    if (!o || !b || o.toLowerCase() === b.toLowerCase()) return;
    const key = b.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ original: o, better: b, why: String(why || '').trim() });
  };

  // Wave 2 DescribeResultView shape: upgrades: [{ original, better, why }]
  if (Array.isArray(analysis.upgrades)) {
    for (const u of analysis.upgrades) push(u?.original, u?.better, u?.why);
  }
  // CallInsights / toAnalysisView shape: feedback / grammarMistakes / errorThemes
  if (Array.isArray(analysis.feedback)) {
    for (const f of analysis.feedback) push(f?.original, f?.corrected || f?.better, f?.reason || f?.why);
  }
  if (Array.isArray(analysis.grammarMistakes)) {
    for (const m of analysis.grammarMistakes) push(m?.original, m?.corrected, m?.explanation || m?.reason);
  }
  if (Array.isArray(analysis.errorThemes)) {
    for (const theme of analysis.errorThemes) {
      for (const item of (theme?.items || [])) {
        push(item?.original, item?.corrected, item?.reason || theme?.rule);
      }
    }
  }
  return out.slice(0, limit);
}

/**
 * Curated warm-up upgrades when a brand-new user has zero analyzed sessions yet
 * (explicitly labeled as topic warm-up, never disguised as a past call!).
 */
export function fallbackSayItBetterItems(content) {
  const fromTopic = [];
  const idioms = Array.isArray(content?.idioms) ? content.idioms : [];
  for (const idm of idioms.slice(0, 2)) {
    if (idm?.example) {
      fromTopic.push({
        original: `I want to talk about ${(idm.phrase || 'this').toLowerCase()}.`,
        better: idm.example,
        why: idm.meaning || '',
      });
    }
  }
  const defaults = [
    {
      original: 'I very like to spend time with my friends.',
      better: 'I really enjoy spending time with my friends.',
      why: 'Use "really enjoy + -ing" instead of "very like".',
    },
    {
      original: 'Yesterday I go to the café and meet my friend.',
      better: 'Yesterday I went to a café and met my friend.',
      why: 'Use past simple ("went", "met") for finished events.',
    },
    {
      original: 'In my opinion, it is depend on the situation.',
      better: 'In my opinion, it depends on the situation.',
      why: '"Depend" is a main verb — say "it depends", not "it is depend".',
    },
  ];
  return [...fromTopic, ...defaults].slice(0, 3);
}

/**
 * Build 5 crisp natural English sentences for Echo / Shadow Sprint from today's topic.
 */
export function buildEchoSprintDeck(content, count = 5) {
  const deck = [];
  const seen = new Set();
  const add = (text, hint, focus, meaningAZ, meaningTR) => {
    const clean = String(text || '').trim();
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    deck.push({ text: clean, hint: hint || '', focus: focus || '', meaningAZ: meaningAZ || '', meaningTR: meaningTR || '' });
  };
  for (const idm of (content?.idioms || [])) {
    add(idm.example, idm.meaning, idm.phrase, idm.meaningAZ, idm.meaningTR);
  }
  for (const v of (content?.vocabulary || [])) {
    add(v.example, v.meaning, v.word, v.meaningAZ, v.meaningTR);
  }
  return deck.slice(0, count);
}

/**
 * Zero-cost native English playback via browser Web Speech Synthesis API.
 */
export function speakEnglishPhrase(text, rate = 0.96) {
  if (typeof window === 'undefined' || !window.speechSynthesis || !text) return false;
  try {
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(String(text));
    utt.lang = 'en-US';
    utt.rate = rate;
    utt.pitch = 1.0;
    window.speechSynthesis.speak(utt);
    return true;
  } catch {
    return false;
  }
}

export function stopEnglishSpeech() {
  try {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  } catch { /* ignore */ }
}
