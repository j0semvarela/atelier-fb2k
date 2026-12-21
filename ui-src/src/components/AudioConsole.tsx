import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  ChevronRight,
  PanelRightClose,
  RefreshCw,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import type { PlaybackOrder, PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState, ToggleStopAfterResult } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { isUnityVolume, useVolumeState } from '@/services/volumeStore';
import { SignalPathTab } from '@/components/signal-path/SignalPathTab';
import {
  AudioEngineTab,
  ORDER_OPTIONS,
  RG_SOURCE_OPTIONS,
  type SavedBypassState,
} from '@/components/signal-path/AudioEngineTab';
import { normalizeBufferMs, trackKey } from '@/utils/format';
import {
  EMPTY_SIGNAL_HOST_DATA,
  buildSignalPathReport,
  deriveQuickSignalVerdict,
  fetchAudioConsoleSnapshot,
  findMatchingOutputEntry,
  type PostDspFormat,
  type QuickSignalVerdict,
  type SignalPathHostData,
  type SignalVerdictKind,
} from '@/services/signalPath';
import {
  addDspToChain,
  applyDspPreset,
  clearDspChain,
  clearReplayGain,
  fetchHostRuntimeCapabilities,
  INITIAL_AUDIO_ENGINE,
  moveDspInChain,
  removeDspFromChain,
  scanReplayGain,
  setReplayGainPreamp,
  setReplayGainProcessing,
  setReplayGainSource,
  subscribeAudioConsoleEvents,
  type AudioEngineSnapshot,
  type HostRuntimeCapabilities,
  type RgProcessingMode,
  type RgSourceMode,
} from '@/services/audioEngine';
import { openPreferences } from '@/services/fbActions';
import { logDiag } from '@/services/diagLog';

const SpectrumAnalyzer = lazy(() =>
  import('@/components/SpectrumAnalyzer').then((m) => ({ default: m.SpectrumAnalyzer })),
);

export type AudioConsoleTab = 'signal' | 'engine' | 'spectrum';

interface AudioConsoleProps {
  isOpen: boolean;
  variant: 'docked' | 'now-playing';
  activeTab: AudioConsoleTab;
  onTabChange: (tab: AudioConsoleTab) => void;
  playback: PlaybackSnapshot;
  outputState: OutputDeviceState;
  albumTrackPaths?: string[];
  onClose: () => void;
  onLockBitPerfectVolume: () => Promise<boolean>;
  onSetPlaybackOrder?: (order: PlaybackOrder) => Promise<boolean>;
  onToggleStopAfterCurrent?: () => Promise<ToggleStopAfterResult>;
  onSetOutputBufferMs?: (ms: number) => Promise<boolean>;
  onOpenStudioAnalyzer?: () => void;
  onOpenMetadata?: () => void;
  onOpenOutputDevice?: () => void;
  onToast?: (msg: string) => void;
}

