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

test('AINUR_PROMPTS has short first-item-only photo and video prompts in all 4 languages', () => {
  for (const lang of ['az', 'tr', 'ru', 'en']) {
    expect(typeof AINUR_PROMPTS[lang].photo).toBe('string');
    expect(typeof AINUR_PROMPTS[lang].video).toBe('string');
    expect(AINUR_PROMPTS[lang].photo.split(/\s+/).length).toBeLessThanOrEqual(8);
    expect(AINUR_PROMPTS[lang].video.split(/\s+/).length).toBeLessThanOrEqual(8);

    const p0 = ainurPromptFor(lang, 0, false);
    const v0 = ainurPromptFor(lang, 0, true);
    expect(p0.speak).toBe(true);
    expect(p0.audioUrl).toBe(`/audio/ainur/${lang}/photo-0.mp3`);
    expect(v0.speak).toBe(true);
    expect(v0.audioUrl).toBe(`/audio/ainur/${lang}/video-0.mp3`);
    expect(p0.text).not.toBe(v0.text);

    // Subsequent photos/videos stay clean and silent (no repeated prompt)
    const p1 = ainurPromptFor(lang, 1, false);
    const v2 = ainurPromptFor(lang, 2, true);
    expect(p1.speak).toBe(false);
    expect(p1.audioUrl).toBeNull();
    expect(p1.text).toBe('');
    expect(v2.speak).toBe(false);
    expect(v2.audioUrl).toBeNull();
    expect(v2.text).toBe('');
  }
});

test('ainurText interpolates variables cleanly', () => {
  expect(ainurText('az', 'stage.wordsLabel', { hit: 2, total: 5 })).toBe('İstifadə edə biləcəyin sözlər · 2/5');
  expect(ainurText('tr', 'hub.minutes', { n: 8 })).toBe('Yaklaşık 8 dakika');
  expect(ainurText('ru', 'res.wordsSpoken', { n: 42 })).toBe('42 слов');
});
