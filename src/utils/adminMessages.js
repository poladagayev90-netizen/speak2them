// Admin → Matching WhatsApp & IG DM messages (2026-11-22; outreach v2 2026-11-24).
// Pure helpers so every language (az/tr/ru/en), timezone conversion, and trust
// signal is unit-tested.
// Rules:
// - Formal «Siz / Вы» address across all languages.
// - Never names a fear ("hazır?", "qorxma", "ready?") or exam word ("yoxla", "imtahan").
// - The practice notification names the date and hour and says it can be
//   changed (Polad 2026-12-01) — no alternative hours.

import { offsetVsBaku } from './timezone';
import { FIRST_RUN_LANGS } from './firstRunLang';
import { ACADEMY_CHAPTERS, academyChapterUrl } from './academyLink';

const DAY_NAMES = {
  az: ['Bazar', 'Bazar ertəsi', 'Çərşənbə axşamı', 'Çərşənbə', 'Cümə axşamı', 'Cümə', 'Şənbə'],
  tr: ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'],
  ru: ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

const OR_WORD = { az: 'yoxsa', tr: 'yoksa', ru: 'или', en: 'or' };

const pickLang = (lang) => (FIRST_RUN_LANGS.includes(lang) ? lang : 'en');
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

// Format a Baku slotId ("YYYY-MM-DD-HH") in the learner's own timezone and language.
export function formatSlotLocal(slotId, timeZone, lang = 'en') {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})$/.exec(String(slotId || ''));
  if (!m) return '';
  const l = pickLang(lang);
  const bakuDate = m[1];
  const bakuHour = Number(m[2]);
  const diffMin = timeZone && timeZone !== 'Asia/Baku' ? offsetVsBaku(timeZone) : 0;
  // Convert Baku wall-clock to UTC ms, then shift to target local wall-clock.
  const utcMs = Date.parse(`${bakuDate}T00:00:00Z`) + (bakuHour - 4) * 3600000;
  const localMs = utcMs + (4 * 60 + diffMin) * 60000;
  const d = new Date(localMs);
  const wd = DAY_NAMES[l][d.getUTCDay()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${wd} ${hh}:${mm}`;
}

// Pair two concrete slot options from the learner's own grid in their language.
export function formatTwoSlots(slots, timeZone, lang = 'en') {
  const l = pickLang(lang);
  const labels = (slots || [])
    .slice(0, 2)
    .map((s) => formatSlotLocal(typeof s === 'string' ? s : s?.slotId, timeZone, l))
    .filter(Boolean);
  if (!labels.length) return '';
  if (labels.length === 1) return labels[0];
  return `${labels[0]} ${OR_WORD[l]} ${labels[1]}`;
}

const MONTHS = {
  az: ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'],
  tr: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

// A Baku slotId as «5 dekabr 19:00» in the learner's own time zone and language.
export function formatSlotDateLocal(slotId, timeZone, lang = 'en') {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})$/.exec(String(slotId || ''));
  if (!m) return '';
  const l = pickLang(lang);
  const diffMin = timeZone && timeZone !== 'Asia/Baku' ? offsetVsBaku(timeZone) : 0;
  const utcMs = Date.parse(`${m[1]}T00:00:00Z`) + (Number(m[2]) - 4) * 3600000;
  const d = new Date(utcMs + (4 * 60 + diffMin) * 60000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[l][d.getUTCMonth()]} ${hh}:${mm}`;
}

// «Emil bəy» / «Aytac xanım» from onboarding.gender; unknown → the name alone
// (never a wrong title). RU and EN use the name alone anyway.
const TITLES = { az: { male: 'bəy', female: 'xanım' }, tr: { male: 'Bey', female: 'Hanım' } };
const titled = (name, gender, l) => {
  const t = TITLES[l]?.[gender];
  return name && t ? `${name} ${t}` : name;
};

