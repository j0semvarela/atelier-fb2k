import { describe, expect, it } from 'vitest';
import { AUDIT_FFT_SIZE, AUDIT_HALF_FFT, fftInPlace } from '@/utils/audioDsp';
import { auditPcmWindows, type PcmAuditWindow } from '@/utils/hiresAudit';

/** Deterministic PRNG (Mulberry32) so synthetic audio tests are 100% reproducible. */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Synthesizes a multi-block real PCM buffer with an exact target spectral amplitude
 * profile `binDb(hz)` (in dBFS per FFT bin) via Hermitian IFFT + Hann overlap-add.
 */
function synthesizeSpectrum(
  sampleRate: number,
  blocks: number,
  binDb: (hz: number) => number,
  seed = 42,
): Float32Array {
  const rng = makeRng(seed);
  const hop = AUDIT_FFT_SIZE >> 1;
  const totalLen = blocks * hop + AUDIT_FFT_SIZE;
  const out = new Float32Array(totalLen);
  const re = new Float32Array(AUDIT_FFT_SIZE);
  const im = new Float32Array(AUDIT_FFT_SIZE);
  const binHz = sampleRate / AUDIT_FFT_SIZE;

  for (let blk = 0; blk < blocks; blk++) {
    re.fill(0);
    im.fill(0);

    for (let b = 1; b < AUDIT_HALF_FFT; b++) {
      const db = binDb(b * binHz);
      if (db <= -130) continue;
      // Scale so a single-bin sine of 0 dB has amplitude ~1 in time domain
      const amp = Math.pow(10, db / 20) * (AUDIT_FFT_SIZE * 0.5);
      const phase = rng() * Math.PI * 2;
      const cr = amp * Math.cos(phase);
      const ci = amp * Math.sin(phase);
      re[b] = cr;
      im[b] = -ci; // Conjugate for IFFT via forward fftInPlace
      re[AUDIT_FFT_SIZE - b] = cr;
      im[AUDIT_FFT_SIZE - b] = ci;
    }

    fftInPlace(re, im);

    const base = blk * hop;
    const invN = 1 / AUDIT_FFT_SIZE;
    for (let i = 0; i < AUDIT_FFT_SIZE; i++) {
      // Periodic Hann synthesis window (sums to 1.0 with 50% overlap)
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / AUDIT_FFT_SIZE));
      out[base + i] += re[i] * invN * w;
    }
  }

  return out;
}

function makeStereoWindows(
  sampleRate: number,
  left: Float32Array,
  right: Float32Array = left,
): PcmAuditWindow[] {
  return [
    { label: 'Intro', startSec: 15, endSec: 18.2, sampleRate, channels: [left, right] },
    { label: 'Mid', startSec: 90, endSec: 93.2, sampleRate, channels: [left, right] },
    { label: 'Late', startSec: 150, endSec: 153.2, sampleRate, channels: [left, right] },
  ];
}

