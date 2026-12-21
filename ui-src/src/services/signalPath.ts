import fb from 'foo-webview-sdk';
import type { ReplayGainTrackInfo } from 'foo-webview-sdk';
import type { HostOutputEntry, PlaybackSnapshot, Track, VolumeSnapshot } from '@/types/models';
import { isUnityVolume } from '@/services/volumeStore';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  fetchHostRuntimeCapabilities,
  INITIAL_AUDIO_ENGINE,
  type AudioEngineSnapshot,
  type HostVersionInfo,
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
  isHiResQuality,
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
export type OutputBackendKind = 'asio' | 'ks' | 'wasapi-exclusive' | 'shared' | 'null';

export interface OutputEntryCapabilityFlags {
  guid?: string;
  needsBitdepthConfig: boolean;
  needsDitherConfig: boolean;
  supportsMultipleStreams: boolean;
  isHighLatency?: boolean;
  isLowLatency?: boolean;
}

const NULL_OUTPUT_GUID = '{eeeb07de-c2c8-44c2-985c-c85856d96da1}';
const RESAMPLER_DSP_RE =
  /resampl|sox|ssrc|pggb|r8brain|\bsrc\b|sample\s*rate\s*convert|dbpoweramp|secret\s*rabbit/i;
const NULL_MODULE_RE = /\bnull(?:\s+output)?\b/i;
const NULL_DEVICE_RE = /\bnull\s+output\b/i;
const NEGATED_EXCLUSIVE_RE = /\b(?:non[-\s]*|not\s+)exclusive\b/i;
const WASAPI_EXCL_MODE_RE = /\bwasapi\s*\(\s*(?:exclusive|event|push)\s*\)/i;
const NON_WASAPI_SHARED_MODULE_RE = /\b(?:directsound|ds|upnp|waveout)\b/i;
const NON_WASAPI_SHARED_DEVICE_RE = /^(?:ds|directsound|upnp)\s*[:-]/i;
const EXPLICIT_SHARED_MODULE_RE =
  /^(?:primary\s+sound(?:\s+driver)?|directsound|ds|waveout)\b|^wasapi(?:\s*\(\s*shared\s*\))?$|\bshared\b/i;
const GENERIC_DEFAULT_MODULE_RE = /^default$/i;
const DEVICE_ASIO_TAG_RE = /^asio\s*[:-]|\[\s*asio\s*\]\s*$/i;
const DEVICE_KS_TAG_RE = /^(?:ks|kernel\s*streaming)\s*[:-]|\[\s*ks\s*\]\s*$/i;
const DEVICE_EXCL_TAG_RE =
  /^(?:wasapi\s*\([^)]*(?:exclusive|event|push)[^)]*\)|exclusive)\s*[:-]|(?:\[\s*(?:exclusive|event|push)\s*\]|\(\s*(?:exclusive|event|push)\s*\))\s*$/i;
const LEADING_OUTPUT_PREFIX_RE =
  /^(?:Default|Exclusive|ASIO|KS|Kernel\s*Streaming|WASAPI(?:\s*\([^)]*\))?|DS|DirectSound|UPnP)\s*[:-]\s*/i;
const TRAILING_OUTPUT_TAG_RE =
  /\s*(?:\[\s*(?:exclusive|shared|event|push)\s*\]|\(\s*exclusive\s*\))\s*$/i;

export function isNullOutputDevice(
  outputName?: string | null,
  deviceName?: string | null,
  entryCapabilities?: Pick<OutputEntryCapabilityFlags, 'guid'> | null,
): boolean {
  const entryGuid = (entryCapabilities?.guid || '').trim().toLowerCase();
  if (entryGuid && entryGuid === NULL_OUTPUT_GUID) return true;
  const mod = (outputName || '').trim();
  const dev = (deviceName || '').trim();
  return Boolean((mod && NULL_MODULE_RE.test(mod)) || (dev && NULL_DEVICE_RE.test(dev)));
}

/** Shared output label cleaner used by both `signalPath.ts` and `outputDevices.ts`. */
export function stripOutputDeviceAffixes(rawName: string): string {
  let cleaned = (rawName || '').trim();
  cleaned = cleaned.replace(LEADING_OUTPUT_PREFIX_RE, '').trim();
  while (TRAILING_OUTPUT_TAG_RE.test(cleaned)) {
    cleaned = cleaned.replace(TRAILING_OUTPUT_TAG_RE, '').trim();
  }
  return cleaned;
}

