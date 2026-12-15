import React from 'react';
import { Mic, Send, Loader2, Volume2 } from 'lucide-react';
import { ainurText } from '../../data/ainurCopy';
import './ai.css';

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function MicButton({
  status,
  active,
  intro = false,
  level = 0,
  elapsedMs = 0,
  onTap,
  disabled,
  lang = 'en',
  showFirstCue = false,
  compact = false,
}) {
  const listening = !intro && status === 'listening';
  const busy = !intro && (status === 'sending' || status === 'held');
  const speaking = intro || status === 'speaking';
  const at = (key, vars) => ainurText(lang, key, vars);

  const label = intro ? at('mic.asking')
    : !active ? at('mic.start')
      : listening ? at('mic.listening')
        : busy ? at('mic.busy')
          : speaking ? at('mic.interrupt')
            : at('mic.start');

  const Icon = intro ? Volume2
    : !active ? Mic
      : listening ? Send
        : busy ? Loader2
          : speaking ? Volume2 : Mic;

  const mode = speaking ? 'speaking' : !active ? 'idle' : listening ? 'rec' : busy ? 'busy' : 'idle';
  const glow = Math.min(level, 0.6);
  const cueVisible = showFirstCue && !active && !intro && !disabled;

  return (
    <div className={`ai-mic-wrap${compact ? ' ai-mic-wrap--compact' : ''}`}>
      <div className="ai-mic-anchor">
        {cueVisible && (
          <div className="ai-mic-cue" role="status">
            <span>{at('mic.firstCue')}</span>
            <i aria-hidden="true" />
          </div>
        )}
        <button
          type="button"
          className={`ai-mic ai-mic--${mode}${cueVisible ? ' ai-mic--first-cue' : ''}${compact ? ' ai-mic--compact' : ''}`}
          style={listening ? { boxShadow: `0 0 0 ${5 + glow * 20}px var(--ai-soft)` } : undefined}
          onClick={onTap}
          disabled={disabled}
          aria-label={label}
        >
          <Icon size={compact ? 25 : 30} strokeWidth={2} className={busy ? 'ai-spin' : undefined} />
        </button>
      </div>
      <div className="ai-mic-text">
        <span className="ai-mic-label">
          {listening && elapsedMs > 0 ? at('mic.listeningTimer', { time: fmt(elapsedMs) }) : label}
        </span>
        {active && !intro && (
          <span className="ai-mic-sub">{at('mic.autoHint')}</span>
        )}
      </div>
    </div>
  );
}
