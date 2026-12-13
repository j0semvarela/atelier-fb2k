import fb from 'foo-webview-sdk';
import type { ReplayGainTrackInfo } from 'foo-webview-sdk';
import type { PlaybackSnapshot, Track, VolumeSnapshot } from '@/types/models';
import { isUnityVolume } from '@/services/volumeStore';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  INITIAL_AUDIO_ENGINE,
  type AudioEngineSnapshot,
  type RgProcessingMode,
  type RgSourceMode,
} from '@/services/audioEngine';
import { logDiag } from '@/services/diagLog';
import {
  formatBitrate,
  formatChannels,
  formatSampleRate,
  formatSignedDb,
  isDsdCodec,
  isLosslessCodec,
  normalizeBufferMs,
  trackKey,
} from '@/utils/format';

interface ActiveDspItem {
  index: number;
  guid: string;
  name: string;
}

export type SignalVerdictKind =
  'bit-perfect' | 'enhanced' | 'bit-truncated' | 'os-mixer' | 'lossy' | 'idle';
export type StageTone = 'pure' | 'enhanced' | 'warn' | 'muted';
export type StageIconKind =
  'source' | 'decoder' | 'replaygain' | 'dsp' | 'volume' | 'dither' | 'transport' | 'output';
export type StageTarget = 'engine' | 'output';
export type OutputBackendKind = 'asio' | 'ks' | 'wasapi-exclusive' | 'shared';

const RESAMPLER_DSP_RE = /resampl|sox|ssrc|pggb|r8brain/i;
const EXPLICIT_SHARED_MODULE_RE =
  /^(?:default|primary\s+sound(?:\s+driver)?|directsound|ds|wasapi(?:\s*\(\s*shared\s*\))?|waveout)\b|\bshared\b/i;
const DEVICE_ASIO_TAG_RE = /^asio\s*[:-]|\[\s*asio\s*\]\s*$/i;
const DEVICE_KS_TAG_RE = /^(?:ks|kernel\s*streaming)\s*[:-]|\[\s*ks\s*\]\s*$/i;
const DEVICE_EXCL_TAG_RE =
  /^(?:wasapi\s*\([^)]*exclusive[^)]*\)|exclusive)\s*[:-]|(?:\[\s*exclusive\s*\]|\(\s*exclusive\s*\))\s*$/i;

/**
 * Inspects the foobar2000 output module (`outputName`) with priority, falling back to
 * structural foobar2000 driver prefix/suffix tags in `deviceName` (e.g. `ASIO :`, `KS :`,
 * `[exclusive]`). Hardware brand names containing words like "KS" or "Exclusive" on a
 * Windows Shared output are never misclassified as Bit-Perfect exclusive transports.
 */
export function classifyOutputBackend(
  outputName?: string | null,
  deviceName?: string | null,
): OutputBackendKind {
  const mod = (outputName || '').trim();
  const dev = (deviceName || '').trim();
  if (!mod && !dev) return 'shared';

  if (mod) {
    if (/\basio\b/i.test(mod)) return 'asio';
    if (/kernel\s*streaming|\bks\b/i.test(mod)) return 'ks';
    if (/exclusive/i.test(mod)) return 'wasapi-exclusive';
    if (EXPLICIT_SHARED_MODULE_RE.test(mod)) return 'shared';
  }

  if (dev) {
    if (DEVICE_ASIO_TAG_RE.test(dev)) return 'asio';
    if (DEVICE_KS_TAG_RE.test(dev)) return 'ks';
    if (DEVICE_EXCL_TAG_RE.test(dev)) return 'wasapi-exclusive';
  }

  return 'shared';
}

export function isExclusiveBackend(kind: OutputBackendKind): boolean {
  return kind !== 'shared';
}

/**
 * Lightweight synchronous verdict approximation used by pills/kickers before the full
 * async host DSP/ReplayGain snapshot resolves.
 */
