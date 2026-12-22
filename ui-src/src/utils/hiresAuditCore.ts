import { isDsdCodec, isLosslessCodec as checkLosslessCodec } from '@/utils/format';
import {
  AUDIT_FFT_SIZE,
  DrBlockStream,
  EbuR128LoudnessStream,
  accumulateBitDepthStats,
  chooseAuditFftSize,
  classifyEffectiveBitDepth,
  computeDynamicRange,
  computeStereoRealFftPower,
  computeTonalBalance,
  createBitDepthStats,
  createTruePeakState,
  extractDrBlocks,
  fftInPlace,
  getAuditFftPlan,
  getBs1770LayoutAssumption,
  linearToDbTp,
  measureChannelTruePeak,
  measureChannelTruePeakStreaming,
  type AuditFftPlan,
  type AuditFftSize,
  type DrBlock,
  type EffectiveBitDepth,
  type TonalBandMetric,
  type TruePeakChannelState,
} from '@/utils/audioDsp';

export type AuditMode = 'quick' | 'full';

export type HiResAuditVerdict =
  | 'authentic-hires'
  | 'dsd-noise-shaped'
  | 'clean-lossless'
  | 'upsampled'
  | 'suspected-transcode'
  | 'lossy-source';

export type TonalBand = TonalBandMetric;

export interface AuditPassageMeta {
  label: string;
  startSec: number;
  endSec: number;
  startCol: number;
  endCol: number;
}

export interface AuditProgress {
  completedWindows: number;
  totalWindows: number;
  fraction: number;
  stageLabel: string;
}

export interface HiResAuditOptions {
  mode?: AuditMode;
  bitDepth?: number;
  sampleRate?: number;
  channels?: number;
  encoding?: string;
  signal?: AbortSignal;
  bypassCache?: boolean;
  onProgress?: (progress: AuditProgress) => void;
}

export interface PcmAuditWindow {
  label: string;
  startSec: number;
  endSec: number;
  sampleRate: number;
  channels: Float32Array[];
  /** True when the host reported a truncated decode for this window */
  truncated?: boolean;
  /** True when the host resampled this decoded PCM window */
  resampled?: boolean;
}

export interface ScheduledWindow {
  label: string;
  startSec: number;
  endSec: number;
}

export type AuditReportFftSize = 1024 | 2048 | AuditFftSize;

export interface HiResAuditReport {
  mode: AuditMode;
  sampleRate: number;
  channels: number;
  durationSec: number;
  nyquist: number;
  /** Adaptive FFT window size selected for this track's sample rate (1024 / 2048 / 4096 / 8192 / 16384) */
  fftSize: AuditReportFftSize;
  codec: string;
  ceilingHz: number;
  /** Near-ultrasonic (22.5–30 kHz) broadband mean energy in dB (-120 when not Hi-Res) */
  ultrasonicDb: number;
  /** Far-ultrasonic (32–44 kHz or upper band) broadband mean energy in dB (-120 when N/A) */
  farUltrasonicDb: number;
  midBandDb: number;
  noiseFloorDb: number;
  truePeakDb: number;
  /** Actual oversampling factor used for True Peak FIR (`2` for >= 176.4 kHz, `4` below) */
  truePeakOversample: 2 | 4;
  /** ITU-R BS.1770-4 / EBU R128 gated Integrated Loudness in LUFS, or null for silence */
  integratedLufs: number | null;
  /** EBU Tech 3342 Loudness Range (LRA) in LU, or null when insufficient 3 s blocks exist */
  loudnessRangeLu: number | null;
  /** True when Loudness was estimated from sampled Quick passages rather than a Full Track scan */
  loudnessIsEstimated: boolean;
  /** Explicit 4-ch / 5-ch channel layout assumption notice when host SDK omits dwChannelMask */
  loudnessLayoutAssumption: string | null;
  estimatedDr: number;
  drExact: number;
  /** True when DR was estimated from sampled Quick passages rather than a Full Track scan */
  drIsEstimated: boolean;
  /** Total decoded seconds analyzed across all passages */
  analyzedSec: number;
  /** True when metrics come from sampled Quick passages rather than full-track coverage */
  isSampled: boolean;
  /** True when host reported truncation (`pcm.truncated`) on any decoded window */
  decodeTruncated: boolean;
  /** True when host reported resampling (`pcm.resampled`) on any decoded window */
  decodeResampled: boolean;
  /** Number of non-finite (`NaN` / `±Infinity`) PCM samples sanitized to 0 across decoded windows */
  nonFiniteSamples?: number;
  /** True when spectrogram columns do not cover 100% of track time continuously (sampled or capped pooling) */
  specHasTimeGaps: boolean;
  effectiveBitDepth: EffectiveBitDepth | null;
  isZeroPaddedBitDepth: boolean;
  /** Physical interpretation note for PCM Bit-Plane Occupancy */
  bitDepthNote: string | null;
  brickwallCutoffHz: number | null;
  spuriousToneHz: number | null;
  isDsdNoiseShaped: boolean;
  isAnalogRollOff: boolean;
  verdict: HiResAuditVerdict;
  verdictTitle: string;
  verdictDetail: string;
  /** High-res spectrogram matrix: `specCols` time columns x `specRows` linear-freq rows in dB (-120..0) */
  specCols: number;
  specRows: number;
  passageCount: number;
  passages: AuditPassageMeta[];
  specData: Float32Array;
  /** Peak frequency envelope across `specRows` linear bands (0..nyquist) in dB */
  peakEnvelopeDb: Float32Array;
  /** Mean spectral energy envelope across `specRows` linear bands (0..nyquist) in dB */
  avgEnvelopeDb: Float32Array;
  /** Full FFT-bin peak magnitude spectrum in dB (0..nyquist) for high-precision Log/Lin rendering */
  fullPeakBinsDb: Float32Array;
  /** Full FFT-bin mean power spectrum in dB (0..nyquist) for high-precision Log/Lin rendering */
  fullAvgBinsDb: Float32Array;
  /** 5-band descriptive Octave Energy Distribution relative to Midband (0 dB/oct = Pink Slope) */
  tonalBands: TonalBand[];
}

export const SPEC_ROWS = 256;
export const QUICK_COLS_PER_PASSAGE = 72; // 5 passages * 72 = 360 cols
export const SINGLE_WINDOW_COLS = 360;
export const FULL_TRACK_TARGET_COLS = 420;
export const MAX_FULL_CHUNK_BYTES = 20_000_000; // Strict <= 20 MiB per shared-memory decode

const MIN_DB = -120;

// ============================================================================
// Pure Spectral / Forensic Helpers
// ============================================================================

