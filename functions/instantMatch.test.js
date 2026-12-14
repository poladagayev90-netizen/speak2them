const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MATCH_LOCK_TTL_MS, PRESENT_WINDOW_MS, MAX_P1_CANDIDATES,
  cefrCompatible, isLockActive, evaluateLockClaim, founderOnlyHosts,
  sanitizeClientRequestId, immediateBakuSlotId, filterPresentCandidates,
  parseHostConfigs, hostPresentation, hostSlotAvailable, planInstantMatch,
} = require('./instantMatch');

const ADMIN = 'admin_polad';
// Sun 2026-11-22 10:00 UTC = 14:00 Baku
const NOW = Date.parse('2026-11-22T10:00:00Z');

test('parseHostConfigs handles strings and rich host objects with bounds', () => {
  const hosts = parseHostConfigs([
    { uid: ADMIN, hours: { 1: [19, 20], 3: [10] }, maxPerDay: 3, minLeadHours: 2 },
    'partner_1',
    { uid: ADMIN, hours: { 2: [10] } }, // duplicate dropped
  ], ADMIN);
  assert.equal(hosts.length, 2);
  assert.equal(hosts[0].isFounder, true);
  assert.equal(hosts[0].maxPerDay, 3);
  assert.equal(hosts[1].uid, 'partner_1');
  assert.equal(hosts[1].isFounder, false);
  assert.equal(hosts[1].maxPerDay, 2);
});

test('hostPresentation labels Polad and team members honestly as SpeakLab team', () => {
  const f = hostPresentation({ uid: ADMIN, name: 'Steel', adminUid: ADMIN });
  assert.equal(f.hostLabel, 'Polad · SpeakLab team');
  assert.equal(f.hostBadge, 'SpeakLab team');
  const p = hostPresentation({ uid: 'u2', name: 'Sabina Mammadova', adminUid: ADMIN });
  assert.equal(p.hostLabel, 'Sabina · SpeakLab team');
  assert.equal(p.hostBadge, 'SpeakLab team');
});

test('Tier 1 books earliest Free overlap within 72h and respects host maxPerDay + 2h gap', () => {
  const hosts = [{ uid: ADMIN, name: 'Polad', hours: { 1: [19, 20, 21], 2: [19] }, maxPerDay: 2, minLeadHours: 2, isFounder: true }];
  const learner = {
    uid: 'new1', minor: false, timeZone: 'Asia/Baku',
    availability: [{ day: 1, startMin: 19 * 60, endMin: 22 * 60 }, { day: 2, startMin: 19 * 60, endMin: 20 * 60 }],
  };
  // Mon 19:00 is already taken by host; 20:00 overlaps 19:00 (within 2h); 21:00 is open!
  const hostBookings = new Map([[ADMIN, [{ date: '2026-11-23', startMs: Date.parse('2026-11-23T19:00:00+04:00') }]]]);
  const res = planInstantMatch({ learner, hosts, hostBookings, nowMs: NOW, adminUid: ADMIN });
  assert.equal(res.tier, 1);
  assert.equal(res.candidates[0].slotId, '2026-11-23-21');
  assert.equal(res.candidates[0].hostLabel, 'Polad · SpeakLab team');
  assert.ok(res.alternatives.length >= 1);
  assert.equal(hostSlotAvailable(hosts[0], '2026-11-23-20', hostBookings.get(ADMIN)), false);
});

test('Tier 2 falls back to Maybe hours when Free has no overlap', () => {
  const hosts = [{ uid: ADMIN, name: 'Polad', hours: { 3: [18] }, maxPerDay: 2, minLeadHours: 2, isFounder: true }];
  const learner = {
    uid: 'new2', minor: false, timeZone: 'Asia/Baku',
    availability: [{ day: 1, startMin: 9 * 60, endMin: 10 * 60 }],
    maybeAvailability: [{ day: 3, startMin: 18 * 60, endMin: 19 * 60 }],
  };
  const res = planInstantMatch({ learner, hosts, nowMs: NOW, adminUid: ADMIN });
  assert.equal(res.tier, 2);
  assert.equal(res.candidates[0].slotId, '2026-11-25-18');
});