export function deriveQuickSignalVerdict(
  playback: PlaybackSnapshot,
  outputState: OutputDeviceState,
  volumeState?: VolumeSnapshot,
): SignalVerdictKind {
  const track = playback.track;
  if (!track) return 'idle';

  const codec = (playback.tech?.codec || track.codec || 'AUDIO').toUpperCase();
  const isDsd = isDsdCodec(codec);
  if (!isLosslessCodec(codec)) return 'lossy';

  const backend = classifyOutputBackend(
    outputState.currentOutputModule,
    outputState.currentDeviceName || outputState.currentOutputName,
  );
  if (!isExclusiveBackend(backend)) return 'os-mixer';

  const pcmBitDepth = isDsd ? null : (playback.tech?.bitDepth ?? null);
  if (pcmBitDepth && outputState.bitDepth > 0 && outputState.bitDepth < pcmBitDepth) {
    return 'bit-truncated';
  }

  const sampleRate = playback.tech?.sampleRate || track.sampleRate || 0;
  const canCarryDop =
    backend !== 'wasapi-exclusive' || outputState.bitDepth === 0 || outputState.bitDepth >= 24;
  const isNativeDsdQuick = isDsd && sampleRate >= 2_000_000 && canCarryDop;
  if (isDsd && !isNativeDsdQuick) {
    return 'enhanced';
  }

  const vol = volumeState ?? playback;
  const isUnity = isUnityVolume(vol);
  const effectiveDither = outputState.useDither && !isNativeDsdQuick;
  return isUnity && !outputState.useFades && !effectiveDither ? 'bit-perfect' : 'enhanced';
}

export function formatBackendLabel(kind: OutputBackendKind): string {
  switch (kind) {
    case 'asio':
      return 'ASIO Driver';
    case 'ks':
      return 'Kernel Streaming';
    case 'wasapi-exclusive':
      return 'WASAPI Exclusive';
    default:
      return 'Windows Shared Mixer';
  }
}

export function formatBackendShortBadge(kind: OutputBackendKind): string {
  switch (kind) {
    case 'asio':
      return 'ASIO';
    case 'ks':
      return 'KS';
    case 'wasapi-exclusive':
      return 'EXCL';
    default:
      return 'Shared';
  }
}

export interface SignalPathStage {
  id: string;
  icon: StageIconKind;
  label: string;
  subtitle: string;
  badge: string;
  tone: StageTone;
  target?: StageTarget;
  action?: 'lock-volume';
}

export interface SignalPathReport {
  verdict: SignalVerdictKind;
  verdictTitle: string;
  verdictSubtitle: string;
  telemetryChips: Array<{ label: string; highlight?: boolean; warn?: boolean }>;
  stages: SignalPathStage[];
}

export interface SignalPathHostData {
  outputBitDepth?: number;
  bufferLength?: number;
  useDither?: boolean;
  useFades?: boolean;
  outputModuleName?: string;
  outputDeviceName?: string;
  dsps: ActiveDspItem[];
  dspPreset: string | null;
  rgSourceMode: RgSourceMode;
  rgProcMode: RgProcessingMode;
  rgPreampWith: number;
  rgPreampWithout: number;
  rgTrackInfo: ReplayGainTrackInfo | null;
  dynamicRange: string;
  failedDomains?: string[];
}

export const EMPTY_SIGNAL_HOST_DATA: SignalPathHostData = {
  dsps: [],
  dspPreset: null,
  rgSourceMode: 'none',
  rgProcMode: 'none',
  rgPreampWith: 0,
  rgPreampWithout: 0,
  rgTrackInfo: null,
  dynamicRange: '',
  failedDomains: [],
};

export interface AudioConsoleSnapshot {
  hostData: SignalPathHostData;
  engine: AudioEngineSnapshot;
  failedDomains: string[];
}

const DR_TITLEFORMAT_EXPR =
  '$if2(%DYNAMIC RANGE%,$if2(%ALBUM DYNAMIC RANGE%,$if2(%DR%,%ALBUM DR%)))';

function parseDynamicRangeTag(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed === '?') return '';
  if (/^\d{1,2}$/.test(trimmed)) return `DR${trimmed}`;
  if (/^DR\d{1,2}$/i.test(trimmed)) return trimmed.toUpperCase();
  return '';
}

function formatBufferMs(raw: number): string {
  const ms = normalizeBufferMs(raw);
  return ms > 0 ? `${ms} ms` : '';
}

/**
 * Fetches Signal Path + Audio Engine host state in ONE deduplicated parallel IPC batch
 * (1× getOutputConfig, 1× dsp.getChain, 1× dsp.getPresets, 1× replaygain.getSettings, etc.).
 */