export const AudioConsole: React.FC<AudioConsoleProps> = React.memo(
  ({
    isOpen,
    variant,
    activeTab,
    onTabChange,
    playback,
    outputState,
    albumTrackPaths,
    onClose,
    onLockBitPerfectVolume,
    onSetPlaybackOrder,
    onToggleStopAfterCurrent,
    onSetOutputBufferMs,
    onOpenStudioAnalyzer,
    onOpenMetadata,
    onOpenOutputDevice,
    onToast,
  }) => {
    const [hostData, setHostData] = useState<SignalPathHostData>(EMPTY_SIGNAL_HOST_DATA);
    const [hasFetchedHost, setHasFetchedHost] = useState(false);
    const [refreshError, setRefreshError] = useState<string | null>(null);
    const [syncedTrackSig, setSyncedTrackSig] = useState<string>('');
    const [engine, setEngine] = useState<AudioEngineSnapshot>(INITIAL_AUDIO_ENGINE);
    const [hostCapabilities, setHostCapabilities] = useState<HostRuntimeCapabilities | null>(null);
    const [postDspFormat, setPostDspFormat] = useState<PostDspFormat | null>(null);
    const [showComponents, setShowComponents] = useState(false);
    const [loading, setLoading] = useState(false);
    const [mutating, setMutating] = useState(false);
    const [showAddDsp, setShowAddDsp] = useState(false);
    const [availableDspsLoaded, setAvailableDspsLoaded] = useState(false);
    const [bypassSnapshot, setBypassSnapshot] = useState<SavedBypassState | null>(null);
    const [pendingDspClearAction, setPendingDspClearAction] = useState<'bypass' | 'pure' | null>(
      null,
    );
    const volumeState = useVolumeState();

    const drawerRef = useRef<HTMLElement>(null);
    const mountedRef = useRef(true);
    const mutatingRef = useRef(false);
    const reqSeqRef = useRef(0);
    const lastSyncedKeyRef = useRef<string | null>(null);
    const capabilitiesLoadedRef = useRef(false);
    const capabilitiesLoadingRef = useRef(false);
    const pendingForceRefreshRef = useRef(false);
    const showAddDspRef = useRef(showAddDsp);
    showAddDspRef.current = showAddDsp;
    const trackRef = useRef(playback.track);
    trackRef.current = playback.track;
    const outputStateRef = useRef(outputState);
    outputStateRef.current = outputState;

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    // Stable IPC refresh keys: volume / mute / playback order NEVER trigger C++ IPC storms
    const currentDevice = outputState.devices.find((d) => d.isCurrent);
    const trackSig = playback.track ? trackKey(playback.track) : '';
    const trackSigRef = useRef(trackSig);
    trackSigRef.current = trackSig;
    const prevTrackSigRef = useRef(trackSig);
    const outputSig = `${outputState.currentOutputModule}|${currentDevice?.outputId ?? ''}|${currentDevice?.deviceId ?? ''}|${outputState.currentDeviceName}|${outputState.currentOutputName}|${outputState.bitDepth}|${outputState.bufferLength}|${outputState.useDither ? 1 : 0}|${outputState.useFades ? 1 : 0}`;
    const refreshKey = `${trackSig}::${outputSig}`;
    const refreshKeyRef = useRef(refreshKey);
    refreshKeyRef.current = refreshKey;

    // Immediately purge track-scoped telemetry when the active track changes so stale DR/RG never leaks
    useEffect(() => {
      if (prevTrackSigRef.current === trackSig) return;
      prevTrackSigRef.current = trackSig;
      setPostDspFormat(null);
      setHostData((prev) => ({
        ...prev,
        rgTrackInfo: null,
        dynamicRange: '',
      }));
    }, [trackSig]);

    // Clear live post-DSP stream format whenever console closes, leaves Signal/Spectrum tabs, or stops playing
    useEffect(() => {
      if (
        !isOpen ||
        (activeTab !== 'signal' && activeTab !== 'spectrum') ||
        playback.state !== 'playing'
      ) {
        setPostDspFormat(null);
      }
    }, [isOpen, activeTab, playback.state]);

    // Clear any pending unsaved DSP confirmation when console closes or chain becomes empty / saved preset
    const hasSavedPreset =
      engine.activePresetIndex >= 0 &&
      Boolean(engine.activePreset && engine.activePreset.trim().length > 0);
    const hasUnsavedDspChain = engine.dsps.length > 0 && !hasSavedPreset;

    useEffect(() => {
      if (!isOpen || !hasUnsavedDspChain) {
        setPendingDspClearAction(null);
      }
    }, [isOpen, hasUnsavedDspChain]);

    const runRefresh = useCallback(async (includeAvailableDsps = false) => {
      const seq = ++reqSeqRef.current;
      const targetKey = refreshKeyRef.current;
      const targetTrackSig = trackSigRef.current;
      if (mountedRef.current) {
        setLoading(true);
      }
      try {
        const snap = await fetchAudioConsoleSnapshot(
          trackRef.current,
          outputStateRef.current,
          includeAvailableDsps || showAddDspRef.current,
        );
        if (mountedRef.current && seq === reqSeqRef.current) {
          const trackStillMatches = targetTrackSig === trackSigRef.current;
          const failed = snap.failedDomains;
          const outputFailed = failed.includes('output');
          const dspFailed = failed.includes('dsp');
          const presetsFailed = failed.includes('dsp-presets');
          const rgFailed = failed.includes('replaygain');
          const rgTrackFailed = failed.includes('replaygain-track');
          const drFailed = failed.includes('dynamic-range');
          const availFailed = failed.includes('dsp-available');
          const requestedAvail = includeAvailableDsps || showAddDspRef.current;

          setHostData((prev) => ({
            outputId: outputFailed ? prev.outputId : snap.hostData.outputId,
            outputBitDepth: outputFailed ? prev.outputBitDepth : snap.hostData.outputBitDepth,
            bufferLength: outputFailed ? prev.bufferLength : snap.hostData.bufferLength,
            useDither: outputFailed ? prev.useDither : snap.hostData.useDither,
            useFades: outputFailed ? prev.useFades : snap.hostData.useFades,
            outputModuleName: outputFailed ? prev.outputModuleName : snap.hostData.outputModuleName,
            outputDeviceName: outputFailed ? prev.outputDeviceName : snap.hostData.outputDeviceName,
            dsps: dspFailed ? prev.dsps : snap.hostData.dsps,
            dspPreset: dspFailed ? prev.dspPreset : snap.hostData.dspPreset,
            rgSourceMode: rgFailed ? prev.rgSourceMode : snap.hostData.rgSourceMode,
            rgProcMode: rgFailed ? prev.rgProcMode : snap.hostData.rgProcMode,
            rgPreampWith: rgFailed ? prev.rgPreampWith : snap.hostData.rgPreampWith,
            rgPreampWithout: rgFailed ? prev.rgPreampWithout : snap.hostData.rgPreampWithout,
            rgTrackInfo: trackStillMatches
              ? rgTrackFailed
                ? prev.rgTrackInfo
                : snap.hostData.rgTrackInfo
              : null,
            dynamicRange: trackStillMatches
              ? drFailed
                ? prev.dynamicRange
                : snap.hostData.dynamicRange
              : '',
            failedDomains: failed,
          }));
          setEngine((prev) => ({
            rgSourceMode: rgFailed ? prev.rgSourceMode : snap.engine.rgSourceMode,
            rgProcessingMode: rgFailed ? prev.rgProcessingMode : snap.engine.rgProcessingMode,
            preampWithRg: rgFailed ? prev.preampWithRg : snap.engine.preampWithRg,
            preampWithoutRg: rgFailed ? prev.preampWithoutRg : snap.engine.preampWithoutRg,
            dsps: dspFailed ? prev.dsps : snap.engine.dsps,
            activePreset: dspFailed ? prev.activePreset : snap.engine.activePreset,
            activePresetIndex: dspFailed ? prev.activePresetIndex : snap.engine.activePresetIndex,
            presets: presetsFailed ? prev.presets : snap.engine.presets,
            availableDsps: availFailed
              ? prev.availableDsps
              : snap.engine.availableDsps.length > 0 || requestedAvail
                ? snap.engine.availableDsps
                : prev.availableDsps,
            failedDomains: snap.engine.failedDomains,
          }));
          if (requestedAvail && !availFailed) {
            setAvailableDspsLoaded(true);
          }
          if (trackStillMatches) {
            setSyncedTrackSig(targetTrackSig);
          }
          lastSyncedKeyRef.current = failed.length === 0 && trackStillMatches ? targetKey : null;
          setRefreshError(null);
          setHasFetchedHost(true);
        }
      } catch (err) {
        logDiag('audio-console', 'Failed to refresh audio console snapshot', err);
        if (mountedRef.current && seq === reqSeqRef.current) {
          lastSyncedKeyRef.current = null;
          setRefreshError('Unable to read audio pipeline telemetry from foobar2000.');
        }
      } finally {
        if (mountedRef.current && seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    }, []);

    const loadHostCapabilities = useCallback((forceRefresh = false) => {
      const execute = (force: boolean) => {
        if (!force && (capabilitiesLoadedRef.current || capabilitiesLoadingRef.current)) {
          return;
        }
        if (capabilitiesLoadingRef.current) {
          if (force) pendingForceRefreshRef.current = true;
          return;
        }
        capabilitiesLoadingRef.current = true;
        void fetchHostRuntimeCapabilities(force)
          .then((caps) => {
            if (caps.available && caps.failedDomains.length === 0) {
              capabilitiesLoadedRef.current = true;
            }
            if (mountedRef.current) {
              setHostCapabilities(caps);
            }
          })
          .catch((err) => {
            logDiag('audio-console', 'Failed to load host runtime capabilities', err);
          })
          .finally(() => {
            capabilitiesLoadingRef.current = false;
            if (pendingForceRefreshRef.current) {
              pendingForceRefreshRef.current = false;
              if (mountedRef.current) {
                execute(true);
              }
            }
          });
      };
      execute(forceRefresh);
    }, []);

    const effectiveHostData = useMemo<SignalPathHostData>(
      () => ({
        ...(syncedTrackSig === trackSig
          ? hostData
          : {
              ...hostData,
              rgTrackInfo: null,
              dynamicRange: '',
            }),
        versionInfo: hostCapabilities?.available ? hostCapabilities.versionInfo : null,
        outputEntries: hostCapabilities?.available ? hostCapabilities.outputEntries : [],
        postDspFormat,
      }),
      [hostData, syncedTrackSig, trackSig, hostCapabilities, postDspFormat],
    );

    const activeOutputEntry = useMemo(() => {
      const activeOutputId =
        effectiveHostData.outputId || outputState.devices.find((d) => d.isCurrent)?.outputId || '';
      return findMatchingOutputEntry(
        activeOutputId,
        effectiveHostData.outputModuleName ?? outputState.currentOutputModule,
        hostCapabilities?.available ? hostCapabilities.outputEntries : [],
      );
    }, [
      effectiveHostData.outputId,
      effectiveHostData.outputModuleName,
      outputState.devices,
      outputState.currentOutputModule,
      hostCapabilities,
    ]);

    const report = useMemo(
      () =>
        isOpen && hasFetchedHost
          ? buildSignalPathReport(
              playback,
              outputState,
              effectiveHostData,
              volumeState,
              postDspFormat,
            )
          : null,
      [
        isOpen,
        hasFetchedHost,
        playback,
        outputState,
        effectiveHostData,
        volumeState,
        postDspFormat,
      ],
    );

    useEffect(() => {
      if (!isOpen) {
        lastSyncedKeyRef.current = null;
        return;
      }
      if (activeTab === 'spectrum') return;
      if (lastSyncedKeyRef.current === refreshKey) return;
      void runRefresh(false);
    }, [isOpen, activeTab, refreshKey, runRefresh]);

    // Load host runtime capabilities once when viewing Signal or Engine tab
    useEffect(() => {
      if (!isOpen || activeTab === 'spectrum') return;
      loadHostCapabilities(false);
    }, [isOpen, activeTab, loadHostCapabilities]);

    // Keep Signal Path & Audio Engine live if DSP, ReplayGain, or Output Device changes outside this console
    useEffect(() => {
      if (!isOpen) return;
      const refreshNow = () => {
        if (activeTab === 'spectrum') {
          lastSyncedKeyRef.current = null;
          return;
        }
        void runRefresh(showAddDspRef.current);
      };
      return subscribeAudioConsoleEvents(refreshNow);
    }, [isOpen, activeTab, runRefresh]);

    // In Now Playing overlay mode, clicking outside dismisses the console smoothly
    useDismissable(isOpen && variant === 'now-playing', drawerRef, onClose);

    const runMutation = useCallback(
      async (fn: () => Promise<boolean>, toastMsg?: string, failToastMsg?: string) => {
        if (mutatingRef.current) return;
        mutatingRef.current = true;
        setMutating(true);
        try {
          const ok = await fn();
          if (ok && toastMsg) {
            onToast?.(toastMsg);
          } else if (!ok && failToastMsg) {
            onToast?.(failToastMsg);
          }
          if (mountedRef.current) {
            await runRefresh(showAddDspRef.current);
          }
        } catch (err) {
          logDiag('audio-console', failToastMsg || 'Audio console mutation failed', err);
          if (failToastMsg) onToast?.(failToastMsg);
          if (mountedRef.current) {
            await runRefresh(showAddDspRef.current);
          }
        } finally {
          mutatingRef.current = false;
          if (mountedRef.current) {
            setMutating(false);
          }
        }
      },
      [onToast, runRefresh],
    );

    const handleLockVolume = useCallback(async () => {
      if (mutatingRef.current) return;
      mutatingRef.current = true;
      setMutating(true);
      try {
        const ok = await onLockBitPerfectVolume();
        onToast?.(
          ok ? 'Volume locked at 0.00 dB (Unity Gain)' : 'Failed to lock volume at 0.00 dB',
        );
      } catch (err) {
        logDiag('audio-console', 'Failed to lock volume at 0.00 dB', err);
        onToast?.('Failed to lock volume at 0.00 dB');
      } finally {
        mutatingRef.current = false;
        if (mountedRef.current) {
          setMutating(false);
        }
      }
    }, [onLockBitPerfectVolume, onToast]);

    const handleRgSource = useCallback(
      (mode: RgSourceMode) => {
        if (mode === engine.rgSourceMode) return;
        const label = RG_SOURCE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
        void runMutation(
          () => setReplayGainSource(mode, engine.rgProcessingMode),
          `ReplayGain: ${label}`,
          'Failed to update ReplayGain mode',
        );
      },
      [engine.rgProcessingMode, engine.rgSourceMode, runMutation],
    );

    const handleRgProc = useCallback(
      (proc: RgProcessingMode) => {
        if (proc === engine.rgProcessingMode) return;
        void runMutation(
          () => setReplayGainProcessing(engine.rgSourceMode, proc),
          undefined,
          'Failed to update ReplayGain processing',
        );
      },
      [engine.rgProcessingMode, engine.rgSourceMode, runMutation],
    );

    const handlePreampStep = useCallback(
      (target: 'with' | 'without', nextVal: number) => {
        if (!Number.isFinite(nextVal)) return;
        void runMutation(
          () =>
            target === 'with'
              ? setReplayGainPreamp(nextVal, undefined)
              : setReplayGainPreamp(undefined, nextVal),
          undefined,
          'Failed to update ReplayGain preamp',
        );
      },
      [runMutation],
    );

    const executeBypassDsp = useCallback(
      (savedPresetName: string | null) => {
        void runMutation(
          async () => {
            const ok = await clearDspChain();
            if (ok && mountedRef.current) {
              setBypassSnapshot(
                savedPresetName && savedPresetName.trim().length > 0
                  ? { presetName: savedPresetName }
                  : null,
              );
            }
            return ok;
          },
          savedPresetName ? 'DSP chain bypassed' : 'DSP chain cleared',
          'Failed to bypass DSP chain',
        );
      },
      [runMutation],
    );

    const handleBypassOrRestoreDsp = useCallback(() => {
      if (engine.dsps.length > 0) {
        if (hasSavedPreset && engine.activePreset) {
          executeBypassDsp(engine.activePreset);
        } else {
          setPendingDspClearAction('bypass');
        }
      } else if (bypassSnapshot) {
        const snap = bypassSnapshot;
        void runMutation(
          async () => {
            const ok = await applyDspPreset(snap.presetName);
            if (ok && mountedRef.current) setBypassSnapshot(null);
            return ok;
          },
          `DSP restored (${snap.presetName})`,
          'Failed to restore DSP preset',
        );
      }
    }, [
      bypassSnapshot,
      engine.activePreset,
      engine.dsps.length,
      executeBypassDsp,
      hasSavedPreset,
      runMutation,
    ]);

    const handleApplyPreset = useCallback(
      (index: number, name: string) => {
        setPendingDspClearAction(null);
        void runMutation(
          async () => {
            const ok = await applyDspPreset(index);
            if (ok && mountedRef.current) setBypassSnapshot(null);
            return ok;
          },
          `DSP preset: ${name}`,
          `Failed to apply DSP preset: ${name}`,
        );
      },
      [runMutation],
    );

    const handleRemoveDsp = useCallback(
      (index: number, name: string) => {
        setPendingDspClearAction(null);
        void runMutation(
          async () => {
            const ok = await removeDspFromChain(index);
            if (ok && mountedRef.current) setBypassSnapshot(null);
            return ok;
          },
          `Removed DSP: ${name}`,
          `Failed to remove DSP: ${name}`,
        );
      },
      [runMutation],
    );

    const handleMoveDsp = useCallback(
      (from: number, to: number) => {
        void runMutation(() => moveDspInChain(from, to), undefined, 'Failed to reorder DSP chain');
      },
      [runMutation],
    );

    const handleAddDsp = useCallback(
      (guid: string, name: string) => {
        setPendingDspClearAction(null);
        void runMutation(
          async () => {
            const ok = await addDspToChain(guid);
            if (ok && mountedRef.current) setBypassSnapshot(null);
            return ok;
          },
          `Added DSP: ${name}`,
          `Failed to add DSP: ${name}`,
        );
      },
      [runMutation],
    );

    const handleToggleAddDsp = useCallback(() => {
      const next = !showAddDspRef.current;
      setShowAddDsp(next);
      if (next && engine.availableDsps.length === 0) {
        void runRefresh(true);
      }
    }, [engine.availableDsps.length, runRefresh]);

    const rgStage = report?.stages.find((s) => s.id === 'replaygain');
    const rgAlteringSignal = rgStage ? rgStage.tone === 'enhanced' : engine.rgSourceMode !== 'none';

    const executePureBitPerfect = useCallback(
      (savedPresetName: string | null) => {
        void runMutation(
          async () => {
            const succeededSteps: string[] = [];
            const failedSteps: string[] = [];
            if (engine.dsps.length > 0) {
              const cleared = await clearDspChain();
              if (cleared) {
                succeededSteps.push('DSP');
                if (mountedRef.current) {
                  setBypassSnapshot(
                    savedPresetName && savedPresetName.trim().length > 0
                      ? { presetName: savedPresetName }
                      : null,
                  );
                }
              } else {
                failedSteps.push('DSP');
              }
            }
            if (rgAlteringSignal) {
              const rgOk = await setReplayGainSource('none', engine.rgProcessingMode);
              if (rgOk) {
                succeededSteps.push('RG Off');
              } else {
                failedSteps.push('RG Off');
              }
            }
            try {
              const volOk = await onLockBitPerfectVolume();
              if (volOk) {
                succeededSteps.push('0 dB');
              } else {
                failedSteps.push('0 dB');
              }
            } catch (err) {
              logDiag('audio-console', 'Failed to lock volume at 0.00 dB', err);
              failedSteps.push('0 dB');
            }
            if (failedSteps.length > 0) {
              const summary =
                succeededSteps.length > 0
                  ? `Partial Bit-Perfect failure (applied: ${succeededSteps.join(', ')}; failed: ${failedSteps.join(', ')})`
                  : 'Failed to apply full Bit-Perfect mode';
              logDiag('audio-console', summary);
              onToast?.('Failed to apply full Bit-Perfect mode');
              return false;
            }
            return true;
          },
          'Pure Bit-Perfect mode applied (RG Off · DSP Bypassed · 0.00 dB)',
          undefined,
        );
      },
      [
        engine.dsps.length,
        engine.rgProcessingMode,
        onLockBitPerfectVolume,
        onToast,
        rgAlteringSignal,
        runMutation,
      ],
    );

    const handlePureBitPerfect = useCallback(() => {
      if (hasUnsavedDspChain) {
        setPendingDspClearAction('pure');
        return;
      }
      executePureBitPerfect(hasSavedPreset && engine.activePreset ? engine.activePreset : null);
    }, [engine.activePreset, executePureBitPerfect, hasSavedPreset, hasUnsavedDspChain]);

    const handleConfirmDspClear = useCallback(() => {
      const action = pendingDspClearAction;
      setPendingDspClearAction(null);
      if (action === 'bypass') {
        executeBypassDsp(null);
      } else if (action === 'pure') {
        executePureBitPerfect(null);
      }
    }, [executeBypassDsp, executePureBitPerfect, pendingDspClearAction]);

    const handleCancelDspClear = useCallback(() => {
      setPendingDspClearAction(null);
    }, []);

    const handleScanCurrentTrackRg = useCallback(() => {
      const tr = trackRef.current;
      if (!tr?.path) return;
      void runMutation(
        () => scanReplayGain([trackKey(tr)], 'track'),
        'ReplayGain track scan started in background',
        'Failed to start ReplayGain scan',
      );
    }, [runMutation]);

    const handleScanAlbumRg = useCallback(() => {
      const tr = trackRef.current;
      const paths =
        albumTrackPaths && albumTrackPaths.length > 0
          ? albumTrackPaths
          : tr?.path
            ? [trackKey(tr)]
            : [];
      if (paths.length === 0) return;
      void runMutation(
        () => scanReplayGain(paths, 'album'),
        'ReplayGain album scan started in background',
        'Failed to start ReplayGain album scan',
      );
    }, [albumTrackPaths, runMutation]);

    const handleClearCurrentTrackRg = useCallback(() => {
      const tr = trackRef.current;
      if (!tr?.path) return;
      void runMutation(
        () => clearReplayGain([trackKey(tr)]),
        'ReplayGain tags cleared',
        'Failed to clear ReplayGain tags',
      );
    }, [runMutation]);

    const currentBufferMs = normalizeBufferMs(
      effectiveHostData.bufferLength ?? outputState.bufferLength,
    );

    const handleBufferSelect = useCallback(
      (ms: number) => {
        if (!onSetOutputBufferMs || ms === currentBufferMs) return;
        void runMutation(
          () => onSetOutputBufferMs(ms),
          `Output buffer set to ${ms} ms`,
          'Failed to update output buffer',
        );
      },
      [currentBufferMs, onSetOutputBufferMs, runMutation],
    );

    const handleOrderSelect = useCallback(
      (order: PlaybackOrder) => {
        if (!onSetPlaybackOrder || order === playback.order) return;
        const lbl = ORDER_OPTIONS.find((o) => o.value === order)?.label ?? order;
        void runMutation(
          () => onSetPlaybackOrder(order),
          `Playback order: ${lbl}`,
          'Failed to update playback order',
        );
      },
      [onSetPlaybackOrder, playback.order, runMutation],
    );

    const handleToggleStopAfter = useCallback(() => {
      if (!onToggleStopAfterCurrent || mutatingRef.current) return;
      mutatingRef.current = true;
      setMutating(true);
      void (async () => {
        try {
          const res = await onToggleStopAfterCurrent();
          if (!res.ok) {
            onToast?.('Failed to toggle Stop After Current');
          } else {
            onToast?.(res.enabled ? 'Stop After Current: On' : 'Stop After Current: Off');
          }
        } catch (err) {
          logDiag('audio-console', 'Failed to toggle Stop After Current', err);
          onToast?.('Failed to toggle Stop After Current');
        } finally {
          mutatingRef.current = false;
          if (mountedRef.current) {
            setMutating(false);
          }
        }
      })();
    }, [onToast, onToggleStopAfterCurrent]);

    const handleOpenEngineTab = useCallback(() => onTabChange('engine'), [onTabChange]);
    const handleToggleShowComponents = useCallback(() => setShowComponents((v) => !v), []);
    const handleManualRefresh = useCallback(() => {
      void runRefresh(showAddDspRef.current);
      if (activeTab !== 'spectrum' && !capabilitiesLoadedRef.current) {
        loadHostCapabilities(true);
      }
    }, [activeTab, loadHostCapabilities, runRefresh]);

    const hasTrack = Boolean(playback.track);
    const isUnityQuick = isUnityVolume(volumeState);
    const quickTone: SignalVerdictKind | QuickSignalVerdict = report
      ? report.verdict
      : deriveQuickSignalVerdict(playback, outputState, volumeState, activeOutputEntry);

    const isTrackRgUntagged = Boolean(
      playback.track &&
      engine.rgSourceMode !== 'none' &&
      hasFetchedHost &&
      syncedTrackSig === trackSig &&
      !effectiveHostData.failedDomains?.includes('replaygain-track') &&
      !effectiveHostData.rgTrackInfo?.hasReplayGain,
    );

    const pendingPureSteps = useMemo(() => {
      const steps: string[] = [];
      if (rgAlteringSignal) steps.push('RG Off');
      if (engine.dsps.length > 0) steps.push('Bypass DSP');
      if (!isUnityQuick) steps.push('0 dB');
      return steps;
    }, [rgAlteringSignal, engine.dsps.length, isUnityQuick]);

    if (!isOpen) return null;

    return (
      <aside
        ref={drawerRef}
        className={`audio-console ${variant === 'now-playing' ? 'is-overlay' : 'is-docked'}`}
        aria-label="Audio Console"
      >
        <div className="signal-topbar">
          <div className="signal-tabs" role="tablist" aria-label="Audio console tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'signal'}
              className={`signal-tab ${activeTab === 'signal' ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange('signal')}
            >
              <Activity size={13} strokeWidth={1.85} />
              <span>Signal</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'engine'}
              className={`signal-tab ${activeTab === 'engine' ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange('engine')}
            >
              <SlidersHorizontal size={13} strokeWidth={1.85} />
              <span>Engine</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'spectrum'}
              className={`signal-tab ${activeTab === 'spectrum' ? 'is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onTabChange('spectrum')}
            >
              <AudioLines size={13} strokeWidth={1.85} />
              <span>Spectrum</span>
            </button>
          </div>

          <div className="console-topbar-actions">
            <button
              type="button"
              className="signal-refresh-btn"
              disabled={loading || mutating}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleManualRefresh}
              title="Refresh live state"
              aria-label="Refresh live state"
            >
              <RefreshCw size={13} className={loading ? 'spin-icon' : ''} />
            </button>
            <button
              type="button"
              className="signal-refresh-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClose}
              title="Collapse Audio Console (Esc)"
              aria-label="Collapse Audio Console"
            >
              <PanelRightClose size={15} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="audio-console-body">
          {activeTab === 'spectrum' ? (
            <Suspense fallback={<div className="output-empty">Loading FFT analyzer…</div>}>
              <SpectrumAnalyzer
                trackPath={playback.track?.path}
                trackSubsong={playback.track?.subsong}
                sampleRate={playback.tech?.sampleRate || playback.track?.sampleRate || 0}
                isPlaying={playback.state === 'playing'}
                onExpand={onOpenStudioAnalyzer}
                onPostDspFormatChange={setPostDspFormat}
              />
            </Suspense>
          ) : activeTab === 'signal' ? (
            <SignalPathTab
              report={report}
              playback={playback}
              volumeState={volumeState}
              outputState={outputState}
              activeOutputEntry={activeOutputEntry}
              quickTone={quickTone}
              loading={loading}
              refreshError={refreshError}
              mutating={mutating}
              pendingPureSteps={pendingPureSteps}
              pendingUnsavedDspConfirm={pendingDspClearAction === 'pure'}
              onPureBitPerfect={handlePureBitPerfect}
              onConfirmDspClear={handleConfirmDspClear}
              onCancelDspClear={handleCancelDspClear}
              onOpenEngineTab={handleOpenEngineTab}
              onOpenOutputDevice={onOpenOutputDevice}
              onLockVolume={handleLockVolume}
              onPostDspFormatChange={setPostDspFormat}
            />
          ) : (
            <AudioEngineTab
              playback={playback}
              engine={engine}
              rgStageBadge={rgStage?.badge}
              isTrackRgUntagged={isTrackRgUntagged}
              hostCapabilities={hostCapabilities}
              activeOutputEntry={activeOutputEntry}
              showComponents={showComponents}
              onToggleShowComponents={handleToggleShowComponents}
              mutating={mutating}
              refreshError={refreshError}
              availableDspsLoaded={availableDspsLoaded}
              showAddDsp={showAddDsp}
              bypassSnapshot={bypassSnapshot}
              pendingDspClearAction={pendingDspClearAction}
              pendingPureSteps={pendingPureSteps}
              currentBufferMs={currentBufferMs}
              hasSetOutputBufferMs={Boolean(onSetOutputBufferMs)}
              hasSetPlaybackOrder={Boolean(onSetPlaybackOrder)}
              hasToggleStopAfterCurrent={Boolean(onToggleStopAfterCurrent)}
              onPureBitPerfect={handlePureBitPerfect}
              onConfirmDspClear={handleConfirmDspClear}
              onCancelDspClear={handleCancelDspClear}
              onScanCurrentTrackRg={handleScanCurrentTrackRg}
              onScanAlbumRg={handleScanAlbumRg}
              onClearCurrentTrackRg={handleClearCurrentTrackRg}
              onRgSource={handleRgSource}
              onRgProc={handleRgProc}
              onPreampStep={handlePreampStep}
              onBypassOrRestoreDsp={handleBypassOrRestoreDsp}
              onToggleAddDsp={handleToggleAddDsp}
              onMoveDsp={handleMoveDsp}
              onRemoveDsp={handleRemoveDsp}
              onAddDsp={handleAddDsp}
              onApplyPreset={handleApplyPreset}
              onBufferSelect={handleBufferSelect}
              onOrderSelect={handleOrderSelect}
              onToggleStopAfter={handleToggleStopAfter}
            />
          )}
        </div>

        <div className="signal-footer">
          {onOpenMetadata && hasTrack && (
            <button
              type="button"
              className="signal-footer-link"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onOpenMetadata}
              title="Inspect & edit current track tags"
            >
              <Tag size={12} />
              <span>Edit Tags</span>
            </button>
          )}
          <button
            type="button"
            className="signal-footer-link is-right"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void openPreferences()}
          >
            <span>Audio Preferences</span>
            <ChevronRight size={13} className="signal-footer-chevron" />
          </button>
        </div>
      </aside>
    );
  },
);

AudioConsole.displayName = 'AudioConsole';
