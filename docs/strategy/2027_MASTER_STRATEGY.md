# SpeakLab — 2027 Master Strategiya, Promoting, Matching 2.0 & Onboarding Siyasəti

> **Tarix:** 13 Dekabr 2026
> **Əsas baza:** Real production datası (`2026_ANNUAL_REPORT.md` — son 30 gündə 28 `unmatched`, 18 `no_show`, cəmi 5 `attended`; bütün zamanlar 86 `matchOffer`-dən 4 `confirmed` = 4.7%).
> **Şimal Ulduzu Metrikası (North Star):** **Həftədə ≥ 1 canlı praktika (`attended ≥ 2 dəq`) edən unikal istifadəçi sayı.**

---

## 1. İlk Təmas Siyasəti & Reklam Qapısı (Maddə #2)

### Niyə əvvəlki reklam pulu boşuna getdi?
Reklamın gətirdiyi istifadəçi 3 yerdə itdi:
1. **Qeydiyyat baryeri:** Register-də «Student/Teacher» seçimi (`v1.29`-da silindi).
2. **Hazır adama belə praktika təyin edilə bilməməsi:** Son 30 gündə **28 `unmatched`**, **9 `expired` təklif**, **0 `confirmed` təklif**. Hazır istifadəçi vaxtını daxil etdi, tətbiq ona partnyor tapmadı — və ya soruşmadan bron etdi, istifadəçi gəlmədi.
3. **Soyuq ilk təmas:** Yeni gələnə link atmaq işləmir (əvvəlki sınaqda 0/11).

### Dəmir Reklam Qapısı (Paid Ads Hard Gate)
Aşağıdakı **3 şərtin hamısı** ardıcıl 2 həftə canlı datada təsdiqlənənə qədər **soyuq performans reklamına (Meta/TikTok/Google Ads) 0 AZN xərclənir**:
| Metrika | İndiki hal (Son 30 gün) | Reklam açmaq üçün minimum hədd |
|---|---|---|
| `Signup → Onboarding` | ~40–55% | **≥ 70%** |
| `Booked → Attended` (ilk zəng) | ~15–20% (yeni gələnlərdə 0%) | **≥ 35%** |
| `Unmatched` nisbəti | **53%** (28 / 53 sətir) | **< 15%** |

### İlk Təmas Protokolu (First-Contact SLA — ilk 2 saat)
1. **0–5 dəqiqə (Tətbiq daxilində):** Onboarding bitəndə **soruşub seçdirən** ekran (aşağıda §5).
2. **0–2 saat (İnsan təması — WhatsApp):** Yeni qeydiyyatlıya soyuq link YOX, Poladın **15 saniyəlik öz səsli salamı** + 2 konkret saat təklifi:
   > *«Salam [Ad] bəy/xanım, mən Polad — SpeakLab-ın qurucusuyam. İlk 15 dəqiqəlik söhbəti birlikdə edə bilərik: sabah saat 19:00, yoxsa 21:00 daha uyğundur?»*
   *(Qayda: Qorxu, utanc, dərs/imtahan sözü heç vaxt işlədilmir.)*
3. **Zəngdən 3 saat əvvəl:** Push + WhatsApp «Gəlirsən?» 1 kliklik təsdiq.

---

## 2. Matching 2.0 — Tətbiqin Yaşam Mühərriki (Maddə #6)

> **Əsas həqiqət:** *«Əgər matching yaratma inkişaf etməsə, irəli gedə bilməyəcəyik.»*
> Hazırda 86 `matchOffer`-in 44%-i vaxtı bitib (`expired`), 38%-i ləğv olunub, cəmi **4.7%-i** zəngə çevrilib. Bunun səbəbi kodun səhvi yox, **likvidlik memarlığıdır**: 20 aktiv adam 168 saata səpələnəndə kəsişmə olmur; üstəlik iki-tərəfli 48 saatlıq «təklif gözləmə» modeli impulsu öldürür.

### Matching 2.0-ın 5 Sütunu (Növbəti `v1.30` Mühəndislik Dalğası)