// Template (a): the practice notification from a real Firestore pair (Polad's
// wording, 2026-12-01). ONE text for a booked practice and an open proposal —
// no «confirm in the app» / Join line, no level, no alternative hours: the date
// and hour, and that they can change it if it does not suit them.
export function matchNotifyMessage({
  lang = 'en',
  name = '',
  gender = null,
  partnerName = '',
  partnerGender = null,
  slotId = '',
  timeZone = 'Asia/Baku',
}) {
  const l = pickLang(lang);
  const me = titled(firstName(name), gender, l);
  const peer = titled(firstName(partnerName), partnerGender, l);
  const when = formatSlotDateLocal(slotId, timeZone, l);
  const map = {
    az: () => `Salam${me ? `, ${me}` : ''}! Sizin ${peer ? `${peer} ilə olan ` : ''}praktikanız ${when} tarixinə təyin edilmişdir. Əgər saat və gün uyğun deyilsə, dəyişə bilərsiniz.`,
    tr: () => `Merhaba${me ? ` ${me}` : ''}! ${peer ? `${peer} ile ` : ''}pratiğiniz ${when} tarihine planlanmıştır. Saat ve gün size uygun değilse, değiştirebilirsiniz.`,
    ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Ваша практика${peer ? ` с ${peer}` : ''} назначена на ${when}. Если время или день вам не подходят, вы можете их изменить.`,
    en: () => `Hi${me ? ` ${me}` : ''}! Your practice${peer ? ` with ${peer}` : ''} is scheduled for ${when}. If the time or day doesn't suit you, you can change it.`,
  };
  const text = map[l]();
  // TR sentence starts with the partner's name or «pratiğiniz» — capitalise.
  return l === 'tr' ? text.replace(/! (\p{Ll})/u, (s, c) => `! ${c.toLocaleUpperCase('tr')}`) : text;
}