function medianOfSorted(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return MIN_DB;
  const mid = n >> 1;
  return n % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function percentileOf(values: number[], p: number): number {
  if (values.length === 0) return MIN_DB;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

/**
 * Computes a median-guarded band average in dB from `binsDb` over `[lowHz, highHz]`.
 * Trimming isolated narrowband outliers prevents single-frequency narrowband tones
 * (e.g., 29 kHz switching noise) from masquerading as broadband musical energy.
 */
function robustBandDb(
  binsDb: Float32Array,
  binHz: number,
  lowHz: number,
  highHz: number,
  trimTopFraction = 0.12,
): number {
  const b0 = Math.max(1, Math.floor(lowHz / binHz));
  const b1 = Math.min(binsDb.length - 1, Math.ceil(highHz / binHz));
  if (b1 < b0) return MIN_DB;

  const vals: number[] = [];
  for (let b = b0; b <= b1; b++) vals.push(binsDb[b]);
  if (vals.length === 0) return MIN_DB;
  if (vals.length <= 4 || trimTopFraction <= 0) {
    return vals.reduce((acc, v) => acc + v, 0) / vals.length;
  }

  vals.sort((a, b) => a - b);
  const keepCount = Math.max(2, Math.floor(vals.length * (1 - trimTopFraction)));
  let sum = 0;
  for (let i = 0; i < keepCount; i++) sum += vals[i];
  return sum / keepCount;
}

function estimateNoiseFloorDb(
  binsDb: Float32Array,
  binHz: number,
  nyquist: number,
  maxCapDb = -94,
): number {
  const startHz = nyquist > 24500 ? Math.max(24000, nyquist * 0.55) : nyquist * 0.88;
  const endHz = nyquist * 0.97;
  const b0 = Math.max(1, Math.floor(startHz / binHz));
  const b1 = Math.min(binsDb.length - 1, Math.floor(endHz / binHz));
  const vals: number[] = [];
  for (let b = b0; b <= b1; b++) vals.push(binsDb[b]);
  const measured = vals.length > 0 ? percentileOf(vals, 0.15) : MIN_DB;
  // Cap so bright recordings with musical energy reaching Nyquist never inflate the noise floor
  return Math.min(maxCapDb, measured);
}

/**
 * Detects a persistent narrowband ultrasonic tone (e.g., CRT/ADC/switching noise at ~29 kHz)
 * sticking >= 12 dB above its own quiet local ultrasonic flanks (`flankMed <= -90 dB`),
 * independent of distant anti-aliasing roll-offs near Nyquist.
 */
function detectSpuriousUltrasonicTone(
  avgBinsDb: Float32Array,
  binHz: number,
  nyquist: number,
): number | null {
  if (nyquist <= 26000) return null;

  const startBin = Math.max(2, Math.ceil(23500 / binHz));
  const endBin = Math.min(avgBinsDb.length - 4, Math.floor((nyquist * 0.95) / binHz));
  const flankRadius = Math.max(5, Math.round(1600 / binHz));
  const guardRadius = Math.max(3, Math.round(350 / binHz));

  let bestBin = -1;
  let bestProminence = 0;

  for (let b = startBin; b <= endBin; b++) {
    const val = avgBinsDb[b];
    if (val < -100) continue;
    if (val < avgBinsDb[b - 1] || val < avgBinsDb[b + 1]) continue;

    const flanks: number[] = [];
    for (let d = guardRadius; d <= flankRadius; d++) {
      if (b - d >= Math.max(1, startBin - flankRadius)) flanks.push(avgBinsDb[b - d]);
      if (b + d <= avgBinsDb.length - 1) flanks.push(avgBinsDb[b + d]);
    }
    if (flanks.length < 4) continue;

    flanks.sort((a, b2) => a - b2);
    const flankMed = medianOfSorted(flanks);
    const prominence = val - flankMed;

    if (prominence >= 12 && flankMed <= -90 && prominence > bestProminence) {
      bestProminence = prominence;
      bestBin = b;
    }
  }

  return bestBin > 0 ? bestBin * binHz : null;
}

interface UltrasonicPlateauStats {
  uncappedFloorDb: number;
  uncappedPeakFloorDb: number;
  nearUltraAvg: number;
  farUltraAvg: number;
  spreadDb: number;
  isFlatNoisePlateau: boolean;
}

function analyzeUltrasonicPlateau(
  avgBinsDb: Float32Array,
  peakBinsDb: Float32Array,
  binHz: number,
  nyquist: number,
  midBandDb: number,
): UltrasonicPlateauStats | null {
  if (nyquist <= 30000 || binHz <= 0) return null;
  const nearUltraAvg = robustBandDb(avgBinsDb, binHz, 22800, Math.min(nyquist * 0.72, 28500), 0.12);
  const farUltraAvg = robustBandDb(
    avgBinsDb,
    binHz,
    Math.max(30000, nyquist * 0.68),
    nyquist * 0.95,
    0.12,
  );
  const startHz = Math.max(25500, nyquist * 0.54);
  const endHz = nyquist * 0.95;
  const b0 = Math.max(1, Math.floor(startHz / binHz));
  const b1 = Math.min(avgBinsDb.length - 1, Math.floor(endHz / binHz));
  const vals: number[] = [];
  const pkVals: number[] = [];
  for (let b = b0; b <= b1; b++) {
    vals.push(avgBinsDb[b]);
    pkVals.push(peakBinsDb[b]);
  }
  if (vals.length < 8) return null;
  vals.sort((a, b) => a - b);
  pkVals.sort((a, b) => a - b);
  const p15 = vals[Math.floor(0.15 * (vals.length - 1))];
  const p85 = vals[Math.floor(0.85 * (vals.length - 1))];
  const pkP15 = pkVals[Math.floor(0.15 * (pkVals.length - 1))];
  const spreadDb = p85 - p15;
  const isFlatNoisePlateau =
    nearUltraAvg > -112 &&
    farUltraAvg >= nearUltraAvg - 2.5 &&
    spreadDb < 8 &&
    nearUltraAvg < midBandDb - 8;

  return {
    uncappedFloorDb: p15,
    uncappedPeakFloorDb: pkP15,
    nearUltraAvg,
    farUltraAvg,
    spreadDb,
    isFlatNoisePlateau,
  };
}

/**
 * Adaptive broadband ceiling detector: anchored to track level & noise floor, requiring
 * >= 400 Hz of sustained broadband energy so isolated narrowband tones cannot spoof it.
 */
function detectBroadbandCeilingHz(
  peakBinsDb: Float32Array,
  avgBinsDb: Float32Array,
  binHz: number,
  nyquist: number,
  midBandPeakDb: number,
  noiseFloorDb: number,
  peakFloorOverride?: number,
): number {
  const peakFloor =
    peakFloorOverride !== undefined
      ? peakFloorOverride
      : estimateNoiseFloorDb(peakBinsDb, binHz, nyquist, -86);
  const relThresh = Math.max(-88, Math.min(-72, midBandPeakDb - 50));
  const floorGuard = Math.max(noiseFloorDb + 12, peakFloor + 7);
  const peakThresh =
    peakFloorOverride !== undefined
      ? Math.max(relThresh, floorGuard)
      : Math.max(relThresh, Math.min(-68, floorGuard));

  const spanBins = Math.max(4, Math.min(24, Math.round(400 / binHz)));
  const minActive = Math.ceil(spanBins * 0.75);
  const topBin = Math.min(peakBinsDb.length - 1, Math.floor((nyquist * 0.985) / binHz));

  for (let b = topBin; b >= spanBins; b--) {
    let active = 0;
    for (let k = 0; k < spanBins; k++) {
      const idx = b - k;
      if (peakBinsDb[idx] >= peakThresh && avgBinsDb[idx] >= noiseFloorDb + 3.5) {
        active++;
      }
    }
    if (active >= minActive) {
      return Math.min(nyquist, b * binHz);
    }
  }

  for (let b = topBin; b >= 4; b--) {
    if (
      peakBinsDb[b] >= Math.max(-90, peakFloor + 6) &&
      peakBinsDb[b - 1] >= Math.max(-90, peakFloor + 6) &&
      peakBinsDb[b - 2] >= Math.max(-90, peakFloor + 6)
    ) {
      return Math.min(nyquist, b * binHz);
    }
  }
  return 0;
}

interface BrickwallResult {
  cutoffHz: number | null;
  kind: 'lossy' | 'cd-44k' | 'pcm-48k' | null;
  dropDb: number;
}

function refineBrickwallEdgeHz(
  peakBinsDb: Float32Array,
  binHz: number,
  loHz: number,
  hiHz: number,
  midLevel: number,
  fallbackHz: number,
): number {
  const bStart = Math.max(1, Math.floor(loHz / binHz));
  const bEnd = Math.min(peakBinsDb.length - 2, Math.ceil(hiHz / binHz));
  for (let b = bEnd; b >= bStart + 2; b--) {
    let above = 0;
    if (peakBinsDb[b] > midLevel) above++;
    if (peakBinsDb[b - 1] > midLevel) above++;
    if (peakBinsDb[b - 2] > midLevel) above++;
    if (above >= 2) {
      return (b + 1) * binHz;
    }
  }
  return fallbackHz;
}

/**
 * Detects genuine steep brickwall shelves at standard codec (16–20 kHz) and sample-rate
 * boundaries (22.05 kHz / 24 kHz) while ignoring smooth organic analog roll-offs.
 */
function detectBrickwallCutoff(
  peakBinsDb: Float32Array,
  avgBinsDb: Float32Array,
  binHz: number,
  nyquist: number,
  noiseFloorDb: number,
): BrickwallResult {
  const peakFloor = estimateNoiseFloorDb(peakBinsDb, binHz, nyquist, -86);
  const uncappedUpperFloor =
    nyquist > 26000 ? estimateNoiseFloorDb(avgBinsDb, binHz, nyquist, 0) : noiseFloorDb;

  // 1. Lossy transcode brickwall shelves (15.5 – 20.2 kHz); cutoffs >= 20.5 kHz in Hi-Res map to cd-44k
  const lossyCandidates = [15800, 16500, 17800, 18600, 19500, 20200];
  for (const fc of lossyCandidates) {
    if (fc + 1600 > nyquist) continue;
    const preAvg = robustBandDb(avgBinsDb, binHz, fc - 2200, fc - 450, 0.08);
    const postAvg = robustBandDb(
      avgBinsDb,
      binHz,
      fc + 450,
      Math.min(nyquist * 0.96, fc + 2600),
      0.12,
    );
    const prePk = robustBandDb(peakBinsDb, binHz, fc - 2200, fc - 450, 0.08);
    const postPk = robustBandDb(
      peakBinsDb,
      binHz,
      fc + 450,
      Math.min(nyquist * 0.96, fc + 2600),
      0.12,
    );

    const avgDrop = preAvg - postAvg;
    const pkDrop = prePk - postPk;
    const isSuppressedAbove =
      postAvg <= Math.max(-96, noiseFloorDb + 5) && postPk <= Math.max(-84, peakFloor + 7);

    if (preAvg > -94 && (avgDrop >= 18 || pkDrop >= 20) && avgDrop >= 14 && isSuppressedAbove) {
      const midLevel = (prePk + postPk) * 0.5;
      const refinedHz = refineBrickwallEdgeHz(
        peakBinsDb,
        binHz,
        fc - 700,
        Math.min(nyquist * 0.96, fc + 1400),
        midLevel,
        fc,
      );
      if (nyquist > 26000) {
        if (refinedHz >= 20500) {
          return { cutoffHz: refinedHz, kind: 'cd-44k', dropDb: Math.max(avgDrop, pkDrop) };
        }
        if (refinedHz >= 20300) {
          continue;
        }
      }
      return { cutoffHz: refinedHz, kind: 'lossy', dropDb: Math.max(avgDrop, pkDrop) };
    }
  }

  // 2. Upsampled 44.1 kHz (22.05 kHz) or 48 kHz (24.0 kHz) shelves inside Hi-Res containers
  if (nyquist > 26000) {
    const hiResBoundaries: Array<{ fc: number; kind: 'cd-44k' | 'pcm-48k' }> = [
      { fc: 22050, kind: 'cd-44k' },
      { fc: 24000, kind: 'pcm-48k' },
    ];

    for (const { fc, kind } of hiResBoundaries) {
      if (fc + 3200 > nyquist) continue;
      const preAvg = robustBandDb(avgBinsDb, binHz, fc - 3000, fc - 700, 0.08);
      const postAvg = robustBandDb(
        avgBinsDb,
        binHz,
        fc + 650,
        Math.min(nyquist * 0.94, fc + 4200),
        0.18,
      );
      const prePk = robustBandDb(peakBinsDb, binHz, fc - 3000, fc - 700, 0.08);
      const postPk = robustBandDb(
        peakBinsDb,
        binHz,
        fc + 650,
        Math.min(nyquist * 0.94, fc + 4200),
        0.18,
      );
      const upperBandAvg = robustBandDb(
        avgBinsDb,
        binHz,
        Math.min(nyquist * 0.9, Math.max(26500, fc + 4500)),
        nyquist * 0.95,
        0.12,
      );

      const avgDrop = preAvg - postAvg;
      const pkDrop = prePk - postPk;
      const postNearCappedFloor = postAvg <= Math.max(-100, noiseFloorDb + 5);
      const postNearUncappedFloor =
        postAvg <= uncappedUpperFloor + 4.5 && upperBandAvg >= postAvg - 3.5;

      if (
        prePk > -88 &&
        ((pkDrop >= 15 && avgDrop >= 10) || avgDrop >= 14) &&
        (postNearCappedFloor || postNearUncappedFloor)
      ) {
        return { cutoffHz: fc, kind, dropDb: Math.max(avgDrop, pkDrop) };
      }

      // Catch CD anti-aliasing filters cutting around 20.5–21.5 kHz whose transition lowers 19–21.35 kHz
      if (kind === 'cd-44k') {
        const altPreAvg = robustBandDb(avgBinsDb, binHz, 17800, 20200, 0.08);
        const altPrePk = robustBandDb(peakBinsDb, binHz, 17800, 20200, 0.08);
        const altPostAvg = robustBandDb(
          avgBinsDb,
          binHz,
          21200,
          Math.min(nyquist * 0.94, 25000),
          0.18,
        );
        const altPostPk = robustBandDb(
          peakBinsDb,
          binHz,
          21200,
          Math.min(nyquist * 0.94, 25000),
          0.18,
        );
        const altAvgDrop = altPreAvg - altPostAvg;
        const altPkDrop = altPrePk - altPostPk;
        const altNearFloor =
          altPostAvg <= Math.max(-100, noiseFloorDb + 5) ||
          (altPostAvg <= uncappedUpperFloor + 4.5 && upperBandAvg >= altPostAvg - 3.5);
        if (
          altPrePk > -88 &&
          ((altPkDrop >= 15 && altAvgDrop >= 10) || altAvgDrop >= 14) &&
          altNearFloor
        ) {
          const midLevel = (altPrePk + altPostPk) * 0.5;
          const refinedHz = refineBrickwallEdgeHz(peakBinsDb, binHz, 20300, 22200, midLevel, 22050);
          return {
            cutoffHz: refinedHz >= 20500 ? refinedHz : 22050,
            kind: 'cd-44k',
            dropDb: Math.max(altAvgDrop, altPkDrop),
          };
        }
      }
    }
  }

  return { cutoffHz: null, kind: null, dropDb: 0 };
}

// ============================================================================
// Single-Source-of-Truth Streaming Forensic Accumulator (Worker-Safe)
// ============================================================================

export interface AuditAccumulatorOptions {
  mode: AuditMode;
  codec: string;
  encoding?: string;
  totalSpecCols: number;
  containerBitDepth?: number;
}

const MAX_FULL_POOL_FRAMES_PER_COL = 8;
const MAX_DEFERRED_SHORT_WINDOWS = 32;
const ALLOWED_FFT_SIZES: readonly AuditReportFftSize[] = [16384, 8192, 4096, 2048, 1024];

interface DeferredFftWindow {
  channels: Float32Array[];
  frames: number;
  startCol: number;
  numCols: number;
  isContinuous: boolean;
}

function sanitizeChannelSamples(ch: Float32Array): {
  clean: Float32Array;
  tpClean: Float32Array;
  nonFinite: number;
} {
  const len = ch.length;
  let firstBad = -1;
  for (let i = 0; i < len; i++) {
    if (!Number.isFinite(ch[i])) {
      firstBad = i;
      break;
    }
  }
  if (firstBad < 0) {
    return { clean: ch, tpClean: ch, nonFinite: 0 };
  }
  const clean = new Float32Array(len);
  const tpClean = new Float32Array(len);
  for (let i = 0; i < firstBad; i++) {
    clean[i] = ch[i];
    tpClean[i] = ch[i];
  }
  let nonFinite = 0;
  for (let i = firstBad; i < len; i++) {
    const v = ch[i];
    if (Number.isFinite(v)) {
      clean[i] = v;
      tpClean[i] = v;
    } else {
      clean[i] = 0;
      const prev = i > 0 ? ch[i - 1] : Number.NaN;
      const next = i + 1 < len ? ch[i + 1] : Number.NaN;
      // Avoid 0-impulse Gibbs overshoot in the polyphase sinc True Peak FIR when interpolating a single drop-out
      tpClean[i] = Number.isFinite(prev) && Number.isFinite(next) ? 0.5 * (prev + next) : 0;
      nonFinite++;
    }
  }
  return { clean, tpClean, nonFinite };
}

export class AuditAccumulator {
  private readonly mode: AuditMode;
  private readonly codec: string;
  private readonly isLossless: boolean;
  private readonly containerBitDepth?: number;
  private readonly inspectBitDepth: boolean;
  private readonly totalSpecCols: number;
  private readonly specData: Float32Array;
  private readonly passages: AuditPassageMeta[] = [];

  private fftPlan: AuditFftPlan | null = null;
  private fftSizeActual: AuditReportFftSize = AUDIT_FFT_SIZE;
  private re: Float64Array | null = null;
  private im: Float64Array | null = null;
  private frameMeanPwr: Float64Array | null = null;
  private framePeakPwr: Float64Array | null = null;
  private pairMeanPwr: Float64Array | null = null;
  private pairPeakPwr: Float64Array | null = null;
  private fullPeakBinsDb: Float32Array | null = null;
  private avgBinsLin: Float64Array | null = null;
  private readonly bitDepthStats = createBitDepthStats();
  private deferredFftWindows: DeferredFftWindow[] = [];

  private sampleRate = 0;
  private channelCount = 2;
  private totalFramesAnalyzed = 0;
  private nonFiniteSamples = 0;
  private globalTruePeak = 0;
  private decodeTruncated = false;
  private decodeResampled = false;
  private specHasTimeGaps = false;
  private perChannelDrBlocks: DrBlock[][] = [];
  private perChannelDrStreams: DrBlockStream[] = [];
  private perChannelTpStates: TruePeakChannelState[] = [];
  private loudnessStream: EbuR128LoudnessStream | null = null;
  private specColCursor = 0;

  constructor(opts: AuditAccumulatorOptions) {
    this.mode = opts.mode;
    this.codec = (opts.codec || 'AUDIO').toUpperCase();
    this.isLossless = checkLosslessCodec(this.codec, opts.encoding);
    this.containerBitDepth = opts.containerBitDepth;
    this.inspectBitDepth =
      this.isLossless && (opts.containerBitDepth ?? 0) >= 8 && (opts.containerBitDepth ?? 0) <= 24;
    this.totalSpecCols = opts.totalSpecCols;
    this.specData = new Float32Array(opts.totalSpecCols * SPEC_ROWS).fill(MIN_DB);
  }

  private lockFftPlan(chosen: AuditReportFftSize): AuditFftPlan {
    if (this.fftPlan) return this.fftPlan;
    const plan = getAuditFftPlan(chosen as AuditFftSize);
    this.fftPlan = plan;
    this.fftSizeActual = chosen;
    this.re = new Float64Array(plan.size);
    this.im = new Float64Array(plan.size);
    this.frameMeanPwr = new Float64Array(plan.halfSize);
    this.framePeakPwr = new Float64Array(plan.halfSize);
    this.pairMeanPwr = new Float64Array(plan.halfSize);
    this.pairPeakPwr = new Float64Array(plan.halfSize);
    this.fullPeakBinsDb = new Float32Array(plan.halfSize).fill(MIN_DB);
    this.avgBinsLin = new Float64Array(plan.halfSize);
    return plan;
  }

  private chooseFallbackFftSize(sampleRate: number, maxFrames: number): AuditReportFftSize {
    const preferred = chooseAuditFftSize(sampleRate);
    for (const candidate of ALLOWED_FFT_SIZES) {
      if (candidate <= preferred && candidate <= maxFrames) {
        return candidate;
      }
    }
    return AUDIT_FFT_SIZE;
  }

  private computeFramePower(
    chans: readonly Float32Array[],
    offset: number,
    plan: AuditFftPlan,
  ): void {
    const { size: fftSize, halfSize, window: fftWindow, magScaleSq } = plan;
    const dcScaleSq = 0.25 * magScaleSq;
    const re = this.re!;
    const im = this.im!;
    const frameMeanPwr = this.frameMeanPwr!;
    const framePeakPwr = this.framePeakPwr!;
    const chCount = chans.length;

    if (chCount === 2) {
      computeStereoRealFftPower(
        chans[0],
        chans[1],
        offset,
        plan,
        re,
        im,
        frameMeanPwr,
        framePeakPwr,
      );
      return;
    }

    if (chCount === 1) {
      const ch0 = chans[0];
      for (let i = 0; i < fftSize; i++) {
        const s = ch0[offset + i];
        re[i] = (Number.isFinite(s) ? s : 0) * fftWindow[i];
        im[i] = 0;
      }
      fftInPlace(re, im, plan);
      for (let b = 0; b < halfSize; b++) {
        const scaleSq = b === 0 ? dcScaleSq : magScaleSq;
        const pwr = (re[b] * re[b] + im[b] * im[b]) * scaleSq;
        frameMeanPwr[b] = pwr;
        framePeakPwr[b] = pwr;
      }
      return;
    }

    // Multichannel (3..N): process all pairs via L+jR FFT plus any trailing odd channel
    const pairMeanPwr = this.pairMeanPwr!;
    const pairPeakPwr = this.pairPeakPwr!;
    frameMeanPwr.fill(0);
    framePeakPwr.fill(0);

    let c = 0;
    for (; c + 1 < chCount; c += 2) {
      computeStereoRealFftPower(
        chans[c],
        chans[c + 1],
        offset,
        plan,
        re,
        im,
        pairMeanPwr,
        pairPeakPwr,
      );
      for (let b = 0; b < halfSize; b++) {
        frameMeanPwr[b] += 2 * pairMeanPwr[b];
        if (pairPeakPwr[b] > framePeakPwr[b]) {
          framePeakPwr[b] = pairPeakPwr[b];
        }
      }
    }

    if (c < chCount) {
      const oddCh = chans[c];
      for (let i = 0; i < fftSize; i++) {
        const s = oddCh[offset + i];
        re[i] = (Number.isFinite(s) ? s : 0) * fftWindow[i];
        im[i] = 0;
      }
      fftInPlace(re, im, plan);
      for (let b = 0; b < halfSize; b++) {
        const scaleSq = b === 0 ? dcScaleSq : magScaleSq;
        const pwr = (re[b] * re[b] + im[b] * im[b]) * scaleSq;
        frameMeanPwr[b] += pwr;
        if (pwr > framePeakPwr[b]) {
          framePeakPwr[b] = pwr;
        }
      }
    }

    const invCh = 1 / chCount;
    for (let b = 0; b < halfSize; b++) {
      frameMeanPwr[b] *= invCh;
    }
  }

  private writeSpecColumn(targetCol: number, halfSize: number, mergeMax: boolean): void {
    const frameMeanPwr = this.frameMeanPwr!;
    const framePeakPwr = this.framePeakPwr!;
    const fullPeakBinsDb = this.fullPeakBinsDb!;
    const avgBinsLin = this.avgBinsLin!;
    const colBase = targetCol * SPEC_ROWS;

    for (let r = 0; r < SPEC_ROWS; r++) {
      const b0 = Math.floor((r / SPEC_ROWS) * halfSize);
      const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * halfSize));
      let rowMaxDb = MIN_DB;

      for (let b = b0; b < b1 && b < halfSize; b++) {
        const meanP = frameMeanPwr[b];
        const peakP = framePeakPwr[b];
        if (Number.isFinite(meanP) && meanP >= 0) {
          avgBinsLin[b] += meanP;
        }

        const peakDb = Number.isFinite(peakP) && peakP > 1e-12 ? 10 * Math.log10(peakP) : MIN_DB;
        if (peakDb > rowMaxDb) rowMaxDb = peakDb;
        if (Number.isFinite(peakDb) && peakDb > fullPeakBinsDb[b]) fullPeakBinsDb[b] = peakDb;
      }

      const clamped = Math.max(MIN_DB, Math.min(0, rowMaxDb));
      if (mergeMax) {
        if (clamped > this.specData[colBase + r]) {
          this.specData[colBase + r] = clamped;
        }
      } else {
        this.specData[colBase + r] = clamped;
      }
    }
  }

  private processFftForWindow(
    chans: readonly Float32Array[],
    frames: number,
    numCols: number,
    startCol: number,
    isContinuous: boolean,
    plan: AuditFftPlan,
  ): number {
    const { size: fftSize, halfSize } = plan;
    const maxStart = Math.max(0, frames - fftSize);
    let cursor = startCol;

    if (numCols <= 0) {
      const targetCol = Math.min(this.totalSpecCols - 1, Math.max(0, cursor - 1));
      if (this.totalSpecCols > 0 && frames >= fftSize) {
        const neededFrames = Math.max(1, Math.ceil(frames / fftSize));
        const poolFrames = Math.min(neededFrames, MAX_FULL_POOL_FRAMES_PER_COL);
        if (poolFrames * fftSize < frames) {
          this.specHasTimeGaps = true;
        }
        let lastOffset = -1;
        for (let f = 0; f < poolFrames; f++) {
          const offset =
            poolFrames === 1
              ? Math.floor(maxStart * 0.5)
              : Math.min(maxStart, Math.floor((f * maxStart) / (poolFrames - 1)));
          if (offset + fftSize > frames) continue;
          if (offset !== lastOffset) {
            lastOffset = offset;
            this.computeFramePower(chans, offset, plan);
          }
          this.totalFramesAnalyzed++;
          this.writeSpecColumn(targetCol, halfSize, true);
        }
      } else if (frames > 0) {
        this.specHasTimeGaps = true;
      }
      return cursor;
    }

    if (isContinuous) {
      let lastOffset = -1;
      for (let col = 0; col < numCols; col++) {
        if (frames < fftSize) {
          if (frames > 0) this.specHasTimeGaps = true;
          if (cursor < this.totalSpecCols) cursor++;
          continue;
        }

        const colStart = Math.floor((col * frames) / numCols);
        const colEnd = Math.floor(((col + 1) * frames) / numCols);
        const colSpan = Math.max(0, colEnd - colStart);
        const neededFrames = Math.max(1, Math.ceil(colSpan / fftSize));
        const poolFrames = Math.min(neededFrames, MAX_FULL_POOL_FRAMES_PER_COL);
        if (poolFrames * fftSize < colSpan) {
          this.specHasTimeGaps = true;
        }

        const targetCol =
          cursor < this.totalSpecCols ? cursor : Math.max(0, this.totalSpecCols - 1);
        const overflow = cursor >= this.totalSpecCols;
        const spanStart = Math.min(maxStart, colStart);
        const spanEnd = Math.min(maxStart, Math.max(spanStart, colEnd - fftSize));

        for (let f = 0; f < poolFrames; f++) {
          const offset =
            poolFrames === 1
              ? Math.min(maxStart, Math.floor((spanStart + spanEnd) * 0.5))
              : Math.min(
                  maxStart,
                  Math.floor(spanStart + (f * (spanEnd - spanStart)) / (poolFrames - 1)),
                );
          if (offset + fftSize > frames) continue;

          if (offset !== lastOffset) {
            lastOffset = offset;
            this.computeFramePower(chans, offset, plan);
          }

          this.totalFramesAnalyzed++;
          if (this.totalSpecCols > 0) {
            this.writeSpecColumn(targetCol, halfSize, overflow || f > 0);
          }
        }

        if (cursor < this.totalSpecCols) {
          cursor++;
        }
      }
    } else {
      const step = numCols > 1 ? maxStart / (numCols - 1) : 0;
      if (numCols * fftSize < frames) {
        this.specHasTimeGaps = true;
      }

      let lastOffset = -1;
      for (let col = 0; col < numCols; col++) {
        const offset =
          numCols === 1 ? Math.floor(maxStart * 0.5) : Math.min(maxStart, Math.floor(col * step));
        if (offset + fftSize > frames) {
          if (cursor < this.totalSpecCols) cursor++;
          continue;
        }

        if (offset !== lastOffset) {
          lastOffset = offset;
          this.computeFramePower(chans, offset, plan);
        }

        this.totalFramesAnalyzed++;
        if (cursor < this.totalSpecCols) {
          this.writeSpecColumn(cursor, halfSize, false);
          cursor++;
        } else if (this.totalSpecCols > 0) {
          this.writeSpecColumn(this.totalSpecCols - 1, halfSize, true);
        }
      }
    }

    return cursor;
  }

  addWindow(win: PcmAuditWindow, numCols: number): void {
    if (win.truncated) this.decodeTruncated = true;
    if (win.resampled) this.decodeResampled = true;

    const rawChans = win.channels;
    if (rawChans.length === 0) return;

    if (Number.isFinite(win.sampleRate) && win.sampleRate > 0) {
      this.sampleRate = win.sampleRate;
    }
    if (this.sampleRate <= 0) {
      throw new Error('PCM window sample rate is unknown');
    }

    // Sanitize non-finite samples once up-front before FFT / True Peak / DR / BS.1770-4 / bit-depth
    const chans: Float32Array[] = new Array(rawChans.length);
    const tpChans: Float32Array[] = new Array(rawChans.length);
    for (let c = 0; c < rawChans.length; c++) {
      const { clean, tpClean, nonFinite } = sanitizeChannelSamples(rawChans[c]);
      chans[c] = clean;
      tpChans[c] = tpClean;
      this.nonFiniteSamples += nonFinite;
    }

    const isContinuous = this.mode === 'full';
    let frames = chans[0].length;
    for (let c = 1; c < chans.length; c++) {
      if (chans[c].length < frames) frames = chans[c].length;
    }

    if (this.perChannelDrBlocks.length === 0 && this.perChannelDrStreams.length === 0) {
      this.channelCount = Math.max(1, chans.length);
      this.loudnessStream = new EbuR128LoudnessStream(this.sampleRate, this.channelCount);
      if (isContinuous) {
        this.perChannelDrStreams = Array.from(
          { length: this.channelCount },
          () => new DrBlockStream(this.sampleRate, 3),
        );
        this.perChannelTpStates = Array.from({ length: this.channelCount }, () =>
          createTruePeakState(),
        );
      } else {
        this.perChannelDrBlocks = Array.from({ length: this.channelCount }, () => []);
      }
    } else if (!isContinuous && this.loudnessStream) {
      // Non-contiguous Quick passages must not smear across 400 ms / 3 s EBU R128 windows
      this.loudnessStream.breakContiguity();
    }

    const oversample: 2 | 4 = this.sampleRate >= 176400 ? 2 : 4;
    const startCol = this.specColCursor;

    // 1. EBU R128 / BS.1770-4 K-weighted Loudness + LRA across all active channels
    this.loudnessStream?.push(chans);

    // 2. Per-channel True Peak (2×/4× FIR with seam overlap-save in full mode), TT-DR, 100% Q23 Bit-Plane scan
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c];
      const tpCh = tpChans[c];
      const chTp = isContinuous
        ? measureChannelTruePeakStreaming(tpCh, oversample, this.perChannelTpStates[c])
        : measureChannelTruePeak(tpCh, oversample);
      if (Number.isFinite(chTp) && chTp > this.globalTruePeak) this.globalTruePeak = chTp;

      if (isContinuous) {
        if (c < this.perChannelDrStreams.length) {
          this.perChannelDrStreams[c].push(ch);
        }
      } else {
        const blocks = extractDrBlocks(ch, this.sampleRate, 3);
        if (c < this.perChannelDrBlocks.length) {
          this.perChannelDrBlocks[c].push(...blocks);
        }
      }

      if (this.inspectBitDepth) {
        accumulateBitDepthStats(ch, this.bitDepthStats);
      }
    }

    // 3. Adaptive-resolution Float64 FFT: defer plan lock if early window is shorter than preferred FFT size
    const preferred = chooseAuditFftSize(this.sampleRate);
    if (!this.fftPlan && frames < preferred) {
      if (this.deferredFftWindows.length < MAX_DEFERRED_SHORT_WINDOWS && frames > 0) {
        this.deferredFftWindows.push({
          channels: chans.map((ch) => new Float32Array(ch.subarray(0, frames))),
          frames,
          startCol,
          numCols,
          isContinuous,
        });
      }
      if (numCols > 0) {
        this.specColCursor = Math.min(this.totalSpecCols, startCol + numCols);
        this.passages.push({
          label: win.label,
          startSec: win.startSec,
          endSec: win.endSec,
          startCol: Math.min(startCol, Math.max(0, this.totalSpecCols - 1)),
          endCol: this.specColCursor,
        });
      } else {
        const targetCol = Math.min(this.totalSpecCols - 1, Math.max(0, startCol - 1));
        if (
          this.passages.length > 0 &&
          this.passages[this.passages.length - 1].endCol === targetCol + 1
        ) {
          this.passages[this.passages.length - 1].endSec = win.endSec;
        } else {
          this.passages.push({
            label: win.label,
            startSec: win.startSec,
            endSec: win.endSec,
            startCol: targetCol,
            endCol: targetCol + 1,
          });
        }
      }
      return;
    }

    const plan = this.fftPlan ?? this.lockFftPlan(preferred);
    if (this.deferredFftWindows.length > 0) {
      // Earlier short windows could not fill the preferred FFT frame; mark time gaps honestly
      this.specHasTimeGaps = true;
      this.deferredFftWindows = [];
    }

    this.specColCursor = this.processFftForWindow(
      chans,
      frames,
      numCols,
      startCol,
      isContinuous,
      plan,
    );

    if (numCols <= 0) {
      const targetCol = Math.min(this.totalSpecCols - 1, Math.max(0, startCol - 1));
      if (
        this.passages.length > 0 &&
        this.passages[this.passages.length - 1].endCol === targetCol + 1
      ) {
        this.passages[this.passages.length - 1].endSec = win.endSec;
      } else {
        this.passages.push({
          label: win.label,
          startSec: win.startSec,
          endSec: win.endSec,
          startCol: targetCol,
          endCol: targetCol + 1,
        });
      }
      return;
    }

    this.passages.push({
      label: win.label,
      startSec: win.startSec,
      endSec: win.endSec,
      startCol: Math.min(startCol, Math.max(0, this.totalSpecCols - 1)),
      endCol: this.specColCursor,
    });
  }

  finalize(durationSec: number): HiResAuditReport {
    const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
    const sampleRate = this.sampleRate;
    const nyquist = sampleRate / 2;

    if (!this.fftPlan) {
      let maxDeferredFrames = 0;
      for (const dw of this.deferredFftWindows) {
        if (dw.frames > maxDeferredFrames) maxDeferredFrames = dw.frames;
      }
      const chosenSize = this.chooseFallbackFftSize(sampleRate, maxDeferredFrames);
      const plan = this.lockFftPlan(chosenSize);
      for (const dw of this.deferredFftWindows) {
        this.processFftForWindow(
          dw.channels,
          dw.frames,
          dw.numCols,
          dw.startCol,
          dw.isContinuous,
          plan,
        );
      }
      this.deferredFftWindows = [];
    }

    const plan = this.fftPlan!;
    const fftSize = this.fftSizeActual;
    const { halfSize } = plan;
    const fullPeakBinsDb = this.fullPeakBinsDb!;
    const avgBinsLin = this.avgBinsLin!;
    const binHz = sampleRate > 0 ? sampleRate / fftSize : 0;
    const invFrames = this.totalFramesAnalyzed > 0 ? 1 / this.totalFramesAnalyzed : 1;
    const truePeakOversample: 2 | 4 = sampleRate >= 176400 ? 2 : 4;

    const meanMagSq = new Float64Array(halfSize);
    const fullAvgBinsDb = new Float32Array(halfSize);
    for (let b = 0; b < halfSize; b++) {
      const rawP = avgBinsLin[b] * invFrames;
      const p = Number.isFinite(rawP) && rawP > 0 ? rawP : 0;
      meanMagSq[b] = p;
      fullAvgBinsDb[b] = p > 1e-12 ? 10 * Math.log10(p) : MIN_DB;
    }

    const peakEnvelopeDb = new Float32Array(SPEC_ROWS);
    const avgEnvelopeDb = new Float32Array(SPEC_ROWS);
    for (let r = 0; r < SPEC_ROWS; r++) {
      const b0 = Math.floor((r / SPEC_ROWS) * halfSize);
      const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * halfSize));
      let pkMax = MIN_DB;
      let avgPwrSum = 0;
      let cnt = 0;
      for (let b = b0; b < b1 && b < halfSize; b++) {
        const pkBin = fullPeakBinsDb[b];
        if (Number.isFinite(pkBin) && pkBin > pkMax) pkMax = pkBin;
        avgPwrSum += meanMagSq[b];
        cnt++;
      }
      peakEnvelopeDb[r] = pkMax;
      const meanBandPwr = cnt > 0 ? avgPwrSum / cnt : 0;
      avgEnvelopeDb[r] =
        Number.isFinite(meanBandPwr) && meanBandPwr > 1e-12 ? 10 * Math.log10(meanBandPwr) : MIN_DB;
    }

    const hasRate = binHz > 0 && nyquist > 0;
    const midBandDb = hasRate ? robustBandDb(fullAvgBinsDb, binHz, 1000, 10000, 0.05) : MIN_DB;
    const midBandPeakDb = hasRate ? robustBandDb(fullPeakBinsDb, binHz, 1000, 10000, 0.05) : MIN_DB;
    const noiseFloorDb = hasRate ? estimateNoiseFloorDb(fullAvgBinsDb, binHz, nyquist) : MIN_DB;
    const peakFloorDb = hasRate
      ? estimateNoiseFloorDb(fullPeakBinsDb, binHz, nyquist, -86)
      : MIN_DB;
    const isHiResContainer = nyquist > 24500;

    const plateau =
      hasRate && isHiResContainer
        ? analyzeUltrasonicPlateau(fullAvgBinsDb, fullPeakBinsDb, binHz, nyquist, midBandDb)
        : null;
    const effectiveNoiseFloorDb =
      plateau && plateau.isFlatNoisePlateau
        ? Math.max(noiseFloorDb, plateau.uncappedFloorDb)
        : noiseFloorDb;
    const effectivePeakFloorDb =
      plateau && plateau.isFlatNoisePlateau
        ? Math.max(peakFloorDb, plateau.uncappedPeakFloorDb)
        : peakFloorDb;

    const ultrasonicDb =
      hasRate && isHiResContainer
        ? robustBandDb(fullAvgBinsDb, binHz, 22500, Math.min(nyquist * 0.94, 30000), 0.16)
        : MIN_DB;
    const ultrasonicPeakDb =
      hasRate && isHiResContainer
        ? robustBandDb(fullPeakBinsDb, binHz, 22500, Math.min(nyquist * 0.94, 30000), 0.16)
        : MIN_DB;
    const farUltrasonicDb =
      hasRate && nyquist > 35000
        ? robustBandDb(fullAvgBinsDb, binHz, 32000, Math.min(nyquist * 0.92, 44000), 0.12)
        : MIN_DB;

    const spuriousToneHz = hasRate
      ? detectSpuriousUltrasonicTone(fullAvgBinsDb, binHz, nyquist)
      : null;
    const ceilingHz = hasRate
      ? detectBroadbandCeilingHz(
          fullPeakBinsDb,
          fullAvgBinsDb,
          binHz,
          nyquist,
          midBandPeakDb,
          effectiveNoiseFloorDb,
          plateau && plateau.isFlatNoisePlateau ? effectivePeakFloorDb : undefined,
        )
      : 0;
    const brickwall: BrickwallResult = hasRate
      ? detectBrickwallCutoff(fullPeakBinsDb, fullAvgBinsDb, binHz, nyquist, noiseFloorDb)
      : { cutoffHz: null, kind: null, dropDb: 0 };

    const dsdFloorRise = farUltrasonicDb - ultrasonicDb;
    const hasUpsampleBrickwall = brickwall.kind === 'cd-44k' || brickwall.kind === 'pcm-48k';
    const isDsdNoiseShaped =
      this.isLossless &&
      nyquist >= 40000 &&
      farUltrasonicDb > -90 &&
      (isDsdCodec(this.codec) || !hasUpsampleBrickwall) &&
      ((dsdFloorRise >= 6 && farUltrasonicDb > ultrasonicDb + 5) ||
        (isDsdCodec(this.codec) && farUltrasonicDb > -85 && dsdFloorRise >= 3));

    const truePeakDb = linearToDbTp(this.globalTruePeak);
    const drChannelBlocks =
      this.mode === 'full'
        ? this.perChannelDrStreams.map((s) => s.finish())
        : this.perChannelDrBlocks;
    const drResult = computeDynamicRange(drChannelBlocks);

    const loudnessResult = this.loudnessStream
      ? this.loudnessStream.finish()
      : {
          integratedLufs: null,
          loudnessRangeLu: null,
          momentaryBlocksUsed: 0,
          shortTermBlocksUsed: 0,
          channelLayoutAssumption: getBs1770LayoutAssumption(this.channelCount),
        };

    const analyzedSec = this.passages.reduce(
      (sum, p) => sum + Math.max(0, p.endSec - p.startSec),
      0,
    );
    const isSampled =
      this.mode === 'quick' &&
      (this.passages.length > 1 || (safeDuration > 0 && analyzedSec < safeDuration * 0.85));
    const drIsEstimated = isSampled;
    const loudnessIsEstimated = isSampled;
    const specHasTimeGaps = this.specHasTimeGaps || isSampled || this.decodeTruncated;

    const bitDepthResult = classifyEffectiveBitDepth(this.bitDepthStats, this.containerBitDepth);
    const tonalBands = hasRate ? computeTonalBalance(meanMagSq, binHz, nyquist) : [];

    let verdict: HiResAuditVerdict;
    let verdictTitle: string;
    let verdictDetail: string;
    let isAnalogRollOff = false;

    const fmtKhz = (hz: number) => `${(hz / 1000).toFixed(1)}\u00A0kHz`;
    const spuriousNote =
      spuriousToneHz !== null
        ? ` Narrowband Tone (~${fmtKhz(spuriousToneHz)}) excluded from broadband ceiling.`
        : '';
    const isDigitalSilence = ceilingHz === 0 && midBandDb <= -110 && this.globalTruePeak <= 1e-5;

    if (!this.isLossless) {
      verdict = 'lossy-source';
      verdictTitle = 'Lossy Codec Container';
      verdictDetail = `${this.codec} lossy container; observed broadband energy extends to ~${fmtKhz(ceilingHz)}.`;
    } else if (isDsdNoiseShaped) {
      verdict = 'dsd-noise-shaped';
      verdictTitle = 'Rising Ultrasonic Noise Floor';
      verdictDetail = `Ultrasonic noise floor rises above 30\u00A0kHz (${farUltrasonicDb.toFixed(1)}\u00A0dB), consistent with sigma-delta noise shaping.${spuriousNote}`;
    } else if (isHiResContainer) {
      if (brickwall.kind === 'lossy' && brickwall.cutoffHz !== null) {
        verdict = 'suspected-transcode';
        verdictTitle = `Sharp Cutoff Pattern (~${fmtKhz(brickwall.cutoffHz)})`;
        verdictDetail = `Steep spectral drop near ${fmtKhz(brickwall.cutoffHz)} inside a ${fmtKhz(sampleRate)} container; consistent with prior band-limiting or lossy encoding.${spuriousNote}`;
      } else if (brickwall.kind === 'cd-44k' || brickwall.kind === 'pcm-48k') {
        verdict = 'upsampled';
        const cutoff = brickwall.cutoffHz ?? 22050;
        verdictTitle = `Band-Limited Above ~${fmtKhz(cutoff)}`;
        verdictDetail = `Sharp spectral shelf near ${fmtKhz(cutoff)} inside a ${fmtKhz(sampleRate)} container (Nyquist ${fmtKhz(nyquist)}).${spuriousNote}`;
      } else if (plateau?.isFlatNoisePlateau) {
        verdict = 'upsampled';
        const cutoff = ceilingHz > 0 && ceilingHz < 24500 ? ceilingHz : 22050;
        verdictTitle = `Band-Limited Above ~${fmtKhz(cutoff)}`;
        verdictDetail = `Container Nyquist is ${fmtKhz(nyquist)}, while energy above 22\u00A0kHz sits on a flat ultrasonic noise plateau (${plateau.nearUltraAvg.toFixed(1)}\u00A0dB) with no natural harmonic decay.${spuriousNote}`;
      } else if (
        ceilingHz >= 23200 &&
        (ultrasonicDb > effectiveNoiseFloorDb + 3.5 ||
          ultrasonicPeakDb > effectivePeakFloorDb + 7 ||
          ultrasonicDb > -98)
      ) {
        verdict = 'authentic-hires';
        verdictTitle = 'Ultrasonic Content Observed';
        const highReach = ceilingHz >= 34000 || ultrasonicDb > -88;
        isAnalogRollOff = !highReach;
        verdictDetail = isAnalogRollOff
          ? `Smooth high-frequency roll-off reaching ~${fmtKhz(ceilingHz)} with no 22\u00A0kHz brickwall shelf.${spuriousNote}`
          : `Broadband ultrasonic energy observed above 22.05\u00A0kHz, extending to ~${fmtKhz(ceilingHz)}.${spuriousNote}`;
      } else if (isDigitalSilence) {
        verdict = 'clean-lossless';
        verdictTitle = 'No Signal Detected (Digital Silence)';
        verdictDetail =
          'Decoded PCM contains digital silence; no spectral energy or brickwall cutoff observed.';
      } else {
        verdict = 'clean-lossless';
        isAnalogRollOff = true;
        verdictTitle = 'Natural High-Frequency Roll-Off (No Brickwall)';
        verdictDetail = `Smooth acoustic roll-off reaching ~${fmtKhz(ceilingHz)} within ${fmtKhz(nyquist)} Nyquist with no 22\u00A0kHz brickwall shelf.${spuriousNote}`;
      }
    } else {
      if (brickwall.kind === 'lossy' && brickwall.cutoffHz !== null) {
        verdict = 'suspected-transcode';
        verdictTitle = `Sharp Cutoff Pattern (~${fmtKhz(brickwall.cutoffHz)})`;
        verdictDetail = `Steep spectral drop near ${fmtKhz(brickwall.cutoffHz)} inside a ${fmtKhz(sampleRate)} lossless container; consistent with prior band-limiting or lossy encoding.`;
      } else if (isDigitalSilence) {
        verdict = 'clean-lossless';
        verdictTitle = 'No Signal Detected (Digital Silence)';
        verdictDetail =
          'Decoded PCM contains digital silence; no spectral energy or brickwall cutoff observed.';
      } else {
        verdict = 'clean-lossless';
        verdictTitle = 'Full-Band Spectrum (No Brickwall Cutoff)';
        verdictDetail = `Observed broadband energy extends to ~${fmtKhz(ceilingHz)} within ${fmtKhz(nyquist)} Nyquist with no steep brickwall shelf.`;
      }
    }

    if (this.isLossless && (this.decodeResampled || this.decodeTruncated)) {
      const decodeFlagsLabel =
        this.decodeResampled && this.decodeTruncated
          ? 'Host-Resampled & Truncated'
          : this.decodeResampled
            ? 'Host-Resampled'
            : 'Truncated Decode';
      const decodeCaveat =
        this.decodeResampled && this.decodeTruncated
          ? ' Host resampled and truncated the decoded PCM stream; native Hi-Res authenticity cannot be certified.'
          : this.decodeResampled
            ? ' Host resampled the decoded PCM stream; native Hi-Res authenticity cannot be certified.'
            : ' Host truncated one or more decoded PCM windows; full-track Hi-Res authenticity cannot be certified.';

      if (verdict === 'authentic-hires') {
        verdict = 'clean-lossless';
        verdictTitle = `Unverified Hi-Res (${decodeFlagsLabel})`;
      } else {
        verdictTitle = `${verdictTitle} (${decodeFlagsLabel})`;
      }
      verdictDetail = `${verdictDetail}${decodeCaveat}`;
    }

    return {
      mode: this.mode,
      sampleRate,
      channels: this.channelCount,
      durationSec: safeDuration,
      nyquist,
      fftSize,
      codec: this.codec,
      ceilingHz,
      ultrasonicDb,
      farUltrasonicDb,
      midBandDb,
      noiseFloorDb,
      truePeakDb,
      truePeakOversample,
      integratedLufs: loudnessResult.integratedLufs,
      loudnessRangeLu: loudnessResult.loudnessRangeLu,
      loudnessIsEstimated,
      loudnessLayoutAssumption: loudnessResult.channelLayoutAssumption,
      estimatedDr: drResult.dr,
      drExact: drResult.drExact,
      drIsEstimated,
      analyzedSec,
      isSampled,
      decodeTruncated: this.decodeTruncated,
      decodeResampled: this.decodeResampled,
      nonFiniteSamples: this.nonFiniteSamples,
      specHasTimeGaps,
      effectiveBitDepth: bitDepthResult.effectiveBits,
      isZeroPaddedBitDepth: bitDepthResult.isZeroPadded,
      bitDepthNote: bitDepthResult.note,
      brickwallCutoffHz: brickwall.cutoffHz,
      spuriousToneHz,
      isDsdNoiseShaped,
      isAnalogRollOff,
      verdict,
      verdictTitle,
      verdictDetail,
      specCols: this.totalSpecCols,
      specRows: SPEC_ROWS,
      passageCount: this.passages.length,
      passages: this.passages,
      specData: this.specData,
      peakEnvelopeDb,
      avgEnvelopeDb,
      fullPeakBinsDb,
      fullAvgBinsDb,
      tonalBands,
    };
  }
}

