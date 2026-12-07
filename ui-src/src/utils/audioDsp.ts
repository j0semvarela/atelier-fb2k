/**
 * Pure, stateless audio DSP measurement primitives for Spectral Audit.
 *
 * Includes:
 * - 4096-pt radix-2 Cooley-Tukey FFT with 4-term minimum Blackman-Harris window (-92 dB sidelobes)
 * - ITU-R BS.1770-4 style 4× oversampled polyphase Kaiser-sinc True Peak detector (per channel)
 * - Block-based TT-DR Dynamic Range estimator (3 s RMS blocks, top 20% RMS vs. 2nd-highest peak, AES17 calibrated)
 * - Effective Bit Depth analyzer (distinguishes active 24-bit vs. 16-bit / 20-bit zero-padded PCM)
 * - Pink-noise-calibrated 5-band Tonal Balance (exact fractional-bin power integration per octave)
 */

export const AUDIT_FFT_SIZE = 4096;
export const AUDIT_HALF_FFT = AUDIT_FFT_SIZE >> 1;

export interface DrBlock {
  rmsSq: number;
  peak: number;
}

export interface DynamicRangeResult {
  /** Rounded integer TT-DR value (matching foobar2000 / Pleasurize Music DR scale) */
  dr: number;
  /** Unrounded DR in dB */
  drExact: number;
  /** Number of non-silent 3-second blocks analyzed across all channels */
  blocksUsed: number;
}

export interface BitDepthStats {
  nonZeroSamples: number;
  exact16Samples: number;
  exact20Samples: number;
}

export interface EffectiveBitDepthResult {
  /** Detected active precision in bits (16, 20, or 24), or null if container is not 24-bit PCM / insufficient signal */
  effectiveBits: 16 | 20 | 24 | null;
  /** True when a 24-bit PCM container carries only 16-bit or 20-bit active data (zero-padded LSBs) */
  isZeroPadded: boolean;
  /** Number of non-silent samples inspected */
  samplesAnalyzed: number;
}

export interface TonalBandMetric {
  label: string;
  range: string;
  /** Integrated band RMS energy in dBFS */
  db: number;
  /** Deviation in dB from a neutral pink-noise (-3 dB/oct) balance centered on the track */
  tiltDb: number;
  /** Visual height normalized 0.08..1.0 (0.55 = neutral pink balance) */
  norm: number;
}

// ============================================================================
// 1. 4-Term Minimum Blackman-Harris Window & Radix-2 FFT
// ============================================================================

export const blackmanHarrisWindow = new Float64Array(AUDIT_FFT_SIZE);
let windowSum = 0;
let windowSqSum = 0;

{
  // Harris (1978) 4-term minimum Blackman-Harris periodic (DFT-even) window (-92 dB peak sidelobe)
  const a0 = 0.35875;
  const a1 = 0.48829;
  const a2 = 0.14128;
  const a3 = 0.01168;
  const denom = AUDIT_FFT_SIZE;
  for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
    const t = (2 * Math.PI * i) / denom;
    const w = a0 - a1 * Math.cos(t) + a2 * Math.cos(2 * t) - a3 * Math.cos(3 * t);
    blackmanHarrisWindow[i] = w;
    windowSum += w;
    windowSqSum += w * w;
  }
}

/**
 * Coherent magnitude normalization factor: multiplies one-sided FFT bin magnitude
 * so a 0 dBFS full-scale sine wave maps to exactly 1.0 (0.0 dBFS).
 */
export const AUDIT_FFT_MAG_SCALE = 2 / windowSum;

/**
 * Equivalent Noise Bandwidth (ENBW) in FFT bins for the 4-term Blackman-Harris window (~2.0044).
 * Exact Parseval band RMS power: sum(meanMagSq[b]) / (2 * AUDIT_WINDOW_ENBW).
 */
export const AUDIT_WINDOW_ENBW = (AUDIT_FFT_SIZE * windowSqSum) / (windowSum * windowSum);

const bitRev = new Uint16Array(AUDIT_FFT_SIZE);
{
  const bits = Math.log2(AUDIT_FFT_SIZE);
  for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }
}

