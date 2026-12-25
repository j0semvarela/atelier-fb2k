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

export type SignalBusNodeKey = 'src' | 'rg' | 'dsp' | 'vol' | 'out';

export type SignalBusNodeState = 'intact' | 'bypass' | 'active' | 'warn' | 'idle';

export interface SignalBusNode {
  key: SignalBusNodeKey;
  label: string;
  name: string;
  state: SignalBusNodeState;
  stateLabel: string;
  glyph: '●' | '·' | '◈' | '○' | '◉';
}

export interface SignalBusLink {
  from: SignalBusNodeKey;
  to: SignalBusNodeKey;
  state: SignalBusNodeState;
  dashed: boolean;
}

export interface SignalDacSpecItem {
  key: 'bitrate' | 'nyquist' | 'channels' | 'dynamic';
  label: string;
  value: string;
  isFallback: boolean;
}

export type SignalGridKey = 'source' | 'engine' | 'replayGain' | 'dsp' | 'volume' | 'bitDepth';

export interface SignalGridModule {
  index: string;
  key: SignalGridKey;
  stageId: string;
  label: string;
  value: string;
  detail: string;
  tone: SignalBusTone;
  isActive: boolean;
  isBypassed: boolean;
  target?: 'engine' | 'output';
  action?: 'lock-volume';
  icon: StageIconKind;
  detailTitle?: string;
}

export interface SignalSchematic {
  state: 'idle' | 'active';
  isBitPerfect: boolean;
  source: SignalPathStage | null;
  decoder: SignalPathStage | null;
  grid: SignalGridModule[];
  extraStages: SignalPathStage[];
  output: SignalPathStage | null;
  hardware: SignalPathStage | null;
  busNodes: SignalBusNode[];
  busLinks: SignalBusLink[];
  busSummary: string;
  sourceTone: SignalBusTone;
  processingTone: SignalBusTone;
  outputTone: SignalBusTone;
  hardwareTone: SignalBusTone;
  outputIsBreakPoint: boolean;
}

const BUS_NODE_META: ReadonlyArray<{ key: SignalBusNodeKey; label: string; name: string }> = [
  { key: 'src', label: 'SRC', name: 'Source' },
  { key: 'rg', label: 'RG', name: 'ReplayGain' },
  { key: 'dsp', label: 'DSP', name: 'DSP' },
  { key: 'vol', label: 'VOL', name: 'Volume' },
  { key: 'out', label: 'OUT', name: 'Output' },
];

function nodeStateToGlyph(
  state: SignalBusNodeState,
  isTerminal = false,
): '●' | '·' | '◈' | '○' | '◉' {
  switch (state) {
    case 'intact':
      return isTerminal ? '◉' : '●';
    case 'active':
      return '◈';
    case 'warn':
      return '○';
    default:
      return '·';
  }
}

function nodeStateToLabel(state: SignalBusNodeState): string {
  switch (state) {
    case 'intact':
      return 'intact';
    case 'active':
      return 'active';
    case 'warn':
      return 'warning';
    case 'bypass':
      return 'bypassed';
    default:
      return 'idle';
  }
}

function stageToneToBusTone(tone: SignalPathStage['tone'] | undefined): SignalBusTone {
  if (tone === 'warn') return 'warn';
  if (tone === 'enhanced') return 'enhanced';
  if (tone === 'muted') return 'muted';
  return 'pure';
}

