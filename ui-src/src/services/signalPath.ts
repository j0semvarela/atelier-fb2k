import fb from 'foo-webview-sdk';
import type { ReplayGainTrackInfo } from 'foo-webview-sdk';
import type { PlaybackSnapshot } from '@/types/models';
import type { OutputDeviceState } from '@/hooks/usePlayback';
import {
  formatBitrate,
  formatChannels,
  formatSampleRate,
  formatSignedDb,
  isDsdCodec,
  isLosslessCodec,
  trackKey,
} from '@/utils/format';

interface ActiveDspItem {
  index: number;
  guid: string;
  name: string;
}

export type SignalVerdictKind = 'bit-perfect' | 'enhanced' | 'os-mixer' | 'lossy' | 'idle';
export type StageTone = 'pure' | 'enhanced' | 'warn' | 'muted';
export type StageIconKind = 'source' | 'replaygain' | 'dsp' | 'volume' | 'output';
export type OutputBackendKind = 'asio' | 'ks' | 'wasapi-exclusive' | 'shared';

const RESAMPLER_DSP_RE = /resampl|sox|ssrc|pgb|r8brain/i;

/**
 * Inspects BOTH the foobar2000 output module name (`outputName`) and hardware device
 * label (`deviceName`) so ASIO, Kernel Streaming, and WASAPI Exclusive are NEVER
 * misclassified as Windows Shared Mixer when the driver tag only appears in one field.
 */
export function classifyOutputBackend(
  outputName?: string | null,
  deviceName?: string | null,
): OutputBackendKind {
  const combined = `${outputName || ''} ${deviceName || ''}`.trim();
  if (!combined) return 'shared';
  if (/\basio\b/i.test(combined)) return 'asio';
  if (/kernel\s*streaming|\bks\b/i.test(combined)) return 'ks';
  if (/exclusive/i.test(combined)) return 'wasapi-exclusive';
  return 'shared';
}

export function isExclusiveBackend(kind: OutputBackendKind): boolean {
  return kind !== 'shared';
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
  id: StageIconKind;
  label: string;
  subtitle: string;
  badge: string;
  tone: StageTone;
  action?: 'lock-volume';
}

export interface SignalPathReport {
  verdict: SignalVerdictKind;
  verdictTitle: string;
  verdictSubtitle: string;
  telemetryChips: Array<{ label: string; highlight?: boolean; warn?: boolean }>;
  stages: SignalPathStage[];
}

function formatBufferMs(raw: number): string {
  if (!raw || !Number.isFinite(raw) || raw <= 0) return '';
  const ms = raw < 50 ? Math.round(raw * 1000) : Math.round(raw);
  return `${ms} ms`;
}

