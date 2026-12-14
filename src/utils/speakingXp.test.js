jest.mock('../firebase', () => ({ db: {} }));

import { GAMIFICATION_COPY, gamText } from '../data/gamificationCopy';
import {
  computeTier,
  computeWeeklyXp,
  computeDailyProgress,
  computeModesTried,
  XP_REWARDS,
} from './speakingXp';

test('GAMIFICATION_COPY has identical non-empty keys across az, tr, ru, and en', () => {
  const enKeys = Object.keys(GAMIFICATION_COPY.en).sort();
  expect(enKeys.length).toBeGreaterThan(60);
  for (const lang of ['az', 'tr', 'ru', 'en']) {
    expect(Object.keys(GAMIFICATION_COPY[lang]).sort()).toEqual(enKeys);
    for (const k of enKeys) {
      expect(typeof GAMIFICATION_COPY[lang][k]).toBe('string');
      expect(GAMIFICATION_COPY[lang][k].trim().length).toBeGreaterThan(0);
    }
  }
  expect(gamText('az', 'echo.combo', { n: 3 })).toBe('Kombo ×3');
  expect(gamText('ru', 'xp.dailyProgress', { done: 2 })).toBe('2 / 3 мин');
});

test('computeTier unlocks Warm-Up at 50 XP (5 min) and SpeakLab Master at 2500 XP', () => {
  expect(computeTier(0)).toMatchObject({ id: 'starter', nextId: 'warmup', leftXp: 50, progressPct: 0 });
  expect(computeTier(25)).toMatchObject({ id: 'starter', nextId: 'warmup', leftXp: 25, progressPct: 50 });
  expect(computeTier(50)).toMatchObject({ id: 'warmup', nextId: 'speaker', leftXp: 100 });
  expect(computeTier(3000)).toMatchObject({ id: 'master', nextId: null, leftXp: 0, progressPct: 100 });
});

test('computeWeeklyXp combines objective call/AI minutes with drill XP only for the active week', () => {
  const wk = '2026-12-14';
  const user = { currentWeek: wk, currentWeekMinutes: 4, aiPracticeWeek: wk, aiPracticeWeekSeconds: 120 };
  // (4 + 2) min * 10 XP/min + 55 drill XP = 115 XP
  expect(computeWeeklyXp(user, { weekKey: wk, xp: 55 }, wk)).toBe(115);
  // Stale drill doc from last week is ignored
  expect(computeWeeklyXp(user, { weekKey: '2026-12-07', xp: 90 }, wk)).toBe(60);
  expect(XP_REWARDS).toEqual({ say_it_better: 30, echo_sprint: 25, voice_board: 20 });
});

test('computeDailyProgress honors 3-minute goal and computeModesTried merges call/AI + drill modes', () => {
  const nowMs = Date.parse('2026-12-14T12:00:00Z'); // Baku: 2026-12-14
  expect(computeDailyProgress({}, { dailyDate: '2026-12-14', dailyMinutes: 1.5 }, nowMs)).toMatchObject({
    doneMinutes: 1.5,
    pct: 50,
    complete: false,
  });
  expect(computeDailyProgress({}, { dailyDate: '2026-12-14', dailyMinutes: 3.5 }, nowMs)).toMatchObject({
    doneMinutes: 3,
    pct: 100,
    complete: true,
  });

  const modes = computeModesTried({ callCount: 1, aiPracticeSeconds: 40 }, { modesTried: ['echo', 'voice'] });
  expect(modes).toEqual(['photo', 'echo', 'voice', 'call']);
});
