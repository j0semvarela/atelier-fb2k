import React from 'react';

interface LosslessWaveGlyphProps {
  className?: string;
  width?: number;
  height?: number;
}

export const LosslessWaveGlyph: React.FC<LosslessWaveGlyphProps> = React.memo(
  ({ className = 'album-lossless-wave', width = 17, height = 11 }) => (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox="0 0 18 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M1.2 6C2.6 2.3 4.4 2.3 5.8 6C7.2 9.7 9 9.7 10.4 6C11.8 2.3 13.6 2.3 15 6"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <path
        d="M3 6C4.4 9.7 6.2 9.7 7.6 6C9 2.3 10.8 2.3 12.2 6C13.6 9.7 15.4 9.7 16.8 6"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        opacity="0.6"
      />
    </svg>
  ),
);

LosslessWaveGlyph.displayName = 'LosslessWaveGlyph';
