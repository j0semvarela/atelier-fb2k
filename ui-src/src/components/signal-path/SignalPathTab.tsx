import React from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
import { classifyAudioDeviceKind, type AudioDeviceKind } from '@/components/OutputDevicePopover';
import { DEFAULT_ICON_STROKE } from '@/components/PlaybackIcons';
import { SignalOutputMeter } from '@/components/signal-path/SignalOutputMeter';
import type { HostOutputEntry, PlaybackSnapshot, VolumeSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
  type OutputBackendKind,
  type PostDspFormat,
  type QuickSignalVerdict,
  type SignalPathReport,
  type SignalVerdictKind,
  type StageIconKind,
} from '@/services/signalPath';
import {
  formatBitrate,
  formatChannels,
  formatSampleRate,
  isDsdCodec,
  isLosslessCodec,
} from '@/utils/format';

export type SignalBusTone = 'pure' | 'enhanced' | 'warn' | 'muted' | 'idle';

export interface SignalBusSegment {
  tone: SignalBusTone;
  dashed: boolean;
}

export interface SignalBusNodeState {
  id: string;
  nodeTone: SignalBusTone;
  isBypassed: boolean;
  isBreakPoint: boolean;
  topSegment: SignalBusSegment | null;
  bottomSegment: SignalBusSegment | null;
}

export interface SignalBusLayout {
  state: 'idle' | 'active';
  isBitPerfect: boolean;
  hasOutputEndpoint: boolean;
  nodes: SignalBusNodeState[];
  outputBridgeSegment: SignalBusSegment | null;
  outputNode: SignalBusNodeState | null;
}

/**
 * Pure deterministic evaluator that derives the static vertical bus semantics
 * strictly from the already-computed `SignalPathReport` snapshot.
 *
 * Rules:
 * - Idle / stopped (no report, `verdict === 'idle'`, or empty stages): returns zero nodes
 *   and zero connectors so no dangling rails render.
 * - Lossless origin starts `pure`; lossy origin starts `muted`.
 * - Bypassed stages (`tone === 'muted'` after origin) attenuate visually with static dashed
 *   pass-through rails and do NOT alter the running signal purity tone.
 * - The bus shifts tone (`enhanced` or `warn`) starting at the exact breakpoint node where
 *   active processing or OS mixer / bit-depth truncation occurs, carrying that tone down
 *   to `Output Hardware`.
 * - On `Bit-Perfect`, the conductor runs cleanly from origin straight into `Output Hardware`.
 */
export function deriveSignalBusLayout(report: SignalPathReport | null): SignalBusLayout {
  if (!report || report.verdict === 'idle' || report.stages.length === 0) {
    return {
      state: 'idle',
      isBitPerfect: false,
      hasOutputEndpoint: false,
      nodes: [],
      outputBridgeSegment: null,
      outputNode: null,
    };
  }

  const pipelineStages = report.stages.filter((s) => s.id !== 'output');
  const outputStage = report.stages.find((s) => s.id === 'output') ?? null;
  const allStages = outputStage ? [...pipelineStages, outputStage] : pipelineStages;

  if (allStages.length === 0) {
    return {
      state: 'idle',
      isBitPerfect: false,
      hasOutputEndpoint: false,
      nodes: [],
      outputBridgeSegment: null,
      outputNode: null,
    };
  }

  let runningTone: SignalBusTone = 'pure';
  const built: SignalBusNodeState[] = [];

  for (let i = 0; i < allStages.length; i++) {
    const stage = allStages[i];
    const isFirst = i === 0;
    const isLast = i === allStages.length - 1;
    const isOutput = stage.id === 'output';
    const isBypassed = !isFirst && !isOutput && stage.tone === 'muted';

    let incomingTone: SignalBusTone = runningTone;
    let nodeTone: SignalBusTone;
    let nextTone: SignalBusTone;
    let isBreakPoint = false;

    if (isFirst) {
      incomingTone = stage.tone === 'muted' ? 'muted' : 'pure';
      nodeTone = incomingTone;
      nextTone = incomingTone;
    } else if (stage.tone === 'warn') {
      isBreakPoint = runningTone !== 'warn';
      nodeTone = 'warn';
      nextTone = 'warn';
    } else if (stage.tone === 'enhanced') {
      isBreakPoint = runningTone === 'pure' || runningTone === 'muted';
      nodeTone = 'enhanced';
      nextTone = runningTone === 'warn' ? 'warn' : 'enhanced';
    } else if (isBypassed) {
      nodeTone = 'muted';
      nextTone = runningTone;
    } else {
      nodeTone = runningTone;
      nextTone = runningTone;
    }

    const topSegment: SignalBusSegment | null = isFirst
      ? null
      : { tone: incomingTone, dashed: isBypassed };
    const bottomSegment: SignalBusSegment | null = isLast
      ? null
      : { tone: nextTone, dashed: isBypassed };

    built.push({
      id: stage.id,
      nodeTone,
      isBypassed,
      isBreakPoint,
      topSegment,
      bottomSegment,
    });

    runningTone = nextTone;
  }

  const nodes = outputStage ? built.slice(0, -1) : built;
  const outputNode = outputStage ? built[built.length - 1] : null;
  const lastPipelineNode = nodes.length > 0 ? nodes[nodes.length - 1] : null;
  const outputBridgeSegment: SignalBusSegment | null =
    outputNode && lastPipelineNode
      ? {
          tone: outputNode.topSegment?.tone ?? lastPipelineNode.bottomSegment?.tone ?? runningTone,
          dashed: Boolean(lastPipelineNode.bottomSegment?.dashed),
        }
      : null;

  return {
    state: 'active',
    isBitPerfect: report.verdict === 'bit-perfect',
    hasOutputEndpoint: Boolean(outputNode),
    nodes,
    outputBridgeSegment,
    outputNode,
  };
}

