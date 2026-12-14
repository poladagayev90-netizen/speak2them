import React, { useEffect, useState } from 'react';
import { Award, Check, Flame, Sparkles } from 'lucide-react';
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
 * Wave 5 (#9b): Objective Speaking XP, 7-tier Plum Rank progress, 3-minute daily
 * streak goal ring, and 6-mode discovery checklist. Zero fake rankings or bots.
 */
export default function XpProgressCard({ user, compact = false }) {
  const uid = user?.uid || '';
  const lang = resolveFirstRunLang(user?.guideLanguage);
  const gt = (key, vars) => gamText(lang, key, vars);
  const [drillDoc, setDrillDoc] = useState(() => readLocalXpDoc(uid));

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
            <Award size={13} strokeWidth={2.2} aria-hidden="true" />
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
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Flame size={14} strokeWidth={2.2} style={{ color: 'var(--ai)' }} aria-hidden="true" />
            {daily.complete ? gt('xp.dailyDone') : gt('xp.dailyLabel')}
          </span>
          <span style={{ color: 'var(--ai)', fontVariantNumeric: 'tabular-nums' }}>
            {gt('xp.dailyProgress', { done: daily.doneMinutes })}
          </span>
        </div>
        <div className="g5-bar g5-bar--ai" style={{ marginTop: 6 }} aria-hidden="true">
          <span style={{ width: `${Math.max(daily.doneMinutes > 0 ? 10 : 0, daily.pct)}%` }} />
        </div>
      </div>

      {/* 6-Mode Discovery Checklist */}
      {!compact && (
        <div>
          <p className="g5-xp-sub" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} strokeWidth={2.2} aria-hidden="true" />
            {gt('xp.modesTitle', { done: modesTried.length, total: PRACTICE_MODES.length })}
          </p>
          <div className="g5-modes">
            {PRACTICE_MODES.map((m) => {
              const done = modesTried.includes(m);
              return (
                <span key={m} className={`g5-mode-chip${done ? ' is-done' : ''}`}>
                  {done && <Check size={11} strokeWidth={3} aria-hidden="true" />}
                  {gt(`xp.mode.${m}`)}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <p className="g5-xp-sub" style={{ color: 'var(--text-muted)' }}>{gt('xp.ruleNote')}</p>
    </section>
  );
}