const DSD_RATE_THRESHOLD_HZ = 1_000_000;
const DSD_DECODED_PCM_CEILING_HZ = 352800;
const PLANNING_BUDGET_SR_HZ = 96000;

export function allocateSpecCols(
  mode: AuditMode,
  windows: Array<{ startSec: number; endSec: number }>,
): number[] {
  if (windows.length === 0) return [];
  if (mode === 'full') {
    if (windows.length > FULL_TRACK_TARGET_COLS) {
      // Strictly bound specCols <= FULL_TRACK_TARGET_COLS; intermediate windows (0) merge by max
      const cols = new Array<number>(windows.length).fill(0);
      for (let col = 0; col < FULL_TRACK_TARGET_COLS; col++) {
        const winIdx = Math.floor((col * windows.length) / FULL_TRACK_TARGET_COLS);
        cols[winIdx] = 1;
      }
      return cols;
    }
    if (windows.length === FULL_TRACK_TARGET_COLS) {
      return windows.map(() => 1);
    }
    const spans = windows.map((w) => Math.max(0.05, w.endSec - w.startSec));
    const totalSec = spans.reduce((s, d) => s + d, 0);
    const remaining = FULL_TRACK_TARGET_COLS - windows.length;
    const cols = new Array<number>(windows.length).fill(1);
    const remainders = new Array<{ idx: number; frac: number }>(windows.length);
    let assigned = 0;

    for (let i = 0; i < windows.length; i++) {
      const exactExtra = (spans[i] / totalSec) * remaining;
      const whole = Math.floor(exactExtra);
      cols[i] += whole;
      assigned += whole;
      remainders[i] = { idx: i, frac: exactExtra - whole };
    }

    const leftover = remaining - assigned;
    if (leftover > 0) {
      remainders.sort((a, b) => b.frac - a.frac || a.idx - b.idx);
      for (let i = 0; i < leftover; i++) {
        cols[remainders[i].idx] += 1;
      }
    }
    return cols;
  }
  return windows.length === 1 ? [SINGLE_WINDOW_COLS] : windows.map(() => QUICK_COLS_PER_PASSAGE);
}