test('Tier 3 returns up to 3 nearest open host slots when zero overlap exists (never empty)', () => {
  const hosts = [{ uid: ADMIN, name: 'Polad', hours: { 1: [10], 2: [10], 3: [10], 4: [10] }, maxPerDay: 2, minLeadHours: 2, isFounder: true }];
  const learner = {
    uid: 'new3', minor: false, timeZone: 'Asia/Baku',
    availability: [{ day: 6, startMin: 23 * 60, endMin: 24 * 60 }],
  };
  const res = planInstantMatch({ learner, hosts, nowMs: NOW, adminUid: ADMIN });
  assert.equal(res.tier, 3);
  assert.equal(res.candidates.length, 0);
  assert.equal(res.alternatives.length, 3);
  assert.equal(res.alternatives[0].slotId, '2026-11-23-10');
});

test('under18 learner only matches official admin/team host, never external adult Verified Partner', () => {
  const hosts = [
    { uid: 'vp_adult', name: 'Sabina', hours: { 1: [18] }, maxPerDay: 2, minLeadHours: 2, isFounder: false, minor: false },
    { uid: ADMIN, name: 'Polad', hours: { 1: [19] }, maxPerDay: 2, minLeadHours: 2, isFounder: true, minor: false },
  ];
  const learner = {
    uid: 'teen1', minor: true, timeZone: 'Asia/Baku',
    availability: [{ day: 1, startMin: 18 * 60, endMin: 20 * 60 }],
  };
  const res = planInstantMatch({ learner, hosts, nowMs: NOW, adminUid: ADMIN });
  assert.equal(res.tier, 1);
  assert.equal(res.candidates.every((c) => c.hostUid === ADMIN), true);
});

test('a women-only host is offered only to a learner who answered «female»', () => {
  const hosts = [
    { uid: ADMIN, name: 'Polad', hours: { 1: [20] }, maxPerDay: 2, minLeadHours: 2, isFounder: true },
    { uid: 'aytac', name: 'Aytac', hours: { 1: [19] }, maxPerDay: 2, minLeadHours: 2, audience: 'female' },
  ];
  const learner = (gender) => ({
    uid: `n_${gender}`, minor: false, gender, timeZone: 'Asia/Baku',
    availability: [{ day: 1, startMin: 19 * 60, endMin: 21 * 60 }],
  });
  const woman = planInstantMatch({ learner: learner('female'), hosts, nowMs: NOW, adminUid: ADMIN });
  assert.equal(woman.candidates[0].hostUid, 'aytac');
  for (const g of ['male', 'na', null]) {
    const r = planInstantMatch({ learner: learner(g), hosts, nowMs: NOW, adminUid: ADMIN });
    assert.ok(r.candidates.length > 0);
    assert.equal(r.candidates.every((c) => c.hostUid === ADMIN), true, String(g));
    assert.equal(r.alternatives.every((c) => c.hostUid === ADMIN), true, String(g));
  }
});

test('Wave 1 (#4): founderOnlyHosts removes Aytac / non-founder hosts and keeps Polad only', () => {
  const hosts = parseHostConfigs([
    { uid: ADMIN, isFounder: true, hours: { 1: [20] } },
    { uid: 'aytac_uid', audience: 'female', hours: { 1: [19] } },
  ], ADMIN);
  const only = founderOnlyHosts(hosts, ADMIN);
  assert.equal(only.length, 1);
  assert.equal(only[0].uid, ADMIN);
});

