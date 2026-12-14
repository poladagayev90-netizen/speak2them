const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('./describeAnalysis');

test('describeGeminiAllowed enforces kill switch, per-user daily cap, and $4 budget ceilings', () => {
  assert.equal(D.describeGeminiAllowed({ flags: { geminiEnabled: false } }).allowed, false);
  assert.equal(D.describeGeminiAllowed({ userDailyCalls: 8 }).reason, 'user-daily-cap');
  assert.equal(D.describeGeminiAllowed({ globalDailyUsd: 0.25 }).reason, 'global-daily-cap');
  assert.equal(D.describeGeminiAllowed({ globalMonthlyUsd: 3.5 }).reason, 'global-monthly-cap');
  assert.equal(D.describeGeminiAllowed({ userDailyCalls: 2, globalDailyUsd: 0.04, globalMonthlyUsd: 0.5 }).allowed, true);
});

test('normalizeDescribeResult clamps 4x25 rubric, verifies bestSentence, and assigns confidence', () => {
  const res = D.normalizeDescribeResult({
    transcript: 'In this photo I can see a friendly street vendor holding fresh fruit near wooden crates.',
    positive_first: 'Məkanı və detalları aydın təsvir etdin.',
    best_sentence: 'I can see a friendly street vendor holding fresh fruit.',
    rubric: { vocabulary: 20, accuracy: 18, fluency: 19, delivery: 21 },
    upgrades: [{ original: 'holding fresh fruit', better: 'arranging fresh tropical fruit', why: 'Daha canlı fel seçimi.' }],
    pronunciation_note: 'Stress on "vendor" was clear.',
    tips: ['Add one sentence about the background mood.'],
  }, { realWords: 16, spokenSeconds: 12 });

  assert.equal(res.overallScore, 78);
  assert.deepEqual(res.rubric, { vocabulary: 20, accuracy: 18, fluency: 19, delivery: 21 });
  assert.equal(res.scores.vocabulary, 80);
  assert.equal(res.confidence, 'low'); // 16 < 30 words -> low confidence
  assert.ok(res.bestSentence.includes('street vendor'));

  // Fabricated bestSentence not present in transcript is stripped cleanly.
  const hallucinated = D.normalizeDescribeResult({
    transcript: 'I see a cat on a chair.',
    best_sentence: 'The magnificent architectural cathedral towered over the river.',
    rubric: { vocabulary: 30, accuracy: -5, fluency: 15, delivery: 15 },
  }, { realWords: 50, spokenSeconds: 30 });
  assert.equal(hallucinated.bestSentence, '');
  assert.equal(hallucinated.rubric.vocabulary, 25);
  assert.equal(hallucinated.rubric.accuracy, 0);
  assert.equal(hallucinated.confidence, 'high');
});

test('computeBenchmarkView gates <30 words, shows founding mode <30 samples, and computes 1-read percentile >=30 samples', () => {
  const shortRes = D.computeBenchmarkView({ score: 85, realWords: 14, cefr: 'B1' });
  assert.equal(shortRes.eligible, false);
  assert.equal(shortRes.mode, 'locked_short');
  assert.equal(shortRes.percentile, null);

  const founding = D.computeBenchmarkView({
    score: 74, realWords: 42, cefr: 'B1 – Intermediate',
    histogramDoc: { totalSamples: 12, buckets: { b6: 7, b7: 5 } },
    ghostAttempts: [
      { displayName: 'Aysel', city: 'Bakı', score: 66, consented: true },
      { displayName: 'Unconsented', score: 99, consented: false },
    ],
  });
  assert.equal(founding.eligible, true);
  assert.equal(founding.mode, 'founding');
  assert.equal(founding.sampleNumber, 12);
  assert.equal(founding.targetScore, 68);
  assert.equal(founding.peers.length, 2); // Only consented ghost + you
  assert.equal(founding.peers[0].isYou, true);

  const ranked = D.computeBenchmarkView({
    score: 75, realWords: 45, cefr: 'B1',
    histogramDoc: { totalSamples: 40, buckets: { b4: 5, b5: 10, b6: 15, b7: 8, b8: 2 } },
  });
  assert.equal(ranked.mode, 'percentile');
  assert.ok(ranked.percentile >= 70 && ranked.percentile <= 95, `Expected ~85, got ${ranked.percentile}`);
});