export function buildQuickWindows(
  durationSec: number,
  sampleRate?: number,
  channels?: number,
): ScheduledWindow[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  const dur = durationSec;
  const rawSr =
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : PLANNING_BUDGET_SR_HZ;
  const effectiveSr = rawSr >= DSD_RATE_THRESHOLD_HZ ? DSD_DECODED_PCM_CEILING_HZ : rawSr;
  const safeSr = Math.max(8000, effectiveSr);
  const safeCh =
    typeof channels === 'number' && Number.isFinite(channels) && channels > 0
      ? Math.max(1, Math.floor(channels))
      : 2;
  const bytesPerSec = safeSr * safeCh * 4;
  const maxWindowSec = Math.max(
    0.25,
    Math.floor((MAX_FULL_CHUNK_BYTES / bytesPerSec) * 1000) / 1000,
  );

  if (dur <= 20 && dur <= maxWindowSec) {
    return [{ label: 'Full Track', startSec: 0, endSec: dur }];
  }

  const sliceSec = Math.min(3.2, maxWindowSec);
  const minSpanSec = Math.min(1.0, sliceSec * 0.5);
  const specs: Array<{ label: string; frac: number }> = [
    { label: 'Intro', frac: 0.1 },
    { label: 'Early', frac: 0.3 },
    { label: 'Mid', frac: 0.5 },
    { label: 'Late', frac: 0.7 },
    { label: 'Outro', frac: 0.86 },
  ];

  const out: ScheduledWindow[] = [];
  let prevEnd = 0;
  for (const s of specs) {
    const startSec = Math.max(prevEnd, Math.min(dur - sliceSec, dur * s.frac));
    const endSec = Math.min(dur, startSec + sliceSec);
    if (endSec - startSec >= minSpanSec) {
      out.push({ label: s.label, startSec, endSec });
      prevEnd = endSec;
    }
  }
  return out.length > 0
    ? out
    : [{ label: 'Full Track', startSec: 0, endSec: Math.min(dur, sliceSec) }];
}