const cosTable = new Float64Array(AUDIT_HALF_FFT);
const sinTable = new Float64Array(AUDIT_HALF_FFT);
for (let i = 0; i < AUDIT_HALF_FFT; i++) {
  const angle = (-2 * Math.PI * i) / AUDIT_FFT_SIZE;
  cosTable[i] = Math.cos(angle);
  sinTable[i] = Math.sin(angle);
}

/** In-place radix-2 Cooley-Tukey FFT on pre-allocated `AUDIT_FFT_SIZE` Float64/Float32 buffers. */
export function fftInPlace(
  re: Float64Array | Float32Array,
  im: Float64Array | Float32Array,
): void {
  for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
    const j = bitRev[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= AUDIT_FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = AUDIT_FFT_SIZE / size;
    for (let i = 0; i < AUDIT_FFT_SIZE; i += size) {
      let tableIdx = 0;
      for (let j = i; j < i + half; j++) {
        const k = j + half;
        const wr = cosTable[tableIdx];
        const wi = sinTable[tableIdx];
        const tr = wr * re[k] - wi * im[k];
        const ti = wr * im[k] + wi * re[k];
        re[k] = re[j] - tr;
        im[k] = im[j] - ti;
        re[j] += tr;
        im[j] += ti;
        tableIdx += step;
      }
    }
  }
}

// ============================================================================
// 2. 4× Oversampled Polyphase Kaiser-Sinc True Peak Detector (ITU-R BS.1770-4)
// ============================================================================

const TP_TAPS = 12;
const TP_HALF = TP_TAPS / 2; // 6 samples behind, 6 samples ahead

/** Modified zeroth-order Bessel function I0(x) for Kaiser window generation. */
function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const halfX = x * 0.5;
  for (let k = 1; k <= 20; k++) {
    const ratio = halfX / k;
    term *= ratio * ratio;
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

function buildSincPhaseKernel(fracOffset: number, beta = 7.0): Float32Array {
  const kernel = new Float32Array(TP_TAPS);
  const invI0Beta = 1 / besselI0(beta);
  const halfSpan = TP_HALF;
  let sum = 0;

  for (let k = 0; k < TP_TAPS; k++) {
    // Distance from interpolated point (between tap index 5 and 6)
    const n = k - (TP_HALF - 1) - fracOffset;
    const sinc = Math.abs(n) < 1e-9 ? 1 : Math.sin(Math.PI * n) / (Math.PI * n);
    const u = n / halfSpan;
    const win = Math.abs(u) <= 1 ? besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) * invI0Beta : 0;
    const tap = sinc * win;
    kernel[k] = tap;
    sum += tap;
  }

  // Exact unity DC gain per polyphase branch
  if (sum !== 0) {
    for (let k = 0; k < TP_TAPS; k++) kernel[k] /= sum;
  }
  return kernel;
}

const TP_PHASE_1 = buildSincPhaseKernel(0.25); // +1/4 sample
const TP_PHASE_2 = buildSincPhaseKernel(0.5); // +2/4 sample
const TP_PHASE_3 = buildSincPhaseKernel(0.75); // +3/4 sample

/**
 * Measures linear True Peak amplitude on a single audio channel using a 48-tap (4×12)
 * polyphase Kaiser-sinc oversampling filter (or 2× midpoint branch for >= 176.4 kHz where
 * 2× already exceeds BS.1770-4's 192 kHz effective oversampled rate).
 */
