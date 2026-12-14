// Wave 5 (#9b): Objective Speaking XP, 7-Tier Plum Leagues, 3-Min Daily Goal Ring,
// and 6-Mode Discovery Checklist.
// INVARIANT: XP is strictly objective (real minutes + completed drills). NEVER
// derived from noisy/subjective LLM pronunciation scores, and ZERO fake bots.

import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import { practiceWeekKey, totalPracticeMinutes, weeklyPracticeMinutes } from './practiceStats';
import { bakuDateKey } from './funnelEvents';

export const XP_PER_MINUTE = 10;
export const XP_REWARDS = Object.freeze({
  say_it_better: 30,
  echo_sprint: 25,
  voice_board: 20,
});
export const DAILY_GOAL_MINUTES = 3;

export const PRACTICE_MODES = Object.freeze([
  'photo',
  'video',
  'echo',
  'say_better',
  'voice',
  'call',
]);

// 7 objective tiers inspired by low-friction early wins (first tier-up at 50 XP = 5 min!).
export const XP_TIERS = Object.freeze([
  { id: 'starter', minXp: 0 },
  { id: 'warmup', minXp: 50 },
  { id: 'speaker', minXp: 150 },
  { id: 'fluent', minXp: 350 },
  { id: 'regular', minXp: 700 },
  { id: 'leader', minXp: 1300 },
  { id: 'master', minXp: 2500 },
]);

const localKey = (uid, wk) => `sl_xp_v1_${uid}_${wk}`;

export function readLocalXpDoc(uid, wk = practiceWeekKey()) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(localKey(uid, wk));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalXpDoc(uid, wk, data) {
  if (!uid) return;
  try { localStorage.setItem(localKey(uid, wk), JSON.stringify(data)); } catch { /* private mode */ }
}

export function computeTier(totalXp) {
  const xp = Math.max(0, Math.round(Number(totalXp) || 0));
  let current = XP_TIERS[0];
  let next = XP_TIERS[1];
  for (let i = 0; i < XP_TIERS.length; i += 1) {
    if (xp >= XP_TIERS[i].minXp) {
      current = XP_TIERS[i];
      next = XP_TIERS[i + 1] || null;
    }
  }
  const span = next ? Math.max(1, next.minXp - current.minXp) : 1;
  const pct = next ? Math.min(100, Math.round(((xp - current.minXp) / span) * 100)) : 100;
  return {
    id: current.id,
    minXp: current.minXp,
    nextId: next ? next.id : null,
    nextMinXp: next ? next.minXp : null,
    leftXp: next ? Math.max(0, next.minXp - xp) : 0,
    progressPct: pct,
  };
}

export function computeWeeklyXp(user, drillDoc = null, week = practiceWeekKey()) {
  const mins = weeklyPracticeMinutes(user, week);
  const drillXp = drillDoc && drillDoc.weekKey === week ? Math.max(0, Number(drillDoc.xp) || 0) : 0;
  return Math.round(mins * XP_PER_MINUTE + drillXp);
}

export function computeAllTimeXp(user, drillDoc = null) {
  const mins = totalPracticeMinutes(user);
  const drillXp = Math.max(0, Number(drillDoc?.xp) || 0);
  return Math.round(mins * XP_PER_MINUTE + drillXp);
}

export function computeDailyProgress(user, drillDoc = null, nowMs = Date.now()) {
  const today = bakuDateKey(nowMs);
  const drillMins = drillDoc && drillDoc.dailyDate === today ? Math.max(0, Number(drillDoc.dailyMinutes) || 0) : 0;
  // Also count if user completed a live call today
  const calledToday = Boolean(user?.lastCallDate)
    && user.lastCallDate === new Date(`${today}T00:00:00Z`).toDateString();
  const doneMinutes = Math.round((drillMins + (calledToday ? DAILY_GOAL_MINUTES : 0)) * 10) / 10;
  const capped = Math.min(DAILY_GOAL_MINUTES, doneMinutes);
  return {
    doneMinutes: capped,
    goalMinutes: DAILY_GOAL_MINUTES,
    pct: Math.min(100, Math.round((capped / DAILY_GOAL_MINUTES) * 100)),
    complete: doneMinutes >= DAILY_GOAL_MINUTES,
  };
}

export function computeModesTried(user, drillDoc = null) {
  const set = new Set(Array.isArray(drillDoc?.modesTried) ? drillDoc.modesTried : []);
  if ((Number(user?.callCount) || 0) > 0) set.add('call');
  if ((Number(user?.aiPracticeSeconds) || 0) > 0) set.add('photo');
  return PRACTICE_MODES.filter((m) => set.has(m));
}

export async function loadPracticeXp(uid, wk = practiceWeekKey()) {
  if (!uid) return null;
  const cached = readLocalXpDoc(uid, wk);
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'practiceXp', wk));
    if (snap.exists()) {
      const data = snap.data();
      writeLocalXpDoc(uid, wk, data);
      return data;
    }
  } catch { /* offline or rules pending deploy — use local cache cleanly */ }
  return cached;
}

/**
 * Award objective drill XP (+20..+30 XP) and update daily 3-min goal + mode discovery.
 * Single write stays strictly within Firestore anti-cheat bounds (<= +50 XP per write).
 */
export async function awardDrillXp(uid, kind, { modeId = null, minutesAdded = 1.5 } = {}) {
  if (!uid) return null;
  const wk = practiceWeekKey();
  const today = bakuDateKey();
  const addXp = Math.min(50, Math.max(0, Number(XP_REWARDS[kind]) || 0));
  const prev = (await loadPracticeXp(uid, wk)) || {
    uid,
    weekKey: wk,
    xp: 0,
    sayItBetterCount: 0,
    echoSprintCount: 0,
    voiceBoardCount: 0,
    dailyDate: today,
    dailyMinutes: 0,
    modesTried: [],
  };

  const modes = new Set(Array.isArray(prev.modesTried) ? prev.modesTried : []);
  if (modeId && PRACTICE_MODES.includes(modeId)) modes.add(modeId);

  const nextDailyMins = prev.dailyDate === today
    ? Math.min(300, Math.round(((Number(prev.dailyMinutes) || 0) + minutesAdded) * 10) / 10)
    : Math.min(300, Math.round(minutesAdded * 10) / 10);

  const nextDoc = {
    uid,
    weekKey: wk,
    xp: Math.min(5000, Math.round((Number(prev.xp) || 0) + addXp)),
    sayItBetterCount: Math.min(200, (Number(prev.sayItBetterCount) || 0) + (kind === 'say_it_better' ? 1 : 0)),
    echoSprintCount: Math.min(200, (Number(prev.echoSprintCount) || 0) + (kind === 'echo_sprint' ? 1 : 0)),
    voiceBoardCount: Math.min(200, (Number(prev.voiceBoardCount) || 0) + (kind === 'voice_board' ? 1 : 0)),
    dailyDate: today,
    dailyMinutes: nextDailyMins,
    modesTried: [...modes].slice(0, 10),
  };

  writeLocalXpDoc(uid, wk, nextDoc);
  try {
    await setDoc(doc(db, 'users', uid, 'practiceXp', wk), {
      ...nextDoc,
      updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch { /* keep local progress smoothly if offline */ }
  return nextDoc;
}
