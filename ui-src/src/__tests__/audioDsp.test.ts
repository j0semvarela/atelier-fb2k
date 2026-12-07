import { describe, expect, it } from 'vitest';
import {
  AUDIT_FFT_MAG_SCALE,
  AUDIT_FFT_SIZE,
  AUDIT_HALF_FFT,
  DrBlockStream,
  STUDIO_TONAL_TARGET_DB,
  accumulateBitDepthStats,
  blackmanHarrisWindow,
  classifyEffectiveBitDepth,
  computeDynamicRange,
  computeTonalBalance,
  createBitDepthStats,
  createTruePeakState,
  extractDrBlocks,
  fftInPlace,
  integrateBandPower,
  linearToDbTp,
  measureChannelTruePeak,
  measureChannelTruePeakStreaming,
} from '@/utils/audioDsp';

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
    expect(peakDb).toBeCloseTo(0, 1);

    // Periodic 4-term Blackman-Harris + Float64 FFT sidelobes well away from main lobe must be < -90 dB
    const farBinDb = 10 * Math.log10(Math.max(1e-15, meanMagSq[targetBin + 40]));
    expect(farBinDb).toBeLessThan(-90);

    // Parseval integrated band power around the sine must match A^2 / 2 = -3.0103 dBFS
    const bandPwr = integrateBandPower(meanMagSq, binHz, 1000, 2000);
    const bandRmsDb = 10 * Math.log10(bandPwr);
    expect(bandRmsDb).toBeCloseTo(-3.0103, 1);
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

  it('distinguishes active 24-bit PCM from 16-bit and 20-bit zero-padded containers', () => {
    const n = 8192;

    // 16-bit quantized signal inside 24-bit container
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

    // 20-bit quantized signal inside 24-bit container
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

    // Active 24-bit PCM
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

    // Standard 16-bit and 32-bit float containers report null (not 24-bit integer PCM)
    expect(classifyEffectiveBitDepth(s16, 16).effectiveBits).toBeNull();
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

  it('produces flat studio-calibrated tonal balance on reference spectra even at 192 kHz', () => {
    const bandTarget = (hz: number): number => {
      if (hz < 60) return STUDIO_TONAL_TARGET_DB[0];
      if (hz < 250) return STUDIO_TONAL_TARGET_DB[1];
      if (hz < 2000) return STUDIO_TONAL_TARGET_DB[2];
      if (hz < 8000) return STUDIO_TONAL_TARGET_DB[3];
      return STUDIO_TONAL_TARGET_DB[4];
    };

    for (const sr of [44100, 192000]) {
      const binHz = sr / AUDIT_FFT_SIZE;
      const studioMagSq = new Float64Array(AUDIT_HALF_FFT);
      for (let b = 1; b < AUDIT_HALF_FFT; b++) {
        const hz = b * binHz;
        studioMagSq[b] = (1e-3 / b) * Math.pow(10, bandTarget(hz) / 10);
      }

      const bands = computeTonalBalance(studioMagSq, binHz, sr / 2);
      expect(bands).toHaveLength(5);
      for (const band of bands) {
        expect(Math.abs(band.tiltDb)).toBeLessThan(1.0);
        expect(band.norm).toBeGreaterThan(0.49);
        expect(band.norm).toBeLessThan(0.61);
      }
    }

    // Bass-boosted spectrum must clearly separate Sub/Bass from Air
    const sr = 48000;
    const binHz = sr / AUDIT_FFT_SIZE;
    const warmMagSq = new Float64Array(AUDIT_HALF_FFT);
    for (let b = 1; b < AUDIT_HALF_FFT; b++) {
      const hz = b * binHz;
      const tilt = hz < 250 ? 6 : hz > 8000 ? 0.05 : 1;
      warmMagSq[b] = (1e-3 / b) * tilt;
    }
    const warmBands = computeTonalBalance(warmMagSq, binHz, sr / 2);
    expect(warmBands[0].tiltDb).toBeGreaterThan(warmBands[4].tiltDb + 10);
    expect(warmBands[0].norm).toBeGreaterThan(warmBands[4].norm + 0.35);
  });
});
