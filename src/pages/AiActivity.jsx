import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, CheckCircle2, Loader2, MicOff, Users } from 'lucide-react';
import { auth } from '../firebase';
import { FUNCTIONS_BASE } from '../constants';
import { getTodayContent } from '../data/weeklyContent';
import { ainurText, ainurPromptFor } from '../data/ainurCopy';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import { fetchTopicImages, gatewayOnboardingPhoto } from '../utils/fetchTopicImages';
import { videosForTopic, VIDEOS_ENABLED, gatewayFunnyVideo } from '../utils/fetchTopicVideos';
import { plainTopic } from '../utils/topicLabel';
import { recordFunnelMilestone } from '../utils/funnelEvents';
import { awardDrillXp } from '../utils/speakingXp';
import useAinurSession from '../hooks/useAinurSession';
import {
  speakLine, stopSpeaking, primeLine, hasLine,
  playStaticAudio, primeStaticAudio, hasStaticAudio,
} from '../utils/ainurVoice';
import { cue, cueStep, wordWon } from '../utils/cue';
import AiDescribeStage from '../components/ai/AiDescribeStage';
import DescribeResultView from '../components/ai/DescribeResultView';
import MicButton from '../components/ai/MicButton';
import KolbiAvatar from '../components/KolbiAvatar';
import Button from '../components/ui/Button';
import '../components/ai/ai.css';

const PICTURES_PER_SESSION = 5;
const GATEWAY_PICTURES = 2; // Wave 3 (#6, #8): brisk 90-second first-win warm-up
const ANSWERS_PER_PICTURE = 1;
const CLOSING_READ_MS = 2800;
const FREE_TURNS = 40;
const MAX_SESSION_AUDIO_CHARS = Math.round(2.4 * 1024 * 1024 * 1.34); // ~2.4 MB decoded across session clips

const freeOpener = (topic) => `Hello. Today the topic is ${topic}. What do you think about it?`;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result || '').split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function turnErrorFor(status, data, lang) {
  if (status === 429) return ainurText(lang, 'err.429');
  if (status === 401 || status === 403) return ainurText(lang, 'err.auth');
  if (status === 502) return ainurText(lang, 'err.502');
  if (status === 413) return ainurText(lang, 'err.413');
  return (data && data.error) || ainurText(lang, 'err.generic');
}