interface SignalPathTabProps {
  report: SignalPathReport | null;
  playback: PlaybackSnapshot;
  volumeState?: VolumeSnapshot;
  outputState: OutputDeviceState;
  activeOutputEntry?: HostOutputEntry | null;
  quickTone: SignalVerdictKind | QuickSignalVerdict;
  loading: boolean;
  refreshError?: string | null;
  mutating: boolean;
  pendingPureSteps: string[];
  pendingUnsavedDspConfirm?: boolean;
  onPureBitPerfect: () => void;
  onConfirmDspClear?: () => void;
  onCancelDspClear?: () => void;
  onOpenEngineTab: () => void;
  onOpenOutputDevice?: () => void;
  onLockVolume: () => Promise<void>;
  onPostDspFormatChange?: (fmt: PostDspFormat | null) => void;
}

function renderOutputHardwareIcon(deviceKind: AudioDeviceKind, size: number) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: DEFAULT_ICON_STROKE,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: false as const,
  };

  switch (deviceKind) {
    case 'virtual':
      return (
        <svg {...common}>
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="17.5" cy="6.5" r="2.5" />
          <path d="M9 17.5H12.2A2.5 2.5 0 0 0 14.7 15V9A2.5 2.5 0 0 1 17.2 6.5" />
        </svg>
      );
    case 'headphones':
      return (
        <svg {...common}>
          <path d="M4.5 14V12A7.5 7.5 0 0 1 19.5 12V14" />
          <rect x="3.5" y="13.5" width="3.6" height="6" rx="1.6" />
          <rect x="16.9" y="13.5" width="3.6" height="6" rx="1.6" />
        </svg>
      );
    case 'dac':
      return (
        <svg {...common}>
          <rect x="3" y="7.5" width="18" height="9" rx="2.2" />
          <circle cx="15.8" cy="12" r="2" />
          <path d="M6.8 10.6H10.6" />
          <path d="M6.8 13.4H9.4" />
        </svg>
      );
    case 'tv':
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <path d="M8.5 20H15.5" />
          <path d="M12 16.5V20" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="5.5" y="3.2" width="13" height="17.6" rx="2.2" />
          <circle cx="12" cy="8.2" r="1.15" />
          <circle cx="12" cy="14.6" r="2.8" />
        </svg>
      );
  }
}

