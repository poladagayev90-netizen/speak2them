import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award, ArrowLeft, ArrowRight, BarChart3, CheckCircle2, LayoutList,
  Lock, Mic, Quote, RotateCcw, Sparkles, TrendingUp, Users, Layers,
} from 'lucide-react';
import Button from '../ui/Button';
import WordDiff from '../ui/WordDiff';
import KolbiAvatar from '../KolbiAvatar';
import { ainurText } from '../../data/ainurCopy';
import { gamText } from '../../data/gamificationCopy';
import { sfxCombo, sfxNextCard, sfxXpBurst } from '../../utils/sfx';
import './ai.css';

const RUBRIC_ITEMS = [
  { key: 'vocabulary', labelKey: 'res.rubric.vocabulary' },
  { key: 'accuracy', labelKey: 'res.rubric.accuracy' },
  { key: 'fluency', labelKey: 'res.rubric.fluency' },
  { key: 'delivery', labelKey: 'res.rubric.delivery' },
];

const RING_R = 68;
const RING_C = 2 * Math.PI * RING_R;

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly counts an integer from 0 -> target whenever `active` becomes true.
 * Immediately snaps to `target` when prefers-reduced-motion is enabled.
 */
function useCountUp(target, active, durationMs = 820, delayMs = 0) {
  const safeTarget = Math.max(0, Math.round(Number(target) || 0));
  const [val, setVal] = useState(() => (prefersReducedMotion() ? safeTarget : 0));

  useEffect(() => {
    if (!active) {
      setVal(prefersReducedMotion() ? safeTarget : 0);
      return undefined;
    }
    if (prefersReducedMotion() || safeTarget === 0) {
      setVal(safeTarget);
      return undefined;
    }
    let raf = 0;
    let startTs = 0;
    const timer = setTimeout(() => {
      const tick = (now) => {
        if (!startTs) startTs = now;
        const t = Math.min(1, (now - startTs) / durationMs);
        const eased = 1 - ((1 - t) ** 3);
        setVal(Math.round(safeTarget * eased));
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, delayMs);
    return () => {
      clearTimeout(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [safeTarget, active, durationMs, delayMs]);

  return val;
}

function AnimatedSkillBar({ label, value, active, index }) {
  const safeVal = Math.max(0, Math.min(25, Math.round(Number(value) || 0)));
  const pct = Math.round((safeVal / 25) * 100);
  const displayVal = useCountUp(safeVal, active, 780, index * 120);
  const [filled, setFilled] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (!active) {
      setFilled(prefersReducedMotion());
      return undefined;
    }
    if (prefersReducedMotion()) {
      setFilled(true);
      return undefined;
    }
    const timer = setTimeout(() => setFilled(true), 80 + index * 130);
    return () => clearTimeout(timer);
  }, [active, index]);

  return (
    <div className="ai-ss-skill" style={{ '--stagger': `${index * 80}ms` }}>
      <div className="ai-ss-skill-head">
        <span className="ai-ss-skill-label">{label}</span>
        <strong className="ai-ss-skill-val">
          {displayVal}
          <span>/25</span>
        </strong>
      </div>
      <div className="ai-ss-track" aria-hidden="true">
        <span
          className="ai-ss-fill"
          style={{
            width: filled ? `${Math.max(pct, safeVal > 0 ? 6 : 0)}%` : '0%',
            transitionDelay: `${index * 90}ms`,
          }}
        />
      </div>
    </div>
  );
}

/**
 * Wave 6 — Full-Screen Animated Morph Slide-Show Result Screen.
 * Big readable typography, live-filling circular score ring & 4×25 skill charts,
 * word-level diff corrections, smooth morph transitions, and optional 1-tap Full Summary view.
 * Strictly Plum Design System (single purple family; red only inside WordDiff deleted words).
 */
export default function DescribeResultView({
  analysis,
  benchmark,
  analysisId,
  lang = 'en',
  onFindPartner = null,
  onOpenReport,
  onPracticeAgain,
  onBackToday,
}) {
  const navigate = useNavigate();
  const at = useCallback((key, vars) => ainurText(lang, key, vars), [lang]);
  const gt = useCallback((key, vars) => gamText(lang, key, vars), [lang]);
  const a = analysis || {};
  const b = benchmark || a.benchmark || null;

  const rubric = useMemo(() => a.rubric || {
    vocabulary: Math.round((a.scores?.vocabulary || 60) / 4),
    accuracy: Math.round((a.scores?.grammar || 60) / 4),
    fluency: Math.round((a.scores?.fluency || 60) / 4),
    delivery: Math.round((a.scores?.pronunciation || a.scores?.fluency || 60) / 4),
  }, [a.rubric, a.scores]);

  const overall = Number.isFinite(Number(a.overallScore))
    ? Math.max(0, Math.min(100, Math.round(Number(a.overallScore))))
    : Math.max(0, Math.min(100, rubric.vocabulary + rubric.accuracy + rubric.fluency + rubric.delivery));
  const realWords = Number(a.realWords) || 0;
  const upgrades = useMemo(() => (Array.isArray(a.upgrades) ? a.upgrades.slice(0, 3) : []), [a.upgrades]);
  const tips = useMemo(() => (Array.isArray(a.tips) ? a.tips.slice(0, 2) : []), [a.tips]);

  const slides = useMemo(() => {
    const list = ['score', 'skills'];
    if (a.bestSentence || a.pronunciationNote || tips.length > 0) list.push('best');
    if (upgrades.length > 0) list.push('fixes');
    list.push('next');
    return list;
  }, [a.bestSentence, a.pronunciationNote, tips.length, upgrades.length]);

  const [slideIdx, setSlideIdx] = useState(0);
  const [dir, setDir] = useState(1); // 1 forward, -1 backward
  const [fullView, setFullView] = useState(false);
  const [ringFilled, setRingFilled] = useState(() => prefersReducedMotion());
  const [benchFilled, setBenchFilled] = useState(() => prefersReducedMotion());
  const touchRef = useRef(null);

  const safeIdx = Math.min(slideIdx, Math.max(0, slides.length - 1));
  const currentSlide = slides[safeIdx];
  const isFirst = safeIdx === 0;
  const isLast = safeIdx === slides.length - 1;

  const animatedOverall = useCountUp(overall, !fullView && currentSlide === 'score', 900, 120);

  // Trigger live ring sweep & sound on Slide 1 mount/revisit
  useEffect(() => {
    if (fullView || currentSlide !== 'score') {
      setRingFilled(prefersReducedMotion());
      return undefined;
    }
    sfxXpBurst();
    if (prefersReducedMotion()) {
      setRingFilled(true);
      return undefined;
    }
    const timer = setTimeout(() => setRingFilled(true), 90);
    return () => clearTimeout(timer);
  }, [currentSlide, fullView]);

  // Subtle chime when entering Skill Charts slide
  useEffect(() => {
    if (!fullView && currentSlide === 'skills') {
      sfxCombo(2);
    }
  }, [currentSlide, fullView]);

  // Trigger live benchmark fill bar on Slide 5
  useEffect(() => {
    if (fullView || currentSlide !== 'next') {
      setBenchFilled(prefersReducedMotion());
      return undefined;
    }
    if (prefersReducedMotion()) {
      setBenchFilled(true);
      return undefined;
    }
    const timer = setTimeout(() => setBenchFilled(true), 120);
    return () => clearTimeout(timer);
  }, [currentSlide, fullView]);

  const goTo = useCallback((nextIndex) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, nextIndex));
    if (clamped === safeIdx) return;
    setDir(clamped > safeIdx ? 1 : -1);
    setSlideIdx(clamped);
    sfxNextCard();
  }, [safeIdx, slides.length]);

  const goNext = useCallback(() => goTo(safeIdx + 1), [goTo, safeIdx]);
  const goPrev = useCallback(() => goTo(safeIdx - 1), [goTo, safeIdx]);

  // Keyboard arrow navigation
  useEffect(() => {
    if (fullView) return undefined;
    const onKey = (e) => {
      if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullView, goNext, goPrev]);

  // Horizontal swipe between slides without interfering with vertical scroll
  const onTouchStart = (e) => {
    if (fullView || !e.touches?.[0]) return;
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e) => {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start || fullView || !e.changedTouches?.[0]) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      if (dx < 0) goNext();
      else goPrev();
    }
  };

  const benchPct = b?.mode === 'percentile' && Number.isFinite(b.percentile)
    ? Math.max(8, Math.min(100, Math.round(b.percentile)))
    : b?.mode === 'founding' && Number(b.targetScore) > 0
      ? Math.max(10, Math.min(100, Math.round((overall / Number(b.targetScore)) * 100)))
      : overall;

  const ringOffset = RING_C * (1 - (ringFilled ? overall / 100 : 0));

  // Optional 1-tap Full Report Summary view
  if (fullView) {
    return (
      <div className="ai-res">
        <div className="ai-ss-top-row">
          <span className="ai-res-kicker">
            <KolbiAvatar size={22} />
            <span>{at('res.kicker')}</span>
            {b?.cefr && <span className="ai-res-cefr">{b.cefr}</span>}
          </span>
          <button type="button" className="ai-ss-mode-btn" onClick={() => setFullView(false)}>
            <Layers size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{at('res.slidesToggle')}</span>
          </button>
        </div>

        <section className="ai-res-hero">
          <div className="ai-res-score-row">
            <div className="ai-res-ring" aria-label={`${overall} / 100`}>
              <strong className="ai-res-num">{overall}</strong>
              <span className="ai-res-den">{at('res.scoreOf')}</span>
            </div>
            <div className="ai-res-summary">
              {a.positiveFirst && <p className="ai-res-pos">{a.positiveFirst}</p>}
              <div className="ai-res-meta">
                {realWords > 0 && <span>{at('res.wordsSpoken', { n: realWords })}</span>}
                {a.confidence === 'low' && <span className="ai-res-conf">{at('res.confidenceLow')}</span>}
              </div>
            </div>
          </div>

          <div className="ai-res-rubric">
            {RUBRIC_ITEMS.map(({ key, labelKey }) => {
              const val = Math.max(0, Math.min(25, Math.round(Number(rubric[key]) || 0)));
              const pct = Math.round((val / 25) * 100);
              return (
                <div key={key} className="ai-res-crit">
                  <div className="ai-res-crit-head">
                    <span>{at(labelKey)}</span>
                    <strong>{val}/25</strong>
                  </div>
                  <div className="ai-res-bar" aria-hidden="true">
                    <span style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {a.bestSentence && (
          <section className="ai-res-card">
            <div className="ai-res-card-head">
              <Quote size={16} strokeWidth={2.2} aria-hidden="true" />
              <h3>{at('res.bestTitle')}</h3>
            </div>
            <p className="ai-res-quote">“{a.bestSentence}”</p>
          </section>
        )}

        {upgrades.length > 0 && (
          <section className="ai-res-card">
            <div className="ai-res-card-head">
              <Sparkles size={16} strokeWidth={2.2} aria-hidden="true" />
              <h3>{at('res.fixesTitle')}</h3>
            </div>
            <div className="ai-res-fixes">
              {upgrades.map((u, i) => (
                <div key={i} className="ai-res-fix">
                  <WordDiff original={u.original} better={u.better} why={u.why} size="md" />
                </div>
              ))}
            </div>
            <Button
              variant="secondary"
              size="sm"
              full
              icon={<Mic size={15} aria-hidden="true" />}
              onClick={() => navigate('/say-it-better', { state: { items: upgrades } })}
            >
              {gt('sib.ctaFromReport')}
            </Button>
          </section>
        )}

        {(a.pronunciationNote || tips.length > 0) && (
          <section className="ai-res-card">
            {a.pronunciationNote && <p className="ai-res-note">{a.pronunciationNote}</p>}
            {tips.length > 0 && (
              <ul className="ai-res-tips">
                {tips.map((tip, i) => <li key={i}>{tip}</li>)}
              </ul>
            )}
          </section>
        )}

        {onFindPartner && (
          <section className="ai-res-card ai-res-gateway">
            <div className="ai-res-card-head">
              <Users size={16} strokeWidth={2.2} aria-hidden="true" />
              <h3>{at('res.gateway.title')}</h3>
            </div>
            <p className="ai-res-note">{at('res.gateway.sub')}</p>
            <Button variant="primary" size="lg" full icon={<Users size={17} aria-hidden="true" />} onClick={onFindPartner}>
              {at('res.gateway.cta')}
            </Button>
            <Button variant="secondary" size="md" full onClick={onBackToday}>
              {at('res.gateway.later')}
            </Button>
          </section>
        )}

        <div className="ai-res-actions">
          {analysisId && onOpenReport && (
            <Button variant={onFindPartner ? 'ghost' : 'ai'} size={onFindPartner ? 'sm' : 'lg'} full onClick={onOpenReport}>
              {at('done.fullReport')}
            </Button>
          )}
          {!onFindPartner && (
            <>
              <Button variant="secondary" size="md" full icon={<RotateCcw size={16} aria-hidden="true" />} onClick={onPracticeAgain}>
                {at('done.practiceAgain')}
              </Button>
              <Button variant="ghost" size="sm" full onClick={onBackToday}>
                {at('done.backToday')}
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="ai-ss"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {/* Segmented story progress bar */}
      <div className="ai-ss-progress" role="tablist" aria-label={at('res.kicker')}>
        {slides.map((sId, idx) => (
          <button
            key={sId}
            type="button"
            role="tab"
            aria-selected={idx === safeIdx}
            aria-label={`${idx + 1} / ${slides.length}`}
            className={`ai-ss-seg${idx < safeIdx ? ' is-done' : ''}${idx === safeIdx ? ' is-now' : ''}`}
            onClick={() => goTo(idx)}
          >
            <span />
          </button>
        ))}
      </div>

      {/* Top header: Kolbi badge + 1-tap Full Summary toggle */}
      <div className="ai-ss-top-row">
        <span className="ai-res-kicker">
          <KolbiAvatar size={22} mood="proud" />
          <span>{at('res.kicker')}</span>
          {b?.cefr && <span className="ai-res-cefr">{b.cefr}</span>}
        </span>
        <button type="button" className="ai-ss-mode-btn" onClick={() => setFullView(true)}>
          <LayoutList size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{at('res.fullToggle')}</span>
        </button>
      </div>

      {/* Morphing active slide stage */}
      <div
        key={currentSlide}
        className={`ai-ss-stage ${dir > 0 ? 'ai-ss-morph-fwd' : 'ai-ss-morph-back'}`}
      >
        {/* SLIDE 1: Hero Score Reveal */}
        {currentSlide === 'score' && (
          <section className="ai-ss-card ai-ss-card--hero">
            <div className="ai-ss-mascot-row">
              <KolbiAvatar size={56} mood="proud" animated />
              <div className="ai-ss-eyebrow">{at('res.slide.score')}</div>
            </div>

            <div className="ai-ss-ring-wrap" aria-label={`${overall} / 100`}>
              <svg className="ai-ss-ring-svg" viewBox="0 0 160 160" aria-hidden="true">
                <circle className="ai-ss-ring-track" cx="80" cy="80" r={RING_R} />
                <circle
                  className="ai-ss-ring-prog"
                  cx="80"
                  cy="80"
                  r={RING_R}
                  strokeDasharray={RING_C}
                  strokeDashoffset={ringOffset}
                />
              </svg>
              <div className="ai-ss-ring-center">
                <strong className="ai-ss-big-num">{animatedOverall}</strong>
                <span className="ai-ss-big-den">{at('res.scoreOf')}</span>
              </div>
            </div>

            {a.positiveFirst && (
              <p className="ai-ss-hero-praise">{a.positiveFirst}</p>
            )}

            <div className="ai-ss-pills">
              {b?.cefr && <span className="ai-ss-pill is-accent">{b.cefr}</span>}
              {realWords > 0 && <span className="ai-ss-pill">{at('res.wordsSpoken', { n: realWords })}</span>}
            </div>
            {a.confidence === 'low' && (
              <p className="ai-ss-note-muted">{at('res.confidenceLow')}</p>
            )}
          </section>
        )}

        {/* SLIDE 2: Live Animated 4×25 Skill Charts */}
        {currentSlide === 'skills' && (
          <section className="ai-ss-card">
            <div className="ai-ss-head">
              <span className="ai-ss-icon"><BarChart3 size={20} strokeWidth={2.2} aria-hidden="true" /></span>
              <h2 className="ai-ss-title">{at('res.slide.skills')}</h2>
            </div>

            <div className="ai-ss-skills">
              {RUBRIC_ITEMS.map(({ key, labelKey }, idx) => (
                <AnimatedSkillBar
                  key={key}
                  label={at(labelKey)}
                  value={rubric[key]}
                  active={currentSlide === 'skills'}
                  index={idx}
                />
              ))}
            </div>
          </section>
        )}

        {/* SLIDE 3: Strongest Sentence Spotlight + Delivery */}
        {currentSlide === 'best' && (
          <section className="ai-ss-card">
            <div className="ai-ss-head">
              <span className="ai-ss-icon"><Quote size={20} strokeWidth={2.2} aria-hidden="true" /></span>
              <h2 className="ai-ss-title">{at('res.slide.best')}</h2>
            </div>

            {a.bestSentence && (
              <blockquote className="ai-ss-quote">
                “{a.bestSentence}”
              </blockquote>
            )}

            {(a.pronunciationNote || tips.length > 0) && (
              <div className="ai-ss-delivery">
                <p className="ai-ss-subhead">{at('res.deliveryTitle')}</p>
                {a.pronunciationNote && <p className="ai-ss-body">{a.pronunciationNote}</p>}
                {tips.length > 0 && (
                  <ul className="ai-ss-tips">
                    {tips.map((tip, i) => <li key={i}>{tip}</li>)}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}

        {/* SLIDE 4: Word-Level Diff Smart Corrections */}
        {currentSlide === 'fixes' && (
          <section className="ai-ss-card">
            <div className="ai-ss-head">
              <span className="ai-ss-icon"><Sparkles size={20} strokeWidth={2.2} aria-hidden="true" /></span>
              <h2 className="ai-ss-title">{at('res.slide.fixes')}</h2>
            </div>

            <div className="ai-ss-fix-list">
              {upgrades.map((u, i) => (
                <div key={i} className="ai-ss-fix-item">
                  <WordDiff original={u.original} better={u.better} why={u.why} size="lg" />
                </div>
              ))}
            </div>

            <Button
              variant="ai"
              size="md"
              full
              icon={<Mic size={16} aria-hidden="true" />}
              onClick={() => navigate('/say-it-better', { state: { items: upgrades } })}
            >
              {gt('sib.ctaFromReport')}
            </Button>
          </section>
        )}

        {/* SLIDE 5: Animated Benchmark & Primary Next Action */}
        {currentSlide === 'next' && (
          <section className="ai-ss-card">
            <div className="ai-ss-head">
              <span className="ai-ss-icon">
                {b?.eligible ? <TrendingUp size={20} strokeWidth={2.2} aria-hidden="true" /> : <Award size={20} strokeWidth={2.2} aria-hidden="true" />}
              </span>
              <h2 className="ai-ss-title">{b ? at('res.bench.title') : at('res.slide.next')}</h2>
            </div>

            {b && (
              <div className="ai-ss-bench">
                <div className="ai-ss-bench-track" aria-hidden="true">
                  <span style={{ width: benchFilled ? `${benchPct}%` : '0%' }} />
                </div>

                {b.mode === 'percentile' && Number.isFinite(b.percentile) && (
                  <p className="ai-ss-bench-big">
                    <Award size={18} strokeWidth={2.2} aria-hidden="true" />
                    <span>{at('res.bench.percentile', { cefr: b.cefr, pct: b.percentile })}</span>
                  </p>
                )}

                {b.mode === 'founding' && (
                  <p className="ai-ss-bench-big">
                    <CheckCircle2 size={18} strokeWidth={2.2} aria-hidden="true" />
                    <span>{at('res.bench.founding', { num: b.sampleNumber || 1, cefr: b.cefr, target: b.targetScore })}</span>
                  </p>
                )}

                {b.mode === 'locked_short' && (
                  <p className="ai-ss-body">
                    <Lock size={15} strokeWidth={2} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
                    {at('res.bench.unlock', { words: b.realWords || realWords })}
                  </p>
                )}

                {Array.isArray(b.peers) && b.peers.length > 0 && (
                  <div className="ai-res-peers">
                    <p className="ai-res-peers-title">{at('res.bench.peersTitle', { cefr: b.cefr })}</p>
                    {b.peers.map((p, idx) => (
                      <div key={`${p.name}-${idx}`} className={`ai-res-peer${p.isYou ? ' is-you' : ''}`}>
                        <span className="ai-res-peer-rank">#{idx + 1}</span>
                        <span className="ai-res-peer-name">
                          {p.isYou ? at('res.bench.you') : p.name}
                          {!p.isYou && p.city ? ` · ${p.city}` : ''}
                        </span>
                        <strong className="ai-res-peer-score">{p.score}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {onFindPartner ? (
              <div className="ai-ss-gateway-box">
                <p className="ai-ss-gateway-title">{at('res.gateway.title')}</p>
                <p className="ai-ss-gateway-sub">{at('res.gateway.sub')}</p>
                <Button variant="primary" size="lg" full icon={<Users size={18} aria-hidden="true" />} onClick={onFindPartner}>
                  {at('res.gateway.cta')}
                </Button>
                <Button variant="secondary" size="md" full onClick={onBackToday}>
                  {at('res.gateway.later')}
                </Button>
              </div>
            ) : (
              <div className="ai-res-actions">
                {analysisId && onOpenReport && (
                  <Button variant="ai" size="lg" full onClick={onOpenReport}>
                    {at('done.fullReport')}
                  </Button>
                )}
                <Button variant="secondary" size="md" full icon={<RotateCcw size={16} aria-hidden="true" />} onClick={onPracticeAgain}>
                  {at('done.practiceAgain')}
                </Button>
                <Button variant="ghost" size="sm" full onClick={onBackToday}>
                  {at('done.backToday')}
                </Button>
              </div>
            )}
            {onFindPartner && analysisId && onOpenReport && (
              <Button variant="ghost" size="sm" full onClick={onOpenReport}>
                {at('done.fullReport')}
              </Button>
            )}
          </section>
        )}
      </div>

      {/* Bottom Slide Navigation Controls */}
      <div className="ai-ss-nav">
        <Button
          variant="secondary"
          size="md"
          disabled={isFirst}
          onClick={goPrev}
          icon={<ArrowLeft size={17} aria-hidden="true" />}
        >
          {at('res.navBack')}
        </Button>

        <span className="ai-ss-counter" aria-live="polite">
          {safeIdx + 1} / {slides.length}
        </span>

        {!isLast ? (
          <Button
            variant="ai"
            size="md"
            onClick={goNext}
            iconRight={<ArrowRight size={17} aria-hidden="true" />}
          >
            {at('res.navNext')}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="md"
            onClick={onFindPartner || onPracticeAgain}
          >
            {onFindPartner ? at('res.gateway.cta') : at('done.practiceAgain')}
          </Button>
        )}
      </div>
    </div>
  );
}