export async function fetchAudioConsoleSnapshot(
  track: Track | null,
  outputState: OutputDeviceState,
  includeAvailableDsps = false,
): Promise<AudioConsoleSnapshot> {
  if (!fb.isAvailable()) {
    return {
      hostData: EMPTY_SIGNAL_HOST_DATA,
      engine: INITIAL_AUDIO_ENGINE,
      failedDomains: [],
    };
  }

  const key = track ? trackKey(track) : null;
  const [outCfgRes, dspRes, presetsRes, rgSetRes, rgTrackRes, extraTfRes, availRes] =
    await Promise.allSettled([
      fb.config.getOutputConfig(),
      fb.dsp.getChain(),
      fb.dsp.getPresets(),
      fb.replaygain.getSettings(),
      key ? fb.replaygain.get(key) : Promise.resolve(null),
      key ? fb.titleformat.eval(DR_TITLEFORMAT_EXPR, key) : Promise.resolve(null),
      includeAvailableDsps ? fb.dsp.getAvailable() : Promise.resolve(null),
    ]);

  const failedDomains: string[] = [];
  const engineFailedDomains: string[] = [];
  const hostData: SignalPathHostData = {
    ...EMPTY_SIGNAL_HOST_DATA,
    dsps: [],
    failedDomains,
  };
  const engine: AudioEngineSnapshot = {
    ...INITIAL_AUDIO_ENGINE,
    dsps: [],
    presets: [],
    availableDsps: [],
    failedDomains: engineFailedDomains,
  };

  if (outCfgRes.status === 'fulfilled' && outCfgRes.value.success) {
    const cfg = outCfgRes.value;
    hostData.outputBitDepth = cfg.bitDepth || 0;
    hostData.bufferLength = cfg.bufferLength || 0;
    hostData.useDither = Boolean(cfg.useDither);
    hostData.useFades = Boolean(cfg.useFades);
    hostData.outputModuleName = cfg.outputName || outputState.currentOutputModule || '';
    hostData.outputDeviceName =
      cfg.deviceName ||
      outputState.currentDeviceName ||
      cfg.outputName ||
      outputState.currentOutputName ||
      'Default Output';
  } else {
    failedDomains.push('output');
    logDiag(
      'audio-console',
      'Failed to read output config telemetry',
      outCfgRes.status === 'rejected' ? outCfgRes.reason : 'success=false',
    );
  }

  if (dspRes.status === 'fulfilled' && dspRes.value.success) {
    const dsps = Array.isArray(dspRes.value.dsps) ? dspRes.value.dsps : [];
    const activePreset = dspRes.value.activePreset || null;
    hostData.dsps = dsps;
    hostData.dspPreset = activePreset;
    engine.dsps = dsps;
    engine.activePreset = activePreset;
    engine.activePresetIndex =
      typeof dspRes.value.activePresetIndex === 'number' ? dspRes.value.activePresetIndex : -1;
  } else {
    failedDomains.push('dsp');
    engineFailedDomains.push('dsp');
    logDiag(
      'audio-console',
      'Failed to read active DSP chain',
      dspRes.status === 'rejected' ? dspRes.reason : 'success=false',
    );
  }

  if (presetsRes.status === 'fulfilled' && presetsRes.value.success) {
    engine.presets = Array.isArray(presetsRes.value.presets) ? presetsRes.value.presets : [];
  } else {
    failedDomains.push('dsp-presets');
    engineFailedDomains.push('dsp-presets');
    logDiag(
      'audio-console',
      'Failed to read DSP presets',
      presetsRes.status === 'rejected' ? presetsRes.reason : 'success=false',
    );
  }

  if (rgSetRes.status === 'fulfilled' && rgSetRes.value.success) {
    const withRg = Number.isFinite(rgSetRes.value.preampWithRg) ? rgSetRes.value.preampWithRg : 0;
    const withoutRg = Number.isFinite(rgSetRes.value.preampWithoutRg)
      ? rgSetRes.value.preampWithoutRg
      : 0;
    hostData.rgSourceMode = rgSetRes.value.sourceMode;
    hostData.rgProcMode = rgSetRes.value.processingMode;
    hostData.rgPreampWith = withRg;
    hostData.rgPreampWithout = withoutRg;
    engine.rgSourceMode = rgSetRes.value.sourceMode;
    engine.rgProcessingMode = rgSetRes.value.processingMode;
    engine.preampWithRg = withRg;
    engine.preampWithoutRg = withoutRg;
  } else {
    failedDomains.push('replaygain');
    engineFailedDomains.push('replaygain');
    logDiag(
      'audio-console',
      'Failed to read ReplayGain settings',
      rgSetRes.status === 'rejected' ? rgSetRes.reason : 'success=false',
    );
  }

  if (key) {
    if (rgTrackRes.status === 'fulfilled' && rgTrackRes.value && rgTrackRes.value.success) {
      const row = rgTrackRes.value.results?.[0];
      if (row && row.success) hostData.rgTrackInfo = row;
    } else {
      failedDomains.push('replaygain-track');
      logDiag(
        'audio-console',
        'Failed to read track ReplayGain tags',
        rgTrackRes.status === 'rejected' ? rgTrackRes.reason : 'success=false',
      );
    }

    if (extraTfRes.status === 'fulfilled' && extraTfRes.value && extraTfRes.value.success) {
      hostData.dynamicRange = parseDynamicRangeTag(extraTfRes.value.result);
    } else {
      failedDomains.push('dynamic-range');
      logDiag(
        'audio-console',
        'Failed to evaluate Dynamic Range tag',
        extraTfRes.status === 'rejected' ? extraTfRes.reason : 'success=false',
      );
    }
  }

  if (includeAvailableDsps) {
    if (availRes.status === 'fulfilled' && availRes.value && availRes.value.success) {
      engine.availableDsps = Array.isArray(availRes.value.dsps) ? availRes.value.dsps : [];
    } else {
      failedDomains.push('dsp-available');
      engineFailedDomains.push('dsp-available');
      logDiag(
        'audio-console',
        'Failed to read available DSP processors',
        availRes.status === 'rejected' ? availRes.reason : 'success=false',
      );
    }
  }

  return { hostData, engine, failedDomains };
}

