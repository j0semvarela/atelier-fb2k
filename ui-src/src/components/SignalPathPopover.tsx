import React from 'react';
import { Activity } from 'lucide-react';
import type { PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { isUnityVolume } from '@/components/VolumeControls';
import {
  classifyOutputBackend,
  isExclusiveBackend,
  type SignalVerdictKind,
} from '@/services/signalPath';

interface SignalPathPopoverProps {
  variant: 'now-playing' | 'bar';
  playback: PlaybackSnapshot;
  outputState: OutputDeviceState;
  pillLabel?: string;
  pillMeta?: string;
  isOpen: boolean;
  onToggle: () => void;
}

export const SignalPathPopover: React.FC<SignalPathPopoverProps> = React.memo(
  ({ variant, playback, outputState, pillLabel, pillMeta, isOpen, onToggle }) => {
    const hasTrack = Boolean(playback.track);
    const isExclusiveQuick = isExclusiveBackend(
      classifyOutputBackend(
        outputState.currentOutputModule,
        outputState.currentDeviceName || outputState.currentOutputName,
      ),
    );
    const isUnityQuick = isUnityVolume(playback);
    const quickTone: SignalVerdictKind = !hasTrack
      ? 'idle'
      : isExclusiveQuick && isUnityQuick
        ? 'bit-perfect'
        : isExclusiveQuick
          ? 'enhanced'
          : 'os-mixer';

    if (variant === 'now-playing') {
      return (
        <button
          type="button"
          className={`np-lossless-inline np-signal-trigger ${isOpen ? 'is-open' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggle}
          title="Inspect Signal Path & Audio Engine (ReplayGain / DSP)"
          aria-label="Inspect Signal Path and Audio Engine"
          aria-expanded={isOpen}
        >
          <LosslessWaveGlyph
            className={`np-lossless-glyph is-${quickTone}`}
            width={18}
            height={12}
          />
          <span className="np-lossless-tier">{pillLabel}</span>
          {pillMeta && (
            <>
              <span className="np-lossless-sep" aria-hidden="true">
                ·
              </span>
              <span className="np-lossless-spec">{pillMeta}</span>
            </>
          )}
        </button>
      );
    }

    return (
      <button
        type="button"
        className={`pb-output-btn ${isOpen ? 'is-open' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggle}
        disabled={!hasTrack}
        title={
          hasTrack
            ? 'Audio Console (Signal Path · Engine · Spectrum)'
            : 'Play a track to open Audio Console'
        }
        aria-label="Audio Console"
        aria-expanded={isOpen}
      >
        <Activity size={15} />
      </button>
    );
  },
);

SignalPathPopover.displayName = 'SignalPathPopover';
