/**
 * Real-time studio-grade DSP meters operating on 32-bit float PCM streams:
 * - ITU-R BS.1770-4 / EBU R128 K-Weighted Loudness (Momentary 400ms & Short-Term 3s LUFS)
 * - Polyphase Kaiser-Sinc True Peak (dBTP, 4× below 176.4 kHz / 2× at >= 176.4 kHz)
 * - Coherent 3.0 s Peak-to-Short-Term-Loudness Ratio (PSR / Crest)
 * - Stereo Phase Correlation (-1.0 to +1.0)
 * - Per-channel Sample Peak, RMS, Peak-Hold, and Multichannel BS.1770-4 weighting
 *
 * Zero per-sample heap allocations so 60fps metering adds <0.3ms CPU per frame.
 */

import {
  BiquadFilter,
  bs1770ChannelWeight,
  computeKWeightingCoeffs,
  createTruePeakState,
  getBs1770LayoutAssumption,
  measureChannelTruePeakStreaming,
  type BiquadCoeffs,
  type TruePeakChannelState,
} from '@/utils/audioDsp';

export interface StudioMeterSnapshot {
  lPeakDb: number;
  rPeakDb: number;
  lRmsDb: number;
  rRmsDb: number;
  lHoldDb: number;
  rHoldDb: number;
  lTruePeakDb: number;
  rTruePeakDb: number;
  maxTruePeakDb: number;
  momentaryLufs: number;
  shortTermLufs: number;
  psrDb: number;
  oversampleFactor: 2 | 4;
  momentaryReady: boolean;
  shortTermReady: boolean;
  phaseCorrelation: number;
  clipped: boolean;
  interSampleClip: boolean;
  channelLayoutAssumption: string | null;
}

const BLOCK_SECONDS = 0.1; // 100 ms EBU R128 hop
const SHORT_TERM_BLOCKS = 30; // 3.0 s
const MOMENTARY_BLOCKS = 4; // 400 ms
const INTERNAL_SUBBLOCK_FRAMES = 16384; // Upper cap per sub-slice
const BALLISTIC_SLICE_SEC = 0.005; // ~5 ms ballistic cadence for chunk-size and sample-rate invariance
const TAU_PEAK_DECAY_SEC = 0.065;
const TAU_RMS_SEC = 0.05;
const TAU_TRUE_PEAK_DECAY_SEC = 0.086;
const TAU_PHASE_CORR_SEC = 0.096;

export function linearToDb(val: number, floorDb = -100): number {
  if (!Number.isFinite(val) || val <= 1e-6) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(val));
}

export class StudioAudioMeters {
  private sampleRate = 0;
  private blockTargetSamples = 0;
  private kShelfCoeffs: BiquadCoeffs | null = null;
  private kHpCoeffs: BiquadCoeffs | null = null;

  // Dynamic 1..N channel states (K-weighting biquads + overlap-save Kaiser-sinc True Peak)
  private shelves: BiquadFilter[] = [];
  private highpasses: BiquadFilter[] = [];
  private tpStates: TruePeakChannelState[] = [];
  private channelWeights: Float64Array = new Float64Array(0);
  private channelCount = 0;
  private readonly stereoScratch: Float32Array[] = [];

  // 100ms K-weighted energy & True Peak parallel ring buffers (30 blocks = 3.0 s)
  private blockRing = new Float64Array(SHORT_TERM_BLOCKS);
  private tpBlockRing = new Float64Array(SHORT_TERM_BLOCKS);
  private blockCursor = 0;
  private blockCount = 0;
  private curBlockSamples = 0;
  private curBlockEnergy = 0;
  private curBlockTp = 0;
  private shortTermPeakDb = -100;

  // Smoothed UI meter values
  private lPeakDb = -100;
  private rPeakDb = -100;
  private lRmsDb = -100;
  private rRmsDb = -100;
  private lHoldDb = -100;
  private rHoldDb = -100;
  private lHoldUntil = 0;
  private rHoldUntil = 0;
  private lTruePeakDb = -100;
  private rTruePeakDb = -100;
  private maxTruePeakDb = -100;
  private momentaryLufs = -70;
  private shortTermLufs = -70;
  private phaseCorrelation = 1;
  private clipped = false;
  private interSampleClip = false;

