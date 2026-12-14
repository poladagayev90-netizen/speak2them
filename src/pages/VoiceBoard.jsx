import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronLeft, Loader2, Mic, Reply, Send, Square, Trash2, Radio,
} from 'lucide-react';
import {
  addDoc, collection, deleteDoc, doc, getDocs, limit, orderBy, query, serverTimestamp, where,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, storage } from '../firebase';
import { getTodayContent } from '../data/weeklyContent';
import { plainTopic } from '../utils/topicLabel';
import { gamText } from '../data/gamificationCopy';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import { awardDrillXp } from '../utils/speakingXp';
import { recordFunnelMilestone } from '../utils/funnelEvents';
import { sfxXpBurst } from '../utils/sfx';
import TranslateToggle from '../components/TranslateToggle';
import useCallTranslation from '../utils/callTranslate';
import Button from '../components/ui/Button';
import '../components/gamification/gamification.css';

const MAX_SEC = 30;
const MIN_SEC = 2;

/**
 * Wave 5 (#9b) Differentiator #2: Async 30-Second Voice Replies Board.
 * Solves cold-start with real human voices even when no peer is online in the
 * exact same slot. Bounded query (topicDay + createdAt desc, limit 20), strict
 * 30s / 2 MB audio cap, owner/admin moderation delete, +20 objective XP.
 */
