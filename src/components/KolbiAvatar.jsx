import React, { useId } from 'react';

/**
 * Kolbi — SpeakLab's canonical Plum flask mascot ("The Kolba Bubble").
 * Strictly single-family Plum tokens (adapts seamlessly to Light & Dark themes),
 * flat minimalist geometry matching Logo.jsx, zero non-Plum colors.
 */
export default function KolbiAvatar({
  size = 36,
  className = '',
  style = {},
  pulse = false,
  animated = false,
  mood = 'happy',
  label = 'Kolbi',
}) {
  const clipId = useId();
  const cls = [
    'ai-avatar',
    'kolbi-avatar',
    pulse ? 'ai-avatar--pulse' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <span
      className={cls}
      role="img"
      aria-label={label}
      style={{
        width: size,
        height: size,
        display: 'inline-grid',
        placeItems: 'center',
        overflow: 'hidden',
        padding: 0,
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ display: 'block' }}
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="60" cy="72" r="28" />
          </clipPath>
        </defs>

        {/* Liquid fill inside the round flask */}
        <g clipPath={`url(#${clipId})`}>
          <path
            d="M28 76 Q45 70 60 76 T92 76 L92 104 L28 104 Z"
            fill="var(--ai)"
            opacity="0.24"
          />
        </g>

        {/* Speech-bubble tail */}
        <path d="M43 92 L32 104 L53 97 Z" fill="var(--accent)" />

        {/* Flask round body */}
        <circle
          cx="60"
          cy="72"
          r="28"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="6"
        />

        {/* Flask neck & lip */}
        <path
          d="M51 29 L51 46 M69 29 L69 46"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <line
          x1="45"
          y1="29"
          x2="75"
          y2="29"
          stroke="var(--accent)"
          strokeWidth="6"
          strokeLinecap="round"
        />

        {/* Rising bubbles */}
        <circle
          cx="55"
          cy="19"
          r="4.6"
          fill="var(--ai)"
          style={animated ? { animation: 'logo-bubble 3.6s ease-out infinite' } : undefined}
        />
        <circle
          cx="66"
          cy="15"
          r="3.1"
          fill="var(--ai-strong, var(--accent))"
          style={animated ? { animation: 'logo-bubble-drift 3.6s ease-out 1.4s infinite' } : undefined}
        />

        {/* Expressive minimalist face */}
        {mood === 'proud' ? (
          <>
            <path d="M46 69 Q50 64 54 69" fill="none" stroke="var(--accent)" strokeWidth="3.8" strokeLinecap="round" />
            <path d="M66 69 Q70 64 74 69" fill="none" stroke="var(--accent)" strokeWidth="3.8" strokeLinecap="round" />
            <path d="M50 78 Q60 87 70 78" fill="none" stroke="var(--accent)" strokeWidth="3.8" strokeLinecap="round" />
          </>
        ) : mood === 'listening' ? (
          <>
            <circle cx="50" cy="69" r="3.6" fill="var(--accent)" />
            <circle cx="70" cy="69" r="3.6" fill="var(--accent)" />
            <circle cx="60" cy="80" r="3.4" fill="var(--ai)" />
          </>
        ) : (
          <>
            <circle cx="50" cy="69" r="3.6" fill="var(--accent)" />
            <circle cx="70" cy="69" r="3.6" fill="var(--accent)" />
            <path d="M52 79 Q60 85 68 79" fill="none" stroke="var(--accent)" strokeWidth="3.4" strokeLinecap="round" />
          </>
        )}
      </svg>
    </span>
  );
}

/**
 * Compact 22px line-icon twin for BottomNav — matches lucide-react stroke weight
 * and visually distinguishes Kolbi from Lab's Erlenmeyer FlaskConical icon.
 */
export function KolbiNavIcon({ size = 22, color = 'currentColor', strokeWidth = 2 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.5 3h5" />
      <path d="M10.5 3v4.2" />
      <path d="M13.5 3v4.2" />
      <circle cx="12" cy="14" r="6.8" />
      <circle cx="9.8" cy="13.4" r="0.8" fill={color} stroke="none" />
      <circle cx="14.2" cy="13.4" r="0.8" fill={color} stroke="none" />
      <path d="M10 16.2c.6.7 1.3 1 2 1s1.4-.3 2-1" />
    </svg>
  );
}