  constructor(initialSampleRate = 48000) {
    this.configureSampleRate(initialSampleRate);
  }

  private getOversampleFactor(): 2 | 4 {
    return this.sampleRate >= 176400 ? 2 : 4;
  }

  configureSampleRate(fs: number): void {
    const nextFs = Number.isFinite(fs) && fs > 0 ? Math.max(8000, Math.round(fs)) : 48000;
    if (nextFs === this.sampleRate && this.blockTargetSamples > 0) return;
    const hadPreviousRate = this.sampleRate > 0;
    this.sampleRate = nextFs;
    const { shelf, highpass } = computeKWeightingCoeffs(nextFs);
    this.kShelfCoeffs = shelf;
    this.kHpCoeffs = highpass;
    for (let c = 0; c < this.shelves.length; c++) {
      this.shelves[c].setCoeffs(shelf);
      this.highpasses[c].setCoeffs(highpass);
    }
    this.blockTargetSamples = Math.max(128, Math.round(nextFs * BLOCK_SECONDS));
    if (hadPreviousRate) {
      this.handleDiscontinuity();
    }
  }

  /**
   * Cleanly resets both True Peak overlap-save state and K-weighting biquad delay lines,
   * and breaks 100 ms loudness/TP block contiguity so dropped frames or format changes
   * never inject artificial filter transients into LUFS or True Peak readings.
   */
  handleDiscontinuity(): void {
    for (let c = 0; c < this.shelves.length; c++) {
      this.shelves[c].reset();
      this.highpasses[c].reset();
      this.tpStates[c].tail.fill(0);
      this.tpStates[c].tailLen = 0;
    }
    this.blockRing.fill(0);
    this.tpBlockRing.fill(0);
    this.blockCursor = 0;
    this.blockCount = 0;
    this.curBlockSamples = 0;
    this.curBlockEnergy = 0;
    this.curBlockTp = 0;
    this.shortTermPeakDb = -100;
    this.momentaryLufs = -70;
    this.shortTermLufs = -70;
  }

  private ensureChannels(count: number): void {
    if (count === this.channelCount) return;

    while (this.shelves.length < count) {
      const shelf = new BiquadFilter();
      const hp = new BiquadFilter();
      if (this.kShelfCoeffs) shelf.setCoeffs(this.kShelfCoeffs);
      if (this.kHpCoeffs) hp.setCoeffs(this.kHpCoeffs);
      this.shelves.push(shelf);
      this.highpasses.push(hp);
      this.tpStates.push(createTruePeakState());
    }

    const hadPreviousChannels = this.channelCount > 0;
    const weights = new Float64Array(count);
    for (let c = 0; c < count; c++) {
      weights[c] = bs1770ChannelWeight(c, count);
    }
    this.channelWeights = weights;
    this.channelCount = count;

    if (hadPreviousChannels) {
      this.handleDiscontinuity();
    }
  }

  resetPeaks(): void {
    this.lHoldDb = -100;
    this.rHoldDb = -100;
    this.maxTruePeakDb = -100;
    this.clipped = false;
    this.interSampleClip = false;
  }

  resetAll(sampleRate?: number): void {
    if (sampleRate && sampleRate > 0) this.configureSampleRate(sampleRate);
    this.handleDiscontinuity();
    this.lPeakDb = -100;
    this.rPeakDb = -100;
    this.lRmsDb = -100;
    this.rRmsDb = -100;
    this.lTruePeakDb = -100;
    this.rTruePeakDb = -100;
    this.phaseCorrelation = 1;
    this.resetPeaks();
  }

  processBlock(left: Float32Array, right: Float32Array, sampleRate: number, nowMs: number): void {
    this.stereoScratch.length = 2;
    this.stereoScratch[0] = left;
    this.stereoScratch[1] = right;
    this.processPlanes(this.stereoScratch, sampleRate, nowMs);
  }

