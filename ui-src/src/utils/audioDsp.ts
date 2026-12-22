/**
 * Pure, stateless audio DSP measurement primitives for Spectral Audit.
 *
 * Includes:
 * - Adaptive 4096/8192/16384-pt radix-2 Cooley-Tukey FFT with 4-term minimum Blackman-Harris window (-92 dB sidelobes)
 * - ITU-R BS.1770-4 style 2×/4× oversampled polyphase Kaiser-sinc True Peak detector (per channel)
 * - Block-based TT-DR Dynamic Range estimator (3 s RMS blocks, top 20% RMS vs. 2nd-highest peak, AES17 calibrated)
 * - PCM Bit-Plane Occupancy analyzer (Q23 integer bit-plane scan across 100% of samples, 8→12→16→20→24-bit)
 * - Descriptive 5-band Octave Energy Distribution relative to Midband (0 dB/oct = Pink Slope)
 */

export type AuditFftSize = 4096 | 8192 | 16384;

export const AUDIT_FFT_SIZE: AuditFftSize = 4096;
export const AUDIT_HALF_FFT = AUDIT_FFT_SIZE >> 1;

export interface AuditFftPlan {
  readonly size: AuditFftSize;
  readonly halfSize: number;
  readonly window: Float64Array;
  readonly magScale: number;
  readonly magScaleSq: number;
  readonly enbw: number;
  readonly bitRev: Uint16Array;
  readonly cosTable: Float64Array;
  readonly sinTable: Float64Array;
}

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

export type EffectiveBitDepth = 8 | 12 | 16 | 20 | 24;

export interface BitDepthStats {
  nonZeroSamples: number;
  exact8Samples: number;
  exact12Samples: number;
  exact16Samples: number;
  exact20Samples: number;
  /** Bitwise OR of occupied lower 16 Q23 integer bit-planes across all inspected non-zero samples */
  activeLsbMask: number;
}

export interface EffectiveBitDepthResult {
  /** Lowest integer PCM bit-plane tier containing all non-zero samples (8, 12, 16, 20, or 24), or null if N/A */
  effectiveBits: EffectiveBitDepth | null;
  /** True when lower bit-planes below the declared container depth are strictly zero-padded */
  isZeroPadded: boolean;
  /** Number of non-silent Q23 samples inspected (100% scan, no stride) */
  samplesAnalyzed: number;
  /** Physically rigorous explanation distinguishing zero-padding from active LSBs (incl. dither/DSP, not analog ENOB) */
  note: string | null;
}

export interface TonalBandMetric {
  label: string;
  range: string;
  /** Integrated band RMS energy in dBFS */
  db: number;
  /** Energy per octave in dB relative to Midband (250 Hz–2 kHz); 0 dB across bands equals a flat 1/f pink slope */
  tiltDb: number;
  /** Visual height normalized 0.08..1.0 (0.50 = 0 dB Midband / Pink Slope reference) */
  norm: number;
}

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface EbuR128LoudnessResult {
  /** Gated ITU-R BS.1770-4 / EBU R128 Integrated Loudness in LUFS, or null below -70 LUFS gate */
  integratedLufs: number | null;
  /** EBU Tech 3342 Loudness Range (LRA) in LU (10th–95th percentile of gated 3 s blocks), or null if < 2 blocks */
  loudnessRangeLu: number | null;
  /** Number of 400 ms blocks above the -70 LUFS absolute gate */
  momentaryBlocksUsed: number;
  /** Number of 3 s Short-Term blocks above the -70 LUFS absolute gate */
  shortTermBlocksUsed: number;
  /** Explicit channel layout assumption notice for 4-ch / 5-ch streams when host SDK omits dwChannelMask */
  channelLayoutAssumption: string | null;
}

// ============================================================================
// 1. Adaptive 4-Term Minimum Blackman-Harris Plans & Radix-2 / Dual-Real FFT
// ============================================================================

/**
 * Selects an FFT window length that keeps spectral resolution near ~10–12 Hz/bin
 * across CD (44.1/48 kHz -> 4096), 88.2/96 kHz (-> 8192), and 176.4–384 kHz (-> 16384).
 */
export function chooseAuditFftSize(sampleRate: number): AuditFftSize {
  if (sampleRate > 96000) return 16384;
  if (sampleRate > 48000) return 8192;
  return 4096;
}

const MIN_FFT_SIZE = 2;
const MAX_FFT_SIZE = 65536;
const MAX_FFT_PLAN_CACHE_SIZE = 16;

const internalFftPlanCache = new Map<number, AuditFftPlan>();
const publicFftPlanCache = new Map<number, AuditFftPlan>();

function validateFftSize(size: number): void {
  if (
    !Number.isInteger(size) ||
    size < MIN_FFT_SIZE ||
    size > MAX_FFT_SIZE ||
    (size & (size - 1)) !== 0
  ) {
    throw new RangeError(
      `FFT size must be a power-of-2 integer in [${MIN_FFT_SIZE}, ${MAX_FFT_SIZE}], received ${String(size)}`,
    );
  }
}

