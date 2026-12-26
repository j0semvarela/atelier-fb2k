import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { HostOutputEntry, PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { fetchHostRuntimeCapabilities, subscribeAudioConsoleEvents } from '@/services/audioEngine';
import { logDiag } from '@/services/diagLog';
import { isHostAvailable } from '@/services/fbActions';
import {
  buildSignalPathReport,
  deriveQuickSignalVerdict,
  fetchAudioConsoleSnapshot,
  findMatchingOutputEntry,
  type PostDspFormat,
  type SignalPathHostData,
  type SignalVerdictKind,
} from '@/services/signalPath';
import { useVolumeState } from '@/services/volumeStore';
import { isLosslessCodec, trackKey } from '@/utils/format';

interface SignalPathPopoverProps {
  variant: 'now-playing' | 'bar';
  playback: PlaybackSnapshot;
  outputState: OutputDeviceState;
  postDspFormat?: PostDspFormat | null;
  pillLabel?: string;
  pillMeta?: string;
  isOpen: boolean;
  onToggle: () => void;
  onPreload?: () => void;
}

type PillTone = SignalVerdictKind | 'neutral';

const NowPlayingSignalPathPopover: React.FC<SignalPathPopoverProps> = React.memo(
  ({ playback, outputState, postDspFormat, pillLabel, pillMeta, isOpen, onToggle, onPreload }) => {
    const volumeState = useVolumeState();
    const track = playback.track;
    const hasTrack = Boolean(track);
    const codec = (playback.tech?.codec || track?.codec || '').toUpperCase();
    const encoding = playback.tech?.encoding;
    const isLossless = Boolean(track && isLosslessCodec(codec, encoding));

    const [verifiedHostData, setVerifiedHostData] = useState<SignalPathHostData | null>(null);
    const [outputEntries, setOutputEntries] = useState<HostOutputEntry[]>([]);
    const outputEntriesRef = useRef<HostOutputEntry[]>([]);
    const mountedRef = useRef(true);
    const seqRef = useRef(0);
    const trackRef = useRef(track);
    trackRef.current = track;
    const outputStateRef = useRef(outputState);
    outputStateRef.current = outputState;

    const currentDevice = outputState.devices.find((d) => d.isCurrent);
    const trackSig = track ? trackKey(track) : '';
    const outputSig = `${outputState.currentOutputModule}|${currentDevice?.outputId ?? ''}|${currentDevice?.deviceId ?? ''}|${outputState.currentDeviceName}|${outputState.currentOutputName}|${outputState.bitDepth}|${outputState.bufferLength}|${outputState.useDither ? 1 : 0}|${outputState.useFades ? 1 : 0}`;
    const shouldVerify = hasTrack && isLossless;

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
        const entriesFailed = !caps.available || caps.failedDomains.includes('output-entries');
        const nextEntries = entriesFailed ? outputEntriesRef.current : caps.outputEntries;
        if (!entriesFailed) {
          outputEntriesRef.current = caps.outputEntries;
          setOutputEntries(caps.outputEntries);
        }
        const failed = snap.failedDomains;
        const isGenericDefault = /^default$/i.test(
          (
            snap.hostData.outputModuleName ||
            outputStateRef.current.currentOutputModule ||
            ''
          ).trim(),
        );
        const entryMissingOnFailure = entriesFailed && isGenericDefault && nextEntries.length === 0;
        const verified =
          !failed.includes('dsp') &&
          !failed.includes('replaygain') &&
          !failed.includes('output') &&
          !entryMissingOnFailure;
        setVerifiedHostData(
          verified
            ? {
                ...snap.hostData,
                outputEntries: nextEntries,
              }
            : null,
        );
      } catch (err) {
        logDiag('audio-console', 'Failed to verify signal path', err);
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

    const activeOutputEntry = useMemo(() => {
      const activeOutputId = currentDevice?.outputId ?? '';
      return findMatchingOutputEntry(
        activeOutputId,
        outputState.currentOutputModule,
        outputEntries,
      );
    }, [currentDevice?.outputId, outputState.currentOutputModule, outputEntries]);

    const pillTone = useMemo<PillTone>(() => {
      if (!hasTrack) return 'idle';
      if (verifiedHostData) {
        return buildSignalPathReport(
          playback,
          outputState,
          verifiedHostData,
          volumeState,
          postDspFormat,
        ).verdict;
      }
      const quick = deriveQuickSignalVerdict(playback, outputState, volumeState, activeOutputEntry);
      if (quick === 'unverified') return 'neutral';
      if (
        quick === 'os-mixer' &&
        !activeOutputEntry &&
        /^default$/i.test((outputState.currentOutputModule || '').trim())
      ) {
        return 'neutral';
      }
      return quick;
    }, [
      hasTrack,
      verifiedHostData,
      playback,
      outputState,
      volumeState,
      postDspFormat,
      activeOutputEntry,
    ]);

    return (
      <button
        type="button"
        className={`np-lossless-inline np-signal-trigger ${isOpen ? 'is-open' : ''}`}
        onMouseDown={(e) => {
          e.preventDefault();
          if (isOpen) e.stopPropagation();
        }}
        onClick={onToggle}
        onMouseEnter={onPreload}
        onFocus={onPreload}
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
  },
);

NowPlayingSignalPathPopover.displayName = 'NowPlayingSignalPathPopover';

export const SignalPathPopover: React.FC<SignalPathPopoverProps> = React.memo((props) => {
  if (props.variant === 'bar') {
    const hasTrack = Boolean(props.playback.track);
    const { isOpen, onToggle, onPreload } = props;
    return (
      <button
        type="button"
        className={`pb-output-btn ${isOpen ? 'is-open' : ''}`}
        onMouseDown={(e) => {
          e.preventDefault();
          if (isOpen) e.stopPropagation();
        }}
        onClick={onToggle}
        onMouseEnter={onPreload}
        onFocus={onPreload}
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
  }

  return <NowPlayingSignalPathPopover {...props} />;
});

SignalPathPopover.displayName = 'SignalPathPopover';
