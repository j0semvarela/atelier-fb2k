import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import { subscribeAudioSpectrum, subscribeAudioStream } from '@/services/audioEngine';
import { StudioAudioMeters } from '@/utils/audioMeters';
import {
  drawLiveSpectrumCanvas,
  formatFreq,
  SPECTRUM_MIN_DB as MIN_DB,
  SPECTRUM_MIN_FREQ as MIN_FREQ,
  SPECTRUM_NUM_COLS as NUM_COLS,
} from '@/utils/analyzerDraw';
import { clamp } from '@/utils/math';

interface SpectrumAnalyzerProps {
  trackPath?: string;
  sampleRate: number;
  isPlaying: boolean;
  onExpand?: () => void;
}

const BANDWIDTH_DB_THRESHOLD = -66;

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
  ({ trackPath, sampleRate, isPlaying, onExpand }) => {
    const specCanvasRef = useRef<HTMLCanvasElement>(null);

    const smoothColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const peakColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const liveNyquistRef = useRef<number>(Math.max(22050, (sampleRate || 44100) / 2));
    const ceilingHzRef = useRef<number>(0);
    const hoverNormXRef = useRef<number | null>(null);
    const canvasSizeRef = useRef<{ width: number; height: number } | null>(null);
    const sampleRateRef = useRef<number>(sampleRate);
    sampleRateRef.current = sampleRate;
    const isPlayingRef = useRef<boolean>(isPlaying);
    isPlayingRef.current = isPlaying;
    const startLoopRef = useRef<(() => void) | null>(null);
    const drawNowRef = useRef<(() => void) | null>(null);

    const studioMetersRef = useRef<StudioAudioMeters>(new StudioAudioMeters(sampleRate || 48000));
    const pcmAvailableRef = useRef<boolean>(false);

    const [stats, setStats] = useState<{
      nyquist: number;
      ceilingHz: number;
      clipped: boolean;
      interSampleClip: boolean;
      momentaryLufs: number;
      shortTermLufs: number;
      maxTruePeakDb: number;
      crestDb: number;
      specReady: boolean;
    }>({
      nyquist: Math.max(22050, (sampleRate || 44100) / 2),
      ceilingHz: 0,
      clipped: false,
      interSampleClip: false,
      momentaryLufs: -70,
      shortTermLufs: -70,
      maxTruePeakDb: -100,
      crestDb: 0,
      specReady: true,
    });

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

    // Reset all DSP meter state whenever the playing track changes
    useEffect(() => {
      liveNyquistRef.current = Math.max(22050, (sampleRate || 44100) / 2);
      peakColsRef.current.fill(MIN_DB);
      ceilingHzRef.current = 0;
      hoverNormXRef.current = null;
      studioMetersRef.current.resetAll(sampleRate || 48000);
      drawNowRef.current?.();
      setStats((prev) => ({
        ...prev,
        nyquist: Math.max(22050, (sampleRate || 44100) / 2),
        ceilingHz: 0,
        clipped: false,
        interSampleClip: false,
        maxTruePeakDb: -100,
        momentaryLufs: -70,
        shortTermLufs: -70,
        crestDb: 0,
      }));
    }, [trackPath, sampleRate]);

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

    // Subscribe to live 8192-pt FFT bins + shared-memory PCM stream ONCE while mounted
    useEffect(() => {
      let alive = true;
      let rafId: number | null = null;
      let lastStatsSync = 0;

      const drawSpectrum = () => {
        const canvas = specCanvasRef.current;
        if (!canvas) return;
        const size = canvasSizeRef.current;
        drawLiveSpectrumCanvas({
          canvas,
          smooth: smoothColsRef.current,
          peak: peakColsRef.current,
          nyquist: liveNyquistRef.current,
          hoverNormX: hoverNormXRef.current,
          cssWidth: size?.width,
          cssHeight: size?.height,
        });
      };
      drawNowRef.current = drawSpectrum;

      const isSmoothSettled = () => {
        const smooth = smoothColsRef.current;
        for (let i = 0; i < smooth.length; i++) {
          if (smooth[i] > MIN_DB + 0.25) return false;
        }
        return true;
      };

      const isSettledIdle = () => {
        if (isPlayingRef.current) return false;
        if (!isSmoothSettled()) return false;
        const m = studioMetersRef.current.getSnapshot();
        return m.lPeakDb <= -99.5 && m.rPeakDb <= -99.5 && m.lHoldDb <= -99.5 && m.rHoldDb <= -99.5;
      };

      // 1) Subscribe to 8192-pt FFT bins for clean sub-bass resolution + full Nyquist range
      const stopSpectrum = subscribeAudioSpectrum(
        (frame) => {
          if (!alive || frame.output !== 'bins') return;
          const bins = frame.channels === 'stereo' ? frame.left : frame.spectrum;
          if (!Array.isArray(bins) || bins.length === 0) return;

          const sr =
            frame.sampleRate && frame.sampleRate > 0
              ? frame.sampleRate
              : sampleRateRef.current || 44100;
          const fftSize = frame.fftSize && frame.fftSize > 0 ? frame.fftSize : 8192;
          const firstBin = frame.firstBin ?? 0;
          const nyquist = Math.max(22050, sr / 2);
          liveNyquistRef.current = nyquist;

          const binHz = sr / fftSize;
          const logMin = Math.log10(MIN_FREQ);
          const logSpan = Math.log10(nyquist) - logMin;

          const smooth = smoothColsRef.current;
          const peak = peakColsRef.current;

          for (let col = 0; col < NUM_COLS; col++) {
            const f0 = Math.pow(10, logMin + (col / NUM_COLS) * logSpan);
            const f1 = Math.pow(10, logMin + ((col + 1) / NUM_COLS) * logSpan);
            const fMid = Math.sqrt(f0 * f1);

            let val = MIN_DB;
            if (f1 - f0 <= binHz * 1.25) {
              const exactBin = fMid / binHz - firstBin;
              const lo = Math.max(0, Math.min(bins.length - 1, Math.floor(exactBin)));
              const hi = Math.max(0, Math.min(bins.length - 1, lo + 1));
              const frac = Math.max(0, Math.min(1, exactBin - lo));
              const vLo = Number.isFinite(bins[lo]) ? bins[lo] : MIN_DB;
              const vHi = Number.isFinite(bins[hi]) ? bins[hi] : MIN_DB;
              val = vLo * (1 - frac) + vHi * frac;
            } else {
              const bStart = Math.max(0, Math.floor(f0 / binHz) - firstBin);
              const bEnd = Math.min(
                bins.length - 1,
                Math.max(bStart, Math.ceil(f1 / binHz) - firstBin),
              );
              for (let b = bStart; b <= bEnd; b++) {
                const v = bins[b];
                if (Number.isFinite(v) && v > val) val = v;
              }
            }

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

          if (!document.hidden && (frame.state === 'playing' || !isSettledIdle())) {
            startLoop();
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

      // 2) Subscribe to real 32-bit float PCM stream for True Peak & EBU R128 LUFS
      const pcmStream = subscribeAudioStream({ bufferSeconds: 0.3, interval: 0.032 });

      if (!stopSpectrum && !pcmStream) {
        drawSpectrum();
        return () => {
          alive = false;
          drawNowRef.current = null;
        };
      }

      if (stopSpectrum) {
        void stopSpectrum.ready.then((outcome) => {
          if (!alive) return;
          if (!outcome.ok || outcome.output !== 'bins') {
            setStats((prev) => ({ ...prev, specReady: false }));
          }
        });
      }

      if (pcmStream) {
        void pcmStream.ready.then((outcome) => {
          if (!alive) return;
          pcmAvailableRef.current = outcome.ok;
        });
      }

      const updateMeters = (now: number) => {
        const meters = studioMetersRef.current;

        if (pcmStream && pcmAvailableRef.current && !pcmStream.ended) {
          const chunk = pcmStream.read();
          if (chunk && chunk.planes.length > 0 && chunk.planes[0].length > 0) {
            meters.processPlanes(
              chunk.planes,
              pcmStream.format?.sampleRate || sampleRateRef.current || 48000,
              now,
            );
            return;
          }
        }
        meters.decayIdle(now, isPlayingRef.current);
      };

      const syncStatsState = () => {
        const m = studioMetersRef.current.getSnapshot();
        const nextNyq = liveNyquistRef.current;
        const nextCeil = ceilingHzRef.current;
        setStats((prev) => ({
          ...prev,
          nyquist: nextNyq,
          ceilingHz: nextCeil,
          clipped: m.clipped,
          interSampleClip: m.interSampleClip,
          momentaryLufs: m.momentaryLufs,
          shortTermLufs: m.shortTermLufs,
          maxTruePeakDb: m.maxTruePeakDb,
          crestDb: m.crestDb,
        }));
      };

      const loop = (now: number) => {
        if (!alive || document.hidden) {
          rafId = null;
          return;
        }

        if (!isPlayingRef.current) {
          const smooth = smoothColsRef.current;
          for (let i = 0; i < smooth.length; i++) {
            if (smooth[i] > MIN_DB) {
              smooth[i] = Math.max(MIN_DB, smooth[i] - 2.4);
            }
          }
        }

        drawSpectrum();
        updateMeters(now);

        if (now - lastStatsSync > 260) {
          lastStatsSync = now;
          syncStatsState();
        }

        if (isSettledIdle()) {
          rafId = null;
          syncStatsState();
          return;
        }

        rafId = window.requestAnimationFrame(loop);
      };

      const startLoop = () => {
        if (!alive || rafId !== null || document.hidden) return;
        rafId = window.requestAnimationFrame(loop);
      };
      startLoopRef.current = startLoop;

      const onVisibilityChange = () => {
        if (document.hidden) {
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
        } else if (isPlayingRef.current || !isSettledIdle()) {
          startLoop();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      drawSpectrum();
      if (isPlayingRef.current && !document.hidden) {
        startLoop();
      }

      return () => {
        alive = false;
        startLoopRef.current = null;
        drawNowRef.current = null;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        stopSpectrum?.();
        pcmStream?.unsubscribe();
      };
    }, []);

    // Wake animation loop whenever playback starts (and let it glide to rest on pause)
    useEffect(() => {
      if (isPlaying) {
        startLoopRef.current?.();
      }
    }, [isPlaying]);

    const handleCanvasMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = specCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const padLeft = 4;
      const padRight = 4;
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

    const isHiResStream = stats.nyquist > 24500;
    const hasUltrasonic = isHiResStream && stats.ceilingHz > 22500;
    const lufsGaugePct =
      Number.isFinite(stats.momentaryLufs) && stats.momentaryLufs > -68
        ? clamp(((stats.momentaryLufs + 36) / 36) * 100, 0, 100)
        : 0;

    return (
      <div className="spectrum-body">
        {/* Editorial Header: Momentary Loudness Hero + Borderless Actions */}
        <div className="spectrum-console-head">
          <div className="spectrum-console-kicker">
            <span>Momentary Loudness</span>
            {stats.interSampleClip ? (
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
            ) : null}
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

        {/* Frameless Floating Silky FFT Curve (Zero Box · Zero Grid) */}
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
          <div className="spectrum-ledger-row" title="EBU R128 Short-Term Loudness (3.0 s window)">
            <dt>Short-Term (3 s)</dt>
            <dd>{formatLufs(stats.shortTermLufs)} LUFS</dd>
          </div>
          <div
            className={`spectrum-ledger-row ${stats.interSampleClip ? 'is-warn' : ''}`}
            title="ITU-R BS.1770-4 4x Oversampled True Peak (dBTP)"
          >
            <dt>4× True Peak</dt>
            <dd>{formatTruePeak(stats.maxTruePeakDb)} dBTP</dd>
          </div>
          <div className="spectrum-ledger-row" title="Live Peak-to-Loudness Ratio (Dynamic Punch)">
            <dt>Crest / PLR</dt>
            <dd>{stats.crestDb > 0.5 ? `${stats.crestDb.toFixed(1)} dB` : '—'}</dd>
          </div>
          <div className="spectrum-ledger-row">
            <dt>{hasUltrasonic ? 'Ultrasonic Ceiling' : 'Bandwidth'}</dt>
            <dd className={hasUltrasonic ? 'is-hires' : undefined}>
              {stats.ceilingHz > 1000
                ? `${formatFreq(stats.ceilingHz)} / ${formatFreq(stats.nyquist)}`
                : `Nyquist ${formatFreq(stats.nyquist)}`}
            </dd>
          </div>
        </dl>
      </div>
    );
  },
);

SpectrumAnalyzer.displayName = 'SpectrumAnalyzer';
