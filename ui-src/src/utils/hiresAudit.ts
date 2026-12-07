import fb from 'foo-webview-sdk';
import { isDsdCodec, isLosslessCodec as checkLosslessCodec } from '@/utils/format';
import {
  AUDIT_FFT_MAG_SCALE,
  AUDIT_FFT_SIZE,
  AUDIT_HALF_FFT,
  accumulateBitDepthStats,
  blackmanHarrisWindow,
  classifyEffectiveBitDepth,
  computeDynamicRange,
  computeTonalBalance,
  createBitDepthStats,
  extractDrBlocks,
  fftInPlace,
  linearToDbTp,
  measureChannelTruePeak,
  type DrBlock,
  type TonalBandMetric,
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
}

export interface HiResAuditReport {
  mode: AuditMode;
  sampleRate: number;
  channels: number;
  durationSec: number;
  nyquist: number;
  codec: string;
  ceilingHz: number;
  /** Near-ultrasonic (22.5–30 kHz) broadband mean energy in dB (-120 when not Hi-Res) */
  ultrasonicDb: number;
  /** Far-ultrasonic (32–44 kHz or upper band) broadband mean energy in dB (-120 when N/A) */
  farUltrasonicDb: number;
  midBandDb: number;
  noiseFloorDb: number;
  truePeakDb: number;
  estimatedDr: number;
  drExact: number;
  effectiveBitDepth: 16 | 20 | 24 | null;
  isZeroPaddedBitDepth: boolean;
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
  /** Full 2048-bin peak magnitude spectrum in dB (0..nyquist) for high-precision Log/Lin rendering */
  fullPeakBinsDb: Float32Array;
  /** Full 2048-bin mean power spectrum in dB (0..nyquist) for high-precision Log/Lin rendering */
  fullAvgBinsDb: Float32Array;
  /** 5-band pink-calibrated tonal balance signature across audible spectrum */
  tonalBands: TonalBand[];
}

const SPEC_ROWS = 256;
const QUICK_COLS_PER_PASSAGE = 72; // 5 passages * 72 = 360 cols
const SINGLE_WINDOW_COLS = 360;
const FULL_TRACK_TARGET_COLS = 420;
const MIN_DB = -120;
const MAG_SCALE_SQ = AUDIT_FFT_MAG_SCALE * AUDIT_FFT_MAG_SCALE;

// In-memory LRU cache (last 10 audited tracks by path|subsong|mode)
const MAX_CACHE_ENTRIES = 10;
const auditCache = new Map<string, HiResAuditReport>();

function makeCacheKey(path: string, subsong: number, mode: AuditMode): string {
  const req = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  return `${req}::${mode}`;
}

export function getCachedHiResAudit(
  path: string,
  subsong: number,
  mode: AuditMode = 'quick',
): HiResAuditReport | null {
  const key = makeCacheKey(path, subsong, mode);
  const hit = auditCache.get(key);
  if (!hit) return null;
  auditCache.delete(key);
  auditCache.set(key, hit);
  return hit;
}

export function clearHiResAuditCache(): void {
  auditCache.clear();
}

function storeCachedAudit(key: string, report: HiResAuditReport): void {
  if (auditCache.has(key)) auditCache.delete(key);
  auditCache.set(key, report);
  if (auditCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = auditCache.keys().next().value;
    if (oldestKey !== undefined) auditCache.delete(oldestKey);
  }
}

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
 * Trimming isolated narrowband outliers prevents single-frequency hardware tones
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

/**
 * Adaptive broadband ceiling detector: anchored to track level & noise floor, requiring
 * >= 400 Hz of sustained broadband energy so isolated hardware tones cannot spoof it.
 */
