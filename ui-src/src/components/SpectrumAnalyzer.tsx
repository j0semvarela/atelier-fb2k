import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import type { PcmStream, SpectrumSubscription } from 'foo-webview-sdk';
import {
  hasAudioStreamSupport,
  subscribeAudioSpectrum,
  subscribeAudioStream,
} from '@/services/audioEngine';
import { logDiag } from '@/services/diagLog';
import type { PostDspFormat } from '@/services/signalPath';
import { StudioAudioMeters } from '@/utils/audioMeters';
import { LiveSpectrumFft } from '@/utils/liveSpectrumFft';
import {
  LIVE_SPECTRUM_PAD,
  SPECTRUM_MIN_DB as MIN_DB,
  SPECTRUM_MIN_FREQ as MIN_FREQ,
  SPECTRUM_NUM_COLS as NUM_COLS,
  drawLiveSpectrumCanvas,
  formatFreq,
} from '@/utils/analyzerDraw';
import { dbToLinearPower, linearPowerToDb } from '@/utils/analyzerMath';
import { clamp } from '@/utils/math';

export type SpectrumTapMode = 'pcm' | 'spectrum-fallback' | 'unavailable';

export const PCM_TAP_LABEL = 'Post-DSP · Pre-RG / Pre-Vol';
export const FALLBACK_TAP_LABEL = 'Post-RG Spectrum (PCM meters unavailable)';

interface SpectrumAnalyzerProps {
  trackPath?: string;
  trackSubsong?: number;
  sampleRate: number;
  isPlaying: boolean;
  onExpand?: () => void;
  onPostDspFormatChange?: (fmt: PostDspFormat | null) => void;
}

const MAX_DRAIN_CHUNKS = 32;

function canonicalTrackId(trackPath?: string, trackSubsong?: number): string {
  if (!trackPath) return '';
  if (/\|subsong:\d+$/i.test(trackPath)) return trackPath;
  const safeSubsong =
    typeof trackSubsong === 'number' && Number.isInteger(trackSubsong) && trackSubsong > 0
      ? trackSubsong
      : 0;
  return safeSubsong > 0 ? `${trackPath}|subsong:${safeSubsong}` : trackPath;
}

function drainStreamBacklog(stream: PcmStream | null): void {
  if (!stream || stream.ended) return;
  for (let i = 0; i < MAX_DRAIN_CHUNKS; i++) {
    if (!stream.read()) break;
  }
}

const BANDWIDTH_DB_THRESHOLD = -66;

function getRealNyquist(sr: number): number {
  return Number.isFinite(sr) && sr > 0 ? sr / 2 : 0;
}

function getOversampleFactorForRate(sr: number): 2 | 4 {
  return Number.isFinite(sr) && sr >= 176400 ? 2 : 4;
}

function formatLufs(val: number): string {
  if (!Number.isFinite(val) || val <= -68) return '−∞';
  return `${val.toFixed(1)}`;
}

function formatTruePeak(db: number): string {
  if (!Number.isFinite(db) || db <= -90) return '−∞';
  const sign = db > 0.04 ? '+' : '';
  return `${sign}${db.toFixed(2)}`;
}

