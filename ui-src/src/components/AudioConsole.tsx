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
  type SignalPathHostData,
  type SignalVerdictKind,
} from '@/services/signalPath';
import {
  addDspToChain,
  applyDspPreset,
  clearDspChain,
  fetchAudiophileComponents,
  INITIAL_AUDIO_ENGINE,
  moveDspInChain,
  removeDspFromChain,
  restoreDspChain,
  scanReplayGain,
  setReplayGainPreamp,
  setReplayGainProcessing,
  setReplayGainSource,
  subscribeAudioConsoleEvents,
  type AudioEngineSnapshot,
  type AudiophileComponentStatus,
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
    const [components, setComponents] = useState<AudiophileComponentStatus[]>([]);
    const [showComponents, setShowComponents] = useState(
      () => typeof window !== 'undefined' && window.innerHeight >= 860,
    );
    const [loading, setLoading] = useState(false);
    const [mutating, setMutating] = useState(false);
    const [showAddDsp, setShowAddDsp] = useState(false);
    const [bypassSnapshot, setBypassSnapshot] = useState<SavedBypassState | null>(null);
    const volumeState = useVolumeState();

    const drawerRef = useRef<HTMLElement>(null);
    const mountedRef = useRef(true);
    const mutatingRef = useRef(false);
    const reqSeqRef = useRef(0);
    const lastSyncedKeyRef = useRef<string | null>(null);
    const componentsLoadedRef = useRef(false);
    const componentsLoadingRef = useRef(false);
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
    const trackSig = playback.track ? trackKey(playback.track) : '';
    const trackSigRef = useRef(trackSig);
    trackSigRef.current = trackSig;
    const prevTrackSigRef = useRef(trackSig);
    const outputSig = `${outputState.currentOutputModule}|${outputState.currentDeviceName}|${outputState.currentOutputName}|${outputState.bitDepth}|${outputState.bufferLength}|${outputState.useDither ? 1 : 0}|${outputState.useFades ? 1 : 0}`;
    const refreshKey = `${trackSig}::${outputSig}`;
    const refreshKeyRef = useRef(refreshKey);
    refreshKeyRef.current = refreshKey;

    // Immediately purge track-scoped telemetry when the active track changes so stale DR/RG never leaks
    useEffect(() => {
      if (prevTrackSigRef.current === trackSig) return;
      prevTrackSigRef.current = trackSig;
      setHostData((prev) => ({
        ...prev,
        rgTrackInfo: null,
        dynamicRange: '',
      }));
    }, [trackSig]);

    const runRefresh = useCallback(async (includeAvailableDsps = false) => {
      const seq = ++reqSeqRef.current;
      const targetKey = refreshKeyRef.current;
      const targetTrackSig = trackSigRef.current;
      if (mountedRef.current) {
        setLoading(true);
        setRefreshError(null);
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
          const availFailed = failed.includes('dsp-available');

          setHostData((prev) => ({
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
            rgTrackInfo: trackStillMatches ? snap.hostData.rgTrackInfo : null,
            dynamicRange: trackStillMatches ? snap.hostData.dynamicRange : '',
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
              : snap.engine.availableDsps.length > 0 ||
                  includeAvailableDsps ||
                  showAddDspRef.current
                ? snap.engine.availableDsps
                : prev.availableDsps,
            failedDomains: snap.engine.failedDomains,
          }));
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

    const effectiveHostData = useMemo<SignalPathHostData>(
      () =>
        syncedTrackSig === trackSig
          ? hostData
          : {
              ...hostData,
              rgTrackInfo: null,
              dynamicRange: '',
            },
      [hostData, syncedTrackSig, trackSig],
    );

    const report = useMemo(
      () =>
        isOpen && hasFetchedHost
          ? buildSignalPathReport(playback, outputState, effectiveHostData, volumeState)
          : null,
      [isOpen, hasFetchedHost, playback, outputState, effectiveHostData, volumeState],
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

    const loadAudiophileComponents = useCallback(() => {
      if (componentsLoadedRef.current || componentsLoadingRef.current) return;
      componentsLoadingRef.current = true;
      void fetchAudiophileComponents()
        .then((list) => {
          componentsLoadedRef.current = true;
          if (mountedRef.current) {
            setComponents(list);
          }
        })
        .catch((err) => {
          logDiag('audio-console', 'Failed to load installed audiophile components', err);
        })
        .finally(() => {
          componentsLoadingRef.current = false;
        });
    }, []);

    // Load installed audiophile components once on first Engine tab visit without re-triggering snapshot IPC
    useEffect(() => {
      if (!isOpen || activeTab !== 'engine') return;
      loadAudiophileComponents();
    }, [isOpen, activeTab, loadAudiophileComponents]);

    // Keep Signal Path & Audio Engine live if DSP or ReplayGain changes outside this console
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

    const handleBypassOrRestoreDsp = useCallback(() => {
      if (engine.dsps.length > 0) {
        const saved: SavedBypassState = {
          presetIndex: engine.activePresetIndex,
          guids: engine.dsps.map((d) => d.guid),
          label:
            engine.activePreset || `${engine.dsps.length} DSP${engine.dsps.length > 1 ? 's' : ''}`,
        };
        void runMutation(
          async () => {
            const ok = await clearDspChain();
            if (ok && mountedRef.current) {
              setBypassSnapshot(saved);
            }
            return ok;
          },
          'DSP chain bypassed',
          'Failed to bypass DSP chain',
        );
      } else if (bypassSnapshot) {
        const snap = bypassSnapshot;
        void runMutation(
          () =>
            snap.presetIndex >= 0 ? applyDspPreset(snap.presetIndex) : restoreDspChain(snap.guids),
          `DSP restored (${snap.label})`,
          'Failed to restore DSP chain',
        );
      }
    }, [bypassSnapshot, engine.activePreset, engine.activePresetIndex, engine.dsps, runMutation]);

    const handleApplyPreset = useCallback(
      (index: number, name: string) => {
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
        void runMutation(
          () => removeDspFromChain(index),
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

    const handlePureBitPerfect = useCallback(() => {
      void runMutation(
        async () => {
          let allOk = true;
          if (engine.dsps.length > 0) {
            const saved: SavedBypassState = {
              presetIndex: engine.activePresetIndex,
              guids: engine.dsps.map((d) => d.guid),
              label: engine.activePreset || `${engine.dsps.length} DSPs`,
            };
            const cleared = await clearDspChain();
            if (cleared) {
              if (mountedRef.current) setBypassSnapshot(saved);
            } else {
              allOk = false;
            }
          }
          if (engine.rgSourceMode !== 'none') {
            const rgOk = await setReplayGainSource('none', engine.rgProcessingMode);
            if (!rgOk) allOk = false;
          }
          try {
            const volOk = await onLockBitPerfectVolume();
            if (!volOk) allOk = false;
          } catch {
            allOk = false;
          }
          return allOk;
        },
        'Pure Bit-Perfect mode applied (RG Off · DSP Bypassed · 0.00 dB)',
        'Failed to apply full Bit-Perfect mode',
      );
    }, [
      engine.activePreset,
      engine.activePresetIndex,
      engine.dsps,
      engine.rgProcessingMode,
      engine.rgSourceMode,
      onLockBitPerfectVolume,
      runMutation,
    ]);

    const handleScanCurrentTrackRg = useCallback(() => {
      const tr = trackRef.current;
      if (!tr?.path) return;
      void runMutation(
        () => scanReplayGain([trackKey(tr)], 'track'),
        'ReplayGain track scan started in background',
        'Failed to start ReplayGain scan',
      );
    }, [runMutation]);

    const handleBufferSelect = useCallback(
      (ms: number) => {
        if (!onSetOutputBufferMs) return;
        void runMutation(
          () => onSetOutputBufferMs(ms),
          `Output buffer set to ${ms} ms`,
          'Failed to update output buffer',
        );
      },
      [onSetOutputBufferMs, runMutation],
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
      if (activeTab === 'engine' && !componentsLoadedRef.current) {
        loadAudiophileComponents();
      }
    }, [activeTab, loadAudiophileComponents, runRefresh]);

    const currentBufferMs = normalizeBufferMs(outputState.bufferLength) || 1000;

    const hasTrack = Boolean(playback.track);
    const isUnityQuick = isUnityVolume(volumeState);
    const quickTone: SignalVerdictKind = report
      ? report.verdict
      : deriveQuickSignalVerdict(playback, outputState, volumeState);

    const rgStage = report?.stages.find((s) => s.id === 'replaygain');
    const rgAlteringSignal = rgStage ? rgStage.tone === 'enhanced' : engine.rgSourceMode !== 'none';
    const isTrackRgUntagged = Boolean(
      playback.track &&
      engine.rgSourceMode !== 'none' &&
      rgStage?.subtitle.includes('Track untagged'),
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
                sampleRate={playback.tech?.sampleRate || playback.track?.sampleRate || 44100}
                isPlaying={playback.state === 'playing'}
                onExpand={onOpenStudioAnalyzer}
              />
            </Suspense>
          ) : activeTab === 'signal' ? (
            <SignalPathTab
              report={report}
              playback={playback}
              volumeState={volumeState}
              outputState={outputState}
              quickTone={quickTone}
              loading={loading}
              refreshError={refreshError}
              mutating={mutating}
              pendingPureSteps={pendingPureSteps}
              onPureBitPerfect={handlePureBitPerfect}
              onOpenEngineTab={handleOpenEngineTab}
              onOpenOutputDevice={onOpenOutputDevice}
              onLockVolume={handleLockVolume}
            />
          ) : (
            <AudioEngineTab
              playback={playback}
              engine={engine}
              rgStageBadge={rgStage?.badge}
              isTrackRgUntagged={isTrackRgUntagged}
              components={components}
              showComponents={showComponents}
              onToggleShowComponents={handleToggleShowComponents}
              mutating={mutating}
              showAddDsp={showAddDsp}
              bypassSnapshot={bypassSnapshot}
              pendingPureSteps={pendingPureSteps}
              currentBufferMs={currentBufferMs}
              hasSetOutputBufferMs={Boolean(onSetOutputBufferMs)}
              hasSetPlaybackOrder={Boolean(onSetPlaybackOrder)}
              hasToggleStopAfterCurrent={Boolean(onToggleStopAfterCurrent)}
              onPureBitPerfect={handlePureBitPerfect}
              onScanCurrentTrackRg={handleScanCurrentTrackRg}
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
