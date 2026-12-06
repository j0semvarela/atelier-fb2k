import { describe, expect, it } from 'vitest';
import { StudioAudioMeters } from '@/utils/audioMeters';

describe('StudioAudioMeters', () => {
  it('measures 1 kHz 0 dBFS stereo sine wave loudness, peak, RMS, and phase accurately', () => {
    const fs = 48000;
    const meters = new StudioAudioMeters(fs);
    const totalSamples = fs; // 1.0 second (10 EBU R128 100ms blocks)
    const blockSize = 1024;
    const left = new Float32Array(blockSize);
    const right = new Float32Array(blockSize);

    let phase = 0;
    const step = (2 * Math.PI * 1000) / fs;
    for (let offset = 0; offset < totalSamples; offset += blockSize) {
      for (let i = 0; i < blockSize; i++) {
        const s = Math.sin(phase);
        phase += step;
        left[i] = s;
        right[i] = s;
      }
      meters.processBlock(left, right, fs, offset);
    }

    const snap = meters.getSnapshot();
    expect(snap.lPeakDb).toBeGreaterThan(-0.15);
    expect(snap.lPeakDb).toBeLessThanOrEqual(0.05);
    expect(snap.lRmsDb).toBeGreaterThan(-3.3);
    expect(snap.lRmsDb).toBeLessThan(-2.7);
    // Stereo 0 dBFS 1 kHz sine => K-weighted sum ~1.0 => -0.691 LUFS (+ slight shelf boost at 1kHz)
    expect(snap.momentaryLufs).toBeGreaterThan(-1.5);
    expect(snap.momentaryLufs).toBeLessThan(0.5);
    expect(snap.phaseCorrelation).toBeGreaterThan(0.95);
  });

  it('detects inter-sample True Peak overshoot (+3 dBTP) on Fs/4 shifted waveform', () => {
    const fs = 48000;
    const meters = new StudioAudioMeters(fs);
    const n = 2048;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    // Classic worst-case inter-sample peak test signal: +1, +1, -1, -1 (0 dBFS sample peak, ~+3 dBTP true peak)
    const pattern = [0.99, 0.99, -0.99, -0.99];
    for (let i = 0; i < n; i++) {
      const v = pattern[i & 3];
      left[i] = v;
      right[i] = v;
    }

    meters.processBlock(left, right, fs, 1000);
    const snap = meters.getSnapshot();
    expect(snap.interSampleClip).toBe(true);
    expect(snap.maxTruePeakDb).toBeGreaterThan(1.5);
  });

  it('detects out-of-phase inverted stereo signal (correlation -> -1.0)', () => {
    const fs = 48000;
    const meters = new StudioAudioMeters(fs);
    const n = 1024;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let b = 0; b < 25; b++) {
      for (let i = 0; i < n; i++) {
        const s = 0.5 * Math.sin((2 * Math.PI * 440 * (b * n + i)) / fs);
        left[i] = s;
        right[i] = -s;
      }
      meters.processBlock(left, right, fs, b * 20);
    }

    const snap = meters.getSnapshot();
    expect(snap.phaseCorrelation).toBeLessThan(-0.95);
  });
});
