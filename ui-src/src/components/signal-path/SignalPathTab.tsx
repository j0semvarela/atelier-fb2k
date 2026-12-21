import React from 'react';
import {
  Binary,
  Cable,
  ChevronRight,
  Cpu,
  Disc3,
  Gauge,
  Headphones,
  Layers,
  Radio,
  ShieldCheck,
  Speaker,
  Tv,
  Volume1,
  Volume2,
  VolumeOff,
  VolumeX,
} from 'lucide-react';
import { LosslessWaveGlyph } from '@/components/LosslessWaveGlyph';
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
import { classifyOutputDeviceIcon } from '@/utils/outputDevices';
import {
  formatBitrate,
  formatChannels,
  formatSampleRate,
  isDsdCodec,
  isLosslessCodec,
} from '@/utils/format';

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

function renderStageGlyph(
  kind: StageIconKind,
  volume: Pick<VolumeSnapshot, 'isMuted' | 'volume'>,
  outputName: string,
  backendKind: OutputBackendKind,
) {
  switch (kind) {
    case 'source':
      return <Disc3 size={15} strokeWidth={1.65} />;
    case 'decoder':
      return <Binary size={15} strokeWidth={1.65} />;
    case 'replaygain':
      return <Gauge size={15} strokeWidth={1.65} />;
    case 'dsp':
      return <Cpu size={15} strokeWidth={1.65} />;
    case 'volume':
      if (volume.isMuted || volume.volume === 0) {
        return <VolumeX size={15} strokeWidth={1.65} />;
      }
      if (volume.volume < 50) {
        return <Volume1 size={15} strokeWidth={1.65} />;
      }
      return <Volume2 size={15} strokeWidth={1.65} />;
    case 'dither':
      return <Layers size={15} strokeWidth={1.65} />;
    case 'transport':
      return <Cable size={15} strokeWidth={1.65} />;
    case 'output': {
      const iconKind = classifyOutputDeviceIcon(outputName, backendKind);
      switch (iconKind) {
        case 'headphones':
          return <Headphones size={15} strokeWidth={1.65} />;
        case 'tv':
          return <Tv size={15} strokeWidth={1.65} />;
        case 'dac':
          return <Radio size={15} strokeWidth={1.65} />;
        case 'null':
          return <VolumeOff size={15} strokeWidth={1.65} />;
        default:
          return <Speaker size={15} strokeWidth={1.65} />;
      }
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

    const backendKind = classifyOutputBackend(
      outputState.currentOutputModule,
      outputState.currentDeviceName || outputState.currentOutputName,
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
      <div className="signal-pane">
        <div className="signal-hero">
          <div className={`signal-kicker is-${verdict} ${isHiResSource ? 'is-hires' : ''}`}>
            {isLossless && (
              <LosslessWaveGlyph className="signal-kicker-glyph" width={18} height={11} />
            )}
            <span>Signal Path</span>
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
                <ShieldCheck size={13} strokeWidth={2} />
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
          {!report || pipelineStages.length === 0 ? (
            <div className="output-empty" role={refreshError ? 'alert' : undefined}>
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
              const isLast = idx === pipelineStages.length - 1;
              const isBypassed = stage.tone === 'muted' && stage.id !== 'source';
              const handleRowClick = opensEngine
                ? onOpenEngineTab
                : opensOutput
                  ? onOpenOutputDevice
                  : undefined;

              const isSourceHiRes =
                stage.id === 'source' && (stage.badge === 'Hi-Res' || stage.badge === 'DSD');
              const stageToneClass = isSourceHiRes ? 'tone-hires' : `tone-${stage.tone}`;

              return (
                <div
                  key={stage.id}
                  role={isInteractive ? 'button' : undefined}
                  tabIndex={isInteractive ? 0 : undefined}
                  className={`signal-row ${isInteractive ? 'is-interactive' : ''} ${isBypassed ? 'is-bypassed' : ''} ${isFirst ? 'is-first' : ''} ${isLast ? 'is-last' : ''}`}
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
                    <span className={`signal-stage-glyph ${stageToneClass}`}>
                      {renderStageGlyph(
                        stage.icon,
                        effectiveVolume,
                        outputState.currentDeviceName || outputState.currentOutputName,
                        backendKind,
                      )}
                    </span>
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
                      {isInteractive && <ChevronRight size={13} className="signal-row-chevron" />}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Hardware Endpoint Closing Dock + Live Stereo Output Level */}
        {outputStage && (
          <div className="signal-output-dock">
            <div className="signal-output-head">Output Hardware</div>
            <div
              role={onOpenOutputDevice ? 'button' : undefined}
              tabIndex={onOpenOutputDevice ? 0 : undefined}
              className={`signal-row signal-output-endpoint is-first is-last ${onOpenOutputDevice ? 'is-interactive' : ''}`}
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
                <span className={`signal-stage-glyph tone-${outputStage.tone}`}>
                  {renderStageGlyph(
                    'output',
                    effectiveVolume,
                    outputState.currentDeviceName || outputState.currentOutputName,
                    backendKind,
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
                  {onOpenOutputDevice && <ChevronRight size={13} className="signal-row-chevron" />}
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
