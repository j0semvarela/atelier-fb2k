/**
 * Zero-allocation live PCM FFT analyzer reusing `audioDsp.ts` 4-term periodic
 * Blackman-Harris `Float64Array` plans.
 *
 * Operates directly on the same `Float32Array[]` planes fed to `StudioAudioMeters`
 * so the live spectrum curve, bandwidth ceiling, and loudness/True Peak meters are
 * guaranteed to measure the exact same Post-DSP (Pre-RG / Pre-Vol) audio signal.
 */

import {
  bs1770ChannelWeight,
  chooseAuditFftSize,
  fftInPlace,
  getAuditFftPlan,
  getBs1770LayoutAssumption,
  type AuditFftPlan,
} from '@/utils/audioDsp';
import { SPECTRUM_MIN_DB, SPECTRUM_MIN_FREQ, SPECTRUM_NUM_COLS } from '@/utils/analyzerMath';

const MAX_LIVE_FFT_SIZE = 16384;
const BANDWIDTH_DB_THRESHOLD = -66;

export class LiveSpectrumFft {
  private readonly numCols: number;
  private readonly channelRings: Float32Array[] = [
    new Float32Array(MAX_LIVE_FFT_SIZE),
    new Float32Array(MAX_LIVE_FFT_SIZE),
  ];
  private readonly activeChannelIndices: number[] = [];
  private readonly fftRe = new Float64Array(MAX_LIVE_FFT_SIZE);
  private readonly fftIm = new Float64Array(MAX_LIVE_FFT_SIZE);
  private readonly peakPwr = new Float64Array((MAX_LIVE_FFT_SIZE >> 1) + 1);
  private readonly colF0: Float64Array;
  private readonly colF1: Float64Array;
  private readonly colFMid: Float64Array;

  private sampleRate = 0;
  private nyquist = 0;
  private channelCount = 0;
  private plan: AuditFftPlan = getAuditFftPlan(4096);
  private ringWritePos = 0;
  private ringFilled = 0;
  private logMin = Math.log10(SPECTRUM_MIN_FREQ);
  private logSpan = 0;
  private lastDcDb = SPECTRUM_MIN_DB;
  private lastNyquistDb = SPECTRUM_MIN_DB;

  constructor(numCols = SPECTRUM_NUM_COLS) {
    this.numCols = numCols;
    this.colF0 = new Float64Array(numCols);
    this.colF1 = new Float64Array(numCols);
    this.colFMid = new Float64Array(numCols);
  }

  get currentSampleRate(): number {
    return this.sampleRate;
  }

  get currentNyquist(): number {
    return this.nyquist;
  }

  get currentFftSize(): number {
    return this.plan.size;
  }

  get channelLayoutAssumption(): string | null {
    return getBs1770LayoutAssumption(this.channelCount);
  }

  get dcDb(): number {
    return this.lastDcDb;
  }

  get nyquistDb(): number {
    return this.lastNyquistDb;
  }

  private ensureChannelLayout(chCount: number): void {
    if (chCount === this.channelCount) return;
    const hadPrevious = this.channelCount > 0;
    this.channelCount = chCount;
    this.activeChannelIndices.length = 0;
    for (let c = 0; c < chCount; c++) {
      if (bs1770ChannelWeight(c, chCount) > 0) {
        this.activeChannelIndices.push(c);
      }
    }
    const activeCount = this.activeChannelIndices.length;
    while (this.channelRings.length < activeCount) {
      this.channelRings.push(new Float32Array(MAX_LIVE_FFT_SIZE));
    }
    if (hadPrevious) {
      this.handleDiscontinuity();
    }
  }

  configure(sampleRate: number): void {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return;
    const rounded = Math.round(sampleRate);
    if (Math.abs(rounded - this.sampleRate) <= 1 && this.nyquist > 0) return;

    this.sampleRate = rounded;
    this.nyquist = rounded / 2;
    this.plan = getAuditFftPlan(chooseAuditFftSize(rounded));
    this.handleDiscontinuity();

    if (this.nyquist <= SPECTRUM_MIN_FREQ) {
      this.logSpan = 0;
      return;
    }

    this.logMin = Math.log10(SPECTRUM_MIN_FREQ);
    this.logSpan = Math.log10(this.nyquist) - this.logMin;

    for (let col = 0; col < this.numCols; col++) {
      const f0 = Math.pow(10, this.logMin + (col / this.numCols) * this.logSpan);
      const f1 =
        col === this.numCols - 1
          ? this.nyquist
          : Math.pow(10, this.logMin + ((col + 1) / this.numCols) * this.logSpan);
      this.colF0[col] = f0;
      this.colF1[col] = f1;
      this.colFMid[col] = Math.sqrt(f0 * f1);
    }
  }

