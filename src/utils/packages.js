import { ADMIN_UIDS } from '../constants';

// Practice packages — the display half of functions/packages.js (keep the
// two in step). The server derives the balance from bookings and writes a
// short summary to planStatus/{uid}.access; this file only reads that, and
// falls back to the user doc when no summary has been written yet.


export const DEFAULT_PACKAGES = [
  { size: 1, price: 4, productId: 'practice_1' },
  { size: 4, price: 13, productId: 'practice_4' },
  { size: 8, price: 20, productId: 'practice_8' },
  { size: 12, price: null, locked: true, productId: 'practice_12' },
];

const msOf = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return 0;
};

export function billingConfig(raw = {}) {
  const r = raw || {};
  const packages = Array.isArray(r.packages) && r.packages.length
    ? r.packages.filter((p) => Number(p.size) > 0).map((p) => ({
      size: Number(p.size),
      price: p.locked === true ? null : (Number(p.price) || 0),
      ...(p.locked === true ? { locked: true } : {}),
      productId: p.productId || `practice_${p.size}`,
    }))
    : DEFAULT_PACKAGES;
  return {
    enforce: r.enforce === true,
    enabledAtMs: msOf(r.enabledAt) || null,
    trialPractices: r.trialPractices != null && Number.isFinite(Number(r.trialPractices))
      ? Math.max(0, Number(r.trialPractices))
      : 0,
    carryMax: r.carryMax != null && Number.isFinite(Number(r.carryMax)) ? Math.max(0, Number(r.carryMax)) : 4,
    currency: r.currency || 'AZN',
    packages,
  };
}

// The same exemptions as the server's isUnlimited.
export function isUnlimited(user, nowMs = Date.now()) {
  const u = user || {};
  if (ADMIN_UIDS.includes(u.uid || u.id)) return true;
  if (u.isPremium === true) return true;
  if (['pending', 'accepted', 'active'].includes(u.cohortStatus)) return true;
  if (msOf(u.freeAccessUntil) > nowMs) return true;
  if (u.subscriptionPlan && u.subscriptionPlan !== 'trial' && u.subscriptionPlan !== 'free') return true;
  return false;
}

// Where the learner stands, for the screen.
export function packageView({ user, summary, config, nowMs = Date.now() }) {
  const cfg = config || billingConfig();
  if (isUnlimited(user, nowMs)) return { kind: 'unlimited' };
  const s = summary || null;
  if (s && s.kind === 'package' && s.periodEndMs > nowMs) {
    return { ...s, kind: 'package' };
  }
  // Free practices: the server's summary is the truth (it counts bookings);
  // before one exists the learner has all of them.
  if (s && s.kind === 'none') return { kind: 'none', remaining: 0, freeTotal: cfg.trialPractices };
  if (s && s.kind === 'package') return { kind: 'none', remaining: 0, freeTotal: cfg.trialPractices }; // expired
  if (cfg.trialPractices <= 0 && !(s && s.kind === 'trial' && (s.remaining > 0 || s.reserved > 0))) {
    return { kind: 'none', remaining: 0, freeTotal: 0 };
  }
  const fresh = s && s.kind === 'trial';
  return {
    kind: 'trial', freeTotal: cfg.trialPractices,
    used: fresh ? s.used || 0 : 0,
    reserved: fresh ? s.reserved || 0 : 0,
    returned: fresh ? s.returned || 0 : 0,
    remaining: fresh ? s.remaining : cfg.trialPractices,
  };
}

// Profile shows "Your plan" whenever the learner holds a package or needs one
// to book real human practice (always visible when trialPractices === 0).
export function showPlanEntry(view, config, isAdmin = false) {
  if (isAdmin) return true;
  if (!view) return false;
  if (view.kind === 'package') return true;
  if (view.kind === 'none') return true;
  return !!(config && config.enforce && view.kind === 'none');
}

// Only when the limits are real and nothing is left: one quiet line.
export function outOfPractices(view, config) {
  return !!(config && config.enforce && view && (view.kind === 'none' || (view.kind === 'package' && view.remaining <= 0)));
}

export const perPractice = (p) => (p && p.size && p.price != null && !p.locked ? p.price / p.size : null);

export const formatPrice = (n) => (n == null || !Number.isFinite(n) ? '' : (Math.round(n * 100) / 100).toFixed(Number.isInteger(n) ? 0 : 2));

// Roughly how many a week a month's package gives.
export const perWeekOf = (size) => Math.max(1, Math.round(size / 4));

// The unlocked package that fits the week the learner chose in onboarding.
export function fitsWeek(packages, weeklyTarget) {
  const want = Math.max(1, Number(weeklyTarget) || 0) * 4;
  const list = [...(packages || [])].filter((p) => !p.locked).sort((a, b) => a.size - b.size);
  if (!list.length) return null;
  return (list.find((p) => p.size >= want) || list[list.length - 1]).size;
}

export function packageMessage({ name, size, price, currency = 'AZN' }) {
  const who = name ? `Mən ${name}. ` : '';
  if (Number(size) === 1) {
    return `Salam! ${who}SpeakLab-da ilk real praktika (${formatPrice(price)} ${currency}) sifariş etmək və vaxt təyin etmək istəyirəm.`;
  }
  return `Salam! ${who}SpeakLab-da aylıq ${size} praktika paketi (${formatPrice(price)} ${currency}) almaq və vaxt təyin etmək istəyirəm.`;
}
