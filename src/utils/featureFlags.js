// Session-scoped feature flags / Wave 1 kill switches (config/flags).
// Read at most ONCE per browser session; missing doc or offline falls back to
// safe defaults so a flag read never blocks the app.
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';

export const DEFAULT_FEATURE_FLAGS = Object.freeze({
  speechGateEnabled: true,
  autoMatchP1Enabled: true,
  geminiEnabled: true,
  entryGatewayEnabled: true,
  wave5GamificationEnabled: true,
});

let cachedFlags = null;
let inFlight = null;

function normalizeFlags(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return Object.freeze({
    speechGateEnabled: src.speechGateEnabled !== false,
    autoMatchP1Enabled: src.autoMatchP1Enabled !== false,
    geminiEnabled: src.geminiEnabled !== false,
    entryGatewayEnabled: src.entryGatewayEnabled !== false,
    wave5GamificationEnabled: src.wave5GamificationEnabled !== false,
  });
}

export function getCachedFeatureFlags() {
  return cachedFlags || DEFAULT_FEATURE_FLAGS;
}

export async function getFeatureFlags() {
  if (cachedFlags) return cachedFlags;
  if (inFlight) return inFlight;
  inFlight = getDoc(doc(db, 'config', 'flags'))
    .then((snap) => {
      cachedFlags = snap.exists() ? normalizeFlags(snap.data()) : DEFAULT_FEATURE_FLAGS;
      return cachedFlags;
    })
    .catch(() => {
      cachedFlags = DEFAULT_FEATURE_FLAGS;
      return cachedFlags;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
