import React, { useId } from 'react';

/**
 * Kolbi — SpeakLab's canonical living Kolba mascot (matching @speaklab.az):
 * crisp white flask body, straight neck + flat lip, Plum liquid fill,
 * speech-bubble tail, playful arms & legs, rising bubbles, periodic gentle
 * breathe/grow & friendly wave. Strictly single Plum family, adapts cleanly
 * to Light & Dark themes, respects prefers-reduced-motion.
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
        viewBox="0 0 120 128"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        style={{ display: 'block', overflow: 'visible' }}
      >
        <defs>
          <clipPath id={clipId}>
            <circle cx="60" cy="66" r="26.5" />
          </clipPath>
        </defs>

        {/* Rising bubbles floating out of the flask neck */}
        <g className={isLive ? 'kolbi-bubbles' : undefined}>
          <circle cx="53" cy="24" r="4.2" fill="var(--ai)" className="kolbi-b1" />
          <circle cx="67" cy="22" r="3" fill="var(--accent)" className="kolbi-b2" />
          <circle cx="60" cy="25" r="2.5" fill="var(--ai-strong, var(--ai))" className="kolbi-b3" />
        </g>

        {/* Living body group: occasional gentle breathe/grow */}
        <g className={isLive ? 'kolbi-body' : undefined}>
          {/* Legs & feet */}
          <path
            d="M51 91 L51 112 L44 112"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="5.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M69 91 L69 112 L76 112"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="5.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Left resting arm */}
          <path
            d="M35 69 Q22 77 19 88"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="5.4"
            strokeLinecap="round"
          />

          {/* Right arm — periodically raises and waves */}
          <g className={isLive ? 'kolbi-arm-wave' : undefined}>
            <path
              d="M85 67 Q99 58 104 45"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="5.4"
              strokeLinecap="round"
            />
          </g>

          {/* Speech-bubble tail */}
          <path d="M43 85 L31 99 L52 91 Z" fill="var(--accent)" />

          {/* Clean bright flask interior */}
          <circle cx="60" cy="66" r="26.5" fill="var(--bg-card, #FFFFFF)" />

          {/* Rich Plum liquid filling the lower half */}
          <g clipPath={`url(#${clipId})`}>
            <path
              d="M28 71 Q44 65 60 71 T92 71 L92 98 L28 98 Z"
              fill="var(--ai)"
              opacity="0.72"
            />
            <path
              d="M28 76 Q44 71 60 76 T92 76 L92 98 L28 98 Z"
              fill="var(--accent)"
              opacity="0.45"
            />
          </g>

          {/* Flask neck mask & crisp outline */}
          <rect x="52" y="27" width="16" height="14" fill="var(--bg-card, #FFFFFF)" />
          <circle
            cx="60"
            cy="66"
            r="26.5"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="5.5"
          />
          <path
            d="M51 27 L51 42 M69 27 L69 42"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <line
            x1="43"
            y1="27"
            x2="77"
            y2="27"
            stroke="var(--accent)"
            strokeWidth="5.5"
            strokeLinecap="round"
          />

          {/* Expressive friendly Kolbi face */}
          {mood === 'proud' ? (
            <>
              <path d="M46 59 Q51 54 56 59" fill="none" stroke="var(--accent)" strokeWidth="3.6" strokeLinecap="round" />
              <path d="M64 59 Q69 54 74 59" fill="none" stroke="var(--accent)" strokeWidth="3.6" strokeLinecap="round" />
              <path d="M51 67 Q60 76 69 67" fill="none" stroke="var(--accent)" strokeWidth="3.6" strokeLinecap="round" />
            </>
          ) : mood === 'listening' ? (
            <>
              <circle cx="51" cy="59" r="3.6" fill="var(--accent)" />
              <circle cx="69" cy="59" r="3.6" fill="var(--accent)" />
              <circle cx="60" cy="70" r="3.5" fill="var(--accent)" />
            </>
          ) : (
            <>
              <circle cx="51" cy="59" r="3.6" fill="var(--accent)" />
              <circle cx="69" cy="59" r="3.6" fill="var(--accent)" />
              <circle cx="52.3" cy="57.7" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <circle cx="70.3" cy="57.7" r="1.2" fill="var(--bg-card, #FFFFFF)" />
              <path d="M53 68 Q60 74.5 67 68" fill="none" stroke="var(--accent)" strokeWidth="3.3" strokeLinecap="round" />
            </>
          )}
        </g>
      </svg>
    </span>
  );
}

/**
 * Clean 22px BottomNav Kolbi mascot icon — iconic round flask with flat lip,
 * liquid wave, speech tail, and mini smile. Crisp at 22px and distinct from Lab.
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
      <path d="M8.5 3.5h7" />
      <path d="M10 3.5v3.6" />
      <path d="M14 3.5v3.6" />
      <circle cx="12" cy="13.8" r="6.5" />
      <path d="M7.8 18.6l-2 2.4 3.6-1.2" fill={color} stroke="none" />
      <path d="M6.2 15.2c2-.9 3.8-.9 5.8 0s3.8.9 5.8 0" strokeWidth={Math.max(1.4, strokeWidth - 0.5)} />
      <circle cx="9.8" cy="12.6" r="0.9" fill={color} stroke="none" />
      <circle cx="14.2" cy="12.6" r="0.9" fill={color} stroke="none" />
    </svg>
  );
}