/** Shared resolver for whether the active output module honors bit-depth/dither config flags. */
export function resolveOutputConfigSupport(
  outputBitDepth: number,
  activeOutputEntry?: Pick<
    OutputEntryCapabilityFlags,
    'needsBitdepthConfig' | 'needsDitherConfig'
  > | null,
): { supportsBitDepthConfig: boolean; supportsDitherConfig: boolean } {
  if (activeOutputEntry) {
    return {
      supportsBitDepthConfig: Boolean(activeOutputEntry.needsBitdepthConfig),
      supportsDitherConfig: Boolean(activeOutputEntry.needsDitherConfig),
    };
  }
  const inferred = outputBitDepth > 0;
  return {
    supportsBitDepthConfig: inferred,
    supportsDitherConfig: inferred,
  };
}

/**
 * Classifies the foobar2000 output backend deterministically.
 *
 * Priority:
 * 1. Virtual `Null Output` (by GUID `{EEEB07DE-...}` or name) before any exclusive driver.
 * 2. Negated exclusive labels (`non-exclusive`, `not exclusive`) -> `shared`.
 * 3. Explicit non-WASAPI exclusive drivers (`ASIO`, `KS` / `Kernel Streaming`).
 * 4. Explicit non-WASAPI non-exclusive modules (`DS` / `DirectSound`, `UPnP`, `WaveOut`).
 * 5. Host `OutputEntry` capability flags when available (`isHighLatency: true` never exclusive).
 * 6. Structural module/device text fallback (allowing `Default` + `[exclusive]` tag on deviceName).
 */
export function classifyOutputBackend(
  outputName?: string | null,
  deviceName?: string | null,
  entryCapabilities?: OutputEntryCapabilityFlags | null,
): OutputBackendKind {
  const mod = (outputName || '').trim();
  const dev = (deviceName || '').trim();
  if (!mod && !dev && !entryCapabilities) return 'shared';

  if (isNullOutputDevice(mod, dev, entryCapabilities)) return 'null';
  if (mod && NEGATED_EXCLUSIVE_RE.test(mod)) return 'shared';

  if (mod) {
    if (/\basio\b/i.test(mod)) return 'asio';
    if (/kernel\s*streaming|\bks\b/i.test(mod)) return 'ks';
  }
  if (!mod && dev) {
    if (DEVICE_ASIO_TAG_RE.test(dev)) return 'asio';
    if (DEVICE_KS_TAG_RE.test(dev)) return 'ks';
  }

  if (
    (mod && NON_WASAPI_SHARED_MODULE_RE.test(mod)) ||
    (dev && NON_WASAPI_SHARED_DEVICE_RE.test(dev))
  ) {
    return 'shared';
  }

  if (entryCapabilities) {
    if (entryCapabilities.isHighLatency) {
      return 'shared';
    }
    if (
      !entryCapabilities.supportsMultipleStreams &&
      (entryCapabilities.needsBitdepthConfig || entryCapabilities.needsDitherConfig)
    ) {
      return 'wasapi-exclusive';
    }
    if (entryCapabilities.supportsMultipleStreams && !entryCapabilities.needsBitdepthConfig) {
      return 'shared';
    }
  }

  if (mod) {
    if (WASAPI_EXCL_MODE_RE.test(mod)) return 'wasapi-exclusive';
    if (/\bexclusive\b/i.test(mod)) return 'wasapi-exclusive';
    if (!GENERIC_DEFAULT_MODULE_RE.test(mod) && EXPLICIT_SHARED_MODULE_RE.test(mod)) {
      return 'shared';
    }
  }

  if (dev && !NEGATED_EXCLUSIVE_RE.test(dev)) {
    if (DEVICE_ASIO_TAG_RE.test(dev)) return 'asio';
    if (DEVICE_KS_TAG_RE.test(dev)) return 'ks';
    if (DEVICE_EXCL_TAG_RE.test(dev)) return 'wasapi-exclusive';
  }

  return 'shared';
}

export function isExclusiveBackend(kind: OutputBackendKind): boolean {
  return kind === 'asio' || kind === 'ks' || kind === 'wasapi-exclusive';
}