export function measureChannelTruePeak(samples: Float32Array, oversample: 2 | 4 = 4): number {
  const len = samples.length;
  if (len === 0) return 0;

  let peak = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }

  if (len < TP_TAPS) return peak;

  const p1 = TP_PHASE_1;
  const p2 = TP_PHASE_2;
  const p3 = TP_PHASE_3;
  const limit = len - TP_TAPS;

  if (oversample === 2) {
    for (let i = 0; i <= limit; i++) {
      const y2 =
        samples[i] * p2[0] +
        samples[i + 1] * p2[1] +
        samples[i + 2] * p2[2] +
        samples[i + 3] * p2[3] +
        samples[i + 4] * p2[4] +
        samples[i + 5] * p2[5] +
        samples[i + 6] * p2[6] +
        samples[i + 7] * p2[7] +
        samples[i + 8] * p2[8] +
        samples[i + 9] * p2[9] +
        samples[i + 10] * p2[10] +
        samples[i + 11] * p2[11];
      const a2 = Math.abs(y2);
      if (a2 > peak) peak = a2;
    }
    return peak;
  }

  for (let i = 0; i <= limit; i++) {
    const s0 = samples[i];
    const s1 = samples[i + 1];
    const s2 = samples[i + 2];
    const s3 = samples[i + 3];
    const s4 = samples[i + 4];
    const s5 = samples[i + 5];
    const s6 = samples[i + 6];
    const s7 = samples[i + 7];
    const s8 = samples[i + 8];
    const s9 = samples[i + 9];
    const s10 = samples[i + 10];
    const s11 = samples[i + 11];

    const a1 = Math.abs(
      s0 * p1[0] +
        s1 * p1[1] +
        s2 * p1[2] +
        s3 * p1[3] +
        s4 * p1[4] +
        s5 * p1[5] +
        s6 * p1[6] +
        s7 * p1[7] +
        s8 * p1[8] +
        s9 * p1[9] +
        s10 * p1[10] +
        s11 * p1[11],
    );
    if (a1 > peak) peak = a1;

    const a2 = Math.abs(
      s0 * p2[0] +
        s1 * p2[1] +
        s2 * p2[2] +
        s3 * p2[3] +
        s4 * p2[4] +
        s5 * p2[5] +
        s6 * p2[6] +
        s7 * p2[7] +
        s8 * p2[8] +
        s9 * p2[9] +
        s10 * p2[10] +
        s11 * p2[11],
    );
    if (a2 > peak) peak = a2;

    const a3 = Math.abs(
      s0 * p3[0] +
        s1 * p3[1] +
        s2 * p3[2] +
        s3 * p3[3] +
        s4 * p3[4] +
        s5 * p3[5] +
        s6 * p3[6] +
        s7 * p3[7] +
        s8 * p3[8] +
        s9 * p3[9] +
        s10 * p3[10] +
        s11 * p3[11],
    );
    if (a3 > peak) peak = a3;
  }

  return peak;
}

export const TRUE_PEAK_TAIL_LEN = TP_TAPS - 1;

export interface TruePeakChannelState {
  tail: Float32Array;
  tailLen: number;
  seamBuf: Float32Array;
}

export function createTruePeakState(): TruePeakChannelState {
  return {
    tail: new Float32Array(TRUE_PEAK_TAIL_LEN),
    tailLen: 0,
    seamBuf: new Float32Array(TRUE_PEAK_TAIL_LEN * 2),
  };
}

/**
 * Overlap-save streaming wrapper around `measureChannelTruePeak` so contiguous PCM chunks
 * never lose inter-sample peaks straddling chunk boundaries.
 */
export function measureChannelTruePeakStreaming(
  samples: Float32Array,
  oversample: 2 | 4 = 4,
  state?: TruePeakChannelState,
): number {
  const len = samples.length;
  if (len === 0) return 0;
  if (!state) return measureChannelTruePeak(samples, oversample);

  let peak = 0;
  if (state.tailLen > 0) {
    const headCount = Math.min(len, TRUE_PEAK_TAIL_LEN);
    const seamLen = state.tailLen + headCount;
    const seam = state.seamBuf.subarray(0, seamLen);
    seam.set(state.tail.subarray(0, state.tailLen), 0);
    seam.set(samples.subarray(0, headCount), state.tailLen);
    peak = measureChannelTruePeak(seam, oversample);

    if (len < TRUE_PEAK_TAIL_LEN) {
      const nextTailLen = Math.min(TRUE_PEAK_TAIL_LEN, seamLen);
      state.tail.set(seam.subarray(seamLen - nextTailLen, seamLen), 0);
      state.tailLen = nextTailLen;
      return peak;
    }
  }

  const bodyPeak = measureChannelTruePeak(samples, oversample);
  if (bodyPeak > peak) peak = bodyPeak;

  if (len >= TRUE_PEAK_TAIL_LEN) {
    state.tail.set(samples.subarray(len - TRUE_PEAK_TAIL_LEN), 0);
    state.tailLen = TRUE_PEAK_TAIL_LEN;
  } else {
    state.tail.set(samples, 0);
    state.tailLen = len;
  }

  return peak;
}