export default function AiActivity({ user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const isFree = params.get('mode') === 'free';
  const isVideo = VIDEOS_ENABLED && params.get('mode') === 'video';
  const isGateway = params.get('gateway') === '1';
  const sessionItems = isGateway ? GATEWAY_PICTURES : PICTURES_PER_SESSION;
  const gatewayTimeZone = location.state?.timeZone || '';
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const at = useCallback((key, vars) => ainurText(lang, key, vars), [lang]);

  const [images, setImages] = useState([]);
  const [picIndex, setPicIndex] = useState(0);
  const [turnIndex, setTurnIndex] = useState(0);
  const [hits, setHits] = useState([]);
  const [heard, setHeard] = useState('');
  const [liveCaption, setLiveCaption] = useState('');
  const [reply, setReply] = useState('');
  const [log, setLog] = useState([]);
  const [finishing, setFinishing] = useState(false);
  const [intro, setIntro] = useState(false);
  const [turnError, setTurnError] = useState('');
  const [done, setDone] = useState(null); // null | 'analyzing' | 'ready' | 'short' | 'no_speech' | 'error'
  const [resultData, setResultData] = useState(null); // { analysisId, analysis, benchmark }
  const [advancing, setAdvancing] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [justHit, setJustHit] = useState([]);
  const [hasTappedMic, setHasTappedMic] = useState(false);

  const content = useMemo(() => getTodayContent(), []);
  const sessionIdRef = useRef(`${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  const spokeRef = useRef(false);
  const introRef = useRef(false);
  const historyRef = useRef([]);
  const recordedPartsRef = useRef([]); // [{ mimeType, data }] sent to Gemini Flash-Lite Audio (#7.5)
  const pendingAdvanceRef = useRef(false);
  const pendingFinishRef = useRef(false);
  const advanceTimerRef = useRef(null);
  const freshTimerRef = useRef(null);
  const askedForRef = useRef(0);
  const hitTimerRef = useRef(null);
  const finishTimerRef = useRef(null);
  const finishScheduledRef = useRef(false);
  const stateRef = useRef({});

  const image = images[picIndex];
  const itemIsVideo = isVideo || Boolean(image?._isVideo);
  const isLastPicture = picIndex >= Math.max(0, images.length - 1);
  const isLastTurn = isFree ? false : turnIndex >= ANSWERS_PER_PICTURE - 1;
  stateRef.current = { image, itemIsVideo, picIndex, turnIndex, isLastTurn, isLastPicture, isFree, hits, lang };

  // Wave 2 (#7.2): pseudo-live captions from the SAME MediaRecorder stream (3.5s chunks).
  const handleInterimAudio = useCallback(async (blob) => {
    const st = stateRef.current;
    if (pendingFinishRef.current || st.isFree || !st.image) return;
    if (!auth.currentUser) return;
    const base64Audio = await blobToBase64(blob);
    if (!base64Audio || base64Audio.length > 2500000) return;
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch(`${FUNCTIONS_BASE}/aiLiveCaption`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        base64Audio,
        mimeType: blob.type || 'audio/webm',
        keywords: (st.image.keywords || []).map((k) => (k && k.word ? k.word : k)),
      }),
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    // Ignore stale response if learner already advanced to another photo/video.
    if (stateRef.current.picIndex !== st.picIndex) return;
    if (typeof data.text === 'string' && data.text.trim()) {
      setLiveCaption(data.text.trim());
    }
    if (Array.isArray(data.matchedKeywords) && data.matchedKeywords.length) {
      const won = data.matchedKeywords.filter((k) => !(stateRef.current.hits || []).includes(k));
      if (won.length) {
        setHits((prev) => Array.from(new Set([...prev, ...won])));
        setJustHit(won);
        wordWon(won.length);
        clearTimeout(hitTimerRef.current);
        hitTimerRef.current = setTimeout(() => setJustHit([]), 1600);
      }
    }
  }, []);

  const handleSegment = useCallback(async (blob) => {
    const st = stateRef.current;
    if (pendingFinishRef.current) return null;
    if (!st.isFree && !st.image) return null;

    const base64Audio = await blobToBase64(blob);
    const mimeType = blob.type || 'audio/webm';

    // Keep bounded inline audio clips for Gemini Flash-Lite Audio evaluation (#7.5).
    const usedChars = recordedPartsRef.current.reduce((s, p) => s + p.data.length, 0);
    if (!st.isFree && base64Audio && usedChars + base64Audio.length <= MAX_SESSION_AUDIO_CHARS) {
      recordedPartsRef.current.push({ mimeType, data: base64Audio });
    }

    let data;
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`${FUNCTIONS_BASE}/aiActivityTurn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          activity: st.isFree ? 'freechat' : 'describe',
          topicIndex: content.day,
          itemId: st.isFree ? 'free' : st.image.id,
          itemIndex: st.isFree ? 0 : st.picIndex,
          keywords: st.isFree ? [] : (st.image.keywords || []).map((k) => (k && k.word ? k.word : k)),
          medium: st.itemIsVideo ? 'video' : '',
          hitsSoFar: st.isFree ? [] : st.hits,
          turnIndex: st.turnIndex,
          plannedTurns: st.isFree ? FREE_TURNS : ANSWERS_PER_PICTURE,
          isLast: st.isLastTurn,
          level: user?.level || 'B1',
          history: historyRef.current,
          base64Audio,
          mimeType,
        }),
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTurnError(turnErrorFor(res.status, data, st.lang));
        return null;
      }
      if (data.silent) {
        setTurnError(ainurText(st.lang, 'err.silent'));
        return null;
      }
    } catch {
      setTurnError(ainurText(st.lang, 'err.network'));
      return null;
    }
    setTurnError('');

    spokeRef.current = true;
    historyRef.current = [
      ...historyRef.current,
      { role: 'user', content: data.transcript || '' },
      { role: 'assistant', content: data.reply || '' },
    ].slice(-8);

    setHeard(data.transcript || '');
    setLiveCaption(data.transcript || '');
    if (data.reply) setReply(data.reply);
    if (Array.isArray(data.allHits)) {
      const won = (data.matchedKeywords || []).filter((k) => !(st.hits || []).includes(k));
      setHits(data.allHits);
      if (won.length) {
        setJustHit(won);
        wordWon(won.length);
        clearTimeout(hitTimerRef.current);
        hitTimerRef.current = setTimeout(() => setJustHit([]), 1600);
      }
    } else if (Array.isArray(data.matchedKeywords) && data.matchedKeywords.length) {
      setHits((prev) => Array.from(new Set([...prev, ...data.matchedKeywords])));
    }

    if (st.isFree) {
      setLog((prev) => [...prev, { you: data.transcript || '', ainur: data.reply || '' }]);
      setTurnIndex((t) => t + 1);
      return data;
    }

    if (data.closing) {
      if (!st.isLastPicture) pendingAdvanceRef.current = true;
      else pendingFinishRef.current = true;
    } else {
      setTurnIndex((t) => t + 1);
    }
    return { ...data, hold: true };
  }, [content.day, user]);

  const { status, active, level, elapsedMs, error, start, stop, submit, resume, interrupt } =
    useAinurSession({
      onSegment: handleSegment,
      onInterimAudio: isFree ? null : handleInterimAudio,
      micDeniedMsg: at('err.micDenied'),
      noRecorderMsg: at('err.noRecorder'),
    });

  useEffect(() => {
    if (status !== 'held' || !pendingAdvanceRef.current) return;
    pendingAdvanceRef.current = false;
    setAdvancing(true);
    advanceTimerRef.current = setTimeout(() => {
      historyRef.current = [];
      setPicIndex((i) => i + 1);
      setTurnIndex(0);
      setHits([]);
      setJustHit([]);
      setHeard('');
      setLiveCaption('');
      setReply('');
      setAdvancing(false);
      cueStep();
    }, CLOSING_READ_MS);
  }, [status]);

  useEffect(() => {
    if (reply) cue();
  }, [reply]);

  const markFresh = useCallback(() => {
    setFresh(true);
    cue();
    clearTimeout(freshTimerRef.current);
    freshTimerRef.current = setTimeout(() => setFresh(false), 4000);
  }, []);

  useEffect(() => () => {
    clearTimeout(advanceTimerRef.current);
    clearTimeout(freshTimerRef.current);
    clearTimeout(hitTimerRef.current);
  }, []);

  useEffect(() => {
    if (isFree) return undefined;
    let cancelled = false;
    // Wave 6.2: Dedicated curated onboarding pair (easy real photo + real Pexels video).
    if (isGateway && !isVideo) {
      const onboardPhoto = gatewayOnboardingPhoto();
      const onboardVideo = VIDEOS_ENABLED ? gatewayFunnyVideo() : null;
      if (onboardPhoto && onboardVideo) {
        setImages([onboardPhoto, { ...onboardVideo, _isVideo: true }]);
        return undefined;
      }
    }
    if (isVideo) {
      if (isGateway) {
        const onboardVideo = gatewayFunnyVideo();
        const rest = videosForTopic(content.day, sessionItems).filter((v) => v.id !== onboardVideo?.id);
        setImages([onboardVideo, ...rest].filter(Boolean).slice(0, sessionItems));
        return undefined;
      }
      setImages(videosForTopic(content.day, sessionItems));
      return undefined;
    }
    fetchTopicImages(content.day, content.imageKeywords, content.manualImageUrls).then((list) => {
      if (cancelled) return;
      const photos = (list || []).slice(0, sessionItems);
      setImages(photos);
    });
    return () => { cancelled = true; };
  }, [content, isFree, isVideo, isGateway, sessionItems]);

  // Wave 2 (#7.1): native 4-language static audio prompt (zero runtime TTS).
  const currentPrompt = useMemo(
    () => (isFree
      ? { text: freeOpener(plainTopic(content.topic)), audioUrl: null }
      : ainurPromptFor(lang, picIndex, itemIsVideo)),
    [isFree, content.topic, lang, picIndex, itemIsVideo],
  );
  const opener = currentPrompt.text;
  const ready = isFree || !!image;

  // Prime the single first-item static MP3 clip on mount (zero server cost).
  useEffect(() => {
    if (!user?.uid) return undefined;
    if (isFree) {
      primeLine(opener);
      return undefined;
    }
    if (currentPrompt.audioUrl) {
      primeStaticAudio(currentPrompt.audioUrl);
    }
    return undefined;
  }, [opener, currentPrompt.audioUrl, isFree, user?.uid]);

  const ask = useCallback(async (promptObj, open) => {
    markFresh();
    introRef.current = true;
    setIntro(true);
    if (promptObj.audioUrl) {
      if (!hasStaticAudio(promptObj.audioUrl)) {
        await Promise.race([
          primeStaticAudio(promptObj.audioUrl),
          new Promise((r) => { setTimeout(r, 2500); }),
        ]);
        if (!introRef.current) return;
      }
      if (hasStaticAudio(promptObj.audioUrl)) {
        await playStaticAudio(promptObj.audioUrl);
        if (!introRef.current) return;
      }
    } else if (promptObj.text) {
      if (!hasLine(promptObj.text)) {
        await Promise.race([
          primeLine(promptObj.text),
          new Promise((r) => { setTimeout(r, 2500); }),
        ]);
        if (!introRef.current) return;
      }
      if (hasLine(promptObj.text)) {
        await speakLine(promptObj.text);
        if (!introRef.current) return;
      }
    }
    introRef.current = false;
    setIntro(false);
    open();
  }, [markFresh]);

  const beginSession = useCallback(() => {
    if (!currentPrompt.audioUrl && !isFree) {
      start();
      return;
    }
    ask(currentPrompt, start);
  }, [ask, currentPrompt, isFree, start]);

  useEffect(() => {
    if (isFree || !active || !image) return;
    if (askedForRef.current === picIndex) return;
    askedForRef.current = picIndex;
    const promptObj = ainurPromptFor(lang, picIndex, itemIsVideo);
    if (promptObj.audioUrl) {
      ask(promptObj, resume);
    } else {
      resume();
    }
  }, [picIndex, active, image, isFree, itemIsVideo, lang, ask, resume]);

  const onTap = useCallback(() => {
    setHasTappedMic(true);
    if (intro) {
      introRef.current = false;
      setIntro(false);
      stopSpeaking();
      if (active) resume(); else start();
      return;
    }
    if (!active) { beginSession(); return; }
    if (status === 'speaking') { interrupt(); return; }
    if (status === 'sending') return;
    submit();
  }, [intro, active, status, beginSession, start, submit, resume, interrupt]);

  useEffect(() => () => { introRef.current = false; stopSpeaking(); }, []);

  const finish = useCallback(async () => {
    if (finishing) return;
    setFinishing(true);
    introRef.current = false;
    stopSpeaking();
    stop();
    if (!spokeRef.current) { navigate('/'); return; }
    setDone('analyzing');
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`${FUNCTIONS_BASE}/analyzeAiSession`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          sessionId: sessionIdRef.current,
          audioParts: recordedPartsRef.current,
          uiLang: lang,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setResultData({
          analysisId: data.analysisId || null,
          analysis: data.analysis || null,
          benchmark: data.benchmark || null,
        });
        if (user?.uid) {
          awardDrillXp(user.uid, 'describe_mode', { modeId: isVideo ? 'video' : 'photo', minutesAdded: 1.5 }).catch(() => {});
        }
        if (isGateway && user?.uid) {
          recordFunnelMilestone(user.uid, 'gateway_first_win', {
            mode: isVideo ? 'video' : 'photo',
            score: Number(data.analysis?.overallScore) || 0,
          }).catch(() => {});
        }
        setDone('ready');
      } else if (data.gateStatus === 'no_speech' || data.reason === 'no-speech') {
        setDone('no_speech');
      } else if (data.gateStatus === 'too_little_speech' || data.reason === 'too-short') {
        setDone('short');
      } else {
        setDone('error');
      }
    } catch {
      setDone('error');
    }
  }, [finishing, isGateway, isVideo, lang, navigate, stop, user?.uid]);

  const goFindPartner = useCallback(() => {
    if (isGateway && user?.uid) {
      recordFunnelMilestone(user.uid, 'gateway_choice', { choice: 'partner_after_warmup', lang }).catch(() => {});
    }
    navigate('/first-match', { replace: true, state: { timeZone: gatewayTimeZone, fromGateway: true } });
  }, [navigate, gatewayTimeZone, isGateway, user?.uid, lang]);

  const goContinueInApp = useCallback(() => {
    if (isGateway && user?.uid) {
      recordFunnelMilestone(user.uid, 'gateway_choice', { choice: 'continue_in_app', lang }).catch(() => {});
    }
    navigate('/', { replace: true });
  }, [navigate, isGateway, user?.uid, lang]);

  // Wave 2 (#7.8): Swipe left (or Next tap) advances cleanly to the next photo/video.
  const handleSwipeNext = useCallback(() => {
    if (isFree || advancing || finishing) return;
    clearTimeout(advanceTimerRef.current);
    pendingAdvanceRef.current = false;
    introRef.current = false;
    setIntro(false);
    stopSpeaking();
    if (isLastPicture) {
      if (spokeRef.current) finish();
      return;
    }
    if (active) stop();
    historyRef.current = [];
    setPicIndex((i) => i + 1);
    setTurnIndex(0);
    setHits([]);
    setJustHit([]);
    setHeard('');
    setLiveCaption('');
    setReply('');
    setTurnError('');
    askedForRef.current = -1;
    cueStep();
  }, [isFree, advancing, finishing, isLastPicture, active, stop, finish]);

  const restartSession = useCallback(() => {
    sessionIdRef.current = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    recordedPartsRef.current = [];
    historyRef.current = [];
    spokeRef.current = false;
    pendingAdvanceRef.current = false;
    pendingFinishRef.current = false;
    finishScheduledRef.current = false;
    askedForRef.current = 0;
    setPicIndex(0);
    setTurnIndex(0);
    setHits([]);
    setJustHit([]);
    setHeard('');
    setLiveCaption('');
    setReply('');
    setTurnError('');
    setResultData(null);
    setFinishing(false);
    setDone(null);
  }, []);

  useEffect(() => {
    if (!pendingFinishRef.current || status !== 'held' || finishScheduledRef.current) return;
    finishScheduledRef.current = true;
    finishTimerRef.current = setTimeout(finish, CLOSING_READ_MS);
  }, [status, finish]);

  useEffect(() => () => clearTimeout(finishTimerRef.current), []);

  if (done) {
    return (
      <div className="ai-activity">
        <div className="ai-activity-body">
          {done === 'ready' && resultData?.analysis ? (
            <DescribeResultView
              analysis={resultData.analysis}
              benchmark={resultData.benchmark}
              analysisId={resultData.analysisId}
              lang={lang}
              onFindPartner={isGateway ? goFindPartner : null}
              onOpenReport={() => navigate('/history', { state: { analysisId: resultData.analysisId } })}
              onPracticeAgain={restartSession}
              onBackToday={isGateway ? goContinueInApp : () => navigate('/')}
            />
          ) : (
            <div className="ai-done">
              <div className="ai-done-ring">
                {done === 'analyzing'
                  ? <Loader2 size={34} strokeWidth={1.75} className="ai-spin" />
                  : done === 'no_speech'
                    ? <MicOff size={32} strokeWidth={1.75} />
                    : <CheckCircle2 size={34} strokeWidth={1.75} />}
              </div>
              {done === 'analyzing' && (
                <>
                  <h2 className="ai-activity-title" style={{ textAlign: 'center' }}>{at('done.analyzing.title')}</h2>
                  <p className="ai-bubble-text" style={{ color: 'var(--text-secondary)' }}>
                    {at('done.analyzing.sub')}
                  </p>
                </>
              )}
              {done === 'ready' && (
                <>
                  <h2 className="ai-activity-title" style={{ textAlign: 'center' }}>{at('res.kicker')}</h2>
                  <Button variant="ai" size="lg" full onClick={() => navigate('/history', { state: { analysisId: resultData?.analysisId } })}>
                    {at('done.fullReport')}
                  </Button>
                </>
              )}
              {done === 'error' && (
                <>
                  <h2 className="ai-activity-title" style={{ textAlign: 'center' }}>{at('done.error.title')}</h2>
                  <p className="ai-bubble-text" style={{ color: 'var(--text-secondary)' }}>{at('done.error.sub')}</p>
                  <Button variant="ai" size="lg" full onClick={() => { setFinishing(false); setDone(null); }}>
                    {at('done.error.retry')}
                  </Button>
                </>
              )}
              {done === 'short' && (
                <>
                  <h2 className="ai-activity-title" style={{ textAlign: 'center' }}>{at('done.short.title')}</h2>
                  <p className="ai-bubble-text" style={{ color: 'var(--text-secondary)' }}>{at('done.short.sub')}</p>
                  <Button variant="ai" size="lg" full onClick={restartSession}>
                    {at('done.practiceAgain')}
                  </Button>
                </>
              )}
              {done === 'no_speech' && (
                <>
                  <h2 className="ai-activity-title" style={{ textAlign: 'center' }}>{at('done.noSpeech.title')}</h2>
                  <p className="ai-bubble-text" style={{ color: 'var(--text-secondary)' }}>{at('done.noSpeech.sub')}</p>
                  <Button variant="ai" size="lg" full onClick={restartSession}>
                    {at('done.practiceAgain')}
                  </Button>
                </>
              )}
              {isGateway && done !== 'analyzing' && (
                <Button variant="primary" size="md" full icon={<Users size={16} aria-hidden="true" />} onClick={goFindPartner}>
                  {at('res.gateway.cta')}
                </Button>
              )}
              <Button variant="secondary" size="md" full onClick={isGateway ? goContinueInApp : () => navigate('/')}>
                {isGateway ? at('res.gateway.later') : at('done.backToday')}
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="ai-activity">
      <div className="ai-activity-head">
        {!isGateway && (
          <Button
            variant="ghost" size="sm" iconOnly aria-label={at('act.back')}
            onClick={() => { introRef.current = false; stopSpeaking(); stop(); navigate('/'); }}
            icon={<ChevronLeft size={22} strokeWidth={1.75} />}
          />
        )}
        <KolbiAvatar size={30} mood={status === 'listening' ? 'listening' : 'happy'} />
        <h1 className="ai-activity-title">
          {isFree ? at('act.title.free')
            : isGateway && !isVideo ? at('act.title.warmup')
              : itemIsVideo ? at('act.title.video') : at('act.title.photo')}
        </h1>
        {isFree ? (
          <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
            {at('act.turns', { n: turnIndex })}
          </span>
        ) : (
          <div className="ai-dots" aria-label={`${picIndex + 1} / ${images.length || sessionItems}`}>
            {Array.from({ length: images.length || sessionItems }).map((_, i) => (
              <span
                key={i}
                className={`ai-dot${i < picIndex ? ' ai-dot--done' : i === picIndex ? ' ai-dot--now' : ''}`}
              />
            ))}
          </div>
        )}
      </div>

      <div className="ai-activity-body">
        {isFree ? (
          <>
            <div className="ai-bubble">
              <KolbiAvatar size={36} />
              <div className="ai-bubble-body">
                <p className="ai-bubble-name">Kolbi</p>
                <p className="ai-bubble-text">{opener}</p>
              </div>
            </div>
            {log.map((x, i) => (
              <React.Fragment key={i}>
                <p className="ai-heard">“{x.you}”</p>
                <div className="ai-bubble">
                  <KolbiAvatar size={36} />
                  <div className="ai-bubble-body">
                    <p className="ai-bubble-name">Kolbi</p>
                    <p className="ai-bubble-text">{x.ainur}</p>
                  </div>
                </div>
              </React.Fragment>
            ))}
            {status === 'sending' && (
              <div className="ai-bubble">
                <KolbiAvatar size={36} pulse />
                <div className="ai-bubble-body">
                  <p className="ai-bubble-name">Kolbi</p>
                  <p className="ai-bubble-text">{at('act.moment')}</p>
                </div>
              </div>
            )}
          </>
        ) : !image ? (
          <p className="ai-bubble-text" style={{ color: 'var(--text-secondary)' }}>
            {isVideo ? at('act.loading.video') : at('act.loading.photo')}
          </p>
        ) : (
          <>
            {(reply || opener || status === 'sending') && (
              <div className={`ai-bubble${fresh ? ' ai-bubble--new' : ''}`}>
                <KolbiAvatar
                  size={34}
                  pulse={status === 'sending'}
                  mood={status === 'listening' ? 'listening' : 'happy'}
                />
                <div className="ai-bubble-body">
                  <div className="ai-bubble-head">
                    <p className="ai-bubble-name">Kolbi</p>
                    <span className="ai-step">
                      {intro ? at('act.step.asking')
                        : status === 'sending' ? at('act.step.sending')
                          : at('act.step.ready')}
                    </span>
                    {fresh && status !== 'sending' && (
                      <span className="ai-new-flag">{at('act.newFlag')}</span>
                    )}
                  </div>
                  <p className="ai-bubble-text">{reply || opener || at('act.moment')}</p>
                </div>
              </div>
            )}

            {advancing && (
              <div className="ai-advancing" role="status">
                <span className="ai-advancing-text">
                  {itemIsVideo ? at('act.advancing.video') : at('act.advancing.photo')}
                </span>
                <span className="ai-advancing-bar" aria-hidden="true" />
              </div>
            )}

            <AiDescribeStage
              image={image}
              isVideo={itemIsVideo}
              hits={hits}
              justHit={justHit}
              heard={heard}
              liveCaption={liveCaption}
              listening={!intro && status === 'listening'}
              level={level}
              lang={lang}
              canAdvance={isGateway ? Boolean(heard) : (!isLastPicture || spokeRef.current)}
              onSwipeNext={handleSwipeNext}
            />
          </>
        )}
      </div>

      <div className="ai-activity-foot ai-activity-foot--dock">
        {(error || turnError) && (
          <p className="ai-foot-err">
            {error || turnError}
          </p>
        )}
        <div className="ai-dock-row">
          <MicButton
            status={status}
            active={active}
            intro={intro}
            level={level}
            elapsedMs={elapsedMs}
            onTap={onTap}
            disabled={!ready}
            lang={lang}
            showFirstCue={!hasTappedMic && !isFree}
            compact
          />
          {(!isGateway || (isLastPicture && spokeRef.current)) && (
            <Button
              variant="secondary"
              size="sm"
              className="ai-dock-finish"
              onClick={finish}
              disabled={finishing}
            >
              {isFree || (isLastPicture && isLastTurn) ? at('act.finish') : at('act.finishEarly')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
