import React from 'react';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { VolumeHighIcon, VolumeLowIcon, VolumeMutedIcon } from '@/components/PlaybackIcons';
import { ThinSlider } from '@/components/ThinSlider';
import { isUnityVolume, stepVolume, useVolumeState } from '@/services/volumeStore';

export { isUnityVolume, stepVolume };

interface VolumeIconProps {
  isMuted: boolean;
  volume: number;
  size?: number;
  strokeWidth?: number;
}

export const VolumeIcon: React.FC<VolumeIconProps> = React.memo(
  ({ isMuted, volume, size = 15, strokeWidth }) => {
    if (isMuted || volume === 0) return <VolumeMutedIcon size={size} strokeWidth={strokeWidth} />;
    if (volume < 50) return <VolumeLowIcon size={size} strokeWidth={strokeWidth} />;
    return <VolumeHighIcon size={size} strokeWidth={strokeWidth} />;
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
  ({ player, popoverClassName, muteBtnClassName, sliderClassName, pillAttenuatedClass = '' }) => {
    const volumeState = useVolumeState();
    const isBitPerfect = isUnityVolume(volumeState);
    const isMutedOrZero = volumeState.isMuted || volumeState.volume === 0;

    return (
      <div className={popoverClassName} role="dialog" aria-label="Volume control">
        <button
          type="button"
          className={`${muteBtnClassName} vol-mute-btn pb-ctl pb-ctl--aux ${isMutedOrZero ? 'is-muted' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.toggleMute()}
          title={volumeState.isMuted ? 'Unmute' : 'Mute'}
          aria-label={volumeState.isMuted ? 'Unmute' : 'Mute'}
        >
          <VolumeIcon isMuted={volumeState.isMuted} volume={volumeState.volume} size={14} />
        </button>

        <ThinSlider
          min={0}
          max={100}
          step={1}
          value={volumeState.isMuted ? 0 : Math.round(volumeState.volume)}
          onChange={(val) => void player.setVolume(val)}
          ariaLabel="Volume"
          variant="default"
          className={`vol-precision-slider ${sliderClassName}`}
        />

        <button
          type="button"
          className={`bitperfect-pill ${isBitPerfect ? 'is-perfect' : pillAttenuatedClass}${volumeState.isMuted ? ' is-muted' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void player.setBitPerfectVolume()}
          title={
            isBitPerfect
              ? 'Volume is at 100% (0.00 dB) — Bit-Perfect Unity Gain'
              : volumeState.isMuted
                ? 'Muted — Click to restore 0.00 dB (Bit-Perfect)'
                : `Current volume: ${volumeState.volumeDb.toFixed(2)} dB — Click to lock at 0.00 dB (Bit-Perfect)`
          }
        >
          <span>
            {isBitPerfect
              ? '0.00 dB'
              : volumeState.isMuted
                ? 'Muted'
                : `${volumeState.volumeDb.toFixed(1)} dB`}
          </span>
        </button>
      </div>
    );
  },
);

VolumePopoverContent.displayName = 'VolumePopoverContent';