function renderStageGlyph(
  kind: StageIconKind,
  volume: Pick<VolumeSnapshot, 'isMuted' | 'volume'>,
  outputName: string,
  outputModule: string,
  backendKind: OutputBackendKind,
  compact: boolean,
) {
  const size = compact ? 13 : kind === 'output' ? 14 : 15;
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: DEFAULT_ICON_STROKE,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: false as const,
  };

  switch (kind) {
    case 'source':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2.2" />
          <path d="M8.4 8.4A5.1 5.1 0 0 1 12 6.9" />
        </svg>
      );
    case 'decoder':
      return (
        <svg {...common}>
          <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
          <rect x="10" y="10" width="4" height="4" rx="0.8" />
          <path d="M9.5 3.5V6.5" />
          <path d="M14.5 3.5V6.5" />
          <path d="M9.5 17.5V20.5" />
          <path d="M14.5 17.5V20.5" />
          <path d="M3.5 9.5H6.5" />
          <path d="M3.5 14.5H6.5" />
          <path d="M17.5 9.5H20.5" />
          <path d="M17.5 14.5H20.5" />
        </svg>
      );
    case 'replaygain':
      return (
        <svg {...common}>
          <path d="M5 15.8A7.2 7.2 0 1 1 19 15.8" />
          <path d="M12 15.8L15.4 10.6" />
          <circle cx="12" cy="15.8" r="1.2" />
        </svg>
      );
    case 'dsp':
      return (
        <svg {...common}>
          <path d="M8.5 5V7.7" />
          <path d="M8.5 11.3V19" />
          <circle cx="8.5" cy="9.5" r="1.8" />
          <path d="M15.5 5V12.7" />
          <path d="M15.5 16.3V19" />
          <circle cx="15.5" cy="14.5" r="1.8" />
        </svg>
      );
    case 'volume':
      if (volume.isMuted || volume.volume === 0) {
        return (
          <svg {...common}>
            <path d="M11 6.5L7.2 9.5H4.2V14.5H7.2L11 17.5Z" />
            <path d="M15.5 9.8L20 14.2" />
            <path d="M20 9.8L15.5 14.2" />
          </svg>
        );
      }
      if (volume.volume < 50) {
        return (
          <svg {...common}>
            <path d="M11 6.5L7.2 9.5H4.2V14.5H7.2L11 17.5Z" />
            <path d="M14.8 9.2A4 4 0 0 1 14.8 14.8" />
          </svg>
        );
      }
      return (
        <svg {...common}>
          <path d="M11 6.5L7.2 9.5H4.2V14.5H7.2L11 17.5Z" />
          <path d="M14.8 9.2A4 4 0 0 1 14.8 14.8" />
          <path d="M17.6 6.8A7.4 7.4 0 0 1 17.6 17.2" />
        </svg>
      );
    case 'dither':
      return (
        <svg {...common}>
          <path d="M12 4.5L20 8.5L12 12.5L4 8.5Z" />
          <path d="M4 12.2L12 16.2L20 12.2" />
          <path d="M4 15.8L12 19.8L20 15.8" />
        </svg>
      );
    case 'transport':
      return (
        <svg {...common}>
          <path d="M9 15L15 9" />
          <path d="M11.2 7.2L12.6 5.8A3.2 3.2 0 0 1 17.2 10.4L15.8 11.8" />
          <path d="M12.8 16.8L11.4 18.2A3.2 3.2 0 0 1 6.8 13.6L8.2 12.2" />
        </svg>
      );
    case 'output': {
      const hint = backendKind === 'null' ? 'virtual' : outputModule;
      const deviceKind = classifyAudioDeviceKind(outputName, hint);
      return renderOutputHardwareIcon(deviceKind, size);
    }
  }
}