/** Converts a linear amplitude to dBTP (clamped at -100 dBTP for silence). */
export function linearToDbTp(linearPeak: number): number {
  return linearPeak > 1e-5 ? 20 * Math.log10(linearPeak) : -100;
}

// ============================================================================
// 3. Block-Based TT-DR Dynamic Range Estimator (Pleasurize Music / AES17)
// ============================================================================

const SILENCE_RMS_SQ_FLOOR = 1e-10; // -100 dBFS mean square

/**
 * Splits a single-channel PCM buffer into non-overlapping `blockSec` (3 s) blocks,
 * returning mean-square energy and sample peak per block for TT-DR calculation.
 */
export function extractDrBlocks(
  samples: Float32Array,
  sampleRate: number,
  blockSec = 3,
): DrBlock[] {
  const len = samples.length;
  if (len === 0 || sampleRate <= 0) return [];

  const blockSamples = Math.max(1, Math.round(sampleRate * blockSec));
  const blocks: DrBlock[] = [];

  for (let start = 0; start < len; start += blockSamples) {
    const end = Math.min(len, start + blockSamples);
    const count = end - start;
    // Skip tiny trailing fragments (< 30% of a block) unless it is the only block
    if (blocks.length > 0 && count < blockSamples * 0.3) break;

    let sqSum = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sqSum += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }

    const rmsSq = sqSum / count;
    if (rmsSq > SILENCE_RMS_SQ_FLOOR && peak > 1e-5) {
      blocks.push({ rmsSq, peak });
    }
  }

  return blocks;
}

/**
 * Streaming per-channel TT-DR block accumulator that bridges chunk boundaries seamlessly so
 * chunked full-track scans produce the exact same 3 s RMS/peak blocks as a continuous pass.
 */
export class DrBlockStream {
  private readonly blockSamples: number;
  private readonly blocks: DrBlock[] = [];
  private sqSum = 0;
  private peak = 0;
  private count = 0;
  private finished = false;

  constructor(sampleRate: number, blockSec = 3) {
    this.blockSamples = Math.max(1, Math.round(Math.max(1, sampleRate) * blockSec));
  }

  private commitCurrent(): void {
    if (this.count <= 0) return;
    const rmsSq = this.sqSum / this.count;
    if (rmsSq > SILENCE_RMS_SQ_FLOOR && this.peak > 1e-5) {
      this.blocks.push({ rmsSq, peak: this.peak });
    }
    this.sqSum = 0;
    this.peak = 0;
    this.count = 0;
  }

  push(samples: Float32Array): void {
    const len = samples.length;
    for (let i = 0; i < len; i++) {
      const s = samples[i];
      this.sqSum += s * s;
      const a = Math.abs(s);
      if (a > this.peak) this.peak = a;
      this.count++;
      if (this.count >= this.blockSamples) {
        this.commitCurrent();
      }
    }
  }

  finish(): DrBlock[] {
    if (!this.finished) {
      this.finished = true;
      if (this.count > 0 && (this.blocks.length === 0 || this.count >= this.blockSamples * 0.3)) {
        this.commitCurrent();
      } else {
        this.sqSum = 0;
        this.peak = 0;
        this.count = 0;
      }
    }
    return this.blocks;
  }
}

/**
 * Computes Pleasurize Music / `foo_dynamic_range` TT-DR from per-channel 3 s blocks:
 * - Top 20% loudest RMS blocks (with AES17 sine calibration: 0 dBFS sine -> DR0)
 * - 2nd-highest block peak per channel (rejecting a single click when >= 2 blocks exist)
 * - Averaged across channels
 */