  /** Clears the sliding PCM window on dropped frames or format changes so no FFT spans a gap. */
  handleDiscontinuity(): void {
    this.ringWritePos = 0;
    this.ringFilled = 0;
    this.lastDcDb = SPECTRUM_MIN_DB;
    this.lastNyquistDb = SPECTRUM_MIN_DB;
  }

  reset(): void {
    this.ringWritePos = 0;
    this.ringFilled = 0;
    this.lastDcDb = SPECTRUM_MIN_DB;
    this.lastNyquistDb = SPECTRUM_MIN_DB;
    for (let c = 0; c < this.channelRings.length; c++) {
      this.channelRings[c].fill(0);
    }
  }

  /**
   * Appends planar float32 PCM frames into pre-allocated per-channel ring buffers
   * (excluding LFE on >= 6ch layouts per BS.1770-4, zero per-frame allocations).
   * Returns `true` when at least one full FFT window is ready to transform.
   */
  pushPlanes(planes: readonly Float32Array[], sampleRate: number): boolean {
    const chCount = planes.length;
    if (chCount === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return false;

    let rawLen = planes[0].length;
    for (let c = 1; c < chCount; c++) {
      if (planes[c].length < rawLen) rawLen = planes[c].length;
    }
    if (rawLen === 0) return false;

    this.configure(sampleRate);
    this.ensureChannelLayout(chCount);

    const activeCount = this.activeChannelIndices.length;
    if (activeCount === 0) return false;

    const size = this.plan.size;

    if (rawLen >= size) {
      const start = rawLen - size;
      for (let k = 0; k < activeCount; k++) {
        const src = planes[this.activeChannelIndices[k]];
        const dst = this.channelRings[k];
        for (let i = 0; i < size; i++) {
          const s = src[start + i];
          dst[i] = Number.isFinite(s) ? s : 0;
        }
      }
      this.ringWritePos = 0;
      this.ringFilled = size;
      return true;
    }

    const startPos = this.ringWritePos;
    let endPos = startPos;
    for (let k = 0; k < activeCount; k++) {
      const src = planes[this.activeChannelIndices[k]];
      const dst = this.channelRings[k];
      let pos = startPos;
      for (let i = 0; i < rawLen; i++) {
        const s = src[i];
        dst[pos] = Number.isFinite(s) ? s : 0;
        pos++;
        if (pos === size) pos = 0;
      }
      if (k === 0) endPos = pos;
    }

    this.ringWritePos = endPos;
    this.ringFilled = Math.min(size, this.ringFilled + rawLen);
    return this.ringFilled >= size;
  }

  /**
   * Runs dual-real radix-2 Blackman-Harris `Float64Array` FFT(s) over active non-LFE channels
   * (max-power spectral envelope across channels, exact 0..Nyquist scaling) and updates
   * `rawCols`, `smoothCols`, and `peakCols`. Zero per-frame heap allocations.
   *
   * Returns detected bandwidth ceiling in Hz (`0` if below threshold or not ready).
   */
  computeInto(
    smoothCols: Float32Array,
    peakCols: Float32Array,
    rawCols: Float32Array,
  ): number | null {
    if (
      this.sampleRate <= 0 ||
      this.nyquist <= SPECTRUM_MIN_FREQ ||
      this.logSpan <= 0 ||
      this.ringFilled < this.plan.size ||
      this.activeChannelIndices.length === 0
    ) {
      return null;
    }

    const { size, halfSize, window, magScaleSq } = this.plan;
    const dcNyqScaleSq = 0.25 * magScaleSq;
    const start = this.ringWritePos;
    const firstLen = size - start;
    const activeCount = this.activeChannelIndices.length;

    this.peakPwr.fill(0, 0, halfSize + 1);

    for (let p = 0; p < activeCount; p += 2) {
      const ringA = this.channelRings[p];
      const ringB = p + 1 < activeCount ? this.channelRings[p + 1] : null;

      if (ringB) {
        for (let i = 0; i < firstLen; i++) {
          const w = window[i];
          this.fftRe[i] = ringA[start + i] * w;
          this.fftIm[i] = ringB[start + i] * w;
        }
        for (let i = 0; i < start; i++) {
          const dst = firstLen + i;
          const w = window[dst];
          this.fftRe[dst] = ringA[i] * w;
          this.fftIm[dst] = ringB[i] * w;
        }
      } else {
        for (let i = 0; i < firstLen; i++) {
          this.fftRe[i] = ringA[start + i] * window[i];
          this.fftIm[i] = 0;
        }
        for (let i = 0; i < start; i++) {
          const dst = firstLen + i;
          this.fftRe[dst] = ringA[i] * window[dst];
          this.fftIm[dst] = 0;
        }
      }

      fftInPlace(this.fftRe, this.fftIm, this.plan);

      // DC bin (b = 0): purely real, non-doubled (1 / windowSum)^2
      const pA0 = this.fftRe[0] * this.fftRe[0] * dcNyqScaleSq;
      const pB0 = ringB ? this.fftIm[0] * this.fftIm[0] * dcNyqScaleSq : 0;
      const p0 = pA0 > pB0 ? pA0 : pB0;
      if (p0 > this.peakPwr[0]) this.peakPwr[0] = p0;

      // Bins 1..N/2-1 via exact Hermitian dual-real separation
      if (ringB) {
        for (let b = 1; b < halfSize; b++) {
          const m = size - b;
          const zrb = this.fftRe[b];
          const zib = this.fftIm[b];
          const zrm = this.fftRe[m];
          const zim = this.fftIm[m];

          const reA = 0.5 * (zrb + zrm);
          const imA = 0.5 * (zib - zim);
          const reB = 0.5 * (zib + zim);
          const imB = 0.5 * (zrm - zrb);

          const pA = (reA * reA + imA * imA) * magScaleSq;
          const pB = (reB * reB + imB * imB) * magScaleSq;
          const pMax = pA > pB ? pA : pB;
          if (pMax > this.peakPwr[b]) this.peakPwr[b] = pMax;
        }
      } else {
        for (let b = 1; b < halfSize; b++) {
          const reA = this.fftRe[b];
          const imA = this.fftIm[b];
          const pA = (reA * reA + imA * imA) * magScaleSq;
          if (pA > this.peakPwr[b]) this.peakPwr[b] = pA;
        }
      }

      // Nyquist bin (b = N/2): purely real X_A[N/2] = Re(Z[N/2]), X_B[N/2] = Im(Z[N/2]), non-doubled
      const pAN = this.fftRe[halfSize] * this.fftRe[halfSize] * dcNyqScaleSq;
      const pBN = ringB ? this.fftIm[halfSize] * this.fftIm[halfSize] * dcNyqScaleSq : 0;
      const pN = pAN > pBN ? pAN : pBN;
      if (pN > this.peakPwr[halfSize]) this.peakPwr[halfSize] = pN;
    }

    this.lastDcDb =
      this.peakPwr[0] > 1e-12
        ? Math.max(SPECTRUM_MIN_DB, 10 * Math.log10(this.peakPwr[0]))
        : SPECTRUM_MIN_DB;
    this.lastNyquistDb =
      this.peakPwr[halfSize] > 1e-12
        ? Math.max(SPECTRUM_MIN_DB, 10 * Math.log10(this.peakPwr[halfSize]))
        : SPECTRUM_MIN_DB;

    const binHz = this.sampleRate / size;
    const maxBin = halfSize;
    const nCols = Math.min(this.numCols, smoothCols.length, peakCols.length, rawCols.length);

    for (let col = 0; col < nCols; col++) {
      const f0 = this.colF0[col];
      const f1 = this.colF1[col];
      const bStart = Math.max(1, Math.ceil(f0 / binHz));
      const bEnd = Math.min(maxBin, Math.floor(f1 / binHz));

      let pwr = 0;
      if (bEnd >= bStart + 1) {
        for (let b = bStart; b <= bEnd; b++) {
          const p = this.peakPwr[b];
          if (p > pwr) pwr = p;
        }
      } else {
        const exactBin = Math.max(1, Math.min(maxBin, this.colFMid[col] / binHz));
        const lo = Math.floor(exactBin);
        const hi = Math.min(maxBin, lo + 1);
        const frac = exactBin - lo;
        pwr = this.peakPwr[lo] * (1 - frac) + this.peakPwr[hi] * frac;
      }

      const val = pwr > 1e-12 ? Math.max(SPECTRUM_MIN_DB, 10 * Math.log10(pwr)) : SPECTRUM_MIN_DB;
      rawCols[col] = val;

      const prev = smoothCols[col];
      smoothCols[col] = val > prev ? prev * 0.25 + val * 0.75 : prev * 0.78 + val * 0.22;

      if (val > peakCols[col]) {
        peakCols[col] = val;
      }
    }

    let run = 0;
    let detectedCol = -1;
    for (let col = nCols - 1; col >= 0; col--) {
      if (peakCols[col] >= BANDWIDTH_DB_THRESHOLD) {
        run++;
        if (run >= 3) {
          detectedCol = col + 2;
          break;
        }
      } else {
        run = 0;
      }
    }

    if (detectedCol >= 0) {
      const hz = Math.pow(10, this.logMin + (detectedCol / Math.max(1, nCols - 1)) * this.logSpan);
      return Math.min(this.nyquist, hz);
    }
    return 0;
  }
}
