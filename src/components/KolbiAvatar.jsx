import React, { useId } from 'react';

/**
 * Kolbi — SpeakLab's clean, iconic geometric flask mascot.
 * Crisp Plum medallion + plump lab flask + rich dual-tone Plum liquid wave +
 * expressive eyes & smile + subtle rising bubbles. Zero stick limbs so it
 * stays unmistakable and sharp from 24px up to 96px in Light & Dark themes.
 */
export default function KolbiAvatar({
  size = 44,
  className = '',
  style = {},
  pulse = false,
  animated = true,
  mood = 'happy',
  label = 'Kolbi',
}) {
  const clipId = useId();
  const isLive = animated && size >= 28;
  const cls = [
    'kolbi-mascot',
    pulse ? 'ai-avatar--pulse' : '',
    isLive ? 'kolbi-mascot--alive' : '',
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
        flexShrink: 0,
        overflow: 'visible',
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ display: 'block', overflow: 'visible' }}
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="50" cy="61" r="24" />
          </clipPath>
        </defs>

        {/* Soft high-contrast Plum badge backing */}
        <circle
          cx="50"
          cy="52"
          r="45"
          fill="var(--ai-soft)"
          stroke="var(--ai-ring)"
          strokeWidth="2.5"
        />

        {/* Rising bubbles floating out of the flask neck */}
        <g className={isLive ? 'kolbi-bubbles' : undefined}>
          <circle cx="44" cy="18" r="3.6" fill="var(--ai)" className="kolbi-b1" />
          <circle cx="57" cy="15" r="2.7" fill="var(--accent)" className="kolbi-b2" />
          <circle cx="50.5" cy="20" r="2.1" fill="var(--ai-strong, var(--ai))" className="kolbi-b3" />
        </g>

        {/* Clean flask body group (gentle breathe animation when animated) */}
        <g className={isLive ? 'kolbi-body' : undefined}>
          {/* Crisp white flask bulb & neck interior */}
          <rect x="42.5" y="26" width="15" height="16" rx="2" fill="var(--bg-card, #FFFFFF)" />
          <circle cx="50" cy="61" r="24" fill="var(--bg-card, #FFFFFF)" />

          {/* Rich two-layer Plum liquid in the lower bulb */}
          <g clipPath={`url(#${clipId})`}>
            <path
              d="M22 65 Q36 60 50 65 T78 65 L78 90 L22 90 Z"
              fill="var(--ai)"
              opacity="0.82"
            />
            <path
              d="M22 71 Q36 67 50 71 T78 71 L78 90 L22 90 Z"
              fill="var(--accent)"
              opacity="0.65"
            />
          </g>

          {/* Subtle glass highlight on upper-left curve */}
          <path
            d="M32 54 A19 19 0 0 1 40 43"
            fill="none"
            stroke="var(--ai-soft)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />

          {/* Bold unified flask outline & rounded lip */}
          <path
            d="M42 26 V39.2 A24 24 0 1 0 58 39.2 V26"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="36"
            y1="26"
            x2="64"
            y2="26"
            stroke="var(--accent)"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Expressive centered face */}
          {mood === 'proud' ? (
            <>
              <path d="M38 54 Q42.5 49 47 54" fill="none" stroke="var(--accent)" strokeWidth="3.4" strokeLinecap="round" />
              <path d="M53 54 Q57.5 49 62 54" fill="none" stroke="var(--accent)" strokeWidth="3.4" strokeLinecap="round" />
              <path d="M43 62 Q50 70 57 62" fill="none" stroke="var(--text-on-accent, #FFFFFF)" strokeWidth="3.2" strokeLinecap="round" />
            </>
          ) : mood === 'listening' ? (
            <>
              <circle cx="42" cy="53" r="3.6" fill="var(--accent)" />
              <circle cx="58" cy="53" r="3.6" fill="var(--accent)" />
              <circle cx="43.2" cy="51.8" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <circle cx="59.2" cy="51.8" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <circle cx="50" cy="64" r="3.2" fill="var(--text-on-accent, #FFFFFF)" />
            </>
          ) : (
            <>
              <circle cx="42" cy="53" r="3.6" fill="var(--accent)" />
              <circle cx="58" cy="53" r="3.6" fill="var(--accent)" />
              <circle cx="43.2" cy="51.8" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <circle cx="59.2" cy="51.8" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <path d="M44 62 Q50 67.5 56 62" fill="none" stroke="var(--bg-card, #FFFFFF)" strokeWidth="3.1" strokeLinecap="round" />
            </>
          )}
        </g>
      </svg>
    </span>
  );
}

/**
 * Clean 22px BottomNav Kolbi mascot icon — iconic round flask with flat lip,
 * liquid wave, and two friendly eyes. Crisp at 22px and distinct from Lab.
 */
export function KolbiNavIcon({ size = 22, color = 'currentColor', strokeWidth = 2.1 }) {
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
      <path d="M8.5 3.5h7" />
      <path d="M10 3.5v4.1a6.4 6.4 0 1 0 4 0V3.5" />
      <path d="M6.4 15.6c2-.9 3.7-.9 5.6 0s3.6.9 5.6 0" strokeWidth={Math.max(1.5, strokeWidth - 0.5)} />
      <circle cx="9.8" cy="12.5" r="1" fill={color} stroke="none" />
      <circle cx="14.2" cy="12.5" r="1" fill={color} stroke="none" />
    </svg>
  );
}
