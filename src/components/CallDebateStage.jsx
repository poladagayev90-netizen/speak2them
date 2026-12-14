import React from 'react';
import StageCard from './StageCard';
import TranslateToggle from './TranslateToggle';
import useCallTranslation from '../utils/callTranslate';
import { X } from 'lucide-react';
import { debateTopics } from '../data/debateTopics';

// In-call synchronized Debate game. Same pattern as Taboo/Suallar: everything
// lives in the call doc's debateStage field, so both peers stay on the same
// topic. The topic itself is shown to BOTH peers (it's what they're actually
// debating), but each peer only ever renders their OWN side's talking points
// — the opponent's `points` array is never mounted on your screen, same trick
// Taboo uses to hide the forbidden words from the guesser.
const PANEL = {
  pointerEvents: 'auto',
  width: '100%',
  maxWidth: 360,
  background: 'var(--bg-card)',
  borderRadius: 'var(--r-xl)',
  border: '1px solid var(--border)',
  boxShadow: 'var(--glass-edge), var(--e-3)',
  overflow: 'hidden',
  // Bu panel Taboo-dan xeyli hündürdür: 5 arqument iki sətrə keçəndə 320px
  // ekranda alt düymələr kadrdan çıxırdı və sürüşdürmək mümkün deyildi.
  maxHeight: 'calc(100vh - 32px)',
  display: 'flex',
  flexDirection: 'column',
};

const CARD_BASE = {
  position: 'relative',
  borderRadius: 20,
  padding: '20px 18px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  // Background, edge and ink come from StageCard (the hero drift).
};

const FOOT_BTN = {
  flex: 1,
  height: 46,
  borderRadius: 12,
  fontSize: 14,
  fontWeight: 700,
  cursor: 'pointer',
  fontFamily: 'inherit',
};

const GHOST_BTN = {
  ...FOOT_BTN,
  border: '1px solid var(--border)',
  background: 'var(--bg-input)',
  color: 'var(--text-secondary)',
};

const SOLID_BTN = {
  ...FOOT_BTN,
  border: 'none',
  background: 'var(--accent)',
  color: 'var(--text-on-accent)',
};

// Dek sadə və orta mövzuları növbələşdirir. Nişan olmasa istifadəçi bunu
// görmür — kartın niyə birdən yüngülləşdiyi anlaşılmır. Rənglər
// CallQuestionStage-dəki səviyyə rəngləri ilə eynidir (svetofor DEYİL).
const LEVEL_META = {
  // `fill` is not `colour`: --ai has to survive as small text, which makes it
  // too dark to put ink on, so the filled chip takes the pale --ai-fill.
  simple: { text: 'SIMPLE', fill: 'var(--ai-fill)', ink: 'var(--text-on-ai)' },
  normal: { text: 'ORTA', fill: 'var(--accent)', ink: 'var(--text-on-accent)' },
};

