import {
  formatSlotLocal,
  formatTwoSlots,
  matchNotifyMessage,
  softPauseCheckMessage,
  academyGuideMessage,
  inviteRegularMessage,
  newcomerGridMessage,
  waHref,
} from './adminMessages';

test('formatSlotLocal converts Baku slot to Istanbul (-1h) and uses the learner language', () => {
  // 2026-11-24 is Tuesday. 20:00 Baku = 19:00 Istanbul.
  expect(formatSlotLocal('2026-11-24-20', 'Europe/Istanbul', 'tr')).toBe('Salı 19:00');
  expect(formatSlotLocal('2026-11-24-20', 'Asia/Baku', 'az')).toBe('Çərşənbə axşamı 20:00');
  expect(formatSlotLocal('2026-11-24-20', 'Asia/Baku', 'en')).toBe('Tuesday 20:00');
  expect(formatSlotLocal('2026-11-24-20', 'Asia/Baku', 'ru')).toBe('вторник 20:00');
});

test('matchNotifyMessage: Polad\'s wording, bəy/xanım from gender, date in words, one text for every state', () => {
  const az = matchNotifyMessage({
    lang: 'az', name: 'Emil Musayev', gender: 'male', partnerName: 'Aytac', partnerGender: 'female',
    slotId: '2026-12-05-19', timeZone: 'Asia/Baku',
  });
  expect(az).toBe('Salam, Emil bəy! Sizin Aytac xanım ilə olan praktikanız 5 dekabr 19:00 tarixinə təyin edilmişdir. Əgər saat və gün uyğun deyilsə, dəyişə bilərsiniz.');
  expect(az.toLowerCase()).not.toMatch(/hazır|qorx|yoxla|imtahan|join|təsdiq/);

  // Unknown gender → the name alone, never a wrong title.
  const plain = matchNotifyMessage({ lang: 'az', name: 'Emil', gender: 'na', partnerName: 'Aytac', slotId: '2026-12-05-19' });
  expect(plain).toBe('Salam, Emil! Sizin Aytac ilə olan praktikanız 5 dekabr 19:00 tarixinə təyin edilmişdir. Əgər saat və gün uyğun deyilsə, dəyişə bilərsiniz.');

  // Learner's own clock: 00:00 Baku on 6 Dec = 23:00 on 5 Dec in Istanbul.
  const tr = matchNotifyMessage({
    lang: 'tr', name: 'Samet Eroglu', gender: 'male', partnerName: 'Aytac', partnerGender: 'female',
    slotId: '2026-12-06-00', timeZone: 'Europe/Istanbul',
  });
  expect(tr).toBe('Merhaba Samet Bey! Aytac Hanım ile pratiğiniz 5 Aralık 23:00 tarihine planlanmıştır. Saat ve gün size uygun değilse, değiştirebilirsiniz.');

  const ru = matchNotifyMessage({ lang: 'ru', name: 'Ivan', gender: 'male', partnerName: 'Polad', slotId: '2026-12-05-19' });
  expect(ru).toBe('Здравствуйте, Ivan! Ваша практика с Polad назначена на 5 декабря 19:00. Если время или день вам не подходят, вы можете их изменить.');

  const en = matchNotifyMessage({ lang: 'en', name: 'Sam', partnerName: 'Polad', slotId: '2026-12-05-19' });
  expect(en).toBe('Hi Sam! Your practice with Polad is scheduled for 5 December 19:00. If the time or day doesn\'t suit you, you can change it.');
});

test('softPauseCheckMessage uses polite Siz across all 4 languages without fear/ready wording', () => {
  for (const lang of ['az', 'tr', 'ru', 'en']) {
    const msg = softPauseCheckMessage({ lang, name: 'Asli' });
    expect(msg).toContain('Asli');
    expect(msg.toLowerCase()).not.toMatch(/hazır|ready|qorx|yoxla|imtahan/);
  }
  expect(softPauseCheckMessage({ lang: 'az', name: 'Asli' })).toContain('dayandıra bilərik');
});