1. **Sabit «Pik Praktika Pəncərələri» (Peak Practice Windows):**
   - Saat seçimi 168 saata yayılmaq əvəzinə həftədə **4 sabit əsas pəncərə** önə çıxarılır (məs. **B.e · Çər · Cüm · Baz — 20:00–22:00 Bakı**).
   - Onboarding və Plan cədvəlində 1 kliklik **«Ən aktiv saatları seç»** düyməsi olur. Likvidlik 40x sıxlaşır → `unmatched` kəskin düşür.
2. **İki-Tərəfli Gözləmədən «Dərhal Təsdiqli Slot»a Keçid:**
   - 48 saatlıq soyuq `matchOffer` gözləməsi yerinə istifadəçi özü **açıq saatı görür və 1 kliklə götürür** (hazırda qarşı tərəfdə gözləyən real adam və ya host var → 100% dərhal `confirmed` bron!).
3. **T−3 Saat «Gəlirsən?» Check-in + Avtomatik Əvəzetmə:**
   - Zəngdən 3 saat əvvəl hər iki tərəfə push: **«Bu gün 20:00 — Gəlirəm»**.
   - T−60 dəqiqədə təsdiq etməyənin yeri **avtomatik boşalır**; gələn tərəfə isə eyni saatda boş olan başqa istifadəçi və ya standby İcma Hostu bağlanır. Nəticə: `partner_no_show` → 0-a yaxınlaşır.
4. **3 Pilləli Təklif Hovuzu (Supply Ladder):**
   - **Pillə 1 (SpeakLab Team):** Polad + Aytac (qadınlar üçün saatlar).
   - **Pillə 2 (İcma Hostları — B2/C1 aktiv üzvlər):** Həftədə 3–5 pik saatda yeni gələnlərlə 15 dəq danışan seçilmiş B2/C1 üzvlər → qarşılığında **pulsuz limitsiz aylıq praktika + «Community Host» nişanı** (xərc: 0 AZN!).
   - **Pillə 3 (Etibarlı Peer-lər):** `reliability = clean` və `attended ≥ 1` olan eyni/yaxın CEFR səviyyəli üzvlər.
5. **Yeni Gələnə Heç Vaxt Boş Ekran Göstərməmək:**
   - Əgər seçdiyi saatlarda 0 kəsişmə varsa, tətbiq dərhal ən yaxın **3 Pik Pəncərə** slotunu göstərir (1 kliklə seç).

---

## 3. Onboarding & Retention Siyasəti (Maddə #7)

### Suallara konkret cavablar:
- **Userə praktikanı necə təyin edirik?** — İstifadəçinin özünün 1 kliklə seçdiyi konkret slotla (heç vaxt xəbərsiz/gizli bron yox).
- **Təyin etməzdən əvvəl soruşuruqmu?** — **BƏLİ.** Onboarding bitəndə tək bir aydın ekran gəlir:
  - **«İlk 15 dəqiqəlik söhbətini indi təyin edək?»**
  - **[Bəli — 3 uyğun vaxtdan birini seç]** vs **[Əvvəl tətbiqi kəşf edim]**
- **Əgər hazır deyilsə, istifadəçini özümüzdə necə saxlayırıq?** — Boş `/plan` ekranına atmaq **QADAĞANDIR**. «Əvvəl kəşf edim» seçən istifadəçi `newcomerPath.state = 'warming'` (72 saat peer-bron qoruması) alır və Today ekranında **3 Günlük Kəşf & İsinmə Marşrutunu** görür:

| Gün | İstifadəçinin gördüyü mikro-addım (2–5 dəq) | Məqsəd |
|---|---|---|
| **Gün 1 (Dərhal)** | **SpeakLab Academy `T02` (1 dəq video)** + Günün mövzusundan **A1/A2/B1 Podcast** (2 dəq dinlə) | Tətbiqi başa düşmək, səsli mühitə alışmaq |
| **Gün 2 (+24 saat)** | **Şəkil/Video Təsviri** (5 söz + model cavab) + **AInur 3 dəq qısa sınaq** | İlk dəfə səsini çıxarmaq, rahatlıq qazanmaq |
| **Gün 3 (+48–72 saat)** | Sakit kart: **«İlk 15 dəqiqəlik canlı söhbətini seç»** (3 konkret pik saat) + Admin-dən **15 san WhatsApp səsli dəvət** | Canlı zəngə keçid (`attended ≥ 1`) |