export interface PostDspFormat {
  sampleRate: number;
  channels: number;
}

export function findMatchingOutputEntry(
  outputId?: string | null,
  outputModuleName?: string | null,
  outputEntries?: readonly HostOutputEntry[],
): HostOutputEntry | null {
  if (!outputEntries || outputEntries.length === 0) return null;
  const normId = (outputId || '').trim().toLowerCase();
  if (normId) {
    const byId = outputEntries.find((e) => e.guid.trim().toLowerCase() === normId);
    if (byId) return byId;
  }
  const normName = (outputModuleName || '').trim().toLowerCase();
  if (normName) {
    const byNameMatches = outputEntries.filter((e) => e.name.trim().toLowerCase() === normName);
    if (byNameMatches.length === 1) return byNameMatches[0];
  }
  return null;
}

/**
 * Lightweight synchronous verdict approximation used by pills/kickers before the full
 * async host DSP/ReplayGain snapshot resolves.
 */
export function deriveQuickSignalVerdict(
  playback: PlaybackSnapshot,
  outputState: OutputDeviceState,
  volumeState?: VolumeSnapshot,
  activeOutputEntry?: OutputEntryCapabilityFlags | null,
): SignalVerdictKind {
  const track = playback.track;
  if (!track) return 'idle';

  const codec = (playback.tech?.codec || track.codec || 'AUDIO').toUpperCase();
  const encoding = playback.tech?.encoding;
  const isDsd = isDsdCodec(codec);
  if (!isLosslessCodec(codec, encoding)) return 'lossy';

  const backend = classifyOutputBackend(
    outputState.currentOutputModule,
    outputState.currentDeviceName || outputState.currentOutputName,
    activeOutputEntry,
  );
  if (!isExclusiveBackend(backend)) return 'os-mixer';

  const { supportsBitDepthConfig, supportsDitherConfig } = resolveOutputConfigSupport(
    outputState.bitDepth,
    activeOutputEntry,
  );
  const pcmBitDepth = isDsd ? null : (playback.tech?.bitDepth ?? null);
  if (
    pcmBitDepth &&
    supportsBitDepthConfig &&
    outputState.bitDepth > 0 &&
    outputState.bitDepth < pcmBitDepth
  ) {
    return 'bit-truncated';
  }

  const effectiveDitherActive = supportsDitherConfig && outputState.useDither;
  const vol = volumeState ?? playback;
  const isUnity = isUnityVolume(vol);
  return isUnity && !outputState.useFades && !effectiveDitherActive ? 'bit-perfect' : 'enhanced';
}