test('academyGuideMessage embeds valid speaklab.me/academy chapter URL across all languages', () => {
  expect(academyGuideMessage({ lang: 'az', name: 'Emil', chapterKey: 'install' }))
    .toContain('https://speaklab.me/academy/?c=T02&ch=ch1&lang=az');
  expect(academyGuideMessage({ lang: 'tr', name: 'Emil', chapterKey: 'schedule' }))
    .toContain('https://speaklab.me/academy/?c=T02&ch=ch2&lang=tr');
  expect(academyGuideMessage({ lang: 'ru', name: 'Ivan', chapterKey: 'call' }))
    .toContain('https://speaklab.me/academy/?c=T02&ch=ch3&lang=az');
});

test('newcomerGridMessage offers 2 concrete times when provided, uses polite Siz, and omits hours when empty', () => {
  const withSlots = newcomerGridMessage({
    lang: 'az', name: 'Imran Hashimov', slots: ['2026-11-24-19', '2026-11-26-21'], timeZone: 'Asia/Baku',
  });
  expect(withSlots).toContain('Çərşənbə axşamı 19:00 yoxsa Cümə axşamı 21:00');
  expect(withSlots).toContain('səviyyənizə');
  expect(withSlots.toLowerCase()).not.toMatch(/hazır|qorx|yoxla|imtahan/);

  for (const lang of ['az', 'tr', 'ru', 'en']) {
    const bare = newcomerGridMessage({ lang, name: 'Test User', slots: [] });
    expect(bare).not.toMatch(/\d{1,2}:\d{2}/);
  }
});

test('inviteRegularMessage and formatTwoSlots work across all 4 languages with polite Siz', () => {
  expect(formatTwoSlots(['2026-11-24-19', '2026-11-25-20'], 'Asia/Baku', 'en')).toBe('Tuesday 19:00 or Wednesday 20:00');
  const msg = inviteRegularMessage({
    lang: 'az', name: 'Sabina', targetName: 'Khadija', targetLevel: 'A2',
    slots: ['2026-11-24-19', '2026-11-25-20'], timeZone: 'Asia/Baku',
  });
  expect(msg).toContain('Sabina');
  expect(msg).toContain('Khadija (A2)');
  expect(msg).toContain('istəyərsiniz');
  expect(msg).toContain('Çərşənbə axşamı 19:00 yoxsa Çərşənbə 20:00');
  expect(waHref('+994 50 111 22 33', 'Hi')).toBe('https://wa.me/994501112233?text=Hi');
  expect(waHref('', 'Hi')).toBeNull();
});

test('waHref: local AZ numbers get 994; an Android browser opens WhatsApp Business', () => {
  expect(waHref('050 111 22 33', 'Hi')).toBe('https://wa.me/994501112233?text=Hi');
  expect(waHref('50 111 22 33', 'Hi')).toBe('https://wa.me/994501112233?text=Hi');
  expect(waHref('00994501112233', 'Hi')).toBe('https://wa.me/994501112233?text=Hi');
  expect(waHref('+90 532 123 45 67', 'Hi')).toBe('https://wa.me/905321234567?text=Hi');
  const android = { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' } };
  const href = waHref('0501112233', 'Salam Ə', android);
  expect(href.startsWith('intent://send/?phone=994501112233&text=Salam%20%C6%8F#Intent;scheme=whatsapp;')).toBe(true);
  expect(href).toContain('package=com.whatsapp.w4b;');
  expect(href.endsWith(`S.browser_fallback_url=${encodeURIComponent('https://wa.me/994501112233?text=Salam%20%C6%8F')};end`)).toBe(true);
  const iphone = { navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } };
  expect(waHref('0501112233', 'Hi', iphone)).toBe('https://wa.me/994501112233?text=Hi');
  const app = { ...android, Capacitor: { isNativePlatform: () => true } };
  expect(waHref('0501112233', 'Hi', app)).toBe('https://wa.me/994501112233?text=Hi');
});
