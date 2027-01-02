import React from 'react';
import './PilotMamaLogo.css';

interface PilotMamaLogoProps {
  variant?: 'full' | 'icon';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Logo 19 (navy/gold paper plane) on a transparent background so it merges
 * with the page — no white box/plate. Every ~5s a gold star travels along
 * the top of the logo left-to-right, sparkles at the top point and fades.
 * Pure CSS overlay: pointer-events none, no layout shift, and it stops
 * under prefers-reduced-motion.
 */
const SparkleStar: React.FC = () => (
  <span className="pm-logo-sparkle" aria-hidden="true">
    <svg viewBox="0 0 24 24" focusable="false">
      <path d="M12 0 L14.5 9.5 L24 12 L14.5 14.5 L12 24 L9.5 14.5 L0 12 L9.5 9.5 Z" />
    </svg>
    <span className="pm-logo-sparkle-burst" />
  </span>
);

export const PilotMamaLogo: React.FC<PilotMamaLogoProps> = ({
  variant = 'full',
  size = 'md',
  className = ''
}) => {
  if (variant === 'icon') {
    return (
      <span className={`pm-logo-sparkle-wrap pilot-mama-icon-wrap size-${size} ${className}`}>
        <img
          src="/brand/pilot-mama-icon-transparent.webp"
          alt="Pilot Mama"
          className={`pilot-mama-icon size-${size}`}
          width={245}
          height={246}
          loading="eager"
        />
        <SparkleStar />
      </span>
    );
  }

  return (
    <span className={`pm-logo-sparkle-wrap pilot-mama-logo-wrap size-${size} ${className}`}>
      <img
        src="/brand/pilot-mama-logo-transparent.webp"
        alt="Pilot Mama"
        className="pilot-mama-logo-img logo-light-mode"
        width={983}
        height={302}
        loading="eager"
      />
      <SparkleStar />
    </span>
  );
};
