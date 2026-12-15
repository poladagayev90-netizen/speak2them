# SpeakLab 2.1 (Wave 6) — Live Device QA Handoff: Kolbi Rebrand, Slide-Show Results, Mobile Layout & Multi-Channel Contact

> **Baseline:** `origin/main` = `8ce023e` (Waves 1–5 live on `https://speaklab-app.vercel.app` & Firebase prod `speak2them-64f2b`, worktree `C:\Users\p\Desktop\speak2them-first-match`).
> **Source:** Polad's live Android phone review on 2026-12-16 (5 Telegram screenshots + message).
> **Strict Rules:** Zero unauthorized external paid API calls (`$0.00`), Plum Design System (single purple family, red only for destructive/errors, `lucide-react` icons only), `firestore-rules-author` mandatory for `firestore.rules`, `CI=true npx react-scripts build` 0 warnings.

---

## Master Checklist (9 Items — Zero Missed Details)

### 1. Full Rebrand: Remove **AInur** Completely → Replace with Mascot **Kolbi**
- **Polad's exact requirement:** *"Ainuru kolbamızı Kolbi adı ilə maskotumuza çevirək aynur tətbiqdən silinir əlli ayaqlı."*
- **Scope:**
  - Replace every user-facing `"AInur"` / `"Aynur"` label across all 4 languages (`az`, `tr`, `ru`, `en`) in `src/data/ainurCopy.js`, `src/data/firstRunCopy.js`, `src/data/gamificationCopy.js`, `src/data/uiChromeCopy.js`, `src/components/BottomNav.jsx`, `src/pages/Home.jsx`, `src/pages/AinurHub.jsx`, `src/pages/AiActivity.jsx`, `src/components/ai/DescribeResultView.jsx`, `src/pages/Ranking.jsx`, `src/pages/History.jsx`, `src/components/firstRun/EntryGateway.jsx`, `src/components/firstRun/FirstMatchReveal.jsx`.
  - Replace `ainur_avatar.png` / `ainur_plum.png` everywhere with a dedicated **Kolbi** mascot avatar component based on SpeakLab's canonical Plum flask mascot (`src/components/Logo.jsx` — *"The Kolba Bubble"*).
  - Keep internal Firestore keys/routes backward-compatible (`/ai-chat`, `source: 'ainur'`, etc.) so zero existing data or bookmarks break; only the brand, avatar, and user-facing copy change to **Kolbi**.

