import { diffWords } from './wordDiff';

test('only marks the wrong tail words as deleted and upgraded words as inserted', () => {
  const res = diffWords(
    'He is looking at the portrait very bad',
    'He is looking at the portrait closely',
  );
  expect(res.hasChanges).toBe(true);
  expect(res.originalTokens).toEqual([
    { text: 'He', kind: 'same' },
    { text: 'is', kind: 'same' },
    { text: 'looking', kind: 'same' },
    { text: 'at', kind: 'same' },
    { text: 'the', kind: 'same' },
    { text: 'portrait', kind: 'same' },
    { text: 'very', kind: 'del' },
    { text: 'bad', kind: 'del' },
  ]);
  expect(res.betterTokens).toEqual([
    { text: 'He', kind: 'same' },
    { text: 'is', kind: 'same' },
    { text: 'looking', kind: 'same' },
    { text: 'at', kind: 'same' },
    { text: 'the', kind: 'same' },
    { text: 'portrait', kind: 'same' },
    { text: 'closely', kind: 'ins' },
  ]);
});

test('ignores capitalization and trailing punctuation when matching unchanged words', () => {
  const res = diffWords(
    'she go to school yesterday',
    'She went to school yesterday.',
  );
  expect(res.originalTokens.map((t) => t.kind)).toEqual(['same', 'del', 'same', 'same', 'same']);
  expect(res.betterTokens.map((t) => t.kind)).toEqual(['same', 'ins', 'same', 'same', 'same']);
});

test('handles identical sentences without flagging false changes', () => {
  const res = diffWords('She is wearing a scarf.', 'She is wearing a scarf.');
  expect(res.hasChanges).toBe(false);
  expect(res.originalTokens.every((t) => t.kind === 'same')).toBe(true);
  expect(res.betterTokens.every((t) => t.kind === 'same')).toBe(true);
});

test('handles empty strings gracefully', () => {
  expect(diffWords('', '')).toEqual({ originalTokens: [], betterTokens: [], hasChanges: false });
  const onlyBetter = diffWords('', 'Nice sentence');
  expect(onlyBetter.betterTokens).toEqual([
    { text: 'Nice', kind: 'ins' },
    { text: 'sentence', kind: 'ins' },
  ]);
});
