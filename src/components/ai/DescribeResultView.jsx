import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Award, ArrowRight, CheckCircle2, Quote, RotateCcw, Sparkles, TrendingUp, Lock, Users, Mic } from 'lucide-react';
import Button from '../ui/Button';
import { ainurText } from '../../data/ainurCopy';
import { gamText } from '../../data/gamificationCopy';
import './ai.css';

const RUBRIC_ITEMS = [
  { key: 'vocabulary', labelKey: 'res.rubric.vocabulary' },
  { key: 'accuracy', labelKey: 'res.rubric.accuracy' },
  { key: 'fluency', labelKey: 'res.rubric.fluency' },
  { key: 'delivery', labelKey: 'res.rubric.delivery' },
];

/**
 * Professional instant Describing Result & Comparison screen (Wave 2 #7.5 + #9a).
 * Plum Design System strictly: single purple family, --glass-lift shadow,
 * lucide-react icons, zero fake rankings, positive-first real feedback.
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
  const at = (key, vars) => ainurText(lang, key, vars);
  const gt = (key, vars) => gamText(lang, key, vars);
  const a = analysis || {};
  const b = benchmark || a.benchmark || null;
  const rubric = a.rubric || {
    vocabulary: Math.round((a.scores?.vocabulary || 60) / 4),
    accuracy: Math.round((a.scores?.grammar || 60) / 4),
    fluency: Math.round((a.scores?.fluency || 60) / 4),
    delivery: Math.round((a.scores?.pronunciation || a.scores?.fluency || 60) / 4),
  };
  const overall = Number.isFinite(Number(a.overallScore))
    ? Math.round(Number(a.overallScore))
    : (rubric.vocabulary + rubric.accuracy + rubric.fluency + rubric.delivery);
  const realWords = Number(a.realWords) || 0;
  const upgrades = Array.isArray(a.upgrades) ? a.upgrades.slice(0, 3) : [];
  const tips = Array.isArray(a.tips) ? a.tips.slice(0, 2) : [];

  return (
    <div className="ai-res">
      {/* 1. Hero Score + Positive-First Real Feedback */}
      <section className="ai-res-hero">
        <div className="ai-res-kicker">
          <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>{at('res.kicker')}</span>
          {b?.cefr && <span className="ai-res-cefr">{b.cefr}</span>}
        </div>

        <div className="ai-res-score-row">
          <div className="ai-res-ring" aria-label={`${overall} / 100`}>
            <strong className="ai-res-num">{overall}</strong>
            <span className="ai-res-den">{at('res.scoreOf')}</span>
          </div>
          <div className="ai-res-summary">
            {a.positiveFirst && <p className="ai-res-pos">{a.positiveFirst}</p>}
            <div className="ai-res-meta">
              {realWords > 0 && <span>{at('res.wordsSpoken', { n: realWords })}</span>}
              {a.confidence === 'low' && (
                <span className="ai-res-conf">{at('res.confidenceLow')}</span>
              )}
            </div>
          </div>
        </div>

        {/* 2. Unified 4x25 Criteria Bars */}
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

      {/* 3. Honest Benchmark / 1-Read Histogram Comparison (#9a) */}
      {b && (
        <section className="ai-res-card ai-res-bench">
          <div className="ai-res-card-head">
            {b.eligible ? <TrendingUp size={16} strokeWidth={2.2} aria-hidden="true" /> : <Lock size={15} strokeWidth={2} aria-hidden="true" />}
            <h3>{at('res.bench.title')}</h3>
          </div>

          {b.mode === 'percentile' && Number.isFinite(b.percentile) && (
            <p className="ai-res-bench-line is-strong">
              <Award size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>{at('res.bench.percentile', { cefr: b.cefr, pct: b.percentile })}</span>
            </p>
          )}

          {b.mode === 'founding' && (
            <p className="ai-res-bench-line">
              <CheckCircle2 size={16} strokeWidth={2.2} aria-hidden="true" />
              <span>{at('res.bench.founding', { num: b.sampleNumber || 1, cefr: b.cefr, target: b.targetScore })}</span>
            </p>
          )}

          {b.mode === 'locked_short' && (
            <p className="ai-res-bench-line is-muted">
              <span>{at('res.bench.unlock', { words: b.realWords || realWords })}</span>
            </p>
          )}

          {/* Consented real peer comparison rows (shown only when real opted-in attempts exist) */}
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
        </section>
      )}

      {/* 4. Strongest Real Sentence */}
      {a.bestSentence && (
        <section className="ai-res-card">
          <div className="ai-res-card-head">
            <Quote size={15} strokeWidth={2.2} aria-hidden="true" />
            <h3>{at('res.bestTitle')}</h3>
          </div>
          <p className="ai-res-quote">“{a.bestSentence}”</p>
        </section>
      )}

      {/* 5. Top Natural Upgrades */}
      {upgrades.length > 0 && (
        <section className="ai-res-card">
          <div className="ai-res-card-head">
            <Sparkles size={15} strokeWidth={2.2} aria-hidden="true" />
            <h3>{at('res.fixesTitle')}</h3>
          </div>
          <div className="ai-res-fixes">
            {upgrades.map((u, i) => (
              <div key={i} className="ai-res-fix">
                <p className="ai-res-fix-orig">{u.original}</p>
                <p className="ai-res-fix-better">
                  <ArrowRight size={13} strokeWidth={2.4} aria-hidden="true" />
                  <span>{u.better}</span>
                </p>
                {u.why && <p className="ai-res-fix-why">{u.why}</p>}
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

      {/* 6. Pronunciation / Delivery Note & Next Tips */}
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

      {/* 6b. Wave 3 (#6, #8): 90-second first-win bridge → Real Partner CTA */}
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
        </section>
      )}

      {/* 7. Actions */}
      <div className="ai-res-actions">
        {analysisId && onOpenReport && (
          <Button variant={onFindPartner ? 'secondary' : 'ai'} size={onFindPartner ? 'md' : 'lg'} full onClick={onOpenReport}>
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
    </div>
  );
}
