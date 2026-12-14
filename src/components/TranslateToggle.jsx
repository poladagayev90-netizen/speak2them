import React from 'react';
import { Languages } from 'lucide-react';

/**
 * Wave 4 (#2, #3): Unified strictly-local native translation toggle pill.
 * Uses lucide-react Languages icon and Plum Design System tokens only.
 *   - surface="card": for light/dark card surfaces (AI purple pill)
 *   - surface="stage": for the drifting Plum StageCard (high-contrast stage tokens)
 */
export default function TranslateToggle({
  open = false,
  loading = false,
  label = 'Azərbaycan',
  onToggle,
  surface = 'card',
  className = '',
  style = null,
}) {
  const isStage = surface === 'stage';
  const baseStyle = isStage
    ? {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      background: open ? 'var(--stage-ink)' : 'var(--stage-chip)',
      color: open ? 'var(--accent)' : 'var(--stage-ink)',
      border: `1px solid ${open ? 'transparent' : 'var(--stage-chip-border)'}`,
      borderRadius: 20,
      padding: '4px 10px',
      fontSize: 11,
      fontWeight: 700,
      cursor: 'pointer',
      fontFamily: 'inherit',
      lineHeight: 1.2,
      transition: 'background 0.15s, color 0.15s, border-color 0.15s',
    }
    : {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      background: open ? 'var(--ai-fill)' : 'transparent',
      color: open ? 'var(--text-on-ai)' : 'var(--ai)',
      border: `1px solid ${open ? 'transparent' : 'var(--border)'}`,
      borderRadius: 20,
      padding: '3px 10px',
      fontSize: 11,
      fontWeight: 700,
      cursor: 'pointer',
      fontFamily: 'inherit',
      lineHeight: 1.2,
      transition: 'background 0.15s, color 0.15s, border-color 0.15s',
    };

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={open}
      aria-label={open ? `Hide ${label} translation` : `Translate to ${label}`}
      className={className || undefined}
      style={style ? { ...baseStyle, ...style } : baseStyle}
    >
      <Languages size={13} strokeWidth={2} aria-hidden="true" />
      <span>{loading ? '…' : label}</span>
    </button>
  );
}
