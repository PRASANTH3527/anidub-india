import React, { useId } from 'react';

export interface AniDubLogoProps {
  variant?: 'horizontal' | 'stacked' | 'icon';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  showSubtitle?: boolean;
  showText?: boolean;
  animated?: boolean;
  hideTrailingLine?: boolean;
}

const MARK_SIZE_CLASS: Record<NonNullable<AniDubLogoProps['size']>, string> = {
  xs: 'h-6 w-6',
  sm: 'h-7 w-7',
  md: 'h-8 w-8 sm:h-9 sm:w-9',
  lg: 'h-10 w-10',
  xl: 'h-12 w-12',
};

const WORDMARK_SIZE_CLASS: Record<NonNullable<AniDubLogoProps['size']>, string> = {
  xs: 'text-[14px]',
  sm: 'text-[16px]',
  md: 'text-[18px] sm:text-[20px]',
  lg: 'text-[22px]',
  xl: 'text-[26px]',
};

/**
 * Transparent, theme-aware AniDub India brand logo.
 * Renders crisp dark wordmark ink on light themes and crisp white ink on dark themes,
 * paired with the purple-magenta orbital "A" emblem (no rectangular background box).
 */
export const AniDubLogo: React.FC<AniDubLogoProps> = ({
  variant = 'horizontal',
  size = 'md',
  className = '',
  showSubtitle = true,
  showText = true,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const swooshId = `anidub-swoosh-${uid}`;
  const playId = `anidub-play-${uid}`;
  const frontClipId = `anidub-front-${uid}`;
  const backClipId = `anidub-back-${uid}`;

  const renderMark = (extraClass = '') => (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`${MARK_SIZE_CLASS[size]} shrink-0 select-none ${extraClass}`}
    >
      <defs>
        <linearGradient id={swooshId} x1="12" y1="88" x2="108" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C3AED" />
          <stop offset="52%" stopColor="#A855F7" />
          <stop offset="100%" stopColor="#C026D3" />
        </linearGradient>
        <linearGradient id={playId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#C026D3" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <clipPath id={frontClipId}>
          <polygon points="0,95 120,42 120,120 0,120" />
        </clipPath>
        <clipPath id={backClipId}>
          <polygon points="0,0 120,0 120,43 0,96" />
        </clipPath>
      </defs>
      {/* Back half of purple-magenta orbital swoosh */}
      <g clipPath={`url(#${backClipId})`}>
        <ellipse
          cx="60"
          cy="66"
          rx="45"
          ry="15"
          transform="rotate(-24 60 66)"
          fill="none"
          stroke={`url(#${swooshId})`}
          strokeWidth="7.5"
        />
      </g>
      {/* Stylized "A" legs (inherits currentColor -> dark on light themes, white on dark themes) */}
      <path d="M 60 16 L 74 16 L 38 100 L 21 100 Z" fill="currentColor" />
      <path d="M 71 35 L 100 100 L 83 100 L 72 75 L 64 75 L 70 67 L 63 50 Z" fill="currentColor" />
      {/* Purple-magenta play triangle */}
      <path
        d="M 58 57 C 58 55.2 59.8 54.4 61.3 55.3 L 72.2 61.5 C 73.5 62.3 73.5 64.1 72.2 64.9 L 61.3 71.1 C 59.8 72 58 71.1 58 69.3 Z"
        fill={`url(#${playId})`}
      />
      {/* Front half of purple-magenta orbital swoosh */}
      <g clipPath={`url(#${frontClipId})`}>
        <ellipse
          cx="60"
          cy="66"
          rx="45"
          ry="15"
          transform="rotate(-24 60 66)"
          fill="none"
          stroke={`url(#${swooshId})`}
          strokeWidth="7.5"
        />
      </g>
    </svg>
  );

  const shouldShowText = showText && variant !== 'icon';

  return (
    <span
      className={`anidub-logo-wrap shrink-0 inline-flex items-center gap-2 text-[var(--text-primary)] ${className}`}
      data-testid="anidub-logo-wrap"
    >
      {renderMark()}
      {shouldShowText && (
        <span className="flex flex-col leading-none select-none">
          <span
            className={`font-['Outfit','Inter',sans-serif] font-black tracking-tight ${WORDMARK_SIZE_CLASS[size]}`}
          >
            <span className="text-[var(--text-primary)]">ANI</span>
            <span className="bg-gradient-to-r from-[#7C3AED] via-[#A855F7] to-[#C026D3] bg-clip-text text-transparent">
              DUB
            </span>
          </span>
          {showSubtitle && (
            <span className="text-[8.5px] sm:text-[9px] font-bold tracking-[0.28em] text-[var(--text-secondary)] uppercase mt-0.5">
              INDIA
            </span>
          )}
        </span>
      )}
    </span>
  );
};