- **Onboarding Sürtünmə İslahatı (`v1.30`):** 11 addımdan **6 əsas addıma** endirilir (`Dil/Səviyyə → Yaş/Cins → WhatsApp → Bildiriş → Saatlar [1-klik Pik Pəncərələr] → «İndi vaxt seç / Əvvəl kəşf edim»`) + hər addımda `stepReached` yazılır ki, itki nöqtəsi kor-koranə deyil, dəqiq ölçülsün.

---

## 4. Partner-First & Populyarlıq Sıralaması (Maddə #5)

> **Dəmir qayda:** *Müəllimləri tətbiqə cəlb etməyin yollarını böyütməzdən ƏVVƏL partner tapılmalı və tətbiqin populyarlığı təmin olunmalıdır.*
> **Səbəb:** Heç bir nüfuzlu müəllim öz tələbəsini «partnyor tapılmayan» və ya hələ tanınmayan tətbiqə yönləndirməz. Müəllimlər **hazır işləyən, canlı, populyar kluba** qoşulurlar.

### 3 Mərhələli Sıralama
1. **Mərhələ A — Strateji Partner & Likvidlik Bazası (Dekabr 2026 – Fevral 2027):**
   - **Kimlər?**
     1. **Universitet danışıq klubları & tələbə təşkilatları** (ADA, UNEC, BDU, BHOS, ADNSU English Speaking Clubs) — hər klubdan 15–30 nəfər eyni həftə gələndə matching anında canlanır.
     2. **Xaricdə təhsil / IELTS hazırlıq icmaları & gənclər mərkəzləri** (Telegram/WhatsApp qrupları olan tərəfdaşlar).
     3. **Əməliyyat / Growth Partner (həmtəsisçi və ya icma meneceri):** Polad-ın təkbaşına həm kod, həm kontent, həm hostluq, həm satış yükünü bölüşəcək, sosial/icma əlaqəsi güclü 1 strateji tərəfdaş.
   - **Partnerə təklif:** Klub üzvlərinə 30 gün pulsuz tam giriş + klubun öz adına həftəlik SpeakLab Praktika Gecəsi + AI nitq hesabatı.
   - **Çıxış həddi:** Həftədə **≥ 25 `attended`** praktika, `Unmatched < 15%`.

2. **Mərhələ B — Görünən Populyarlıq & Sosial Sübut (Mart – May 2027):**
   - Həftədə 30–50+ `attended` praktika, Google Play-də **4.6+ ulduz** (real 30+ rəy), icazəli 10–15 saniyəlik real tələbə təcrübələri, **KOBİA «Startap» şəhadətnaməsi** (3 illik vergi güzəşti + rəsmi etibar).
   - Yalnız bu baza yarandıqdan sonra Mərhələ C açılır.

3. **Mərhələ C — Müəllimlərin Sistemli Cəlbi (İyun 2027+):**
   - Artıq dolu, canlı, tanınan platforma + real rəqəmlərlə müəllimlərə çıxış.

---

## 5. Promoting Siyasəti & Məşhur Müəllim Şərtləri (Maddə #3)

### Orqanik Promoting Mühərriki (Həftəlik Sabit Ritim)
1. **Instagram / TikTok (`@speaklab.az`) — Həftədə 3 Reels:**
   - **2 video:** R04 uğur şablonu (2,946 reach, 68 save, 37 share) — *fiziki «indi sına» tələffüz testləri* (30–40 san, dərhal ilk saniyədə hərəkət, qorxu dili yox, «dostuna göndər» CTA).
   - **1 video:** Real tətbiq ekranı (canlı zəng + Gemini səsli analiz + 15 dəqiqənin real faydası) və ya Polad-ın xam founder paylaşımı.
2. **YouTube (`@speakllab`) — Həftədə 1 Epizod + 4 Shorts:**
   - A1/A2 «Leyla & Sam» podkastı (TR & AZ axtarış boşluğu; hər epizoddan 4 Shorts kəsilir).
