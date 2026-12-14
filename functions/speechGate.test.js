const test = require('node:test');
const assert = require('node:assert/strict');
const speechGate = require('./speechGate');

test('MIN_WORDS exports expected floors for call and describe', () => {
  assert.equal(speechGate.MIN_WORDS.call, 15);
  assert.equal(speechGate.MIN_WORDS.describe, 10);
});

test('rejects silence, empty text, and classic Whisper hallucinations as no_speech', () => {
  for (const sample of ['', '   ', '...', 'Yeah.', 'Thank you.', 'Thanks for watching!', 'You', 'Bye.', 'Okay.', 'Um, uh, hmm...']) {
    const res = speechGate.assessSpeech({ transcript: sample, source: 'call' });
    assert.equal(res.status, 'no_speech', `Expected no_speech for "${sample}", got ${res.status}`);
    assert.equal(res.realWords, 0);
  }
});

test('rejects repetition loops as no_speech', () => {
  for (const sample of ['yeah yeah yeah yeah yeah', 'thank you thank you thank you thank you', 'hello hello hello hello hello']) {
    const res = speechGate.assessSpeech({ transcript: sample, source: 'call' });
    assert.equal(res.status, 'no_speech', `Expected no_speech for loop "${sample}"`);
  }
});

test('honors explicit modelNoSpeech flag from Gemini', () => {
  const res = speechGate.assessSpeech({
    transcript: 'This is a long sentence that should still be ignored when Gemini flags silence.',
    modelNoSpeech: true,
    source: 'call',
  });
  assert.equal(res.status, 'no_speech');
  assert.equal(res.reason, 'model-no-speech');
});

test('distinguishes too_little_speech (14 words) from ok (15+ words) on calls', () => {
  const r14 = speechGate.assessSpeech({
    transcript: 'I live in Baku and I study engineering at university with my close friends',
    source: 'call',
  });
  assert.equal(r14.realWords, 14);
  assert.equal(r14.status, 'too_little_speech');

  const r15 = speechGate.assessSpeech({
    transcript: 'I live in Baku and I study software engineering at university with my close friends',
    source: 'call',
  });
  assert.equal(r15.realWords, 15);
  assert.equal(r15.status, 'ok');
});

test('describe floor allows 10 real words as ok and flags 9 as too_little_speech', () => {
  const r9 = speechGate.assessSpeech({
    transcript: 'In this photo a happy dog runs across green grass',
    source: 'describe',
  });
  assert.equal(r9.realWords, 10); // 10 words!
  assert.equal(r9.status, 'ok');

  const rShort = speechGate.assessSpeech({
    transcript: 'In this photo a dog runs across green grass',
    source: 'describe',
  });
  assert.equal(rShort.realWords, 9);
  assert.equal(rShort.status, 'too_little_speech');
});

test('filterWhisperSegments drops high no_speech_prob + low avg_logprob and high compression_ratio segments', () => {
  const verbose = {
    text: 'Thank you. I went to the market yesterday and bought fresh apples for my family dinner tonight. Yeah yeah yeah.',
    segments: [
      { text: 'Thank you.', no_speech_prob: 0.82, avg_logprob: -1.35, compression_ratio: 1.1 },
      { text: 'I went to the market yesterday and bought fresh apples for my family dinner tonight.', no_speech_prob: 0.05, avg_logprob: -0.25, compression_ratio: 1.3 },
      { text: 'Yeah yeah yeah yeah yeah.', no_speech_prob: 0.2, avg_logprob: -0.4, compression_ratio: 2.9 },
    ],
  };
  const kept = speechGate.filterWhisperSegments(verbose);
  assert.equal(kept, 'I went to the market yesterday and bought fresh apples for my family dinner tonight.');

  const assessed = speechGate.assessSpeech({ verboseJson: verbose, source: 'call' });
  assert.equal(assessed.status, 'ok');
  assert.equal(assessed.realWords, 15);
});