export const SignalPathTab: React.FC<SignalPathTabProps> = React.memo(
  ({
    report,
    playback,
    volumeState,
    outputState,
    activeOutputEntry,
    quickTone,
    loading,
    refreshError,
    mutating,
    pendingPureSteps,
    pendingUnsavedDspConfirm,
    onPureBitPerfect,
    onConfirmDspClear,
    onCancelDspClear,
    onOpenEngineTab,
    onOpenOutputDevice,
    onLockVolume,
    onPostDspFormatChange,
  }) => {
    const verdict = report ? report.verdict : quickTone === 'unverified' ? 'idle' : quickTone;
    const effectiveVolume = volumeState ?? playback;
    const sourceStage = report?.stages.find((s) => s.id === 'source');
    const outputStage = report?.stages.find((s) => s.id === 'output') ?? null;
    const pipelineStages = report ? report.stages.filter((s) => s.id !== 'output') : [];
    const isHiResSource = sourceStage?.badge === 'Hi-Res' || sourceStage?.badge === 'DSD';

    const busLayout = deriveSignalBusLayout(report);
    const busNodeById = new Map<string, SignalBusNodeState>();
    for (const node of busLayout.nodes) {
      busNodeById.set(node.id, node);
    }
    const outputBusNode = busLayout.outputNode;

    const track = playback.track;
    const tech = playback.tech;
    const codec = (tech?.codec || track?.codec || '').toUpperCase();
    const encoding = tech?.encoding;
    const sr = tech?.sampleRate || track?.sampleRate || 0;
    const bps = tech?.bitDepth || 0;
    const bitrate = tech?.bitrate || track?.bitrate || 0;
    const channels = tech?.channels || track?.channels || 0;
    const isDsd = isDsdCodec(codec);
    const isLossless = Boolean(track && isLosslessCodec(codec, encoding));

    const outputDeviceLabel = outputState.currentDeviceName || outputState.currentOutputName;
    const backendKind = classifyOutputBackend(
      outputState.currentOutputModule,
      outputDeviceLabel,
      activeOutputEntry,
    );
    const drChip = report?.telemetryChips.find((c) => /^DR\d+$/i.test(c.label));
    const hasWarnChip = Boolean(report?.telemetryChips.some((c) => c.warn));
    const nyquistKhz = !isDsd && sr > 0 ? `${(sr / 2000).toFixed(1)} kHz` : '';

    const dacMetrics: Array<{ label: string; value: string; tone?: 'hires' | 'warn' }> = [];
    if (track) {
      const fmtVal = [codec, isDsd ? '1-bit' : bps > 0 ? `${bps}-bit` : '']
        .filter(Boolean)
        .join(' ');
      if (fmtVal) {
        dacMetrics.push({
          label: 'Format',
          value: fmtVal,
          tone: hasWarnChip ? 'warn' : isHiResSource ? 'hires' : undefined,
        });
      }
      if (sr > 0) {
        dacMetrics.push({ label: 'Rate', value: formatSampleRate(sr) });
      }
      if (bitrate > 0) {
        dacMetrics.push({ label: 'Bitrate', value: formatBitrate(bitrate) });
      }
      if (drChip) {
        dacMetrics.push({ label: 'Dynamics', value: drChip.label });
      } else if (nyquistKhz) {
        dacMetrics.push({ label: 'Nyquist', value: nyquistKhz });
      } else if (channels > 0) {
        dacMetrics.push({ label: 'Channels', value: formatChannels(channels) });
      }
    }

    return (
      <div
        className={`signal-pane ${busLayout.state === 'idle' ? 'is-idle' : 'is-active'}`}
        data-bus-state={busLayout.state}
        data-verdict={verdict}
      >
        <div className="signal-hero">
          <div className="signal-hero-head">
            <div className={`signal-kicker is-${verdict} ${isHiResSource ? 'is-hires' : ''}`}>
              <span className="signal-kicker-dot" aria-hidden="true" />
              {isLossless && (
                <LosslessWaveGlyph className="signal-kicker-glyph" width={17} height={10} />
              )}
              <span>Signal Path</span>
            </div>
          </div>

          <h2 className="signal-hero-title">
            {report?.verdictTitle ||
              (refreshError ? 'Telemetry Unavailable' : 'Inspecting Signal Path…')}
          </h2>

          {report?.verdictSubtitle && <p className="signal-hero-sub">{report.verdictSubtitle}</p>}

          {dacMetrics.length > 0 && (
            <dl className="signal-dac-strip" aria-label="Stream specifications">
              {dacMetrics.map((metric) => (
                <div key={metric.label} className="signal-dac-cell">
                  <dt className="signal-dac-label">{metric.label}</dt>
                  <dd
                    className={`signal-dac-value ${metric.tone ? `is-${metric.tone}` : ''}`}
                    title={`${metric.label}: ${metric.value}`}
                  >
                    {metric.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {report && pendingPureSteps.length > 0 && (
            <>
              <button
                type="button"
                className="signal-pure-link"
                disabled={mutating}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onPureBitPerfect}
              >
                <ShieldCheck size={13} strokeWidth={DEFAULT_ICON_STROKE} aria-hidden="true" />
                <span>Restore Bit-Perfect</span>
                <span className="signal-pure-hint">{pendingPureSteps.join(' · ')}</span>
              </button>
              {pendingUnsavedDspConfirm && onConfirmDspClear && onCancelDspClear && (
                <div className="engine-confirm-bar" role="alert">
                  <p className="engine-confirm-text">
                    Active DSP chain has no saved preset. Clearing it will discard custom DSP
                    parameters and cannot be restored via SDK.
                  </p>
                  <div className="engine-confirm-actions">
                    <button
                      type="button"
                      className="engine-confirm-btn is-danger"
                      disabled={mutating}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onConfirmDspClear}
                    >
                      Clear DSP &amp; Continue
                    </button>
                    <button
                      type="button"
                      className="engine-confirm-btn"
                      disabled={mutating}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onCancelDspClear}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="signal-rows">
          {refreshError && report && pipelineStages.length > 0 && (
            <div className="signal-refresh-error output-empty" role="alert">
              {refreshError}
            </div>
          )}
          {!report || busLayout.state === 'idle' || pipelineStages.length === 0 ? (
            <div
              className="output-empty signal-idle-note"
              role={refreshError ? 'alert' : undefined}
            >
              {loading
                ? 'Analyzing audio pipeline…'
                : refreshError
                  ? refreshError
                  : track
                    ? 'Waiting for audio pipeline telemetry…'
                    : 'Start playing a track to inspect Signal Path'}
            </div>
          ) : (
            pipelineStages.map((stage, idx) => {
              const opensEngine = stage.target === 'engine';
              const opensOutput = stage.target === 'output' && Boolean(onOpenOutputDevice);
              const isInteractive = opensEngine || opensOutput;
              const isFirst = idx === 0;
              const isLastPipeline = idx === pipelineStages.length - 1;
              const busNode = busNodeById.get(stage.id);
              const isBypassed = busNode ? busNode.isBypassed : stage.tone === 'muted' && idx > 0;
              const isBreakPoint = Boolean(busNode?.isBreakPoint);
              const handleRowClick = opensEngine
                ? onOpenEngineTab
                : opensOutput
                  ? onOpenOutputDevice
                  : undefined;

              const isSourceHiRes =
                stage.id === 'source' && (stage.badge === 'Hi-Res' || stage.badge === 'DSD');
              const stageToneClass = isSourceHiRes ? 'tone-hires' : `tone-${stage.tone}`;
              const topSeg = busNode?.topSegment;
              const botSeg = busNode?.bottomSegment;

              return (
                <div
                  key={stage.id}
                  role={isInteractive ? 'button' : undefined}
                  tabIndex={isInteractive ? 0 : undefined}
                  className={[
                    'signal-row',
                    isInteractive ? 'is-interactive' : '',
                    isBypassed ? 'is-bypassed' : '',
                    isBreakPoint ? 'is-breakpoint' : '',
                    isFirst ? 'is-first' : '',
                    isLastPipeline && !outputBusNode ? 'is-last' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-stage-id={stage.id}
                  data-bus-tone={busNode?.nodeTone ?? stage.tone}
                  data-bus-top={topSeg ? topSeg.tone : 'none'}
                  data-bus-bottom={botSeg ? botSeg.tone : 'none'}
                  data-bus-dashed={botSeg?.dashed || topSeg?.dashed ? 'true' : 'false'}
                  data-breakpoint={isBreakPoint ? 'true' : 'false'}
                  data-bypassed={isBypassed ? 'true' : 'false'}
                  onClick={handleRowClick}
                  onKeyDown={
                    handleRowClick
                      ? (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleRowClick();
                          }
                        }
                      : undefined
                  }
                  title={
                    isBypassed
                      ? `${stage.subtitle}${opensEngine ? ' · Configure in Audio Engine' : ''}`
                      : opensEngine
                        ? 'Configure in Audio Engine'
                        : opensOutput
                          ? 'Switch audio output device'
                          : undefined
                  }
                >
                  <div className="signal-rail-col" aria-hidden="true">
                    {topSeg && (
                      <span
                        className={`signal-bus-seg is-top tone-${topSeg.tone} ${topSeg.dashed ? 'is-dashed' : ''}`}
                      />
                    )}
                    <span
                      className={`signal-stage-glyph ${stageToneClass} ${isBreakPoint ? 'is-node-ring' : ''}`}
                    >
                      {renderStageGlyph(
                        stage.icon,
                        effectiveVolume,
                        outputDeviceLabel,
                        outputState.currentOutputModule,
                        backendKind,
                        isBypassed,
                      )}
                    </span>
                    {botSeg && (
                      <span
                        className={`signal-bus-seg is-bottom tone-${botSeg.tone} ${botSeg.dashed ? 'is-dashed' : ''}`}
                      />
                    )}
                  </div>

                  <div className="signal-row-main">
                    <div className="signal-row-label">{stage.label}</div>
                    {!isBypassed && (
                      <div className="signal-row-sub" title={stage.subtitle}>
                        {stage.subtitle}
                      </div>
                    )}
                  </div>

                  <div className="signal-row-right">
                    {stage.action === 'lock-volume' ? (
                      <button
                        type="button"
                        className="signal-lock-link"
                        disabled={mutating}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onLockVolume();
                        }}
                        title="Set volume to 0.00 dB (Bit-Perfect)"
                      >
                        Lock 0 dB
                      </button>
                    ) : (
                      <span className={`signal-row-status ${stageToneClass}`}>{stage.badge}</span>
                    )}
                    <span className="signal-row-chevron-slot" aria-hidden="true">
                      {isInteractive && (
                        <ChevronRight
                          size={13}
                          strokeWidth={DEFAULT_ICON_STROKE}
                          className="signal-row-chevron"
                        />
                      )}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Hardware Endpoint Closing Dock + Live Stereo Output Level */}
        {outputStage && outputBusNode && busLayout.state === 'active' && (
          <div className="signal-output-dock">
            <div className="signal-output-head">
              {busLayout.outputBridgeSegment && (
                <span
                  className={`signal-bus-bridge tone-${busLayout.outputBridgeSegment.tone} ${busLayout.outputBridgeSegment.dashed ? 'is-dashed' : ''}`}
                  aria-hidden="true"
                />
              )}
              <span className="signal-output-head-label">Output Hardware</span>
              <span className="signal-output-head-rule" aria-hidden="true" />
            </div>
            <div
              role={onOpenOutputDevice ? 'button' : undefined}
              tabIndex={onOpenOutputDevice ? 0 : undefined}
              className={`signal-row signal-output-endpoint is-last ${outputBusNode.isBreakPoint ? 'is-breakpoint' : ''} ${onOpenOutputDevice ? 'is-interactive' : ''}`}
              data-stage-id="output"
              data-bus-tone={outputBusNode.nodeTone}
              data-bus-top={outputBusNode.topSegment?.tone ?? 'none'}
              data-bus-bottom="none"
              data-breakpoint={outputBusNode.isBreakPoint ? 'true' : 'false'}
              onClick={onOpenOutputDevice}
              onKeyDown={
                onOpenOutputDevice
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenOutputDevice();
                      }
                    }
                  : undefined
              }
              title={onOpenOutputDevice ? 'Switch audio output device' : undefined}
            >
              <div className="signal-rail-col" aria-hidden="true">
                {outputBusNode.topSegment && (
                  <span
                    className={`signal-bus-seg is-top tone-${outputBusNode.topSegment.tone} ${outputBusNode.topSegment.dashed ? 'is-dashed' : ''}`}
                  />
                )}
                <span className={`signal-stage-glyph is-terminal tone-${outputBusNode.nodeTone}`}>
                  {renderStageGlyph(
                    'output',
                    effectiveVolume,
                    outputDeviceLabel,
                    outputState.currentOutputModule,
                    backendKind,
                    false,
                  )}
                </span>
              </div>

              <div className="signal-row-main">
                <div className="signal-row-label" title={outputStage.label}>
                  {outputStage.label}
                </div>
                <div className="signal-row-sub" title={outputStage.subtitle}>
                  {outputStage.subtitle}
                </div>
              </div>

              <div className="signal-row-right">
                <span className={`signal-row-status tone-${outputStage.tone}`}>
                  {outputStage.badge}
                </span>
                <span className="signal-row-chevron-slot" aria-hidden="true">
                  {onOpenOutputDevice && (
                    <ChevronRight
                      size={13}
                      strokeWidth={DEFAULT_ICON_STROKE}
                      className="signal-row-chevron"
                    />
                  )}
                </span>
              </div>
            </div>

            <SignalOutputMeter
              isPlaying={playback.state === 'playing'}
              sampleRate={sr}
              trackPath={track?.path}
              trackSubsong={track?.subsong}
              onPostDspFormatChange={onPostDspFormatChange}
            />
          </div>
        )}
      </div>
    );
  },
);

SignalPathTab.displayName = 'SignalPathTab';
