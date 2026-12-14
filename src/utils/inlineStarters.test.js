import { buildInlineStarters } from './inlineStarters';

const samplePhoto = {
  id: 'market',
  keywords: ['vendor', 'pineapple', 'crate'],
  prompts: ['Would you buy fruit from a street market like this?'],
};

const sampleVideo = {
  id: 'clip1',
  keywords: ['barista', 'coffee'],
  howTo: { useful: ['pours steamed milk into the cup', 'smiles warmly'] },
  prompts: ['What kind of café atmosphere do you prefer?'],
};

test('photo inline starters adapt to unused keywords and advance stages with spoken word count', () => {
  const s0 = buildInlineStarters({ image: samplePhoto, isVideo: false, transcript: '', hits: [] });
  expect(s0.activeStage).toBe(0);
  expect(s0.stages).toHaveLength(3);
  expect(s0.stages[0].phrases.join(' ')).toContain('vendor');
  expect(s0.stages[2].prompt).toContain('street market');

  // Once learner says "vendor" and speaks 10 words, stage advances to 1 and prioritizes unused keyword.
  const s1 = buildInlineStarters({
    image: samplePhoto,
    isVideo: false,
    transcript: 'In this photo I can see a street vendor standing beside fruit',
    hits: ['vendor'],
  });
  expect(s1.activeStage).toBe(1);
  expect(s1.stageDone[0]).toBe(true);
  expect(s1.stages[1].phrases.join(' ')).toContain('crate');
});

test('video inline starters provide 3 narrative stages (first / then / ending) using clip cues', () => {
  const v = buildInlineStarters({
    image: sampleVideo,
    isVideo: true,
    transcript: 'At the start of the video I saw a barista behind the counter preparing hot espresso and then warming up fresh milk for a customer',
    hits: ['barista'],
  });
  expect(v.activeStage).toBe(2);
  expect(v.stages[0].labelKey).toBe('starters.video.0');
  expect(v.stages[1].phrases).toContain('pours steamed milk into the cup');
  expect(v.stages[2].labelKey).toBe('starters.video.2');
});
