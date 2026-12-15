import React, { useEffect, useState } from 'react';
import { Award, Check, ChevronDown, ChevronUp, Flame, Sparkles } from 'lucide-react';
import {
  PRACTICE_MODES,
  computeDailyProgress,
  computeModesTried,
  computeTier,
  computeWeeklyXp,
  loadPracticeXp,
  readLocalXpDoc,
} from '../../utils/speakingXp';
import { gamText } from '../../data/gamificationCopy';
import { resolveFirstRunLang } from '../../utils/firstRunLang';
import './gamification.css';

/**
 * Wave 6 Decluttered XP & 3-Min Daily Goal Card:
 * Clean 2-stat visual summary (Weekly Rank + 3-Min Daily Goal) with readable
 * >=13px typography, zero noisy footnotes, and collapsible mode discovery pills.
 */
export default function XpProgressCard({ user, compact = false }) {
  const uid = user?.uid || '';
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const gt = (key, vars) => gamText(lang, key, vars);
  const [drillDoc, setDrillDoc] = useState(() => readLocalXpDoc(uid));
  const [showModes, setShowModes] = useState(false);

  useEffect(() => {
    if (!uid) return undefined;
    let alive = true;
    loadPracticeXp(uid).then((d) => { if (alive && d) setDrillDoc(d); });
    return () => { alive = false; };
  }, [uid]);

  const weeklyXp = computeWeeklyXp(user, drillDoc);
  const tier = computeTier(weeklyXp);
  const daily = computeDailyProgress(user, drillDoc);
  const modesTried = computeModesTried(user, drillDoc);

  return (
    <section className="g5-card g5-card--ai" style={{ marginBottom: 'var(--s-4)' }}>
      <div className="g5-xp-top">
        <div className="g5-xp-left">
          <span className="g5-kicker">
            <Award size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{gt('xp.kicker')}</span>
          </span>
          <span className="g5-xp-tier">{gt(`xp.tier.${tier.id}`)}</span>
        </div>
        <span className="g5-xp-val">{weeklyXp} XP</span>
      </div>

      <div className="g5-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(4, tier.progressPct)}%` }} />
      </div>
      <p className="g5-xp-sub">
        {tier.nextId
          ? gt('xp.nextTier', { next: gt(`xp.tier.${tier.nextId}`), left: tier.leftXp })
          : gt('xp.topTier')}
      </p>

      {/* 3-Minute Daily Goal */}
      <div>
        <div className="g5-daily-row">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Flame size={15} strokeWidth={2.2} style={{ color: 'var(--ai)' }} aria-hidden="true" />
            {daily.complete ? gt('xp.dailyDone') : gt('xp.dailyLabel')}
          </span>
          <span style={{ color: 'var(--ai)', fontVariantNumeric: 'tabular-nums' }}>
            {gt('xp.dailyProgress', { done: daily.doneMinutes })}
          </span>
        </div>
        <div className="g5-bar g5-bar--ai" style={{ marginTop: 8 }} aria-hidden="true">
          <span style={{ width: `${Math.max(daily.doneMinutes > 0 ? 10 : 0, daily.pct)}%` }} />
        </div>
      </div>

      {/* Collapsible 6-Mode Discovery Checklist — keeps mobile Hub uncluttered */}
      {!compact && (
        <div className="g5-modes-wrap">
          <button
            type="button"
            className="g5-modes-toggle"
            aria-expanded={showModes}
            onClick={() => setShowModes((v) => !v)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" />
              {gt('xp.modesTitle', { done: modesTried.length, total: PRACTICE_MODES.length })}
            </span>
            {showModes ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          </button>
          {showModes && (
            <div className="g5-modes">
              {PRACTICE_MODES.map((m) => {
                const done = modesTried.includes(m);
                return (
                  <span key={m} className={`g5-mode-chip${done ? ' is-done' : ''}`}>
                    {done && <Check size={12} strokeWidth={3} aria-hidden="true" />}
                    {gt(`xp.mode.${m}`)}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