function detectBroadbandCeilingHz(
  peakBinsDb: Float32Array,
  avgBinsDb: Float32Array,
  binHz: number,
  nyquist: number,
  midBandPeakDb: number,
  noiseFloorDb: number,
): number {
  const peakFloor = estimateNoiseFloorDb(peakBinsDb, binHz, nyquist, -86);
  const relThresh = Math.max(-88, Math.min(-72, midBandPeakDb - 50));
  const floorGuard = Math.max(noiseFloorDb + 12, peakFloor + 7);
  const peakThresh = Math.max(relThresh, Math.min(-68, floorGuard));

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
    if (peakBinsDb[b] >= -90 && peakBinsDb[b - 1] >= -90 && peakBinsDb[b - 2] >= -90) {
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

  // 1. Lossy transcode brickwall shelves (15.5 – 20.2 kHz)
  const lossyCandidates = [15800, 16500, 17800, 18600, 19500, 20200];
  for (const fc of lossyCandidates) {
    if (fc + 1600 > nyquist) continue;
    const preAvg = robustBandDb(avgBinsDb, binHz, fc - 2200, fc - 450, 0.08);
    const postAvg = robustBandDb(avgBinsDb, binHz, fc + 450, Math.min(nyquist * 0.96, fc + 2600), 0.12);
    const prePk = robustBandDb(peakBinsDb, binHz, fc - 2200, fc - 450, 0.08);
    const postPk = robustBandDb(peakBinsDb, binHz, fc + 450, Math.min(nyquist * 0.96, fc + 2600), 0.12);

    const avgDrop = preAvg - postAvg;
    const pkDrop = prePk - postPk;
    const isSuppressedAbove =
      postAvg <= Math.max(-96, noiseFloorDb + 5) && postPk <= Math.max(-84, peakFloor + 7);

    if (preAvg > -94 && (avgDrop >= 18 || pkDrop >= 20) && avgDrop >= 14 && isSuppressedAbove) {
      let refinedHz = fc;
      const midLevel = (prePk + postPk) * 0.5;
      const bStart = Math.max(1, Math.floor((fc - 700) / binHz));
      const bEnd = Math.min(peakBinsDb.length - 1, Math.ceil((fc + 700) / binHz));
      for (let b = bStart; b <= bEnd; b++) {
        if (peakBinsDb[b] <= midLevel) {
          refinedHz = b * binHz;
          break;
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
      const postAvg = robustBandDb(avgBinsDb, binHz, fc + 650, Math.min(nyquist * 0.94, fc + 4200), 0.18);
      const prePk = robustBandDb(peakBinsDb, binHz, fc - 3000, fc - 700, 0.08);
      const postPk = robustBandDb(peakBinsDb, binHz, fc + 650, Math.min(nyquist * 0.94, fc + 4200), 0.18);

      const avgDrop = preAvg - postAvg;
      const pkDrop = prePk - postPk;
      const postNearFloor = postAvg <= Math.max(-100, noiseFloorDb + 5);

      if (
        prePk > -88 &&
        ((pkDrop >= 16 && avgDrop >= 11) || (avgDrop >= 15 && postNearFloor)) &&
        postNearFloor
      ) {
        return { cutoffHz: fc, kind, dropDb: Math.max(avgDrop, pkDrop) };
      }
    }
  }

  return { cutoffHz: null, kind: null, dropDb: 0 };
}

// ============================================================================
// Single-Source-of-Truth Streaming Forensic Accumulator
// ============================================================================

class AuditAccumulator {
  private readonly mode: AuditMode;
  private readonly codec: string;
  private readonly isLossless: boolean;
  private readonly containerBitDepth?: number;
  private readonly inspectBitDepth: boolean;
  private readonly totalSpecCols: number;
  private readonly specData: Float32Array;
  private readonly passages: AuditPassageMeta[] = [];

  private readonly re = new Float32Array(AUDIT_FFT_SIZE);
  private readonly im = new Float32Array(AUDIT_FFT_SIZE);
  private readonly frameMeanPwr = new Float64Array(AUDIT_HALF_FFT);
  private readonly framePeakPwr = new Float64Array(AUDIT_HALF_FFT);
  private readonly fullPeakBinsDb = new Float32Array(AUDIT_HALF_FFT).fill(MIN_DB);
  private readonly avgBinsLin = new Float64Array(AUDIT_HALF_FFT);
  private readonly bitDepthStats = createBitDepthStats();

  private sampleRate = 44100;
  private channelCount = 2;
  private totalFramesAnalyzed = 0;
  private globalTruePeak = 0;
  private perChannelDrBlocks: DrBlock[][] = [];
  private specColCursor = 0;

  constructor(opts: {
    mode: AuditMode;
    codec: string;
    totalSpecCols: number;
    containerBitDepth?: number;
  }) {
    this.mode = opts.mode;
    this.codec = (opts.codec || 'AUDIO').toUpperCase();
    this.isLossless = checkLosslessCodec(this.codec);
    this.containerBitDepth = opts.containerBitDepth;
    this.inspectBitDepth = this.isLossless && (opts.containerBitDepth ?? 0) >= 20;
    this.totalSpecCols = opts.totalSpecCols;
    this.specData = new Float32Array(opts.totalSpecCols * SPEC_ROWS).fill(MIN_DB);
  }

  addWindow(win: PcmAuditWindow, numCols: number): void {
    const chans = win.channels;
    if (chans.length === 0) return;

    this.sampleRate = win.sampleRate || this.sampleRate;
    if (this.perChannelDrBlocks.length === 0) {
      this.channelCount = Math.max(1, chans.length);
      this.perChannelDrBlocks = Array.from({ length: this.channelCount }, () => []);
    }

    const frames = chans[0].length;
    const oversample: 2 | 4 = this.sampleRate >= 176400 ? 2 : 4;
    const startCol = this.specColCursor;

    // 1. Per-channel True Peak (4× FIR), TT-DR 3s blocks, and Effective Bit Depth
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c];
      const chTp = measureChannelTruePeak(ch, oversample);
      if (chTp > this.globalTruePeak) this.globalTruePeak = chTp;

      const blocks = extractDrBlocks(ch, this.sampleRate, 3);
      if (c < this.perChannelDrBlocks.length) {
        this.perChannelDrBlocks[c].push(...blocks);
      }

      if (this.inspectBitDepth && c < 2) {
        const stride = this.mode === 'full' ? 8 : 2;
        accumulateBitDepthStats(ch, this.bitDepthStats, stride);
      }
    }

    // 2. Power-summed stereo FFT across `numCols` columns
    const chUsedForFft = Math.min(chans.length, 2);
    const maxStart = Math.max(0, frames - AUDIT_FFT_SIZE);
    const step = numCols > 1 ? maxStart / (numCols - 1) : 0;

    for (let col = 0; col < numCols; col++) {
      const offset = Math.min(maxStart, Math.floor(col * step));
      if (offset + AUDIT_FFT_SIZE > frames) {
        this.specColCursor++;
        continue;
      }

      this.frameMeanPwr.fill(0);
      this.framePeakPwr.fill(0);

      for (let c = 0; c < chUsedForFft; c++) {
        const ch = chans[c];
        for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
          this.re[i] = ch[offset + i] * blackmanHarrisWindow[i];
          this.im[i] = 0;
        }

        fftInPlace(this.re, this.im);

        for (let b = 0; b < AUDIT_HALF_FFT; b++) {
          const pwr = (this.re[b] * this.re[b] + this.im[b] * this.im[b]) * MAG_SCALE_SQ;
          this.frameMeanPwr[b] += pwr;
          if (pwr > this.framePeakPwr[b]) this.framePeakPwr[b] = pwr;
        }
      }

      const invCh = 1 / chUsedForFft;
      this.totalFramesAnalyzed++;
      const colBase = this.specColCursor * SPEC_ROWS;

      for (let r = 0; r < SPEC_ROWS; r++) {
        const b0 = Math.floor((r / SPEC_ROWS) * AUDIT_HALF_FFT);
        const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * AUDIT_HALF_FFT));
        let rowMaxDb = MIN_DB;

        for (let b = b0; b < b1 && b < AUDIT_HALF_FFT; b++) {
          const meanP = this.frameMeanPwr[b] * invCh;
          const peakP = this.framePeakPwr[b];
          this.avgBinsLin[b] += meanP;

          const peakDb = peakP > 1e-12 ? 10 * Math.log10(peakP) : MIN_DB;
          if (peakDb > rowMaxDb) rowMaxDb = peakDb;
          if (peakDb > this.fullPeakBinsDb[b]) this.fullPeakBinsDb[b] = peakDb;
        }

        this.specData[colBase + r] = Math.max(MIN_DB, Math.min(0, rowMaxDb));
      }

      this.specColCursor++;
    }

    this.passages.push({
      label: win.label,
      startSec: win.startSec,
      endSec: win.endSec,
      startCol,
      endCol: this.specColCursor,
    });
  }

  finalize(durationSec: number): HiResAuditReport {
    const sampleRate = this.sampleRate;
    const nyquist = sampleRate / 2;
    const binHz = sampleRate / AUDIT_FFT_SIZE;
    const invFrames = this.totalFramesAnalyzed > 0 ? 1 / this.totalFramesAnalyzed : 1;

    const meanMagSq = new Float64Array(AUDIT_HALF_FFT);
    const fullAvgBinsDb = new Float32Array(AUDIT_HALF_FFT);
    for (let b = 0; b < AUDIT_HALF_FFT; b++) {
      const p = this.avgBinsLin[b] * invFrames;
      meanMagSq[b] = p;
      fullAvgBinsDb[b] = p > 1e-12 ? 10 * Math.log10(p) : MIN_DB;
    }

    const peakEnvelopeDb = new Float32Array(SPEC_ROWS);
    const avgEnvelopeDb = new Float32Array(SPEC_ROWS);
    for (let r = 0; r < SPEC_ROWS; r++) {
      const b0 = Math.floor((r / SPEC_ROWS) * AUDIT_HALF_FFT);
      const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * AUDIT_HALF_FFT));
      let pkMax = MIN_DB;
      let avgPwrSum = 0;
      let cnt = 0;
      for (let b = b0; b < b1 && b < AUDIT_HALF_FFT; b++) {
        if (this.fullPeakBinsDb[b] > pkMax) pkMax = this.fullPeakBinsDb[b];
        avgPwrSum += meanMagSq[b];
        cnt++;
      }
      peakEnvelopeDb[r] = pkMax;
      const meanBandPwr = cnt > 0 ? avgPwrSum / cnt : 0;
      avgEnvelopeDb[r] = meanBandPwr > 1e-12 ? 10 * Math.log10(meanBandPwr) : MIN_DB;
    }

    const midBandDb = robustBandDb(fullAvgBinsDb, binHz, 1000, 10000, 0.05);
    const midBandPeakDb = robustBandDb(this.fullPeakBinsDb, binHz, 1000, 10000, 0.05);
    const noiseFloorDb = estimateNoiseFloorDb(fullAvgBinsDb, binHz, nyquist);
    const peakFloorDb = estimateNoiseFloorDb(this.fullPeakBinsDb, binHz, nyquist, -86);
    const isHiResContainer = nyquist > 24500;

    const ultrasonicDb = isHiResContainer
      ? robustBandDb(fullAvgBinsDb, binHz, 22500, Math.min(nyquist * 0.94, 30000), 0.16)
      : MIN_DB;
    const ultrasonicPeakDb = isHiResContainer
      ? robustBandDb(this.fullPeakBinsDb, binHz, 22500, Math.min(nyquist * 0.94, 30000), 0.16)
      : MIN_DB;
    const farUltrasonicDb =
      nyquist > 35000
        ? robustBandDb(fullAvgBinsDb, binHz, 32000, Math.min(nyquist * 0.92, 44000), 0.12)
        : MIN_DB;

    const spuriousToneHz = detectSpuriousUltrasonicTone(fullAvgBinsDb, binHz, nyquist);
    const ceilingHz = detectBroadbandCeilingHz(
      this.fullPeakBinsDb,
      fullAvgBinsDb,
      binHz,
      nyquist,
      midBandPeakDb,
      noiseFloorDb,
    );
    const brickwall = detectBrickwallCutoff(
      this.fullPeakBinsDb,
      fullAvgBinsDb,
      binHz,
      nyquist,
      noiseFloorDb,
    );

    const dsdFloorRise = farUltrasonicDb - ultrasonicDb;
    const isDsdNoiseShaped =
      this.isLossless &&
      nyquist >= 40000 &&
      farUltrasonicDb > -90 &&
      ((dsdFloorRise >= 6 && farUltrasonicDb > ultrasonicDb + 5) ||
        (isDsdCodec(this.codec) && farUltrasonicDb > -85 && dsdFloorRise >= 3));

    const truePeakDb = linearToDbTp(this.globalTruePeak);
    const drResult = computeDynamicRange(this.perChannelDrBlocks);
    const bitDepthResult = classifyEffectiveBitDepth(this.bitDepthStats, this.containerBitDepth);
    const tonalBands = computeTonalBalance(meanMagSq, binHz, nyquist);

    let verdict: HiResAuditVerdict;
    let verdictTitle: string;
    let verdictDetail: string;
    let isAnalogRollOff = false;

    const fmtKhz = (hz: number) => `${(hz / 1000).toFixed(1)}\u00A0kHz`;
    const spuriousNote =
      spuriousToneHz !== null
        ? ` Isolated ${fmtKhz(spuriousToneHz)} hardware tone ignored.`
        : '';

    if (!this.isLossless) {
      verdict = 'lossy-source';
      verdictTitle = `Lossy (${this.codec})`;
      verdictDetail = `Compressed audio with effective ceiling near ${fmtKhz(ceilingHz)}.`;
    } else if (isDsdNoiseShaped) {
      verdict = 'dsd-noise-shaped';
      verdictTitle = 'DSD / Noise-Shaped Hi-Res';
      verdictDetail = `Authentic Hi-Res stream with sigma-delta ultrasonic noise shaping rising above 30\u00A0kHz (${farUltrasonicDb.toFixed(1)}\u00A0dB).`;
    } else if (isHiResContainer) {
      if (brickwall.kind === 'lossy' && brickwall.cutoffHz !== null) {
        verdict = 'suspected-transcode';
        verdictTitle = 'Suspected Lossy Transcode';
        verdictDetail = `Steep lossy-style brickwall cutoff near ${fmtKhz(brickwall.cutoffHz)} inside a ${fmtKhz(sampleRate)} container.`;
      } else if (brickwall.kind === 'cd-44k' || brickwall.kind === 'pcm-48k') {
        verdict = 'upsampled';
        verdictTitle = 'Band-Limited / Upsampled';
        const srcRate = brickwall.kind === 'cd-44k' ? '44.1\u00A0kHz' : '48\u00A0kHz';
        verdictDetail = `Sharp ${fmtKhz(brickwall.cutoffHz ?? 22050)} brickwall inside a ${fmtKhz(sampleRate)} container (likely ${srcRate} source).${spuriousNote}`;
      } else if (
        ceilingHz >= 23200 &&
        (ultrasonicDb > noiseFloorDb + 3.5 || ultrasonicPeakDb > peakFloorDb + 7 || ultrasonicDb > -98)
      ) {
        verdict = 'authentic-hires';
        verdictTitle = 'Authentic Hi-Res';
        const highReach = ceilingHz >= 34000 || ultrasonicDb > -88;
        isAnalogRollOff = !highReach;
        verdictDetail = isAnalogRollOff
          ? `Organic Hi-Res master rolling off smoothly near ${fmtKhz(ceilingHz)} with no 22\u00A0kHz brickwall.`
          : `Verified ultrasonic harmonic content extending cleanly to ${fmtKhz(ceilingHz)}.`;
      } else {
        verdict = 'upsampled';
        verdictTitle = 'Band-Limited / Upsampled';
        verdictDetail = `Container Nyquist is ${fmtKhz(nyquist)}, but musical energy terminates near ${fmtKhz(ceilingHz)}.${spuriousNote}`;
      }
    } else {
      if (brickwall.kind === 'lossy' && brickwall.cutoffHz !== null) {
        verdict = 'suspected-transcode';
        verdictTitle = 'Suspected Lossy Transcode';
        verdictDetail = `Steep brickwall shelf near ${fmtKhz(brickwall.cutoffHz)} (typical of MP3/AAC upconverted to lossless).`;
      } else {
        verdict = 'clean-lossless';
        verdictTitle = 'Verified Lossless';
        verdictDetail = `Clean lossless bandwidth extending to ${fmtKhz(ceilingHz)} with no lossy brickwall cutoff.`;
      }
    }

    return {
      mode: this.mode,
      sampleRate,
      channels: this.channelCount,
      durationSec,
      nyquist,
      codec: this.codec,
      ceilingHz,
      ultrasonicDb,
      farUltrasonicDb,
      midBandDb,
      noiseFloorDb,
      truePeakDb,
      estimatedDr: drResult.dr,
      drExact: drResult.drExact,
      effectiveBitDepth: bitDepthResult.effectiveBits,
      isZeroPaddedBitDepth: bitDepthResult.isZeroPadded,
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
      fullPeakBinsDb: this.fullPeakBinsDb,
      fullAvgBinsDb,
      tonalBands,
    };
  }
}

