import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { fetchHostRuntimeCapabilities, subscribeAudioConsoleEvents } from '@/services/audioEngine';
import { isHostAvailable } from '@/services/fbActions';
import {
  buildSignalPathReport,
  deriveQuickSignalVerdict,
  fetchAudioConsoleSnapshot,
  type SignalPathHostData,
  type SignalVerdictKind,
} from '@/services/signalPath';
import { useVolumeState } from '@/services/volumeStore';
import { isLosslessCodec, trackKey } from '@/utils/format';

interface SignalPathPopoverProps {
  variant: 'now-playing' | 'bar';
  playback: PlaybackSnapshot;
  outputState: OutputDeviceState;
  pillLabel?: string;
  pillMeta?: string;
  isOpen: boolean;
  onToggle: () => void;
}

type PillTone = SignalVerdictKind | 'neutral';

export const SignalPathPopover: React.FC<SignalPathPopoverProps> = React.memo(
  ({ variant, playback, outputState, pillLabel, pillMeta, isOpen, onToggle }) => {
    const volumeState = useVolumeState();
    const track = playback.track;
    const hasTrack = Boolean(track);
    const codec = (playback.tech?.codec || track?.codec || '').toUpperCase();
    const encoding = playback.tech?.encoding;
    const isLossless = Boolean(track && isLosslessCodec(codec, encoding));

    const [verifiedHostData, setVerifiedHostData] = useState<SignalPathHostData | null>(null);
    const mountedRef = useRef(true);
    const seqRef = useRef(0);
    const trackRef = useRef(track);
    trackRef.current = track;
    const outputStateRef = useRef(outputState);
    outputStateRef.current = outputState;

    const trackSig = track ? trackKey(track) : '';
    const outputSig = `${outputState.currentOutputModule}|${outputState.currentDeviceName}|${outputState.currentOutputName}|${outputState.bitDepth}|${outputState.bufferLength}|${outputState.useDither ? 1 : 0}|${outputState.useFades ? 1 : 0}`;
    const shouldVerify = variant === 'now-playing' && hasTrack && isLossless;

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    const refreshVerification = useCallback(async () => {
      const seq = ++seqRef.current;
      if (!shouldVerify || !trackRef.current || !isHostAvailable()) {
        if (mountedRef.current) setVerifiedHostData(null);
        return;
      }
      if (mountedRef.current) {
        setVerifiedHostData(null);
      }
      try {
        const [snap, caps] = await Promise.all([
          fetchAudioConsoleSnapshot(trackRef.current, outputStateRef.current, false),
          fetchHostRuntimeCapabilities(false),
        ]);
        if (!mountedRef.current || seq !== seqRef.current) return;
        const failed = snap.failedDomains;
        const verified =
          !failed.includes('dsp') && !failed.includes('replaygain') && !failed.includes('output');
        setVerifiedHostData(
          verified
            ? {
                ...snap.hostData,
                outputEntries: caps.available ? caps.outputEntries : [],
              }
            : null,
        );
      } catch {
        if (mountedRef.current && seq === seqRef.current) {
          setVerifiedHostData(null);
        }
      }
    }, [shouldVerify]);

    useEffect(() => {
      if (!shouldVerify) {
        seqRef.current++;
        setVerifiedHostData(null);
        return;
      }
      void refreshVerification();
    }, [shouldVerify, trackSig, outputSig, refreshVerification]);

    useEffect(() => {
      if (!shouldVerify) return;
      return subscribeAudioConsoleEvents(() => {
        void refreshVerification();
      });
    }, [shouldVerify, refreshVerification]);

    const pillTone = useMemo<PillTone>(() => {
      if (!hasTrack) return 'idle';
      if (verifiedHostData) {
        return buildSignalPathReport(playback, outputState, verifiedHostData, volumeState).verdict;
      }
      const quick = deriveQuickSignalVerdict(playback, outputState, volumeState);
      return quick === 'bit-perfect' ? 'neutral' : quick;
    }, [hasTrack, verifiedHostData, playback, outputState, volumeState]);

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
          {isLossless && (
            <LosslessWaveGlyph
              className={`np-lossless-glyph is-${pillTone}`}
              width={18}
              height={12}
            />
          )}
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
