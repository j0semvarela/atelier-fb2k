import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import fb from 'foo-webview-sdk';
import {
  Activity,
  AudioLines,
  ChevronRight,
  RefreshCw,
  SlidersHorizontal,
  Tag,
} from 'lucide-react';
import type { PlaybackOrder, PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import { useDismissable } from '@/hooks/useDismissable';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { getModalPortalTarget } from '@/components/ModalShell';
import { isUnityVolume } from '@/components/VolumeControls';
import { SignalPathTab } from '@/components/signal-path/SignalPathTab';
import {
  AudioEngineTab,
  ORDER_OPTIONS,
  RG_SOURCE_OPTIONS,
  type SavedBypassState,
} from '@/components/signal-path/AudioEngineTab';
import { trackKey } from '@/utils/format';
import { clamp } from '@/utils/math';
import {
  classifyOutputBackend,
  inspectSignalPath,
  isExclusiveBackend,
  type SignalPathReport,
  type SignalVerdictKind,
} from '@/services/signalPath';
import {
  addDspToChain,
  applyDspPreset,
  clearDspChain,
  fetchAudioEngineSnapshot,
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

interface SignalPathPopoverProps {
  variant: 'now-playing' | 'bar';
  playback: PlaybackSnapshot;
  outputState: OutputDeviceState;
  pillLabel?: string;
  pillMeta?: string;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onLockBitPerfectVolume: () => Promise<void>;
  onSetPlaybackOrder?: (order: PlaybackOrder) => Promise<boolean>;
  onToggleStopAfterCurrent?: () => Promise<boolean>;
  onSetOutputBufferMs?: (ms: number) => Promise<boolean>;
  onOpenStudioAnalyzer?: () => void;
  onOpenMetadata?: () => void;
  onToast?: (msg: string) => void;
}

type CardTab = 'signal' | 'engine' | 'spectrum';

const CARD_WIDTH = 388;
const SAFE_TOP = 54;
const SAFE_EDGE = 14;
const GAP = 10;

export const SignalPathPopover: React.FC<SignalPathPopoverProps> = React.memo(
  ({
    variant,
    playback,
    outputState,
    pillLabel,
    pillMeta,
    isOpen,
    onOpenChange,
    onLockBitPerfectVolume,
    onSetPlaybackOrder,
    onToggleStopAfterCurrent,
    onSetOutputBufferMs,
    onOpenStudioAnalyzer,
    onOpenMetadata,
    onToast,
  }) => {
    const [internalOpen, setInternalOpen] = useState(false);
    const [activeTab, setActiveTab] = useState<CardTab>('signal');
    const [report, setReport] = useState<SignalPathReport | null>(null);
    const [engine, setEngine] = useState<AudioEngineSnapshot>(INITIAL_AUDIO_ENGINE);
    const [components, setComponents] = useState<AudiophileComponentStatus[]>([]);
    const [showComponents, setShowComponents] = useState(false);
    const [loading, setLoading] = useState(false);
    const [mutating, setMutating] = useState(false);
    const [showAddDsp, setShowAddDsp] = useState(false);
    const [bypassSnapshot, setBypassSnapshot] = useState<SavedBypassState | null>(null);
    const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

    const triggerRef = useRef<HTMLButtonElement>(null);
    const cardRef = useRef<HTMLDivElement>(null);
    const reqSeqRef = useRef(0);
    const onOpenChangeRef = useRef(onOpenChange);
    onOpenChangeRef.current = onOpenChange;

    const open = isOpen !== undefined ? isOpen : internalOpen;
    const setOpen = (next: boolean) => {
      if (onOpenChangeRef.current) onOpenChangeRef.current(next);
      else setInternalOpen(next);
    };

    const showAddDspRef = useRef(showAddDsp);
    showAddDspRef.current = showAddDsp;

    const runRefresh = useCallback(
      async (includeAvailableDsps = false) => {
        const seq = ++reqSeqRef.current;
        setLoading(true);
        try {
          const [sigRes, engRes] = await Promise.all([
            inspectSignalPath(playback, outputState),
            fetchAudioEngineSnapshot(includeAvailableDsps || showAddDspRef.current),
          ]);
          if (seq === reqSeqRef.current) {
            setReport(sigRes);
            setEngine(engRes);
          }
        } finally {
          if (seq === reqSeqRef.current) {
            setLoading(false);
          }
        }
      },
      [playback, outputState],
    );

    useEffect(() => {
      if (!open || activeTab === 'spectrum') return;
      void runRefresh(false);
      if (activeTab === 'engine' && components.length === 0) {
        void fetchAudiophileComponents().then(setComponents);
      }
    }, [open, activeTab, runRefresh, components.length]);

    // Keep Signal Path & Audio Engine live if DSP or ReplayGain changes outside this popover
    useEffect(() => {
      if (!open || !fb.isAvailable()) return;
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
    }, [open, activeTab, runRefresh]);

    const updatePosition = useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const cardW = Math.min(CARD_WIDTH, vw - SAFE_EDGE * 2);
      const cardH = cardRef.current?.offsetHeight || 360;

      let left: number;
      if (variant === 'now-playing') {
        left = tr.left + tr.width / 2 - cardW / 2;
      } else {
        left = tr.right - cardW;
      }
      left = clamp(left, SAFE_EDGE, vw - cardW - SAFE_EDGE);

      let top: number;
      if (variant === 'now-playing') {
        const spaceBelow = vh - tr.bottom - SAFE_EDGE;
        const spaceAbove = tr.top - SAFE_TOP;
        if (spaceBelow >= cardH + GAP) {
          top = tr.bottom + GAP;
        } else if (spaceAbove >= cardH + GAP) {
          top = tr.top - cardH - GAP;
        } else {
          top = clamp(tr.bottom + GAP, SAFE_TOP, vh - cardH - SAFE_EDGE);
        }
      } else {
        top = Math.max(SAFE_TOP, tr.top - cardH - GAP);
      }

      setCoords({ top: Math.round(top), left: Math.round(left) });
    }, [variant]);

    useLayoutEffect(() => {
      if (!open) {
        setCoords(null);
        return;
      }
      updatePosition();
      window.addEventListener('resize', updatePosition);
      return () => window.removeEventListener('resize', updatePosition);
    }, [open, activeTab, report, engine, showAddDsp, showComponents, updatePosition]);

    useDismissable(open, [triggerRef, cardRef], () => setOpen(false));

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
      void runRefresh(showAddDsp);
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
          label: engine.activePreset || `${engine.dsps.length} DSP${engine.dsps.length > 1 ? 's' : ''}`,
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

    const currentBufferMs =
      outputState.bufferLength > 0
        ? outputState.bufferLength < 50
          ? Math.round(outputState.bufferLength * 1000)
          : Math.round(outputState.bufferLength)
        : 1000;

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

    const pendingPureSteps: string[] = [];
    if (engine.rgSourceMode !== 'none') pendingPureSteps.push('RG Off');
    if (engine.dsps.length > 0) pendingPureSteps.push('Bypass DSP');
    if (!isUnityQuick) pendingPureSteps.push('0 dB');
    const rgStage = report?.stages.find((s) => s.id === 'replaygain');

    const portalTarget = getModalPortalTarget();

    const cardNode =
      open && portalTarget
        ? createPortal(
            <div
              ref={cardRef}
              className="output-popover signal-card"
              role="dialog"
              aria-label="Audio Signal Path and Engine"
              style={
                coords
                  ? { top: `${coords.top}px`, left: `${coords.left}px`, opacity: 1 }
                  : { top: `${SAFE_TOP}px`, left: `${SAFE_EDGE}px`, opacity: 0 }
              }
            >
              <div className="signal-topbar">
                <div className="signal-seg" role="tablist" aria-label="Audio inspector tabs">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'signal'}
                    className={`signal-seg-btn ${activeTab === 'signal' ? 'is-active' : ''}`}
                    onClick={() => setActiveTab('signal')}
                  >
                    <Activity size={12} />
                    <span>Signal</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'engine'}
                    className={`signal-seg-btn ${activeTab === 'engine' ? 'is-active' : ''}`}
                    onClick={() => setActiveTab('engine')}
                  >
                    <SlidersHorizontal size={12} />
                    <span>Engine</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'spectrum'}
                    className={`signal-seg-btn ${activeTab === 'spectrum' ? 'is-active' : ''}`}
                    onClick={() => setActiveTab('spectrum')}
                  >
                    <AudioLines size={12} />
                    <span>Spectrum</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="signal-refresh-btn"
                  onClick={() => void runRefresh(showAddDsp)}
                  title="Refresh live state"
                  aria-label="Refresh live state"
                >
                  <RefreshCw size={13} className={loading ? 'spin-icon' : ''} />
                </button>
              </div>

              {activeTab === 'spectrum' ? (
                <Suspense fallback={<div className="output-empty">Loading FFT analyzer…</div>}>
                  <SpectrumAnalyzer
                    trackPath={playback.track?.path}
                    sampleRate={playback.tech?.sampleRate || playback.track?.sampleRate || 44100}
                    isPlaying={playback.state === 'playing'}
                    onExpand={
                      onOpenStudioAnalyzer
                        ? () => {
                            setOpen(false);
                            onOpenStudioAnalyzer();
                          }
                        : undefined
                    }
                  />
                </Suspense>
              ) : activeTab === 'signal' ? (
                <SignalPathTab
                  report={report}
                  quickTone={quickTone}
                  loading={loading}
                  onOpenEngineTab={() => setActiveTab('engine')}
                  onLockVolume={handleLockVolume}
                />
              ) : (
                <AudioEngineTab
                  playback={playback}
                  engine={engine}
                  rgStageBadge={rgStage?.badge}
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

              <div className="signal-footer">
                {onOpenMetadata && hasTrack && (
                  <button
                    type="button"
                    className="signal-footer-tag-btn"
                    onClick={() => {
                      setOpen(false);
                      onOpenMetadata();
                    }}
                    title="Inspect & edit current track tags"
                  >
                    <Tag size={12} />
                    <span>Tags</span>
                  </button>
                )}
                <button
                  type="button"
                  className="signal-footer-btn"
                  onClick={() => {
                    setOpen(false);
                    void openPreferences();
                  }}
                >
                  <span>Output &amp; DSP Preferences</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>,
            portalTarget,
          )
        : null;

    return (
      <>
        {variant === 'now-playing' ? (
          <button
            ref={triggerRef}
            type="button"
            className={`np-lossless-inline np-signal-trigger ${open ? 'is-open' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen(!open)}
            title="Inspect Signal Path & Audio Engine (ReplayGain / DSP)"
            aria-label="Inspect Signal Path and Audio Engine"
          >
            <LosslessWaveGlyph className={`np-lossless-glyph is-${quickTone}`} width={18} height={12} />
            <span className="np-lossless-tier">{pillLabel}</span>
            {pillMeta && (
              <>
                <span className="np-lossless-sep" aria-hidden="true">·</span>
                <span className="np-lossless-spec">{pillMeta}</span>
              </>
            )}
          </button>
        ) : (
          <button
            ref={triggerRef}
            type="button"
            className={`pb-output-btn ${open ? 'is-open' : ''}`}
            onClick={() => setOpen(!open)}
            disabled={!hasTrack}
            title={
              hasTrack
                ? 'Signal Path & Audio Engine (ReplayGain / DSP)'
                : 'Play a track to inspect Signal Path'
            }
            aria-label="Signal Path and Audio Engine"
          >
            <Activity size={15} />
          </button>
        )}
        {cardNode}
      </>
    );
  },
);

SignalPathPopover.displayName = 'SignalPathPopover';
