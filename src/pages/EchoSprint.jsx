import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award, CheckCircle2, ChevronLeft, Flame, Loader2, Mic, RotateCcw, Square, Volume2,
} from 'lucide-react';
import { auth } from '../firebase';
import { FUNCTIONS_BASE } from '../constants';
import { getTodayContent } from '../data/weeklyContent';
import { gamText } from '../data/gamificationCopy';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import {
  buildEchoSprintDeck,
  matchSpokenPhrase,
  speakEnglishPhrase,
  stopEnglishSpeech,
} from '../utils/phraseMatch';
import { awardDrillXp } from '../utils/speakingXp';
import { recordFunnelMilestone } from '../utils/funnelEvents';
import { sfxCombo, sfxXpBurst } from '../utils/sfx';
import Button from '../components/ui/Button';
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
 * Wave 5 (#9b): Echo / Shadow Sprint (60-second Speaking + Listening Reflex Drill).
 * Pulls 5 natural phrases from today's topic (weeklyContent.js), plays via zero-cost
 * Web Speech, captures learner's echo via single MediaRecorder → aiLiveCaption,
 * scores word accuracy, builds a live combo streak, and awards +25 objective XP.
 */
export default function EchoSprint({ user }) {
  const navigate = useNavigate();
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const gt = useCallback((k, v) => gamText(lang, k, v), [lang]);
  const content = useMemo(() => getTodayContent(), []);
  const deck = useMemo(() => buildEchoSprintDeck(content, 5), [content]);

  const [idx, setIdx] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [scores, setScores] = useState([]);
  const [recording, setRecording] = useState(false);
  const [checking, setChecking] = useState(false);
  const [heard, setHeard] = useState('');
  const [match, setMatch] = useState(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const current = deck[idx] || null;

  useEffect(() => () => {
    stopEnglishSpeech();
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  }, []);

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    setRecording(false);
  };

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
        if (!blob.size || !auth.currentUser) { setErr(gt('sib.errRetry')); return; }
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
            const r = matchSpokenPhrase(spoken, current.text, 65);
            setHeard(spoken);
            setMatch(r);
            setScores((prev) => [...prev, r.scorePct]);
            if (r.passed) {
              setCombo((c) => {
                const next = c + 1;
                setBestCombo((b) => Math.max(b, next));
                sfxCombo(next);
                return next;
              });
            } else {
              setCombo(0);
            }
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
    if (idx + 1 < deck.length) {
      setIdx((i) => i + 1);
      setHeard('');
      setMatch(null);
      setErr('');
      return;
    }
    setDone(true);
    sfxXpBurst();
    if (user?.uid) {
      await awardDrillXp(user.uid, 'echo_sprint', { modeId: 'echo', minutesAdded: 1.5 });
      recordFunnelMilestone(user.uid, 'echo_sprint_done', { bestCombo, items: deck.length }).catch(() => {});
    }
  };

  const restart = () => {
    setIdx(0);
    setCombo(0);
    setBestCombo(0);
    setScores([]);
    setHeard('');
    setMatch(null);
    setErr('');
    setDone(false);
  };

  const avgPct = scores.length ? Math.round(scores.reduce((s, n) => s + n, 0) / scores.length) : 0;
  const meaningHint = current
    ? (lang === 'tr' ? (current.meaningTR || current.hint) : lang === 'az' ? (current.meaningAZ || current.hint) : current.hint)
    : '';

  return (
    <div className="g5-page" lang={lang}>
      <header className="g5-head">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={gt('sib.back')}
          onClick={() => { stopEnglishSpeech(); navigate('/ai-chat'); }}
          icon={<ChevronLeft size={22} strokeWidth={1.75} />}
        />
        <h1 className="g5-head-title">{gt('echo.title')}</h1>
        {combo >= 2 && !done && (
          <span key={combo} className="g5-combo">
            <Flame size={13} strokeWidth={2.4} aria-hidden="true" />
            {gt('echo.combo', { n: combo })}
          </span>
        )}
        {!done && deck.length > 0 && (
          <span className="g5-step-pill">{idx + 1} / {deck.length}</span>
        )}
      </header>

      <main className="g5-body">
        {done ? (
          <section className="g5-card g5-card--ai g5-done">
            <div className="g5-done-ring">
              <CheckCircle2 size={36} strokeWidth={1.9} />
            </div>
            <span className="g5-xp-badge">
              <Award size={15} strokeWidth={2.2} aria-hidden="true" />
              {gt('echo.xpEarned')}
            </span>
            <h2 style={{ margin: 0, fontSize: 'var(--fs-h2)', color: 'var(--text-primary)' }}>
              {gt('echo.doneTitle')}
            </h2>
            <p className="g5-why">{gt('echo.doneSub', { pct: avgPct, combo: bestCombo })}</p>
            <div style={{ width: '100%', display: 'grid', gap: 'var(--s-2)', marginTop: 'var(--s-2)' }}>
              <Button full variant="ai" size="lg" icon={<RotateCcw size={16} aria-hidden="true" />} onClick={restart}>
                {gt('echo.again')}
              </Button>
              <Button full variant="secondary" size="md" onClick={() => navigate('/ai-chat')}>
                {gt('echo.backHub')}
              </Button>
            </div>
          </section>
        ) : current && (
          <>
            <section className="g5-card g5-card--ai">
              <span className="g5-kicker">{current.focus || gt('echo.sub')}</span>

              <div className="g5-target-words">
                {(match?.tokens || current.text.split(/\s+/).map((word) => ({ word, hit: false }))).map((tok, i, arr) => (
                  <React.Fragment key={`${tok.word}-${i}`}>
                    <span className={`g5-word${tok.hit ? ' is-hit' : ''}`}>{tok.word}</span>
                    {i < arr.length - 1 ? ' ' : ''}
                  </React.Fragment>
                ))}
              </div>

              {meaningHint && <p className="g5-why">{meaningHint}</p>}

              <div className="g5-play-row">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Volume2 size={15} aria-hidden="true" />}
                  onClick={() => speakEnglishPhrase(current.text, 1.0)}
                >
                  {gt('echo.listen')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Volume2 size={15} aria-hidden="true" />}
                  onClick={() => speakEnglishPhrase(current.text, 0.82)}
                >
                  {gt('echo.slow')}
                </Button>
              </div>
            </section>

            {heard && match && (
              <section className={`g5-heard-box${match.passed ? ' is-pass' : ''}`} aria-live="polite">
                <p className="g5-heard-label">
                  {match.passed
                    ? gt('echo.hit', { pct: match.scorePct })
                    : gt('echo.retry', { pct: match.scorePct })}
                </p>
                <p className="g5-heard-text">{gt('sib.heard')} “{heard}”</p>
              </section>
            )}

            {err && <p className="g5-err" role="alert">{err}</p>}

            <div style={{ display: 'grid', gap: 'var(--s-2)' }}>
              {recording ? (
                <Button full variant="danger" size="lg" icon={<Square size={17} aria-hidden="true" />} onClick={stopRecording}>
                  {gt('echo.stop')}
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
                  {checking ? gt('echo.checking') : gt('echo.record')}
                </Button>
              )}

              <Button
                full
                variant={match?.passed ? 'primary' : 'ghost'}
                size={match?.passed ? 'lg' : 'sm'}
                onClick={advance}
                disabled={recording || checking}
              >
                {match?.passed ? gt('echo.next') : gt('echo.skip')}
              </Button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
