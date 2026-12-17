/**
 * Zero-allocation live PCM FFT analyzer reusing `audioDsp.ts` 4-term periodic
 * Blackman-Harris `Float64Array` plans.
 *
 * Operates directly on the same `Float32Array[]` planes fed to `StudioAudioMeters`
 * so the live spectrum curve, bandwidth ceiling, and loudness/True Peak meters are
 * guaranteed to measure the exact same Post-DSP (Pre-RG / Pre-Vol) audio signal.
 */

import {
  chooseAuditFftSize,
  fftInPlace,
  getAuditFftPlan,
  type AuditFftPlan,
} from '@/utils/audioDsp';
import { SPECTRUM_MIN_DB, SPECTRUM_MIN_FREQ, SPECTRUM_NUM_COLS } from '@/utils/analyzerMath';

const MAX_LIVE_FFT_SIZE = 16384;
const BANDWIDTH_DB_THRESHOLD = -66;

export class LiveSpectrumFft {
  private readonly numCols: number;
  private readonly ringL = new Float32Array(MAX_LIVE_FFT_SIZE);
  private readonly ringR = new Float32Array(MAX_LIVE_FFT_SIZE);
  private readonly fftRe = new Float64Array(MAX_LIVE_FFT_SIZE);
  private readonly fftIm = new Float64Array(MAX_LIVE_FFT_SIZE);
  private readonly peakPwr = new Float64Array(MAX_LIVE_FFT_SIZE >> 1);
  private readonly colF0: Float64Array;
  private readonly colF1: Float64Array;
  private readonly colFMid: Float64Array;

  private sampleRate = 0;
  private nyquist = 0;
  private plan: AuditFftPlan = getAuditFftPlan(4096);
  private ringWritePos = 0;
  private ringFilled = 0;
  private logMin = Math.log10(SPECTRUM_MIN_FREQ);
  private logSpan = 0;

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
      const f1 = Math.pow(10, this.logMin + ((col + 1) / this.numCols) * this.logSpan);
      this.colF0[col] = f0;
      this.colF1[col] = f1;
      this.colFMid[col] = Math.sqrt(f0 * f1);
    }
  }

  /** Clears the sliding PCM window on dropped frames or format changes so no FFT spans a gap. */
  handleDiscontinuity(): void {
    this.ringWritePos = 0;
    this.ringFilled = 0;
  }

  reset(): void {
    this.ringWritePos = 0;
    this.ringFilled = 0;
    this.ringL.fill(0);
    this.ringR.fill(0);
  }

  /**
   * Appends planar float32 PCM frames into the pre-allocated stereo ring buffer (0 allocations).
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
    const size = this.plan.size;
    const ch0 = planes[0];
    const ch1 = chCount > 1 ? planes[1] : ch0;

    if (rawLen >= size) {
      const start = rawLen - size;
      if (chCount <= 2) {
        for (let i = 0; i < size; i++) {
          this.ringL[i] = ch0[start + i];
          this.ringR[i] = ch1[start + i];
        }
      } else {
        const scale = 2 / chCount;
        for (let i = 0; i < size; i++) {
          let l = 0;
          let r = 0;
          const idx = start + i;
          for (let c = 0; c < chCount; c++) {
            const s = planes[c][idx];
            if (c === 0) l += s;
            else if (c === 1) r += s;
            else if (chCount === 4) {
              if (c === 2) l += s;
              else r += s;
            } else if (c === 2 || c === 3) {
              l += s * 0.70710678;
              r += s * 0.70710678;
            } else if (c % 2 === 0) {
              l += s;
            } else {
              r += s;
            }
          }
          this.ringL[i] = l * scale;
          this.ringR[i] = r * scale;
        }
      }
      this.ringWritePos = 0;
      this.ringFilled = size;
      return true;
    }

    let pos = this.ringWritePos;
    if (chCount <= 2) {
      for (let i = 0; i < rawLen; i++) {
        this.ringL[pos] = ch0[i];
        this.ringR[pos] = ch1[i];
        pos++;
        if (pos === size) pos = 0;
      }
    } else {
      const scale = 2 / chCount;
      for (let i = 0; i < rawLen; i++) {
        let l = 0;
        let r = 0;
        for (let c = 0; c < chCount; c++) {
          const s = planes[c][i];
          if (c === 0) l += s;
          else if (c === 1) r += s;
          else if (chCount === 4) {
            if (c === 2) l += s;
            else r += s;
          } else if (c === 2 || c === 3) {
            l += s * 0.70710678;
            r += s * 0.70710678;
          } else if (c % 2 === 0) {
            l += s;
          } else {
            r += s;
          }
        }
        this.ringL[pos] = l * scale;
        this.ringR[pos] = r * scale;
        pos++;
        if (pos === size) pos = 0;
      }
    }

    this.ringWritePos = pos;
    this.ringFilled = Math.min(size, this.ringFilled + rawLen);
    return this.ringFilled >= size;
  }

  /**
   * Runs one radix-2 Blackman-Harris `Float64Array` FFT over the current ring buffer and
   * updates `rawCols` (exact unsmoothed dBFS), `smoothCols` (temporal ballistics), and
   * `peakCols` (peak-hold). Zero per-frame heap allocations.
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
      this.ringFilled < this.plan.size
    ) {
      return null;
    }

    const { size, halfSize, window, magScaleSq } = this.plan;
    const start = this.ringWritePos;
    const firstLen = size - start;

    for (let i = 0; i < firstLen; i++) {
      const w = window[i];
      this.fftRe[i] = this.ringL[start + i] * w;
      this.fftIm[i] = this.ringR[start + i] * w;
    }
    for (let i = 0; i < start; i++) {
      const dst = firstLen + i;
      const w = window[dst];
      this.fftRe[dst] = this.ringL[i] * w;
      this.fftIm[dst] = this.ringR[i] * w;
    }

    fftInPlace(this.fftRe, this.fftIm, this.plan);

    // DC bin
    const pL0 = this.fftRe[0] * this.fftRe[0] * magScaleSq;
    const pR0 = this.fftIm[0] * this.fftIm[0] * magScaleSq;
    this.peakPwr[0] = pL0 > pR0 ? pL0 : pR0;

    // Bins 1..N/2-1 via exact Hermitian dual-real separation
    for (let b = 1; b < halfSize; b++) {
      const m = size - b;
      const zrb = this.fftRe[b];
      const zib = this.fftIm[b];
      const zrm = this.fftRe[m];
      const zim = this.fftIm[m];

      const reL = 0.5 * (zrb + zrm);
      const imL = 0.5 * (zib - zim);
      const reR = 0.5 * (zib + zim);
      const imR = 0.5 * (zrm - zrb);

      const pL = (reL * reL + imL * imL) * magScaleSq;
      const pR = (reR * reR + imR * imR) * magScaleSq;
      this.peakPwr[b] = pL > pR ? pL : pR;
    }

    const binHz = this.sampleRate / size;
    const maxBin = halfSize - 1;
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