test('Wave 1 (#4): filterPresentCandidates enforces 2m presence, CEFR +-1, minor isolation, reliability, locks, and max 2 cap', () => {
  const learner = { uid: 'new1', level: 'B1 – Intermediate', minor: false };
  const fresh = NOW - 30 * 1000;
  const candidates = [
    { uid: 'ok_same', level: 'B1 – Intermediate', minor: false, online: true, lastSeenMs: fresh - 5000, onboardingVersion: 3 },
    { uid: 'ok_adj1', level: 'B2 – Upper-Intermediate', minor: false, online: true, lastSeenMs: fresh, onboardingVersion: 3 },
    { uid: 'ok_adj2', level: 'A2 – Elementary', minor: false, online: true, lastSeenMs: fresh - 1000, onboardingVersion: 3 },
    { uid: 'too_far_cefr', level: 'C2 – Proficient', minor: false, online: true, lastSeenMs: fresh, onboardingVersion: 3 },
    { uid: 'stale_seen', level: 'B1', minor: false, online: true, lastSeenMs: NOW - PRESENT_WINDOW_MS - 1000, onboardingVersion: 3 },
    { uid: 'minor_user', level: 'B1', minor: true, online: true, lastSeenMs: fresh, onboardingVersion: 3 },
    { uid: 'limited_rel', level: 'B1', minor: false, online: true, lastSeenMs: fresh, onboardingVersion: 3, reliabilityLevel: 'limited' },
    { uid: 'locked_active', level: 'B1', minor: false, online: true, lastSeenMs: fresh, onboardingVersion: 3, matchLock: { by: 'other', offerId: 'o1', expiresAt: NOW + 10000 } },
    { uid: 'locked_expired', level: 'B1', minor: false, online: true, lastSeenMs: fresh - 2000, onboardingVersion: 3, matchLock: { by: 'other', offerId: 'o0', expiresAt: NOW - 1 } },
    { uid: 'busy_in_call', level: 'B1', minor: false, online: true, status: 'busy', lastSeenMs: fresh, onboardingVersion: 3 },
    { uid: 'teacher_acc', level: 'B1', minor: false, online: true, role: 'teacher', lastSeenMs: fresh, onboardingVersion: 3 },
  ];

  const picked = filterPresentCandidates({ learner, candidates, nowMs: NOW });
  assert.equal(picked.length, MAX_P1_CANDIDATES);
  // Same CEFR (B1) wins over +-1, and expired lock is treated as released!
  assert.deepEqual(picked.map((p) => p.uid), ['locked_expired', 'ok_same']);
  assert.equal(cefrCompatible('B1', 'A2'), true);
  assert.equal(cefrCompatible('B1', 'C1'), false);
});

test('Wave 1 (#4): atomic transaction double-claim rejects second concurrent caller and releases expired lock', async () => {
  // Minimal transactional in-memory store with optimistic concurrency check.
  const store = {
    cand1: { version: 1, matchLock: null },
  };
  let commitQueue = Promise.resolve();
  const tryAtomicClaim = (learnerUid, offerId, nowMs) => new Promise((resolve) => {
    commitQueue = commitQueue.then(() => {
      const doc = store.cand1;
      const decision = evaluateLockClaim({ currentLock: doc.matchLock, learnerUid, offerId, nowMs });
      if (!decision.ok) return resolve({ claimed: false, reason: decision.reason });
      doc.matchLock = decision.lock;
      doc.version += 1;
      return resolve({ claimed: true, lock: decision.lock });
    });
  });

  // Two simultaneous requests race for cand1: exactly one wins, second is rejected.
  const [r1, r2] = await Promise.all([
    tryAtomicClaim('learnerA', 'offerA', NOW),
    tryAtomicClaim('learnerB', 'offerB', NOW),
  ]);
  assert.equal([r1.claimed, r2.claimed].filter(Boolean).length, 1);
  assert.equal([r1.reason, r2.reason].includes('locked'), true);
  assert.equal(isLockActive(store.cand1.matchLock, NOW, 'learnerB'), true);

  // After 45s TTL expires, lock releases automatically and learnerB can claim.
  const afterExpiry = NOW + MATCH_LOCK_TTL_MS + 1;
  assert.equal(isLockActive(store.cand1.matchLock, afterExpiry, 'learnerB'), false);
  const r3 = await tryAtomicClaim('learnerB', 'offerB2', afterExpiry);
  assert.equal(r3.claimed, true);
  assert.equal(r3.lock.by, 'learnerB');
});

test('Wave 1 (#4): immediateBakuSlotId & sanitizeClientRequestId', () => {
  // NOW = 2026-11-22 10:00 UTC = 14:00 Baku
  assert.equal(immediateBakuSlotId(NOW), '2026-11-22-14');
  // 03:00 Baku (23:00 UTC prev day) -> outside 07..23 blocks -> null
  assert.equal(immediateBakuSlotId(Date.parse('2026-11-21T23:00:00Z')), null);
  // 06:45 Baku (02:45 UTC) -> upcoming 07:00 block
  assert.equal(immediateBakuSlotId(Date.parse('2026-11-22T02:45:00Z')), '2026-11-22-07');
  assert.equal(sanitizeClientRequestId('req_1234-abcd'), 'req_1234-abcd');
  assert.equal(sanitizeClientRequestId('bad/id'), null);
  assert.equal(sanitizeClientRequestId('ab'), null);
});