// Template (b): Zero-pressure soft pause check for silent users. Polite «Siz / Вы»,
// never uses fear/pressure words («hazır», «ready», «qorxma», «imtahan»).
export function softPauseCheckMessage({ lang = 'en', name = '' } = {}) {
  const l = pickLang(lang);
  const me = firstName(name);
  const map = {
    az: () => `Salam${me ? `, ${me}` : ''}! SpeakLab praktikalarında iştirak etmək istəyirsiniz? Bu həftə vaxtınız yoxdursa, sizin üçün zəng təyin olunmasını müvəqqəti dayandıra bilərik — istədiyiniz vaxt yenidən aktivləşdirmək mümkündür.`,
    tr: () => `Merhaba${me ? ` ${me}` : ''}! SpeakLab pratiklerine katılmak ister misiniz? Bu hafta vaktiniz yoksa sizin için görüşme planlamasını geçici olarak durdurabiliriz — istediğiniz zaman yeniden başlatabilirsiniz.`,
    ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Хотите участвовать в практиках SpeakLab? Если на этой неделе нет времени, мы можем временно приостановить подбор звонков для вас — возобновить можно в любой момент.`,
    en: () => `Hi${me ? ` ${me}` : ''}! Would you like to join SpeakLab practices? If this week does not suit you, we can pause call scheduling for you anytime — just let us know when you want to resume.`,
  };
  return map[l]();
}

// Template (c): Shareable SpeakLab Academy chapter guide (public speaklab.me URL).
export function academyGuideMessage({ lang = 'en', name = '', chapterKey = 'install' } = {}) {
  const l = pickLang(lang);
  const me = firstName(name);
  const target = ACADEMY_CHAPTERS[chapterKey] || ACADEMY_CHAPTERS.install;
  const url = academyChapterUrl(target.course, target.chapter, l);
  const map = {
    az: () => `Salam${me ? `, ${me}` : ''}! SpeakLab-dan rahat istifadə etmək üçün qısa video bələdçiyə buradan baxa bilərsiniz: ${url}`,
    tr: () => `Merhaba${me ? ` ${me}` : ''}! SpeakLab'i kolayca kullanmak için kısa video rehberimizi buradan izleyebilirsiniz: ${url}`,
    ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Посмотреть короткую видеоинструкцию по SpeakLab можно здесь: ${url}`,
    en: () => `Hi${me ? ` ${me}` : ''}! You can watch our short video guide to SpeakLab here: ${url}`,
  };
  return map[l]();
}

// Invite an active / trusted partner (even when not "in" this week, e.g. Sabina/Rumeysa/Yunus).
export function inviteRegularMessage({
  lang = 'en',
  name = '',
  targetName = '',
  targetLevel = '',
  slots = [],
  timeZone = 'Asia/Baku',
}) {
  const l = pickLang(lang);
  const me = firstName(name);
  const target = firstName(targetName);
  const lvl = targetLevel ? ` (${targetLevel})` : '';
  const choice = formatTwoSlots(slots, timeZone, l);
  const map = {
    az: () => `Salam${me ? `, ${me}` : ''}! Mən Polad, SpeakLab-dan. Bu həftə ${target || 'yeni iştirakçı'}${lvl} ilə 15 dəqiqəlik praktika etmək istəyərsiniz?${choice ? ` ${choice} — hansı sizə uyğundur?` : ' Hansı saat sizə uyğun olar?'}`,
    tr: () => `Merhaba${me ? ` ${me}` : ''}! Ben Polad, SpeakLab'den. Bu hafta ${target || 'yeni bir üyemiz'}${lvl} ile 15 dakikalık pratik yapmak ister misiniz?${choice ? ` ${choice} — hangisi sizin için uygun?` : ' Hangi saat size uygun olur?'}`,
    ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Я Полад из SpeakLab. Сможете провести 15-минутную практику на этой неделе с ${target || 'новым участником'}${lvl}?${choice ? ` ${choice} — что вам удобнее?` : ' Какое время вам подойдёт?'}`,
    en: () => `Hi${me ? ` ${me}` : ''}! Polad from SpeakLab here. Could you join a 15-min practice this week with ${target || 'a learner'}${lvl}?${choice ? ` ${choice} — which works for you?` : ' What time suits you?'}`,
  };
  return map[l]();
}

// Newcomer welcome message using 2 concrete slots from their own onboarding grid.
export function newcomerGridMessage({ lang = 'en', name = '', slots = [], timeZone = 'Asia/Baku', practised = false }) {
  const l = pickLang(lang);
  const me = firstName(name);
  const choice = formatTwoSlots(slots, timeZone, l);
  if (practised) {
    const after = {
      az: () => `Salam${me ? `, ${me}` : ''}! Mən Polad, SpeakLab-dan. İlk məşqiniz necə keçdi?${choice ? ` Növbəti üçün ${choice} — hansı uyğundur?` : ' Növbətini nə vaxt edək?'}`,
      tr: () => `Merhaba${me ? ` ${me}` : ''}! Ben Polad, SpeakLab'den. İlk pratiğiniz nasıl geçti?${choice ? ` Bir sonraki için ${choice} — hangisi uygun?` : ' Bir sonrakini ne zaman yapalım?'}`,
      ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Я Полад из SpeakLab. Как прошла ваша первая практика?${choice ? ` Для следующей подойдёт ${choice}?` : ' Когда сделаем следующую?'}`,
      en: () => `Hi${me ? ` ${me}` : ''}! I'm Polad from SpeakLab. How was your first practice?${choice ? ` For the next one, ${choice} — which suits you?` : ' When shall we do the next one?'}`,
    };
    return after[l]();
  }
  const first = {
    az: () => `Salam${me ? `, ${me}` : ''}! Mən Polad, SpeakLab-dan. İlk 10 dəqiqəlik söhbətinizi səviyyənizə uyğun sadə suallarla birlikdə başladaq.${choice ? ` Cədvəlinizdən ${choice} — hansı uyğundur?` : ' Bu həftə hansı gün və saat sizə uyğundur?'}`,
    tr: () => `Merhaba${me ? ` ${me}` : ''}! Ben Polad, SpeakLab'den. İlk 10 dakikalık pratiğinizi seviyenize uygun basit sorularla birlikte başlatalım.${choice ? ` Programınızdan ${choice} — hangisi uygun?` : ' Bu hafta hangi gün ve saat size uygun?'}`,
    ru: () => `Здравствуйте${me ? `, ${me}` : ''}! Я Полад из SpeakLab. Давайте начнём вашу первую 10-минутную практику на вашем уровне с простыми вопросами.${choice ? ` Из вашего расписания: ${choice} — что удобнее?` : ' Какой день и время на этой неделе вам удобны?'}`,
    en: () => `Hi${me ? ` ${me}` : ''}! I'm Polad from SpeakLab. Let's start your first 10-minute practice at your level with simple questions.${choice ? ` From your schedule: ${choice} — which works better?` : ' Which day and time suit you this week?'}`,
  };
  return first[l]();
}

// WhatsApp Business on Android, wa.me elsewhere — see waLink.js.
export { waHref, waNumber } from './waLink';