3. **Ölçmə (Kor uçuşa son):**
   - Platforma bio linkləri: `?ref=ig`, `?ref=tt`, `?ref=yt` + qeydiyyat/onboarding-də 1 kliklik *«Bizi haradan gördünüz?»* seçimi + Google Play UTM.
   - Play Store listing yeniləməsi (`PLAY_STORE_UPDATE.md`: EN/AZ/TR skrinşotlar, ASO açar sözlər).

### Məşhur Müəllimlərlə Əməkdaşlıq Şərtləri Matrisi (Mərhələ C — İyun 2027+)
> **Əsas prinsip:** Şagirdin ödənişindən gizli faiz/komissiya **YOXDUR** (etibarı zədələyir). Ödəniş və ya dəyər **şəffaf, ölçülə bilən və yalnız real nəticəyə (`attended`) bağlıdır.**

| Pillə | Müəllim profili | Təklif & Şərtlər | Nə qazanırlar? | SpeakLab nə qazanır? |
|---|---|---|---|---|
| **Tier 1** | Fərdi müəllimlər (10–40 şagird) | **Pulsuz** Teacher Dashboard + öz adı ilə şagirdlərinə **«+3 pulsuz praktika hədiyyəsi»** linki + `Partner Teacher` nişanı. | Şagirdləri dərsdən kənar danışır, müəllim AI xəta hesabatını görür (vaxt qazanır). | Hazır aktiv şagird qrupları (0 AZN CAC). |
| **Tier 2** | Tanınmış müəllimlər / mikro-bloqqerlər (5k–30k izləyici) | **«[Müəllimin Adı] Danışıq Klubu»** — SpeakLab daxilində ayda 2–4 dəfə onun adına xüsusi praktika axşamı + SpeakLab Academy-də qonaq 1 dəqiqəlik video fəsil + birgə Reels (Collab). | Öz brendini texnologiya ilə fərqləndirir, yeni tələbə qazanır. | Auditoriyanın kütləvi gəlişi + eyni saatda yüksək matching likvidliyi. |
| **Tier 3** | Məşhur müəllimlər / böyük influenserlər (30k–150k+) | **Hibrid müqavilə:** Kiçik sabit istehsal haqqı (və ya barter) + **yalnız ilk canlı zəngini (`attended ≥ 2 dəq`) tamamlayan hər unikal istifadəçi başına performans bonusu** (məs. 2–4 AZN / `attended` user, boş klikə/qeydiyyata 0 AZN; xüsusi `?ref=teacher_name` ilə izlənilir). | Auditoriyası real fayda görür, gəlir şəffafdır. | Sıfır yanmış büdcə — yalnız real danışan istifadəçiyə ödəniş. |

- **Müəllim Academy (`T04`):** Mərhələ C-dən əvvəl `catalogue.json`-a `audience: 'teacher'` ilə 3 qısa video fəsil (`Kabinet və dəvət linki`, `Şagird hesabatını oxumaq`, `/teach` dərs rejimi) əlavə olunur (`v1.29`-da `Academy.jsx` artıq `audience: 'teacher'` dəstəyini hazır edir!).

---

## 6. 2027 SpeakLab Hədəfləri & Rüblük Yol Xəritəsi (Maddə #4 — iOS daxil)

### 2027 Yekun Hədəfləri (Dekabr 2027)
| Sahə | 2026 Yekun (Real) | 2027 Hədəfi |
|---|---|---|
| Həftəlik `attended` unikal istifadəçi (North Star) | 1–5 / həftə | **150–200+ / həftə** |
| İlk zəngə dönüşüm (`Onboarded → Attended`) | ~10–20% | **≥ 40%** |
| `Unmatched` nisbəti | 53% (son 30 gün) | **< 10%** |
| Platformalar | Web/PWA + Android | **Web/PWA + Android + iOS (App Store)** |
| Rəsmi ödəniş | Manual/WhatsApp | **Google Play Billing + Apple IAP / Rəsmi ödəniş + KOBİA Startap** |
| Strateji tərəfdaşlar | 0 aktiv klub | **5+ universitet/icma klubu + 20+ aktiv Partner Teacher** |
| Bazar | Əsasən AZ | **AZ (əsas) + TR (ikinci bazar)** |