/**
 * Pure synchronous Signal Path evaluator. Recomputes verdicts and all 8 stages instantly
 * in memory when playback volume, mute, or order changes — zero C++ IPC required.
 */
export function buildSignalPathReport(
  playback: PlaybackSnapshot,
  outputState: OutputDeviceState,
  hostData: SignalPathHostData = EMPTY_SIGNAL_HOST_DATA,
  volumeState?: VolumeSnapshot,
): SignalPathReport {
  const track = playback.track;
  if (!track) {
    return {
      verdict: 'idle',
      verdictTitle: 'No Active Stream',
      verdictSubtitle: 'Start playing a track to inspect the live audio chain.',
      telemetryChips: [],
      stages: [],
    };
  }

  const tech = playback.tech;
  const codec = (tech?.codec || track.codec || 'AUDIO').toUpperCase();
  const sampleRate = tech?.sampleRate || track.sampleRate || 0;
  const bitrate = tech?.bitrate || track.bitrate || 0;
  const bitDepth = tech?.bitDepth || null;
  const channels = tech?.channels || track.channels || 2;
  const isLossless = isLosslessCodec(codec);
  const isDsd = isDsdCodec(codec);
  const isHiRes = (isLossless && sampleRate > 48000) || isDsd;

  const outputBitDepth = hostData.outputBitDepth ?? outputState.bitDepth ?? 0;
  const bufferLength = hostData.bufferLength ?? outputState.bufferLength ?? 0;
  const useDither = hostData.useDither ?? outputState.useDither ?? false;
  const useFades = hostData.useFades ?? outputState.useFades ?? false;
  const outputModuleName = hostData.outputModuleName ?? outputState.currentOutputModule ?? '';
  const outputDeviceName =
    hostData.outputDeviceName ||
    outputState.currentDeviceName ||
    outputState.currentOutputName ||
    'Default Output';

  const dsps = hostData.dsps;
  const dspPreset = hostData.dspPreset;
  const rgSourceMode = hostData.rgSourceMode;
  const rgProcMode = hostData.rgProcMode;
  const rgPreampWith = hostData.rgPreampWith;
  const rgPreampWithout = hostData.rgPreampWithout;
  const rgTrackInfo = hostData.rgTrackInfo;
  const dynamicRange = hostData.dynamicRange;
  const failedDomains = hostData.failedDomains ?? [];
  const dspFailed = failedDomains.includes('dsp');
  const rgFailed = failedDomains.includes('replaygain');
  const telemetryIncomplete = dspFailed || rgFailed;

  const stages: SignalPathStage[] = [];
  const reasonsEnhanced: string[] = [];
  const reasonsWarn: string[] = [];

  const backendKind = classifyOutputBackend(outputModuleName, outputDeviceName);
  const isExclusive = isExclusiveBackend(backendKind);
  const hasActiveDsps = dsps.length > 0;
  const isNativeDsdRate = sampleRate >= 2_000_000;
  const vol = volumeState ?? playback;
  const isUnityVol = isUnityVolume(vol);

  // Pre-evaluate ReplayGain so DSD native transport checks reflect real software scaling
  const isShuffled = playback.order.startsWith('shuffle') || playback.order === 'random';
  const effectiveSource = rgSourceMode === 'auto' ? (isShuffled ? 'track' : 'album') : rgSourceMode;
  const rgEnabled = rgSourceMode !== 'none' && rgProcMode !== 'none';

  let rgApplied = false;
  let rgBadge = 'Off';
  let rgSubtitle = 'Disabled · No gain scaling';
  let rgEnhancedReason: string | null = null;

  if (rgEnabled) {
    const usesGain = rgProcMode === 'gain' || rgProcMode === 'gain_and_peak';
    const usesPeak = rgProcMode === 'peak' || rgProcMode === 'gain_and_peak';
    const rawGain =
      effectiveSource === 'track'
        ? rgTrackInfo?.trackGainRaw
        : (rgTrackInfo?.albumGainRaw ?? rgTrackInfo?.trackGainRaw);
    const rawPeak =
      effectiveSource === 'track'
        ? rgTrackInfo?.trackPeakRaw
        : (rgTrackInfo?.albumPeakRaw ?? rgTrackInfo?.trackPeakRaw);

    const hasTrackRg = typeof rawGain === 'number' && Number.isFinite(rawGain);
    const totalGain = usesGain
      ? (hasTrackRg ? rawGain : 0) + (hasTrackRg ? rgPreampWith : rgPreampWithout)
      : 0;
    const modeLabel = effectiveSource === 'track' ? 'Track' : 'Album';

    if (usesGain && Math.abs(totalGain) >= 0.05) {
      rgApplied = true;
      rgBadge = formatSignedDb(totalGain);
      rgEnhancedReason = `ReplayGain ${formatSignedDb(totalGain)}`;
      const peakStr = rgTrackInfo?.trackPeak
        ? ` · Peak ${Number(rgTrackInfo.trackPeak).toFixed(3)}`
        : '';
      rgSubtitle = `${modeLabel} mode active${peakStr}`;
    } else if (usesPeak && typeof rawPeak === 'number' && rawPeak > 1.0) {
      rgApplied = true;
      rgBadge = 'Limiter';
      rgEnhancedReason = 'Peak Limiter';
      rgSubtitle = `${modeLabel} mode · Clip prevention active`;
    } else {
      rgBadge = '0.00 dB';
      rgSubtitle = hasTrackRg
        ? `${modeLabel} mode · Unity gain`
        : `${modeLabel} mode enabled · Track untagged`;
    }
  } else if (rgTrackInfo?.hasReplayGain) {
    const parts: string[] = [];
    if (rgTrackInfo.albumGain) parts.push(`Album ${rgTrackInfo.albumGain}`);
    if (rgTrackInfo.trackPeak) parts.push(`Peak ${Number(rgTrackInfo.trackPeak).toFixed(3)}`);
    rgSubtitle = `Bypassed (${parts.join(' · ')})`;
  }

  const canCarryDop =
    backendKind !== 'wasapi-exclusive' || outputBitDepth === 0 || outputBitDepth >= 24;
  const isNativeDsdTransport =
    isDsd &&
    isExclusive &&
    canCarryDop &&
    !hasActiveDsps &&
    isNativeDsdRate &&
    isUnityVol &&
    !rgApplied &&
    !useFades;
  const isWasapiDop = isNativeDsdTransport && backendKind === 'wasapi-exclusive';
  const pcmBitDepth = isDsd ? null : bitDepth;
  const isBitTruncated = Boolean(
    !isDsd && pcmBitDepth && outputBitDepth > 0 && outputBitDepth < pcmBitDepth,
  );
  const resamplerDsp = dsps.find((d) => RESAMPLER_DSP_RE.test(d.name));

  // Telemetry chips strip (DAC-style instant read)
  const telemetryChips: Array<{ label: string; highlight?: boolean; warn?: boolean }> = [];
  telemetryChips.push({ label: codec, highlight: isLossless });
  if (isWasapiDop) {
    telemetryChips.push({ label: 'DSD DoP', highlight: true });
  } else if (isNativeDsdTransport) {
    telemetryChips.push({ label: '1-bit DSD', highlight: true });
  } else if (isDsd) {
    telemetryChips.push({ label: 'DSD→PCM', highlight: isExclusive, warn: !isExclusive });
  } else if (pcmBitDepth && outputBitDepth > 0) {
    telemetryChips.push({
      label:
        pcmBitDepth === outputBitDepth
          ? `${pcmBitDepth}-bit Match`
          : `${pcmBitDepth}→${outputBitDepth}-bit`,
      highlight: !isBitTruncated,
      warn: isBitTruncated,
    });
  } else if (pcmBitDepth) {
    telemetryChips.push({ label: `${pcmBitDepth}-bit` });
  }
  if (sampleRate > 0) {
    telemetryChips.push({ label: formatSampleRate(sampleRate), highlight: isHiRes });
  }
  if (bitrate > 0) {
    telemetryChips.push({ label: formatBitrate(bitrate) });
  }
  if (dynamicRange) {
    telemetryChips.push({ label: dynamicRange });
  }
  if (resamplerDsp) {
    telemetryChips.push({ label: 'Resampled', warn: true });
  }

  // 1. Source File stage
  const sourceSub = [
    formatChannels(channels),
    isDsd ? '1-bit' : bitDepth ? `${bitDepth}-bit` : '',
    formatSampleRate(sampleRate),
    bitrate > 0 ? formatBitrate(bitrate) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  stages.push({
    id: 'source',
    icon: 'source',
    label: `Source · ${codec}`,
    subtitle: sourceSub,
    badge: isDsd ? 'DSD' : isHiRes ? 'Hi-Res' : isLossless ? 'Lossless' : 'Lossy',
    tone: isLossless ? 'pure' : 'muted',
  });

  // 2. Decoder & Core Engine stage (foobar2000 v2 real internal 64-bit float pipeline or native DSD)
  if (isNativeDsdTransport) {
    stages.push({
      id: 'decoder',
      icon: 'decoder',
      label: 'DSD Stream Engine',
      subtitle: isWasapiDop
        ? '1-bit DSD over PCM (DoP) · Bit-exact container'
        : 'Direct 1-bit DSD · No PCM conversion',
      badge: isWasapiDop ? 'DSD DoP' : '1-bit DSD',
      tone: 'pure',
    });
  } else if (isDsd) {
    const dsdConvertReason = !isExclusive
      ? 'Windows Shared Mixer converts DSD to PCM'
      : !canCarryDop
        ? `WASAPI Exclusive ${outputBitDepth}-bit output cannot carry 24-bit DoP`
        : hasActiveDsps
          ? 'DSD decoded to 64-bit PCM for DSP chain'
          : !isNativeDsdRate
            ? 'SACD decoder outputting PCM stream'
            : rgApplied
              ? 'DSD converted to PCM for ReplayGain scaling'
              : !isUnityVol
                ? 'DSD converted to PCM for software volume'
                : 'DSD converted to PCM for output fades';
    if (isExclusive && !hasActiveDsps && !rgApplied && isUnityVol && !useFades) {
      reasonsEnhanced.push('DSD→PCM conversion');
    }
    stages.push({
      id: 'decoder',
      icon: 'decoder',
      label: 'DSD → PCM Engine',
      subtitle: dsdConvertReason,
      badge: 'DSD→PCM',
      tone: isExclusive ? 'enhanced' : 'warn',
    });
  } else {
    stages.push({
      id: 'decoder',
      icon: 'decoder',
      label: 'Core Audio Engine',
      subtitle: 'foobar2000 v2 · 64-bit Float PCM',
      badge: '64-bit',
      tone: 'pure',
    });
  }

  // 3. ReplayGain stage
  if (rgEnhancedReason) {
    reasonsEnhanced.push(rgEnhancedReason);
  }

  stages.push({
    id: 'replaygain',
    icon: 'replaygain',
    label: 'ReplayGain',
    subtitle: rgFailed
      ? rgEnabled
        ? `${rgSubtitle} · Telemetry unverified`
        : 'Unable to verify ReplayGain settings'
      : rgSubtitle,
    badge: rgFailed && !rgEnabled ? 'Unavailable' : rgBadge,
    tone: rgFailed ? 'warn' : rgApplied ? 'enhanced' : rgEnabled ? 'pure' : 'muted',
    target: 'engine',
  });

  // 4. DSP Chain (single bypassed/unavailable node when empty, or one node per active DSP in execution order)
  if (dsps.length === 0) {
    stages.push({
      id: 'dsp',
      icon: 'dsp',
      label: 'DSP Chain',
      subtitle: dspFailed ? 'Unable to verify active processors' : 'No active processors',
      badge: dspFailed ? 'Unavailable' : 'Bypassed',
      tone: dspFailed ? 'warn' : 'muted',
      target: 'engine',
    });
  } else {
    reasonsEnhanced.push(
      resamplerDsp ? `Resampler (${resamplerDsp.name})` : `DSP (${dsps.length})`,
    );
    dsps.forEach((d, idx) => {
      const isResampler = RESAMPLER_DSP_RE.test(d.name);
      stages.push({
        id: `dsp-${d.index}-${idx}`,
        icon: 'dsp',
        label: dsps.length > 1 ? `DSP ${String(idx + 1).padStart(2, '0')} · ${d.name}` : d.name,
        subtitle: isResampler
          ? 'Sample-rate conversion active'
          : dspPreset
            ? `Preset · ${dspPreset}`
            : 'Active DSP processor',
        badge: isResampler ? 'Resampling' : 'Active',
        tone: 'enhanced',
        target: 'engine',
      });
    });
  }

  // 5. Volume & Output Fades stage
  if (vol.isMuted) {
    reasonsEnhanced.push('Muted');
  } else if (!isUnityVol) {
    reasonsEnhanced.push(`Vol ${formatSignedDb(vol.volumeDb)}`);
  }
  if (useFades) {
    reasonsEnhanced.push('Output Fades');
  }

  stages.push({
    id: 'volume',
    icon: 'volume',
    label: 'Volume & Fades',
    subtitle: vol.isMuted
      ? 'Output muted'
      : isUnityVol
        ? useFades
          ? 'Unity gain · Output fades on'
          : 'Unity gain · Fades off'
        : `Software scaling · ${useFades ? 'Fades on' : 'Fades off'}`,
    badge: vol.isMuted ? 'Muted' : isUnityVol ? '0.00 dB' : formatSignedDb(vol.volumeDb),
    tone: isUnityVol && !useFades ? 'pure' : 'enhanced',
    action: !isUnityVol || vol.isMuted ? 'lock-volume' : undefined,
  });

  // 6. Bit-Depth Quantization & Dither stage
  if (useDither && !isNativeDsdTransport) {
    reasonsEnhanced.push('Dither');
  }

  if (isNativeDsdTransport) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: isWasapiDop
        ? '1-bit DoP stream · Dither bypassed'
        : 'Native 1-bit stream · Dither bypassed',
      badge: isWasapiDop ? 'DoP' : 'Native',
      tone: 'pure',
    });
  } else if (isBitTruncated) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}→${outputBitDepth}-bit truncated · ${useDither ? 'Dither on' : 'Dither off'}`,
      badge: `${pcmBitDepth}→${outputBitDepth}-bit`,
      tone: 'warn',
    });
  } else if (pcmBitDepth && outputBitDepth > pcmBitDepth) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}→${outputBitDepth}-bit zero-padded · ${useDither ? 'Dither on (alters LSB)' : 'Dither off'}`,
      badge: `${pcmBitDepth}→${outputBitDepth}-bit`,
      tone: useDither ? 'enhanced' : 'pure',
    });
  } else if (pcmBitDepth && outputBitDepth === pcmBitDepth) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}-bit exact match · ${useDither ? 'Dither on (alters LSB)' : 'Dither off'}`,
      badge: `${pcmBitDepth}-bit`,
      tone: useDither ? 'enhanced' : 'pure',
    });
  } else {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${outputBitDepth > 0 ? `${outputBitDepth}-bit output` : 'Float output'} · ${useDither ? 'Dither on' : 'Dither off'}`,
      badge: outputBitDepth > 0 ? `${outputBitDepth}-bit` : 'PCM',
      tone: useDither ? 'enhanced' : 'pure',
    });
  }

  // 7. Output Transport (Driver & Buffer) stage
  if (!isExclusive) {
    reasonsWarn.push('Windows Shared Mixer (may resample)');
  }
  if (isBitTruncated) {
    reasonsWarn.push(`Bit depth truncated (${bitDepth}→${outputBitDepth}-bit)`);
  }

  const backendLabel = formatBackendLabel(backendKind);
  const backendBadge =
    backendKind === 'wasapi-exclusive' ? 'Exclusive' : formatBackendShortBadge(backendKind);
  const bufStr = formatBufferMs(bufferLength);
  const transportSub = [
    bufStr ? `${bufStr} buffer` : '',
    isExclusive ? 'OS mixer bypassed' : 'OS mixer active (may resample)',
  ]
    .filter(Boolean)
    .join(' · ');

  stages.push({
    id: 'transport',
    icon: 'transport',
    label: backendLabel,
    subtitle: transportSub,
    badge: backendBadge,
    tone: isExclusive ? 'pure' : 'warn',
    target: 'output',
  });

  // 8. Hardware Endpoint stage
  const cleanOutputName = outputDeviceName
    .replace(/^(?:Default|Exclusive|WASAPI[^:]*|ASIO|KS)\s*:\s*/i, '')
    .replace(/\s*\[(?:exclusive|shared)\]\s*$/i, '')
    .trim();

  stages.push({
    id: 'output',
    icon: 'output',
    label: cleanOutputName || outputDeviceName,
    subtitle: isExclusive ? 'Direct hardware endpoint' : 'System shared audio endpoint',
    badge: isExclusive ? 'Direct' : 'Shared',
    tone: isExclusive && !isBitTruncated ? 'pure' : 'warn',
    target: 'output',
  });

  // Overall audiophile verdict
  let verdict: SignalVerdictKind;
  let verdictTitle: string;
  let verdictSubtitle: string;

  if (!isLossless) {
    verdict = 'lossy';
    verdictTitle = 'Lossy Source';
    verdictSubtitle = reasonsWarn.length > 0 ? reasonsWarn[0] : `Decoded from ${codec} compression`;
  } else if (!isExclusive) {
    verdict = 'os-mixer';
    verdictTitle = 'OS Mixer Active';
    verdictSubtitle = 'Switch to WASAPI Exclusive, ASIO, or KS for Bit-Perfect';
  } else if (isBitTruncated) {
    verdict = 'bit-truncated';
    verdictTitle = 'Bit-Depth Truncated';
    verdictSubtitle = reasonsWarn.join(' · ');
  } else if (reasonsEnhanced.length > 0) {
    verdict = 'enhanced';
    verdictTitle = 'Enhanced Signal Path';
    const missingTelemetry = [dspFailed ? 'DSP chain' : '', rgFailed ? 'ReplayGain' : '']
      .filter(Boolean)
      .join(' & ');
    verdictSubtitle = telemetryIncomplete
      ? `${reasonsEnhanced.join(' · ')} · ${missingTelemetry} telemetry unavailable`
      : reasonsEnhanced.join(' · ');
  } else if (telemetryIncomplete) {
    verdict = 'enhanced';
    verdictTitle = 'Telemetry Incomplete';
    const missingTelemetry = [dspFailed ? 'DSP chain' : '', rgFailed ? 'ReplayGain' : '']
      .filter(Boolean)
      .join(' & ');
    verdictSubtitle = `Unable to verify ${missingTelemetry} — Bit-Perfect status unconfirmed`;
  } else {
    verdict = 'bit-perfect';
    verdictTitle = 'Bit-Perfect';
    verdictSubtitle = isWasapiDop
      ? 'Bit-exact 1-bit DSD over PCM (DoP) to hardware'
      : isNativeDsdTransport
        ? 'Direct 1-bit DSD stream to hardware'
        : 'Unaltered lossless PCM direct to hardware';
  }

  return {
    verdict,
    verdictTitle,
    verdictSubtitle,
    telemetryChips,
    stages,
  };
}

export async function inspectSignalPath(
  playback: PlaybackSnapshot,
  outputState: OutputDeviceState,
  volumeState?: VolumeSnapshot,
): Promise<SignalPathReport> {
  if (!playback.track) {
    return buildSignalPathReport(playback, outputState, EMPTY_SIGNAL_HOST_DATA, volumeState);
  }
  const { hostData } = await fetchAudioConsoleSnapshot(playback.track, outputState, false);
  return buildSignalPathReport(playback, outputState, hostData, volumeState);
}
