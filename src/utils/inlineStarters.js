// Pure scene-aware & speech-reactive inline sentence starter generator
// for Photo Describing (#7.3) and Video Describing (#7.7).
// Replaces the hidden Sentence Starters drawer so learners see live,
// contextual inspiration right while they speak.

function countWords(text) {
  const s = String(text || '').trim();
  if (!s) return 0;
  return s.split(/\s+/).filter((w) => /[a-zA-Z0-9]/.test(w)).length;
}

function keywordList(image) {
  if (!image || !Array.isArray(image.keywords)) return [];
  return image.keywords
    .map((k) => (k && typeof k === 'object' ? k.word : k))
    .map((w) => String(w || '').trim())
    .filter(Boolean);
}

/**
 * Compute 3 progressive stages tailored to the current photo or video and
 * pick which stage should be spotlighted based on how much the learner has
 * already spoken (live captions + committed turn transcript).
 */
export function buildInlineStarters({ image, isVideo = false, transcript = '', hits = [] } = {}) {
  const words = countWords(transcript);
  const hitSet = new Set((hits || []).map((h) => String(h).toLowerCase()));
  const allKw = keywordList(image);
  const unusedKw = allKw.filter((w) => !hitSet.has(w.toLowerCase()));
  const pickKw = (idx) => unusedKw[idx] || allKw[idx] || '';

  const kw0 = pickKw(0);
  const kw1 = pickKw(1);
  const prompts = Array.isArray(image?.prompts) ? image.prompts.filter(Boolean) : [];
  const useful = Array.isArray(image?.howTo?.useful) ? image.howTo.useful.filter(Boolean) : [];

  const stages = isVideo
    ? [
        {
          index: 0,
          labelKey: 'starters.video.0',
          phrases: [
            'At the start of the video, …',
            kw0 ? `First, you can see the ${kw0}…` : 'First, I saw…',
            'In the beginning, someone is…',
          ],
          prompt: null,
        },
        {
          index: 1,
          labelKey: 'starters.video.1',
          phrases: [
            'Then, what happens next is…',
            useful[0] || (kw1 ? `After that, the ${kw1}…` : 'While this is happening, …'),
            'Suddenly, they start to…',
          ],
          prompt: null,
        },
        {
          index: 2,
          labelKey: 'starters.video.2',
          phrases: [
            'At the end of the clip, …',
            useful[1] || 'Overall, the video shows…',
            'It made me feel / think of…',
          ],
          prompt: prompts[0] || null,
        },
      ]
    : [
        {
          index: 0,
          labelKey: 'starters.photo.0',
          phrases: [
            'In this photo, I can see…',
            kw0 ? `I notice the ${kw0} right away…` : 'This is a photo of…',
            'In the foreground, there is…',
          ],
          prompt: null,
        },
        {
          index: 1,
          labelKey: 'starters.photo.1',
          phrases: [
            kw1 ? `Looking closer at the ${kw1}, …` : 'In the background, …',
            'It looks like they are…',
            'Next to that, you can see…',
          ],
          prompt: null,
        },
        {
          index: 2,
          labelKey: 'starters.photo.2',
          phrases: [
            'What stands out to me is…',
            'In my opinion, the mood feels…',
            'This reminds me of…',
          ],
          prompt: prompts[0] || null,
        },
      ];

  const activeStage = words >= 21 ? 2 : words >= 8 ? 1 : 0;
  const stageDone = [words >= 8, words >= 21, words >= 35];

  return {
    stages,
    activeStage,
    stageDone,
    wordCount: words,
  };
}