### Rüblük İcra Planı

#### **Q1 2027 (Yanvar – Mart) — Mühərriki Düzəlt & Likvidlik Qur**
- **Məhsul (`v1.29` → `v1.30`):**
  - `v1.29` (Dekabr 2026 — **hazırdır**): Register-dən Student/Teacher seçiminin silinməsi, Teacher Academy görünüşü.
  - `v1.30` (Yanvar 2027): Matching 2.0 (Peak Practice Windows, T−3 saat «Gəlirsən?» check-in + avtomatik slot boşaltma, İcma Hostları), Onboarding 2.0 (6 addım, `stepReached`, soruşub seçdirmə + 3 günlük Kəşf/İsinmə Retention kartı), `?ref=` atribusiya.
- **Böyümə:** 2026 İllik Hesabat kampaniyası, ilk **2 universitet/icma partneri**, 3–5 B2/C1 İcma Hostu, həftədə 3 orqanik Reels + 1 YouTube podkast.
- **Hüquqi:** VÖEN + **KOBİA «Startap» şəhadətnaməsi** müraciəti.
- **Q1 Qapısı:** Həftəlik ≥ 25 `attended`, `Unmatched < 15%`.

#### **Q2 2027 (Aprel – İyun) — iOS App Store Buraxılışı & Ödəniş İnfrastrukturu**
- **iOS App Store Layihəsi (Yüksək prioritet — AZ/TR-də iPhone payı çox yüksəkdir və iOS PWA-da push/OAuth zəifdir):**
  1. Apple Developer Program qeydiyyatı (\$99/il).
  2. `@capacitor/ios` əlavəsi + CI-da macOS build (GitHub Actions / Xcode Cloud — yerli Mac olmadan da build/TestFlight mümkündür).
  3. **Apple Sign-In** inteqrasiyası *(App Store Review 4.8 qaydalarına görə Google Sign-In olan hər tətbiqdə Apple Sign-In məcburidir!)*.
  4. **APNs (Firebase iOS Push)** + Agora iOS fon audio / mikrofon icazələri (`NSMicrophoneUsageDescription`, `UIBackgroundModes: audio`).
  5. **TestFlight Beta** (20 iPhone istifadəçisi ilə 2 həftə sınaq) → **App Store Production Buraxılışı**.
- **Ödəniş:** Play Billing & App Store IAP uyğunluğu (yaxud şəffaf abunəlik axını).
- **Q2 Qapısı:** iOS canlıda, həftəlik ≥ 60 `attended`, Play Store + App Store 4.6+ reytinq.

#### **Q3 2027 (İyul – Sentyabr) — Populyarlıq → Məşhur Müəllimlər & TR Genişlənməsi**
- `T04 Müəllim Bələdçisi` Academy seriyası (`audience: 'teacher'`).
- Tier 1/2/3 şərtləri ilə ilk **10 aktiv müəllim + 2–3 tanınmış müəllimlə «Danışıq Klubu»** kampaniyası.
- **Türkiyə (TR) pilotu:** TR host hovuzu + YouTube/IG TR kontenti + TR pik praktika saatları.
- Reklam qapısı keçilərsə, kiçik nəzarətli performans reklamı (yalnız `CPA per attended call` əsasında).
- **Q3 Qapısı:** Həftəlik ≥ 120 `attended`.

#### **Q4 2027 (Oktyabr – Dekabr) — Ölçəkləmə & Müstəqil Dərs Ekosistemi**
- **Daxili Müəllim Dərs Otağı** (Agora üzərindən Google Meet-ə ehtiyac qalmadan `/teach` + canlı audio/ekran dərsi).
- Özünü maliyyələşdirən aylıq gəlir (MRR) + 2027 İllik Hesabatı.
- **Q4 Qapısı:** Həftəlik **150–200+ `attended`**, stabil paket yenilənməsi.
