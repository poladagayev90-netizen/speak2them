// Wave 1 kill switches (config/flags) with 60s in-memory cache + server-side
// write-once funnel milestones (funnelEvents/{uid}__{event}).

const DEFAULT_FLAGS = Object.freeze({
  speechGateEnabled: true,
  autoMatchP1Enabled: true,
  geminiEnabled: true,
  entryGatewayEnabled: true,
  wave5GamificationEnabled: true,
});

const FLAGS_TTL_MS = 60 * 1000;

let cache = { value: null, expiresAt: 0 };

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

async function getFeatureFlags(db, nowMs = Date.now()) {
  if (cache.value && nowMs < cache.expiresAt) return cache.value;
  if (!db) return DEFAULT_FLAGS;
  try {
    const snap = await db.collection('config').doc('flags').get();
    const value = snap && snap.exists ? normalizeFlags(snap.data()) : DEFAULT_FLAGS;
    cache = { value, expiresAt: nowMs + FLAGS_TTL_MS };
    return value;
  } catch (e) {
    return cache.value || DEFAULT_FLAGS;
  }
}

function resetFeatureFlagsCache() {
  cache = { value: null, expiresAt: 0 };
}

// Write-once milestone via doc.create(): if the deterministic doc already
// exists (Firestore ALREADY_EXISTS code 6), it is silently ignored with zero
// overwrite and zero spam.
async function recordFunnelMilestone(db, uid, event, meta = null, serverTimestampFn = null) {
  if (!db || !uid || !event) return false;
  const docId = `${uid}__${event}`;
  const at = typeof serverTimestampFn === 'function' ? serverTimestampFn() : new Date();
  const payload = {
    uid,
    event,
    at,
    ...(meta && typeof meta === 'object' ? { meta } : {}),
  };
  try {
    await db.collection('funnelEvents').doc(docId).create(payload);
    return true;
  } catch (e) {
    // 6 = gRPC ALREADY_EXISTS
    if (e && (e.code === 6 || /ALREADY_EXISTS/i.test(String(e.message || '')))) {
      return false;
    }
    return false;
  }
}

module.exports = {
  DEFAULT_FLAGS,
  FLAGS_TTL_MS,
  normalizeFlags,
  getFeatureFlags,
  resetFeatureFlagsCache,
  recordFunnelMilestone,
};