/**
 * Plans contiguous full-track PCM decode segments strictly bounded to `<= 20 MiB` per chunk
 * based on the track's actual decoded PCM `sampleRate` and `channels`, aligned to exact 3 s
 * TT-DR multiples and covering the exact track end (`dur`) without truncating the final 250 ms.
 * 1-bit DSD stream rates (>= 1 MHz) are planned against the conservative 352.8 kHz DXD PCM
 * decode ceiling so DSD tracks do not fragment into 1 s IPC bursts.
 */
export function buildFullTrackWindows(
  durationSec: number,
  sampleRate?: number,
  channels = 2,
): ScheduledWindow[] {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [];
  const dur = durationSec;
  const rawSr =
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : PLANNING_BUDGET_SR_HZ;
  const effectiveSr = rawSr >= DSD_RATE_THRESHOLD_HZ ? DSD_DECODED_PCM_CEILING_HZ : rawSr;
  const safeSr = Math.max(8000, effectiveSr);
  const safeCh =
    typeof channels === 'number' && Number.isFinite(channels) && channels > 0
      ? Math.max(1, Math.floor(channels))
      : 2;
  const bytesPerSec = safeSr * safeCh * 4;
  const exactMaxSec = MAX_FULL_CHUNK_BYTES / bytesPerSec;
  const rawMaxSec = Math.floor(exactMaxSec);
  const aligned3s = Math.floor(rawMaxSec / 3) * 3;
  const fractionalSec = Math.max(0.05, Math.floor(exactMaxSec * 1000) / 1000);
  const chunkSec =
    aligned3s >= 3 ? Math.min(33, aligned3s) : rawMaxSec >= 1 ? rawMaxSec : fractionalSec;

  const out: ScheduledWindow[] = [];
  let t = 0;
  let idx = 1;
  while (t < dur - 1e-6) {
    const endSec = Math.min(dur, t + chunkSec);
    out.push({ label: `Segment ${idx}`, startSec: t, endSec });
    t = endSec;
    idx++;
  }
  return out.length > 0 ? out : [{ label: 'Full Track', startSec: 0, endSec: dur }];
}

/**
 * Pure in-memory audit processor using the exact production accumulator and classifier.
 * Ideal for deterministic synthetic-signal unit tests without a WebView2 host.
 */
export function auditPcmWindows(
  windows: PcmAuditWindow[],
  opts: {
    codec: string;
    encoding?: string;
    mode?: AuditMode;
    durationSec?: number;
    containerBitDepth?: number;
  },
): HiResAuditReport {
  const mode: AuditMode = opts.mode ?? 'quick';
  const colsPerWindow = allocateSpecCols(mode, windows);
  const totalSpecCols = colsPerWindow.reduce((a, b) => a + b, 0);
  const acc = new AuditAccumulator({
    mode,
    codec: opts.codec,
    encoding: opts.encoding,
    totalSpecCols,
    containerBitDepth: opts.containerBitDepth,
  });

  for (let i = 0; i < windows.length; i++) {
    acc.addWindow(windows[i], colsPerWindow[i]);
  }

  const durationSec =
    opts.durationSec ?? windows.reduce((maxEnd, w) => Math.max(maxEnd, w.endSec), 0);
  return acc.finalize(durationSec);
}
