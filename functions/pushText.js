// Push notification copy, per language.
//
// Every user-facing push used to be a hardcoded Azerbaijani string next to its
// call site. Turkish users — the second market — got Azerbaijani notifications
// even though their report language was already set to Turkish, and anyone on
// an English device got Azerbaijani too. The strings now live here, keyed, and
// the resolver picks the language from the user document.
//
// COST NOTE: resolving the language costs ZERO extra Firestore reads.
// sendPushToUser already fetches users/{uid} on every send (it needs the legacy
// fcmToken field), so the language comes off a document that was loaded anyway.
// Callers that already hold the user document (streakReminder, topicReminder)
// pass the resolved language in instead.

const SUPPORTED = ["az", "tr", "ru", "en"];
const DEFAULT_LANG = "az";

// Language of the notifications for one user, from their already-loaded doc.
//
//   appLanguage       — what the interface/device is in (az | tr | en)
//   preferredLanguage — the analysis-report language (az | tr only)
//
// appLanguage wins because it is the broader signal: someone can read their
// grammar feedback in Azerbaijani while their phone and the interface are in
// English. Falling back to preferredLanguage keeps every existing user — who
// has no appLanguage field yet — on the language they already chose.
function pushLang(userData) {
  const d = userData || {};
  if (SUPPORTED.includes(d.appLanguage)) return d.appLanguage;
  if (SUPPORTED.includes(d.preferredLanguage)) return d.preferredLanguage;
  return DEFAULT_LANG;
}

// ─── Time labels ────────────────────────────────────────────────
// "Bu gün 14:00" / "Bugün 14:00" / "Today 14:00", in the RECIPIENT's timezone.
//
// The schedule itself is absolute (slot.startMs), but the hour printed in a
// push has to match the hour the app prints on screen, and the app formats in
// the device's own zone. Without this, a user in Istanbul read "14:00" in the
// notification and "13:00" on the practice board for the very same call.
// users/{uid}.timeZone is written by the client (App.js) on sign-in; when it is
// missing we fall back to Baku, where the schedule is authored.
const TZ_FALLBACK = "Asia/Baku";
const DAY_MS = 24 * 60 * 60 * 1000;

const DAY_WORDS = {
  az: { today: "Bu gün", tomorrow: "Sabah" },
  tr: { today: "Bugün", tomorrow: "Yarın" },
  ru: { today: "Сегодня", tomorrow: "Завтра" },
  en: { today: "Today", tomorrow: "Tomorrow" },
};

function zonedFormat(ms, timeZone, opts) {
  try {
    return new Intl.DateTimeFormat(opts.locale, { timeZone, ...opts.fmt }).format(new Date(ms));
  } catch {
    // An unknown/garbage zone string must not kill the notification.
    return new Intl.DateTimeFormat(opts.locale, { timeZone: TZ_FALLBACK, ...opts.fmt }).format(new Date(ms));
  }
}

const zonedDateStr = (ms, tz) => zonedFormat(ms, tz, { locale: "en-CA", fmt: {} });
const zonedHour = (ms, tz) => zonedFormat(ms, tz, {
  locale: "en-GB", fmt: { hour: "2-digit", minute: "2-digit", hour12: false },
});

// `startMs` is the slot's absolute start; `timeZone` an IANA zone string.
function slotTimeLabel(startMs, lang, timeZone, nowMs = Date.now()) {
  const tz = timeZone || TZ_FALLBACK;
  const words = DAY_WORDS[lang] || DAY_WORDS[DEFAULT_LANG];
  const hh = zonedHour(startMs, tz);
  const day = zonedDateStr(startMs, tz);
  if (day === zonedDateStr(nowMs, tz)) return `${words.today} ${hh}`;
  if (day === zonedDateStr(nowMs + DAY_MS, tz)) return `${words.tomorrow} ${hh}`;
  return `${day} ${hh}`;
}

// Just the clock time, in the recipient's zone ("14:00").
const hourOnlyLabel = (startMs, timeZone) => zonedHour(startMs, timeZone || TZ_FALLBACK);

// ─── Copy ───────────────────────────────────────────────────────
// Placeholder names, kept per language so a body never mixes two languages in
// one sentence when a real name is missing.
const FALLBACK = {
  az: { peer: "Partnyorunuz", someone: "Kimsə", teacher: "Müəlliminiz", student: "Şagirdiniz", member: "Üzv", time: "yeni" },
  tr: { peer: "Partneriniz", someone: "Biri", teacher: "Öğretmeniniz", student: "Öğrenciniz", member: "Üye", time: "yeni" },
  // ru: `peerWith` is the instrumental form for «с …».
  ru: { peer: "Ваш партнёр", peerWith: "партнёром", someone: "Кто-то", teacher: "Ваш преподаватель", student: "Ваш ученик", member: "Участник", time: "новое время" },
  en: { peer: "your partner", someone: "Someone", teacher: "Your teacher", student: "Your student", member: "Member", time: "the new time" },
};