function buildAuditFftPlan(size: AuditFftSize): AuditFftPlan {
  const halfSize = size >> 1;
  const window = new Float64Array(size);
  let windowSum = 0;
  let windowSqSum = 0;

  // Harris (1978) 4-term minimum Blackman-Harris periodic (DFT-even) window (-92 dB peak sidelobe)
  const a0 = 0.35875;
  const a1 = 0.48829;
  const a2 = 0.14128;
  const a3 = 0.01168;
  for (let i = 0; i < size; i++) {
    const t = (2 * Math.PI * i) / size;
    const w = a0 - a1 * Math.cos(t) + a2 * Math.cos(2 * t) - a3 * Math.cos(3 * t);
    window[i] = w;
    windowSum += w;
    windowSqSum += w * w;
  }

  const magScale = 2 / windowSum;
  const magScaleSq = magScale * magScale;
  const enbw = (size * windowSqSum) / (windowSum * windowSum);

  const bitRev = new Uint16Array(size);
  const bits = Math.log2(size);
  for (let i = 0; i < size; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }

  const cosTable = new Float64Array(halfSize);
  const sinTable = new Float64Array(halfSize);
  for (let i = 0; i < halfSize; i++) {
    const angle = (-2 * Math.PI * i) / size;
    cosTable[i] = Math.cos(angle);
    sinTable[i] = Math.sin(angle);
  }

  return Object.freeze({
    size,
    halfSize,
    window,
    magScale,
    magScaleSq,
    enbw,
    bitRev,
    cosTable,
    sinTable,
  });
}

function getInternalFftPlan(size: number): AuditFftPlan {
  validateFftSize(size);
  let plan = internalFftPlanCache.get(size);
  if (!plan) {
    if (internalFftPlanCache.size >= MAX_FFT_PLAN_CACHE_SIZE) {
      const oldestKey = internalFftPlanCache.keys().next().value;
      if (oldestKey !== undefined) internalFftPlanCache.delete(oldestKey);
    }
    plan = buildAuditFftPlan(size as AuditFftSize);
    internalFftPlanCache.set(size, plan);
  }
  return plan;
}

const DEFAULT_INTERNAL_FFT_PLAN = getInternalFftPlan(AUDIT_FFT_SIZE);

/** Returns a lazily cached FFT plan (window, twiddle factors, bit-reversal table) for `size`. */
export function getAuditFftPlan(size: AuditFftSize): AuditFftPlan {
  validateFftSize(size);
  let plan = publicFftPlanCache.get(size);
  if (!plan) {
    const internal = getInternalFftPlan(size);
    if (publicFftPlanCache.size >= MAX_FFT_PLAN_CACHE_SIZE) {
      const oldestKey = publicFftPlanCache.keys().next().value;
      if (oldestKey !== undefined) publicFftPlanCache.delete(oldestKey);
    }
    // Clone typed-array tables so external mutations on a returned plan can never poison internal FFT state
    plan = Object.freeze({
      size: internal.size,
      halfSize: internal.halfSize,
      window: new Float64Array(internal.window),
      magScale: internal.magScale,
      magScaleSq: internal.magScaleSq,
      enbw: internal.enbw,
      bitRev: new Uint16Array(internal.bitRev),
      cosTable: new Float64Array(internal.cosTable),
      sinTable: new Float64Array(internal.sinTable),
    });
    publicFftPlanCache.set(size, plan);
  }
  return plan;
}

export const blackmanHarrisWindow = new Float64Array(DEFAULT_INTERNAL_FFT_PLAN.window);

/**
 * Coherent magnitude normalization factor: multiplies one-sided FFT bin magnitude
 * so a 0 dBFS full-scale sine wave maps to exactly 1.0 (0.0 dBFS).
 */
export const AUDIT_FFT_MAG_SCALE = DEFAULT_INTERNAL_FFT_PLAN.magScale;

/**
 * Equivalent Noise Bandwidth (ENBW) in FFT bins for the 4-term Blackman-Harris window (~2.0044).
 * Exact Parseval band RMS power: sum(meanMagSq[b]) / (2 * AUDIT_WINDOW_ENBW).
 */
export const AUDIT_WINDOW_ENBW = DEFAULT_INTERNAL_FFT_PLAN.enbw;

