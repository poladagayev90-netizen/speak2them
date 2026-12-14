import { weeklyContent } from '../data/weeklyContent';
import {
  matchSpokenPhrase,
  extractSayItBetterItems,
  fallbackSayItBetterItems,
  buildEchoSprintDeck,
} from './phraseMatch';

test('matchSpokenPhrase normalizes contractions and scores word accuracy accurately', () => {
  const exact = matchSpokenPhrase("I am really enjoying this trip", "I'm really enjoying this trip.");
  expect(exact.scorePct).toBe(100);
  expect(exact.passed).toBe(true);

  const partial = matchSpokenPhrase('I really enjoy', 'I really enjoy spending time with friends', 70);
  expect(partial.passed).toBe(false);
  expect(partial.matched).toBe(3);
  expect(partial.tokens.filter((t) => t.hit).length).toBe(3);
});

test('extractSayItBetterItems extracts deduplicated real fixes across Describe & Call shapes', () => {
  const items = extractSayItBetterItems({
    upgrades: [
      { original: 'I very like coffee', better: 'I really like coffee', why: 'Natural adverb' },
    ],
    feedback: [
      { original: 'He go home', corrected: 'He went home', reason: 'Past simple' },
      { original: 'I very like coffee', corrected: 'I really like coffee', reason: 'Duplicate' },
      { original: 'Same text', corrected: 'Same text', reason: 'No change' },
    ],
    errorThemes: [
      {
        title: 'Prepositions',
        rule: 'depend on',
        items: [{ original: 'It depends from you', corrected: 'It depends on you' }],
      },
    ],
  }, 3);

  expect(items).toHaveLength(3);
  expect(items.map((x) => x.better)).toEqual([
    'I really like coffee',
    'He went home',
    'It depends on you',
  ]);
});

test('fallbackSayItBetterItems and buildEchoSprintDeck produce clean topic-grounded decks', () => {
  const fb = fallbackSayItBetterItems(weeklyContent[0]);
  expect(fb).toHaveLength(3);
  fb.forEach((it) => {
    expect(it.original.length).toBeGreaterThan(5);
    expect(it.better.length).toBeGreaterThan(5);
  });

  const deck = buildEchoSprintDeck(weeklyContent[0], 5);
  expect(deck).toHaveLength(5);
  deck.forEach((d) => {
    expect(d.text.length).toBeGreaterThan(5);
    expect(d.focus.length).toBeGreaterThan(1);
  });
});
