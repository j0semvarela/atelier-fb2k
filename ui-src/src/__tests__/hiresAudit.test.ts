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
    expect(report.brickwallCutoffHz).not.toBeNull();
    expect(report.brickwallCutoffHz!).toBeGreaterThan(15000);
    expect(report.brickwallCutoffHz!).toBeLessThan(17000);
  });

  it('detects 44.1->96 kHz upsampling and catches a 29 kHz hardware tone even with a -118 dB Nyquist tail', () => {
    const sr = 96000;
    // Models Vivid Light: 44.1 kHz brickwall, -104 dB floor around 24-38 kHz, dropping to -118 dB at 42-48 kHz
    const base = synthesizeSpectrum(sr, 8, (hz) => {
      if (hz < 30) return -120;
      if (hz >= 41000) return -118;
      if (hz >= 22050) return -104;
      return -35 - 6 * Math.log2(Math.max(1, hz / 100));
    });

    // Inject a persistent narrowband 29 kHz switching tone (-82 dB, +22 dB above its -104 dB flanks)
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
    expect(report.brickwallCutoffHz).toBe(22050);
    expect(report.spuriousToneHz).not.toBeNull();
    expect(report.spuriousToneHz!).toBeGreaterThan(28500);
    expect(report.spuriousToneHz!).toBeLessThan(29500);
    expect(report.ceilingHz).toBeLessThan(23000);
    expect(report.verdictDetail).toContain('\u00A0kHz');
  });

  it('recognizes authentic organic analog Hi-Res masters at 96 kHz and 192 kHz without false upsampling flags', () => {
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
      expect(report.brickwallCutoffHz).toBeNull();
      expect(report.ceilingHz).toBeGreaterThan(24000);
    }
  });

  it('identifies DSD / sigma-delta ultrasonic noise shaping above 30 kHz', () => {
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
  });

  it('preserves anti-phase stereo ultrasonic content and flags 16-bit zero-padded 24-bit containers', () => {
    const sr = 96000;
    const monoBody = synthesizeSpectrum(sr, 8, (hz) => {
      if (hz < 30 || hz > 20000) return -120;
      return -36 - 8 * Math.log2(Math.max(1, hz / 100));
    }, 101);

    // Pure anti-phase ultrasonic harmonics (L = +u, R = -u) — would cancel to zero under mono downmix!
    const ultra = synthesizeSpectrum(sr, 8, (hz) => {
      if (hz < 20000 || hz > 34000) return -120;
      return -76;
    }, 202);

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

  it('classifies compressed codecs directly as lossy-source', () => {
    const sr = 44100;
    const pcm = synthesizeSpectrum(sr, 4, (hz) => (hz > 17000 ? -118 : -40));
    const report = auditPcmWindows(makeStereoWindows(sr, pcm), {
      codec: 'MP3',
      durationSec: 180,
    });
    expect(report.verdict).toBe('lossy-source');
    expect(report.verdictTitle).toContain('MP3');
  });
});
