import { describe, expect, it } from 'vitest';
import {
  AUDIT_FFT_MAG_SCALE,
  AUDIT_FFT_SIZE,
  AUDIT_HALF_FFT,
  BiquadFilter,
  DrBlockStream,
  EbuR128LoudnessStream,
  OCTAVE_REF_NORM,
  accumulateBitDepthStats,
  blackmanHarrisWindow,
  bs1770ChannelWeight,
  chooseAuditFftSize,
  classifyEffectiveBitDepth,
  computeDynamicRange,
  computeKWeightingCoeffs,
  computeStereoRealFftPower,
  computeTonalBalance,
  createBitDepthStats,
  createTruePeakState,
  extractDrBlocks,
  fftInPlace,
  getAuditFftPlan,
  getBs1770LayoutAssumption,
  integrateBandPower,
  type AuditFftSize,
  linearToDbTp,
  measureChannelTruePeak,
  measureChannelTruePeakStreaming,
} from '@/utils/audioDsp';
import { clamp, clamp01 } from '@/utils/math';

describe('audioDsp — pure spectral & mastering primitives', () => {
  it('computes 0 dBFS peak magnitude with <-85 dB sidelobes and exact Parseval RMS on a full-scale sine', () => {
    const sampleRate = 48000;
    const binHz = sampleRate / AUDIT_FFT_SIZE;
    const targetBin = 128; // 1500 Hz exact bin center
    const re = new Float64Array(AUDIT_FFT_SIZE);
    const im = new Float64Array(AUDIT_FFT_SIZE);

    for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
      const sample = Math.sin((2 * Math.PI * targetBin * i) / AUDIT_FFT_SIZE);
      re[i] = sample * blackmanHarrisWindow[i];
    }

    fftInPlace(re, im);

    const meanMagSq = new Float64Array(AUDIT_HALF_FFT);
    for (let b = 0; b < AUDIT_HALF_FFT; b++) {
      const mag = Math.hypot(re[b], im[b]) * AUDIT_FFT_MAG_SCALE;
      meanMagSq[b] = mag * mag;
    }

    const peakDb = 10 * Math.log10(meanMagSq[targetBin]);
    expect(peakDb).toBeCloseTo(0, 3);

    // Periodic 4-term Blackman-Harris + Float64 FFT sidelobes well away from main lobe must be < -90 dB
    const farBinDb = 10 * Math.log10(Math.max(1e-15, meanMagSq[targetBin + 40]));
    expect(farBinDb).toBeLessThan(-90);

    // Parseval integrated band power around the sine must match A^2 / 2 = -3.0103 dBFS
    const bandPwr = integrateBandPower(meanMagSq, binHz, 1000, 2000);
    const bandRmsDb = 10 * Math.log10(bandPwr);
    expect(bandRmsDb).toBeCloseTo(-3.0103, 3);
  });

  it('detects inter-sample True Peaks at 1/2-sample and 1/4-sample offsets with 4x polyphase FIR', () => {
    const len = 1024;

    // Case 1: fs/4 sine shifted by pi/4 -> sample peak is -3.01 dBFS (0.7071), true peak is 0.00 dBTP (at +0.5)
    const halfShift = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      halfShift[i] = Math.sin((Math.PI / 2) * i + Math.PI / 4);
    }
    const tpHalfDb = linearToDbTp(measureChannelTruePeak(halfShift, 4));
    expect(tpHalfDb).toBeGreaterThan(-0.08);
    expect(tpHalfDb).toBeLessThan(0.08);

    // Case 2: fs/4 sine shifted by pi/8 -> peak occurs at +0.25/+0.75 sample (missed by 2x midpoint!)
    const quarterShift = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      quarterShift[i] = Math.sin((Math.PI / 2) * i + Math.PI / 8);
    }
    const tpQuarter4xDb = linearToDbTp(measureChannelTruePeak(quarterShift, 4));
    const tpQuarter2xDb = linearToDbTp(measureChannelTruePeak(quarterShift, 2));
    expect(tpQuarter4xDb).toBeGreaterThan(-0.08);
    expect(tpQuarter4xDb).toBeLessThan(0.08);
    expect(tpQuarter4xDb).toBeGreaterThan(tpQuarter2xDb + 0.4);

    // Case 3: Alternating [+1, +1, -1, -1] digital full-scale overshoot (> +2.5 dBTP)
    const overshoot = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      overshoot[i] = (i >> 1) % 2 === 0 ? 1.0 : -1.0;
    }
    const tpOverDb = linearToDbTp(measureChannelTruePeak(overshoot, 4));
    expect(tpOverDb).toBeGreaterThan(2.5);
  });

  it('computes AES17-calibrated TT-DR (DR0 on sine, high DR on transient dynamics, click-resistant)', () => {
    const sr = 8000;
    // 9 seconds of full-scale sine -> 3 blocks -> DR0
    const sine = new Float32Array(sr * 9);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    const sineBlocks = extractDrBlocks(sine, sr, 3);
    expect(sineBlocks.length).toBe(3);
    const sineDr = computeDynamicRange([sineBlocks, sineBlocks]);
    expect(sineDr.dr).toBe(0);
    expect(sineDr.drExact).toBeLessThan(0.15);

    // 15 seconds (5 blocks) of dynamic signal: low steady bed (-20 dB) with sharp 0.8 peak bursts
    const dyn = new Float32Array(sr * 15);
    for (let b = 0; b < 5; b++) {
      const base = b * sr * 3;
      for (let i = 0; i < sr * 3; i++) {
        dyn[base + i] = 0.08 * Math.sin((2 * Math.PI * 220 * i) / sr);
      }
      // Short transient peak per block; block 0 has an extra outlier click (1.0)
      dyn[base + 100] = b === 0 ? 1.0 : 0.7;
    }
    const dynBlocks = extractDrBlocks(dyn, sr, 3);
    expect(dynBlocks.length).toBe(5);
    const dynDr = computeDynamicRange([dynBlocks]);
    // 2nd peak = 0.7 (-3.1 dB), top 20% AES17 RMS ≈ 0.08 (-21.9 dB) -> DR ≈ 19
    expect(dynDr.dr).toBeGreaterThanOrEqual(16);
    expect(dynDr.dr).toBeLessThanOrEqual(21);
  });

  it('evaluates Q23 PCM bit-plane occupancy in ascending 8->12->16->20->24-bit order across 100% of samples with zero stride', () => {
    const n = 8192;

    // 8-bit zero-padded inside 24-bit container (must NEVER be misclassified as 16-bit)
    const pcm8 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = Math.round(Math.sin(i * 0.13) * 110);
      pcm8[i] = q / 128;
    }
    const s8 = createBitDepthStats();
    accumulateBitDepthStats(pcm8, s8);
    const r8 = classifyEffectiveBitDepth(s8, 24);
    expect(r8.effectiveBits).toBe(8);
    expect(r8.isZeroPadded).toBe(true);
    expect(r8.note).toMatch(/strictly zero/i);

    // 12-bit zero-padded inside 24-bit container (must NEVER be misclassified as 16-bit)
    const pcm12 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = Math.round(Math.sin(i * 0.13) * 1900);
      pcm12[i] = q / 2048;
    }
    const s12 = createBitDepthStats();
    accumulateBitDepthStats(pcm12, s12);
    const r12 = classifyEffectiveBitDepth(s12, 24);
    expect(r12.effectiveBits).toBe(12);
    expect(r12.isZeroPadded).toBe(true);

    // 16-bit zero-padded inside 24-bit container
    const pcm16 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = Math.round(Math.sin(i * 0.13) * 30000);
      pcm16[i] = q / 32768;
    }
    const s16 = createBitDepthStats();
    accumulateBitDepthStats(pcm16, s16);
    const r16 = classifyEffectiveBitDepth(s16, 24);
    expect(r16.effectiveBits).toBe(16);
    expect(r16.isZeroPadded).toBe(true);

    // 20-bit zero-padded inside 24-bit container
    const pcm20 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = Math.round(Math.sin(i * 0.13) * 500000);
      pcm20[i] = q / 524288;
    }
    const s20 = createBitDepthStats();
    accumulateBitDepthStats(pcm20, s20);
    const r20 = classifyEffectiveBitDepth(s20, 24);
    expect(r20.effectiveBits).toBe(20);
    expect(r20.isZeroPadded).toBe(true);

    // Active 24-bit PCM (including TPDF dithered LSBs)
    const pcm24 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = Math.round(Math.sin(i * 0.13) * 8000000);
      pcm24[i] = q / 8388608;
    }
    const s24 = createBitDepthStats();
    accumulateBitDepthStats(pcm24, s24);
    const r24 = classifyEffectiveBitDepth(s24, 24);
    expect(r24.effectiveBits).toBe(24);
    expect(r24.isZeroPadded).toBe(false);
    expect(r24.note).toMatch(/dither/i);
    expect(r24.note).toMatch(/not analog ENOB/i);

    // 100% sample inspection (zero stride): a SINGLE active 24-bit LSB at index 7 (odd, non-multiple of 2 or 8)
    // inside an otherwise 16-bit quantized buffer MUST be detected as active 24-bit!
    const singleLsb = new Float32Array(pcm16);
    const baseQ23 = Math.round(singleLsb[7] * 8388608);
    singleLsb[7] = (baseQ23 + 1) / 8388608;
    const sSingle = createBitDepthStats();
    accumulateBitDepthStats(singleLsb, sSingle);
    expect(sSingle.nonZeroSamples).toBe(s16.nonZeroSamples);
    const rSingle = classifyEffectiveBitDepth(sSingle, 24);
    expect(rSingle.effectiveBits).toBe(24);
    expect(rSingle.isZeroPadded).toBe(false);

    // 16-bit container: detects 8-bit zero-padding vs active 16-bit; 32-bit float returns null
    expect(classifyEffectiveBitDepth(s8, 16)).toMatchObject({
      effectiveBits: 8,
      isZeroPadded: true,
    });
    expect(classifyEffectiveBitDepth(s16, 16)).toMatchObject({
      effectiveBits: 16,
      isZeroPadded: false,
    });
    expect(classifyEffectiveBitDepth(s24, 32).effectiveBits).toBeNull();
  });

  it('matches continuous True Peak across chunk seams via overlap-save streaming', () => {
    const len = 512;
    const signal = new Float32Array(len);
    // Quiet bed everywhere except a [+1, +1, -1, -1] inter-sample overshoot straddling sample 256
    for (let i = 0; i < len; i++) signal[i] = 0.05 * Math.sin(i * 0.2);
    signal[254] = 1.0;
    signal[255] = 1.0;
    signal[256] = -1.0;
    signal[257] = -1.0;

    const fullPeak = measureChannelTruePeak(signal, 4);

    // Split right in the middle of the overshoot (index 256)
    const state = createTruePeakState();
    const p1 = measureChannelTruePeakStreaming(signal.subarray(0, 256), 4, state);
    const p2 = measureChannelTruePeakStreaming(signal.subarray(256), 4, state);
    const streamPeak = Math.max(p1, p2);

    expect(streamPeak).toBeCloseTo(fullPeak, 6);
    expect(linearToDbTp(streamPeak)).toBeGreaterThan(2.0);
  });

  it('matches continuous TT-DR blocks exactly when fed non-3s chunks via DrBlockStream', () => {
    const sr = 4000;
    const totalSec = 22; // 7 full 3s blocks + 1s trailing fragment (>= 30% of 3s)
    const signal = new Float32Array(sr * totalSec);
    for (let i = 0; i < signal.length; i++) {
      const env = 0.1 + 0.4 * ((Math.floor(i / (sr * 3)) % 3) / 2);
      signal[i] = env * Math.sin((2 * Math.PI * 330 * i) / sr);
    }

    const continuousBlocks = extractDrBlocks(signal, sr, 3);
    const stream = new DrBlockStream(sr, 3);
    // Feed in awkward 7-second chunks (not divisible by 3s)
    const chunkLen = sr * 7;
    for (let offset = 0; offset < signal.length; offset += chunkLen) {
      stream.push(signal.subarray(offset, Math.min(signal.length, offset + chunkLen)));
    }
    const streamedBlocks = stream.finish();

    expect(streamedBlocks).toHaveLength(continuousBlocks.length);
    for (let i = 0; i < continuousBlocks.length; i++) {
      expect(streamedBlocks[i].rmsSq).toBeCloseTo(continuousBlocks[i].rmsSq, 10);
      expect(streamedBlocks[i].peak).toBeCloseTo(continuousBlocks[i].peak, 10);
    }
    expect(computeDynamicRange([streamedBlocks]).drExact).toBeCloseTo(
      computeDynamicRange([continuousBlocks]).drExact,
      10,
    );
  });

  it('computes purely descriptive Octave Energy Distribution relative to Midband (0 dB/oct = Pink Slope)', () => {
    // Ideal 1/f pink spectrum has equal power per octave -> < 0.25 dB across all 5 bands
    // using the adaptive FFT resolution (4096 at 44.1 kHz, 16384 at 192 kHz)
    for (const [sr, fftSize] of [
      [44100, AUDIT_FFT_SIZE],
      [192000, 16384],
    ] as const) {
      const halfFft = fftSize / 2;
      const binHz = sr / fftSize;
      const pinkMagSq = new Float64Array(halfFft);
      for (let b = 1; b < halfFft; b++) {
        pinkMagSq[b] = 1e-3 / b;
      }

      const bands = computeTonalBalance(pinkMagSq, binHz, sr / 2);
      expect(bands).toHaveLength(5);
      // Midband (index 2) is the exact 0 dB anchor
      expect(bands[2].label).toBe('Mid');
      expect(bands[2].tiltDb).toBe(0);
      expect(bands[2].norm).toBeCloseTo(OCTAVE_REF_NORM, 6);

      for (const band of bands) {
        expect(Math.abs(band.tiltDb)).toBeLessThan(0.25);
        expect(band.norm).toBeGreaterThan(OCTAVE_REF_NORM - 0.05);
        expect(band.norm).toBeLessThan(OCTAVE_REF_NORM + 0.05);
      }
    }

    // With adaptive 16384-pt FFT at 192 kHz (~11.7 Hz/bin), pink slope holds within < 0.25 dB
    const binHz192 = 192000 / 16384;
    const pink192 = new Float64Array(8192);
    for (let b = 1; b < 8192; b++) pink192[b] = 1e-3 / b;
    const bands192 = computeTonalBalance(pink192, binHz192, 96000);
    for (const band of bands192) {
      expect(Math.abs(band.tiltDb)).toBeLessThan(0.25);
    }

    // Bass-boosted spectrum must clearly separate Sub/Bass from Air relative to Midband
    const sr = 48000;
    const binHz = sr / AUDIT_FFT_SIZE;
    const warmMagSq = new Float64Array(AUDIT_HALF_FFT);
    for (let b = 1; b < AUDIT_HALF_FFT; b++) {
      const hz = b * binHz;
      const tilt = hz < 250 ? 6 : hz > 8000 ? 0.05 : 1;
      warmMagSq[b] = (1e-3 / b) * tilt;
    }
    const warmBands = computeTonalBalance(warmMagSq, binHz, sr / 2);
    expect(warmBands[2].tiltDb).toBe(0);
    expect(warmBands[0].tiltDb).toBeGreaterThan(warmBands[4].tiltDb + 15);
    expect(warmBands[0].norm).toBeGreaterThan(warmBands[4].norm + 0.4);
  });

  it('selects adaptive FFT sizes (4096/8192/16384) maintaining <-90 dB sidelobes and exact Parseval RMS', () => {
    expect(chooseAuditFftSize(44100)).toBe(4096);
    expect(chooseAuditFftSize(48000)).toBe(4096);
    expect(chooseAuditFftSize(88200)).toBe(8192);
    expect(chooseAuditFftSize(96000)).toBe(8192);
    expect(chooseAuditFftSize(176400)).toBe(16384);
    expect(chooseAuditFftSize(192000)).toBe(16384);
    expect(chooseAuditFftSize(384000)).toBe(16384);

    // Cached plan identity
    expect(getAuditFftPlan(8192)).toBe(getAuditFftPlan(8192));
    expect(getAuditFftPlan(16384)).toBe(getAuditFftPlan(16384));

    const cases: Array<{ size: AuditFftSize; sr: number }> = [
      { size: 4096, sr: 48000 },
      { size: 8192, sr: 96000 },
      { size: 16384, sr: 192000 },
    ];

    for (const { size, sr } of cases) {
      const plan = getAuditFftPlan(size);
      const binHz = sr / size;
      // Exact ~11.72 Hz/bin across 48 / 96 / 192 kHz!
      expect(binHz).toBeCloseTo(11.71875, 4);

      const targetBin = 128; // 1500 Hz
      const re = new Float64Array(size);
      const im = new Float64Array(size);
      for (let i = 0; i < size; i++) {
        re[i] = Math.sin((2 * Math.PI * targetBin * i) / size) * plan.window[i];
      }
      fftInPlace(re, im, plan);

      const meanMagSq = new Float64Array(plan.halfSize);
      for (let b = 0; b < plan.halfSize; b++) {
        meanMagSq[b] = (re[b] * re[b] + im[b] * im[b]) * plan.magScaleSq;
      }

      expect(10 * Math.log10(meanMagSq[targetBin])).toBeCloseTo(0, 3);
      expect(10 * Math.log10(Math.max(1e-15, meanMagSq[targetBin + 40]))).toBeLessThan(-90);
      expect(10 * Math.log10(integrateBandPower(meanMagSq, binHz, 1000, 2000))).toBeCloseTo(
        -3.0103,
        3,
      );
    }
  });

  it('matches two independent complex FFTs to machine precision using single-pass L+jR stereo FFT', () => {
    for (const size of [4096, 8192] as const) {
      const plan = getAuditFftPlan(size);
      const offset = 37;
      const left = new Float32Array(size + offset + 10);
      const right = new Float32Array(size + offset + 10);

      // Distinct frequencies, amplitudes, DC offsets, and anti-phase harmonics in L and R
      for (let i = 0; i < left.length; i++) {
        const anti = 0.2 * Math.sin((2 * Math.PI * 310 * i) / size);
        left[i] =
          0.03 +
          0.5 * Math.sin((2 * Math.PI * 19 * i) / size + 0.4) +
          0.15 * Math.cos((2 * Math.PI * 173 * i) / size) +
          anti;
        right[i] =
          -0.02 +
          0.35 * Math.sin((2 * Math.PI * 43 * i) / size + 1.1) +
          0.25 * Math.cos((2 * Math.PI * 173 * i) / size - 0.7) -
          anti;
      }

      // Reference: two independent complex FFTs (0..Nyquist, non-doubled DC & Nyquist)
      const refMean = new Float64Array(plan.halfSize + 1);
      const refPeak = new Float64Array(plan.halfSize + 1);
      const reRef = new Float64Array(size);
      const imRef = new Float64Array(size);
      const dcNyqScaleSq = 0.25 * plan.magScaleSq;
      for (const ch of [left, right]) {
        for (let i = 0; i < size; i++) {
          reRef[i] = ch[offset + i] * plan.window[i];
          imRef[i] = 0;
        }
        fftInPlace(reRef, imRef, plan);
        for (let b = 0; b <= plan.halfSize; b++) {
          const scaleSq = b === 0 || b === plan.halfSize ? dcNyqScaleSq : plan.magScaleSq;
          const p = (reRef[b] * reRef[b] + imRef[b] * imRef[b]) * scaleSq;
          refMean[b] += p * 0.5;
          if (p > refPeak[b]) refPeak[b] = p;
        }
      }

      // Optimized single-pass L + jR stereo FFT
      const fastMean = new Float64Array(plan.halfSize + 1);
      const fastPeak = new Float64Array(plan.halfSize + 1);
      const reFast = new Float64Array(size);
      const imFast = new Float64Array(size);
      computeStereoRealFftPower(left, right, offset, plan, reFast, imFast, fastMean, fastPeak);

      let maxMeanErr = 0;
      let maxPeakErr = 0;
      for (let b = 0; b <= plan.halfSize; b++) {
        const em = Math.abs(fastMean[b] - refMean[b]);
        const ep = Math.abs(fastPeak[b] - refPeak[b]);
        if (em > maxMeanErr) maxMeanErr = em;
        if (ep > maxPeakErr) maxPeakErr = ep;
      }

      expect(maxMeanErr).toBeLessThan(1e-12);
      expect(maxPeakErr).toBeLessThan(1e-12);
    }
  });

  it('measures ITU-R BS.1770-4 / EBU R128 Integrated LUFS, gating, LRA, 5.1 LFE exclusion, and streaming equivalence', () => {
    const sr = 48000;

    // 1) Stereo 1 kHz 0 dBFS sine -> exact BS.1770-4 calibration: ~0.00 LUFS, LRA ≈ 0 LU
    const durSec = 4;
    const sine = new Float32Array(sr * durSec);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const stereoMeter = new EbuR128LoudnessStream(sr, 2);
    stereoMeter.push([sine, sine]);
    const stereoRes = stereoMeter.finish();
    expect(stereoRes.integratedLufs).not.toBeNull();
    // Exact ITU-R BS.1770-4 analytical gain at 1000 Hz / 48 kHz is +0.6977 dB -> +0.0067 LUFS
    expect(stereoRes.integratedLufs!).toBeCloseTo(0.0067, 2);
    expect(stereoRes.loudnessRangeLu).not.toBeNull();
    expect(stereoRes.loudnessRangeLu!).toBeLessThan(0.2);

    // 2) Streaming chunked push produces identical LUFS & LRA as single continuous pass
    const chunkedMeter = new EbuR128LoudnessStream(sr, 2);
    const step = 11333; // non-100ms-aligned chunks
    for (let off = 0; off < sine.length; off += step) {
      const slice = sine.subarray(off, Math.min(sine.length, off + step));
      chunkedMeter.push([slice, slice]);
    }
    const chunkedRes = chunkedMeter.finish();
    expect(chunkedRes.integratedLufs!).toBeCloseTo(stereoRes.integratedLufs!, 10);
    expect(chunkedRes.loudnessRangeLu!).toBeCloseTo(stereoRes.loudnessRangeLu!, 10);

    // 3) Pure silence stays below -70 LUFS absolute gate -> returns null
    const silent = new Float32Array(sr * 4);
    const silentMeter = new EbuR128LoudnessStream(sr, 2);
    silentMeter.push([silent, silent]);
    const silentRes = silentMeter.finish();
    expect(silentRes.integratedLufs).toBeNull();
    expect(silentRes.loudnessRangeLu).toBeNull();

    // 4) Relative -10 LU gate ignores quiet passage (-26 LUFS) when loud passage (-10 LUFS) dominates;
    //    EBU Tech 3342 LRA (-20 LU relative gate) captures the ~16 LU dynamic spread across both sections!
    const twoLevel = new Float32Array(sr * 12);
    const ampQuiet = Math.pow(10, -26 / 20);
    const ampLoud = Math.pow(10, -10 / 20);
    for (let i = 0; i < sr * 6; i++) {
      twoLevel[i] = ampQuiet * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    for (let i = sr * 6; i < sr * 12; i++) {
      twoLevel[i] = ampLoud * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const dynMeter = new EbuR128LoudnessStream(sr, 2);
    dynMeter.push([twoLevel, twoLevel]);
    const dynRes = dynMeter.finish();
    // Relative -10 LU gate drops the -26 LUFS half -> Integrated LUFS settles near -10 LUFS (not -13!)
    expect(dynRes.integratedLufs!).toBeGreaterThan(-11.2);
    expect(dynRes.integratedLufs!).toBeLessThan(-9.5);
    // LRA uses -20 LU relative gate -> includes both halves -> LRA ≈ 16 LU
    expect(dynRes.loudnessRangeLu!).toBeGreaterThan(13.5);
    expect(dynRes.loudnessRangeLu!).toBeLessThan(17.5);

    // 5) 5.1 channel weighting excludes LFE (index 3) and applies +1.5 dB (1.41) to surrounds;
    //    4-ch & 5-ch streams explicitly document layout assumptions when dwChannelMask is unavailable
    expect(bs1770ChannelWeight(0, 6)).toBe(1.0);
    expect(bs1770ChannelWeight(3, 6)).toBe(0.0);
    expect(bs1770ChannelWeight(4, 6)).toBe(1.41);
    expect(bs1770ChannelWeight(2, 4)).toBe(1.41);
    expect(bs1770ChannelWeight(3, 5)).toBe(1.41);
    expect(getBs1770LayoutAssumption(2)).toBeNull();
    expect(getBs1770LayoutAssumption(6)).toBeNull();
    expect(getBs1770LayoutAssumption(4)).toMatch(/4\.0 Quad.*dwChannelMask/i);
    expect(getBs1770LayoutAssumption(5)).toMatch(/5\.0.*dwChannelMask/i);
    expect(stereoRes.channelLayoutAssumption).toBeNull();

    const quadMeter = new EbuR128LoudnessStream(sr, 4);
    quadMeter.push([sine, sine, sine, sine]);
    expect(quadMeter.finish().channelLayoutAssumption).toMatch(/4\.0 Quad/i);

    const fiveMeter = new EbuR128LoudnessStream(sr, 5);
    fiveMeter.push([sine, sine, sine, sine, sine]);
    expect(fiveMeter.finish().channelLayoutAssumption).toMatch(/5\.0/i);

    const zero = new Float32Array(sr * 2);
    const loudLfe = new Float32Array(sr * 2);
    for (let i = 0; i < loudLfe.length; i++) {
      loudLfe[i] = Math.sin((2 * Math.PI * 80 * i) / sr);
    }
    const lfeOnlyMeter = new EbuR128LoudnessStream(sr, 6);
    lfeOnlyMeter.push([zero, zero, zero, loudLfe, zero, zero]);
    expect(lfeOnlyMeter.finish().integratedLufs).toBeNull();

    // 6) breakContiguity() cleanly separates non-contiguous Quick passages
    const quickMeter = new EbuR128LoudnessStream(sr, 2);
    const halfSec = sine.subarray(0, sr * 0.5);
    quickMeter.push([halfSec, halfSec]);
    quickMeter.breakContiguity();
    quickMeter.push([halfSec, halfSec]);
    const quickRes = quickMeter.finish();
    expect(quickRes.integratedLufs!).toBeCloseTo(0.0067, 2);
    expect(quickRes.loudnessRangeLu).toBeNull(); // each passage < 3 s
  });

  it('computes accurate ITU-R BS.1770-4 K-weighting coefficients from 8 kHz to 384 kHz and +4 dB at 10 kHz / 48 kHz', () => {
    const biquadMagDb = (
      c: { b0: number; b1: number; b2: number; a1: number; a2: number },
      hz: number,
      fs: number,
    ): number => {
      const w = (2 * Math.PI * hz) / fs;
      const nr = c.b0 + c.b1 * Math.cos(-w) + c.b2 * Math.cos(-2 * w);
      const ni = c.b1 * Math.sin(-w) + c.b2 * Math.sin(-2 * w);
      const dr = 1 + c.a1 * Math.cos(-w) + c.a2 * Math.cos(-2 * w);
      const di = c.a1 * Math.sin(-w) + c.a2 * Math.sin(-2 * w);
      return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    };

    const rates = [8000, 16000, 22050, 44100, 48000, 96000, 192000, 384000];
    for (const fs of rates) {
      const { shelf, highpass } = computeKWeightingCoeffs(fs);
      for (const stage of [shelf, highpass]) {
        expect(Number.isFinite(stage.b0)).toBe(true);
        expect(Number.isFinite(stage.b1)).toBe(true);
        expect(Number.isFinite(stage.b2)).toBe(true);
        expect(Number.isFinite(stage.a1)).toBe(true);
        expect(Number.isFinite(stage.a2)).toBe(true);
        // Jury stability condition for 2nd-order digital biquad
        expect(Math.abs(stage.a2)).toBeLessThan(1);
        expect(Math.abs(stage.a1)).toBeLessThan(1 + stage.a2);
      }

      const g3k = biquadMagDb(shelf, 3000, fs) + biquadMagDb(highpass, 3000, fs);
      if (fs >= 44100) {
        expect(g3k).toBeGreaterThan(3.79);
        expect(g3k).toBeLessThan(3.82);
      } else if (fs === 22050) {
        expect(g3k).toBeCloseTo(3.837, 2);
      } else if (fs === 16000) {
        expect(g3k).toBeCloseTo(3.869, 2);
      } else {
        // 8 kHz bilinear warping near 4 kHz Nyquist: exact analytical Stage 1 + normalized Stage 2
        expect(g3k).toBeCloseTo(4.0149, 2);
      }
    }

    // 8 kHz and 16 kHz must NOT be clamped to 22.05 kHz
    const c8k = computeKWeightingCoeffs(8000);
    const c16k = computeKWeightingCoeffs(16000);
    const c22k = computeKWeightingCoeffs(22050);
    expect(Math.abs(c8k.shelf.b0 - c22k.shelf.b0)).toBeGreaterThan(0.05);
    expect(Math.abs(c16k.shelf.b0 - c22k.shelf.b0)).toBeGreaterThan(0.02);

    // 48 kHz K-weighting response: +4.0 ± 0.1 dB shelf gain at 10 kHz (vs 500 Hz midband)
    const c48 = computeKWeightingCoeffs(48000);
    const g500 = biquadMagDb(c48.shelf, 500, 48000) + biquadMagDb(c48.highpass, 500, 48000);
    const g1k = biquadMagDb(c48.shelf, 1000, 48000) + biquadMagDb(c48.highpass, 1000, 48000);
    const g10k = biquadMagDb(c48.shelf, 10000, 48000) + biquadMagDb(c48.highpass, 10000, 48000);
    expect(g10k).toBeGreaterThan(3.9);
    expect(g10k).toBeLessThan(4.1);
    expect(g10k - g500).toBeGreaterThan(3.9);
    expect(g10k - g500).toBeLessThan(4.1);
    expect(g10k - g1k).toBeGreaterThan(3.25);
    expect(g10k - g1k).toBeLessThan(3.45);
  });

  // --- Ola 2: EM-009 ---
  it('[EM-009] recovers BiquadFilter and EbuR128LoudnessStream cleanly after NaN and ±Infinity samples', () => {
    const sr = 48000;
    const { shelf, highpass } = computeKWeightingCoeffs(sr);

    // Direct biquad recovery check
    const filt = new BiquadFilter();
    filt.setCoeffs(shelf);
    expect(Number.isFinite(filt.process(Number.NaN))).toBe(true);
    expect(Number.isFinite(filt.process(Number.POSITIVE_INFINITY))).toBe(true);
    expect(Number.isFinite(filt.process(Number.NEGATIVE_INFINITY))).toBe(true);
    expect(Number.isFinite(filt.process(0.5))).toBe(true);

    // Full EbuR128LoudnessStream recovery after 1×NaN and 1×±Infinity followed by 3 s of 997 Hz 0 dBFS stereo sine
    for (const corrupt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const durSec = 3;
      const total = sr * durSec;
      const left = new Float32Array(total + 1);
      const right = new Float32Array(total + 1);
      left[0] = corrupt;
      right[0] = corrupt;
      for (let i = 0; i < total; i++) {
        const s = Math.sin((2 * Math.PI * 997 * i) / sr);
        left[i + 1] = s;
        right[i + 1] = s;
      }

      const meter = new EbuR128LoudnessStream(sr, 2);
      meter.push([left, right]);
      const res = meter.finish();
      expect(res.momentaryBlocksUsed).toBeGreaterThanOrEqual(25);
      expect(res.integratedLufs).not.toBeNull();
      expect(res.integratedLufs!).toBeCloseTo(0.0, 2);
    }

    // Verify highpass filter also recovers cleanly
    const hp = new BiquadFilter();
    hp.setCoeffs(highpass);
    expect(Number.isFinite(hp.process(Number.POSITIVE_INFINITY))).toBe(true);
    expect(Number.isFinite(hp.process(0.25))).toBe(true);
  });

  // --- Ola 2: EM-010 ---
  it('[EM-010] scales DC (0.0000 dBFS) and Nyquist (0.0000 dBFS) accurately in computeStereoRealFftPower', () => {
    const plan = getAuditFftPlan(4096);
    const re = new Float64Array(plan.size);
    const im = new Float64Array(plan.size);
    const outMean = new Float64Array(plan.halfSize + 1);
    const outPeak = new Float64Array(plan.halfSize + 1);

    // Constant DC = 1.0 -> exact 0.0000 dBFS (not +6.0206 dBFS!)
    const dcL = new Float32Array(plan.size).fill(1.0);
    const dcR = new Float32Array(plan.size).fill(1.0);
    computeStereoRealFftPower(dcL, dcR, 0, plan, re, im, outMean, outPeak);
    expect(10 * Math.log10(outMean[0])).toBeCloseTo(0.0, 4);
    expect(10 * Math.log10(outPeak[0])).toBeCloseTo(0.0, 4);

    // Alternating Nyquist ±1.0 -> exact 0.0000 dBFS at bin N/2
    const nyqL = new Float32Array(plan.size);
    const nyqR = new Float32Array(plan.size);
    for (let i = 0; i < plan.size; i++) {
      const v = (i & 1) === 0 ? 1.0 : -1.0;
      nyqL[i] = v;
      nyqR[i] = -v;
    }
    computeStereoRealFftPower(nyqL, nyqR, 0, plan, re, im, outMean, outPeak);
    expect(10 * Math.log10(outMean[plan.halfSize])).toBeCloseTo(0.0, 4);
    expect(10 * Math.log10(outPeak[plan.halfSize])).toBeCloseTo(0.0, 4);

    // Backwards compatibility with callers passing length === halfSize (e.g. hiresAuditCore)
    const legacyMean = new Float64Array(plan.halfSize);
    const legacyPeak = new Float64Array(plan.halfSize);
    expect(() =>
      computeStereoRealFftPower(nyqL, nyqR, 0, plan, re, im, legacyMean, legacyPeak),
    ).not.toThrow();
  });

  // --- Ola 2: EM-057 ---
  it('[EM-057] sanitizes NaN and ±Infinity samples in extractDrBlocks, DrBlockStream, and computeDynamicRange', () => {
    const sr = 4000;
    const baseSignal = new Float32Array(sr * 9); // 3 blocks of 3 s
    for (let i = 0; i < baseSignal.length; i++) {
      baseSignal[i] = 0.5 * Math.sin((2 * Math.PI * 330 * i) / sr);
    }

    for (const corrupt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const corrupted = new Float32Array(baseSignal);
      corrupted[100] = corrupt; // block 0
      corrupted[sr * 3 + 50] = corrupt; // block 1

      const blocks = extractDrBlocks(corrupted, sr, 3);
      expect(blocks).toHaveLength(3);
      const dr = computeDynamicRange([blocks, blocks]);
      expect(Number.isFinite(dr.dr)).toBe(true);
      expect(Number.isFinite(dr.drExact)).toBe(true);
      expect(dr.dr).toBe(0);
      expect(dr.drExact).toBeLessThan(0.15);

      const stream = new DrBlockStream(sr, 3);
      stream.push(corrupted.subarray(0, sr * 5));
      stream.push(corrupted.subarray(sr * 5));
      const streamedBlocks = stream.finish();
      expect(streamedBlocks).toHaveLength(3);
      const drStream = computeDynamicRange([streamedBlocks]);
      expect(Number.isFinite(drStream.dr)).toBe(true);
      expect(Number.isFinite(drStream.drExact)).toBe(true);
      expect(drStream.drExact).toBeCloseTo(dr.drExact, 8);
    }

    // Defensive guard against direct non-finite DrBlock inputs
    const directRes = computeDynamicRange([
      [
        { rmsSq: Number.POSITIVE_INFINITY, peak: Number.POSITIVE_INFINITY },
        { rmsSq: 0.125, peak: 0.5 },
        { rmsSq: 0.125, peak: 0.5 },
      ],
    ]);
    expect(Number.isFinite(directRes.dr)).toBe(true);
    expect(Number.isFinite(directRes.drExact)).toBe(true);
  });

  // --- Ola 2: EM-059 & TM-046 ---
  it('[EM-059] matches ITU-R BS.1770-4 Table 1 and Table 2 at 48 kHz (<1e-12) and calibrates 997 Hz stereo to 0.000 ± 0.005 LUFS', () => {
    const { shelf, highpass } = computeKWeightingCoeffs(48000);

    // ITU-R BS.1770-4 Table 1 (Stage 1 pre-filter, 48 kHz)
    const table1 = {
      b0: 1.53512485958697,
      b1: -2.69169618940638,
      b2: 1.19839281085285,
      a1: -1.69065929318241,
      a2: 0.73248077421585,
    };
    // ITU-R BS.1770-4 Table 2 (Stage 2 RLB high-pass, 48 kHz)
    const table2 = {
      b0: 1.0,
      b1: -2.0,
      b2: 1.0,
      a1: -1.99004745483398,
      a2: 0.99007225036621,
    };

    const maxDiffT1 = Math.max(
      Math.abs(shelf.b0 - table1.b0),
      Math.abs(shelf.b1 - table1.b1),
      Math.abs(shelf.b2 - table1.b2),
      Math.abs(shelf.a1 - table1.a1),
      Math.abs(shelf.a2 - table1.a2),
    );
    const maxDiffT2 = Math.max(
      Math.abs(highpass.b0 - table2.b0),
      Math.abs(highpass.b1 - table2.b1),
      Math.abs(highpass.b2 - table2.b2),
      Math.abs(highpass.a1 - table2.a1),
      Math.abs(highpass.a2 - table2.a2),
    );
    expect(maxDiffT1).toBeLessThan(1e-12);
    expect(maxDiffT2).toBeLessThan(1e-12);

    // 997 Hz 0 dBFS stereo sine at 48 kHz must measure 0.000 ± 0.005 LUFS
    const sr = 48000;
    const sine997 = new Float32Array(sr * 2);
    for (let i = 0; i < sine997.length; i++) {
      sine997[i] = Math.sin((2 * Math.PI * 997 * i) / sr);
    }
    const meter48 = new EbuR128LoudnessStream(sr, 2);
    meter48.push([sine997, sine997]);
    expect(meter48.finish().integratedLufs!).toBeCloseTo(0.0, 2);

    // Standard hi-res rates (44.1..384 kHz) stay calibrated within ±0.01 LUFS without -0.0433 dB Stage 2 bias
    for (const rate of [44100, 96000, 192000]) {
      const s = new Float32Array(rate);
      for (let i = 0; i < s.length; i++) {
        s[i] = Math.sin((2 * Math.PI * 997 * i) / rate);
      }
      const m = new EbuR128LoudnessStream(rate, 2);
      m.push([s, s]);
      expect(Math.abs(m.finish().integratedLufs!)).toBeLessThan(0.01);
    }
  });

  // --- Ola 2: EM-104 ---
  it('[EM-104] returns -100 dBTP for non-finite inputs in linearToDbTp (consistent with linearToDb)', () => {
    expect(linearToDbTp(Number.POSITIVE_INFINITY)).toBe(-100);
    expect(linearToDbTp(Number.NEGATIVE_INFINITY)).toBe(-100);
    expect(linearToDbTp(Number.NaN)).toBe(-100);
    expect(linearToDbTp(0)).toBe(-100);
    expect(linearToDbTp(0.5)).toBeCloseTo(-6.0206, 3);
  });

  // --- Ola 2: EM-105 ---
  it('[EM-105] saturates +Infinity to max, handles inverted bounds in clamp/clamp01, and guards non-finite fs in computeKWeightingCoeffs', () => {
    expect(clamp(Number.POSITIVE_INFINITY, 2, 10)).toBe(10);
    expect(clamp(Number.NEGATIVE_INFINITY, 2, 10)).toBe(2);
    expect(clamp(Number.NaN, 2, 10)).toBe(2);
    expect(clamp(5, 10, 2)).toBe(5);
    expect(clamp(15, 10, 2)).toBe(10);
    expect(clamp(1, 10, 2)).toBe(2);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clamp01(Number.NaN)).toBe(0);

    const ref48 = computeKWeightingCoeffs(48000);
    for (const badFs of [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      0,
      -48000,
    ]) {
      const c = computeKWeightingCoeffs(badFs);
      expect(c.shelf.b0).toBeCloseTo(ref48.shelf.b0, 12);
      expect(c.highpass.a1).toBeCloseTo(ref48.highpass.a1, 12);
    }
  });

  // --- Ola 2: EM-106 ---
  it('[EM-106] rejects invalid FFT sizes with RangeError and isolates internal FFT tables from external mutations', () => {
    for (const badSize of [100, 0, -8, 131072, Number.NaN, 4096.5]) {
      expect(() => getAuditFftPlan(badSize as AuditFftSize)).toThrow(RangeError);
    }
    expect(() => fftInPlace(new Float64Array(100), new Float64Array(100))).toThrow(RangeError);

    // Mutating exported blackmanHarrisWindow or a returned plan's typed arrays must NOT corrupt FFT calls
    const plan = getAuditFftPlan(4096);
    const savedWin0 = blackmanHarrisWindow[0];
    const savedPlanWin0 = plan.window[0];
    const savedBitRev0 = plan.bitRev[0];
    const savedCos0 = plan.cosTable[0];
    const savedSin0 = plan.sinTable[0];
    try {
      blackmanHarrisWindow[0] = 999;
      plan.window[0] = 999;
      plan.bitRev[0] = 1234;
      plan.cosTable[0] = 999;
      plan.sinTable[0] = 999;

      const left = new Float32Array(4096);
      const right = new Float32Array(4096);
      for (let i = 0; i < 4096; i++) {
        const s = Math.sin((2 * Math.PI * 128 * i) / 4096);
        left[i] = s;
        right[i] = s;
      }
      const re = new Float64Array(4096);
      const im = new Float64Array(4096);
      const outMean = new Float64Array(2049);
      const outPeak = new Float64Array(2049);
      computeStereoRealFftPower(left, right, 0, plan, re, im, outMean, outPeak);
      expect(10 * Math.log10(outMean[128])).toBeCloseTo(0.0, 3);
      expect(10 * Math.log10(Math.max(1e-15, outMean[168]))).toBeLessThan(-90);
    } finally {
      blackmanHarrisWindow[0] = savedWin0;
      plan.window[0] = savedPlanWin0;
      plan.bitRev[0] = savedBitRev0;
      plan.cosTable[0] = savedCos0;
      plan.sinTable[0] = savedSin0;
    }
  });

  // --- Ola 3A: TM-015 ---
  it('[TM-015] preserves calibrated finite outputs across BiquadFilter, EbuR128LoudnessStream, computeDynamicRange, and True Peak under NaN/±Infinity injection', () => {
    const sr = 48000;
    const amp = Math.pow(10, -3 / 20); // -3.00 dBFS calibrated sine
    const base = new Float32Array(sr * 3);
    for (let i = 0; i < base.length; i++) {
      base[i] = amp * Math.sin((2 * Math.PI * 997 * i) / sr);
    }

    const poisoned = new Float32Array(base);
    poisoned[100] = Number.NaN;
    poisoned[1000] = Number.POSITIVE_INFINITY;
    poisoned[2000] = Number.NEGATIVE_INFINITY;

    // 1) measureChannelTruePeak (raw linear & linearToDbTp) + streaming variant
    const rawTp = measureChannelTruePeak(poisoned, 4);
    expect(Number.isFinite(rawTp)).toBe(true);
    expect(rawTp).toBeCloseTo(amp, 2);
    expect(linearToDbTp(rawTp)).toBeCloseTo(-3.0, 1);

    const tpState = createTruePeakState();
    const p1 = measureChannelTruePeakStreaming(poisoned.subarray(0, 1500), 4, tpState);
    const p2 = measureChannelTruePeakStreaming(poisoned.subarray(1500), 4, tpState);
    const streamTp = Math.max(p1, p2);
    expect(Number.isFinite(streamTp)).toBe(true);
    expect(linearToDbTp(streamTp)).toBeCloseTo(-3.0, 1);

    // 2) BiquadFilter.process
    const { shelf } = computeKWeightingCoeffs(sr);
    const bq = new BiquadFilter();
    bq.setCoeffs(shelf);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(Number.isFinite(bq.process(bad))).toBe(true);
    }
    expect(Number.isFinite(bq.process(amp))).toBe(true);

    // 3) EbuR128LoudnessStream
    const lufsMeter = new EbuR128LoudnessStream(sr, 2);
    lufsMeter.push([poisoned, poisoned]);
    const lufsRes = lufsMeter.finish();
    expect(lufsRes.integratedLufs).not.toBeNull();
    expect(Number.isFinite(lufsRes.integratedLufs!)).toBe(true);
    expect(lufsRes.integratedLufs!).toBeCloseTo(-3.0, 1);

    // 4) computeDynamicRange
    const blocks = extractDrBlocks(poisoned, sr, 3);
    const dr = computeDynamicRange([blocks, blocks]);
    expect(Number.isFinite(dr.dr)).toBe(true);
    expect(Number.isFinite(dr.drExact)).toBe(true);
    expect(dr.dr).toBe(0);
  });
});
