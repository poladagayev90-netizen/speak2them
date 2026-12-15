import React, { useEffect, useMemo, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { ainurText } from '../../data/ainurCopy';
import { buildInlineStarters } from '../../utils/inlineStarters';
import './ai.css';

/**
 * Always-visible, scene-aware & speech-reactive sentence starters (#7.3, #7.7).
 * Replaces the collapsed drawer so learners get immediate phrasing inspiration
 * right while speaking — progressing naturally through Opening -> Details ->
 * Opinion (photos) or First -> Then -> Ending (videos).
 */
export default function InlineStarters({
  image, isVideo = false, transcript = '', hits = [], lang = 'en',
}) {
  const [manualStage, setManualStage] = useState(null);
  const at = (key, vars) => ainurText(lang, key, vars);

  // Reset any manual stage tap whenever the photo/video changes.
  useEffect(() => { setManualStage(null); }, [image?.id]);

  const { stages, activeStage, stageDone } = useMemo(
    () => buildInlineStarters({ image, isVideo, transcript, hits }),
    [image, isVideo, transcript, hits],
  );

  const shownIdx = manualStage !== null ? manualStage : activeStage;
  const current = stages[shownIdx] || stages[0];

  return (
    <div className="ai-starters" aria-label={at('starters.label')}>
      <div className="ai-starters-head">
        <span className="ai-starters-title">
          <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
          {activeStage > 0 && manualStage === null ? at('starters.nextCue') : at('starters.label')}
        </span>
        <div className="ai-starters-tabs" role="tablist">
          {stages.map((st) => {
            const selected = st.index === shownIdx;
            const done = stageDone[st.index];
            return (
              <button
                key={st.index}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`ai-starter-tab${selected ? ' is-active' : ''}${done ? ' is-done' : ''}`}
                onClick={() => setManualStage(st.index === activeStage ? null : st.index)}
              >
                {done && <Check size={11} strokeWidth={3} aria-hidden="true" />}
                <span>{at(st.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="ai-starters-chips">
        {current.phrases.slice(0, 2).map((phrase, idx) => (
          <span
            key={phrase}
            className="ai-starter-chip ai-starter-chip--attn"
            style={{ '--chip-delay': `${idx * 1.4}s` }}
          >
            {phrase}
          </span>
        ))}
      </div>

      {current.prompt && (
        <p className="ai-starter-prompt">• {current.prompt}</p>
      )}
    </div>
  );
}
