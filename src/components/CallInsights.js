import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Star, GraduationCap, AlertTriangle, Flag, MicOff, Sparkles } from 'lucide-react';
import { db } from '../firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { toAnalysisView, analysisErrorMessage, speechGateCopy } from '../utils/analysisView';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import { gamText } from '../data/gamificationCopy';

const shellStyle = {
  position: 'fixed', inset: 0,
  background: 'var(--bg-primary)',
  overflowY: 'auto', zIndex: 9999,
  padding: 'calc(20px + var(--safe-area-top, 0px)) 16px 40px',
  height: '100dvh',
  WebkitOverflowScrolling: 'touch',
};

const closeBtnStyle = {
  width: '100%', height: 52, borderRadius: 16, border: 'none',
  background: 'var(--accent)', color: 'var(--text-on-accent)',
  fontSize: 16, fontWeight: 700, cursor: 'pointer',
};

// The one post-call screen. Whatever state the analysis is in, the shell also
// carries the inline peer rating and the opt-in word-quiz button, so a user who
// closes a still-processing analysis has already had the chance to do both.
function InsightsShell({ children, centered, onClose, extras }) {
  return (
    <div style={{
      ...shellStyle,
      ...(centered ? { display: 'flex', flexDirection: 'column', justifyContent: 'center' } : {}),
    }}>
      {children}
      {extras}
      <button onClick={onClose} style={{ ...closeBtnStyle, marginTop: 12 }}>
        Bitti ✓
      </button>
    </div>
  );
}

// What went well — about the partner's BEHAVIOUR, not their English. Seen
// only by the SpeakLab team (partnerFeedback is admin-read), so it can be
// honest without becoming a public score.
const GOOD_TAGS = [
  { id: 'on_time', label: 'On time' },
  { id: 'let_me_speak', label: 'Let me speak too' },
  { id: 'respectful', label: 'Respectful' },
  { id: 'prepared', label: 'Came prepared' },
];

// Inline rating — replaces the old separate full-screen rating modal.
function RatingBlock({ peerName, peerId, onSubmitRating }) {
  const [selectedStar, setSelectedStar] = useState(0);
  const [tags, setTags] = useState([]);
  const [avoid, setAvoid] = useState(false);
  const [again, setAgain] = useState(false);
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (selectedStar === 0 || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      await onSubmitRating(selectedStar, { tags, avoid, again: again && !avoid });
      setDone(true);
    } catch (e) {
      console.error('[CallInsights] Rating error:', e);
      setError('Rating not sent. Check your connection and try again.');
    }
    setSubmitting(false);
  };

  return (
    <div style={{
      background: 'var(--bg-card)', border: '1px solid var(--border)',
      borderRadius: 16, padding: '16px 14px', marginTop: 20, textAlign: 'center',
    }}>
      {done ? (
        <p style={{ color: 'var(--success)', fontSize: 15, fontWeight: 700, margin: 0 }}>
          Thank you ✓
        </p>
      ) : (
        <>
          <p style={{ color: 'var(--text-primary)', fontSize: 15, fontWeight: 700, margin: '0 0 10px' }}>
            {peerName ? `How did your call with ${peerName} go?` : 'How did the call go?'}
          </p>
          <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginBottom: 12 }}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button key={star} disabled={submitting} onClick={() => setSelectedStar(star)} style={{
                fontSize: 32, background: 'none', border: 'none',
                cursor: submitting ? 'default' : 'pointer',
                opacity: star <= selectedStar ? 1 : 0.3, transition: 'opacity 0.2s',
              }}><Star size={30} strokeWidth={1.75} fill={star <= selectedStar ? 'currentColor' : 'none'} /></button>
            ))}
          </div>
          {selectedStar > 0 && (
            <div style={{ textAlign: 'left', margin: '4px 0 12px' }}>
              <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--fs-sm)', fontWeight: 600, margin: '0 0 8px' }}>
                What went well? <span style={{ color: 'var(--text-muted)' }}>Only the SpeakLab team sees this.</span>
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s-2)' }}>
                {GOOD_TAGS.map((t) => {
                  const on = tags.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      disabled={submitting}
                      onClick={() => setTags((prev) => (on ? prev.filter((x) => x !== t.id) : [...prev, t.id]))}
                      style={{
                        padding: '6px 12px', borderRadius: 'var(--r-pill)', cursor: 'pointer',
                        border: on ? '1px solid var(--accent)' : '1px solid var(--border)',
                        background: on ? 'var(--accent)' : 'transparent',
                        color: on ? 'var(--text-on-accent)' : 'var(--text-primary)',
                        fontSize: 'var(--fs-sm)', fontWeight: 700,
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
              {/* The two wishes exclude each other: ticking one clears the other. */}
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)', marginTop: 'var(--s-3)', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-primary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={again} disabled={submitting} onChange={(e) => { setAgain(e.target.checked); if (e.target.checked) setAvoid(false); }} style={{ accentColor: 'var(--accent)', width: 16, height: 16 }} />
                {`I'd like to practise with ${peerName || 'them'} again`}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)', marginTop: 'var(--s-2)', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-primary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={avoid} disabled={submitting} onChange={(e) => { setAvoid(e.target.checked); if (e.target.checked) setAgain(false); }} style={{ accentColor: 'var(--accent)', width: 16, height: 16 }} />
                {`Don't pair me with ${peerName || 'this person'} again`}
              </label>
            </div>
          )}
          {error && (
            <p style={{ color: 'var(--danger-fg)', fontSize: 13, margin: '0 0 10px' }}>{error}</p>
          )}
          <button
            disabled={selectedStar === 0 || submitting}
            onClick={submit}
            style={{
              width: '100%', padding: 12, border: 'none', borderRadius: 12,
              background: selectedStar > 0 ? 'var(--accent)' : 'var(--border)',
              color: 'var(--text-on-accent)', fontSize: 15, fontWeight: 700,
              cursor: selectedStar > 0 && !submitting ? 'pointer' : 'not-allowed',
              opacity: submitting ? 0.6 : 1,
            }}
          >{submitting ? 'Sending…' : 'Send'}</button>
          {peerId && (
            <button type="button" onClick={() => navigate(`/user/${peerId}`)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 12, padding: 0, border: 0, background: 'none', cursor: 'pointer', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>
              <Flag size={14} /> Something went wrong? Report it
            </button>
          )}
        </>
      )}
    </div>
  );
}