export const SpectrumAnalyzer: React.FC<SpectrumAnalyzerProps> = React.memo(
  ({ trackPath, trackSubsong, sampleRate, isPlaying, onExpand, onPostDspFormatChange }) => {
    const trackId = canonicalTrackId(trackPath, trackSubsong);
    const prevTrackIdRef = useRef<string>(trackId);
    const specCanvasRef = useRef<HTMLCanvasElement>(null);

    const smoothColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const peakColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const rawColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const liveNyquistRef = useRef<number>(getRealNyquist(sampleRate));
    const ceilingHzRef = useRef<number>(0);
    const hoverNormXRef = useRef<number | null>(null);
    const canvasSizeRef = useRef<{ width: number; height: number } | null>(null);
    const sampleRateRef = useRef<number>(sampleRate);
    sampleRateRef.current = sampleRate;
    const isPlayingRef = useRef<boolean>(isPlaying);
    isPlayingRef.current = isPlaying;
    const onPostDspFormatChangeRef = useRef(onPostDspFormatChange);
    onPostDspFormatChangeRef.current = onPostDspFormatChange;
    const lastReportedFmtRef = useRef<PostDspFormat | null>(null);
    const pcmStreamRef = useRef<PcmStream | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);
    const stopLoopRef = useRef<(() => void) | null>(null);
    const drawNowRef = useRef<(() => void) | null>(null);

    const studioMetersRef = useRef<StudioAudioMeters>(
      new StudioAudioMeters(sampleRate > 0 ? sampleRate : 48000),
    );
    const liveFftRef = useRef<LiveSpectrumFft>(new LiveSpectrumFft(NUM_COLS));

    const emitPostDspFormat = useCallback((next: PostDspFormat | null) => {
      const prev = lastReportedFmtRef.current;
      if (
        prev === next ||
        (prev && next && prev.sampleRate === next.sampleRate && prev.channels === next.channels)
      ) {
        return;
      }
      lastReportedFmtRef.current = next;
      onPostDspFormatChangeRef.current?.(next);
    }, []);

    const [stats, setStats] = useState<{
      tapMode: SpectrumTapMode;
      nyquist: number;
      ceilingHz: number;
      clipped: boolean;
      interSampleClip: boolean;
      momentaryLufs: number;
      shortTermLufs: number;
      maxTruePeakDb: number;
      psrDb: number;
      oversampleFactor: 2 | 4;
      momentaryReady: boolean;
      shortTermReady: boolean;
      specReady: boolean;
    }>(() => ({
      tapMode: hasAudioStreamSupport() ? 'pcm' : 'unavailable',
      nyquist: getRealNyquist(sampleRate),
      ceilingHz: 0,
      clipped: false,
      interSampleClip: false,
      momentaryLufs: -70,
      shortTermLufs: -70,
      maxTruePeakDb: -100,
      psrDb: 0,
      oversampleFactor: getOversampleFactorForRate(sampleRate),
      momentaryReady: false,
      shortTermReady: false,
      specReady: true,
    }));

    const resetPeaks = useCallback(() => {
      peakColsRef.current.fill(MIN_DB);
      ceilingHzRef.current = 0;
      studioMetersRef.current.resetPeaks();
      drawNowRef.current?.();
      setStats((prev) => ({
        ...prev,
        ceilingHz: 0,
        clipped: false,
        interSampleClip: false,
        maxTruePeakDb: -100,
      }));
    }, []);

    // Reset all DSP meter & FFT state whenever the playing track/subsong or reported sampleRate changes
    useEffect(() => {
      if (prevTrackIdRef.current !== trackId) {
        prevTrackIdRef.current = trackId;
        drainStreamBacklog(pcmStreamRef.current);
      }
      const streamSr = pcmStreamRef.current?.format?.sampleRate ?? 0;
      const effectiveSr = sampleRate > 0 ? sampleRate : streamSr;
      const nextNyquist = getRealNyquist(effectiveSr);
      liveNyquistRef.current = nextNyquist;
      smoothColsRef.current.fill(MIN_DB);
      peakColsRef.current.fill(MIN_DB);
      rawColsRef.current.fill(MIN_DB);
      ceilingHzRef.current = 0;
      hoverNormXRef.current = null;
      liveFftRef.current.reset();
      if (effectiveSr > 0) {
        liveFftRef.current.configure(effectiveSr);
        studioMetersRef.current.resetAll(effectiveSr);
      } else {
        studioMetersRef.current.resetAll();
      }
      drawNowRef.current?.();
      setStats((prev) => ({
        ...prev,
        nyquist: nextNyquist,
        ceilingHz: 0,
        clipped: false,
        interSampleClip: false,
        maxTruePeakDb: -100,
        momentaryLufs: -70,
        shortTermLufs: -70,
        psrDb: 0,
        oversampleFactor: getOversampleFactorForRate(effectiveSr),
        momentaryReady: false,
        shortTermReady: false,
      }));
    }, [trackId, sampleRate]);

    // Cache canvas CSS dimensions via ResizeObserver so rAF never triggers synchronous layout reads
    useEffect(() => {
      if (!stats.specReady) {
        canvasSizeRef.current = null;
        return;
      }
      const canvas = specCanvasRef.current;
      if (!canvas) return;

      const syncCanvasSize = () => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          canvasSizeRef.current = { width: rect.width, height: rect.height };
        }
      };

      syncCanvasSize();
      drawNowRef.current?.();

      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => {
        syncCanvasSize();
        drawNowRef.current?.();
      });
      ro.observe(canvas);
      return () => ro.disconnect();
    }, [stats.specReady]);

    // Single-source PCM subscription (with strict feature-detection fallback to subscribeSpectrum)
    useEffect(() => {
      let alive = true;
      let rafId: number | null = null;
      let lastStatsSync = -Infinity;
      let activeMode: SpectrumTapMode = 'unavailable';
      let pcmStream: PcmStream | null = null;
      let pcmReady = false;
      let offFormat: (() => void) | null = null;
      let offEnded: (() => void) | null = null;
      let stopFallbackSpectrum: SpectrumSubscription | null = null;

      const drawSpectrum = () => {
        const canvas = specCanvasRef.current;
        if (!canvas) return;
        const size = canvasSizeRef.current;
        drawLiveSpectrumCanvas({
          canvas,
          smooth: smoothColsRef.current,
          peak: peakColsRef.current,
          raw: rawColsRef.current,
          nyquist: liveNyquistRef.current,
          hoverNormX: hoverNormXRef.current,
          cssWidth: size?.width,
          cssHeight: size?.height,
        });
      };
      drawNowRef.current = drawSpectrum;

      const cancelRaf = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      };

      const syncStatsState = () => {
        const m = studioMetersRef.current.getSnapshot();
        const nextNyq = liveNyquistRef.current;
        const nextCeil = ceilingHzRef.current;
        setStats((prev) => ({
          ...prev,
          tapMode: activeMode,
          nyquist: nextNyq,
          ceilingHz: nextCeil,
          clipped: m.clipped,
          interSampleClip: m.interSampleClip,
          momentaryLufs: m.momentaryLufs,
          shortTermLufs: m.shortTermLufs,
          maxTruePeakDb: m.maxTruePeakDb,
          psrDb: m.psrDb,
          oversampleFactor:
            nextNyq > 0 ? getOversampleFactorForRate(nextNyq * 2) : m.oversampleFactor,
          momentaryReady: m.momentaryReady,
          shortTermReady: m.shortTermReady,
        }));
      };

      const loop = (now: number) => {
        if (!alive || document.hidden || !isPlayingRef.current) {
          rafId = null;
          return;
        }

        if (activeMode === 'pcm' && pcmStream && pcmReady && !pcmStream.ended) {
          const chunk = pcmStream.read();
          if (chunk && chunk.planes.length > 0 && chunk.planes[0].length > 0) {
            if (chunk.dropped > 0) {
              studioMetersRef.current.handleDiscontinuity();
              liveFftRef.current.handleDiscontinuity();
              lastStatsSync = -Infinity;
            }

            const streamSr = pcmStream.format?.sampleRate ?? 0;
            const sr = streamSr > 0 ? streamSr : sampleRateRef.current;
            if (sr > 0) {
              const realNyq = sr / 2;
              if (Math.abs(realNyq - liveNyquistRef.current) > 0.5) {
                liveNyquistRef.current = realNyq;
              }
              studioMetersRef.current.processPlanes(chunk.planes, sr, now);
              const fftReady = liveFftRef.current.pushPlanes(chunk.planes, sr);
              if (fftReady) {
                const ceil = liveFftRef.current.computeInto(
                  smoothColsRef.current,
                  peakColsRef.current,
                  rawColsRef.current,
                );
                if (ceil !== null && ceil > 0) {
                  ceilingHzRef.current = ceil;
                }
              }
            }
          } else {
            studioMetersRef.current.decayIdle(now, isPlayingRef.current);
          }
        }

        drawSpectrum();

        if (now - lastStatsSync > 260) {
          lastStatsSync = now;
          syncStatsState();
        }

        rafId = window.requestAnimationFrame(loop);
      };

      const startLoop = () => {
        if (
          !alive ||
          rafId !== null ||
          document.hidden ||
          !isPlayingRef.current ||
          activeMode !== 'pcm'
        ) {
          return;
        }
        rafId = window.requestAnimationFrame(loop);
      };
      startLoopRef.current = startLoop;

      const stopLoop = () => {
        cancelRaf();
        smoothColsRef.current.fill(MIN_DB);
        rawColsRef.current.fill(MIN_DB);
        drawSpectrum();
      };
      stopLoopRef.current = stopLoop;

      // Strict feature-detection fallback ONLY when subscribeStream is unavailable on the host
      const activateSpectrumFallback = () => {
        if (!alive || stopFallbackSpectrum) return;
        cancelRaf();
        const sub = subscribeAudioSpectrum(
          (frame) => {
            if (!alive || frame.output !== 'bins') return;
            const bins = frame.channels === 'stereo' ? frame.left : frame.spectrum;
            if (!Array.isArray(bins) || bins.length === 0) return;

            const sr =
              frame.sampleRate && frame.sampleRate > 0 ? frame.sampleRate : sampleRateRef.current;
            if (!Number.isFinite(sr) || sr <= 0) return;

            const fftSize = frame.fftSize && frame.fftSize > 0 ? frame.fftSize : 8192;
            const firstBin = frame.firstBin ?? 0;
            const nyquist = sr / 2;
            liveNyquistRef.current = nyquist;
            if (nyquist <= MIN_FREQ) return;

            const binHz = sr / fftSize;
            const logMin = Math.log10(MIN_FREQ);
            const logSpan = Math.log10(nyquist) - logMin;

            const smooth = smoothColsRef.current;
            const peak = peakColsRef.current;
            const raw = rawColsRef.current;

            for (let col = 0; col < NUM_COLS; col++) {
              const f0 = Math.pow(10, logMin + (col / NUM_COLS) * logSpan);
              const f1 = Math.pow(10, logMin + ((col + 1) / NUM_COLS) * logSpan);
              const fMid = Math.sqrt(f0 * f1);

              const bStart = Math.max(0, Math.ceil(f0 / binHz) - firstBin);
              const bEnd = Math.min(bins.length - 1, Math.floor(f1 / binHz) - firstBin);

              let val = MIN_DB;
              if (bEnd >= bStart + 1) {
                for (let b = bStart; b <= bEnd; b++) {
                  const v = bins[b];
                  if (Number.isFinite(v) && v > val) val = v;
                }
              } else {
                const exactBin = Math.max(0, Math.min(bins.length - 1, fMid / binHz - firstBin));
                const lo = Math.floor(exactBin);
                const hi = Math.min(bins.length - 1, lo + 1);
                const frac = exactBin - lo;
                const pwr =
                  dbToLinearPower(bins[lo], MIN_DB) * (1 - frac) +
                  dbToLinearPower(bins[hi], MIN_DB) * frac;
                val = linearPowerToDb(pwr, MIN_DB);
              }

              raw[col] = val;
              const prev = smooth[col];
              smooth[col] = val > prev ? prev * 0.25 + val * 0.75 : prev * 0.78 + val * 0.22;
              if (val > peak[col]) {
                peak[col] = val;
              }
            }

            if (frame.state === 'playing') {
              let run = 0;
              let detectedCol = -1;
              for (let col = NUM_COLS - 1; col >= 0; col--) {
                if (peak[col] >= BANDWIDTH_DB_THRESHOLD) {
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
                const hz = Math.pow(10, logMin + (detectedCol / (NUM_COLS - 1)) * logSpan);
                ceilingHzRef.current = Math.min(nyquist, hz);
              }
            }

            // In fallback mode frames already arrive at host fps; redraw directly without a polling rAF loop
            drawSpectrum();
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (now - lastStatsSync > 260) {
              lastStatsSync = now;
              syncStatsState();
            }
          },
          {
            output: 'bins',
            fftSize: 8192,
            fps: 30,
            channels: 'mix',
            minFrequency: MIN_FREQ,
            backgroundThrottle: true,
          },
        );

        if (!sub) {
          activeMode = 'unavailable';
          setStats((prev) => ({ ...prev, tapMode: 'unavailable', specReady: false }));
          return;
        }

        stopFallbackSpectrum = sub;
        activeMode = 'spectrum-fallback';
        setStats((prev) => ({ ...prev, tapMode: 'spectrum-fallback', specReady: true }));

        void sub.ready.then((outcome) => {
          if (!alive) return;
          if (!outcome.ok || outcome.output !== 'bins') {
            if (stopFallbackSpectrum === sub) {
              stopFallbackSpectrum();
              stopFallbackSpectrum = null;
            } else {
              sub();
            }
            activeMode = 'unavailable';
            const diagDetail = !outcome.ok
              ? [outcome.code, outcome.error].filter(Boolean).join(': ') || 'unknown error'
              : `unexpected output mode: ${String(outcome.output)}`;
            logDiag(
              'audio-console',
              'Fallback spectrum subscription rejected',
              diagDetail,
              'warn',
            );
            setStats((prev) => ({ ...prev, tapMode: 'unavailable', specReady: false }));
          }
        });
      };

      const publishCurrentStreamFormat = () => {
        if (!alive || !isPlayingRef.current || !pcmStream || pcmStream.ended) {
          emitPostDspFormat(null);
          return;
        }
        const fmt = pcmStream.format;
        if (fmt && fmt.sampleRate > 0 && fmt.channels > 0) {
          emitPostDspFormat({ sampleRate: fmt.sampleRate, channels: fmt.channels });
          liveNyquistRef.current = fmt.sampleRate / 2;
          studioMetersRef.current.configureSampleRate(fmt.sampleRate);
          liveFftRef.current.configure(fmt.sampleRate);
          syncStatsState();
        }
      };

      const stream = subscribeAudioStream({ bufferSeconds: 1.2, interval: 0.032 });
      if (stream) {
        pcmStream = stream;
        pcmStreamRef.current = stream;
        activeMode = 'pcm';
        setStats((prev) => ({ ...prev, tapMode: 'pcm', specReady: true }));

        offFormat = stream.onFormat((fmt) => {
          if (!alive) return;
          if (fmt.sampleRate > 0) {
            liveNyquistRef.current = fmt.sampleRate / 2;
            studioMetersRef.current.configureSampleRate(fmt.sampleRate);
            liveFftRef.current.configure(fmt.sampleRate);
            syncStatsState();
          }
          if (isPlayingRef.current && fmt.sampleRate > 0 && fmt.channels > 0) {
            emitPostDspFormat({ sampleRate: fmt.sampleRate, channels: fmt.channels });
          }
        });

        offEnded = stream.onEnded(() => {
          if (!alive) return;
          emitPostDspFormat(null);
        });

        void stream.ready.then((outcome) => {
          if (!alive) return;
          if (outcome.ok) {
            pcmReady = true;
            publishCurrentStreamFormat();
          } else {
            pcmReady = false;
            emitPostDspFormat(null);
            offFormat?.();
            offEnded?.();
            offFormat = null;
            offEnded = null;
            stream.unsubscribe();
            pcmStream = null;
            pcmStreamRef.current = null;
            const diagDetail =
              [outcome.code, outcome.error].filter(Boolean).join(': ') || 'unknown error';
            logDiag(
              'audio-console',
              'PCM audio stream subscription failed',
              diagDetail,
              outcome.code === 'NOT_SUPPORTED' ? 'warn' : 'error',
            );
            if (outcome.code === 'NOT_SUPPORTED') {
              activateSpectrumFallback();
            } else {
              activeMode = 'unavailable';
              setStats((prev) => ({ ...prev, tapMode: 'unavailable', specReady: false }));
            }
          }
        });

        publishCurrentStreamFormat();
      } else {
        emitPostDspFormat(null);
        activateSpectrumFallback();
      }

      const onVisibilityChange = () => {
        if (document.hidden) {
          cancelRaf();
        } else if (isPlayingRef.current && activeMode === 'pcm') {
          startLoop();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      drawSpectrum();
      if (isPlayingRef.current && !document.hidden && activeMode === 'pcm') {
        startLoop();
      }

      return () => {
        alive = false;
        startLoopRef.current = null;
        stopLoopRef.current = null;
        drawNowRef.current = null;
        pcmStreamRef.current = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        cancelRaf();
        offFormat?.();
        offEnded?.();
        emitPostDspFormat(null);
        pcmStream?.unsubscribe();
        stopFallbackSpectrum?.();
      };
    }, [emitPostDspFormat]);

    // Wake loop on play; immediately halt rAF & clear post-DSP format on pause
    useEffect(() => {
      if (isPlaying) {
        const stream = pcmStreamRef.current;
        if (stream && !stream.ended && stream.format) {
          const { sampleRate: sr, channels: ch } = stream.format;
          if (sr > 0 && ch > 0) {
            emitPostDspFormat({ sampleRate: sr, channels: ch });
          }
        }
        startLoopRef.current?.();
      } else {
        emitPostDspFormat(null);
        stopLoopRef.current?.();
      }
    }, [isPlaying, emitPostDspFormat]);

    const handleCanvasMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = specCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const padLeft = LIVE_SPECTRUM_PAD.left;
      const padRight = LIVE_SPECTRUM_PAD.right;
      const plotW = rect.width - padLeft - padRight;
      if (plotW <= 0) return;
      const x = e.clientX - rect.left - padLeft;
      if (x < 0 || x > plotW) {
        hoverNormXRef.current = null;
      } else {
        hoverNormXRef.current = x / plotW;
      }
      if (!isPlayingRef.current) {
        drawNowRef.current?.();
      }
    };

    const isPcmMode = stats.tapMode === 'pcm';
    const isFallbackMode = stats.tapMode === 'spectrum-fallback';
    const tapLabel = isFallbackMode ? FALLBACK_TAP_LABEL : PCM_TAP_LABEL;
    const isHiResStream = stats.nyquist > 24500;
    const hasUltrasonic = isHiResStream && stats.ceilingHz > 22500;
    const lufsGaugePct =
      Number.isFinite(stats.momentaryLufs) && stats.momentaryLufs > -68
        ? clamp(((stats.momentaryLufs + 36) / 36) * 100, 0, 100)
        : 0;

    const shortTermDisplay = stats.shortTermReady
      ? `${formatLufs(stats.shortTermLufs)} LUFS`
      : stats.shortTermLufs > -68
        ? `${formatLufs(stats.shortTermLufs)} LUFS (< 3 s)`
        : 'Warming (< 3 s)';

    const psrDisplay = stats.shortTermReady
      ? stats.psrDb > 0.5
        ? `${stats.psrDb.toFixed(1)} dB`
        : '—'
      : stats.psrDb > 0.5
        ? `${stats.psrDb.toFixed(1)} dB (< 3 s)`
        : '— (< 3 s)';

    const bandwidthDisplay =
      stats.nyquist <= 0
        ? 'Pending'
        : stats.ceilingHz > 1000
          ? `${formatFreq(stats.ceilingHz)} / ${formatFreq(stats.nyquist)}`
          : `Nyquist ${formatFreq(stats.nyquist)}`;

    return (
      <div className="spectrum-body">
        {/* Editorial Header: Loudness / Spectrum Kicker + Borderless Actions */}
        <div className="spectrum-console-head">
          <div className="spectrum-console-kicker">
            <span>{isPcmMode ? 'Momentary Loudness' : 'Live Spectrum'}</span>
            {isPcmMode &&
              (stats.interSampleClip ? (
                <span
                  className="spectrum-clip-flag"
                  title={`Inter-sample True Peak overshoot: ${formatTruePeak(stats.maxTruePeakDb)} dBTP`}
                >
                  · ISP {formatTruePeak(stats.maxTruePeakDb)}
                </span>
              ) : stats.clipped ? (
                <span className="spectrum-clip-flag" title="0.00 dBFS digital clipping detected">
                  · Clip
                </span>
              ) : null)}
          </div>

          <div className="spectrum-head-actions">
            <button
              type="button"
              className="engine-text-action"
              onMouseDown={(e) => e.preventDefault()}
              onClick={resetPeaks}
              title="Reset peak hold, True Peak & clip indicator"
            >
              <RotateCcw size={11} />
              <span>Reset</span>
            </button>
            {onExpand && (
              <button
                type="button"
                className="engine-text-action is-accent"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onExpand}
                title="Open Hi-Res Spectral Audit & Spectrogram"
              >
                <span>Spectral Audit</span>
                <ArrowUpRight size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Explicit Tap Point Disclosure */}
        <div className={`spectrum-tap-badge ${isFallbackMode ? 'is-fallback' : ''}`}>
          {tapLabel}
        </div>

        {isPcmMode && (
          <div className="spectrum-lufs-block">
            <div className="spectrum-lufs-readout">
              <span>{formatLufs(stats.momentaryLufs)}</span>
              <span className="spectrum-lufs-unit">LUFS</span>
            </div>
            <div
              className="dossier-gauge-track"
              title="Loudness scale: -36 to 0 LUFS (tick at -14 LUFS)"
            >
              <div className="dossier-gauge-fill" style={{ width: `${lufsGaugePct}%` }} />
              <span
                className="dossier-gauge-tick"
                style={{ left: `${((-14 + 36) / 36) * 100}%` }}
                title="−14 LUFS reference"
              />
            </div>
          </div>
        )}

        {/* Calibrated Monotonic PCHIP FFT Curve */}
        <div className="spectrum-canvas-stage">
          {!stats.specReady ? (
            <div className="output-empty">FFT spectrum unavailable on current host</div>
          ) : (
            <canvas
              ref={specCanvasRef}
              className="spectrum-canvas"
              onMouseMove={handleCanvasMove}
              onMouseLeave={() => {
                hoverNormXRef.current = null;
                if (!isPlayingRef.current) {
                  drawNowRef.current?.();
                }
              }}
            />
          )}
        </div>

        {/* Serene Hairline Acoustic Ledger */}
        <dl className="spectrum-ledger">
          {isPcmMode && (
            <>
              <div
                className={`spectrum-ledger-row ${!stats.shortTermReady ? 'is-warming' : ''}`}
                title="EBU R128 Short-Term Loudness (3.0 s window)"
              >
                <dt>Short-Term (3 s)</dt>
                <dd>{shortTermDisplay}</dd>
              </div>
              <div
                className={`spectrum-ledger-row ${stats.interSampleClip ? 'is-warn' : ''}`}
                title={`ITU-R BS.1770-4 ${stats.oversampleFactor}× Oversampled True Peak (dBTP)`}
              >
                <dt>{stats.oversampleFactor}× True Peak</dt>
                <dd>{formatTruePeak(stats.maxTruePeakDb)} dBTP</dd>
              </div>
              <div
                className={`spectrum-ledger-row ${!stats.shortTermReady ? 'is-warming' : ''}`}
                title="Peak-to-Short-Term Loudness Ratio (3.0 s window)"
              >
                <dt>PSR (3 s)</dt>
                <dd>{psrDisplay}</dd>
              </div>
            </>
          )}
          <div className="spectrum-ledger-row">
            <dt>{hasUltrasonic ? 'Ultrasonic Ceiling' : 'Bandwidth'}</dt>
            <dd className={hasUltrasonic ? 'is-hires' : undefined}>{bandwidthDisplay}</dd>
          </div>
        </dl>
      </div>
    );
  },
);

SpectrumAnalyzer.displayName = 'SpectrumAnalyzer';