export default function VoiceBoard({ user }) {
  const navigate = useNavigate();
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const gt = useCallback((k, v) => gamText(lang, k, v), [lang]);
  const content = useMemo(() => getTodayContent(), []);
  const prompt = (content?.questions?.easy && content.questions.easy[0]) || 'What made you smile this week?';
  const topicDay = Number(content?.day) || 1;

  const { langLabel, open: showTr, loading: loadingTr, toggle: toggleTr, tr } =
    useCallTranslation(user?.guideLanguage, prompt);
  const promptTr = tr(prompt);

  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState(null); // { id, authorName }
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [draft, setDraft] = useState(null); // { blob, url, durationSec }
  const [posting, setPosting] = useState(false);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const startedAtRef = useRef(0);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const q = query(
        collection(db, 'voicePosts'),
        where('topicDay', '==', topicDay),
        orderBy('createdAt', 'desc'),
        limit(20),
      );
      const snap = await getDocs(q);
      setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch {
      setPosts([]);
    }
    setLoading(false);
  }, [topicDay]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  useEffect(() => () => {
    clearInterval(timerRef.current);
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
  }, []);

  const discardDraft = () => {
    if (draft?.url) URL.revokeObjectURL(draft.url);
    setDraft(null);
    setErr('');
  };

  const stopRecording = useCallback(() => {
    clearInterval(timerRef.current);
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    setRecording(false);
  }, []);

  const startRecording = async () => {
    if (recording || posting) return;
    discardDraft();
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      startedAtRef.current = Date.now();
      setElapsedSec(0);

      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        clearInterval(timerRef.current);
        stream.getTracks().forEach((t) => t.stop());
        const durationSec = Math.min(MAX_SEC, Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
        if (durationSec < MIN_SEC) {
          setErr(gt('vb.tooShort'));
          return;
        }
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (!blob.size || blob.size >= 2 * 1024 * 1024) {
          setErr(gt('vb.errUpload'));
          return;
        }
        setDraft({ blob, url: URL.createObjectURL(blob), durationSec });
      };

      rec.start();
      setRecording(true);
      timerRef.current = setInterval(() => {
        const s = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsedSec(Math.min(MAX_SEC, s));
        if (s >= MAX_SEC) stopRecording();
      }, 250);
    } catch {
      setErr(gt('sib.errMic'));
    }
  };

  const publish = async () => {
    if (!draft || posting || !user?.uid) return;
    setPosting(true);
    setErr('');
    try {
      const ext = (draft.blob.type || '').includes('mp4') ? 'm4a' : 'webm';
      const fileName = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const pathRef = storageRef(storage, `voiceBoard/${user.uid}/${fileName}`);
      await uploadBytes(pathRef, draft.blob, { contentType: draft.blob.type || 'audio/webm' });
      const audioUrl = await getDownloadURL(pathRef);

      await addDoc(collection(db, 'voicePosts'), {
        uid: user.uid,
        authorName: String(user.name || 'SpeakLab Learner').slice(0, 60),
        level: String(user.level || '').slice(0, 30),
        topicDay,
        prompt: prompt.slice(0, 300),
        audioUrl,
        durationSec: draft.durationSec,
        replyToId: replyTo?.id || null,
        createdAt: serverTimestamp(),
      });

      discardDraft();
      setReplyTo(null);
      sfxXpBurst();
      setToast(gt('vb.postedToast'));
      setTimeout(() => setToast(''), 3200);
      await awardDrillXp(user.uid, 'voice_board', { modeId: 'voice', minutesAdded: 1.0 });
      recordFunnelMilestone(user.uid, 'voice_board_posted', { isReply: !!replyTo, topicDay }).catch(() => {});
      await loadFeed();
    } catch {
      setErr(gt('vb.errUpload'));
    }
    setPosting(false);
  };

  const removePost = async (postId) => {
    try {
      await deleteDoc(doc(db, 'voicePosts', postId));
      setPosts((prev) => prev.filter((p) => p.id !== postId));
    } catch { /* ignore */ }
  };

  const rootPosts = posts.filter((p) => !p.replyToId);
  const repliesByParent = useMemo(() => {
    const map = {};
    for (const p of posts) {
      if (!p.replyToId) continue;
      if (!map[p.replyToId]) map[p.replyToId] = [];
      map[p.replyToId].push(p);
    }
    return map;
  }, [posts]);

  return (
    <div className="g5-page" lang={lang}>
      <header className="g5-head">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={gt('sib.back')}
          onClick={() => navigate('/ai-chat')}
          icon={<ChevronLeft size={22} strokeWidth={1.75} />}
        />
        <h1 className="g5-head-title">{gt('vb.title')}</h1>
      </header>

      <main className="g5-body">
        {/* Today's Voice Prompt */}
        <section className="g5-card g5-card--ai">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="g5-kicker">
              <Radio size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{gt('vb.promptKicker', { topic: plainTopic(content.topic) })}</span>
            </span>
            <TranslateToggle
              open={showTr}
              loading={loadingTr}
              label={langLabel}
              onToggle={toggleTr}
              surface="card"
            />
          </div>
          <p className="g5-prompt-text">{prompt}</p>
          {showTr && promptTr && <p className="g5-prompt-tr">{promptTr}</p>}

          {replyTo && (
            <div className="g5-rec-bar">
              <span>{gt('vb.replyingTo', { name: replyTo.authorName })}</span>
              <Button variant="ghost" size="sm" onClick={() => setReplyTo(null)}>
                {gt('vb.cancelReply')}
              </Button>
            </div>
          )}

          {recording && (
            <div className="g5-rec-bar" aria-live="polite">
              <span>REC · 0:{String(elapsedSec).padStart(2, '0')} / 0:{MAX_SEC}</span>
            </div>
          )}

          {draft ? (
            <div style={{ display: 'grid', gap: 'var(--s-2)' }}>
              <p className="g5-xp-sub">{gt('vb.recPreview')} ({draft.durationSec}s)</p>
              <audio className="g5-audio" controls src={draft.url} />
              <div style={{ display: 'flex', gap: 'var(--s-2)' }}>
                <Button
                  full
                  variant="primary"
                  size="md"
                  disabled={posting}
                  icon={posting ? <Loader2 size={16} className="ai-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                  onClick={publish}
                >
                  {posting ? gt('vb.posting') : gt('vb.postBtn')}
                </Button>
                <Button variant="ghost" size="md" disabled={posting} onClick={discardDraft}>
                  {gt('vb.discard')}
                </Button>
              </div>
            </div>
          ) : recording ? (
            <Button full variant="danger" size="lg" icon={<Square size={17} aria-hidden="true" />} onClick={stopRecording}>
              {gt('vb.recStop')}
            </Button>
          ) : (
            <Button full variant="ai" size="lg" icon={<Mic size={18} aria-hidden="true" />} onClick={startRecording}>
              {gt('vb.recStart')}
            </Button>
          )}

          {toast && <p className="g5-heard-label" role="status">{toast}</p>}
          {err && <p className="g5-err" role="alert">{err}</p>}
        </section>

        {/* Real Peer Feed */}
        <p className="ui-section-label" style={{ margin: 0 }}>{gt('vb.feedTitle')}</p>

        {loading ? (
          <section className="g5-card g5-done">
            <Loader2 size={24} className="ai-spin" style={{ color: 'var(--ai)' }} />
          </section>
        ) : rootPosts.length === 0 ? (
          <section className="g5-card">
            <p className="g5-why" style={{ textAlign: 'center' }}>{gt('vb.empty')}</p>
          </section>
        ) : (
          rootPosts.map((post) => {
            const replies = repliesByParent[post.id] || [];
            const canDelete = user?.uid === post.uid || user?.isAdmin;
            return (
              <section key={post.id} className="g5-card">
                <div className="g5-post-head">
                  <div className="g5-post-author">
                    <span className="g5-post-avatar" aria-hidden="true">
                      {(post.authorName || 'S').slice(0, 1).toUpperCase()}
                    </span>
                    <span>{post.authorName}</span>
                  </div>
                  <span className="g5-post-meta">
                    {post.level ? `${post.level} · ` : ''}{post.durationSec || 0}s
                  </span>
                </div>

                <audio className="g5-audio" controls preload="none" src={post.audioUrl} />

                <div className="g5-post-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Reply size={14} aria-hidden="true" />}
                    onClick={() => { setReplyTo({ id: post.id, authorName: post.authorName }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  >
                    {gt('vb.replyBtn')}
                  </Button>
                  {canDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 size={14} aria-hidden="true" />}
                      onClick={() => removePost(post.id)}
                    >
                      {gt('vb.deleteBtn')}
                    </Button>
                  )}
                </div>

                {replies.length > 0 && (
                  <div className="g5-replies">
                    {replies.map((rep) => (
                      <div key={rep.id} className="g5-reply-item">
                        <div className="g5-post-head">
                          <span className="g5-post-author" style={{ fontSize: 'var(--fs-xs)' }}>{rep.authorName}</span>
                          <span className="g5-post-meta">{rep.durationSec || 0}s</span>
                        </div>
                        <audio className="g5-audio" controls preload="none" src={rep.audioUrl} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })
        )}
      </main>
    </div>
  );
}
