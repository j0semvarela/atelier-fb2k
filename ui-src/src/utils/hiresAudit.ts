import fb from 'foo-webview-sdk';
import { isLosslessCodec as checkLosslessCodec } from '@/utils/format';

export type HiResAuditVerdict =
  | 'authentic-hires'
  | 'clean-lossless'
  | 'upsampled'
  | 'suspected-transcode'
  | 'lossy-source';

export interface TonalBand {
  label: string;
  range: string;
  db: number;
  /** Normalized 0..1 energy relative to the track's own loudest band */
  norm: number;
}

export interface HiResAuditReport {
  sampleRate: number;
  nyquist: number;
  codec: string;
  ceilingHz: number;
  ultrasonicDb: number;
  midBandDb: number;
  truePeakDb: number;
  estimatedDr: number;
  verdict: HiResAuditVerdict;
  verdictTitle: string;
  verdictDetail: string;
  /** Compact spectrogram matrix: `specCols` time columns x `specRows` linear-freq rows in dB (-110..0) */
  specCols: number;
  specRows: number;
  passageCount: number;
  specData: Float32Array;
  /** Peak frequency envelope across `specRows` linear bins (0..nyquist) in dB */
  peakEnvelopeDb: Float32Array;
  /** Mean spectral energy envelope across `specRows` linear bins (0..nyquist) in dB */
  avgEnvelopeDb: Float32Array;
  /** 5-band tonal balance signature across audible spectrum */
  tonalBands: TonalBand[];
}

const FFT_SIZE = 4096;
const HALF_FFT = FFT_SIZE >> 1;
const SPEC_ROWS = 144;

// Precompute Hann window + bit-reversal + twiddle tables once
const hannWindow = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

const bitRev = new Uint16Array(FFT_SIZE);
{
  const bits = Math.log2(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    bitRev[i] = r;
  }
}

const cosTable = new Float32Array(HALF_FFT);
const sinTable = new Float32Array(HALF_FFT);
for (let i = 0; i < HALF_FFT; i++) {
  const angle = (-2 * Math.PI * i) / FFT_SIZE;
  cosTable[i] = Math.cos(angle);
  sinTable[i] = Math.sin(angle);
}

