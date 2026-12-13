# SpeakLab — 2026 İllik Hesabat (Aprel – Dekabr 2026)

> **Mənbə:** Canlı production Firestore read-only çıxarışı (`scripts/pull_2026_annual_stats.cjs`, 2026-12-13 17:23 Bakı; 7 test hesabı çıxarılıb) və `origin/main` git tarixçəsi (28 Aprel – 13 Dekabr 2026). **Heç bir rəqəm təxmin edilməyib və şişirdilməyib.**

---

## Hissə 1 — İctimai Hesabat (İcma & Sosial Paylaşım Üçün)

### Bir ildə nə qurduq?
2026-cı ilin **28 Aprel** tarixində ilk kod sətri ilə başlayan SpeakLab, 8 ayda sadə bir ideyadan real insanların ingiliscə danışdığı və hər söhbətdən sonra öz dilində AI nitq analizi aldığı tam platformaya (Web/PWA + Android Google Play) çevrildi.

### 2026 Rəqəmlərlə (Real Production Data)
| Göstərici | 2026 Nəticəsi |
|---|---|
| İlk buraxılışdan bugünə kod yeniləmələri | **842+ commit** (Aprel – Dekabr 2026) |
| Real qeydiyyatdan keçən üzvlər | **126 nəfər** (test hesabları xaric) |
| Qoşulan ölkələr | **5+ ölkə** (Azərbaycan 40, Türkiyə 6, ABŞ 3, Böyük Britaniya 1, digər 1 — onboarding üzrə) |
| Ümumi canlı danışıq praktikası | **5,175 dəqiqə (~86 saat)** |
| Tamamlanan AI nitq analizi hesabatları | **349 hesabat** (387 ümumi analiz qeydi; AZ / TR / RU dillərində) |
| Planlı praktikada iştirak (`attended`) | **96 təsdiqlənmiş praktika iştirakı** |
| Müəllim kabineti & bağlı tələbələr | **10 aktiv müəllim profili · 15 bağlı tələbə** |
| Tədris məzmunu | **50+ gündəlik mövzu · A1/A2/B1 podkastlar · 40+ təsvir videosu · SpeakLab Academy (`T02` + `T03`)** |

### 2026-nın Ən Böyük Məhsul Addımları
1. **Aprel – İyul:** Sıfırdan Agora canlı səsli zəng otağı, gündəlik mövzular, söz/idiom/sual kartları və ilk AI nitq təhlili hesabatı (283 commit təkcə İyul ayında).
2. **Avqust – Sentyabr:** Müəllim kabineti (`/teacher`), şagird irəliləyiş izləməsi, məxfilik qorunması (müəllim yalnız xəta növlərini görür, söhbət mətnini yox) və Google Play Android buraxılışı.
3. **Oktyabr:** Həftəlik planlayıcı (`Plan` tabı), istifadəçinin öz saat qurşağında həftəlik cədvəl, etibarlılıq sistemi və AInur şəkilli/videolu təsvir praktikası.
4. **Noyabr:**
   - Sabit 21:00 ritualından istənilən saatlıq çevik praktikaya keçid.
   - Gemini audio nitq təhlili (artıq yalnız mətni yox, real səsi/tələffüzü eşidir).
   - **A1 / A2 / B1** 3-səviyyəli karaoke podkastlar («Leyla & Sam»).
   - **Tətbiqdaxili SpeakLab Academy** (`/academy`, AZ & TR video bələdçilər), **Guest Mode** və **AZ / TR / RU** əsas ekran lokalizasiyası.
5. **Dekabr:** SpeakLab Team host sistemi, qadınlar üçün ayrıca host saatları, sadələşdirilmiş komanda ekranları və Register-dən artıq «Student/Teacher» baryerinin çıxarılması (`v1.29`).

---

## Hissə 2 — Daxili Post-Mortem (Dürüst Diaqnoz — Yalnız Komanda Üçün)

2026-da **məhsulu qurduq**, amma **aktivasiya və matching huni-ni qura bilmədik**. Rəqəmlər bunu açıq göstərir:

### 1. Reklam Pulu Niyə Boşuna Getdi?
- **Son 30 günün (13 Noyabr – 13 Dekabr 2026) reallığı:**
  - `onboarding` tamamlayan: **17 nəfər**
  - `attendance`: **28 `unmatched`** (platforma partnyor tapa bilmədi!) + **15 `no_show`** + **3 `partner_no_show`** + **2 `cancelled`** — qarşılığında cəmi **5 `attended`**!
  - `matchOffers` (son 30 gün): **0 `confirmed`**, **9 `expired`**, **5 `cancelled`**, **1 `pending`**.
- **Bütün 2026 üzrə `matchOffers` dönüşümü:** **86 təklifdən yalnız 4-ü təsdiqlənib (4.7%)**, 38-i vaxtı bitib (`expired`, 44%), 33-ü ləğv olunub (`cancelled`, 38%).
- **Ümumi qeydiyyat → ilk zəng:** 126 real hesabdan yalnız **26 nəfər (20.6%)** həyatında ən azı 1 zəng edib; onboarding-i 51 nəfər (40.5%) tamamlayıb.

### 2. Beş Kök Səbəb
1. **Qeydiyyat & Onboarding Sürtünməsi:** Register ekranında «Student / Teacher» seçimi Google/Email düymələrini kilidləyirdi (bu buraxılışda `v1.29` silindi). 11 addımlı onboarding isə yeni gələnlərin ~45–55%-ni hələ vaxt seçməmiş itirirdi.
2. **Soruşmadan Bron Etmə → `no_show`:** `FirstMatchReveal` istifadəçidən «hazırsanmı?» soruşmadan avtomatik host bronu yaradırdı. İstifadəçi özü seçmədiyi vaxta gəlmir (`no_show`) və ya «Not now» basıb boş `/plan` ekranına düşürdü.
3. **Hazır Olmayan İstifadəçi Üçün Retention Yoxluğu:** «Hələ hazır deyiləm» deyən istifadəçini 3 gün tətbiqdə saxlayacaq (Academy + Podcast + AInur) və sonra yumşaq şəkildə canlı zəngə gətirəcək axın yox idi.
4. **Matching Likvidlik Böhranı (70 `unmatched`):** Az sayda aktiv istifadəçinin saatları həftənin 168 saatına səpələnirdi. İki nəfərin eyni saata düşmə ehtimalı riyazi olaraq çox aşağı qalırdı; host saatları isə yalnız 1–2 nəfərə bağlı idi.
5. **Müəllim Kanalı Sıralama Səhvi:** 10 müəllim profili yaradılsa da, son 30 gündə müəllim dəvəti ilə gələn yeni tələbə sayısı demək olar ki, 0 olub. Səbəb aydındır: **müəllimlər boş və ya tanınmayan tətbiqə tələbə gətirmir** — əvvəl canlı icma, partner axını və populyarlıq qurulmalıdır.

### 3. 2027-yə Aparılan 3 Dəmir Dərs
1. **`Attended ≥ 30%` və `Unmatched < 15%` olana qədər soyuq reklama 0 AZN.**
2. **Saatları 168 saata yayma — həftədə 3–4 «Ən Aktiv Praktika Pəncərəsi» (Peak Windows) ətrafında topla + T−3 saat «Gəlirsən?» təsdiqi.**
3. **İstifadəçidən əvvəl soruş, hazır deyilsə içəridə saxla (3 günlük Kəşf & İsinmə axını), hazır olanı isə 24–48 saat içində real söhbətə çıxar.**