  processPlanes(planes: readonly Float32Array[], sampleRate: number, nowMs: number): void {
    const chCount = planes.length;
    if (chCount === 0) return;

    let rawLen = planes[0].length;
    for (let c = 1; c < chCount; c++) {
      if (planes[c].length < rawLen) rawLen = planes[c].length;
    }
    if (rawLen === 0) return;

    if (
      Number.isFinite(sampleRate) &&
      sampleRate > 0 &&
      (this.sampleRate === 0 || Math.abs(sampleRate - this.sampleRate) > 10)
    ) {
      this.configureSampleRate(sampleRate);
    }
    this.ensureChannels(chCount);

    const left = planes[0];
    const hasRight = chCount > 1;
    const right = hasRight ? planes[1] : left;
    const oversample = this.getOversampleFactor();

    // Partition incoming chunk into consistent ~5 ms ballistic slices so EMA decay/correlation
    // stays invariant to host chunk size (128..4096+) and sample rate (44.1..384 kHz) with 0 allocations.
    const targetSliceFrames = Math.max(
      64,
      Math.min(INTERNAL_SUBBLOCK_FRAMES, Math.round(this.sampleRate * BALLISTIC_SLICE_SEC)),
    );
    const numSlices = rawLen <= targetSliceFrames * 1.5 ? 1 : Math.ceil(rawLen / targetSliceFrames);

    for (let sIdx = 0; sIdx < numSlices; sIdx++) {
      const sliceStart = Math.floor((sIdx * rawLen) / numSlices);
      const sliceEnd = Math.floor(((sIdx + 1) * rawLen) / numSlices);
      const sliceLen = sliceEnd - sliceStart;
      if (sliceLen <= 0) continue;

      let lPk = 0;
      let rPk = 0;
      let allChPk = 0;
      let lSq = 0;
      let rSq = 0;
      let dot = 0;
      let lTp = 0;
      let rTp = 0;
      let allChTp = 0;

      if (hasRight) {
        for (let i = sliceStart; i < sliceEnd; i++) {
          const rawL = left[i];
          const rawR = right[i];
          const l = Number.isFinite(rawL) ? rawL : 0;
          const r = Number.isFinite(rawR) ? rawR : 0;
          const al = Math.abs(l);
          const ar = Math.abs(r);
          if (al > lPk) lPk = al;
          if (ar > rPk) rPk = ar;
          lSq += l * l;
          rSq += r * r;
          dot += l * r;
        }
      } else {
        for (let i = sliceStart; i < sliceEnd; i++) {
          const rawL = left[i];
          const l = Number.isFinite(rawL) ? rawL : 0;
          const al = Math.abs(l);
          if (al > lPk) lPk = al;
          lSq += l * l;
        }
        rPk = lPk;
        rSq = lSq;
        dot = lSq;
      }

      if (lPk > allChPk) allChPk = lPk;
      if (rPk > allChPk) allChPk = rPk;
      for (let c = 2; c < chCount; c++) {
        const ch = planes[c];
        for (let i = sliceStart; i < sliceEnd; i++) {
          const raw = ch[i];
          if (!Number.isFinite(raw)) continue;
          const a = Math.abs(raw);
          if (a > allChPk) allChPk = a;
        }
      }

      // Process in 100ms hop-aligned segments so True Peak & K-weighted energy rings stay exact (0 subarray allocs)
      let offset = sliceStart;
      while (offset < sliceEnd) {
        const needed = this.blockTargetSamples - this.curBlockSamples;
        const segLen = Math.min(sliceEnd - offset, needed);
        const segEnd = offset + segLen;

        let segPsrMaxTp = 0;
        for (let c = 0; c < chCount; c++) {
          const chTp = measureChannelTruePeakStreaming(
            planes[c],
            oversample,
            this.tpStates[c],
            offset,
            segLen,
          );
          if (Number.isFinite(chTp)) {
            if (this.channelWeights[c] > 0 && chTp > segPsrMaxTp) segPsrMaxTp = chTp;
            if (chTp > allChTp) allChTp = chTp;
            if (c === 0 && chTp > lTp) lTp = chTp;
            else if (c === 1 && chTp > rTp) rTp = chTp;
          }
        }
        if (segPsrMaxTp > this.curBlockTp) this.curBlockTp = segPsrMaxTp;

        for (let i = offset; i < segEnd; i++) {
          let sampleEnergy = 0;
          for (let c = 0; c < chCount; c++) {
            const w = this.channelWeights[c];
            if (w <= 0) continue;
            const y = this.highpasses[c].process(this.shelves[c].process(planes[c][i]));
            const e = w * y * y;
            if (Number.isFinite(e)) sampleEnergy += e;
          }
          if (Number.isFinite(sampleEnergy)) this.curBlockEnergy += sampleEnergy;
        }
        this.curBlockSamples += segLen;

        if (this.curBlockSamples >= this.blockTargetSamples) {
          const meanBlockE =
            Number.isFinite(this.curBlockEnergy) && this.curBlockSamples > 0
              ? this.curBlockEnergy / this.curBlockSamples
              : 0;
          this.blockRing[this.blockCursor] = Number.isFinite(meanBlockE) ? meanBlockE : 0;
          this.tpBlockRing[this.blockCursor] = Number.isFinite(this.curBlockTp)
            ? this.curBlockTp
            : 0;
          this.blockCursor = (this.blockCursor + 1) % SHORT_TERM_BLOCKS;
          if (this.blockCount < SHORT_TERM_BLOCKS) this.blockCount++;
          this.curBlockEnergy = 0;
          this.curBlockSamples = 0;
          this.curBlockTp = 0;
        }

        offset = segEnd;
      }

      if (!hasRight) {
        rTp = lTp;
      }

      const lPeakDb = linearToDb(lPk);
      const rPeakDb = linearToDb(rPk);
      const allChPeakDb = linearToDb(allChPk);
      const lRmsDb =
        Number.isFinite(lSq) && lSq > 1e-12
          ? Math.max(-100, 10 * Math.log10(lSq / sliceLen))
          : -100;
      const rRmsDb =
        Number.isFinite(rSq) && rSq > 1e-12
          ? Math.max(-100, 10 * Math.log10(rSq / sliceLen))
          : -100;
      const lTpDb = linearToDb(lTp);
      const rTpDb = linearToDb(rTp);
      const allChTpDb = linearToDb(allChTp);

      const dt = sliceLen / this.sampleRate;
      const aPeak = Math.exp(-dt / TAU_PEAK_DECAY_SEC);
      const aRms = Math.exp(-dt / TAU_RMS_SEC);
      const aTp = Math.exp(-dt / TAU_TRUE_PEAK_DECAY_SEC);
      const aCorr = Math.exp(-dt / TAU_PHASE_CORR_SEC);

      this.lPeakDb =
        lPeakDb > this.lPeakDb ? lPeakDb : this.lPeakDb * aPeak + lPeakDb * (1 - aPeak);
      this.rPeakDb =
        rPeakDb > this.rPeakDb ? rPeakDb : this.rPeakDb * aPeak + rPeakDb * (1 - aPeak);
      this.lRmsDb = this.lRmsDb * aRms + lRmsDb * (1 - aRms);
      this.rRmsDb = this.rRmsDb * aRms + rRmsDb * (1 - aRms);
      this.lTruePeakDb =
        lTpDb > this.lTruePeakDb ? lTpDb : this.lTruePeakDb * aTp + lTpDb * (1 - aTp);
      this.rTruePeakDb =
        rTpDb > this.rTruePeakDb ? rTpDb : this.rTruePeakDb * aTp + rTpDb * (1 - aTp);

      if (allChTpDb > this.maxTruePeakDb) {
        this.maxTruePeakDb = allChTpDb;
      }

      if (lPeakDb >= this.lHoldDb) {
        this.lHoldDb = lPeakDb;
        this.lHoldUntil = nowMs + 1200;
      }
      if (rPeakDb >= this.rHoldDb) {
        this.rHoldDb = rPeakDb;
        this.rHoldUntil = nowMs + 1200;
      }

      // Clipping detection: digital full-scale OR inter-sample True Peak overshoot (> 0.05 dBTP)
      if (allChPeakDb >= -0.02) {
        this.clipped = true;
      }
      if (allChTpDb > 0.05) {
        this.interSampleClip = true;
      }

      // Stereo phase correlation
      const denom = Math.sqrt(lSq * rSq);
      if (Number.isFinite(denom) && denom > 1e-9 && Number.isFinite(dot)) {
        const instCorr = Math.max(-1, Math.min(1, dot / denom));
        this.phaseCorrelation = this.phaseCorrelation * aCorr + instCorr * (1 - aCorr);
      }
    }

    // Recompute Momentary (400ms), Short-Term (3s) LUFS & coherent 3s Short-Term True Peak (LFE-excluded)
    if (this.blockCount > 0) {
      const mCount = Math.min(MOMENTARY_BLOCKS, this.blockCount);
      let mSum = 0;
      for (let k = 0; k < mCount; k++) {
        const idx = (this.blockCursor - 1 - k + SHORT_TERM_BLOCKS) % SHORT_TERM_BLOCKS;
        const val = this.blockRing[idx];
        if (Number.isFinite(val)) mSum += val;
      }
      const mMean = mSum / mCount;
      this.momentaryLufs =
        Number.isFinite(mMean) && mMean > 1e-12
          ? Math.max(-70, -0.691 + 10 * Math.log10(mMean))
          : -70;

      let sSum = 0;
      let sMaxTp = 0;
      for (let k = 0; k < this.blockCount; k++) {
        const idx = (this.blockCursor - 1 - k + SHORT_TERM_BLOCKS) % SHORT_TERM_BLOCKS;
        const val = this.blockRing[idx];
        if (Number.isFinite(val)) sSum += val;
        const tp = this.tpBlockRing[idx];
        if (Number.isFinite(tp) && tp > sMaxTp) sMaxTp = tp;
      }
      const sMean = sSum / this.blockCount;
      this.shortTermLufs =
        Number.isFinite(sMean) && sMean > 1e-12
          ? Math.max(-70, -0.691 + 10 * Math.log10(sMean))
          : -70;
      this.shortTermPeakDb = linearToDb(sMaxTp);
    }
  }