export default function CallInsights({
  userId, channelName, onClose, enqueueFailed = false,
  ratingEnabled = false, peerName = null, peerId = null, onSubmitRating = null,
  quizWordCount = 0, onStartQuiz = null,
}) {
  const navigate = useNavigate();
  const uiLang = resolveFirstRunLang();
  const [analysis, setAnalysis] = useState(null);
  // 'uploading' → doc not written yet; then mirrors callAnalysis.status.
  const [status, setStatus] = useState('uploading');

  useEffect(() => {
    const docId = `${userId}_${channelName}`;
    const unsub = onSnapshot(doc(db, 'callAnalysis', docId), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'failed' || data.status === 'no_speech' || data.status === 'too_little_speech') {
        setAnalysis(data);
        setStatus(data.status);
      } else if (data.status && data.status !== 'done') {
        setStatus(data.status); // queued | processing
      } else {
        setAnalysis(data);
        setStatus('done');
      }
    });
    return () => unsub();
  }, [userId, channelName]);

  // Used as the score circle's FILL with white text on top, so the circle
  // supplies its own background and these stay fixed across themes. The old
  // amber (var(--warning)) gave white only 2.15:1 — effectively unreadable.
  // A score band, not a traffic light: two steps of the purple for "good" and
// "getting there", and the one red the palette keeps for "this needs work".
const scoreColor = (s) => (s >= 80 ? 'var(--accent)' : s >= 60 ? 'var(--ai)' : 'var(--danger)');

  const extras = (
    <>
      {ratingEnabled && onSubmitRating && (
        <RatingBlock peerName={peerName} peerId={peerId} onSubmitRating={onSubmitRating} />
      )}
      {quizWordCount > 0 && onStartQuiz && (
        <button onClick={onStartQuiz} style={{
          width: '100%', marginTop: 12, padding: 14,
          background: 'var(--accent-soft)', color: 'var(--accent)',
          border: 'none', borderRadius: 16, fontSize: 15, fontWeight: 700, cursor: 'pointer',
        }}>
          📝 Word quiz ({quizWordCount} words)
        </button>
      )}
    </>
  );

  // The upload or the ticket write never landed, so nothing will ever produce a
  // result for this call — do not leave the user on the "queued" screen.
  if (enqueueFailed && status === 'uploading') return (
    <InsightsShell centered onClose={onClose} extras={extras}>
      <div style={{ marginBottom: 16, textAlign: 'center', color: 'var(--warning)' }}><AlertTriangle size={40} strokeWidth={1.5} /></div>
      <p style={{ color: 'var(--text-primary)', fontSize: 16, fontWeight: 700, textAlign: 'center' }}>
        The recording could not be uploaded
      </p>
      <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 8, textAlign: 'center' }}>
        Check your connection. This call will not be analysed.
      </p>
    </InsightsShell>
  );

  const gateCopy = speechGateCopy(status, resolveFirstRunLang());
  if (gateCopy) return (
    <InsightsShell centered onClose={onClose} extras={extras}>
      <div style={{
        width: 56, height: 56, borderRadius: 16, margin: '0 auto 14px',
        background: 'var(--accent-soft)', color: 'var(--accent)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <MicOff size={26} strokeWidth={1.75} />
      </div>
      <p style={{ color: 'var(--text-primary)', fontSize: 17, fontWeight: 700, textAlign: 'center' }}>
        {gateCopy.title}
      </p>
      <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 8, textAlign: 'center' }}>
        {gateCopy.body}
      </p>
      <p style={{ color: 'var(--accent)', fontSize: 13, fontWeight: 600, marginTop: 10, textAlign: 'center' }}>
        {gateCopy.tip}
      </p>
    </InsightsShell>
  );

  if (status !== 'done' && status !== 'failed') {
    const statusText = status === 'processing'
      ? 'AInur is reviewing your speaking…'
      : 'Your speaking analysis is queued';
    return (
      <InsightsShell centered onClose={onClose} extras={extras}>
        <div style={{ marginBottom: 16, textAlign: 'center', color: 'var(--ai)' }}><GraduationCap size={40} strokeWidth={1.5} /></div>
        <p style={{ color: 'var(--text-primary)', fontSize: 18, fontWeight: 700, textAlign: 'center' }}>
          {statusText}
        </p>
        <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 8, textAlign: 'center' }}>
          It will appear here when it is ready. You can close this — your report will be saved.
        </p>
      </InsightsShell>
    );
  }

  if (status === 'failed') return (
    <InsightsShell centered onClose={onClose} extras={extras}>
      <div style={{ marginBottom: 16, textAlign: 'center', color: 'var(--warning)' }}><AlertTriangle size={40} strokeWidth={1.5} /></div>
      <p style={{ color: 'var(--text-primary)', fontSize: 16, fontWeight: 700, textAlign: 'center' }}>
        Analysis failed
      </p>
      <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 8, textAlign: 'center' }}>
        {analysisErrorMessage(analysis?.error)}
      </p>
    </InsightsShell>
  );

  // Old and new documents both come through the adapter, so this view never has
  // to know which shape it was handed.
  const view = toAnalysisView(analysis);

  // Older analyses only recorded a fluency score; hide the tiles they lack
  // rather than printing a misleading 0.
  const scoreTiles = [
    { label: 'Fluency', value: view.scores.fluency },
    { label: 'Qrammatika', value: view.scores.grammar },
    { label: 'Vocabulary', value: view.scores.vocabulary },
  ].filter((t) => Number.isFinite(t.value));

  const sectionTitle = {
    color: 'var(--text-primary)', fontSize: 15, fontWeight: 700, marginBottom: 10,
  };
  const card = {
    background: 'var(--bg-card)', borderRadius: 12,
    padding: '10px 12px', marginBottom: 8, border: '1px solid var(--border)',
  };

  return (
    <InsightsShell onClose={onClose} extras={extras}>
      {/* SCORE */}
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Call analysis</p>
        <div style={{
          width: 90, height: 90, borderRadius: '50%',
          background: scoreColor(view.overallScore),
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          margin: '0 auto 12px'
        }}>
          <span style={{ color: 'var(--text-on-accent)', fontSize: 28, fontWeight: 800 }}>{view.overallScore}</span>
        </div>
        {view.recap && (
          <p style={{ color: 'var(--text-primary)', fontSize: 15, fontWeight: 600, margin: 0, lineHeight: 1.4 }}>
            {view.recap}
          </p>
        )}
      </div>

      {scoreTiles.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
          {scoreTiles.map((s) => (
            <div key={s.label} style={{
              flex: 1, background: 'var(--bg-card)', borderRadius: 12,
              padding: '12px 8px', textAlign: 'center', border: '1px solid var(--border)'
            }}>
              <p style={{ color: 'var(--text-primary)', fontSize: 18, fontWeight: 800, margin: '0 0 4px' }}>{s.value}</p>
              <p style={{ color: 'var(--text-secondary)', fontSize: 11, fontWeight: 600, margin: 0 }}>{s.label}</p>
            </div>
          ))}
        </div>
      )}

      {view.speakingPace?.wpm > 0 && (
        <div style={{ ...card, textAlign: 'center', marginBottom: 24 }}>
          <span style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600 }}>Speaking pace: </span>
          <span style={{ color: 'var(--text-primary)', fontSize: 14, fontWeight: 700 }}>
            {view.speakingPace.wpm} wpm ({view.speakingPace.label})
          </span>
        </div>
      )}

      {/* MISTAKES */}
      <div style={{ marginBottom: 24 }}>
        <p style={sectionTitle}>Corrections</p>
        {!view.feedback.length ? (
          <p style={{ color: 'var(--success)', fontSize: 14 }}>No grammar mistakes found</p>
        ) : (
          <>
            {view.feedback.map((fix, i) => (
              <div key={i} style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span style={{ background: 'var(--danger-bg)', color: 'var(--danger-fg)', borderRadius: 6, padding: '2px 8px', fontSize: 13, fontWeight: 600 }}>
                    {fix.original}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>→</span>
                  <span style={{ background: 'var(--success-bg)', color: 'var(--success-fg)', borderRadius: 6, padding: '2px 8px', fontSize: 13, fontWeight: 600 }}>
                    {fix.corrected}
                  </span>
                </div>
                {fix.reason && <p style={{ color: 'var(--text-secondary)', fontSize: 12, fontWeight: 600, margin: 0 }}>{fix.reason}</p>}
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                if (onClose) onClose();
                navigate('/say-it-better', {
                  state: {
                    items: view.feedback.slice(0, 3).map((f) => ({
                      original: f.original,
                      better: f.corrected,
                      why: f.reason || '',
                    })),
                  },
                });
              }}
              style={{
                width: '100%',
                marginTop: 8,
                padding: '12px 14px',
                borderRadius: 14,
                border: '1px solid var(--ai-ring)',
                background: 'var(--ai-soft)',
                color: 'var(--ai)',
                fontSize: 14,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 7,
              }}
            >
              <Sparkles size={15} strokeWidth={2.2} aria-hidden="true" />
              <span>{gamText(uiLang, 'sib.ctaFromReport')}</span>
            </button>
          </>
        )}
      </div>

      {/* STRENGTHS */}
      {view.strengths.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <p style={sectionTitle}>Your strengths</p>
          {view.strengths.map((s, i) => (
            <div key={i} style={{
              background: 'var(--success-bg)', color: 'var(--success-fg)', borderRadius: 12,
              padding: '10px 12px', marginBottom: 8, fontSize: 13, lineHeight: 1.5
            }}>{s}</div>
          ))}
        </div>
      )}

      {/* TIPS */}
      {view.tips.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <p style={sectionTitle}>Tips</p>
          {view.tips.map((t, i) => (
            <div key={i} style={{ ...card, display: 'flex', gap: 8, color: 'var(--text-primary)', fontSize: 13, lineHeight: 1.5 }}>
              <span style={{ color: 'var(--accent)', fontWeight: 800 }}>{i + 1}.</span>
              <span>{t}</span>
            </div>
          ))}
        </div>
      )}

      {/* VOCABULARY */}
      {view.vocabulary.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <p style={sectionTitle}>Vocabulary</p>
          {view.vocabulary.map((v, i) => (
            <div key={i} style={card}>
              <p style={{ color: 'var(--accent)', fontSize: 14, fontWeight: 700, margin: '0 0 4px' }}>{v.word}</p>
              {v.example && (
                <p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600, margin: 0, lineHeight: 1.5 }}>{v.example}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Words the learner used — only older analyses recorded these. */}
      {view.legacyVocabularyUsed.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <p style={sectionTitle}>Words you used</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {view.legacyVocabularyUsed.map((word, i) => (
              <span key={i} style={{ background: 'var(--accent)', color: 'var(--text-on-accent)', borderRadius: 20, padding: '4px 12px', fontSize: 13, fontWeight: 600 }}>
                {word}
              </span>
            ))}
          </div>
        </div>
      )}

      {view.transcript && (
        <div style={{ marginBottom: 24 }}>
          <p style={sectionTitle}>Conversation summary</p>
          <div style={{ background: 'var(--bg-card)', borderRadius: 12, padding: '12px 14px', border: '1px solid var(--border)' }}>
            <p style={{ color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600, lineHeight: 1.6, margin: 0 }}>{view.transcript}</p>
          </div>
        </div>
      )}
    </InsightsShell>
  );
}