/** In-place radix-2 Cooley-Tukey FFT on pre-allocated Float32Arrays. */
function fftInPlace(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_SIZE; i++) {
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

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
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
 * Decodes 3 representative 3-second slices of the track via `fb.audio.decodePcm()`
 * (zero-copy WebView2 shared memory, released immediately after each slice), computes
 * an offline 4096-pt spectrogram + frequency ceiling + ultrasonic presence + brickwall
 * transcode check + DR estimate.
 */
export async function runHiResAudit(
  path: string,
  subsong: number,
  durationSec: number,
  codec: string,
  signal?: AbortSignal,
): Promise<HiResAuditReport> {
  if (!fb.isAvailable()) {
    throw new Error('foobar2000 host unavailable');
  }

  const requestPath = subsong > 0 ? `${path}|subsong:${subsong}` : path;
  const dur = Math.max(3, durationSec || 60);

  // Sample 3 balanced windows across the song so we audit real musical passages fast (~300ms)
  const windows: Array<{ start: number; end: number }> =
    dur <= 12
      ? [{ start: 0, end: dur }]
      : [
          { start: Math.max(0, dur * 0.18), end: Math.min(dur, dur * 0.18 + 3.0) },
          { start: Math.max(0, dur * 0.5), end: Math.min(dur, dur * 0.5 + 3.0) },
          { start: Math.max(0, dur * 0.76), end: Math.min(dur, dur * 0.76 + 3.0) },
        ];

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const peakBinsDb = new Float32Array(HALF_FFT).fill(-120);
  const avgBinsLin = new Float64Array(HALF_FFT);
  let totalFramesAnalyzed = 0;

  const colsPerWindow = windows.length === 1 ? 144 : 64;
  const totalSpecCols = colsPerWindow * windows.length;
  const specData = new Float32Array(totalSpecCols * SPEC_ROWS).fill(-110);
  let specColCursor = 0;

  let sampleRate = 44100;
  let globalPeak = 0;
  let globalSqSum = 0;
  let globalSampleCount = 0;

  for (let w = 0; w < windows.length; w++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const win = windows[w];
    const pcm = await fb.audio.decodePcm(requestPath, {
      start: win.start,
      end: win.end,
      mono: true,
      signal,
      timeoutMs: 25000,
    });

    try {
      sampleRate = pcm.sampleRate || sampleRate;
      const ch0 = pcm.getChannelView(0);
      const frames = ch0.length;

      // Scan peak (including simple 2x midpoint overshoot check) & RMS
      for (let i = 0; i < frames; i++) {
        const s = ch0[i];
        const a = Math.abs(s);
        if (a > globalPeak) globalPeak = a;
        if (i > 0 && i + 1 < frames) {
          // 4-point cubic Hermite midpoint estimate for fast offline inter-sample peak
          const s0 = ch0[Math.max(0, i - 1)];
          const s1 = ch0[i];
          const s2 = ch0[i + 1];
          const s3 = ch0[Math.min(frames - 1, i + 2)];
          const mid = Math.abs(0.5625 * (s1 + s2) - 0.0625 * (s0 + s3));
          if (mid > globalPeak) globalPeak = mid;
        }
        globalSqSum += s * s;
      }
      globalSampleCount += frames;

      const maxStart = Math.max(0, frames - FFT_SIZE);
      const step = colsPerWindow > 1 ? Math.max(1, Math.floor(maxStart / (colsPerWindow - 1))) : 1;

      for (let c = 0; c < colsPerWindow; c++) {
        const offset = Math.min(maxStart, c * step);
        if (offset + FFT_SIZE > frames) {
          specColCursor++;
          continue;
        }

        for (let i = 0; i < FFT_SIZE; i++) {
          re[i] = ch0[offset + i] * hannWindow[i];
          im[i] = 0;
        }

        fftInPlace(re, im);
        totalFramesAnalyzed++;

        // Normalization factor for Hann-windowed FFT magnitude (0 dBFS full-scale sine -> 0 dB)
        const scale = 4 / FFT_SIZE;
        const colBase = specColCursor * SPEC_ROWS;

        for (let r = 0; r < SPEC_ROWS; r++) {
          const b0 = Math.floor((r / SPEC_ROWS) * HALF_FFT);
          const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * HALF_FFT));
          let rowMaxDb = -115;
          for (let b = b0; b < b1 && b < HALF_FFT; b++) {
            const mag = Math.hypot(re[b], im[b]) * scale;
            const db = mag > 1e-6 ? 20 * Math.log10(mag) : -120;
            if (db > rowMaxDb) rowMaxDb = db;
            if (db > peakBinsDb[b]) peakBinsDb[b] = db;
            avgBinsLin[b] += mag * mag;
          }
          specData[colBase + r] = Math.max(-110, Math.min(0, rowMaxDb));
        }

        specColCursor++;
      }
    } finally {
      pcm.release();
    }
  }

  const nyquist = sampleRate / 2;
  const binHz = sampleRate / FFT_SIZE;

  // Compute averaged spectrum in dB for stable band-energy comparisons
  const avgBinsDb = new Float32Array(HALF_FFT);
  const invFrames = totalFramesAnalyzed > 0 ? 1 / totalFramesAnalyzed : 1;
  for (let b = 0; b < HALF_FFT; b++) {
    const meanPwr = avgBinsLin[b] * invFrames;
    avgBinsDb[b] = meanPwr > 1e-12 ? 10 * Math.log10(meanPwr) : -120;
  }

  // Collapse peak & average envelopes to SPEC_ROWS linear bands
  const peakEnvelopeDb = new Float32Array(SPEC_ROWS);
  const avgEnvelopeDb = new Float32Array(SPEC_ROWS);
  for (let r = 0; r < SPEC_ROWS; r++) {
    const b0 = Math.floor((r / SPEC_ROWS) * HALF_FFT);
    const b1 = Math.max(b0 + 1, Math.floor(((r + 1) / SPEC_ROWS) * HALF_FFT));
    let m = -120;
    let avgSum = 0;
    let avgCnt = 0;
    for (let b = b0; b < b1 && b < HALF_FFT; b++) {
      if (peakBinsDb[b] > m) m = peakBinsDb[b];
      avgSum += avgBinsDb[b];
      avgCnt++;
    }
    peakEnvelopeDb[r] = m;
    avgEnvelopeDb[r] = avgCnt > 0 ? avgSum / avgCnt : -120;
  }

  const bandAvgDb = (lowHz: number, highHz: number): number => {
    const b0 = Math.max(1, Math.floor(lowHz / binHz));
    const b1 = Math.min(HALF_FFT - 1, Math.ceil(highHz / binHz));
    if (b1 <= b0) return -120;
    let sum = 0;
    let cnt = 0;
    for (let b = b0; b <= b1; b++) {
      sum += avgBinsDb[b];
      cnt++;
    }
    return cnt > 0 ? sum / cnt : -120;
  };

  // Detect effective frequency ceiling (require 4 consecutive bins above -76 dB peak)
  let ceilingHz = 0;
  let run = 0;
  for (let b = HALF_FFT - 1; b >= 1; b--) {
    if (peakBinsDb[b] >= -76) {
      run++;
      if (run >= 4) {
        ceilingHz = Math.min(nyquist, (b + 3) * binHz);
        break;
      }
    } else {
      run = 0;
    }
  }

  const midBandDb = bandAvgDb(1000, 10000);
  const upperCdDb = bandAvgDb(16500, 20500);
  const subShelfDb = bandAvgDb(12000, 15500);
  const ultrasonicDb = nyquist > 24500 ? bandAvgDb(22500, Math.min(nyquist * 0.92, 44000)) : -120;

  const rawBands = [
    { label: 'Sub', range: '20–60 Hz', db: bandAvgDb(20, 60) },
    { label: 'Bass', range: '60–250 Hz', db: bandAvgDb(60, 250) },
    { label: 'Mid', range: '250–2 kHz', db: bandAvgDb(250, 2000) },
    { label: 'Presence', range: '2–8 kHz', db: bandAvgDb(2000, 8000) },
    { label: 'Air', range: '8–20 kHz', db: bandAvgDb(8000, Math.min(20000, nyquist)) },
  ];
  const maxBandDb = Math.max(-60, ...rawBands.map((b) => b.db));
  const tonalBands: TonalBand[] = rawBands.map((b) => ({
    ...b,
    norm: Math.max(0.06, Math.min(1, 1 - (maxBandDb - b.db) / 48)),
  }));

  const truePeakDb = globalPeak > 1e-6 ? 20 * Math.log10(globalPeak) : -100;
  const rmsDb =
    globalSampleCount > 0 && globalSqSum > 1e-12
      ? 10 * Math.log10(globalSqSum / globalSampleCount)
      : -100;
  const estimatedDr = Math.max(1, Math.min(24, Math.round(truePeakDb - rmsDb)));

  const isLosslessCodec = checkLosslessCodec(codec);

  let verdict: HiResAuditVerdict;
  let verdictTitle: string;
  let verdictDetail: string;

  if (!isLosslessCodec) {
    verdict = 'lossy-source';
    verdictTitle = `Lossy (${codec || 'Compressed'})`;
    verdictDetail = `Effective ceiling ~${(ceilingHz / 1000).toFixed(1)} kHz from lossy compression.`;
  } else if (nyquist > 24500) {
    // High-resolution container (> 48 kHz)
    if (ceilingHz >= 23500 && ultrasonicDb > -94) {
      verdict = 'authentic-hires';
      verdictTitle = 'Authentic Hi-Res';
      verdictDetail = `Verified ultrasonic musical content extending to ${(ceilingHz / 1000).toFixed(1)} kHz.`;
    } else if (ceilingHz < 19200 && subShelfDb - upperCdDb > 22) {
      verdict = 'suspected-transcode';
      verdictTitle = 'Suspected Transcode';
      verdictDetail = `Sharp lossy-style brickwall shelf at ~${(ceilingHz / 1000).toFixed(1)} kHz inside a Hi-Res container.`;
    } else {
      verdict = 'upsampled';
      verdictTitle = 'Band-Limited / Upsampled';
      verdictDetail = `Container Nyquist is ${(nyquist / 1000).toFixed(1)} kHz, but energy rolls off near ${(ceilingHz / 1000).toFixed(1)} kHz.`;
    }
  } else {
    // Standard CD / 48 kHz lossless
    if (ceilingHz < 18500 && subShelfDb - upperCdDb > 24) {
      verdict = 'suspected-transcode';
      verdictTitle = 'Suspected Lossy Transcode';
      verdictDetail = `Steep spectral cliff near ${(ceilingHz / 1000).toFixed(1)} kHz (typical of MP3/AAC upconverted to lossless).`;
    } else {
      verdict = 'clean-lossless';
      verdictTitle = 'Verified Lossless';
      verdictDetail = `Full audible bandwidth up to ${(ceilingHz / 1000).toFixed(1)} kHz with no lossy brickwall cutoff.`;
    }
  }

  return {
    sampleRate,
    nyquist,
    codec: (codec || 'AUDIO').toUpperCase(),
    ceilingHz,
    ultrasonicDb,
    midBandDb,
    truePeakDb,
    estimatedDr,
    verdict,
    verdictTitle,
    verdictDetail,
    specCols: totalSpecCols,
    specRows: SPEC_ROWS,
    passageCount: windows.length,
    specData,
    peakEnvelopeDb,
    avgEnvelopeDb,
    tonalBands,
  };
}