export function computeDynamicRange(channelBlocks: DrBlock[][]): DynamicRangeResult {
  const channelDrs: number[] = [];
  let totalBlocks = 0;

  for (const blocks of channelBlocks) {
    const n = blocks.length;
    if (n === 0) continue;
    totalBlocks += n;

    const rmsSorted = blocks.map((b) => b.rmsSq).sort((a, b) => b - a);
    const peakSorted = blocks.map((b) => b.peak).sort((a, b) => b - a);

    const topCount = Math.max(1, Math.ceil(n * 0.2));
    let topRmsSqSum = 0;
    for (let i = 0; i < topCount; i++) {
      topRmsSqSum += rmsSorted[i];
    }

    // AES17 sine-referenced RMS: sqrt(2 * mean(x^2)), so a full-scale sine wave has DR = 0 dB
    const topRmsAes17 = Math.sqrt((2 * topRmsSqSum) / topCount);
    // Reject single-block peak outlier when multiple blocks exist (per TT-DR spec)
    const refPeak = n >= 2 ? peakSorted[1] : peakSorted[0];

    if (topRmsAes17 > 1e-6 && refPeak > 1e-6) {
      const drCh = Math.max(0, 20 * Math.log10(refPeak / topRmsAes17));
      channelDrs.push(drCh);
    }
  }

  if (channelDrs.length === 0) {
    return { dr: 0, drExact: 0, blocksUsed: 0 };
  }

  const drExact = channelDrs.reduce((acc, v) => acc + v, 0) / channelDrs.length;
  const dr = Math.max(0, Math.min(30, Math.round(drExact)));
  return { dr, drExact, blocksUsed: totalBlocks };
}

// ============================================================================
// 4. Effective Bit Depth / Zero-Padding Analyzer (24-bit Containers)
// ============================================================================

export function createBitDepthStats(): BitDepthStats {
  return { nonZeroSamples: 0, exact16Samples: 0, exact20Samples: 0 };
}

/**
 * Inspects float32 PCM samples to measure whether LSBs below 16-bit or 20-bit are populated.
 * IEEE 754 float32 has 24 bits of significand precision, representing every 24-bit integer
 * sample bit-for-bit losslessly.
 */
export function accumulateBitDepthStats(
  samples: Float32Array,
  stats: BitDepthStats,
  stride = 1,
): void {
  const step = Math.max(1, stride);
  for (let i = 0; i < samples.length; i += step) {
    const s = samples[i];
    if (Math.abs(s) < 1e-7) continue; // Ignore digital silence
    stats.nonZeroSamples++;

    const v16 = s * 32768;
    if (Math.abs(v16 - Math.round(v16)) < 1e-3) {
      stats.exact16Samples++;
      stats.exact20Samples++;
      continue;
    }

    const v20 = s * 524288;
    if (Math.abs(v20 - Math.round(v20)) < 1e-2) {
      stats.exact20Samples++;
    }
  }
}

export function classifyEffectiveBitDepth(
  stats: BitDepthStats,
  containerBitDepth?: number,
): EffectiveBitDepthResult {
  const n = stats.nonZeroSamples;
  if (!containerBitDepth || containerBitDepth < 20 || containerBitDepth > 24 || n < 4096) {
    return { effectiveBits: null, isZeroPadded: false, samplesAnalyzed: n };
  }

  const ratio16 = stats.exact16Samples / n;
  const ratio20 = stats.exact20Samples / n;

  // Require >= 99.95% grid exactness to prevent false zero-padding flags
  if (ratio16 >= 0.9995) {
    return {
      effectiveBits: 16,
      isZeroPadded: containerBitDepth > 16,
      samplesAnalyzed: n,
    };
  }
  if (containerBitDepth >= 24 && ratio20 >= 0.9995) {
    return {
      effectiveBits: 20,
      isZeroPadded: true,
      samplesAnalyzed: n,
    };
  }
  return {
    effectiveBits: containerBitDepth >= 24 ? 24 : 20,
    isZeroPadded: false,
    samplesAnalyzed: n,
  };
}

// ============================================================================
// 5. Fractional-Bin Integrated Band Power & Pink-Calibrated Tonal Balance
// ============================================================================

/**
 * Computes exact Parseval integrated RMS power in a frequency band `[lowHz, highHz]`
 * from mean one-sided squared FFT bin magnitudes (`meanMagSq[b] = mean(mag[b]^2)`),
 * using fractional bin overlap so even narrow sub-bass bands at 192 kHz stay accurate.
 */