describe('hiresAudit — forensic spectral classifier', () => {
  it('verifies clean 44.1 kHz lossless audio with full audible reach', () => {
    const sr = 44100;
    const pcm = synthesizeSpectrum(sr, 6, (hz) => {
      if (hz < 30) return -120;
      if (hz > 21200) return -115;
      // Natural musical slope (~-6 dB/oct, matching real pop/rock masters) reaching ~20.5 kHz smoothly
      return -34 - 6 * Math.log2(Math.max(1, hz / 100));
    });

    const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'FLAC',
      durationSec: 210,
      containerBitDepth: 16,
    });

    expect(report.verdict).toBe('clean-lossless');
    expect(report.verdictTitle).toBe('Full-Band Spectrum (No Brickwall Cutoff)');
    expect(report.truePeakOversample).toBe(4);
    expect(report.brickwallCutoffHz).toBeNull();
    expect(report.ceilingHz).toBeGreaterThan(18500);
    expect(report.specRows).toBe(256);
    expect(report.fullPeakBinsDb.length).toBe(AUDIT_HALF_FFT);
    expect(report.passages).toHaveLength(3);
  });

  it('flags a 16 kHz MP3 brickwall transcoded into 44.1 kHz FLAC', () => {
    const sr = 44100;
    const pcm = synthesizeSpectrum(sr, 6, (hz) => {
      if (hz < 30) return -120;
      if (hz >= 16000) return -118; // Hard MP3 128k brickwall shelf
      return -34 - 7 * Math.log2(Math.max(1, hz / 100));
    });

    const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'FLAC',
      durationSec: 200,
    });

    expect(report.verdict).toBe('suspected-transcode');
    expect(report.verdictTitle).toMatch(/^Sharp Cutoff Pattern \(~\d+\.\d+\u00A0kHz\)$/);
    expect(report.brickwallCutoffHz).not.toBeNull();
    expect(report.brickwallCutoffHz!).toBeGreaterThan(15000);
    expect(report.brickwallCutoffHz!).toBeLessThan(17000);
  });

  it('detects 44.1->96 kHz band-limiting and catches a 29 kHz narrowband tone even with a -118 dB Nyquist tail', () => {
    const sr = 96000;
    // Models Vivid Light: 44.1 kHz brickwall, -104 dB floor around 24-38 kHz, dropping to -118 dB at 42-48 kHz
    const base = synthesizeSpectrum(sr, 8, (hz) => {
      if (hz < 30) return -120;
      if (hz >= 41000) return -118;
      if (hz >= 22050) return -104;
      return -35 - 6 * Math.log2(Math.max(1, hz / 100));
    });

    // Inject a persistent narrowband 29 kHz tone (-82 dB, +22 dB above its -104 dB flanks)
    const toneAmp = Math.pow(10, -82 / 20);
    const withTone = new Float32Array(base.length);
    for (let i = 0; i < base.length; i++) {
      withTone[i] = base[i] + toneAmp * Math.sin((2 * Math.PI * 29000 * i) / sr);
    }

    const report = auditPcmWindows(makeStereoWindows(sr, withTone), {
      codec: 'FLAC',
      durationSec: 240,
      containerBitDepth: 24,
    });

    expect(report.verdict).toBe('upsampled');
    expect(report.verdictTitle).toMatch(/^Band-Limited Above ~22\.1\u00A0kHz$/);
    expect(report.brickwallCutoffHz).toBe(22050);
    expect(report.spuriousToneHz).not.toBeNull();
    expect(report.spuriousToneHz!).toBeGreaterThan(28500);
    expect(report.spuriousToneHz!).toBeLessThan(29500);
    expect(report.ceilingHz).toBeLessThan(23000);
    expect(report.verdictDetail).toContain('Narrowband Tone');
    expect(report.verdictDetail).toContain('\u00A0kHz');
  });

  it('observes ultrasonic roll-off at 96 kHz and 192 kHz without false band-limiting flags and reports truePeakOversample', () => {
    // Models analog tape / studio masters (Juna 24/96, Shine On 24/192): smooth rolloff past 22.05 kHz
    for (const sr of [96000, 192000]) {
      const pcm = synthesizeSpectrum(sr, 8, (hz) => {
        if (hz < 30) return -120;
        const base = -34 - 5.5 * Math.log2(Math.max(1, hz / 100));
        // Gentle analog roll-off above 22 kHz (NO sharp brickwall cliff!)
        const extraRoll = hz > 22000 ? -((hz - 22000) / 1000) * 1.15 : 0;
        return Math.max(-112, base + extraRoll);
      });

      const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
        codec: 'FLAC',
        durationSec: 360,
        containerBitDepth: 24,
      });

      expect(report.verdict).toBe('authentic-hires');
      expect(report.verdictTitle).toBe('Ultrasonic Content Observed');
      expect(report.truePeakOversample).toBe(sr >= 176400 ? 2 : 4);
      expect(report.brickwallCutoffHz).toBeNull();
      expect(report.ceilingHz).toBeGreaterThan(24000);
    }
  }, 15_000);

  it('identifies rising ultrasonic noise floor consistent with sigma-delta shaping above 30 kHz', () => {
    const sr = 96000;
    const pcm = synthesizeSpectrum(sr, 8, (hz) => {
      if (hz < 30) return -120;
      if (hz <= 26000) {
        return -38 - 9 * Math.log2(Math.max(1, hz / 100));
      }
      // Rising sigma-delta noise shaping from 28 kHz upward to -68 dB at 45 kHz
      const frac = Math.min(1, (hz - 26000) / 18000);
      return -104 + frac * 36;
    });

    const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'DSF',
      durationSec: 220,
    });

    expect(report.isDsdNoiseShaped).toBe(true);
    expect(report.verdict).toBe('dsd-noise-shaped');
    expect(report.verdictTitle).toBe('Rising Ultrasonic Noise Floor');
  });

  it('preserves anti-phase stereo ultrasonic content and flags 16-bit zero-padded 24-bit containers', () => {
    const sr = 96000;
    const monoBody = synthesizeSpectrum(
      sr,
      8,
      (hz) => {
        if (hz < 30 || hz > 20000) return -120;
        return -36 - 8 * Math.log2(Math.max(1, hz / 100));
      },
      101,
    );

    // Pure anti-phase ultrasonic harmonics (L = +u, R = -u) — would cancel to zero under mono downmix!
    const ultra = synthesizeSpectrum(
      sr,
      8,
      (hz) => {
        if (hz < 20000 || hz > 34000) return -120;
        return -76;
      },
      202,
    );

    const left = new Float32Array(monoBody.length);
    const right = new Float32Array(monoBody.length);
    for (let i = 0; i < monoBody.length; i++) {
      // Quantize strictly to 16-bit grid inside a 24-bit container
      left[i] = Math.round((monoBody[i] + ultra[i]) * 32768) / 32768;
      right[i] = Math.round((monoBody[i] - ultra[i]) * 32768) / 32768;
    }

    const report = auditPcmWindows(makeStereoWindows(sr, left, right), {
      codec: 'FLAC',
      durationSec: 180,
      containerBitDepth: 24,
    });

    expect(report.verdict).toBe('authentic-hires');
    expect(report.ceilingHz).toBeGreaterThan(28000);
    expect(report.effectiveBitDepth).toBe(16);
    expect(report.isZeroPaddedBitDepth).toBe(true);
  });

  it('classifies compressed codecs directly as Lossy Codec Container and honors $info(encoding)', () => {
    const sr = 44100;
    const pcm = synthesizeSpectrum(sr, 4, (hz) => (hz > 17000 ? -118 : -40));
    const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'MP3',
      durationSec: 180,
    });
    expect(report.verdict).toBe('lossy-source');
    expect(report.verdictTitle).toBe('Lossy Codec Container');
    expect(report.verdictDetail).toContain('MP3');
    expect(report.fftSize).toBe(4096);

    // Hybrid codec with explicit lossy $info(encoding) -> lossy-source even though WavPack is normally lossless
    const lossyWv = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'WavPack',
      encoding: 'lossy',
      durationSec: 180,
    });
    expect(lossyWv.verdict).toBe('lossy-source');
    expect(lossyWv.verdictTitle).toBe('Lossy Codec Container');

    // Ambiguous container codec with explicit lossless $info(encoding) -> lossless spectral path
    const cleanPcm = synthesizeSpectrum(sr, 4, (hz) =>
      hz < 30 ? -120 : -34 - 6 * Math.log2(Math.max(1, hz / 100)),
    );
    const losslessM4a = auditPcmWindows(makeStereoWindows(sr, cleanPcm), {
      codec: 'M4A',
      encoding: 'lossless',
      durationSec: 180,
    });
    expect(losslessM4a.verdict).toBe('clean-lossless');
    expect(losslessM4a.verdictTitle).toBe('Full-Band Spectrum (No Brickwall Cutoff)');
  });

  it('scales FFT size adaptively across 44.1 / 96 / 192 / 384 kHz and measures EBU R128 LUFS + LRA', () => {
    // 96 kHz -> 8192-pt FFT (4096 bins)
    const pcm96 = synthesizeSpectrum(96000, 8, (hz) => (hz < 30 ? -120 : -40));
    const rep96 = auditPcmWindows(makeStereoWindows(96000, pcm96), {
      codec: 'FLAC',
      durationSec: 180,
    });
    expect(rep96.fftSize).toBe(8192);
    expect(rep96.fullPeakBinsDb.length).toBe(4096);
    expect(rep96.loudnessIsEstimated).toBe(true);

    // 192 kHz -> 16384-pt FFT (8192 bins)
    const pcm192 = synthesizeSpectrum(192000, 8, (hz) => (hz < 30 ? -120 : -40));
    const rep192 = auditPcmWindows(makeStereoWindows(192000, pcm192), {
      codec: 'FLAC',
      durationSec: 180,
    });
    expect(rep192.fftSize).toBe(16384);
    expect(rep192.fullPeakBinsDb.length).toBe(8192);

    // 384 kHz -> 16384-pt FFT (8192 bins)
    const pcm384 = synthesizeSpectrum(384000, 8, (hz) => (hz < 30 ? -120 : -45));
    const rep384 = auditPcmWindows(makeStereoWindows(384000, pcm384), {
      codec: 'FLAC',
      durationSec: 120,
    });
    expect(rep384.fftSize).toBe(16384);
    expect(rep384.fullPeakBinsDb.length).toBe(8192);
    expect(rep384.nyquist).toBe(192000);

    // Full Track EBU R128 LUFS & LRA on calibrated 4 s stereo 1 kHz sine at -12 dBFS
    const sr = 48000;
    const amp = Math.pow(10, -12 / 20);
    const fullSine = new Float32Array(sr * 4);
    for (let i = 0; i < fullSine.length; i++) {
      fullSine[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const fullRep = auditPcmWindows(
      [
        {
          label: 'Full Track',
          startSec: 0,
          endSec: 4,
          sampleRate: sr,
          channels: [fullSine, fullSine],
        },
      ],
      { codec: 'FLAC', mode: 'full', durationSec: 4 },
    );
    expect(fullRep.fftSize).toBe(4096);
    expect(fullRep.loudnessIsEstimated).toBe(false);
    expect(fullRep.integratedLufs).not.toBeNull();
    expect(fullRep.integratedLufs!).toBeCloseTo(-11.9933, 2);
    expect(fullRep.loudnessRangeLu).not.toBeNull();
    expect(fullRep.loudnessRangeLu!).toBeLessThan(0.2);
  }, 15_000);

  it('handles 5.1 multichannel, pure digital silence, and ultra-short (<4096 sample) tracks safely', () => {
    const sr = 48000;

    // 1) 5.1 surround (6 channels): LFE channel must not trigger Loudness; mono/stereo FFT + DR stay finite
    const tone = new Float32Array(sr * 1);
    const zero = new Float32Array(sr * 1);
    for (let i = 0; i < tone.length; i++) {
      tone[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const rep51 = auditPcmWindows(
      [
        {
          label: 'Full Track',
          startSec: 0,
          endSec: 1,
          sampleRate: sr,
          channels: [tone, tone, zero, tone, zero, zero],
        },
      ],
      { codec: 'FLAC', mode: 'full', durationSec: 1 },
    );
    expect(rep51.channels).toBe(6);
    expect(rep51.integratedLufs).not.toBeNull();
    expect(Number.isFinite(rep51.truePeakDb)).toBe(true);

    // 2) Pure digital silence (mono) -> null LUFS, 0 Hz ceiling, no NaNs
    const silent = new Float32Array(sr * 1);
    const repSilent = auditPcmWindows(
      [{ label: 'Full Track', startSec: 0, endSec: 1, sampleRate: sr, channels: [silent] }],
      { codec: 'FLAC', mode: 'full', durationSec: 1 },
    );
    expect(repSilent.channels).toBe(1);
    expect(repSilent.integratedLufs).toBeNull();
    expect(repSilent.loudnessRangeLu).toBeNull();
    expect(repSilent.ceilingHz).toBe(0);
    expect(repSilent.truePeakDb).toBe(-100);

    // 3) Ultra-short tracks: 1024 samples uses 1024-pt FFT; < 1024 samples falls back safely without crashing
    const tiny = new Float32Array(1024);
    for (let i = 0; i < tiny.length; i++) tiny[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const repTiny = auditPcmWindows(
      [{ label: 'Short', startSec: 0, endSec: 0.02, sampleRate: sr, channels: [tiny, tiny] }],
      { codec: 'FLAC', mode: 'quick', durationSec: 0.02 },
    );
    expect(repTiny.fftSize).toBe(1024);
    expect(Number.isFinite(repTiny.truePeakDb)).toBe(true);
    expect(repTiny.integratedLufs).toBeNull();

    const micro = new Float32Array(512);
    for (let i = 0; i < micro.length; i++) micro[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const repMicro = auditPcmWindows(
      [{ label: 'Micro', startSec: 0, endSec: 0.01, sampleRate: sr, channels: [micro, micro] }],
      { codec: 'FLAC', mode: 'quick', durationSec: 0.01 },
    );
    expect(repMicro.fftSize).toBe(4096);
    expect(Number.isFinite(repMicro.truePeakDb)).toBe(true);
  });

  it('analyzes all 5.1 channels for FFT & bit-depth: ultrasonic + 24-bit only in Center detects authentic-hires & 24-bit', () => {
    const sr = 96000;
    const centerRaw = synthesizeSpectrum(
      sr,
      8,
      (hz) => {
        if (hz < 30) return -120;
        if (hz > 36000) return -114;
        // Authentic organic broadband musical + ultrasonic content reaching ~32 kHz
        const base = -34 - 5.2 * Math.log2(Math.max(1, hz / 100));
        const extra = hz > 22000 ? -((hz - 22000) / 1000) * 1.0 : 0;
        return Math.max(-108, base + extra);
      },
      777,
    );

    // Ensure active 24-bit LSBs on Center while L, R, LFE, Ls, Rs remain silent
    const center24 = new Float32Array(centerRaw.length);
    for (let i = 0; i < centerRaw.length; i++) {
      // Quantize strictly onto active 24-bit grid (non-zero lower 8 bits)
      const q24 = Math.round(centerRaw[i] * 8388608);
      const forcedOdd = q24 !== 0 && (q24 & 0xff) === 0 ? q24 + 1 : q24;
      center24[i] = forcedOdd / 8388608;
    }
    const silence = new Float32Array(center24.length);

    const rep51Center = auditPcmWindows(
      [
        {
          label: 'Intro',
          startSec: 10,
          endSec: 13.2,
          sampleRate: sr,
          channels: [silence, silence, center24, silence, silence, silence],
        },
        {
          label: 'Mid',
          startSec: 60,
          endSec: 63.2,
          sampleRate: sr,
          channels: [silence, silence, center24, silence, silence, silence],
        },
      ],
      {
        codec: 'FLAC',
        durationSec: 180,
        containerBitDepth: 24,
      },
    );

    expect(rep51Center.channels).toBe(6);
    expect(rep51Center.verdict).toBe('authentic-hires');
    expect(rep51Center.ceilingHz).toBeGreaterThan(28000);
    expect(rep51Center.effectiveBitDepth).toBe(24);
    expect(rep51Center.isZeroPaddedBitDepth).toBe(false);

    // Odd channel layout (5.0): ultrasonic content solely in 5th (odd trailing) channel is also captured
    const rep50Odd = auditPcmWindows(
      [
        {
          label: 'Mid',
          startSec: 20,
          endSec: 23.2,
          sampleRate: sr,
          channels: [silence, silence, silence, silence, center24],
        },
      ],
      {
        codec: 'FLAC',
        durationSec: 180,
        containerBitDepth: 24,
      },
    );
    expect(rep50Odd.channels).toBe(5);
    expect(rep50Odd.verdict).toBe('authentic-hires');
    expect(rep50Odd.ceilingHz).toBeGreaterThan(28000);
    expect(rep50Odd.effectiveBitDepth).toBe(24);
    expect(rep50Odd.loudnessLayoutAssumption).toMatch(/5\.0.*dwChannelMask/i);
  });

  it('peak-pools multi-frame Full Track spectrogram columns and flags time gaps honestly when pooling caps', () => {
    const sr = 44100;
    // Create a 1-window Full Track buffer with 4096 * 4 = 16384 frames mapped across 2 columns (8192 frames/col)
    // Inject a brief 4096-sample 6 kHz tone burst ONLY in the second half of column 0 (samples 4096..8191)
    const frames = 16384;
    const ch = new Float32Array(frames);
    for (let i = 4096; i < 8192; i++) {
      ch[i] = 0.7 * Math.sin((2 * Math.PI * 6000 * i) / sr);
    }

    const repFull = auditPcmWindows(
      [
        {
          label: 'Full Track',
          startSec: 0,
          endSec: frames / sr,
          sampleRate: sr,
          channels: [ch, ch],
        },
      ],
      { codec: 'FLAC', mode: 'full', durationSec: frames / sr },
    );
    expect(repFull.specHasTimeGaps).toBe(false);
    expect(repFull.isSampled).toBe(false);
    const row6k = Math.floor((6000 / (sr / 2)) * repFull.specRows);
    let maxRowDb = -120;
    for (let c = 0; c < repFull.specCols; c++) {
      const v = repFull.specData[c * repFull.specRows + row6k];
      if (v > maxRowDb) maxRowDb = v;
    }
    expect(maxRowDb).toBeGreaterThan(-10);
  });

  // --- Ola 3A: EM-012 & TM-015 ---
  it('[EM-012] sanitizes NaN and ±Infinity in mono/stereo PCM, preserves calibrated -3 dBFS True Peak & verdict, counts nonFiniteSamples, and scales mono DC to 0 dBFS', () => {
    const sr = 44100;

    // 1) Calibrated -3 dBFS stereo sine with 1x NaN, 1x +Infinity, 1x -Infinity
    const amp = Math.pow(10, -3 / 20);
    const stereoClean = new Float32Array(sr * 1);
    for (let i = 0; i < stereoClean.length; i++) {
      stereoClean[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }
    const stereoCorruptL = new Float32Array(stereoClean);
    const stereoCorruptR = new Float32Array(stereoClean);
    stereoCorruptL[500] = Number.NaN;
    stereoCorruptL[1500] = Number.POSITIVE_INFINITY;
    stereoCorruptR[2500] = Number.NEGATIVE_INFINITY;

    const stereoCleanRep = auditPcmWindows(
      [
        {
          label: 'Full',
          startSec: 0,
          endSec: 1,
          sampleRate: sr,
          channels: [stereoClean, stereoClean],
        },
      ],
      { codec: 'FLAC', mode: 'full', durationSec: 1 },
    );
    const stereoCorruptRep = auditPcmWindows(
      [
        {
          label: 'Full',
          startSec: 0,
          endSec: 1,
          sampleRate: sr,
          channels: [stereoCorruptL, stereoCorruptR],
        },
      ],
      { codec: 'FLAC', mode: 'full', durationSec: 1 },
    );

    expect(stereoCorruptRep.truePeakDb).toBeGreaterThan(-3.15);
    expect(stereoCorruptRep.truePeakDb).toBeLessThan(-2.85);
    expect(Number.isFinite(stereoCorruptRep.estimatedDr)).toBe(true);
    expect(Number.isFinite(stereoCorruptRep.drExact)).toBe(true);
    expect(stereoCorruptRep.nonFiniteSamples).toBe(3);
    const bin1k = Math.round((1000 * stereoCorruptRep.fftSize) / sr);
    expect(stereoCorruptRep.fullAvgBinsDb[bin1k]).toBeCloseTo(
      stereoCleanRep.fullAvgBinsDb[bin1k],
      0,
    );

    // 2) Mono 16 kHz brickwall transcode with 1x NaN + 1x +Infinity must NOT flip to clean-lossless
    const monoBrick = synthesizeSpectrum(sr, 6, (hz) => {
      if (hz < 30) return -120;
      if (hz >= 16000) return -118;
      return -34 - 7 * Math.log2(Math.max(1, hz / 100));
    });
    const monoCorrupt = new Float32Array(monoBrick);
    monoCorrupt[123] = Number.NaN;
    monoCorrupt[456] = Number.POSITIVE_INFINITY;

    const monoRep = auditPcmWindows(
      [
        { label: 'Intro', startSec: 10, endSec: 13.2, sampleRate: sr, channels: [monoCorrupt] },
        { label: 'Mid', startSec: 60, endSec: 63.2, sampleRate: sr, channels: [monoCorrupt] },
      ],
      { codec: 'FLAC', durationSec: 180 },
    );

    expect(monoRep.verdict).toBe('suspected-transcode');
    expect(monoRep.brickwallCutoffHz).not.toBeNull();
    expect(monoRep.midBandDb).toBeGreaterThan(-90);
    expect(monoRep.nonFiniteSamples).toBe(4);
    for (let b = 0; b < monoRep.fullAvgBinsDb.length; b++) {
      expect(Number.isFinite(monoRep.fullAvgBinsDb[b])).toBe(true);
    }

    // 3) Mono DC = 1.0 must measure 0.00 dBFS (not +6.02 dBFS from doubled DC bin scaling)
    const dcMono = new Float32Array(8192).fill(1.0);
    const dcRep = auditPcmWindows(
      [{ label: 'DC', startSec: 0, endSec: 8192 / sr, sampleRate: sr, channels: [dcMono] }],
      { codec: 'FLAC', mode: 'full', durationSec: 8192 / sr },
    );
    expect(dcRep.fullAvgBinsDb[0]).toBeCloseTo(0.0, 2);
    expect(dcRep.fullPeakBinsDb[0]).toBeCloseTo(0.0, 2);
  });

  // --- Ola 3A: EM-014 & TM-003 ---
  it('[EM-014][TM-003] classifies upsampled 44.1/48 kHz with -85/-65 dBFS floors or noise shaping as upsampled, detects 19.5 kHz lossy at 96/192 kHz, and preserves realistic authentic-hires', () => {
    // 1) Lossy 19.5 kHz transcode inside 96 kHz & 192 kHz Hi-Res containers (kills 11.7A:M10b)
    for (const sr of [96000, 192000]) {
      const lossyHiRes = synthesizeSpectrum(sr, 10, (hz) => {
        if (hz < 30) return -120;
        if (hz >= 19500) return -116;
        return -34 - 5 * Math.log2(Math.max(1, hz / 100));
      });
      const rep = auditPcmWindows(makeStereoWindows(sr, lossyHiRes), {
        codec: 'FLAC',
        durationSec: 240,
        containerBitDepth: 24,
      });
      expect(rep.verdict).toBe('suspected-transcode');
      expect(rep.brickwallCutoffHz).not.toBeNull();
      expect(rep.brickwallCutoffHz!).toBeLessThan(20300);
    }

    // 2) Upsampled 44.1 -> 96 kHz & 48 -> 96 kHz with elevated flat dither floors (-85 dBFS and -65 dBFS)
    for (const cutoff of [22050, 24000]) {
      for (const floorDb of [-85, -65]) {
        const up = synthesizeSpectrum(96000, 10, (hz) => {
          if (hz < 30) return -120;
          if (hz >= cutoff) return floorDb;
          return -30 - 2.5 * Math.log2(Math.max(1, hz / 100));
        });
        const rep = auditPcmWindows(makeStereoWindows(96000, up), {
          codec: 'FLAC',
          durationSec: 240,
          containerBitDepth: 24,
        });
        expect(rep.verdict).toBe('upsampled');
      }
    }

    // 3) Upsampled 44.1 -> 96 kHz FLAC with rising noise-shaping above 22.05 kHz
    const shapedUp = synthesizeSpectrum(96000, 10, (hz) => {
      if (hz < 30) return -120;
      if (hz < 22050) return -32 - 3.5 * Math.log2(Math.max(1, hz / 100));
      const frac = Math.min(1, (hz - 22050) / 25000);
      return -86 + frac * 18;
    });
    const shapedRep = auditPcmWindows(makeStereoWindows(96000, shapedUp), {
      codec: 'FLAC',
      durationSec: 240,
      containerBitDepth: 24,
    });
    expect(shapedRep.verdict).toBe('upsampled');

    // 4) Realistic authentic-hires positive control: smooth broadband decay -45..-75 dBFS over 22..40 kHz
    const authentic = synthesizeSpectrum(96000, 10, (hz) => {
      if (hz < 30) return -120;
      if (hz <= 22000) return -30 - 2.0 * Math.log2(Math.max(1, hz / 100));
      const frac = Math.min(1, (hz - 22000) / 18000);
      return Math.max(-105, -45 - frac * 30 - Math.max(0, (hz - 40000) / 1000) * 3);
    });
    const authRep = auditPcmWindows(makeStereoWindows(96000, authentic), {
      codec: 'FLAC',
      durationSec: 240,
      containerBitDepth: 24,
    });
    expect(authRep.verdict).toBe('authentic-hires');
    expect(authRep.brickwallCutoffHz).toBeNull();
  }, 20_000);

  // --- Ola 3A: EM-015 ---
  it('[EM-015] refuses to certify authentic-hires when decodeResampled or decodeTruncated is true and documents both in title and detail', () => {
    const sr = 96000;
    const authentic = synthesizeSpectrum(sr, 10, (hz) => {
      if (hz < 30) return -120;
      if (hz <= 22000) return -32 - 4 * Math.log2(Math.max(1, hz / 100));
      return Math.max(-108, -62 - ((hz - 22000) / 1000) * 1.2);
    });

    const resampledRep = auditPcmWindows(
      makeStereoWindows(sr, authentic).map((w) => ({ ...w, resampled: true })),
      { codec: 'FLAC', durationSec: 240, containerBitDepth: 24 },
    );
    expect(resampledRep.decodeResampled).toBe(true);
    expect(resampledRep.verdict).not.toBe('authentic-hires');
    expect(resampledRep.verdictTitle).toMatch(/resampl/i);
    expect(resampledRep.verdictDetail).toMatch(/resampl/i);

    const truncatedRep = auditPcmWindows(
      makeStereoWindows(sr, authentic).map((w) => ({ ...w, truncated: true })),
      { codec: 'FLAC', durationSec: 240, containerBitDepth: 24 },
    );
    expect(truncatedRep.decodeTruncated).toBe(true);
    expect(truncatedRep.verdict).not.toBe('authentic-hires');
    expect(truncatedRep.verdictTitle).toMatch(/truncat/i);
    expect(truncatedRep.verdictDetail).toMatch(/truncat/i);
  });

  // --- Ola 3A: EM-060 ---
  it('[EM-060] classifies 20.5-21.0 kHz CD anti-aliasing cutoffs inside Hi-Res containers as upsampled rather than suspected-transcode', () => {
    const sr = 96000;
    for (const cutoff of [20600, 20900]) {
      const cdAa = synthesizeSpectrum(sr, 10, (hz) => {
        if (hz < 30) return -120;
        if (hz >= cutoff) return -116;
        return -34 - 5 * Math.log2(Math.max(1, hz / 100));
      });
      const rep = auditPcmWindows(makeStereoWindows(sr, cdAa), {
        codec: 'FLAC',
        durationSec: 240,
        containerBitDepth: 24,
      });
      expect(rep.verdict).toBe('upsampled');
      expect(rep.verdict).not.toBe('suspected-transcode');
    }
  });

  // --- Ola 3A: EM-061 ---
  it('[EM-061] avoids accusing dark acoustic 24/96 recordings or pure digital silence of being upsampled when no brickwall exists', () => {
    const sr = 96000;
    // 1) Dark acoustic 24/96 recording rolling off smoothly to floor around 17 kHz (no sharp cliff)
    const darkAcoustic = synthesizeSpectrum(sr, 10, (hz) => {
      if (hz < 30) return -120;
      const smooth = -34 - 11.5 * Math.log2(Math.max(1, hz / 100));
      return Math.max(-116, smooth);
    });
    const darkRep = auditPcmWindows(makeStereoWindows(sr, darkAcoustic), {
      codec: 'FLAC',
      durationSec: 240,
      containerBitDepth: 24,
    });
    expect(darkRep.brickwallCutoffHz).toBeNull();
    expect(darkRep.verdict).not.toBe('upsampled');
    expect(darkRep.verdict).toBe('clean-lossless');
    expect(darkRep.verdictDetail).toMatch(/roll-off|no.*brickwall/i);

    // 2) Pure digital silence in a 24/96 Hi-Res container must NOT be flagged as upsampled
    const silent = new Float32Array(sr * 1);
    const silentRep = auditPcmWindows(
      [{ label: 'Full', startSec: 0, endSec: 1, sampleRate: sr, channels: [silent, silent] }],
      { codec: 'FLAC', mode: 'full', durationSec: 1, containerBitDepth: 24 },
    );
    expect(silentRep.verdict).not.toBe('upsampled');
    expect(silentRep.verdict).toBe('clean-lossless');
    expect(silentRep.verdictTitle).toMatch(/silence|no signal/i);
  });

  // --- Ola 3A: EM-064 ---
  it('[EM-064] preserves full 96/192 kHz FFT resolution after a short first window and analyzes short 8 kHz tracks with smaller FFT plans', () => {
    // 1) Short first window (2048 frames) + full second window (32768 frames) at 192 kHz must NOT lock fftSize=4096
    const sr192 = 192000;
    const shortWin = new Float32Array(2048);
    const fullWin = new Float32Array(32768);
    for (let i = 0; i < shortWin.length; i++) {
      shortWin[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr192);
    }
    for (let i = 0; i < fullWin.length; i++) {
      fullWin[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr192);
    }
    const rep192 = auditPcmWindows(
      [
        {
          label: 'Seg 1',
          startSec: 0,
          endSec: 2048 / sr192,
          sampleRate: sr192,
          channels: [shortWin, shortWin],
        },
        {
          label: 'Seg 2',
          startSec: 1,
          endSec: 1 + 32768 / sr192,
          sampleRate: sr192,
          channels: [fullWin, fullWin],
        },
      ],
      { codec: 'FLAC', mode: 'quick', durationSec: 10 },
    );
    expect(rep192.fftSize).toBe(16384);

    // 2) Short 0.5 s @ 8 kHz track (4000 frames) must produce FFT frames and non-zero ceilingHz
    const sr8 = 8000;
    const pcm8k = new Float32Array(4000);
    for (let i = 0; i < pcm8k.length; i++) {
      // Broadband energy from 500 Hz to 3000 Hz so 400 Hz broadband ceiling detector catches it
      let s = 0;
      for (let f = 600; f <= 2600; f += 80) {
        s += 0.02 * Math.sin((2 * Math.PI * f * i) / sr8);
      }
      pcm8k[i] = s;
    }
    const rep8k = auditPcmWindows(
      [{ label: 'Full', startSec: 0, endSec: 0.5, sampleRate: sr8, channels: [pcm8k, pcm8k] }],
      { codec: 'FLAC', mode: 'full', durationSec: 0.5 },
    );
    expect(rep8k.fftSize).toBe(2048);
    expect(rep8k.ceilingHz).toBeGreaterThan(2000);
  });
});
