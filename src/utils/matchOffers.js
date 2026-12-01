import { collection, doc, query, where, orderBy, limit, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { authedFetch } from '../api';
import { FUNCTIONS_BASE } from '../constants';
import { practiceText } from '../data/practiceCopy';

// Admin pair proposals — client side.
//
// An offer is NOT a booking. It becomes one only when both people confirm
// (respondMatchOffer books it through the same path as any other pair, so it
// then shows up as the ordinary upcomingCall card). Until then each learner
// sees a proposal card; who declined and why is admin-only
// (matchOfferNotes), so nobody is ever told "they said no to you".

export const DECLINE_REASONS = [
  { value: 'not-free', label: 'I am not free then' },
  { value: 'other-partner', label: 'I would prefer another partner' },
  { value: 'other', label: 'Something else' },
];

const ERROR_TEXT = {
  'offer-closed': 'This proposal has already closed.',
  'offer-failed': 'One of you was booked for another call in the meantime, so this time could not be booked. The team will suggest a new one.',
  'offer-not-found': 'This proposal no longer exists.',
  'no-practices-left': 'You have no planned practices left. Profile → Your plan shows the packages.',
  'not-your-offer': 'This proposal is not addressed to you.',
  'slot-past': 'That time has already started.',
  'slot-too-far': 'Proposals can be made up to nine days ahead.',
  // Weekly plan (admin).
  'plan-already-sent': 'The plan for this week has already been sent.',
  'no-plan': 'There is no plan for this week yet. Build it first.',
  'no-pair': 'That pair is no longer in the plan.',
  'not-an-alternative': 'That time does not fit both of them.',
  'day-taken': 'One of them already has a practice that day in this plan.',
  'user-not-found': 'One of these learners no longer has an account.',
  // Admin-only reasons (the admin sees them; learners never do).
  'pair-blocked': 'One of them has blocked the other.',
  'pair-avoided': 'One of them asked not to be paired with the other again.',
  'pair-age': 'A learner under 18 cannot be paired with an adult.',
  // {who} = the person the refusal is about (adminProposeMatch sends `who`).
  'pair-test': '{who} is a test account. A test account is paired only with another test account or the team. Admin → Students → remove «Test» first.',
  'pair-held': 'This pair is not allowed by the pairing rules.',
  'pair-not-allowed': 'This pair is not allowed by the pairing rules.',
  'user-a-busy': '{who} already has a practice within two hours of this time.',
  'user-b-busy': '{who} already has a practice within two hours of this time.',
  'user-a-has-offer': '{who} already has an open proposal within two hours of this time.',
  'user-b-has-offer': '{who} already has an open proposal within two hours of this time.',
  unauthorized: 'Your session has expired. Please sign in again.',
};

// The error text with the person's name filled in («Tural is a test
// account»). Without a name, «One of them».
export function errorTextFor(code, who) {
  const text = ERROR_TEXT[code];
  if (!text) return null;
  return text.replace('{who}', who ? String(who).trim().split(/\s+/)[0] : 'One of them');
}

async function call(path, body) {
  try {
    const res = await authedFetch(`${FUNCTIONS_BASE}/${path}`, { method: 'POST', body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data.error,
        errorText: res.status === 429
          ? 'Too many attempts. Please try again later.'
          : (errorTextFor(data.error, data.who) || 'Something went wrong. Please try again.'),
      };
    }
    return { ok: true, data };
  } catch (e) {
    console.error(`[${path}]`, e);
    return { ok: false, errorText: 'Network error. Check your connection and try again.' };
  }
}

// ── learner ──────────────────────────────────────────────────────
export function subscribeToMyOffers(uid, cb) {
  if (!uid) return () => {};
  const q = query(
    collection(db, 'matchOffers'),
    where('participants', 'array-contains', uid),
    where('status', '==', 'pending'),
    // A weekly plan can put up to four proposals in front of one learner.
    limit(10),
  );
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => { console.warn('[matchOffers] subscribe failed', err.code); cb([]); },
  );
}

export function respondToOffer(offerId, accept, reason) {
  return call('respondMatchOffer', { offerId, accept, reason });
}

// ── admin ────────────────────────────────────────────────────────
export function proposeMatch({ userA, userB, slotId, note }) {
  return call('adminProposeMatch', { userA, userB, slotId, note });
}

export function cancelOffer(offerId) {
  return call('adminCancelOffer', { offerId });
}

export function subscribeToRecentOffers(cb) {
  const q = query(collection(db, 'matchOffers'), orderBy('createdAt', 'desc'), limit(40));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => { console.warn('[matchOffers] admin subscribe failed', err.code); cb([]); },
  );
}

export function subscribeToOfferNotes(cb) {
  return onSnapshot(
    collection(db, 'matchOfferNotes'),
    (snap) => cb(Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]))),
    () => cb({}),
  );
}

// ── admin: weekly plan ───────────────────────────────────────────
// action: build | send | hold | resume | remove | restore | move
export function weekPlanAction(action, weekKey, extra = {}) {
  return call('adminWeekPlan', { action, weekKey, ...extra });
}

export function subscribeToWeekPlan(weekKey, cb) {
  return onSnapshot(
    doc(db, 'weeklyPlans', weekKey),
    (snap) => cb(snap.exists() ? snap.data() : null),
    (err) => { console.warn('[weekPlan] subscribe failed', err.code); cb(null); },
  );
}

// The offers a plan (and its refills) produced, to show how each one went.
export function subscribeToPlanOffers(weekKey, cb) {
  return onSnapshot(
    query(collection(db, 'matchOffers'), where('planWeek', '==', weekKey)),
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    () => cb([]),
  );
}

export function subscribeToPlannerConfig(cb) {
  return onSnapshot(doc(db, 'appConfig', 'planner'), (snap) => cb(snap.exists() ? snap.data() : {}), () => cb({}));
}

// appConfig is admin-writable (firestore.rules), so the switches are plain writes.
export function setPlannerConfig(patch) {
  return setDoc(doc(db, 'appConfig', 'planner'), patch, { merge: true });
}

// "Today 21:00–23:00" / "Tomorrow …" / "Wed 21:00–23:00" in the VIEWER's own
// clock. Blocks are defined in Baku time, but a learner in Istanbul must read
// the hour on their own phone.
export function localBlockLabel(startMs, langOrDur = 'en', durationMs = 2 * 60 * 60 * 1000) {
  const lang = typeof langOrDur === 'string' ? langOrDur : 'en';
  const dur = typeof langOrDur === 'number' ? langOrDur : durationMs;
  const start = new Date(startMs);
  const end = new Date(startMs + dur);
  const t = { hour: '2-digit', minute: '2-digit', hour12: false };
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86400000);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const day = same(start, today) ? practiceText(lang, 'today')
    : same(start, tomorrow) ? practiceText(lang, 'tomorrow')
      : practiceText(lang, `wdayLong.${start.getDay()}`);
  return { day, time: `${start.toLocaleTimeString([], t)}–${end.toLocaleTimeString([], t)}` };
}

export const offerErrorText = (code, fallback) => ERROR_TEXT[code] || fallback;
