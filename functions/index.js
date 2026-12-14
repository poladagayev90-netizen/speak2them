const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentWritten, onDocumentCreated } = require("firebase-functions/v2/firestore");
const { defineSecret, defineString } = require("firebase-functions/params");
const { RtcTokenBuilder, RtcRole } = require("agora-token");
const nodemailer = require("nodemailer");
const admin = require("firebase-admin");
const userStatsLib = require("./userStats");
const { ensurePostCallChat } = require("./postCallChat");
const bookingsLib = require("./bookings");
const arrivalsLib = require("./arrivals");
const { truncatedError, badJsonError, classifyLlmError } = require("./llmErrors");
const weeklyPlanner = require("./weeklyPlanner");
const reliabilityLib = require("./reliability");
const packagesLib = require("./packages");
const { normalizeVocabulary, CEFR: CEFR_LEVELS } = require("./analysisVocab");
const { weekKey: bakuWeekKey } = require("./practiceStats");
const homeworkBuilder = require("./homeworkBuilder");
const storyChapter = require("./storyChapter");
const classBrief = require("./classBrief");
const analysisPrivacy = require("./analysisPrivacy");
const tutorLessons = require("./tutorLessons");
const weekRoster = require("./weekRoster");
const offerReminders = require("./offerReminders");
const callReminders = require("./callReminders");
const reportLanguage = require("./reportLanguage");
const autoRoster = require("./autoRoster");
const accountHealth = require("./accountHealth");
const newcomersLib = require("./newcomers");
const newcomerHold = require("./newcomerHold");
const instantMatchLib = require("./instantMatch");
const partnerLedgerLib = require("./partnerLedger");
const agentPacket = require("./agent/packet");
const agentValidate = require("./agent/validate");
const agentGemini = require("./agent/gemini");
const agentPrompt = require("./agent/prompt");
const analysisShadow = require("./analysisShadow");
const geminiAnalysis = require("./geminiAnalysis");
const describeAnalysis = require("./describeAnalysis");
const speechGate = require("./speechGate");
const featureFlagsLib = require("./featureFlags");
const warmupCall = require("./warmupCall");
const { toBakuIntervals: availToBaku, covers: availCovers } = require("./availability");
const { syncAiPractice, recordCallPractice, trustedCallSeconds, callStartMs, attendanceDoc, ATTENDED_MIN_SECONDS } = require("./practiceStats");
const callLogLib = require("./callLog");
const {
  getTokensForUser,
  getAllTokens,
  sendPush,
} = require("./pushTokens");
const {
  pushText,
  pushLang,
  slotTimeLabel,
} = require("./pushText");
const {
  CONCEPT_IDS,
  CONCEPT_PROMPT_LIST,
  isConceptId,
} = require("./grammarConcepts");
const {
  seriesConcepts,
  reviewFocus,
  nextFocus,
} = require("./learningFocus");

admin.initializeApp();

exports.removeStudent = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ error: "method-not-allowed" });
  let decoded;
  try { decoded = await verifyAuth(req); }
  catch { return res.status(401).json({ error: "unauthorized" }); }
  try {
    const result = await require("./removeStudent").removeStudent(
      admin.firestore(), admin.firestore.FieldValue, decoded.uid, req.body?.studentUid,
    );
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    if (!e.httpStatus) console.error("[removeStudent]", e);
    return res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "internal-error" });
  }
});

exports.syncPracticeAnalysis = onDocumentWritten({
  document: "callAnalysis/{analysisId}", region: "europe-west4",
}, async event => {
  const analysis = event.data?.after?.data();
  if (analysis?.source !== "ainur" || analysis.status !== "done" || !analysis.userId) return;
  await syncAiPractice(admin.firestore(), analysis.userId);
});

const AGORA_APP_CERTIFICATE = defineSecret("AGORA_APP_CERTIFICATE");
const GROQ_API_KEY = defineSecret("GROQ_API_KEY");
const DEEPSEEK_API_KEY = defineSecret("DEEPSEEK_API_KEY");
const DEEPGRAM_API_KEY = defineSecret("DEEPGRAM_API_KEY");
const GMAIL_USER = defineSecret("GMAIL_USER");
const GMAIL_APP_PASSWORD = defineSecret("GMAIL_APP_PASSWORD");
// The AI planning analyst (functions/agent, Mərhələ 2).
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");
// Composio consumer key (ck_…) for the daily Instagram post — Secret Manager,
// never in the source: `firebase functions:secrets:set COMPOSIO_CONSUMER_KEY`.
const COMPOSIO_CONSUMER_KEY = defineSecret("COMPOSIO_CONSUMER_KEY");

const AGORA_APP_ID = defineString("AGORA_APP_ID", {
  default: "98299e33a32f4137a94daacc5422c92e",
});

// Groq retires model names without notice. llama-3.3-70b-versatile began
// returning model_not_found on this account, which silently broke generateQuiz
// and left callAnalysisLLM with a fallback that could never fire. The id lives
// in one place now. aiActivityTurn goes further and walks a list at runtime
// (AI_TURN_MODELS) so it survives the next retirement on its own.
const GROQ_CHAT_MODEL = "openai/gpt-oss-20b";

const ADMIN_UID = "6Djehd9KB8dTZUgVwVJfLoPI5dF3";
// Polad's primary account (poladagayev90@gmail.com) — hosts first-match calls.
const FOUNDER_HOST_UID = "TjfuOekZHIcxIG5QuLcHUwYkz053";
const ADMIN_UIDS = [ADMIN_UID, FOUNDER_HOST_UID];
// Ops xəbərdarlıqlarının getdiyi əsas qutu (ADMIN_UID sənədindəki e-poçt
// başqa hesaba aiddir, ona görə açıq yazılır).
const OPS_ALERT_EMAIL = "poladagayev90@gmail.com";
// A second admin account (Polad 2026-10-07): recognised by a VERIFIED e-mail
// on the ID token, so no uid has to be looked up. Keep in step with
// firestore.rules isAdmin() and src/constants.js ADMIN_EMAILS. ADMIN_UID stays
// the one admin IDENTITY — admin pushes, the admin's own students, unlimited
// practice — this only decides who may use the admin tools.
const ADMIN_EMAILS = ["poladagayev90@gmail.com", "agayevpoli7@gmail.com"];
function isAdminToken(decoded) {
  if (!decoded) return false;
  if (decoded.uid === ADMIN_UID) return true;
  return decoded.email_verified === true
    && ADMIN_EMAILS.includes(String(decoded.email || "").toLowerCase());
}

function setCors(res, methods = "POST") {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", methods);
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

async function verifyAuth(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) throw new Error("unauthorized");
  return admin.auth().verifyIdToken(token);
}

// E-mail addresses live in Firebase Auth ONLY. They used to be copied onto
// users/{uid}, which every signed-in account may read and list — so one
// sign-up was enough to download every learner's address, minors included.
// Server code that needs an address asks Auth; guardUserDoc removes the
// copy that older app builds still write on login.
async function uidForEmail(email) {
  try {
    return (await admin.auth().getUserByEmail(String(email).trim().toLowerCase())).uid;
  } catch (e) {
    if (e.code === "auth/user-not-found" || e.code === "auth/invalid-email") return null;
    throw e;
  }
}

// Every AI endpoint costs money per call and was callable in a loop by any
// signed-in account. A rolling-window counter per user per endpoint keeps a
// real user well clear of the limit while bounding what one account can spend.
// The rateLimits collection is denied to clients by the catch-all rule.
async function enforceRateLimit(uid, key, maxCalls, windowMs) {
  const ref = admin.firestore().collection("rateLimits").doc(`${uid}_${key}`);
  const allowed = await admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const data = snap.exists ? snap.data() : null;
    const windowStart = data && now - data.windowStart < windowMs ? data.windowStart : now;
    const count = windowStart === (data && data.windowStart) ? (data.count || 0) : 0;
    if (count >= maxCalls) return false;
    tx.set(ref, { windowStart, count: count + 1 });
    return true;
  });
  if (!allowed) {
    throw Object.assign(new Error(`Rate limit reached for ${key}`), { httpStatus: 429 });
  }
}

// ─── Kohort + Qlobal Mövzu Cycle-ı ─────────────────────────────
// Qlobal, heç vaxt sıfırlanmayan mövzu dövrü. cycleTick monoton artır;
// topicIndex = cycleTick % TOPIC_COUNT. Proqres per-user YAZILMIR — client
// currentCycleTick - startTick ilə hesablayır.
const TOPIC_COUNT = require("./dailyQuestions.json").length; // src/data/weeklyContent.js ilə eyni
// The free weeks and packages live in packages.js (appConfig/billing).
const COURSE_FREE_MONTHS = 6;      // kurs bitəndən sonra pulsuz dövr
// Həftə günü konvensiyası: 0=Bazar … 6=Şənbə. Mövzuların hər gün irəliləməsi üçün bütün günlər aktivdir.
const DEFAULT_SESSION_DAYS = [0, 1, 2, 3, 4, 5, 6];   // Hər gün (Bazar - Şənbə)
const DEFAULT_BONUS_DAYS = [0];           // Bazar

// Baku təqvim tarixi "YYYY-MM-DD" (UTC+4, DST yoxdur).
function bakuDateStr(ms = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date(ms));
}

// Baku tarixinin həftə günü (0=Bazar). Tarix sətrini UTC gecəyarısı kimi
// oxuyuruq ki, serverin saat qurşağından asılı olmayaraq deterministik olsun.
function bakuWeekday(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// Davamlılıq toxumu: köhnə təqvim-günü formulu ilə eyni indeks, belə ki
// cycle ilk dəfə qurulanda mövcud userlər üçün mövzu sıçramır.
function seedTickForDate(dateStr) {
  const days = Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 86400000);
  return ((days % TOPIC_COUNT) + TOPIC_COUNT) % TOPIC_COUNT;
}

// appConfig/cycle-dən hazırkı topic indeksini oxuyur; sənəd hələ yoxdursa
// köhnə təqvim formuluna düşür.
async function readCycleIndex(db) {
  const snap = await db.collection("appConfig").doc("cycle").get().catch(() => null);
  if (snap && snap.exists && Number.isFinite(snap.data().currentTopicIndex)) {
    return snap.data().currentTopicIndex;
  }
  return seedTickForDate(bakuDateStr());
}

// ── Practice packages (functions/packages.js) ─────────────────────
// The old rule — 60 days after sign-up EVERY call was refused, even with a
// friend — is gone (2026-10-04). What is limited now is only PLANNED practice
// (weekly plan, practice blocks, proposals): a free month of two a week, then
// a package of 8 / 12 / 16 / 20 a month. Calls with a friend and AInur stay
// free. Everything below is counted always, but refused only while
// appConfig/billing.enforce is on — the admin's switch, off by default.
async function billingConfigOf(db, tx = null) {
  const ref = db.collection("appConfig").doc("billing");
  const snap = await (tx ? tx.get(ref) : ref.get()).catch(() => null);
  return packagesLib.billingConfig(snap && snap.exists ? snap.data() : {});
}

// Where one learner stands, with the bookings it was worked out from (this
// week's Monday onwards, and back to the package start).
async function accessOf(db, uid, { tx = null, user = null, config = null, nowMs = Date.now() } = {}) {
  const get = (r) => (tx ? tx.get(r) : r.get());
  const [uSnap, aSnap, cfg] = await Promise.all([
    user ? null : get(db.collection("users").doc(uid)),
    get(db.collection("access").doc(uid)),
    config || billingConfigOf(db, tx),
  ]);
  const u = user || (uSnap && uSnap.exists ? uSnap.data() || {} : {});
  const accessDoc = aSnap.exists ? aSnap.data() || {} : null;
  const pkg = packagesLib.activePackage(accessDoc, nowMs);
  const fromMs = Math.min(packagesLib.weekStartMs(nowMs), pkg ? pkg.startsMs : Infinity);
  const bSnap = await get(db.collection("bookings")
    .where("participants", "array-contains", uid)
    .where("startMs", ">=", fromMs)
    .orderBy("startMs")
    .limit(300));
  const bookings = bSnap.docs.map((d) => d.data() || {});
  const state = packagesLib.accessState({ uid, user: u, accessDoc, config: cfg, bookings, nowMs, adminUid: ADMIN_UID });
  return { state, bookings, config: cfg, accessDoc };
}

// Inside a transaction (reads only): may this person take one more planned
// practice in this block? Always yes while the switch is off, and yes when
// they already hold this very block (pressing a button twice).
async function practiceAllowedTx(db, tx, uid, user, slot, config = null) {
  const cfg = config || await billingConfigOf(db, tx);
  if (!cfg.enforce) return true;
  const { state, bookings } = await accessOf(db, uid, { tx, user, config: cfg });
  if (bookings.some((b) => b.slotId === slot.slotId && b.status === "confirmed")) return true;
  return packagesLib.canBookAt(state, slot.startMs, bookings, uid);
}

// The learner's app reads its balance from planStatus/{uid}.access. Written
// whenever one of their bookings changes (syncUpcomingCall) and when the
// admin gives or takes a package.
async function refreshAccessSummary(db, uid) {
  const { state } = await accessOf(db, uid);
  await db.collection("planStatus").doc(uid).set({
    access: { ...packagesLib.accessSummary(state), at: Date.now() },
  }, { merge: true });
  return state;
}

// Admin → packages. grant: a package of 8/12/16/20 practices starting now
// (what is left moves over — packagesLib.grantPackage); revoke: take it
// away; setEnforce: the switch that makes the limits real; summary: where one
// learner stands. Payments through Google Play will call the same grant core
// (packagesLib.grantPackage) from a receipt check — not written yet.
// The admin takes someone out of upcoming practice (suspend, hold, test flag):
// their confirmed bookings from now on and their pending proposals are
// cancelled, and only the PARTNER is told — as a platform cancel («SpeakLab»),
// which never counts against them. `keep(peerUid)` (may be async) spares the
// ones that should stay, e.g. a hold keeps its booking with the host.
async function cancelUpcomingFor(db, uid, callerUid, { keep = null } = {}) {
  let cancelledBookings = 0;
  let cancelledOffers = 0;
  const nowMs = Date.now();
  const bSnap = await db.collection("bookings")
    .where("participants", "array-contains", uid)
    .where("startMs", ">=", nowMs)
    .orderBy("startMs")
    .limit(100)
    .get();
  for (const d of bSnap.docs) {
    const b = d.data() || {};
    const slot = b.status === "confirmed" ? parseSlotId(String(b.slotId || "")) : null;
    if (!slot) continue;
    const peer = (b.participants || []).find((p) => p !== uid);
    if (keep && peer && await keep(peer)) continue;
    try {
      const r = await cancelSlotPairCore(db, { slot, slotId: slot.slotId, studentUid: uid, callerUid, isAdminCaller: true });
      cancelledBookings += 1;
      await sendPushToUser(db, r.peerId, {
        key: "slot_match_cancelled", vars: { at: slot.startMs, byName: "SpeakLab" },
        type: "slot_match_cancelled", url: "/",
      }).catch(() => null);
    } catch (e) {
      console.warn("[cancelUpcomingFor] booking", d.id, e.message);
    }
  }
  const oSnap = await db.collection("matchOffers").where("participants", "array-contains", uid).get();
  for (const d of oSnap.docs) {
    const o = d.data() || {};
    if (o.status !== "pending") continue;
    const peer = (o.participants || []).find((p) => p !== uid);
    if (keep && peer && await keep(peer)) continue;
    await d.ref.update({ status: "cancelled", closedAt: admin.firestore.FieldValue.serverTimestamp() });
    cancelledOffers += 1;
    const waiting = Object.entries(o.responses || {}).filter(([k, v]) => k !== uid && v === "accepted").map(([k]) => k);
    await Promise.all(waiting.map((u) => sendPushToUser(db, u, {
      key: "match_offer_withdrawn", vars: { at: o.startMs }, type: "match_offer", url: "/",
    }))).catch(() => null);
  }
  // The partners were let down by the platform: the next minute's refill
  // looks for them first.
  if (cancelledBookings || cancelledOffers) await requestRefill(db).catch(() => null);
  return { cancelledBookings, cancelledOffers };
}

exports.adminAccess = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "admin-only" });
  const body = req.body || {};
  const action = String(body.action || "");
  const uid = String(body.uid || "");
  const db = admin.firestore();
  try {
    await enforceRateLimit(decoded.uid, "adminAccess", 300, 24 * 60 * 60 * 1000);
    if (action === "setEnforce") {
      const on = body.on === true;
      const ref = db.collection("appConfig").doc("billing");
      const snap = await ref.get();
      await ref.set({
        enforce: on,
        // The free weeks of everyone who joined earlier start from the first
        // switch-on (packages.trialWindow), so it is written once.
        ...(on && !(snap.exists && snap.get("enabledAt")) ? { enabledAt: admin.firestore.FieldValue.serverTimestamp() } : {}),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedBy: decoded.uid,
      }, { merge: true });
      // Everyone's balance line depends on the switch-on day: refresh them.
      const users = await db.collection("users").select().limit(3000).get();
      let refreshed = 0;
      for (const d of users.docs) {
        await refreshAccessSummary(db, d.id).then(() => { refreshed += 1; }).catch(() => null);
      }
      return res.status(200).json({ ok: true, enforce: on, refreshed });
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return res.status(400).json({ error: "bad-uid" });
    const userSnap = await db.collection("users").doc(uid).get();
    if (!userSnap.exists) return res.status(404).json({ error: "no-user" });
    if (action === "grant") {
      const prevAccessSnap = await db.collection("access").doc(uid).get();
      const hadPriorPackage = Boolean(prevAccessSnap.exists && prevAccessSnap.get("package"));
      const { state, config } = await accessOf(db, uid, { user: userSnap.data() || {} });
      let pkg;
      try {
        pkg = packagesLib.grantPackage({ size: Number(body.size), config, previous: state, source: "admin", ref: decoded.uid });
      } catch {
        return res.status(400).json({ error: "unknown-package" });
      }
      const record = {
        size: pkg.size, carriedIn: pkg.carriedIn,
        startsAt: admin.firestore.Timestamp.fromMillis(pkg.startsMs),
        endsAt: admin.firestore.Timestamp.fromMillis(pkg.endsMs),
        source: pkg.source, ref: pkg.ref,
      };
      await db.collection("access").doc(uid).set({
        package: record,
        history: admin.firestore.FieldValue.arrayUnion({ ...record, action: "grant", atMs: Date.now() }),
      }, { merge: true });
      const pkgDef = (config.packages || []).find((p) => p.size === pkg.size) || {};
      await creditPartnerOnFirstPurchase(db, uid, userSnap.data() || {}, hadPriorPackage, pkgDef.price || 0, decoded.uid)
        .catch((e) => console.warn("[partnerLedger] credit failed:", uid, e.message));
      const next = await refreshAccessSummary(db, uid);
      return res.status(200).json({ ok: true, access: packagesLib.accessSummary(next) });
    }
    if (action === "revoke") {
      await db.collection("access").doc(uid).set({
        package: admin.firestore.FieldValue.delete(),
        history: admin.firestore.FieldValue.arrayUnion({ action: "revoke", atMs: Date.now(), by: decoded.uid }),
      }, { merge: true });
      const next = await refreshAccessSummary(db, uid);
      return res.status(200).json({ ok: true, access: packagesLib.accessSummary(next) });
    }
    // Suspend: the account cannot sign in (Auth disabled + sessions revoked;
    // an open app sees users.suspended and signs itself out), no pairing path
    // takes it (pairVerdict, the planner, Online now), and its upcoming
    // practices and open proposals are cancelled so no partner is left
    // waiting. Nothing is deleted — unsuspend gives everything back.
    if (action === "suspend" || action === "unsuspend") {
      const on = action === "suspend";
      if (on) {
        const rec = await admin.auth().getUser(uid).catch(() => null);
        if (uid === ADMIN_UID || ADMIN_EMAILS.includes(String(rec?.email || "").toLowerCase())) {
          return res.status(400).json({ error: "cannot-suspend-admin" });
        }
      }
      const reason = String(body.reason || "").trim().slice(0, 200);
      await admin.auth().updateUser(uid, { disabled: on }).catch((e) => {
        if (e.code !== "auth/user-not-found") throw e;
      });
      if (on) await admin.auth().revokeRefreshTokens(uid).catch(() => null);
      const del = admin.firestore.FieldValue.delete();
      await db.collection("users").doc(uid).set(on
        ? { suspended: true, suspendedAt: admin.firestore.FieldValue.serverTimestamp() }
        : { suspended: del, suspendedAt: del }, { merge: true });
      await db.collection("access").doc(uid).set({
        suspension: on ? { atMs: Date.now(), by: decoded.uid, reason } : del,
        history: admin.firestore.FieldValue.arrayUnion({ action, atMs: Date.now(), by: decoded.uid, ...(reason ? { reason } : {}) }),
      }, { merge: true });
      const { cancelledBookings, cancelledOffers } = on
        ? await cancelUpcomingFor(db, uid, decoded.uid)
        : { cancelledBookings: 0, cancelledOffers: 0 };
      return res.status(200).json({ ok: true, suspended: on, cancelledBookings, cancelledOffers });
    }
    // «Teacher first» was removed on 2026-12-01 (Polad). setHold can only
    // RELEASE a hold now (old admin builds may still send it); turning one on
    // is refused, and the hold is no longer read anywhere.
    if (action === "setHold") {
      if (body.on === true) return res.status(410).json({ error: "teacher-first-removed" });
      await db.collection("newcomerPath").doc(uid).set(
        { hold: false, state: "released", releasedBy: "admin", doneAt: admin.firestore.FieldValue.serverTimestamp() },
        { merge: true });
      return res.status(200).json({ ok: true, hold: false, cancelledBookings: 0, cancelledOffers: 0 });
    }
    // Test account: meets only test accounts or the team. Its practices and
    // proposals with real learners are cancelled when the flag goes on.
    if (action === "setTest") {
      const on = body.on === true;
      if (on && ADMIN_UIDS.includes(uid)) return res.status(400).json({ error: "cannot-flag-admin" });
      await db.collection("users").doc(uid).set({ testAccount: on ? true : admin.firestore.FieldValue.delete() }, { merge: true });
      let cancelled = { cancelledBookings: 0, cancelledOffers: 0 };
      if (on) {
        const hostUids = await newcomerHostUids(db);
        const keepPeer = async (peer) => {
          if (newcomerHold.isTeam(peer, { adminUid: ADMIN_UID, hostUids })) return true;
          const p = await db.collection("users").doc(peer).get().catch(() => null);
          return !!(p && p.exists && p.get("testAccount") === true);
        };
        cancelled = await cancelUpcomingFor(db, uid, decoded.uid, { keep: keepPeer });
      }
      return res.status(200).json({ ok: true, testAccount: on, ...cancelled });
    }
    if (action === "setVerifiedPartner") {
      const active = body.active === true;
      const nowTs = admin.firestore.FieldValue.serverTimestamp();
      await Promise.all([
        db.collection("users").doc(uid).set({
          partnerVerified: active ? true : admin.firestore.FieldValue.delete(),
        }, { merge: true }),
        db.collection("partnerLedger").doc(uid).set({
          uid,
          active,
          updatedAt: nowTs,
          updatedBy: decoded.uid,
        }, { merge: true }),
      ]);
      return res.status(200).json({ ok: true, uid, active });
    }
    if (action === "recordPartnerPayout") {
      const amountAzn = Math.round(Number(body.amountAzn) * 100) / 100;
      if (!Number.isFinite(amountAzn) || amountAzn <= 0 || amountAzn > 10000) {
        return res.status(400).json({ error: "bad-amount" });
      }
      const note = String(body.note || "").trim().slice(0, 200);
      const ledgerRef = db.collection("partnerLedger").doc(uid);
      const entryRef = ledgerRef.collection("entries").doc();
      const nowMs = Date.now();
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ledgerRef);
        const cur = snap.exists ? (snap.data() || {}) : {};
        const prevBalance = Number(cur.balanceAzn) || 0;
        const prevPaid = Number(cur.totalPaidAzn) || 0;
        const nextBalance = Math.max(0, Math.round((prevBalance - amountAzn) * 100) / 100);
        const nextPaid = Math.round((prevPaid + amountAzn) * 100) / 100;
        tx.set(ledgerRef, {
          uid,
          totalPaidAzn: nextPaid,
          balanceAzn: nextBalance,
          lastPaidAtMs: nowMs,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedBy: decoded.uid,
        }, { merge: true });
        tx.set(entryRef, {
          kind: "payout",
          amountAzn,
          paidAtMs: nowMs,
          paidBy: decoded.uid,
          note,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return { balanceAzn: nextBalance, totalPaidAzn: nextPaid };
      });
      return res.status(200).json({ ok: true, uid, amountAzn, ...result });
    }
    if (action === "summary") {
      const next = await refreshAccessSummary(db, uid);
      return res.status(200).json({ ok: true, access: packagesLib.accessSummary(next) });
    }
    return res.status(400).json({ error: "unknown-action" });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminAccess]", action, e);
    return res.status(status).json({ error: status === 500 ? "internal" : e.message });
  }
});

// ─── Agora Token ───────────────────────────────────────────────
exports.getAgoraToken = onRequest({ secrets: [AGORA_APP_CERTIFICATE] }, async (req, res) => {
  setCors(res, "GET, POST");

  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const channelName = req.body.channelName || req.query.channelName;
  if (!channelName) { res.status(400).json({ error: "channelName required" }); return; }

  // A channel is named after its two participants ("uidA_uidB", or
  // "call_uidA_uidB"). Without this check any signed-in user could mint a
  // publisher token for a channel they are not part of and listen in on it —
  // uids are readable from the users collection, so channels are guessable.
  if (!String(channelName).split("_").includes(decoded.uid)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  // No trial lock here any more (2026-10-04): a call with a friend is free
  // for everyone. Only planned practice is limited — by packages, at booking.
  const db = admin.firestore();

  // Cütləşmə qaydası BİRBAŞA zəngə də aiddir.
  //
  // Faza 5 hər cütləşdirmə yolunu `pairVerdict`-dən keçirdi, amma birbaşa zəng
  // (Live → People → "Call", profil səhifəsi, çat içindəki zəng düyməsi) heç
  // birindən keçmir: `calls` sənədini CLIENT yazır. Yəni bloklanmış adam
  // özünü bloklayana, "bir daha salma" deyilmiş adam həmin adama zəng edə
  // bilirdi. Kanal adı həmişə `call_<uidA>_<uidB>`-dir, ona görə qarşı tərəf
  // buradan çıxarılır və token verilməzdən əvvəl qayda yoxlanılır — token
  // olmadan heç bir səs axını qurulmur.
  //
  // Səviyyə qaydası burada TƏTBİQ OLUNMUR (`checkLevel: false`): CEFR fərqi
  // yalnız AVTOMATİK cütləşdirmənin qaydasıdır — konkret adama qəsdən zəng
  // edən şəxs onu özü seçib, biz o seçimi ləğv etmirik.
  const parts = String(channelName).split("_").filter((p) => p && p !== "call" && p !== decoded.uid);
  // Every real channel is a PAIR ("uidA_uidB" / "call_uidA_uidB"), so it names
  // exactly one other person. Anything else is refused: the pair rule below
  // used to run only when there was one peer, so a crafted channel such as
  // "call_me_minor_x" (two other names) skipped the block, avoid and age checks
  // entirely — and the call doc, which a client writes, can point the other
  // side at such a channel.
  if (parts.length !== 1) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  try {
    const peerUid = parts[0];
    // NƏZARƏTLİ CÜT: komanda (admin) və ya öyrənənin ÖZ müəllimi (isSupervisedPair).
    // Tanışlıq görüşü və hər dərs məhz böyük adamın uşaqla danışmasıdır —
    // yaş qaydası bu cütə tətbiq olunsa, 18 yaşdan kiçik şagirdi heç kim
    // zəng edə bilməz. Blok və "bir daha salma" qaydaları yenə işləyir.
    const [meDoc, peerDoc] = await Promise.all([
      db.collection("users").doc(decoded.uid).get().catch(() => null),
      db.collection("users").doc(peerUid).get().catch(() => null),
    ]);
    const me = (meDoc && meDoc.exists ? meDoc.data() : null) || {};
    const peer = (peerDoc && peerDoc.exists ? peerDoc.data() : null) || {};
    const supervised = isSupervisedPair(decoded.uid, peerUid, me, peer);

    const verdict = await pairVerdict(db, (r) => r.get(), decoded.uid, peerUid, {
      checkLevel: false,
      checkAge: !supervised,
    });
    if (!verdict.ok) {
      // Səbəb istifadəçiyə deyilmir — canPair-də olduğu kimi: "bloklayıb"
      // cavabı blok siyahısını oxumağın yoluna çevrilərdi. Amma SERVER
      // logunda yazılır, yoxsa "zəng alınmadı" şikayətini araşdırmaq
      // mümkün olmur (2026-09-20-də məhz bu itdi).
      console.warn("[getAgoraToken] pair refused:", decoded.uid, "→", peerUid,
        JSON.stringify({ blocked: verdict.blocked, avoided: verdict.avoided, ageClash: verdict.ageClash, held: verdict.held, testClash: verdict.testClash, supervised }));
      res.status(403).json({ error: "pair_refused" });
      return;
    }
  } catch (e) {
    // Qayda oxuna bilmirsə zəngi kəsmirik: bu yoxlama əlavə qoruma qatıdır,
    // Firestore-un anlıq nasazlığı hamının zəngini dayandırmamalıdır.
    console.warn("[getAgoraToken] pair check failed:", e.message);
  }

  // Voice-join log: the only server-side proof that this person really took
  // part in a call with this peer. creditCallStats and updatePeerStats need
  // BOTH people in it before a call counts — the call doc alone is client-
  // written. Server-only collection (rules catch-all).
  try {
    const pairKey = [decoded.uid, parts[0]].sort().join("_");
    await db.collection("agoraJoins").doc(`${pairKey}_${decoded.uid}`).set({
      uid: decoded.uid, pair: pairKey, at: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.warn("[getAgoraToken] join log failed:", e.message);
  }
  // First arrival at a booked practice, by the server clock (arrivals.js).
  // agoraJoins above is overwritten on every rejoin; this keeps the FIRST
  // token per booking, which is what "on time / N min late" is measured from.
  await recordBookingArrival(db, decoded.uid, parts[0])
    .catch((e) => console.warn("[getAgoraToken] arrival not recorded:", e.message));

  const role = RtcRole.PUBLISHER;
  const expireTime = 3600;

  const token = RtcTokenBuilder.buildTokenWithUid(
    AGORA_APP_ID.value(),
    AGORA_APP_CERTIFICATE.value().trim(),
    channelName,
    0,
    role,
    expireTime,
    expireTime
  );

  res.status(200).json({ token });
});

// ─── Zəng Bildirişi (incoming direct call → callee's device) ──
exports.sendCallNotification = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);

  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { callerId, receiverId } = req.body;
  if (!callerId || !receiverId) return res.status(400).json({ error: "callerId and receiverId required" });
  if (decoded.uid !== callerId) return res.status(403).json({ error: "Forbidden" });
  if (callerId === receiverId) return res.status(400).json({ error: "Cannot call yourself" });
  if (typeof receiverId !== "string" || receiverId.length > 128 || receiverId.includes("/")) {
    return res.status(400).json({ error: "invalid receiver" });
  }

  // Without a ceiling one account could ring any phone in a loop. 30 an hour
  // is far above anyone really calling people.
  try {
    await enforceRateLimit(decoded.uid, "callNotification", 30, 60 * 60 * 1000);
  } catch (e) {
    return res.status(429).json({ error: "rate_limited" });
  }

  // The caller's name is resolved server-side, never trusted from the request,
  // so a client cannot spoof a "X is calling you" push to an arbitrary device.
  const db = admin.firestore();

  const callerSnap = await db.collection("users").doc(callerId).get().catch(() => null);

  // The same pair rule getAgoraToken applies (block, "don't pair me again",
  // minor ↔ adult unless supervised). The token already stops the audio; this
  // stops the RING — otherwise a refused caller could still make a minor's
  // phone ring at will. The answer looks like a sent push either way, so the
  // caller learns nothing about the reason.
  try {
    const receiverSnap = await db.collection("users").doc(receiverId).get();
    const me = (callerSnap && callerSnap.exists ? callerSnap.data() : null) || {};
    const peer = (receiverSnap.exists ? receiverSnap.data() : null) || {};
    const verdict = await pairVerdict(db, (r) => r.get(), callerId, receiverId, {
      checkLevel: false,
      checkAge: !isSupervisedPair(callerId, receiverId, me, peer),
    });
    if (!verdict.ok) return res.status(200).json({ ok: true });
  } catch (e) {
    console.warn("[sendCallNotification] pair check failed:", e.message);
    return res.status(200).json({ ok: true });
  }

  const rawName = (callerSnap && callerSnap.exists ? callerSnap.data().name : "") || "Someone";
  const callerName = String(rawName).slice(0, 40);

  await sendPushToUser(db, receiverId, {
    key: "incoming_call",
    vars: { callerName },
    type: "incoming_call",
    url: "/",
    // For the Android app's own ringing screen (CallMessagingService).
    extra: { callerId: String(callerId), callerName },
  });
  res.status(200).json({ ok: true });
});

// ─── Premium Aktivləşdi — istifadəçiyə push göndər ────────────
exports.notifyPremiumActivated = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);

  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "Forbidden" });

  const { userId, userName } = req.body;
  if (!userId) return res.status(400).json({ error: "userId required" });

  const db = admin.firestore();
  await sendPushToUser(db, userId, {
    key: "premium_activated",
    vars: { userName },
    type: "premium_activated",
    url: "/",
  });
  res.status(200).json({ ok: true });
});

// ─── E-poçtlar: yalnız admin, yalnız Auth-dan ─────────────────
// The admin panel shows learners' addresses; it used to read them off the
// world-readable user docs. Now they come from Firebase Auth, through here.
exports.adminUserEmails = onRequest({ invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });
  try {
    const emails = {};
    let pageToken;
    do {
      const page = await admin.auth().listUsers(1000, pageToken);
      for (const u of page.users) if (u.email) emails[u.uid] = u.email;
      pageToken = page.pageToken;
    } while (pageToken);
    return res.status(200).json({ emails });
  } catch (e) {
    console.error("[adminUserEmails]", e.message);
    return res.status(500).json({ error: "failed" });
  }
});

// Admin → Activity, once: fills callLog for the last 30 days from each
// person's practiceSessions (the call log started 2026-10-07). Two people's
// sessions of the same call share callId + start, which is what pairs them.
// Small user base — a read per user; at a few thousand users this would want
// a collection-group index instead.
exports.adminCallLogBackfill = onRequest({ invoker: "public", timeoutSeconds: 300 }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try { decoded = await verifyAuth(req); } catch { return res.status(401).json({ error: "unauthorized" }); }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });
  const db = admin.firestore();
  const since = admin.firestore.Timestamp.fromMillis(Date.now() - 30 * DAY_MS);
  try {
    const users = await db.collection("users").get();
    const names = new Map(users.docs.map((d) => [d.id, d.get("name") || ""]));
    const calls = new Map();
    for (const u of users.docs) {
      const snap = await u.ref.collection("practiceSessions").where("startedAt", ">=", since).get();
      for (const s of snap.docs) {
        const x = s.data() || {};
        if (x.source !== "call" || !x.callId) continue;
        const key = `${x.callId}_${x.startedAt.toMillis()}`;
        const c = calls.get(key) || { callId: x.callId, startedAt: x.startedAt, endedAt: x.endedAt, seconds: Number(x.durationSeconds) || 0, uids: [] };
        c.uids.push(u.id);
        calls.set(key, c);
      }
    }
    let written = 0;
    for (const [id, c] of calls) {
      const uids = [...new Set(c.uids)].sort();
      // One side only (the other account deleted, or never credited): the
      // partner comes from the pair call id call_<a>_<b>.
      if (uids.length === 1) {
        const m = /^call_([^_]+)_([^_]+)$/.exec(c.callId);
        if (m) uids.splice(0, 1, m[1], m[2]);
      }
      if (uids.length !== 2) continue;
      const ok = await db.doc(`callLog/${id}`).create({
        callId: c.callId, participants: uids,
        names: Object.fromEntries(uids.map((x) => [x, names.get(x) || ""])),
        startedAt: c.startedAt, endedAt: c.endedAt, seconds: c.seconds,
        kind: "earlier", joined: true, backfilled: true,
      }).then(() => true).catch(() => false);
      if (ok) written += 1;
    }
    return res.status(200).json({ ok: true, found: calls.size, written });
  } catch (e) {
    console.error("[adminCallLogBackfill]", e.message);
    return res.status(500).json({ error: "failed" });
  }
});

// Guards users/{uid} after every write — the doc is its owner's to write, so
// two things are fixed up here rather than refused in the rules (refusing
// would break every installed APK, whose writes carry these fields):
//   • `email` — older builds still copy the address on at each login; it is
//     removed (addresses live only in Firebase Auth, see uidForEmail).
//   • leaderboard stats — any value that differs from the server's own copy
//     in userStats/{uid} is put back (userStats.js). Profile-based badges
//     (a bio + level, the Pro page visit) are awarded here too.
// Most writes are the presence heartbeat: it touches neither, so the trigger
// returns without a single read.
exports.guardUserDoc = onDocumentWritten({ document: "users/{uid}", region: "europe-west4" }, async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const afterData = after.data() || {};
  const beforeData = event.data.before?.exists ? (event.data.before.data() || {}) : null;
  const touched = userStatsLib.touchesGuarded(beforeData, afterData);
  if (!("email" in afterData) && !touched) return;

  const db = admin.firestore();
  const uid = event.params.uid;
  const del = admin.firestore.FieldValue.delete();
  try {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(after.ref);
      if (!fresh.exists) return;
      const current = fresh.data() || {};
      const mirrorSnap = touched ? await tx.get(statsRef(db, uid)) : null;
      const updates = {};
      if ("email" in current) updates.email = del;
      if (touched) {
        // No mirror yet: the stats the doc held BEFORE this write are the
        // baseline — the write being judged is exactly what might be forged.
        const base = mirrorSnap.exists
          ? (mirrorSnap.data() || {})
          : userStatsLib.seedFrom(beforeData || {});
        const { stats, awarded } = userStatsLib.awardBadges(base, {}, current);
        if (awarded.length || !mirrorSnap.exists) tx.set(statsRef(db, uid), stats);
        Object.assign(updates, userStatsLib.corrections(current, stats, del));
      }
      if (Object.keys(updates).length) tx.update(after.ref, updates);
    });
  } catch (e) {
    console.warn("[guardUserDoc] failed:", uid, e.message);
  }
});

// Snapshot of src/data/weeklyContent.js (topic + easy/hard questions per day),
// regenerated when the client content changes. The topic index now comes from
// the global cycle (appConfig/cycle) via readCycleIndex(), so push and app stay
// on the SAME topic and both advance only on session days.
const DAILY_CONTENT = require("./dailyQuestions.json");

// One concrete question per reminder slot: mornings pull from the easy half
// of the list, evenings from the hard half, and the day index shifts the
// rotation so the same slot asks something new each cycle.
function getQuestionForHour(content, hour) {
  const qs = content.questions || [];
  if (!qs.length) return "";
  const daysSinceEpoch = Math.floor(Date.now() / 86400000);
  const half = Math.ceil(qs.length / 2);
  const offset = hour >= 18 ? half : 0; // easy questions come first in the array
  const span = hour >= 18 ? qs.length - half : half;
  return qs[offset + ((daysSinceEpoch + hour) % Math.max(1, span))];
}

// ─── Qlobal Mövzu Cycle-ı bir addım irəli ──────────────────────
// Gündə bir dəfə (Baku 00:05) işləyir. Bugün sessiya (və ya bonus) günüdürsə
// VƏ bu tarix üçün hələ irəliləməyibsə, cycleTick +1 olur. İdempotent:
// lastAdvancedDate eyni gündə iki dəfə artımın qarşısını alır.
exports.advanceCycle = onSchedule({
  schedule: "5 0 * * *",
  timeZone: "Asia/Baku",
}, async () => {
  const db = admin.firestore();
  const cfgSnap = await db.collection("appConfig").doc("session").get().catch(() => null);
  const cfg = (cfgSnap && cfgSnap.exists) ? cfgSnap.data() : {};
  const sessionDays = Array.isArray(cfg.sessionDays) ? cfg.sessionDays : DEFAULT_SESSION_DAYS;
  const bonusDays = Array.isArray(cfg.bonusDays) ? cfg.bonusDays : DEFAULT_BONUS_DAYS;
  const activeDays = new Set([...sessionDays, ...bonusDays].map(Number));

  const today = bakuDateStr();
  const isSessionToday = activeDays.has(bakuWeekday(today));

  await db.runTransaction(async (tx) => {
    const ref = db.collection("appConfig").doc("cycle");
    const snap = await tx.get(ref);

    // İlk dəfə: davamlılıq üçün köhnə təqvim indeksi ilə toxumla. Bugün
    // sessiya günüdürsə bu toxum "bugünkü irəliləmə" sayılır.
    if (!snap.exists) {
      const seed = seedTickForDate(today);
      tx.set(ref, {
        cycleTick: seed,
        currentTopicIndex: seed % TOPIC_COUNT,
        lastAdvancedDate: isSessionToday ? today : null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return;
    }

    const data = snap.data();
    if (data.lastAdvancedDate === today) return; // bugün artıq irəlilədi
    if (!isSessionToday) return;                  // sessiya/bonus günü deyil

    const nextTick = (Number(data.cycleTick) || 0) + 1;
    tx.set(ref, {
      cycleTick: nextTick,
      currentTopicIndex: nextTick % TOPIC_COUNT,
      lastAdvancedDate: today,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });
});

// Admin-only. It had NO auth at all: anyone with the URL could move the
// global topic for every learner — and because it writes cycleTick as the
// wrapped topic index, one call also rewound every cohort's course progress
// (cycleTick - startTick). No client calls it; it is a manual admin tool.
exports.advanceTopicNow = onRequest(async (req, res) => {
  setCors(res, "GET, POST");
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }
  try {
    const decoded = await verifyAuth(req);
    if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const db = admin.firestore();
  const today = bakuDateStr();
  const ref = db.collection("appConfig").doc("cycle");
  let nextTopic = 0;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    let nextTick = 0;
    const reqDay = req.body?.day ?? req.query?.day;
    const reqIndex = req.body?.topicIndex ?? req.query?.topicIndex;
    if (reqDay !== undefined && Number.isFinite(Number(reqDay))) {
      nextTick = Number(reqDay) - 1;
    } else if (reqIndex !== undefined && Number.isFinite(Number(reqIndex))) {
      nextTick = Number(reqIndex);
    } else if (!snap.exists) {
      nextTick = seedTickForDate(today) + 1;
    } else {
      nextTick = (Number(snap.data().cycleTick) || 0) + 1;
    }
    nextTopic = ((nextTick % TOPIC_COUNT) + TOPIC_COUNT) % TOPIC_COUNT;
    tx.set(ref, {
      cycleTick: nextTopic,
      currentTopicIndex: nextTopic,
      lastAdvancedDate: today,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });
  res.status(200).json({ ok: true, currentTopicIndex: nextTopic, day: nextTopic + 1 });
});

// ─── Topic Practice Reminder ──────────────────────────────────
exports.topicReminder = onSchedule({
  schedule: "0 10,15,21 * * *",
  timeZone: "Asia/Baku",
}, async () => {
  const db = admin.firestore();
  // Müəllimlər gündəlik mövzu xatırlatmalarını ALMIR: onlar tətbiqi məşq üçün
  // deyil, şagird izləmək üçün açırlar — gündə 3 push spam kimi qəbul olunurdu.
  // Müəllimə gedən yeganə bildiriş: "şagirdinizin analizi hazırdır".
  const usersSnap = await db.collection("users").get();
  const users = usersSnap.docs
    .filter((d) => d.data().role !== "teacher")
    .map(d => ({ ref: d.ref, fcmToken: d.data().fcmToken, fcmTokenFailCount: d.data().fcmTokenFailCount }));
  const tokenEntries = await getAllTokens(db, users);
  // The user documents are already in memory, so the language map costs no
  // extra read; sendPushByLang then sends one multicast per language.
  const langByUid = new Map(usersSnap.docs.map((d) => [d.id, pushLang(d.data())]));

  // A concrete question pulls far better than a bare topic name: the reader
  // can start answering it in their head before they even open the app.
  // Mövzu artıq qlobal cycle-dan gəlir (köhnə təqvim-günü formulu deyil).
  const cycleIndex = await readCycleIndex(db);
  const todayContent = DAILY_CONTENT[((cycleIndex % DAILY_CONTENT.length) + DAILY_CONTENT.length) % DAILY_CONTENT.length];
  const bakuHour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Baku", hour: "2-digit", hour12: false,
  }).format(new Date()));
  const question = getQuestionForHour(todayContent, bakuHour);

  // Data-only so the messaging SW renders it and routes the click to `url`.
  // A `notification` payload is auto-displayed by the SDK and bypasses the
  // SW's notificationclick handler.
  const { sent, removed } = await sendPushByLang(
    tokenEntries,
    (uid) => langByUid.get(uid),
    "daily_reminder",
    { topic: todayContent.topic, question },
    { type: "daily_reminder", url: "/?daily=1" },
  );

  console.log("Daily reminder complete", {
    users: usersSnap.size,
    tokens: tokenEntries.length,
    sent,
    invalidTokensRemoved: removed,
  });
});

// ─── Streak Rescue Reminder ───────────────────────────────────
// The classic retention push: anyone whose streak is alive but who hasn't
// called TODAY gets nudged in the evening — a gentle heads-up at 19:00 and an
// urgent one at 22:00. lastCallDate is written by Chat.jsx as toDateString()
// in the user's local timezone; at these Baku hours the server's UTC calendar
// date matches Baku's, so a plain toDateString() comparison holds for the
// (Azerbaijani) user base.
exports.streakReminder = onSchedule({
  schedule: "0 19,22 * * *",
  timeZone: "Asia/Baku",
}, async () => {
  const db = admin.firestore();
  const snap = await db.collection("users").where("streak", ">=", 1).get();
  const today = new Date().toDateString();

  const atRisk = snap.docs
    .map((d) => ({ ref: d.ref, ...d.data() }))
    // Müəllimlərə streak təzyiqi göndərilmir (bax topicReminder şərhi).
    .filter((u) => u.role !== "teacher")
    .filter((u) => u.lastCallDate && u.lastCallDate !== today);

  if (atRisk.length === 0) {
    console.log("[StreakReminder] nobody at risk");
    return;
  }

  const bakuHour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Baku", hour: "2-digit", hour12: false,
  }).format(new Date()));
  const urgent = bakuHour >= 21;

  let sent = 0;
  let removed = 0;
  // Messages are personalised with the streak count, so send per-user rather
  // than one shared multicast; the at-risk set is small (streak>=1 AND idle
  // today). Each user may have several devices — all get the nudge.
  for (const u of atRisk) {
    const entries = await getTokensForUser(db, u.ref.id, u.fcmToken, u.fcmTokenFailCount);
    if (!entries.length) continue;
    const streak = u.streak || 1;
    // `u` is the whole user document, so the language is free here.
    const copy = pushText(pushLang(u), urgent ? "streak_urgent" : "streak_soft", { streak });
    const { sent: s, removed: r } = await sendPush(entries, {
      ...copy, type: "streak_rescue", url: "/",
    });
    sent += s;
    removed += r;
  }

  console.log("[StreakReminder]", { atRisk: atRisk.length, sent, urgent, invalidTokensRemoved: removed });
});

// Dev aləti. Əvvəllər BÜTÜN istifadəçilərə yayımlanırdı və auth-suz idi —
// indi yalnız verilən uid-in öz cihazlarına gedir, yayım imkanı yoxdur.
// Auth: YALNIZ admin. Auth-suz olduğu müddətdə URL-i bilən hər kəs istənilən
// istifadəçiyə push göndərə, `email` ilə hesabın mövcudluğunu yoxlaya
// (enumeration) və `debug=1` ilə cihaz metadatasını (userAgent, token quyruğu,
// tarixlər) oxuya bilirdi. Alət hələ lazımdır (native Android push real cihazda
// təsdiqlənməyib), ona görə silinmir — admin ilə kilidlənir.
exports.testPush = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res, "GET, POST");
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  try {
    const decoded = await verifyAuth(req);
    if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  let uid = String(req.query.uid || (req.body && req.body.uid) || "").trim();
  const email = String(req.query.email || (req.body && req.body.email) || "").trim().toLowerCase();
  if (!uid && !email) return res.status(400).json({ error: "uid or email required" });

  const db = admin.firestore();
  if (!uid) {
    const found = await uidForEmail(email);
    if (!found) return res.status(404).json({ error: "user not found by email" });
    uid = found;
  }
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) return res.status(404).json({ error: "user not found" });
  const u = userSnap.data();
  const tokenEntries = await getTokensForUser(db, uid, u.fcmToken, u.fcmTokenFailCount);

  // debug=1 → göndərmədən token inventarını göstər (platforma, yaş, quyruq).
  if (String(req.query.debug || "") === "1") {
    const docs = await db.collection("users").doc(uid).collection("fcmTokens").get();
    return res.status(200).json({
      uid,
      subcollection: docs.docs.map((d) => ({
        id: d.id.slice(0, 8),
        platform: d.data().platform || "(yox)",
        tokenTail: String(d.data().token || "").slice(-8),
        updatedAt: d.data().updatedAt ? d.data().updatedAt.toDate().toISOString() : null,
        userAgent: String(d.data().userAgent || "").slice(0, 60),
      })),
      legacyField: u.fcmToken ? "var" : "yox",
    });
  }

  if (tokenEntries.length === 0) return res.status(200).json({ error: "no tokens for this user" });

  const { sent, failed } = await sendPush(tokenEntries, {
    title: "🛠️ SpeakLab Test Mesajı",
    body: "Bu mesaj push bildirişlərinin düzgün işlədiyini yoxlamaq üçün göndərilmişdir.",
    type: "test",
    url: "/",
  });

  res.status(200).json({ sent, failed, tokens: tokenEntries.length, platforms: tokenEntries.map((e) => e.platform) });
});

// ─── Trial / Subscription ────────────────────────────────────
const TRIAL_MINUTES = 100;
const CALL_CAP_SECONDS = 90 * 60; // 60 minutes + up to three «+10 min» (client CALL_MAX_SECONDS ilə sinxron)
const METERED_PLANS = new Set(["free", "trial"]);

// ─── Müəllim funnel-i ────────────────────────────────────────
// Müəllim qeydiyyatda "müəllim" seçmir: normal istifadəçi kimi danışır, öz AI
// analizini alır, yalnız 3 həqiqi sessiyadan sonra şagird izləmə açılır. Bu,
// heç bir yoxlama sistemi olmadan saxta müəllimlərin qarşısını alır.
const SESSION_MIN_SECONDS = 120;       // 2 dəq-dən qısa zəng sessiya sayılmır
const TEACHER_ELIGIBLE_SESSIONS = 3;   // bu qədər sessiyadan sonra kod yaratmaq açılır
const TEACHER_FREE_DAYS = 90;          // founding kohort üçün pulsuz dövr
const TEACHER_STUDENT_CAP = 30;
// Roster sətrində saxlanılan son səhv-mövzu başlıqlarının sayı. Sinif
// analitikası bu massivlərdən qurulur; sonsuz böyüməsin deyə pəncərə dardır.
const ROSTER_THEME_MEMORY = 6;
const MIN_LINK_AGE = 13;               // bundan kiçik heç bir halda bağlana bilməz
const ADULT_AGE = 18;                  // bundan kiçikdirsə valideyn razılığı tələb olunur

// Every new user starts on a 100-minute trial. Written server-side because
// subscriptionPlan/availableTrialMinutes are locked to clients by the rules.
exports.initTrialForNewUser = onDocumentCreated("users/{userId}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const data = snap.data() || {};
  if (data.subscriptionPlan) return; // already provisioned (e.g. admin-granted)
  // Keep the client's trialStartedAt only when it is a real Timestamp from the
  // last few minutes (Register writes serverTimestamp(), the same moment). The
  // rules pin it too; this is the second lock, because a future date or a
  // non-Timestamp here would stretch the free weeks (packages.trialWindow).
  const clientStart = data.trialStartedAt;
  const clientStartMs = clientStart && typeof clientStart.toMillis === "function" ? clientStart.toMillis() : null;
  const trustClientStart = clientStartMs !== null
    && clientStartMs <= Date.now() + 60 * 1000
    && clientStartMs >= Date.now() - 10 * 60 * 1000;
  await snap.ref.set({
    subscriptionPlan: "trial",
    availableTrialMinutes: TRIAL_MINUTES,
    trialGrantedAt: admin.firestore.FieldValue.serverTimestamp(),
    // trialStartedAt burada — HƏR yeni userin keçdiyi yeganə nöqtə. Əvvəllər
    // yalnız Register client-ində yazılırdı; Login-dən Google ilə girən (və ya
    // App.js user sənədini əvvəl yaradan) yeni userdə boş qalırdı və
    // pulsuz həftələr heç vaxt bitmirdi (packages.trialWindow). Client onu
    // yazmasa da (yaza da bilər — eyni an), gate indi mütləq işləyir.
    trialStartedAt: trustClientStart ? clientStart : admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
});

// Tells the admin a learner has finished the onboarding wizard, so their
// availability can be used for pairing the same day instead of whenever the
// panel is next opened. Only on CREATE: a learner editing their answers later
// shows as "Updated" in the Applicants tab, it is not worth a push.
// europe-west4 like every other Firestore trigger in this project.
exports.notifyAdminOnboarding = onDocumentCreated({ document: "onboarding/{uid}", region: "europe-west4" }, async (event) => {
  const snap = event.data;
  if (!snap) return;
  const uid = event.params.uid;
  if (uid === ADMIN_UID) return;
  const db = admin.firestore();
  let name = "";
  try {
    const u = await db.collection("users").doc(uid).get();
    name = (u.exists && u.data().name) || "";
  } catch (e) {
    console.warn("[notifyAdminOnboarding] user read failed:", e.message);
  }
  const d = snap.data() || {};
  // A newcomer is «in» from this moment (newcomers.js): the refill runs on
  // the next tick (within its hours) so a partner — or a host — is booked
  // while they may still have the app open, not at the top of the hour.
  if (d.charterAcceptedAt) await requestRefill(db).catch(() => null);
  await sendPushToUser(db, ADMIN_UID, {
    key: "admin_new_applicant",
    vars: { name, country: d.country || "", target: d.weeklyTarget || "" },
    type: "admin_new_applicant",
    url: "/admin?tab=applicants",
  });
});

// Tells the admin a learner sent something from Profile → Help & feedback
// (2026-11-19). Same path as notifyAdminOnboarding — no new channel. The push
// goes only to the admin's own devices; the text is cut short, the full
// message (and any screenshot) is in Admin → Feedback.
exports.notifyAdminFeedback = onDocumentCreated({ document: "feedback/{id}", region: "europe-west4" }, async (event) => {
  const snap = event.data;
  if (!snap) return;
  const d = snap.data() || {};
  if (d.uid === ADMIN_UID) return;
  const db = admin.firestore();
  let name = "";
  try {
    const u = await db.collection("users").doc(String(d.uid || "")).get();
    name = (u.exists && u.data().name) || "";
  } catch (e) {
    console.warn("[notifyAdminFeedback] user read failed:", e.message);
  }
  const kind = d.type === "problem" ? "Problem" : d.type === "idea" ? "Idea" : "Feedback";
  const text = String(d.text || "").replace(/\s+/g, " ").trim();
  await sendPushToUser(db, ADMIN_UID, {
    title: `${kind} from ${name || "a learner"}`,
    body: text.length > 140 ? `${text.slice(0, 137)}…` : text,
    type: "admin_feedback",
    url: "/admin?tab=feedback",
  });
});

// Bills a finished call against the caller's trial (then bonus) minutes.
// Server-authoritative: the duration is computed from the call's own timestamps,
// never taken from the client, and each participant is billed once per call.
exports.consumeTrialMinutes = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { callId } = req.body;
  if (!callId || typeof callId !== "string") return res.status(400).json({ error: "callId required" });

  const db = admin.firestore();
  const uid = decoded.uid;
  const callRef = db.collection("calls").doc(callId);
  const userRef = db.collection("users").doc(uid);
  const billedFlag = `minutesBilled_${uid}`;

  try {
    const remaining = await db.runTransaction(async (tx) => {
      const callSnap = await tx.get(callRef);
      if (!callSnap.exists) throw Object.assign(new Error("Call not found"), { httpStatus: 404 });
      const call = callSnap.data() || {};

      const participants = [call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean);
      if (!participants.includes(uid)) throw Object.assign(new Error("Not a participant"), { httpStatus: 403 });
      if (call[billedFlag]) return null; // already billed for this user — idempotent
      // Nobody to talk to = nothing to bill. Left UNflagged on purpose: the
      // doc is per pair, and a flag set here would let the pair's next real
      // call on it go unbilled.
      if (call.status === "ended" && !(await callBothJoined(db, call, (ref) => tx.get(ref)))) return null;

      const startMs = callStartMs(call);
      // An ended call bills its pinned length, clamped to the server-clock span
      // (trustedCallSeconds). "Now minus start" is only for a call still in
      // progress: used on an ended call it grew with every minute the request
      // was held back, so a two-second call billed late counted as a full
      // session toward teacherEligible.
      const elapsedSec = call.status === "ended"
        ? trustedCallSeconds(call)
        : (startMs ? Math.max(0, Math.floor((Date.now() - startMs) / 1000)) : 0);
      const billedSec = Math.min(elapsedSec, CALL_CAP_SECONDS);
      const minutes = Math.ceil(billedSec / 60);

      const userSnap = await tx.get(userRef);
      const user = userSnap.exists ? userSnap.data() : {};
      const metered = METERED_PLANS.has(user.subscriptionPlan || "free");
      // bonusMinutes is a guarded stat: spend it from the server copy.
      const mirror = await mirrorTx(tx, db, uid, user);

      tx.update(callRef, { [billedFlag]: true });

      // Müəllim funnel-i üçün sessiya sayğacı. billedSec zəngin ÖZ vaxt
      // damğalarından gəlir (client saatından yox), ona görə üç dəfə dərhal
      // qapatmaqla müəllim rolunu açmaq mümkün deyil.
      //
      // Bu blok qəsdən aşağıdakı erkən return-dən ƏVVƏLdir: return metered
      // olmayan (kurs/premium) istifadəçilər üçün işə düşür, yəni məhz founding
      // müəllim olmağa ən yaxın adamlar heç vaxt sessiya qazana bilməzdi.
      if (billedSec >= SESSION_MIN_SECONDS) {
        const done = (Number(user.completedSessions) || 0) + 1;
        tx.set(userRef, {
          completedSessions: done,
          ...(done >= TEACHER_ELIGIBLE_SESSIONS ? { teacherEligible: true } : {}),
        }, { merge: true });

        // Roster rollup: şagird müəllimə bağlıdırsa, müəllimin dashboard-u üçün
        // proqres burada denormalizə olunur — dashboard hər açılışda bütün
        // şagird sənədlərini gəzmir, hazır roster sətrini oxuyur. streak/ad
        // client-yazılan sahələrdir, hesabat üçün kifayətdir (pul qərarı yox).
        if (user.teacherId) {
          tx.set(
            db.collection("teachers").doc(user.teacherId).collection("roster").doc(uid),
            {
              displayName: user.name || "",
              completedSessions: done,
              lastActiveAt: admin.firestore.FieldValue.serverTimestamp(),
              streak: Number(user.streak) || 0,
              status: "active",
            },
            { merge: true },
          );

          // Publik tutor profilində göstərilən "koçluq dəqiqəsi". Mənbə
          // billedSec-dir, yəni zəngin öz vaxt damğaları — client saymır.
          tx.set(db.collection("users").doc(user.teacherId), {
            tutorMinutesCoached: admin.firestore.FieldValue.increment(minutes),
          }, { merge: true });
        }
      }

      if (!metered || minutes <= 0) return null; // paid plans / no-op calls: mark billed, don't decrement

      const trial = Number(user.availableTrialMinutes) || 0;
      const bonus = Number(mirror.bonusMinutes) || 0;
      const fromTrial = Math.min(trial, minutes);
      const fromBonus = Math.min(bonus, minutes - fromTrial);

      tx.set(userRef, { availableTrialMinutes: trial - fromTrial }, { merge: true });
      if (fromBonus > 0) writeMirrorTx(tx, db, uid, { ...mirror, bonusMinutes: bonus - fromBonus });
      return (trial - fromTrial) + (bonus - fromBonus);
    });

    return res.status(200).json({ ok: true, remaining });
  } catch (e) {
    return res.status(e.httpStatus || 500).json({ error: e.message });
  }
});

// ─── Server-owned leaderboard stats (userStats.js) ────────────────
// userStats/{uid} is the truth; users/{uid} carries a copy the owner can
// scribble on and guardUserDoc puts back. Every server write of a stat goes
// through mirrorTx so the mirror always exists and is complete — a partial
// mirror would make guardUserDoc delete the fields it lacks.
const statsRef = (db, uid) => db.collection("userStats").doc(uid);

// Reads (or seeds) the mirror inside a transaction. A missing mirror is
// seeded from the stats the user doc holds at that moment; `seeded` tells
// the caller it happened (see creditCallStats).
async function mirrorTx(tx, db, uid, userData) {
  const snap = await tx.get(statsRef(db, uid));
  if (snap.exists) return snap.data() || {};
  return Object.defineProperty({ ...userStatsLib.seedFrom(userData) }, "seeded", { value: true });
}

function writeMirrorTx(tx, db, uid, mirror) {
  tx.set(statsRef(db, uid), mirror);
  const copy = {};
  for (const f of userStatsLib.ENFORCED_FIELDS) {
    copy[f] = mirror[f] === undefined ? admin.firestore.FieldValue.delete() : mirror[f];
  }
  tx.set(db.collection("users").doc(uid), copy, { merge: true });
}

// A call only counts if BOTH people really asked for its voice channel.
// getAgoraToken records every token it hands out (agoraJoins, server-only);
// the call document itself is client-written, so on its own it proves nothing
// — one account could create call_<me>_<anyone>, wait an hour and "end" it.
const JOIN_WINDOW_BEFORE_MS = 30 * 60 * 1000;
const agoraJoinRef = (db, pairKey, uid) => db.collection("agoraJoins").doc(`${pairKey}_${uid}`);

// Did BOTH people take a voice token for this call? `get` is `tx.get` inside a
// transaction, a plain read outside one. A booked call's doc is written by the
// server hours ahead, so one person alone in the room (an app that joined too
// early, a partner who never came) must not turn into a "held" call.
async function callBothJoined(db, call, get = (ref) => ref.get()) {
  const people = Array.from(new Set([call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean))).slice(0, 2);
  const start = callStartMs(call);
  if (people.length < 2 || !start) return false;
  const endMs = call.endedAt?.toMillis?.() || Date.now();
  const pairKey = [...people].sort().join("_");
  const joins = await Promise.all(people.map((p) => get(agoraJoinRef(db, pairKey, p))));
  return joins.every((j) => {
    const at = j.exists ? j.data().at?.toMillis?.() : 0;
    return at && at >= start - JOIN_WINDOW_BEFORE_MS && at <= endMs + 2 * 60 * 1000;
  });
}

// Credits ONE participant's stats for a finished call. Idempotent through
// statsLedger/{callId}_{uid}_{start} (server-only), not through the call
// doc's statsApplied_ flags: participants can write the call doc, so a flag
// there could be cleared to get the same call counted again.
async function creditCallStats(db, callRef, uid, { requireJoins = true, expectedStart } = {}) {
  return db.runTransaction(async (tx) => {
    const callSnap = await tx.get(callRef);
    if (!callSnap.exists) return "no-call";
    const call = callSnap.data() || {};
    if (call.status !== "ended") return "not-ended";
    const start = callStartMs(call);
    if (!start) return "no-start";
    if (expectedStart && start !== expectedStart) return "newer-call"; // a newer call now occupies this ID
    const seconds = trustedCallSeconds(call);
    if (seconds <= 5) return "too-short";
    const endMs = call.endedAt?.toMillis?.() || Date.now();

    const ledgerRef = db.collection("statsLedger").doc(`${callRef.id}_${uid}_${start}`);
    const ledger = await tx.get(ledgerRef);
    if (ledger.exists) return "already";

    const people = Array.from(new Set([call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean))).slice(0, 2);
    if (people.length < 2 || !people.includes(uid)) return "not-participant";
    if (requireJoins && !(await callBothJoined(db, call, (ref) => tx.get(ref)))) return "no-join";

    const userRef = db.collection("users").doc(uid);
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) return "no-user";
    const user = userSnap.data() || {};
    const mirror = await mirrorTx(tx, db, uid, user);
    // First server credit for this user, and an old app build already added
    // this very call to the user doc (it sets statsApplied_ in the same
    // transaction as its own numbers): the seed includes the call, so it is
    // recorded, not added again.
    if (mirror.seeded && call[`statsApplied_${uid}`]) {
      writeMirrorTx(tx, db, uid, { ...mirror });
      tx.set(ledgerRef, { uid, callId: callRef.id, seconds, legacy: true, at: admin.firestore.FieldValue.serverTimestamp() });
      return "seeded-legacy";
    }

    const credited = userStatsLib.creditCall(mirror, seconds, endMs);
    const { stats } = userStatsLib.awardBadges(credited, {
      duration: seconds,
      hour: userStatsLib.localHour(endMs, user.timeZone),
      matchTime: typeof call.matchTimeSeconds === "number" ? call.matchTimeSeconds
        : (typeof call.matchTime === "number" ? call.matchTime : undefined),
    }, user);
    writeMirrorTx(tx, db, uid, stats);
    tx.set(ledgerRef, { uid, callId: callRef.id, seconds, at: admin.firestore.FieldValue.serverTimestamp() });
    // Still set for old app builds: their endCall skips its own (now
    // pointless) stats write when it sees this flag.
    tx.set(callRef, {
      [`statsApplied_${uid}`]: true,
      [`statsAppliedAt_${uid}`]: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    return "credited";
  });
}

// Every finished call is credited HERE, for both participants — whether or
// not a client already wrote its own numbers (those are no longer trusted and
// guardUserDoc reverts them). Also covers the old failure this trigger was
// born for: a phone killed at hangup no longer means zero stats.
// users.upcomingCall = the nearest confirmed booking (bookings.js). Every path
// that books, cancels, moves or closes a pair only writes the booking; this
// keeps the field that older app builds read in step with it, for everyone
// the booking names before or after the change.
exports.syncUpcomingCall = onDocumentWritten({ document: "bookings/{bookingId}", region: "europe-west4" }, async (event) => {
  const people = new Set([
    ...((event.data?.before?.exists && event.data.before.get("participants")) || []),
    ...((event.data?.after?.exists && event.data.after.get("participants")) || []),
  ]);
  const db = admin.firestore();
  // Someone's partner cancelled or did not come: the refill looks for a new
  // partner on the next minute tick instead of waiting for the hourly run.
  const before = event.data?.before?.exists ? (event.data.before.data() || {}) : {};
  const after = event.data?.after?.exists ? (event.data.after.data() || {}) : {};
  // A reminder stamp (sendCallReminders) changes nothing upcomingCall or the
  // package balance depend on — skip the recompute for those writes.
  if (event.data?.before?.exists && event.data?.after?.exists) {
    const { reminded: rb, ...restBefore } = before;
    const { reminded: ra, ...restAfter } = after;
    if (JSON.stringify(rb || {}) !== JSON.stringify(ra || {})
      && JSON.stringify(restBefore) === JSON.stringify(restAfter)) return;
  }
  const strandedNow = (before.status === "confirmed" && after.status === "cancelled")
    || (after.status === "done" && Object.values(after.outcome || {}).includes("partner_no_show")
      && !Object.values(before.outcome || {}).includes("partner_no_show"));
  if (strandedNow) await requestRefill(db).catch(() => null);
  for (const uid of people) {
    await bookingsLib.refreshUpcomingCall(db, uid);
    // The package balance is derived from bookings, so it moves with them.
    await refreshAccessSummary(db, uid).catch((e) => console.warn("[access] summary failed:", uid, e.message));
  }
});

// A call that rang and ended without being answered (the caller hung up, or
// the 30 s ring ran out) leaves the person called with nothing but a stale
// "is calling you" notification, or none at all if the phone was asleep.
// "calling" → "ended" with no "accepted" in between is exactly that; a decline
// goes through "rejected", so the person who pressed it is not told again.
// The push takes the ringing notification's place (same tag on both platforms)
// and opens the chat, where one tap calls back.
async function notifyMissedCall(snap, call) {
  const callerId = call.callerId;
  const receiverId = call.receiverId;
  if (!callerId || !receiverId || callerId === receiverId) return;
  if (typeof call.authoritativeDurationSec === "number" || call.connectedAt) return;
  const db = admin.firestore();
  const createdMs = call.createdAt?.toMillis?.() || 0;
  if (!await claimSlotRun(db, `missed_${snap.id}_${createdMs}`).catch(() => false)) return;
  const caller = await db.collection("users").doc(callerId).get().catch(() => null);
  const callerName = (caller && caller.exists && caller.get("name")) || call.callerName || "";
  await sendPushToUser(db, receiverId, {
    key: "missed_call", vars: { callerName }, type: "missed_call", url: `/chat/${callerId}`,
  }).catch(() => null);
}

async function stampFirstPartnerAfterCall(db, participants, callSeconds, callAtMs) {
  if ((Number(callSeconds) || 0) < partnerLedgerLib.FIRST_PARTNER_MIN_SEC) return;
  const [x, y] = participants;
  const hostUids = await newcomerHostUids(db);
  const activePartners = new Set([...ADMIN_UIDS, ...hostUids]);
  const [px, py] = await Promise.all([
    db.collection("partnerLedger").doc(x).get().catch(() => null),
    db.collection("partnerLedger").doc(y).get().catch(() => null),
  ]);
  if (px && px.exists && px.get("active") === true) activePartners.add(x);
  if (py && py.exists && py.get("active") === true) activePartners.add(y);
  const activeList = [...activePartners];

  for (const [learnerUid, partnerUid] of [[x, y], [y, x]]) {
    if (ADMIN_UIDS.includes(learnerUid) || activePartners.has(learnerUid)) continue;
    if (!activePartners.has(partnerUid)) continue;
    const learnerRef = db.collection("users").doc(learnerUid);
    const ledgerRef = db.collection("partnerLedger").doc(partnerUid);
    const refRef = ledgerRef.collection("referrals").doc(learnerUid);
    await db.runTransaction(async (tx) => {
      const lSnap = await tx.get(learnerRef);
      if (!lSnap.exists) return;
      const learner = lSnap.data() || {};
      if (!partnerLedgerLib.shouldStampFirstPartner({
        learner, partnerUid, callSeconds, activePartnerUids: activeList,
      })) return;
      const atMs = Number(callAtMs) || Date.now();
      tx.set(learnerRef, {
        firstPartnerUid: partnerUid,
        firstPartnerAt: admin.firestore.Timestamp.fromMillis(atMs),
      }, { merge: true });
      tx.set(refRef, {
        ...partnerLedgerLib.buildReferralView({
          learnerName: learner.name || "",
          callAtMs: atMs,
          joinedPackage: false,
        }),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(ledgerRef, {
        uid: partnerUid,
        referralsCount: admin.firestore.FieldValue.increment(1),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    });
  }
}

async function creditPartnerOnFirstPurchase(db, learnerUid, userData, hadPriorPackage, priceAzn, grantedBy) {
  const cfgSnap = await db.collection("appConfig").doc("partners").get().catch(() => null);
  const partnerConfig = cfgSnap && cfgSnap.exists ? (cfgSnap.data() || {}) : { payoutEnabled: false };
  const nowMs = Date.now();
  const verdict = partnerLedgerLib.evaluateFirstPurchaseCredit({
    user: userData,
    hadPriorPackage,
    priceAzn,
    partnerConfig,
    nowMs,
  });
  if (!verdict.eligible) return;

  const partnerUid = verdict.partnerUid;
  const ledgerRef = db.collection("partnerLedger").doc(partnerUid);
  const refRef = ledgerRef.collection("referrals").doc(learnerUid);
  const entryRef = ledgerRef.collection("entries").doc(`first_${learnerUid}`);
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(entryRef);
    if (existing.exists) return; // idempotent: never credit twice for the same learner
    tx.set(refRef, {
      ...partnerLedgerLib.buildReferralView({
        learnerName: userData.name || "",
        callAtMs: userData.firstPartnerAt?.toMillis?.() || nowMs,
        joinedPackage: true,
        joinedAtMs: nowMs,
      }),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    tx.set(entryRef, {
      kind: "credit",
      learnerFirstName: partnerLedgerLib.firstNameOf(userData.name || ""),
      sharePct: verdict.sharePct,
      amountAzn: verdict.amountAzn,
      pendingAzn: verdict.pendingAzn,
      status: verdict.status,
      grantedBy,
      createdAtMs: nowMs,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    tx.set(ledgerRef, {
      uid: partnerUid,
      convertedCount: admin.firestore.FieldValue.increment(1),
      ...(verdict.amountAzn > 0 ? {
        totalEarnedAzn: admin.firestore.FieldValue.increment(verdict.amountAzn),
        balanceAzn: admin.firestore.FieldValue.increment(verdict.amountAzn),
      } : {}),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

async function liftHoldsAfterCall(db, participants, callId) {
  const [x, y] = participants;
  const hostUids = await newcomerHostUids(db);
  for (const [me, peer] of [[x, y], [y, x]]) {
    const ref = db.collection("newcomerPath").doc(me);
    const snap = await ref.get();
    if (!snap.exists || snap.get("hold") !== true) continue;
    const user = await db.collection("users").doc(me).get();
    if (!newcomerHold.liftsHold({ uid: me, peerUid: peer, user: user.exists ? user.data() : {}, adminUid: ADMIN_UID, hostUids })) continue;
    await ref.set({
      hold: false, state: "done", releasedBy: "session", doneCallId: callId,
      doneAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  }
}

exports.reconcileCallStats = onDocumentWritten({ document: "calls/{callId}", region: "europe-west4" }, async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const call = after.data() || {};
  const before = event.data?.before?.exists ? (event.data.before.data() || {}) : {};
  if (before.status === "calling" && call.status === "ended") await notifyMissedCall(after, call);
  if (call.status !== "ended") return;
  if (typeof call.authoritativeDurationSec !== "number") return;
  if (trustedCallSeconds(call) <= 5) return;

  const participants = Array.from(new Set(
    [call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean),
  )).slice(0, 2);
  if (participants.length < 2) return;

  const db = admin.firestore();
  // Asked once for both people: practice, attendance and the post-call chat
  // all need the same answer.
  const joined = await callBothJoined(db, call);
  const failures = [];
  for (const uid of participants) {
    try { await recordCallPractice(db, after.id, call, uid, { joined }); }
    catch (e) { failures.push(e); }
    try {
      const outcome = await creditCallStats(db, after.ref, uid, { expectedStart: callStartMs(call) });
      if (outcome === "no-join") console.warn("[reconcileCallStats] not credited, no voice join:", after.id, uid);
      if (outcome === "credited") {
        await featureFlagsLib.recordFunnelMilestone(
          db, uid, "first_call_completed",
          { callId: after.id, seconds: trustedCallSeconds(call) },
          () => admin.firestore.FieldValue.serverTimestamp(),
        );
      }
    } catch (e) {
      console.error("[reconcileCallStats] failed for", uid, e.message);
      failures.push(e);
    }
  }
  // The teacher session happened (newcomerHold.js): a held learner who spoke
  // ≥ 2 min with a host, the admin or their own teacher goes back into
  // ordinary pairing. Its failure never retries the crediting above.
  if (joined && trustedCallSeconds(call) >= ATTENDED_MIN_SECONDS) {
    await liftHoldsAfterCall(db, participants, after.id).catch((e) => console.warn("[reconcileCallStats] hold lift failed:", e.message));
  }
  if (joined && trustedCallSeconds(call) >= partnerLedgerLib.FIRST_PARTNER_MIN_SEC) {
    await stampFirstPartnerAfterCall(db, participants, trustedCallSeconds(call), callStartMs(call))
      .catch((e) => console.warn("[reconcileCallStats] firstPartner stamp failed:", e.message));
  }
  // One line for the admin's activity view. Its failure never retries the
  // crediting above (the line is a view, the credit is the record).
  try { await callLogLib.writeCallLog(db, { callId: after.id, call, participants, joined }); }
  catch (e) { console.error("[reconcileCallStats] call log failed:", after.id, e.message); }
  // Two people who really talked can find each other again: the chat thread
  // appears on both sides without either of them typing first.
  if (joined && trustedCallSeconds(call) >= ATTENDED_MIN_SECONDS) {
    try { await ensurePostCallChat(db, participants, trustedCallSeconds(call)); }
    catch (e) { console.error("[reconcileCallStats] post-call chat failed:", after.id, e.message); failures.push(e); }
  }
  if (failures.length) throw failures[0]; // surface errors after crediting the unaffected participant
});

// Admin tool: credits finished calls nobody has credited yet. Skips the
// voice-join proof (calls from before the join log existed have none) — the
// ledger still stops anything being counted twice.
exports.backfillMissingCallStats = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "Forbidden" });

  const db = admin.firestore();
  const snap = await db.collection("calls").where("status", "==", "ended").get();

  let scanned = 0;
  let fixed = 0;
  const fixedDetails = [];
  for (const docSnap of snap.docs) {
    scanned++;
    const call = docSnap.data() || {};
    if (trustedCallSeconds(call) <= 5) continue;
    const participants = Array.from(new Set(
      [call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean),
    )).slice(0, 2);
    if (participants.length < 2) continue;
    for (const uid of participants) {
      // Already counted by the old client/server code (the flag predates the
      // ledger) — without the join proof this is the only thing telling us.
      if (call[`statsApplied_${uid}`]) continue;
      try {
        if (await creditCallStats(db, docSnap.ref, uid, { requireJoins: false }) === "credited") {
          fixed++;
          fixedDetails.push({ callId: docSnap.id, uid, minutes: trustedCallSeconds(call) / 60 });
        }
      } catch (e) {
        console.error("[backfillMissingCallStats] failed for", docSnap.id, uid, e.message);
      }
    }
  }

  return res.status(200).json({ ok: true, scanned, fixed, fixedDetails });
});

// One-time admin action: put every pre-existing user who has no plan yet onto
// the trial. Skips users who already have a plan or are premium, so it is safe
// to run more than once.
exports.backfillTrials = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "Forbidden" });

  const db = admin.firestore();
  const snap = await db.collection("users").get();
  let granted = 0;
  let batch = db.batch();
  let ops = 0;
  for (const d of snap.docs) {
    const u = d.data() || {};
    if (u.subscriptionPlan || u.isPremium) continue;
    batch.set(d.ref, {
      subscriptionPlan: "trial",
      availableTrialMinutes: TRIAL_MINUTES,
      trialGrantedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    granted++;
    ops++;
    if (ops >= 400) { await batch.commit(); batch = db.batch(); ops = 0; }
  }
  if (ops > 0) await batch.commit();

  return res.status(200).json({ ok: true, granted, total: snap.size });
});

// ─── Kurs kodu ilə aktivləşdirmə (server-side) ─────────────────
// Kohort sənədində kodu tapır, statusu/limiti yoxlayır, useri KURS moduna
// keçirir və startTick-i (o andakı cycleTick) BİR DƏFƏ yazır. Bütün yoxlama
// serverdə — client-side yoxlama yoxdur.
exports.redeemCode = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const code = String((req.body && req.body.code) || "").trim().toUpperCase();
  if (code.length < 4 || code.length > 40) {
    return res.status(400).json({ error: "invalid_code" });
  }

  try {
    await enforceRateLimit(decoded.uid, "redeemCode", 10, 60 * 60 * 1000);
  } catch (e) {
    return res.status(e.httpStatus || 429).json({ error: "rate_limited" });
  }

  const db = admin.firestore();
  const q = await db.collection("cohorts").where("code", "==", code).limit(1).get();
  if (q.empty) return res.status(404).json({ error: "code_not_found" });
  const cohortRef = q.docs[0].ref;

  try {
    const result = await db.runTransaction(async (tx) => {
      // Bütün oxumalar yazmalardan əvvəl.
      const cohortSnap = await tx.get(cohortRef);
      const cohort = cohortSnap.data() || {};
      const userRef = db.collection("users").doc(decoded.uid);
      const userSnap = await tx.get(userRef);
      const u = userSnap.data() || {};

      if (cohort.status && cohort.status !== "active") return { error: "code_inactive" };

      // İdempotent — user artıq bu axının bir mərhələsindədirsə heç nə əlavə
      // etmə, sadəcə mövcud vəziyyəti qaytar (double-count olmasın).
      if (u.mode === "course" && Number.isFinite(u.startTick)) {
        return { alreadyActive: true, cohortId: cohortRef.id };
      }
      const alreadyWaiting = u.cohortStatus === "pending" || u.cohortStatus === "accepted";
      if (alreadyWaiting && u.cohortId === cohortRef.id) {
        return { alreadyApplied: true, cohortId: cohortRef.id, status: u.cohortStatus };
      }
      // BAŞQA kohortda gözləyir: keçidə icazə vermirik. Əks halda köhnə kohortun
      // pendingCount-u azalmadan qalır (kabus sayğac) — bir anda bir müraciət.
      if (alreadyWaiting && u.cohortId && u.cohortId !== cohortRef.id) {
        return { error: "already_applied_elsewhere" };
      }

      // maxUses = ümumi yer: gözləyənlər (pending+accepted) + aktiv üzvlər.
      const maxUses = Number(cohort.maxUses) || 0;
      const seats = (Number(cohort.pendingCount) || 0) + (Number(cohort.memberCount) || 0);
      if (maxUses > 0 && seats >= maxUses) return { error: "code_exhausted" };

      // Müraciət — kurs/premium AKTİVLƏŞMİR. Admin qəbul edib sonra başladır.
      tx.set(userRef, {
        cohortId: cohortRef.id,
        cohortStatus: "pending",
        cohortAppliedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.update(cohortRef, { pendingCount: admin.firestore.FieldValue.increment(1) });
      return { applied: true, cohortId: cohortRef.id, status: "pending" };
    });

    if (result.error) {
      const map = { code_inactive: 400, code_exhausted: 409, already_applied_elsewhere: 409 };
      return res.status(map[result.error] || 400).json({ error: result.error });
    }
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    console.error("[redeemCode]", e);
    return res.status(500).json({ error: "redeem_failed" });
  }
});

// ─── Kohortu Başlat (yalnız admin) ─────────────────────────────
// Admin "başlat" deyəndə həmin kohortun BÜTÜN qəbul edilmiş (accepted)
// üzvlərini eyni anda, ortaq startTick ilə aktivləşdirir: kurs + premium.
// Beləcə kursun "başlanğıc günü" adminin əlindədir; user yalnız müraciət edir.
exports.startCohort = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });

  const cohortId = String((req.body && req.body.cohortId) || "").trim();
  if (!cohortId) return res.status(400).json({ error: "cohortId_required" });

  const db = admin.firestore();
  try {
    // Ortaq startTick — cycle sənədi yoxdursa toxumla.
    const cycleRef = db.collection("appConfig").doc("cycle");
    const cycleSnap = await cycleRef.get();
    let startTick;
    if (cycleSnap.exists && Number.isFinite(cycleSnap.data().cycleTick)) {
      startTick = Number(cycleSnap.data().cycleTick);
    } else {
      startTick = seedTickForDate(bakuDateStr());
      await cycleRef.set({
        cycleTick: startTick,
        currentTopicIndex: startTick % TOPIC_COUNT,
        lastAdvancedDate: null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    // Kohortun üzvlərini bir sorğu ilə çək, accepted olanları yaddaşda süz
    // (cohortId+cohortStatus kompozit indeks tələb etməsin — kohortlar kiçikdir).
    const all = await db.collection("users").where("cohortId", "==", cohortId).get();
    const acceptedDocs = all.docs.filter((d) => d.data().cohortStatus === "accepted");
    if (acceptedDocs.length === 0) {
      return res.status(200).json({ ok: true, started: 0, startTick });
    }

    let started = 0;
    for (let i = 0; i < acceptedDocs.length; i += 400) {
      const batch = db.batch();
      acceptedDocs.slice(i, i + 400).forEach((d) => {
        batch.set(d.ref, {
          mode: "course",
          startTick,
          cohortStatus: "active",
          subscriptionPlan: "unlimited",
          isPremium: true,
          premiumSince: admin.firestore.FieldValue.serverTimestamp(),
          premiumPlan: "course",
          courseActivatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
      });
      await batch.commit();
      started += Math.min(400, acceptedDocs.length - i);
    }

    await db.collection("cohorts").doc(cohortId).set({
      startedAt: admin.firestore.FieldValue.serverTimestamp(),
      startTick,
      memberCount: admin.firestore.FieldValue.increment(started),
      pendingCount: admin.firestore.FieldValue.increment(-started),
    }, { merge: true });

    return res.status(200).json({ ok: true, started, startTick });
  } catch (e) {
    console.error("[startCohort]", e);
    return res.status(500).json({ error: "start_failed" });
  }
});

// ─── Individual lessons (Preply / Google Meet) ─────────────────
// The roster row and the two student counters a new teacher link writes —
// shared by the teacher code (claimTeacherCode) and the admin adding a student
// to their own lessons (teacherLesson "start"). users.teacherId itself is
// written by the caller, which knows what else goes on that doc.
function addToTeacherRosterTx(tx, db, teacherId, uid, user, now) {
  const teacherRef = db.collection("teachers").doc(teacherId);
  tx.set(teacherRef.collection("roster").doc(uid), {
    displayName: user.name || "",
    level: user.level || null,
    joinedAt: now,
    status: "active",
    // Sonrakı fazada rollup writer dolduracaq.
    lastActiveAt: null,
    streak: 0,
    sessionsLast7: 0,
  });
  tx.set(teacherRef, { studentCount: admin.firestore.FieldValue.increment(1) }, { merge: true });
  // studentCount teachers/{tid}-dədir, o sənəd isə yalnız sahibinə oxunandır.
  // Publik tutor profilində şagird sayını göstərmək üçün users/{tid}-ə güzgü
  // saxlanılır — profil ekranı o sənədi onsuz da yükləyir.
  tx.set(db.collection("users").doc(teacherId), {
    tutorStudentCount: admin.firestore.FieldValue.increment(1),
  }, { merge: true });
}

// A teacher's student (users.teacherId, linked with the teacher code) gets an
// enrolment — tutorStudents/{uid}: level, package, platform, link — and their
// own lessons, one doc each with its own date: tutorLessons/{id}. A lesson can
// be moved or cancelled on its own; only held lessons use the package. Every
// write comes through teacherLesson (the student's teacher or the admin), so a
// learner can never mark a lesson held — the homework hangs off it.
//
// Marking a lesson held numbers the held lessons by date (tutorLessons.js) and
// builds homework/{lessonId}: the topic steps (client) + a personal half from
// the learner's own call analyses since the previous held lesson (or the last
// 14 days for the first), see homeworkBuilder.js. Undo hides the homework, never
// deletes it, so a slip never erases work the learner already did.
const HOMEWORK_FIRST_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const TUTOR_LEVELS = ["A2", "B1"];
const TUTOR_PLATFORMS = ["preply", "meet"];
// Starting lessons (or a bigger package) keeps the app open past the trial.
// Only the admin or a verified teacher grants it — `role: teacher` is chosen
// by the user at sign-up, so it alone must not hand out free access.
const TUTOR_ACCESS_DAYS = 90;

// A learner's analyses since `sinceMs`, newest first (at most 10 — the same
// window and cap the homework uses, so brief and homework agree).
async function recentAnalyses(db, uid, sinceMs) {
  const snap = await db.collection("callAnalysis")
    .where("userId", "==", uid).orderBy("timestamp", "desc").limit(10).get()
    .catch(() => null);
  return (snap ? snap.docs.map((d) => d.data()) : [])
    .filter((a) => a.timestamp && typeof a.timestamp.toMillis === "function" && a.timestamp.toMillis() >= sinceMs);
}

async function studentLessons(db, uid) {
  return (await db.collection("tutorLessons").where("uid", "==", uid).get())
    .docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }))
    .sort((a, b) => tutorLessons.atMs(a) - tutorLessons.atMs(b));
}

// Renumber the held lessons and build or hide the homework of `lessonId`.
async function syncLessonHomework(db, uid, lessonId, held, level) {
  const lessons = await studentLessons(db, uid);
  const numbers = tutorLessons.numberHeld(lessons);
  const batch = db.batch();
  for (const l of lessons) {
    const n = numbers.get(l.id) || null;
    if ((l.n || null) !== n) batch.set(l.ref, { n }, { merge: true });
    if (n && l.id !== lessonId) batch.set(db.collection("homework").doc(l.id), { n }, { merge: true });
  }
  const hwRef = db.collection("homework").doc(lessonId);
  if (!held) {
    batch.set(hwRef, { hidden: true }, { merge: true });
    await batch.commit();
    return { hidden: true };
  }
  const lesson = lessons.find((l) => l.id === lessonId);
  const n = numbers.get(lessonId);
  const prev = lessons.filter((l) => numbers.get(l.id) === n - 1)[0];
  const sinceMs = prev ? tutorLessons.atMs(prev) : Date.now() - HOMEWORK_FIRST_WINDOW_MS;
  const analyses = await recentAnalyses(db, uid, sinceMs);
  batch.set(hwRef, {
    uid,
    teacherId: lesson.teacherId,
    lessonId,
    n,
    topicIndex: lesson.topicIndex,
    level: level || null,
    personal: homeworkBuilder.buildPersonal(analyses),
    hidden: false,
    openedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  await batch.commit();
  return { built: true, n };
}

function cleanLink(v) {
  const s = String(v || "").trim();
  return /^https:\/\/[^\s"<>]{3,200}$/.test(s) ? s : "";
}

//   { action: "start",  uid, level, packageSize, platform, link }
//   { action: "update", uid, level?, packageSize?, platform?, link?, active? }
//   { action: "plan",   uid, days: [0-6], time: "HH:MM", from: "YYYY-MM-DD", count }
//   { action: "add",    uid, date, time, topicIndex? }
//   { action: "move",   lessonId, date, time }
//   { action: "cancel", lessonId, by: "student" | "teacher" }
//   { action: "restore" | "remove", lessonId }      (planned/cancelled only)
//   { action: "topic",  lessonId, topicIndex }
//   { action: "held",   lessonId, held: bool }
// Dates and times are Baku wall clock.
exports.teacherLesson = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const body = req.body || {};
  const action = String(body.action || "");
  const ACTIONS = ["start", "update", "plan", "add", "move", "cancel", "restore", "remove", "topic", "held"];
  if (!ACTIONS.includes(action)) return res.status(400).json({ error: "bad_action" });
  const db = admin.firestore();
  const isAdmin = isAdminToken(decoded);
  const now = admin.firestore.FieldValue.serverTimestamp();

  try {
    // Who the lesson is for: named directly, or through the lesson.
    let lessonSnap = null;
    let uid = String(body.uid || "").trim();
    if (body.lessonId) {
      lessonSnap = await db.collection("tutorLessons").doc(String(body.lessonId)).get();
      if (!lessonSnap.exists) return res.status(404).json({ error: "lesson_not_found" });
      uid = lessonSnap.get("uid");
    }
    if (!uid) return res.status(400).json({ error: "bad_request" });

    let studentSnap = await db.collection("users").doc(uid).get();
    if (!studentSnap.exists) return res.status(404).json({ error: "student_not_found" });
    const teacherId = studentSnap.get("teacherId") || (isAdmin ? ADMIN_UID : null);
    if (!isAdmin && teacherId !== decoded.uid) return res.status(403).json({ error: "forbidden" });

    // The admin teaches some learners themselves and adds them here directly,
    // without the teacher code: starting lessons for a learner who has no
    // teacher links them to the admin, exactly as a claimed code would (the
    // roster row, the counters, users.teacherId), so they appear on the
    // teacher dashboard. Other teachers still need the code or an accepted
    // invite — that is the learner's consent to a teacher seeing their
    // analyses; the admin can read those anyway.
    if (isAdmin && action === "start" && !studentSnap.get("teacherId") && uid !== ADMIN_UID) {
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(studentSnap.ref);
        if (fresh.get("teacherId")) return;
        tx.set(studentSnap.ref, { teacherId: ADMIN_UID, teacherLinkedAt: now }, { merge: true });
        addToTeacherRosterTx(tx, db, ADMIN_UID, uid, fresh.data() || {}, now);
      });
      studentSnap = await studentSnap.ref.get();
    }

    const enrolRef = db.collection("tutorStudents").doc(uid);
    const enrolSnap = await enrolRef.get();
    const enrol = enrolSnap.exists ? enrolSnap.data() : null;

    const canGrant = isAdmin || (await db.collection("users").doc(decoded.uid).get()).get("teacherVerified") === true;
    const grantAccess = async () => {
      if (!canGrant) return;
      const until = Date.now() + TUTOR_ACCESS_DAYS * 24 * 60 * 60 * 1000;
      const cur = studentSnap.get("freeAccessUntil");
      const curMs = cur && typeof cur.toMillis === "function" ? cur.toMillis() : 0;
      if (curMs < until) {
        await studentSnap.ref.set({ freeAccessUntil: admin.firestore.Timestamp.fromMillis(until) }, { merge: true });
      }
    };

    if (action === "start" || action === "update") {
      const patch = {};
      if (action === "start" || body.level !== undefined) {
        if (!TUTOR_LEVELS.includes(body.level)) return res.status(400).json({ error: "bad_level" });
        patch.level = body.level;
      }
      if (action === "start" || body.packageSize !== undefined) {
        const size = Math.round(Number(body.packageSize));
        if (!(size >= 1 && size <= 200)) return res.status(400).json({ error: "bad_package" });
        patch.packageSize = size;
      }
      if (action === "start" || body.platform !== undefined) {
        if (!TUTOR_PLATFORMS.includes(body.platform)) return res.status(400).json({ error: "bad_platform" });
        patch.platform = body.platform;
      }
      if (action === "start" || body.link !== undefined) patch.link = cleanLink(body.link);
      if (action === "start") {
        Object.assign(patch, { uid, teacherId, active: true });
        if (!enrol) patch.startedAt = now;
      } else {
        if (!enrol) return res.status(409).json({ error: "not_started" });
        if (body.active !== undefined) patch.active = body.active === true;
      }
      await enrolRef.set({ ...patch, updatedAt: now, updatedBy: decoded.uid }, { merge: true });
      if (action === "start" || (patch.packageSize && patch.packageSize > (enrol?.packageSize || 0)) || patch.active === true) {
        await grantAccess();
      }
      return res.status(200).json({ ok: true });
    }

    if (!enrol || enrol.active === false) return res.status(409).json({ error: "not_started" });
    const lessonBase = (atMs, topicIndex) => ({
      uid,
      teacherId,
      at: admin.firestore.Timestamp.fromMillis(atMs),
      status: "planned",
      topicIndex,
      platform: enrol.platform || "preply",
      link: enrol.link || "",
      n: null,
      movedCount: 0,
      createdAt: now,
      updatedAt: now,
      updatedBy: decoded.uid,
    });
    const validTopic = (t) => Number.isInteger(t) && t >= 0 && t < TOPIC_COUNT;

    if (action === "plan" || action === "add") {
      const existing = await studentLessons(db, uid);
      const live = existing.filter((l) => l.status !== "cancelled");
      const taken = new Set(live.map((l) => tutorLessons.atMs(l)));
      let dates;
      if (action === "plan") {
        dates = tutorLessons.weeklyDates({
          days: body.days, time: body.time, from: body.from, count: body.count, notBeforeMs: Date.now(),
        });
      } else {
        const at = tutorLessons.bakuMs(body.date, body.time);
        dates = at && at > Date.now() - 24 * 60 * 60 * 1000 ? [at] : [];
      }
      dates = dates.filter((ms) => !taken.has(ms));
      if (dates.length === 0) return res.status(400).json({ error: "no_dates" });
      if (live.filter((l) => l.status === "planned").length + dates.length > 60) {
        return res.status(400).json({ error: "too_many" });
      }
      const topics = tutorLessons.suggestTopics(live.map((l) => l.topicIndex), dates.length, TOPIC_COUNT);
      if (action === "add" && validTopic(body.topicIndex)) topics[0] = body.topicIndex;
      const batch = db.batch();
      dates.forEach((ms, i) => batch.set(db.collection("tutorLessons").doc(), lessonBase(ms, topics[i])));
      await batch.commit();
      return res.status(200).json({ ok: true, created: dates.length });
    }

    // Everything below acts on one lesson.
    if (!lessonSnap) return res.status(400).json({ error: "bad_request" });
    const lesson = lessonSnap.data();
    const ref = lessonSnap.ref;
    const stamp = { updatedAt: now, updatedBy: decoded.uid };

    if (action === "move") {
      if (lesson.status !== "planned") return res.status(409).json({ error: "not_planned" });
      const at = tutorLessons.bakuMs(body.date, body.time);
      if (!at) return res.status(400).json({ error: "bad_time" });
      await ref.set({
        ...stamp,
        at: admin.firestore.Timestamp.fromMillis(at),
        movedFrom: lesson.at || null,
        movedCount: (Number(lesson.movedCount) || 0) + 1,
      }, { merge: true });
      return res.status(200).json({ ok: true });
    }
    if (action === "cancel") {
      if (lesson.status !== "planned") return res.status(409).json({ error: "not_planned" });
      const by = body.by === "teacher" ? "teacher" : "student";
      await ref.set({ ...stamp, status: "cancelled", cancelledBy: by, cancelledAt: now }, { merge: true });
      return res.status(200).json({ ok: true });
    }
    if (action === "restore") {
      if (lesson.status !== "cancelled") return res.status(409).json({ error: "not_cancelled" });
      await ref.set({ ...stamp, status: "planned", cancelledBy: null, cancelledAt: null }, { merge: true });
      return res.status(200).json({ ok: true });
    }
    if (action === "remove") {
      // Only a lesson that never happened: planned by mistake, or cancelled.
      if (lesson.status === "held") return res.status(409).json({ error: "held" });
      await ref.delete();
      return res.status(200).json({ ok: true });
    }
    if (action === "topic") {
      const topicIndex = Number(body.topicIndex);
      if (!validTopic(topicIndex)) return res.status(400).json({ error: "bad_topic" });
      if (lesson.status !== "planned") return res.status(409).json({ error: "not_planned" });
      await ref.set({ ...stamp, topicIndex }, { merge: true });
      return res.status(200).json({ ok: true });
    }

    // held
    const held = body.held === true;
    if (held && lesson.status !== "planned") return res.status(409).json({ error: "not_planned" });
    if (!held && lesson.status !== "held") return res.status(409).json({ error: "not_held" });
    if (held && !validTopic(lesson.topicIndex)) return res.status(409).json({ error: "topic_required" });
    if (held && tutorLessons.atMs(lesson) > Date.now() + 60 * 60 * 1000) return res.status(409).json({ error: "not_yet" });
    await ref.set({ ...stamp, status: held ? "held" : "planned", heldAt: held ? now : null }, { merge: true });
    const homework = await syncLessonHomework(db, uid, ref.id, held, enrol.level);
    return res.status(200).json({ ok: true, homework });
  } catch (e) {
    console.error("[teacherLesson]", e);
    return res.status(500).json({ error: "lesson_failed" });
  }
});

// ─── The student brief (teacher, before a lesson) ─────────────
// What this learner got wrong in their own calls since their last held
// lesson, the words they kept reaching for, and how far that lesson's homework
// got. Counted on the server (classBrief.js) so the brief reads exactly the
// window the homework used, and never exposes more than counts, short
// examples and homework progress.
exports.teacherStudentBrief = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const uid = String((req.body && req.body.uid) || "").trim();
  if (!uid) return res.status(400).json({ error: "bad_request" });
  try {
    await enforceRateLimit(decoded.uid, "teacherStudentBrief", 60, 60 * 60 * 1000);
  } catch (e) {
    return res.status(e.httpStatus || 429).json({ error: "rate_limited" });
  }

  const db = admin.firestore();
  try {
    const studentSnap = await db.collection("users").doc(uid).get();
    if (!studentSnap.exists) return res.status(404).json({ error: "student_not_found" });
    if (!isAdminToken(decoded) && studentSnap.get("teacherId") !== decoded.uid) return res.status(403).json({ error: "forbidden" });

    const lessons = await studentLessons(db, uid);
    const last = lessons.filter((l) => l.status === "held").pop() || null;
    const sinceMs = last ? tutorLessons.atMs(last) : Date.now() - HOMEWORK_FIRST_WINDOW_MS;
    // The coming lesson, for the printable sheet's plan: the first planned one
    // from now on, numbered like the timetable does (earlier lessons that were
    // not cancelled + 1).
    const nowMs = Date.now();
    const nextIdx = lessons.findIndex((l) => l.status === "planned" && tutorLessons.atMs(l) >= nowMs);
    const next = nextIdx >= 0 ? lessons[nextIdx] : null;
    const [analyses, hwSnap] = await Promise.all([
      recentAnalyses(db, uid, sinceMs),
      last ? db.collection("homework").doc(last.id).get() : Promise.resolve(null),
    ]);
    return res.status(200).json({
      ok: true,
      sinceMs,
      lastLesson: last ? { n: last.n, topicIndex: last.topicIndex } : null,
      nextLesson: next ? {
        n: lessons.slice(0, nextIdx).filter((l) => l.status !== "cancelled").length + 1,
        topicIndex: Number.isInteger(next.topicIndex) ? next.topicIndex : null,
        atMs: tutorLessons.atMs(next),
      } : null,
      // The same personal half a held lesson's homework gets (same window),
      // so the printed sheet and the in-app homework ask the same things.
      personal: homeworkBuilder.buildPersonal(analyses),
      ...classBrief.buildStudentBrief({
        uid,
        name: studentSnap.get("name") || studentSnap.get("displayName") || "",
        analyses,
        homework: hwSnap && hwSnap.exists ? hwSnap.data() : null,
      }),
    });
  } catch (e) {
    console.error("[teacherStudentBrief]", e);
    return res.status(500).json({ error: "brief_failed" });
  }
});

// ─── The Julian story, one shared episode per level ────────────
// storyChapters/{level}_{n}: episode n of the bible (storyBible.js) for every
// student of that level (A2, B1), read BEFORE their n-th lesson. Written once
// (DeepSeek, agreeing with the level's earlier episodes) and approved once;
// learners with individual lessons see only approved episodes (rules). Audio is
// made once with Deepgram and kept in Storage, so a learner's play costs
// nothing. Only the admin or a verified teacher writes and approves — what is
// approved here is read by every student of the level.
//   { level, n, action: "generate" | "approve" }
const STORY_VOICE_NARRATOR = "aura-2-thalia-en";
const STORY_VOICE_LISTENING = "aura-2-apollo-en";

async function storyTtsPart(text, voice) {
  return fetchWithTimeout(`https://api.deepgram.com/v1/speak?model=${voice}`, {
    method: "POST",
    headers: { "Authorization": `Token ${DEEPGRAM_API_KEY.value()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  }, 60000, "Deepgram TTS");
}

async function storyTts(text, voice) {
  const buffers = [];
  for (const part of storyChapter.splitForTts(text)) {
    let r = await storyTtsPart(part, voice);
    // An unknown voice must not lose the chapter: fall back to the narrator.
    if (!r.ok && voice !== STORY_VOICE_NARRATOR) r = await storyTtsPart(part, STORY_VOICE_NARRATOR);
    if (!r.ok) throw new Error("tts_failed " + r.status);
    buffers.push(Buffer.from(await r.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

async function saveStoryAudio(path, buffer) {
  const bucket = admin.storage().bucket();
  const token = require("crypto").randomUUID();
  await bucket.file(path).save(buffer, {
    resumable: false,
    metadata: {
      contentType: "audio/mpeg",
      cacheControl: "public, max-age=31536000",
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  // Local verification runs against the Storage emulator, which serves the same path.
  const origin = process.env.FIREBASE_STORAGE_EMULATOR_HOST
    ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}` : "https://firebasestorage.googleapis.com";
  return `${origin}/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

exports.teacherStory = onRequest({ secrets: [DEEPSEEK_API_KEY, DEEPGRAM_API_KEY], timeoutSeconds: 300, memory: "512MiB" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const body = req.body || {};
  const level = String(body.level || "");
  const n = Number(body.n);
  const action = String(body.action || "");
  if (!storyChapter.LEVELS.includes(level) || !Number.isInteger(n) || n < 1 || n > storyChapter.MAX_EPISODES) {
    return res.status(400).json({ error: "bad_request" });
  }
  if (action !== "generate" && action !== "approve") return res.status(400).json({ error: "bad_action" });

  const db = admin.firestore();
  if (!isAdminToken(decoded)) {
    const me = await db.collection("users").doc(decoded.uid).get();
    if (me.get("teacherVerified") !== true) return res.status(403).json({ error: "forbidden" });
  }
  const ref = db.collection("storyChapters").doc(`${level}_${n}`);

  if (action === "approve") {
    const cur = await ref.get();
    if (!cur.exists || cur.get("status") !== "draft") return res.status(409).json({ error: "nothing_to_approve" });
    await ref.set({ status: "approved", approvedAt: admin.firestore.FieldValue.serverTimestamp(), approvedBy: decoded.uid }, { merge: true });
    return res.status(200).json({ ok: true });
  }

  // generate
  try {
    await enforceRateLimit(decoded.uid, "teacherStory", 20, 60 * 60 * 1000);
  } catch (e) {
    return res.status(e.httpStatus || 429).json({ error: "rate_limited" });
  }

  // One writer at a time per episode; an approved episode is never rewritten
  // under the learners' feet.
  const claimed = await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    const st = cur.exists ? cur.get("status") : null;
    if (st === "approved") return "approved";
    const started = cur.exists ? cur.get("startedAt") : null;
    const startedMs = started && typeof started.toMillis === "function" ? started.toMillis() : 0;
    if (st === "generating" && Date.now() - startedMs < 5 * 60 * 1000) return "busy";
    tx.set(ref, {
      level, n, status: "generating",
      startedAt: admin.firestore.FieldValue.serverTimestamp(), error: null,
    }, { merge: true });
    return "ok";
  });
  if (claimed !== "ok") return res.status(409).json({ error: claimed === "approved" ? "already_approved" : "busy" });

  try {
    const prevSnap = await db.collection("storyChapters").where("level", "==", level).get();
    const previous = prevSnap.docs.map((d) => d.data())
      .filter((c) => c.n < n && c.summary && (c.status === "approved" || c.status === "draft"))
      .sort((a, b) => a.n - b.n)
      .map((c) => ({ n: c.n, title: c.title, summary: c.summary }));
    const prompt = storyChapter.buildChapterPrompt({ n, level, previous });

    let chapter = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const draft = storyChapter.normalizeChapter(await callDeepSeekChat(prompt, 4000), { n, level });
        if (!chapter || draft.words > chapter.words) chapter = draft;
        if (storyChapter.longEnough(chapter)) break;
      } catch (e) { lastErr = e; }
    }
    if (!chapter) throw lastErr || new Error("chapter_failed");

    const base = `story/${level}/${n}/${Date.now()}`;
    const listeningUrl = await saveStoryAudio(`${base}/listening.mp3`, await storyTts(chapter.listening.text, STORY_VOICE_LISTENING));
    const readingUrl = await saveStoryAudio(`${base}/reading.mp3`, await storyTts(chapter.reading, STORY_VOICE_NARRATOR));
    const dictation = [];
    for (let i = 0; i < chapter.dictation.length; i++) {
      const text = chapter.dictation[i];
      dictation.push({ text, audioUrl: await saveStoryAudio(`${base}/dictation-${i + 1}.mp3`, await storyTts(text, STORY_VOICE_NARRATOR)) });
    }

    await ref.set({
      ...chapter,
      listening: { ...chapter.listening, audioUrl: listeningUrl },
      readingAudioUrl: readingUrl,
      dictation,
      status: "draft",
      generatedAt: admin.firestore.FieldValue.serverTimestamp(),
      generatedBy: decoded.uid,
    }, { merge: true });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("[teacherStory]", e.message);
    await ref.set({ status: "failed", error: String(e.message || "failed").slice(0, 200) }, { merge: true }).catch(() => {});
    return res.status(502).json({ error: "generation_failed" });
  }
});

// ─── Kurs tamamlanmasını təsdiqlə (28/28) ──────────────────────
// Client lokal olaraq topicsCompleted>=28 aşkarlayanda çağırır; server
// cycleTick - startTick ilə YENİDƏN yoxlayır (client-ə etibar etmir), sonra
// courseCompletedAt + freeAccessUntil (+6 ay) yazır. Bir dəfəlik, per-user
// cron olmadan.
exports.claimCourseCompletion = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const db = admin.firestore();
  try {
    const result = await db.runTransaction(async (tx) => {
      const userRef = db.collection("users").doc(decoded.uid);
      const userSnap = await tx.get(userRef);
      const u = userSnap.data() || {};
      const cycleSnap = await tx.get(db.collection("appConfig").doc("cycle"));

      if (u.mode !== "course" || !Number.isFinite(u.startTick)) return { error: "not_course" };
      if (u.courseCompletedAt) return { alreadyClaimed: true };

      const tick = cycleSnap.exists ? Number(cycleSnap.data().cycleTick) : NaN;
      if (!Number.isFinite(tick)) return { error: "no_cycle" };

      const completed = Math.min(TOPIC_COUNT, tick - u.startTick);
      if (completed < TOPIC_COUNT) return { error: "not_complete", completed };

      const until = new Date();
      until.setMonth(until.getMonth() + COURSE_FREE_MONTHS);
      tx.set(userRef, {
        courseCompletedAt: admin.firestore.FieldValue.serverTimestamp(),
        freeAccessUntil: admin.firestore.Timestamp.fromDate(until),
      }, { merge: true });
      return { completed: true };
    });

    if (result.error) return res.status(400).json(result);
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    console.error("[claimCourseCompletion]", e);
    return res.status(500).json({ error: "claim_failed" });
  }
});

// ─── Peer Təhlükəsiz Yeniləmə (Rating & Badges) ─────────────
exports.updatePeerStats = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { peerId, callId, updates, stars } = req.body;
  if (!peerId || typeof peerId !== "string" || !updates || typeof updates !== "object") {
    return res.status(400).json({ error: "peerId and updates required" });
  }
  if (!callId || typeof callId !== "string") {
    return res.status(400).json({ error: "callId required" });
  }
  // `stars` is the modern shape: the caller states its vote and the totals are
  // derived here, inside the transaction. Older clients send the totals instead.
  const hasStars = stars !== undefined;
  if (hasStars && (!Number.isInteger(stars) || stars < 1 || stars > 5)) {
    return res.status(400).json({ error: "stars must be an integer 1-5" });
  }
  if (peerId === decoded.uid) {
    return res.status(403).json({ error: "Cannot update own stats via this endpoint" });
  }

  const db = admin.firestore();
  const peerRef = db.collection("users").doc(peerId);
  const callRef = db.collection("calls").doc(callId);
  const ratedFlag = `ratedBy_${decoded.uid}`;

  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  // calls/{id} is keyed by the pair, not by the call: the same two users reuse
  // one document for every call they ever have. So "already rated" has to mean
  // "already rated THIS call", identified by when it started. matchedAt (or
  // createdAt) is rewritten each time a call begins, so it names the instance.
  const callInstance = (call) => {
    const at = call.matchedAt || call.createdAt;
    return at && at.toMillis ? at.toMillis() : 0;
  };

  try {
    // One transaction so a rating is proven, applied and recorded atomically.
    // Previously the peer's document was read outside any transaction and the
    // endpoint asked for no proof that a call had happened, so ratings, badges
    // and bonus minutes could be granted repeatedly to any user.
    await db.runTransaction(async (tx) => {
      const callSnap = await tx.get(callRef);
      if (!callSnap.exists) throw fail(404, "Call not found");
      const call = callSnap.data() || {};

      const participants = [call.userA, call.userB, call.callerId, call.receiverId].filter(Boolean);
      if (!participants.includes(decoded.uid) || !participants.includes(peerId)) {
        throw fail(403, "Not a participant of this call");
      }
      const instance = callInstance(call);
      if (instance && call[ratedFlag] === instance) {
        throw fail(409, "This call has already been rated");
      }
      // The flag above lives on the call doc, which participants can edit —
      // cleared, it would let one person rate a friend over and over. The
      // real once-per-call record is server-only (ratingLedger), and a vote
      // needs the same proof as crediting a call: both people fetched a voice
      // token for this pair around the time the call ran (agoraJoins).
      const start = callStartMs(call);
      if (!start) throw fail(409, "Call has no start");
      const ratingRef = db.collection("ratingLedger").doc(`${callId}_${decoded.uid}_${start}`);
      const pairKey = [decoded.uid, peerId].sort().join("_");
      const [ratingSnap, joinMe, joinPeer] = await Promise.all([
        tx.get(ratingRef),
        tx.get(agoraJoinRef(db, pairKey, decoded.uid)),
        tx.get(agoraJoinRef(db, pairKey, peerId)),
      ]);
      if (ratingSnap.exists) throw fail(409, "This call has already been rated");
      const joinedSince = (j) => (j.exists ? j.data().at?.toMillis?.() || 0 : 0) >= start - JOIN_WINDOW_BEFORE_MS;
      if (!joinedSince(joinMe) || !joinedSince(joinPeer)) throw fail(403, "No call to rate");

      const peerSnap = await tx.get(peerRef);
      if (!peerSnap.exists) throw fail(404, "Peer not found");
      const peerData = peerSnap.data() || {};
      const mirror = await mirrorTx(tx, db, peerId, peerData);

      // The vote. Modern clients send `stars`; older ones send the peer's new
      // rating TOTAL, and the vote is the difference (1–5, anything else is
      // refused). Nothing else the client sends is used any more: badges and
      // bonus minutes used to arrive as whole new values for the PEER — so a
      // call partner could wipe or inflate them — and are now awarded by the
      // server from its own copy of the peer's stats (userStats.js).
      let vote = hasStars ? stars : null;
      if (vote === null) {
        const shown = typeof peerData.rating === "number" ? peerData.rating : 0;
        const delta = typeof updates.rating === "number" ? updates.rating - shown : NaN;
        if (!Number.isInteger(delta) || delta < 1 || delta > 5) throw fail(400, "Invalid rating value");
        vote = delta;
      }

      const rated = {
        ...mirror,
        rating: (typeof mirror.rating === "number" ? mirror.rating : 0) + vote,
        ratingCount: (Number(mirror.ratingCount) || 0) + 1,
        ...(vote === 5 ? { receivedFiveStar: true } : {}),
      };
      const { stats } = userStatsLib.awardBadges(rated, {}, peerData);
      writeMirrorTx(tx, db, peerId, stats);
      tx.update(callRef, { [ratedFlag]: instance });
      tx.set(ratingRef, { rater: decoded.uid, ratee: peerId, callId, at: admin.firestore.FieldValue.serverTimestamp() });
    });
    res.status(200).json({ ok: true });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[updatePeerStats]", e.message);
    res.status(status).json({ error: e.message });
  }
});

// ─── Müəllim ↔ Şagird bağlantısı ─────────────────────────────────
// Doğum tarixindən yaş. Yalnız ciddi YYYY-MM-DD qəbul edilir; "2020-02-31"
// kimi mövcud olmayan tarixi JS-in ISO parseri onsuz da Invalid Date edir.
function ageFromBirthDate(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const born = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  if (born.getTime() > now.getTime()) return null; // gələcək tarix
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - born.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < born.getUTCDate())) age--;
  if (age > 120) return null;
  return age;
}

// invoker: "public" — generateQuiz-dəki ilə eyni səbəb: Cloud Run brauzerin
// Authorization başlığı olmayan OPTIONS preflight-ını handler-ə çatmamış rədd
// edir. İstifadəçi aşağıda verifyAuth ilə yenə də doğrulanır.
exports.createInviteCode = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const rawCode = req.body && req.body.code;
  if (!rawCode || typeof rawCode !== "string") return res.status(400).json({ error: "invalid-code" });
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return res.status(400).json({ error: "invalid-code" });

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "createInviteCode", 10, 60 * 60 * 1000);

    await db.runTransaction(async (tx) => {
      const codeRef = db.collection("inviteCodes").doc(code);
      const userRef = db.collection("users").doc(uid);
      const teacherRef = db.collection("teachers").doc(uid);

      // Bütün oxumalar yazılardan əvvəl (evdəki qayda — bax claimTicket).
      const userSnap = await tx.get(userRef);
      const codeSnap = await tx.get(codeRef);
      const teacherSnap = await tx.get(teacherRef);

      if (!userSnap.exists) throw fail(404, "user-not-found");
      const user = userSnap.data() || {};
      // teacherEligible yalnız server tərəfindən, 3 həqiqi sessiyadan sonra
      // yazılır və rules ilə clientə bağlıdır.
      if (user.teacherEligible !== true) throw fail(403, "not-eligible");
      if (codeSnap.exists) throw fail(409, "code-taken");

      if (!teacherSnap.exists) {
        tx.set(teacherRef, {
          displayName: user.name || "",
          bio: user.bio || "",
          cohort: "founding",
          freeUntil: admin.firestore.Timestamp.fromMillis(
            Date.now() + TEACHER_FREE_DAYS * 24 * 60 * 60 * 1000),
          studentCap: TEACHER_STUDENT_CAP,
          studentCount: 0,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      // Kodun özü teachers/{uid}-də də saxlanılır: inviteCodes kolleksiyası
      // clientə tamamilə bağlıdır (enumeration-un qarşısını almaq üçün), ona
      // görə müəllim öz kodunu başqa cür geri oxuya bilməzdi.
      tx.set(teacherRef, { inviteCode: code }, { merge: true });
      tx.set(userRef, { role: "teacher" }, { merge: true });
      tx.set(codeRef, {
        teacherId: uid,
        active: true,
        uses: 0,
        maxUses: TEACHER_STUDENT_CAP,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: null,
      });
    });

    return res.status(200).json({ ok: true, code });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[createInviteCode]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// Şagird müəllimin kodunu istifadə edir. Rate limit burada TƏHLÜKƏSİZLİK
// nəzarətidir, nəzakət deyil: 4 simvolluq kod sahəsi brute-force edilə bilər.
exports.claimTeacherCode = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const { code: rawCode, birthDate, consent, guardianConsent } = req.body || {};

  if (!rawCode || typeof rawCode !== "string") return res.status(400).json({ error: "invalid-code" });
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return res.status(400).json({ error: "invalid-code" });

  // Ucuz, oxumasız yoxlamalar tranzaksiyadan kənarda.
  // Razılıq HƏR HALDA tələb olunur — müəllim şagirdin analizlərini görəcək.
  if (consent !== true) return res.status(400).json({ error: "consent-required" });

  // Doğum tarixi artıq MƏCBURİ DEYİL: qoşulma ekranından çıxarıldı (əlavə
  // sürtünmə yaradırdı). Google hesabı doğum tarixini vermir — bunun üçün
  // People API + ayrıca `birthday` icazəsi lazımdır və istifadəçilərin
  // əksəriyyətində bu sahə gizlidir — ona görə avtomatik doldurmaq mümkün deyil.
  // Göndərilibsə yenə də yoxlanılır (köhnə client-lər və gələcək istifadə üçün).
  let age = null;
  let isAdult = null;
  if (birthDate) {
    age = ageFromBirthDate(birthDate);
    if (age === null || age < MIN_LINK_AGE) return res.status(403).json({ error: "age-restricted" });
    isAdult = age >= ADULT_AGE;
    if (!isAdult && guardianConsent !== true) {
      return res.status(400).json({ error: "guardian-consent-required" });
    }
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "claimTeacherCode", 5, 60 * 60 * 1000);

    const teacherId = await db.runTransaction(async (tx) => {
      const codeRef = db.collection("inviteCodes").doc(code);
      const userRef = db.collection("users").doc(uid);

      const codeSnap = await tx.get(codeRef);
      if (!codeSnap.exists) throw fail(404, "code-not-found");
      const invite = codeSnap.data() || {};

      if (invite.active !== true) throw fail(403, "code-inactive");
      if (invite.expiresAt && invite.expiresAt.toMillis && invite.expiresAt.toMillis() <= Date.now()) {
        throw fail(403, "code-expired");
      }
      if ((Number(invite.uses) || 0) >= (Number(invite.maxUses) || 0)) throw fail(409, "code-exhausted");
      if (invite.teacherId === uid) throw fail(400, "self-link");

      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) throw fail(404, "user-not-found");
      const user = userSnap.data() || {};
      if (user.teacherId) throw fail(409, "already-linked");

      const teacherRef = db.collection("teachers").doc(invite.teacherId);
      const teacherSnap = await tx.get(teacherRef);
      if (!teacherSnap.exists) throw fail(404, "code-not-found");
      const teacher = teacherSnap.data() || {};
      if ((Number(teacher.studentCount) || 0) >= (Number(teacher.studentCap) || TEACHER_STUDENT_CAP)) {
        throw fail(409, "teacher-full");
      }

      const now = admin.firestore.FieldValue.serverTimestamp();

      tx.set(userRef, {
        teacherId: invite.teacherId,
        teacherLinkedAt: now,
        teacherConsentAt: now,
        // Yaş sahələri yalnız doğum tarixi göndərilibsə yazılır — sahə artıq
        // məcburi deyil, `undefined` yazmaq isə Firestore-da xətadır.
        ...(birthDate ? { ageConfirmedAt: now, isAdult } : {}),
      }, { merge: true });

      // Xam doğum tarixi users/{uid}-də SAXLANILMIR: o sənədi hər daxil olmuş
      // istifadəçi oxuya bilir (firestore.rules). Hüquqi qeyd burada, yalnız
      // sahibinin oxuya bildiyi private alt-kolleksiyada qalır.
      if (birthDate) {
        tx.set(userRef.collection("private").doc("ageAttestation"), {
          birthDate,
          isAdult,
          guardianConsent: guardianConsent === true,
          attestedAt: now,
        });
      }

      addToTeacherRosterTx(tx, db, invite.teacherId, uid, user, now);
      tx.update(codeRef, { uses: admin.firestore.FieldValue.increment(1) });

      return invite.teacherId;
    });

    return res.status(200).json({ ok: true, teacherId });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[claimTeacherCode]", e.message);
    return res.status(status).json({ error: e.message });
  }
});


// ─── Müəllimdən şagirdə "bugünkü məşqi bitir" xatırlatması ──────────
// A teacher can see who has not practised today, and until now could do
// nothing about it inside the app — the roster showed a stale date and the
// only way to chase a student was WhatsApp. This sends one push.
//
// Three guards, and each of them exists to stop the feature becoming spam:
//   1. Only the student's OWN teacher may send. Checked against
//      users/<studentUid>.teacherId, not the roster row, which can outlive an
//      unlink.
//   2. Nobody who has already practised today gets nudged. Nagging someone who
//      did the work is the fastest way to make a class mute notifications.
//   3. One nudge per student per day, no matter how many times the button is
//      pressed or how many teachers press it.
//
// The "did they practise" and "were they nudged" facts both live on the roster
// row the teacher panel ALREADY loads, so neither check costs the panel an
// extra read, and the button can render its own state after a reload.
exports.nudgeStudent = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const teacherUid = decoded.uid;

  const studentUid = String((req.body || {}).studentUid || "").trim();
  if (!studentUid || studentUid.length > 128) {
    return res.status(400).json({ error: "invalid-student" });
  }
  if (studentUid === teacherUid) return res.status(400).json({ error: "invalid-student" });

  // A ceiling on the teacher as well as on each student: 40 a day is far more
  // than any real class and still bounds what one account can send.
  try {
    await enforceRateLimit(teacherUid, "nudgeStudent", 40, 24 * 60 * 60 * 1000);
  } catch (e) {
    return res.status(e.httpStatus || 429).json({ error: "rate-limited" });
  }

  const db = admin.firestore();
  const today = bakuDateStr();

  try {
    const studentSnap = await db.collection("users").doc(studentUid).get();
    if (!studentSnap.exists) return res.status(404).json({ error: "not-found" });
    const student = studentSnap.data() || {};
    if (student.teacherId !== teacherUid) {
      return res.status(403).json({ error: "not-your-student" });
    }

    const rosterRef = db.collection("teachers").doc(teacherUid)
      .collection("roster").doc(studentUid);
    const rosterSnap = await rosterRef.get();
    const roster = rosterSnap.exists ? (rosterSnap.data() || {}) : {};

    // Already practised today? Then there is nothing to ask for. lastAnalysisAt
    // is written by the analysis pipeline at the moment a session is graded.
    const lastMs = roster.lastAnalysisAt && roster.lastAnalysisAt.toMillis
      ? roster.lastAnalysisAt.toMillis()
      : 0;
    if (lastMs && bakuDateStr(lastMs) === today) {
      return res.status(200).json({ ok: false, reason: "already-practised" });
    }

    if (roster.lastNudgedOn === today) {
      return res.status(200).json({ ok: false, reason: "already-nudged" });
    }

    const teacherSnap = await db.collection("users").doc(teacherUid).get();
    const teacherName = String((teacherSnap.data() || {}).name || "").trim();

    const entries = await getTokensForUser(db, studentUid, student.fcmToken, student.fcmTokenFailCount);
    if (!entries.length) {
      // No device to reach. Still stamp it: the teacher should be told the
      // difference between "sent" and "this student has notifications off"
      // rather than pressing a button that quietly does nothing.
      await rosterRef.set({ lastNudgedOn: today }, { merge: true });
      return res.status(200).json({ ok: false, reason: "no-devices" });
    }

    // `student` is the already-loaded student document, so no extra read.
    const copy = pushText(pushLang(student), "teacher_nudge", { teacherName });
    const { sent } = await sendPush(entries, {
      ...copy,
      type: "teacher_nudge",
      url: "/practice",
    });

    await rosterRef.set({ lastNudgedOn: today }, { merge: true });
    return res.status(200).json({ ok: sent > 0, sent, reason: sent > 0 ? "sent" : "no-devices" });
  } catch (e) {
    console.error("[nudgeStudent]", e);
    return res.status(500).json({ error: "failed" });
  }
});

// ─── Birbaşa şagird dəvəti ───────────────────────────────────────
// Kod paylaşmaq həmişə işləmir: link mesajda itir, şagird kodu səhv yazır.
// Bu axında müəllim şagirdin e-poçtunu yazır, dəvət ŞAGİRDİN HESABINA düşür
// və push bildirişi gedir. Şagird qəbul edəndə bağlantı avtomatik qurulur —
// kod yazmağa ehtiyac qalmır.
//
// Razılıq yenə AÇIQdır: qəbul düyməsinin yanında müəllimin analizləri görəcəyi
// yazılır, qəbul özü razılıq sayılır (kod axınındakı checkbox ilə eyni).
exports.inviteStudentByEmail = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const teacherId = decoded.uid;
  // İki giriş yolu: e-poçt (müəllim əl ilə yazır) və uid (müəllim panelindəki
  // istifadəçi siyahısından bir toxunuşla). uid yolu daha etibarlıdır — səhv
  // yazılmış e-poçt "student-not-found" verirdi və müəllim səbəbini bilmirdi.
  const directUid = (req.body && req.body.studentUid) || "";
  const rawEmail = (req.body && req.body.email) || "";
  const email = String(rawEmail).trim().toLowerCase();
  if (!directUid && (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
    return res.status(400).json({ error: "invalid-email" });
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(teacherId, "inviteStudent", 30, 60 * 60 * 1000);

    const teacherSnap = await db.collection("users").doc(teacherId).get();
    const teacher = teacherSnap.exists ? teacherSnap.data() : {};
    if (teacher.role !== "teacher" && teacher.teacherEligible !== true) {
      throw fail(403, "not-a-teacher");
    }

    let studentUid;
    let student;
    if (directUid) {
      const snap = await db.collection("users").doc(String(directUid)).get();
      if (!snap.exists) throw fail(404, "student-not-found");
      studentUid = snap.id;
      student = snap.data() || {};
    } else {
      // Şagirdi e-poçta görə Firebase Auth-da tap. E-poçt artıq users
      // sənədində saxlanılmır — o sənəd hər daxil olmuş hesaba açıqdır.
      const foundUid = await uidForEmail(email);
      if (!foundUid) throw fail(404, "student-not-found");
      const snap = await db.collection("users").doc(foundUid).get();
      if (!snap.exists) throw fail(404, "student-not-found");
      studentUid = snap.id;
      student = snap.data() || {};
    }

    if (studentUid === teacherId) throw fail(400, "self-invite");
    if (student.teacherId === teacherId) throw fail(409, "already-your-student");
    if (student.teacherId) throw fail(409, "already-linked");

    // Bir cütlük üçün bir dəvət: sənəd id-si sabitdir, təkrar dəvət köhnəni
    // yeniləyir — şagirdin qutusu eyni dəvətlə dolmur.
    const inviteId = `${teacherId}_${studentUid}`;
    const inviteRef = db.collection("teacherInvites").doc(inviteId);

    await inviteRef.set({
      teacherId,
      teacherName: teacher.name || "",
      studentUid,
      // Only what the teacher typed. On the uid path this stays empty: the
      // teacher picked the learner from a list and must not learn their email.
      studentEmail: email || "",
      status: "pending",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    // "Sorğu çatmır" probleminin əsas həlli: şagird bildirişlə xəbər tutur.
    await sendPushToUser(db, studentUid, {
      key: "teacher_invite",
      vars: { teacherName: teacher.name },
      type: "teacher_invite",
      url: "/",
    }).catch(() => null);

    return res.status(200).json({
      ok: true,
      inviteId,
      studentName: student.name || "",
      studentUid,
    });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[inviteStudentByEmail]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// Şagird dəvəti qəbul edir və ya rədd edir. Qəbul halında bağlantı
// claimTeacherCode ilə EYNİ yazıları edir — iki fərqli bağlanma yolu
// olmasın deyə sahələr birə-bir eynidir.
exports.respondTeacherInvite = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const { inviteId, accept } = req.body || {};
  if (!inviteId || typeof inviteId !== "string") {
    return res.status(400).json({ error: "invalid-invite" });
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "respondTeacherInvite", 20, 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const inviteRef = db.collection("teacherInvites").doc(inviteId);
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists) throw fail(404, "invite-not-found");
      const invite = inviteSnap.data() || {};

      // Yalnız dəvət olunan şagird cavab verə bilər.
      if (invite.studentUid !== uid) throw fail(403, "not-your-invite");
      if (invite.status !== "pending") throw fail(409, "already-answered");

      if (accept !== true) {
        tx.update(inviteRef, {
          status: "declined",
          respondedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return { linked: false };
      }

      const userRef = db.collection("users").doc(uid);
      const teacherRef = db.collection("teachers").doc(invite.teacherId);
      const userSnap = await tx.get(userRef);
      const teacherSnap = await tx.get(teacherRef);
      if (!userSnap.exists) throw fail(404, "user-not-found");
      const user = userSnap.data() || {};
      if (user.teacherId) throw fail(409, "already-linked");

      const teacher = teacherSnap.exists ? teacherSnap.data() : {};
      const cap = Number(teacher.studentCap) || TEACHER_STUDENT_CAP;
      if ((Number(teacher.studentCount) || 0) >= cap) throw fail(409, "teacher-full");

      const now = admin.firestore.FieldValue.serverTimestamp();

      tx.set(userRef, {
        teacherId: invite.teacherId,
        teacherLinkedAt: now,
        teacherConsentAt: now,
      }, { merge: true });

      tx.set(teacherRef.collection("roster").doc(uid), {
        displayName: user.name || "",
        level: user.level || null,
        joinedAt: now,
        status: "active",
        lastActiveAt: null,
        streak: 0,
        sessionsLast7: 0,
      });

      // Müəllim sənədi hələ yoxdursa yaradılır (kod yaratmamış müəllim də
      // birbaşa dəvət göndərə bilir). Sahələr createInviteCode-dakı ilə BİRƏ-BİR
      // eyni olmalıdır: əks halda ilk şagirdini e-poçt dəvəti ilə alan müəllimin
      // sənədi natamam qalır (displayName/bio/freeUntil olmadan) və profil
      // redaktoru boş sənəd üzərində açılır.
      tx.set(teacherRef, {
        studentCount: admin.firestore.FieldValue.increment(1),
        ...(teacherSnap.exists ? {} : {
          // Müəllimin adı users/{tid}-dən deyil, dəvətin özündən götürülür —
          // burada oxunan userRef ŞAGİRDİNdir, müəllimin deyil.
          displayName: invite.teacherName || "",
          bio: "",
          cohort: "founding",
          freeUntil: admin.firestore.Timestamp.fromMillis(
            Date.now() + TEACHER_FREE_DAYS * 24 * 60 * 60 * 1000),
          studentCap: TEACHER_STUDENT_CAP,
          createdAt: now,
        }),
      }, { merge: true });

      // Publik profil üçün güzgü sayğac — bax claimTeacherCode.
      tx.set(db.collection("users").doc(invite.teacherId), {
        tutorStudentCount: admin.firestore.FieldValue.increment(1),
      }, { merge: true });

      tx.update(inviteRef, { status: "accepted", respondedAt: now });
      return { linked: true, teacherId: invite.teacherId };
    });

    if (result.linked) {
      const uSnap = await db.collection("users").doc(uid).get();
      const name = uSnap.exists ? (uSnap.data().name || "") : "";
      await sendPushToUser(db, result.teacherId, {
        key: "invite_accepted",
        vars: { studentName: name },
        type: "invite_accepted",
        url: `/teacher/student/${uid}`,
      }).catch(() => null);
    }

    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[respondTeacherInvite]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ─── Çat mesajı bildirişi ─────────────────────────────────────────
// Bu YOX idi: kimsə mesaj yazanda qarşı tərəfə heç bir siqnal getmirdi. Yeganə
// öyrənmə yolu həmin adamın profilinə girib çata açmaq idi — yəni mesajlaşma
// praktiki olaraq işləmirdi.
//
// Oxunmamış sayğac SERVERDƏ artırılır: client-in öz sayğacını qaldırması
// mənasız, qarşı tərəfinkini qaldırması isə sui-istifadədir. Client yalnız
// AÇANDA öz sayını sıfırlayır (rules bunu birbaşa məhdudlaşdırır).
exports.notifyChatMessage = onDocumentCreated("chats/{chatId}/messages/{messageId}", async (event) => {
  const msg = event.data ? event.data.data() : null;
  if (!msg || !msg.senderId) return;

  const db = admin.firestore();
  const chatId = event.params.chatId;
  const chatRef = db.collection("chats").doc(chatId);

  try {
    const chatSnap = await chatRef.get();
    const participants = chatSnap.exists ? (chatSnap.data().participants || []) : [];
    // participants yoxdursa sənəd id-sindən çıxarırıq (id = sıralanmış uid cütü).
    const pair = participants.length === 2 ? participants : chatId.split("_");
    const recipient = pair.find((p) => p && p !== msg.senderId);
    if (!recipient) return;

    // Bloklanmış göndərən: mesaj yazılır (rules onu rədd etmir — rədd etmək
    // göndərənə "səni bloklayıblar" deyərdi), amma alan heç nə hiss etmir:
    // oxunmamış sayğac ARTMIR, push getmir, və client həmin adamın mesajlarını
    // blok qüvvədə olduqca göstərmir (Chat.jsx). Əvvəl sayğac hər halda
    // artırdı, yəni bloklanmış adam nişanı hər mesajla yenidən yandırırdı.
    const blocked = await db.collection("users").doc(recipient)
      .collection("blocked").doc(msg.senderId).get();
    if (blocked.exists) return;

    await chatRef.set({
      unread: { [recipient]: admin.firestore.FieldValue.increment(1) },
    }, { merge: true });

    // Analiz kartı push GÖNDƏRMİR. Onu serverin özü yazır və müəllim həmin
    // analiz üçün onsuz da `student_analysis_ready` bildirişini alıb — ikinci
    // "yeni mesaj" push-u eyni hadisə üçün iki bildiriş deməkdir. Oxunmamış
    // sayğac yuxarıda ARTIQ artırılıb, ona görə söhbət siyahısında nişan yenə
    // görünür; itən yalnız təkrar bildirişdir.
    if (msg.kind === "analysis") return;

    const body = String(msg.text || "").slice(0, 120);
    // The push title is the sender's name from THEIR user doc, never the
    // message's own senderName: that field is whatever the client wrote, so
    // anyone could send a push titled "SpeakLab Team" to phish a learner.
    const senderSnap = await db.collection("users").doc(msg.senderId).get().catch(() => null);
    const senderName = String((senderSnap && senderSnap.exists && senderSnap.data().name) || "").slice(0, 40);
    await sendPushToUser(db, recipient, {
      title: senderName || "Yeni mesaj",
      body: body || "Yeni mesaj",
      type: "chat_message",
      // Birbaşa həmin söhbətə aparır — istifadəçi mesajı axtarmamalıdır.
      url: `/chat/${msg.senderId}`,
    });
  } catch (e) {
    console.warn("[ChatPush] failed:", chatId, e.message);
  }
});

// ─── Tutor profili və təsdiqi ─────────────────────────────────────
// Nişan (badge) YALNIZ təsdiqlənmiş müəllimdə görünür. Səbəb: `role: "teacher"`
// qeydiyyatda istifadəçinin öz seçimidir (firestore.rules bir dəfəlik yazmağa
// icazə verir) — nişanı `role`-a bağlasaq onu hər kəs beş saniyəyə alar və nişan
// dəyərsizləşər. Təsdiq admin qərarıdır: `users/{uid}.teacherVerified`.
//
// Publik sahələr users/{uid}-ə GÜZGÜLƏNİR, teachers/{tid}-dən oxunmur: teachers
// sənədi yalnız sahibinə oxunandır və içində inviteCode var — onu publik etmək
// dəvət kodunu hər kəsə açardı (maxUses tükədilə bilər). Üstəlik nişanın
// görünəcəyi hər ekran (sıralama, lobbi, zəng, profil) tam users sənədini onsuz
// da yükləyir → əlavə Firestore oxusu sıfır.

// Sərbəst mətn əvəzinə qapalı siyahı: ixtisas publik profildə görünür, client isə
// istənilən sətri göndərə bilər. Siyahı UI-dakı chip seçimi ilə eynidir.
const TUTOR_SPECIALTIES = [
  "IELTS", "TOEFL", "Speaking", "Business English",
  "Grammar", "Kids", "Beginner", "Exam Prep",
];

exports.updateTeacherProfile = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const body = req.body || {};

  const displayName = String(body.displayName || "").trim().slice(0, 60);
  const bio = String(body.bio || "").trim().slice(0, 400);
  const specialties = Array.isArray(body.specialties)
    ? [...new Set(body.specialties.filter((s) => TUTOR_SPECIALTIES.includes(s)))].slice(0, 5)
    : [];
  const yearsRaw = Number(body.yearsExperience);
  const yearsExperience = Number.isFinite(yearsRaw)
    ? Math.min(60, Math.max(0, Math.round(yearsRaw)))
    : 0;

  if (!displayName) return res.status(400).json({ error: "name-required" });

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "teacherProfile", 20, 60 * 60 * 1000);

    const nextStatus = await db.runTransaction(async (tx) => {
      const userRef = db.collection("users").doc(uid);
      const teacherRef = db.collection("teachers").doc(uid);
      const userSnap = await tx.get(userRef);
      const teacherSnap = await tx.get(teacherRef);

      if (!userSnap.exists) throw fail(404, "user-not-found");
      const user = userSnap.data() || {};
      if (user.role !== "teacher" && user.teacherEligible !== true) {
        throw fail(403, "not-a-teacher");
      }

      const teacher = teacherSnap.exists ? teacherSnap.data() : {};
      // Təsdiqlənmiş müəllim profilini redaktə edəndə status İTMİR — nişan
      // sönüb-yanmır. Dəyişiklik profileUpdatedAt-a düşür, admin paneli isə
      // profileUpdatedAt > verifiedAt olanları yenidən baxış üçün işarələyir.
      const status = teacher.verificationStatus === "verified" ? "verified" : "pending";
      const now = admin.firestore.FieldValue.serverTimestamp();

      tx.set(teacherRef, {
        displayName, bio, specialties, yearsExperience,
        verificationStatus: status,
        profileUpdatedAt: now,
        // Kod yaratmamış müəllim də profil doldura bilir — sənəd sahələri
        // createInviteCode-dakı ilə eyni olmalıdır.
        ...(teacherSnap.exists ? {} : {
          cohort: "founding",
          freeUntil: admin.firestore.Timestamp.fromMillis(
            Date.now() + TEACHER_FREE_DAYS * 24 * 60 * 60 * 1000),
          studentCap: TEACHER_STUDENT_CAP,
          studentCount: 0,
          createdAt: now,
        }),
      }, { merge: true });

      // Publik alt-dəst. teacherVerified BURADA YAZILMIR — o, yalnız adminin
      // setTutorVerification çağırışından gəlir.
      tx.set(userRef, {
        tutorProfile: { displayName, bio, specialties, yearsExperience },
      }, { merge: true });

      return status;
    });

    return res.status(200).json({ ok: true, verificationStatus: nextStatus });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[updateTeacherProfile]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// Təsdiq/ləğv — YALNIZ admin. Ayrıca funksiya lazımdır: teachers sənədi rules-da
// hər kəsə (admin daxil) yazılmazdır, üstəlik iki sənəd —
// teachers/{tid}.verificationStatus və users/{tid}.teacherVerified — bir-birindən
// ayrı düşməməlidir, ona görə tək batch ilə atomik yazılır.
exports.setTutorVerification = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });

  const { teacherId, verified } = req.body || {};
  if (!teacherId || typeof teacherId !== "string") {
    return res.status(400).json({ error: "invalid-teacher" });
  }

  const db = admin.firestore();

  try {
    const isVerified = verified === true;
    const now = admin.firestore.FieldValue.serverTimestamp();

    const batch = db.batch();
    batch.set(db.collection("teachers").doc(teacherId), {
      verificationStatus: isVerified ? "verified" : "rejected",
      verifiedAt: isVerified ? now : null,
    }, { merge: true });
    batch.set(db.collection("users").doc(teacherId), {
      teacherVerified: isVerified,
      // Təsdiq edilən şəxs mütləq müəllim rejimində olmalıdır (admin panelindən
      // birbaşa təsdiq edilə bilər, o halda rol hələ qoyulmamış ola bilər).
      ...(isVerified ? { role: "teacher", teacherEligible: true } : {}),
    }, { merge: true });
    await batch.commit();

    if (isVerified) {
      await sendPushToUser(db, teacherId, {
        key: "tutor_verified",
        type: "tutor_verified",
        url: "/teacher",
      }).catch(() => null);
    }

    return res.status(200).json({ ok: true, verified: isVerified });
  } catch (e) {
    console.error("[setTutorVerification]", e.message);
    return res.status(500).json({ error: e.message });
  }
});

// ─── Praktika slotları: koordinasiya ──────────────────────────────
// 20 nəfərlik bazada "aç → indi kimsə tap" işləmir: istənilən anda onlayn adam
// sayı ~0–2-dir. Problem az istifadəçi DEYİL — sistem niyyəti yaddaşa yazmırdı:
// axtarış bileti 2 dəqiqədən sonra silinirdi, deməli Səbinənin 14:00-dakı
// cəhdindən Rümeysanın xəbər tutması fiziki olaraq mümkün deyildi.
//
// Model: istifadəçi 2 saatlıq bloka "müsaitəm" yazır. İki nəfər eyni bloka
// düşəndə sistem onları AVTOMATİK cütləşdirir — sorğu/qəbul mərhələsi yoxdur,
// ona görə rədd edilmək də mümkün deyil (özgüvən qorunur). Lövhədə ad görünmür,
// yalnız say: düymə ŞƏXSƏ yox, BLOKA basılır, deməli cherry-picking yoxdur.
//
// SƏVİYYƏ QAPISI QƏSDƏN YOXDUR: bir blokda iki nəfər varsa, eşləşirlər. Nöqtə.
// Az istifadəçi ilə istənilən filtr eşləşmə şansını sıfıra endirir; A2-nin B2
// ilə danışması heç danışmamaqdan qat-qat yaxşıdır. Səviyyə yalnız eşləşmədən
// SONRA, bildiriş mətnini seçmək üçün oxunur.
// Since 2026-10-07 a practice may START at any whole hour 07:00–23:00 (Polad:
// a student wanted 11:00 and only 10:00 / 12:00 existed). The slot id keeps
// its shape (YYYY-MM-DD-HH) and every time still runs as a two-hour WINDOW
// from its start — reminders, the call doc at T−15, no-show at +10 and the
// close at +2 h key off each slot doc as before. Windows of different starts
// can now overlap, so "busy in this block" checks use
// bookings.overlappingBookingsTx, not just the members of one slot doc.
// The old even hours are all still in the list, so older app builds' slots parse.
const SLOT_BLOCK_HOURS = Array.from({ length: 17 }, (_, i) => 7 + i);
const SLOT_BLOCK_MS = 2 * 60 * 60 * 1000;
// Client-dəki eyni adlı sabitlə (src/utils/practiceSlots.js) EYNİ qalmalıdır:
// lövhə beş gün göstərir, joinPracticeSlot isə üfüqdən kənar slotu rədd edir —
// fərq olsa lövhədəki son günlər "slot-too-far" verib səssizcə işləməzdi.
const SLOT_HORIZON_DAYS = 5;
// Pairs made ahead (admin offers, teacher pairs, the weekly plan) reach
// further than the board: a plan sent on Sunday covers the whole next week.
const BOOKING_HORIZON_DAYS = 9;
const SLOT_NOSHOW_GRACE_MS = 10 * 60 * 1000;
const SLOT_MAX_MEMBERS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

// slotId = "YYYY-MM-DD-HH" (Bakı saatı, UTC+4, DST yoxdur) — hər cihaz eyni
// sətri hesablasın deyə saat İKİ rəqəmlə doldurulur.
function parseSlotId(slotId) {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})$/.exec(String(slotId || ""));
  if (!m) return null;
  const hour = Number(m[2]);
  if (!SLOT_BLOCK_HOURS.includes(hour)) return null;
  const startMs = Date.parse(`${m[1]}T${m[2]}:00:00+04:00`);
  if (!Number.isFinite(startMs)) return null;
  return { slotId, date: m[1], hour, startMs, endMs: startMs + SLOT_BLOCK_MS };
}

const slotIdOf = (date, hour) => `${date}-${String(hour).padStart(2, "0")}`;

// ── Attendance ledger (Phase 4) ──────────────────────────────────
// attendance/{id}: one event per learner per booking outcome, server-written
// only. The id is deterministic, so a retried tick or request rewrites the
// same event instead of adding a second one. See attendanceDoc for outcomes.
// Cancelling closer than this to the start leaves the partner stranded.
const LATE_CANCEL_MS = 2 * 60 * 60 * 1000;
// onlyIfMissing: never overwrite an event that is already there — the
// backfill must not replace the richer record recordCallPractice wrote.
async function recordAttendance(db, id, uid, outcome, atMs, extra = {}, { onlyIfMissing = false } = {}) {
  const ref = db.collection("attendance").doc(id);
  const data = attendanceDoc(uid, outcome, atMs, extra);
  await (onlyIfMissing ? ref.create(data) : ref.set(data)).catch((e) => {
    if (onlyIfMissing && e.code === 6) return; // ALREADY_EXISTS
    console.warn("[attendance] write failed:", id, e.message);
  });
}
const callIdForPair = (a, b) => `call_${[a, b].sort().join("_")}`;

// bookingArrivals/{bookingId}: { [uid]: Timestamp } — the first voice token a
// person took for that booking (server-only; rules catch-all). A separate
// collection, not a field on the booking: a booking write fires
// syncUpcomingCall, and this is written on a call's hot path. Reads 0–3
// booking docs per token; a direct call with no booking writes nothing.
async function recordBookingArrival(db, uid, peerUid, nowMs = Date.now()) {
  if (!uid || !peerUid) return;
  const dates = [...new Set([bakuDateStr(nowMs - DAY_MS), bakuDateStr(nowMs), bakuDateStr(nowMs + DAY_MS)])];
  const slotIds = arrivalsLib.candidateSlotIds(nowMs, { dates, hours: SLOT_BLOCK_HOURS, parseSlotId });
  if (!slotIds.length) return;
  const ids = slotIds.map((s) => bookingsLib.bookingIdFor(s, uid, peerUid));
  const snaps = await Promise.all(ids.map((id) => db.collection("bookings").doc(id).get()));
  const booking = snaps.find((s) => s.exists && s.get("status") === "confirmed");
  if (!booking) return;
  const ref = db.collection("bookingArrivals").doc(booking.id);
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    if (cur.exists && cur.get(uid)) return; // first arrival only
    tx.set(ref, {
      [uid]: admin.firestore.FieldValue.serverTimestamp(),
      startMs: booking.get("startMs") || null,
    }, { merge: true });
  });
}

// ── Reliability (scheduled practice, Phase 5) ────────────────────
// Recomputed from the learner's attendance whenever a confirmed practice
// closes or is cancelled late (reliability.js decides). The score lives in
// admin-only reliability/{uid}; the learner only sees the consequence and the
// way back, in planStatus.limit — never the number.
async function refreshReliability(db, uid, nowMs = Date.now()) {
  if (!uid || uid === ADMIN_UID) return null;
  try {
    const relRef = db.collection("reliability").doc(uid);
    const [prev, evSnap, ob] = await Promise.all([
      relRef.get(),
      db.collection("attendance").where("uid", "==", uid).get(),
      db.collection("onboarding").doc(uid).get(),
    ]);
    const resetAtMs = Number(prev.exists && prev.get("resetAtMs")) || 0;
    const events = evSnap.docs.map((d) => {
      const e = d.data() || {};
      return { outcome: e.outcome, atMs: Number(e.atMs) || 0, slotId: e.slotId || null, team: e.team === true || e.source === "team_intro" };
    });
    const rel = reliabilityLib.computeReliability(events, { nowMs, resetAtMs });
    const was = prev.exists ? prev.get("level") : "ok";
    await relRef.set({
      uid, ...rel, resetAtMs,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      ...(was !== rel.level ? { levelChangedAt: admin.firestore.FieldValue.serverTimestamp(), previousLevel: was || "ok" } : {}),
    }, { merge: true });
    const usual = Number(ob.exists && ob.get("weeklyTarget")) || 0;
    await db.collection("planStatus").doc(uid).set({
      limit: reliabilityLib.limitNotice(rel, usual),
    }, { merge: true });
    return rel;
  } catch (e) {
    console.warn("[reliability] refresh failed:", uid, e.message);
    return null;
  }
}

// ── Who may be paired with whom (Phase 5) ────────────────────────
// One verdict, used by every path that forms a pair: the slot board
// (joinSlotTx), the rematch in leavePracticeSlot, teacher and admin pairs
// (bookPairTx / adminProposeMatch) and random search (canPair).
//
// HARD rules — never paired:
//   • either side blocked the other            users/{uid}/blocked/{peer}
//   • either side asked "don't pair me again"   users/{uid}/avoid/{peer}
//   • a minor with an adult (onboarding ageBand "under18"; no answer = adult)
//   • either side chose partnerLevel "close" and the CEFR gap is more than 1
//     (random search and the board only — a teacher or the admin choosing a
//     pair by hand is a human judgment and may cross levels)
// SOFT rule — "recent": the two spoke in the last 7 days. Callers prefer
// someone else when they can, but pair them if nobody else fits: one repeat
// partner beats no practice at all.
//
// The verdict never says WHICH rule fired to a learner: "they blocked you" or
// "they asked not to meet you again" must never leak through the API.
const LEVEL_CODES = ["A1", "A2", "B1", "B2", "C1", "C2"];
const RECENT_PARTNER_MS = 7 * DAY_MS;
function levelRank(level) {
  const m = /^(A1|A2|B1|B2|C1|C2)\b/.exec(String(level || ""));
  return m ? LEVEL_CODES.indexOf(m[1]) : null;
}

// The newcomer hosts' uids (appConfig/planner.newcomerHosts), for the hold /
// test-account rule — cached per instance for a minute, since pairVerdict runs
// up to 12 times per slot join.
let hostUidsCache = { at: 0, uids: [] };
async function newcomerHostUids(db) {
  if (Date.now() - hostUidsCache.at < 60 * 1000) return hostUidsCache.uids;
  const snap = await db.collection("appConfig").doc("planner").get().catch(() => null);
  const uids = newcomersLib.parseHosts(snap && snap.exists ? snap.get("newcomerHosts") : null).map((h) => h.uid);
  hostUidsCache = { at: Date.now(), uids };
  return uids;
}

// `get` is tx.get inside a transaction, or (ref) => ref.get() outside one.
// `known` may carry user docs the caller has already read, to save reads.
async function pairVerdict(db, get, uidA, uidB, { known = {}, checkLevel = true, checkAge = true } = {}) {
  const users = db.collection("users");
  const refs = {
    blockAB: users.doc(uidA).collection("blocked").doc(uidB),
    blockBA: users.doc(uidB).collection("blocked").doc(uidA),
    avoidAB: users.doc(uidA).collection("avoid").doc(uidB),
    avoidBA: users.doc(uidB).collection("avoid").doc(uidA),
    obA: db.collection("onboarding").doc(uidA),
    obB: db.collection("onboarding").doc(uidB),
    pathA: db.collection("newcomerPath").doc(uidA),
    pathB: db.collection("newcomerPath").doc(uidB),
    call: db.collection("calls").doc(callIdForPair(uidA, uidB)),
    ...(known[uidA] ? {} : { userA: users.doc(uidA) }),
    ...(known[uidB] ? {} : { userB: users.doc(uidB) }),
  };
  const keys = Object.keys(refs);
  const snaps = await Promise.all(keys.map((k) => get(refs[k])));
  const s = Object.fromEntries(keys.map((k, i) => [k, snaps[i]]));
  const data = (snap) => (snap && snap.exists ? (snap.data() || {}) : null);

  const a = known[uidA] || data(s.userA) || {};
  const b = known[uidB] || data(s.userB) || {};
  const minor = (ob) => (ob && ob.ageBand) === "under18";

  // A suspended account (adminAccess suspend) is never paired by any path.
  const blocked = !!(s.blockAB.exists || s.blockBA.exists || a.suspended || b.suspended);
  const avoided = !!(s.avoidAB.exists || s.avoidBA.exists);
  // The minor↔adult rule protects PEER practice. It must not be applied when
  // one side is the team or the learner's own teacher: the intro call and every
  // lesson a minor has are exactly an adult talking to a minor, supervised and
  // arranged on purpose. Without this a learner under 18 could never be called
  // by anyone at SpeakLab. External adult Verified Partners are NOT supervised
  // and remain blocked from pairing with under18 learners here.
  const ageClash = checkAge && !isSupervisedPair(uidA, uidB, a, b) && minor(data(s.obA)) !== minor(data(s.obB));
  let levelClash = false;
  if (checkLevel && (a.partnerLevel === "close" || b.partnerLevel === "close")) {
    const ra = levelRank(a.level);
    const rb = levelRank(b.level);
    levelClash = ra !== null && rb !== null && Math.abs(ra - rb) > 1;
  }
  const call = data(s.call) || {};
  const lastMs = call.matchedAt?.toMillis?.() || call.createdAt?.toMillis?.() || 0;
  const recent = !!lastMs && Date.now() - lastMs < RECENT_PARTNER_MS;
  // Waiting for a teacher session, or a test account (newcomerHold.js).
  const { held, testClash } = newcomerHold.peerGuard({
    uidA, uidB, a, b,
    holdA: (data(s.pathA) || {}).hold === true,
    holdB: (data(s.pathB) || {}).hold === true,
    adminUid: ADMIN_UID,
    hostUids: await newcomerHostUids(db),
  });

  return {
    ok: !blocked && !avoided && !ageClash && !levelClash && !held && !testClash,
    recent, blocked, avoided, ageClash, levelClash, held, testClash,
  };
}

// A SUPERVISED pair is exempt from the minor↔adult rule: the team (the intro
// call) or a teacher and a learner who LINKED to that teacher with consent
// (claimTeacherCode / respondTeacherInvite write teacherId). It used to be
// `role === "teacher"` as well — but `role` is chosen by the client at sign-up
// (firestore.rules), so any adult who picked "teacher" could call any minor.
// teacherVerified does not grant it either: a verified tutor supervises their
// own students, not everyone's. getAgoraToken and canPair both use this, so
// the pre-check and the real gate can never disagree again.
function isSupervisedPair(uidA, uidB, a, b) {
  return ADMIN_UIDS.includes(uidA) || ADMIN_UIDS.includes(uidB)
    || (a || {}).teacherId === uidB || (b || {}).teacherId === uidA;
}

// From waiting members of one block, the best partner for `uid`: allowed by
// pairVerdict, someone not met in the last week first, then whoever waited
// longest. Returns null when nobody fits.
async function choosePartnerTx(db, tx, uid, candidates, known) {
  const verdicts = [];
  for (const m of candidates.slice(0, 12)) {
    const v = await pairVerdict(db, (r) => tx.get(r), uid, m.id, { known });
    if (v.ok) verdicts.push({ m, recent: v.recent });
  }
  verdicts.sort((x, y) => (x.recent - y.recent)
    || ((x.m.joinedAt?.toMillis?.() || 0) - (y.m.joinedAt?.toMillis?.() || 0)));
  return verdicts.length ? verdicts[0].m : null;
}

// Random search: the initiating client asks before it commits a match. Only
// a yes/no (plus the soft "recent" hint) comes back — never the reason.
// ─── Online now (temporary, appConfig/features.onlineNow) ─────────
// Polad 2026-10-06: until the weekly plan carries everyone, people who are in
// the app at the same moment should see each other and call straight away.
// It is a stop-gap, so it sits behind a switch (Admin → Matching) and can go.
//
// Who is shown is decided HERE, not in the client, because the rules that
// matter are private: the age band lives in onboarding/{uid} and the block /
// "don't pair me again" lists are owner-only. Same hard rules as pairVerdict
// (block either way, avoid either way, minor↔adult), read in bulk — about
// three reads per person online instead of pairVerdict's nine. Placing the
// call still goes through canPair({direct:true}).
const ONLINE_NOW_WINDOW_MS = 150000; // src/utils/presence.js ONLINE_WINDOW_MS
const ONLINE_NOW_MAX = 12;
// Everyone on Partners polls this (src/hooks/useOnlineNow.js). Built per
// caller, one call read ~245 documents with 100 people online — 24,000 reads
// a minute (load test 2026-10-08) — so the roster is shared by every caller of
// an instance and only the switch is read per call.
//
// «Two people online sometimes don't see each other, or see each other late»
// (Polad 2026-11-09). Measured on emulators with two instances behind a
// round-robin (Cloud Run runs more than one): median 23 s, worst 32 s, up to
// 50 s in theory. The 20 s roster cache was per INSTANCE, and the «I'm not on
// it, rebuild» shortcut only refreshed the newcomer's own instance — someone
// already waiting kept reading a roster from before the newcomer arrived.
// Now the two halves are cached apart: WHO is online (one cheap query, ~1 read
// per person online) is at most 5 s old; the costly part — each person's age
// band, blocks and avoids (3 reads each) — is kept per person for a minute,
// which is fine because Call still goes through canPair, which reads the
// blocks live.
const ONLINE_NOW_PRESENCE_MS = 5000;
const ONLINE_NOW_RELATIONS_MS = 60000;
let onlinePresenceCache = { at: 0, promise: null };
const onlineRelationsCache = new Map(); // uid -> { at, promise }

function onlineRelations(db, uid) {
  const now = Date.now();
  const hit = onlineRelationsCache.get(uid);
  if (hit && now - hit.at < ONLINE_NOW_RELATIONS_MS) return hit.promise;
  const users = db.collection("users");
  const promise = Promise.all([
    db.collection("onboarding").doc(uid).get(),
    users.doc(uid).collection("blocked").get(),
    users.doc(uid).collection("avoid").get(),
    db.collection("newcomerPath").doc(uid).get().catch(() => null),
  ]).then(([ob, blocked, avoid, path]) => ({
    minor: !!(ob.exists && ob.get("ageBand") === "under18"),
    blocks: new Set(blocked.docs.map((d) => d.id)),
    avoids: new Set(avoid.docs.map((d) => d.id)),
    // Waiting for their teacher session (newcomerHold.js): not on the list.
    hold: !!(path && path.exists && path.get("hold") === true),
  }));
  onlineRelationsCache.set(uid, { at: now, promise });
  promise.catch(() => { if (onlineRelationsCache.get(uid)?.promise === promise) onlineRelationsCache.delete(uid); });
  // Keep the map from growing without bound on a long-lived instance.
  if (onlineRelationsCache.size > 2000) {
    for (const [k, v] of onlineRelationsCache) if (now - v.at >= ONLINE_NOW_RELATIONS_MS) onlineRelationsCache.delete(k);
  }
  return promise;
}

function onlinePresence(db) {
  const now = Date.now();
  if (onlinePresenceCache.promise && now - onlinePresenceCache.at < ONLINE_NOW_PRESENCE_MS) return onlinePresenceCache.promise;
  const promise = (async () => {
    const since = admin.firestore.Timestamp.fromMillis(now - ONLINE_NOW_WINDOW_MS);
    // NEWEST first: without the order Firestore returns the window ascending,
    // so with more than 60 people seen in it the limit kept the oldest and
    // dropped whoever had just arrived.
    const snap = await db.collection("users").where("lastSeen", ">=", since)
      .orderBy("lastSeen", "desc").limit(60).get();
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() || {}) }))
      .filter((u) => u.id !== ADMIN_UID && u.role !== "teacher"
        && u.status !== "offline" && u.showOnline !== false && !u.deleted && !u.suspended);
  })();
  onlinePresenceCache = { at: now, promise };
  // A failed read is not kept: the next caller tries again.
  promise.catch(() => { if (onlinePresenceCache.promise === promise) onlinePresenceCache = { at: 0, promise: null }; });
  return promise;
}

async function onlineRoster(db) {
  const fresh = await onlinePresence(db);
  const rel = await Promise.all(fresh.map((u) => onlineRelations(db, u.id)));
  return { people: fresh.map((u, i) => ({ ...u, ...rel[i] })) };
}

exports.onlineNow = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const me = decoded.uid;
  const db = admin.firestore();
  try {
    // The client asks every 15 s while visible (240 an hour) plus on every
    // return to the app; 480 leaves room for that.
    await enforceRateLimit(me, "onlineNow", 480, 60 * 60 * 1000);
    // The admin's switch is read live, so turning it off takes effect at once.
    const features = await db.collection("appConfig").doc("features").get().catch(() => null);
    if (features && features.exists && features.get("onlineNow") === false) return res.status(200).json({ on: false, people: [] });
    const roster = await onlineRoster(db);
    // Team members meet newcomers through their own hours, not Online now.
    const teamUids = new Set(await newcomerHostUids(db));
    if (teamUids.has(me)) return res.status(200).json({ on: true, people: [] });
    const others = roster.people.filter((u) => u.id !== me && !teamUids.has(u.id));
    if (!others.length) return res.status(200).json({ on: true, people: [] });

    // My own side comes from the same per-person cache as everyone else's.
    const mine = await onlineRelations(db, me);
    // Test accounts see only test accounts (newcomerHold.js); my own flag
    // from the presence list, or my user doc when I am not on it yet.
    const meRow = roster.people.find((u) => u.id === me);
    const meTest = meRow ? meRow.testAccount === true
      : (await db.collection("users").doc(me).get().catch(() => null))?.get?.("testAccount") === true;
    // («Teacher first» hold removed 2026-12-01 — it no longer hides anyone.)
    const people = others
      .filter((u) => !mine.blocks.has(u.id) && !mine.avoids.has(u.id)
        && !u.blocks.has(me) && !u.avoids.has(me) && u.minor === mine.minor
        && (u.testAccount === true) === meTest)
      // Free before busy, then whoever was seen most recently.
      .sort((a, b) => (a.status === "busy") - (b.status === "busy")
        || (b.lastSeen?.toMillis?.() || 0) - (a.lastSeen?.toMillis?.() || 0))
      .slice(0, ONLINE_NOW_MAX)
      .map((u) => ({ uid: u.id, name: u.name || "", level: u.level || null, photo: u.photo || null, busy: u.status === "busy" }));
    return res.status(200).json({ on: true, people });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[onlineNow]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

exports.canPair = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const peerUid = String((req.body || {}).peerUid || "").trim();
  if (!peerUid || peerUid.length > 128 || peerUid === decoded.uid) return res.status(400).json({ error: "invalid-peer" });
  // `direct` = biri konkret adama zəng edir (People siyahısı, profil, çat).
  // O halda CEFR fərqi qaydası düşür: o qayda yalnız AVTOMATİK cütləşdirmə
  // üçündür. getAgoraToken də eyni şəkildə hesablayır, yəni bu ön yoxlama ilə
  // əsl qapı eyni cavabı verir.
  const direct = (req.body || {}).direct === true;
  const db = admin.firestore();
  try {
    await enforceRateLimit(decoded.uid, "canPair", 120, 60 * 60 * 1000);
    // NƏZARƏTLİ CÜT — getAgoraToken-dəki İLƏ EYNİ. Bu istisna orada vardı,
    // burada yox idi, və nəticə tam görünməz bir tıxac oldu: 18 yaşdan kiçik
    // şagird komandaya zəng edəndə client ön-yoxlaması onu dayandırırdı
    // ("This call cannot be connected"), halbuki əsl qapı — token — icazə
    // verirdi. Serverdə 403 heç vaxt görünmədiyi üçün loglarda da izi yox idi.
    // İki yoxlama EYNİ cavabı verməlidir, yoxsa biri digərini yalançı çıxarır.
    const [meDoc, peerDoc] = await Promise.all([
      db.collection("users").doc(decoded.uid).get().catch(() => null),
      db.collection("users").doc(peerUid).get().catch(() => null),
    ]);
    const me = (meDoc && meDoc.exists ? meDoc.data() : null) || {};
    const peer = (peerDoc && peerDoc.exists ? peerDoc.data() : null) || {};
    const supervised = isSupervisedPair(decoded.uid, peerUid, me, peer);
    // Random matching (old APKs) is a session: both must be on this week's
    // list. A direct call to someone you know is not gated.
    if (!direct) {
      const roster = await rosterOf(db, bakuWeekKey(Date.now()));
      if (!weekRoster.inRoster(roster, decoded.uid) || !weekRoster.inRoster(roster, peerUid)) {
        return res.status(200).json({ ok: false, recent: false });
      }
    }

    const v = await pairVerdict(db, (r) => r.get(), decoded.uid, peerUid, {
      checkLevel: !direct,
      checkAge: !supervised,
    });
    // SƏBƏB: yalnız yaş qaydası açıqlanır, və yalnız yeganə maneə odursa.
    // Blok və "bir daha salma" susqun qalır — onları demək blok siyahısını
    // oxumağın yoluna çevrilərdi. Yaş isə zəng EDƏNİN öz profilindəki
    // məlumatdır: onu özünə demək heç nə sızdırmır, gizlətmək isə istifadəçini
    // səbəbsiz bir divarın qarşısında qoyur.
    const ageOnly = !v.ok && v.ageClash && !v.blocked && !v.avoided && !v.levelClash && !v.held && !v.testClash;
    if (!v.ok) {
      console.warn("[canPair] refused:", decoded.uid, "→", peerUid,
        JSON.stringify({ blocked: v.blocked, avoided: v.avoided, ageClash: v.ageClash, levelClash: v.levelClash, held: v.held, testClash: v.testClash, supervised, direct }));
    }
    return res.status(200).json({ ok: v.ok, recent: v.recent, ...(ageOnly ? { reason: "age" } : {}) });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[canPair]", e.message);
    return res.status(status).json({ error: e.message });
  }
});


// Bloka qoşulma nüvəsi. HTTP funksiyası da, təkrarlanan slotları materiallaşdıran
// planlaşdırıcı da eyni məntiqi işlədir — iki fərqli qoşulma yolu olmasın deyə.
// Tranzaksiya daxilində çağırılır; push commit-dən SONRA göndərilir.
async function joinSlotTx(db, tx, slot, uid, user) {
  // Only the admin's list for the block's week may join (weekRoster.js).
  if (!weekRoster.inRoster(await rosterOf(db, bakuWeekKey(slot.startMs), tx), uid)) {
    throw Object.assign(new Error("not-in-roster"), { httpStatus: 403 });
  }
  const slotRef = db.collection("practiceSlots").doc(slot.slotId);
  const membersRef = slotRef.collection("members");

  const membersSnap = await tx.get(membersRef.limit(SLOT_MAX_MEMBERS));
  const members = membersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

  if (members.some((m) => m.id === uid)) return { already: true };
  // A practice in an overlapping window (another start hour) is a clash.
  if ((await bookingsLib.overlappingBookingsTx(tx, db, uid, slot)).length) {
    throw Object.assign(new Error("busy-then"), { httpStatus: 409 });
  }
  // Planned practice needs the free weeks or a package (only while the
  // admin's switch is on).
  if (!await practiceAllowedTx(db, tx, uid, user, slot)) {
    throw Object.assign(new Error("no-practices-left"), { httpStatus: 403 });
  }

  // Not simply the first one waiting: someone this learner may be paired
  // with (pairVerdict), preferring a partner they have not met this week.
  const waiting = members.filter((m) => m.id !== uid && m.status === "waiting");
  const partner = waiting.length ? await choosePartnerTx(db, tx, uid, waiting, { [uid]: user }) : null;
  // Read before any write (transaction rule): planCallDocTx needs it.
  const callSnap = partner ? await tx.get(db.collection("calls").doc(callIdForPair(uid, partner.id))) : null;
  const now = admin.firestore.FieldValue.serverTimestamp();
  const usersCol = db.collection("users");

  tx.set(membersRef.doc(uid), {
    uid,
    name: user.name || "",
    level: user.level || null,
    joinedAt: now,
    status: partner ? "matched" : "waiting",
    ...(partner ? { pairedWith: partner.id, callId: callIdForPair(uid, partner.id) } : {}),
  });

  // upcomingCall is not written here any more: the booking below is the
  // record, and syncUpcomingCall derives the field from it.
  tx.set(usersCol.doc(uid), {
    practiceSlotIds: admin.firestore.FieldValue.arrayUnion(slot.slotId),
  }, { merge: true });

  if (partner) {
    const callId = callIdForPair(uid, partner.id);

    tx.set(membersRef.doc(partner.id), {
      status: "matched", pairedWith: uid, callId,
    }, { merge: true });

    const bookingId = bookingsLib.writeBookingTx(tx, db, {
      slot, uidA: uid, uidB: partner.id,
      nameA: user.name, nameB: partner.name,
      levelA: user.level, levelB: partner.level,
      source: "slot_match",
    });

    // status "accepted" QƏSDƏNDİR: "calling" olsaydı GlobalCallListener qarşı
    // tərəfin telefonunu ELƏ İNDİ çaldırardı. Randevu gələcəkdədir — hər iki
    // tərəf öz vaxtında bu kanala qoşulur (Chat.jsx matchedCall yolu).
    // The doc itself is written only close to the start (planCallDocTx).
    bookingsLib.planCallDocTx(tx, db, {
      callSnap, slot, callerUid: uid, receiverUid: partner.id,
      source: "slot_match", bookingId, nowMs: Date.now(), parseSlotId,
    });
  }

  const others = members.filter((m) => m.id !== uid);
  const waitingOthers = others.filter((m) => m.status === "waiting").length;
  const matchedOthers = others.filter((m) => m.status === "matched").length;

  tx.set(slotRef, {
    date: slot.date,
    startHour: slot.hour,
    startMs: slot.startMs,
    // Lövhə YALNIZ bu sənədi oxuyur — burada ad yoxdur, ona görə anonimlik
    // əlavə sorğu olmadan qorunur.
    waitingCount: partner ? waitingOthers - 1 : waitingOthers + 1,
    matchedCount: partner ? matchedOthers + 2 : matchedOthers,
    updatedAt: now,
  }, { merge: true });

  return {
    matched: !!partner,
    partnerId: partner ? partner.id : null,
    partnerName: partner ? (partner.name || "") : "",
    partnerLevel: partner ? (partner.level || null) : null,
    callId: partner ? callIdForPair(uid, partner.id) : null,
  };
}

// Fərqli bloklarda tək qalanları bir-birindən xəbərdar edir.
//
// Ssenari: biri 18:00-a, digəri 21:00-a yazılır. İkisi də "müsaitəm" deyib, ikisi
// də zəng istəyir, amma sistem heç nə edə bilmir — bloklar fərqlidir və eyni
// blokda iki nəfər olmadan cüt qurulmur. Nəticədə hər ikisi tək qalır.
//
// Həll: yeni gələn tək qalanda, HƏMİN GÜN başqa blokda tək gözləyənlərə bildiriş
// gedir. Onlar bir blok da əlavə etsə, cüt dərhal qurulur. Marker sayəsində
// hər istifadəçi gündə ƏN ÇOX BİR belə bildiriş alır — əks halda hər qoşulma
// bütün gözləyənlərə push atardı.
async function nudgeLoneWaiters(db, slot, joinerUid) {
  try {
    const snap = await db.collection("practiceSlots").where("date", "==", slot.date).get();
    for (const d of snap.docs) {
      if (d.id === slot.slotId) continue;
      if ((Number((d.data() || {}).waitingCount) || 0) <= 0) continue;
      const other = parseSlotId(d.id);
      if (!other || other.endMs <= Date.now()) continue;

      const waiting = await d.ref.collection("members")
        .where("status", "==", "waiting").limit(5).get();
      for (const m of waiting.docs) {
        if (m.id === joinerUid) continue;
        if (!(await claimSlotRun(db, `${slot.date}_nudge_${m.id}`))) continue;
        await sendPushToUser(db, m.id, {
          key: "slot_nearby",
          vars: { at: slot.startMs },
          type: "slot_nearby",
          url: "/",
        }).catch(() => null);
      }
    }
  } catch (e) {
    console.warn("[SlotNudge] failed:", e.message);
  }
}

// CEFR sıralaması — yalnız ego-boost mətnini seçmək üçün. Eşləşməyə TƏSİR ETMİR.
const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"];
const cefrRank = (level) => {
  const code = String(level || "").trim().slice(0, 2).toUpperCase();
  const i = CEFR_ORDER.indexOf(code);
  return i === -1 ? null : i;
};

// Copy is resolved inside sendPushToUser, in the recipient's own language and
// timezone — this only decides WHICH of the two framings to use.
function slotMatchPush(startMs, peerName, myRank, peerRank) {
  // Səviyyəsi daha yüksək tərəf zəngi ləğv etməsin deyə mentorluq çərçivəsi.
  const mentor = myRank !== null && peerRank !== null && myRank > peerRank;
  return {
    key: mentor ? "slot_matched_mentor" : "slot_matched",
    vars: { at: startMs, peerName },
    type: "slot_matched",
    url: "/",
  };
}

// The old slotHourLabel() lived here: it formatted "Bu gün 14:00" in Baku time
// and in Azerbaijani, then handed the finished string to every push. It could
// not do the right thing, because the SENDER does not know who is reading —
// the label has to be built per recipient. That job now belongs to
// pushText.slotTimeLabel(), which sendPushToUser calls with the reader's own
// language and timezone; callers pass `vars.at` (an absolute ms timestamp).

// Eşləşəndən SONRA həmin günün qalan bloklarını buraxır.
//
// Problem: `upcomingCall` istifadəçi sənədində TƏK sahədir, amma bir nəfər
// istədiyi qədər bloka yazıla bilir. Beş bloka yazılan şagird beş blokda da
// "waiting" qalırdı, yəni HƏR birində yenidən tutula bilirdi: ikinci eşləşmə
// birincinin upcomingCall-unun üstünə səssizcə minir, birinci blokun member
// sənədi isə "matched" qalır — şagird iki yerdə gözlənilir, birində görünür.
// teacherSetMatch bu vəziyyəti onsuz da 409 ilə rədd edirdi; avtomatik yolda
// isə heç bir yoxlama yox idi. Səhv cütləşmələrin kökü budur.
//
// Niyə YALNIZ həmin gün: bir gündə iki fərqli saatda danışmaq real ssenaridir
// deyil — bir zəngi olan adam həmin günün qalan saatlarında artıq gözlənilməz.
// Sabahkı və o biri günlərin seçimlərinə TOXUNULMUR.
//
// Niyə yalnız "waiting" sətirlər: "matched" bir sətri silmək BAŞQA birinin
// randevusunu dağıdardı. Belə sətir varsa (köhnə məlumatda ikiqat rezervasiya
// qalıbsa) ona dəymirik — orada qərar insana aiddir.
//
// Tranzaksiyadan KƏNARDA, commit-dən sonra işləyir: hər blok üçün ayrı-ayrı
// oxu lazımdır və hamısını bir tranzaksiyaya yığmaq eşləşmənin özünü blokun
// üzv sayına görə sındırardı. Ən pis halda burada bir blok buraxılmamış qalır
// — bu, əvvəlki davranışdır, yəni geriyə doğru təhlükəsizdir.
async function releaseOtherSlotsSameDay(db, uid, keepSlotId) {
  const keep = parseSlotId(keepSlotId);
  if (!keep) return [];

  const uSnap = await db.collection("users").doc(uid).get().catch(() => null);
  if (!uSnap || !uSnap.exists) return [];
  const ids = (uSnap.data() || {}).practiceSlotIds || [];

  const targets = ids.filter((id) => {
    if (id === keepSlotId) return false;
    const p = parseSlotId(id);
    return !!p && p.date === keep.date && p.endMs > Date.now();
  });

  const released = [];
  for (const slotId of targets) {
    try {
      const done = await db.runTransaction(async (tx) => {
        const slotRef = db.collection("practiceSlots").doc(slotId);
        const membersRef = slotRef.collection("members");
        const snap = await tx.get(membersRef.limit(SLOT_MAX_MEMBERS));
        const members = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        const mine = members.find((m) => m.id === uid);
        if (!mine || mine.status !== "waiting") return false;

        tx.delete(membersRef.doc(uid));
        tx.set(db.collection("users").doc(uid), {
          practiceSlotIds: admin.firestore.FieldValue.arrayRemove(slotId),
        }, { merge: true });

        // Sayğaclar qalan üzvlərdən yenidən hesablanır (leavePracticeSlot ilə
        // eyni pattern) — increment zənciri sürüşsə də sənəd özünü bərpa edir.
        let waitingCount = 0;
        let matchedCount = 0;
        for (const m of members) {
          if (m.id === uid) continue;
          if (m.status === "waiting") waitingCount += 1;
          else if (m.status === "matched") matchedCount += 1;
        }
        tx.set(slotRef, {
          waitingCount, matchedCount,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        return true;
      });
      if (done) released.push(slotId);
    } catch (e) {
      console.warn("[releaseOtherSlotsSameDay]", slotId, e.message);
    }
  }
  return released;
}

exports.joinPracticeSlot = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const slot = parseSlotId(req.body && req.body.slotId);
  if (!slot) return res.status(400).json({ error: "invalid-slot" });

  const now = Date.now();
  // Bitmiş bloka qoşulmaq mənasızdır; üfüqdən kənar slot lövhədə görünmür.
  if (slot.endMs <= now) return res.status(400).json({ error: "slot-past" });
  if (slot.startMs > now + SLOT_HORIZON_DAYS * DAY_MS) {
    return res.status(400).json({ error: "slot-too-far" });
  }

  const db = admin.firestore();

  try {
    await enforceRateLimit(uid, "practiceSlot", 60, 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const userSnap = await tx.get(db.collection("users").doc(uid));
      if (!userSnap.exists) throw Object.assign(new Error("user-not-found"), { httpStatus: 404 });
      return joinSlotTx(db, tx, slot, uid, userSnap.data() || {});
    });

    if (result.matched) {
      const meSnap = await db.collection("users").doc(uid).get();
      const me = meSnap.exists ? meSnap.data() : {};
      const myRank = cefrRank(me.level);
      const peerRank = cefrRank(result.partnerLevel);
      await Promise.all([
        sendPushToUser(db, uid, slotMatchPush(slot.startMs, result.partnerName, myRank, peerRank)),
        sendPushToUser(db, result.partnerId, slotMatchPush(slot.startMs, me.name, peerRank, myRank)),
      ]).catch(() => null);

      // Hər iki tərəf üçün həmin günün qalan blokları buraxılır. Bloklar
      // lövhədən səssizcə yox olmasın deyə buraxılan tərəfə ayrıca bildiriş
      // gedir — yalnız HƏQİQƏTƏN nəsə buraxılıbsa.
      for (const who of [uid, result.partnerId]) {
        const freed = await releaseOtherSlotsSameDay(db, who, slot.slotId);
        if (freed.length > 0) {
          await sendPushToUser(db, who, {
            key: "slot_day_cleared",
            vars: { at: slot.startMs },
            type: "slot_day_cleared",
            url: "/",
          }).catch(() => null);
        }
      }
    } else if (!result.already) {
      // Tək qaldıq — həmin gün başqa blokda tək gözləyənlərə xəbər ver.
      await nudgeLoneWaiters(db, slot, uid);
    }

    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[joinPracticeSlot]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

exports.leavePracticeSlot = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const slot = parseSlotId(req.body && req.body.slotId);
  if (!slot) return res.status(400).json({ error: "invalid-slot" });

  const db = admin.firestore();

  try {
    await enforceRateLimit(uid, "practiceSlot", 60, 60 * 60 * 1000);

    const released = await db.runTransaction(async (tx) => {
      const slotRef = db.collection("practiceSlots").doc(slot.slotId);
      const membersRef = slotRef.collection("members");
      const membersSnap = await tx.get(membersRef.limit(SLOT_MAX_MEMBERS));
      const members = membersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

      const mine = members.find((m) => m.id === uid);
      if (!mine) return null;
      const partnerId = mine.pairedWith || null;
      const others = members.filter((m) => m.id !== uid);
      // Azad olan tərəf üçün blokda başqa gözləyən varsa, DƏRHAL yeni cüt
      // qurulur. Bunsuz iki nəfər eyni blokda "gözləyir" statusunda qalıb
      // bir-birini heç vaxt görmürdü — koordinasiya probleminin özü qayıdırdı.
      const partner = partnerId ? others.find((m) => m.id === partnerId) : null;
      const rematch = partner
        ? await choosePartnerTx(db, tx, partnerId,
          others.filter((m) => m.id !== partnerId && m.status === "waiting"), {})
        : null;
      // Reads before writes: the cancelled pair's call doc, and the new pair's.
      const oldCallRef = partner ? db.collection("calls").doc(callIdForPair(uid, partnerId)) : null;
      const [oldCallSnap, newCallSnap] = await Promise.all([
        oldCallRef ? tx.get(oldCallRef) : null,
        rematch ? tx.get(db.collection("calls").doc(callIdForPair(partnerId, rematch.id))) : null,
      ]);

      const usersCol = db.collection("users");
      const del = admin.firestore.FieldValue.delete();
      const now = admin.firestore.FieldValue.serverTimestamp();
      const nowMs = Date.now();

      tx.delete(membersRef.doc(uid));
      tx.set(usersCol.doc(uid), {
        practiceSlotIds: admin.firestore.FieldValue.arrayRemove(slot.slotId),
      }, { merge: true });

      if (partner) {
        bookingsLib.closeBookingTx(tx, db, {
          slot, uidA: uid, uidB: partnerId, status: "cancelled",
          extra: { cancelledBy: uid, late: slot.startMs - nowMs < LATE_CANCEL_MS }, nowMs,
        });
        // The cancelled appointment's doc must not stay "accepted": opening
        // the chat on an old app build would still walk into it.
        const oc = oldCallSnap && oldCallSnap.exists ? (oldCallSnap.data() || {}) : null;
        if (oc && oc.status === "accepted" && oc.slotId === slot.slotId && !bookingsLib.callIsLive(oc, nowMs)) {
          tx.set(oldCallRef, { status: "cancelled" }, { merge: true });
        }
      }

      if (partner && rematch) {
        const newCallId = callIdForPair(partnerId, rematch.id);
        for (const [a, b] of [[partnerId, rematch], [rematch.id, partner]]) {
          tx.set(membersRef.doc(a), { status: "matched", pairedWith: b.id, callId: newCallId }, { merge: true });
        }
        const bookingId = bookingsLib.writeBookingTx(tx, db, {
          slot, uidA: partnerId, uidB: rematch.id,
          nameA: partner.name, nameB: rematch.name,
          levelA: partner.level, levelB: rematch.level,
          source: "slot_match", nowMs,
        });
        bookingsLib.planCallDocTx(tx, db, {
          callSnap: newCallSnap, slot, callerUid: partnerId, receiverUid: rematch.id,
          source: "slot_match", bookingId, nowMs, parseSlotId,
        });
      } else if (partner) {
        tx.set(membersRef.doc(partnerId), {
          status: "waiting", pairedWith: del, callId: del,
        }, { merge: true });
      }

      // Sayğaclar son vəziyyətdən yenidən hesablanır — increment zənciri
      // sürüşsə də sənəd özünü bərpa edir.
      let waitingCount = 0;
      let matchedCount = 0;
      for (const m of others) {
        let status = m.status;
        if (partner && m.id === partnerId) status = rematch ? "matched" : "waiting";
        else if (rematch && m.id === rematch.id) status = "matched";
        if (status === "waiting") waitingCount += 1;
        else if (status === "matched") matchedCount += 1;
      }
      tx.set(slotRef, { waitingCount, matchedCount, updatedAt: now }, { merge: true });

      return {
        partnerId,
        partnerName: partner ? (partner.name || "") : "",
        rematchId: rematch ? rematch.id : null,
        rematchName: rematch ? (rematch.name || "") : "",
        wasMatched: mine.status === "matched",
      };
    });

    // Only a CONFIRMED booking counts: leaving a block you were merely waiting
    // in is changing your availability, not letting anyone down.
    if (released && released.wasMatched) {
      const lead = slot.startMs - Date.now();
      await recordAttendance(db, `${slot.slotId}_${uid}_cancel`, uid,
        lead < LATE_CANCEL_MS ? "late_cancel" : "cancelled", slot.startMs,
        { slotId: slot.slotId, leadMinutes: Math.round(lead / 60000), peerUid: released.partnerId || null });
      if (lead < LATE_CANCEL_MS) await refreshReliability(db, uid);
    }

    if (released && released.partnerId) {
      if (released.rematchId) {
        // Yeni cüt quruldu — "planı dəyişdi" mesajı yanlış olardı, birbaşa
        // təsdiq göndərilir.
        await Promise.all([
          sendPushToUser(db, released.partnerId, {
            key: "slot_matched",
            vars: { at: slot.startMs, peerName: released.rematchName },
            type: "slot_matched", url: "/",
          }),
          sendPushToUser(db, released.rematchId, {
            key: "slot_matched",
            vars: { at: slot.startMs, peerName: released.partnerName },
            type: "slot_matched", url: "/",
          }),
        ]).catch(() => null);
      } else {
        // ÜZÜ QORUYAN mətn: rədd olunma və ad KEÇMİR. "X səni rədd etdi" hissi
        // istifadəçini tətbiqdən uzaqlaşdırır — bax plan sənədindəki qərar.
        await sendPushToUser(db, released.partnerId, {
          key: "slot_released",
          vars: { at: slot.startMs },
          type: "slot_released", url: "/",
        }).catch(() => null);
      }
    }

    return res.status(200).json({
      ok: true,
      released: !!(released && released.partnerId),
      rematched: !!(released && released.rematchId),
    });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[leavePracticeSlot]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// Təkrarlanan qrafik: "hər gün 14:00" / "hər Çərşənbə 20:00". Bir dəfə qurulur,
// planlaşdırıcı hər gün növbəti günləri özü doldurur — lövhə iki həftədən sonra
// özü-özünü doldurur və heç kim hər gün yenidən vaxt seçmir.
exports.setRecurringSlots = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const raw = (req.body && req.body.recurringSlots) || [];
  if (!Array.isArray(raw)) return res.status(400).json({ error: "invalid-schedule" });

  const seen = new Set();
  const recurringSlots = [];
  for (const item of raw) {
    const hour = Number(item && item.hour);
    const day = item && item.day;
    const dayOk = day === "daily" || (Number.isInteger(Number(day)) && Number(day) >= 0 && Number(day) <= 6);
    if (!SLOT_BLOCK_HOURS.includes(hour) || !dayOk) continue;
    const key = `${day}-${hour}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recurringSlots.push({ day: day === "daily" ? "daily" : Number(day), hour });
    if (recurringSlots.length >= 14) break;
  }

  try {
    await enforceRateLimit(decoded.uid, "practiceSlot", 60, 60 * 60 * 1000);
    await admin.firestore().collection("users").doc(decoded.uid)
      .set({ recurringSlots }, { merge: true });
    return res.status(200).json({ ok: true, recurringSlots });
  } catch (e) {
    if (e.httpStatus !== 429) console.error("[setRecurringSlots]", e.message);
    return res.status(e.httpStatus || 500).json({ error: e.message });
  }
});

// ─── Randevu vaxtının dəyişdirilməsi (qarşı tərəfin razılığı ilə) ──
// Vaxtı təkbaşına dəyişmək olmaz: randevunun bütün dəyəri qarşı tərəfin ona
// güvənməsidir. Ona görə axın təklif → razılıq şəklindədir. Rədd halında heç
// nə dəyişmir və KÖHNƏ randevu olduğu kimi qalır — yəni "yox" demək zəngi
// itirmək demək deyil, bu da rədd etməyi asanlaşdırır.
exports.proposeSlotChange = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const from = parseSlotId(req.body && req.body.fromSlotId);
  const to = parseSlotId(req.body && req.body.toSlotId);
  if (!from || !to) return res.status(400).json({ error: "invalid-slot" });
  if (from.slotId === to.slotId) return res.status(400).json({ error: "same-slot" });

  const now = Date.now();
  if (to.endMs <= now) return res.status(400).json({ error: "slot-past" });
  // A booking can be up to BOOKING_HORIZON_DAYS out, so it can be moved as far.
  if (to.startMs > now + BOOKING_HORIZON_DAYS * DAY_MS) {
    return res.status(400).json({ error: "slot-too-far" });
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "slotChange", 20, 60 * 60 * 1000);

    const meRef = db.collection("practiceSlots").doc(from.slotId).collection("members").doc(uid);
    const meSnap = await meRef.get();
    if (!meSnap.exists) throw fail(404, "not-in-slot");
    const me = meSnap.data() || {};
    if (me.status !== "matched" || !me.pairedWith) throw fail(409, "not-matched");

    // Hədəf blokda tərəflərdən biri onsuz da varsa köçürmə mürəkkəbləşir
    // (orada başqası ilə cütləşmiş ola bilər) — bu halı sadəcə rədd edirik.
    const targetMembers = db.collection("practiceSlots").doc(to.slotId).collection("members");
    const [meThere, peerThere] = await Promise.all([
      targetMembers.doc(uid).get(),
      targetMembers.doc(me.pairedWith).get(),
    ]);
    if (meThere.exists || peerThere.exists) throw fail(409, "already-in-target");

    const requestId = `${from.slotId}_${uid}`;
    await db.collection("slotChanges").doc(requestId).set({
      fromSlotId: from.slotId,
      toSlotId: to.slotId,
      proposerUid: uid,
      proposerName: me.name || "",
      peerUid: me.pairedWith,
      status: "pending",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    await sendPushToUser(db, me.pairedWith, {
      key: "slot_change_request",
      vars: { at: to.startMs, peerName: me.name },
      type: "slot_change_request",
      url: "/",
    }).catch(() => null);

    return res.status(200).json({ ok: true, requestId });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[proposeSlotChange]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

exports.respondSlotChange = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const { requestId, accept } = req.body || {};
  if (!requestId || typeof requestId !== "string") {
    return res.status(400).json({ error: "invalid-request" });
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    await enforceRateLimit(uid, "slotChange", 20, 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const reqRef = db.collection("slotChanges").doc(requestId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists) throw fail(404, "request-not-found");
      const r = reqSnap.data() || {};
      if (r.peerUid !== uid) throw fail(403, "not-your-request");
      if (r.status !== "pending") throw fail(409, "already-answered");

      const now = admin.firestore.FieldValue.serverTimestamp();

      if (accept !== true) {
        tx.update(reqRef, { status: "declined", respondedAt: now });
        return { accepted: false, proposerUid: r.proposerUid, toSlotId: r.toSlotId };
      }

      const from = parseSlotId(r.fromSlotId);
      const to = parseSlotId(r.toSlotId);
      if (!from || !to) throw fail(400, "invalid-slot");
      if (to.endMs <= Date.now()) throw fail(400, "slot-past");

      const fromRef = db.collection("practiceSlots").doc(from.slotId);
      const toRef = db.collection("practiceSlots").doc(to.slotId);
      const [fromMembersSnap, toMembersSnap] = await Promise.all([
        tx.get(fromRef.collection("members").limit(SLOT_MAX_MEMBERS)),
        tx.get(toRef.collection("members").limit(SLOT_MAX_MEMBERS)),
      ]);
      const fromMembers = fromMembersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      const toMembers = toMembersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

      const a = fromMembers.find((m) => m.id === r.proposerUid);
      const b = fromMembers.find((m) => m.id === uid);
      if (!a || !b || a.pairedWith !== uid || b.pairedWith !== r.proposerUid) {
        // Aralıqda biri ləğv edibsə köçürüləcək cüt yoxdur.
        throw fail(409, "pair-gone");
      }

      const callId = callIdForPair(a.id, b.id);
      const usersCol = db.collection("users");
      // One practice a day holds here too: moving onto a day where either
      // already has another booked call is refused.
      const [aDay, bDay, callSnap] = await Promise.all([
        bookingsLib.sameDayBookingsTx(tx, db, a.id, to),
        bookingsLib.sameDayBookingsTx(tx, db, b.id, to),
        tx.get(db.collection("calls").doc(callId)),
      ]);
      const elsewhere = (docs) => docs.some((d) => d.get("slotId") !== from.slotId);
      if (elsewhere(aDay) || elsewhere(bDay)) throw fail(409, "busy-that-day");
      const nowMs = Date.now();

      // Köhnə blokdan çıxar.
      tx.delete(fromRef.collection("members").doc(a.id));
      tx.delete(fromRef.collection("members").doc(b.id));
      const fromOthers = fromMembers.filter((m) => m.id !== a.id && m.id !== b.id);
      tx.set(fromRef, {
        waitingCount: fromOthers.filter((m) => m.status === "waiting").length,
        matchedCount: fromOthers.filter((m) => m.status === "matched").length,
        updatedAt: now,
      }, { merge: true });

      // Yeni bloka cüt olaraq köçür. Hədəfdə gözləyən varsa o, gözləməkdə
      // qalır — bu cüt artıq bir-birinə bağlıdır.
      for (const [x, y] of [[a, b], [b, a]]) {
        tx.set(toRef.collection("members").doc(x.id), {
          uid: x.id, name: x.name || "", level: x.level || null,
          joinedAt: now, status: "matched", pairedWith: y.id, callId,
        });
        tx.set(usersCol.doc(x.id), {
          practiceSlotIds: admin.firestore.FieldValue.arrayRemove(from.slotId),
        }, { merge: true });
        tx.set(usersCol.doc(x.id), {
          practiceSlotIds: admin.firestore.FieldValue.arrayUnion(to.slotId),
        }, { merge: true });
      }
      tx.set(toRef, {
        date: to.date, startHour: to.hour, startMs: to.startMs,
        waitingCount: toMembers.filter((m) => m.status === "waiting").length,
        matchedCount: toMembers.filter((m) => m.status === "matched").length + 2,
        updatedAt: now,
      }, { merge: true });

      // The booking moves with the pair; upcomingCall follows via the trigger.
      bookingsLib.closeBookingTx(tx, db, {
        slot: from, uidA: a.id, uidB: b.id, status: "moved", extra: { movedTo: to.slotId }, nowMs,
      });
      const bookingId = bookingsLib.writeBookingTx(tx, db, {
        slot: to, uidA: a.id, uidB: b.id,
        nameA: a.name, nameB: b.name, levelA: a.level, levelB: b.level,
        source: "slot_change", nowMs,
      });
      const plan = bookingsLib.planCallDocTx(tx, db, {
        callSnap, slot: to, callerUid: a.id, receiverUid: b.id,
        source: "slot_match", bookingId, nowMs, parseSlotId,
      });
      // A doc already prepared for the OLD time must not stay open.
      const oc = callSnap.exists ? (callSnap.data() || {}) : {};
      if (plan === "deferred" && oc.status === "accepted" && oc.slotId === from.slotId) {
        tx.set(callSnap.ref, { status: "cancelled" }, { merge: true });
      }
      tx.update(reqRef, { status: "accepted", respondedAt: now });

      return { accepted: true, proposerUid: r.proposerUid, toSlotId: r.toSlotId };
    });

    const to = parseSlotId(result.toSlotId);
    await sendPushToUser(db, result.proposerUid, result.accepted
      ? {
        key: "slot_change_accepted",
        vars: { at: to ? to.startMs : undefined },
        type: "slot_change_accepted", url: "/",
      }
      : {
        key: "slot_change_declined",
        type: "slot_change_declined", url: "/",
      }).catch(() => null);

    return res.status(200).json({ ok: true, accepted: result.accepted });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[respondSlotChange]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ─── Müəllim əl ilə zəng təyin edir ─────────────────────────────
// The board pairs whoever happens to land in the same block. A teacher needs
// the opposite: "these two, at this hour" — a weak student with a stronger one,
// two people preparing the same exam, a pair who missed each other last week.
//
// This is the ONLY write path that creates a pair without both sides opting in,
// so it is fenced on three sides: the caller must be a teacher, BOTH students
// must be on that teacher's roster, and neither may already owe a call at
// another time. It reuses joinSlotTx's data shapes exactly — member docs,
// upcomingCall, calls/{callId} with status "accepted" — so from the students'
// phones a teacher-set call is indistinguishable from a self-booked one and
// every downstream path (reminder, no-show janitor, leave, slot change) keeps
// working with no special case.
// Səhv qurulmuş cütü sökür — müəllim və ya admin üçün.
//
// Buna ehtiyac teacherSetMatch-in ÖZ qorumasından doğur: hər iki şagird boş
// olmalıdır, yoxsa 409 "student-a-busy". Yəni səhv cüt yarananda müəllim onun
// üstündən düzgün cütü YAZA BİLMİRDİ — əvvəlcə sökmək lazımdır, sökmək üçünsə
// heç bir yol yox idi. Bu funksiya həmin boşluğu bağlayır.
//
// Nə edir: hər ikisini "waiting"-ə qaytarır, upcomingCall-larını silir, zəng
// sənədini ləğv edir. Blokdan ÇIXARMIR — şagird həmin saatda boş qalmaq
// istəyir, sadəcə bu partnyorla yox. Avtomatik rematch QƏSDƏN edilmir:
// leavePracticeSlot azad olanı dərhal başqası ilə cütləşdirir, burada isə
// niyyət məhz "bu cüt olmasın"dır — dərhal yeni cüt qurmaq müəllimin düzgün
// cütü təyin etməsinə mane olardı.
//
// İcazə: admin hər cütü söküb bilər; müəllim isə cütdə ƏN AZI BİR şagirdi
// ona bağlıdırsa. Qarşı tərəf zərər görmür — blokda qalır və yenidən
// eşləşə bilər.
// The cancel itself, shared by cancelSlotMatch and adminAccess suspend:
// both members back to waiting, the booking closed as cancelled, the T−15
// call doc (if written) cancelled. isAdminCaller skips the teacher check.
async function cancelSlotPairCore(db, { slot, slotId, studentUid, callerUid, isAdminCaller }) {
  return db.runTransaction(async (tx) => {
    const slotRef = db.collection("practiceSlots").doc(slotId);
    const membersRef = slotRef.collection("members");
    const membersSnap = await tx.get(membersRef.limit(SLOT_MAX_MEMBERS));
    const members = membersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

    const mine = members.find((m) => m.id === studentUid);
    if (!mine) throw Object.assign(new Error("not-in-slot"), { httpStatus: 404 });
    if (mine.status !== "matched" || !mine.pairedWith) {
      throw Object.assign(new Error("not-matched"), { httpStatus: 409 });
    }
    const peerId = mine.pairedWith;

    // İcazə yoxlaması oxu mərhələsindədir — tranzaksiyada bütün oxular
    // yazılardan ƏVVƏL olmalıdır.
    let allowed = isAdminCaller;
    let byName = "";
    const [aSnap, bSnap, callerSnap] = await Promise.all([
      tx.get(db.collection("users").doc(studentUid)),
      tx.get(db.collection("users").doc(peerId)),
      tx.get(db.collection("users").doc(callerUid)),
    ]);
    byName = (callerSnap.exists ? (callerSnap.data() || {}).name : "") || "";
    if (!allowed) {
      const a = aSnap.exists ? aSnap.data() || {} : {};
      const b = bSnap.exists ? bSnap.data() || {} : {};
      allowed = a.teacherId === callerUid || b.teacherId === callerUid;
    }
    if (!allowed) throw Object.assign(new Error("not-your-student"), { httpStatus: 403 });

    const del = admin.firestore.FieldValue.delete();

    for (const id of [studentUid, peerId]) {
      tx.set(membersRef.doc(id), { status: "waiting", pairedWith: del, callId: del }, { merge: true });
    }
    bookingsLib.closeBookingTx(tx, db, {
      slot, uidA: studentUid, uidB: peerId, status: "cancelled", extra: { cancelledBy: callerUid },
    });

    if (mine.callId) {
      tx.set(db.collection("calls").doc(mine.callId), {
        status: "cancelled",
        cancelledBy: callerUid,
        cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    }

    let waitingCount = 0;
    let matchedCount = 0;
    for (const m of members) {
      const status = (m.id === studentUid || m.id === peerId) ? "waiting" : m.status;
      if (status === "waiting") waitingCount += 1;
      else if (status === "matched") matchedCount += 1;
    }
    tx.set(slotRef, {
      waitingCount, matchedCount,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    return { peerId, byName };
  });
}

exports.cancelSlotMatch = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const callerUid = decoded.uid;
  const { slotId, studentUid } = req.body || {};
  if (!slotId || typeof slotId !== "string") return res.status(400).json({ error: "invalid-slot" });
  if (!studentUid || typeof studentUid !== "string") return res.status(400).json({ error: "invalid-student" });

  const slot = parseSlotId(slotId);
  if (!slot) return res.status(400).json({ error: "invalid-slot" });

  const db = admin.firestore();

  try {
    await enforceRateLimit(callerUid, "cancelSlotMatch", 60, 24 * 60 * 60 * 1000);

    const result = await cancelSlotPairCore(db, {
      slot, slotId, studentUid, callerUid, isAdminCaller: isAdminToken(decoded),
    });

    await Promise.all([studentUid, result.peerId].map((id) => sendPushToUser(db, id, {
      key: "slot_match_cancelled",
      vars: { at: slot.startMs, byName: result.byName },
      type: "slot_match_cancelled", url: "/",
    }))).catch(() => null);

    return res.status(200).json({ ok: true, peerId: result.peerId });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[cancelSlotMatch]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ── Pair booking core ─────────────────────────────────────────
// Writes a confirmed pair into one slot block: member docs, the bookings/
// record (upcomingCall is derived from it), the calls/{id} doc when the start
// is close, and recomputed counters. Shared by teacherSetMatch and
// respondMatchOffer so a hand-made pair behaves exactly like one the board
// made — reminders, no-show marking, block close and cancelSlotMatch all key
// off these same documents.
// Runs INSIDE a transaction; the caller has already read users uidA/uidB (a, b)
// in that transaction and done its own authorisation. `marker` is stamped on
// every written doc to record who set the pair up. With `oneADay` it throws
// 409 when either person already has a booked call on the same Baku day.
const slotFail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

async function bookPairTx(db, tx, { uidA, uidB, a, b, slot, now, marker, source, oneADay = true, replaceInBlock = true }) {
  const usersCol = db.collection("users");
  // ── One practice a day ────────────────────────────────────
  // The weekly plan spreads practice out: never two on the same Baku day.
  // A teacher or the admin pairing by hand is NOT held to that (Polad
  // 2026-09-30: Sabina had a call with Nisa and he could not add one with
  // Rümeysa later that day). Two pairs in the SAME block are still
  // impossible — the member docs below re-pair within a block.
  // Overlapping windows (another start hour within two hours) always clash,
  // even for a hand-made pair on a day that allows two.
  const [aDay, bDay, aNear, bNear, callSnap] = await Promise.all([
    oneADay ? bookingsLib.sameDayBookingsTx(tx, db, uidA, slot) : [],
    oneADay ? bookingsLib.sameDayBookingsTx(tx, db, uidB, slot) : [],
    bookingsLib.overlappingBookingsTx(tx, db, uidA, slot),
    bookingsLib.overlappingBookingsTx(tx, db, uidB, slot),
    tx.get(db.collection("calls").doc(callIdForPair(uidA, uidB))),
  ]);
  if (aDay.length || aNear.length) throw slotFail(409, "student-a-busy");
  if (bDay.length || bNear.length) throw slotFail(409, "student-b-busy");
  // A proposal (weekly plan or the admin's) uses up a practice; a teacher
  // pairing their own student by hand does not.
  if (source === "admin_offer") {
    const cfg = await billingConfigOf(db, tx);
    if (!await practiceAllowedTx(db, tx, uidA, a, slot, cfg)) throw slotFail(409, "student-a-no-practices");
    if (!await practiceAllowedTx(db, tx, uidB, b, slot, cfg)) throw slotFail(409, "student-b-no-practices");
  }

  const slotRef = db.collection("practiceSlots").doc(slot.slotId);
  const membersRef = slotRef.collection("members");
  const membersSnap = await tx.get(membersRef.limit(SLOT_MAX_MEMBERS));
  const members = membersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

  // A teacher or the admin choosing a pair by hand may cross levels, but not
  // a block, a "don't pair me again" or the minor/adult line.
  const verdict = await pairVerdict(db, (r) => tx.get(r), uidA, uidB, { known: { [uidA]: a, [uidB]: b }, checkLevel: false });
  if (!verdict.ok) throw slotFail(409, "pair-not-allowed");

  const memA = members.find((m) => m.id === uidA) || null;
  const memB = members.find((m) => m.id === uidB) || null;
  // Already exactly this pair? Nothing to write, and above all nothing to
  // notify — a teacher pressing the button twice must not push twice.
  if (memA && memB && memA.pairedWith === uidB && memB.pairedWith === uidA) {
    return { alreadyPaired: true, released: [], callId: callIdForPair(uidA, uidB) };
  }

  // An accepted proposal must never silently cancel a pair someone already
  // has in this block; only a teacher re-pairing on purpose replaces one.
  if (!replaceInBlock) {
    if (memA && memA.status === "matched" && memA.pairedWith && memA.pairedWith !== uidB) throw slotFail(409, "student-a-busy");
    if (memB && memB.status === "matched" && memB.pairedWith && memB.pairedWith !== uidA) throw slotFail(409, "student-b-busy");
  }

  const now2 = admin.firestore.FieldValue.serverTimestamp();
  const del = admin.firestore.FieldValue.delete();
  const callId = callIdForPair(uidA, uidB);

  // ── Release whoever these two were paired with IN THIS BLOCK ──
  // They go back to "waiting" rather than being dropped: they still said
  // they were free at this hour, and the next joiner can take them.
  const released = [];
  for (const mem of [memA, memB]) {
    const exPartnerId = mem && mem.pairedWith;
    if (!exPartnerId || exPartnerId === uidA || exPartnerId === uidB) continue;
    released.push(exPartnerId);
    tx.set(membersRef.doc(exPartnerId), {
      status: "waiting", pairedWith: del, callId: del,
    }, { merge: true });
    bookingsLib.closeBookingTx(tx, db, {
      slot, uidA: mem.id, uidB: exPartnerId, status: "cancelled", extra: { replacedBy: source },
    });
    if (mem.callId) {
      tx.set(db.collection("calls").doc(mem.callId), { status: "cancelled" }, { merge: true });
    }
  }

  // ── Write the pair ────────────────────────────────────────
  for (const [uid, u, mem, peerUid] of [
    [uidA, a, memA, uidB],
    [uidB, b, memB, uidA],
  ]) {
    tx.set(membersRef.doc(uid), {
      uid,
      name: u.name || "",
      level: u.level || null,
      // A member who was already in the block keeps their original
      // joinedAt; only a newly added one is stamped now.
      ...(mem ? {} : { joinedAt: now2 }),
      status: "matched",
      pairedWith: peerUid,
      callId,
      ...marker,
    }, { merge: true });

    tx.set(usersCol.doc(uid), {
      practiceSlotIds: admin.firestore.FieldValue.arrayUnion(slot.slotId),
    }, { merge: true });
  }

  // The booking is the record; upcomingCall is derived from it (syncUpcomingCall).
  const bookingId = bookingsLib.writeBookingTx(tx, db, {
    slot, uidA, uidB, nameA: a.name, nameB: b.name, levelA: a.level, levelB: b.level,
    source, marker, nowMs: now,
  });
  // status "accepted", not "calling": the appointment is in the FUTURE, so
  // nobody's phone may ring now. Written only close to the start.
  bookingsLib.planCallDocTx(tx, db, {
    callSnap, slot, callerUid: uidA, receiverUid: uidB, source, marker, bookingId, nowMs: now, parseSlotId,
  });

  // Counters recomputed from the FINAL state rather than incremented —
  // the same self-healing pattern leavePracticeSlot uses, and the reason
  // an increment-by-2 would have been wrong here: either student may
  // already have been counted as waiting in this block.
  const finalStatus = new Map(members.map((m) => [m.id, m.status]));
  released.forEach((id) => finalStatus.set(id, "waiting"));
  finalStatus.set(uidA, "matched");
  finalStatus.set(uidB, "matched");
  let waitingCount = 0;
  let matchedCount = 0;
  for (const st of finalStatus.values()) {
    if (st === "waiting") waitingCount += 1;
    else if (st === "matched") matchedCount += 1;
  }
  tx.set(slotRef, {
    date: slot.date, startHour: slot.hour, startMs: slot.startMs,
    waitingCount, matchedCount, updatedAt: now2,
  }, { merge: true });

  return { alreadyPaired: false, released, callId };
}

// After a pair is committed: tell both people (in their own language and
// time zone), tell anyone who lost a partner in that block, and release the
// rest of their day — a booked person must not be caught by another block.
async function afterPairBooked(db, { uidA, uidB, slot, released, pushFor }) {
  await Promise.all([
    sendPushToUser(db, uidA, pushFor(uidA)),
    sendPushToUser(db, uidB, pushFor(uidB)),
    ...released.map((id) => sendPushToUser(db, id, {
      key: "slot_released",
      vars: { at: slot.startMs },
      type: "slot_released", url: "/",
    })),
  ]).catch(() => null);

  for (const who of [uidA, uidB]) {
    const freed = await releaseOtherSlotsSameDay(db, who, slot.slotId);
    if (freed.length > 0) {
      await sendPushToUser(db, who, {
        key: "slot_day_cleared",
        vars: { at: slot.startMs },
        type: "slot_day_cleared", url: "/",
      }).catch(() => null);
    }
  }
}

exports.teacherSetMatch = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const teacherUid = decoded.uid;

  const body = req.body || {};
  const uidA = String(body.studentA || body.studentA_uid || "").trim();
  const uidB = String(body.studentB || body.studentB_uid || "").trim();
  if (!uidA || !uidB || uidA.length > 128 || uidB.length > 128) {
    return res.status(400).json({ error: "invalid-student" });
  }
  if (uidA === uidB) return res.status(400).json({ error: "same-student" });
  if (uidA === teacherUid || uidB === teacherUid) {
    return res.status(400).json({ error: "invalid-student" });
  }

  const slot = parseSlotId(body.slotId);
  if (!slot) return res.status(400).json({ error: "invalid-slot" });

  const now = Date.now();
  if (slot.endMs <= now) return res.status(400).json({ error: "slot-past" });
  if (slot.startMs > now + BOOKING_HORIZON_DAYS * DAY_MS) {
    return res.status(400).json({ error: "slot-too-far" });
  }

  const db = admin.firestore();
  const fail = (status, message) => Object.assign(new Error(message), { httpStatus: status });

  try {
    // Same ceiling as nudgeStudent: far above any real class, still bounded.
    await enforceRateLimit(teacherUid, "teacherSetMatch", 40, 24 * 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const usersCol = db.collection("users");
      const [teacherSnap, aSnap, bSnap] = await Promise.all([
        tx.get(usersCol.doc(teacherUid)),
        tx.get(usersCol.doc(uidA)),
        tx.get(usersCol.doc(uidB)),
      ]);

      const teacher = teacherSnap.exists ? (teacherSnap.data() || {}) : {};
      if (teacher.role !== "teacher" && teacher.teacherEligible !== true) {
        throw fail(403, "not-a-teacher");
      }
      if (!aSnap.exists || !bSnap.exists) throw fail(404, "student-not-found");

      const a = aSnap.data() || {};
      const b = bSnap.data() || {};
      // A teacher may only schedule for their OWN students. Without this the
      // endpoint would let any teacher account pair two arbitrary strangers.
      if (a.teacherId !== teacherUid || b.teacherId !== teacherUid) {
        throw fail(403, "not-your-student");
      }

      const booked = await bookPairTx(db, tx, {
        uidA, uidB, a, b, slot, now,
        marker: { setByTeacher: teacherUid },
        source: "teacher_match",
        oneADay: false,
      });
      return {
        ...booked,
        nameA: a.name || "",
        nameB: b.name || "",
        teacherName: teacher.name || "",
      };
    });

    if (!result.alreadyPaired) {
      // Pushes go out AFTER the commit (a transaction can retry; a push cannot
      // be un-sent).
      const { teacherName } = result;
      await afterPairBooked(db, {
        uidA, uidB, slot, released: result.released,
        pushFor: (uid) => ({
          key: "teacher_scheduled_call",
          vars: { at: slot.startMs, peerName: uid === uidA ? result.nameB : result.nameA, teacherName },
          type: "teacher_scheduled_call", url: "/",
        }),
      });
    }

    return res.status(200).json({
      ok: true,
      alreadyPaired: !!result.alreadyPaired,
      callId: result.callId || null,
      released: result.released.length,
    });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[teacherSetMatch]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ─── Admin match offers: two-sided confirmation ─────────────────
// The admin pairs two learners by hand, but NOTHING is booked until both say
// yes. This replaces the old routine of asking one person, promising them a
// partner, then hearing "no" from the other — which left the first person
// holding a promise nobody could keep.
//
//   adminProposeMatch → matchOffers/{id} status "pending", push to both
//   respondMatchOffer → accept: waits for the other; the second accept books
//                       the pair through bookPairTx (same docs as any pair)
//                     → decline: the offer closes. WHO declined and WHY goes
//                       to matchOfferNotes/{id}, which only the admin can
//                       read. The other person is told "this time did not
//                       work out", and only if they had already said yes.
//   adminCancelOffer  → the admin withdraws a pending offer.
//
// One pending offer per person per day: two open promises for one evening is
// the same problem in a new place. (A weekly plan sends several, on different days.)
const OFFER_DECLINE_REASONS = {
  "not-free": "not free at that time",
  "other-partner": "prefers another partner",
  "other": "other reason",
};

// Reads (inside a transaction) the pending offers a person is in, split into
// still-live ones and ones whose block has already started.
async function livePendingOffersTx(db, tx, uid, now) {
  const snap = await tx.get(db.collection("matchOffers")
    .where("participants", "array-contains", uid)
    .where("status", "==", "pending")
    .limit(10));
  const live = [];
  const stale = [];
  for (const d of snap.docs) {
    const s = parseSlotId(d.get("slotId"));
    const answerBy = Number(d.get("respondBy")) || Infinity;
    if (s && s.startMs > now && answerBy > now) live.push(d); else stale.push(d);
  }
  return { live, stale };
}

exports.adminProposeMatch = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "admin-only" });

  const body = req.body || {};
  const uidA = String(body.userA || "").trim();
  const uidB = String(body.userB || "").trim();
  if (!uidA || !uidB || uidA.length > 128 || uidB.length > 128) {
    return res.status(400).json({ error: "invalid-user" });
  }
  if (uidA === uidB) return res.status(400).json({ error: "same-user" });
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";

  const slot = parseSlotId(body.slotId);
  if (!slot) return res.status(400).json({ error: "invalid-slot" });
  const now = Date.now();
  // An offer needs time to be answered, so the block must not have started.
  if (slot.startMs <= now) return res.status(400).json({ error: "slot-past" });
  if (slot.startMs > now + BOOKING_HORIZON_DAYS * DAY_MS) {
    return res.status(400).json({ error: "slot-too-far" });
  }

  const db = admin.firestore();
  try {
    await enforceRateLimit(decoded.uid, "adminProposeMatch", 60, 24 * 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const usersCol = db.collection("users");
      const [aSnap, bSnap] = await Promise.all([tx.get(usersCol.doc(uidA)), tx.get(usersCol.doc(uidB))]);
      if (!aSnap.exists || !bSnap.exists) throw slotFail(404, "user-not-found");
      const a = aSnap.data() || {};
      const b = bSnap.data() || {};

      // The admin may book someone twice in a day (bookPairTx oneADay:false
      // for admin offers); only a partner in the SAME 2-hour block refuses.
      const membersRef = db.collection("practiceSlots").doc(slot.slotId).collection("members");
      const [memA, memB, nearA, nearB] = await Promise.all([
        tx.get(membersRef.doc(uidA)), tx.get(membersRef.doc(uidB)),
        bookingsLib.overlappingBookingsTx(tx, db, uidA, slot),
        bookingsLib.overlappingBookingsTx(tx, db, uidB, slot),
      ]);
      // Admin-only endpoint: a refusal names the person it is about (`who`),
      // so the admin reads «Tural is a test account», not «Something went
      // wrong» (Polad 2026-12-01).
      const nameA = a.name || "the first learner";
      const nameB = b.name || "the second learner";
      const refuse = (code, who = null) => Object.assign(slotFail(409, code), { who });
      const takenInBlock = (mem, peer) => mem.exists && mem.get("status") === "matched" && mem.get("pairedWith") !== peer;
      if (takenInBlock(memA, uidB) || nearA.length) throw refuse("user-a-busy", nameA);
      if (takenInBlock(memB, uidA) || nearB.length) throw refuse("user-b-busy", nameB);

      // Only the admin sees this reason — learners are never told.
      const v = await pairVerdict(db, (r) => tx.get(r), uidA, uidB, { known: { [uidA]: a, [uidB]: b }, checkLevel: false });
      if (v.blocked) throw refuse("pair-blocked");
      if (v.avoided) throw refuse("pair-avoided");
      if (v.ageClash) throw refuse("pair-age");
      if (v.testClash) throw refuse("pair-test", a.testAccount === true ? nameA : nameB);
      if (!v.ok) throw refuse("pair-not-allowed");

      // One open proposal per person per BLOCK: two open promises for the
      // same hour is the problem this avoids. (It was per day, which stopped
      // the admin offering a second practice later the same day.)
      const pa = await livePendingOffersTx(db, tx, uidA, now);
      const pb = await livePendingOffersTx(db, tx, uidB, now);
      // Any start hour whose two-hour window overlaps this one counts.
      const sameBlock = (p) => p.live.some((d) => d.get("slotId") === slot.slotId
        || bookingsLib.windowsOverlap(d.get("startMs"), slot.startMs));
      if (sameBlock(pa)) throw refuse("user-a-has-offer", nameA);
      if (sameBlock(pb)) throw refuse("user-b-has-offer", nameB);

      const ts = admin.firestore.FieldValue.serverTimestamp();
      const staleIds = new Set();
      for (const d of [...pa.stale, ...pb.stale]) {
        if (staleIds.has(d.id)) continue;
        staleIds.add(d.id);
        tx.update(d.ref, { status: "expired", closedAt: ts });
      }

      const ref = db.collection("matchOffers").doc();
      tx.set(ref, {
        participants: [uidA, uidB],
        userA: uidA, userB: uidB,
        nameA: a.name || "", nameB: b.name || "",
        levelA: a.level || null, levelB: b.level || null,
        slotId: slot.slotId, startMs: slot.startMs,
        status: "pending",
        responses: { [uidA]: "pending", [uidB]: "pending" },
        note,
        createdAt: ts,
      });
      return { offerId: ref.id, nameA: a.name || "", nameB: b.name || "" };
    });

    await Promise.all([
      sendPushToUser(db, uidA, { key: "match_offer", vars: { at: slot.startMs, peerName: result.nameB }, type: "match_offer", url: "/" }),
      sendPushToUser(db, uidB, { key: "match_offer", vars: { at: slot.startMs, peerName: result.nameA }, type: "match_offer", url: "/" }),
    ]).catch(() => null);

    return res.status(200).json({ ok: true, offerId: result.offerId });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminProposeMatch]", e.message);
    return res.status(status).json({ error: e.message, ...(e.who ? { who: e.who } : {}) });
  }
});

exports.respondMatchOffer = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const uid = decoded.uid;
  const body = req.body || {};
  const offerId = String(body.offerId || "").trim();
  // Weekly-plan ids are wp_<monday>_<uidA>_<uidB> (~71 chars): the old 64 cap
  // refused every one of them, for the learners AND the admin.
  if (!offerId || offerId.length > 160 || offerId.includes("/")) return res.status(400).json({ error: "invalid-offer" });
  const accept = body.accept === true;
  const reason = Object.prototype.hasOwnProperty.call(OFFER_DECLINE_REASONS, body.reason) ? body.reason : "other";

  const db = admin.firestore();
  const offerRef = db.collection("matchOffers").doc(offerId);
  try {
    await enforceRateLimit(uid, "respondMatchOffer", 30, 60 * 60 * 1000);

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(offerRef);
      if (!snap.exists) throw slotFail(404, "offer-not-found");
      const offer = snap.data() || {};
      if (!Array.isArray(offer.participants) || !offer.participants.includes(uid)) {
        throw slotFail(403, "not-your-offer");
      }
      if (offer.status !== "pending") throw slotFail(409, "offer-closed");
      const otherUid = offer.participants.find((p) => p !== uid);
      const otherAccepted = (offer.responses || {})[otherUid] === "accepted";
      const ts = admin.firestore.FieldValue.serverTimestamp();
      const now = Date.now();

      const slot = parseSlotId(offer.slotId);
      // A plan offer also closes when its answer time (respondBy) has passed.
      if (!slot || slot.startMs <= now || (Number(offer.respondBy) && offer.respondBy <= now)) {
        tx.update(offerRef, { status: "expired", closedAt: ts });
        return { kind: "expired" };
      }

      if (!accept) {
        tx.update(offerRef, { status: "declined", closedAt: ts });
        tx.set(db.collection("matchOfferNotes").doc(offerId), {
          declinedBy: uid, reason, at: ts,
        }, { merge: true });
        return { kind: "declined", otherUid, otherAccepted, slot, offer };
      }

      if (!otherAccepted) {
        // The first yes: the other side now has at most 6 h (and never past
        // 2 h before the start) — the one who said yes must not wait days
        // for an answer. The other side is told, once, that their partner is
        // in; that push stands in for the halfway reminder.
        const limitBy = Math.min(now + FIRST_YES_WINDOW_MS, slot.startMs - 2 * 60 * 60 * 1000);
        // At least an hour to answer, but never later than it already was.
        const respondBy = Math.min(Number(offer.respondBy) || Infinity, Math.max(limitBy, now + 60 * 60 * 1000));
        tx.update(offerRef, {
          [`responses.${uid}`]: "accepted",
          [`acceptedAt.${uid}`]: now,
          respondBy,
          [`reminded.${otherUid}`]: now,
        });
        return { kind: "waiting", otherUid, offer, respondBy };
      }

      // Second yes: book it. Users are read here, before bookPairTx writes.
      const usersCol = db.collection("users");
      const [aSnap, bSnap] = await Promise.all([tx.get(usersCol.doc(offer.userA)), tx.get(usersCol.doc(offer.userB))]);
      if (!aSnap.exists || !bSnap.exists) throw slotFail(404, "user-not-found");
      const booked = await bookPairTx(db, tx, {
        uidA: offer.userA, uidB: offer.userB,
        a: aSnap.data() || {}, b: bSnap.data() || {},
        slot, now,
        marker: { setByAdmin: true, offerId },
        source: "admin_offer",
        // Only the weekly plan's own offers keep the one-a-day spread.
        oneADay: offer.source === "weekly_plan",
        replaceInBlock: false,
      });
      tx.update(offerRef, {
        [`responses.${uid}`]: "accepted",
        status: "confirmed",
        callId: booked.callId,
        closedAt: ts,
      });
      return { kind: "confirmed", slot, offer, released: booked.released };
    });

    if (result.kind === "waiting") {
      const { offer } = result;
      const myName = uid === offer.userA ? offer.nameA : offer.nameB;
      await sendPushToUser(db, result.otherUid, {
        key: "match_offer_partner_yes",
        vars: { at: offer.startMs, peerName: myName || "" },
        type: "match_offer", url: "/plan",
      }).catch(() => null);
    } else if (result.kind === "declined") {
      const { offer, slot } = result;
      const myName = uid === offer.userA ? offer.nameA : offer.nameB;
      await Promise.all([
        sendPushToUser(db, ADMIN_UID, {
          key: "admin_offer_declined",
          vars: { name: myName, reason: OFFER_DECLINE_REASONS[reason], at: slot.startMs },
          type: "admin_offer", url: "/admin?tab=applicants",
        }),
        result.otherAccepted ? sendPushToUser(db, result.otherUid, {
          key: "match_offer_withdrawn", vars: { at: slot.startMs }, type: "match_offer", url: "/",
        }) : null,
        result.otherAccepted ? requestRefill(db) : null,
      ]).catch(() => null);
    } else if (result.kind === "confirmed") {
      const { offer, slot } = result;
      await afterPairBooked(db, {
        uidA: offer.userA, uidB: offer.userB, slot, released: result.released,
        pushFor: (u) => ({
          key: "match_confirmed",
          vars: { at: slot.startMs, peerName: u === offer.userA ? offer.nameB : offer.nameA },
          type: "match_confirmed", url: "/",
        }),
      });
      await sendPushToUser(db, ADMIN_UID, {
        key: "admin_offer_confirmed",
        vars: { nameA: offer.nameA, nameB: offer.nameB, at: slot.startMs },
        type: "admin_offer", url: "/admin?tab=applicants",
      }).catch(() => null);
    }

    return res.status(200).json({ ok: true, result: result.kind });
  } catch (e) {
    const status = e.httpStatus || 500;
    // A second yes that cannot be booked (one of them was booked elsewhere in
    // the meantime) must not leave the offer hanging as "pending".
    const noPractices = e.message === "student-a-no-practices" || e.message === "student-b-no-practices";
    if (e.message === "student-a-busy" || e.message === "student-b-busy" || e.message === "pair-not-allowed" || noPractices) {
      await offerRef.update({
        status: "failed",
        failReason: e.message === "pair-not-allowed" ? "not-allowed" : noPractices ? "no-practices" : "busy",
        closedAt: admin.firestore.FieldValue.serverTimestamp(),
      }).catch(() => null);
      const failedSnap = await offerRef.get().catch(() => null);
      const o = (failedSnap && failedSnap.data()) || {};
      await sendPushToUser(db, ADMIN_UID, {
        key: "admin_offer_failed",
        vars: { nameA: o.nameA || "", nameB: o.nameB || "" },
        type: "admin_offer", url: "/admin?tab=applicants",
      }).catch(() => null);
      // Out of practices: the one who ran out is told so (it is their own
      // balance); the other only hears that this time did not work out.
      const mine = (e.message === "student-a-no-practices" && uid === o.userA)
        || (e.message === "student-b-no-practices" && uid === o.userB);
      return res.status(409).json({ error: mine ? "no-practices-left" : "offer-failed" });
    }
    if (status === 500) console.error("[respondMatchOffer]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

exports.adminCancelOffer = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "admin-only" });
  const offerId = String((req.body || {}).offerId || "").trim();
  // Weekly-plan ids are wp_<monday>_<uidA>_<uidB> (~71 chars): the old 64 cap
  // refused every one of them, for the learners AND the admin.
  if (!offerId || offerId.length > 160 || offerId.includes("/")) return res.status(400).json({ error: "invalid-offer" });

  const db = admin.firestore();
  try {
    const offer = await db.runTransaction(async (tx) => {
      const ref = db.collection("matchOffers").doc(offerId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw slotFail(404, "offer-not-found");
      const o = snap.data() || {};
      if (o.status !== "pending") throw slotFail(409, "offer-closed");
      tx.update(ref, { status: "cancelled", closedAt: admin.firestore.FieldValue.serverTimestamp() });
      return o;
    });
    // Only someone who already said yes is waiting on this offer.
    const accepted = Object.entries(offer.responses || {}).filter(([, v]) => v === "accepted").map(([k]) => k);
    await Promise.all(accepted.map((u) => sendPushToUser(db, u, {
      key: "match_offer_withdrawn", vars: { at: offer.startMs }, type: "match_offer", url: "/",
    }))).catch(() => null);
    return res.status(200).json({ ok: true });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminCancelOffer]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ─── Weekly plan (scheduled practice, Phase 3) ──────────────────
// Every Sunday the server drafts next week's pairs from each learner's
// onboarding availability and weekly target (weeklyPlanner.js decides; this
// section loads and writes). The admin reviews the draft in Admin → Week plan
// and sends it; each pair goes out as an ordinary matchOffer, so nothing is
// booked until both say yes, through the same bookPairTx as every other pair.
//
//   Sun 12:00 Baku  draft → weeklyPlans/{monday}, admin is pushed
//   Sun 20:00 Baku  sent automatically — only if appConfig/planner.autoSend
//   every hour      refill: people the week let down (a partner who did not
//                   come or cancelled, a declined offer) get new offers —
//                   only if appConfig/planner.refill
//   every minute    offers past their respondBy close; silence is NOT held
//                   against anyone (nothing was promised until they said yes)
//
// autoSend and refill start OFF: they message real learners, and the charter
// and the Plan tab that explain them ship after this (Phase 4).
// rosterMode: "manual" = the admin's weekly list (weekRoster.js); "auto" =
// the autopilot (autoRoster.js) decides, the list is only an override.
const PLAN_CONFIG_DEFAULTS = { autoSend: false, refill: false, requireCharter: false, rosterMode: "manual", directBook: false };
const PLAN_NOTICE_MS = 14 * 60 * 60 * 1000;   // a planned practice is at least this far after the send
// …and a refill offer this far. Was 4 h with a 6 h answer window: the
// real-life simulation (2026-10-06) showed most mid-week offers running out
// before people who open the app once a day saw them — 173 of 197.
const REFILL_NOTICE_MS = 10 * 60 * 60 * 1000;
const REFILL_ANSWER_MS = 20 * 60 * 60 * 1000;
// A direct booking (both said «in», directBook on) needs no answer time.
const REFILL_DIRECT_NOTICE_MS = 3 * 60 * 60 * 1000;
// Once one side has said yes, the other has at most this long left: the yes
// must not hang for days (2026-10-14: a median 24 h, then a no).
const FIRST_YES_WINDOW_MS = 6 * 60 * 60 * 1000;
const PLAN_ACTIVE_WINDOW_MS = 21 * DAY_MS;    // only learners seen in the last three weeks are planned

async function plannerConfig(db) {
  const snap = await db.collection("appConfig").doc("planner").get().catch(() => null);
  return { ...PLAN_CONFIG_DEFAULTS, ...((snap && snap.exists && snap.data()) || {}) };
}
const shiftDate = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const nextMondayOf = (ms) => shiftDate(bakuWeekKey(ms), 7);

// Everything the planner needs for one week, from Firestore.
// `only` (Admin → Matching «Plan selected»): plan exactly these uids — the
// admin's pick stands in for the list / autopilot verdict / account health /
// activity gates (like «Always»); billing, pause and the pairing rules still
// apply. `dryRun`: nothing is written (no health or roster verdicts).
async function loadPlannerInputs(db, monday, { nowMs = Date.now(), cfg = PLAN_CONFIG_DEFAULTS, only = null, dryRun = false } = {}) {
  const pick = only ? new Set(only) : null;
  const dates = weeklyPlanner.weekDates(monday);
  const weekStart = weeklyPlanner.blockStartMs(dates[0], 0);
  const weekEnd = weekStart + 7 * DAY_MS;

  // Manual: only the people the admin picked for this week (weekRoster.js);
  // no list means nobody is planned. Auto: everyone set up is looked at and
  // autoRoster.eligible decides; the week's list doc holds only the admin's
  // exclude/include override (and the verdicts, written below).
  const auto = !pick && cfg.rosterMode === "auto";
  const rosterRef = db.collection("weekRoster").doc(monday);
  const override = auto ? ((await rosterRef.get().catch(() => null))?.data() || {}) : null;
  const roster = auto || pick ? null : await rosterOf(db, monday);
  const obSnap = await db.collection("onboarding").get();
  const obs = new Map(obSnap.docs
    .filter((d) => (pick ? pick.has(d.id) : auto || weekRoster.inRoster(roster, d.id)))
    .map((d) => [d.id, d.data() || {}]));
  const uids = [...obs.keys()];
  const userSnaps = uids.length ? await db.getAll(...uids.map((u) => db.collection("users").doc(u))) : [];
  const users = new Map(userSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() || {}]));
  // Auto only: packages (paid = in without being asked). Both modes: the
  // proposals of the last four weeks (two left unanswered in a row = snoozed
  // in auto, «sleeping» for accountHealth) and the account flags.
  const paidUids = new Set();
  const offersOf = new Map();
  if (auto && uids.length) {
    const accSnaps = await db.getAll(...uids.map((u) => db.collection("access").doc(u)));
    for (const a of accSnaps) {
      if (a.exists && packagesLib.activePackage(a.data() || {}, nowMs)) paidUids.add(a.id);
    }
  }
  const healthSnaps = uids.length ? await db.getAll(...uids.map((u) => db.collection("accountHealth").doc(u))) : [];
  const healthDocs = new Map(healthSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() || {}]));
  const healths = new Map();
  // The newest yes each person gave to any proposal (newcomers.responsive).
  const lastYes = new Map();
  if (uids.length) {
    const recentOffers = await db.collection("matchOffers").where("startMs", ">=", nowMs - 28 * DAY_MS).get().catch(() => ({ docs: [] }));
    for (const d of recentOffers.docs) {
      const o = d.data() || {};
      const at = o.sentAtMs || o.createdAt?.toMillis?.() || 0;
      for (const [u, r] of Object.entries(o.responses || {})) {
        if (r === "accepted" && at > (lastYes.get(u) || 0)) lastYes.set(u, at);
      }
      if (!["weekly_plan", "refill"].includes(o.source)) continue;
      for (const u of o.participants || []) {
        if (!offersOf.has(u)) offersOf.set(u, []);
        offersOf.get(u).push({
          startMs: o.startMs, status: o.status, source: o.source, response: (o.responses || {})[u] || null,
          closedAtMs: o.respondBy || o.startMs, windowMs: o.sentAtMs ? (o.respondBy || 0) - o.sentAtMs : null,
        });
      }
    }
  }
  const verdicts = new Map();
  // Hours a learner said were «the wrong time for me» after a miss, a late
  // cancel or a time change (missReasons, Faza 3): a soft penalty on that
  // weekday + Baku hour, so the planner tries another time first. Only the
  // last eight weeks count — a timetable changes.
  const wrongTimes = new Map();
  const wrongSnap = await db.collection("missReasons").where("reason", "==", "wrong_time").get().catch(() => ({ docs: [] }));
  for (const d of wrongSnap.docs) {
    const r = d.data() || {};
    const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})$/.exec(String(r.slotId || ""));
    if (!m || !r.uid || (r.at?.toMillis?.() || 0) < nowMs - 56 * DAY_MS) continue;
    if (!wrongTimes.has(r.uid)) wrongTimes.set(r.uid, new Set());
    wrongTimes.get(r.uid).add(`${weeklyPlanner.weekdayOf(m[1])}-${Number(m[2])}`);
  }
  // Reliability limits (Phase 5): one practice a week, no newcomer partners.
  const relSnaps = uids.length ? await db.getAll(...uids.map((u) => db.collection("reliability").doc(u))) : [];
  const limitedUids = new Set(relSnaps.filter((s) => s.exists && s.get("level") === "limited").map((s) => s.id));

  // What each person already has this week, so the plan adds to it.
  const have = new Map();
  const noteOf = (uid) => {
    if (!have.has(uid)) have.set(uid, { count: 0, dates: new Set(), partners: new Set(), letDown: 0 });
    return have.get(uid);
  };
  const [bookingsSnap, pendingSnap, planOffersSnap] = await Promise.all([
    db.collection("bookings").where("weekKey", "==", monday).get(),
    db.collection("matchOffers").where("status", "==", "pending").get(),
    db.collection("matchOffers").where("planWeek", "==", monday).get(),
  ]);
  for (const d of bookingsSnap.docs) {
    const b = d.data() || {};
    const [x, y] = b.participants || [];
    if (!x || !y) continue;
    for (const [me, peer] of [[x, y], [y, x]]) {
      const n = noteOf(me);
      n.partners.add(peer);
      const outcome = (b.outcome || {})[me];
      if (b.status === "confirmed" || (b.status === "done" && outcome !== "partner_no_show")) {
        n.count += 1;
        n.dates.add(b.date);
      } else if ((b.status === "done" && outcome === "partner_no_show")
        || (b.status === "cancelled" && b.cancelledBy && b.cancelledBy !== me)) {
        n.letDown += 1; // the platform owes them one
      }
    }
  }
  for (const d of pendingSnap.docs) {
    const o = d.data() || {};
    if (!(o.startMs >= weekStart && o.startMs < weekEnd)) continue;
    const [x, y] = o.participants || [];
    for (const [me, peer] of [[x, y], [y, x]]) {
      if (!me) continue;
      const n = noteOf(me);
      n.count += 1;
      n.pending = (n.pending || 0) + 1;
      n.partners.add(peer);
      n.dates.add(String(o.slotId || "").slice(0, 10));
    }
  }
  // A plan offer that was declined or ran out is not proposed again this week.
  // Whoever had said yes to it was let down — the refill looks for them first.
  for (const d of planOffersSnap.docs) {
    const o = d.data() || {};
    if (o.status === "pending") continue;
    const [x, y] = o.participants || [];
    if (x && y) { noteOf(x).partners.add(y); noteOf(y).partners.add(x); }
    if (o.status === "confirmed") continue;
    for (const u of [x, y]) if (u && (o.responses || {})[u] === "accepted") noteOf(u).letDown += 1;
  }

  // Packages: while the admin's switch is on, nobody is planned past what
  // their free weeks or package still allow (pending offers included).
  const billing = await billingConfigOf(db);
  // SpeakLab team members (appConfig/planner.newcomerHosts) are never planned
  // as ordinary learners (Polad 2026-12-01): their hours belong to newcomers
  // only, so no weekly plan, refill, direct booking or check-in touches them.
  const teamUids = new Set(newcomersLib.parseHosts(cfg.newcomerHosts).map((h) => h.uid));
  const learners = [];
  for (const [uid, ob] of obs) {
    const u = users.get(uid);
    if (!u || uid === ADMIN_UID || u.role === "teacher" || teamUids.has(uid)) continue;
    if (u.suspended) {
      if (auto) verdicts.set(uid, { in: false, why: "excluded" });
      continue;
    }
    // The learner's own answer for this week (Plan tab calendar / check-in):
    // the days they picked narrow their times and set the number.
    // A newcomer who finished the wizard in the last three days and has not
    // answered the week is «in» (newcomers.js): finishing it is the yes.
    const joinedAtMs = ob.charterAcceptedAt?.toMillis?.() || 0;
    const answer = autoRoster.weekAnswer(ob, monday)
      || (newcomersLib.committedFor({ answer: null, calls: u.callCount, joinedAtMs, nowMs })
        ? { in: true, days: [], atMs: joinedAtMs, implicit: true } : null);
    // «Never» hours of the general week profile are taken out even of hours
    // picked for this week; «Maybe» hours are a fallback the score marks down.
    const never = Array.isArray(ob.busyAvailability) ? ob.busyAvailability : [];
    const availability = autoRoster.weekAvailability(ob.availability, answer, never);
    const maybeAvailability = autoRoster.weekMaybe(ob.maybeAvailability, answer);
    const seen = u.lastSeen?.toMillis?.() || 0;
    if (auto) {
      const v = autoRoster.eligible({
        hasTimes: Array.isArray(ob.availability) && ob.availability.length > 0 && Number(ob.weeklyTarget) > 0,
        charter: !!ob.charterAcceptedAt,
        paused: ob.planPaused === true,
        lastSeenMs: seen,
        joinedAtMs: ob.charterAcceptedAt?.toMillis?.() || 0,
        paid: paidUids.has(uid) || packagesLib.isUnlimited(u, uid, ADMIN_UID, nowMs),
        proven: autoRoster.provenRecently(offersOf.get(uid), nowMs),
        answer,
        unanswered: autoRoster.unansweredStreak(offersOf.get(uid), answer ? answer.atMs : 0),
        excluded: (override.exclude || []).includes(uid),
        included: (override.include || []).includes(uid),
      }, { weekStartMs: weekStart, nowMs });
      verdicts.set(uid, v);
      if (!v.in) continue;
    }
    // Account health (accountHealth.js): dead, silent and flagged accounts are
    // not planned in either mode — only the admin's «Always» overrides it.
    const health = accountHealth.classify({
      lastSeenMs: seen,
      callCount: u.callCount,
      joinedAtMs: ob.charterAcceptedAt?.toMillis?.() || u.createdAt?.toMillis?.() || 0,
      unanswered: autoRoster.unansweredStreak(offersOf.get(uid), answer ? answer.atMs : 0),
      committed: !!(answer && answer.in),
      flag: healthDocs.get(uid)?.flag || null,
    }, { nowMs });
    healths.set(uid, health);
    if (!pick && !accountHealth.planned(health) && !(auto && (override.include || []).includes(uid))) {
      if (auto) verdicts.set(uid, { in: false, why: health.cls });
      continue;
    }
    if (!availability.length) continue;
    const limited = limitedUids.has(uid);
    const asked = autoRoster.weekTarget(ob.weeklyTarget, answer);
    const target = limited ? Math.min(asked, reliabilityLib.LIMITED_TARGET) : asked;
    if (!target || ob.planPaused === true) continue;
    if (cfg.requireCharter && !ob.charterAcceptedAt) continue;
    if (!pick && !auto && nowMs - seen > PLAN_ACTIVE_WINDOW_MS) continue;
    const h = have.get(uid) || { count: 0, dates: new Set(), partners: new Set(), letDown: 0 };
    let need = Math.max(0, target - h.count);
    if (billing.enforce) {
      const { state, bookings } = await accessOf(db, uid, { user: u, config: billing, nowMs });
      const allowance = packagesLib.allowanceForWeek(state, weekStart, bookings, uid) - (h.pending || 0);
      need = Math.max(0, Math.min(need, allowance));
      if (!need) {
        if (auto && state && state.kind === "none") verdicts.set(uid, { in: false, why: "no_practices_left" });
        continue;
      }
    }
    learners.push({
      uid,
      name: u.name || "",
      level: u.level || ob.level || null,
      minor: ob.ageBand === "under18",
      // Only for a host whose hours are open to women only (newcomers.js).
      gender: ob.gender || null,
      partnerLevel: u.partnerLevel || null,
      availability,
      maybeAvailability,
      busyAvailability: never,
      wrongTimes: [...(wrongTimes.get(uid) || [])],
      timeZone: ob.timeZone || "Asia/Baku",
      target,
      need,
      busyDates: [...h.dates],
      pairedWith: [...h.partners],
      priority: h.letDown ? 1 : 0,
      limited,
      newcomer: !(Number(u.callCount) > 0),
      // For newcomersLib.newcomerOk, decided once the push tokens are read.
      lastSeenMs: seen,
      lastPracticeMs: u.lastPracticeAt?.toMillis?.() || 0,
      lastYesMs: lastYes.get(uid) || 0,
      legacyToken: !!u.fcmToken,
      joinedAtMs,
      teacherId: u.teacherId || null,
      // newcomerHold.js: a test account meets only test accounts or a host.
      // `hold` (waiting for the teacher session) is filled in below.
      test: u.testAccount === true,
      has: h.count,
      // Said «I'm in» for this week: with appConfig/planner.directBook two
      // such people are booked straight away, nobody waits for a second yes.
      committed: !!(answer && answer.in),
      // For the AI analyst (functions/agent): numbers only, no identity.
      health: health.cls,
      calls: Number(u.callCount) || 0,
      unanswered: autoRoster.unansweredStreak(offersOf.get(uid), answer ? answer.atMs : 0),
    });
  }
  // The verdicts for Admin → Week (admin-only accountHealth/{uid}), written
  // only when they change; the flag field belongs to the admin and stays.
  if (!dryRun) await Promise.all([...healths].map(([uid, h]) => {
    const cur = healthDocs.get(uid) || {};
    if (cur.cls === h.cls && cur.why === h.why) return null;
    return db.collection("accountHealth").doc(uid).set({
      cls: h.cls, why: h.why, week: monday, updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => null);
  }));

  // The «teacher first» hold (newcomerPath.hold) was removed on 2026-12-01:
  // it is no longer read, so nobody is kept out of peer pairing by it.

  // Blocks and "don't pair me again", either way — the same lists pairVerdict reads.
  const blocked = new Set();
  // "Practise with them again" stars (soft): pairKey → 1, or 2 when mutual.
  const favorites = new Map();
  await Promise.all(learners.map(async (l) => {
    const ref = db.collection("users").doc(l.uid);
    const [bl, av, fv, tk] = await Promise.all([
      ref.collection("blocked").get(), ref.collection("avoid").get(),
      ref.collection("favorites").get().catch(() => ({ docs: [] })),
      ref.collection("fcmTokens").limit(1).get().catch(() => ({ empty: true })),
    ]);
    // Who may be a newcomer's partner (newcomers.js): reachable, lately active.
    l.newcomerOk = newcomersLib.newcomerOk({
      calls: l.calls, lastSeenMs: l.lastSeenMs, lastPracticeMs: l.lastPracticeMs, lastYesMs: l.lastYesMs,
      hasPush: !tk.empty || l.legacyToken,
    }, nowMs);
    for (const d of [...bl.docs, ...av.docs]) blocked.add(weeklyPlanner.pairKey(l.uid, d.id));
    for (const d of fv.docs) {
      const k = weeklyPlanner.pairKey(l.uid, d.id);
      favorites.set(k, (favorites.get(k) || 0) + 1);
    }
  }));
  // Met in the last 7 days (soft).
  const recent = new Set();
  const since = admin.firestore.Timestamp.fromMillis(nowMs - RECENT_PARTNER_MS);
  const calls = await db.collection("calls").where("endedAt", ">=", since).get().catch(() => ({ docs: [] }));
  for (const d of calls.docs) {
    const c = d.data() || {};
    if (c.userA && c.userB) recent.add(weeklyPlanner.pairKey(c.userA, c.userB));
  }
  // Auto: the week's verdicts, for the admin (Week/Matching) and for the
  // slot board / old-APK random search, which read the same list.
  if (auto) {
    const autoWhy = Object.fromEntries([...verdicts].map(([u, v]) => [u, v.why]));
    await rosterRef.set({
      auto: true,
      autoIn: [...verdicts].filter(([, v]) => v.in).map(([u]) => u).slice(0, weekRoster.MAX_UIDS),
      autoWhy, autoSummary: autoRoster.summarize([...verdicts.values()]), autoAt: nowMs,
    }, { merge: true }).catch((e) => console.warn("[plan] auto roster write failed:", e.message));
    // Each learner's own verdict (planStatus.auto), so the app does not ask
    // someone who is already in — written only when it changes.
    const vu = [...verdicts.keys()];
    const psSnaps = vu.length ? await db.getAll(...vu.map((u) => db.collection("planStatus").doc(u))) : [];
    await Promise.all(psSnaps.map((ps, i) => {
      const v = verdicts.get(vu[i]);
      const cur = ps.exists ? ps.get("auto") : null;
      if (cur && cur.week === monday && cur.in === v.in && cur.why === v.why) return null;
      return ps.ref.set({ auto: { week: monday, in: v.in, why: v.why } }, { merge: true }).catch(() => null);
    }));
  }
  // Hosts for newcomers no partner fits (appConfig/planner.newcomerHosts):
  // Wave 1 (#4): pause external team hosts (Aytac); route sole P2 host to Polad.
  const hostCfg = newcomersLib.parseHosts(cfg.newcomerHosts)
    .filter((h) => ADMIN_UIDS.includes(h.uid));
  const hosts = [];
  if (hostCfg.length) {
    const [hu, ho] = await Promise.all([
      db.getAll(...hostCfg.map((h) => db.collection("users").doc(h.uid))),
      db.getAll(...hostCfg.map((h) => db.collection("onboarding").doc(h.uid))),
    ]);
    hostCfg.forEach((h, i) => {
      if (!hu[i].exists || hu[i].get("suspended")) return;
      const ob = ho[i].exists ? (ho[i].data() || {}) : {};
      const own = !h.hours;
      const availability = own ? (Array.isArray(ob.availability) ? ob.availability : []) : newcomersLib.hoursToRanges(h.hours);
      if (!availability.length) return;
      const mine = have.get(h.uid);
      hosts.push({
        uid: h.uid, host: true, audience: h.audience, level: hu[i].get("level") || ob.level || null,
        minor: ob.ageBand === "under18", availability,
        busyAvailability: own && Array.isArray(ob.busyAvailability) ? ob.busyAvailability : [],
        timeZone: own ? (ob.timeZone || "Asia/Baku") : "Asia/Baku",
        busyDates: mine ? [...mine.dates] : [],
      });
    });
  }
  return { dates, learners, blocked, recent, favorites, hosts, noRoster: !auto && !pick && !roster };
}

// Draft (or redraft) the plan for the week starting `monday`.
async function buildWeeklyPlan(db, monday, { nowMs = Date.now(), by = "schedule" } = {}) {
  const ref = db.collection("weeklyPlans").doc(monday);
  const prev = await ref.get();
  if (prev.exists && prev.get("status") === "sent") throw slotFail(409, "plan-already-sent");
  const cfg = await plannerConfig(db);
  const { dates, learners, blocked, recent, favorites, noRoster } = await loadPlannerInputs(db, monday, { nowMs, cfg });
  // Monday 10:00 at the earliest — the plan goes out on Sunday evening.
  const earliestMs = Math.max(nowMs + PLAN_NOTICE_MS, weeklyPlanner.blockStartMs(dates[0], 10));
  const base = weeklyPlanner.buildWeekPlan({ learners, blocked, recent, favorites, dates, earliestMs, seed: monday });
  // The AI analyst's pair scores (Mərhələ 2). Shadow: the plan is the
  // deterministic one and the AI version is only recorded for the admin.
  // Act: the AI version is used — unless it gives fewer people a practice.
  const result = await withAgentPlan(db, monday, base, (aiBonus) => weeklyPlanner.buildWeekPlan({
    learners, blocked, recent, favorites, aiBonus, dates, earliestMs, seed: monday,
  }), { nowMs, names: new Map(learners.map((l) => [l.uid, l.name])) });
  const info = new Map(learners.map((l) => [l.uid, l]));
  const pairs = result.pairs.map((p) => ({
    ...p,
    nameA: info.get(p.a)?.name || "", nameB: info.get(p.b)?.name || "",
    levelA: info.get(p.a)?.level || null, levelB: info.get(p.b)?.level || null,
    tzA: info.get(p.a)?.timeZone || null, tzB: info.get(p.b)?.timeZone || null,
    committedA: !!info.get(p.a)?.committed, committedB: !!info.get(p.b)?.committed,
    removed: false, offerId: null,
  }));
  const unmet = result.unmet.map((u) => ({ ...u, name: info.get(u.uid)?.name || "", level: info.get(u.uid)?.level || null }));
  await ref.set({
    weekKey: monday,
    status: "draft",
    hold: prev.exists ? prev.get("hold") === true : false,
    builtAt: admin.firestore.FieldValue.serverTimestamp(),
    builtBy: by,
    autoSendAt: weeklyPlanner.blockStartMs(shiftDate(monday, -1), 20),
    pairs, unmet,
    stats: result.stats,
    config: cfg,
    noRoster,
  });
  return { pairs: pairs.length, unmet: unmet.length, learners: learners.length, noRoster };
}

// Two people who both said «I'm in» for the week, with appConfig/planner
// .directBook on: booked straight away. The offer and its second yes were
// where the plan lost people — 2026-10-14: 3 of 42 offers confirmed, and the
// one who had said yes waited a median 24 h for a no. Saying «in» for the
// week IS the yes; a practice that does not suit can be cancelled free up to
// 2 h before (leavePracticeSlot). Re-checked here: still «in», not paused,
// practices left; then bookPairTx (pairVerdict, one a day, no overlap).
// hostUid: a newcomer's host (newcomers.js) — booked as the config says,
// without a week answer of their own.
// adminPick: the admin booked this pair from Matching «Plan selected» — their
// choice is the yes, so no week answer is needed from either side.
async function directBookTx(db, { pair, planWeek, source, hostUid = null, adminPick = false }) {
  const slot = parseSlotId(pair.slotId);
  if (!slot) return { skip: "invalid-slot" };
  return db.runTransaction(async (tx) => {
    const usersCol = db.collection("users");
    const obCol = db.collection("onboarding");
    const [aSnap, bSnap, aOb, bOb] = await Promise.all([
      tx.get(usersCol.doc(pair.a)), tx.get(usersCol.doc(pair.b)), tx.get(obCol.doc(pair.a)), tx.get(obCol.doc(pair.b)),
    ]);
    if (!aSnap.exists || !bSnap.exists) return { skip: "user-gone" };
    const nowMs = Date.now();
    for (const [uid, us, ob] of [[pair.a, aSnap, aOb], [pair.b, bSnap, bOb]]) {
      if (uid === hostUid) continue;
      const o = ob.exists ? (ob.data() || {}) : {};
      if (adminPick) {
        if (o.planPaused === true) return { skip: "paused" };
        continue;
      }
      const committed = newcomersLib.committedFor({
        answer: autoRoster.weekAnswer(o, planWeek), calls: us.get("callCount"),
        joinedAtMs: o.charterAcceptedAt?.toMillis?.() || 0, nowMs,
      });
      if (!committed || o.planPaused === true) return { skip: "not-committed" };
    }
    const a = aSnap.data() || {};
    const b = bSnap.data() || {};
    const billing = await billingConfigOf(db, tx);
    if (!await practiceAllowedTx(db, tx, pair.a, a, slot, billing)
      || !await practiceAllowedTx(db, tx, pair.b, b, slot, billing)) return { skip: "no-practices-left" };
    const booked = await bookPairTx(db, tx, {
      uidA: pair.a, uidB: pair.b, a, b, slot, now: Date.now(),
      marker: { planWeek, planned: true, ...(hostUid ? { host: hostUid, team: true } : {}), ...(adminPick ? { adminPick: true } : {}) },
      source, oneADay: true, replaceInBlock: false,
    });
    if (booked.alreadyPaired) return { skip: "already-booked" };
    return { booked: true, slot, released: booked.released || [], nameA: a.name || "", nameB: b.name || "" };
  }).catch((e) => ({ skip: e.message }));
}

// After a directly booked pair: the same pushes and same-day clean-up as a
// confirmed offer, worded as a booking (nobody has to confirm anything).
async function afterDirectBook(db, pair, r) {
  await afterPairBooked(db, {
    uidA: pair.a, uidB: pair.b, slot: r.slot, released: r.released,
    pushFor: (u) => ({
      key: "plan_booked",
      vars: { at: r.slot.startMs, peerName: u === pair.a ? r.nameB : r.nameA },
      type: "match_confirmed", url: "/plan",
    }),
  });
}

// ── Instant first match right after onboarding (2026-11-22) ────────
// Nobody should finish onboarding and land on a dead screen.
// Runs idempotency (returns any existing upcoming confirmed booking) AND host
// maxPerDay check inside ONE transaction alongside bookPairTx (which runs
// pairVerdict — including under18). Returns the booked call directly in the
// HTTP response so the client never waits for syncUpcomingCall.
async function loadInstantHosts(db, nowMs) {
  const cfg = await plannerConfig(db);
  // Wave 1 (#4): pause team hosts (Aytac); Polad is the sole P2 fallback host.
  const parsed = instantMatchLib.founderOnlyHosts(
    instantMatchLib.parseHostConfigs(cfg.newcomerHosts, ADMIN_UID, ADMIN_UIDS),
    ADMIN_UID,
    ADMIN_UIDS,
  );
  if (!parsed.length) return { hosts: [], hostBookings: new Map() };
  const [uSnaps, oSnaps] = await Promise.all([
    db.getAll(...parsed.map((h) => db.collection("users").doc(h.uid))),
    db.getAll(...parsed.map((h) => db.collection("onboarding").doc(h.uid))),
  ]);
  const hosts = [];
  const hostBookings = new Map();
  const horizonEnd = nowMs + (instantMatchLib.HORIZON_DAYS + 1) * 24 * 60 * 60 * 1000;
  for (let i = 0; i < parsed.length; i += 1) {
    const h = parsed[i];
    const uSnap = uSnaps[i];
    if (!uSnap.exists || uSnap.get("suspended")) continue;
    const ob = oSnaps[i].exists ? (oSnaps[i].data() || {}) : {};
    hosts.push({
      ...h,
      name: uSnap.get("name") || "",
      minor: ob.ageBand === "under18",
      availability: h.hours ? null : (Array.isArray(ob.availability) ? ob.availability : []),
      busyAvailability: h.hours ? [] : (Array.isArray(ob.busyAvailability) ? ob.busyAvailability : []),
      timeZone: h.hours ? "Asia/Baku" : (ob.timeZone || "Asia/Baku"),
    });
    const bSnap = await db.collection("bookings")
      .where("participants", "array-contains", h.uid)
      .where("status", "==", "confirmed")
      .get();
    const list = bSnap.docs
      .map((d) => d.data() || {})
      .filter((b) => Number(b.endMs) > nowMs && Number(b.startMs) < horizonEnd)
      .map((b) => ({ date: b.date, startMs: Number(b.startMs) || 0 }));
    hostBookings.set(h.uid, list);
  }
  return { hosts, hostBookings };
}

function serializeInstantBooking(b, learnerUid, hostInfo) {
  const peerUid = (b.participants || []).find((p) => p !== learnerUid) || hostInfo?.uid || null;
  const isP1Peer = b.source === "first_match_p1" || b.marker?.p1Peer === true;
  if (isP1Peer) {
    const rawName = (b.names || {})[peerUid] || hostInfo?.name || "";
    const first = String(rawName).trim().split(/\s+/)[0] || "Partner";
    return {
      bookingId: b.id || b.bookingId || null,
      slotId: b.slotId,
      startMs: Number(b.startMs) || 0,
      endMs: Number(b.endMs) || 0,
      callId: b.callId || (peerUid ? bookingsLib.callIdForPair(learnerUid, peerUid) : null),
      hostUid: peerUid,
      hostName: first,
      hostBadge: "Real partner",
      hostLabel: first,
      isFounder: false,
      matchSource: "p1_peer",
    };
  }
  const pres = instantMatchLib.hostPresentation({
    uid: peerUid,
    name: (b.names || {})[peerUid] || hostInfo?.name || "",
    isFounder: hostInfo?.isFounder === true,
    adminUid: ADMIN_UID,
    adminUids: ADMIN_UIDS,
    label: hostInfo?.label || null,
  });
  return {
    bookingId: b.id || b.bookingId || null,
    slotId: b.slotId,
    startMs: Number(b.startMs) || 0,
    endMs: Number(b.endMs) || 0,
    callId: b.callId || (peerUid ? bookingsLib.callIdForPair(learnerUid, peerUid) : null),
    hostUid: peerUid,
    ...pres,
    matchSource: "p2_polad",
  };
}

// Wave 1 (#4): P1 present-now real partner pool.
// Uses a strictly indexed query (`online == true`, `lastSeen >= now - 2m`,
// `limit(10)`) — zero full-collection scans. Reads onboarding + reliability
// only for those <=10 docs, then filters with CEFR +-1, minor isolation,
// reliability (existing reliability/{uid}), and active matchLock checks.
async function loadPresentCandidates(db, { learner, excludeUids, nowMs }) {
  const cutoff = admin.firestore.Timestamp.fromMillis(nowMs - instantMatchLib.PRESENT_WINDOW_MS);
  let snap;
  try {
    snap = await db.collection("users")
      .where("online", "==", true)
      .where("lastSeen", ">=", cutoff)
      .orderBy("lastSeen", "desc")
      .limit(instantMatchLib.P1_QUERY_LIMIT)
      .get();
  } catch (e) {
    console.warn("[matchNewcomerNow] P1 present query failed (check composite index):", e.message);
    return [];
  }
  const docs = snap.docs.filter((d) => d.id !== learner.uid && !excludeUids.has(d.id));
  if (!docs.length) return [];

  const [obSnaps, relSnaps] = await Promise.all([
    db.getAll(...docs.map((d) => db.collection("onboarding").doc(d.id))),
    db.getAll(...docs.map((d) => db.collection("reliability").doc(d.id))),
  ]);

  const raw = docs.map((d, i) => {
    const u = d.data() || {};
    const ob = obSnaps[i]?.exists ? (obSnaps[i].data() || {}) : {};
    const rel = relSnaps[i]?.exists ? (relSnaps[i].data() || {}) : {};
    const lastSeenMs = u.lastSeen && typeof u.lastSeen.toMillis === "function"
      ? u.lastSeen.toMillis()
      : (Number(u.lastSeen) || 0);
    return {
      uid: d.id,
      name: u.name || "",
      level: u.level || ob.level || null,
      minor: ob.ageBand === "under18",
      online: u.online === true,
      lastSeenMs,
      status: u.status || "online",
      role: u.role || "student",
      suspended: u.suspended === true,
      testAccount: u.testAccount === true,
      onboardingVersion: Number(u.onboardingVersion) || 0,
      callCount: Number(u.callCount) || 0,
      matchLock: u.matchLock || null,
      reliabilityLevel: rel.level || "ok",
    };
  });

  return instantMatchLib.filterPresentCandidates({
    learner,
    candidates: raw,
    excludeUids,
    nowMs,
    max: instantMatchLib.MAX_P1_CANDIDATES,
  });
}

exports.matchNewcomerNow = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ error: "method-not-allowed" });

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }

  const uid = decoded.uid;
  const db = admin.firestore();
  const body = req.body || {};
  const action = body.action === "pick" ? "pick" : "auto";
  const clientRequestId = instantMatchLib.sanitizeClientRequestId(body.clientRequestId);
  const nowMs = Date.now();

  const reqDocRef = clientRequestId
    ? db.collection("matchRequests").doc(`${uid}_${clientRequestId}`)
    : null;
  const finish = async (payload) => {
    if (reqDocRef) {
      await reqDocRef.set({
        uid,
        clientRequestId,
        action,
        response: payload,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true }).catch(() => null);
    }
    return res.status(200).json(payload);
  };

  try {
    await enforceRateLimit(uid, "matchNewcomerNow", 20, 60 * 60 * 1000);

    // Idempotent clientRequestId check: a retry returns the exact same result.
    if (reqDocRef) {
      const prevReq = await reqDocRef.get().catch(() => null);
      if (prevReq && prevReq.exists && prevReq.get("response")) {
        return res.status(200).json(prevReq.get("response"));
      }
    }

    const [uSnap, obSnap, flags, teamHostUids] = await Promise.all([
      db.collection("users").doc(uid).get(),
      db.collection("onboarding").doc(uid).get(),
      featureFlagsLib.getFeatureFlags(db, nowMs),
      newcomerHostUids(db),
    ]);
    if (!uSnap.exists) return res.status(404).json({ error: "no-user" });
    const u = uSnap.data() || {};
    const ob = obSnap.exists ? (obSnap.data() || {}) : {};
    const { hosts, hostBookings } = await loadInstantHosts(db, nowMs);
    const hostByUid = new Map(hosts.map((h) => [h.uid, h]));
    // A team member finishing the wizard is not a newcomer: their own hours
    // are the newcomers' (Polad 2026-12-01). Nothing is booked for them.
    if (teamHostUids.includes(uid)) {
      return finish({ status: "team" });
    }

    const plan = instantMatchLib.planInstantMatch({
      learner: {
        uid,
        minor: ob.ageBand === "under18",
        gender: ob.gender || null,
        availability: ob.availability,
        maybeAvailability: ob.maybeAvailability,
        busyAvailability: ob.busyAvailability,
        timeZone: ob.timeZone || "Asia/Baku",
        teacherId: u.teacherId || null,
      },
      hosts,
      hostBookings,
      nowMs,
      adminUid: ADMIN_UID,
      adminUids: ADMIN_UIDS,
    });

    // ── P1: Present-now real partner pool (Wave 1 #4) ──────────────
    // Behind config/flags.autoMatchP1Enabled kill switch. Tries up to 2
    // eligible in-app partners with an atomic 45s matchLock before falling back
    // to P2 (Polad).
    if (action === "auto" && flags.autoMatchP1Enabled !== false) {
      const immSlotId = instantMatchLib.immediateBakuSlotId(nowMs);
      const immSlot = immSlotId ? parseSlotId(immSlotId) : null;
      let p1Outcome = null;
      let candidatesTried = 0;

      if (immSlot) {
        const excludeUids = new Set([...ADMIN_UIDS, ...teamHostUids]);
        const p1Candidates = await loadPresentCandidates(db, {
          learner: {
            uid,
            level: u.level || ob.level || null,
            minor: ob.ageBand === "under18",
            teacherId: u.teacherId || null,
            testAccount: u.testAccount === true,
          },
          excludeUids,
          nowMs,
        });

        for (const cand of p1Candidates) {
          candidatesTried += 1;
          const offerId = `p1_${uid}_${cand.uid}_${nowMs}`;
          try {
            const r = await db.runTransaction(async (tx) => {
              const myConfirmed = await tx.get(
                db.collection("bookings")
                  .where("participants", "array-contains", uid)
                  .where("status", "==", "confirmed"),
              );
              const upcoming = myConfirmed.docs
                .map((d) => ({ id: d.id, ...(d.data() || {}) }))
                .filter((b) => Number(b.endMs) > nowMs)
                .sort((a, b) => (Number(a.startMs) || 0) - (Number(b.startMs) || 0));
              if (upcoming.length) {
                const ex = upcoming[0];
                const exPeer = (ex.participants || []).find((p) => p !== uid);
                return {
                  status: "booked",
                  alreadyBooked: true,
                  booking: serializeInstantBooking(ex, uid, hostByUid.get(exPeer)),
                };
              }

              const learnerRef = db.collection("users").doc(uid);
              const candRef = db.collection("users").doc(cand.uid);
              const [aSnap, bSnap] = await Promise.all([tx.get(learnerRef), tx.get(candRef)]);
              if (!aSnap.exists || !bSnap.exists) return { retry: "user-gone" };
              const a = aSnap.data() || {};
              const b = bSnap.data() || {};
              if (b.suspended || b.online !== true || b.status === "busy" || b.status === "offline") {
                return { retry: "candidate-unavailable" };
              }
              const claim = instantMatchLib.evaluateLockClaim({
                currentLock: b.matchLock,
                learnerUid: uid,
                offerId,
                nowMs,
              });
              if (!claim.ok) return { retry: "locked" };

              const planWeek = bakuWeekKey(immSlot.startMs);
              const booked = await bookPairTx(db, tx, {
                uidA: uid,
                uidB: cand.uid,
                a,
                b,
                slot: immSlot,
                now: nowMs,
                marker: { planWeek, planned: true, instant: true, p1Peer: true },
                source: "first_match_p1",
                oneADay: false,
                replaceInBlock: false,
              });
              tx.set(candRef, { matchLock: claim.lock }, { merge: true });

              const bookingId = bookingsLib.bookingIdFor(immSlot.slotId, uid, cand.uid);
              return {
                status: "booked",
                p1Hit: true,
                alreadyBooked: booked.alreadyPaired === true,
                slot: immSlot,
                released: booked.released || [],
                nameA: a.name || "",
                nameB: b.name || "",
                hostUid: cand.uid,
                booking: serializeInstantBooking({
                  id: bookingId,
                  slotId: immSlot.slotId,
                  startMs: immSlot.startMs,
                  endMs: immSlot.endMs,
                  participants: [uid, cand.uid],
                  names: { [uid]: a.name || "", [cand.uid]: b.name || "" },
                  callId: booked.callId,
                  source: "first_match_p1",
                  marker: { p1Peer: true },
                }, uid, { uid: cand.uid, name: b.name || "" }),
              };
            });
            if (r && r.status === "booked") { p1Outcome = r; break; }
          } catch (e) {
            if (e.httpStatus === 409) continue; // candidate busy or pairVerdict refused — try next
            throw e;
          }
        }
      }

      if (p1Outcome && p1Outcome.status === "booked") {
        if (!p1Outcome.alreadyBooked && p1Outcome.slot) {
          await afterDirectBook(db, { a: uid, b: p1Outcome.hostUid }, {
            slot: p1Outcome.slot,
            released: p1Outcome.released,
            nameA: p1Outcome.nameA,
            nameB: p1Outcome.nameB,
          }).catch((e) => console.warn("[matchNewcomerNow] P1 push failed:", e.message));
          if (p1Outcome.p1Hit) {
            await featureFlagsLib.recordFunnelMilestone(
              db, uid, "match_p1_hit",
              { candidateUid: p1Outcome.hostUid, slotId: p1Outcome.booking.slotId },
              () => admin.firestore.FieldValue.serverTimestamp(),
            );
          }
        }
        const alternatives = plan.alternatives
          .filter((x) => x.slotId !== p1Outcome.booking.slotId
            && Math.abs(x.startMs - p1Outcome.booking.startMs) >= 2 * 60 * 60 * 1000)
          .slice(0, 3);
        return finish({
          ok: true,
          status: "booked",
          tier: 0,
          matchSource: p1Outcome.booking.matchSource || "p1_peer",
          alreadyBooked: !!p1Outcome.alreadyBooked,
          booking: p1Outcome.booking,
          alternatives,
        });
      }

      await featureFlagsLib.recordFunnelMilestone(
        db, uid, "match_p1_miss",
        { candidatesTried },
        () => admin.firestore.FieldValue.serverTimestamp(),
      );
    }

    // Determine ordered candidates to try inside ONE transaction.
    let candidates = [];
    if (action === "pick") {
      const slotId = String(body.slotId || "").trim();
      const hostUid = String(body.hostUid || "").trim();
      const slot = parseSlotId(slotId);
      const host = hostByUid.get(hostUid);
      if (!slot || !host || slot.startMs <= nowMs + 30 * 60 * 1000
        || !newcomersLib.hostAccepts(host, { gender: ob.gender || null })) {
        return res.status(400).json({ error: "invalid-slot" });
      }
      candidates = [{ slotId, startMs: slot.startMs, hostUid, ...instantMatchLib.hostPresentation({ ...host, adminUid: ADMIN_UID, adminUids: ADMIN_UIDS }) }];
    } else {
      candidates = plan.candidates.slice(0, 6);
    }

    // Attempt idempotency check + host maxPerDay check + booking inside ONE transaction.
    const tryBook = async (cand) => {
      const slot = cand ? parseSlotId(cand.slotId) : null;
      const host = cand ? hostByUid.get(cand.hostUid) : null;
      return db.runTransaction(async (tx) => {
        const myConfirmed = await tx.get(
          db.collection("bookings")
            .where("participants", "array-contains", uid)
            .where("status", "==", "confirmed"),
        );
        const upcoming = myConfirmed.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((b) => Number(b.endMs) > nowMs)
          .sort((a, b) => (Number(a.startMs) || 0) - (Number(b.startMs) || 0));

        // Idempotent: auto mode returns the learner's existing upcoming booking immediately.
        if (action === "auto" && upcoming.length) {
          const ex = upcoming[0];
          const exPeer = (ex.participants || []).find((p) => p !== uid);
          return {
            status: "booked",
            alreadyBooked: true,
            booking: serializeInstantBooking(ex, uid, hostByUid.get(exPeer)),
          };
        }

        if (!slot || !host) return { status: "pick" };

        // Read learner + host docs, host's same-day bookings and overlaps in the SAME transaction.
        const [aSnap, bSnap, hostDay, hostNear] = await Promise.all([
          tx.get(db.collection("users").doc(uid)),
          tx.get(db.collection("users").doc(host.uid)),
          bookingsLib.sameDayBookingsTx(tx, db, host.uid, slot),
          bookingsLib.overlappingBookingsTx(tx, db, host.uid, slot),
        ]);
        if (!aSnap.exists || !bSnap.exists) return { retry: "user-gone" };

        // If rescheduling an existing instant welcome call via `pick`, close the old one atomically.
        const replacing = action === "pick"
          ? upcoming.find((b) => b.source === "team_intro" && b.marker && b.marker.instant === true && b.slotId !== slot.slotId)
          : null;
        if (action === "pick" && upcoming.length && !replacing) {
          const ex = upcoming[0];
          const exPeer = (ex.participants || []).find((p) => p !== uid);
          return {
            status: "booked",
            alreadyBooked: true,
            booking: serializeInstantBooking(ex, uid, hostByUid.get(exPeer)),
          };
        }

        const effectiveHostDay = replacing
          ? hostDay.filter((d) => d.id !== replacing.id)
          : hostDay;
        const effectiveHostNear = replacing
          ? hostNear.filter((d) => d.id !== replacing.id)
          : hostNear;
        if (effectiveHostDay.length >= (host.maxPerDay || instantMatchLib.DEFAULT_MAX_PER_DAY)) {
          return { retry: "host-full" };
        }
        if (effectiveHostNear.length > 0) return { retry: "host-busy" };

        const a = aSnap.data() || {};
        const rawB = bSnap.data() || {};
        const hostPres = instantMatchLib.hostPresentation({
          ...host,
          name: rawB.name || host.name || "",
          adminUid: ADMIN_UID,
          adminUids: ADMIN_UIDS,
        });
        // Team/first-match host shows clean first name (never "teacher") and no level badge.
        const b = { ...rawB, name: hostPres.hostName, level: null };
        const planWeek = bakuWeekKey(slot.startMs);
        const booked = await bookPairTx(db, tx, {
          uidA: uid,
          uidB: host.uid,
          a,
          b,
          slot,
          now: nowMs,
          marker: { planWeek, planned: true, host: host.uid, team: true, instant: true },
          source: "team_intro",
          oneADay: false,
          replaceInBlock: false,
        });

        if (replacing) {
          const oldPeer = (replacing.participants || []).find((p) => p !== uid);
          const oldSlot = parseSlotId(replacing.slotId);
          if (oldPeer && oldSlot) {
            bookingsLib.closeBookingTx(tx, db, {
              slot: oldSlot, uidA: uid, uidB: oldPeer, status: "moved",
              extra: { movedBy: uid, movedTo: slot.slotId }, nowMs,
            });
            tx.delete(db.collection("practiceSlots").doc(oldSlot.slotId).collection("members").doc(uid));
            tx.delete(db.collection("practiceSlots").doc(oldSlot.slotId).collection("members").doc(oldPeer));
          }
        }

        const bookingId = bookingsLib.bookingIdFor(slot.slotId, uid, host.uid);
        return {
          status: "booked",
          alreadyBooked: booked.alreadyPaired === true,
          slot,
          released: booked.released || [],
          nameA: a.name || "",
          nameB: b.name || "",
          hostUid: host.uid,
          booking: serializeInstantBooking({
            id: bookingId,
            slotId: slot.slotId,
            startMs: slot.startMs,
            endMs: slot.endMs,
            participants: [uid, host.uid],
            names: { [uid]: a.name || "", [host.uid]: b.name || "" },
            callId: booked.callId,
          }, uid, host),
        };
      });
    };

    // Always run at least once so idempotency returns any existing booking even on Tier 3.
    let outcome = null;
    if (!candidates.length) {
      outcome = await tryBook(null);
    } else {
      for (const cand of candidates) {
        try {
          const r = await tryBook(cand);
          if (r.status === "booked") { outcome = r; break; }
        } catch (e) {
          if (e.httpStatus === 409) continue; // slot raced or pairVerdict refused — try next
          throw e;
        }
      }
    }

    if (outcome && outcome.status === "booked") {
      if (!outcome.alreadyBooked && outcome.slot) {
        await afterDirectBook(db, { a: uid, b: outcome.hostUid }, {
          slot: outcome.slot,
          released: outcome.released,
          nameA: outcome.nameA,
          nameB: outcome.nameB,
        }).catch((e) => console.warn("[matchNewcomerNow] push failed:", e.message));
        await featureFlagsLib.recordFunnelMilestone(
          db, uid, "match_polad_fallback",
          { hostUid: outcome.hostUid, slotId: outcome.booking.slotId },
          () => admin.firestore.FieldValue.serverTimestamp(),
        );
      }
      const alternatives = plan.alternatives
        .filter((x) => x.slotId !== outcome.booking.slotId
          && Math.abs(x.startMs - outcome.booking.startMs) >= 2 * 60 * 60 * 1000)
        .slice(0, 3);
      return finish({
        ok: true,
        status: "booked",
        tier: plan.tier,
        matchSource: outcome.booking.matchSource || "p2_polad",
        alreadyBooked: !!outcome.alreadyBooked,
        booking: outcome.booking,
        alternatives,
      });
    }

    return finish({
      ok: true,
      status: "pick",
      tier: plan.tier,
      booking: null,
      alternatives: plan.alternatives.slice(0, 3),
    });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[matchNewcomerNow]", uid, e);
    return res.status(status).json({ error: status === 500 ? "internal" : e.message });
  }
});

const directPair = (cfg, p) => cfg.directBook === true && !!p.committedA && !!p.committedB;

// A booking that fell through (cancelled, partner did not come) or a
// proposal that left someone's yes hanging: the refill runs on the next tick
// (within its hours) rather than at the top of the next hour.
function requestRefill(db) {
  return db.collection("plannerState").doc("refill").set({ wantedAt: Date.now() }, { merge: true });
}

// One offer for one planned pair, re-checked against what happened since the
// draft: no second practice that day, no second pending offer that day.
async function createPlanOfferTx(db, { id, pair, planWeek, respondBy, source }) {
  return db.runTransaction(async (tx) => {
    const offerRef = db.collection("matchOffers").doc(id);
    const slot = parseSlotId(pair.slotId);
    if (!slot) return { skip: "invalid-slot" };
    const [existing, aDay, bDay, aPend, bPend, aSnap, bSnap] = await Promise.all([
      tx.get(offerRef),
      bookingsLib.sameDayBookingsTx(tx, db, pair.a, slot),
      bookingsLib.sameDayBookingsTx(tx, db, pair.b, slot),
      livePendingOffersTx(db, tx, pair.a, Date.now()),
      livePendingOffersTx(db, tx, pair.b, Date.now()),
      tx.get(db.collection("users").doc(pair.a)),
      tx.get(db.collection("users").doc(pair.b)),
    ]);
    if (existing.exists) return { skip: "exists" };
    if (!aSnap.exists || !bSnap.exists) return { skip: "user-gone" };
    if (aDay.length || bDay.length) return { skip: "booked-that-day" };
    const sameDay = (p) => p.live.some((d) => String(d.get("slotId") || "").slice(0, 10) === slot.date);
    if (sameDay(aPend) || sameDay(bPend)) return { skip: "offer-that-day" };
    const a = aSnap.data() || {};
    const b = bSnap.data() || {};
    const billing = await billingConfigOf(db, tx);
    if (!await practiceAllowedTx(db, tx, pair.a, a, slot, billing)
      || !await practiceAllowedTx(db, tx, pair.b, b, slot, billing)) return { skip: "no-practices-left" };
    tx.set(offerRef, {
      participants: [pair.a, pair.b],
      userA: pair.a, userB: pair.b,
      nameA: a.name || "", nameB: b.name || "",
      levelA: a.level || null, levelB: b.level || null,
      slotId: slot.slotId, startMs: slot.startMs,
      status: "pending",
      responses: { [pair.a]: "pending", [pair.b]: "pending" },
      note: "",
      source, planWeek, respondBy,
      // The answer window, for autoRoster's «silence» count (createdAt is a
      // server timestamp the planner cannot compare in the same run).
      sentAtMs: Date.now(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { offerId: id };
  });
}

// What each learner is told about their week (planStatus/{uid}, owner-read).
// Honest either way: offers made, or no partner found and why.
function writePlanStatus(db, uid, weekKey, data) {
  return db.collection("planStatus").doc(uid).set({
    weekKey, ...data, updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true }).catch((e) => console.warn("[plan] planStatus failed:", uid, e.message));
}

async function sendWeeklyPlan(db, monday, { nowMs = Date.now(), by = "schedule" } = {}) {
  const ref = db.collection("weeklyPlans").doc(monday);
  const snap = await ref.get();
  if (!snap.exists) throw slotFail(404, "no-plan");
  const plan = snap.data() || {};
  if (plan.status === "sent") return { alreadySent: true };
  const pairs = plan.pairs || [];
  const cfg = await plannerConfig(db);
  const offersFor = new Map();
  const bookedFor = new Map();
  for (const p of pairs) {
    if (p.removed || p.offerId || p.booked) continue;
    if (p.startMs < nowMs + REFILL_NOTICE_MS) { p.skip = "too-soon"; continue; }
    if (directPair(cfg, p)) {
      const r = await directBookTx(db, { pair: p, planWeek: monday, source: "weekly_plan" });
      if (r.booked) {
        p.booked = true;
        for (const u of [p.a, p.b]) bookedFor.set(u, (bookedFor.get(u) || 0) + 1);
        await afterDirectBook(db, p, r);
        continue;
      }
      // Someone took back their «in» since the draft: an ordinary proposal.
      if (r.skip !== "not-committed") { p.skip = r.skip; continue; }
    }
    // 48 h, not 24: in the week of 2026-10-05 every plan offer ran out before
    // the learners opened the app. One reminder goes halfway (offerReminders.js).
    const respondBy = Math.min(nowMs + 2 * DAY_MS, p.startMs - 2 * 60 * 60 * 1000);
    const r = await createPlanOfferTx(db, { id: `wp_${monday}_${p.id}`, pair: p, planWeek: monday, respondBy, source: "weekly_plan" })
      .catch((e) => ({ skip: e.message }));
    if (r.offerId) {
      p.offerId = r.offerId;
      for (const u of [p.a, p.b]) offersFor.set(u, (offersFor.get(u) || 0) + 1);
    } else p.skip = r.skip;
  }
  await ref.update({
    status: "sent", pairs,
    sentAt: admin.firestore.FieldValue.serverTimestamp(), sentBy: by,
  });
  // One push per person for the whole week, not one per offer.
  await Promise.all([...offersFor].map(([uid, count]) => sendPushToUser(db, uid, {
    key: "week_plan", vars: { count }, type: "match_offer", url: "/",
  }).catch(() => null)));
  for (const [uid, count] of offersFor) await writePlanStatus(db, uid, monday, { state: "offered", offered: count, reason: null });
  for (const [uid, count] of bookedFor) {
    if (!offersFor.has(uid)) await writePlanStatus(db, uid, monday, { state: "booked", booked: count, reason: null });
  }
  for (const u of plan.unmet || []) {
    if (offersFor.has(u.uid) || bookedFor.has(u.uid)) continue;
    await writePlanStatus(db, u.uid, monday, { state: "no_match", offered: 0, reason: u.reason });
  }
  return {
    offers: [...offersFor.values()].reduce((s, n) => s + n, 0) / 2,
    booked: [...bookedFor.values()].reduce((s, n) => s + n, 0) / 2,
    people: new Set([...offersFor.keys(), ...bookedFor.keys()]).size,
  };
}

// Offers whose answer time has passed are closed. Silence is not a no-show —
// nothing was promised until both said yes — so nothing is recorded against
// anyone. Whoever had already said yes is told, plainly.
async function expireLateOffers(db, nowMs) {
  const snap = await db.collection("matchOffers")
    .where("status", "==", "pending")
    .where("respondBy", "<=", nowMs)
    .limit(50).get();
  for (const d of snap.docs) {
    const done = await db.runTransaction(async (tx) => {
      const s = await tx.get(d.ref);
      if (!s.exists || s.get("status") !== "pending") return null;
      tx.update(d.ref, { status: "expired", closedAt: admin.firestore.FieldValue.serverTimestamp(), closedBy: "respondBy" });
      return s.data() || {};
    }).catch(() => null);
    if (!done) continue;
    const yes = Object.entries(done.responses || {}).filter(([, v]) => v === "accepted").map(([k]) => k);
    await Promise.all(yes.map((u) => sendPushToUser(db, u, {
      key: "plan_offer_expired", vars: { at: done.startMs }, type: "match_offer", url: "/",
    }).catch(() => null)));
    if (yes.length) await requestRefill(db).catch(() => null);
  }
}

// ── The AI planning analyst (Mərhələ 2, 2026-10-14) ──────────────
// Gemini reads anonymous numbers about each learner and each allowed pair
// (functions/agent/packet.js) and answers with a small score per pair, «look
// at this account» suggestions and a report for the admin. The planner keeps
// deciding who meets when, under the hard rules and its fairness objective;
// the scores only tip its choices (±2, the weight of one favourite star).
// appConfig/agent: { enabled, mode: "shadow" | "act", model, monthlyBudgetUsd }.
// Missing doc / enabled false = nothing runs and nothing changes. Any failure
// (no key, 429, timeout, bad answer, budget spent) leaves the planner exactly
// as it was before the agent existed.
const AGENT_DEFAULTS = { enabled: false, mode: "shadow", model: "gemini-3.8-flash", monthlyBudgetUsd: 5 };
async function agentConfig(db) {
  const snap = await db.collection("appConfig").doc("agent").get().catch(() => null);
  const c = { ...AGENT_DEFAULTS, ...((snap && snap.exists && snap.data()) || {}) };
  c.mode = c.mode === "act" ? "act" : "shadow";
  c.monthlyBudgetUsd = Math.max(0, Number(c.monthlyBudgetUsd) || 0);
  return c;
}
const agentMonth = (ms) => bakuDateStr(ms).slice(0, 7);

// The week's AI pair scores as the planner's aiBonus Map. `act`: only when
// the agent is on and acting (the refill); otherwise whenever it is on.
async function agentBonusFor(db, monday, { act = false } = {}) {
  const cfg = await agentConfig(db);
  if (!cfg.enabled || (act && cfg.mode !== "act")) return new Map();
  const snap = await db.collection("aiAffinity").doc(monday).get().catch(() => null);
  const list = (snap && snap.exists && snap.get("pairs")) || [];
  return new Map(list.filter((x) => x && x.key).map((x) => [x.key, { score: x.score, why: x.why }]));
}

// Runs the planner a second time with the AI scores and records both. Returns
// the plan to use: the AI one in act mode when it covers at least as many
// people, else the deterministic one.
async function withAgentPlan(db, monday, base, planWith, { nowMs, names }) {
  const cfg = await agentConfig(db);
  if (!cfg.enabled) return base;
  const aiBonus = await agentBonusFor(db, monday);
  if (!aiBonus.size) return base;
  const ai = planWith(aiBonus);
  const covered = (r) => new Set(r.pairs.flatMap((p) => [p.a, p.b])).size;
  const keyOf = (p) => `${weeklyPlanner.pairKey(p.a, p.b)}@${p.slotId}`;
  const baseKeys = new Set(base.pairs.map(keyOf));
  const aiKeys = new Set(ai.pairs.map(keyOf));
  const label = (p) => `${names.get(p.a) || "?"} + ${names.get(p.b) || "?"} · ${p.slotId}`;
  const useAi = cfg.mode === "act" && covered(ai) >= covered(base);
  await db.collection("agentRuns").doc(monday).set({
    weekKey: monday, mode: cfg.mode, at: nowMs, used: useAi ? "ai" : "base",
    base: { pairs: base.pairs.length, people: covered(base), unmet: base.unmet.length },
    ai: { pairs: ai.pairs.length, people: covered(ai), unmet: ai.unmet.length },
    onlyAi: ai.pairs.filter((p) => !baseKeys.has(keyOf(p))).slice(0, 40).map((p) => ({ label: label(p), reasons: p.reasons })),
    onlyBase: base.pairs.filter((p) => !aiKeys.has(keyOf(p))).slice(0, 40).map((p) => ({ label: label(p) })),
  }).catch((e) => console.warn("[agent] run record failed:", e.message));
  return useAi ? ai : base;
}

// Counts for the packet and the report: the last 28 days of planned practice,
// partner tags (60 days), declines.
async function loadAgentSignals(db, learners, nowMs) {
  const uids = new Set(learners.map((l) => l.uid));
  const signals = new Map(learners.map((l) => [l.uid, {
    health: l.health || null, calls: l.calls || 0, unanswered: l.unanswered || 0,
    attended: 0, noShow: 0, lateCancel: 0, declined: 0, reliability: l.limited ? "limited" : "ok", tags: {},
  }]));
  const pairSignals = new Map();
  const pairOf = (a, b) => {
    const k = weeklyPlanner.pairKey(a, b);
    if (!pairSignals.has(k)) pairSignals.set(k, {});
    return { k, ps: pairSignals.get(k), aFirst: a < b };
  };
  const since28 = nowMs - 28 * DAY_MS;
  const [att, fb, declinedOffers, rel] = await Promise.all([
    db.collection("attendance").where("atMs", ">=", since28).get().catch(() => ({ docs: [] })),
    db.collection("partnerFeedback").where("createdAt", ">=", admin.firestore.Timestamp.fromMillis(nowMs - 60 * DAY_MS)).get().catch(() => ({ docs: [] })),
    db.collection("matchOffers").where("startMs", ">=", since28).get().catch(() => ({ docs: [] })),
    learners.length ? db.getAll(...learners.map((l) => db.collection("reliability").doc(l.uid))) : [],
  ]);
  for (const d of att.docs) {
    const a = d.data() || {};
    const s = signals.get(a.uid);
    if (!s || a.source === "direct") continue;
    if (a.outcome === "attended") s.attended += 1;
    else if (a.outcome === "no_show") s.noShow += 1;
    else if (a.outcome === "late_cancel") s.lateCancel += 1;
  }
  for (const d of fb.docs) {
    const f = d.data() || {};
    if (!uids.has(f.ratee) || !Array.isArray(f.tags)) continue;
    const s = signals.get(f.ratee);
    for (const t of f.tags) s.tags[t] = (s.tags[t] || 0) + 1;
    if (uids.has(f.rater)) {
      const { ps, aFirst } = pairOf(f.rater, f.ratee);
      const field = aFirst ? "tagsAB" : "tagsBA";
      ps[field] = [...new Set([...(ps[field] || []), ...f.tags])];
    }
  }
  const declined = declinedOffers.docs.filter((d) => d.get("status") === "declined");
  const notes = declined.length ? await db.getAll(...declined.map((d) => db.collection("matchOfferNotes").doc(d.id))) : [];
  declined.forEach((d, i) => {
    const [x, y] = d.get("participants") || [];
    if (!uids.has(x) || !uids.has(y)) return;
    const { ps } = pairOf(x, y);
    ps.declinedTogether = (ps.declinedTogether || 0) + 1;
    const by = notes[i] && notes[i].exists ? notes[i].get("declinedBy") : null;
    if (by && signals.has(by)) signals.get(by).declined += 1;
  });
  for (const r of rel) if (r.exists && signals.has(r.id)) signals.get(r.id).reliability = r.get("level") || "ok";
  return { signals, pairSignals };
}

// One analyst run for the week starting `monday`: packet → Gemini → checked
// answer → aiAffinity/{monday} + agentReports/{date}_{monday}. Returns a
// summary, or { skipped } with the reason.
async function runAgent(db, monday, { nowMs = Date.now(), by = "schedule" } = {}) {
  const cfg = await agentConfig(db);
  if (!cfg.enabled) return { skipped: "disabled" };
  const month = agentMonth(nowMs);
  const usageRef = db.collection("agentUsage").doc(month);
  const spent = Number(((await usageRef.get().catch(() => null))?.data() || {}).usd) || 0;
  if (spent >= cfg.monthlyBudgetUsd) {
    if (await claimSlotRun(db, `agent_budget_${month}`)) {
      await sendPushToUser(db, ADMIN_UID, {
        key: "admin_agent_budget", vars: { usd: cfg.monthlyBudgetUsd.toFixed(2) }, type: "admin_plan", url: "/admin?tab=agent",
      }).catch(() => null);
    }
    return { skipped: "budget" };
  }
  let apiKey = "";
  try { apiKey = GEMINI_API_KEY.value(); } catch { apiKey = process.env.GEMINI_API_KEY || ""; }
  if (!apiKey) return { skipped: "no-key" };

  const plannerCfg = await plannerConfig(db);
  const { dates, learners, blocked, recent, favorites } = await loadPlannerInputs(db, monday, { nowMs, cfg: plannerCfg });
  const today = bakuDateStr(nowMs);
  const left = dates.filter((d) => d >= today);
  const candidates = weeklyPlanner.candidatePairs({ learners, blocked, dates: left, earliestMs: nowMs + REFILL_DIRECT_NOTICE_MS });
  const { signals, pairSignals } = await loadAgentSignals(db, learners, nowMs);
  for (const c of candidates) {
    const ps = pairSignals.get(c.key) || {};
    ps.fav = Math.min(2, Number(favorites.get(c.key)) || 0);
    ps.recent = recent.has(c.key);
    pairSignals.set(c.key, ps);
  }
  const bookings = await db.collection("bookings").where("weekKey", "==", monday).get().catch(() => ({ docs: [] }));
  const byStatus = {};
  for (const d of bookings.docs) { const st = d.get("status") || "?"; byStatus[st] = (byStatus[st] || 0) + 1; }
  const week = {
    week_starting: monday, today,
    planned_learners: learners.length,
    bookings: byStatus,
    learners_wanting_more: learners.filter((l) => l.need > 0).length,
  };
  const { packet, uidOf, pairIndex } = agentPacket.buildPacket({ learners, candidates, signals, pairSignals, week });
  if (!packet.people.length) return { skipped: "nobody" };

  let json; let usage;
  try {
    ({ json, usage } = await agentGemini.callGemini({
      apiKey, model: cfg.model, system: agentPrompt.SYSTEM, prompt: agentPrompt.buildPrompt(packet), schema: agentPrompt.SCHEMA,
    }));
  } catch (e) {
    console.warn("[agent] gemini failed:", e.message);
    await db.collection("agentReports").doc(`${today}_${monday}`).set({
      // A failure never hides a report that same day already gave.
      weekKey: monday, date: today, at: nowMs, by, lastError: String(e.message).slice(0, 200), model: cfg.model,
    }, { merge: true }).catch(() => null);
    return { skipped: "gemini-failed", error: e.message };
  }
  const cost = agentGemini.costUsd(usage, cfg.model, nowMs);
  await usageRef.set({
    usd: admin.firestore.FieldValue.increment(cost.usd),
    calls: admin.firestore.FieldValue.increment(1),
    inputTokens: admin.firestore.FieldValue.increment(cost.input),
    outputTokens: admin.firestore.FieldValue.increment(cost.output),
  }, { merge: true }).catch(() => null);

  const names = new Map(learners.map((l) => [l.uid, l.name || ""]));
  const out = agentValidate.parseAgentOutput(json, { pairIndex, uidOf, nameOf: (u) => names.get(u) });
  await db.collection("aiAffinity").doc(monday).set({
    weekKey: monday, at: nowMs, model: cfg.model,
    pairs: [...out.aiBonus].map(([key, v]) => ({ key, score: v.score, why: v.why })),
  });
  await db.collection("agentReports").doc(`${today}_${monday}`).set({
    weekKey: monday, date: today, at: nowMs, by, model: cfg.model, mode: cfg.mode,
    report: out.report,
    flags: out.flags.map((f) => ({ ...f, name: names.get(f.uid) || "" })),
    scored: out.aiBonus.size, people: packet.people.length, candidates: packet.pairs.length, dropped: out.dropped,
    usd: Math.round(cost.usd * 10000) / 10000, inputTokens: cost.input, outputTokens: cost.output,
    lastError: admin.firestore.FieldValue.delete(),
  }, { merge: true });
  if (out.flags.length) {
    await sendPushToUser(db, ADMIN_UID, {
      key: "admin_agent_report", vars: { flags: out.flags.length }, type: "admin_plan", url: "/admin?tab=agent",
    }).catch(() => null);
  }
  return { scored: out.aiBonus.size, flags: out.flags.length, people: packet.people.length, candidates: packet.pairs.length, usd: cost.usd };
}

// Hourly, when enabled: new offers for this week's remaining days, for anyone
// still short of their target — first the people the week let down.
async function refillThisWeek(db, nowMs) {
  const monday = bakuWeekKey(nowMs);
  const cfg = await plannerConfig(db);
  const { dates, learners, blocked, recent, favorites, hosts } = await loadPlannerInputs(db, monday, { nowMs, cfg });
  const today = bakuDateStr(nowMs);
  const left = dates.filter((d) => d >= today);
  const wanting = learners.filter((l) => l.need > 0);
  if (!left.length || !wanting.length || (wanting.length < 2 && !hosts.length)) return { offers: 0 };
  // Two people who both said «in» can be booked with less notice: nobody has
  // to answer anything first. Proposals still need the 10 h.
  const direct = cfg.directBook === true;
  const aiBonus = await agentBonusFor(db, monday, { act: true });
  const result = weeklyPlanner.buildWeekPlan({
    learners, blocked, recent, favorites, aiBonus, dates: left,
    earliestMs: nowMs + (direct ? REFILL_DIRECT_NOTICE_MS : REFILL_NOTICE_MS), seed: `${monday}_${nowMs}`, restarts: 8,
  });
  const committed = new Set(learners.filter((l) => l.committed).map((l) => l.uid));
  let offers = 0;
  let booked = 0;
  const offered = new Set();
  const bookedNow = new Set();
  for (const p of result.pairs) {
    if (direct && committed.has(p.a) && committed.has(p.b)) {
      const r = await directBookTx(db, { pair: p, planWeek: monday, source: "weekly_plan" });
      if (r.booked) {
        booked += 1;
        bookedNow.add(p.a); bookedNow.add(p.b);
        await afterDirectBook(db, p, r);
      }
      continue;
    }
    if (p.startMs < nowMs + REFILL_NOTICE_MS) continue;
    const respondBy = Math.min(nowMs + REFILL_ANSWER_MS, p.startMs - 2 * 60 * 60 * 1000);
    const r = await createPlanOfferTx(db, { id: `rf_${p.slotId}_${p.id}`, pair: p, planWeek: monday, respondBy, source: "refill" })
      .catch((e) => ({ skip: e.message }));
    if (!r.offerId) continue;
    offers += 1;
    offered.add(p.a); offered.add(p.b);
    const names = new Map(learners.map((l) => [l.uid, l.name]));
    await Promise.all([[p.a, p.b], [p.b, p.a]].map(([me, peer]) => sendPushToUser(db, me, {
      key: "match_offer", vars: { at: p.startMs, peerName: names.get(peer) || "" }, type: "match_offer", url: "/",
    }).catch(() => null)));
  }
  // Newcomers still without a practice this week, no partner found above:
  // a host within the next 72 h (newcomers.js). Only someone in the app in
  // the last two days — a host must not wait for an account that is gone.
  // Someone on hold (waiting for their teacher session, newcomerHold.js) is
  // a host's newcomer too, whatever their call count — no peer will take them.
  const hostCandidates = learners.filter((l) => ((l.newcomer && l.committed) || l.hold) && !l.test && l.has === 0
    && !bookedNow.has(l.uid) && !offered.has(l.uid) && newcomersLib.fresh(l.lastSeenMs, nowMs));
  // «Not now» on the first-match screen (Polad 2026-12-01: book at once, the
  // learner may change or cancel): whoever cancelled a team booking of their
  // own in the last 7 days is not booked with the team again by the refill.
  // They can still pick a time themselves. Few newcomers, so one small
  // array-contains query each (no composite index).
  const saidNotNow = await Promise.all(hostCandidates.map((l) => db.collection("bookings")
    .where("participants", "array-contains", l.uid).get()
    .then((s) => s.docs.some((d) => {
      const b = d.data() || {};
      const at = b.updatedAt?.toMillis?.() || 0;
      return b.source === "team_intro" && b.status === "cancelled" && b.cancelledBy === l.uid && nowMs - at < 7 * DAY_MS;
    }))
    .catch(() => false)));
  const hostWaiting = hostCandidates.filter((l, i) => !saidNotNow[i]);
  let hosted = 0;
  if (hosts.length && hostWaiting.length) {
    const hp = newcomersLib.hostPairs({
      newcomers: hostWaiting, hosts, dates: left, blocked,
      earliestMs: nowMs + REFILL_DIRECT_NOTICE_MS, latestMs: nowMs + newcomersLib.HOST_WINDOW_MS,
    });
    for (const p of hp) {
      const r = await directBookTx(db, { pair: p, planWeek: monday, source: "team_intro", hostUid: p.b });
      if (!r.booked) { console.warn("[plan] host booking skipped:", r.skip); continue; }
      hosted += 1;
      bookedNow.add(p.a);
      await afterDirectBook(db, p, r);
      await writePlanStatus(db, p.a, monday, { state: "booked", reason: null });
    }
  }
  booked += hosted;
  // The people the week let down hear where things stand: a new offer, or —
  // honestly — that no other time has turned up yet (Phase 5).
  for (const l of wanting) {
    if (!l.priority) continue;
    await writePlanStatus(db, l.uid, monday, bookedNow.has(l.uid)
      ? { state: "booked", reason: null }
      : offered.has(l.uid)
        ? { state: "offered", reason: null }
        : { state: "no_match", offered: 0, reason: "replacement_not_found" });
  }
  if (offers || booked) {
    await db.collection("weeklyPlans").doc(monday).set({
      refillLog: admin.firestore.FieldValue.arrayUnion({ at: nowMs, offers, booked, hosted }),
    }, { merge: true }).catch(() => null);
  }
  return { offers, booked, hosted };
}

// Called from practiceSlotTick every minute.
// Autopilot weekend check-in (autoRoster.js): Saturday 12:00 everyone set
// up, seen in the last three weeks, with no package and no answer for next
// week hears «next week on your usual times — other hours or a week off in
// the Plan tab» (default «in», 2026-10-18: it tells, it does not ask); Sunday
// 10:00 one more to whoever has changed nothing, and package learners hear
// their plan comes tonight.
async function sendWeekCheckins(db, nowMs, monday, round) {
  const obSnap = await db.collection("onboarding").get();
  const set = obSnap.docs.filter((d) => {
    const ob = d.data() || {};
    return Array.isArray(ob.availability) && ob.availability.length && ob.charterAcceptedAt && ob.planPaused !== true
      && !autoRoster.weekAnswer(ob, monday);
  });
  if (!set.length) return 0;
  const [uSnaps, aSnaps] = await Promise.all([
    db.getAll(...set.map((d) => db.collection("users").doc(d.id))),
    db.getAll(...set.map((d) => db.collection("access").doc(d.id))),
  ]);
  let sent = 0;
  // Team members have no «week» to answer (they are never planned).
  const teamUids = new Set(await newcomerHostUids(db));
  for (let i = 0; i < set.length; i += 1) {
    const uid = set[i].id;
    const u = uSnaps[i].exists ? (uSnaps[i].data() || {}) : null;
    if (!u || uid === ADMIN_UID || u.role === "teacher" || teamUids.has(uid)) continue;
    if (nowMs - (u.lastSeen?.toMillis?.() || 0) > PLAN_ACTIVE_WINDOW_MS) continue;
    const paid = (aSnaps[i].exists && packagesLib.activePackage(aSnaps[i].data() || {}, nowMs))
      || packagesLib.isUnlimited(u, uid, ADMIN_UID, nowMs);
    const key = paid ? (round === 2 ? "plan_tonight" : null) : (round === 1 ? "week_checkin" : "week_checkin_reminder");
    if (!key) continue;
    await sendPushToUser(db, uid, { key, type: "week_checkin", url: "/plan" }).catch(() => null);
    sent += 1;
  }
  return sent;
}

// Where people are free, per Baku block (weekday × 2-hour block), counted
// over everyone set up and seen in the last three weeks. Aggregate only — no
// names, and a block with fewer than 3 people is left out — so it can sit in
// world-readable appConfig. Onboarding marks the busiest blocks «Popular».
async function writePopularTimes(db, nowMs) {
  const obSnap = await db.collection("onboarding").get();
  const docs = obSnap.docs.filter((d) => Array.isArray(d.get("availability")) && d.get("availability").length);
  if (!docs.length) return null;
  const uSnaps = await db.getAll(...docs.map((d) => db.collection("users").doc(d.id)));
  const counts = {};
  const mid = new Date(nowMs);
  const teamUids = new Set(await newcomerHostUids(db));
  docs.forEach((d, i) => {
    const u = uSnaps[i].exists ? (uSnaps[i].data() || {}) : null;
    if (!u || u.role === "teacher" || d.id === ADMIN_UID || teamUids.has(d.id)) return;
    if (nowMs - (u.lastSeen?.toMillis?.() || 0) > PLAN_ACTIVE_WINDOW_MS) return;
    const ob = d.data() || {};
    const iv = availToBaku(ob.availability, ob.timeZone || "Asia/Baku", mid);
    for (let wd = 0; wd < 7; wd += 1) {
      for (const hour of weeklyPlanner.GRID_HOURS) {
        const a = wd * 1440 + hour * 60;
        if (availCovers(iv, a, a + 30)) counts[`${wd}-${hour}`] = (counts[`${wd}-${hour}`] || 0) + 1;
      }
    }
  });
  const cells = Object.fromEntries(Object.entries(counts).filter(([, n]) => n >= 3));
  await db.collection("appConfig").doc("popularTimes").set({ cells, atMs: nowMs });
  return cells;
}

async function runPlannerTick(db, nowMs) {
  await expireLateOffers(db, nowMs).catch((e) => console.warn("[plan] expire failed:", e.message));
  const baku = new Date(nowMs + 4 * 60 * 60 * 1000);
  const weekday = baku.getUTCDay();
  const hour = baku.getUTCHours();
  const monday = nextMondayOf(nowMs);

  const cfg0 = await plannerConfig(db);
  if (cfg0.rosterMode === "auto") {
    if (weekday === 6 && hour >= 12 && await claimSlotRun(db, `checkin1_${monday}`)) {
      await sendWeekCheckins(db, nowMs, monday, 1).catch((e) => console.warn("[plan] checkin failed:", e.message));
    }
    if (weekday === 0 && hour >= 10 && await claimSlotRun(db, `checkin2_${monday}`)) {
      await sendWeekCheckins(db, nowMs, monday, 2).catch((e) => console.warn("[plan] checkin 2 failed:", e.message));
    }
  }
  // The AI analyst: every morning for this week (the refill uses its scores,
  // the admin reads its report), and Sunday 11:00 for next week, an hour
  // before the draft. Claimed once; a failure leaves the planner untouched.
  if (hour >= 7 && await claimSlotRun(db, `agent_daily_${bakuDateStr(nowMs)}`)) {
    await runAgent(db, bakuWeekKey(nowMs), { nowMs }).catch((e) => console.warn("[agent] daily failed:", e.message));
  }
  if (weekday === 0 && hour >= 11 && await claimSlotRun(db, `agent_plan_${monday}`)) {
    await runAgent(db, monday, { nowMs }).catch((e) => console.warn("[agent] plan run failed:", e.message));
  }
  if (weekday === 0 && hour >= 12 && await claimSlotRun(db, `plan_build_${monday}`)) {
    try {
      await writePopularTimes(db, nowMs).catch((e) => console.warn("[plan] popular times failed:", e.message));
      await persistCarriedRoster(db, monday);
      const r = await buildWeeklyPlan(db, monday, { nowMs, by: "schedule" });
      await sendPushToUser(db, ADMIN_UID, r.noRoster
        ? { key: "admin_roster_missing", type: "admin_plan", url: "/admin?tab=week" }
        : { key: "admin_week_plan", vars: { pairs: r.pairs, unmet: r.unmet }, type: "admin_plan", url: "/admin?tab=week" },
      ).catch(() => null);
    } catch (e) { console.warn("[plan] build failed:", e.message); }
  }
  const cfg = await plannerConfig(db);
  if (weekday === 0 && hour >= 20 && cfg.autoSend && await claimSlotRun(db, `plan_send_${monday}`)) {
    let plan = await db.collection("weeklyPlans").doc(monday).get();
    // Autopilot: «in» answers keep arriving all Sunday, so the noon draft is
    // made again now — unless the admin has touched it (then theirs stands).
    if (cfg.rosterMode === "auto" && plan.exists && plan.get("status") === "draft"
      && plan.get("hold") !== true && !plan.get("editedAt")) {
      await buildWeeklyPlan(db, monday, { nowMs, by: "schedule" }).catch((e) => console.warn("[plan] rebuild failed:", e.message));
      plan = await db.collection("weeklyPlans").doc(monday).get();
    }
    if (plan.exists && plan.get("status") === "draft" && plan.get("hold") !== true) {
      const sent = await sendWeeklyPlan(db, monday, { nowMs, by: "schedule" }).catch((e) => { console.warn("[plan] send failed:", e.message); return null; });
      if (sent && !sent.alreadySent) {
        await sendPushToUser(db, ADMIN_UID, {
          key: "admin_plan_sent", vars: { offers: sent.offers, booked: sent.booked, people: sent.people }, type: "admin_plan", url: "/admin?tab=matching",
        }).catch(() => null);
      }
    }
  }
  await sendOfferReminders(db, nowMs).catch((e) => console.warn("[plan] reminders failed:", e.message));
  if (cfg.refill && hour >= 8 && hour <= 21) {
    const stateRef = db.collection("plannerState").doc("refill");
    const st = ((await stateRef.get().catch(() => null))?.data()) || {};
    const wanted = Number(st.wantedAt) || 0;
    const hourly = await claimSlotRun(db, `refill_${bakuDateStr(nowMs)}_${hour}`);
    const asked = !hourly && wanted > (Number(st.doneAt) || 0) && await claimSlotRun(db, `refill_now_${wanted}`);
    if (hourly || asked) {
      await refillThisWeek(db, nowMs).catch((e) => console.warn("[plan] refill failed:", e.message));
      await stateRef.set({ doneAt: nowMs }, { merge: true }).catch(() => null);
    }
  }
}

// Admin → Agent: run the analyst now (this week, or next week from Saturday).
exports.adminAgent = onRequest({ secrets: [GEMINI_API_KEY], invoker: "public", timeoutSeconds: 300 }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "forbidden" });
  const db = admin.firestore();
  try {
    await enforceRateLimit(decoded.uid, "adminAgent", 10, 60 * 60 * 1000);
    const action = String((req.body || {}).action || "");
    if (action !== "run") return res.status(400).json({ error: "invalid-action" });
    const nowMs = Date.now();
    const weekday = new Date(nowMs + 4 * 60 * 60 * 1000).getUTCDay();
    const monday = weekday === 6 || weekday === 0 ? nextMondayOf(nowMs) : bakuWeekKey(nowMs);
    const r = await runAgent(db, monday, { nowMs, by: "admin" });
    return res.status(200).json({ ok: true, weekKey: monday, ...r });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminAgent]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// «Plan selected» (Admin → Matching). 2–40 distinct uids, else null.
const PICK_MAX = 40;
const PICK_NOTICE_MS = REFILL_DIRECT_NOTICE_MS;
function pickedUids(raw) {
  if (!Array.isArray(raw)) return null;
  const uids = [...new Set(raw.map(String))];
  if (uids.length < 2 || uids.length > PICK_MAX || raw.length > PICK_MAX) return null;
  return uids.every((u) => /^[A-Za-z0-9_-]{1,128}$/.test(u) && u !== ADMIN_UID) ? uids : null;
}
// The pairs to book: both sides among the picked uids, a valid start in that
// week, at least PICK_NOTICE_MS ahead and inside the booking horizon.
function bookablePicks(raw, uids, week, nowMs) {
  if (!Array.isArray(raw) || !raw.length || raw.length > PICK_MAX) return null;
  const pick = new Set(uids);
  const weekStart = weeklyPlanner.blockStartMs(week, 0);
  const out = [];
  for (const p of raw) {
    const a = String((p && p.a) || "");
    const b = String((p && p.b) || "");
    const slot = parseSlotId(p && p.slotId);
    if (!slot || a === b || !pick.has(a) || !pick.has(b)) return null;
    if (slot.startMs < weekStart || slot.startMs >= weekStart + 7 * DAY_MS) return null;
    if (slot.startMs < nowMs + PICK_NOTICE_MS - 5 * 60 * 1000 || slot.startMs > nowMs + BOOKING_HORIZON_DAYS * DAY_MS) return null;
    out.push({ a, b, slotId: slot.slotId, startMs: slot.startMs });
  }
  return out;
}
async function planSelected(db, week, uids, nowMs = Date.now()) {
  const cfg = await plannerConfig(db);
  const { dates, learners, blocked, recent, favorites } = await loadPlannerInputs(db, week, { nowMs, cfg, only: uids, dryRun: true });
  const today = bakuDateStr(nowMs);
  const left = dates.filter((d) => d >= today);
  const planned = new Set(learners.map((l) => l.uid));
  const result = left.length && learners.length >= 2
    ? weeklyPlanner.buildWeekPlan({
      learners, blocked, recent, favorites, dates: left,
      earliestMs: nowMs + PICK_NOTICE_MS, seed: `pick_${week}_${[...uids].sort().join(",")}`, restarts: 8,
    })
    : { pairs: [], unmet: learners.map((l) => ({ uid: l.uid, wanted: l.need, got: 0, reason: left.length ? "no_partner_left" : "week_over" })) };
  const info = new Map(learners.map((l) => [l.uid, l]));
  return {
    pairs: result.pairs.map((p) => ({
      a: p.a, b: p.b, slotId: p.slotId, startMs: p.startMs,
      nameA: info.get(p.a)?.name || "", nameB: info.get(p.b)?.name || "",
      levelA: info.get(p.a)?.level || null, levelB: info.get(p.b)?.level || null,
    })),
    unmet: result.unmet.map((u) => ({ uid: u.uid, wanted: u.wanted, got: u.got, reason: u.reason })),
    // Not planned at all: no times left this week, paused, already at their
    // number, no practices left — the planner does not look at them.
    skipped: uids.filter((u) => !planned.has(u)),
  };
}
async function bookSelected(db, week, pairs) {
  let booked = 0;
  let refused = 0;
  const bookedFor = new Map();
  for (const p of pairs) {
    const r = await directBookTx(db, { pair: p, planWeek: week, source: "weekly_plan", adminPick: true });
    if (!r.booked) { refused += 1; continue; }
    booked += 1;
    for (const u of [p.a, p.b]) bookedFor.set(u, (bookedFor.get(u) || 0) + 1);
    await afterDirectBook(db, p, r);
  }
  for (const [uid, count] of bookedFor) await writePlanStatus(db, uid, week, { state: "booked", booked: count, reason: null });
  return { booked, refused };
}

// Admin → Week plan. One endpoint, one action per call.
exports.adminWeekPlan = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "admin-only" });
  const body = req.body || {};
  const action = String(body.action || "");
  const week = /^\d{4}-\d{2}-\d{2}$/.test(String(body.weekKey || "")) ? body.weekKey : nextMondayOf(Date.now());
  if (bakuWeekKey(Date.parse(`${week}T12:00:00+04:00`)) !== week) return res.status(400).json({ error: "not-a-monday" });
  const db = admin.firestore();
  try {
    await enforceRateLimit(decoded.uid, "adminWeekPlan", 200, 24 * 60 * 60 * 1000);
    if (action === "build") return res.status(200).json({ ok: true, ...(await buildWeeklyPlan(db, week, { by: "admin" })) });
    if (action === "send") return res.status(200).json({ ok: true, ...(await sendWeeklyPlan(db, week, { by: "admin" })) });
    // Admin → Matching «Plan selected»: the planner for the people the admin
    // ticked only, over what is left of the week. Writes nothing.
    if (action === "planSelected") {
      const uids = pickedUids(body.uids);
      if (!uids) return res.status(400).json({ error: "bad-uids" });
      return res.status(200).json({ ok: true, ...(await planSelected(db, week, uids)) });
    }
    // …and «Book these»: each previewed pair through directBookTx →
    // bookPairTx (pairVerdict, one a day, no overlap, practices left). Only
    // counts come back — never which rule refused a pair.
    if (action === "bookSelected") {
      const uids = pickedUids(body.uids);
      if (!uids) return res.status(400).json({ error: "bad-uids" });
      const pairs = bookablePicks(body.pairs, uids, week, Date.now());
      if (!pairs) return res.status(400).json({ error: "bad-pairs" });
      return res.status(200).json({ ok: true, ...(await bookSelected(db, week, pairs)) });
    }
    // Admin → Attendance "Reset": forget this learner's misses up to now
    // (after a conversation, a phone that broke, …) and lift any limit.
    if (action === "resetReliability") {
      const uid = String(body.uid || "");
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return res.status(400).json({ error: "bad-uid" });
      await db.collection("reliability").doc(uid).set({
        resetAtMs: Date.now(), resetBy: decoded.uid,
      }, { merge: true });
      const rel = await refreshReliability(db, uid);
      return res.status(200).json({ ok: true, level: rel ? rel.level : null });
    }

    const ref = db.collection("weeklyPlans").doc(week);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw slotFail(404, "no-plan");
      const plan = snap.data() || {};
      if (action === "hold" || action === "resume") {
        tx.update(ref, { hold: action === "hold" });
        return;
      }
      if (plan.status !== "draft") throw slotFail(409, "plan-already-sent");
      const pairs = plan.pairs || [];
      const p = pairs.find((x) => x.id === body.pairId);
      if (!p) throw slotFail(404, "no-pair");
      if (action === "remove") p.removed = true;
      else if (action === "restore") p.removed = false;
      else if (action === "move") {
        if (!(p.alternatives || []).includes(body.slotId)) throw slotFail(400, "not-an-alternative");
        const date = body.slotId.slice(0, 10);
        const clash = pairs.some((x) => x !== p && !x.removed
          && [x.a, x.b].some((u) => u === p.a || u === p.b) && x.slotId.slice(0, 10) === date);
        if (clash) throw slotFail(409, "day-taken");
        p.alternatives = [p.slotId, ...(p.alternatives || []).filter((s) => s !== body.slotId)];
        p.slotId = body.slotId;
        p.startMs = weeklyPlanner.blockStartMs(date, Number(body.slotId.slice(11)));
      } else throw slotFail(400, "unknown-action");
      tx.update(ref, { pairs, editedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    return res.status(200).json({ ok: true });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminWeekPlan]", action, e.message);
    return res.status(status).json({ error: e.message });
  }
});

// ─── Intro call with the SpeakLab team (Phase 2) ────────────────
// Every new learner meets the team for ~15 minutes before live partner
// practice opens: the team gets to know who is joining (level, goals, how
// serious they are), the learner gets a human welcome and a plan.
//
// It is REQUIRED but NOT BLOCKING: the rest of the app (AInur, topics, daily
// content) works from day one; only random search and the slot board wait for
// users.introDoneAt, which only adminMarkIntro can set (rules-protected).
//
//   teamSlots/{id}         admin writes directly (open times). Holds NO learner
//                          identity — every signed-in user can list open times,
//                          so a booked slot only says `booked: true`.
//   introBookings/{uid}    one per learner, server-written; owner + admin read.
//   bookIntro / cancelIntro (learner), adminMarkIntro (admin).
const INTRO_MIN_LEAD_MS = 10 * 60 * 1000;   // no booking a slot starting in <10 min
const INTRO_REMINDER_MS = 15 * 60 * 1000;

exports.bookIntro = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const uid = decoded.uid;
  const slotId = String((req.body || {}).slotId || "").trim();
  if (!slotId || slotId.length > 64) return res.status(400).json({ error: "invalid-slot" });

  const db = admin.firestore();
  try {
    await enforceRateLimit(uid, "bookIntro", 20, 60 * 60 * 1000);
    const result = await db.runTransaction(async (tx) => {
      const slotRef = db.collection("teamSlots").doc(slotId);
      const bookingRef = db.collection("introBookings").doc(uid);
      const userRef = db.collection("users").doc(uid);
      const [slotSnap, bookingSnap, userSnap] = await Promise.all([tx.get(slotRef), tx.get(bookingRef), tx.get(userRef)]);
      const now = Date.now();
      if (!slotSnap.exists) throw slotFail(404, "slot-not-found");
      const slot = slotSnap.data() || {};
      const user = userSnap.exists ? (userSnap.data() || {}) : {};
      if (user.introDoneAt) throw slotFail(409, "intro-done");
      const prev = bookingSnap.exists ? (bookingSnap.data() || {}) : null;
      if (prev && prev.status === "booked" && prev.slotId === slotId) return { same: true, startMs: slot.startMs };
      if (slot.booked || slot.status === "cancelled") throw slotFail(409, "slot-taken");
      if (!(Number(slot.startMs) > now + INTRO_MIN_LEAD_MS)) throw slotFail(409, "slot-too-soon");

      // Moving to another time frees the old one for somebody else.
      let prevSlotRef = null;
      if (prev && prev.status === "booked" && prev.slotId && prev.slotId !== slotId) {
        prevSlotRef = db.collection("teamSlots").doc(prev.slotId);
        const prevSlotSnap = await tx.get(prevSlotRef);
        if (!prevSlotSnap.exists) prevSlotRef = null;
      }
      const ts = admin.firestore.FieldValue.serverTimestamp();
      if (prevSlotRef) tx.update(prevSlotRef, { booked: false, bookedAt: admin.firestore.FieldValue.delete() });
      tx.update(slotRef, { booked: true, bookedAt: ts });
      tx.set(bookingRef, {
        uid,
        name: user.name || "",
        slotId,
        startMs: Number(slot.startMs),
        durationMin: Number(slot.durationMin) || 15,
        meetUrl: slot.meetUrl || "",
        hostName: slot.hostName || "",
        status: "booked",
        bookedAt: ts,
        ...(prev ? {} : { firstBookedAt: ts }),
      }, { merge: true });
      return { same: false, startMs: Number(slot.startMs), name: user.name || "", moved: !!prevSlotRef };
    });

    if (!result.same) {
      await sendPushToUser(db, ADMIN_UID, {
        key: result.moved ? "admin_intro_moved" : "admin_intro_booked",
        vars: { name: result.name, at: result.startMs },
        type: "admin_intro", url: "/admin?tab=intros",
      }).catch(() => null);
    }
    return res.status(200).json({ ok: true, startMs: result.startMs });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[bookIntro]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

exports.cancelIntro = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const uid = decoded.uid;
  const db = admin.firestore();
  try {
    await enforceRateLimit(uid, "cancelIntro", 20, 60 * 60 * 1000);
    const result = await db.runTransaction(async (tx) => {
      const bookingRef = db.collection("introBookings").doc(uid);
      const snap = await tx.get(bookingRef);
      const b = snap.exists ? (snap.data() || {}) : null;
      if (!b || b.status !== "booked") throw slotFail(409, "no-booking");
      const slotRef = db.collection("teamSlots").doc(b.slotId);
      const slotSnap = await tx.get(slotRef);
      if (slotSnap.exists && Number(b.startMs) > Date.now()) {
        tx.update(slotRef, { booked: false, bookedAt: admin.firestore.FieldValue.delete() });
      }
      tx.update(bookingRef, { status: "cancelled", cancelledAt: admin.firestore.FieldValue.serverTimestamp() });
      return b;
    });
    await sendPushToUser(db, ADMIN_UID, {
      key: "admin_intro_cancelled",
      vars: { name: result.name || "", at: Number(result.startMs) },
      type: "admin_intro", url: "/admin?tab=intros",
    }).catch(() => null);
    return res.status(200).json({ ok: true });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[cancelIntro]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// outcome "done": unlock live practice (users.introDoneAt). Works with or
// without a booking, so the admin can also record a meeting that happened
// elsewhere. outcome "missed": the booking closes and the learner is asked to
// pick a new time; nothing is unlocked.
exports.adminMarkIntro = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  if (!isAdminToken(decoded)) return res.status(403).json({ error: "admin-only" });
  const body = req.body || {};
  const uid = String(body.uid || "").trim();
  const outcome = body.outcome;
  if (!uid || uid.length > 128) return res.status(400).json({ error: "invalid-user" });
  if (!["done", "missed"].includes(outcome)) return res.status(400).json({ error: "invalid-outcome" });
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";

  const db = admin.firestore();
  try {
    await db.runTransaction(async (tx) => {
      const userRef = db.collection("users").doc(uid);
      const bookingRef = db.collection("introBookings").doc(uid);
      const [userSnap, bookingSnap] = await Promise.all([tx.get(userRef), tx.get(bookingRef)]);
      if (!userSnap.exists) throw slotFail(404, "user-not-found");
      if (outcome === "missed" && !bookingSnap.exists) throw slotFail(409, "no-booking");
      const ts = admin.firestore.FieldValue.serverTimestamp();
      if (outcome === "done") tx.set(userRef, { introDoneAt: ts }, { merge: true });
      tx.set(bookingRef, {
        uid,
        name: (userSnap.data() || {}).name || "",
        status: outcome,
        markedAt: ts,
        ...(note ? { adminNote: note } : {}),
      }, { merge: true });
    });
    await sendPushToUser(db, uid, {
      key: outcome === "done" ? "intro_done" : "intro_missed",
      vars: {},
      type: "intro", url: outcome === "done" ? "/live" : "/intro",
    }).catch(() => null);
    return res.status(200).json({ ok: true });
  } catch (e) {
    const status = e.httpStatus || 500;
    if (status === 500) console.error("[adminMarkIntro]", e.message);
    return res.status(status).json({ error: e.message });
  }
});

// Called from practiceSlotTick every minute: a reminder ~15 min before each
// booked intro, to the learner and to the team. claimSlotRun makes it once.
async function sendIntroReminders(db, now) {
  const snap = await db.collection("introBookings")
    .where("status", "==", "booked")
    .where("startMs", ">", now)
    .where("startMs", "<=", now + INTRO_REMINDER_MS)
    .limit(20)
    .get();
  for (const d of snap.docs) {
    const b = d.data() || {};
    if (!(await claimSlotRun(db, `intro_${d.id}_${b.startMs}`))) continue;
    await Promise.all([
      sendPushToUser(db, d.id, { key: "intro_reminder", vars: { at: Number(b.startMs) }, type: "intro", url: "/intro" }),
      sendPushToUser(db, ADMIN_UID, { key: "admin_intro_reminder", vars: { name: b.name || "", at: Number(b.startMs) }, type: "admin_intro", url: "/admin?tab=intros" }),
    ]).catch(() => null);
  }
}

// Individual lessons: "prepare" ~3 hours before (the topic sheet and the
// Julian episode wait on /class/:id) and "soon" 15 minutes before. Which one
// is due is decided by tutorLessons.reminderDue; the lesson doc remembers the
// start time each was sent for, claimed in a transaction so an overlapping
// tick never sends twice and a moved lesson is reminded again. Learners whose
// lessons are paused get nothing.
const LESSON_TOPICS = require("./dailyQuestions.json").map((q) =>
  String(q.topic || "").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/gu, "").trim());
const LESSON_PLATFORMS = { preply: "Preply", meet: "Google Meet" };

async function sendLessonReminders(db, now) {
  const snap = await db.collection("tutorLessons")
    .where("status", "==", "planned")
    .where("at", ">", admin.firestore.Timestamp.fromMillis(now))
    .where("at", "<=", admin.firestore.Timestamp.fromMillis(now + tutorLessons.PREPARE_MS))
    .limit(50)
    .get();
  for (const d of snap.docs) {
    const kind = tutorLessons.reminderDue(d.data(), now);
    if (!kind) continue;
    const claimed = await db.runTransaction(async (tx) => {
      const cur = await tx.get(d.ref);
      const lesson = cur.exists ? cur.data() : null;
      if (tutorLessons.reminderDue(lesson, Date.now()) !== kind) return null;
      tx.set(d.ref, { reminded: { [kind]: tutorLessons.atMs(lesson) } }, { merge: true });
      return lesson;
    });
    if (!claimed) continue;
    const enrol = await db.collection("tutorStudents").doc(claimed.uid).get();
    if (!enrol.exists || enrol.get("active") === false) continue;
    await sendPushToUser(db, claimed.uid, {
      key: kind === "soon" ? "lesson_soon" : "lesson_prepare",
      vars: {
        at: tutorLessons.atMs(claimed),
        topic: LESSON_TOPICS[claimed.topicIndex] || "",
        platform: LESSON_PLATFORMS[claimed.platform] || "",
      },
      type: "lesson",
      url: `/class/${d.id}`,
    }).catch((e) => console.warn("[LessonReminder] push failed:", d.id, e.message));
  }
}

// The admin's list of who practises in a week (weekRoster.js). null = none.
// No list saved for this week → the most recent of the last four weeks
// carries over (Polad 2026-10-06: "if the admin is not active, no call gets
// set up at all"). Picking WHO practises stays the admin's — there are many
// dead and fake accounts — but a missed Sunday no longer stops everyone. The
// planner's 21-day activity filter still leaves out whoever has gone quiet.
const ROSTER_CARRY_WEEKS = 4;
async function rosterOf(db, monday, tx = null) {
  // Autopilot: this week's doc only (verdicts + override), never carried.
  if ((await plannerConfig(db)).rosterMode === "auto") {
    const ref = db.collection("weekRoster").doc(monday);
    const snap = await (tx ? tx.get(ref) : ref.get()).catch(() => null);
    return { ...((snap && snap.exists && snap.data()) || {}), auto: true };
  }
  for (let back = 0; back <= ROSTER_CARRY_WEEKS; back += 1) {
    const key = back ? shiftDate(monday, -7 * back) : monday;
    const ref = db.collection("weekRoster").doc(key);
    const snap = await (tx ? tx.get(ref) : ref.get()).catch(() => null);
    if (snap && snap.exists) return back ? { ...snap.data(), carriedFrom: key } : snap.data();
  }
  return null;
}

// The Sunday draft writes a carried list down, so the admin sees (and can
// edit) the list that was actually used.
async function persistCarriedRoster(db, monday) {
  const roster = await rosterOf(db, monday);
  if (roster && roster.auto) return roster;
  if (!roster || !roster.carriedFrom) return roster;
  await db.collection("weekRoster").doc(monday).set({
    uids: roster.uids || [], carriedFrom: roster.carriedFrom,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(), updatedBy: "carry-over",
  }).catch((e) => console.warn("[plan] roster carry failed:", e.message));
  return roster;
}

// One reminder for an unanswered proposal (offerReminders.js), claimed on the
// offer in a transaction so it is never sent twice.
async function sendOfferReminders(db, nowMs) {
  const snap = await db.collection("matchOffers")
    .where("status", "==", "pending")
    .where("respondBy", ">", nowMs)
    .limit(100).get();
  let sent = 0;
  for (const d of snap.docs) {
    if (!offerReminders.offerReminderTargets(d.data() || {}, nowMs).length) continue;
    const targets = await db.runTransaction(async (tx) => {
      const s = await tx.get(d.ref);
      const o = s.exists ? (s.data() || {}) : null;
      const who = o ? offerReminders.offerReminderTargets(o, nowMs) : [];
      if (!who.length) return null;
      tx.update(d.ref, Object.fromEntries(who.map((u) => [`reminded.${u}`, nowMs])));
      return { who, o };
    }).catch(() => null);
    if (!targets) continue;
    const { who, o } = targets;
    for (const u of who) {
      const peerName = u === o.userA ? o.nameB : o.nameA;
      await sendPushToUser(db, u, {
        key: "match_offer_reminder", vars: { at: o.startMs, peerName: peerName || "" }, type: "match_offer", url: "/plan",
      }).catch(() => null);
      sent += 1;
    }
  }
  return sent;
}

// Bir dəfə iddia edilən marker — eyni push hər dəqiqə təkrarlanmasın deyə.
// (Köhnə matchSessionQueue-dakı sessionRuns pattern-i.)
// ─── Booked-call reminder ladder (callReminders.js) ───────────────
// 24 h / 1 h / 10 min before every confirmed booking, to both people, naming
// the call's time (in each reader's zone) and the partner's first name. The
// step is claimed on the booking (`reminded.<step>`) in a transaction before
// anything is sent, so overlapping ticks never send twice; syncUpcomingCall
// ignores writes that only touch `reminded`.
//
// Reads: the next hour every minute, the next 24 h every 15 min. A range on
// startMs alone (single-field index) and the status filtered here — bookings
// in a window are few, and no composite index is needed.
async function sendCallReminders(db, now) {
  const far = new Date(now).getUTCMinutes() % 15 === 0;
  const horizon = now + (far ? callReminders.FAR_WINDOW_MS : callReminders.NEAR_WINDOW_MS);
  const snap = await db.collection("bookings")
    .where("startMs", ">", now).where("startMs", "<=", horizon).get();
  for (const d of snap.docs) {
    if (!callReminders.dueReminderStep(d.data(), now)) continue;
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(d.ref);
      const b = fresh.exists ? (fresh.data() || {}) : null;
      const step = b && callReminders.dueReminderStep(b, Date.now());
      if (!step) return null;
      tx.update(d.ref, { [`reminded.${step}`]: admin.firestore.Timestamp.now() });
      return { step, b };
    }).catch((e) => { console.warn("[CallReminder] claim failed:", d.id, e.message); return null; });
    if (!claimed) continue;
    const { step, b } = claimed;
    const [a, c] = b.participants || [];
    const names = b.names || {};
    for (const [uid, peer] of [[a, c], [c, a]]) {
      if (!uid) continue;
      const res = await sendPushToUser(db, uid, {
        key: `call_reminder_${step}`,
        vars: { at: Number(b.startMs), peerName: callReminders.firstName(names[peer]) },
        type: "call_reminder", url: "/",
        tag: callReminders.reminderTag(d.id),
        ttl: callReminders.reminderTtlSeconds(b.startMs, Date.now()),
      }).catch((e) => { console.warn("[CallReminder] push failed:", d.id, uid, e.message); return null; });
      // Web push is the unreliable channel (iOS tabs have none; browsers drop
      // tokens). Anyone without the Android app also gets the 1 h step by
      // e-mail, through the Gmail account the ops alerts already use.
      const platforms = (res && res.platforms) || [];
      if (step === "1h" && !platforms.includes("android")) {
        await sendCallReminderEmail(db, uid, b, names[peer], res && res.userData)
          .catch((e) => console.warn("[CallReminder] e-mail failed:", d.id, uid, e.message));
      }
    }
    console.log("[CallReminder] sent", { bookingId: d.id, step });
  }
}

// The e-mail address lives only in Firebase Auth (never on users/). Copy comes
// from pushText, so it reads exactly like the push in the user's language.
async function sendCallReminderEmail(db, uid, booking, peerFullName, userData) {
  const gmailUser = GMAIL_USER.value();
  const gmailPass = GMAIL_APP_PASSWORD.value();
  if (!gmailUser || !gmailPass) return;
  const authUser = await admin.auth().getUser(uid).catch(() => null);
  const to = authUser && authUser.email;
  if (!to) return;
  const data = userData || (await db.collection("users").doc(uid).get()).data() || {};
  const lang = pushLang(data);
  const time = slotTimeLabel(Number(booking.startMs), lang, data.timeZone);
  const { title, body } = pushText(lang, "call_reminder_1h",
    { time, peerName: callReminders.firstName(peerFullName) });
  const appUrl = "https://speaklab-app.vercel.app/";
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  const transporter = nodemailer.createTransport({ service: "gmail", auth: { user: gmailUser, pass: gmailPass } });
  await transporter.sendMail({
    from: `"SpeakLab" <${gmailUser}>`,
    to,
    subject: title,
    text: `${body}\n\n${appUrl}`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1f1640">`
      + `<p style="font-size:18px;font-weight:600;margin:0 0 8px">${esc(title)}</p>`
      + `<p style="margin:0 0 20px">${esc(body)}</p>`
      + `<a href="${appUrl}" style="display:inline-block;background:#6C3EF4;color:#fff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:600">Open SpeakLab</a>`
      + `</div>`,
  });
}

async function claimSlotRun(db, id) {
  const ref = db.collection("slotRuns").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) return false;
    tx.set(ref, { at: admin.firestore.FieldValue.serverTimestamp() });
    return true;
  });
}

exports.practiceSlotTick = onSchedule(
  // 300 s, not the default 60: the hourly refill and the Sunday draft run
  // inside this tick and are claimed before they start, so one killed by the
  // limit is simply lost for that hour (load test 2026-10-08 — a crowd of
  // ~1000 learners brings the refill near a minute). Everything else here is
  // claimed in slotRuns or idempotent (the call-doc prep), so a long tick
  // overlapping the next one does nothing twice.
  // GMAIL_*: the 1 h call-reminder e-mail for people without the Android app.
  { schedule: "every 1 minutes", timeZone: "Asia/Baku", timeoutSeconds: 300, secrets: [GEMINI_API_KEY, GMAIL_USER, GMAIL_APP_PASSWORD] },
  async () => {
    const db = admin.firestore();
    const now = Date.now();
    const today = bakuDateStr(now);
    const dates = [];
    for (let i = 0; i < SLOT_HORIZON_DAYS; i++) dates.push(bakuDateStr(now + i * DAY_MS));

    // Intro-call reminders ride on this minute tick instead of a schedule of
    // their own (one small query per minute).
    await sendIntroReminders(db, now).catch((e) => console.warn("[SlotTick] intro reminders failed:", e.message));
    await sendLessonReminders(db, now).catch((e) => console.warn("[SlotTick] lesson reminders failed:", e.message));
    // 24 h / 1 h / 10 min before every booked call (replaced the single
    // per-slot 10-min push, which named neither the partner nor the call).
    await sendCallReminders(db, now).catch((e) => console.warn("[SlotTick] call reminders failed:", e.message));

    // Weekly plan: Sunday draft/send, offer deadlines, refill (see runPlannerTick).
    await runPlannerTick(db, now).catch((e) => console.warn("[SlotTick] planner failed:", e.message));

    // One-time: copy the last 35 days of held calls (users/*/practiceSessions)
    // into the attendance ledger, so learners who practised before it existed
    // do not show up as inactive. Idempotent ids — a rerun rewrites the same docs.
    if (await claimSlotRun(db, "attendance_backfill_v1")) {
      try {
        const since = admin.firestore.Timestamp.fromMillis(now - 35 * DAY_MS);
        const usersSnap = await db.collection("users").select().get();
        let n = 0;
        for (const u of usersSnap.docs) {
          const ps = await u.ref.collection("practiceSessions").where("startedAt", ">=", since).get();
          for (const d of ps.docs) {
            const x = d.data() || {};
            if (x.source !== "call" || !(Number(x.durationSeconds) >= ATTENDED_MIN_SECONDS)) continue;
            const start = x.startedAt.toMillis();
            await recordAttendance(db, `${x.callId}_${start}_${u.id}`, u.id, "attended", start,
              { source: "backfill", callId: x.callId || null, durationSeconds: x.durationSeconds },
              { onlyIfMissing: true });
            n += 1;
          }
        }
        console.log("[SlotTick] attendance backfill wrote", n);
      } catch (e) {
        console.warn("[SlotTick] attendance backfill failed:", e.message);
      }
    }

    // One-time: every pair already booked in a block that has not ended gets
    // its bookings/ record. Only missing ones are created, so a pair booked
    // by the new code in the meantime is left as it is; the trigger then
    // derives upcomingCall from them.
    if (await claimSlotRun(db, "bookings_backfill_v1")) {
      try {
        const upcoming = await db.collection("practiceSlots")
          .where("date", ">=", bakuDateStr(now - DAY_MS)).get();
        let n = 0;
        for (const s of upcoming.docs) {
          const slot = parseSlotId(s.id);
          if (!slot || slot.endMs <= now) continue;
          const mem = await s.ref.collection("members").where("status", "==", "matched").get();
          const byId = new Map(mem.docs.map((d) => [d.id, d.data() || {}]));
          for (const [uid, m] of byId) {
            const peer = m.pairedWith ? byId.get(m.pairedWith) : null;
            if (!peer || uid > m.pairedWith) continue; // each pair once
            const ref = db.collection("bookings").doc(bookingsLib.bookingIdFor(slot.slotId, uid, m.pairedWith));
            const source = m.setByTeacher ? "teacher_match" : (m.setByAdmin ? "admin_offer" : "slot_match");
            const marker = m.setByTeacher ? { setByTeacher: m.setByTeacher }
              : (m.setByAdmin ? { setByAdmin: true, ...(m.offerId ? { offerId: m.offerId } : {}) } : {});
            const created = await ref.create(bookingsLib.bookingDoc({
              slot, uidA: uid, uidB: m.pairedWith, nameA: m.name, nameB: peer.name,
              levelA: m.level, levelB: peer.level, source, marker, nowMs: now,
            })).then(() => true).catch((e) => { if (e.code !== 6) throw e; return false; });
            if (created) n += 1;
          }
        }
        console.log("[SlotTick] bookings backfill wrote", n);
      } catch (e) {
        console.warn("[SlotTick] bookings backfill failed:", e.message);
      }
    }

    // ① Gündə bir dəfə: təkrarlanan qrafikləri materiallaşdır + köhnəni təmizlə.
    if (await claimSlotRun(db, `${today}_daily`)) {
      try {
        const usersSnap = await db.collection("users").get();
        for (const uDoc of usersSnap.docs) {
          const u = uDoc.data() || {};
          // Janitor: an upcomingCall whose block has ended is recomputed from
          // the bookings — the next one takes its place, or the field goes.
          // Block close already does this for today and tomorrow; this catches
          // anything older.
          const uc = u.upcomingCall;
          if (uc && uc.slotId) {
            const ucSlot = parseSlotId(uc.slotId);
            if (!ucSlot || ucSlot.startMs + SLOT_BLOCK_MS < now) {
              await bookingsLib.refreshUpcomingCall(db, uDoc.id, now)
                .catch((e) => console.warn("[SlotTick] janitor refresh failed:", uDoc.id, e.message));
            }
          }
          const rec = Array.isArray(u.recurringSlots) ? u.recurringSlots : [];
          if (rec.length === 0) continue;
          for (const dateStr of dates) {
            const wd = bakuWeekday(dateStr);
            for (const r of rec) {
              if (r.day !== "daily" && Number(r.day) !== wd) continue;
              const slot = parseSlotId(slotIdOf(dateStr, r.hour));
              if (!slot || slot.endMs <= now) continue;
              try {
                await db.runTransaction((tx) => joinSlotTx(db, tx, slot, uDoc.id, u));
              } catch (e) {
                console.warn("[SlotTick] recurring join failed:", uDoc.id, slot.slotId, e.message);
              }
            }
          }
        }
      } catch (e) {
        console.warn("[SlotTick] materialize failed:", e.message);
      }

      // Keçmiş slotları sil (sənəd + üzvlər). Yalnız TAM tarixlə sorğu —
      // kolleksiya yolu ilə toplu silmə heç vaxt.
      try {
        const oldDate = bakuDateStr(now - 2 * DAY_MS);
        const oldSnap = await db.collection("practiceSlots").where("date", "<", oldDate).limit(200).get();
        for (const d of oldSnap.docs) {
          const mem = await d.ref.collection("members").limit(SLOT_MAX_MEMBERS).get();
          await Promise.all(mem.docs.map((m) => m.ref.delete()));
          await d.ref.delete();
        }
      } catch (e) {
        console.warn("[SlotTick] cleanup failed:", e.message);
      }
    }

    // ② Xatırlatma / başlanğıc / no-show — bu gün və sabahın blokları bəsdir.
    // Yesterday too: the 22:00 block ends at 00:00, when "today" is already
    // the next date — without it that block never closed (booking stuck
    // "confirmed", no attendance, a package practice held forever). Found by
    // the real-life simulation 2026-10-06; one such booking was in prod.
    const window = [...new Set([bakuDateStr(now - DAY_MS), dates[0], dates[1]].filter(Boolean))];
    const slotsSnap = await db.collection("practiceSlots").where("date", "in", window).get();

    for (const doc of slotsSnap.docs) {
      const slot = parseSlotId(doc.id);
      if (!slot) continue;
      const untilStart = slot.startMs - now;

      const matchedMembers = async () => {
        const snap = await doc.ref.collection("members")
          .where("status", "==", "matched").limit(SLOT_MAX_MEMBERS).get();
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      };

      try {
        // The 10-min reminder that lived here is now the last step of the
        // per-booking ladder (sendCallReminders) — every matched pair has a
        // booking, and that push names the partner.

        // The pair's call doc is written now, not at booking time (see
        // bookings.js planCallDocTx). Every minute in the window, but it is a
        // no-op once the doc carries this booking's id, and a live call is
        // never touched. If this ever misses, the app's Join still creates it.
        if (untilStart <= bookingsLib.CALL_PREP_TICK_MS && untilStart > -10 * 60000) {
          const seen = new Set();
          for (const m of await matchedMembers()) {
            if (!m.pairedWith) continue;
            const bookingId = bookingsLib.bookingIdFor(slot.slotId, m.id, m.pairedWith);
            if (seen.has(bookingId)) continue;
            seen.add(bookingId);
            await db.runTransaction(async (tx) => {
              const callSnap = await tx.get(db.collection("calls").doc(callIdForPair(m.id, m.pairedWith)));
              if (callSnap.exists && callSnap.get("bookingId") === bookingId) return;
              const booking = await tx.get(db.collection("bookings").doc(bookingId));
              const bd = booking.exists ? (booking.data() || {}) : {};
              bookingsLib.planCallDocTx(tx, db, {
                callSnap, slot, callerUid: m.id, receiverUid: m.pairedWith,
                source: bd.source || "slot_match", marker: bd.marker || {}, bookingId, nowMs: Date.now(), parseSlotId,
              });
            }).catch((e) => console.warn("[SlotTick] call prep failed:", bookingId, e.message));
          }
        }

        // Randevu anı.
        if (untilStart <= 0 && untilStart > -60000) {
          if (await claimSlotRun(db, `${doc.id}_start`)) {
            for (const m of await matchedMembers()) {
              await sendPushToUser(db, m.id, {
                key: "slot_start",
                type: "slot_start", url: "/",
              }).catch(() => null);
            }
          }
        }

        // No-show: biri gəlib, digəri gəlməyibsə nəzakətli xatırlatma qoyulur.
        // Cəza YOXDUR — icma yeni formalaşır, ban insanları qaçırar.
        const sinceStart = now - slot.startMs;
        if (sinceStart >= SLOT_NOSHOW_GRACE_MS && sinceStart < SLOT_NOSHOW_GRACE_MS + 60000) {
          if (await claimSlotRun(db, `${doc.id}_noshow`)) {
            const members = await matchedMembers();
            const byId = new Map(members.map((m) => [m.id, m]));
            for (const m of members) {
              const peer = m.pairedWith ? byId.get(m.pairedWith) : null;
              if (!peer) continue;
              if (peer.arrivedAt && !m.arrivedAt) {
                await db.collection("users").doc(m.id).set({
                  missedSlots: admin.firestore.FieldValue.increment(1),
                  slotNoticePending: true,
                }, { merge: true });
                // The one who came is told the truth right away. "We're
                // looking for another time" only when the refill is on —
                // otherwise it would be a promise nobody keeps.
                const { refill } = await plannerConfig(db);
                await sendPushToUser(db, peer.id, {
                  key: "partner_late", vars: { refill: !!refill }, type: "slot_reminder", url: "/",
                }).catch(() => null);
              }
            }
          }
        }

        // Blok bitdi: randevu qapanır. upcomingCall əvvəllər YALNIZ əl ilə ləğvdə
        // silinirdi → heç kim qoşulmayan zəng həm home kartında, həm admin
        // panelində ilişib qalırdı. İndi blok bitəndə upcomingCall (yalnız BU
        // slota aid olanı) təmizlənir, ölü "accepted" zəng sənədi "expired"
        // edilir və heç kim qoşulmayan cütə nəzakətli xəbərdarlıq gedir.
        if (sinceStart >= SLOT_BLOCK_MS && sinceStart < SLOT_BLOCK_MS + 60000) {
          if (await claimSlotRun(db, `${doc.id}_close`)) {
            const members = await matchedMembers();
            const byId = new Map(members.map((m) => [m.id, m]));

            // Attendance, decided at the END of the block so a late arrival
            // still counts. A call that actually happened (>= 2 min) is
            // recorded as "attended" by recordCallPractice, so nobody in a
            // held call is marked absent here.
            const held = new Set();
            for (const m of members) {
              if (!m.callId || held.has(m.callId)) continue;
              const c = await db.collection("calls").doc(m.callId).get().catch(() => null);
              const cd = c && c.exists ? (c.data() || {}) : {};
              const startedMs = callStartMs(cd);
              if (cd.status === "ended" && trustedCallSeconds(cd) >= ATTENDED_MIN_SECONDS
                && startedMs >= slot.startMs - 30 * 60000) held.add(m.callId);
            }
            // When each side first came, and how late (arrivals.js): the
            // server's first voice token for this booking, else the app's
            // arrivedAt. Someone with a server token but no arrivedAt (the
            // app's write failed) has come too.
            const serverArrivals = new Map();
            for (const m of members) {
              if (!m.pairedWith) continue;
              const bookingId = bookingsLib.bookingIdFor(doc.id, m.id, m.pairedWith);
              if (serverArrivals.has(bookingId)) continue;
              const a = await db.collection("bookingArrivals").doc(bookingId).get().catch(() => null);
              serverArrivals.set(bookingId, a && a.exists ? (a.data() || {}) : {});
            }
            const arrival = {};
            for (const m of members) {
              const fromServer = m.pairedWith
                ? serverArrivals.get(bookingsLib.bookingIdFor(doc.id, m.id, m.pairedWith))?.[m.id] : null;
              arrival[m.id] = arrivalsLib.arrivalFor({
                serverAt: fromServer, clientAt: m.arrivedAt, startMs: slot.startMs, endMs: slot.endMs,
              });
            }
            const came = (m) => !!(m && (m.arrivedAt || arrival[m.id]));
            const outcomes = {};
            for (const m of members) {
              if (m.callId && held.has(m.callId)) { outcomes[m.id] = "attended"; continue; }
              const peer = m.pairedWith ? byId.get(m.pairedWith) : null;
              const outcome = !came(m) ? "no_show" : (peer && !came(peer) ? "partner_no_show" : null);
              outcomes[m.id] = outcome || "arrived";
              if (outcome) {
                const a = arrival[m.id];
                await recordAttendance(db, `${doc.id}_${m.id}`, m.id, outcome, slot.startMs,
                  { slotId: doc.id, peerUid: m.pairedWith || null, callId: m.callId || null, ...(m.team ? { team: true } : {}),
                    ...(a ? { arrivedAtMs: a.atMs, lateMin: a.lateMin, arrivalSource: a.source } : {}) });
              }
            }
            // The booking closes with how each side did. Writing it also
            // moves both people's upcomingCall on to their next booking
            // (syncUpcomingCall) — that replaced the direct delete here.
            const closed = new Set();
            for (const m of members) {
              if (!m.pairedWith) continue;
              const bookingId = bookingsLib.bookingIdFor(doc.id, m.id, m.pairedWith);
              if (closed.has(bookingId)) continue;
              closed.add(bookingId);
              await db.runTransaction(async (tx) => {
                bookingsLib.closeBookingTx(tx, db, {
                  slot, uidA: m.id, uidB: m.pairedWith, status: "done",
                  extra: {
                    outcome: { [m.id]: outcomes[m.id] || null, [m.pairedWith]: outcomes[m.pairedWith] || null },
                    arrival: arrivalsLib.bookingArrivalMap(
                      [m.id, m.pairedWith], arrival, outcomes),
                  },
                });
              }).catch((e) => console.warn("[SlotTick] booking close failed:", bookingId, e.message));
            }
            // Everyone whose confirmed practice just closed.
            for (const m of members) await refreshReliability(db, m.id);
            // Waited in the block and nobody was matched with them: the
            // platform could not deliver a partner. Never counted against them.
            const waitingSnap = await doc.ref.collection("members")
              .where("status", "==", "waiting").limit(SLOT_MAX_MEMBERS).get().catch(() => null);
            for (const w of (waitingSnap ? waitingSnap.docs : [])) {
              await recordAttendance(db, `${doc.id}_${w.id}`, w.id, "unmatched", slot.startMs, { slotId: doc.id });
            }
            for (const m of members) {
              const peer = m.pairedWith ? byId.get(m.pairedWith) : null;
              const nobodyCame = !came(m) && !came(peer);
              if (nobodyCame) {
                await sendPushToUser(db, m.id, {
                  key: "slot_missed",
                  vars: { at: slot.startMs },
                  type: "slot_missed", url: "/",
                }).catch(() => null);
              }
              // Only this appointment's own doc, and never a call in progress:
              // the per-pair doc may by now hold a direct call the two started.
              if (m.callId) {
                const cref = db.collection("calls").doc(m.callId);
                const c = await cref.get().catch(() => null);
                const cd = c && c.exists ? (c.data() || {}) : null;
                if (cd && cd.status === "accepted" && cd.slotId === doc.id && !bookingsLib.callIsLive(cd, Date.now())) {
                  await cref.set({ status: "expired" }, { merge: true }).catch(() => null);
                }
              }
            }
          }
        }
      } catch (e) {
        console.warn("[SlotTick] slot pass failed:", doc.id, e.message);
      }
    }
  },
);

// ─── AI Quiz Generation (DeepSeek proxy) ──────────────────────────
// invoker: "public" is required, not optional. Cloud Run rejects the browser's
// CORS preflight (an OPTIONS with no Authorization header) before our handler
// runs, so the response carries no Access-Control-Allow-Origin and the browser
// reports a CORS failure. Callers are still authenticated by verifyAuth below.
exports.generateQuiz = onRequest({ secrets: [GROQ_API_KEY], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    await enforceRateLimit(decoded.uid, "generateQuiz", 20, 60 * 60 * 1000);
  } catch (e) {
    return res.status(429).json({ error: "Çox sürətli — bir azdan yenidən cəhd et." });
  }

  const { translatedItems } = req.body;
  const itemsValid = Array.isArray(translatedItems)
    && translatedItems.length > 0
    && translatedItems.length <= 50
    && translatedItems.every((w) =>
      w
      && typeof w.original === "string" && w.original.length > 0 && w.original.length <= 200
      && typeof w.translated === "string" && w.translated.length > 0 && w.translated.length <= 200);
  if (!itemsValid) {
    return res.status(400).json({ error: "translatedItems must be a non-empty array of {original, translated}" });
  }

  const sampleSize = Math.min(translatedItems.length, 5);
  const shuffled = [...translatedItems].sort(() => 0.5 - Math.random());
  const selectedItems = shuffled.slice(0, sampleSize);

  // Interpolating the words straight into the prompt with quotes around them is
  // what broke the model's JSON: an apostrophe in a word closed the string it
  // was copying. JSON-encoding the list keeps every quote already escaped.
  const wordsList = JSON.stringify(
    selectedItems.map((w) => ({ english: w.original, azerbaijani: w.translated })),
  );

  const prompt = `
      You are a friendly English practice partner helping an Azerbaijani friend.
      They have just learned these English words/phrases during a conversation:
      ${wordsList}

      Generate a quick multiple-choice quiz (1 question per word) to test their memory.
      The questions must be in Azerbaijani. The options can be either in English or Azerbaijani depending on what is being asked.

      Output rules — these are strict:
      - Return ONLY a single valid JSON object. No prose, no markdown fences.
      - Use double quotes for every key and string. Escape any double quote inside a string as \\".
      - "options" must hold exactly 3 distinct strings, and "correctIdx" must be 0, 1 or 2.

      Format:
      {
        "quiz": [
          {
            "qText": "Question text in Azerbaijani",
            "options": ["Option 1", "Option 2", "Option 3"],
            "correctIdx": 0
          }
        ]
      }
    `;

  const askGroq = async (temperature) => {
    const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY.value()}`
      },
      body: JSON.stringify({
        model: GROQ_CHAT_MODEL,
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
        temperature,
        reasoning_effort: "low",
      })
    });

    if (!groqRes.ok) {
      const err = await groqRes.text().catch(() => "");
      console.error("[generateQuiz] Groq error:", groqRes.status, err);
      // Groq rejects its own malformed JSON with a 400 and hands the broken text
      // back. It is usually one bad escape away from valid, so try to repair it.
      const salvaged = salvageFailedGeneration(err);
      if (salvaged) return salvaged;
      throw new Error(`Groq error: ${groqRes.status}`);
    }

    const data = await groqRes.json();
    const responseText = data.choices?.[0]?.message?.content;
    if (!responseText) throw new Error("No response from Groq");
    return parseJsonLoose(responseText);
  };

  // A quiz over the user's own words does not actually need a model, so a model
  // failure must not become a 500 the user reads as "the AI is broken".
  let quiz = [];
  try {
    quiz = sanitizeQuiz(await askGroq(0.6));
  } catch (error) {
    console.error("[generateQuiz] First attempt failed:", error.message);
  }
  if (quiz.length === 0) {
    try {
      // Greedy decoding: the same prompt, but far less likely to wander out of
      // the JSON grammar a second time.
      quiz = sanitizeQuiz(await askGroq(0));
    } catch (error) {
      console.error("[generateQuiz] Retry failed:", error.message);
    }
  }
  if (quiz.length === 0) {
    console.warn("[generateQuiz] Falling back to a locally built quiz");
    quiz = buildFallbackQuiz(selectedItems, translatedItems);
  }

  if (quiz.length === 0) {
    return res.status(422).json({ error: "Bu sözlərdən sınaq hazırlamaq alınmadı." });
  }
  res.status(200).json({ quiz });
});

// Pulls the model's rejected output out of a Groq json_validate_failed body and
// tries to parse it with the loose parser.
function salvageFailedGeneration(errorBody) {
  try {
    const failed = JSON.parse(errorBody)?.error?.failed_generation;
    if (typeof failed !== "string") return null;
    return parseJsonLoose(failed);
  } catch {
    return null;
  }
}

// Accepts either a bare array or a wrapper object, then keeps only the questions
// that are actually renderable: the client indexes options by correctIdx and
// prints qText, so a malformed entry is a crash, not a cosmetic issue.
function sanitizeQuiz(parsed) {
  let questions = parsed;
  if (!Array.isArray(questions)) {
    if (!questions || typeof questions !== "object") return [];
    questions = Object.values(questions).find(Array.isArray) || [];
  }
  return questions
    .filter((q) =>
      q
      && typeof q.qText === "string" && q.qText.trim().length > 0
      && Array.isArray(q.options)
      && q.options.length >= 2 && q.options.length <= 4
      && q.options.every((o) => typeof o === "string" && o.trim().length > 0)
      && Number.isInteger(q.correctIdx)
      && q.correctIdx >= 0 && q.correctIdx < q.options.length)
    .map((q) => ({
      qText: q.qText.trim(),
      options: q.options.map((o) => o.trim()),
      correctIdx: q.correctIdx,
    }))
    .slice(0, 5);
}

// The words and their translations are all the quiz needs: ask for the meaning
// of each word, and draw the wrong options from the other words of the call.
function buildFallbackQuiz(selectedItems, allItems) {
  return selectedItems.map((item) => {
    const distractors = allItems
      .filter((w) => w.translated !== item.translated)
      .map((w) => w.translated)
      .sort(() => 0.5 - Math.random())
      .slice(0, 2);
    // With fewer than three distinct words there is nothing plausible to offer
    // as a wrong answer, so a two-option question is the honest maximum.
    const options = [item.translated, ...distractors].sort(() => 0.5 - Math.random());
    if (options.length < 2) return null;
    return {
      qText: `"${item.original}" sözünün mənası nədir?`,
      options,
      correctIdx: options.indexOf(item.translated),
    };
  }).filter(Boolean);
}

// ─── AI Partner (Voice Chat with AInur) ───────────────────────────
exports.chatWithAI = onRequest({ secrets: [GROQ_API_KEY, DEEPGRAM_API_KEY], memory: "1GiB" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    await enforceRateLimit(decoded.uid, "chatWithAI", 40, 60 * 60 * 1000);
  } catch (e) {
    return res.status(429).json({ error: "Çox sürətli — bir azdan yenidən cəhd et." });
  }

  const { base64Audio, history = [], userLevel = 'B1', topic = 'General', mimeType = 'audio/webm' } = req.body;
  if (!base64Audio) {
    return res.status(400).json({ error: "base64Audio required" });
  }
  // ~6 MB of audio. Unbounded, a single request could exhaust the 1 GiB
  // instance and be billed for the transcription of anything sent.
  if (typeof base64Audio !== "string" || base64Audio.length > 8000000) {
    return res.status(413).json({ error: "Audio too large" });
  }
  if (!Array.isArray(history) || history.length > 20) {
    return res.status(400).json({ error: "history must be an array of at most 20 turns" });
  }
  // History went to the LLM verbatim: any role (a second "system" prompt
  // included) and any length, so 20 huge turns were billed as tokens. Only
  // user/assistant turns of bounded size get through — like aiActivityTurn.
  const safeHistory = history
    .filter((h) => h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string")
    .map((h) => ({ role: h.role, content: h.content.slice(0, 1200) }));
  const safeLevel = String(userLevel).slice(0, 20);
  const safeTopic = String(topic).slice(0, 120);

  try {
    const audioBuffer = Buffer.from(base64Audio, "base64");
    if (audioBuffer.length < 100) {
      return res.status(400).json({ error: "Audio file is too small." });
    }
    const blob = new Blob([audioBuffer], { type: mimeType });
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";

    // 1. Transcription via Groq Whisper
    const groqForm = new FormData();
    groqForm.append("file", blob, `audio.${ext}`);
    groqForm.append("model", "whisper-large-v3-turbo");
    groqForm.append("response_format", "json");

    const groqRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${GROQ_API_KEY.value()}` },
      body: groqForm
    });

    if (!groqRes.ok) {
      const err = await groqRes.text();
      return res.status(500).json({ error: "Groq Whisper error: " + err });
    }

    const groqData = await groqRes.json();
    const transcript = groqData.text;

    if (!transcript || transcript.trim() === "") {
      return res.status(400).json({ error: "Could not hear any speech in the audio." });
    }

    // 2. Generate AI Reply via Groq LLM (Llama 3 8B or 70B)
    const systemPrompt = `You are AInur, a friendly English tutor. 
The user's English level is ${safeLevel}. Speak clearly, simply, and naturally at this level.
Today's topic is: ${safeTopic}.
You are having a casual voice conversation. Keep your responses VERY CONCISE (1-3 short sentences). 
Do NOT use markdown, emojis, or special characters. Speak like a real human on a phone call. 
Ask a follow-up question to keep the conversation going.`;

    const messages = [
      { role: "system", content: systemPrompt },
      ...safeHistory,
      { role: "user", content: transcript }
    ];

    const chatRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY.value()}`
      },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant", // Fast and good for casual conversation
        messages: messages,
        temperature: 0.7,
        max_tokens: 100
      })
    });

    if (!chatRes.ok) {
      const err = await chatRes.text();
      return res.status(500).json({ error: "Groq LLM error: " + err });
    }

    const chatData = await chatRes.json();
    const aiReply = chatData.choices?.[0]?.message?.content || "I didn't quite catch that. Could you repeat?";

    // 3. Generate Speech via Deepgram Aura
    const dgRes = await fetch("https://api.deepgram.com/v1/speak?model=aura-2-thalia-en", {
      method: "POST",
      headers: {
        "Authorization": `Token ${DEEPGRAM_API_KEY.value()}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ text: aiReply })
    });

    if (!dgRes.ok) {
      const err = await dgRes.text();
      return res.status(500).json({ error: "Deepgram TTS error: " + err });
    }

    const arrayBuffer = await dgRes.arrayBuffer();
    const audioOutBase64 = Buffer.from(arrayBuffer).toString("base64");

    res.status(200).json({ 
      transcript, 
      aiReply, 
      audioBase64: audioOutBase64 
    });

  } catch (error) {
    console.error("[chatWithAI] Function error:", error);
    res.status(500).json({ error: error.message });
  }
});
// ─── Analysis Queue Worker ─────────────────────────────────────────
// Claims pending analysisQueue tickets, runs Groq Whisper + Llama on the
// uploaded recording and writes the result into callAnalysis/{ticketId}.
const ANALYSIS_CLAIM_LIMIT = 3;
const ANALYSIS_MAX_RETRIES = 3;
const ANALYSIS_STUCK_MS = 10 * 60 * 1000;
// Stop claiming new tickets this far into the 540s invocation, so a ticket is
// never orphaned mid-flight by the function timeout. The bound must leave room
// for one whole ticket: Whisper 120s + up to three 60s chat attempts + the
// download ≈ 310s, so claiming must stop by 540 - 310 = 230s. 200s keeps a
// margin, and a normal ticket takes ~30s, so all three still fit in a tick.
const ANALYSIS_INVOCATION_BUDGET_MS = 200 * 1000;
// Global audio analysed per rolling hour. 6 h (21600 s) was the ceiling until
// 2026-10-10; Polad raised it to 20 h so an evening crowd of calls is never
// queued past the hour (Groq's paid tier allows far more).
const ANALYSIS_HOURLY_AUDIO_BUDGET = 20 * 60 * 60;
// Per learner per Baku day. A ticket is analysed up to ANALYSIS_MAX_SECONDS
// (30 min), so this is at least six full calls a day — far above real use,
// and it stops one account from eating the global hourly budget above.
const ANALYSIS_USER_DAILY_SECONDS = 3 * 60 * 60;

// İstifadəçinin ana dili — hesabatın yazıldığı dil. users/{uid}.preferredLanguage
// -dən gəlir; yoxdursa 'az'. Türkiyə bazarı üçün 'tr'.
// Hər dil üçün KONKRET yerli lövbərlər. Yalnız dil adını ("Azerbaijani")
// deməK kifayət etmir — model dil adını görüb uydurma orfoqrafiya yazır
// (istehsalatda müşahidə olunub: "çöräkli cümlléşé", ə əvəzinə é). Yerli
// başlıqlar + real L1 nümunəsi + hərf dəsti modeli düzgün yazıya bağlayır.
const LANGUAGE_GUIDE = {
  az: {
    name: "Azerbaijani",
    greeting: "Salam",
    strengths: "Güclü tərəflərin",
    growth: "İnkişaf sahələrin",
    address: "sən",
    letters: "ə, ı, ö, ü, ç, ş, ğ",
    l1: 'Azərbaycan dilində artikl yoxdur, ona görə "a/the" düşür: "I went to bazaar" ✗ → "I went to the bazaar" ✓',
    sample: "Keçmiş zaman formasını unutmusan — burada 'went' işlətmək lazımdır.",
    goodTitles: '"Am/Is/Are ilə əsas felin qarışdırılması", "Keçmiş zamanda felin ikinci formasının unudulması", "Sayıla bilən isimlərdə too much–too many qarışıqlığı"',
    badTitles: '"Zaman formaları", "Söz ehtiyatı", "Cümlə quruluşu"',
    goodRule: '"Cümlədə əsl fel varsa, am/is/are İŞLƏNMİR: I am go ✗ → I go ✓"',
  },
  tr: {
    name: "Turkish",
    greeting: "Merhaba",
    strengths: "Güçlü yönlerin",
    growth: "Gelişim alanların",
    address: "sen",
    letters: "ı, i, ö, ü, ç, ş, ğ",
    l1: 'Türkçede artikel yoktur, bu yüzden "a/the" düşer: "I went to bazaar" ✗ → "I went to the bazaar" ✓',
    sample: "Geçmiş zaman biçimini unutmuşsun — burada 'went' kullanman gerekiyor.",
    goodTitles: '"Am/Is/Are ile esas fiilin karıştırılması", "Geçmiş zamanda fiilin ikinci hâlinin unutulması", "Sayılabilen isimlerde too much–too many karışıklığı"',
    badTitles: '"Zaman biçimleri", "Söz varlığı", "Cümle yapısı"',
    goodRule: '"Cümlede eylem varsa am/is/are KULLANILMAZ: I am go ✗ → I go ✓"',
  },
  // Rusca (2026-11-10). Fərq az/tr-dən iki yerdədir: (1) yazı kirildir, ona
  // görə SCRIPT LOCK və xarici-hərf yoxlaması (reportLanguage.js) kirili
  // qadağan ETMİR; (2) rus dilində keçmiş zaman feli cinsə görə dəyişir
  // ("забыл/забыла"), istifadəçinin cinsini isə bilmirik — note bunu deyir.
  ru: {
    name: "Russian",
    greeting: "Привет",
    strengths: "Твои сильные стороны",
    growth: "Над чем поработать",
    address: "ты",
    letters: "а–я, ё, й, ъ, ь",
    l1: 'В русском языке нет артиклей, поэтому "a/the" выпадает: "I went to bazaar" ✗ → "I went to the bazaar" ✓',
    sample: "Здесь пропущена форма прошедшего времени — нужно сказать 'went', а не 'go'.",
    goodTitles: '"Am/Is/Are вместе с основным глаголом", "Пропуск второй формы глагола в прошедшем времени", "Путаница too much / too many с исчисляемыми существительными"',
    badTitles: '"Времена", "Словарный запас", "Структура предложения"',
    goodRule: '"Если в предложении есть смысловой глагол, am/is/are НЕ нужны: I am go ✗ → I go ✓"',
    scriptLock: "SCRIPT LOCK: write using ONLY the Russian (Cyrillic) alphabet and plain English words. NEVER output Chinese, Japanese, Korean or Arabic characters, and never Azerbaijani or Turkish words — not even a single word. If a concept is easier in another language, express it in Russian instead.",
    note: "- You do not know the learner's gender. Never use gendered past-tense forms about them (\"ты забыл/забыла\"); use the present tense or an impersonal phrasing (\"здесь пропущено…\", \"нужно сказать…\").",
    tips: '"Детокс от am/is/are — если в предложении есть действие, говори без am/is/are." or "Шэдоуинг (Shadowing) — останови видео и повтори ту же фразу вслух с той же интонацией."',
  },
};

// az/tr share these; a language overrides them in its guide entry.
const DEFAULT_SCRIPT_LOCK = "SCRIPT LOCK: write using ONLY the {{LANGUAGE}} alphabet and plain English words. NEVER output Chinese, Japanese, Korean, Arabic or Cyrillic characters anywhere — not even a single word. If a concept is easier in another language, express it in {{LANGUAGE}} instead.";
const DEFAULT_TIPS = '"Am/Is/Are detoksu — danışarkən cümlədə hərəkət varsa, am/is/are demədən keç." or "Kölgələmə (Shadowing) — videonu dayandır, eyni cümləni eyni ahənglə səsli təkrarla."';

// Geriyə uyğunluq: bəzi yerlərdə yalnız ad lazımdır.
const LANGUAGE_NAMES = { az: "Azerbaijani", tr: "Turkish", ru: "Russian" };

// Prompt-a dilə aid bütün lövbərləri yeridir. SCRIPT_LOCK/NOTE/TIPS əvvəl
// qoyulur, çünki standart SCRIPT LOCK mətninin içində {{LANGUAGE}} var.
function buildAnalysisPrompt(transcript, lang) {
  const g = LANGUAGE_GUIDE[lang] || LANGUAGE_GUIDE.az;
  return ANALYSIS_PROMPT
    .replace(/\{\{SCRIPT_LOCK\}\}/g, () => g.scriptLock || DEFAULT_SCRIPT_LOCK)
    .replace(/\{\{LANG_NOTE\}\}\n/g, () => (g.note ? g.note + "\n" : ""))
    .replace(/\{\{TIP_EXAMPLES\}\}/g, () => g.tips || DEFAULT_TIPS)
    .replace("{{TRANSCRIPT}}", transcript)
    .replace(/\{\{LANGUAGE\}\}/g, g.name)
    .replace(/\{\{GREETING\}\}/g, g.greeting)
    .replace(/\{\{H_STRENGTHS\}\}/g, g.strengths)
    .replace(/\{\{H_GROWTH\}\}/g, g.growth)
    .replace(/\{\{ADDRESS\}\}/g, g.address)
    .replace(/\{\{LETTERS\}\}/g, g.letters)
    .replace(/\{\{L1_EXAMPLE\}\}/g, g.l1)
    .replace(/\{\{SAMPLE\}\}/g, g.sample)
    .replace(/\{\{GOOD_TITLES\}\}/g, g.goodTitles)
    .replace(/\{\{BAD_TITLES\}\}/g, g.badTitles)
    .replace(/\{\{GOOD_RULE\}\}/g, g.goodRule);
}

const ANALYSIS_PROMPT = `You are an Elite Linguistic Analyst and Expert English Pedagogical Consultant. Your feedback is world-class: precise, deeply structured, and genuinely empathetic. You are also fluent in {{LANGUAGE}} and understand exactly which English mistakes {{LANGUAGE}} speakers make because of their mother tongue (L1 transfer). Two people will read your report: the learner themself and, possibly, their real teacher — it must be flawless for both.

TRANSCRIPT:
"""{{TRANSCRIPT}}"""

Return ONLY a valid JSON object. No text outside the JSON.

VOICE ({{LANGUAGE}} text fields):
- Write ALL feedback text in natural, warm, modern {{LANGUAGE}}, addressing the learner informally as "{{ADDRESS}}".
- ORTHOGRAPHY IS CRITICAL. Use correct {{LANGUAGE}} letters ({{LETTERS}}) and correct native spelling. Never invent word forms, never substitute look-alike accented letters, never output half-{{LANGUAGE}} gibberish. If unsure of a word, choose a simpler word you are certain about.
- This is the quality bar for every {{LANGUAGE}} sentence you write: "{{SAMPLE}}"
- The learner reads only {{LANGUAGE}}. Never mix in another language.
- {{SCRIPT_LOCK}}
{{LANG_NOTE}}
- Never address them as "teacher" or "pupil". Encourage like a brilliant mentor, never lecture, never sound clinical or robotic.

IGNORE MICROPHONE NOISE:
- The transcript is auto-generated and may contain garbled, non-English, or nonsensical tokens from mic noise (e.g. "Já, þess", random symbols, foreign gibberish). These are NOT things the learner said.
- Do NOT correct, mention, or put such noise anywhere. Analyze only the intelligible English speech and silently skip the rest.

HONESTY — THE MOST IMPORTANT RULE:
- NEVER invent a mistake. Every "original" you quote MUST be a real, near-verbatim phrase from the transcript above. It is checked automatically against the transcript and silently dropped if it is not there — a fabricated example simply disappears and makes your report worse.
- If the learner spoke well and made few real errors, report FEW errors. A short honest report beats a padded one.
- If there are no real errors at all, return an empty error_themes array and say so warmly in the report. Never manufacture a problem to fill space.
- Do not turn a correct sentence into a "mistake" by rewriting it in your preferred style.

PRIVATE TOPICS — NEVER QUOTE THEM:
- People talk about their own lives in these calls. Never use a sentence about health or illness, family conflict, relationships or romance, money or debts, religion, politics, an address or a place where someone lives or works, or any other person's name as an example ANYWHERE in the answer: not in items, strengths, best_moment, delivery, vocabulary examples, homework, recap or report_markdown.
- If a mistake appears in such a sentence, pick another real example of the same mistake from a neutral sentence. If it ONLY appears in private sentences, leave original and corrected as empty strings for that item and give just the neutral example (below) — describe the pattern, never the sentence.
- recap and report_markdown name the topic of the conversation only in general words ("your weekend", "your work"), never a private detail.
- pronunciation never picks the name of a person or a place.

Rules:
- Correct ONLY real grammatical or lexical mistakes. If a sentence is already correct, leave it alone.
- Never rewrite for style: do not swap "is not" for "isn't", do not reorder correct clauses, do not offer alternatives to correct sentences.
- error_themes: THIS IS THE HEART OF THE REPORT. Do not produce a flat list of unrelated fixes. Read the WHOLE transcript, find the PATTERNS the learner repeats, and group the errors into at most 5 named themes, strongest pattern first.
  Each theme = one recurring habit, e.g. "using am/is/are together with a main verb", "past tense forms", "countable vs uncountable quantifiers", "unnecessary preposition after a verb", "{{LANGUAGE}} word-for-word translation (L1 transfer)".
  - title: the theme name in {{LANGUAGE}} — name the ACTUAL structure, not a school subject. A title names grammar, never what was talked about.
    Titles MUST be written in {{LANGUAGE}} only — never borrow a word from a related language.
    GOOD: {{GOOD_TITLES}}
    BAD: {{BAD_TITLES}} — too broad to act on.
  - rule: ONE memorable, IMPERATIVE rule in {{LANGUAGE}} that prevents every error in this theme — a teacher's golden rule, not a description.
    GOOD: {{GOOD_RULE}}
    BAD: a vague description like "word choice is important" / "pay attention to tenses" — these teach nothing.
    Write the rule so that a learner who memorises just that one line stops making every error in this theme. If you show a wrong→right pair, use REAL English examples, never the placeholder symbols alone.
  - items: 1-4 real examples of THIS theme from the transcript. original = near-verbatim from the transcript; corrected = the fixed sentence; explanation = {{LANGUAGE}}, 1-2 sentences saying WHY, and naming the {{LANGUAGE}} interference when that is the cause. Example of the depth expected: {{L1_EXAMPLE}}
  - neutral_original / neutral_corrected: EVERY item also gets a short generic English sentence (4-12 words) with exactly the SAME mistake, and its correction. It shares no content with the learner's sentence — no names, places, people, events or private topics from the call, only an everyday neutral situation ("She go to work by bus." → "She goes to work by bus."). The learner's teacher sees only this pair, never the learner's own words.
  - concept: EVERY item must also carry a concept id copied EXACTLY from the CONCEPT LIST below. This is a machine key, not prose — never translate it, never invent one, never leave it out. Pick the single most specific concept the mistake is about. Use word_choice only for a genuinely lexical slip and l1_transfer only when the whole phrase is a word-for-word translation; if a named grammar concept fits, that one wins.
  - A theme with only ONE example is fine if the error is important. A theme with zero real examples must NOT exist.
- report_markdown: an Executive Summary in {{LANGUAGE}}, in Markdown, 120-180 words. CRITICAL: every heading and every bullet MUST be on its own line — put a real newline ("\\n") between them, never run them together on one line. Follow this exact skeleton:
"## 👋 {{GREETING}}!\\n\\n<one warm sentence referencing what they actually talked about>\\n\\n### 💪 {{H_STRENGTHS}}\\n- <concrete moment from THIS conversation>\\n- <another one>\\n\\n### 🌱 {{H_GROWTH}}\\n- **<pattern name>** — <one specific sentence>\\n- **<pattern name>** — <one specific sentence>\\n\\n<one short closing motivation sentence>"
  Use **bold** for key phrases. No headings other than these.
- scores: fluency = flow and natural delivery; grammar = correctness; vocabulary = range and level. Integers 0-100.
- recap: 1-2 sentences on what the learner talked about.
- strengths: 1-2 concrete things they genuinely did well in this conversation.
- tips: 2-3 NAMED practice techniques, each tied to a theme above. Give each one a short memorable name the learner can repeat to themselves, then one sentence on how to do it. Model them on: {{TIP_EXAMPLES}} No generic filler such as "qorxma" or "daha çox danış".
- vocabulary: 3-5 useful or slightly advanced words or phrases, each with a natural example sentence. Skip basic words. For each also give cefr = its CEFR level (A1, A2, B1, B2, C1 or C2) and meaning = a short gloss in {{LANGUAGE}} (1-6 words, the sense used here).
- homework: personalized exercises built ONLY from the learner's ACTUAL mistakes in this transcript. Never invent mistakes they did not make. If there are no real mistakes, return empty arrays.
  - multiple_choice: up to 5 items. question = a short English sentence or gap-fill testing the exact pattern they got wrong (do not copy their sentence verbatim — same pattern, fresh example). options = exactly 3 plausible choices, one correct. correct_answer must be copied character-for-character from options. explanation = {{LANGUAGE}}, 1-2 sentences, deep and meaningful; explain L1 transfer where relevant.
  - word_order: up to 4 items. correct_sentence = a natural English sentence of 5-9 words practising a pattern they got wrong — a fresh neutral sentence (a neutral_corrected sentence is ideal), never the learner's own sentence. scrambled = ALL words of correct_sentence in shuffled order, one word per array element, no punctuation-only elements. explanation = {{LANGUAGE}}, naming the specific grammar point this sentence practises (e.g. "past tense 'went'", "'for' + duration"). State ONLY rules that are true of English — never invent word-order rules (English is Subject-Verb-Object; the verb does NOT go at the end). If unsure, just name the tense or structure being practised.
- concepts_used: the learner's USAGE census, not their mistakes. For every concept from the CONCEPT LIST that the learner actually attempted in this transcript, report {concept, attempts}. attempts = roughly how many times they used that structure at all, RIGHT OR WRONG — a learner who spoke ten past-tense sentences and got one wrong has attempts 10 for past_simple, not 1. Count only what you can see in the transcript, list at most 12 concepts, and omit any concept they never attempted. Never include a concept with attempts 0. This is what makes progress measurable across sessions: without the attempts number, a learner who talks more simply looks better than one who takes risks.
- Every explanation must teach something concrete. Write natural, correct, modern {{LANGUAGE}} — if you are not sure a morphological form is right, use a simpler phrasing.
- recap, reason, strengths, tips and every explanation must be in {{LANGUAGE}}. word, example, question, options and English sentences stay in English.
- corrected sentences and example sentences must sound like simple, natural, modern native-speaker English.
- Base everything on the transcript; invent nothing about the conversation.
- Be encouraging and honest — celebrate real progress, point out real mistakes with warmth.

CONCEPT LIST — the ONLY allowed values for every "concept" field (in error_themes items and in concepts_used). Copy the id on the left character-for-character; the text after the colon is only there to tell you what the id covers. Anything not on this list is discarded:
${CONCEPT_PROMPT_LIST}`;

// Whisper can return very long transcripts; the JSON answer must still fit in
// the completion budget, so the model only sees a bounded slice.
const MAX_TRANSCRIPT_CHARS = 32000; // ~30 dəq nitq. 6000 idi: LLM yalnız ilk ~7 dəqiqəni görürdü

// Strict schema enforced at the Groq API level (structured outputs).
// maxItems is what keeps the completion bounded: with these caps a full answer
// (report + homework daxil) ~1600-2000 output token edir — ANALYSIS_MAX_TOKENS
// ona görə qaldırılıb.
const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["report_markdown", "recap", "scores", "error_themes", "concepts_used", "strengths", "tips", "vocabulary", "homework"],
  properties: {
    report_markdown: { type: "string" },
    recap: { type: "string" },
    scores: {
      type: "object",
      additionalProperties: false,
      required: ["fluency", "grammar", "vocabulary"],
      properties: {
        fluency: { type: "integer", minimum: 0, maximum: 100 },
        grammar: { type: "integer", minimum: 0, maximum: 100 },
        vocabulary: { type: "integer", minimum: 0, maximum: 100 },
      },
    },
    // Səhvlər MÖVZUYA görə qruplaşdırılır — hesabatın "peşəkar" hissi məhz
    // buradan gəlir: fərdi düzəliş siyahısı yox, təkrarlanan naxışın adı +
    // bir qızıl qayda + həmin naxışın real nümunələri.
    error_themes: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "rule", "items"],
        properties: {
          title: { type: "string" },
          rule: { type: "string" },
          items: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["original", "corrected", "explanation", "concept", "neutral_original", "neutral_corrected"],
              properties: {
                original: { type: "string" },
                corrected: { type: "string" },
                explanation: { type: "string" },
                // The teacher's copy of the example (analysisPrivacy.js): same
                // mistake, generic sentence. Flat strings, not an object — the
                // Gemini schema sits close to its size limit.
                neutral_original: { type: "string" },
                neutral_corrected: { type: "string" },
                // enum = the taxonomy is enforced by the API itself on the Groq
                // strict path. DeepSeek (the primary) only supports
                // json_object, so the same check runs again in
                // normalizeAnalysis — the enum is the belt, that filter the
                // braces.
                concept: { type: "string", enum: CONCEPT_IDS },
              },
            },
          },
        },
      },
    },
    // The DENOMINATOR. Errors alone can only ever produce a list of complaints;
    // "articles: used 156, mastery 49%" needs to know how often the learner
    // reached for the structure at all.
    concepts_used: {
      type: "array",
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["concept", "attempts"],
        properties: {
          concept: { type: "string", enum: CONCEPT_IDS },
          attempts: { type: "integer", minimum: 1, maximum: 200 },
        },
      },
    },
    strengths: { type: "array", maxItems: 3, items: { type: "string" } },
    tips: { type: "array", maxItems: 3, items: { type: "string" } },
    vocabulary: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word", "example", "cefr", "meaning"],
        properties: {
          word: { type: "string" },
          example: { type: "string" },
          cefr: { type: "string", enum: CEFR_LEVELS },
          meaning: { type: "string" },
        },
      },
    },
    homework: {
      type: "object",
      additionalProperties: false,
      required: ["multiple_choice", "word_order"],
      properties: {
        multiple_choice: {
          type: "array",
          maxItems: 5,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["question", "options", "correct_answer", "explanation"],
            properties: {
              question: { type: "string" },
              options: { type: "array", minItems: 3, maxItems: 3, items: { type: "string" } },
              correct_answer: { type: "string" },
              explanation: { type: "string" },
            },
          },
        },
        word_order: {
          type: "array",
          maxItems: 4,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["scrambled", "correct_sentence", "explanation"],
            properties: {
              scrambled: { type: "array", minItems: 2, maxItems: 12, items: { type: "string" } },
              correct_sentence: { type: "string" },
              explanation: { type: "string" },
            },
          },
        },
      },
    },
  },
};

function isRetryableStatus(httpStatus) {
  return httpStatus === 429 || httpStatus >= 500;
}

// An upstream request that never returns would hold the whole invocation until
// the 540s function timeout, leaving its ticket wedged in "processing". Bound
// each call so a hang fails fast and is retried on the next tick instead.
const GROQ_WHISPER_TIMEOUT_MS = 120000;
const GROQ_CHAT_TIMEOUT_MS = 60000;

async function fetchWithTimeout(url, options, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      throw Object.assign(new Error(`${label} timed out after ${timeoutMs}ms`), { retryable: true });
    }
    // Network blips are worth another tick.
    throw Object.assign(error, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

// Tolerant JSON parser: strips code fences, extracts the outermost object,
// and repairs common model glitches (trailing commas, smart quotes).
function parseJsonLoose(text) {
  if (!text || typeof text !== "string") throw new Error("empty model response");
  let s = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if (first !== -1 && last > first) s = s.slice(first, last + 1);
  try {
    return JSON.parse(s);
  } catch (e) {
    const repaired = s
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(repaired);
  }
}

// Speaking pace is computed deterministically from the transcript — the LLM
// never hears audio, so asking it to estimate pace would only hallucinate.
function computeSpeakingPace(transcript, analyzeSeconds) {
  const words = String(transcript || "").trim().split(/\s+/).filter(Boolean).length;
  const seconds = analyzeSeconds > 0 ? analyzeSeconds : 0;
  const wpm = seconds > 0 ? Math.round((words / seconds) * 60) : 0;
  let label = "Normal";
  if (wpm > 0 && wpm < 90) label = "Yavaş";
  else if (wpm > 160) label = "Sürətli";
  return { wpm, label };
}

// Telling the model "don't rewrite correct sentences" is necessary but not
// sufficient — it still slips in contraction swaps and punctuation tweaks. So
// the rule is also enforced here, deterministically: two sentences that differ
// only in contractions, casing or punctuation are not a correction.
const CONTRACTIONS = [
  [/\bcan ?not\b/g, "can't"], [/\bis not\b/g, "isn't"], [/\bare not\b/g, "aren't"],
  [/\bwas not\b/g, "wasn't"], [/\bwere not\b/g, "weren't"], [/\bdo not\b/g, "don't"],
  [/\bdoes not\b/g, "doesn't"], [/\bdid not\b/g, "didn't"], [/\bhave not\b/g, "haven't"],
  [/\bhas not\b/g, "hasn't"], [/\bhad not\b/g, "hadn't"], [/\bwill not\b/g, "won't"],
  [/\bwould not\b/g, "wouldn't"], [/\bshould not\b/g, "shouldn't"], [/\bcould not\b/g, "couldn't"],
  [/\bi am\b/g, "i'm"], [/\bit is\b/g, "it's"], [/\bthat is\b/g, "that's"],
  [/\bthere is\b/g, "there's"], [/\bwhat is\b/g, "what's"], [/\bhe is\b/g, "he's"],
  [/\bshe is\b/g, "she's"], [/\bthey are\b/g, "they're"], [/\bwe are\b/g, "we're"],
  [/\byou are\b/g, "you're"], [/\bi have\b/g, "i've"], [/\bi will\b/g, "i'll"],
  [/\bi would\b/g, "i'd"], [/\blet us\b/g, "let's"],
];

function canonicalSentence(value) {
  let s = String(value || "").toLowerCase().replace(/[‘’ʼ]/g, "'");
  for (const [re, to] of CONTRACTIONS) s = s.replace(re, to);
  return s.replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

const isRealCorrection = (f) =>
  f.original && f.corrected && canonicalSentence(f.original) !== canonicalSentence(f.corrected);

// Coerces whatever the model returned into a guaranteed, bounded shape so the
// frontend never sees a malformed analysis, even on a partial response.
function normalizeAnalysis(raw, { analyzeSeconds, transcript }) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const clampScore = (v) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
  };
  const asStr = (v) => (typeof v === "string" ? v.trim() : "");
  const strList = (v, max) => (Array.isArray(v) ? v : []).map(asStr).filter(Boolean).slice(0, max);

  // ── Mövzu qrupları + UYDURMA YOXLAMASI ────────────────────────
  // Modelə "uydurma" deməK kifayət deyil — yoxlanılır. Sitat gətirilən hər
  // `original` transkriptdə HƏQİQƏTƏN olmalıdır; yoxdursa atılır. Bu, "AI
  // özündən hoqqa çıxarır" probleminin determinik həllidir.
  const normText = (v) => String(v || "").toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const haystack = normText(transcript);

  const quotedInTranscript = (original) => {
    const needle = normText(original);
    if (!needle) return false;
    if (haystack.includes(needle)) return true;
    // Model sitatı bir az təmizləyə bilər (dolğu sözlər, təkrarlar) — ona görə
    // tam uyğunluq tələb etmirik, sözlərin çoxu transkriptdə olmalıdır.
    const words = needle.split(" ").filter((w) => w.length > 2);
    if (words.length === 0) return haystack.includes(needle);
    const hits = words.filter((w) => haystack.includes(w)).length;
    return hits / words.length >= 0.7;
  };

  const themeItem = (f) => ({
    original: asStr(f?.original),
    corrected: asStr(f?.corrected),
    reason: asStr(f?.explanation) || asStr(f?.reason),
    // An id the taxonomy does not contain is thrown away rather than stored:
    // one bad key would otherwise sit in the learner's aggregate forever, and
    // the aggregate is keyed by these ids.
    concept: isConceptId(f?.concept) ? f.concept : null,
    // What the teacher sees instead of the learner's words. Null when the
    // model left it out or only repeated the learner's sentence.
    neutralExample: analysisPrivacy.neutralFrom(f, asStr(f?.original), asStr(f?.corrected)),
  });
  // A mistake the model found only in a private sentence: no quote, just the
  // neutral pair (prompt, PRIVATE TOPICS). It cannot be checked against the
  // transcript, so it is shown but never counted in the concept stats.
  const patternOnly = (it) => !it.original && !it.corrected && !!it.neutralExample && !!it.concept;

  let invented = 0;
  const errorThemes = (Array.isArray(obj.error_themes) ? obj.error_themes : [])
    .map((t) => ({
      title: asStr(t?.title),
      rule: asStr(t?.rule),
      items: (Array.isArray(t?.items) ? t.items : [])
        .map(themeItem)
        .filter((it) => {
          if (patternOnly(it)) return true;
          if (!isRealCorrection(it)) return false;
          const ok = quotedInTranscript(it.original);
          if (!ok) invented += 1;
          return ok;
        })
        .slice(0, 4),
    }))
    // Nümunəsi qalmayan mövzu göstərilmir — boş başlıq hesabatı zəiflədir.
    .filter((t) => t.title && t.items.length > 0)
    .slice(0, 5);

  if (invented > 0) {
    console.log("[Analysis] dropped", invented, "quotes not found in transcript (hallucinated)");
  }

  // ── Konsept sayğacı (sessiyalar arası izləyicinin xammalı) ────
  // İki rəqəmin etibarlılığı FƏRQLİDİR və bu fərq qəsdən saxlanılır:
  //   errors   — yalnız transkriptdə TƏSDİQLƏNMİŞ nümunələrdən sayılır, yəni
  //              uydurma səhv sayğaca ümumiyyətlə düşə bilmir.
  //   attempts — modelin təxminidir; dəqiq deyil, amma nisbi müqayisə üçün
  //              kifayətdir və məxrəc olmadan mastery heç cür hesablanmır.
  // attempts heç vaxt errors-dan kiçik ola bilməz — model 2 cəhd deyib biz 3
  // real səhv təsdiqləmişiksə, doğru olan bizim saydığımızdır.
  const conceptErrors = new Map();
  for (const theme of errorThemes) {
    for (const item of theme.items) {
      if (!item.concept || !item.original) continue;
      conceptErrors.set(item.concept, (conceptErrors.get(item.concept) || 0) + 1);
    }
  }

  // attempts modelin təxminidir, ona görə ÖLÇÜLƏN bir şeylə hədlənir: bir
  // konsept transkriptdəki cümlə sayından çox işlədilə bilməz. Beş sözə bir
  // cümlə səxavətli qiymətdir (real orta 8-12), yəni hədd uzun zəngdə demək
  // olar heç vaxt işə düşmür — qısa transkriptdə isə məhz o vacibdir: 40
  // sözlük nitqdə "modals: 5000" bir sessiyada mastery-ni tavana qaldırardı.
  const transcriptWordCount = String(transcript || "").trim().split(/\s+/).filter(Boolean).length;
  const attemptsCeiling = Math.max(1, Math.min(200, Math.ceil(transcriptWordCount / 5)));

  const conceptAttempts = new Map();
  for (const row of (Array.isArray(obj.concepts_used) ? obj.concepts_used : [])) {
    if (!isConceptId(row?.concept)) continue;
    const n = Math.round(Number(row.attempts));
    if (!Number.isFinite(n) || n < 1) continue;
    conceptAttempts.set(row.concept, Math.min(attemptsCeiling, n));
  }
  // Səhv tapdığımız, amma modelin "istifadə olunub" siyahısına salmadığı
  // konseptlər də sayılmalıdır, yoxsa ən zəif mövzu izləyicidə heç görünmür.
  for (const [concept, errors] of conceptErrors) {
    conceptAttempts.set(concept, Math.max(conceptAttempts.get(concept) || 0, errors));
  }

  const conceptStats = [...conceptAttempts.entries()]
    .map(([concept, attempts]) => ({
      concept,
      attempts,
      errors: Math.min(attempts, conceptErrors.get(concept) || 0),
    }))
    .sort((a, b) => b.errors - a.errors || b.attempts - a.attempts)
    .slice(0, 20);

  // Köhnə UI və homework.correction düz siyahı gözləyir — mövzulardan düzəldilir.
  const rawFeedback = errorThemes.length
    ? errorThemes.flatMap((t) => t.items).filter((it) => it.original)
    : (Array.isArray(obj.feedback) ? obj.feedback : [])
      .map((f) => ({ original: asStr(f?.original), corrected: asStr(f?.corrected), reason: asStr(f?.reason) }))
      .filter(isRealCorrection)
      .filter((it) => quotedInTranscript(it.original));
  const feedback = rawFeedback.slice(0, 12);

  const scores = obj.scores && typeof obj.scores === "object" ? obj.scores : {};
  const fluency = clampScore(scores.fluency);
  const grammar = clampScore(scores.grammar);
  const vocabScore = clampScore(scores.vocabulary);

  const vocabulary = normalizeVocabulary(obj.vocabulary);

  // ── Homework normalizasiyası ──────────────────────────────────
  // Söz sırası tapşırığında scrambled HƏMİŞƏ serverdə yenidən qurulur:
  // modelin qarışdırması tez-tez ya söz itirir, ya da düz sıranı "qarışdırır".
  // Deterministik seed → eyni analiz üçün eyni tapşırıq (retry-lar sabit qalır).
  const seededShuffle = (words, seed) => {
    const a = [...words];
    let s = seed;
    for (let i = a.length - 1; i > 0; i--) {
      s = (s * 9301 + 49297) % 233280;
      const j = Math.floor((s / 233280) * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    // Qarışdırma təsadüfən düz sıraya düşdüsə, ilk iki sözü çevir.
    if (a.join(" ") === words.join(" ") && a.length > 1) [a[0], a[1]] = [a[1], a[0]];
    return a;
  };
  const sentenceWords = (s) => asStr(s).replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean);

  const hw = obj.homework && typeof obj.homework === "object" ? obj.homework : {};
  const multipleChoice = (Array.isArray(hw.multiple_choice) ? hw.multiple_choice : [])
    .map((q) => ({
      question: asStr(q?.question),
      options: (Array.isArray(q?.options) ? q.options : []).map(asStr).filter(Boolean).slice(0, 3),
      correct_answer: asStr(q?.correct_answer),
      explanation: asStr(q?.explanation),
    }))
    // correct_answer mütləq variantlardan biri olmalıdır — əks halda sual oynanıla bilməz.
    .filter((q) => q.question && q.options.length === 3 && q.options.includes(q.correct_answer))
    .slice(0, 3);

  let wordOrder = (Array.isArray(hw.word_order) ? hw.word_order : [])
    .map((w, i) => {
      const words = sentenceWords(w?.correct_sentence);
      return {
        correct_sentence: asStr(w?.correct_sentence),
        scrambled: seededShuffle(words, 7 + i),
        explanation: asStr(w?.explanation),
      };
    })
    .filter((w) => w.scrambled.length >= 3 && w.scrambled.length <= 12)
    .slice(0, 3);

  // Model word_order verməyibsə, amma real səhvlər varsa — düzəldilmiş
  // cümlələrdən özümüz qururuq: tapşırıqsız "homework" bölməsi boş görünməsin.
  // Built from the NEUTRAL pairs: this homework is copied onto the lesson
  // homework doc, which the teacher reads too, so the learner's own sentence
  // cannot go there.
  const neutralFixes = errorThemes.flatMap((t) => t.items)
    .map((it) => it.neutralExample && it.neutralExample.corrected)
    .filter(Boolean);
  if (wordOrder.length === 0 && neutralFixes.length > 0) {
    wordOrder = neutralFixes
      .map((corrected, i) => ({ words: sentenceWords(corrected), corrected, i }))
      .filter((x) => x.words.length >= 3 && x.words.length <= 10)
      .slice(0, 2)
      .map((x) => ({
        correct_sentence: x.corrected,
        scrambled: seededShuffle(x.words, 13 + x.i),
        explanation: "Səhvinlə eyni quruluşdur — sıranı yadda saxla.",
      }));
  }

  return {
    // Written under the PRIVATE TOPICS prompt: its neutral pairs and theme
    // rules may go into the teacher's projection (analysisPrivacy.js).
    privacyVersion: analysisPrivacy.PRIVACY_VERSION,
    // Student-only, like everything below: the teacher reads
    // callAnalysisTeacher, which carries none of this prose.
    reportMarkdown: asStr(obj.report_markdown).slice(0, 4000),
    recap: asStr(obj.recap) || "Söhbətiniz analiz olundu.",
    // Derived, not asked of the model: one less field to hallucinate, and it can
    // never contradict the three scores it is supposed to summarise.
    overallScore: Math.round((fluency + grammar + vocabScore) / 3),
    scores: { fluency, grammar, vocabulary: vocabScore },
    errorThemes,
    // Bu sessiyanın konsept kəsiyi. Analiz sənədində qalır ki, aqreqat pozulsa
    // və ya sonradan yenidən qurulmalı olsa, mənbə əldə olsun.
    conceptStats,
    feedback,
    strengths: strList(obj.strengths, 2),
    tips: strList(obj.tips, 3),
    vocabulary,
    speakingPace: computeSpeakingPace(transcript, analyzeSeconds),
    homework: {
      multiple_choice: multipleChoice,
      word_order: wordOrder,
      // Spec: homework öz-özlüyündə tam olsun deyə düzəlişlər bura da daxil
      // edilir (feedback ilə eyni obyektlər — token xərci yoxdur, sürüşmə yoxdur).
      correction: feedback,
    },
  };
}

// ─── Sessiyalar arası aqreqat (users/{uid}/insights/*) ─────────────
//
// Bir sessiyanın analizi History-də qalır; ÖYRƏNMƏ isə sessiyalar arasında baş
// verir. Bu funksiya hər bitmiş analizi üç kiçik sənədə yığır:
//
//   insights/grammar    — konsept sayğacları (izləyici cədvəli buradan çıxır)
//   insights/progress   — lüğət ölçüsü + son 30 sessiyanın seriyası (kiçik,
//                         proqres otağı MÜTLƏQ bunu oxuyur)
//   insights/vocabIndex — unikal sözlərin xam siyahısı (böyüyür, YALNIZ server
//                         oxuyur; client-ə 40KB göndərməmək üçün progress-dən
//                         ayrılıb)
//
// Sənəd sayı qəsdən sabitdir: alt-kolleksiya olsaydı, 30 konsept = 30 yazı və
// otağı açmaq 30 oxu edərdi. Bu quruluşda analiz başına 3 yazı, otaq açılışı
// isə 2 oxudur.
const INSIGHTS_MAX_VOCAB = 6000;
const INSIGHTS_SERIES_LEN = 30;
const INSIGHTS_APPLIED_MEMORY = 50;

// Deepgram `filler_words=false` ilə işləyir, amma Whisper fallback-ı dolğu
// sözləri saxlayır — onlar "öyrənilmiş söz" deyil.
const VOCAB_FILLER = new Set([
  "uh", "um", "umm", "uhh", "mm", "mmm", "hmm", "hm", "ah", "eh", "oh", "er", "erm",
]);

// Unikal söz FORMALARI (lemma deyil). Lemmatizasiya üçün kitabxana lazımdır,
// pulsuz həll isə "go/goes/going"-i üç söz sayar — ona görə UI-da bu rəqəm
// "işlətdiyin fərqli sözlər" adlanır, "lüğət ehtiyatı" yox. Şişirdilmiş
// rəqəmdənsə dürüst etiket seçilib.
function transcriptVocabulary(transcript) {
  const out = new Set();
  const text = String(transcript || "").toLowerCase().replace(/[‘’]/g, "'");
  for (const raw of text.split(/[^a-z']+/)) {
    const word = raw.replace(/^'+|'+$/g, "");
    if (word.length < 2 || VOCAB_FILLER.has(word)) continue;
    out.add(word);
  }
  return out;
}

// `analysisId` idempotentlik açarıdır. Növbədəki bilet worker çökəndə
// "pending"-ə qayıdır və analiz TƏKRAR işlənə bilər — qoruma olmasa həmin
// sessiyanın səhvləri sayğaca iki dəfə düşərdi.
// The teacher's copy of one report (analysisPrivacy.teacherAnalysis): scores,
// the mistake PATTERNS and neutral example sentences — never the learner's
// words. The linked teacher reads this, and only this (firestore.rules,
// callAnalysisTeacher). Written for every report, linked or not, so a teacher
// the learner joins later still sees their history.
async function writeTeacherAnalysis(db, analysisId, analysis) {
  try {
    await db.collection("callAnalysisTeacher").doc(analysisId).set({
      ...analysisPrivacy.teacherAnalysis(analysis),
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    // The learner's own report is already saved; the teacher's copy failing
    // only means the teacher sees one session fewer.
    console.warn("[TeacherAnalysis] write failed:", analysisId, e.message);
  }
}

// "Hide from teacher" (2026-11-12): the learner keeps one example of their
// report to themselves. Enforced here, not in the UI: the flag goes on the item
// in callAnalysis (clients cannot update that doc — firestore.rules) and every
// teacher-facing copy is rebuilt from it at once — callAnalysisTeacher, the
// carry-over cards in insights/teacherProgress, and any lesson homework doc
// already built from the report. classBrief and later homework read examples
// through analysisPrivacy.neutralOf, which skips a hidden item.
// Body: { analysisId, theme, item, hidden } — theme/item are the indexes in
// errorThemes as stored.
exports.setExampleVisibility = onRequest({ secrets: [], invoker: "public" }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
  const uid = decoded.uid;
  const body = req.body || {};
  const analysisId = String(body.analysisId || "").trim();
  const themeIdx = Number(body.theme);
  const itemIdx = Number(body.item);
  const hidden = body.hidden === true;
  if (!analysisId || analysisId.length > 200 || analysisId.includes("/")
    || !Number.isInteger(themeIdx) || themeIdx < 0 || themeIdx > 50
    || !Number.isInteger(itemIdx) || itemIdx < 0 || itemIdx > 50) {
    return res.status(400).json({ error: "invalid" });
  }
  try {
    await enforceRateLimit(uid, "setExampleVisibility", 200, 24 * 60 * 60 * 1000);
  } catch (e) {
    return res.status(e.httpStatus || 429).json({ error: "rate-limited" });
  }

  const db = admin.firestore();
  const ref = db.collection("callAnalysis").doc(analysisId);
  try {
    let updated = null;
    let item = null;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw Object.assign(new Error("not-found"), { code: 404 });
      const a = snap.data() || {};
      if (a.userId !== uid) throw Object.assign(new Error("not-yours"), { code: 403 });
      if (a.status !== "done") throw Object.assign(new Error("not-ready"), { code: 409 });
      const themes = analysisPrivacy.setItemHidden(a.errorThemes, themeIdx, itemIdx, hidden);
      if (!themes) throw Object.assign(new Error("invalid"), { code: 400 });
      item = a.errorThemes[themeIdx].items[itemIdx];
      tx.update(ref, { errorThemes: themes });
      updated = { ...a, errorThemes: themes };
    });

    // The teacher's copy of this report — rebuilt whole from the allow-list,
    // keeping its original timestamp so the teacher's list order is unchanged.
    const tRef = db.collection("callAnalysisTeacher").doc(analysisId);
    const tSnap = await tRef.get();
    const tPrev = tSnap.exists ? (tSnap.data() || {}) : {};
    await tRef.set({
      ...analysisPrivacy.teacherAnalysis(updated),
      timestamp: tPrev.timestamp || updated.timestamp || admin.firestore.FieldValue.serverTimestamp(),
    });

    // Carry-over cards (insights/progress.focus) are copies of report items.
    const base = db.collection("users").doc(uid).collection("insights");
    await db.runTransaction(async (tx) => {
      const pSnap = await tx.get(base.doc("progress"));
      if (!pSnap.exists) return;
      const prog = pSnap.data() || {};
      const focus = analysisPrivacy.setFocusHidden(prog.focus, item, hidden);
      if (focus && focus !== prog.focus) tx.set(base.doc("progress"), { focus }, { merge: true });
      tx.set(base.doc("teacherProgress"), {
        ...analysisPrivacy.teacherProgress({ ...prog, ...(focus ? { focus } : {}) }),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });

    // Lesson homework docs already built from this report (teacher-readable).
    // Hiding takes the example out; showing again does not put it back — the
    // next homework built picks it up.
    const n = item && item.neutralExample;
    if (hidden && n && n.original) {
      const hw = await db.collection("homework").where("uid", "==", uid).get();
      const no = String(n.original).trim().slice(0, 200);
      const nc = String(n.corrected || "").trim().toLowerCase();
      for (const d of hw.docs) {
        const p = (d.data() || {}).personal;
        if (!p) continue;
        const themes = (Array.isArray(p.themes) ? p.themes : []).map((t) => ({
          ...t,
          examples: (Array.isArray(t.examples) ? t.examples : []).filter((e) => !(e && e.original === no)),
        }));
        const wordOrder = (Array.isArray(p.wordOrder) ? p.wordOrder : [])
          .filter((w) => !(w && nc && String(w.sentence || "").trim().toLowerCase() === nc));
        if (JSON.stringify(themes) !== JSON.stringify(p.themes || []) || wordOrder.length !== (p.wordOrder || []).length) {
          await d.ref.update({ "personal.themes": themes, "personal.wordOrder": wordOrder });
        }
      }
    }

    return res.json({ ok: true, hidden });
  } catch (e) {
    if (e.code && Number.isInteger(e.code)) return res.status(e.code).json({ error: e.message });
    console.error("[setExampleVisibility]", e);
    return res.status(500).json({ error: "server" });
  }
});

async function updateLearnerInsights(db, uid, analysisId, analysis, transcript, meta = {}) {
  if (!uid || !analysisId) return;
  const base = db.collection("users").doc(uid).collection("insights");
  const stats = Array.isArray(analysis.conceptStats) ? analysis.conceptStats : [];

  try {
    // 1) Qrammatika sayğacları — idempotentlik yoxlaması da buradadır, ona görə
    //    bu tranzaksiya "artıq tətbiq olunub" desə, qalanı da atlanır.
    const applied = await db.runTransaction(async (tx) => {
      const ref = base.doc("grammar");
      const snap = await tx.get(ref);
      const prev = snap.exists ? (snap.data() || {}) : {};
      const seen = Array.isArray(prev.appliedIds) ? prev.appliedIds : [];
      if (seen.includes(analysisId)) return false;

      const concepts = { ...(prev.concepts && typeof prev.concepts === "object" ? prev.concepts : {}) };
      const now = admin.firestore.Timestamp.now();
      for (const row of stats) {
        const cur = concepts[row.concept] || {};
        concepts[row.concept] = {
          attempts: (Number(cur.attempts) || 0) + row.attempts,
          errors: (Number(cur.errors) || 0) + row.errors,
          sessions: (Number(cur.sessions) || 0) + 1,
          lastAt: now,
        };
      }

      tx.set(ref, {
        concepts,
        sessionCount: (Number(prev.sessionCount) || 0) + 1,
        appliedIds: [analysisId, ...seen].slice(0, INSIGHTS_APPLIED_MEMORY),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      return true;
    });

    if (!applied) {
      console.log("[Insights] already applied, skipping:", analysisId);
      return;
    }

    // 2) Lüğət — birləşmə (union) olduğu üçün oxu-yaz lazımdır.
    const words = transcriptVocabulary(transcript);
    let newWords = 0;
    let totalWords = 0;
    await db.runTransaction(async (tx) => {
      const ref = base.doc("vocabIndex");
      const snap = await tx.get(ref);
      const known = new Set(Array.isArray(snap.data()?.words) ? snap.data().words : []);
      const before = known.size;
      for (const w of words) {
        if (known.size >= INSIGHTS_MAX_VOCAB) break;
        known.add(w);
      }
      newWords = known.size - before;
      totalWords = known.size;
      tx.set(ref, {
        words: [...known],
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
    });

    // 3) Otağın oxuduğu kiçik sənəd. Seriya massivdir, ona görə vaxt
    //    serverTimestamp ola bilmir (sentinel massiv içində işləmir) — ms.
    const pace = analysis.speakingPace || {};
    const scores = analysis.scores || {};
    const at = Date.now();
    const entry = {
      at,
      wpm: Number(pace.wpm) || 0,
      seconds: Number(meta.seconds) || 0,
      overall: Number(analysis.overallScore) || 0,
      fluency: Number(scores.fluency) || 0,
      grammar: Number(scores.grammar) || 0,
      vocabulary: Number(scores.vocabulary) || 0,
      source: meta.source || "call",
      // Faza 7 — sessiya bileti və konsept zaman xətti üçün:
      //   id — hesabatın özünə keçid (History həmin analizi birbaşa açır)
      //   nw — bu sessiyada ilk dəfə işlədilən söz sayı
      //   c  — bu sessiyanın konsept kəsiyi { articles: [cəhd, səhv] }
      // Köhnə yazılarda bu üç sahə yoxdur; oxuyan tərəf onsuz işləyir.
      id: analysisId,
      nw: newWords,
      c: seriesConcepts(stats),
    };

    await db.runTransaction(async (tx) => {
      const ref = base.doc("progress");
      const snap = await tx.get(ref);
      const prev = snap.exists ? (snap.data() || {}) : {};
      const series = Array.isArray(prev.series) ? prev.series : [];
      // Əvvəlki hesabatın "bunu düzəlt" siyahısı məhz bu sessiyada ölçülür —
      // ardıcıllıq vacibdir: ƏVVƏL köhnə fokusu qiymətləndir, SONRA yenisini
      // qoy, yoxsa bu sessiyanın öz səhvləri özünü qiymətləndirərdi.
      const review = reviewFocus(prev.focus, stats, { at, analysisId });
      const focus = nextFocus(stats, analysis.errorThemes, prev.focus, { at, analysisId });

      const next = {
        wordCount: totalWords,
        lastNewWords: newWords,
        // Yeni ən yenidir: otaq massivi tərsinə çevirmədən oxuyur.
        series: [entry, ...series].slice(0, INSIGHTS_SERIES_LEN),
        ...(focus ? { focus } : {}),
        ...(review ? { focusReview: review } : {}),
      };
      tx.set(ref, { ...next, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      // The teacher reads THIS copy, never `progress`: the carry-over cards
      // hold the learner's own sentences, the copy only neutral ones.
      tx.set(base.doc("teacherProgress"), {
        ...analysisPrivacy.teacherProgress({ ...prev, ...next }),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });

    console.log("[Insights] updated:", uid, "concepts:", stats.length, "new words:", newWords);
  } catch (e) {
    // Aqreqat ikinci dərəcəlidir — analizin özü onsuz da yazılıb. Uğursuzluq
    // istifadəçinin hesabatını əlindən almamalıdır.
    console.warn("[Insights] update failed:", e.message);
  }
}

// ─── Hesabatın söhbətə düşməsi ─────────────────────────────────────
//
// Analiz bitəndə xülasə müəllim↔şagird söhbətinə kart kimi yazılır. Səbəb:
// push bildirişi ANLIQdır — qaçırılsa itir — və hesabat Profil → Analiz
// tarixçəsində basdırılı qalırdı. Söhbət isə müəllimin onsuz da hər gün
// baxdığı yerdir, şagird üçün də hesabatın davamlı, görünən nüsxəsidir.
//
// ⚠️ MƏXFİLİK: bu YALNIZ müəllim söhbətinə yazılır, PARTNYOR söhbətinə ƏSLA.
// Partnyor da bizim kimi öyrənəndir, müəllim deyil — onun səhvlərini başqa
// öyrənənə göstərmək olmaz. Müəllim əlaqəsində razılıq claimTeacherCode-da
// açıq alınıb (teacherConsentAt) və rules onsuz da müəllimə callAnalysis
// oxumağa icazə verir; burada yeni heç nə açılmır.
async function postAnalysisToTeacherChat(db, studentUid, teacherId, analysisId, analysis, studentName) {
  if (!studentUid || !teacherId || studentUid === teacherId) return;

  // Sənəd id-si HƏMİŞƏ sıralanmış uid cütüdür — rules üzvlüyü məhz bu
  // sətirdən çıxarır (src/utils/chat.js chatIdFor ilə eyni olmalıdır).
  const chatId = [studentUid, teacherId].sort().join("_");
  const themes = (Array.isArray(analysis.errorThemes) ? analysis.errorThemes : [])
    .map((t) => String(t?.title || "").trim())
    .filter(Boolean)
    .slice(0, 3);

  const score = Number(analysis.overallScore);
  // `text` KART DEYİL, ehtiyat nüsxədir. Native APK istifadəçiləri köhnə web
  // bundle daşıya bilir və kartı render edən kodu tanımır — o halda bu sətir
  // adi mesaj kimi görünür. Onsuz həmin cihazlarda BOŞ baloncuq çıxardı.
  // Shown as the last line in the chat list, so it has to say what arrived
  // rather than name a number on its own.
  const text = `Your session report is ready — ${Number.isFinite(score) ? score : "—"}/100`
    + (themes.length ? ` · Working on: ${themes.join(", ")}` : "");

  try {
    await db.runTransaction(async (tx) => {
    const student = await tx.get(db.collection("users").doc(studentUid));
    if (!student.exists || student.data().teacherId !== teacherId) return;
    tx.set(db.collection("chats").doc(chatId), {
      participants: [studentUid, teacherId].sort(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastMessage: text,
      lastSenderId: studentUid,
      // senderId has to stay the student -- the teacher's view and the "open
      // the report" routing both read it. But the chat LIST then prefixed the
      // student's own row with "You:", so the thing that had just arrived for
      // them read as something they had sent: "You: Your session report is
      // ready". lastKind lets the list drop that prefix for a card nobody
      // typed, without touching who the message is from.
      lastKind: "analysis",
    }, { merge: true });

    // senderId şagirddir: hesabat ONUN haqqındadır, ona görə müəllimin
    // gözündə şagirddən gələn mesaj kimi, şagirdin gözündə isə öz mesajı kimi
    // oturur. Client məhz bu fərqdən "hesabatı aç" düyməsinin hara aparacağını
    // çıxarır — əlavə rol sorğusu lazım deyil.
    tx.set(db.collection("chats").doc(chatId).collection("messages").doc(), {
      senderId: studentUid,
      senderName: studentName || "Student",
      kind: "analysis",
      analysisId,
      score: Number.isFinite(score) ? score : null,
      themes,
      text,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // THE STUDENT'S OWN UNREAD COUNT, and it has to be set here.
    // notifyChatMessage raises the count for whoever did not send the message,
    // and senderId is the student — so the person the report is actually about
    // got no badge at all. The report would land in their chat and sit there
    // looking like something they had sent themselves. A count of their own is
    // the thing that pulls them back to it: the tab shows a number, the row is
    // highlighted, and one tap opens the report.
    //
    // Written as a set/merge with an increment rather than through the trigger
    // so it cannot double-count: the trigger only ever touches the OTHER side.
    tx.set(db.collection("chats").doc(chatId), {
      unread: { [studentUid]: admin.firestore.FieldValue.increment(1) },
    }, { merge: true });
    });
    console.log("[AnalysisChat] posted to", chatId);
  } catch (e) {
    // Hesabat onsuz da yazılıb — söhbətə düşməməsi analizi öldürməməlidir.
    console.warn("[AnalysisChat] failed:", e.message);
  }
}

// The same report card, delivered by AInur herself.
//
// A learner with no teacher has no conversation for a report to arrive in, so
// the report existed and nothing anywhere said so — History had it, and you had
// to already know to look. She gets a thread of her own. It is an ordinary chat
// document, which is the whole point: the chat list renders it, the unread
// badge counts it and notifyChatMessage raises that count on its own, because
// the sender here is not the learner.
//
// AINUR_UID must match src/utils/chat.js. Firebase uids are alphanumeric, so
// "ainur" cannot collide with a real one, and firestore.rules derives chat
// membership by splitting the document id — which still finds the learner's uid
// in "<uid>_ainur".
const AINUR_UID = "ainur";

async function postAnalysisToAinurChat(db, uid, analysisId, analysis) {
  if (!uid) return;
  const chatId = [uid, AINUR_UID].sort().join("_");
  const themes = (Array.isArray(analysis.errorThemes) ? analysis.errorThemes : [])
    .map((t) => String(t?.title || "").trim())
    .filter(Boolean)
    .slice(0, 3);
  const score = Number(analysis.overallScore);
  const text = `Your session report is ready — ${Number.isFinite(score) ? score : "—"}/100`
    + (themes.length ? ` · Working on: ${themes.join(", ")}` : "");

  try {
    await db.collection("chats").doc(chatId).set({
      participants: [uid, AINUR_UID].sort(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastMessage: text,
      lastSenderId: AINUR_UID,
      lastKind: "analysis",
    }, { merge: true });

    // No manual unread bump here, unlike the teacher thread: the sender is
    // AInur, so notifyChatMessage already counts this for the learner. Doing
    // both would show two.
    await db.collection("chats").doc(chatId).collection("messages").add({
      senderId: AINUR_UID,
      senderName: "AInur",
      kind: "analysis",
      analysisId,
      score: Number.isFinite(score) ? score : null,
      themes,
      text,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log("[AnalysisChat] posted to AInur thread", chatId);
  } catch (e) {
    // The report is already written; failing to announce it must not fail it.
    console.warn("[AnalysisChat] ainur thread failed:", e.message);
  }
}

// Groq chat with strict JSON, in-call retries (max 3) and a schema→json_object
// fallback, so json_validate_failed and malformed output self-heal instead of
// failing the ticket permanently.
// Escalating completion budgets: the observed production failure was
// "max completion tokens reached before generating a valid document" — the
// answer was cut mid-JSON, so retrying with the same budget can never succeed.
// A full answer under ANALYSIS_SCHEMA's maxItems (report_markdown + homework
// daxil) is ~1600-2000 tokens, so the first attempt has ample headroom; the
// ladder exists only for the rare overrun. Keyfiyyət qərarı: token xərci
// bilərəkdən artırılıb — analiz məhsulun "WOW" anıdır.
const ANALYSIS_MAX_TOKENS = [6000, 7000, 8000]; // mövzu qrupları + böyüdülmüş tapşırıqlar

// Groq YALNIZ ehtiyat yoldur və günlük token limiti var (TPD). Əsas büdcə ilə
// eyni səxavəti versək, DeepSeek sıradan çıxan gün limit bir neçə analizdən
// sonra tükənir və HEÇ KİM analiz almır. Ehtiyat yol qəsdən daha qənaətcildir:
// hesabat bir az qısa olur, amma işləyir.
const GROQ_FALLBACK_MAX_TOKENS = [4200, 5000, 6000];

// DeepSeek V3 — analizin ƏSAS modeli. Səbəb: Llama-nın Azərbaycan dili real
// istifadədə pozulur ("alıb-san" kimi morfologiya, mənasız izahlar); DeepSeek
// AZ-də qat-qat təbii yazır və pedaqoji izahları dərindir (bax ai-pipeline
// skill: post-call analysis üçün tövsiyə olunan model elə budur). json_schema
// dəstəyi yoxdur → json_object + parseJsonLoose + normalizeAnalysis onsuz da
// hər sahəni yoxlayır. Xəta halında Groq fallback (aşağıda) işə düşür.
const DEEPSEEK_CHAT_TIMEOUT_MS = 90000;

async function callDeepSeekChat(userContent, maxTokens = ANALYSIS_MAX_TOKENS[0]) {
  const res = await fetchWithTimeout("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${DEEPSEEK_API_KEY.value()}`,
    },
    body: JSON.stringify({
      model: "deepseek-chat",
      messages: [{ role: "user", content: userContent }],
      temperature: 0.3,
      // deepseek-chat allows 8K output. The old fixed 4000 cut long AZ/TR
      // reports mid-JSON (2026-09-30: parse error at char 12002).
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
    }),
  }, DEEPSEEK_CHAT_TIMEOUT_MS, "DeepSeek chat");

  if (!res.ok) {
    const errText = (await res.text().catch(() => "")).slice(0, 300);
    throw Object.assign(new Error("DeepSeek error " + res.status + ": " + errText), {
      retryable: isRetryableStatus(res.status),
    });
  }
  const choice = (await res.json()).choices?.[0];
  // A cut answer can never parse — say so instead of failing inside JSON.parse.
  if (choice?.finish_reason === "length") throw truncatedError("DeepSeek");
  try {
    return parseJsonLoose(choice?.message?.content);
  } catch (e) {
    throw badJsonError("DeepSeek", e);
  }
}

// One more DeepSeek try when the answer was cut or not valid JSON: that is
// fixed by asking again (bigger budget / shorter answer), not by Groq.
async function callDeepSeekWithRepair(userContent) {
  try {
    return await callDeepSeekChat(userContent);
  } catch (e) {
    const kind = classifyLlmError(e);
    if (kind === "down") throw e;
    console.warn(`[Analysis] DeepSeek ${kind}, retrying once:`, e.message);
    const nudge = kind === "truncated"
      ? "\n\nIMPORTANT: your previous answer was too long and was cut off. Keep every explanation to one sentence and use the fewest items the schema allows."
      : "\n\nIMPORTANT: your previous answer was not valid JSON. Return ONLY one valid JSON object.";
    return callDeepSeekChat(userContent + nudge, ANALYSIS_MAX_TOKENS[2]);
  }
}

// DeepSeek bəzən mətnin ortasına Çin ieroqlifi qoyur (istehsalatda görüldü:
// "否定 cümleleri 'doesn't' şeklinde..."). Prompt-dakı qadağa bunu azaldır, amma
// zəmanət vermir — ona görə çıxış BURADA yoxlanılır. Hansı yazının "xarici"
// olduğu dilə bağlıdır (ru hesabatında kiril normaldır) — reportLanguage.js.
const { hasForeignScript, foreignScriptNames } = reportLanguage;

// Əsas: DeepSeek. O yıxılsa (açar/limit/timeout) — Groq strict-schema yolu.
// Analiz asinxron növbədədir, latency fərqi istifadəçiyə görünmür.
async function callAnalysisLLM(userContent, db, lang = "az") {
  try {
    const first = await callDeepSeekWithRepair(userContent);
    if (!hasForeignScript(first, lang)) return first;

    // Bir dəfə təkrar cəhd — analiz ~$0.005-dir, sınıq hesabat isə istifadəçiyə
    // birbaşa görünür. Təkrar da uğursuz olsa, heç nədənsə bu yaxşıdır.
    console.warn("[Analysis] foreign script in output, retrying once");
    const second = await callDeepSeekWithRepair(
      userContent
      + "\n\nCRITICAL: your previous answer contained characters from another"
      + ` writing system (${foreignScriptNames(lang)}). Rewrite it`
      + " using ONLY the target language alphabet and plain English words."
    );
    if (hasForeignScript(second, lang)) {
      console.warn("[Analysis] foreign script persisted after retry");
    }
    return second;
  } catch (e) {
    console.warn("[Analysis] DeepSeek failed, falling back to Groq:", e.message);
    // Səssiz keçid ən təhlükəli haldır — admin dərhal xəbər tutmalıdır. Amma
    // kəsilmiş/sınıq JSON (təkrar cəhddən sonra da) balans problemi DEYİL —
    // ayrı növ ilə gedir ki, məktub yanlış düzəliş tövsiyə etməsin.
    const kind = classifyLlmError(e) === "down" ? "deepseek-down" : "deepseek-bad-json";
    if (db) await alertProviderIssue(db, kind, e.message);
    return callGroqChat(userContent);
  }
}

async function callGroqChat(userContent) {
  const messages = [{ role: "user", content: userContent }];
  let useSchema = true;
  let lastErr = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetchWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY.value()}`,
      },
      body: JSON.stringify({
        model: GROQ_CHAT_MODEL,
        // gpt-oss spends part of max_tokens on private reasoning; keep that
        // share small so the JSON answer still fits the budgets below.
        reasoning_effort: "low",
        messages,
        temperature: 0,
        top_p: 1,
        seed: 7,
        max_tokens: GROQ_FALLBACK_MAX_TOKENS[attempt - 1],
        response_format: useSchema
          ? { type: "json_schema", json_schema: { name: "speech_analysis", strict: true, schema: ANALYSIS_SCHEMA } }
          : { type: "json_object" },
      }),
    }, GROQ_CHAT_TIMEOUT_MS, "Groq chat");

    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 400);
      // Model/endpoint rejects json_schema → drop to json_object and retry.
      if (useSchema && /json_schema|response_format|not supported/i.test(errText)) {
        useSchema = false;
        continue;
      }
      // Answer was truncated mid-JSON → next attempt gets a bigger budget and
      // an explicit order to shrink the arrays.
      if (/max completion tokens|max_tokens/i.test(errText)) {
        messages.push({ role: "system", content: "Cavab çox uzun idi və kəsildi. Qısalt: report_markdown maksimum 100 söz, feedback ən çox 3, multiple_choice ən çox 2, word_order ən çox 2, izahlar 1 cümlə." });
        lastErr = Object.assign(new Error("json_truncated"), { retryable: true });
        continue;
      }
      // Model produced invalid JSON → nudge and retry.
      if (/json_validate_failed/i.test(errText)) {
        messages.push({ role: "system", content: "Əvvəlki cavab keçərli JSON deyildi. YALNIZ keçərli JSON obyekti qaytar, başqa heç nə yazma." });
        lastErr = Object.assign(new Error("json_validate_failed"), { retryable: true });
        continue;
      }
      // Rate limit / server error → let the queue retry on the next tick.
      throw Object.assign(new Error("Groq LLM error " + res.status + ": " + errText), {
        retryable: isRetryableStatus(res.status),
      });
    }

    const groqChoice = (await res.json()).choices?.[0];
    const rawText = groqChoice?.message?.content;
    if (groqChoice?.finish_reason === "length") {
      messages.push({ role: "system", content: "Cavab çox uzun idi və kəsildi. Qısalt: report_markdown maksimum 100 söz, feedback ən çox 3, multiple_choice ən çox 2, word_order ən çox 2, izahlar 1 cümlə." });
      lastErr = Object.assign(new Error("json_truncated"), { retryable: true });
      continue;
    }
    try {
      return parseJsonLoose(rawText);
    } catch (e) {
      messages.push({ role: "system", content: "Əvvəlki cavab keçərli JSON deyildi. YALNIZ keçərli JSON obyekti qaytar, başqa heç nə yazma." });
      lastErr = Object.assign(new Error("json_parse_failed: " + e.message), { retryable: true });
    }
  }

  throw lastErr || Object.assign(new Error("Groq JSON failed after retries"), { retryable: true });
}

// Sadə qayda: 30 dəqiqəyə qədər zəng TAM analiz olunur, daha uzunu isə
// ilk 30 dəqiqə. Faiz məntiqi qəsdən yoxdur — istifadəçi üçün proqnozlaşdırıla
// biləndir ("30 dəqiqəyə qədər hər şey analiz olunur") və tavan bir nəfərin
// saatlıq audio budcəsini tək zənglə yeməsinin qarşısını alır.
// WebM-in bayt-prefiksi dekodlana bilir, ona görə kəsilmiş hissə real və
// bütöv bir parçadır, yamaq deyil.
const ANALYSIS_MAX_SECONDS = 1800; // 30 dəqiqə

function effectiveAnalyzeSeconds(audioSeconds) {
  if (!audioSeconds) return 0;
  return Math.min(audioSeconds, ANALYSIS_MAX_SECONDS);
}

// Data-only push to one user's device (the messaging SW displays it and
// routes clicks via data.url); prunes dead tokens. Data-only avoids the
// SDK double-display problem that notification payloads can cause.
//
// Two calling shapes:
//   { key, vars }          — LOCALISED. Copy comes from pushText.js in the
//                            recipient's own language. Prefer this.
//   { title, body }        — a literal string, for the few pushes that carry no
//                            translatable copy (a chat message body) or that
//                            only ever reach the admin.
//
// The language is read off the user document this function already fetches for
// the legacy fcmToken field, so localisation adds NO Firestore read. `vars.at`
// (an absolute ms timestamp) is turned into a time label in the recipient's own
// language AND timezone here — the caller must not pre-format it, because the
// caller does not know who is reading. (The one push that needs a bare clock
// time rather than a day+time label — the session reminder — is a broadcast
// and formats its own groups with hourOnlyLabel.)
async function sendPushToUser(db, uid, opts) {
  const userSnap = await db.collection("users").doc(uid).get();
  const data = userSnap.exists ? userSnap.data() : {};
  const entries = await getTokensForUser(db, uid, data.fcmToken, data.fcmTokenFailCount);
  // Callers that need a fallback (the call-reminder e-mail) read which kinds
  // of device this person has; every other caller ignores the result.
  const result = { platforms: entries.map((e) => e.platform), userData: data };
  if (!entries.length) return result;

  let { title, body } = opts;
  if (opts.key) {
    const lang = pushLang(data);
    const vars = { ...(opts.vars || {}) };
    if (typeof vars.at === "number") vars.time = slotTimeLabel(vars.at, lang, data.timeZone);
    ({ title, body } = pushText(lang, opts.key, vars));
  }

  try {
    // `extra`: more string fields for the device (the incoming call's caller).
    // `tag` / `ttl` (strings): see pushTokens.buildMessage and the web SW.
    await sendPush(entries, {
      ...(opts.extra || {}), title, body, type: opts.type, url: opts.url,
      ...(opts.tag ? { tag: String(opts.tag) } : {}),
      ...(opts.ttl ? { ttl: String(opts.ttl) } : {}),
    });
  } catch (error) {
    console.warn("[Push] send failed:", uid, error.message);
  }
  return result;
}

// Multicast that respects each recipient's language. One sendPush per language
// group instead of one per user: a 500-user broadcast stays 3 FCM calls, not
// 500. `langOf` maps a token entry's uid to its language.
async function sendPushByLang(entries, langOf, key, vars, { type, url }) {
  const groups = new Map();
  for (const e of entries) {
    const lang = langOf(e.uid) || "az";
    if (!groups.has(lang)) groups.set(lang, []);
    groups.get(lang).push(e);
  }
  let sent = 0;
  let removed = 0;
  for (const [lang, group] of groups) {
    const { title, body } = pushText(lang, key, vars);
    try {
      const r = await sendPush(group, { title, body, type, url });
      sent += r.sent || 0;
      removed += r.removed || 0;
    } catch (error) {
      console.warn("[Push] group send failed:", lang, error.message);
    }
  }
  return { sent, removed };
}

// ─── Provayder nasazlığı xəbərdarlığı ────────────────────────────
// 2026-07-26-da DEEPSEEK_API_KEY etibarsız oldu və sistem SƏSSİZCƏ Groq-a
// keçdi: bir qisim istifadəçi zəif dilli hesabat aldı, Groq günlük limiti
// dolandan sonra isə 3 analiz tamamilə itdi. Heç bir siqnal yox idi — problem
// yalnız loglara baxanda göründü. Bu funksiya həmin boşluğu bağlayır.
//
// opsAlerts kolleksiyası catch-all deny ilə clientə tamamilə bağlıdır:
// sistemin hansı provayderdə problem yaşadığı istifadəçiyə göstərilməməlidir.
const PROVIDER_ALERT_THROTTLE_MS = 60 * 60 * 1000; // eyni problem üçün saatda 1

async function alertProviderIssue(db, kind, detail) {
  try {
    const ref = db.collection("opsAlerts").doc("providers");
    const now = Date.now();

    // Nasazlıq hər biletdə təkrarlanır — throttle olmasa yüzlərlə e-poçt gedər.
    const shouldSend = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? snap.data() : {};
      const prev = data[kind];
      const last = prev && prev.toMillis ? prev.toMillis() : 0;
      if (now - last < PROVIDER_ALERT_THROTTLE_MS) return false;
      tx.set(ref, { [kind]: admin.firestore.Timestamp.fromMillis(now) }, { merge: true });
      return true;
    });
    if (!shouldSend) return;

    const text = String(detail || "").slice(0, 400);
    console.error("[OpsAlert]", kind, text);

    await sendPushToUser(db, ADMIN_UID, {
      title: "⚠️ SpeakLab: AI provayder problemi",
      body: `${kind} — analiz keyfiyyəti düşüb. Detallar e-poçtda.`,
      type: "ops_alert",
      url: "/history",
    }).catch(() => null);

    // E-poçt push-dan etibarlıdır: admin cihazında token olmaya bilər.
    const gmailUser = GMAIL_USER.value();
    const gmailPass = GMAIL_APP_PASSWORD.value();
    if (!gmailUser || !gmailPass) return;

    const to = OPS_ALERT_EMAIL || gmailUser;

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({
      from: `"SpeakLab Ops" <${gmailUser}>`,
      to,
      subject: `⚠️ SpeakLab: ${kind}`,
      text: `Analiz pipeline-ında problem aşkarlandı.

NÖV: ${kind}
DETAL: ${text}

`
        + `TƏSİRİ: DeepSeek işləmirsə analizlər Groq-a keçir — Azərbaycan/türk dili`
        + ` nəzərəçarpacaq dərəcədə zəifləyir, Groq günlük limiti dolanda isə`
        + ` analizlər tamamilə uğursuz olur.

`
        + (kind === "deepseek-bad-json"
          ? `NƏ ETMƏLİ: balans/açar problemi DEYİL. DeepSeek cavabı iki cəhddə də`
            + ` kəsildi və ya keçərli JSON olmadı; bu analiz Groq ilə yazıldı.`
            + ` Tez-tez təkrarlanarsa: prompt-u/hesabat uzunluğunu qısalt`
            + ` (ANALYSIS_MAX_TOKENS, functions/index.js).

`
          : `NƏ ETMƏLİ:
`
            + `1. platform.deepseek.com -> balans və API açarını yoxla
`
            + `2. Yeni açar lazımdırsa:
`
            + `   firebase functions:secrets:set DEEPSEEK_API_KEY --project speak2them-64f2b
`
            + `3. Sonra mütləq deploy et:
`
            + `   firebase deploy --only functions:processAnalysisQueue --project speak2them-64f2b

`)
        + `Bu xəbərdarlıq eyni problem üçün saatda bir dəfə göndərilir.`,
    });
    console.log("[OpsAlert] email sent to", to);
  } catch (e) {
    // Xəbərdarlıq göndərə bilməmək analizi dayandırmamalıdır.
    console.warn("[OpsAlert] failed:", e.message);
  }
}

// Transactionally flips one pending ticket to processing if the hourly
// audio budget allows it. Returns the ticket data or null when skipped.
async function claimTicket(db, ticketRef) {
  const budgetRef = db.collection("analysisBudget").doc("current");
  return db.runTransaction(async (tx) => {
    const ticketSnap = await tx.get(ticketRef);
    if (!ticketSnap.exists || ticketSnap.data().status !== "pending") return null;
    const ticket = ticketSnap.data();

    const budgetSnap = await tx.get(budgetRef);
    const now = Date.now();
    let windowStart = now;
    let used = 0;
    if (budgetSnap.exists) {
      const b = budgetSnap.data();
      const startMs = b.windowStart ? b.windowStart.toMillis() : 0;
      if (now - startMs < 60 * 60 * 1000) {
        windowStart = startMs;
        used = b.usedAudioSeconds || 0;
      }
    }
    const analyzeSeconds = effectiveAnalyzeSeconds(ticket.audioSeconds || 0);

    // Per-learner daily ceiling. The hourly budget above is GLOBAL and a
    // ticket is a client write (analysisQueue rules), so without this one
    // account could file hour-long tickets in a loop, spend the whole budget
    // every hour and stall analysis for everybody else. A retry of the same
    // ticket is not charged twice here.
    const day = bakuDateStr();
    const userBudgetRef = db.collection("analysisUserBudget").doc(`${ticket.uid}_${day}`);
    const userBudgetSnap = await tx.get(userBudgetRef);
    const userUsed = userBudgetSnap.exists ? (Number(userBudgetSnap.data().usedAudioSeconds) || 0) : 0;
    const firstAttempt = !(ticket.retryCount > 0);
    if (firstAttempt && userUsed + analyzeSeconds > ANALYSIS_USER_DAILY_SECONDS) {
      return { overQuota: true, id: ticketSnap.id, ref: ticketRef, ...ticket };
    }

    // Budget counts attempts (no refund on retry) — deliberately conservative.
    if (used + analyzeSeconds > ANALYSIS_HOURLY_AUDIO_BUDGET) return null;

    tx.set(budgetRef, {
      windowStart: admin.firestore.Timestamp.fromMillis(windowStart),
      usedAudioSeconds: used + analyzeSeconds,
    });
    if (firstAttempt) {
      tx.set(userBudgetRef, {
        uid: ticket.uid,
        day,
        usedAudioSeconds: userUsed + analyzeSeconds,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    tx.update(ticketRef, {
      status: "processing",
      processingStartedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { id: ticketSnap.id, ref: ticketRef, analyzeSeconds, ...ticket };
  });
}

// Retires a ticket for good: mark it failed, tell the user's callAnalysis doc,
// and drop the recording so a dead ticket never keeps costing storage.
async function failTicket(db, ticketRef, ticketId, ticketData, retryCount, message) {
  const text = String(message);
  await ticketRef.update({
    status: "failed",
    retryCount,
    lastError: text.slice(0, 500),
  });
  await db.collection("callAnalysis").doc(ticketId).set({
    status: "failed",
    error: text.slice(0, 300),
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
    userId: ticketData.uid,
    // Without these the History row renders as "Anonim / Naməlum".
    peerName: ticketData.peerName || null,
    durationSeconds: ticketData.callSeconds || ticketData.audioSeconds || 0,
  }, { merge: true });
  if (ticketData.storagePath) {
    await admin.storage().bucket().file(ticketData.storagePath).delete().catch(() => null);
  }
  console.error("[AnalysisQueue] Failed permanently:", ticketId, text);
  // İstifadəçi analizsiz qaldı — bu, həmişə bilinməlidir.
  await alertProviderIssue(db, "analysis-failed", `${ticketId}: ${text}`);

  // Silence is the worst outcome: without this the user waits for a result that
  // is never coming, because History only ever showed finished analyses.
  const noSpeech = text.startsWith("no-speech");
  await sendPushToUser(db, ticketData.uid, {
    key: "analysis_failed",
    vars: { noSpeech },
    type: "analysis_failed",
    url: "/history",
  });
}

// ─── Transkripsiya: Deepgram nova-2 (əsas) → Groq Whisper (fallback) ──
// nova-2 aksentli, qeyri-native ingiliscədə Whisper-dən nəzərəçarpacaq
// dərəcədə dəqiqdir — analizin bütün keyfiyyəti transkriptdən asılıdır, ona
// görə burada ən yaxşısını işlədirik. smart_format punktuasiya + böyük hərf
// verir ki, LLM cümlə sərhədlərini düzgün görsün (düzəlişlər cümlə əsaslıdır).
const DEEPGRAM_STT_TIMEOUT_MS = 120000;

async function transcribeWithDeepgram(audioBuffer, ext) {
  const mime = ext === "mp4" ? "audio/mp4" : "audio/webm";
  const url = "https://api.deepgram.com/v1/listen"
    + "?model=nova-2&language=en&smart_format=true&punctuate=true&filler_words=false";

  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Authorization": `Token ${DEEPGRAM_API_KEY.value()}`,
      "Content-Type": mime,
    },
    body: audioBuffer,
  }, DEEPGRAM_STT_TIMEOUT_MS, "Deepgram STT");

  if (!res.ok) {
    const err = new Error("Deepgram error " + res.status + ": " + (await res.text().catch(() => "")).slice(0, 300));
    err.retryable = isRetryableStatus(res.status);
    throw err;
  }
  const json = await res.json();
  return json?.results?.channels?.[0]?.alternatives?.[0]?.transcript || "";
}

async function transcribeWithGroqWhisper(audioBuffer, ext, { speechGateEnabled = true } = {}) {
  const mime = ext === "mp4" ? "audio/mp4" : "audio/webm";
  const blob = new Blob([audioBuffer], { type: mime });
  const groqForm = new FormData();
  groqForm.append("file", blob, `audio.${ext}`);
  groqForm.append("model", "whisper-large-v3-turbo");
  groqForm.append("response_format", "verbose_json");

  const whisperRes = await fetchWithTimeout("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${GROQ_API_KEY.value()}` },
    body: groqForm,
  }, GROQ_WHISPER_TIMEOUT_MS, "Groq Whisper");
  if (!whisperRes.ok) {
    const err = new Error("Groq Whisper error: " + (await whisperRes.text()).slice(0, 300));
    err.retryable = isRetryableStatus(whisperRes.status);
    throw err;
  }
  const verboseJson = await whisperRes.json();
  const text = speechGateEnabled
    ? speechGate.filterWhisperSegments(verboseJson)
    : (verboseJson.text || "");
  return { text, verboseJson };
}

// Hesabatın dili. `preferredLanguage` YALNIZ Profil → Dil seçicisindən yazılır,
// yəni həmin ekranı heç açmamış istifadəçidə o sahə YOXDUR — və o vaxta qədər
// hamı azərbaycanca hesabat alırdı, telefonu türk olsa belə. Eyni istifadəçinin
// BİLDİRİŞLƏRİ isə düzgün türkcə gəlirdi (`appLanguage` cihazdan gəlir), yəni
// tətbiq eyni adama iki fərqli dildə yazırdı.
//
// `appLanguage` boşluğu doldurur: onu resolveAppLanguage() cihazın öz dilindən
// çıxarır və hər girişdə yazır. Hesabat az/tr/ru ola bilər (prompt-un
// orfoqrafiya dayaqları yalnız bunlar üçün var); ru yalnız AÇIQ seçimdən gəlir,
// 'en' cihaz hələ də azərbaycancaya düşür. Qayda: functions/reportLanguage.js.
const { reportLanguageFor } = reportLanguage;

// `lang` = istifadəçinin ana dili ('az' | 'tr') — hesabat həmin dildə yazılır.
async function runGroqAnalysis(audioBuffer, analyzeSeconds, ext = "webm", lang = "az", db = null, timeLeftMs = 0) {
  const flags = db ? await featureFlagsLib.getFeatureFlags(db) : featureFlagsLib.DEFAULT_FLAGS;
  const speechGateEnabled = flags.speechGateEnabled !== false;

  // 1. MAIN: Gemini hears the recording itself and transcribes it (geminiAnalysis.js).
  // null = any reason to fall back; the text path below then runs as before.
  if (db) {
    const g = await runGeminiAnalysis(db, {
      audioParts: [{ mimeType: ext === "mp4" ? "audio/mp4" : "audio/webm", data: audioBuffer }],
      lang, analyzeSeconds, source: "call", timeLeftMs, flags,
    });
    if (g) return g;
  }

  // 2. FALLBACK: Deepgram (Whisper fallback) → DeepSeek (Groq fallback) on the text.
  let transcript = "";
  let verboseJson = null;
  try {
    transcript = await transcribeWithDeepgram(audioBuffer, ext);
  } catch (e) {
    // Deepgram açarı/limiti/timeout — analiz tamamilə itməsin deyə Whisper-ə keç.
    console.warn("[Analysis] Deepgram failed, falling back to Whisper:", e.message);
    if (db) await alertProviderIssue(db, "deepgram-down", e.message);
    const w = await transcribeWithGroqWhisper(audioBuffer, ext, { speechGateEnabled });
    transcript = w.text;
    verboseJson = w.verboseJson;
  }

  if (speechGateEnabled) {
    const gate = speechGate.assessSpeech({ transcript, verboseJson, source: "call" });
    if (gate.status !== "ok") {
      return {
        gated: true,
        gateStatus: gate.status,
        gateReason: gate.reason,
        realWords: gate.realWords,
        transcript: "",
        engine: verboseJson ? "whisper" : "deepgram",
      };
    }
  } else if (!transcript || !transcript.trim()) {
    const err = new Error("no-speech: could not hear any speech in the audio");
    err.retryable = false;
    throw err;
  }

  const promptTranscript = transcript.length > MAX_TRANSCRIPT_CHARS
    ? transcript.slice(0, MAX_TRANSCRIPT_CHARS)
    : transcript;

  const raw = await callAnalysisLLM(buildAnalysisPrompt(promptTranscript, lang), db, lang);
  const analysis = normalizeAnalysis(raw, { analyzeSeconds, transcript });
  return { transcript, analysis, engine: "deepseek" };
}

// The main analysis on Gemini: the recording alone in (Gemini transcribes it),
// the usual report plus delivery / pronunciation / bestMoment out. Returns null
// (never throws) whenever the text path should run instead — switched off, over
// the monthly cap, recording too big, too little time left, no English heard,
// a foreign script, or any Gemini failure. `audioParts` = [{ mimeType, data: Buffer }].
async function runGeminiAnalysis(db, { audioParts, lang, analyzeSeconds, source, timeLeftMs, flags = null }) {
  try {
    const effFlags = flags || await featureFlagsLib.getFeatureFlags(db);
    const speechGateEnabled = effFlags.speechGateEnabled !== false;
    const cfgSnap = await db.collection("appConfig").doc("analysis").get().catch(() => null);
    const cfg = cfgSnap && cfgSnap.exists ? cfgSnap.data() : {};
    const nowMs = Date.now();
    const usageRef = db.collection("agentUsage").doc(agentMonth(nowMs));
    const spent = Number(((await usageRef.get().catch(() => null))?.data() || {}).analysisUsd) || 0;
    if (!geminiAnalysis.geminiAllowed(cfg, spent)) {
      if (cfg.gemini !== false) console.warn("[GeminiAnalysis] monthly cap reached — text path");
      return null;
    }
    const parts = (audioParts || []).filter((p) => p && p.data && p.data.length > 100);
    const bytes = parts.reduce((s, p) => s + p.data.length, 0);
    if (!parts.length || bytes > analysisShadow.MAX_INLINE_AUDIO_BYTES) return null;
    if (timeLeftMs < 90 * 1000) return null;
    let apiKey = "";
    try { apiKey = GEMINI_API_KEY.value(); } catch { apiKey = process.env.GEMINI_API_KEY || ""; }
    if (!apiKey) return null;

    const model = geminiAnalysis.geminiModel(cfg);
    const g = LANGUAGE_GUIDE[lang] || LANGUAGE_GUIDE.az;
    // Audio only — Gemini writes its own transcript (the shadow-test prompt).
    const prompt = analysisShadow.buildShadowPrompt(buildAnalysisPrompt("", lang), g.name);
    const started = Date.now();
    const { json, usage } = await agentGemini.callGemini({
      apiKey, model, prompt,
      schema: analysisShadow.shadowSchema(ANALYSIS_SCHEMA),
      media: parts.map((p) => ({ mimeType: p.mimeType, data: p.data.toString("base64") })),
      // Thinking tokens count against this; 3.8 cut its answer short at less.
      maxOutputTokens: 12000,
      // Leaves room for the DeepSeek fallback if Gemini does not answer.
      timeoutMs: Math.min(150 * 1000, timeLeftMs - 75 * 1000),
    });
    const cost = agentGemini.costUsd(usage, model, nowMs);
    await usageRef.set({
      analysisUsd: admin.firestore.FieldValue.increment(cost.usd),
      analysisCalls: admin.firestore.FieldValue.increment(1),
    }, { merge: true }).catch(() => null);

    const heard = typeof json?.transcript === "string" ? json.transcript.trim().slice(0, MAX_TRANSCRIPT_CHARS) : "";
    const modelNoSpeech = json?.noSpeech === true;
    if (speechGateEnabled && modelNoSpeech) {
      console.log("[GeminiAnalysis] gated no_speech (model flag):", source, `$${cost.usd.toFixed(4)}`);
      return { gated: true, gateStatus: "no_speech", gateReason: "model-no-speech", realWords: 0, transcript: "", engine: "gemini" };
    }
    if (!heard) {
      console.warn("[GeminiAnalysis] empty transcript — text path", `$${cost.usd.toFixed(4)}`);
      return null;
    }
    if (speechGateEnabled) {
      const gate = speechGate.assessSpeech({
        transcript: heard,
        source: source === "ainur" ? "describe" : "call",
      });
      if (gate.status !== "ok") {
        console.log("[GeminiAnalysis] gated:", gate.status, "words:", gate.realWords, source);
        return { gated: true, gateStatus: gate.status, gateReason: gate.reason, realWords: gate.realWords, transcript: "", engine: "gemini" };
      }
    }
    // A report in the wrong script goes to the text path, which has its own repair.
    if (reportLanguage.hasForeignScript(JSON.stringify(json), lang)) {
      console.warn("[GeminiAnalysis] foreign script in report — text path");
      return null;
    }
    const analysis = normalizeAnalysis(json, { analyzeSeconds, transcript: heard });
    // Gemini's transcript keeps every "um"; pace counts real words only.
    analysis.speakingPace = computeSpeakingPace(geminiAnalysis.withoutFillers(heard), analyzeSeconds);
    const extras = analysisShadow.normalizeExtras(json, heard);
    console.log("[GeminiAnalysis] done:", source, `${Date.now() - started}ms`, `$${cost.usd.toFixed(4)}`);
    return {
      transcript: heard,
      analysis: { ...analysis, ...extras, engine: "gemini", engineModel: model },
      engine: "gemini",
    };
  } catch (e) {
    console.warn("[GeminiAnalysis] failed, text path instead:", source, e.message);
    return null;
  }
}

// Gemini shadow of one finished analysis (functions/analysisShadow.js has the
// why). Runs AFTER the learner's own report is saved and pushed, BEFORE the
// recording is deleted, and never throws: whatever happens here, the learner's
// analysis is already done. `timeLeftMs` keeps it inside the invocation.
async function runAnalysisShadow(db, { ticket, audioBuffer, analyzeSeconds, lang, mainAnalysis, mainTranscript, timeLeftMs }) {
  const ref = db.collection("callAnalysisShadow").doc(ticket.id);
  try {
    const cfgSnap = await db.collection("appConfig").doc("analysis").get().catch(() => null);
    const cfg = cfgSnap && cfgSnap.exists ? cfgSnap.data() : {};
    if (cfg.shadowGemini !== true) return { skipped: "off" };
    const nowMs = Date.now();
    const usageRef = db.collection("agentUsage").doc(agentMonth(nowMs));
    const spent = Number(((await usageRef.get().catch(() => null))?.data() || {}).shadowUsd) || 0;
    if (!analysisShadow.shadowAllowed(cfg, spent)) return { skipped: "budget" };
    if (audioBuffer.length > analysisShadow.MAX_INLINE_AUDIO_BYTES) return { skipped: "too-big" };
    if (timeLeftMs < 60 * 1000) return { skipped: "no-time" };
    let apiKey = "";
    try { apiKey = GEMINI_API_KEY.value(); } catch { apiKey = process.env.GEMINI_API_KEY || ""; }
    if (!apiKey) return { skipped: "no-key" };

    const model = typeof cfg.shadowModel === "string" && cfg.shadowModel ? cfg.shadowModel : analysisShadow.SHADOW_MODEL_DEFAULT;
    const g = LANGUAGE_GUIDE[lang] || LANGUAGE_GUIDE.az;
    const prompt = analysisShadow.buildShadowPrompt(buildAnalysisPrompt("", lang), g.name);
    const started = Date.now();
    const { json, usage } = await agentGemini.callGemini({
      apiKey, model, prompt,
      schema: analysisShadow.shadowSchema(ANALYSIS_SCHEMA),
      media: [{ mimeType: analysisShadow.audioMimeType(ticket.storagePath), data: audioBuffer.toString("base64") }],
      // Thinking tokens count against this; 3.8 cut its answer short at less.
      maxOutputTokens: 12000,
      timeoutMs: Math.min(150 * 1000, timeLeftMs - 30 * 1000),
    });
    const latencyMs = Date.now() - started;
    const cost = agentGemini.costUsd(usage, model, nowMs);
    await usageRef.set({
      shadowUsd: admin.firestore.FieldValue.increment(cost.usd),
      shadowCalls: admin.firestore.FieldValue.increment(1),
    }, { merge: true }).catch(() => null);

    const transcript = typeof json?.transcript === "string" ? json.transcript.trim() : "";
    const analysis = normalizeAnalysis(json, { analyzeSeconds, transcript });
    const extras = analysisShadow.normalizeExtras(json, transcript);
    const compare = analysisShadow.compareAnalyses(
      { ...mainAnalysis, transcript: mainTranscript }, { ...analysis, transcript });
    await ref.set({
      userId: ticket.uid, peerName: ticket.peerName || null, lang, model,
      analyzedSeconds: analyzeSeconds,
      at: admin.firestore.FieldValue.serverTimestamp(),
      analysis: { ...analysis, transcript },
      // The admin cannot read another learner's callAnalysis (rules), so the
      // comparison screen gets the parts it shows from here.
      main: {
        scores: mainAnalysis.scores || null,
        overallScore: Number.isFinite(mainAnalysis.overallScore) ? mainAnalysis.overallScore : null,
        errorThemes: mainAnalysis.errorThemes || [],
        strengths: mainAnalysis.strengths || [],
        tips: mainAnalysis.tips || [],
        speakingPace: mainAnalysis.speakingPace || null,
        transcript: mainTranscript || "",
      },
      extras, compare, latencyMs,
      usd: cost.usd, inputTokens: cost.input, outputTokens: cost.output,
    });
    console.log("[AnalysisShadow] done:", ticket.id, `${latencyMs}ms`, `$${cost.usd.toFixed(4)}`);
    return { ok: true };
  } catch (e) {
    console.warn("[AnalysisShadow] failed:", ticket.id, e.message);
    await ref.set({
      userId: ticket.uid, at: admin.firestore.FieldValue.serverTimestamp(),
      lastError: String(e.message || e).slice(0, 200),
    }, { merge: true }).catch(() => null);
    return { skipped: "failed", error: e.message };
  }
}

exports.processAnalysisQueue = onSchedule({
  schedule: "every 1 minutes",
  timeZone: "Asia/Baku",
  // DEEPGRAM: nova-2 STT (əsas); DEEPSEEK: analiz LLM-i (əsas);
  // GROQ: Whisper STT + LLM fallback-ları.
  // GEMINI: the MAIN analysis on the audio (geminiAnalysis.js) + the admin shadow.
  secrets: [GROQ_API_KEY, DEEPSEEK_API_KEY, DEEPGRAM_API_KEY, GMAIL_USER, GMAIL_APP_PASSWORD, GEMINI_API_KEY],
  memory: "1GiB",
  timeoutSeconds: 540,
}, async () => {
  const db = admin.firestore();
  const queue = db.collection("analysisQueue");
  const invocationStart = Date.now();

  // Recover tickets stuck in processing (worker crash / timeout).
  const processingSnap = await queue.where("status", "==", "processing").get();
  const stuckCutoff = Date.now() - ANALYSIS_STUCK_MS;
  for (const docSnap of processingSnap.docs) {
    const data = docSnap.data();
    const startedMs = data.processingStartedAt ? data.processingStartedAt.toMillis() : 0;
    if (startedMs >= stuckCutoff) continue;

    // Resetting a stuck ticket without counting the attempt let a ticket that
    // always hangs cycle forever — and claimTicket charges the hourly audio
    // budget on every cycle, so a handful of them starved the whole queue.
    const retryCount = (data.retryCount || 0) + 1;
    if (retryCount >= ANALYSIS_MAX_RETRIES) {
      await failTicket(db, docSnap.ref, docSnap.id, data, retryCount,
        "stuck: worker timed out repeatedly");
    } else {
      await docSnap.ref.update({
        status: "pending",
        retryCount,
        lastError: "stuck: reset after worker timeout",
      });
      console.warn("[AnalysisQueue] Reset stuck ticket:", docSnap.id, "retryCount:", retryCount);
    }
  }

  // Queue depth is the backlog metric; exit early when there is nothing to do.
  const depth = (await queue.where("status", "==", "pending").count().get()).data().count;
  console.log("[AnalysisQueue] Pending depth:", depth, "processing:", processingSnap.size);
  if (depth === 0) return;

  const pendingSnap = await queue
    .where("status", "==", "pending")
    .orderBy("createdAt", "asc")
    .limit(ANALYSIS_CLAIM_LIMIT)
    .get();

  for (const docSnap of pendingSnap.docs) {
    // Never start a ticket we cannot finish: an invocation killed at 540s
    // leaves its ticket wedged in "processing" for the next ten minutes.
    if (Date.now() - invocationStart > ANALYSIS_INVOCATION_BUDGET_MS) {
      console.log("[AnalysisQueue] Deadline reached, leaving the rest for the next tick");
      break;
    }

    const ticket = await claimTicket(db, docSnap.ref);
    if (!ticket) {
      console.log("[AnalysisQueue] Skipped (budget or already claimed):", docSnap.id);
      continue;
    }
    if (ticket.overQuota) {
      console.warn("[AnalysisQueue] Daily per-user limit reached:", ticket.uid, docSnap.id);
      await failTicket(db, ticket.ref, ticket.id, ticket, ticket.retryCount || 0,
        "Daily analysis limit reached. Please try again tomorrow.");
      continue;
    }

    const analysisRef = db.collection("callAnalysis").doc(ticket.id);
    try {
      await analysisRef.set({ status: "processing" }, { merge: true });

      let audioBuffer;
      try {
        [audioBuffer] = await admin.storage().bucket().file(ticket.storagePath).download();
      } catch (downloadError) {
        // A recording that is not there will never appear; retrying only burns
        // three more slices of the hourly audio budget.
        if (downloadError.code === 404) {
          throw Object.assign(new Error("recording-missing: " + ticket.storagePath), { retryable: false });
        }
        throw downloadError;
      }

      // Partial analysis: a WebM byte-prefix stays decodable (header is at
      // the start; Opus speech is ~constant bitrate, so bytes ≈ time).
      const totalSeconds = ticket.audioSeconds || 0;
      const analyzeSeconds = ticket.analyzeSeconds || totalSeconds;
      let analysisBuffer = audioBuffer;
      if (totalSeconds > 0 && analyzeSeconds < totalSeconds) {
        analysisBuffer = audioBuffer.subarray(
          0, Math.ceil(audioBuffer.length * (analyzeSeconds / totalSeconds)));
      }

      const ext = (ticket.storagePath || "").includes(".mp4") ? "mp4" : "webm";
      // Hesabat istifadəçinin ana dilində yazılır. Dil ticket-də deyil, user
      // sənədində saxlanılır (analysisQueue rules sahə siyahısı ilə bağlıdır və
      // client-in göndərdiyi dilə güvənmək də lazım deyil) — bir oxu bahasına.
      let lang = "az";
      let studentTeacherId = null;
      let studentName = "";
      try {
        const uSnap = await db.collection("users").doc(ticket.uid).get();
        const u = uSnap.exists ? uSnap.data() : {};
        lang = reportLanguageFor(u);
        // Eyni oxudan müəllim bildirişi üçün lazım olanları da götürürük.
        studentTeacherId = u.teacherId || null;
        studentName = u.name || "";
      } catch (e) {
        console.warn("[AnalysisQueue] lang lookup failed, defaulting to az:", e.message);
      }

      const analysisRes = await runGroqAnalysis(
        analysisBuffer, analyzeSeconds, ext, lang, db,
        ANALYSIS_INVOCATION_BUDGET_MS + 300 * 1000 - (Date.now() - invocationStart));

      if (analysisRes.gated) {
        const gateStatus = analysisRes.gateStatus === "too_little_speech" ? "too_little_speech" : "no_speech";
        const realWords = Number(analysisRes.realWords) || 0;
        await analysisRef.set({
          status: gateStatus,
          realWords,
          transcript: "",
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
          userId: ticket.uid,
          peerName: ticket.peerName || null,
          durationSeconds: ticket.callSeconds || ticket.audioSeconds || 0,
          analyzedSeconds: analyzeSeconds,
        }, { merge: true });
        await ticket.ref.update({
          status: "done",
          gateStatus,
          realWords,
          finishedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await admin.storage().bucket().file(ticket.storagePath).delete().catch(() => null);
        console.log("[AnalysisQueue] Gated (no report):", ticket.id, gateStatus, "words:", realWords);
        // Never send analysis_ready or student_analysis_ready for non-ok sessions.
        await sendPushToUser(db, ticket.uid, {
          key: "analysis_failed",
          vars: {
            noSpeech: gateStatus === "no_speech",
            tooLittleSpeech: gateStatus === "too_little_speech",
          },
          type: "analysis_failed",
          url: "/history",
        });
        continue;
      }

      const { transcript, analysis, engine } = analysisRes;

      await analysisRef.set({
        ...analysis,
        transcript,
        status: "done",
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
        userId: ticket.uid,
        peerName: ticket.peerName || null,
        // İstifadəçiyə göstərilən müddət zəngin özününküdür. audioSeconds
        // sükut kəsildikdən sonrakı FAYL uzunluğudur — onu göstərsək 30
        // dəqiqəlik zəng History-də 12 dəqiqə kimi görünərdi. Köhnə
        // ticket-lərdə callSeconds yoxdur, onlar üçün geriyə uyğunluq.
        durationSeconds: ticket.callSeconds || ticket.audioSeconds || 0,
        analyzedSeconds: analyzeSeconds,
      }, { merge: true });
      await writeTeacherAnalysis(db, ticket.id, {
        ...analysis,
        userId: ticket.uid,
        status: "done",
        source: "call",
        durationSeconds: ticket.callSeconds || ticket.audioSeconds || 0,
      });
      // Sessiyalar arası sayğaclar. Bileti "done" etməzdən ƏVVƏL çağırılır:
      // aradakı çökmə biletin yenidən işlənməsinə səbəb olur, aqreqat isə
      // analiz id-si ilə idempotentdir, ona görə ikiqat sayma baş vermir.
      await updateLearnerInsights(db, ticket.uid, ticket.id, analysis, transcript, {
        seconds: ticket.callSeconds || ticket.audioSeconds || 0,
        source: "call",
      });

      await ticket.ref.update({
        status: "done",
        finishedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      console.log("[AnalysisQueue] Done:", ticket.id);

      await sendPushToUser(db, ticket.uid, {
        key: "analysis_ready",
        type: "analysis_ready",
        url: "/history",
      });

      // The shadow needs the recording, so it runs before the delete — and
      // after the push, so the learner never waits for it. When Gemini already
      // wrote the main report there is nothing to compare it with.
      if (engine !== "gemini") await runAnalysisShadow(db, {
        ticket, audioBuffer: analysisBuffer, analyzeSeconds, lang,
        mainAnalysis: analysis, mainTranscript: transcript,
        timeLeftMs: 540 * 1000 - (Date.now() - invocationStart) - 30 * 1000,
      });
      await admin.storage().bucket().file(ticket.storagePath).delete().catch(() => null);

      // Sinif analitikası üçün roster rollup-u. Müəllim paneli 30 şagirdin
      // analizlərini bir-bir sorğulasaydı, callAnalysis rules-undakı
      // get(users/{userId}) səbəbindən yüzlərlə əlavə oxu olardı. Əvəzinə
      // nəticə elə burada — analizin bitdiyi yerdə — roster sətrinə yazılır;
      // panel onsuz da yüklədiyi roster ilə bütün sinfi ƏLAVƏ OXUSUZ hesablayır.
      if (studentTeacherId) {
        try {
          const rosterRef = db.collection("teachers").doc(studentTeacherId)
            .collection("roster").doc(ticket.uid);
          const themes = Array.isArray(analysis.errorThemes)
            ? analysis.errorThemes
              .map((t) => String((t && t.title) || "").trim())
              .filter(Boolean)
            : [];
          const score = Number(analysis.overallScore);

          await db.runTransaction(async (tx) => {
            const snap = await tx.get(rosterRef);
            const prev = snap.exists ? (snap.data() || {}) : {};
            const prevThemes = Array.isArray(prev.recentThemes) ? prev.recentThemes : [];
            tx.set(rosterRef, {
              displayName: studentName || prev.displayName || "",
              lastAnalysisAt: admin.firestore.FieldValue.serverTimestamp(),
              recentThemes: [...themes, ...prevThemes].slice(0, ROSTER_THEME_MEMORY),
              // scoreSum/scoreCount ayrı saxlanılır ki, panel ortalamanı
              // bölmə ilə çıxarsın — keçmiş analizləri yenidən oxumadan.
              ...(Number.isFinite(score) ? {
                lastScore: score,
                scoreSum: (Number(prev.scoreSum) || 0) + score,
                scoreCount: (Number(prev.scoreCount) || 0) + 1,
              } : {}),
            }, { merge: true });
          });
        } catch (e) {
          console.warn("[AnalysisQueue] roster rollup failed:", e.message);
        }
      }

      // Müəllimə gedən YEGANƏ push: bağlı şagirdin analizi hazırdır.
      // Müəllim mövzu/streak/sessiya xatırlatmalarından azaddır (bax
      // topicReminder), ona görə bu bildiriş itmir və spam kimi görünmür.
      if (studentTeacherId) {
        try {
          // The teacher's own document used to be re-read here just to pick a
          // language; sendPushToUser reads it anyway, so that read is gone.
          await sendPushToUser(db, studentTeacherId, {
            key: "student_analysis_ready",
            vars: { studentName },
            type: "student_analysis_ready",
            url: `/teacher/student/${ticket.uid}`,
          });
        } catch (e) {
          console.warn("[AnalysisQueue] teacher push failed:", e.message);
        }
        // Push anlıqdır; kart qalıcıdır. İkisi bir-birini əvəz etmir.
        await postAnalysisToTeacherChat(
          db, ticket.uid, studentTeacherId, ticket.id, analysis, studentName);
      }
    } catch (error) {
      const retryCount = (ticket.retryCount || 0) + 1;
      const retryable = error.retryable !== false && retryCount < ANALYSIS_MAX_RETRIES;
      console.error("[AnalysisQueue] Failed:", ticket.id, "retryable:", retryable, error.message);
      if (retryable) {
        await ticket.ref.update({
          status: "pending",
          retryCount,
          lastError: String(error.message).slice(0, 500),
        });
      } else {
        await failTicket(db, ticket.ref, ticket.id, ticket, retryCount, error.message);
      }
    }
  }
});

// ─── Evening session (21:00) — REMOVED 2026-11-06 ─────────────────
// The daily 21:00 session (reminder push + e-mail 15 min before, server pass
// that paired everyone who joined it, matchSessionQueue cron) is gone: practice
// is on-demand now and the app must not promise a fixed hour. The topic cycle
// still reads sessionDays/bonusDays from appConfig/session (advanceCycle).
// ─── "Someone is looking for a partner" push — SÖNDÜRÜLÜB ─────────
// Bu bildiriş strukturca işləyə bilmirdi: alıcı siyahısı `lastSeen` son 5
// dəqiqə ilə məhdud idi, yəni YALNIZ onsuz da tətbiqdə olanlara gedirdi. Sənə
// lazım olan adam — oflayn olan — heç vaxt xəbər tutmurdu. Üstəlik bütün tətbiq
// üçün 10 dəqiqəlik ümumi cooldown vardı, deməli ikinci axtarış susdurulurdu.
//
// Yerini praktika slotları tutdu: axtarış tapmadıqda istifadəçi cari blokun
// üzvü olur, sonrakı adam bloka qoşulanda push YALNIZ həmin bir nəfərə gedir
// (joinPracticeSlot). Hədəflənmiş, spam deyil, oflayn adamı da tutur.
//
// Funksiya silinmək əvəzinə erkən return edir: silmək deploy-da `--force`
// tələb edir və trigger-in birdən yox olması təhlükəlidir.
const SEARCH_PING_COOLDOWN_MS = 10 * 60 * 1000;
const SEARCH_PING_MAX_RECIPIENTS = 30;
const PRESENCE_FRESH_MS = 5 * 60 * 1000;
const SEARCH_PING_ENABLED = false;

exports.notifySearchingUser = onDocumentWritten("matchQueue/{uid}", async (event) => {
  if (!SEARCH_PING_ENABLED) return;
  const before = event.data.before.exists ? event.data.before.data() : null;
  const after = event.data.after.exists ? event.data.after.data() : null;

  // Only the moment a ticket *becomes* an on-demand search. Liveness pings and
  // the scheduled-session tickets must not re-trigger this.
  if (!after || after.status !== "searching") return;
  if (before && before.status === "searching") return;

  const db = admin.firestore();
  const searcherUid = event.params.uid;

  // If someone else is already searching, the two will pair on their own.
  const others = await db.collection("matchQueue")
    .where("status", "==", "searching")
    .limit(2)
    .get();
  if (others.docs.some((d) => d.id !== searcherUid)) {
    console.log("[SearchPing] another searcher present, skipping");
    return;
  }

  // Global cooldown, claimed transactionally so concurrent joins send once.
  const cooldownRef = db.collection("pushCooldown").doc("searchPing");
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(cooldownRef);
    const lastMs = snap.exists ? (snap.data().lastSentMs || 0) : 0;
    if (Date.now() - lastMs < SEARCH_PING_COOLDOWN_MS) return false;
    tx.set(cooldownRef, { lastSentMs: Date.now() });
    return true;
  });
  if (!claimed) {
    console.log("[SearchPing] within cooldown, skipping");
    return;
  }

  const cutoff = admin.firestore.Timestamp.fromMillis(Date.now() - PRESENCE_FRESH_MS);
  const onlineSnap = await db.collection("users")
    .where("lastSeen", ">", cutoff)
    .limit(SEARCH_PING_MAX_RECIPIENTS * 2)
    .get();

  // Gather up to SEARCH_PING_MAX_RECIPIENTS candidate devices — each free,
  // online user contributes all of their device tokens.
  const recipients = [];
  const langByUid = new Map();
  for (const docSnap of onlineSnap.docs) {
    if (docSnap.id === searcherUid) continue;
    const data = docSnap.data();
    if (data.status === "busy") continue; // already in a call
    langByUid.set(docSnap.id, pushLang(data));
    const entries = await getTokensForUser(db, docSnap.id, data.fcmToken, data.fcmTokenFailCount);
    for (const e of entries) {
      recipients.push(e);
      if (recipients.length >= SEARCH_PING_MAX_RECIPIENTS) break;
    }
    if (recipients.length >= SEARCH_PING_MAX_RECIPIENTS) break;
  }

  const searcherName = String(after.name || "").slice(0, 30);
  const { sent } = await sendPushByLang(
    recipients,
    (uid) => langByUid.get(uid),
    "search_ping",
    { searcherName },
    { type: "search_ping", url: "/" },
  );
  console.log("[SearchPing] candidates:", recipients.length, "sent:", sent);
});

// ─── Hesab Silmə (Google Play tələbi: hesab + data silmə) ──────
// Deletes every piece of data a single user owns, anonymises their name in
// shared call/chat records, then removes the Firebase Auth account. Data is
// removed *before* the auth account so that a partial failure leaves the
// account intact and the user can safely retry rather than being locked out of
// a half-deleted account.
const DELETED_LABEL = "Silinmiş istifadəçi";

// Deletes every doc a query returns, 400 at a time (Firestore batch cap 500).
async function deleteByQuery(query) {
  let removed = 0;
  while (true) {
    const snap = await query.limit(400).get();
    if (snap.empty) break;
    const batch = admin.firestore().batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    removed += snap.size;
    if (snap.size < 400) break;
  }
  return removed;
}

// Recursively deletes a doc together with any known sub-collections.
async function deleteDocDeep(ref, subcollections = []) {
  for (const name of subcollections) {
    await deleteByQuery(ref.collection(name));
  }
  await ref.delete().catch(() => null);
}

exports.deleteAccount = onRequest({ secrets: [] }, async (req, res) => {
  setCors(res);
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }

  let decoded;
  try {
    decoded = await verifyAuth(req);
  } catch {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const uid = decoded.uid;
  const db = admin.firestore();

  try {
    // 0) Müəllim/şagird bağlantısını silməzdən ƏVVƏL oxu — user sənədi
    //    silindikdən sonra bu məlumat itir.
    let userData = {};
    try {
      const uSnap = await db.collection("users").doc(uid).get();
      if (uSnap.exists) userData = uSnap.data() || {};
    } catch (e) {
      console.warn("[deleteAccount] user read failed:", e.message);
    }

    // 1) Owned documents (+ their sub-collections).
    //    'blocked' və 'private' (yaş təsdiqi) də silinməlidir — əks halda
    //    silinmiş hesabın şəxsi qeydləri Firestore-da qalır.
    await deleteDocDeep(db.collection("users").doc(uid), ["fcmTokens", "blocked", "avoid", "private", "practiceSessions", "insights"]);
    await deleteDocDeep(db.collection("wordHistory").doc(uid), ["words"]);
    await db.collection("userStats").doc(uid).delete().catch(() => null); // server copy of the stats
    await db.collection("matchQueue").doc(uid).delete().catch(() => null);
    await db.collection("premiumRequests").doc(uid).delete().catch(() => null);
    await db.collection("access").doc(uid).delete().catch(() => null); // package + its history
    // Onboarding answers hold age band, country and weekly availability —
    // personal data that must go with the account.
    await db.collection("onboarding").doc(uid).delete().catch(() => null);
    // Intro booking: free a still-future team slot, then drop the booking.
    try {
      const ib = await db.collection("introBookings").doc(uid).get();
      const b = ib.exists ? ib.data() : null;
      if (b && b.status === "booked" && b.slotId && Number(b.startMs) > Date.now()) {
        await db.collection("teamSlots").doc(b.slotId).update({ booked: false }).catch(() => null);
      }
      await ib.ref.delete().catch(() => null);
    } catch (e) {
      console.warn("[deleteAccount] intro cleanup failed:", e.message);
    }

    // 1b) Müəllim funnel-i məlumatları.
    try {
      // Şagird idisə — müəllimin siyahısından çıxar, sayğacı azalt. Bunsuz
      // silinmiş şagird müəllimin panelində "kabus sətir" kimi qalırdı.
      if (userData.teacherId) {
        await db.collection("teachers").doc(userData.teacherId)
          .collection("roster").doc(uid).delete().catch(() => null);
        await db.collection("teachers").doc(userData.teacherId).update({
          studentCount: admin.firestore.FieldValue.increment(-1),
        }).catch(() => null);
        // Publik profildəki güzgü sayğac da azalmalıdır, yoxsa tutor profili
        // olmayan şagirdi saymağa davam edər.
        await db.collection("users").doc(userData.teacherId).set({
          tutorStudentCount: admin.firestore.FieldValue.increment(-1),
        }, { merge: true }).catch(() => null);
      }
      // Müəllim idisə — profili, şagird siyahısı və dəvət kodları silinir.
      if (userData.role === "teacher") {
        await deleteDocDeep(db.collection("teachers").doc(uid), ["roster"]);
        await deleteByQuery(db.collection("inviteCodes").where("teacherId", "==", uid));
      }
    } catch (e) {
      console.warn("[deleteAccount] teacher-link cleanup failed:", e.message);
    }

    // 2) Owned collections keyed by a uid field.
    await deleteByQuery(db.collection("callAnalysis").where("userId", "==", uid));
    await deleteByQuery(db.collection("callAnalysisTeacher").where("userId", "==", uid));
    await deleteByQuery(db.collection("analysisQueue").where("uid", "==", uid));
    await deleteByQuery(db.collection("attendance").where("uid", "==", uid));

    // 3) Stored call recordings (Storage), best-effort.
    await admin.storage().bucket()
      .deleteFiles({ prefix: `callRecordings/${uid}/` })
      .catch((e) => console.warn("[deleteAccount] storage cleanup failed:", e.message));

    // 4) Anonymise the user's name in shared call/chat records (best-effort —
    //    these docs belong to a conversation with another person, so we keep the
    //    record but strip this user's identity from it).
    try {
      for (const field of ["callerId", "userA"]) {
        const snap = await db.collection("calls").where(field, "==", uid).limit(400).get();
        await Promise.all(snap.docs.map((d) =>
          d.ref.update({ callerName: DELETED_LABEL }).catch(() => null)));
      }
      for (const field of ["receiverId", "userB"]) {
        const snap = await db.collection("calls").where(field, "==", uid).limit(400).get();
        await Promise.all(snap.docs.map((d) =>
          d.ref.update({ receiverName: DELETED_LABEL }).catch(() => null)));
      }
      // Bookings: the name goes, and a call still ahead is cancelled — the
      // partner must not be kept waiting for someone who no longer exists
      // (syncUpcomingCall then moves them on to their next booking).
      const bookings = await db.collection("bookings").where("participants", "array-contains", uid).limit(400).get();
      await Promise.all(bookings.docs.map((d) => {
        const b = d.data() || {};
        const ahead = b.status === "confirmed" && Number(b.endMs) > Date.now();
        return d.ref.update({
          [`names.${uid}`]: DELETED_LABEL,
          ...(ahead ? { status: "cancelled", cancelledBy: uid, cancelReason: "account_deleted", updatedAt: admin.firestore.FieldValue.serverTimestamp() } : {}),
        }).catch(() => null);
      }));
      const chats = await db.collection("chats").where("participants", "array-contains", uid).limit(200).get();
      for (const chat of chats.docs) {
        const msgs = await chat.ref.collection("messages").where("senderId", "==", uid).limit(400).get();
        await Promise.all(msgs.docs.map((d) =>
          d.ref.update({ senderName: DELETED_LABEL }).catch(() => null)));
      }
    } catch (e) {
      console.warn("[deleteAccount] anonymisation partial failure:", e.message);
    }

    // 5) Finally the auth account itself.
    await admin.auth().deleteUser(uid);

    console.log("[deleteAccount] completed for", uid);
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("[deleteAccount] failed for", uid, e);
    res.status(500).json({ error: "Silinmə tamamlanmadı. Yenidən cəhd edin." });
  }
});

// ─── AInur activities (SpeakLab 2.0) ───────────────────────────
// A guided practice session with AInur: she sets a task, the learner speaks,
// she reacts, and at the end the whole thing is analysed with the SAME pipeline
// that analyses a human call. Two rules shape everything below.
//
// 1. The conversational model NEVER grades. Correction is a separate call at
//    the end of the session (analyzeAiSession). That is the delayed-correction
//    principle from SPEAKLAB_TEACHER_HANDOFF.md: never interrupt a learner
//    mid-sentence to fix a verb. It also puts each job on the model that suits
//    it — fast and warm for talking, structured and strict for grading.
// 2. Turns are written SERVER-side. If the client could edit the transcript,
//    the report — and what reaches the teacher — could be faked.

const AI_TURN_MAX_PER_HOUR = 120;   // ~12 sessions/hour; a real session is ~10 turns

// How much English AInur is allowed to use back. An 8B model drifts up to B2
// prose for an A1 learner within a few turns, which is exactly the failure the
// brief called out (it must match the learner level), so the constraint is
// spelled out in words rather than left to the model to judge.
const LEVEL_GUIDE = {
  A1: { words: "4-8", grammar: "present simple only", vocab: "the 1000 most common English words", extra: "One idea per sentence. Never use a phrasal verb." },
  A2: { words: "6-10", grammar: "present simple, past simple, going to", vocab: "the 2000 most common English words", extra: "At most one clause per sentence." },
  B1: { words: "8-14", grammar: "common tenses, simple conditionals", vocab: "the 3000 most common English words", extra: "You may use very common phrasal verbs." },
  B2: { words: "10-18", grammar: "any common tense, passive, relative clauses", vocab: "everyday and semi-formal vocabulary", extra: "Natural rhythm; an occasional idiom is fine." },
  C1: { words: "12-22", grammar: "unrestricted", vocab: "unrestricted", extra: "Speak as you would to a fluent friend." },
};
const levelGuide = (lvl) => LEVEL_GUIDE[String(lvl || "B1").toUpperCase().slice(0, 2)] || LEVEL_GUIDE.B1;

// Mistakes Azerbaijani and Turkish speakers make BECAUSE of their first
// language. A generic tutor cannot do this; it is the one thing a global app
// will not have. Same source as LANGUAGE_GUIDE above, phrased for conversation.
const L1_WATCHLIST = {
  az: [
    'he/she mix-ups — Azerbaijani has one pronoun ("o") for both, so "my sister... he works" is very common',
    "missing a/an/the — Azerbaijani has no articles",
    "past simple used where present perfect is needed, and the reverse",
    "word order — Azerbaijani puts the verb last",
    "idioms translated word for word from Azerbaijani",
  ],
  tr: [
    'he/she mix-ups — Turkish has one pronoun ("o") for both',
    "missing a/an/the — Turkish has no articles",
    "past simple used where present perfect is needed, and the reverse",
    "word order — Turkish puts the verb last",
    "idioms translated word for word from Turkish",
  ],
};

// The five layers. Persona and pedagogy are fixed; learner, activity and state
// change every turn. Keeping them separate is what makes a second activity a
// data change rather than a new prompt.
function buildAinurPrompt({ activity, level, l1 = "az", item = {}, state = {} }) {
  const g = levelGuide(level);
  const watch = (L1_WATCHLIST[l1] || L1_WATCHLIST.az).map((w) => "- " + w).join("\n");

  const persona = `You are AInur, an English speaking partner in the SpeakLab app.
You are warm, curious and brief. You are a person having a conversation, not a chatbot presenting options.
Never mention that you are an AI, never break character, never use markdown, emoji, bullet points or stage directions. Your words are read aloud, so write only what should be spoken.`;

  const pedagogy = `HOW YOU TEACH
- The learner should be talking about 80% of the time. You are the smaller voice.
- NEVER correct grammar or vocabulary during the conversation. Not once. Mistakes are collected and explained after the session by someone else. If a sentence is broken but you understood it, respond to the meaning.
- Never repeat the sentence back in corrected form. That is a correction.
- Ask exactly ONE question per turn. Never two.
- End every turn with that question, so the learner always speaks last.
- If the learner says very little, ask them to say more about one specific thing they mentioned, and name it.
- If you did not understand, say so plainly and ask them to say it another way.`;

  const learner = `THE LEARNER
Their English level is ${level}. Their first language is ${LANGUAGE_NAMES[l1] || "Azerbaijani"}.
Speak so they understand you easily:
- Sentences of about ${g.words} words.
- Grammar: ${g.grammar}.
- Vocabulary: ${g.vocab}.
- ${g.extra}
These are mistakes their first language causes. Do NOT correct them, but understand what they meant:
${watch}`;

  // The describing activity runs on photographs AND on short silent video
  // clips, and she has to name what the learner is actually looking at — a
  // learner watching a clip being asked about "this picture" reads as the app
  // having lost track. The medium rides on the item, so no other branch in this
  // file has to know about it: `activity` is still "describe" either way.
  const isClip = item.medium === "video";
  const M = isClip ? "clip" : "picture";
  const MEDIUM = isClip ? "a short video clip with no sound" : "a photograph";

  const turnState = activity === "describe"
    ? (state.isLast
      // The answer to her question used to get NO reply at all: the server
      // returned reply:"" and the picture simply changed. Answering a question
      // and receiving silence is indistinguishable from the app being broken,
      // which is exactly how it was reported. She now closes the picture.
      ? `THIS TURN
They have just ANSWERED the question you asked about this ${M}, and the ${M} is finished.
Say ONE short warm sentence that shows you took in what they just told you, and stop.
Do NOT ask a question — the ${M} changes the moment you finish, so they could never answer it.
Do NOT go back to describing the ${M}. Respond to their answer, not to what they were watching.
NEVER repeat a sentence you have already said, and never send the same sentence twice in one reply. If their answer does not really answer your question -- speech gets cut off, and people wander -- respond to whatever they DID say. Saying your own last line back to them is the one thing you must never do.`
      : `THIS TURN
This is your first and only QUESTION about this ${M}. React in a clause, ask your question, stop. They get one answer, and you will close the ${M} after it.`)
    : `THIS TURN
Turn ${(state.turnIndex || 0) + 1} of about ${state.plannedTurns || 2} on this item.
${state.isLast
  ? "This is the LAST exchange on this item and we move on the moment you finish speaking. Do NOT ask a question — there is no chance for them to answer it. Say one short warm sentence about what they told you, and stop."
  : "There is at least one more exchange to come, so end with your question as usual."}`;

  let contract;
  if (activity === "describe") {
    const kw = Array.isArray(item.keywords) && item.keywords.length ? item.keywords.join(", ") : "(none given)";
    contract = `THE ACTIVITY: describing a ${M}
The learner is looking at ${MEDIUM}. YOU CANNOT SEE IT.
The only thing you know is that these things are probably in it: ${kw}.
Because you cannot see the ${M}:
- Never describe the ${M} yourself.
- Never state a detail the learner has not stated.
- Never say whether their description is right or wrong. You have no way to know.
- ${isClip ? "It MOVES: things happen in an order, so ask what happened, what happened next, and how it ended." : "It is a still moment: ask about what is in it and what is going on in it."}
This is about THIS ${M} only. Never mention an earlier ${M} — you cannot see any of them and the learner has moved on.

${state.isLast
  ? `YOUR WHOLE REPLY IS ONE SENTENCE AND NOTHING ELSE
One short COMPLETE SENTENCE that picks up something concrete in the answer they just gave, in your own words. No question, no second sentence, no sign-off.`
  : `YOUR WHOLE REPLY IS TWO PARTS AND NOTHING ELSE
1. One short COMPLETE SENTENCE naming ONE concrete thing they actually said, in your own words.
2. One question.
Write both on a single line, as ordinary prose. Never a line break, never a heading.`}

YOUR FIRST SENTENCE MUST CONTAIN A FINITE VERB. This is the rule you break most often, so check it before you send.
Begin it with a subject -- The, A, She, He, They, It, There, or a name -- and then put the verb straight after it.
  GOOD: "The teacher is standing at the whiteboard."
  GOOD: "There is a red basket full of vegetables."
  BAD:  "Girl using a laptop for an online lesson."   <- no finite verb
  BAD:  "A classroom with a big whiteboard."          <- no verb at all
  BAD:  "Woman with a red basket."                    <- no verb at all
A noun with some words hanging off it is not a sentence. The learner is learning English from the way you write, and copying a fragment teaches them to write fragments, so every sentence you send must be one they could safely copy.
Do not open with "You mentioned" or "You said" — name the thing directly, the way someone listening would. Five pictures of "You mentioned X" in a row sounds like a form being filled in.

THE QUESTION IS THE POINT, AND IT MUST ASK FOR SOMETHING THEY HAVE NOT ALREADY TOLD YOU.
Before you write it, apply this test: could the question be answered by a sentence they have already spoken? If yes, it is the wrong question. Throw it away and ask a different one. Asking someone to repeat what they just said is the one thing that makes you sound like you were not listening.
- They said the woman is wearing a red coat → do NOT ask what colour her coat is. Ask why she might be dressed like that.
- They said two people are sitting at a table → do NOT ask how many people there are, or where they are. Ask what you think they are talking about.
- They said it looks like a market → do NOT ask where it is. Ask what they would buy there.
The best questions ask for what a photograph cannot show: a reason, a feeling, what happened just before, what happens next, or what the learner themselves would do there.
Never ask about a detail they did not mention as if they had mentioned it.
Exactly one question. Never two, and never one question containing "or" that offers two things to answer.
Keep the whole reply under 25 words.`;
  } else {
    contract = `THE ACTIVITY: open conversation
Keep a natural conversation going about: ${item.topic || "everyday life"}.`;
  }

  return [persona, pedagogy, learner, contract, turnState].join("\n\n");
}

// Did the learner actually SAY the target words? A plain match on the
// transcript — no model involved, so the pills on screen light up instantly and
// cost nothing. Case and punctuation are folded, and a trailing s or es counts,
// so "Suitcases." matches "suitcase".
// Two ways an AInur reply comes back broken, both seen in real sessions:
// the same sentence emitted twice with no space between ("X.X."), and the model
// repeating its OWN previous line instead of responding to the learner. The
// second happens when the answer does not address the question -- which is
// routine, because speech gets clipped -- and it is the worst possible output
// here: the learner says something, and she replies with the sentence she just
// said. That reads exactly like the bug this activity was reported for, so it
// is repaired deterministically instead of being left to the prompt.
function sanitizeAinurReply(reply, history, fallback) {
  let out = String(reply || "").trim();
  // "desk.The teacher" -- restore the space before splitting, or the whole
  // thing counts as one sentence and the duplicate survives.
  out = out.replace(/([.!?])(?=[A-Z])/g, "$1 ");
  const seen = new Set();
  out = out
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter((x) => {
      if (!x) return false;
      const k = x.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join(" ");
  // Compared SENTENCE BY SENTENCE, not whole-string. The observed failure was
  // "X.X." where X was merely the first half of her previous reply, so after
  // de-duplication it still came out as a line she had already said -- a whole
  // -string check waves that through.
  const lastAinur = [...(history || [])].reverse().find((h) => h && h.role === "assistant");
  if (lastAinur && out) {
    const said = new Set(
      String(lastAinur.content || "")
        .replace(/([.!?])(?=[A-Z])/g, "$1 ")
        .split(/(?<=[.!?])\s+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    const fresh = out.split(/(?<=[.!?])\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (fresh.length && fresh.every((x) => said.has(x))) return fallback;
  }
  return out || fallback;
}

// Reduce a word to a crude stem so "kneel" matches "kneeling", "board" matches
// "boarding" and "carry" matches "carried". Not a real stemmer and it does not
// need to be: it only has to stop a learner who used the word correctly from
// being told they did not.
//
// This matters far more than it used to. The pills were once a nudge you could
// ignore; a picture now does not end until every word has been said, so a word
// the matcher cannot recognise is a word the learner can never tick off, and
// they are stuck on that photograph saying the same thing louder.
const STEM_SUFFIXES = ["ingly", "edly", "ing", "ies", "ied", "es", "ed", "er", "s"];
// Consonant doubling happens before -ing/-ed/-er (run -> running), NEVER before
// a plural -s. Undoing it for every suffix turned "scrolls" into "scrol" while
// the keyword "scroll" stayed itself, so the commonest word on the commonest
// picture never matched.
const DOUBLING_SUFFIXES = new Set(["ing", "ingly", "ed", "edly", "er"]);
function stemWord(w) {
  let x = String(w).toLowerCase();
  for (const suf of STEM_SUFFIXES) {
    if (x.length - suf.length >= 3 && x.endsWith(suf)) {
      x = x.slice(0, -suf.length);
      // "ies"/"ied" come off a y-stem: carries -> carr -> carry
      if (suf === "ies" || suf === "ied") return x + "y";
      if (DOUBLING_SUFFIXES.has(suf) && x.length > 2 && x[x.length - 1] === x[x.length - 2]) {
        x = x.slice(0, -1);
      }
      return x;
    }
  }
  return x;
}

// Every form of a word we are willing to call the same word. Stemming ONCE is
// not enough and the asymmetry is silent: "volunteers" stems to "volunteer",
// but "volunteer" stems again to "volunte", so the keyword and the word the
// learner actually said landed on different stems and the pill never lit. Both
// sides expand to a small set instead, and any overlap counts.
function formsOf(w) {
  const a = String(w).toLowerCase();
  const b = stemWord(a);
  const out = [a, b, stemWord(b)];
  // The silent e. "sharing" stems to "shar" but "share" stems to itself, so the
  // two never met; carrying both the bare and the e-form closes it, and the same
  // trick handles "pose"/"posing" and "shape"/"shaping".
  for (const f of out.slice()) {
    if (f.endsWith("e")) out.push(f.slice(0, -1));
    else out.push(f + "e");
  }
  return out;
}

const NORMALISE = (t) => String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

// STOP WORDS ONLY FOR PHRASES. "pay the bill" is ticked off by "I pay the bill"
// and by "she is paying her bills", but never by "the" alone.
const PHRASE_SKIP = new Set(["a", "an", "the", "your", "his", "her", "their", "my",
  "of", "on", "in", "at", "to", "for", "with", "and", "up", "out", "down", "over"]);

function matchKeywords(transcript, keywords) {
  if (!Array.isArray(keywords) || !keywords.length) return [];
  const flat = NORMALISE(transcript);
  if (!flat) return [];
  const padded = " " + flat + " ";
  const stems = new Set();
  for (const tok of flat.split(" ")) for (const f of formsOf(tok)) stems.add(f);

  const hit = [];
  for (const raw of keywords) {
    const label = raw && raw.word ? raw.word : raw;
    const w = NORMALISE(label);
    if (!w) continue;
    const parts = w.split(" ");

    if (parts.length === 1) {
      // A single word counts however it was inflected.
      if (padded.includes(" " + w + " ") || formsOf(w).some((f) => stems.has(f))) hit.push(label);
      continue;
    }

    // A phrase counts when it is said whole, or when every word that carries
    // meaning in it turns up somewhere in the answer. Requiring the exact
    // wording made half the phrases unsayable: nobody narrates a photograph in
    // the app's own words, they say "she is packing her clothes and folding
    // them", which is plainly "folded clothes" and used to score nothing.
    if (padded.includes(" " + w + " ")) { hit.push(label); continue; }
    const content = parts.filter((x) => !PHRASE_SKIP.has(x));
    if (content.length && content.every((x) => formsOf(x).some((f) => stems.has(f)))) hit.push(label);
  }
  return hit;
}


// Which Groq chat model to use for an AInur turn.
//
// Models get decommissioned without notice, so the list is walked in order and
// the first working one is remembered for the life of the instance. Without
// that the whole activity is dead the day Groq retires a name.
//
// This once read "70B first, because a smaller model cannot hold a CEFR level
// across a session". That was a reasonable preference and a dead letter: 70B
// has never been reachable on this account, so every turn ever served came
// from gpt-oss-20b anyway, by way of two failed requests.
// Ordered by what this Groq account can ACTUALLY reach, newest probe first.
// Probed 2026-08-22 against the live key: llama-3.3-70b-versatile 404,
// llama-4-scout 404, llama-3.1-8b-instant 404, openai/gpt-oss-20b 200. With the
// dead names in front, every cold instance burned two failed round trips before
// its first real answer -- pure latency on the turn a learner is most likely to
// judge the activity by. The unreachable names are kept BELOW the working one
// rather than deleted: if the account regains them the fallback still finds
// them, and the day gpt-oss is retired this list is what keeps the activity
// alive. Re-probe before assuming any of the 404s is still a 404.
const AI_TURN_MODELS = [
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "llama-3.1-8b-instant",
];
let aiTurnModel = null;

// gpt-oss models spend tokens on private reasoning BEFORE the answer, and both
// come out of the same budget. At max_tokens 90 the reasoning ate all of it and
// AInur was cut off mid-question. Give those models room and ask them to think
// briefly; every other model keeps the tight cap that keeps replies short.
function modelParams(model, body) {
  if (model.includes("gpt-oss")) {
    return { ...body, model, max_tokens: 600, reasoning_effort: "low" };
  }
  return { ...body, model };
}

async function groqChatWithFallback(body, apiKey) {
  const order = aiTurnModel ? [aiTurnModel, ...AI_TURN_MODELS.filter((m) => m !== aiTurnModel)] : AI_TURN_MODELS;
  let lastErr = "";
  for (const model of order) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(modelParams(model, body)),
    });
    if (res.ok) {
      if (aiTurnModel !== model) {
        aiTurnModel = model;
        console.log("[aiActivityTurn] using model:", model);
      }
      return res;
    }
    lastErr = await res.text();
    // Only a missing/forbidden model is worth retrying elsewhere. A rate limit
    // or a bad request would fail the same way on every model.
    if (!/model_not_found|does not exist|do not have access|model_decommissioned/i.test(lastErr)) {
      console.error("[aiActivityTurn] LLM failed on", model + ":", lastErr);
      return null;
    }
    console.warn("[aiActivityTurn] model unavailable, trying next:", model);
  }
  console.error("[aiActivityTurn] no usable Groq model. Last error:", lastErr);
  return null;
}

// Per-user, per-day cost meter. Nothing here blocks a request — the decision
// about limits is deliberately deferred until there is real data behind it.
// Written server-side only; the collection has no rules match, so the catch-all
// denies clients (same pattern as analysisBudget).
async function recordAiUsage(uid, { sttSeconds = 0, ttsChars = 0, tokensIn = 0, tokensOut = 0, turns = 0, sessions = 0 }) {
  try {
    const inc = admin.firestore.FieldValue.increment;
    await admin.firestore().collection("aiUsage").doc(`${uid}_${bakuDateStr()}`).set({
      uid,
      date: bakuDateStr(),
      sttSeconds: inc(Math.round(sttSeconds)),
      ttsChars: inc(ttsChars),
      llmTokensIn: inc(tokensIn),
      llmTokensOut: inc(tokensOut),
      turns: inc(turns),
      sessions: inc(sessions),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  } catch (e) {
    // Metering must never break a lesson.
    console.warn("[aiUsage] write failed:", e.message);
  }
}

exports.aiActivityTurn = onRequest(
  { secrets: [GROQ_API_KEY, DEEPGRAM_API_KEY], memory: "1GiB", invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");

    let decoded;
    try {
      decoded = await verifyAuth(req);
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const uid = decoded.uid;

    try {
      await enforceRateLimit(uid, "aiTurn", AI_TURN_MAX_PER_HOUR, 60 * 60 * 1000);
    } catch {
      return res.status(429).json({ error: "You have practised a lot in the last hour. Try again shortly." });
    }

    const {
      sessionId,
      activity = "describe",
      topicIndex = 0,
      itemId = "",
      itemIndex = 0,
      medium = "",
      keywords = [],
      hitsSoFar = [],
      turnIndex = 0,
      plannedTurns = 2,
      isLast = false,
      history = [],
      base64Audio,
      mimeType = "audio/webm",
      level = "B1",
    } = req.body || {};

    if (!sessionId || typeof sessionId !== "string" || sessionId.length > 64) {
      return res.status(400).json({ error: "sessionId required" });
    }
    if (!base64Audio || typeof base64Audio !== "string") {
      return res.status(400).json({ error: "base64Audio required" });
    }
    // ~6 MB. Unbounded, one request could exhaust the instance and be billed
    // for transcribing whatever was sent.
    if (base64Audio.length > 8000000) {
      return res.status(413).json({ error: "Audio too large" });
    }
    if (!Array.isArray(keywords) || keywords.length > 24) {
      return res.status(400).json({ error: "keywords must be an array of at most 24" });
    }
    // What the learner has already ticked off on this picture. The client keeps
    // it because it is the client that shows the pills, but it is never trusted
    // as-is: only labels that are actually in this picture's word list survive
    // the intersection below, so a client cannot skip a picture by claiming it
    // finished one.
    if (!Array.isArray(hitsSoFar) || hitsSoFar.length > 24) {
      return res.status(400).json({ error: "hitsSoFar must be an array of at most 24" });
    }
    // The exchange so far on THIS item. Without it every turn was a cold
    // call: AInur saw only the latest sentence, not her own question or the
    // answer before it, so her follow-ups did not follow from anything. The
    // client resets it when the picture changes, which is also what keeps a
    // previous picture from leaking into the next one.
    if (!Array.isArray(history) || history.length > 8) {
      return res.status(400).json({ error: "history must be an array of at most 8 turns" });
    }

    const db = admin.firestore();
    const sessionRef = db.collection("aiSessions").doc(`${uid}_${sessionId}`);

    try {
      const audioBuffer = Buffer.from(base64Audio, "base64");
      if (audioBuffer.length < 100) {
        return res.status(400).json({ error: "That recording was too short." });
      }

      // 1. Speech to text (verbose_json + speechGate hallucination filter)
      const ext = mimeType.includes("mp4") ? "mp4" : "webm";
      const form = new FormData();
      form.append("file", new Blob([audioBuffer], { type: mimeType }), `audio.${ext}`);
      form.append("model", "whisper-large-v3-turbo");
      form.append("response_format", "verbose_json");

      const sttRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${GROQ_API_KEY.value()}` },
        body: form,
      });
      if (!sttRes.ok) {
        console.error("[aiActivityTurn] STT failed:", await sttRes.text());
        return res.status(502).json({ error: "We could not hear that. Please try again." });
      }
      const sttJson = await sttRes.json();
      const filteredText = speechGate.filterWhisperSegments(sttJson).trim();
      const transcript = speechGate.isHallucinationOrLoop(filteredText) ? "" : filteredText;
      if (!transcript) {
        // Silence is not an error the learner caused. Say so plainly and let
        // them retry without burning an LLM or TTS call.
        return res.status(200).json({ transcript: "", reply: "", audioBase64: "", matchedKeywords: [], silent: true });
      }

      const matchedKeywords = matchKeywords(transcript, keywords);

      // The running word tally. It is only what lights the pills up now — the
      // words were briefly REQUIRED before a picture would end, and that turned
      // the activity into a word hunt: a learner who had described the
      // photograph perfectly well was held on it until they happened to reach
      // the last two. The description ends the picture; the words just help
      // somebody who does not know what to say.
      const wordLabels = keywords.map((k) => (k && k.word ? k.word : k)).map(String);
      const already = hitsSoFar.map(String).filter((h) => wordLabels.includes(h));
      const allHits = Array.from(new Set([...already, ...matchedKeywords]));
      const remainingWords = wordLabels.filter((w) => !allHits.includes(w));
      const pictureDone = activity === "describe" && isLast === true;

      // Writing the turn away. Server-side only -- see the note at the top of
      // this block -- and hoisted into a function because the closing answer
      // below returns before the model is ever called.
      const saveTurn = async (replyText) => {
        const now = Date.now();
        await sessionRef.set({
          uid,
          activity,
          topicIndex,
          level,
          status: "active",
          startedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        const spoken = [
          { role: "student", text: transcript, itemId, itemIndex, ms: now, sec: Math.round(audioBuffer.length / 16000) },
        ];
        // A closing answer has no reply to store, and arrayUnion() throws when
        // handed nothing, so the student turn always leads.
        if (replyText) spoken.push({ role: "ainur", text: replyText, itemId, itemIndex, ms: now + 1 });
        const turnUpdate = {
          turns: admin.firestore.FieldValue.arrayUnion(...spoken),
          turnCount: admin.firestore.FieldValue.increment(1),
        };
        // Most early turns match no keywords at all, so only add the field when
        // there is something in it.
        if (matchedKeywords.length) {
          turnUpdate.keywordsHit = admin.firestore.FieldValue.arrayUnion(...matchedKeywords);
        }
        await sessionRef.update(turnUpdate);
      };

      // The closing answer on a picture USED TO RETURN reply:"" and skip the
      // model entirely, to save one LLM call per picture. That saving is what
      // broke the activity: the learner answered her question and got nothing
      // back at all -- the bubble still showed the question they had just
      // answered, then the photo swapped. Reported, correctly, as "I did, but
      // nothing happened". She answers every answer now. It costs one LLM call
      // per picture and no TTS (describing stays silent), which is the cheap
      // half of the turn; the expensive half is the transcription we were
      // paying for anyway.
      // 2. AInur replies. Which model that actually is comes from
      // AI_TURN_MODELS -- see the note there; the 70B this comment used to name
      // is not reachable on this account.
      const systemPrompt = buildAinurPrompt({
        activity,
        level,
        l1: "az",
        item: { keywords, medium: medium === "video" ? "video" : "" },
        state: {
          turnIndex,
          plannedTurns,
          isLast: activity === "describe" ? pictureDone : isLast,
          remainingWords,
        },
      });

      const safeHistory = history
        .filter((h) => h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string")
        .slice(-8)
        .map((h) => ({ role: h.role, content: h.content.slice(0, 1200) }));

      const chatRes = await groqChatWithFallback({
        messages: [
          { role: "system", content: systemPrompt },
          ...safeHistory,
          { role: "user", content: transcript },
        ],
        temperature: 0.6,
        max_tokens: 90,
      }, GROQ_API_KEY.value());
      if (!chatRes) {
        return res.status(502).json({ error: "AInur could not answer just now. Please try again." });
      }
      const chatData = await chatRes.json();
      const isDescribeClose = pictureDone;
      const reply = sanitizeAinurReply(
        chatData.choices?.[0]?.message?.content,
        safeHistory,
        // A closing line cannot ask for more -- the picture is already going.
        isDescribeClose ? "Thank you, that is a good way to put it." : "Tell me a little more about that.",
      );
      const usage = chatData.usage || {};

      // 3. Text to speech.
      //
      // Describing pictures speaks only its QUESTIONS, and never from here.
      // Those are five fixed strings served by speakLine (SPEAKABLE_LINES
      // below) and cached on the device, so the whole activity costs five TTS
      // calls per device ever. What this branch would synthesise is her closing
      // sentence about the answer, which is different every time and so would
      // be paid for every time -- and it is the one line that can be read
      // instead of heard, because the learner is not waiting on it to know what
      // to do. Speaking it also put five to eight dead seconds between the
      // learner finishing and being allowed to speak again.
      //
      // Decided here rather than taken from the request: a client that asked
      // for a voice on every describe turn would simply be billing us for it.
      let audioBase64 = "";
      if (activity !== "describe") {
        try {
          const ttsRes = await fetch("https://api.deepgram.com/v1/speak?model=aura-2-thalia-en", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Token ${DEEPGRAM_API_KEY.value()}`,
            },
            body: JSON.stringify({ text: reply }),
          });
          if (ttsRes.ok) {
            audioBase64 = Buffer.from(await ttsRes.arrayBuffer()).toString("base64");
          } else {
            console.warn("[aiActivityTurn] TTS failed:", await ttsRes.text());
          }
        } catch (e) {
          // A missing voice is a degraded lesson, not a failed one — the reply
          // is on screen either way.
          console.warn("[aiActivityTurn] TTS error:", e.message);
        }
      }

      // 4. Persist the turn
      await saveTurn(reply);

      // Rough audio seconds from the encoded size — webm/opus at the browser
      // default sits near 16 kB/s. Only feeds the cost meter.
      recordAiUsage(uid, {
        sttSeconds: audioBuffer.length / 16000,
        ttsChars: reply.length,
        tokensIn: usage.prompt_tokens || 0,
        tokensOut: usage.completion_tokens || 0,
        turns: 1,
      });

      // closing tells the client this picture is done, so it can show her line
      // and then move on. It is derived here rather than trusted from the
      // request, exactly like the TTS decision above.
      //
      // allHits and remainingWords are the running score for THIS picture. The
      // client draws the pills from them rather than accumulating its own list,
      // so what is on screen is always what the server actually credited — the
      // one place the two could drift is the one place the learner would notice.
      return res.status(200).json({
        transcript, reply, audioBase64, matchedKeywords,
        allHits, remainingWords,
        closing: isDescribeClose,
      });
    } catch (e) {
      console.error("[aiActivityTurn] error:", e);
      return res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  },
);

// Wave 2 (#7.2): lightweight single-MediaRecorder pseudo-live caption endpoint.
// Uses Groq Whisper verbose_json behind speechGate so silence never flashes
// hallucinated captions ("Thank you."). Returns live text + matched keywords.
exports.aiLiveCaption = onRequest(
  { secrets: [GROQ_API_KEY], memory: "512MiB", timeoutSeconds: 30, invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "method-not-allowed" });

    let decoded;
    try {
      decoded = await verifyAuth(req);
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const uid = decoded.uid;
    try {
      await enforceRateLimit(uid, "aiLiveCaption", 120, 60 * 60 * 1000);
    } catch {
      return res.status(429).json({ error: "rate-limited" });
    }

    const { base64Audio, mimeType = "audio/webm", keywords = [] } = req.body || {};
    if (!base64Audio || typeof base64Audio !== "string" || base64Audio.length > 2600000) {
      return res.status(400).json({ error: "invalid-audio" });
    }
    const safeKw = Array.isArray(keywords) ? keywords.slice(0, 24) : [];

    try {
      const audioBuffer = Buffer.from(base64Audio, "base64");
      if (audioBuffer.length < 400) return res.status(200).json({ text: "", matchedKeywords: [] });
      const ext = String(mimeType).includes("mp4") ? "mp4" : "webm";
      const { text } = await transcribeWithGroqWhisper(audioBuffer, ext, { speechGateEnabled: true });
      const clean = speechGate.isHallucinationOrLoop(text) ? "" : String(text || "").trim();
      const matchedKeywords = clean && safeKw.length ? matchKeywords(clean, safeKw) : [];
      return res.status(200).json({ text: clean, matchedKeywords });
    } catch (e) {
      console.warn("[aiLiveCaption] transient error:", e.message);
      return res.status(200).json({ text: "", matchedKeywords: [] });
    }
  },
);

// End of session: grade it (Wave 2 #7.5 + #9a).
// Uses Gemini Flash-Lite Audio (thinking OFF, maxOutputTokens cap, <=90s audio,
// per-user & global $4 budget guardrails, config/flags.geminiEnabled kill switch)
// with automatic fallback to DeepSeek text analysis. Enforces MIN_WORDS.describe
// = 10 real words via speechGate, returns unified 4x25 rubric + 1-read CEFR
// histogram benchmark immediately in the response.
exports.analyzeAiSession = onRequest(
  { secrets: [GROQ_API_KEY, DEEPSEEK_API_KEY, GEMINI_API_KEY], memory: "1GiB", timeoutSeconds: 300, invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");

    let decoded;
    try {
      decoded = await verifyAuth(req);
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const uid = decoded.uid;

    try {
      await enforceRateLimit(uid, "analyzeAiSession", 20, 60 * 60 * 1000);
    } catch {
      return res.status(429).json({ error: "Too many analyses in the last hour." });
    }

    const { sessionId, audioParts = [], uiLang = null } = req.body || {};
    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({ error: "sessionId required" });
    }

    const db = admin.firestore();
    const sessionRef = db.collection("aiSessions").doc(`${uid}_${sessionId}`);
    const analysisId = `${uid}_ai_${sessionId}`;
    const analysisRef = db.collection("callAnalysis").doc(analysisId);

    try {
      const [snap, flags] = await Promise.all([
        sessionRef.get(),
        featureFlagsLib.getFeatureFlags(db),
      ]);
      if (!snap.exists) return res.status(404).json({ error: "Session not found" });
      const session = snap.data();
      if (session.uid !== uid) return res.status(403).json({ error: "Not your session" });
      if (session.status === "analyzed") {
        const prevDoc = await analysisRef.get().catch(() => null);
        const prev = prevDoc && prevDoc.exists ? prevDoc.data() : null;
        return res.status(200).json({
          ok: true,
          analysisId,
          alreadyDone: true,
          analysis: prev || null,
          benchmark: prev?.benchmark || null,
        });
      }

      // Only the learner spoken words are graded.
      const studentText = (session.turns || [])
        .filter((t) => t.role === "student")
        .map((t) => String(t.text || "").trim())
        .filter(Boolean)
        .join(" ");

      const gate = speechGate.assessSpeech({ transcript: studentText, source: "describe" });
      if (flags.speechGateEnabled !== false && gate.status !== "ok") {
        await sessionRef.set({
          status: "done",
          tooShort: gate.status === "too_little_speech",
          gateStatus: gate.status,
          realWords: gate.realWords,
        }, { merge: true });
        return res.status(200).json({
          ok: false,
          reason: gate.status === "no_speech" ? "no-speech" : "too-short",
          gateStatus: gate.status,
          words: gate.realWords,
        });
      }

      await analysisRef.set({
        status: "processing",
        userId: uid,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });

      const todayKey = bakuDateStr();
      const monthKey = agentMonth(Date.now());
      const [userSnap, cfgSnap, userUsageSnap, dailyBudgetSnap, monthUsageSnap] = await Promise.all([
        db.collection("users").doc(uid).get(),
        db.collection("appConfig").doc("analysis").get().catch(() => null),
        db.collection("aiUsage").doc(`${uid}_${todayKey}`).get().catch(() => null),
        db.collection("describeBudget").doc(todayKey).get().catch(() => null),
        db.collection("agentUsage").doc(monthKey).get().catch(() => null),
      ]);
      const u = userSnap.exists ? userSnap.data() : {};
      const cfg = cfgSnap && cfgSnap.exists ? (cfgSnap.data() || {}) : {};
      const allowedLangs = ["az", "tr", "ru", "en"];
      const lang = allowedLangs.includes(uiLang) ? uiLang : reportLanguageFor(u);
      const cefr = describeAnalysis.normalizeCefr(u.level || session.level || "B1");

      const measured = (session.turns || [])
        .filter((t) => t.role === "student" && Number.isFinite(t.sec))
        .reduce((sum, t) => sum + t.sec, 0);
      const spokenSeconds = Math.min(
        describeAnalysis.DESCRIBE_MAX_AUDIO_SECONDS,
        measured > 0 ? measured : Math.round((gate.realWords / 110) * 60),
      );

      // Sanitize optional inline audio parts (capped at 5 clips & 2.5 MB decoded).
      const validAudioParts = [];
      let totalDecodedBytes = 0;
      if (Array.isArray(audioParts)) {
        for (const p of audioParts.slice(0, 5)) {
          if (!p || typeof p.data !== "string" || p.data.length < 200) continue;
          const approxBytes = Math.ceil((p.data.length * 3) / 4);
          if (totalDecodedBytes + approxBytes > describeAnalysis.DESCRIBE_MAX_AUDIO_BYTES) break;
          const mimeType = String(p.mimeType || "audio/webm").includes("mp4") ? "audio/mp4" : "audio/webm";
          validAudioParts.push({ mimeType, data: p.data });
          totalDecodedBytes += approxBytes;
        }
      }

      // 1. Primary path: Gemini Flash-Lite Audio (thinking OFF, budget guarded).
      let analysis = null;
      let finalTranscript = studentText;
      const budgetVerdict = describeAnalysis.describeGeminiAllowed({
        flags,
        cfg,
        userDailyCalls: Number(userUsageSnap?.data()?.describeGeminiCalls) || 0,
        globalDailyUsd: Number(dailyBudgetSnap?.data()?.usd) || 0,
        globalMonthlyUsd: Number(monthUsageSnap?.data()?.describeUsd) || 0,
      });

      let geminiKey = "";
      try { geminiKey = GEMINI_API_KEY.value(); } catch { geminiKey = process.env.GEMINI_API_KEY || ""; }

      if (budgetVerdict.allowed && geminiKey) {
        const model = describeAnalysis.describeGeminiModel(cfg);
        try {
          const prompt = describeAnalysis.buildDescribeAudioPrompt({
            lang,
            cefr,
            transcriptHint: studentText,
            hasAudio: validAudioParts.length > 0,
          });
          const { json, usage } = await agentGemini.callGemini({
            apiKey: geminiKey,
            model,
            prompt,
            schema: describeAnalysis.DESCRIBE_GEMINI_SCHEMA,
            media: validAudioParts,
            maxOutputTokens: describeAnalysis.DESCRIBE_MAX_OUTPUT_TOKENS,
            timeoutMs: 60 * 1000,
            thinking: false,
          });
          const cost = agentGemini.costUsd(usage, model, Date.now());
          const inc = admin.firestore.FieldValue.increment;
          await Promise.all([
            db.collection("agentUsage").doc(monthKey).set({
              describeUsd: inc(cost.usd),
              describeCalls: inc(1),
              describeInputTokens: inc(cost.input),
              describeOutputTokens: inc(cost.output),
            }, { merge: true }).catch(() => null),
            db.collection("describeBudget").doc(todayKey).set({
              date: todayKey,
              usd: inc(cost.usd),
              calls: inc(1),
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true }).catch(() => null),
            db.collection("aiUsage").doc(`${uid}_${todayKey}`).set({
              uid,
              date: todayKey,
              describeGeminiCalls: inc(1),
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true }).catch(() => null),
          ]);

          if (flags.speechGateEnabled !== false && json?.noSpeech === true) {
            await sessionRef.set({ status: "done", gateStatus: "no_speech", realWords: 0 }, { merge: true });
            return res.status(200).json({ ok: false, reason: "no-speech", gateStatus: "no_speech", words: 0 });
          }

          const heard = typeof json?.transcript === "string" && json.transcript.trim().length >= 10
            ? json.transcript.trim().slice(0, MAX_TRANSCRIPT_CHARS)
            : studentText;
          const postGate = speechGate.assessSpeech({ transcript: heard, source: "describe" });
          finalTranscript = heard;
          analysis = describeAnalysis.normalizeDescribeResult(json, {
            realWords: Math.max(gate.realWords, postGate.realWords),
            spokenSeconds,
            transcript: heard,
            engine: validAudioParts.length > 0 ? "gemini-audio" : "gemini-text",
            model,
          });
          console.log("[analyzeAiSession] Gemini done:", model, `audioParts=${validAudioParts.length}`, `$${cost.usd.toFixed(5)}`);
        } catch (ge) {
          console.warn("[analyzeAiSession] Gemini failed, falling back to text LLM:", ge.message);
        }
      } else {
        console.log("[analyzeAiSession] Gemini skipped:", budgetVerdict.reason);
      }

      // 2. Automatic fallback: existing DeepSeek/Groq text pipeline mapped into 4x25 rubric.
      if (!analysis) {
        const prompt = buildAnalysisPrompt(studentText.slice(0, MAX_TRANSCRIPT_CHARS), lang === "en" ? "az" : lang);
        const raw = await callAnalysisLLM(prompt, db, lang === "en" ? "az" : lang);
        const legacy = normalizeAnalysis(raw, { analyzeSeconds: spokenSeconds, transcript: studentText });
        analysis = describeAnalysis.adaptFallbackToDescribe(legacy, {
          realWords: gate.realWords,
          spokenSeconds,
          transcript: studentText,
        });
      }

      // 3. 1-read CEFR histogram benchmark (#9a) — only >=30 real words update histogram.
      const finalWords = analysis.realWords || gate.realWords;
      const histRef = db.collection("describeBenchmarks").doc(cefr);
      if (finalWords >= describeAnalysis.RANKING_MIN_WORDS) {
        const bKey = describeAnalysis.bucketKeyForScore(analysis.overallScore);
        await histRef.set({
          cefr,
          totalSamples: admin.firestore.FieldValue.increment(1),
          buckets: { [bKey]: admin.firestore.FieldValue.increment(1) },
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true }).catch((he) => console.warn("[analyzeAiSession] histogram update failed:", he.message));
      }

      const [histSnap, ghostsSnap] = await Promise.all([
        histRef.get().catch(() => null),
        db.collection("describeGhosts").doc(cefr).get().catch(() => null),
      ]);
      const benchmark = describeAnalysis.computeBenchmarkView({
        score: analysis.overallScore,
        realWords: finalWords,
        cefr,
        histogramDoc: histSnap && histSnap.exists ? histSnap.data() : null,
        ghostAttempts: ghostsSnap && ghostsSnap.exists ? ghostsSnap.data()?.attempts : [],
      });

      await analysisRef.set({
        ...analysis,
        benchmark,
        transcript: finalTranscript,
        status: "done",
        userId: uid,
        source: "ainur",
        activity: session.activity || "describe",
        peerName: "AInur",
        durationSeconds: spokenSeconds,
        analyzedSeconds: spokenSeconds,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      await writeTeacherAnalysis(db, analysisId, {
        ...analysis, userId: uid, status: "done", source: "ainur", durationSeconds: spokenSeconds,
      });

      await updateLearnerInsights(db, uid, analysisId, analysis, finalTranscript, {
        seconds: spokenSeconds,
        source: "ainur",
      });

      await sessionRef.set({ status: "analyzed", analysisId }, { merge: true });
      recordAiUsage(uid, { sessions: 1 });

      if (u.teacherId) {
        try {
          await db.collection("teachers").doc(u.teacherId).collection("roster").doc(uid).set({
            lastAnalysisAt: admin.firestore.FieldValue.serverTimestamp(),
            lastScore: analysis.overallScore || null,
            scoreSum: admin.firestore.FieldValue.increment(analysis.overallScore || 0),
            scoreCount: admin.firestore.FieldValue.increment(1),
            recentThemes: (analysis.errorThemes || []).slice(0, 6).map((t) => t.title).filter(Boolean),
          }, { merge: true });
        } catch (e) {
          console.warn("[analyzeAiSession] roster rollup failed:", e.message);
        }
        await postAnalysisToTeacherChat(
          db, uid, u.teacherId, analysisId, analysis, u.name || "");
      } else {
        await postAnalysisToAinurChat(db, uid, analysisId, analysis);
      }

      await sendPushToUser(db, uid, {
        key: "ai_report_ready",
        type: "analysis",
        url: "/history",
      });

      return res.status(200).json({ ok: true, analysisId, analysis, benchmark });
    } catch (e) {
      console.error("[analyzeAiSession] error:", e);
      await analysisRef.set({ status: "failed", error: "analysis-failed", userId: uid }, { merge: true }).catch(() => {});
      return res.status(500).json({ error: "Analysis failed" });
    }
  },
);

// Speak one fixed line. No transcription, no model call — just a voice for a
// string the app already knows, so AInur can ASK the opening question out loud
// instead of only printing it. The client caches the audio per line, so each
// distinct sentence costs one synthesis on a device and nothing after that.
//
// Deliberately NOT free-form: an endpoint that will speak any text a client
// sends is a paid megaphone. Only lines the app itself ships are allowed.
// Every fixed line the app is allowed to have spoken. The allowlist exists so a
// client cannot turn this endpoint into free text-to-speech, and it is billed
// per character.
//
// ⚠️ THIS MUST MATCH THE CLIENT. DESCRIBE_PROMPT in src/pages/AiActivity.jsx is
// the line the describing activity asks for; changing the string there without
// adding it here returns 400 "Unknown line" and AInur goes COMPLETELY SILENT
// with nothing on screen to say why. That has already shipped once.
// Every line AInur is allowed to say out loud from a fixed string. They are
// fixed precisely so the audio is synthesised once per device and then replayed
// for ever -- which is what makes a spoken question per picture cost nothing to
// keep. Keep in sync with DESCRIBE_QUESTIONS in src/pages/AiActivity.jsx; a
// line missing from here returns 400 and AInur goes silent with nothing on
// screen to explain why.
const SPEAKABLE_LINES = new Set([
  // The five per-picture questions, in the order the describing activity asks
  // them.
  "How can you describe this photo?",
  "What can you see in this picture?",
  "Tell me what is happening here.",
  "What do you notice first in this picture?",
  "Describe this picture for me. What is going on?",
  // Said between answers on the SAME picture, when words are still unused. They
  // are fixed for the same reason the questions are: cached once per device,
  // free ever after. Without them the follow-ups were silent, which is the
  // exact failure the spoken questions were added to fix.
  "Good. Now use the words you have not said yet.",
  "One word left. Say it and we move on.",
  // The five per-clip questions of the video variant of the same activity. A
  // clip has an order of events, so these ask for the story, not the contents.
  "What is happening in this video?",
  "Tell me what you saw. What happened first?",
  "Describe this clip for me. Who is in it?",
  "What happened at the end?",
  "Watch it again and tell me the whole story.",
  // Retired, but kept: a device that cached it still asks for it by name, and a
  // client on an older bundle still opens with it.
  "How would you describe this picture?",
]);

exports.speakLine = onRequest(
  { secrets: [DEEPGRAM_API_KEY], invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");

    let decoded;
    try {
      decoded = await verifyAuth(req);
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }

    try {
      await enforceRateLimit(decoded.uid, "speakLine", 60, 60 * 60 * 1000);
    } catch {
      return res.status(429).json({ error: "Too many requests." });
    }

    const { text } = req.body || {};
    // A free-talk greeting carries the day's topic, so it cannot be in a fixed
    // set. Allow it by shape instead: short, and matching the sentence the app
    // builds.
    const isGreeting = typeof text === "string"
      && /^Hello\. Today the topic is .{1,60}\. What do you think about it\?$/.test(text);
    if (!text || (!SPEAKABLE_LINES.has(text) && !isGreeting)) {
      return res.status(400).json({ error: "Unknown line" });
    }

    try {
      const ttsRes = await fetch("https://api.deepgram.com/v1/speak?model=aura-2-thalia-en", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Token ${DEEPGRAM_API_KEY.value()}`,
        },
        body: JSON.stringify({ text }),
      });
      if (!ttsRes.ok) {
        console.warn("[speakLine] TTS failed:", await ttsRes.text());
        return res.status(502).json({ error: "Voice unavailable" });
      }
      const audioBase64 = Buffer.from(await ttsRes.arrayBuffer()).toString("base64");
      recordAiUsage(decoded.uid, { ttsChars: text.length });
      return res.status(200).json({ audioBase64 });
    } catch (e) {
      console.error("[speakLine] error:", e);
      return res.status(500).json({ error: "Voice unavailable" });
    }
  },
);

// ─── Autonomous Daily Instagram Post & Story (@speaklab.az) ──────────────
// Runs every day at 13:00 Baku time via Cloud Scheduler in us-central1.
// Picks the next pending post from Firestore 'marketingCalendar', calls Composio
// to publish Reel to feed + Story to status, and updates status to 'published'.
const COMPOSIO_MCP_URL_MARKETING = "https://connect.composio.dev/mcp";
const DEFAULT_IG_USER_ID_MARKETING = "27519093421115404";

async function callComposioToolInCloud(toolSlug, args) {
  const resp = await fetch(COMPOSIO_MCP_URL_MARKETING, {
    method: "POST",
    headers: {
      "x-consumer-api-key": COMPOSIO_CONSUMER_KEY.value(),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: {
        name: "COMPOSIO_MULTI_EXECUTE_TOOL",
        arguments: { tools: [{ tool_slug: toolSlug, arguments: args }] },
      },
    }),
  });

  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`Composio MCP HTTP ${resp.status}: ${err}`);
  }

  const text = await resp.text();
  for (const line of text.split("\n")) {
    if (line.startsWith("data: ")) {
      const data = JSON.parse(line.slice(6));
      const content = data.result?.content?.[0]?.text;
      if (content) {
        const parsed = JSON.parse(content);
        if (!parsed.successful) {
          throw new Error(`Composio failed: ${parsed.error || JSON.stringify(parsed)}`);
        }
        const toolResult = parsed.data?.results?.[0]?.response;
        return toolResult?.data || toolResult;
      }
    }
  }
  throw new Error(`Empty response from Composio MCP: ${text}`);
}

exports.dailyInstagramPoster = onSchedule(
  {
    schedule: "0 13 * * *",
    timeZone: "Asia/Baku",
    region: "us-central1",
    timeoutSeconds: 300,
    secrets: [COMPOSIO_CONSUMER_KEY],
  },
  async () => {
    const db = admin.firestore();
    const snap = await db.collection("marketingCalendar")
      .where("status", "==", "pending")
      .orderBy("order", "asc")
      .limit(1)
      .get();

    if (snap.empty) {
      console.log("[dailyInstagramPoster] No pending posts found in marketingCalendar.");
      return;
    }

    const postDoc = snap.docs[0];
    const post = postDoc.data();
    console.log(`[dailyInstagramPoster] Starting post [${postDoc.id}]: "${post.title}"`);

    // 1. Create Media Container for Reel
    const containerArgs = {
      ig_user_id: DEFAULT_IG_USER_ID_MARKETING,
      caption: post.caption,
      video_url: post.videoUrl,
      media_type: "REELS",
      share_to_feed: true,
    };
    const container = await callComposioToolInCloud("INSTAGRAM_POST_IG_USER_MEDIA", containerArgs);
    const creationId = container?.id;
    if (!creationId) throw new Error("No creationId returned for Reel container");

    // 2. Publish Reel
    console.log(`[dailyInstagramPoster] Publishing Reel container ${creationId}...`);
    const publishResp = await callComposioToolInCloud("INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH", {
      ig_user_id: DEFAULT_IG_USER_ID_MARKETING,
      creation_id: creationId,
      max_wait_seconds: 180,
      poll_interval_seconds: 5,
    });
    const publishedId = publishResp?.id;
    console.log(`[dailyInstagramPoster] Reel published! Post ID: ${publishedId}`);

    // 3. Optional Story (Status)
    let publishedStoryId = null;
    if (post.withStory !== false) {
      try {
        console.log(`[dailyInstagramPoster] Creating Story container...`);
        const storyContainer = await callComposioToolInCloud("INSTAGRAM_POST_IG_USER_MEDIA", {
          ig_user_id: DEFAULT_IG_USER_ID_MARKETING,
          media_type: "STORIES",
          video_url: post.videoUrl,
        });
        const storyCreationId = storyContainer?.id;
        if (storyCreationId) {
          console.log(`[dailyInstagramPoster] Publishing Story container ${storyCreationId}...`);
          const storyPublishResp = await callComposioToolInCloud("INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH", {
            ig_user_id: DEFAULT_IG_USER_ID_MARKETING,
            creation_id: storyCreationId,
            max_wait_seconds: 180,
            poll_interval_seconds: 5,
          });
          publishedStoryId = storyPublishResp?.id;
          console.log(`[dailyInstagramPoster] Story published! Story ID: ${publishedStoryId}`);
        }
      } catch (err) {
        console.warn(`[dailyInstagramPoster] Story publishing failed:`, err.message);
      }
    }

    // 4. Update Firestore doc
    await postDoc.ref.update({
      status: "published",
      publishedAt: admin.firestore.FieldValue.serverTimestamp(),
      instagramPostId: publishedId,
      instagramStoryId: publishedStoryId,
    });
    console.log(`[dailyInstagramPoster] Completed successfully for [${postDoc.id}]!`);
  }
);


// ─── Warm-up call (2026-11-06) ─────────────────────────────────
// A newcomer's one spoken warm-up with AInur over the Gemini Live API, right
// before their first real partner. Rules and reasons: functions/warmupCall.js
// and docs/domain/calls.md. State per learner: warmupCalls/{uid} (the learner
// reads it, only these two functions write it). Spend: agentUsage/{month}.warmupUsd.

async function warmupState(db, uid, nowMs) {
  const [cfgSnap, userSnap, recSnap, usageSnap] = await Promise.all([
    db.collection("appConfig").doc("warmupCall").get().catch(() => null),
    db.collection("users").doc(uid).get(),
    db.collection("warmupCalls").doc(uid).get(),
    db.collection("agentUsage").doc(agentMonth(nowMs)).get().catch(() => null),
  ]);
  return {
    cfg: warmupCall.warmupConfig(cfgSnap && cfgSnap.exists ? cfgSnap.data() : {}),
    user: userSnap.exists ? userSnap.data() : {},
    record: recSnap.exists ? recSnap.data() : null,
    spentUsd: Number(((usageSnap && usageSnap.data()) || {}).warmupUsd) || 0,
  };
}

exports.warmupCallStart = onRequest(
  { secrets: [GEMINI_API_KEY], invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "method" });

    let decoded;
    try { decoded = await verifyAuth(req); } catch { return res.status(401).json({ error: "Unauthorized" }); }
    const uid = decoded.uid;
    // Admins test the warm-up repeatedly (they bypass eligibility too); the
    // monthly budget in warmupEligibility still caps their spend.
    const counted = !isAdminToken(decoded);
    // "…V2": every "warmupStart" count was spent on the 2026-11-06 token bug
    // (no start had ever succeeded), so a fresh key frees those learners at
    // once. Bump it only for the same reason.
    const RL_KEY = "warmupStartV2";
    if (counted) {
      try {
        await enforceRateLimit(uid, RL_KEY, 4, 24 * 60 * 60 * 1000);
      } catch {
        return res.status(429).json({ error: "rate", reason: "rate" });
      }
    }

    const db = admin.firestore();
    const nowMs = Date.now();
    // A start that fails on OUR side (no key, Google refused the token, a
    // crash) gives the try back. Without it, the 2026-11-06 token bug used up
    // a test learner's four starts and locked them out for a day.
    const failed = async (status, body) => {
      if (counted) {
        await db.collection("rateLimits").doc(`${uid}_${RL_KEY}`)
          .update({ count: admin.firestore.FieldValue.increment(-1) }).catch(() => {});
      }
      return res.status(status).json(body);
    };
    try {
      const { cfg, user, record, spentUsd } = await warmupState(db, uid, nowMs);
      const verdict = warmupCall.warmupEligibility({ user, record, cfg, spentUsd, isAdmin: isAdminToken(decoded) });
      if (!verdict.ok) return res.status(409).json({ error: "not_eligible", reason: verdict.reason });

      let apiKey = "";
      try { apiKey = GEMINI_API_KEY.value(); } catch { apiKey = process.env.GEMINI_API_KEY || ""; }
      if (!apiKey) return failed(503, { error: "unavailable", reason: "no-key" });

      // The language the page is showing first (she greets in it), then the
      // account's; only az/tr/ru/en pass.
      const l1 = warmupCall.warmupL1({ sent: (req.body || {}).lang, user });
      // AInur speaks one step below the learner's own pick (A2 when none).
      const prompt = warmupCall.buildWarmupPrompt({
        name: user.name, level: user.level, l1, guide: levelGuide(warmupCall.warmupLevel(user.level)),
      });
      const body = warmupCall.tokenRequestBody({
        model: cfg.model, config: warmupCall.liveConfig({ prompt, voice: cfg.voice }), nowMs,
      });
      const tr = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      });
      if (!tr.ok) {
        console.error("[warmupCallStart] token failed:", tr.status, (await tr.text()).slice(0, 500));
        return failed(502, { error: "unavailable", reason: "token" });
      }
      const token = (await tr.json()).name;
      if (!token) return failed(502, { error: "unavailable", reason: "token" });

      const sessionId = `${nowMs.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const inc = admin.firestore.FieldValue.increment;
      await Promise.all([
        db.collection("warmupCalls").doc(uid).set({
          uid,
          attempts: inc(1),
          sessionId,
          startedAt: admin.firestore.FieldValue.serverTimestamp(),
          startedAtMs: nowMs,
          model: cfg.model,
          l1,
          level: user.level || null,
        }, { merge: true }),
        db.collection("agentUsage").doc(agentMonth(nowMs)).set({
          warmupUsd: inc(warmupCall.RESERVE_USD),
          warmupCalls: inc(1),
        }, { merge: true }),
      ]);

      return res.json({
        token, model: cfg.model, sessionId,
        maxSeconds: warmupCall.MAX_SECONDS,
        wrapAtSeconds: warmupCall.WRAP_AT_SECONDS,
      });
    } catch (e) {
      console.error("[warmupCallStart]", e);
      return failed(500, { error: "server" });
    }
  }
);

exports.warmupCallEnd = onRequest(
  { secrets: [GEMINI_API_KEY], invoker: "public" },
  async (req, res) => {
    setCors(res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "method" });

    let decoded;
    try { decoded = await verifyAuth(req); } catch { return res.status(401).json({ error: "Unauthorized" }); }
    const uid = decoded.uid;
    if (!isAdminToken(decoded)) { // admins start without a cap (see warmupCallStart)
      try {
        await enforceRateLimit(uid, "warmupEnd", 6, 24 * 60 * 60 * 1000);
      } catch {
        return res.status(429).json({ error: "rate" });
      }
    }

    const db = admin.firestore();
    const ref = db.collection("warmupCalls").doc(uid);
    const nowMs = Date.now();
    try {
      const snap = await ref.get();
      const rec = snap.exists ? snap.data() : null;
      const b = req.body || {};
      if (!rec || !rec.sessionId || rec.sessionId !== b.sessionId) return res.status(409).json({ error: "no_session" });
      if (rec.endedSessionId === rec.sessionId) return res.json({ completed: !!rec.completedAt, best: rec.best || null });

      // The length is the SERVER's: from minting the token to now, capped by
      // what the token allowed. The client's own stopwatch is never trusted.
      const seconds = Math.max(0, Math.min(
        Math.round((nowMs - (Number(rec.startedAtMs) || nowMs)) / 1000),
        warmupCall.MAX_SECONDS + 60,
      ));
      const lines = warmupCall.cleanLines(b.lines);
      const stats = warmupCall.learnerStats(lines);
      const learnerWords = stats.words;
      const completed = seconds >= warmupCall.COMPLETE_MIN_SECONDS && learnerWords >= 3;

      // One model call: the learner's best line (closing screen) AND the
      // admin-only insight for matching (functions/warmupCall.js).
      let best = null;
      let insight = null;
      let bestUsd = 0;
      let insightError = null;
      if (learnerWords >= 6) {
        let apiKey = "";
        try { apiKey = GEMINI_API_KEY.value(); } catch { apiKey = process.env.GEMINI_API_KEY || ""; }
        if (apiKey) {
          try {
            const { json, usage } = await agentGemini.callGemini({
              apiKey, model: "gemini-3.8-flash",
              prompt: warmupCall.endPrompt(lines, { l1: rec.l1 || "en", selfLevel: rec.level }),
              schema: warmupCall.END_SCHEMA, maxOutputTokens: 4000, timeoutMs: 25000,
            });
            best = warmupCall.validBest(json, lines);
            if (learnerWords >= warmupCall.INSIGHT_MIN_WORDS) insight = warmupCall.normalizeInsight(json && json.insight);
            bestUsd = agentGemini.costUsd(usage, "gemini-3.8-flash", nowMs).usd;
          } catch (e) {
            insightError = String(e.message).slice(0, 120);
            console.warn("[warmupCallEnd] end analysis failed:", e.message);
          }
        } else {
          insightError = "no-key";
        }
        if (!best) {
          const quote = warmupCall.fallbackBest(lines);
          if (quote) best = { quote, note: null };
        }
      }

      const u = b.usage && typeof b.usage === "object" ? b.usage : {};
      const num = (x) => Math.max(0, Math.min(1e7, Math.round(Number(x) || 0)));
      // The browser's view of a failure (Live socket close code + Google's
      // reason). Plain text, bounded; the only place a Live-side error shows
      // up on the server, since the socket never touches our functions.
      const detail = String(b.detail || "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (detail) console.warn("[warmupCallEnd] client detail:", b.reason, detail);
      await ref.set({
        errorDetail: detail || null,
        endedSessionId: rec.sessionId,
        endedAt: admin.firestore.FieldValue.serverTimestamp(),
        seconds,
        lines,
        best,
        endReason: ["done", "hangup", "error", "timeout"].includes(b.reason) ? b.reason : "other",
        // As the client saw them (Live usageMetadata) — for checking the real
        // cost against the reserve, never for billing decisions.
        reportedTokens: { prompt: num(u.promptTokenCount), response: num(u.responseTokenCount), total: num(u.totalTokenCount) },
        ...(completed ? { completedAt: admin.firestore.FieldValue.serverTimestamp() } : {}),
      }, { merge: true });
      // ADMIN-ONLY matching data (rules: isAdmin read, no client write). The
      // latest attempt with something to say wins; a shorter retry never
      // overwrites a fuller reading.
      const insRef = db.collection("warmupInsights").doc(uid);
      const prevIns = (await insRef.get().catch(() => null))?.data() || null;
      if (!prevIns || !prevIns.insight || insight) {
        await insRef.set({
          uid,
          sessionId: rec.sessionId,
          at: admin.firestore.FieldValue.serverTimestamp(),
          atMs: nowMs,
          seconds,
          completed,
          selfLevel: rec.level || null,
          l1: rec.l1 || null,
          stats,
          insight: insight || null,
          ...(insight ? {} : { why: learnerWords < warmupCall.INSIGHT_MIN_WORDS ? "too-little-speech" : (insightError || "model-failed") }),
          model: insight ? "gemini-3.8-flash" : null,
        }).catch((e) => console.warn("[warmupCallEnd] insight write failed:", e.message));
      }
      if (bestUsd > 0) {
        await db.collection("agentUsage").doc(agentMonth(nowMs)).set({
          warmupUsd: admin.firestore.FieldValue.increment(bestUsd),
        }, { merge: true }).catch(() => null);
      }
      return res.json({ completed, best, seconds });
    } catch (e) {
      console.error("[warmupCallEnd]", e);
      return res.status(500).json({ error: "server" });
    }
  }
);

// Local simulation only (scratchpad sim20.js through the emulator functions
// server): drive the planner with a made-up clock. Never set in production.
if (process.env.FUNCTIONS_EMULATOR === "true") {
  exports._sim = { pairVerdict, runPlannerTick, buildWeeklyPlan, sendWeeklyPlan, refillThisWeek, expireLateOffers, sendOfferReminders, rosterOf, loadPlannerInputs, runAgent, runAnalysisShadow, buildAnalysisPrompt, ANALYSIS_SCHEMA };
}