  decayIdle(nowMs: number, isPlaying: boolean): void {
    if (!isPlaying) {
      this.lPeakDb = Math.max(-100, this.lPeakDb - 2.4);
      this.rPeakDb = Math.max(-100, this.rPeakDb - 2.4);
      this.lRmsDb = Math.max(-100, this.lRmsDb - 2.4);
      this.rRmsDb = Math.max(-100, this.rRmsDb - 2.4);
      this.lTruePeakDb = Math.max(-100, this.lTruePeakDb - 2.4);
      this.rTruePeakDb = Math.max(-100, this.rTruePeakDb - 2.4);
    }
    if (nowMs > this.lHoldUntil && this.lHoldDb > -100) {
      this.lHoldDb = Math.max(-100, this.lHoldDb - 0.35);
    }
    if (nowMs > this.rHoldUntil && this.rHoldDb > -100) {
      this.rHoldDb = Math.max(-100, this.rHoldDb - 0.35);
    }
  }

  getSnapshot(): StudioMeterSnapshot {
    const psrDb =
      this.shortTermLufs > -65 && this.shortTermPeakDb > -65
        ? Math.max(0, this.shortTermPeakDb - this.shortTermLufs)
        : 0;
    return {
      lPeakDb: this.lPeakDb,
      rPeakDb: this.rPeakDb,
      lRmsDb: this.lRmsDb,
      rRmsDb: this.rRmsDb,
      lHoldDb: this.lHoldDb,
      rHoldDb: this.rHoldDb,
      lTruePeakDb: this.lTruePeakDb,
      rTruePeakDb: this.rTruePeakDb,
      maxTruePeakDb: this.maxTruePeakDb,
      momentaryLufs: this.momentaryLufs,
      shortTermLufs: this.shortTermLufs,
      psrDb,
      oversampleFactor: this.getOversampleFactor(),
      momentaryReady: this.blockCount >= MOMENTARY_BLOCKS,
      shortTermReady: this.blockCount >= SHORT_TERM_BLOCKS,
      phaseCorrelation: this.phaseCorrelation,
      clipped: this.clipped,
      interSampleClip: this.interSampleClip,
      channelLayoutAssumption: getBs1770LayoutAssumption(this.channelCount),
    };
  }
}
