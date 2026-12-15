import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Award, CheckCircle2, ChevronLeft, Loader2, Mic, Square, Users, Volume2,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { FUNCTIONS_BASE } from '../constants';
import { getTodayContent } from '../data/weeklyContent';
import { gamText } from '../data/gamificationCopy';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import {
  extractSayItBetterItems,
  fallbackSayItBetterItems,
  matchSpokenPhrase,
  speakEnglishPhrase,
  stopEnglishSpeech,
} from '../utils/phraseMatch';
import { awardDrillXp } from '../utils/speakingXp';
import { recordFunnelMilestone } from '../utils/funnelEvents';
import { sfxDrillHit, sfxXpBurst } from '../utils/sfx';
import Button from '../components/ui/Button';
import WordDiff from '../components/ui/WordDiff';
import '../components/gamification/gamification.css';

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result || '').split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/**
 * Wave 5 (#9b) Differentiator #1: Post-Call / Post-Describe "Say It Better" Loop.
 * Takes up to 3 real erroneous sentences from the learner's own session, lets
 * them hear the natural upgrade, and re-say it aloud using a single MediaRecorder
 * + aiLiveCaption word match → earns objective +30 XP.
 */
export default function SayItBetter({ user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const gt = useCallback((k, v) => gamText(lang, k, v), [lang]);
  const content = useMemo(() => getTodayContent(), []);

  const passedItems = useMemo(() => {
    const raw = location.state?.items;
    if (Array.isArray(raw) && raw.length) {
      return raw.filter((x) => x?.original && (x?.better || x?.corrected)).slice(0, 3)
        .map((x) => ({ original: x.original, better: x.better || x.corrected, why: x.why || x.reason || '' }));
    }
    return [];
  }, [location.state]);

  const [items, setItems] = useState(passedItems);
  const [fromOwn, setFromOwn] = useState(passedItems.length > 0);
  const [loading, setLoading] = useState(passedItems.length === 0);
  const [idx, setIdx] = useState(0);
  const [recording, setRecording] = useState(false);
  const [checking, setChecking] = useState(false);
  const [heard, setHeard] = useState('');
  const [match, setMatch] = useState(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);

  useEffect(() => () => {
    stopEnglishSpeech();
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  }, []);

  // Load up to 3 real fixes from the learner's own latest completed analysis (bounded limit(5)).
  useEffect(() => {
    if (passedItems.length > 0 || !user?.uid) {
      setLoading(false);
      return undefined;
    }
    let alive = true;
    const q = query(
      collection(db, 'callAnalysis'),
      where('userId', '==', user.uid),
      limit(6),
    );
    getDocs(q)
      .then((snap) => {
        if (!alive) return;
        const docs = snap.docs
          .map((d) => d.data())
          .filter((d) => d && d.status === 'done')
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        for (const docData of docs) {
          const extracted = extractSayItBetterItems(docData, 3);
          if (extracted.length > 0) {
            setItems(extracted);
            setFromOwn(true);
            setLoading(false);
            return;
          }
        }
        setItems(fallbackSayItBetterItems(content));
        setFromOwn(false);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setItems(fallbackSayItBetterItems(content));
        setFromOwn(false);
        setLoading(false);
      });
    return () => { alive = false; };
  }, [content, passedItems.length, user?.uid]);

  const current = items[idx] || null;

  const stopRecordingAndCheck = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setRecording(false);
  }, []);

  const startRecording = async () => {
    if (recording || checking || !current) return;
    stopEnglishSpeech();
    setErr('');
    setHeard('');
    setMatch(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (!blob.size || !auth.currentUser) {
          setErr(gt('sib.errRetry'));
          return;
        }
        setChecking(true);
        try {
          const base64Audio = await blobToBase64(blob);
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch(`${FUNCTIONS_BASE}/aiLiveCaption`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ base64Audio, mimeType: blob.type || 'audio/webm', keywords: [] }),
          });
          const data = await res.json().catch(() => ({}));
          const spoken = String(data.text || '').trim();
          if (!spoken) {
            setErr(gt('sib.errRetry'));
          } else {
            const result = matchSpokenPhrase(spoken, current.better, 70);
            setHeard(spoken);
            setMatch(result);
            if (result.passed) sfxDrillHit();
          }
        } catch {
          setErr(gt('sib.errRetry'));
        }
        setChecking(false);
      };
      rec.start();
      setRecording(true);
    } catch {
      setErr(gt('sib.errMic'));
    }
  };

  const advance = async () => {
    stopEnglishSpeech();
    if (idx + 1 < items.length) {
      setIdx((i) => i + 1);
      setHeard('');
      setMatch(null);
      setErr('');
      return;
    }
    setDone(true);
    sfxXpBurst();
    if (user?.uid) {
      await awardDrillXp(user.uid, 'say_it_better', { modeId: 'say_better', minutesAdded: 1.5 });
      recordFunnelMilestone(user.uid, 'say_it_better_done', { fromOwn, count: items.length }).catch(() => {});
    }
  };

  return (
    <div className="g5-page" lang={lang}>
      <header className="g5-head">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={gt('sib.back')}
          onClick={() => { stopEnglishSpeech(); navigate(-1); }}
          icon={<ChevronLeft size={22} strokeWidth={1.75} />}
        />
        <h1 className="g5-head-title">{gt('sib.title')}</h1>
        {!loading && !done && items.length > 0 && (
          <span className="g5-step-pill">{idx + 1} / {items.length}</span>
        )}
      </header>

      <main className="g5-body">
        {loading ? (
          <section className="g5-card g5-done">
            <Loader2 size={28} className="ai-spin" style={{ color: 'var(--ai)' }} />
            <p className="g5-why">{gt('sib.loading')}</p>
          </section>
        ) : done ? (
          <section className="g5-card g5-card--ai g5-done">
            <div className="g5-done-ring">
              <CheckCircle2 size={36} strokeWidth={1.9} />
            </div>
            <span className="g5-xp-badge">
              <Award size={15} strokeWidth={2.2} aria-hidden="true" />
              {gt('sib.xpEarned')}
            </span>
            <h2 style={{ margin: 0, fontSize: 'var(--fs-h2)', color: 'var(--text-primary)' }}>
              {gt('sib.doneTitle')}
            </h2>
            <p className="g5-why">{gt('sib.doneSub')}</p>
            <div style={{ width: '100%', display: 'grid', gap: 'var(--s-2)', marginTop: 'var(--s-2)' }}>
              <Button full variant="primary" size="lg" icon={<Users size={17} aria-hidden="true" />} onClick={() => navigate('/plan')}>
                {gt('sib.ctaPartner')}
              </Button>
              <Button full variant="secondary" size="md" onClick={() => navigate('/')}>
                {gt('sib.ctaHome')}
              </Button>
            </div>
          </section>
        ) : current && (
          <>
            <section className="g5-card g5-card--ai">
              <span className="g5-kicker">
                {fromOwn ? gt('sib.sourceOwn') : gt('sib.sourceTopic')}
              </span>

              <div>
                <p className="g5-xp-sub" style={{ marginBottom: 6 }}>{gt('sib.youSaid')}</p>
                <WordDiff original={current.original} better={current.better} showBetter={false} size="md" />
              </div>

              <div>
                <p className="g5-xp-sub" style={{ marginBottom: 6, color: 'var(--ai)' }}>{gt('sib.sayThis')}</p>
                <div className="g5-target-words">
                  {(match?.tokens || current.better.split(/\s+/).map((word) => ({ word, hit: false }))).map((tok, i, arr) => (
                    <React.Fragment key={`${tok.word}-${i}`}>
                      <span className={`g5-word${tok.hit ? ' is-hit' : ''}`}>{tok.word}</span>
                      {i < arr.length - 1 ? ' ' : ''}
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {current.why && <p className="g5-why">{current.why}</p>}

              <div className="g5-play-row">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Volume2 size={15} aria-hidden="true" />}
                  onClick={() => speakEnglishPhrase(current.better, 0.96)}
                >
                  {gt('sib.listen')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Volume2 size={15} aria-hidden="true" />}
                  onClick={() => speakEnglishPhrase(current.better, 0.78)}
                >
                  {gt('sib.listenSlow')}
                </Button>
              </div>
            </section>

            {heard && match && (
              <section className={`g5-heard-box${match.passed ? ' is-pass' : ''}`} aria-live="polite">
                <p className="g5-heard-label">
                  {match.passed
                    ? gt('sib.matchGreat', { pct: match.scorePct })
                    : gt('sib.matchTry', { pct: match.scorePct })}
                </p>
                <p className="g5-heard-text">{gt('sib.heard')} “{heard}”</p>
              </section>
            )}

            {err && <p className="g5-err" role="alert">{err}</p>}

            <div style={{ display: 'grid', gap: 'var(--s-2)' }}>
              {recording ? (
                <Button full variant="danger" size="lg" icon={<Square size={17} aria-hidden="true" />} onClick={stopRecordingAndCheck}>
                  {gt('sib.stop')}
                </Button>
              ) : (
                <Button
                  full
                  variant="ai"
                  size="lg"
                  disabled={checking}
                  icon={checking ? <Loader2 size={17} className="ai-spin" aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
                  onClick={startRecording}
                >
                  {checking ? gt('sib.checking') : gt('sib.record')}
                </Button>
              )}

              <Button
                full
                variant={match?.passed ? 'primary' : 'ghost'}
                size={match?.passed ? 'lg' : 'sm'}
                onClick={advance}
                disabled={recording || checking}
              >
                {match?.passed
                  ? (idx + 1 < items.length ? gt('sib.next') : gt('sib.finish'))
                  : gt('sib.skip')}
              </Button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
