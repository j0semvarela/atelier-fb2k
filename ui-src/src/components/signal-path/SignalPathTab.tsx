import React from 'react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { classifyAudioDeviceKind, type AudioDeviceKind } from '@/components/OutputDevicePopover';
import { DEFAULT_ICON_STROKE } from '@/components/PlaybackIcons';
import { SignalOutputMeter } from '@/components/signal-path/SignalOutputMeter';
import type { HostOutputEntry, PlaybackSnapshot, VolumeSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  classifyOutputBackend,
  type PostDspFormat,
  type QuickSignalVerdict,
  type SignalPathReport,
  type SignalPathStage,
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

export type SignalMatrixKey = 'replayGain' | 'dsp' | 'volume' | 'bitDepth';

export interface SignalMatrixQuadrant {
  key: SignalMatrixKey;
  stageId: string;
  label: string;
  subtitle: string;
  badge: string;
  tone: SignalBusTone;
  isActive: boolean;
  isBypassed: boolean;
  target?: 'engine' | 'output';
  action?: 'lock-volume';
  icon: StageIconKind;
  detailTitle?: string;
}

export interface SignalSpineSegments {
  sourceToMatrix: SignalBusTone | null;
  matrixToOutput: SignalBusTone | null;
  outputToHardware: SignalBusTone | null;
}

export interface SignalSchematic {
  state: 'idle' | 'active';
  isBitPerfect: boolean;
  source: SignalPathStage | null;
  decoder: SignalPathStage | null;
  matrix: SignalMatrixQuadrant[];
  extraStages: SignalPathStage[];
  output: SignalPathStage | null;
  hardware: SignalPathStage | null;
  sourceTone: SignalBusTone;
  matrixTone: SignalBusTone;
  outputTone: SignalBusTone;
  hardwareTone: SignalBusTone;
  outputIsBreakPoint: boolean;
  spineSegments: SignalSpineSegments;
}

function stageToneToBusTone(tone: SignalPathStage['tone'] | undefined): SignalBusTone {
  if (tone === 'warn') return 'warn';
  if (tone === 'enhanced') return 'enhanced';
  if (tone === 'muted') return 'muted';
  return 'pure';
}

function consolidateDspStages(dspStages: SignalPathStage[]): SignalPathStage | null {
  if (dspStages.length === 0) return null;
  if (dspStages.length === 1) {
    const single = dspStages[0];
    return {
      ...single,
      id: single.id === 'dsp' ? 'dsp' : single.id,
      label: single.id === 'dsp' ? 'DSP Chain' : single.label,
    };
  }
  const hasWarn = dspStages.some((s) => s.tone === 'warn');
  const names = dspStages.map((s) => s.label.replace(/^DSP\s+\d+\s*·\s*/i, '')).join(' · ');
  return {
    id: 'dsp',
    icon: 'dsp',
    label: 'DSP Chain',
    subtitle: names,
    badge: `${dspStages.length} Active`,
    tone: hasWarn ? 'warn' : 'enhanced',
    target: 'engine',
  };
}

/**
 * Pure deterministic evaluator that transforms `SignalPathReport` into the
 * OLED DAC architectural schematic model:
 * - Zone 1 (DAC Display): absorbs `decoder` into the technical micro-line.
 * - Zone 2 (Static spine + 2x2 cross matrix + fallback extras): maps
 *   `replaygain`, `dsp`/`dsp-*`, `volume`, and `dither` into 4 fixed quadrants;
 *   any unexpected stage emitted in `report.stages` is preserved verbatim in
 *   `extraStages` so no stage or interactive action is ever dropped.
 * - `idle` / stopped returns zero connectors and empty matrix/hardware nodes.
 */
export function deriveSignalSchematic(report: SignalPathReport | null): SignalSchematic {
  if (!report || report.verdict === 'idle' || report.stages.length === 0) {
    return {
      state: 'idle',
      isBitPerfect: false,
      source: null,
      decoder: null,
      matrix: [],
      extraStages: [],
      output: null,
      hardware: null,
      sourceTone: 'idle',
      matrixTone: 'idle',
      outputTone: 'idle',
      hardwareTone: 'idle',
      outputIsBreakPoint: false,
      spineSegments: {
        sourceToMatrix: null,
        matrixToOutput: null,
        outputToHardware: null,
      },
    };
  }

  let source: SignalPathStage | null = null;
  let decoder: SignalPathStage | null = null;
  let rgStage: SignalPathStage | null = null;
  const dspStages: SignalPathStage[] = [];
  let volumeStage: SignalPathStage | null = null;
  let bitDepthStage: SignalPathStage | null = null;
  let output: SignalPathStage | null = null;
  let hardware: SignalPathStage | null = null;
  const extraStages: SignalPathStage[] = [];

  for (const stage of report.stages) {
    if (stage.id === 'source') {
      source = stage;
    } else if (stage.id === 'decoder') {
      decoder = stage;
    } else if (stage.id === 'replaygain') {
      rgStage = stage;
    } else if (stage.id === 'dsp' || stage.id.startsWith('dsp-')) {
      dspStages.push(stage);
    } else if (stage.id === 'volume') {
      volumeStage = stage;
    } else if (stage.id === 'dither') {
      bitDepthStage = stage;
    } else if (stage.id === 'transport') {
      output = stage;
    } else if (stage.id === 'output') {
      hardware = stage;
    } else {
      extraStages.push(stage);
    }
  }

  const dspConsolidated = consolidateDspStages(dspStages);

  const buildQuadrant = (
    key: SignalMatrixKey,
    stage: SignalPathStage | null,
    fallbackLabel: string,
    fallbackIcon: StageIconKind,
  ): SignalMatrixQuadrant => {
    if (!stage) {
      return {
        key,
        stageId: key === 'bitDepth' ? 'dither' : key === 'replayGain' ? 'replaygain' : key,
        label: fallbackLabel,
        subtitle: 'Inactive',
        badge: 'Off',
        tone: 'muted',
        isActive: false,
        isBypassed: true,
        icon: fallbackIcon,
      };
    }

    const busTone = stageToneToBusTone(stage.tone);
    const isBypassed = stage.tone === 'muted';
    const isActive = stage.tone === 'enhanced' || stage.tone === 'warn';

    return {
      key,
      stageId: stage.id,
      label: fallbackLabel,
      subtitle: stage.subtitle,
      badge: stage.badge,
      tone: busTone,
      isActive,
      isBypassed,
      target: stage.target,
      action: stage.action,
      icon: stage.icon,
      detailTitle:
        key === 'dsp' && dspStages.length > 0
          ? dspStages.map((d) => `${d.label}: ${d.subtitle}`).join(' | ')
          : stage.subtitle,
    };
  };

  const matrix: SignalMatrixQuadrant[] = [
    buildQuadrant('replayGain', rgStage, 'ReplayGain', 'replaygain'),
    buildQuadrant('dsp', dspConsolidated, 'DSP Chain', 'dsp'),
    buildQuadrant('volume', volumeStage, 'Volume & Fades', 'volume'),
    buildQuadrant('bitDepth', bitDepthStage, 'Bit-Depth & Dither', 'dither'),
  ];

  // Propagate signal purity tone down the static spine
  const sourceTone: SignalBusTone = source?.tone === 'muted' ? 'muted' : 'pure';
  let runningTone: SignalBusTone = sourceTone;

  const processingItems: Array<{ tone: SignalBusTone }> = [
    ...matrix.map((q) => ({ tone: q.tone })),
    ...extraStages.map((s) => ({ tone: stageToneToBusTone(s.tone) })),
  ];

  if (processingItems.some((p) => p.tone === 'warn')) {
    runningTone = 'warn';
  } else if (processingItems.some((p) => p.tone === 'enhanced')) {
    runningTone = 'enhanced';
  }
  const matrixTone = runningTone;

  let outputTone: SignalBusTone = runningTone;
  let outputIsBreakPoint = false;
  if (output) {
    if (output.tone === 'warn') {
      outputIsBreakPoint = runningTone !== 'warn';
      outputTone = 'warn';
      runningTone = 'warn';
    } else if (output.tone === 'enhanced') {
      outputIsBreakPoint = runningTone === 'pure' || runningTone === 'muted';
      outputTone = runningTone === 'warn' ? 'warn' : 'enhanced';
      runningTone = outputTone;
    }
  }

  let hardwareTone: SignalBusTone = runningTone;
  if (hardware?.tone === 'warn') {
    hardwareTone = 'warn';
  }

  const hasMatrix = matrix.length > 0 || extraStages.length > 0;
  const spineSegments: SignalSpineSegments = {
    sourceToMatrix: source && (hasMatrix || output || hardware) ? sourceTone : null,
    matrixToOutput: hasMatrix && (output || hardware) ? matrixTone : null,
    outputToHardware: output && hardware ? outputTone : null,
  };

  return {
    state: 'active',
    isBitPerfect: report.verdict === 'bit-perfect',
    source,
    decoder,
    matrix,
    extraStages,
    output,
    hardware,
    sourceTone,
    matrixTone,
    outputTone,
    hardwareTone,
    outputIsBreakPoint,
    spineSegments,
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

function splitRateAndUnit(sampleRate: number): { value: string; unit: string } {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { value: '—', unit: 'kHz' };
  }
  const formatted = formatSampleRate(sampleRate);
  const parts = formatted.trim().split(/\s+/);
  if (parts.length >= 2) {
    return { value: parts[0], unit: parts.slice(1).join(' ') };
  }
  return { value: formatted, unit: '' };
}

function buildEngineMicroLabel(decoder: SignalPathStage | null, isDsd: boolean): string {
  if (!decoder) return '';
  if (isDsd) return 'DSD engine';
  if (/64-bit/i.test(decoder.badge)) return '64-bit engine';
  if (/32-bit/i.test(decoder.badge)) return '32-bit engine';
  return decoder.badge ? `${decoder.badge} engine` : 'Core engine';
}

export const SignalPathTab: React.FC<SignalPathTabProps> = React.memo(
  ({
    report,
    playback,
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
    const schematic = deriveSignalSchematic(report);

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
    const hardwareHint = backendKind === 'null' ? 'virtual' : outputState.currentOutputModule;
    const deviceKind = classifyAudioDeviceKind(outputDeviceLabel, hardwareHint);

    const rateDisplay = track ? splitRateAndUnit(sr) : { value: '—', unit: 'kHz' };
    const formatParts: string[] = [];
    if (track) {
      if (isDsd) formatParts.push('1-bit');
      else if (bps > 0) formatParts.push(`${bps}-bit`);
      if (codec) formatParts.push(codec);
    }
    const formatLine = formatParts.join(' · ');

    const drChip = report?.telemetryChips.find((c) => /^DR\d+$/i.test(c.label));
    const hasWarnChip = Boolean(report?.telemetryChips.some((c) => c.warn));
    const nyquistKhz = !isDsd && sr > 0 ? `Nyquist ${(sr / 2000).toFixed(1)} kHz` : '';
    const engineMicro = buildEngineMicroLabel(schematic.decoder, isDsd);

    const microMetaParts: Array<{ key: string; text: string }> = [];
    if (track) {
      if (bitrate > 0) microMetaParts.push({ key: 'bitrate', text: formatBitrate(bitrate) });
      if (drChip) microMetaParts.push({ key: 'dr', text: drChip.label });
      if (nyquistKhz) microMetaParts.push({ key: 'nyquist', text: nyquistKhz });
      else if (channels > 0 && !isDsd)
        microMetaParts.push({ key: 'channels', text: formatChannels(channels) });
      if (engineMicro) microMetaParts.push({ key: 'engine', text: engineMicro });
    }

    const verdictDotClass =
      verdict === 'bit-perfect'
        ? 'is-solid is-bit-perfect'
        : verdict === 'os-mixer' || verdict === 'bit-truncated'
          ? 'is-hollow is-warn'
          : verdict === 'enhanced'
            ? 'is-hollow is-enhanced'
            : 'is-hollow is-calm';

    const verdictTitle =
      report?.verdictTitle ||
      (refreshError ? 'Telemetry Unavailable' : track ? 'Inspecting Signal Path…' : 'Idle');

    const handleStageAction = (target?: 'engine' | 'output') => {
      if (target === 'engine') {
        onOpenEngineTab();
      } else if (target === 'output' && onOpenOutputDevice) {
        onOpenOutputDevice();
      }
    };

    const outputInteractive = Boolean(schematic.output?.target === 'output' && onOpenOutputDevice);
    const hardwareInteractive = Boolean(onOpenOutputDevice);

    return (
      <div
        className={`signal-pane ${schematic.state === 'idle' ? 'is-idle' : 'is-active'}`}
        data-bus-state={schematic.state}
        data-verdict={verdict}
      >
        {/* Zone 1: OLED DAC Display */}
        <header className="signal-dac-display">
          <div className="signal-verdict-row">
            <span className={`signal-verdict-dot ${verdictDotClass}`} aria-hidden="true" />
            <h2
              className={`signal-verdict-title is-${verdict}`}
              data-lossless={isLossless ? 'true' : 'false'}
            >
              {verdictTitle}
            </h2>
          </div>

          <div className="signal-rate-hero">
            <div className="signal-rate-readout" aria-label={`Sample rate ${formatSampleRate(sr)}`}>
              <span className="signal-rate-value">{rateDisplay.value}</span>
              {rateDisplay.unit && <span className="signal-rate-unit">{rateDisplay.unit}</span>}
            </div>
            {formatLine && (
              <span className={`signal-format-spec ${hasWarnChip ? 'is-warn' : ''}`}>
                {formatLine}
              </span>
            )}
          </div>

          {microMetaParts.length > 0 && (
            <p className="signal-micro-meta" title={schematic.decoder?.subtitle}>
              {microMetaParts.map((part, idx) => (
                <React.Fragment key={part.key}>
                  {idx > 0 && (
                    <span className="signal-micro-sep" aria-hidden="true">
                      {' · '}
                    </span>
                  )}
                  <span>{part.text}</span>
                </React.Fragment>
              ))}
            </p>
          )}

          {report?.verdictSubtitle && verdict !== 'bit-perfect' && (
            <p className={`signal-verdict-sub is-${verdict}`}>{report.verdictSubtitle}</p>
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
        </header>

        {/* Zone 2: Architectural Flow + 2x2 Cross Matrix + Output Hardware */}
        <section className="signal-schematic" aria-label="Signal path architecture">
          {refreshError && report && schematic.state === 'active' && (
            <div className="signal-refresh-error output-empty" role="alert">
              {refreshError}
            </div>
          )}

          {schematic.state === 'idle' || !report ? (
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
            <>
              {/* SOURCE node */}
              {schematic.source && (
                <div
                  className="signal-node signal-node-source"
                  data-stage-id="source"
                  data-bus-tone={schematic.sourceTone}
                >
                  <div className="signal-node-head">
                    <span className="signal-node-kicker">Source</span>
                    <span className={`signal-node-badge tone-${schematic.sourceTone}`}>
                      {schematic.source.badge}
                    </span>
                  </div>
                  <div className="signal-node-title" title={schematic.source.label}>
                    {schematic.source.label}
                  </div>
                  <div className="signal-node-sub" title={schematic.source.subtitle}>
                    {schematic.source.subtitle}
                  </div>
                </div>
              )}

              {/* Static central spine: SOURCE -> MATRIX */}
              {schematic.spineSegments.sourceToMatrix && (
                <div
                  className={`signal-spine signal-bus-seg tone-${schematic.spineSegments.sourceToMatrix}`}
                  aria-hidden="true"
                />
              )}

              {/* 2x2 Processing Cross Matrix (zero outer border, internal hairline cross only) */}
              <div className="signal-matrix" role="group" aria-label="Processing stages">
                {schematic.matrix.map((quad) => {
                  const isInteractive = Boolean(
                    quad.target === 'engine' || (quad.target === 'output' && onOpenOutputDevice),
                  );
                  const hasLockAction = quad.action === 'lock-volume';
                  const openHandler = isInteractive
                    ? () => handleStageAction(quad.target)
                    : undefined;

                  return (
                    <div
                      key={quad.key}
                      role={isInteractive ? 'button' : undefined}
                      tabIndex={isInteractive ? 0 : undefined}
                      className={[
                        'signal-matrix-cell',
                        `is-quad-${quad.key}`,
                        isInteractive ? 'is-interactive' : '',
                        quad.isActive ? 'is-active' : '',
                        quad.isBypassed ? 'is-bypassed' : '',
                        quad.tone === 'warn' ? 'is-warn' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-stage-id={quad.stageId}
                      data-matrix-key={quad.key}
                      data-bus-tone={quad.tone}
                      data-active={quad.isActive ? 'true' : 'false'}
                      data-bypassed={quad.isBypassed ? 'true' : 'false'}
                      onClick={openHandler}
                      onKeyDown={
                        openHandler
                          ? (e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openHandler();
                              }
                            }
                          : undefined
                      }
                      title={
                        quad.detailTitle
                          ? `${quad.detailTitle}${isInteractive && quad.target === 'engine' ? ' · Configure in Audio Engine' : ''}`
                          : undefined
                      }
                    >
                      <div className="signal-matrix-head">
                        <span className="signal-matrix-label">{quad.label}</span>
                        {isInteractive && (
                          <ChevronRight
                            size={12}
                            strokeWidth={DEFAULT_ICON_STROKE}
                            className="signal-matrix-chevron"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="signal-matrix-value-row">
                        {hasLockAction ? (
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
                          <span className={`signal-matrix-value tone-${quad.tone}`}>
                            {quad.badge}
                          </span>
                        )}
                      </div>

                      <div className="signal-matrix-sub" title={quad.subtitle}>
                        {quad.subtitle}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Fallback extra stages outside the 4 base quadrants */}
              {schematic.extraStages.length > 0 && (
                <div className="signal-extra-stages" role="group" aria-label="Additional stages">
                  {schematic.extraStages.map((stage) => {
                    const isInteractive = Boolean(
                      stage.target === 'engine' ||
                      (stage.target === 'output' && onOpenOutputDevice),
                    );
                    const openHandler = isInteractive
                      ? () => handleStageAction(stage.target)
                      : undefined;
                    const busTone = stageToneToBusTone(stage.tone);

                    return (
                      <div
                        key={stage.id}
                        role={isInteractive ? 'button' : undefined}
                        tabIndex={isInteractive ? 0 : undefined}
                        className={[
                          'signal-extra-row',
                          isInteractive ? 'is-interactive' : '',
                          stage.tone === 'muted' ? 'is-bypassed' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        data-stage-id={stage.id}
                        data-bus-tone={busTone}
                        onClick={openHandler}
                        onKeyDown={
                          openHandler
                            ? (e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openHandler();
                                }
                              }
                            : undefined
                        }
                      >
                        <div className="signal-extra-main">
                          <div className="signal-extra-label" title={stage.label}>
                            {stage.label}
                          </div>
                          <div className="signal-extra-sub" title={stage.subtitle}>
                            {stage.subtitle}
                          </div>
                        </div>
                        <div className="signal-extra-right">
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
                            <span className={`signal-node-badge tone-${busTone}`}>
                              {stage.badge}
                            </span>
                          )}
                          {isInteractive && (
                            <ChevronRight
                              size={12}
                              strokeWidth={DEFAULT_ICON_STROKE}
                              className="signal-matrix-chevron"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Static central spine: MATRIX -> OUTPUT */}
              {schematic.spineSegments.matrixToOutput && (
                <div
                  className={`signal-spine signal-bus-seg tone-${schematic.spineSegments.matrixToOutput}`}
                  aria-hidden="true"
                />
              )}

              {/* OUTPUT transport node */}
              {schematic.output && (
                <div
                  role={outputInteractive ? 'button' : undefined}
                  tabIndex={outputInteractive ? 0 : undefined}
                  className={`signal-node signal-node-output ${outputInteractive ? 'is-interactive' : ''} ${schematic.outputIsBreakPoint ? 'is-breakpoint' : ''}`}
                  data-stage-id="transport"
                  data-bus-tone={schematic.outputTone}
                  data-bus-top={schematic.spineSegments.matrixToOutput ?? 'none'}
                  data-bus-bottom={schematic.spineSegments.outputToHardware ?? 'none'}
                  data-breakpoint={schematic.outputIsBreakPoint ? 'true' : 'false'}
                  onClick={outputInteractive ? onOpenOutputDevice : undefined}
                  onKeyDown={
                    outputInteractive && onOpenOutputDevice
                      ? (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenOutputDevice();
                          }
                        }
                      : undefined
                  }
                  title={outputInteractive ? 'Switch audio output device' : undefined}
                >
                  <div className="signal-node-head">
                    <span className="signal-node-kicker">Output</span>
                    <span className="signal-node-head-right">
                      <span className={`signal-node-badge tone-${schematic.outputTone}`}>
                        {schematic.output.badge}
                      </span>
                      {outputInteractive && (
                        <ChevronRight
                          size={12}
                          strokeWidth={DEFAULT_ICON_STROKE}
                          className="signal-matrix-chevron"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </div>
                  <div className="signal-node-title" title={schematic.output.label}>
                    {schematic.output.label}
                  </div>
                  <div className="signal-node-sub" title={schematic.output.subtitle}>
                    {schematic.output.subtitle}
                  </div>
                </div>
              )}

              {/* Static central spine bridge: OUTPUT -> HARDWARE */}
              {schematic.spineSegments.outputToHardware && (
                <div
                  className={`signal-spine signal-bus-bridge tone-${schematic.spineSegments.outputToHardware}`}
                  aria-hidden="true"
                />
              )}

              {/* Terminal Node: Output Hardware */}
              {schematic.hardware && (
                <div
                  role={hardwareInteractive ? 'button' : undefined}
                  tabIndex={hardwareInteractive ? 0 : undefined}
                  className={`signal-hardware-node ${hardwareInteractive ? 'is-interactive' : ''} tone-${schematic.hardwareTone}`}
                  data-stage-id="output"
                  data-bus-tone={schematic.hardwareTone}
                  data-bus-top={schematic.spineSegments.outputToHardware ?? 'none'}
                  data-bus-bottom="none"
                  onClick={hardwareInteractive ? onOpenOutputDevice : undefined}
                  onKeyDown={
                    hardwareInteractive && onOpenOutputDevice
                      ? (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenOutputDevice();
                          }
                        }
                      : undefined
                  }
                  title={hardwareInteractive ? 'Switch audio output device' : undefined}
                >
                  <span className="signal-hardware-icon" data-device-kind={deviceKind}>
                    {renderOutputHardwareIcon(deviceKind, 15)}
                  </span>
                  <div className="signal-hardware-main">
                    <div className="signal-hardware-kicker">Output Hardware</div>
                    <div className="signal-hardware-label" title={schematic.hardware.label}>
                      {schematic.hardware.label}
                    </div>
                    <div className="signal-hardware-sub" title={schematic.hardware.subtitle}>
                      {schematic.hardware.subtitle}
                    </div>
                  </div>
                  <div className="signal-hardware-right">
                    <span className={`signal-node-badge tone-${schematic.hardwareTone}`}>
                      {schematic.hardware.badge}
                    </span>
                    {hardwareInteractive && (
                      <ChevronRight
                        size={12}
                        strokeWidth={DEFAULT_ICON_STROKE}
                        className="signal-matrix-chevron"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Zone 3: Post-DSP Stereo Monitor + 8s Dynamics Trace (elastic gap, no unbounded margin-top: auto) */}
        {schematic.state === 'active' && schematic.hardware && (
          <SignalOutputMeter
            isPlaying={playback.state === 'playing'}
            sampleRate={sr}
            trackPath={track?.path}
            trackSubsong={track?.subsong}
            onPostDspFormatChange={onPostDspFormatChange}
          />
        )}
      </div>
    );
  },
);

SignalPathTab.displayName = 'SignalPathTab';
