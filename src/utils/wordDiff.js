// Word-level LCS diff between a learner's original sentence and its natural upgrade.
// Never strikes through unchanged words — only changed/removed tokens are marked
// `del` and only inserted/upgraded tokens are marked `ins`.

function normalizeToken(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/^[.,!?;:"'()[\]“”‘’—–-]+|[.,!?;:"'()[\]“”‘’—–-]+$/g, '');
}

function tokenize(sentence) {
  const s = String(sentence || '').trim();
  if (!s) return [];
  return s.split(/\s+/);
}

/**
 * Computes word-level diff tokens between `original` and `better`.
 *
 * @param {string} original - What the learner said
 * @param {string} better - The natural corrected/upgraded version
 * @returns {{
 *   originalTokens: Array<{ text: string, kind: 'same' | 'del' }>,
 *   betterTokens: Array<{ text: string, kind: 'same' | 'ins' }>,
 *   hasChanges: boolean,
 * }}
 */
export function diffWords(original, better) {
  const a = tokenize(original);
  const b = tokenize(better);

  if (a.length === 0 && b.length === 0) {
    return { originalTokens: [], betterTokens: [], hasChanges: false };
  }
  if (a.length === 0) {
    return {
      originalTokens: [],
      betterTokens: b.map((text) => ({ text, kind: 'ins' })),
      hasChanges: true,
    };
  }
  if (b.length === 0) {
    return {
      originalTokens: a.map((text) => ({ text, kind: 'del' })),
      betterTokens: [],
      hasChanges: true,
    };
  }

  const aNorm = a.map(normalizeToken);
  const bNorm = b.map(normalizeToken);
  const m = a.length;
  const n = b.length;

  // Classic LCS DP table (sentences are short, <= 40 words).
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (aNorm[i] && aNorm[i] === bNorm[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const originalTokens = [];
  const betterTokens = [];
  let i = 0;
  let j = 0;
  let hasChanges = false;

  while (i < m && j < n) {
    if (aNorm[i] && aNorm[i] === bNorm[j]) {
      originalTokens.push({ text: a[i], kind: 'same' });
      betterTokens.push({ text: b[j], kind: 'same' });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      originalTokens.push({ text: a[i], kind: 'del' });
      hasChanges = true;
      i += 1;
    } else {
      betterTokens.push({ text: b[j], kind: 'ins' });
      hasChanges = true;
      j += 1;
    }
  }

  while (i < m) {
    originalTokens.push({ text: a[i], kind: 'del' });
    hasChanges = true;
    i += 1;
  }
  while (j < n) {
    betterTokens.push({ text: b[j], kind: 'ins' });
    hasChanges = true;
    j += 1;
  }

  return { originalTokens, betterTokens, hasChanges };
}
