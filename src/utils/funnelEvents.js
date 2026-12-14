// Write-once funnel milestones (funnelEvents/{uid}__{event}).
// Deterministic doc IDs guarantee at most one write per milestone per user (plus
// one daily active stamp per Baku day). Firestore rules allow create-once only,
// so even across devices or cleared storage a duplicate create is ignored.
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

const CLIENT_EVENTS = new Set([
  'onboarding_started',
  'onboarding_completed',
  'gateway_choice',
  'gateway_first_win',
  'first_call_requested',
  'say_it_better_done',
  'echo_sprint_done',
  'voice_board_posted',
  'active',
]);

const BAKU_OFFSET_MS = 4 * 60 * 60 * 1000;

export function bakuDateKey(nowMs = Date.now()) {
  return new Date(nowMs + BAKU_OFFSET_MS).toISOString().slice(0, 10);
}

function localFlagKey(docId) {
  return `sl_funnel_v1_${docId}`;
}

function alreadyRecordedLocally(docId) {
  try {
    return localStorage.getItem(localFlagKey(docId)) === '1';
  } catch {
    return false;
  }
}

function markRecordedLocally(docId) {
  try {
    localStorage.setItem(localFlagKey(docId), '1');
  } catch { /* private mode */ }
}

async function writeMilestoneOnce(uid, docId, event, meta = null) {
  if (!uid || !docId || !CLIENT_EVENTS.has(event)) return false;
  if (alreadyRecordedLocally(docId)) return false;
  // Mark locally immediately so rapid re-renders do not fire duplicate writes.
  markRecordedLocally(docId);
  const payload = {
    uid,
    event,
    at: serverTimestamp(),
    ...(meta && typeof meta === 'object' ? { meta } : {}),
  };
  try {
    await setDoc(doc(db, 'funnelEvents', docId), payload);
    return true;
  } catch {
    // Expected when the doc already exists on another device (rules: create only)
    // or while offline. Never disrupt the learner flow.
    return false;
  }
}

export function recordFunnelMilestone(uid, event, meta = null) {
  if (!uid || !event) return Promise.resolve(false);
  return writeMilestoneOnce(uid, `${uid}__${event}`, event, meta);
}

export function recordDailyActive(uid, nowMs = Date.now()) {
  if (!uid) return Promise.resolve(false);
  const day = bakuDateKey(nowMs);
  return writeMilestoneOnce(uid, `${uid}__active__${day}`, 'active', { day });
}
