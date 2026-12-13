// READ-ONLY: pulls anonymous 2026 aggregate counters from production Firestore
// for the SpeakLab 2026 Annual Report. Never writes anything; never prints
// names, emails, phones, uids, or transcripts.
//
// Usage: node scripts/pull_2026_annual_stats.cjs
const path = require('path');
const fs = require('fs');
const { firestoreRest } = require('./firestore-rest.cjs');

const PROJECT = 'speak2them-64f2b';

function msOf(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

function monthKey(ms) {
  if (!ms || ms < Date.UTC(2025, 0, 1)) return null;
  // Baku time UTC+4
  const d = new Date(ms + 4 * 3600000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function inc(obj, key, delta = 1) {
  if (!key) return;
  obj[key] = (obj[key] || 0) + delta;
}

async function openDb() {
  const configPath = path.join(process.env.USERPROFILE, '.config/configstore/firebase-tools.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const cli = require(path.join(process.env.APPDATA, 'npm/node_modules/firebase-tools/lib/auth.js'));
  const token = await cli.getAccessToken(config.tokens.refresh_token, ['https://www.googleapis.com/auth/cloud-platform']);
  return firestoreRest(token.access_token, PROJECT);
}

async function main() {
  const db = await openDb();
  const [
    usersSnap,
    onboardingSnap,
    bookingsSnap,
    callLogSnap,
    attendanceSnap,
    offersSnap,
    analysisSnap,
    academySnap,
    teachersSnap,
    warmupSnap,
  ] = await Promise.all([
    db.collection('users').get(),
    db.collection('onboarding').get(),
    db.collection('bookings').get(),
    db.collection('callLog').get(),
    db.collection('attendance').get(),
    db.collection('matchOffers').get(),
    db.collection('callAnalysis').get(),
    db.collection('academyProgress').get(),
    db.collection('teachers').get(),
    db.collection('warmupCalls').get(),
  ]);

  const users = usersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const testUids = new Set(users.filter((u) => u.testAccount === true).map((u) => u.id));
  const realUsers = users.filter((u) => !u.testAccount);

  const roles = {};
  const levels = {};
  const signupsByMonth = {};
  let usersWithAtLeastOneCall = 0;
  let usersWithTeacherLink = 0;
  let totalUserMinutes = 0;
  let totalAiPracticeSessions = 0;
  let activeLast30d = 0;
  const now = Date.now();
  const thirtyDaysAgo = now - 30 * 86400000;

  for (const u of realUsers) {
    inc(roles, u.role || 'unset');
    if (u.level) inc(levels, u.level);
    inc(signupsByMonth, monthKey(msOf(u.createdAt)));
    if ((Number(u.callCount) || 0) > 0) usersWithAtLeastOneCall += 1;
    if (u.teacherId) usersWithTeacherLink += 1;
    totalUserMinutes += Number(u.totalMinutes) || 0;
    totalAiPracticeSessions += Number(u.aiPracticeSessions) || 0;
    if (msOf(u.lastSeen) >= thirtyDaysAgo) activeLast30d += 1;
  }

  const countries = {};
  const ageBands = {};
  const genders = {};
  const onboardedByMonth = {};
  let onboardedTotal = 0;
  let onboardedLast30d = 0;
  let signupsLast30d = 0;

  for (const u of realUsers) {
    if (u.role !== 'teacher' && msOf(u.createdAt) >= thirtyDaysAgo) signupsLast30d += 1;
  }

  const onboardedUids = new Set();
  for (const d of onboardingSnap.docs) {
    if (testUids.has(d.id)) continue;
    const o = d.data() || {};
    if (o.submittedAt || o.updatedAt) {
      onboardedTotal += 1;
      onboardedUids.add(d.id);
      const t = msOf(o.submittedAt) || msOf(o.updatedAt);
      inc(onboardedByMonth, monthKey(t));
      if (t >= thirtyDaysAgo) onboardedLast30d += 1;
    }
    if (o.country) inc(countries, o.country);
    if (o.ageBand) inc(ageBands, o.ageBand);
    if (o.gender) inc(genders, o.gender);
  }

  const callsByMonth = {};
  let callsTotal = 0;
  let callsHeld2Min = 0;
  let callsHeld5Min = 0;
  let totalCallSeconds = 0;
  let callsLast30dHeld2Min = 0;
  const uniqueCallParticipants = new Set();

  for (const d of callLogSnap.docs) {
    const c = d.data() || {};
    const parts = Array.isArray(c.participants) ? c.participants : [c.callerId, c.calleeId].filter(Boolean);
    if (parts.some((p) => testUids.has(p))) continue;
    callsTotal += 1;
    const dur = Number(c.seconds ?? c.durationSec ?? c.durationSeconds ?? c.duration) || 0;
    const t = msOf(c.startedAt) || msOf(c.endedAt) || msOf(c.createdAt);
    totalCallSeconds += Math.max(0, dur);
    if (dur >= 120) {
      callsHeld2Min += 1;
      inc(callsByMonth, monthKey(t));
      if (t >= thirtyDaysAgo) callsLast30dHeld2Min += 1;
      parts.forEach((p) => uniqueCallParticipants.add(p));
    }
    if (dur >= 300) callsHeld5Min += 1;
  }

  const bookingStatuses = {};
  const bookingSources = {};
  let bookingsLast30d = 0;
  for (const d of bookingsSnap.docs) {
    const b = d.data() || {};
    if ((b.participants || []).some((p) => testUids.has(p))) continue;
    inc(bookingStatuses, b.status || 'unknown');
    inc(bookingSources, b.source || 'unspecified');
    if (msOf(b.startMs) >= thirtyDaysAgo || msOf(b.createdAt) >= thirtyDaysAgo) bookingsLast30d += 1;
  }

  const attendanceOutcomes = {};
  const attendanceLast30d = {};
  for (const d of attendanceSnap.docs) {
    const a = d.data() || {};
    if (testUids.has(a.uid)) continue;
    inc(attendanceOutcomes, a.outcome || 'unknown');
    const t = msOf(a.atMs) || msOf(a.at) || msOf(a.recordedAt) || msOf(a.createdAt) || msOf(a.startMs);
    if (t >= thirtyDaysAgo) inc(attendanceLast30d, a.outcome || 'unknown');
  }

  const offerStatuses = {};
  const offerLast30d = {};
  for (const d of offersSnap.docs) {
    const o = d.data() || {};
    inc(offerStatuses, o.status || 'unknown');
    const t = msOf(o.createdAt) || msOf(o.startMs);
    if (t >= thirtyDaysAgo) inc(offerLast30d, o.status || 'unknown');
  }

  const analysisByMonth = {};
  let analysisTotal = 0;
  let analysisDoneTotal = 0;
  for (const d of analysisSnap.docs) {
    const a = d.data() || {};
    if (testUids.has(a.userId || a.uid)) continue;
    analysisTotal += 1;
    if (!a.status || a.status === 'done' || a.status === 'ready' || a.reportMarkdown || a.overallScore) {
      analysisDoneTotal += 1;
    }
    inc(analysisByMonth, monthKey(msOf(a.timestamp) || msOf(a.createdAt)));
  }

  let academyUsersOpened = 0;
  let academyChaptersDone = 0;
  for (const d of academySnap.docs) {
    if (testUids.has(d.id)) continue;
    const p = d.data() || {};
    if (p.openedAt) academyUsersOpened += 1;
    const chs = p.chapters && typeof p.chapters === 'object' ? Object.values(p.chapters) : [];
    academyChaptersDone += chs.filter((x) => x && x.done).length;
  }

  const summary = {
    pulledAtIso: new Date(now).toISOString(),
    users: {
      totalDocs: users.length,
      testAccountsExcluded: testUids.size,
      realAccounts: realUsers.length,
      roles,
      activeLast30d,
      usersWithAtLeastOneCall,
      usersWithTeacherLink,
      totalUserMinutesRounded: Math.round(totalUserMinutes),
      totalAiPracticeSessions,
      levels,
      signupsByMonth,
    },
    onboarding: {
      totalSubmitted: onboardedTotal,
      signupsLast30dNonTeacher: signupsLast30d,
      onboardedLast30d,
      countries,
      ageBands,
      genders,
      onboardedByMonth,
    },
    calls: {
      callLogTotal: callsTotal,
      held2MinPlus: callsHeld2Min,
      held5MinPlus: callsHeld5Min,
      totalCallMinutesRounded: Math.round(totalCallSeconds / 60),
      uniqueParticipantsHeld2Min: uniqueCallParticipants.size,
      held2MinLast30d: callsLast30dHeld2Min,
      callsByMonth,
    },
    bookings: {
      total: bookingsSnap.size,
      last30d: bookingsLast30d,
      byStatus: bookingStatuses,
      bySource: bookingSources,
    },
    attendance: {
      totalRows: attendanceSnap.size,
      outcomesAllTime: attendanceOutcomes,
      outcomesLast30d: attendanceLast30d,
    },
    matchOffers: {
      total: offersSnap.size,
      byStatusAllTime: offerStatuses,
      byStatusLast30d: offerLast30d,
    },
    aiAndLearning: {
      callAnalysesTotal: analysisTotal,
      callAnalysesCompleted: analysisDoneTotal,
      callAnalysesByMonth: analysisByMonth,
      warmupCallsTotal: warmupSnap.size,
      academyUsersOpened,
      academyChaptersDone,
      teacherDocsTotal: teachersSnap.size,
    },
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('[pull_2026_annual_stats] Failed:', err.message);
  process.exit(1);
});