export function integrateBandPower(
  meanMagSq: ArrayLike<number>,
  binHz: number,
  lowHz: number,
  highHz: number,
): number {
  if (binHz <= 0 || highHz <= lowHz) return 0;

  const maxBin = meanMagSq.length - 1;
  const firstBin = Math.max(1, Math.floor(lowHz / binHz - 0.5));
  const lastBin = Math.min(maxBin, Math.ceil(highHz / binHz + 0.5));
  if (lastBin < firstBin) return 0;

  let powerSum = 0;
  for (let b = firstBin; b <= lastBin; b++) {
    const binLo = (b - 0.5) * binHz;
    const binHi = (b + 0.5) * binHz;
    const overlap = Math.min(binHi, highHz) - Math.max(binLo, lowHz);
    if (overlap > 0) {
      powerSum += meanMagSq[b] * (overlap / binHz);
    }
  }

  return powerSum / (2 * AUDIT_WINDOW_ENBW);
}

/**
 * Studio mastering tonal target offsets (in dB per octave relative to pure 1/f pink noise).
 * Real mastered music naturally tapers gently in Presence and Air above 2 kHz; normalizing
 * against this studio reference reveals each track's true warmth, air, and sub-bass balance.
 */
export const STUDIO_TONAL_TARGET_DB = [-1.5, 0, 0, -3.5, -8.5] as const;

/**
 * Computes 5-band tonal balance calibrated against a realistic studio mastering reference
 * curve (pink-noise slope with natural high-frequency taper). A neutral studio master yields
 * balanced bars (`tiltDb ≈ 0`, `norm ≈ 0.55`) across all 5 bands.
 */
export function computeTonalBalance(
  meanMagSq: ArrayLike<number>,
  binHz: number,
  nyquist: number,
): TonalBandMetric[] {
  const airTop = Math.min(20000, nyquist * 0.98);
  const defs = [
    { label: 'Sub', range: '20–60 Hz', lo: 20, hi: 60, targetDb: STUDIO_TONAL_TARGET_DB[0] },
    { label: 'Bass', range: '60–250 Hz', lo: 60, hi: 250, targetDb: STUDIO_TONAL_TARGET_DB[1] },
    { label: 'Mid', range: '250–2 kHz', lo: 250, hi: 2000, targetDb: STUDIO_TONAL_TARGET_DB[2] },
    { label: 'Presence', range: '2–8 kHz', lo: 2000, hi: 8000, targetDb: STUDIO_TONAL_TARGET_DB[3] },
    {
      label: 'Air',
      range: '8–20 kHz',
      lo: 8000,
      hi: Math.max(8500, airTop),
      targetDb: STUDIO_TONAL_TARGET_DB[4],
    },
  ];

  const raw = defs.map((d) => {
    const pwr = integrateBandPower(meanMagSq, binHz, d.lo, d.hi);
    // Account for bin 1's lower edge (0.5 * binHz) at very high sample rates (e.g. 192 kHz)
    const effLo = Math.min(d.hi * 0.9, Math.max(d.lo, 0.5 * binHz));
    const octaves = Math.max(0.25, Math.log2(d.hi / effLo));
    const perOctPwr = pwr / octaves;
    const db = pwr > 1e-12 ? 10 * Math.log10(pwr) : -120;
    const perOctDb = perOctPwr > 1e-12 ? 10 * Math.log10(perOctPwr) : -120;
    const refAdjustedDb = perOctDb > -115 ? perOctDb - d.targetDb : -120;
    return { label: d.label, range: d.range, db, refAdjustedDb };
  });

  // Anchor neutral center on active bands so deep brickwall silence in Air doesn't skew lower bands
  const active = raw.filter((r) => r.refAdjustedDb > -108);
  const meanAdjDb =
    active.length > 0
      ? active.reduce((acc, r) => acc + r.refAdjustedDb, 0) / active.length
      : -60;

  return raw.map((r) => {
    const tiltDb = r.refAdjustedDb > -115 ? r.refAdjustedDb - meanAdjDb : -24;
    const norm = Math.max(0.08, Math.min(1, 0.55 + tiltDb / 22));
    return {
      label: r.label,
      range: r.range,
      db: r.db,
      tiltDb,
      norm,
    };
  });
}