export async function inspectSignalPath(
  playback: PlaybackSnapshot,
  outputState: OutputDeviceState,
): Promise<SignalPathReport> {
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

  let outputBitDepth = outputState.bitDepth || 0;
  let bufferLength = outputState.bufferLength || 0;
  let useDither = outputState.useDither ?? false;
  let useFades = outputState.useFades ?? false;
  let outputModuleName = outputState.currentOutputModule || '';
  let outputDeviceName =
    outputState.currentDeviceName || outputState.currentOutputName || 'Default Output';

  let dsps: ActiveDspItem[] = [];
  let dspPreset: string | null = null;

  let rgSourceMode: 'none' | 'track' | 'album' | 'auto' = 'none';
  let rgProcMode: 'none' | 'gain' | 'gain_and_peak' | 'peak' = 'none';
  let rgPreampWith = 0;
  let rgPreampWithout = 0;
  let rgTrackInfo: ReplayGainTrackInfo | null = null;
  let dynamicRange = '';

  if (fb.isAvailable()) {
    const key = trackKey(track);
    const [outCfgRes, dspRes, rgSetRes, rgTrackRes, extraTfRes] = await Promise.allSettled([
      fb.config.getOutputConfig(),
      fb.dsp.getChain(),
      fb.replaygain.getSettings(),
      fb.replaygain.get(key),
      fb.titleformat.eval(
        '$if2(%DYNAMIC RANGE%,$if2(%ALBUM DYNAMIC RANGE%,$if2(%DR%,%ALBUM DR%)))',
        key,
      ),
    ]);

    if (outCfgRes.status === 'fulfilled' && outCfgRes.value.success) {
      const cfg = outCfgRes.value;
      outputBitDepth = cfg.bitDepth || 0;
      bufferLength = cfg.bufferLength || 0;
      useDither = Boolean(cfg.useDither);
      useFades = Boolean(cfg.useFades);
      outputModuleName = cfg.outputName || outputState.currentOutputModule || '';
      outputDeviceName =
        cfg.deviceName ||
        outputState.currentDeviceName ||
        cfg.outputName ||
        outputState.currentOutputName ||
        'Default Output';
    }

    if (dspRes.status === 'fulfilled' && dspRes.value.success) {
      dsps = Array.isArray(dspRes.value.dsps) ? dspRes.value.dsps : [];
      dspPreset = dspRes.value.activePreset || null;
    }

    if (rgSetRes.status === 'fulfilled' && rgSetRes.value.success) {
      rgSourceMode = rgSetRes.value.sourceMode;
      rgProcMode = rgSetRes.value.processingMode;
      rgPreampWith = rgSetRes.value.preampWithRg || 0;
      rgPreampWithout = rgSetRes.value.preampWithoutRg || 0;
    }

    if (rgTrackRes.status === 'fulfilled' && rgTrackRes.value.success) {
      const row = rgTrackRes.value.results?.[0];
      if (row && row.success) rgTrackInfo = row;
    }

    if (extraTfRes.status === 'fulfilled' && extraTfRes.value.success) {
      const rawDr = (extraTfRes.value.result || '').trim();
      if (rawDr && rawDr !== '?' && /^\d{1,2}$/.test(rawDr)) {
        dynamicRange = `DR${rawDr}`;
      } else if (rawDr && /^DR\d{1,2}$/i.test(rawDr)) {
        dynamicRange = rawDr.toUpperCase();
      }
    }
  }

  const stages: SignalPathStage[] = [];
  const reasonsEnhanced: string[] = [];
  const reasonsWarn: string[] = [];

  const backendKind = classifyOutputBackend(outputModuleName, outputDeviceName);
  const isExclusive = isExclusiveBackend(backendKind);
  const isBitTruncated = Boolean(
    !isDsd && bitDepth && outputBitDepth > 0 && outputBitDepth < bitDepth,
  );
  const resamplerDsp = dsps.find((d) => RESAMPLER_DSP_RE.test(d.name));

  // Telemetry chips strip (DAC-style instant read)
  const telemetryChips: Array<{ label: string; highlight?: boolean; warn?: boolean }> = [];
  telemetryChips.push({ label: codec, highlight: isLossless });
  if (isDsd) {
    telemetryChips.push({ label: '1-bit DSD', highlight: true });
  } else if (bitDepth && outputBitDepth > 0) {
    telemetryChips.push({
      label: bitDepth === outputBitDepth ? `${bitDepth}-bit Match` : `${bitDepth}→${outputBitDepth}-bit`,
      highlight: !isBitTruncated,
      warn: isBitTruncated,
    });
  } else if (bitDepth) {
    telemetryChips.push({ label: `${bitDepth}-bit` });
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

  // 1. Source stage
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
    label: `Source · ${codec}`,
    subtitle: sourceSub,
    badge: isDsd ? 'DSD' : isHiRes ? 'Hi-Res' : isLossless ? 'Lossless' : 'Lossy',
    tone: isLossless ? 'pure' : 'muted',
  });

  // 2. ReplayGain stage
  const isShuffled = playback.order.startsWith('shuffle') || playback.order === 'random';
  const effectiveSource =
    rgSourceMode === 'auto' ? (isShuffled ? 'track' : 'album') : rgSourceMode;
  const rgEnabled = rgSourceMode !== 'none' && rgProcMode !== 'none';

  let rgApplied = false;
  let rgBadge = 'Off';
  let rgSubtitle = 'Disabled · No gain scaling';

  if (rgEnabled) {
    const usesGain = rgProcMode === 'gain' || rgProcMode === 'gain_and_peak';
    const usesPeak = rgProcMode === 'peak' || rgProcMode === 'gain_and_peak';
    const rawGain =
      effectiveSource === 'track'
        ? rgTrackInfo?.trackGainRaw
        : rgTrackInfo?.albumGainRaw ?? rgTrackInfo?.trackGainRaw;
    const rawPeak =
      effectiveSource === 'track'
        ? rgTrackInfo?.trackPeakRaw
        : rgTrackInfo?.albumPeakRaw ?? rgTrackInfo?.trackPeakRaw;

    const hasTrackRg = typeof rawGain === 'number' && Number.isFinite(rawGain);
    const totalGain = usesGain
      ? (hasTrackRg ? rawGain : 0) + (hasTrackRg ? rgPreampWith : rgPreampWithout)
      : 0;
    const modeLabel = effectiveSource === 'track' ? 'Track' : 'Album';

    if (usesGain && Math.abs(totalGain) >= 0.05) {
      rgApplied = true;
      rgBadge = formatSignedDb(totalGain);
      reasonsEnhanced.push(`ReplayGain ${formatSignedDb(totalGain)}`);
      const peakStr = rgTrackInfo?.trackPeak ? ` · Peak ${Number(rgTrackInfo.trackPeak).toFixed(3)}` : '';
      rgSubtitle = `${modeLabel} mode active${peakStr}`;
    } else if (usesPeak && typeof rawPeak === 'number' && rawPeak > 1.0) {
      rgApplied = true;
      rgBadge = 'Limiter';
      reasonsEnhanced.push('Peak Limiter');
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

  stages.push({
    id: 'replaygain',
    label: 'ReplayGain',
    subtitle: rgSubtitle,
    badge: rgBadge,
    tone: rgApplied ? 'enhanced' : 'pure',
  });

  // 3. DSP Chain stage
  if (dsps.length === 0) {
    stages.push({
      id: 'dsp',
      label: 'DSP Chain',
      subtitle: 'No active processors',
      badge: 'Bypassed',
      tone: 'pure',
    });
  } else {
    const names = dsps.map((d) => d.name).join(' → ');
    reasonsEnhanced.push(resamplerDsp ? `Resampler (${resamplerDsp.name})` : `DSP (${dsps.length})`);
    stages.push({
      id: 'dsp',
      label: dspPreset ? `DSP · ${dspPreset}` : 'DSP Chain',
      subtitle: names,
      badge: resamplerDsp ? 'Resampling' : `${dsps.length} Active`,
      tone: 'enhanced',
    });
  }

  // 4. Volume & Dither stage
  const isUnityVol =
    !playback.isMuted && (playback.volume >= 100 || Math.abs(playback.volumeDb) < 0.05);

  if (playback.isMuted) {
    reasonsEnhanced.push('Muted');
  } else if (!isUnityVol) {
    reasonsEnhanced.push(`Vol ${formatSignedDb(playback.volumeDb)}`);
  }
  if (useDither) {
    reasonsEnhanced.push('Dither');
  }

  stages.push({
    id: 'volume',
    label: 'Volume & Dither',
    subtitle: playback.isMuted
      ? 'Output muted'
      : isUnityVol
        ? useDither
          ? 'Unity gain · Dither enabled (alters LSB)'
          : 'Unity gain · Dither off'
        : `Software scaling${useDither ? ' · Dither on' : ''}`,
    badge: playback.isMuted ? 'Muted' : isUnityVol ? '0.00 dB' : formatSignedDb(playback.volumeDb),
    tone: isUnityVol && !useDither ? 'pure' : 'enhanced',
    action: !isUnityVol || playback.isMuted ? 'lock-volume' : undefined,
  });

  // 5. Audio Output / DAC stage
  if (!isExclusive) {
    reasonsWarn.push('Windows Shared Mixer (may resample)');
  }
  if (isBitTruncated) {
    reasonsWarn.push(`Bit depth truncated (${bitDepth}→${outputBitDepth}-bit)`);
  }
  if (useFades) {
    reasonsEnhanced.push('Output Fades');
  }

  const cleanOutputName = outputDeviceName
    .replace(/^(?:Default|Exclusive|WASAPI[^:]*|ASIO|KS)\s*:\s*/i, '')
    .replace(/\s*\[(?:exclusive|shared)\]\s*$/i, '')
    .trim();
  const outMeta = [
    outputBitDepth > 0 && !isDsd ? `${outputBitDepth}-bit` : '',
    formatBufferMs(bufferLength),
    useFades ? 'Fades On' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const backendLabel = formatBackendLabel(backendKind);
  const backendBadge =
    backendKind === 'wasapi-exclusive' ? 'Exclusive' : formatBackendShortBadge(backendKind);

  stages.push({
    id: 'output',
    label: cleanOutputName || outputDeviceName,
    subtitle: outMeta ? `${backendLabel} · ${outMeta}` : backendLabel,
    badge: backendBadge,
    tone: isExclusive && !isBitTruncated ? 'pure' : 'warn',
  });

  // Overall audiophile verdict
  let verdict: SignalVerdictKind;
  let verdictTitle: string;
  let verdictSubtitle: string;

  if (!isLossless) {
    verdict = 'lossy';
    verdictTitle = 'Lossy Source';
    verdictSubtitle =
      reasonsWarn.length > 0 ? reasonsWarn[0] : `Decoded from ${codec} compression`;
  } else if (reasonsWarn.length > 0) {
    verdict = 'os-mixer';
    verdictTitle = isBitTruncated ? 'Bit-Depth Truncated' : 'OS Mixer Active';
    verdictSubtitle = isExclusive
      ? reasonsWarn.join(' · ')
      : 'Switch to WASAPI Exclusive, ASIO, or KS for Bit-Perfect';
  } else if (reasonsEnhanced.length > 0) {
    verdict = 'enhanced';
    verdictTitle = 'Enhanced Signal Path';
    verdictSubtitle = reasonsEnhanced.join(' · ');
  } else {
    verdict = 'bit-perfect';
    verdictTitle = 'Bit-Perfect';
    verdictSubtitle = isDsd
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