export default function CallDebateStage({ topicIndex, side, lang: guideLang, onNextTopic, onClose }) {
  const topic = debateTopics[topicIndex % debateTopics.length];
  const mine = side === 'B' ? topic.sideB : topic.sideA;
  const theirLabel = side === 'B' ? topic.sideA.label : topic.sideB.label;
  const level = LEVEL_META[topic.level];
  const { langLabel, open: showTr, loading: loadingTr, toggle: toggleTr, tr } =
    useCallTranslation(guideLang, topicIndex);
  const topicTr = tr(topic.topic);
  const mineLabelTr = tr(mine.label);
  const theirLabelTr = tr(theirLabel);

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 'var(--z-stage)',
      // A dim behind the sheet. Without it the call screen reads straight
      // through every gap around the panel -- avatar, name, timer and the End
      // button competing with the activity's own text, which is exactly how
      // this looked once --bg-card went translucent. pointerEvents stays
      // 'none', so the call controls underneath remain reachable mid-activity.
      background: 'var(--overlay)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '16px', pointerEvents: 'none',
    }}>
      <div style={PANEL}>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '14px 16px 8px', flexShrink: 0,
        }}>
          <p style={{ color: 'var(--text-primary)', fontSize: 15, fontWeight: 700, margin: 0 }}>
            Debate
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TranslateToggle
              open={showTr}
              loading={loadingTr}
              label={langLabel}
              onToggle={toggleTr}
              surface="card"
            />
            <button
              onClick={onClose}
              aria-label="Close"
              style={{
                background: 'transparent', border: 'none', color: 'var(--text-secondary)',
                fontSize: 20, cursor: 'pointer', padding: '2px 6px',
              }}
            >
              <X size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div style={{ padding: '0 16px 6px', flexShrink: 0 }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            gap: 8, margin: '0 0 6px',
          }}>
            <p style={{
              color: 'var(--text-secondary)', fontSize: 12, fontWeight: 700,
              textTransform: 'uppercase', letterSpacing: '1px', margin: 0,
            }}>
              Topic
            </p>
            {level && (
              <span style={{
                background: level.fill, color: level.ink, borderRadius: 20,
                padding: '2px 9px', fontSize: 10, fontWeight: 800, letterSpacing: '0.8px',
              }}>
                {level.text}
              </span>
            )}
          </div>
          <p style={{
            color: 'var(--text-primary)', fontSize: 17, fontWeight: 700, lineHeight: 1.4,
            margin: 0, textAlign: 'center',
          }}>
            {topic.topic}
          </p>
          {showTr && topicTr && (
            <p style={{
              color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600, lineHeight: 1.4,
              margin: '4px 0 0', textAlign: 'center',
            }}>
              {topicTr}
            </p>
          )}
        </div>

        {/* Yalnız arqument kartı sürüşür — mövzu başlıqda, düymələr altda sabit
            qalır, yoxsa uzun siyahıda «Bitir» əlçatmaz olurdu. */}
        <div style={{ padding: '10px 16px 0', overflowY: 'auto', minHeight: 0 }}>
          <StageCard key={topicIndex} className="debate-card" style={CARD_BASE}>
            <p style={{
              color: 'var(--stage-ink-soft)', fontSize: 10, fontWeight: 700, margin: 0,
              textTransform: 'uppercase', letterSpacing: '1.5px', textAlign: 'center',
            }}>
              Your side
            </p>
            <h3 style={{
              color: 'var(--stage-ink)', fontSize: 24, fontWeight: 800, margin: '0 0 4px', textAlign: 'center',
            }}>
              {mine.label}
            </h3>
            {showTr && mineLabelTr && (
              <p style={{
                color: 'var(--stage-ink-soft)', fontSize: 13, fontWeight: 600,
                margin: '-2px 0 4px', textAlign: 'center',
              }}>
                {mineLabelTr}
              </p>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {mine.points.map((p) => {
                const pTr = tr(p);
                return (
                  <div key={p} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 8,
                    background: 'var(--stage-chip)',
                    border: '1px solid var(--stage-chip-border)',
                    borderRadius: 10, padding: '8px 12px',
                    color: 'var(--stage-ink)', fontSize: 14, fontWeight: 600, lineHeight: 1.4,
                  }}>
                    <span aria-hidden="true" style={{ color: 'var(--stage-ink-soft)', fontWeight: 800 }}>•</span>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span>{p}</span>
                      {showTr && pTr && (
                        <span style={{ color: 'var(--stage-ink-soft)', fontSize: 12, fontWeight: 500 }}>
                          {pTr}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </StageCard>
        </div>

        <p style={{
          color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, textAlign: 'center',
          margin: '10px 16px 0', flexShrink: 0,
        }}>
          Other side: <strong>{theirLabel}{showTr && theirLabelTr ? ` (${theirLabelTr})` : ''}</strong> — you cannot see their arguments, so listen closely
        </p>

        <div style={{ display: 'flex', gap: 10, padding: '14px 16px 16px', flexShrink: 0 }}>
          <button onClick={onClose} style={GHOST_BTN}>Finish</button>
          <button onClick={onNextTopic} style={SOLID_BTN}>Next topic →</button>
        </div>
      </div>
    </div>
  );
}