function allocateSpecCols(
  mode: AuditMode,
  windows: Array<{ startSec: number; endSec: number }>,
): number[] {
  if (mode === 'full') {
    const totalSec = Math.max(
      0.001,
      windows.reduce((s, w) => s + Math.max(0.05, w.endSec - w.startSec), 0),
    );
    return windows.map((w) =>
      Math.max(8, Math.round(((w.endSec - w.startSec) / totalSec) * FULL_TRACK_TARGET_COLS)),
    );
  }
  return windows.length === 1
    ? [SINGLE_WINDOW_COLS]
    : windows.map(() => QUICK_COLS_PER_PASSAGE);
}

/**
 * Pure in-memory audit processor using the exact production accumulator and classifier.
 * Ideal for deterministic synthetic-signal unit tests without a WebView2 host.
 */
export function auditPcmWindows(
  windows: PcmAuditWindow[],
  opts: {
    codec: string;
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

// ============================================================================
// Window Scheduling & foobar2000 Zero-Copy Stereo PCM Decoder
// ============================================================================

interface ScheduledWindow {
  label: string;
  startSec: number;
  endSec: number;
}

function buildQuickWindows(durationSec: number): ScheduledWindow[] {
  const dur = Math.max(3, durationSec || 60);
  if (dur <= 20) {
    return [{ label: 'Full Track', startSec: 0, endSec: dur }];
  }

  const sliceSec = 3.2;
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
    if (endSec - startSec >= 1.0) {
      out.push({ label: s.label, startSec, endSec });
      prevEnd = endSec;
    }
  }
  return out.length > 0 ? out : [{ label: 'Full Track', startSec: 0, endSec: Math.min(dur, sliceSec) }];
}

function buildFullTrackWindows(durationSec: number, estimatedSampleRate = 96000): ScheduledWindow[] {
  const dur = Math.max(1, durationSec || 60);
  // Keep every shared-memory decode safely below 24 MiB (host cap: 64 MiB x86 / 256 MiB x64)
  const bytesPerSec = Math.max(44100, estimatedSampleRate) * 2 * 4;
  const chunkSec = Math.max(10, Math.min(35, Math.floor(24_000_000 / bytesPerSec)));

  const out: ScheduledWindow[] = [];
  let t = 0;
  let idx = 1;
  while (t < dur - 0.25) {
    const endSec = Math.min(dur, t + chunkSec);
    out.push({ label: `Segment ${idx}`, startSec: t, endSec });
    t = endSec;
    idx++;
  }
  return out.length > 0 ? out : [{ label: 'Full Track', startSec: 0, endSec: dur }];
}

/**
 * Decodes representative stereo passages (5 × 3.2 s in `quick` mode, or chunked full-track
 * stereo decode in `full` mode) via `fb.audio.decodePcm()` zero-copy shared memory, then
 * computes a high-resolution Blackman-Harris spectrogram, 4× BS.1770 True Peak, TT-DR,
 * effective bit depth, pink-calibrated tonal balance, and forensic Hi-Res/transcode verdict.
 */
export async function runHiResAudit(
  path: string,
  subsong: number,
  durationSec: number,
  codec: string,
  signalOrOptions?: AbortSignal | HiResAuditOptions,
): Promise<HiResAuditReport> {
  const options: HiResAuditOptions =
    signalOrOptions && 'aborted' in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});

  const mode: AuditMode = options.mode ?? 'quick';
  const cacheKey = makeCacheKey(path, subsong, mode);

  if (!options.bypassCache) {
    const cached = getCachedHiResAudit(path, subsong, mode);
    if (cached) return cached;
  }

  if (!fb.isAvailable()) {
    throw new Error('foobar2000 host unavailable');
  }

  const requestPath = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  const dur = Math.max(3, durationSec || 60);
  const scheduled = mode === 'full' ? buildFullTrackWindows(dur) : buildQuickWindows(dur);
  const colsPerWindow = allocateSpecCols(mode, scheduled);
  const totalSpecCols = colsPerWindow.reduce((a, b) => a + b, 0);

  const acc = new AuditAccumulator({
    mode,
    codec,
    totalSpecCols,
    containerBitDepth: options.bitDepth,
  });

  for (let wIdx = 0; wIdx < scheduled.length; wIdx++) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const win = scheduled[wIdx];

    options.onProgress?.({
      completedWindows: wIdx,
      totalWindows: scheduled.length,
      fraction: wIdx / scheduled.length,
      stageLabel:
        mode === 'full'
          ? `Scanning full track (${wIdx + 1}/${scheduled.length})…`
          : `Auditing ${win.label.toLowerCase()} passage (${wIdx + 1}/${scheduled.length})…`,
    });

    const pcm = await fb.audio.decodePcm(requestPath, {
      start: win.startSec,
      end: win.endSec,
      mono: false,
      signal: options.signal,
      timeoutMs: 30000,
    });

    try {
      const chCount = Math.max(1, pcm.channels || 1);
      const views: Float32Array[] = [];
      for (let c = 0; c < chCount; c++) {
        views.push(pcm.getChannelView(c));
      }

      acc.addWindow(
        {
          label: win.label,
          startSec: win.startSec,
          endSec: win.endSec,
          sampleRate: pcm.sampleRate || 44100,
          channels: views,
        },
        colsPerWindow[wIdx],
      );
    } finally {
      pcm.release();
    }
  }

  options.onProgress?.({
    completedWindows: scheduled.length,
    totalWindows: scheduled.length,
    fraction: 1,
    stageLabel: 'Finalizing forensic dossier…',
  });

  const report = acc.finalize(dur);
  storeCachedAudit(cacheKey, report);
  return report;
}