/** In-place radix-2 Cooley-Tukey FFT on pre-allocated `Float64Array`/`Float32Array` buffers. */
export function fftInPlace(
  re: Float64Array | Float32Array,
  im: Float64Array | Float32Array,
  plan?: AuditFftPlan,
): void {
  if (re.length !== im.length) {
    throw new RangeError(`FFT buffer length mismatch: re=${re.length}, im=${im.length}`);
  }
  const targetSize = plan ? plan.size : re.length;
  const activePlan =
    targetSize === AUDIT_FFT_SIZE ? DEFAULT_INTERNAL_FFT_PLAN : getInternalFftPlan(targetSize);
  const { size: n, bitRev, cosTable, sinTable } = activePlan;
  if (re.length < n || im.length < n) {
    throw new RangeError(`FFT buffers too small for plan size ${n}: got ${re.length}`);
  }

  for (let i = 0; i < n; i++) {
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

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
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

/**
 * Computes stereo one-sided mean `(P_L + P_R) / 2` and peak `max(P_L, P_R)` bin power spectra
 * in a SINGLE complex FFT by packing windowed real channels into `z[n] = L[n] + j·R[n]`
 * and separating them via exact Hermitian symmetry (halving stereo FFT CPU cost).
 */
export function computeStereoRealFftPower(
  left: Float32Array,
  right: Float32Array,
  offset: number,
  plan: AuditFftPlan,
  re: Float64Array,
  im: Float64Array,
  outMeanPwr: Float64Array,
  outPeakPwr: Float64Array,
): void {
  const internalPlan =
    plan.size === AUDIT_FFT_SIZE ? DEFAULT_INTERNAL_FFT_PLAN : getInternalFftPlan(plan.size);
  const { size, halfSize, window, magScaleSq } = internalPlan;
  const dcNyqScaleSq = 0.25 * magScaleSq;

  for (let i = 0; i < size; i++) {
    const w = window[i];
    const l = left[offset + i];
    const r = right[offset + i];
    re[i] = (Number.isFinite(l) ? l : 0) * w;
    im[i] = (Number.isFinite(r) ? r : 0) * w;
  }

  fftInPlace(re, im, internalPlan);

  // DC bin (b = 0): purely real X_L[0] = Re(Z[0]), X_R[0] = Im(Z[0]), non-doubled (1 / windowSum)^2
  const pL0 = re[0] * re[0] * dcNyqScaleSq;
  const pR0 = im[0] * im[0] * dcNyqScaleSq;
  outMeanPwr[0] = 0.5 * (pL0 + pR0);
  outPeakPwr[0] = pL0 > pR0 ? pL0 : pR0;

  // Bins 1..N/2-1: Hermitian separation X_L = 0.5*(Z[b] + Z*[N-b]), X_R = (Z[b] - Z*[N-b]) / 2j
  for (let b = 1; b < halfSize; b++) {
    const m = size - b;
    const zrb = re[b];
    const zib = im[b];
    const zrm = re[m];
    const zim = im[m];

    const reL = 0.5 * (zrb + zrm);
    const imL = 0.5 * (zib - zim);
    const reR = 0.5 * (zib + zim);
    const imR = 0.5 * (zrm - zrb);

    const pL = (reL * reL + imL * imL) * magScaleSq;
    const pR = (reR * reR + imR * imR) * magScaleSq;
    outMeanPwr[b] = 0.5 * (pL + pR);
    outPeakPwr[b] = pL > pR ? pL : pR;
  }

  // Nyquist bin (b = N/2): purely real X_L[N/2] = Re(Z[N/2]), X_R[N/2] = Im(Z[N/2]), non-doubled
  if (outMeanPwr.length > halfSize && outPeakPwr.length > halfSize) {
    const pLN = re[halfSize] * re[halfSize] * dcNyqScaleSq;
    const pRN = im[halfSize] * im[halfSize] * dcNyqScaleSq;
    outMeanPwr[halfSize] = 0.5 * (pLN + pRN);
    outPeakPwr[halfSize] = pLN > pRN ? pLN : pRN;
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

function buildSincPhaseKernel(fracOffset: number, beta = 7.0): Float64Array {
  const kernel = new Float64Array(TP_TAPS);
  const invI0Beta = 1 / besselI0(beta);
  const halfSpan = TP_HALF;
  let sum = 0;

  for (let k = 0; k < TP_TAPS; k++) {
    // Distance from interpolated point (between tap index 5 and 6)
    const n = k - (TP_HALF - 1) - fracOffset;
    const sinc = Math.abs(n) < 1e-9 ? 1 : Math.sin(Math.PI * n) / (Math.PI * n);
    const u = n / halfSpan;
    const win =
      Math.abs(u) <= 1 ? besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) * invI0Beta : 0;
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
export function measureChannelTruePeak(
  samples: Float32Array,
  oversample: 2 | 4 = 4,
  offset = 0,
  length?: number,
): number {
  const start = offset > 0 ? offset : 0;
  const avail = samples.length - start;
  if (avail <= 0) return 0;
  const len = length !== undefined ? Math.max(0, Math.min(length, avail)) : avail;
  if (len === 0) return 0;

  let peak = 0;
  const end = start + len;
  for (let i = start; i < end; i++) {
    const s = samples[i];
    if (!Number.isFinite(s)) continue;
    const a = Math.abs(s);
    if (a > peak) peak = a;
  }

  if (len < TP_TAPS) return peak;

  const p1 = TP_PHASE_1;
  const p2 = TP_PHASE_2;
  const p3 = TP_PHASE_3;
  const limit = end - TP_TAPS;

  if (oversample === 2) {
    for (let i = start; i <= limit; i++) {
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
      if (Number.isFinite(y2)) {
        const a2 = Math.abs(y2);
        if (a2 > peak) peak = a2;
      }
    }
    return peak;
  }

  for (let i = start; i <= limit; i++) {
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

    const y1 =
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
      s11 * p1[11];
    if (Number.isFinite(y1)) {
      const a1 = Math.abs(y1);
      if (a1 > peak) peak = a1;
    }

    const y2 =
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
      s11 * p2[11];
    if (Number.isFinite(y2)) {
      const a2 = Math.abs(y2);
      if (a2 > peak) peak = a2;
    }

    const y3 =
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
      s11 * p3[11];
    if (Number.isFinite(y3)) {
      const a3 = Math.abs(y3);
      if (a3 > peak) peak = a3;
    }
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
  offset = 0,
  length?: number,
): number {
  const start = offset > 0 ? offset : 0;
  const avail = samples.length - start;
  if (avail <= 0) return 0;
  const len = length !== undefined ? Math.max(0, Math.min(length, avail)) : avail;
  if (len === 0) return 0;
  if (!state) return measureChannelTruePeak(samples, oversample, start, len);

  let peak = 0;
  const tail = state.tail;
  const seamBuf = state.seamBuf;

  if (state.tailLen > 0) {
    const headCount = len < TRUE_PEAK_TAIL_LEN ? len : TRUE_PEAK_TAIL_LEN;
    const seamLen = state.tailLen + headCount;
    for (let i = 0; i < state.tailLen; i++) {
      seamBuf[i] = tail[i];
    }
    for (let i = 0; i < headCount; i++) {
      const s = samples[start + i];
      seamBuf[state.tailLen + i] = Number.isFinite(s) ? s : 0;
    }
    peak = measureChannelTruePeak(seamBuf, oversample, 0, seamLen);

    if (len < TRUE_PEAK_TAIL_LEN) {
      const nextTailLen = seamLen < TRUE_PEAK_TAIL_LEN ? seamLen : TRUE_PEAK_TAIL_LEN;
      const tailSrc = seamLen - nextTailLen;
      for (let i = 0; i < nextTailLen; i++) {
        tail[i] = seamBuf[tailSrc + i];
      }
      state.tailLen = nextTailLen;
      return peak;
    }
  }

  const bodyPeak = measureChannelTruePeak(samples, oversample, start, len);
  if (bodyPeak > peak) peak = bodyPeak;

  if (len >= TRUE_PEAK_TAIL_LEN) {
    const tailSrc = start + len - TRUE_PEAK_TAIL_LEN;
    for (let i = 0; i < TRUE_PEAK_TAIL_LEN; i++) {
      const s = samples[tailSrc + i];
      tail[i] = Number.isFinite(s) ? s : 0;
    }
    state.tailLen = TRUE_PEAK_TAIL_LEN;
  } else {
    for (let i = 0; i < len; i++) {
      const s = samples[start + i];
      tail[i] = Number.isFinite(s) ? s : 0;
    }
    state.tailLen = len;
  }

  return peak;
}

/** Converts a linear amplitude to dBTP (clamped at -100 dBTP for silence or non-finite values). */
export function linearToDbTp(linearPeak: number): number {
  if (!Number.isFinite(linearPeak) || linearPeak <= 1e-5) return -100;
  return 20 * Math.log10(linearPeak);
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
    let validCount = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      if (!Number.isFinite(s)) continue;
      const sq = s * s;
      if (!Number.isFinite(sq)) continue;
      sqSum += sq;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      validCount++;
    }

    if (validCount > 0) {
      const rmsSq = sqSum / validCount;
      if (
        Number.isFinite(rmsSq) &&
        Number.isFinite(peak) &&
        rmsSq > SILENCE_RMS_SQ_FLOOR &&
        peak > 1e-5
      ) {
        blocks.push({ rmsSq, peak });
      }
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
  private validCount = 0;
  private finished = false;

  constructor(sampleRate: number, blockSec = 3) {
    const safeSr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
    this.blockSamples = Math.max(1, Math.round(Math.max(1, safeSr) * blockSec));
  }

  private commitCurrent(): void {
    if (this.validCount > 0) {
      const rmsSq = this.sqSum / this.validCount;
      if (
        Number.isFinite(rmsSq) &&
        Number.isFinite(this.peak) &&
        rmsSq > SILENCE_RMS_SQ_FLOOR &&
        this.peak > 1e-5
      ) {
        this.blocks.push({ rmsSq, peak: this.peak });
      }
    }
    this.sqSum = 0;
    this.peak = 0;
    this.count = 0;
    this.validCount = 0;
  }

  push(samples: Float32Array): void {
    const len = samples.length;
    for (let i = 0; i < len; i++) {
      const s = samples[i];
      if (Number.isFinite(s)) {
        const sq = s * s;
        if (Number.isFinite(sq)) {
          this.sqSum += sq;
          const a = Math.abs(s);
          if (a > this.peak) this.peak = a;
          this.validCount++;
        }
      }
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
        this.validCount = 0;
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

  for (const rawBlocks of channelBlocks) {
    const blocks = rawBlocks.filter(
      (b) => Number.isFinite(b.rmsSq) && Number.isFinite(b.peak) && b.rmsSq > 0 && b.peak > 0,
    );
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

    if (
      Number.isFinite(topRmsAes17) &&
      Number.isFinite(refPeak) &&
      topRmsAes17 > 1e-6 &&
      refPeak > 1e-6
    ) {
      const drCh = Math.max(0, 20 * Math.log10(refPeak / topRmsAes17));
      if (Number.isFinite(drCh)) {
        channelDrs.push(drCh);
      }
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
// 4. PCM Bit-Plane Occupancy Analyzer (Q23 Integer Planes, 100% Sample Scan)
// ============================================================================

const Q23_SCALE = 8388608; // 2^23

export function createBitDepthStats(): BitDepthStats {
  return {
    nonZeroSamples: 0,
    exact8Samples: 0,
    exact12Samples: 0,
    exact16Samples: 0,
    exact20Samples: 0,
    activeLsbMask: 0,
  };
}

/**
 * Inspects 100% of decoded float32 PCM samples (no stride) by mapping each sample to signed
 * Q23 integer bit-planes (`Math.round(x * 8388608)`). IEEE 754 float32 has 24 bits of
 * significand precision, representing every signed 24-bit integer sample bit-for-bit losslessly.
 *
 * Bit-plane zero-padding masks in Q23:
 * -  8-bit: lowest 16 bits strictly zero (`(q23 & 0xffff) === 0`)
 * - 12-bit: lowest 12 bits strictly zero (`(q23 & 0x0fff) === 0`)
 * - 16-bit: lowest  8 bits strictly zero (`(q23 & 0x00ff) === 0`)
 * - 20-bit: lowest  4 bits strictly zero (`(q23 & 0x000f) === 0`)
 * - 24-bit: any of the lowest 4 bits active (or sub-Q23 float fractional activity)
 */
export function accumulateBitDepthStats(samples: Float32Array, stats: BitDepthStats): void {
  const len = samples.length;
  for (let i = 0; i < len; i++) {
    const s = samples[i];
    if (s === 0 || !Number.isFinite(s)) continue;
    const scaled = s * Q23_SCALE;
    const q23 = Math.round(scaled);
    if (q23 === 0) continue; // Below 24-bit LSB digital silence
    stats.nonZeroSamples++;

    // Sub-Q23 fractional precision (e.g., floating-point processing / dithered float) occupies all lower planes
    if (Math.abs(scaled - q23) > 1e-3) {
      stats.activeLsbMask |= 0xffff;
      continue;
    }

    const low16 = q23 & 0xffff;
    stats.activeLsbMask |= low16;

    if (low16 === 0) {
      stats.exact8Samples++;
      stats.exact12Samples++;
      stats.exact16Samples++;
      stats.exact20Samples++;
    } else if ((low16 & 0x0fff) === 0) {
      stats.exact12Samples++;
      stats.exact16Samples++;
      stats.exact20Samples++;
    } else if ((low16 & 0x00ff) === 0) {
      stats.exact16Samples++;
      stats.exact20Samples++;
    } else if ((low16 & 0x000f) === 0) {
      stats.exact20Samples++;
    }
  }
}

/**
 * Evaluates Q23 PCM bit-plane occupancy in strictly ascending order (`8 → 12 → 16 → 20 → 24-bit`)
 * so an 8-bit or 12-bit zero-padded stream is never misclassified as 16-bit.
 *
 * Physical interpretation:
 * - Zero-padded: lower bits below `effectiveBits` are identically zero across 100% of inspected samples.
 * - Active LSBs: lower bits contain non-zero data (which includes dither, noise shaping, or digital
 *   gain/processing and does NOT prove analog effective number of bits / ENOB).
 */
export function classifyEffectiveBitDepth(
  stats: BitDepthStats,
  containerBitDepth?: number,
): EffectiveBitDepthResult {
  const n = stats.nonZeroSamples;
  if (!containerBitDepth || containerBitDepth < 8 || containerBitDepth > 24 || n < 64) {
    return { effectiveBits: null, isZeroPadded: false, samplesAnalyzed: n, note: null };
  }

  let detectedBits: EffectiveBitDepth;
  if (stats.exact8Samples === n) {
    detectedBits = 8;
  } else if (stats.exact12Samples === n) {
    detectedBits = 12;
  } else if (stats.exact16Samples === n) {
    detectedBits = 16;
  } else if (stats.exact20Samples === n) {
    detectedBits = 20;
  } else {
    detectedBits = 24;
  }

  const isZeroPadded = detectedBits < containerBitDepth;
  const note = isZeroPadded
    ? `Lower bits below ${detectedBits}-bit are strictly zero across all ${n.toLocaleString()} non-zero Q23 PCM samples.`
    : `Active LSBs observed down to ${detectedBits}-bit across ${n.toLocaleString()} non-zero Q23 PCM samples (includes dither/processing; not analog ENOB).`;

  return {
    effectiveBits: detectedBits,
    isZeroPadded,
    samplesAnalyzed: n,
    note,
  };
}

// ============================================================================
// 5. Fractional-Bin Integrated Band Power & Descriptive Octave Energy Distribution
// ============================================================================

/** Normalized bar height corresponding to 0 dB (Midband / Pink-Slope reference). */
export const OCTAVE_REF_NORM = 0.5;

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
 * Computes purely descriptive 5-band Octave Energy Distribution relative to Midband
 * (`250 Hz–2 kHz`), normalized per octave so an ideal 1/f pink spectrum reads `0.0 dB`
 * (`0 dB/oct = Pink Slope`, `norm = 0.50`) across every band without arbitrary curve offsets.
 */
export function computeTonalBalance(
  meanMagSq: ArrayLike<number>,
  binHz: number,
  nyquist: number,
): TonalBandMetric[] {
  const airTop = Math.min(20000, nyquist * 0.98);
  const defs = [
    { label: 'Sub', range: '20–60 Hz', lo: 20, hi: 60 },
    { label: 'Bass', range: '60–250 Hz', lo: 60, hi: 250 },
    { label: 'Mid', range: '250–2 kHz', lo: 250, hi: 2000 },
    { label: 'Presence', range: '2–8 kHz', lo: 2000, hi: 8000 },
    { label: 'Air', range: '8–20 kHz', lo: 8000, hi: Math.max(8500, airTop) },
  ];

  const raw = defs.map((d) => {
    const pwr = integrateBandPower(meanMagSq, binHz, d.lo, d.hi);
    // Account for bin 1's lower edge (0.5 * binHz) at very high sample rates (e.g. 192 kHz)
    const effLo = Math.min(d.hi * 0.9, Math.max(d.lo, 0.5 * binHz));
    const octaves = Math.max(0.25, Math.log2(d.hi / effLo));
    const perOctPwr = pwr / octaves;
    const db = pwr > 1e-12 ? 10 * Math.log10(pwr) : -120;
    const perOctDb = perOctPwr > 1e-12 ? 10 * Math.log10(perOctPwr) : -120;
    return { label: d.label, range: d.range, db, perOctDb };
  });

  // Reference purely against Midband (250–2 kHz); fall back to active-band mean if Midband is silent
  const midPerOctDb = raw[2].perOctDb;
  let refDb: number;
  if (midPerOctDb > -115) {
    refDb = midPerOctDb;
  } else {
    const active = raw.filter((r) => r.perOctDb > -108);
    refDb =
      active.length > 0 ? active.reduce((acc, r) => acc + r.perOctDb, 0) / active.length : -60;
  }

  return raw.map((r) => {
    const tiltDb = r.perOctDb > -115 ? r.perOctDb - refDb : -24;
    const norm = Math.max(0.08, Math.min(1, OCTAVE_REF_NORM + tiltDb / 30));
    return {
      label: r.label,
      range: r.range,
      db: r.db,
      tiltDb,
      norm,
    };
  });
}

// ============================================================================
// 6. ITU-R BS.1770-4 / EBU R128 K-Weighting, Integrated LUFS & Loudness Range
// ============================================================================

/** Direct Form II Transposed biquad filter shared by live and offline EBU R128 meters. */
export class BiquadFilter {
  private z1 = 0;
  private z2 = 0;
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;

  setCoeffs(c: BiquadCoeffs): void {
    this.b0 = c.b0;
    this.b1 = c.b1;
    this.b2 = c.b2;
    this.a1 = c.a1;
    this.a2 = c.a2;
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  process(x: number): number {
    const s = Number.isFinite(x) ? x : 0;
    const y = this.b0 * s + this.z1;
    const nextZ1 = this.b1 * s - this.a1 * y + this.z2;
    const nextZ2 = this.b2 * s - this.a2 * y;
    if (!Number.isFinite(y) || !Number.isFinite(nextZ1) || !Number.isFinite(nextZ2)) {
      this.z1 = 0;
      this.z2 = 0;
      return 0;
    }
    this.z1 = nextZ1;
    this.z2 = nextZ2;
    return y;
  }
}

const BS1770_STAGE2_F0 = 38.13547087602444;
const BS1770_STAGE2_Q = 0.5003270373238773;
const BS1770_STAGE2_K_48K = Math.tan((Math.PI * BS1770_STAGE2_F0) / 48000);
const BS1770_STAGE2_A0_48K =
  1 + BS1770_STAGE2_K_48K / BS1770_STAGE2_Q + BS1770_STAGE2_K_48K * BS1770_STAGE2_K_48K;

/**
 * Exact analytical ITU-R BS.1770-4 K-weighting stage 1 (acoustic high-shelf)
 * and stage 2 (RLB high-pass) coefficients for any sample rate (8 kHz .. 768 kHz).
 *
 * At 48 kHz, matches ITU-R BS.1770-4 Table 1 and Table 2 to machine precision (<1e-15),
 * including Table 2's unnormalized numerator `(b0=1, b1=-2, b2=1)` whose +0.0433 dB
 * offset is absorbed into BS.1770-4's `-0.691` calibration constant. At other sample
 * rates, preserves that exact +0.0433 dB reference gain (`A0_48k / a02(fs)`) so
 * 44.1–384 kHz remain calibrated within ±0.006 LUFS without low-rate passband blowup.
 */
export function computeKWeightingCoeffs(fs: number): {
  shelf: BiquadCoeffs;
  highpass: BiquadCoeffs;
} {
  const safeFs = Number.isFinite(fs) && fs > 0 ? Math.max(8000, fs) : 48000;

  // Stage 1: +4 dB high-shelf above ~1682 Hz
  const f0Shelf = 1681.974450955533;
  const gDb = 3.999843853973347;
  const qShelf = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f0Shelf) / safeFs);
  const vh = Math.pow(10, gDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a01 = 1 + k1 / qShelf + k1 * k1;
  const shelf: BiquadCoeffs = {
    b0: (vh + (vb * k1) / qShelf + k1 * k1) / a01,
    b1: (2 * (k1 * k1 - vh)) / a01,
    b2: (vh - (vb * k1) / qShelf + k1 * k1) / a01,
    a1: (2 * (k1 * k1 - 1)) / a01,
    a2: (1 - k1 / qShelf + k1 * k1) / a01,
  };

  // Stage 2: RLB high-pass (~38.14 Hz)
  const k2 = Math.tan((Math.PI * BS1770_STAGE2_F0) / safeFs);
  const a02 = 1 + k2 / BS1770_STAGE2_Q + k2 * k2;
  const hpGain = safeFs === 48000 ? 1.0 : BS1770_STAGE2_A0_48K / a02;
  const highpass: BiquadCoeffs = {
    b0: hpGain,
    b1: -2 * hpGain,
    b2: hpGain,
    a1: (2 * (k2 * k2 - 1)) / a02,
    a2: (1 - k2 / BS1770_STAGE2_Q + k2 * k2) / a02,
  };

  return { shelf, highpass };
}

/**
 * Returns an explicit channel-layout assumption notice for 4-channel and 5-channel streams.
 * Because `foo-webview-sdk` / `decodePcm` does not expose `WAVEFORMATEXTENSIBLE.dwChannelMask`,
 * 4-ch streams are weighted as Quad (`L, R, Ls, Rs`) and 5-ch streams as 5.0 (`L, R, C, Ls, Rs`).
 */
export function getBs1770LayoutAssumption(totalChannels: number): string | null {
  if (totalChannels === 4) {
    return 'Assumed 4.0 Quad (L/R/Ls/Rs); dwChannelMask unavailable';
  }
  if (totalChannels === 5) {
    return 'Assumed 5.0 (L/R/C/Ls/Rs); dwChannelMask unavailable';
  }
  return null;
}

/**
 * ITU-R BS.1770-4 channel weighting factors (WAV/FLAC order: L, R, C, LFE, Ls, Rs, ...).
 *
 * Channel-mask caveat (4-ch & 5-ch):
 * `foo-webview-sdk` does not expose `dwChannelMask`, so:
 * - `totalChannels === 4` assumes Quad (`L=1.0, R=1.0, Ls=1.41, Rs=1.41`), not `3.1` (`L/R/C/LFE`).
 * - `totalChannels === 5` assumes 5.0 (`L=1.0, R=1.0, C=1.0, Ls=1.41, Rs=1.41`), not `4.1` (`L/R/LFE/Ls/Rs`).
 * Callers should propagate `getBs1770LayoutAssumption(totalChannels)` into measurement results.
 */
export function bs1770ChannelWeight(channelIndex: number, totalChannels: number): number {
  if (totalChannels <= 3) return 1.0;
  if (totalChannels === 4) return channelIndex < 2 ? 1.0 : 1.41;
  if (totalChannels === 5) return channelIndex < 3 ? 1.0 : 1.41;
  // 5.1 / 7.1+: L(0), R(1), C(2) = 1.0; LFE(3) = 0.0 (excluded); surrounds(4+) = 1.41
  if (channelIndex < 3) return 1.0;
  if (channelIndex === 3) return 0.0;
  return 1.41;
}

const EBU_HOP_SEC = 0.1; // 100 ms hop (75% overlap for 400 ms momentary blocks)
const EBU_MOMENTARY_HOPS = 4; // 400 ms
const EBU_SHORT_TERM_HOPS = 30; // 3.0 s
// Linear weighted-mean-square threshold corresponding to -70.0 LUFS: 10^((-70 + 0.691) / 10)
const EBU_ABS_GATE_Z = Math.pow(10, (-70 + 0.691) / 10);

function sortedPercentile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const pos = p * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, Math.ceil(pos));
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Streaming ITU-R BS.1770-4 / EBU R128 Integrated Loudness (LUFS) & EBU Tech 3342
 * Loudness Range (LRA) accumulator. Supports seamless multi-chunk streaming in Full Track
 * mode and clean segment resets (`breakContiguity()`) between sampled Quick passages.
 */
export class EbuR128LoudnessStream {
  private readonly hopSamples: number;
  private readonly shelves: BiquadFilter[];
  private readonly highpasses: BiquadFilter[];
  private readonly weights: Float64Array;
  private readonly hopRing = new Float64Array(EBU_SHORT_TERM_HOPS);
  private readonly momentaryBlocks: number[] = [];
  private readonly shortTermBlocks: number[] = [];

  private hopCursor = 0;
  private segmentHops = 0;
  private curHopEnergy = 0;
  private curHopSamples = 0;

  constructor(sampleRate: number, channelCount: number) {
    const safeSr =
      Number.isFinite(sampleRate) && sampleRate > 0
        ? Math.max(8000, Math.round(sampleRate))
        : 48000;
    const safeCh =
      Number.isFinite(channelCount) && channelCount > 0 ? Math.max(1, Math.round(channelCount)) : 1;
    this.hopSamples = Math.max(1, Math.round(safeSr * EBU_HOP_SEC));
    const { shelf, highpass } = computeKWeightingCoeffs(safeSr);

    this.shelves = [];
    this.highpasses = [];
    this.weights = new Float64Array(safeCh);

    for (let c = 0; c < safeCh; c++) {
      const s = new BiquadFilter();
      s.setCoeffs(shelf);
      const h = new BiquadFilter();
      h.setCoeffs(highpass);
      this.shelves.push(s);
      this.highpasses.push(h);
      this.weights[c] = bs1770ChannelWeight(c, safeCh);
    }
  }

  /** Resets filter delay lines and hop ring between non-contiguous sampled passages. */
  breakContiguity(): void {
    for (let c = 0; c < this.shelves.length; c++) {
      this.shelves[c].reset();
      this.highpasses[c].reset();
    }
    this.hopRing.fill(0);
    this.hopCursor = 0;
    this.segmentHops = 0;
    this.curHopEnergy = 0;
    this.curHopSamples = 0;
  }

  private commitHop(): void {
    const hopZ =
      Number.isFinite(this.curHopEnergy) && this.curHopSamples > 0
        ? this.curHopEnergy / this.curHopSamples
        : 0;
    this.hopRing[this.hopCursor] = Number.isFinite(hopZ) ? hopZ : 0;
    this.hopCursor = (this.hopCursor + 1) % EBU_SHORT_TERM_HOPS;
    this.segmentHops++;
    this.curHopEnergy = 0;
    this.curHopSamples = 0;

    if (this.segmentHops >= EBU_MOMENTARY_HOPS) {
      let sum400 = 0;
      for (let k = 0; k < EBU_MOMENTARY_HOPS; k++) {
        const idx = (this.hopCursor - 1 - k + EBU_SHORT_TERM_HOPS) % EBU_SHORT_TERM_HOPS;
        sum400 += this.hopRing[idx];
      }
      const z400 = sum400 / EBU_MOMENTARY_HOPS;
      if (Number.isFinite(z400) && z400 > EBU_ABS_GATE_Z) {
        this.momentaryBlocks.push(z400);
      }
    }

    if (this.segmentHops >= EBU_SHORT_TERM_HOPS) {
      let sum3000 = 0;
      for (let k = 0; k < EBU_SHORT_TERM_HOPS; k++) {
        sum3000 += this.hopRing[k];
      }
      const z3000 = sum3000 / EBU_SHORT_TERM_HOPS;
      if (Number.isFinite(z3000) && z3000 > EBU_ABS_GATE_Z) {
        this.shortTermBlocks.push(z3000);
      }
    }
  }

  push(channels: readonly Float32Array[]): void {
    const activeCh = Math.min(channels.length, this.weights.length);
    if (activeCh === 0) return;
    const frames = channels[0].length;
    if (frames === 0) return;

    for (let i = 0; i < frames; i++) {
      let sampleEnergy = 0;
      for (let c = 0; c < activeCh; c++) {
        const w = this.weights[c];
        if (w <= 0) continue;
        const y = this.highpasses[c].process(this.shelves[c].process(channels[c][i]));
        const e = w * y * y;
        if (Number.isFinite(e)) {
          sampleEnergy += e;
        }
      }
      if (Number.isFinite(sampleEnergy)) {
        this.curHopEnergy += sampleEnergy;
      }
      this.curHopSamples++;
      if (this.curHopSamples >= this.hopSamples) {
        this.commitHop();
      }
    }
  }

  finish(): EbuR128LoudnessResult {
    const mCount = this.momentaryBlocks.length;
    let integratedLufs: number | null = null;

    if (mCount > 0) {
      let absSum = 0;
      for (let i = 0; i < mCount; i++) absSum += this.momentaryBlocks[i];
      const absMean = absSum / mCount;
      // BS.1770-4 relative gate: -10 LU below absolute-gated mean (10^(-10/10) = 0.1)
      const relThresh = absMean * 0.1;

      let gatedSum = 0;
      let gatedCount = 0;
      for (let i = 0; i < mCount; i++) {
        const z = this.momentaryBlocks[i];
        if (z > relThresh) {
          gatedSum += z;
          gatedCount++;
        }
      }
      const finalMean = gatedCount > 0 ? gatedSum / gatedCount : absMean;
      if (finalMean > 1e-12) {
        integratedLufs = -0.691 + 10 * Math.log10(finalMean);
      }
    }

    const sCount = this.shortTermBlocks.length;
    let loudnessRangeLu: number | null = null;

    if (sCount >= 2) {
      let stSum = 0;
      for (let i = 0; i < sCount; i++) stSum += this.shortTermBlocks[i];
      const stMean = stSum / sCount;
      // EBU Tech 3342 relative gate: -20 LU below absolute-gated mean (10^(-20/10) = 0.01)
      const stRelThresh = stMean * 0.01;

      const gatedSt: number[] = [];
      for (let i = 0; i < sCount; i++) {
        const z = this.shortTermBlocks[i];
        if (z > stRelThresh) gatedSt.push(z);
      }

      if (gatedSt.length >= 2) {
        gatedSt.sort((a, b) => a - b);
        const p10 = sortedPercentile(gatedSt, 0.1);
        const p95 = sortedPercentile(gatedSt, 0.95);
        loudnessRangeLu = p10 > 1e-12 && p95 >= p10 ? 10 * Math.log10(p95 / p10) : 0;
      } else {
        loudnessRangeLu = 0;
      }
    }

    return {
      integratedLufs,
      loudnessRangeLu,
      momentaryBlocksUsed: mCount,
      shortTermBlocksUsed: sCount,
      channelLayoutAssumption: getBs1770LayoutAssumption(this.weights.length),
    };
  }
}
