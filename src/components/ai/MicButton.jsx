import React from 'react';
import { Mic, Send, Loader2, Volume2 } from 'lucide-react';
import { ainurText } from '../../data/ainurCopy';
import './ai.css';

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function MicButton({
  status, active, intro = false, level = 0, elapsedMs = 0, onTap, disabled, lang = 'en',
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

  return (
    <div className="ai-mic-wrap">
      <button
        type="button"
        className={`ai-mic ai-mic--${mode}`}
        style={listening ? { boxShadow: `0 0 0 ${6 + glow * 26}px var(--ai-soft)` } : undefined}
        onClick={onTap}
        disabled={disabled}
        aria-label={label}
      >
        <Icon size={30} strokeWidth={2} className={busy ? 'ai-spin' : undefined} />
      </button>
      <span className="ai-mic-label">
        {listening && elapsedMs > 0 ? at('mic.listeningTimer', { time: fmt(elapsedMs) }) : label}
      </span>
      {active && !intro && (
        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text-muted)' }}>
          {at('mic.autoHint')}
        </span>
      )}
    </div>
  );
}
