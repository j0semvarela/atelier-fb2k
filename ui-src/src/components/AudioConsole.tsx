import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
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
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { isUnityVolume } from '@/components/VolumeControls';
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
  classifyOutputBackend,
  fetchAudioConsoleSnapshot,
  isExclusiveBackend,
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
  type AudioEngineSnapshot,
  type AudiophileComponentStatus,
  type RgProcessingMode,
  type RgSourceMode,
} from '@/services/audioEngine';
import { openPreferences } from '@/services/fbActions';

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
  onLockBitPerfectVolume: () => Promise<void>;
  onSetPlaybackOrder?: (order: PlaybackOrder) => Promise<boolean>;
  onToggleStopAfterCurrent?: () => Promise<boolean>;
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
    const [engine, setEngine] = useState<AudioEngineSnapshot>(INITIAL_AUDIO_ENGINE);
    const [components, setComponents] = useState<AudiophileComponentStatus[]>([]);
    const [showComponents, setShowComponents] = useState(
      () => typeof window !== 'undefined' && window.innerHeight >= 860,
    );
    const [loading, setLoading] = useState(false);
    const [mutating, setMutating] = useState(false);
    const [showAddDsp, setShowAddDsp] = useState(false);
    const [bypassSnapshot, setBypassSnapshot] = useState<SavedBypassState | null>(null);

    const drawerRef = useRef<HTMLElement>(null);
    const reqSeqRef = useRef(0);
    const showAddDspRef = useRef(showAddDsp);
    showAddDspRef.current = showAddDsp;
    const trackRef = useRef(playback.track);
    trackRef.current = playback.track;
    const outputStateRef = useRef(outputState);
    outputStateRef.current = outputState;

    // Stable IPC refresh keys: volume / mute / playback order NEVER trigger C++ IPC storms
    const trackSig = playback.track ? trackKey(playback.track) : '';
    const outputSig = `${outputState.currentOutputModule}|${outputState.currentDeviceName}|${outputState.currentOutputName}|${outputState.bitDepth}|${outputState.bufferLength}|${outputState.useDither ? 1 : 0}|${outputState.useFades ? 1 : 0}`;
    const refreshKey = `${trackSig}::${outputSig}`;
    const lastRefreshKeyRef = useRef('');

    const runRefresh = useCallback(async (includeAvailableDsps = false) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      try {
        const snap = await fetchAudioConsoleSnapshot(
          trackRef.current,
          outputStateRef.current,
          includeAvailableDsps || showAddDspRef.current,
        );
        if (seq === reqSeqRef.current) {
          setHostData(snap.hostData);
          setEngine((prev) => ({
            ...snap.engine,
            availableDsps:
              snap.engine.availableDsps.length > 0 || includeAvailableDsps || showAddDspRef.current
                ? snap.engine.availableDsps
                : prev.availableDsps,
          }));
          setHasFetchedHost(true);
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    }, []);

    const report = useMemo(
      () => (isOpen && hasFetchedHost ? buildSignalPathReport(playback, outputState, hostData) : null),
      [isOpen, hasFetchedHost, playback, outputState, hostData],
    );

    useEffect(() => {
      if (!isOpen || activeTab === 'spectrum') return;
      lastRefreshKeyRef.current = refreshKey;
      void runRefresh(false);
      if (activeTab === 'engine' && components.length === 0) {
        void fetchAudiophileComponents().then(setComponents);
      }
    }, [isOpen, activeTab, refreshKey, runRefresh, components.length]);

    // Keep Signal Path & Audio Engine live if DSP or ReplayGain changes outside this console
    useEffect(() => {
      if (!isOpen || !fb.isAvailable()) return;
      const refreshNow = () => {
        if (activeTab !== 'spectrum') void runRefresh(showAddDspRef.current);
      };
      const unsubs = [
        fb.on('audio:dspPresetChanged', refreshNow),
        fb.on('audio:replaygainModeChanged', refreshNow),
      ];
      return () => {
        for (const u of unsubs) u();
      };
    }, [isOpen, activeTab, runRefresh]);

    // In Now Playing overlay mode, clicking outside dismisses the console smoothly
    useDismissable(isOpen && variant === 'now-playing', drawerRef, onClose);

    if (!isOpen) return null;

    const runMutation = async (fn: () => Promise<boolean>, toastMsg?: string) => {
      if (mutating) return;
      setMutating(true);
      try {
        const ok = await fn();
        if (ok && toastMsg) onToast?.(toastMsg);
        await runRefresh(showAddDspRef.current);
      } finally {
        setMutating(false);
      }
    };

    const handleLockVolume = async () => {
      await onLockBitPerfectVolume();
      onToast?.('Volume locked at 0.00 dB (Unity Gain)');
    };

    const handleRgSource = (mode: RgSourceMode) => {
      if (mode === engine.rgSourceMode) return;
      const label = RG_SOURCE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
      void runMutation(
        () => setReplayGainSource(mode, engine.rgProcessingMode),
        `ReplayGain: ${label}`,
      );
    };

    const handleRgProc = (proc: RgProcessingMode) => {
      if (proc === engine.rgProcessingMode) return;
      void runMutation(() => setReplayGainProcessing(engine.rgSourceMode, proc));
    };

    const handlePreampStep = (target: 'with' | 'without', nextVal: number) => {
      void runMutation(() =>
        target === 'with'
          ? setReplayGainPreamp(nextVal, undefined)
          : setReplayGainPreamp(undefined, nextVal),
      );
    };

    const handleBypassOrRestoreDsp = () => {
      if (engine.dsps.length > 0) {
        const saved: SavedBypassState = {
          presetIndex: engine.activePresetIndex,
          guids: engine.dsps.map((d) => d.guid),
          label:
            engine.activePreset ||
            `${engine.dsps.length} DSP${engine.dsps.length > 1 ? 's' : ''}`,
        };
        setBypassSnapshot(saved);
        void runMutation(() => clearDspChain(), 'DSP chain bypassed');
      } else if (bypassSnapshot) {
        const snap = bypassSnapshot;
        void runMutation(
          () =>
            snap.presetIndex >= 0
              ? applyDspPreset(snap.presetIndex)
              : restoreDspChain(snap.guids),
          `DSP restored (${snap.label})`,
        );
      }
    };

    const handleApplyPreset = (index: number, name: string) => {
      setBypassSnapshot(null);
      void runMutation(() => applyDspPreset(index), `DSP preset: ${name}`);
    };

    const handleRemoveDsp = (index: number, name: string) => {
      void runMutation(() => removeDspFromChain(index), `Removed DSP: ${name}`);
    };

    const handleMoveDsp = (from: number, to: number) => {
      void runMutation(() => moveDspInChain(from, to));
    };

    const handleAddDsp = (guid: string, name: string) => {
      setBypassSnapshot(null);
      void runMutation(() => addDspToChain(guid), `Added DSP: ${name}`);
    };

    const handleToggleAddDsp = () => {
      const next = !showAddDsp;
      setShowAddDsp(next);
      if (next && engine.availableDsps.length === 0) {
        void runRefresh(true);
      }
    };

    const handlePureBitPerfect = () => {
      void runMutation(async () => {
        if (engine.dsps.length > 0) {
          setBypassSnapshot({
            presetIndex: engine.activePresetIndex,
            guids: engine.dsps.map((d) => d.guid),
            label: engine.activePreset || `${engine.dsps.length} DSPs`,
          });
          await clearDspChain();
        }
        if (engine.rgSourceMode !== 'none') {
          await setReplayGainSource('none', engine.rgProcessingMode);
        }
        await onLockBitPerfectVolume();
        return true;
      }, 'Pure Bit-Perfect mode applied (RG Off · DSP Bypassed · 0.00 dB)');
    };

    const handleScanCurrentTrackRg = () => {
      const tr = playback.track;
      if (!tr?.path) return;
      void runMutation(
        () => scanReplayGain([trackKey(tr)], 'track'),
        'ReplayGain track scan started in background',
      );
    };

    const handleBufferSelect = (ms: number) => {
      if (!onSetOutputBufferMs) return;
      void runMutation(() => onSetOutputBufferMs(ms), `Output buffer set to ${ms} ms`);
    };

    const handleOrderSelect = (order: PlaybackOrder) => {
      if (!onSetPlaybackOrder || order === playback.order) return;
      const lbl = ORDER_OPTIONS.find((o) => o.value === order)?.label ?? order;
      void runMutation(() => onSetPlaybackOrder(order), `Playback order: ${lbl}`);
    };

    const handleToggleStopAfter = () => {
      if (!onToggleStopAfterCurrent) return;
      void (async () => {
        const next = await onToggleStopAfterCurrent();
        onToast?.(next ? 'Stop After Current: On' : 'Stop After Current: Off');
      })();
    };

    const currentBufferMs = normalizeBufferMs(outputState.bufferLength) || 1000;

    const hasTrack = Boolean(playback.track);
    const isExclusiveQuick = isExclusiveBackend(
      classifyOutputBackend(
        outputState.currentOutputModule,
        outputState.currentDeviceName || outputState.currentOutputName,
      ),
    );
    const isUnityQuick = isUnityVolume(playback);
    const quickTone: SignalVerdictKind = report
      ? report.verdict
      : !hasTrack
        ? 'idle'
        : isExclusiveQuick && isUnityQuick
          ? 'bit-perfect'
          : isExclusiveQuick
            ? 'enhanced'
            : 'os-mixer';

    const rgStage = report?.stages.find((s) => s.id === 'replaygain');
    const rgAlteringSignal = rgStage ? rgStage.tone === 'enhanced' : engine.rgSourceMode !== 'none';
    const isTrackRgUntagged = Boolean(
      playback.track &&
        engine.rgSourceMode !== 'none' &&
        rgStage?.subtitle.includes('Track untagged'),
    );

    const pendingPureSteps: string[] = [];
    if (rgAlteringSignal) pendingPureSteps.push('RG Off');
    if (engine.dsps.length > 0) pendingPureSteps.push('Bypass DSP');
    if (!isUnityQuick) pendingPureSteps.push('0 dB');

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
              onClick={() => void runRefresh(showAddDsp)}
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
                onExpand={
                  onOpenStudioAnalyzer
                    ? () => {
                        onOpenStudioAnalyzer();
                      }
                    : undefined
                }
              />
            </Suspense>
          ) : activeTab === 'signal' ? (
            <SignalPathTab
              report={report}
              playback={playback}
              outputState={outputState}
              quickTone={quickTone}
              loading={loading}
              mutating={mutating}
              pendingPureSteps={pendingPureSteps}
              onPureBitPerfect={handlePureBitPerfect}
              onOpenEngineTab={() => onTabChange('engine')}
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
              onToggleShowComponents={() => setShowComponents((v) => !v)}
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
