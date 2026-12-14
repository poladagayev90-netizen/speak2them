import { AINUR_COPY, AINUR_PROMPTS, ainurText, ainurPromptFor } from './ainurCopy';

test('AINUR_COPY has identical non-empty keys across az, tr, ru, and en', () => {
  const enKeys = Object.keys(AINUR_COPY.en).sort();
  expect(enKeys.length).toBeGreaterThan(40);
  for (const lang of ['az', 'tr', 'ru', 'en']) {
    const keys = Object.keys(AINUR_COPY[lang]).sort();
    expect(keys).toEqual(enKeys);
    for (const k of keys) {
      expect(typeof AINUR_COPY[lang][k]).toBe('string');
      expect(AINUR_COPY[lang][k].trim().length).toBeGreaterThan(0);
    }
  }
});

test('AINUR_PROMPTS has 5 photo, 5 video, and 2 followup prompts in all 4 languages with valid static CDN paths', () => {
  for (const lang of ['az', 'tr', 'ru', 'en']) {
    expect(AINUR_PROMPTS[lang].photo).toHaveLength(5);
    expect(AINUR_PROMPTS[lang].video).toHaveLength(5);
    expect(AINUR_PROMPTS[lang].followup).toHaveLength(2);
    const p0 = ainurPromptFor(lang, 0, false);
    const v2 = ainurPromptFor(lang, 2, true);
    expect(p0.audioUrl).toBe(`/audio/ainur/${lang}/photo-0.mp3`);
    expect(v2.audioUrl).toBe(`/audio/ainur/${lang}/video-2.mp3`);
    expect(p0.text).not.toBe(v2.text);
  }
});

test('ainurText interpolates variables cleanly', () => {
  expect(ainurText('az', 'stage.wordsLabel', { hit: 2, total: 5 })).toBe('İstifadə edə biləcəyin sözlər · 2/5');
  expect(ainurText('tr', 'hub.minutes', { n: 8 })).toBe('Yaklaşık 8 dakika');
  expect(ainurText('ru', 'res.wordsSpoken', { n: 42 })).toBe('42 слов');
});
