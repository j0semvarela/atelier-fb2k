import React from 'react';
import { Volume1, Volume2, VolumeX } from 'lucide-react';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import type { PlaybackSnapshot } from '@/types/models';
import { ThinSlider } from '@/components/ThinSlider';
import { clamp } from '@/utils/math';

export function isUnityVolume(playback: Pick<PlaybackSnapshot, 'isMuted' | 'volume' | 'volumeDb'>): boolean {
  return !playback.isMuted && (playback.volume >= 100 || Math.abs(playback.volumeDb) < 0.05);
}

export function stepVolume(
  playback: Pick<PlaybackSnapshot, 'isMuted' | 'volume'>,
  setVolume: (percent: number) => Promise<void>,
  delta: number,
): number {
  const base = playback.isMuted ? 0 : Math.round(playback.volume);
  const next = clamp(base + delta, 0, 100);
  void setVolume(next);
  return next;
}

interface VolumeIconProps {
  isMuted: boolean;
  volume: number;
  size?: number;
  strokeWidth?: number;
}

export const VolumeIcon: React.FC<VolumeIconProps> = React.memo(
  ({ isMuted, volume, size = 15, strokeWidth }) => {
    if (isMuted || volume === 0) return <VolumeX size={size} strokeWidth={strokeWidth} />;
    if (volume < 50) return <Volume1 size={size} strokeWidth={strokeWidth} />;
    return <Volume2 size={size} strokeWidth={strokeWidth} />;
  },
);

VolumeIcon.displayName = 'VolumeIcon';

interface VolumePopoverContentProps {
  player: PlaybackHookResult;
  popoverClassName: string;
  muteBtnClassName: string;
  sliderClassName: string;
  pillAttenuatedClass?: string;
}

export const VolumePopoverContent: React.FC<VolumePopoverContentProps> = React.memo(
  ({
    player,
    popoverClassName,
    muteBtnClassName,
    sliderClassName,
    pillAttenuatedClass = '',
  }) => {
    const { playback } = player;
    const isBitPerfect = isUnityVolume(playback);

    return (
      <div className={popoverClassName} role="dialog" aria-label="Volume control">
        <button
          type="button"
          className={muteBtnClassName}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.toggleMute()}
          title={playback.isMuted ? 'Unmute' : 'Mute'}
          aria-label={playback.isMuted ? 'Unmute' : 'Mute'}
        >
          <VolumeIcon isMuted={playback.isMuted} volume={playback.volume} size={15} />
        </button>

        <ThinSlider
          min={0}
          max={100}
          step={1}
          value={playback.isMuted ? 0 : Math.round(playback.volume)}
          onChange={(val) => void player.setVolume(val)}
          ariaLabel="Volume"
          variant="default"
          className={sliderClassName}
        />

        <button
          type="button"
          className={`bitperfect-pill ${isBitPerfect ? 'is-perfect' : pillAttenuatedClass}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.setBitPerfectVolume()}
          title={
            isBitPerfect
              ? 'Volume is at 100% (0.00 dB) — Bit-Perfect Unity Gain'
              : playback.isMuted
                ? 'Muted — Click to restore 0.00 dB (Bit-Perfect)'
                : `Current volume: ${playback.volumeDb.toFixed(2)} dB — Click to lock at 0.00 dB (Bit-Perfect)`
          }
        >
          {isBitPerfect && <span className="bitperfect-dot" aria-hidden="true" />}
          <span>
            {isBitPerfect
              ? '0.00 dB'
              : playback.isMuted
                ? 'Muted'
                : `${playback.volumeDb.toFixed(1)} dB`}
          </span>
        </button>
      </div>
    );
  },
);

VolumePopoverContent.displayName = 'VolumePopoverContent';