### 2. Result Screen (`DescribeResultView.jsx`) → Full-Screen Animated **Slide-Show with Morph Transitions**
- **Polad's exact requirement:** *"Neticeler sonda slayd show kimi olsun morf effektli keçidlerle. Slayd show bizim çıxarımları önemsenmiş gösterir dostum. Kiçik yazılar önemsenmir. Böyük yazılar gözəl keçidlər daha gözəl görünür slaydlar yazılar chartlar aktiv olsun. Meselen chart çıxdı içi dolur və lazım olan səviyyəyə çatır bax bunlar canlılıq verir. Bu mərhələyə özən göstərək hər detalı özəl işləyərik."*
- **Proposed 5-Slide Interactive Flow** (tap/next/back + segmented story progress bar at top + smooth CSS morph/scale-fade transitions + `prefers-reduced-motion` support):
  1. **Slide 1 — Hero Score Reveal:** Large animated circular score ring filling from `0 → score` (`66/100`), CEFR pill, big bold `positive_first` praise (large readable typography, no tiny clutter).
  2. **Slide 2 — Live Animated 4×25 Skill Charts:** Vocabulary, Accuracy, Fluency, Delivery horizontal bars or animated radial gauges that visibly fill from `0 → X/25` with staggered timing + subtle WebAudio `sfxXpBurst` / `sfxCombo`.
  3. **Slide 3 — Strongest Sentence Spotlight:** Oversized editorial quote card showcasing `best_sentence` (e.g., `"She is wearing a scarf."`) + pronunciation/delivery tip.
  4. **Slide 4 — Smart Corrections (Word-Level Diff, see #3):** Big, clean correction cards with **word-level diff** + direct `"Daha təbii de"` CTA into `/say-it-better`.
  5. **Slide 5 — Benchmark & Next Action:** Founding Member / CEFR benchmark bar (animated fill) + Primary CTA (`"Real partnyor tap"` when in Gateway mode, or `"Say It Better"` / `"Növbəti praktika"`).
  - Plus an optional compact `"Tam hesabat"` toggle on Slide 5 for learners who want to skim everything at once.

### 3. Word-Level Diff in Corrections (Stop Striking Through the Entire Sentence!)
- **Polad's exact requirement:** *"Sehvler duzeldende bütün cümlənin üzərindən xətt çəkmə. Məsələn `he is looking at the portrait` düzdü sadəcə sonradakı söz pisdi."*
- **Implementation:**
  - Build a clean pure helper (`src/utils/wordDiff.js` + `wordDiff.test.js`) using LCS word diff between `original` and `better`.
  - Render unchanged words normally; strike through **only** the deleted/wrong word(s) in subtle red (`--danger-solid`), and highlight **only** the inserted/upgraded word(s) in bold Plum (`--ai` / `--ai-soft`).
  - Apply in both `DescribeResultView.jsx`, `History.jsx`, `CallInsights.js`, and `SayItBetter.jsx`.

### 4. Photo & Video Describing Mobile Viewport Fix (`AiDescribeStage.jsx` + `AiActivity.jsx`)
- **Polad's exact requirement:**
  - *"Tesvir sehife ilk defe açilanda mikrofona basmaq lazımdır düzdür? Amma o hisseni biraz belirtili edek ve ya müvəqqəti sign çıxsın ki insan bilsin hara toxunmalıdır."*
  - *"Problemlərdənin digəri suggested strukturs altda heç görünmür, amma ne cür bir çözüm ede bilerik? 1, 2 xetlik boşluq yaransın deye butonu altamı alaq?"*
  - *"Video məsələsində də həmin problem var alt hissədə görünməyən hissələr var."*
- **Implementation:**
  - Constrain media frame height on mobile (`clamp(170px, 31vh, 250px)` for photo & `clamp(185px, 34vh, 270px)` for portrait video with `object-fit: contain` / rounded Plum frame) so **Keywords + Inline Sentence Starters** fit cleanly above the fold on 667px–800px mobile viewports.
  - Compact the bottom mic dock into a slim, elevated single-row dock (Mic button + `"Bitir və analiz al"` compact side/under action) with generous scroll `padding-bottom` on the stage so nothing is ever clipped behind the dock.
  - Add an unmistakable **first-open temporary pulsing cue + floating tooltip** above the mic button (`"Danışmaq üçün buraya toxun"` / TR / RU / EN) that disappears automatically as soon as the user taps Mic once.

### 5. Gateway Warm-up: 1 Photo + 1 (or 2–3) Curated Funny/Easy Videos
- **Polad's exact requirement:** *"Dostum 1 foto + 1 seçilmiş video təsviri istəyək mi? Video daha maraqlıdır məncə komik və asan videolar seçər 2 və ya 3 ədəd."*
- **Implementation:**
  - Upgrade `?gateway=1` warm-up flow in `AiActivity.jsx` + `EntryGateway.jsx` to support a **mixed deck** (Item 1: approachable photo → Item 2: curated funny/easy video clip from the existing video library, with option for 2–3 curated starter videos).

### 6. Home (`Today`) Screen Bottom Cards Cleanup + Kolbi Routing Fix
- **Polad's exact requirement:**
  - *"Ən altdakı uzananan aynur və start with də yuxarıdakılar kimi bloka çevrilsin, amma start nedir elə? Əgər lazımsızdırsa ləğv et."*
  - *"Ainur butonuna basan kimi görsel çıxır normal çeşidlər çıxsın avtonom olmasın user özü seçəcək hansı aktiviteni."*
- **Implementation (`src/pages/Home.jsx`):**
  - Remove the redundant `"Start with what is there"` static reading row from `Home.jsx`.
  - Replace the wide horizontal `"AInur ile görsel anlatımı"` bar with the same crisp **2-column square tile grid** style used by `Leaderboard | Academy` above: e.g., **Kolbi** (routes to **`/ai-chat`** hub so user chooses Photo / Video / Echo / Say It Better — NEVER auto-jumps to Photo!) paired with **30 san Səsli Cavablar (`/voice-board`)** or **Say It Better (`/say-it-better`)**.

### 7. Hub (`AinurHub.jsx` → Kolbi Hub) & `XpProgressCard.jsx` Typography & Decluttering
- **Polad's exact requirement:** *"Kiçik yazılar ya silinsin, ya da normal görünsün çox kiçik və çoxluq təşkil edən yazıları nəzərə al və düzəlt."*
- **Implementation:**
  - Declutter `XpProgressCard.jsx` on mobile: remove noisy micro-footnotes (e.g., `"XP yalnızca gerçek konuşma dakikaları..."`), bump label/chip font sizes (`>= 13px`), collapse secondary mode pills cleanly or show a clean 2-stat summary (`XP & Rank` + `3-min Daily Goal`), and trim card descriptions in `AinurHub.jsx` to 1 crisp readable line (`14px`) instead of 3 tiny stacked lines.

### 8. Onboarding Multi-Channel Contact: «Sənlə necə əlaqə saxlayaq?» (Not Just WhatsApp!)
- **Polad's exact requirement:** *"senle nece elaqe saxlayaq? bu giris whatsap normen bolmesinde olacaq. whatsapp nomresini bir basa istemiyuecik. instagarm hesabi yazma secenegini de elave edecik. elave neler qoya bilerik dusunerik."*
- **Implementation:**
  - Redesign the WhatsApp step in `Onboarding.jsx` & `firstRunCopy.js` into **«Sənlə necə əlaqə saxlayaq?»** with tappable channel chips:
    1. **WhatsApp** (phone input, existing E.164 normalization)
    2. **Instagram** (`@username` input, validated handle)
    3. **Telegram** (`@username` input — optional if Polad confirms)
    4. **Yalnız tətbiq bildirişləri / İndi yox** (optional low-friction fallback if Polad confirms)
  - Update `firestore.rules` (via **`firestore-rules-author`** subagent!) to allow `contactChannel` (`'whatsapp' | 'instagram' | 'telegram' | 'app'`) and `contactHandle` (bounded string) on `onboarding/{uid}` while preserving existing `whatsapp` field 100% backward-compatible!
  - Update Admin views (`NewcomersCard.jsx`, `AdminMatching.jsx`, `OnboardingDetail`) so Polad sees the chosen channel badge + 1-click open link (`https://instagram.com/<handle>`, `https://t.me/<handle>`, `https://wa.me/<digits>`).

### 9. Open Quick Decisions to Confirm with Polad Before Coding Wave 6
1. **Əlaqə kanalları:** WhatsApp + Instagram yanına **Telegram (`@username`)** və **«İndi yox / tətbiq bildirişi»** əlavə edilsinmi?
2. **Kolbi səsi:** Təsvir sualındakı qısa səs hələlik indiki canlı Bakı səsi qalsın, yoxsa ayrıca Kolba səsi (`voice_0co2zccaq0by`) ilə 1 çağırışda yenilənsin?
3. **Gateway warm-up sayı:** **1 foto + 1 komik video** (2 kart, ~90 san) yoxsa **1 foto + 2 komik video** (3 kart)?