// Each builder takes the interpolation bag `v` plus the resolved fallbacks `f`.
const STRINGS = {
  az: {
    incoming_call: (v) => ({ title: `📞 ${v.callerName} sizə zəng edir`, body: "Qəbul etmək üçün tətbiqi açın" }),
    missed_call: (v, f) => ({ title: "📵 Buraxılmış zəng", body: `${v.callerName || f.someone} sizə zəng etdi. Geri zəng etmək üçün toxunun.` }),
    premium_activated: (v, f) => ({ title: "👑 Premium aktivləşdirildi", body: `${v.userName || f.member}, bütün premium xüsusiyyətlər indi sizin üçün açıqdır!` }),
    daily_reminder: (v) => ({ title: `💬 ${v.topic}`, body: v.question ? `${v.question} — Cavabını düşün və daxil ol!` : "Daxil ol və bu mövzuda öyrəndiklərini təcrübədən keçir!" }),
    streak_urgent: (v) => ({ title: "⚠️ Streak-in bu gecə sönəcək!", body: `${v.streak} günlük əziyyətin gecə yarısı sıfırlanır. Qısa bir zəng kifayətdir! 🔥` }),
    streak_soft: (v) => ({ title: `🔥 ${v.streak} günlük streak-in gözləyir`, body: "Bu gün hələ danışmamısan — bir zəng et, alovu qoru!" }),
    teacher_invite: (v, f) => ({ title: "🎓 Müəllim dəvəti", body: `${v.teacherName || f.teacher} sizi şagird kimi əlavə etmək istəyir — baxın.` }),
    invite_accepted: (v, f) => ({ title: "✅ Şagird qoşuldu", body: `${v.studentName || f.student} dəvətinizi qəbul etdi.` }),
    tutor_verified: () => ({ title: "🎓 Tutor profiliniz təsdiqləndi", body: "Adınızın yanında Tutor nişanı artıq görünür." }),
    teacher_nudge: (v, f) => ({ title: `${v.teacherName || f.teacher} sizi gözləyir`, body: "Bugünkü danışıq praktikan hələ bitməyib — cəmi 8 dəqiqə çəkir." }),
    teacher_scheduled_call: (v, f) => ({ title: `🗓️ ${v.teacherName || f.teacher} zəng təyin etdi`, body: `${v.time} — ${v.peerName || f.peer} ilə. Vaxtında qoşulun!` }),
    slot_nearby: (v) => ({ title: "Yaxın vaxtda da adam var", body: `${v.time} blokunda bir nəfər gözləyir — ora da yazılsanız zəng dərhal təsdiqlənəcək.` }),
    slot_matched: (v, f) => ({ title: "✅ Zənginiz təsdiqləndi", body: `${v.time} — ${v.peerName || f.peer} ilə. Vaxtında qoşulun!` }),
    slot_matched_mentor: (v, f) => ({ title: "✅ Zənginiz təsdiqləndi", body: `${v.time} — ${v.peerName || f.peer} ilə. Partnyorunuz sizdən öyrənməyə həvəslidir; sizin axıcılığınız bugünkü söhbətdə ona böyük dəstək olacaq.` }),
    slot_released: (v) => ({ title: "Slotunuz yenidən açıldı", body: `Partnyorunuzun planı dəyişdi — ${v.time} slotunuz yenidən axtarışa açıldı.` }),
    slot_change_request: (v, f) => ({ title: "🕘 Vaxt dəyişikliyi təklifi", body: `${v.peerName || f.peer} zəngi ${v.time} vaxtına keçirmək istəyir.` }),
    slot_change_accepted: (v) => ({ title: "✅ Vaxt dəyişdirildi", body: `Zənginiz ${v.time} vaxtına keçirildi.` }),
    slot_change_declined: () => ({ title: "Vaxt dəyişikliyi baş tutmadı", body: "Partnyorunuz üçün bu vaxt uyğun deyil — köhnə vaxt qüvvədə qalır." }),
    slot_reminder: (v) => ({ title: "⏰ 10 dəqiqəyə praktika", body: `${v.time} — zənginiz başlamaq üzrədir.` }),
    slot_start: () => ({ title: "🎙️ Praktika başlayır", body: "Tətbiqi açıb zəngə qoşulun." }),
    // Reminder ladder (callReminders.js). The call's own time, in the reader's zone.
    call_reminder_24h: (v, f) => ({ title: `${v.peerName || f.peer} ilə praktika — ${v.time}`, body: "Zənginiz rezerv olunub. Təqvimə əlavə edin ki, vaxt yadınızda qalsın." }),
    call_reminder_1h: (v, f) => ({ title: `Bir saata praktika — ${v.time}`, body: `${v.peerName || f.peer} sizinlə danışmağa hazırlaşır.` }),
    call_reminder_10m: (v, f) => ({ title: `10 dəqiqəyə praktika — ${v.time}`, body: `${v.peerName || f.peer} ilə zənginiz başlayır. Tətbiqi açıb qoşulun.` }),
    // Eşləşmədən sonra həmin günün qalan blokları buraxılır — bir gündə iki
    // yerdə gözlənilməyəsən deyə. Bunu bildirmək VACİBDİR: bloklar lövhədən
    // özbaşına yox olsaydı, istifadəçi seçiminin itdiyini düşünərdi.
    slot_day_cleared: (v) => ({ title: "Bugünkü digər bloklarınız boşaldıldı", body: `Zənginiz ${v.time} vaxtına təsdiqləndi, ona görə bugünkü qalan bloklarınız axtarışdan çıxarıldı. Sabahkı seçimləriniz olduğu kimi qalır.` }),
    slot_match_cancelled: (v, f) => ({ title: "Zənginiz ləğv edildi", body: `${v.byName || f.teacher} ${v.time} zəngini ləğv etdi. Blokda qalırsınız — yeni partnyor tapıla bilər.` }),
    slot_missed: (v) => ({ title: "🔕 Praktika keçmədi", body: `${v.time} zənginə heç kim qoşulmadı. Yeni vaxtı Plan tabında seçə bilərsiniz.` }),
    search_ping: (v, f) => ({ title: "Kimsə praktika axtarır 🎙️", body: `${v.searcherName || f.someone} partnyor gözləyir — indi qoşul!` }),
    analysis_ready: () => ({ title: "Analiziniz hazırdır 🎓", body: "Zəng analizin hazır oldu — nəticəyə bax!" }),
    analysis_failed: (v) => ({
      title: v.noSpeech ? "Danışıq eşidilmədi" : v.tooLittleSpeech ? "Söhbət analiz üçün qısa oldu" : "Analiz alınmadı",
      body: v.noSpeech
        ? "Bu zəngdə mikrofonundan nitq qeydə alınmadı — mikrofon icazəsini yoxlayıb növbəti söhbətdə yenidən sına."
        : v.tooLittleSpeech
          ? "Bu zəngdə çox az cümlə qeydə alındı — növbəti dəfə bir az daha çox danış ki, sənə dolğun hesabat hazırlayaq."
          : "Zəngin analizi tamamlana bilmədi. Növbəti zəngdə yenidən cəhd edəcəyik.",
    }),
    student_analysis_ready: (v, f) => ({ title: "Şagird analizi hazırdır 🎓", body: `${v.studentName || f.student} yeni danışıq analizi hazırdır — paneldən baxın.` }),
    ai_report_ready: () => ({ title: "Hesabatın hazırdır", body: "AInur ilə sessiyanın necə keçdiyinə bax." }),
    admin_new_applicant: (v, f) => ({ title: "🆕 Yeni tələbə profili", body: `${v.name || f.someone}${v.country ? ` (${v.country})` : ""} onboarding-i bitirdi — həftədə ${v.target || "?"} praktika. Applicants-da bax.` }),
    match_offer: (v, f) => ({ title: "🗓️ Praktika təklifi", body: `${v.time} — ${v.peerName || f.peer} ilə. İkiniz də təsdiqləyəndə zəng rezerv olunur.` }),
    match_confirmed: (v, f) => ({ title: "✅ Praktika təsdiqləndi", body: `${v.time} — ${v.peerName || f.peer} ilə. İkiniz də razılaşdınız, görüşənədək!` }),
    week_plan: (v) => ({ title: "🗓️ Gələn həftənin praktikaları", body: `${v.count} praktika təklif olunur. Tətbiqdə təsdiqlə — ikiniz də «hə» deyəndə rezerv olunur.` }),
    match_offer_reminder: (v, f) => ({ title: "🗓️ Təklif hələ açıqdır", body: `${v.time} — ${v.peerName || f.peer} ilə praktika. Cavabını gözləyirik: tətbiqdə «hə» və ya «yox» de.` }),
    plan_booked: (v, f) => ({ title: "✅ Praktika rezerv olundu", body: `${v.time} — ${v.peerName || f.peer} ilə. Vaxt uyğun gəlmirsə, 2 saat əvvələ qədər Plan-da ləğv edə bilərsən.` }),
    match_offer_partner_yes: (v, f) => ({ title: "🙌 Partnyorun «hə» dedi", body: `${v.time} — ${v.peerName || f.peer} hazırdır. Sənin «hə»n praktikanı rezerv edir.` }),
    week_checkin: () => ({ title: "🗓️ Gələn həftə — həmişəki saatlarında", body: "Bazar axşamı həmişəki saatlarına partnyorlu plan gəlir. Başqa saat və ya bir həftə fasilə istəsən — Plan tabı." }),
    week_checkin_reminder: () => ({ title: "🗓️ Planın bu axşam gəlir", body: "Gələn həftə həmişəki saatlarında. Başqa saat və ya bir həftə fasilə istəsən, axşama qədər Plan tabında dəyiş." }),
    plan_tonight: () => ({ title: "🗓️ Planın bu axşam gəlir", body: "Paketin aktivdir — bu axşam gələn həftənin praktikaları gəlir. Günləri dəyişmək istəsən, Plan tabına bax." }),
    admin_plan_sent: (v) => ({ title: "🗓️ Plan avtomatik göndərildi", body: `${v.booked || 0} rezerv, ${v.offers} təklif, ${v.people} nəfər. Admin → Matching.` }),
    admin_agent_report: (v) => ({ title: "🤖 AI analitik: baxmalı hesab var", body: `${v.flags} hesaba baxmaq təklif olunur. Admin → Agent.` }),
    admin_agent_budget: (v) => ({ title: "🤖 AI analitik dayandı", body: `Aylıq büdcə ($${v.usd}) doldu. Planlayıcı AI-sız davam edir. Admin → Agent.` }),
    plan_offer_expired: (v) => ({ title: "Bu vaxt təsdiqlənmədi", body: `${v.time} praktikası vaxtında təsdiqlənmədi, ona görə rezerv olunmadı.` }),
    partner_late: (v) => ({ title: "Partnyorun hələ qoşulmayıb", body: v.refill ? "Bu həftə sənə başqa vaxt axtarırıq." : "Bir az da gözləyə və ya ona yaza bilərsən." }),
    admin_roster_missing: () => ({ title: "🗓️ Gələn həftənin siyahısı seçilməyib", body: "Admin → Week: kim praktika edəcək, seç və planı yenidən qur." }),
    admin_week_plan: (v) => ({ title: "🗓️ Həftəlik plan hazırdır", body: `${v.pairs} cüt, ${v.unmet} nəfərə cüt tapılmadı. Admin → Week plan.` }),
    match_offer_withdrawn: (v) => ({ title: "Bu vaxt alınmadı", body: `${v.time} praktikası baş tutmayacaq. SpeakLab komandası sizə yeni vaxt təklif edəcək.` }),
    admin_offer_declined: (v, f) => ({ title: "Təklif qəbul edilmədi", body: `${v.name || f.someone} (${v.time}): ${v.reason || "səbəb yoxdur"}.` }),
    admin_offer_confirmed: (v) => ({ title: "✅ Cüt təsdiqləndi", body: `${v.nameA} + ${v.nameB} — ${v.time}.` }),
    admin_offer_failed: (v) => ({ title: "Təklif rezerv olunmadı", body: `${v.nameA} + ${v.nameB}: biri artıq başqa zəngə yazılıb.` }),
    lesson_prepare: (v) => ({ title: `📚 Dərs: ${v.time}`, body: `${v.topic ? `${v.topic}. ` : ""}Sözlərə və hekayəyə bax — dərsə hazır gəl.` }),
    lesson_soon: (v) => ({ title: "⏰ Dərs 15 dəqiqəyə başlayır", body: `${v.time}${v.platform ? ` · ${v.platform}` : ""}. Sözlərə bir də göz at.` }),
    intro_reminder: (v) => ({ title: "👋 Tanışlıq görüşünə 15 dəqiqə", body: `${v.time} — SpeakLab komandası sizi gözləyir.` }),
    intro_done: () => ({ title: "🎉 Canlı praktika açıldı", body: "Tanış olduğumuza şadıq! İndi partnyorlarla danışa bilərsiniz." }),
    intro_missed: () => ({ title: "Tanışlıq görüşü üçün yeni vaxt", body: "Sizə uyğun yeni vaxt seçin — 15 dəqiqə çəkir." }),
    admin_intro_booked: (v, f) => ({ title: "👋 Tanışlıq görüşü rezerv edildi", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_moved: (v, f) => ({ title: "Tanışlıq görüşü dəyişdi", body: `${v.name || f.someone} yeni vaxt seçdi: ${v.time}.` }),
    admin_intro_cancelled: (v, f) => ({ title: "Tanışlıq görüşü ləğv edildi", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_reminder: (v, f) => ({ title: "👋 15 dəqiqəyə tanışlıq görüşü", body: `${v.name || f.someone} — ${v.time}.` }),
  },

  tr: {
    incoming_call: (v) => ({ title: `📞 ${v.callerName} sizi arıyor`, body: "Kabul etmek için uygulamayı açın" }),
    missed_call: (v, f) => ({ title: "📵 Cevapsız arama", body: `${v.callerName || f.someone} sizi aradı. Geri aramak için dokunun.` }),
    premium_activated: (v, f) => ({ title: "👑 Premium etkinleştirildi", body: `${v.userName || f.member}, tüm premium özellikler artık size açık!` }),
    daily_reminder: (v) => ({ title: `💬 ${v.topic}`, body: v.question ? `${v.question} — Cevabını düşün ve giriş yap!` : "Giriş yap ve bu konuda öğrendiklerini pratiğe dök!" }),
    streak_urgent: (v) => ({ title: "⚠️ Serin bu gece sönecek!", body: `${v.streak} günlük emeğin gece yarısı sıfırlanıyor. Kısa bir görüşme yeter! 🔥` }),
    streak_soft: (v) => ({ title: `🔥 ${v.streak} günlük serin seni bekliyor`, body: "Bugün henüz konuşmadın — bir görüşme yap, alevi koru!" }),
    teacher_invite: (v, f) => ({ title: "🎓 Öğretmen daveti", body: `${v.teacherName || f.teacher} sizi öğrenci olarak eklemek istiyor — göz atın.` }),
    invite_accepted: (v, f) => ({ title: "✅ Öğrenci katıldı", body: `${v.studentName || f.student} davetinizi kabul etti.` }),
    tutor_verified: () => ({ title: "🎓 Eğitmen profiliniz onaylandı", body: "Adınızın yanında Eğitmen rozeti artık görünüyor." }),
    teacher_nudge: (v, f) => ({ title: `${v.teacherName || f.teacher} sizi bekliyor`, body: "Bugünkü konuşma pratiğin henüz bitmedi — sadece 8 dakika sürüyor." }),
    teacher_scheduled_call: (v, f) => ({ title: `🗓️ ${v.teacherName || f.teacher} görüşme ayarladı`, body: `${v.time} — ${v.peerName || f.peer} ile. Zamanında katılın!` }),
    slot_nearby: (v) => ({ title: "Yakın bir saatte de biri var", body: `${v.time} bloğunda biri bekliyor — oraya da yazılırsanız görüşme hemen onaylanır.` }),
    slot_matched: (v, f) => ({ title: "✅ Görüşmeniz onaylandı", body: `${v.time} — ${v.peerName || f.peer} ile. Zamanında katılın!` }),
    slot_matched_mentor: (v, f) => ({ title: "✅ Görüşmeniz onaylandı", body: `${v.time} — ${v.peerName || f.peer} ile. Partneriniz sizden öğrenmeye istekli; akıcılığınız bugünkü sohbette ona büyük destek olacak.` }),
    slot_released: (v) => ({ title: "Saatiniz yeniden açıldı", body: `Partnerinizin planı değişti — ${v.time} saatiniz yeniden eşleşmeye açıldı.` }),
    slot_change_request: (v, f) => ({ title: "🕘 Saat değişikliği teklifi", body: `${v.peerName || f.peer} görüşmeyi ${v.time} saatine almak istiyor.` }),
    slot_change_accepted: (v) => ({ title: "✅ Saat değiştirildi", body: `Görüşmeniz ${v.time} saatine alındı.` }),
    slot_change_declined: () => ({ title: "Saat değişikliği olmadı", body: "Partneriniz için bu saat uygun değil — eski saat geçerli kalıyor." }),
    slot_reminder: (v) => ({ title: "⏰ Pratiğe 10 dakika", body: `${v.time} — görüşmeniz başlamak üzere.` }),
    slot_start: () => ({ title: "🎙️ Pratik başlıyor", body: "Uygulamayı açıp görüşmeye katılın." }),
    call_reminder_24h: (v, f) => ({ title: `${v.peerName || f.peer} ile pratik — ${v.time}`, body: "Görüşmeniz ayrıldı. Saatini hatırlamak için takviminize ekleyin." }),
    call_reminder_1h: (v, f) => ({ title: `Bir saat sonra pratik — ${v.time}`, body: `${v.peerName || f.peer} sizinle konuşmaya hazırlanıyor.` }),
    call_reminder_10m: (v, f) => ({ title: `10 dakika sonra pratik — ${v.time}`, body: `${v.peerName || f.peer} ile görüşmeniz başlıyor. Uygulamayı açıp katılın.` }),
    slot_day_cleared: (v) => ({ title: "Bugünkü diğer bloklarınız boşaltıldı", body: `Görüşmeniz ${v.time} için onaylandı, bu yüzden bugünkü diğer bloklarınız eşleşmeden çıkarıldı. Yarınki seçimleriniz olduğu gibi kalıyor.` }),
    slot_match_cancelled: (v, f) => ({ title: "Görüşmeniz iptal edildi", body: `${v.byName || f.teacher} ${v.time} görüşmesini iptal etti. Blokta kalıyorsunuz — yeni bir partner bulunabilir.` }),
    slot_missed: (v) => ({ title: "🔕 Pratik gerçekleşmedi", body: `${v.time} görüşmesine kimse katılmadı. Yeni bir saati Plan sekmesinden seçebilirsiniz.` }),
    search_ping: (v, f) => ({ title: "Biri pratik arıyor 🎙️", body: `${v.searcherName || f.someone} partner bekliyor — hemen katıl!` }),
    analysis_ready: () => ({ title: "Analiziniz hazır 🎓", body: "Görüşme analizin hazır — sonuca göz at!" }),
    analysis_failed: (v) => ({
      title: v.noSpeech ? "Konuşma duyulmadı" : v.tooLittleSpeech ? "Görüşme analiz için çok kısaydı" : "Analiz alınamadı",
      body: v.noSpeech
        ? "Bu görüşmede mikrofonundan konuşma kaydedilmedi — mikrofon iznini kontrol edip bir sonraki görüşmede tekrar dene."
        : v.tooLittleSpeech
          ? "Bu görüşmede çok az cümle kaydedildi — bir dahaki sefere biraz daha uzun konuş ki sana tam bir rapor hazırlayalım."
          : "Görüşmenin analizi tamamlanamadı. Bir sonraki görüşmede tekrar deneyeceğiz.",
    }),
    student_analysis_ready: (v, f) => ({ title: "Öğrenci analizi hazır 🎓", body: `${v.studentName || f.student} yeni konuşma analizi hazır — panelden inceleyin.` }),
    ai_report_ready: () => ({ title: "Raporun hazır", body: "AInur ile seansının nasıl geçtiğine bak." }),
    admin_new_applicant: (v, f) => ({ title: "🆕 Yeni öğrenci profili", body: `${v.name || f.someone}${v.country ? ` (${v.country})` : ""} kaydı tamamladı — haftada ${v.target || "?"} pratik. Applicants sekmesine bak.` }),
    match_offer: (v, f) => ({ title: "🗓️ Pratik teklifi", body: `${v.time} — ${v.peerName || f.peer} ile. İkiniz de onaylayınca görüşme ayrılır.` }),
    match_confirmed: (v, f) => ({ title: "✅ Pratik onaylandı", body: `${v.time} — ${v.peerName || f.peer} ile. İkiniz de onayladınız, görüşmek üzere!` }),
    week_plan: (v) => ({ title: "🗓️ Gelecek haftanın pratikleri", body: `${v.count} pratik öneriliyor. Uygulamada onayla — ikiniz de «evet» deyince ayrılır.` }),
    match_offer_reminder: (v, f) => ({ title: "🗓️ Teklif hâlâ açık", body: `${v.time} — ${v.peerName || f.peer} ile pratik. Cevabını bekliyoruz: uygulamada «evet» ya da «hayır» de.` }),
    plan_booked: (v, f) => ({ title: "✅ Pratik ayrıldı", body: `${v.time} — ${v.peerName || f.peer} ile. Saat uymazsa 2 saat öncesine kadar Plan'dan iptal edebilirsin.` }),
    match_offer_partner_yes: (v, f) => ({ title: "🙌 Partnerin «evet» dedi", body: `${v.time} — ${v.peerName || f.peer} hazır. Senin «evet»in pratiği ayırır.` }),
    week_checkin: () => ({ title: "🗓️ Gelecek hafta — her zamanki saatlerinde", body: "Pazar akşamı her zamanki saatlerine partnerli plan gelir. Başka saat ya da bir hafta ara istersen — Plan sekmesi." }),
    week_checkin_reminder: () => ({ title: "🗓️ Planın bu akşam geliyor", body: "Gelecek hafta her zamanki saatlerinde. Başka saat ya da bir hafta ara istersen, akşama kadar Plan sekmesinde değiştir." }),
    plan_tonight: () => ({ title: "🗓️ Planın bu akşam geliyor", body: "Paketin aktif — gelecek haftanın pratikleri bu akşam geliyor. Günleri değiştirmek için Plan sekmesine bak." }),
    admin_plan_sent: (v) => ({ title: "🗓️ Plan otomatik gönderildi", body: `${v.booked || 0} rezervasyon, ${v.offers} teklif, ${v.people} kişi. Admin → Matching.` }),
    admin_agent_report: (v) => ({ title: "🤖 AI analist: bakılacak hesap var", body: `${v.flags} hesaba bakılması öneriliyor. Admin → Agent.` }),
    admin_agent_budget: (v) => ({ title: "🤖 AI analist durdu", body: `Aylık bütçe ($${v.usd}) doldu. Planlayıcı AI'sız devam ediyor. Admin → Agent.` }),
    plan_offer_expired: (v) => ({ title: "Bu saat onaylanmadı", body: `${v.time} pratiği zamanında onaylanmadı, bu yüzden ayrılmadı.` }),
    partner_late: (v) => ({ title: "Partnerin henüz katılmadı", body: v.refill ? "Bu hafta sana başka bir saat arıyoruz." : "Biraz daha bekleyebilir ya da ona yazabilirsin." }),
    admin_roster_missing: () => ({ title: "🗓️ Gelecek haftanın listesi seçilmedi", body: "Admin → Week: kimin pratik yapacağını seç ve planı yeniden kur." }),
    admin_week_plan: (v) => ({ title: "🗓️ Haftalık plan hazır", body: `${v.pairs} eşleşme, ${v.unmet} kişiye eşleşme bulunamadı. Admin → Week plan.` }),
    match_offer_withdrawn: (v) => ({ title: "Bu saat olmadı", body: `${v.time} pratiği gerçekleşmeyecek. SpeakLab ekibi size yeni bir saat önerecek.` }),
    admin_offer_declined: (v, f) => ({ title: "Teklif kabul edilmedi", body: `${v.name || f.someone} (${v.time}): ${v.reason || "sebep yok"}.` }),
    admin_offer_confirmed: (v) => ({ title: "✅ Eşleşme onaylandı", body: `${v.nameA} + ${v.nameB} — ${v.time}.` }),
    admin_offer_failed: (v) => ({ title: "Teklif ayrılamadı", body: `${v.nameA} + ${v.nameB}: biri başka bir görüşmeye yazıldı.` }),
    lesson_prepare: (v) => ({ title: `📚 Ders: ${v.time}`, body: `${v.topic ? `${v.topic}. ` : ""}Kelimelere ve hikâyeye bak — derse hazır gel.` }),
    lesson_soon: (v) => ({ title: "⏰ Ders 15 dakika sonra başlıyor", body: `${v.time}${v.platform ? ` · ${v.platform}` : ""}. Kelimelere bir kez daha göz at.` }),
    intro_reminder: (v) => ({ title: "👋 Tanışma görüşmesine 15 dakika", body: `${v.time} — SpeakLab ekibi sizi bekliyor.` }),
    intro_done: () => ({ title: "🎉 Canlı pratik açıldı", body: "Tanıştığımıza sevindik! Artık partnerlerle konuşabilirsiniz." }),
    intro_missed: () => ({ title: "Tanışma görüşmesi için yeni saat", body: "Size uygun yeni bir saat seçin — 15 dakika sürer." }),
    admin_intro_booked: (v, f) => ({ title: "👋 Tanışma görüşmesi ayrıldı", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_moved: (v, f) => ({ title: "Tanışma görüşmesi değişti", body: `${v.name || f.someone} yeni saat seçti: ${v.time}.` }),
    admin_intro_cancelled: (v, f) => ({ title: "Tanışma görüşmesi iptal edildi", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_reminder: (v, f) => ({ title: "👋 15 dakikaya tanışma görüşmesi", body: `${v.name || f.someone} — ${v.time}.` }),
  },

  en: {
    incoming_call: (v) => ({ title: `📞 ${v.callerName} is calling you`, body: "Open the app to answer" }),
    missed_call: (v, f) => ({ title: "📵 Missed call", body: `${v.callerName || f.someone} called you. Tap to call back.` }),
    premium_activated: (v, f) => ({ title: "👑 Premium activated", body: `${v.userName || f.member}, every premium feature is open to you now!` }),
    daily_reminder: (v) => ({ title: `💬 ${v.topic}`, body: v.question ? `${v.question} — think of your answer and jump in!` : "Open the app and practise what you learned on this topic!" }),
    streak_urgent: (v) => ({ title: "⚠️ Your streak ends tonight!", body: `${v.streak} days of work reset at midnight. One short call is enough! 🔥` }),
    streak_soft: (v) => ({ title: `🔥 Your ${v.streak}-day streak is waiting`, body: "You haven't spoken today — make one call and keep the fire going!" }),
    teacher_invite: (v, f) => ({ title: "🎓 Teacher invitation", body: `${v.teacherName || f.teacher} wants to add you as a student — take a look.` }),
    invite_accepted: (v, f) => ({ title: "✅ Student joined", body: `${v.studentName || f.student} accepted your invitation.` }),
    tutor_verified: () => ({ title: "🎓 Your tutor profile is approved", body: "The Tutor badge now appears next to your name." }),
    teacher_nudge: (v, f) => ({ title: `${v.teacherName || f.teacher} is waiting for you`, body: "Today's speaking practice is not done yet — it takes about 8 minutes." }),
    teacher_scheduled_call: (v, f) => ({ title: `🗓️ ${v.teacherName || f.teacher} scheduled a call`, body: `${v.time} — with ${v.peerName || f.peer}. Be on time!` }),
    slot_nearby: (v) => ({ title: "Someone is free nearby", body: `Somebody is waiting in the ${v.time} block — add it too and your call is confirmed straight away.` }),
    slot_matched: (v, f) => ({ title: "✅ Your call is confirmed", body: `${v.time} — with ${v.peerName || f.peer}. Be on time!` }),
    slot_matched_mentor: (v, f) => ({ title: "✅ Your call is confirmed", body: `${v.time} — with ${v.peerName || f.peer}. Your partner is keen to learn from you; your fluency will carry today's conversation.` }),
    slot_released: (v) => ({ title: "Your slot is open again", body: `Your partner's plans changed — your ${v.time} slot is back in the pool.` }),
    slot_change_request: (v, f) => ({ title: "🕘 New time proposed", body: `${v.peerName || f.peer} wants to move the call to ${v.time}.` }),
    slot_change_accepted: (v) => ({ title: "✅ Time changed", body: `Your call moved to ${v.time}.` }),
    slot_change_declined: () => ({ title: "The time change didn't happen", body: "That time doesn't work for your partner — the original time stands." }),
    slot_reminder: (v) => ({ title: "⏰ Practice in 10 minutes", body: `${v.time} — your call is about to start.` }),
    slot_start: () => ({ title: "🎙️ Your practice is starting", body: "Open the app and join the call." }),
    call_reminder_24h: (v, f) => ({ title: `Practice with ${v.peerName || f.peer} — ${v.time}`, body: "Your call is booked. Add it to your calendar to keep the time in view." }),
    call_reminder_1h: (v, f) => ({ title: `Practice in an hour — ${v.time}`, body: `${v.peerName || "Your partner"} is getting ready to talk with you.` }),
    call_reminder_10m: (v, f) => ({ title: `Practice in 10 minutes — ${v.time}`, body: `Your call with ${v.peerName || f.peer} is starting. Open the app and join.` }),
    slot_day_cleared: (v) => ({ title: "Your other blocks today were released", body: `Your call is confirmed for ${v.time}, so the rest of today's blocks were taken out of matching. Your choices for the other days are untouched.` }),
    slot_match_cancelled: (v, f) => ({ title: "Your call was cancelled", body: `${v.byName || f.teacher} cancelled the ${v.time} call. You are still in that block — a new partner can be found.` }),
    slot_missed: (v) => ({ title: "🔕 The practice didn't happen", body: `Nobody joined the ${v.time} call. You can pick a new time on the Plan tab.` }),
    search_ping: (v, f) => ({ title: "Someone is looking for practice 🎙️", body: `${v.searcherName || f.someone} is waiting for a partner — join now!` }),
    analysis_ready: () => ({ title: "Your analysis is ready 🎓", body: "Your call analysis is done — go and see the result!" }),
    analysis_failed: (v) => ({
      title: v.noSpeech ? "No speech detected" : v.tooLittleSpeech ? "Call was too short to score" : "The analysis failed",
      body: v.noSpeech
        ? "We couldn't hear speech from your microphone — check your mic permission and try again next call."
        : v.tooLittleSpeech
          ? "Only a few words were captured — speak a couple more sentences next time for a full report."
          : "We could not finish the analysis of your call. We'll try again on your next one.",
    }),
    student_analysis_ready: (v, f) => ({ title: "Student analysis is ready 🎓", body: `A new speaking analysis for ${v.studentName || f.student} is ready — review it in your panel.` }),
    ai_report_ready: () => ({ title: "Your report is ready", body: "See how your session with AInur went." }),
    admin_new_applicant: (v, f) => ({ title: "🆕 New learner profile", body: `${v.name || f.someone}${v.country ? ` (${v.country})` : ""} finished onboarding — ${v.target || "?"} practices a week. See Applicants.` }),
    match_offer: (v, f) => ({ title: "🗓️ Practice proposal", body: `${v.time} with ${v.peerName || f.peer}. It is booked once you both confirm.` }),
    match_confirmed: (v, f) => ({ title: "✅ Practice confirmed", body: `${v.time} with ${v.peerName || f.peer}. You both said yes — see you there!` }),
    week_plan: (v) => ({ title: "🗓️ Your practices for next week", body: `${v.count} ${v.count === 1 ? "practice is" : "practices are"} proposed. Confirm in the app — each is booked once you both say yes.` }),
    match_offer_reminder: (v, f) => ({ title: "🗓️ Still open for you", body: `Practice with ${v.peerName || f.peer}, ${v.time}. Say yes or no in the app.` }),
    plan_booked: (v, f) => ({ title: "✅ Practice booked", body: `${v.time} with ${v.peerName || f.peer}. If the time does not suit you, cancel in Plan up to 2 hours before.` }),
    match_offer_partner_yes: (v, f) => ({ title: "🙌 Your partner said yes", body: `${v.peerName || f.peer} is in for ${v.time}. Your yes books the practice.` }),
    week_checkin: () => ({ title: "🗓️ Next week on your usual times", body: "Your plan with partners comes on Sunday evening. Other hours or a week off? Change it in the Plan tab." }),
    week_checkin_reminder: () => ({ title: "🗓️ Your plan comes tonight", body: "Next week on your usual times. Other hours or a week off? Change it in the Plan tab before the evening." }),
    plan_tonight: () => ({ title: "🗓️ Your plan comes tonight", body: "Your package is active — next week's practices arrive this evening. Want other days? Open the Plan tab." }),
    admin_plan_sent: (v) => ({ title: "🗓️ Plan sent automatically", body: `${v.booked || 0} booked, ${v.offers} proposals, ${v.people} people. Admin → Matching.` }),
    admin_agent_report: (v) => ({ title: "🤖 AI analyst: accounts to look at", body: `${v.flags} ${v.flags === 1 ? "account is" : "accounts are"} suggested for a look. Admin → Agent.` }),
    admin_agent_budget: (v) => ({ title: "🤖 AI analyst paused", body: `The monthly budget ($${v.usd}) is used up. The planner carries on without AI. Admin → Agent.` }),
    plan_offer_expired: (v) => ({ title: "This time was not confirmed", body: `The ${v.time} practice was not confirmed in time, so it is not booked.` }),
    partner_late: (v) => ({ title: "Your partner hasn't joined yet", body: v.refill ? "We're looking for another time for you this week." : "You can wait a little longer or send them a message." }),
    admin_roster_missing: () => ({ title: "🗓️ Next week has no list yet", body: "Admin → Week: pick who practises, then rebuild the plan." }),
    admin_week_plan: (v) => ({ title: "🗓️ Weekly plan draft ready", body: `${v.pairs} pairs, ${v.unmet} without a partner. Admin → Week plan.` }),
    match_offer_withdrawn: (v) => ({ title: "This time did not work out", body: `The ${v.time} practice will not go ahead. The SpeakLab team will suggest a new time.` }),
    admin_offer_declined: (v, f) => ({ title: "Offer declined", body: `${v.name || f.someone} (${v.time}): ${v.reason || "no reason"}.` }),
    admin_offer_confirmed: (v) => ({ title: "✅ Pair confirmed", body: `${v.nameA} + ${v.nameB} — ${v.time}.` }),
    admin_offer_failed: (v) => ({ title: "Offer could not be booked", body: `${v.nameA} + ${v.nameB}: one of them was booked elsewhere.` }),
    lesson_prepare: (v) => ({ title: `📚 Lesson: ${v.time}`, body: `${v.topic ? `${v.topic}. ` : ""}Look at the words and the story — come to the lesson ready.` }),
    lesson_soon: (v) => ({ title: "⏰ Your lesson starts in 15 minutes", body: `${v.time}${v.platform ? ` · ${v.platform}` : ""}. One more look at the words.` }),
    intro_reminder: (v) => ({ title: "👋 Your intro call in 15 minutes", body: `${v.time} — the SpeakLab team is looking forward to meeting you.` }),
    intro_done: () => ({ title: "🎉 Live practice is open", body: "Great to meet you! You can now practise with partners." }),
    intro_missed: () => ({ title: "A new time for your intro call", body: "Pick a time that suits you — it takes 15 minutes." }),
    admin_intro_booked: (v, f) => ({ title: "👋 Intro call booked", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_moved: (v, f) => ({ title: "Intro call moved", body: `${v.name || f.someone} picked a new time: ${v.time}.` }),
    admin_intro_cancelled: (v, f) => ({ title: "Intro call cancelled", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_reminder: (v, f) => ({ title: "👋 Intro call in 15 minutes", body: `${v.name || f.someone} — ${v.time}.` }),
  },

  // Russian (2026-11-10): Russian-language phones used to get English.
  // Formal «вы», like the az/tr sets addressed to learners.
  ru: {
    incoming_call: (v) => ({ title: `📞 ${v.callerName} звонит вам`, body: "Откройте приложение, чтобы ответить" }),
    missed_call: (v, f) => ({ title: "📵 Пропущенный звонок", body: `${v.callerName || f.someone} звонил(а) вам. Нажмите, чтобы перезвонить.` }),
    premium_activated: (v, f) => ({ title: "👑 Premium активирован", body: `${v.userName || f.member}, все функции Premium теперь открыты для вас!` }),
    daily_reminder: (v) => ({ title: `💬 ${v.topic}`, body: v.question ? `${v.question} — подумайте над ответом и заходите!` : "Откройте приложение и попрактикуйте то, что выучили по этой теме!" }),
    streak_urgent: (v) => ({ title: "⚠️ Ваша серия прервётся сегодня ночью!", body: `${v.streak} дн. работы обнулятся в полночь. Хватит одного короткого звонка! 🔥` }),
    streak_soft: (v) => ({ title: `🔥 Ваша серия ${v.streak} дн. ждёт вас`, body: "Сегодня вы ещё не говорили — сделайте один звонок и сохраните серию!" }),
    teacher_invite: (v, f) => ({ title: "🎓 Приглашение от преподавателя", body: `${v.teacherName || f.teacher} хочет добавить вас как ученика — посмотрите.` }),
    invite_accepted: (v, f) => ({ title: "✅ Ученик присоединился", body: `${v.studentName || f.student} принял(а) ваше приглашение.` }),
    tutor_verified: () => ({ title: "🎓 Ваш профиль репетитора подтверждён", body: "Значок Tutor теперь виден рядом с вашим именем." }),
    teacher_nudge: (v, f) => ({ title: `${v.teacherName || f.teacher} ждёт вас`, body: "Сегодняшняя разговорная практика ещё не закончена — это около 8 минут." }),
    teacher_scheduled_call: (v, f) => ({ title: `🗓️ ${v.teacherName || f.teacher} назначил(а) звонок`, body: `${v.time} — с ${v.peerName || f.peer}. Подключайтесь вовремя!` }),
    slot_nearby: (v) => ({ title: "Рядом есть свободный собеседник", body: `В блоке ${v.time} кто-то ждёт — запишитесь туда тоже, и звонок подтвердится сразу.` }),
    slot_matched: (v, f) => ({ title: "✅ Ваш звонок подтверждён", body: `${v.time} — с ${v.peerName || f.peer}. Подключайтесь вовремя!` }),
    slot_matched_mentor: (v, f) => ({ title: "✅ Ваш звонок подтверждён", body: `${v.time} — с ${v.peerName || f.peer}. Ваш партнёр хочет у вас учиться; ваша беглость поддержит сегодняшний разговор.` }),
    slot_released: (v) => ({ title: "Ваш слот снова открыт", body: `Планы партнёра изменились — слот ${v.time} снова в поиске.` }),
    slot_change_request: (v, f) => ({ title: "🕘 Предложено новое время", body: `${v.peerName || f.peer} хочет перенести звонок на ${v.time}.` }),
    slot_change_accepted: (v) => ({ title: "✅ Время изменено", body: `Ваш звонок перенесён на ${v.time}.` }),
    slot_change_declined: () => ({ title: "Время не изменилось", body: "Это время не подходит партнёру — остаётся прежнее." }),
    slot_reminder: (v) => ({ title: "⏰ Практика через 10 минут", body: `${v.time} — ваш звонок скоро начнётся.` }),
    slot_start: () => ({ title: "🎙️ Практика начинается", body: "Откройте приложение и подключитесь к звонку." }),
    call_reminder_24h: (v, f) => ({ title: `Практика с ${v.peerName || f.peerWith} — ${v.time}`, body: "Ваш звонок забронирован. Добавьте его в календарь, чтобы время было перед глазами." }),
    call_reminder_1h: (v, f) => ({ title: `Практика через час — ${v.time}`, body: `${v.peerName || f.peer} готовится поговорить с вами.` }),
    call_reminder_10m: (v, f) => ({ title: `Практика через 10 минут — ${v.time}`, body: `Ваш звонок с ${v.peerName || f.peerWith} начинается. Откройте приложение и подключитесь.` }),
    slot_day_cleared: (v) => ({ title: "Ваши другие блоки на сегодня освобождены", body: `Звонок подтверждён на ${v.time}, поэтому остальные сегодняшние блоки сняты с подбора. Выбор на другие дни не изменился.` }),
    slot_match_cancelled: (v, f) => ({ title: "Ваш звонок отменён", body: `${v.byName || f.teacher} отменил(а) звонок ${v.time}. Вы остаётесь в этом блоке — новый партнёр может найтись.` }),
    slot_missed: (v) => ({ title: "Практика не состоялась", body: `К звонку ${v.time} никто не подключился. Новое время можно выбрать на вкладке Plan.` }),
    search_ping: (v, f) => ({ title: "Кто-то ищет практику 🎙️", body: `${v.searcherName || f.someone} ждёт партнёра — подключайтесь!` }),
    analysis_ready: () => ({ title: "Ваш анализ готов 🎓", body: "Анализ звонка готов — посмотрите результат!" }),
    analysis_failed: (v) => ({
      title: v.noSpeech ? "Речь не была слышна" : v.tooLittleSpeech ? "Разговор был слишком коротким" : "Анализ не получился",
      body: v.noSpeech
        ? "В этом звонке микрофон не записал речь — проверьте доступ к микрофону и попробуйте в следующий раз."
        : v.tooLittleSpeech
          ? "Записалось совсем мало слов — скажите на пару фраз больше в следующий раз, чтобы получить полный разбор."
          : "Не удалось завершить анализ звонка. Попробуем снова в следующий раз.",
    }),
    student_analysis_ready: (v, f) => ({ title: "Анализ ученика готов 🎓", body: `Новый анализ речи ${v.studentName || f.student} готов — посмотрите в панели.` }),
    ai_report_ready: () => ({ title: "Ваш отчёт готов", body: "Посмотрите, как прошла сессия с AInur." }),
    admin_new_applicant: (v, f) => ({ title: "🆕 Новый профиль ученика", body: `${v.name || f.someone}${v.country ? ` (${v.country})` : ""} прошёл(ла) онбординг — ${v.target || "?"} практик в неделю. См. Applicants.` }),
    match_offer: (v, f) => ({ title: "🗓️ Предложение практики", body: `${v.time} — с ${v.peerName || f.peerWith}. Звонок забронируется, когда вы оба подтвердите.` }),
    match_confirmed: (v, f) => ({ title: "✅ Практика подтверждена", body: `${v.time} — с ${v.peerName || f.peerWith}. Вы оба согласились — до встречи!` }),
    week_plan: (v) => ({ title: "🗓️ Ваши практики на следующую неделю", body: `Предложено практик: ${v.count}. Подтвердите в приложении — каждая бронируется, когда вы оба скажете «да».` }),
    match_offer_reminder: (v, f) => ({ title: "🗓️ Предложение ещё открыто", body: `Практика с ${v.peerName || f.peerWith}, ${v.time}. Ответьте «да» или «нет» в приложении.` }),
    plan_booked: (v, f) => ({ title: "✅ Практика забронирована", body: `${v.time} — с ${v.peerName || f.peerWith}. Если время не подходит, отмените на вкладке Plan не позже чем за 2 часа.` }),
    match_offer_partner_yes: (v, f) => ({ title: "🙌 Ваш партнёр сказал «да»", body: `${v.peerName || f.peer} готов(а) на ${v.time}. Ваше «да» бронирует практику.` }),
    week_checkin: () => ({ title: "🗓️ Следующая неделя — в ваше обычное время", body: "План с партнёрами придёт в воскресенье вечером. Другие часы или неделя отдыха? Измените на вкладке Plan." }),
    week_checkin_reminder: () => ({ title: "🗓️ Ваш план придёт сегодня вечером", body: "Следующая неделя — в обычное время. Другие часы или неделя отдыха? Измените на вкладке Plan до вечера." }),
    plan_tonight: () => ({ title: "🗓️ Ваш план придёт сегодня вечером", body: "Пакет активен — практики на следующую неделю придут вечером. Хотите другие дни? Откройте вкладку Plan." }),
    admin_plan_sent: (v) => ({ title: "🗓️ План отправлен автоматически", body: `${v.booked || 0} брон., ${v.offers} предл., ${v.people} чел. Admin → Matching.` }),
    admin_agent_report: (v) => ({ title: "🤖 AI-аналитик: есть аккаунты для проверки", body: `Предложено проверить аккаунтов: ${v.flags}. Admin → Agent.` }),
    admin_agent_budget: (v) => ({ title: "🤖 AI-аналитик приостановлен", body: `Месячный бюджет ($${v.usd}) исчерпан. Планировщик работает без AI. Admin → Agent.` }),
    plan_offer_expired: (v) => ({ title: "Это время не подтверждено", body: `Практика ${v.time} не была подтверждена вовремя, поэтому не забронирована.` }),
    partner_late: (v) => ({ title: "Ваш партнёр ещё не подключился", body: v.refill ? "Мы ищем для вас другое время на этой неделе." : "Можно подождать ещё немного или написать ему(ей)." }),
    admin_roster_missing: () => ({ title: "🗓️ Список на следующую неделю не выбран", body: "Admin → Week: выберите, кто практикует, и пересоберите план." }),
    admin_week_plan: (v) => ({ title: "🗓️ Черновик недельного плана готов", body: `${v.pairs} пар, без партнёра: ${v.unmet}. Admin → Week plan.` }),
    match_offer_withdrawn: (v) => ({ title: "Это время не получилось", body: `Практика ${v.time} не состоится. Команда SpeakLab предложит новое время.` }),
    admin_offer_declined: (v, f) => ({ title: "Предложение отклонено", body: `${v.name || f.someone} (${v.time}): ${v.reason || "без причины"}.` }),
    admin_offer_confirmed: (v) => ({ title: "✅ Пара подтверждена", body: `${v.nameA} + ${v.nameB} — ${v.time}.` }),
    admin_offer_failed: (v) => ({ title: "Предложение не забронировано", body: `${v.nameA} + ${v.nameB}: один из них уже записан на другой звонок.` }),
    lesson_prepare: (v) => ({ title: `📚 Урок: ${v.time}`, body: `${v.topic ? `${v.topic}. ` : ""}Посмотрите слова и историю — приходите на урок готовыми.` }),
    lesson_soon: (v) => ({ title: "⏰ Урок начнётся через 15 минут", body: `${v.time}${v.platform ? ` · ${v.platform}` : ""}. Ещё раз взгляните на слова.` }),
    intro_reminder: (v) => ({ title: "👋 Знакомство через 15 минут", body: `${v.time} — команда SpeakLab ждёт встречи с вами.` }),
    intro_done: () => ({ title: "🎉 Живая практика открыта", body: "Рады знакомству! Теперь вы можете практиковаться с партнёрами." }),
    intro_missed: () => ({ title: "Новое время для знакомства", body: "Выберите удобное время — это займёт 15 минут." }),
    admin_intro_booked: (v, f) => ({ title: "👋 Знакомство забронировано", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_moved: (v, f) => ({ title: "Знакомство перенесено", body: `${v.name || f.someone} выбрал(а) новое время: ${v.time}.` }),
    admin_intro_cancelled: (v, f) => ({ title: "Знакомство отменено", body: `${v.name || f.someone} — ${v.time}.` }),
    admin_intro_reminder: (v, f) => ({ title: "👋 Знакомство через 15 минут", body: `${v.name || f.someone} — ${v.time}.` }),
  },
};

// Resolve one notification. An unknown language or key degrades to Azerbaijani
// rather than throwing — a missing translation must never lose a push.
function pushText(lang, key, vars = {}) {
  const code = SUPPORTED.includes(lang) ? lang : DEFAULT_LANG;
  const build = (STRINGS[code] || STRINGS[DEFAULT_LANG])[key] || STRINGS[DEFAULT_LANG][key];
  if (!build) {
    console.warn("[pushText] unknown key:", key);
    return { title: "SpeakLab", body: "" };
  }
  const f = FALLBACK[code] || FALLBACK[DEFAULT_LANG];
  // A dozen strings interpolate `time`. Filling it once here means a caller
  // that could not resolve a slot never renders "moved to undefined".
  return build({ ...vars, time: vars.time || f.time }, f);
}

module.exports = {
  pushText,
  pushLang,
  slotTimeLabel,
  hourOnlyLabel,
  SUPPORTED_PUSH_LANGS: SUPPORTED,
};