function stageToneToNodeState(tone: SignalPathStage['tone'] | undefined): SignalBusNodeState {
  if (tone === 'warn') return 'warn';
  if (tone === 'enhanced') return 'active';
  if (tone === 'muted') return 'bypass';
  return 'intact';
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

function formatSourceDetail(stage: SignalPathStage | null): string {
  if (!stage) return '';
  if (stage.badge === 'DSD') return 'Direct Stream';
  if (stage.badge === 'Hi-Res' || stage.badge === 'Lossless') return 'Native PCM';
  if (stage.badge === 'Lossy') return 'Compressed';
  return '';
}

function formatEngineValue(decoder: SignalPathStage | null): string {
  if (!decoder) return 'Core';
  if (decoder.badge === 'DSD') return 'DSD Decoder';
  if (/64-bit/i.test(decoder.badge)) return '64-bit Core';
  if (/32-bit/i.test(decoder.badge)) return '32-bit Core';
  return decoder.badge === 'Engine' ? 'Core Engine' : decoder.badge;
}

function formatEngineDetail(decoder: SignalPathStage | null): string {
  if (!decoder) return '';
  const parts = decoder.subtitle
    .split(/\s*·\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const hostPart = parts.find((p) => /foobar2000/i.test(p));
  if (hostPart) {
    return hostPart.replace(/\s+Audio Engine$/i, '').trim() || 'foobar2000';
  }
  return parts[0] || '';
}

function formatReplayGainDetail(stage: SignalPathStage | null): string {
  if (!stage) return '';
  const sub = stage.subtitle.trim();
  if (!sub || /^Disabled\s*·\s*No gain scaling$/i.test(sub)) return '';
  return sub;
}

function formatDspDetail(
  stage: SignalPathStage | null,
  rawDspStages: readonly SignalPathStage[],
): string {
  if (!stage) return '';
  const sub = stage.subtitle.trim();
  if (!sub || /^No active processors$/i.test(sub)) return '';
  if (rawDspStages.length === 1 && rawDspStages[0].id !== 'dsp') {
    const single = rawDspStages[0];
    if (/^Verified post-DSP:/i.test(single.subtitle)) {
      return `${single.label} · ${single.subtitle.replace(/^Verified post-DSP:\s*/i, '')}`;
    }
    return single.label;
  }
  return sub;
}

function formatVolumeDetail(stage: SignalPathStage | null): string {
  if (!stage) return '';
  const sub = stage.subtitle.trim();
  if (/^Unity gain\s*·\s*Fades off$/i.test(sub)) return 'Unity';
  if (/^Unity gain\s*·\s*Output fades on$/i.test(sub)) return 'Unity · Fades on';
  if (/^Output muted$/i.test(sub)) return '';
  if (/^Software scaling\s*·\s*Fades off$/i.test(sub)) return '';
  if (/^Software scaling\s*·\s*Fades on$/i.test(sub)) return 'Fades on';
  return sub;
}

function formatBitDepthDetail(stage: SignalPathStage | null): string {
  if (!stage) return '';
  const sub = stage.subtitle.trim();
  if (!sub) return '';
  const cleaned = sub
    .replace(/^\d+(?:→\d+)?-bit\s+/i, '')
    .replace(/\s*·\s*Dither off$/i, '')
    .replace(/\s*\(alters LSB\)/i, '')
    .replace(/^Format managed by output module$/i, 'Output module')
    .replace(/^Output bit-depth not configured$/i, 'Auto config')
    .replace(/^DSD source\s*·\s*/i, 'DSD · ')
    .trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function buildIdleBus(): {
  busNodes: SignalBusNode[];
  busLinks: SignalBusLink[];
  busSummary: string;
} {
  const busNodes: SignalBusNode[] = BUS_NODE_META.map((m) => ({
    key: m.key,
    label: m.label,
    name: m.name,
    state: 'idle',
    stateLabel: 'idle',
    glyph: '·',
  }));
  const busLinks: SignalBusLink[] = [];
  for (let i = 0; i < BUS_NODE_META.length - 1; i++) {
    busLinks.push({
      from: BUS_NODE_META[i].key,
      to: BUS_NODE_META[i + 1].key,
      state: 'idle',
      dashed: false,
    });
  }
  return { busNodes, busLinks, busSummary: 'Signal chain: Idle' };
}

/**
 * Pure deterministic evaluator that transforms `SignalPathReport` into the
 * Swiss DAC faceplate model:
 * - Band 1 (DAC Display + 3-column tech strip + Horizontal 5-node bus SRC -> RG -> DSP -> VOL -> OUT)
 * - Band 2 (01–06 Swiss 2x3 grid + unified 07 OUTPUT + fallback 08+ extraStages)
 * - `idle` / stopped returns clean resting bus states with zero dangling rows.
 */
export function deriveSignalSchematic(report: SignalPathReport | null): SignalSchematic {
  if (!report || report.verdict === 'idle' || report.stages.length === 0) {
    const idleBus = buildIdleBus();
    return {
      state: 'idle',
      isBitPerfect: false,
      source: null,
      decoder: null,
      grid: [],
      extraStages: [],
      output: null,
      hardware: null,
      ...idleBus,
      sourceTone: 'idle',
      processingTone: 'idle',
      outputTone: 'idle',
      hardwareTone: 'idle',
      outputIsBreakPoint: false,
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

  const sourceTone: SignalBusTone = source ? stageToneToBusTone(source.tone) : 'muted';
  const decoderTone: SignalBusTone = decoder ? stageToneToBusTone(decoder.tone) : 'pure';
  const rgTone: SignalBusTone = rgStage ? stageToneToBusTone(rgStage.tone) : 'muted';
  const dspTone: SignalBusTone = dspConsolidated
    ? stageToneToBusTone(dspConsolidated.tone)
    : 'muted';
  const volTone: SignalBusTone = volumeStage ? stageToneToBusTone(volumeStage.tone) : 'pure';
  const bitDepthTone: SignalBusTone = bitDepthStage
    ? stageToneToBusTone(bitDepthStage.tone)
    : 'pure';

  const grid: SignalGridModule[] = [
    {
      index: '01',
      key: 'source',
      stageId: source?.id ?? 'source',
      label: 'Source',
      value: source?.badge ?? '—',
      detail: formatSourceDetail(source),
      tone: sourceTone,
      isActive: sourceTone === 'pure',
      isBypassed: sourceTone === 'muted',
      icon: 'source',
      detailTitle: source?.subtitle,
    },
    {
      index: '02',
      key: 'engine',
      stageId: decoder?.id ?? 'decoder',
      label: 'Engine',
      value: formatEngineValue(decoder),
      detail: formatEngineDetail(decoder),
      tone: decoderTone,
      isActive: decoderTone === 'pure' || decoderTone === 'enhanced',
      isBypassed: decoderTone === 'muted',
      icon: 'decoder',
      detailTitle: decoder?.subtitle,
    },
    {
      index: '03',
      key: 'replayGain',
      stageId: rgStage?.id ?? 'replaygain',
      label: 'ReplayGain',
      value: rgStage?.badge ?? 'Off',
      detail: formatReplayGainDetail(rgStage),
      tone: rgTone,
      isActive: rgTone === 'enhanced' || rgTone === 'warn',
      isBypassed: rgTone === 'muted',
      target: rgStage?.target,
      icon: 'replaygain',
      detailTitle: rgStage?.subtitle,
    },
    {
      index: '04',
      key: 'dsp',
      stageId: dspConsolidated?.id ?? 'dsp',
      label: 'DSP Chain',
      value: dspConsolidated?.badge ?? 'Bypassed',
      detail: formatDspDetail(dspConsolidated, dspStages),
      tone: dspTone,
      isActive: dspTone === 'enhanced' || dspTone === 'warn',
      isBypassed: dspTone === 'muted',
      target: dspConsolidated?.target,
      icon: 'dsp',
      detailTitle:
        dspStages.length > 0
          ? dspStages.map((d) => `${d.label}: ${d.subtitle}`).join(' | ')
          : dspConsolidated?.subtitle,
    },
    {
      index: '05',
      key: 'volume',
      stageId: volumeStage?.id ?? 'volume',
      label: 'Volume',
      value: volumeStage?.badge ?? '0.00 dB',
      detail: formatVolumeDetail(volumeStage),
      tone: volTone,
      isActive: volTone === 'enhanced' || volTone === 'warn',
      isBypassed: volTone === 'muted',
      action: volumeStage?.action,
      icon: 'volume',
      detailTitle: volumeStage?.subtitle,
    },
    {
      index: '06',
      key: 'bitDepth',
      stageId: bitDepthStage?.id ?? 'dither',
      label: 'Bit-Depth',
      value: bitDepthStage?.badge ?? 'Auto',
      detail: formatBitDepthDetail(bitDepthStage),
      tone: bitDepthTone,
      isActive: bitDepthTone === 'enhanced' || bitDepthTone === 'warn',
      isBypassed: bitDepthTone === 'muted',
      icon: 'dither',
      detailTitle: bitDepthStage?.subtitle,
    },
  ];

  // Propagate signal purity tone across processing stages, output transport, and hardware
  let runningTone: SignalBusTone = sourceTone;
  const processingTones: SignalBusTone[] = [
    rgTone,
    dspTone,
    volTone,
    bitDepthTone,
    ...extraStages.map((s) => stageToneToBusTone(s.tone)),
  ];
  if (processingTones.includes('warn')) {
    runningTone = 'warn';
  } else if (processingTones.includes('enhanced')) {
    runningTone = 'enhanced';
  }
  const processingTone = runningTone;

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
  if (bitDepthTone === 'warn') {
    outputTone = 'warn';
    runningTone = 'warn';
  }

  let hardwareTone: SignalBusTone = runningTone;
  if (hardware?.tone === 'warn') {
    hardwareTone = 'warn';
  }

  // Horizontal 5-node schematic bus (SRC -> RG -> DSP -> VOL -> OUT, with OUT as terminal node)
  const srcNodeState: SignalBusNodeState = source ? stageToneToNodeState(source.tone) : 'bypass';
  const rgNodeState: SignalBusNodeState = rgStage ? stageToneToNodeState(rgStage.tone) : 'bypass';
  const dspNodeState: SignalBusNodeState = dspConsolidated
    ? stageToneToNodeState(dspConsolidated.tone)
    : 'bypass';
  const volNodeState: SignalBusNodeState = volumeStage
    ? stageToneToNodeState(volumeStage.tone)
    : 'intact';

  const extraHasWarn = extraStages.some((s) => s.tone === 'warn');
  const outBroken =
    output?.tone === 'warn' ||
    hardware?.tone === 'warn' ||
    bitDepthStage?.tone === 'warn' ||
    extraHasWarn ||
    report.verdict === 'os-mixer' ||
    report.verdict === 'bit-truncated';
  const outNodeState: SignalBusNodeState = outBroken
    ? 'warn'
    : output?.tone === 'enhanced' || bitDepthStage?.tone === 'enhanced'
      ? 'active'
      : 'intact';

  const nodeStates: Record<SignalBusNodeKey, SignalBusNodeState> = {
    src: srcNodeState,
    rg: rgNodeState,
    dsp: dspNodeState,
    vol: volNodeState,
    out: outNodeState,
  };

  const busNodes: SignalBusNode[] = BUS_NODE_META.map((m) => {
    const st = nodeStates[m.key];
    return {
      key: m.key,
      label: m.label,
      name: m.name,
      state: st,
      stateLabel: nodeStateToLabel(st),
      glyph: nodeStateToGlyph(st, m.key === 'out'),
    };
  });

  // Link propagation along the horizontal bus; VOL -> OUT becomes static dashed warn on OS Mixer / truncation
  const propagateLinkState = (
    prev: SignalBusNodeState,
    next: SignalBusNodeState,
  ): SignalBusNodeState => {
    if (prev === 'warn' || next === 'warn') return 'warn';
    if (prev === 'active' || next === 'active') return 'active';
    if (prev === 'bypass' && next === 'bypass') return 'bypass';
    return 'intact';
  };

  const busLinks: SignalBusLink[] = [];
  let runningLinkState: SignalBusNodeState = srcNodeState;
  for (let i = 0; i < busNodes.length - 1; i++) {
    const fromNode = busNodes[i];
    const toNode = busNodes[i + 1];
    if (fromNode.state === 'warn') runningLinkState = 'warn';
    else if (fromNode.state === 'active' && runningLinkState !== 'warn') {
      runningLinkState = 'active';
    }
    const isVolToOut = fromNode.key === 'vol' && toNode.key === 'out';
    const dashed = isVolToOut && outBroken;
    const linkState: SignalBusNodeState = dashed
      ? 'warn'
      : propagateLinkState(runningLinkState, fromNode.state);
    busLinks.push({
      from: fromNode.key,
      to: toNode.key,
      state: linkState,
      dashed,
    });
  }

  const busSummary = `Signal chain: ${busNodes.map((n) => `${n.name} ${n.stateLabel}`).join(', ')}`;

  return {
    state: 'active',
    isBitPerfect: report.verdict === 'bit-perfect',
    source,
    decoder,
    grid,
    extraStages,
    output,
    hardware,
    busNodes,
    busLinks,
    busSummary,
    sourceTone,
    processingTone,
    outputTone,
    hardwareTone,
    outputIsBreakPoint,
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
  if (sampleRate >= 2_800_000) {
    return { value: (sampleRate / 1_000_000).toFixed(2), unit: 'MHz' };
  }
  const formatted = formatSampleRate(sampleRate);
  const parts = formatted.trim().split(/\s+/);
  if (parts.length >= 2) {
    return { value: parts[0], unit: parts.slice(1).join(' ') };
  }
  return { value: formatted, unit: '' };
}

function formatDsdRateTier(sampleRate: number): string {
  if (!Number.isFinite(sampleRate) || sampleRate < 2_800_000) return '—';
  if (sampleRate >= 45_000_000) return 'DSD1024';
  if (sampleRate >= 22_000_000) return 'DSD512';
  if (sampleRate >= 11_000_000) return 'DSD256';
  if (sampleRate >= 5_600_000) return 'DSD128';
  return 'DSD64';
}

function formatArchBadge(decoder: SignalPathStage | null, isDsd: boolean): string {
  if (!decoder) return '';
  if (isDsd) return 'DSD';
  if (/64-bit/i.test(decoder.badge)) return '64-BIT';
  if (/32-bit/i.test(decoder.badge)) return '32-BIT';
  return '';
}

function formatNyquist(sampleRate: number, isDsd: boolean): string {
  if (isDsd || !Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate >= 2_800_000) {
    return '—';
  }
  const nyqKhz = sampleRate / 2000;
  if (Number.isInteger(nyqKhz * 10)) {
    return `${nyqKhz.toFixed(1)} kHz`;
  }
  return `${Number(nyqKhz.toFixed(2))} kHz`;
}

/**
 * Builds the 3-column DAC technical telemetry strip (`Bitrate`, `Nyquist` / `DSD Tier`, `Channels` / `Dynamic`)
 * with explicit `—` fallbacks for `Idle`, `lossy`, and `DSD` (never `undefined`, never fake PCM Nyquist on DSD,
 * and never repeating `01 SOURCE` values).
 */
export function deriveDacTechSpecs(
  playback: PlaybackSnapshot,
  report?: SignalPathReport | null,
): SignalDacSpecItem[] {
  const track = playback.track;
  const tech = playback.tech;
  const codec = (tech?.codec || track?.codec || '').toUpperCase();
  const sr = tech?.sampleRate || track?.sampleRate || 0;
  const bitrate = tech?.bitrate || track?.bitrate || 0;
  const channels = tech?.channels || track?.channels || 0;
  const isDsd = isDsdCodec(codec);
  const drLabel = track
    ? (report?.telemetryChips.find((c) => /^DR\d+$/i.test(c.label))?.label ?? '')
    : '';

  const bitrateValue = track && bitrate > 0 ? formatBitrate(bitrate) || '—' : '—';
  const secondMetric: SignalDacSpecItem =
    track && isDsd
      ? (() => {
          const dsdTier = formatDsdRateTier(sr);
          return {
            key: 'nyquist',
            label: 'DSD Tier',
            value: dsdTier,
            isFallback: dsdTier === '—',
          };
        })()
      : (() => {
          const nyquistValue = track ? formatNyquist(sr, false) : '—';
          return {
            key: 'nyquist',
            label: 'Nyquist',
            value: nyquistValue,
            isFallback: nyquistValue === '—',
          };
        })();

  const thirdMetric: SignalDacSpecItem = drLabel
    ? { key: 'dynamic', label: 'Dynamic', value: drLabel, isFallback: false }
    : (() => {
        const channelsValue = track && channels > 0 ? formatChannels(channels) || '—' : '—';
        return {
          key: 'channels',
          label: 'Channels',
          value: channelsValue,
          isFallback: channelsValue === '—',
        };
      })();

  return [
    { key: 'bitrate', label: 'Bitrate', value: bitrateValue, isFallback: bitrateValue === '—' },
    secondMetric,
    thirdMetric,
  ];
}

function formatOutputMeta(output: SignalPathStage): string {
  return output.subtitle.replace(/\s+buffer\b/i, '').trim();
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

    const hasWarnChip = Boolean(report?.telemetryChips.some((c) => c.warn));
    const dacSpecs = deriveDacTechSpecs(playback, report);
    const archBadge = track ? formatArchBadge(schematic.decoder, isDsd) : '';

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

    // Both legacy 07 OUTPUT (transport) and 08 HARDWARE (output) invoke the exact same callback (`onOpenOutputDevice`),
    // so the unified 07 OUTPUT row renders as a single accessible <button> when interactive.
    const hasUnifiedOutput = Boolean(schematic.output || schematic.hardware);
    const unifiedOutputInteractive = Boolean(hasUnifiedOutput && onOpenOutputDevice);
    const unifiedOutputTone: SignalBusTone =
      schematic.outputTone === 'warn' || schematic.hardwareTone === 'warn'
        ? 'warn'
        : schematic.outputTone;
    const hardwareDisplayName = schematic.hardware?.label || outputDeviceLabel || 'Default Output';
    const outputModeBadge = schematic.output?.badge || schematic.hardware?.badge || '';
    const outputTransportMeta = schematic.output ? formatOutputMeta(schematic.output) : '';
    const outputTransportDetail = schematic.output
      ? [schematic.output.label, outputTransportMeta].filter(Boolean).join(' · ')
      : '';

    const unifiedOutputContent = (
      <>
        <span className="signal-grid-head">
          <span className="signal-grid-title-group">
            <span className="signal-grid-idx" aria-hidden="true">
              07
            </span>
            <span className="signal-grid-label">Output</span>
          </span>
          <span className="signal-row-right">
            {outputModeBadge && (
              <span className={`signal-row-badge tone-${unifiedOutputTone}`}>
                {outputModeBadge}
              </span>
            )}
            {unifiedOutputInteractive && (
              <ChevronRight
                size={12}
                strokeWidth={DEFAULT_ICON_STROKE}
                className="signal-grid-chevron"
                aria-hidden="true"
              />
            )}
          </span>
        </span>
        <span className="signal-hardware-line">
          <span className="signal-hardware-icon" data-device-kind={deviceKind}>
            {renderOutputHardwareIcon(deviceKind, 18)}
          </span>
          <span className="signal-hardware-name" title={hardwareDisplayName}>
            {hardwareDisplayName}
          </span>
        </span>
        {schematic.output && (
          <span className="signal-row-summary" title={outputTransportDetail}>
            <span>{schematic.output.label}</span>
            {outputTransportMeta && (
              <>
                <span aria-hidden="true">{' · '}</span>
                <span>{outputTransportMeta}</span>
              </>
            )}
          </span>
        )}
      </>
    );

    return (
      <div
        className={`signal-pane ${schematic.state === 'idle' ? 'is-idle' : 'is-active'}`}
        data-bus-state={schematic.state}
        data-verdict={verdict}
      >
        {/* Band 1: Expanded DAC Display + 3-column tech strip + 5-node Horizontal Bus (SRC -> OUT) */}
        <header className="signal-dac-display">
          <div className="signal-dac-topbar">
            <div className="signal-verdict-row">
              <span className={`signal-verdict-dot ${verdictDotClass}`} aria-hidden="true" />
              <h2
                className={`signal-verdict-title is-${verdict}`}
                data-lossless={isLossless ? 'true' : 'false'}
              >
                {verdictTitle}
              </h2>
            </div>
            {archBadge && <span className="signal-arch-tag">{archBadge}</span>}
          </div>

          <div className="signal-rate-hero">
            <div
              className="signal-rate-readout"
              aria-label={track ? `Sample rate ${formatSampleRate(sr)}` : 'Sample rate idle'}
            >
              <span className="signal-rate-value">{rateDisplay.value}</span>
              {rateDisplay.unit && <span className="signal-rate-unit">{rateDisplay.unit}</span>}
            </div>
            {formatLine && (
              <span className={`signal-format-spec ${hasWarnChip ? 'is-warn' : ''}`}>
                {formatLine}
              </span>
            )}
          </div>

          <dl className="signal-dac-strip" aria-label="Audio stream specifications">
            {dacSpecs.map((spec) => (
              <div
                key={spec.key}
                className={`signal-dac-metric ${spec.isFallback ? 'is-fallback' : ''}`}
                data-dac-metric={spec.key}
              >
                <dt className="signal-dac-metric-label">{spec.label}</dt>
                <dd className="signal-dac-metric-value">{spec.value}</dd>
              </div>
            ))}
          </dl>

          {/* Static 5-node Horizontal Bus (SRC -- RG -- DSP -- VOL -- OUT) */}
          <div
            className={`signal-bus is-${schematic.state}`}
            role="group"
            aria-label={schematic.busSummary}
            data-bus-summary={schematic.busSummary}
          >
            {schematic.busNodes.map((node, idx) => {
              const link = idx > 0 ? schematic.busLinks[idx - 1] : null;
              return (
                <React.Fragment key={node.key}>
                  {link && (
                    <span
                      className={`signal-bus-link is-${link.state}${link.dashed ? ' is-dashed' : ''}`}
                      data-bus-link={`${link.from}-${link.to}`}
                      data-dashed={link.dashed ? 'true' : 'false'}
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={`signal-bus-node is-${node.state}${node.key === 'out' ? ' is-terminal' : ''}`}
                    data-bus-node={node.key}
                    data-node-state={node.state}
                    title={`${node.name}: ${node.stateLabel}`}
                  >
                    <span className="signal-bus-glyph" aria-hidden="true">
                      {node.glyph}
                    </span>
                    <span className="signal-bus-label" aria-hidden="true">
                      {node.label}
                    </span>
                  </span>
                </React.Fragment>
              );
            })}
          </div>

          {report?.verdictSubtitle && verdict !== 'bit-perfect' && verdict !== 'idle' && (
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

        {/* Zone 2: Swiss Architectural Technical Grid 01–08 (hairline dividers only, zero boxes) */}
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
              {/* Modules 01–06 in 2x3 Swiss Grid */}
              <div className="signal-grid" role="group" aria-label="Signal processing modules">
                {schematic.grid.map((mod) => {
                  const hasLockAction = mod.action === 'lock-volume';
                  // Strict rule: non-button container whenever Lock 0 dB is present (zero nested buttons)
                  const isInteractive =
                    !hasLockAction &&
                    Boolean(
                      mod.target === 'engine' || (mod.target === 'output' && onOpenOutputDevice),
                    );
                  const openHandler = isInteractive
                    ? () => handleStageAction(mod.target)
                    : undefined;

                  return (
                    <div
                      key={mod.key}
                      role={isInteractive ? 'button' : undefined}
                      tabIndex={isInteractive ? 0 : undefined}
                      className={[
                        'signal-grid-cell',
                        `is-mod-${mod.key}`,
                        isInteractive ? 'is-interactive' : '',
                        mod.isActive ? 'is-active' : '',
                        mod.isBypassed ? 'is-bypassed' : '',
                        mod.tone === 'warn' ? 'is-warn' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-stage-id={mod.stageId}
                      data-grid-key={mod.key}
                      data-bus-tone={mod.tone}
                      data-active={mod.isActive ? 'true' : 'false'}
                      data-bypassed={mod.isBypassed ? 'true' : 'false'}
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
                        mod.detailTitle
                          ? `${mod.detailTitle}${isInteractive && mod.target === 'engine' ? ' · Configure in Audio Engine' : ''}`
                          : undefined
                      }
                    >
                      <div className="signal-grid-head">
                        <span className="signal-grid-title-group">
                          <span className="signal-grid-idx" aria-hidden="true">
                            {mod.index}
                          </span>
                          <span className="signal-grid-label">{mod.label}</span>
                        </span>
                        {isInteractive && (
                          <ChevronRight
                            size={12}
                            strokeWidth={DEFAULT_ICON_STROKE}
                            className="signal-grid-chevron"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="signal-grid-value-row">
                        <span className={`signal-grid-value tone-${mod.tone}`}>{mod.value}</span>
                      </div>

                      {hasLockAction ? (
                        <div className="signal-grid-action-row">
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
                        </div>
                      ) : mod.detail ? (
                        <div className="signal-grid-detail" title={mod.detailTitle || mod.detail}>
                          {mod.detail}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* Module 07: Unified full-width OUTPUT + hardware endpoint row (absorbs legacy 08 HARDWARE) */}
              {hasUnifiedOutput &&
                (unifiedOutputInteractive ? (
                  <button
                    type="button"
                    className={`signal-grid-row signal-row-output is-interactive ${schematic.outputIsBreakPoint ? 'is-breakpoint' : ''} tone-${unifiedOutputTone}`}
                    data-stage-id="output"
                    data-bus-tone={unifiedOutputTone}
                    data-breakpoint={schematic.outputIsBreakPoint ? 'true' : 'false'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onOpenOutputDevice}
                    title={`${hardwareDisplayName}${outputTransportDetail ? ` · ${outputTransportDetail}` : ''} · Switch audio output device`}
                  >
                    {unifiedOutputContent}
                  </button>
                ) : (
                  <div
                    className={`signal-grid-row signal-row-output ${schematic.outputIsBreakPoint ? 'is-breakpoint' : ''} tone-${unifiedOutputTone}`}
                    data-stage-id="output"
                    data-bus-tone={unifiedOutputTone}
                    data-breakpoint={schematic.outputIsBreakPoint ? 'true' : 'false'}
                    title={`${hardwareDisplayName}${outputTransportDetail ? ` · ${outputTransportDetail}` : ''}`}
                  >
                    {unifiedOutputContent}
                  </div>
                ))}

              {/* Fallback numbered rows (08+) if report.stages emits extra stages */}
              {schematic.extraStages.length > 0 && (
                <div className="signal-extra-stages" role="group" aria-label="Additional stages">
                  {schematic.extraStages.map((stage, idx) => {
                    const hasLockAction = stage.action === 'lock-volume';
                    const isInteractive =
                      !hasLockAction &&
                      Boolean(
                        stage.target === 'engine' ||
                        (stage.target === 'output' && onOpenOutputDevice),
                      );
                    const openHandler = isInteractive
                      ? () => handleStageAction(stage.target)
                      : undefined;
                    const busTone = stageToneToBusTone(stage.tone);
                    const rowIndex = String(8 + idx).padStart(2, '0');

                    return (
                      <div
                        key={stage.id}
                        role={isInteractive ? 'button' : undefined}
                        tabIndex={isInteractive ? 0 : undefined}
                        className={[
                          'signal-grid-row',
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
                        <div className="signal-grid-head">
                          <span className="signal-grid-title-group">
                            <span className="signal-grid-idx" aria-hidden="true">
                              {rowIndex}
                            </span>
                            <span className="signal-grid-label" title={stage.label}>
                              {stage.label}
                            </span>
                          </span>
                          <span className="signal-row-right">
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
                              <span className={`signal-row-badge tone-${busTone}`}>
                                {stage.badge}
                              </span>
                            )}
                            {isInteractive && (
                              <ChevronRight
                                size={12}
                                strokeWidth={DEFAULT_ICON_STROKE}
                                className="signal-grid-chevron"
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </div>
                        {stage.subtitle && (
                          <div className="signal-row-summary" title={stage.subtitle}>
                            {stage.subtitle}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        {/* Band 3: Footer-anchored Post-DSP Stereo Monitor + 8s Dynamics Oscilloscope */}
        {schematic.state === 'active' && hasUnifiedOutput && (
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
