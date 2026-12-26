import React from 'react';

export const DEFAULT_ICON_STROKE = 1.8;

export interface PlaybackGlyphProps {
  size?: number;
  strokeWidth?: number;
  className?: string;
}

/* ==================== Solid Primary Transport Glyphs ==================== */

/** Optically centered solid Play triangle with softly rounded corners. */
export const PlayIcon: React.FC<PlaybackGlyphProps> = React.memo(({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <path d="M7.2 5.7Q7.2 3.8 8.82 4.79L18.98 11.01Q20.6 12 18.98 12.99L8.82 19.21Q7.2 20.2 7.2 18.3Z" />
  </svg>
));
PlayIcon.displayName = 'PlayIcon';

/** Optically balanced solid Pause bars matched to PlayIcon height and weight. */
export const PauseIcon: React.FC<PlaybackGlyphProps> = React.memo(({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <rect x="6" y="4.5" width="4.2" height="15" rx="1.5" />
    <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.5" />
  </svg>
));
PauseIcon.displayName = 'PauseIcon';

/** GPU-composited Play/Pause morph stack preserving a single parent button & focus ring. */
export const PlayPauseGlyph: React.FC<{ isPlaying: boolean; size?: number }> = React.memo(
  ({ isPlaying, size = 20 }) => (
    <span className={`pb-play-morph ${isPlaying ? 'is-playing' : 'is-paused'}`} aria-hidden="true">
      <PlayIcon size={size} className="pb-play-morph-layer pb-play-morph-play" />
      <PauseIcon size={size} className="pb-play-morph-layer pb-play-morph-pause" />
    </span>
  ),
);
PlayPauseGlyph.displayName = 'PlayPauseGlyph';

/** Solid Previous Track glyph (exact mirror of NextIcon). */
export const PrevIcon: React.FC<PlaybackGlyphProps> = React.memo(({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <rect x="4.8" y="5.5" width="2.8" height="13" rx="1.2" />
    <path d="M19.2 6.8Q19.2 5.2 17.85 6.06L9.95 11.14Q8.6 12 9.95 12.86L17.85 17.94Q19.2 18.8 19.2 17.2Z" />
  </svg>
));
PrevIcon.displayName = 'PrevIcon';

/** Solid Next Track glyph. */
export const NextIcon: React.FC<PlaybackGlyphProps> = React.memo(({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <path d="M4.8 6.8Q4.8 5.2 6.15 6.06L14.05 11.14Q15.4 12 14.05 12.86L6.15 17.94Q4.8 18.8 4.8 17.2Z" />
    <rect x="16.4" y="5.5" width="2.8" height="13" rx="1.2" />
  </svg>
));
NextIcon.displayName = 'NextIcon';

/* ==================== Unified Stroke Auxiliary & Toggle Glyphs ==================== */

export const ShuffleIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M17.2 4.8L20.2 7.5L17.2 10.2" />
      <path d="M17.2 13.8L20.2 16.5L17.2 19.2" />
      <path d="M3.8 16.5H6.4C8.8 16.5 10.1 14.8 12 12C13.9 9.2 15.2 7.5 17.6 7.5H20" />
      <path d="M3.8 7.5H6.4C8.2 7.5 9.3 8.4 10.3 9.7" />
      <path d="M13.7 14.3C14.7 15.6 15.8 16.5 17.6 16.5H20" />
    </svg>
  ),
);
ShuffleIcon.displayName = 'ShuffleIcon';

export const RepeatIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M16.5 4.2L19.5 7.2L16.5 10.2" />
      <path d="M4.2 11.2V10.2A3 3 0 0 1 7.2 7.2H19.2" />
      <path d="M7.5 19.8L4.5 16.8L7.5 13.8" />
      <path d="M19.8 12.8V13.8A3 3 0 0 1 16.8 16.8H4.8" />
    </svg>
  ),
);
RepeatIcon.displayName = 'RepeatIcon';

export const RepeatOneIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M16.5 4.2L19.5 7.2L16.5 10.2" />
      <path d="M4.2 11.2V10.2A3 3 0 0 1 7.2 7.2H19.2" />
      <path d="M7.5 19.8L4.5 16.8L7.5 13.8" />
      <path d="M19.8 12.8V13.8A3 3 0 0 1 16.8 16.8H4.8" />
      <path d="M11.2 10.6L12.3 9.8V14.2" />
    </svg>
  ),
);
RepeatOneIcon.displayName = 'RepeatOneIcon';

export const LyricsIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6.8 4.5H17.2A2.8 2.8 0 0 1 20 7.3V14.2A2.8 2.8 0 0 1 17.2 17H10.2L6.5 19.6C6.05 19.92 5.4 19.6 5.4 19.04V16.9C4.55 16.52 4 15.68 4 14.7V7.3A2.8 2.8 0 0 1 6.8 4.5Z" />
      <path d="M8 9.2H16" />
      <path d="M8 12.6H13.2" />
    </svg>
  ),
);
LyricsIcon.displayName = 'LyricsIcon';

const SPEAKER_CONE_PATH =
  'M11 5.6L6.8 9.1H4.5A1.2 1.2 0 0 0 3.3 10.3V13.7A1.2 1.2 0 0 0 4.5 14.9H6.8L11 18.4V5.6Z';

export const VolumeMutedIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 15, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d={SPEAKER_CONE_PATH} />
      <path d="M15.2 9.4L20.4 14.6" />
      <path d="M20.4 9.4L15.2 14.6" />
    </svg>
  ),
);
VolumeMutedIcon.displayName = 'VolumeMutedIcon';

export const VolumeLowIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 15, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d={SPEAKER_CONE_PATH} />
      <path d="M14.8 9.2A4.2 4.2 0 0 1 14.8 14.8" />
    </svg>
  ),
);
VolumeLowIcon.displayName = 'VolumeLowIcon';

export const VolumeHighIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 15, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d={SPEAKER_CONE_PATH} />
      <path d="M14.8 9.2A4.2 4.2 0 0 1 14.8 14.8" />
      <path d="M17.8 6.4A8 8 0 0 1 17.8 17.6" />
    </svg>
  ),
);
VolumeHighIcon.displayName = 'VolumeHighIcon';

export const AudioOutputIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5.6 16.3A7.8 7.8 0 1 1 18.4 16.3" />
      <path d="M8.6 14.2A4.2 4.2 0 1 1 15.4 14.2" />
      <path d="M8.8 19.2L12 15.2L15.2 19.2Z" />
    </svg>
  ),
);
AudioOutputIcon.displayName = 'AudioOutputIcon';

export const QueueIcon: React.FC<PlaybackGlyphProps> = React.memo(
  ({ size = 18, strokeWidth = DEFAULT_ICON_STROKE, className }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4.2 5.7L7.5 7.7L4.2 9.7Z" fill="currentColor" stroke="none" />
      <path d="M10.5 7.7H20" />
      <path d="M4.2 13H20" />
      <path d="M4.2 18.2H16.5" />
    </svg>
  ),
);
QueueIcon.displayName = 'QueueIcon';

export const MoreIcon: React.FC<PlaybackGlyphProps> = React.memo(({ size = 18, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="none"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <circle cx="5.5" cy="12" r="1.65" />
    <circle cx="12" cy="12" r="1.65" />
    <circle cx="18.5" cy="12" r="1.65" />
  </svg>
));
MoreIcon.displayName = 'MoreIcon';
