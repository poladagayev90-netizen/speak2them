import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Clock, ChevronLeft, FileText, Eye, EyeOff, MicOff, Sparkles } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import GuidedTour from '../components/GuidedTour';
import AnalysisHomework from '../components/AnalysisHomework';
import SayButton from '../components/ui/SayButton';
import { resolveFirstRunLang } from '../utils/firstRunLang';
import { gamText } from '../data/gamificationCopy';
import { toAnalysisView, analysisErrorMessage, speechGateCopy } from '../utils/analysisView';
import { fetchAnalyses } from '../utils/insights';
import { TEACHER_PRIVACY_LINE } from '../utils/teacherPrivacy';
import { setExampleHidden } from '../utils/teacher';
import '../styles/analysisReport.css';

const PROFILE_TOUR_STEPS = [
  {
    target: '#tour-analyze',
    title: 'Analyze Data',
    content: 'After a call you can review your grammar, word choice and overall score here.',
    disableBeacon: true,
  }
];

export default function History({ user }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedAnalysis, setSelectedAnalysis] = useState(null);
  const navigate = useNavigate();
  // The progress room links a session ticket straight to its report
  // (navigate('/history', { state: { analysisId } })). Without this the tap
  // landed on the list and the learner had to find the row by date.
  const { state } = useLocation();
  useEffect(() => {
    const fetchHistory = async () => {
      if (!user) return;
      try {
        const results = await fetchAnalyses(user.uid);
        setHistory(results);

        const wanted = state?.analysisId && results.find((d) => d.id === state.analysisId);
        // Only auto-open a finished report: opening a failed ticket would show
        // the error screen with no way back to the list the learner expected.
        if (wanted && wanted.status === 'done') setSelectedAnalysis(wanted);

        // Home-dakı "analiziniz hazırdır" kartı bu açara baxır — səhifəyə
        // girmək ən yenisini "görülmüş" sayır, kart özbaşına qayıtmır.
        const newestDone = results.find(d => d.status === 'done');
        if (newestDone?.timestamp?.seconds) {
          localStorage.setItem(`analysisSeen_v1_${user.uid}`, String(newestDone.timestamp.seconds * 1000));
        }
      } catch (e) {
        console.error('Error fetching history:', e);
      } finally {
        setLoading(false);
      }
    };
    fetchHistory();
  }, [user, state?.analysisId]);

  // A CSS variable cannot take an "22" alpha suffix the way a hex literal can,
  // so the score badge uses the paired bg/fg tokens instead of tinting one colour.
  const scoreTone = (s) => (s >= 80 ? 'success' : s >= 60 ? 'warning' : 'danger');

  const uiLang = resolveFirstRunLang(user?.guideLanguage);

  if (selectedAnalysis) {
    return <AnalysisDetail analysis={selectedAnalysis} onClose={() => setSelectedAnalysis(null)} lang={uiLang} privacyNote={!!user?.teacherId} />;
  }

  // maxWidth below: the report this list opens is already capped at 780px, but
  // the list itself was uncapped — on a laptop each row stretched the full
  // window and a one-line entry became a metre-wide band with its date floating
  // far from its name. Same cap, so the list and the report line up.
  return (
    <div className="history-page" style={{ padding: '20px 16px', paddingBottom: '100px', minHeight: '100vh', background: 'var(--bg-primary)', maxWidth: '780px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '24px' }}>
        <button onClick={() => navigate('/lab')} aria-label="Back" style={{ background: 'none', border: 'none', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', cursor: 'pointer', padding: 0 }}>
          <ChevronLeft size={24} />
        </button>
        <h2 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 0 16px' }}>{'Analysis history'}</h2>
      </div>

      <GuidedTour user={user} steps={PROFILE_TOUR_STEPS} tourKey="tourDone_profile" />

      {loading ? (
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', marginTop: '40px' }}>{'Loading...'}</div>
      ) : history.length === 0 ? (
        <div style={{ textAlign: 'center', marginTop: '60px' }}>
          <div style={{ marginBottom: '16px', color: 'var(--text-muted)' }}><FileText size={40} strokeWidth={1.5} /></div>
          <p style={{ color: 'var(--text-secondary)' }}>{'No analyses yet.'}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {history.map((call, idx) => (
            <div
              key={idx}
              onClick={() => setSelectedAnalysis(call)}
              style={{
                background: 'var(--bg-secondary)',
                borderRadius: '16px',
                padding: '16px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div>
                <div style={{ color: 'var(--text-primary)', fontSize: '16px', fontWeight: 700, marginBottom: '4px' }}>
                  {call.peerName || 'Anonim'}
                </div>
                <div style={{ color: 'var(--text-secondary)', fontSize: '13px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Clock size={14} />
                  {call.durationSeconds ? `${Math.floor(call.durationSeconds / 60)}m ${call.durationSeconds % 60}s` : 'Unknown'}
                  {/* Same «Nov 11» format as the report header (QA 2026-11-12 O8). */}
                  {call.timestamp && ` • ${new Date(call.timestamp.seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px' }}>
                {speechGateCopy(call.status, uiLang) ? (
                  <div style={{
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    padding: '6px 10px',
                    borderRadius: '10px',
                    fontWeight: 700,
                    fontSize: '12px',
                    whiteSpace: 'nowrap',
                  }}>
                    {speechGateCopy(call.status, uiLang).badge}
                  </div>
                ) : call.overallScore ? (
                  <div style={{
                    background: `var(--${scoreTone(call.overallScore)}-bg)`,
                    color: `var(--${scoreTone(call.overallScore)}-fg)`,
                    padding: '8px 12px',
                    borderRadius: '12px',
                    fontWeight: 800,
                    fontSize: '18px'
                  }}>
                    {call.overallScore}
                  </div>
                ) : call.error ? (
                  <div style={{ color: 'var(--danger)', fontSize: '12px', fontWeight: 700 }}>{'Error'}</div>
                ) : null}
                <button
                  id={idx === 0 ? "tour-analyze" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectedAnalysis(call);
                  }}
                  style={{
                    border: '1px solid var(--accent)',
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    borderRadius: '10px',
                    padding: '7px 10px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {'View analysis'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// ANALİZ HESABATI — çap olunmuş sənəd görünüşü
// ═══════════════════════════════════════════════════════════════════
// Bu ekran qəsdən tətbiqin qalanına bənzəmir: ağ kağız, serif başlıqlar,
// nömrələnmiş bölmələr, cədvəllər. Səbəb — müəllim bunu valideynə göstərir
// və çap edir; "tətbiq ekranı" deyil, RƏSMİ HESABAT təsiri dəyəri satır.
// Şagird və müəllim EYNİ komponenti görür (TeacherStudent bunu import edir).
// One threshold table for the whole report rather than a colour picked inline
// at each call site.
const scoreHue = (s) => (s >= 80 ? 'var(--success)' : s >= 60 ? 'var(--warning)' : 'var(--danger)');

// Used only by the folded 'full notes' block.
const mdComponents = {
  h1: ({ children }) => <h2 className="doc-h">{children}</h2>,
  h2: ({ children }) => <h3 className="doc-h">{children}</h3>,
  h3: ({ children }) => <h4 className="doc-h">{children}</h4>,
  p: ({ children }) => <p className="doc-p">{children}</p>,
  ul: ({ children }) => <ul className="doc-list">{children}</ul>,
  li: ({ children }) => <li>{children}</li>,
  strong: ({ children }) => <strong>{children}</strong>,
};

// `embedded`: rendered inside the Lab's Feedback tab, which already shows the
// score, the date and the words — so the header, the score line and the word
// list are left to the Lab and only the corrections and practice render here.
// `privacyNote`: the learner has a teacher, so their own report says once, at
// the bottom, what that teacher can and cannot see. A teacher-view analysis
// (callAnalysisTeacher) never shows it — and has no transcript or prose to
// show either.
export function AnalysisDetail({ analysis, onClose, lang, embedded = false, privacyNote = false }) {
  const navigate = useNavigate();
  // The generated content (corrections, reasons, tips) arrives already written
  // in the learner language; the frame around it is English like the rest of
  // the app, so nothing here needs to branch on the language.
  const [showTranscript, setShowTranscript] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  // "Hide from teacher" per example (2026-11-12). Only on the learner's own
  // report, only when they have a teacher, and only for reports whose teacher
  // copy can carry an example at all (privacyVersion ≥ 1 — older ones show the
  // teacher a type and a count, nothing to hide). The server does the hiding.
  const [hiddenMap, setHiddenMap] = useState({});
  const [busyKey, setBusyKey] = useState('');
  const [hideError, setHideError] = useState('');
  const canHide = privacyNote && !!analysis.id && analysis.teacherView !== true
    && Number(analysis.privacyVersion) >= 1;
  const toggleHidden = async (f, key, next) => {
    setBusyKey(key);
    setHideError('');
    setHiddenMap((m) => ({ ...m, [key]: next }));
    const res = await setExampleHidden(analysis.id, f.at, next);
    setBusyKey('');
    if (!res.ok) {
      setHiddenMap((m) => ({ ...m, [key]: !next }));
      setHideError(res.errorText || 'Could not save that. Please try again.');
      return;
    }
    // Keep the loaded report in step, so reopening it from the list shows
    // the same state without a refetch.
    const item = analysis.errorThemes?.[f.at.t]?.items?.[f.at.i];
    if (item) item.hiddenFromTeacher = next;
  };

  const gateCopy = speechGateCopy(analysis?.status, lang || resolveFirstRunLang());
  if (gateCopy) return (
    <div className={`analysis-doc ${embedded ? 'analysis-doc--embedded' : ''}`}>
      {!embedded && (
        <div className="analysis-doc-header">
          <button className="analysis-doc-back" onClick={onClose} aria-label="Back">
            <ChevronLeft size={22} />
          </button>
          <div className="analysis-doc-title">Analysis</div>
        </div>
      )}
      <div className="analysis-doc-card" style={{ textAlign: 'center' }}>
        <div style={{
          width: 56, height: 56, borderRadius: 16, margin: '0 auto 14px',
          background: 'var(--accent-soft)', color: 'var(--accent)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <MicOff size={26} strokeWidth={1.75} />
        </div>
        <p style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>{gateCopy.title}</p>
        <p className="doc-note">{gateCopy.body}</p>
        <p className="doc-note" style={{ marginTop: 10, color: 'var(--accent)', fontWeight: 600 }}>
          {gateCopy.tip}
        </p>
      </div>
    </div>
  );

  if (analysis.error) return (
    <div className={`analysis-doc ${embedded ? 'analysis-doc--embedded' : ''}`}>
      {!embedded && (
        <div className="analysis-doc-header">
          <button className="analysis-doc-back" onClick={onClose} aria-label="Back">
            <ChevronLeft size={22} />
          </button>
          <div className="analysis-doc-title">Analysis</div>
        </div>
      )}
      <div className="analysis-doc-card" style={{ textAlign: 'center' }}>
        <div style={{ marginBottom: 10, color: 'var(--danger)' }}><FileText size={38} strokeWidth={1.5} /></div>
        <p style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>Analysis failed</p>
        <p className="doc-note">{analysisErrorMessage(analysis.error, lang || resolveFirstRunLang())}</p>
      </div>
    </div>
  );

  const view = toAnalysisView(analysis);
  const dateLabel = (() => {
    if (!analysis.timestamp?.seconds) return '';
    const d = new Date(analysis.timestamp.seconds * 1000);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  })();
  const mins = Math.round((analysis.durationSeconds || 0) / 60);
  const durLabel = mins >= 1 ? `${mins} min` : `${analysis.durationSeconds || 0}s`;

  // Every correction, flattened. The learner does not think in "themes" — they
  // think "what did I get wrong". The theme title becomes a small tag on the
  // row instead of a heading with its own paragraph.
  const fixes = [];
  (view.errorThemes || []).forEach((theme) => {
    (theme.items || []).forEach((item) => {
      if (item.original && item.corrected) {
        fixes.push({ ...item, tag: theme.title, rule: theme.rule });
      }
    });
  });
  // Teacher view of a report from before the example split: the mistake
  // type and how often, nothing quoted.
  const typesOnly = view.teacherView
    ? (view.errorThemes || []).filter((t) => !(t.items || []).length)
    : [];

  return (
    <div className={`analysis-doc rep ${embedded ? 'analysis-doc--embedded' : ''}`}>
      {!embedded && (
        <div className="analysis-doc-header">
          <button className="analysis-doc-back" onClick={onClose} aria-label="Back">
            <ChevronLeft size={22} />
          </button>
          <div className="analysis-doc-title">Analysis</div>
        </div>
      )}

      {/* One line of context, then straight into the corrections. The report
          used to open with up to 4000 characters of generated prose, which is
          the part a learner scrolls past to reach what they actually got
          wrong. It is still available, at the bottom, folded away. */}
      {!embedded && <div className="rep-head">
        <div className="rep-score" style={{ color: scoreHue(view.overallScore) }}>
          {view.overallScore ?? '—'}
        </div>
        <div className="rep-head-meta">
          <p className="rep-head-line">
            {durLabel} of speaking{dateLabel ? ` · ${dateLabel}` : ''}
          </p>
          <p className="rep-head-sub">
            Fluency {view.scores.fluency ?? '—'} · Grammar {view.scores.grammar ?? '—'} · Vocabulary {view.scores.vocabulary ?? '—'}
            {view.speakingPace?.wpm > 0 ? ` · ${view.speakingPace.wpm} wpm` : ''}
          </p>
        </div>
      </div>}

      {fixes.length > 0 ? (
        <>
          <p className="rep-label">Fix these · {fixes.length}</p>
          {fixes.map((f, i) => {
            const key = f.at ? `${f.at.t}.${f.at.i}` : '';
            const isHidden = key in hiddenMap ? hiddenMap[key] : f.hiddenFromTeacher === true;
            return (
              <div className="rep-fix" key={i}>
                {f.tag && <span className="rep-tag">{f.tag}</span>}
                <p className="rep-wrong"><span className="rep-mark">✗</span>{f.original}</p>
                <p className="rep-right"><span className="rep-mark">✓</span>{f.corrected}</p>
                {(f.reason || f.rule) && <p className="rep-why">{f.reason || f.rule}</p>}
                {f.generic && <p className="rep-why">A general sentence with the same mistake.</p>}
                {canHide && f.at && f.neutralExample?.original && (
                  <button
                    type="button"
                    className="rep-hide"
                    aria-pressed={isHidden}
                    disabled={busyKey === key}
                    onClick={() => toggleHidden(f, key, !isHidden)}
                  >
                    {isHidden
                      ? <><EyeOff size={14} strokeWidth={1.75} aria-hidden="true" /> Only you see this example · Show</>
                      : <><Eye size={14} strokeWidth={1.75} aria-hidden="true" /> Hide from teacher</>}
                  </button>
                )}
              </div>
            );
          })}
          {!view.teacherView && (
            <button
              type="button"
              onClick={() => navigate('/say-it-better', {
                state: {
                  items: fixes.slice(0, 3).map((f) => ({
                    original: f.original,
                    better: f.corrected,
                    why: f.reason || f.rule || '',
                  })),
                },
              })}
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
              <span>{gamText(lang || resolveFirstRunLang(), 'sib.ctaFromReport')}</span>
            </button>
          )}
          {hideError && <p className="rep-why" role="alert">{hideError}</p>}
          {typesOnly.map((t, i) => (
            <div className="rep-fix" key={`type${i}`}>
              <span className="rep-tag">{t.title}</span>
              <p className="rep-why">Came up {t.count > 1 ? `${t.count} times` : 'once'} in this session.</p>
            </div>
          ))}
        </>
      ) : typesOnly.length > 0 ? (
        <>
          <p className="rep-label">Mistake types · {typesOnly.length}</p>
          {typesOnly.map((t, i) => (
            <div className="rep-fix" key={`type${i}`}>
              <span className="rep-tag">{t.title}</span>
              {t.rule && <p className="rep-why">{t.rule}</p>}
              <p className="rep-why">Came up {t.count > 1 ? `${t.count} times` : 'once'} in this session.</p>
            </div>
          ))}
        </>
      ) : (
        <div className="rep-clean">
          <p className="rep-clean-title">No grammar mistakes found</p>
          <p className="rep-why">Nothing to correct in what you said this time.</p>
        </div>
      )}

      {/* Only a report that HEARD the learner has these (Gemini). Pronunciation
          sits with the fixes: it is one more thing to say differently. */}
      {view.pronunciation.length > 0 && (
        <>
          <p className="rep-label">Say it right · {view.pronunciation.length}</p>
          {view.pronunciation.map((p, i) => (
            <div className="rep-fix" key={i}>
              <p className="rep-wrong"><span className="rep-mark">✗</span>{p.heard}</p>
              <p className="rep-right">
                <span className="rep-mark">✓</span>{p.word}
                {p.should && <span className="rep-why"> · {p.should}</span>}
                <SayButton text={p.word} size={16} label={`Hear ${p.word}`} />
              </p>
              <p className="rep-why">{p.tip}</p>
            </div>
          ))}
        </>
      )}

      {view.bestMoment && (
        <>
          <p className="rep-label">Your best moment</p>
          <div className="rep-notes">
            <p className="rep-note"><span className="rep-note-mark good">+</span>«{view.bestMoment.quote}»</p>
            {view.bestMoment.why && <p className="rep-why">{view.bestMoment.why}</p>}
          </div>
        </>
      )}

      {view.delivery && (view.delivery.fillers.length > 0 || view.delivery.hesitation.length > 0 || view.delivery.smoothest || view.delivery.intonation) && (
        <>
          <p className="rep-label">How you sounded</p>
          <div className="rep-notes">
            {view.delivery.fillers.length > 0 && (
              <p className="rep-note">
                <span className="rep-note-mark">→</span>
                Fillers: {view.delivery.fillers.map((f) => `«${f.word}» ×${f.count}`).join(', ')}
              </p>
            )}
            {view.delivery.hesitation.map((h, i) => (
              <p key={`h${i}`} className="rep-note"><span className="rep-note-mark">→</span>{h}</p>
            ))}
            {view.delivery.intonation && (
              <p className="rep-note"><span className="rep-note-mark">→</span>{view.delivery.intonation}</p>
            )}
            {view.delivery.smoothest && (
              <p className="rep-note"><span className="rep-note-mark good">+</span>{view.delivery.smoothest}</p>
            )}
          </div>
        </>
      )}

      {/* Practice outranks reading. This is the part that changes anything. */}
      {view.homework && (
        <>
          <p className="rep-label">Practice</p>
          <div className="homework-scope">
            <AnalysisHomework homework={view.homework} showCorrections={false} showBanner={false} />
          </div>
        </>
      )}

      {(view.strengths.length > 0 || view.tips.length > 0) && (
        <>
          <p className="rep-label">Also worth knowing</p>
          <div className="rep-notes">
            {view.strengths.slice(0, 2).map((s, i) => (
              <p key={`s${i}`} className="rep-note"><span className="rep-note-mark good">+</span>{s}</p>
            ))}
            {view.tips.slice(0, 2).map((t, i) => (
              <p key={`t${i}`} className="rep-note"><span className="rep-note-mark">→</span>{t}</p>
            ))}
          </div>
        </>
      )}

      {!embedded && view.vocabulary.length > 0 && (
        <>
          <p className="rep-label">Words to reuse</p>
          <div className="rep-words">
            {view.vocabulary.map((v, i) => (
              <div className="rep-word" key={i}>
                <p className="rep-word-w">{v.word}</p>
                <p className="rep-word-e">{v.example}</p>
              </div>
            ))}
          </div>
        </>
      )}

      {/* What you actually said. Nothing in the report can be checked without
          it, and a learner who disagrees with a correction deserves to see the
          sentence it came from. */}
      {analysis.transcript && (
        <>
          <button className="rep-toggle" type="button" onClick={() => setShowTranscript((v) => !v)}>
            {showTranscript ? 'Hide what you said' : 'Show what you said'}
          </button>
          {showTranscript && <p className="rep-transcript">{analysis.transcript}</p>}
        </>
      )}

      {view.reportMarkdown && (
        <>
          <button className="rep-toggle" type="button" onClick={() => setShowNotes((v) => !v)}>
            {showNotes ? 'Hide full notes' : 'Show full notes'}
          </button>
          {showNotes && (
            <div className="analysis-doc-card rep-notes-full">
              <ReactMarkdown components={mdComponents}>{view.reportMarkdown}</ReactMarkdown>
            </div>
          )}
        </>
      )}

      {privacyNote && !view.teacherView && <p className="rep-why rep-privacy">{TEACHER_PRIVACY_LINE}</p>}
    </div>
  );
}