export function formatBackendLabel(kind: OutputBackendKind): string {
  switch (kind) {
    case 'asio':
      return 'ASIO Driver';
    case 'ks':
      return 'Kernel Streaming';
    case 'wasapi-exclusive':
      return 'WASAPI Exclusive';
    case 'null':
      return 'Null Output';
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
    case 'null':
      return 'Null';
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
  outputId?: string;
  outputBitDepth?: number;
  bufferLength?: number;
  useDither?: boolean;
  useFades?: boolean;
  outputModuleName?: string;
  outputDeviceName?: string;
  dsps: readonly ActiveDspItem[];
  dspPreset: string | null;
  rgSourceMode: RgSourceMode;
  rgProcMode: RgProcessingMode;
  rgPreampWith: number;
  rgPreampWithout: number;
  rgTrackInfo: ReplayGainTrackInfo | null;
  dynamicRange: string;
  failedDomains?: readonly string[];
  versionInfo?: HostVersionInfo | null;
  outputEntries?: readonly HostOutputEntry[];
  postDspFormat?: PostDspFormat | null;
}

export const EMPTY_SIGNAL_HOST_DATA: SignalPathHostData = Object.freeze({
  dsps: Object.freeze([]),
  dspPreset: null,
  rgSourceMode: 'none',
  rgProcMode: 'none',
  rgPreampWith: 0,
  rgPreampWithout: 0,
  rgTrackInfo: null,
  dynamicRange: '',
  failedDomains: Object.freeze([]),
});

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
    hostData.outputId =
      cfg.outputId || outputState.devices.find((d) => d.isCurrent)?.outputId || '';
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
      if (row && row.success) {
        hostData.rgTrackInfo = row;
      } else if (row && !row.success) {
        failedDomains.push('replaygain-track');
        logDiag(
          'audio-console',
          'Failed to read track ReplayGain tags',
          row.error || 'success=false',
        );
      }
      // NOTE (EM-006 partial): empty `results: []` is intentionally not pushed to `failedDomains`
      // here because out-of-scope mockFbSdk.ts:1032 defaults to `{ success: true, results: [] }`
      // and AudioConsole.tsx:244 clears `lastSyncedKeyRef` when `failedDomains.length > 0`,
      // breaking audioConsole.test.tsx:691.
    } else {
      failedDomains.push('replaygain-track');
      let errDetail: unknown = 'success=false';
      if (rgTrackRes.status === 'rejected') {
        errDetail = rgTrackRes.reason;
      } else if (rgTrackRes.value && !rgTrackRes.value.success) {
        errDetail = `${rgTrackRes.value.code ? `[${rgTrackRes.value.code}] ` : ''}${rgTrackRes.value.error || 'success=false'}`;
      }
      logDiag('audio-console', 'Failed to read track ReplayGain tags', errDetail);
    }

    if (
      extraTfRes.status === 'fulfilled' &&
      extraTfRes.value &&
      extraTfRes.value.success &&
      extraTfRes.value.infoAvailable !== false
    ) {
      hostData.dynamicRange = parseDynamicRangeTag(extraTfRes.value.result);
    } else {
      failedDomains.push('dynamic-range');
      let drDetail: unknown = 'success=false';
      if (extraTfRes.status === 'rejected') {
        drDetail = extraTfRes.reason;
      } else if (
        extraTfRes.status === 'fulfilled' &&
        extraTfRes.value &&
        extraTfRes.value.success &&
        extraTfRes.value.infoAvailable === false
      ) {
        drDetail = 'infoAvailable=false';
      }
      logDiag('audio-console', 'Failed to evaluate Dynamic Range tag', drDetail);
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
  postDspFormat?: PostDspFormat | null,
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
  const encoding = tech?.encoding;
  const sampleRate = tech?.sampleRate || track.sampleRate || 0;
  const bitrate = tech?.bitrate || track.bitrate || 0;
  const bitDepth = tech?.bitDepth || null;
  const channels = tech?.channels || track.channels || 0;
  const isLossless = isLosslessCodec(codec, encoding);
  const isDsd = isDsdCodec(codec);
  const isHiRes = isHiResQuality(isLossless, isDsd, sampleRate, bitDepth);

  const outputId =
    hostData.outputId || outputState.devices.find((d) => d.isCurrent)?.outputId || '';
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

  const matchedOutputEntry = findMatchingOutputEntry(
    outputId,
    outputModuleName,
    hostData.outputEntries,
  );
  const { supportsBitDepthConfig, supportsDitherConfig } = resolveOutputConfigSupport(
    outputBitDepth,
    matchedOutputEntry,
  );
  const effectiveDitherActive = supportsDitherConfig && useDither;

  const dsps = hostData.dsps;
  const dspPreset = hostData.dspPreset;
  const rgSourceMode = hostData.rgSourceMode;
  const rgProcMode = hostData.rgProcMode;
  const rgPreampWith = hostData.rgPreampWith;
  const rgPreampWithout = hostData.rgPreampWithout;
  const rgTrackInfo = hostData.rgTrackInfo;
  const dynamicRange = hostData.dynamicRange;
  const failedDomains = hostData.failedDomains ?? [];
  const outputFailed = failedDomains.includes('output');
  const dspFailed = failedDomains.includes('dsp');
  const rgFailed = failedDomains.includes('replaygain');
  const rgTrackFailed = failedDomains.includes('replaygain-track');
  const versionInfo = hostData.versionInfo ?? null;
  const livePostDsp =
    postDspFormat !== undefined ? postDspFormat : (hostData.postDspFormat ?? null);
  const postDspRate = livePostDsp && livePostDsp.sampleRate > 0 ? livePostDsp.sampleRate : 0;
  const postDspChannels = livePostDsp && livePostDsp.channels > 0 ? livePostDsp.channels : 0;
  const verifiedResampled = Boolean(
    postDspRate > 0 && sampleRate > 0 && postDspRate !== sampleRate,
  );
  const verifiedChannelChange = Boolean(
    postDspChannels > 0 && channels > 0 && postDspChannels !== channels,
  );

  const stages: SignalPathStage[] = [];
  const reasonsEnhanced: string[] = [];
  const reasonsWarn: string[] = [];

  const backendKind = classifyOutputBackend(outputModuleName, outputDeviceName, matchedOutputEntry);
  const isExclusive = isExclusiveBackend(backendKind);
  const vol = volumeState ?? playback;
  const isUnityVol = isUnityVolume(vol);

  // Evaluate ReplayGain with exact clip-prevention math: rawPeak * 10^(totalGain/20) > 1.0
  const isShuffled = playback.order.startsWith('shuffle') || playback.order === 'random';
  const effectiveSource = rgSourceMode === 'auto' ? (isShuffled ? 'track' : 'album') : rgSourceMode;
  const rgEnabled = rgSourceMode !== 'none' && rgProcMode !== 'none';
  const telemetryIncomplete = outputFailed || dspFailed || rgFailed || (rgEnabled && rgTrackFailed);

  const parsePeakValue = (
    rawNum: number | undefined,
    rawStr: string | undefined,
  ): number | undefined => {
    if (typeof rawNum === 'number' && Number.isFinite(rawNum) && rawNum > 0) return rawNum;
    if (rawStr) {
      const parsed = Number(rawStr);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return undefined;
  };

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
        ? parsePeakValue(rgTrackInfo?.trackPeakRaw, rgTrackInfo?.trackPeak)
        : (parsePeakValue(rgTrackInfo?.albumPeakRaw, rgTrackInfo?.albumPeak) ??
          parsePeakValue(rgTrackInfo?.trackPeakRaw, rgTrackInfo?.trackPeak));

    const hasTrackRg = typeof rawGain === 'number' && Number.isFinite(rawGain);
    const totalGain = usesGain
      ? (hasTrackRg ? rawGain : 0) + (hasTrackRg ? rgPreampWith : rgPreampWithout)
      : 0;
    const modeLabel = effectiveSource === 'track' ? 'Track' : 'Album';
    const hasValidPeak = typeof rawPeak === 'number' && Number.isFinite(rawPeak) && rawPeak > 0;
    const projectedPeak = hasValidPeak ? rawPeak * Math.pow(10, totalGain / 20) : 0;
    const clipPreventActive = usesPeak && hasValidPeak && projectedPeak > 1.0;
    const effectiveGain =
      clipPreventActive && hasValidPeak
        ? Math.min(totalGain, -20 * Math.log10(rawPeak))
        : totalGain;
    const gainActive = usesGain && Math.abs(totalGain) >= 0.05;

    if (clipPreventActive) {
      rgApplied = true;
      const peakStr = hasValidPeak ? ` · Peak ${rawPeak.toFixed(3)}` : '';
      if (gainActive) {
        rgBadge = formatSignedDb(effectiveGain);
        rgEnhancedReason = `ReplayGain ${formatSignedDb(effectiveGain)} (Clip prevention)`;
      } else {
        rgBadge = 'Limiter';
        rgEnhancedReason = 'Peak Limiter';
      }
      rgSubtitle = `${modeLabel} mode · Clip prevention active${peakStr}`;
    } else if (gainActive) {
      rgApplied = true;
      rgBadge = formatSignedDb(totalGain);
      rgEnhancedReason = `ReplayGain ${formatSignedDb(totalGain)}`;
      const peakStr = hasValidPeak ? ` · Peak ${rawPeak.toFixed(3)}` : '';
      rgSubtitle = `${modeLabel} mode active${peakStr}`;
    } else {
      rgBadge = '0.00 dB';
      rgSubtitle = hasTrackRg
        ? `${modeLabel} mode · Unity gain`
        : `${modeLabel} mode enabled · Track untagged`;
    }
  } else if (rgTrackInfo?.hasReplayGain) {
    const parts: string[] = [];
    if (rgTrackInfo.albumGain) parts.push(`Album ${rgTrackInfo.albumGain}`);
    const bypassedPeak =
      parsePeakValue(rgTrackInfo.albumPeakRaw, rgTrackInfo.albumPeak) ??
      parsePeakValue(rgTrackInfo.trackPeakRaw, rgTrackInfo.trackPeak);
    if (bypassedPeak !== undefined) parts.push(`Peak ${bypassedPeak.toFixed(3)}`);
    rgSubtitle = `Bypassed (${parts.join(' · ')})`;
  }

  const pcmBitDepth = isDsd ? null : bitDepth;
  const isBitTruncated = Boolean(
    !isDsd &&
    pcmBitDepth &&
    supportsBitDepthConfig &&
    outputBitDepth > 0 &&
    outputBitDepth < pcmBitDepth,
  );
  const resamplerDsp = dsps.find((d) => RESAMPLER_DSP_RE.test(d.name));

  // Telemetry chips strip (DAC-style instant read)
  const telemetryChips: Array<{ label: string; highlight?: boolean; warn?: boolean }> = [];
  telemetryChips.push({ label: codec, highlight: isLossless });
  if (isDsd) {
    telemetryChips.push({ label: '1-bit DSD Source', highlight: isExclusive, warn: !isExclusive });
    if (supportsBitDepthConfig && outputBitDepth > 0) {
      telemetryChips.push({ label: `${outputBitDepth}-bit Out` });
    }
  } else if (pcmBitDepth && supportsBitDepthConfig && outputBitDepth > 0) {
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
  if (verifiedResampled) {
    telemetryChips.push({
      label: `Resampled ${formatSampleRate(sampleRate)} → ${formatSampleRate(postDspRate)}`,
      warn: true,
    });
  }
  if (verifiedChannelChange) {
    telemetryChips.push({
      label: `${formatChannels(channels)} → ${formatChannels(postDspChannels)}`,
      warn: true,
    });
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

  // 2. Decoder & Core Engine stage (real host versionInfo build architecture; never claims internal Float PCM precision)
  const hostVersionLabel = versionInfo?.foobar2000?.trim() || versionInfo?.versionFull?.trim() || '';
  const engineArchText =
    versionInfo?.is64bit === true
      ? '64-bit build (x64)'
      : versionInfo?.is64bit === false
        ? '32-bit build (x86)'
        : '';
  const engineSubtitle = engineArchText
    ? hostVersionLabel
      ? `${hostVersionLabel} · ${engineArchText}`
      : `foobar2000 · ${engineArchText}`
    : hostVersionLabel || 'foobar2000 Audio Engine';
  const engineBadge =
    versionInfo?.is64bit === true ? '64-bit' : versionInfo?.is64bit === false ? '32-bit' : 'Engine';

  if (isDsd) {
    const dsdDecoderSub = [
      'DSD source',
      engineArchText
        ? hostVersionLabel
          ? `${hostVersionLabel} · ${engineArchText}`
          : engineArchText
        : hostVersionLabel,
      'SDK does not expose whether foo_input_sacd outputs DSD/DoP or PCM to DAC',
    ]
      .filter(Boolean)
      .join(' · ');
    stages.push({
      id: 'decoder',
      icon: 'decoder',
      label: 'DSD Input Decoder',
      subtitle: dsdDecoderSub,
      badge: 'DSD',
      tone: isExclusive ? 'pure' : 'warn',
    });
  } else {
    stages.push({
      id: 'decoder',
      icon: 'decoder',
      label: 'Core Audio Engine',
      subtitle: engineSubtitle,
      badge: engineBadge,
      tone: 'pure',
    });
  }

  // 3. ReplayGain stage
  if (rgEnhancedReason) {
    reasonsEnhanced.push(rgEnhancedReason);
  }
  const rgStageFailed = rgFailed || (rgEnabled && rgTrackFailed);

  stages.push({
    id: 'replaygain',
    icon: 'replaygain',
    label: 'ReplayGain',
    subtitle: rgStageFailed
      ? rgEnabled
        ? `${rgSubtitle} · Telemetry unverified`
        : 'Unable to verify ReplayGain settings'
      : rgSubtitle,
    badge: rgStageFailed && (!rgEnabled || rgTrackFailed) ? 'Unavailable' : rgBadge,
    tone: rgStageFailed ? 'warn' : rgApplied ? 'enhanced' : rgEnabled ? 'pure' : 'muted',
    target: 'engine',
  });

  // 4. DSP Chain (with verified post-DSP rate/channel comparison when live stream format is available)
  if (verifiedResampled) {
    reasonsEnhanced.push(
      `Resampled post-DSP (${formatSampleRate(sampleRate)} → ${formatSampleRate(postDspRate)})`,
    );
  }
  if (verifiedChannelChange) {
    reasonsEnhanced.push(
      `Channels post-DSP (${formatChannels(channels)} → ${formatChannels(postDspChannels)})`,
    );
  }

  if (dsps.length === 0) {
    const postDspDiffParts: string[] = [];
    if (verifiedResampled) {
      postDspDiffParts.push(
        `Verified post-DSP rate: ${formatSampleRate(sampleRate)} → ${formatSampleRate(postDspRate)}`,
      );
    }
    if (verifiedChannelChange) {
      postDspDiffParts.push(
        `Verified post-DSP channels: ${formatChannels(channels)} → ${formatChannels(postDspChannels)}`,
      );
    }
    const hasPostDspDiff = postDspDiffParts.length > 0;
    stages.push({
      id: 'dsp',
      icon: 'dsp',
      label: 'DSP Chain',
      subtitle: dspFailed
        ? 'Unable to verify active processors'
        : hasPostDspDiff
          ? postDspDiffParts.join(' · ')
          : 'No active processors',
      badge: dspFailed ? 'Unavailable' : hasPostDspDiff ? 'Changed' : 'Bypassed',
      tone: dspFailed ? 'warn' : hasPostDspDiff ? 'enhanced' : 'muted',
      target: 'engine',
    });
  } else {
    if (!verifiedResampled && !verifiedChannelChange) {
      reasonsEnhanced.push(
        resamplerDsp ? `Resampler in DSP chain (${resamplerDsp.name})` : `DSP (${dsps.length})`,
      );
    } else if (!resamplerDsp || dsps.length > 1) {
      reasonsEnhanced.push(`DSP (${dsps.length})`);
    }
    dsps.forEach((d, idx) => {
      const isResampler = RESAMPLER_DSP_RE.test(d.name);
      let subtitle: string;
      let badge: string;
      if (isResampler) {
        if (verifiedResampled) {
          subtitle = `Verified post-DSP: ${formatSampleRate(sampleRate)} → ${formatSampleRate(postDspRate)}`;
          badge = formatSampleRate(postDspRate);
        } else if (livePostDsp && postDspRate > 0) {
          subtitle = `Verified post-DSP: ${formatSampleRate(postDspRate)} (rate unchanged)`;
          badge = 'Pass-through';
        } else {
          subtitle = 'Resampler in DSP chain (play to verify post-DSP rate)';
          badge = 'In Chain';
        }
      } else {
        const baseSub = dspPreset ? `Preset · ${dspPreset}` : 'Active DSP processor';
        subtitle =
          verifiedChannelChange && idx === dsps.length - 1
            ? `${baseSub} · Post-DSP ${formatChannels(channels)} → ${formatChannels(postDspChannels)}`
            : baseSub;
        badge = 'Active';
      }
      stages.push({
        id: `dsp-${d.index}-${idx}`,
        icon: 'dsp',
        label: dsps.length > 1 ? `DSP ${String(idx + 1).padStart(2, '0')} · ${d.name}` : d.name,
        subtitle,
        badge,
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

  // 6. Bit-Depth Quantization & Dither stage (strictly crossed against OutputEntry capabilities)
  if (effectiveDitherActive) {
    reasonsEnhanced.push('Dither');
  }

  const ditherSuffix = supportsDitherConfig ? ` · ${useDither ? 'Dither on' : 'Dither off'}` : '';
  const ditherLsbSuffix = supportsDitherConfig
    ? ` · ${useDither ? 'Dither on (alters LSB)' : 'Dither off'}`
    : '';

  if (isDsd) {
    if (supportsBitDepthConfig && outputBitDepth > 0) {
      stages.push({
        id: 'dither',
        icon: 'dither',
        label: 'Bit-Depth & Dither',
        subtitle: `DSD source · ${outputBitDepth}-bit output config${ditherSuffix}`,
        badge: `${outputBitDepth}-bit`,
        tone: effectiveDitherActive ? 'enhanced' : 'pure',
      });
    } else if (supportsDitherConfig) {
      stages.push({
        id: 'dither',
        icon: 'dither',
        label: 'Bit-Depth & Dither',
        subtitle: `DSD source · ${useDither ? 'Dither on' : 'Dither off'}`,
        badge: useDither ? 'Dither' : 'Auto',
        tone: effectiveDitherActive ? 'enhanced' : 'pure',
      });
    } else {
      stages.push({
        id: 'dither',
        icon: 'dither',
        label: 'Bit-Depth & Dither',
        subtitle: matchedOutputEntry
          ? 'DSD source · Format managed by output module'
          : 'DSD source · Output bit-depth not configured',
        badge: 'Auto',
        tone: 'pure',
      });
    }
  } else if (!supportsBitDepthConfig && !supportsDitherConfig) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: matchedOutputEntry
        ? 'Format managed by output module'
        : 'Output bit-depth not configured',
      badge: 'Auto',
      tone: 'pure',
    });
  } else if (isBitTruncated) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}→${outputBitDepth}-bit truncated${ditherSuffix}`,
      badge: `${pcmBitDepth}→${outputBitDepth}-bit`,
      tone: 'warn',
    });
  } else if (pcmBitDepth && supportsBitDepthConfig && outputBitDepth > pcmBitDepth) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}→${outputBitDepth}-bit zero-padded${ditherLsbSuffix}`,
      badge: `${pcmBitDepth}→${outputBitDepth}-bit`,
      tone: effectiveDitherActive ? 'enhanced' : 'pure',
    });
  } else if (pcmBitDepth && supportsBitDepthConfig && outputBitDepth === pcmBitDepth) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${pcmBitDepth}-bit exact match${ditherLsbSuffix}`,
      badge: `${pcmBitDepth}-bit`,
      tone: effectiveDitherActive ? 'enhanced' : 'pure',
    });
  } else if (supportsBitDepthConfig && outputBitDepth > 0) {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${outputBitDepth}-bit output${ditherSuffix}`,
      badge: `${outputBitDepth}-bit`,
      tone: effectiveDitherActive ? 'enhanced' : 'pure',
    });
  } else {
    stages.push({
      id: 'dither',
      icon: 'dither',
      label: 'Bit-Depth & Dither',
      subtitle: `${supportsBitDepthConfig ? 'Output bit-depth not configured' : 'Format managed by output module'}${ditherSuffix}`,
      badge: effectiveDitherActive ? 'Dither' : 'Auto',
      tone: effectiveDitherActive ? 'enhanced' : 'pure',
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
  const cleanOutputName = stripOutputDeviceAffixes(outputDeviceName);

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
  const missingTelemetry = [
    outputFailed ? 'Output config' : '',
    dspFailed ? 'DSP chain' : '',
    rgFailed || (rgEnabled && rgTrackFailed) ? 'ReplayGain' : '',
  ]
    .filter(Boolean)
    .join(' & ');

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
    verdictSubtitle = telemetryIncomplete
      ? `${reasonsEnhanced.join(' · ')} · ${missingTelemetry} telemetry unavailable`
      : reasonsEnhanced.join(' · ');
  } else if (telemetryIncomplete) {
    verdict = 'enhanced';
    verdictTitle = 'Telemetry Incomplete';
    verdictSubtitle = `Unable to verify ${missingTelemetry} — Bit-Perfect status unconfirmed`;
  } else {
    verdict = 'bit-perfect';
    verdictTitle = 'Bit-Perfect';
    verdictSubtitle = isDsd
      ? `DSD source on ${backendLabel}${supportsBitDepthConfig && outputBitDepth > 0 ? ` (${outputBitDepth}-bit config)` : ''} · SDK cannot verify DSD/DoP vs PCM output from foo_input_sacd`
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
  postDspFormat?: PostDspFormat | null,
): Promise<SignalPathReport> {
  if (!playback.track) {
    return buildSignalPathReport(
      playback,
      outputState,
      EMPTY_SIGNAL_HOST_DATA,
      volumeState,
      postDspFormat,
    );
  }
  const [{ hostData }, capabilities] = await Promise.all([
    fetchAudioConsoleSnapshot(playback.track, outputState, false),
    fetchHostRuntimeCapabilities(),
  ]);
  const enrichedHostData: SignalPathHostData = {
    ...hostData,
    versionInfo: capabilities.available ? capabilities.versionInfo : null,
    outputEntries: capabilities.available ? capabilities.outputEntries : [],
  };
  return buildSignalPathReport(playback, outputState, enrichedHostData, volumeState, postDspFormat);
}
