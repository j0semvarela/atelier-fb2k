import { describe, expect, it, vi } from 'vitest';
import {
  EbuR128LoudnessStream,
  createTruePeakState,
  linearToDbTp,
  measureChannelTruePeak,
  measureChannelTruePeakStreaming,
} from '@/utils/audioDsp';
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
    // Stereo 0 dBFS 1 kHz sine => exact BS.1770-4 analytical value +0.0067 LUFS (TM-045: ±0.05 LU band)
    expect(snap.momentaryLufs).toBeGreaterThan(-0.043);
    expect(snap.momentaryLufs).toBeLessThan(0.057);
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

  it('applies K-weighting immediately at 48 kHz (+4.0 ± 0.1 dB at 10 kHz vs 500 Hz) and across 8..384 kHz', () => {
    const measureLufs = (fs: number, freqHz: number): number => {
      const meters = new StudioAudioMeters(fs);
      const totalSamples = Math.round(fs * 0.8); // 8 x 100ms hops
      const chunk = Math.min(4096, Math.max(256, Math.round(fs * 0.02)));
      const buf = new Float32Array(chunk);
      let phase = 0;
      const step = (2 * Math.PI * freqHz) / fs;
      for (let off = 0; off < totalSamples; off += chunk) {
        const n = Math.min(chunk, totalSamples - off);
        const view = n === chunk ? buf : buf.subarray(0, n);
        for (let i = 0; i < n; i++) {
          view[i] = Math.sin(phase);
          phase += step;
        }
        meters.processPlanes([view, view], fs, off);
      }
      return meters.getSnapshot().momentaryLufs;
    };

    const lufs500 = measureLufs(48000, 500);
    const lufs1k = measureLufs(48000, 1000);
    const lufs10k = measureLufs(48000, 10000);
    // 10 kHz sits at +4.0 dB shelf relative to 500 Hz (~0 dB) and +3.34 dB above 1 kHz (+0.65 dB)
    expect(lufs10k - lufs500).toBeGreaterThan(3.9);
    expect(lufs10k - lufs500).toBeLessThan(4.1);
    expect(lufs10k - lufs1k).toBeGreaterThan(3.25);
    expect(lufs10k - lufs1k).toBeLessThan(3.45);

    // Low (8 kHz) and high (384 kHz) sample rates work cleanly without clamping 8 kHz to 22.05 kHz
    const lufs8k = measureLufs(8000, 3000);
    const lufs384k = measureLufs(384000, 10000);
    expect(lufs8k).toBeCloseTo(3.3239, 2);
    expect(lufs384k).toBeCloseTo(3.3499, 2);
  });

  it('matches EbuR128LoudnessStream across mono, stereo, 5.1 LFE, Center, and Surround', () => {
    const fs = 48000;
    const totalSamples = fs; // 1.0 s = 10 hops
    const makeSine = (hz: number) => {
      const buf = new Float32Array(totalSamples);
      for (let i = 0; i < totalSamples; i++) {
        buf[i] = Math.sin((2 * Math.PI * hz * i) / fs);
      }
      return buf;
    };
    const sine500 = makeSine(500);
    const sine80 = makeSine(80);
    const zero = new Float32Array(totalSamples);

    const runParity = (planes: Float32Array[]) => {
      const live = new StudioAudioMeters(fs);
      const offline = new EbuR128LoudnessStream(fs, planes.length);
      const step = 4800; // 100 ms hops
      for (let off = 0; off < totalSamples; off += step) {
        const chunkPlanes = planes.map((p) => p.subarray(off, off + step));
        live.processPlanes(chunkPlanes, fs, off);
        offline.push(chunkPlanes);
      }
      return {
        live: live.getSnapshot(),
        offline: offline.finish(),
      };
    };

    // 1) Mono (1 plane) -> exact BS.1770-4 analytical -3.6588 LUFS (never duplicated to stereo!)
    const mono = runParity([sine500]);
    expect(mono.live.momentaryLufs).toBeCloseTo(-3.6588, 2);
    expect(Math.abs(mono.live.momentaryLufs - mono.offline.integratedLufs!)).toBeLessThan(0.05);

    // 2) Stereo (2 planes) -> exact BS.1770-4 analytical -0.6485 LUFS
    const stereo = runParity([sine500, sine500]);
    expect(stereo.live.momentaryLufs).toBeCloseTo(-0.6485, 2);
    expect(Math.abs(stereo.live.momentaryLufs - stereo.offline.integratedLufs!)).toBeLessThan(0.05);

    // 3) 5.1 LFE-only (index 3) -> excluded (-70 LUFS / null)
    const lfe = runParity([zero, zero, zero, sine80, zero, zero]);
    expect(lfe.live.momentaryLufs).toBe(-70);
    expect(lfe.live.shortTermLufs).toBe(-70);
    expect(lfe.offline.integratedLufs).toBeNull();

    // 4) 5.1 Center-only (index 2, weight 1.0) -> exact BS.1770-4 analytical -3.6588 LUFS
    const center = runParity([zero, zero, sine500, zero, zero, zero]);
    expect(center.live.momentaryLufs).toBeCloseTo(-3.6588, 2);
    expect(Math.abs(center.live.momentaryLufs - center.offline.integratedLufs!)).toBeLessThan(0.05);

    // 5) 5.1 Surround-only (index 4, weight 1.41 => ITU-R BS.1770-4 reference +1.4922 dB over Center)
    const surround = runParity([zero, zero, zero, zero, sine500, zero]);
    expect(surround.live.momentaryLufs - center.live.momentaryLufs).toBeCloseTo(1.4922, 2);
    expect(Math.abs(surround.live.momentaryLufs - center.live.momentaryLufs - 1.4922)).toBeLessThan(
      0.005,
    );
    expect(Math.abs(surround.live.momentaryLufs - surround.offline.integratedLufs!)).toBeLessThan(
      0.05,
    );
  });

  it('keeps 3.0 s PSR (psrDb) coherent after 2.5 s of signal followed by 0.5 s of silence and tracks shortTermReady', () => {
    const fs = 48000;
    const meters = new StudioAudioMeters(fs);
    const hop = 4800; // 100 ms
    const quietTone = new Float32Array(hop);
    // Steady -12 dBFS bed with a brief 0 dBFS peak each hop -> ~12 dB PSR
    const bedAmp = Math.pow(10, -12 / 20);
    for (let i = 0; i < hop; i++) {
      quietTone[i] = bedAmp * Math.sin((2 * Math.PI * 500 * i) / fs);
    }
    quietTone[100] = 1.0;

    // 2.5 s (25 hops) of signal -> momentaryReady true, shortTermReady still false (< 3.0 s)
    for (let h = 0; h < 25; h++) {
      meters.processPlanes([quietTone, quietTone], fs, h * 100);
    }
    const duringSignal = meters.getSnapshot();
    expect(duringSignal.momentaryReady).toBe(true);
    expect(duringSignal.shortTermReady).toBe(false);
    expect(duringSignal.psrDb).toBeGreaterThan(10);

    // 0.5 s (5 hops) of digital silence -> reaches 3.0 s (shortTermReady true), PSR stays coherent
    const silence = new Float32Array(hop);
    for (let h = 0; h < 5; h++) {
      meters.processPlanes([silence, silence], fs, (25 + h) * 100);
    }
    const afterBriefSilence = meters.getSnapshot();
    expect(afterBriefSilence.shortTermReady).toBe(true);
    expect(afterBriefSilence.lTruePeakDb).toBeLessThan(-25);
    expect(afterBriefSilence.psrDb).toBeGreaterThan(10);
    expect(Math.abs(afterBriefSilence.psrDb - (duringSignal.psrDb + 0.79))).toBeLessThan(0.5);
  });

  it('matches audioDsp Kaiser-sinc True Peak within ±0.01 dB and switches to 2× oversampling at >= 176.4 kHz', () => {
    // 1) 48 kHz 4× streaming parity across multiple chunk seams
    const len = 4096;
    const sig48 = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      sig48[i] = 0.85 * Math.sin((Math.PI / 2) * i + Math.PI / 8);
    }
    // Inject seam overshoot straddling chunk boundary 1024
    sig48[1022] = 0.95;
    sig48[1023] = 0.95;
    sig48[1024] = -0.95;
    sig48[1025] = -0.95;

    const meters48 = new StudioAudioMeters(48000);
    const tpState = createTruePeakState();
    let refMax = 0;
    for (let off = 0; off < len; off += 1024) {
      const slice = sig48.subarray(off, off + 1024);
      meters48.processPlanes([slice, slice], 48000, off);
      refMax = Math.max(refMax, measureChannelTruePeakStreaming(slice, 4, tpState));
    }
    const refDb = linearToDbTp(refMax);
    expect(Math.abs(meters48.getSnapshot().maxTruePeakDb - refDb)).toBeLessThan(0.01);
    expect(meters48.getSnapshot().oversampleFactor).toBe(4);

    // 2) 176.4 kHz & 192 kHz report oversampleFactor === 2 and match 2× midpoint branch within ±0.01 dB
    const quarterShift = new Float32Array(2048);
    for (let i = 0; i < quarterShift.length; i++) {
      quarterShift[i] = Math.sin((Math.PI / 2) * i + Math.PI / 8);
    }
    const meters176 = new StudioAudioMeters(176400);
    meters176.processPlanes([quarterShift, quarterShift], 176400, 100);
    const ref2xDb = linearToDbTp(measureChannelTruePeak(quarterShift, 2));
    const ref4xDb = linearToDbTp(measureChannelTruePeak(quarterShift, 4));
    expect(meters176.getSnapshot().oversampleFactor).toBe(2);
    expect(Math.abs(meters176.getSnapshot().maxTruePeakDb - ref2xDb)).toBeLessThan(0.01);
    expect(ref4xDb - meters176.getSnapshot().maxTruePeakDb).toBeGreaterThan(0.4);

    const meters192 = new StudioAudioMeters(192000);
    expect(meters192.getSnapshot().oversampleFactor).toBe(2);

    // 3) Oversized burst (> 65536 frames, e.g. 0.8 s @ 192 kHz = 153600 frames) is processed completely without truncation
    const burstLen = 153_600; // 0.8 s @ 192 kHz (8 full 100 ms blocks)
    const burst = new Float32Array(burstLen);
    // Place an inter-sample clipping burst in the FIRST 256 samples (would have been discarded by old 65536 truncation!)
    const pattern = [0.99, 0.99, -0.99, -0.99];
    for (let i = 0; i < 256; i++) {
      burst[i] = pattern[i & 3];
    }
    // Fill remaining 153,344 samples with a steady -12 dBFS sine so loudness blocks stay active
    const amp = Math.pow(10, -12 / 20);
    for (let i = 256; i < burstLen; i++) {
      burst[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / 192000);
    }
    meters192.processPlanes([burst, burst], 192000, 500);
    const burstSnap = meters192.getSnapshot();
    expect(burstSnap.interSampleClip).toBe(true);
    expect(burstSnap.maxTruePeakDb).toBeGreaterThan(1.0);
    expect(burstSnap.momentaryReady).toBe(true);
    expect(burstSnap.shortTermReady).toBe(false);
    expect(burstSnap.momentaryLufs).toBeGreaterThan(-16);
    expect(burstSnap.momentaryLufs).toBeLessThan(-10);
  });

  it('resets both tpStates and K-weighting biquads on handleDiscontinuity() and breaks block contiguity', () => {
    const fs = 48000;
    const hop = 4800; // 100 ms

    // Part A: K-weighting biquad state + block contiguity reset
    const metersA = new StudioAudioMeters(fs);
    const loud = new Float32Array(hop);
    for (let i = 0; i < hop; i++) {
      loud[i] = Math.sin((2 * Math.PI * 1000 * i) / fs);
    }
    for (let h = 0; h < 6; h++) {
      metersA.processPlanes([loud, loud], fs, h * 100);
    }
    expect(metersA.getSnapshot().momentaryReady).toBe(true);
    expect(metersA.getSnapshot().momentaryLufs).toBeGreaterThan(-3);

    // Trigger discontinuity, then push 100 ms of pure silence
    metersA.handleDiscontinuity();
    expect(metersA.getSnapshot().momentaryReady).toBe(false);
    expect(metersA.getSnapshot().shortTermReady).toBe(false);
    expect(metersA.getSnapshot().momentaryLufs).toBe(-70);

    const silence = new Float32Array(hop);
    metersA.processPlanes([silence, silence], fs, 700);
    // Zero filter transient leakage from pre-discontinuity K-weighting biquads
    expect(metersA.getSnapshot().momentaryLufs).toBe(-70);
    expect(metersA.getSnapshot().momentaryReady).toBe(false);

    // Part B: True Peak overlap-save state reset prevents artificial cross-gap overshoot
    const chunk1 = new Float32Array(64).fill(0);
    chunk1[60] = 0.99;
    chunk1[61] = 0.99;
    chunk1[62] = 0.99;
    chunk1[63] = 0.99;

    const chunk2 = new Float32Array(64).fill(0);
    chunk2[0] = -0.99;
    chunk2[1] = -0.99;
    chunk2[2] = -0.99;
    chunk2[3] = -0.99;

    const contiguous = new StudioAudioMeters(fs);
    contiguous.processPlanes([chunk1, chunk1], fs, 100);
    contiguous.processPlanes([chunk2, chunk2], fs, 200);

    const discontinuous = new StudioAudioMeters(fs);
    discontinuous.processPlanes([chunk1, chunk1], fs, 100);
    discontinuous.handleDiscontinuity();
    discontinuous.processPlanes([chunk2, chunk2], fs, 200);

    // Contiguous stream sees the genuine inter-sample step overshoot across the boundary
    expect(contiguous.getSnapshot().maxTruePeakDb).toBeGreaterThan(0.5);
    // Discontinuous stream reset tpStates, so no artificial overshoot is fabricated across the gap
    expect(discontinuous.getSnapshot().maxTruePeakDb).toBeLessThan(0.2);
  });

  it('handles dynamic format changes, decayIdle, resetPeaks, resetAll, and empty planes cleanly', () => {
    const meters = new StudioAudioMeters(48000);
    // Empty planes or zero-length planes are safe no-ops
    meters.processPlanes([], 48000, 0);
    meters.processPlanes([new Float32Array(0)], 48000, 0);
    expect(meters.getSnapshot().momentaryLufs).toBe(-70);

    // Feed loud 48 kHz stereo audio (1.0 s)
    const hop48 = new Float32Array(4800);
    for (let i = 0; i < hop48.length; i++) {
      hop48[i] = Math.sin((2 * Math.PI * 1000 * i) / 48000);
    }
    for (let h = 0; h < 5; h++) {
      meters.processPlanes([hop48, hop48], 48000, h * 100);
    }
    expect(meters.getSnapshot().oversampleFactor).toBe(4);
    expect(meters.getSnapshot().momentaryReady).toBe(true);
    expect(meters.getSnapshot().clipped).toBe(true);

    // Decay when idle/paused drops live peaks and releases peak hold after 1200 ms
    const beforeDecay = meters.getSnapshot();
    meters.decayIdle(2500, false);
    const afterDecay = meters.getSnapshot();
    expect(afterDecay.lPeakDb).toBeLessThan(beforeDecay.lPeakDb);
    expect(afterDecay.rPeakDb).toBeLessThan(beforeDecay.rPeakDb);
    expect(afterDecay.lHoldDb).toBeLessThan(beforeDecay.lHoldDb);
    expect(afterDecay.rHoldDb).toBeLessThan(beforeDecay.rHoldDb);

    // Format change: sample rate 48 kHz -> 192 kHz & stereo -> mono triggers discontinuity + 2x True Peak
    const shortMono = new Float32Array(512).fill(0);
    meters.processPlanes([shortMono], 192000, 2600);
    expect(meters.getSnapshot().oversampleFactor).toBe(2);
    expect(meters.getSnapshot().momentaryReady).toBe(false);

    // resetPeaks clears latched peak/clip indicators; resetAll resets everything cleanly
    meters.resetPeaks();
    expect(meters.getSnapshot().clipped).toBe(false);
    expect(meters.getSnapshot().maxTruePeakDb).toBe(-100);

    meters.resetAll(44100);
    expect(meters.getSnapshot().oversampleFactor).toBe(4);
    expect(meters.getSnapshot().lPeakDb).toBe(-100);
    expect(meters.getSnapshot().momentaryLufs).toBe(-70);
  });

  // --- Ola 2: EM-009 ---
  it('[EM-009] recovers StudioAudioMeters Momentary and Short-Term LUFS cleanly after NaN or ±Infinity samples', () => {
    const fs = 48000;
    const hop = 4800; // 100 ms
    for (const corrupt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const meters = new StudioAudioMeters(fs);
      const poisonL = new Float32Array(64);
      const poisonR = new Float32Array(64);
      poisonL[0] = corrupt;
      poisonR[0] = corrupt;
      meters.processPlanes([poisonL, poisonR], fs, 0);

      // Follow with 3.0 s of 997 Hz 0 dBFS stereo sine
      let phase = 0;
      const step = (2 * Math.PI * 997) / fs;
      const buf = new Float32Array(hop);
      for (let h = 0; h < 30; h++) {
        for (let i = 0; i < hop; i++) {
          buf[i] = Math.sin(phase);
          phase += step;
        }
        meters.processPlanes([buf, buf], fs, (h + 1) * 100);
      }

      const snap = meters.getSnapshot();
      expect(snap.momentaryLufs).toBeCloseTo(0.0, 2);
      expect(snap.shortTermLufs).toBeCloseTo(0.0, 2);
    }
  });

  // --- Ola 2: EM-056 & TM-045 ---
  it('[EM-056 / TM-045] keeps peak, RMS, True Peak, and phase correlation ballistics invariant to chunk size (256 vs 4096) and sample rate (44.1 vs 192 kHz)', () => {
    const runSignal = (
      fs: number,
      chunkSize: number,
      toneSec: number,
      silenceSec: number,
      invertRight = false,
    ) => {
      const meters = new StudioAudioMeters(fs);
      const toneFrames = Math.round(fs * toneSec);
      const silFrames = Math.round(fs * silenceSec);
      const total = toneFrames + silFrames;
      const left = new Float32Array(total);
      const right = new Float32Array(total);
      for (let i = 0; i < toneFrames; i++) {
        const s = Math.sin((2 * Math.PI * 1000 * i) / fs);
        left[i] = s;
        right[i] = invertRight ? -s : s;
      }
      for (let off = 0; off < total; off += chunkSize) {
        const end = Math.min(total, off + chunkSize);
        meters.processPlanes(
          [left.subarray(off, end), right.subarray(off, end)],
          fs,
          (off / fs) * 1000,
        );
      }
      return meters.getSnapshot();
    };

    // 1) Chunk-size invariance at 48 kHz: 256 vs 4096 frames (0.3 s tone + 0.15 s silence)
    const snap256 = runSignal(48000, 256, 0.3, 0.15);
    const snap4096 = runSignal(48000, 4096, 0.3, 0.15);
    expect(Math.abs(snap256.lPeakDb - snap4096.lPeakDb)).toBeLessThan(1.5);
    expect(Math.abs(snap256.lRmsDb - snap4096.lRmsDb)).toBeLessThan(1.5);
    expect(Math.abs(snap256.lTruePeakDb - snap4096.lTruePeakDb)).toBeLessThan(2.5);

    // Phase correlation convergence on 0.12 s inverted stereo tone (256 vs 4096 frames)
    const corr256 = runSignal(48000, 256, 0.12, 0, true);
    const corr4096 = runSignal(48000, 4096, 0.12, 0, true);
    expect(Math.abs(corr256.phaseCorrelation - corr4096.phaseCorrelation)).toBeLessThan(0.05);

    // 2) Sample-rate invariance: 44.1 kHz vs 192 kHz with identical 1024-frame chunks over equal physical time
    const snap44 = runSignal(44100, 1024, 0.3, 0.15);
    const snap192 = runSignal(192000, 1024, 0.3, 0.15);
    expect(Math.abs(snap44.lPeakDb - snap192.lPeakDb)).toBeLessThan(1.5);
    expect(Math.abs(snap44.lRmsDb - snap192.lRmsDb)).toBeLessThan(1.5);
    expect(Math.abs(snap44.lTruePeakDb - snap192.lTruePeakDb)).toBeLessThan(2.5);
  });

  // --- Ola 2: EM-058 ---
  it('[EM-058] performs zero Float32Array.prototype.subarray allocations on the processPlanes streaming hot path', () => {
    const fs = 48000;
    const meters = new StudioAudioMeters(fs);
    const len = 6000; // Crosses 100 ms (4800-sample) hop boundary to exercise multi-segment hot path
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const s = 0.7 * Math.sin((2 * Math.PI * 1000 * i) / fs);
      left[i] = s;
      right[i] = s;
    }
    const planes = [left, right];

    // Warm up channel state allocation before measuring hot path
    meters.processPlanes(planes, fs, 0);

    const subarraySpy = vi.spyOn(Float32Array.prototype, 'subarray');
    try {
      meters.processPlanes(planes, fs, 125);
      meters.processPlanes(planes, fs, 250);
      expect(subarraySpy).toHaveBeenCalledTimes(0);
    } finally {
      subarraySpy.mockRestore();
    }
  });

  // --- Ola 2: EM-104 ---
  it('[EM-104] excludes LFE from 5.1/7.1 psrDb True Peak ring while preserving global maxTruePeakDb', () => {
    const fs = 48000;
    const hop = 4800; // 100 ms
    const ampLr = Math.pow(10, -12 / 20);
    const lr = new Float32Array(hop);
    const lfe = new Float32Array(hop);
    const zero = new Float32Array(hop);
    for (let i = 0; i < hop; i++) {
      lr[i] = ampLr * Math.sin((2 * Math.PI * 1000 * i) / fs);
      lfe[i] = Math.sin((2 * Math.PI * 60 * i) / fs); // 0 dBFS LFE
    }

    const metersWithLfe = new StudioAudioMeters(fs);
    const metersNoLfe = new StudioAudioMeters(fs);
    for (let h = 0; h < 30; h++) {
      metersWithLfe.processPlanes([lr, lr, zero, lfe, zero, zero], fs, h * 100);
      metersNoLfe.processPlanes([lr, lr, zero, zero, zero, zero], fs, h * 100);
    }

    const snapWithLfe = metersWithLfe.getSnapshot();
    const snapNoLfe = metersNoLfe.getSnapshot();
    expect(snapWithLfe.shortTermLufs).toBeCloseTo(snapNoLfe.shortTermLufs, 4);
    expect(snapWithLfe.psrDb).toBeCloseTo(snapNoLfe.psrDb, 2);
    expect(snapWithLfe.maxTruePeakDb).toBeGreaterThan(-0.2);
  });

  // --- Ola 2: EM-105 ---
  it('[EM-105] falls back safely to 48000 Hz when constructed or configured with non-finite sampleRate (Infinity/NaN)', () => {
    const meters = new StudioAudioMeters(Number.POSITIVE_INFINITY);
    meters.configureSampleRate(Number.POSITIVE_INFINITY);
    const hop = 4800;
    const sine = new Float32Array(hop);
    for (let i = 0; i < hop; i++) {
      sine[i] = Math.sin((2 * Math.PI * 997 * i) / 48000);
    }
    for (let h = 0; h < 6; h++) {
      meters.processPlanes([sine, sine], Number.POSITIVE_INFINITY, h * 100);
    }
    const snap = meters.getSnapshot();
    expect(snap.momentaryReady).toBe(true);
    expect(Number.isFinite(snap.momentaryLufs)).toBe(true);
    expect(snap.momentaryLufs).toBeCloseTo(0.0, 2);
  });

  // --- Ola 2: EM-107 ---
  it('[EM-107] exposes BS.1770-4 channelLayoutAssumption in StudioMeterSnapshot for 4ch and 5ch layouts', () => {
    const fs = 48000;
    const buf = new Float32Array(256);

    const m2 = new StudioAudioMeters(fs);
    m2.processPlanes([buf, buf], fs, 0);
    expect(m2.getSnapshot().channelLayoutAssumption).toBeNull();

    const m4 = new StudioAudioMeters(fs);
    m4.processPlanes([buf, buf, buf, buf], fs, 0);
    expect(m4.getSnapshot().channelLayoutAssumption).toMatch(/4\.0 Quad.*dwChannelMask/i);

    const m5 = new StudioAudioMeters(fs);
    m5.processPlanes([buf, buf, buf, buf, buf], fs, 0);
    expect(m5.getSnapshot().channelLayoutAssumption).toMatch(/5\.0.*dwChannelMask/i);

    const m6 = new StudioAudioMeters(fs);
    m6.processPlanes([buf, buf, buf, buf, buf, buf], fs, 0);
    expect(m6.getSnapshot().channelLayoutAssumption).toBeNull();
  });
});
