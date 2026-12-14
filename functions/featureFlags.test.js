const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_FLAGS,
  FLAGS_TTL_MS,
  getFeatureFlags,
  resetFeatureFlagsCache,
  recordFunnelMilestone,
} = require('./featureFlags');

function fakeDb(flagDoc) {
  let reads = 0;
  const created = new Map();
  const db = {
    _reads: () => reads,
    _created: created,
    collection(name) {
      return {
        doc(id) {
          return {
            async get() {
              reads += 1;
              if (name === 'config' && id === 'flags' && flagDoc !== null) {
                return { exists: true, data: () => flagDoc };
              }
              return { exists: false, data: () => undefined };
            },
            async create(payload) {
              const key = `${name}/${id}`;
              if (created.has(key)) {
                const err = new Error('ALREADY_EXISTS');
                err.code = 6;
                throw err;
              }
              created.set(key, payload);
            },
          };
        },
      };
    },
  };
  return db;
}

test('getFeatureFlags defaults all flags ON when config/flags is missing', async () => {
  resetFeatureFlagsCache();
  const db = fakeDb(null);
  const f = await getFeatureFlags(db, 1000);
  assert.deepEqual(f, DEFAULT_FLAGS);
  assert.equal(db._reads(), 1);
});

test('getFeatureFlags caches for 60s and picks up flips after TTL', async () => {
  resetFeatureFlagsCache();
  let state = { speechGateEnabled: true, autoMatchP1Enabled: false, geminiEnabled: true };
  let reads = 0;
  const db = {
    collection: () => ({
      doc: () => ({
        async get() {
          reads += 1;
          return { exists: true, data: () => ({ ...state }) };
        },
      }),
    }),
  };

  const first = await getFeatureFlags(db, 1000);
  assert.equal(first.autoMatchP1Enabled, false);
  assert.equal(first.speechGateEnabled, true);
  assert.equal(reads, 1);

  // Flip flag within 60s -> still cached
  state = { speechGateEnabled: false, autoMatchP1Enabled: true, geminiEnabled: false };
  const within = await getFeatureFlags(db, 1000 + FLAGS_TTL_MS - 1);
  assert.equal(within.autoMatchP1Enabled, false);
  assert.equal(reads, 1);

  // After 60s -> refreshes without redeploy
  const after = await getFeatureFlags(db, 1000 + FLAGS_TTL_MS + 1);
  assert.equal(after.speechGateEnabled, false);
  assert.equal(after.autoMatchP1Enabled, true);
  assert.equal(after.geminiEnabled, false);
  assert.equal(reads, 2);
});

test('recordFunnelMilestone writes once per deterministic {uid}__{event} id', async () => {
  const db = fakeDb(null);
  const first = await recordFunnelMilestone(db, 'u1', 'match_p1_hit', { candidateUid: 'u2' });
  const second = await recordFunnelMilestone(db, 'u1', 'match_p1_hit', { candidateUid: 'u3' });
  assert.equal(first, true);
  assert.equal(second, false);
  assert.equal(db._created.size, 1);
  assert.equal(db._created.get('funnelEvents/u1__match_p1_hit').meta.candidateUid, 'u2');
});
