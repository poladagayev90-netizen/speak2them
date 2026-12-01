const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./newcomerHold');
const wp = require('./weeklyPlanner');

const ADMIN = 'admin';
const base = { adminUid: ADMIN, hostUids: ['host'] };

test('«teacher first» is gone: a stale hold never blocks pairing (2026-12-01)', () => {
  assert.equal(H.peerGuard({ ...base, uidA: 'n', uidB: 'peer', holdA: true }).held, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'peer', uidB: 'n', holdB: true }).held, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'n1', uidB: 'n2', holdA: true, holdB: true }).held, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'n', uidB: 'peer' }).held, false);
});

test('a test account meets only test accounts or the team', () => {
  const t = { testAccount: true };
  assert.equal(H.peerGuard({ ...base, uidA: 'x', uidB: 'real', a: t }).testClash, true);
  assert.equal(H.peerGuard({ ...base, uidA: 'real', uidB: 'x', b: t }).testClash, true);
  assert.equal(H.peerGuard({ ...base, uidA: 'x', uidB: 'y', a: t, b: t }).testClash, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'x', uidB: ADMIN, a: t }).testClash, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'x', uidB: 'host', a: t }).testClash, false);
  assert.equal(H.peerGuard({ ...base, uidA: 'x', uidB: 'y' }).testClash, false);
});

test('isTeam: the admin, a host, or the learner\'s own teacher', () => {
  assert.equal(H.isTeam('host', base), true);
  assert.equal(H.isTeam(ADMIN, base), true);
  assert.equal(H.isTeam('t', { ...base, teacherId: 't' }), true);
  assert.equal(H.isTeam('peer', base), false);
});

test('planner: a hold no longer matters; test learners still meet only test accounts or a host', () => {
  const L = (uid, extra = {}) => ({ uid, ...extra });
  const none = new Set();
  assert.equal(wp.pairAllowed(L('n', { hold: true }), L('p'), none), true);
  assert.equal(wp.pairAllowed(L('t', { test: true }), L('p'), none), false);
  assert.equal(wp.pairAllowed(L('t', { test: true }), L('t2', { test: true }), none), true);
  assert.equal(wp.pairAllowed(L('t', { test: true }), L('h', { host: true }), none), true);
});
