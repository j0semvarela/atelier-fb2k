import React, { useCallback, useEffect, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import { Maximize2, RotateCcw } from 'lucide-react';
import { StudioAudioMeters } from '@/utils/audioMeters';
import {
  drawLiveSpectrumCanvas,
  drawPhaseCorrelationCanvas,
  drawStereoMetersCanvas,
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
  expanded?: boolean;
  dossierHeader?: React.ReactNode;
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
  ({ trackPath, sampleRate, isPlaying, expanded = false, dossierHeader, onExpand }) => {
    const specCanvasRef = useRef<HTMLCanvasElement>(null);
    const meterCanvasRef = useRef<HTMLCanvasElement>(null);
    const phaseCanvasRef = useRef<HTMLCanvasElement>(null);

    const smoothColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const peakColsRef = useRef<Float32Array>(new Float32Array(NUM_COLS).fill(MIN_DB));
    const liveNyquistRef = useRef<number>(Math.max(22050, (sampleRate || 44100) / 2));
    const ceilingHzRef = useRef<number>(0);
    const hoverNormXRef = useRef<number | null>(null);
    const isPlayingRef = useRef<boolean>(isPlaying);
    isPlayingRef.current = isPlaying;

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
      phaseCorrelation: number;
      pcmReady: boolean;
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
      phaseCorrelation: 1,
      pcmReady: false,
      specReady: true,
    });

    const resetPeaks = useCallback(() => {
      peakColsRef.current.fill(MIN_DB);
      ceilingHzRef.current = 0;
      studioMetersRef.current.resetPeaks();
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

    // Subscribe to live 8192-pt FFT bins + shared-memory PCM stream ONLY while mounted
    useEffect(() => {
      if (!fb.isAvailable()) return;

      let alive = true;
      let rafId: number | null = null;
      let lastStatsSync = 0;

      // 1) Subscribe to 8192-pt FFT bins for clean sub-bass resolution + full Nyquist range
      const stopSpectrum = fb.audio.subscribeSpectrum(
        (frame) => {
          if (!alive || frame.output !== 'bins') return;
          const bins = frame.channels === 'stereo' ? frame.left : frame.spectrum;
          if (!Array.isArray(bins) || bins.length === 0) return;

          const sr = frame.sampleRate && frame.sampleRate > 0 ? frame.sampleRate : sampleRate || 44100;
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

      void stopSpectrum.ready.then((outcome) => {
        if (!alive) return;
        if (!outcome.ok || outcome.output !== 'bins') {
          setStats((prev) => ({ ...prev, specReady: false }));
        }
      });

      // 2) Subscribe to real 32-bit float PCM stream for True Peak, EBU R128 LUFS & Phase Correlation
      const pcmStream = fb.audio.subscribeStream({ bufferSeconds: 0.3, interval: 0.032 });
      void pcmStream.ready.then((outcome) => {
        if (!alive) return;
        pcmAvailableRef.current = outcome.ok;
        setStats((prev) => ({ ...prev, pcmReady: outcome.ok }));
      });

      const drawSpectrum = () => {
        const canvas = specCanvasRef.current;
        if (!canvas) return;
        drawLiveSpectrumCanvas({
          canvas,
          smooth: smoothColsRef.current,
          peak: peakColsRef.current,
          nyquist: liveNyquistRef.current,
          expanded,
          hoverNormX: hoverNormXRef.current,
        });
      };

      const drawMeters = (now: number) => {
        const meters = studioMetersRef.current;

        if (pcmAvailableRef.current && !pcmStream.ended) {
          const chunk = pcmStream.read();
          if (chunk && chunk.planes.length > 0 && chunk.planes[0].length > 0) {
            const left = chunk.planes[0];
            const right = chunk.planes.length > 1 ? chunk.planes[1] : left;
            meters.processBlock(
              left,
              right,
              pcmStream.format?.sampleRate || sampleRate || 48000,
              now,
            );
          } else {
            meters.decayIdle(now, isPlayingRef.current);
          }
        } else {
          meters.decayIdle(now, isPlayingRef.current);
        }

        const m = meters.getSnapshot();
        if (meterCanvasRef.current) drawStereoMetersCanvas(meterCanvasRef.current, m);
        if (phaseCanvasRef.current) drawPhaseCorrelationCanvas(phaseCanvasRef.current, m.phaseCorrelation);
      };

      const loop = (now: number) => {
        if (!alive) return;
        drawSpectrum();
        drawMeters(now);

        if (now - lastStatsSync > 260) {
          lastStatsSync = now;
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
            phaseCorrelation: m.phaseCorrelation,
          }));
        }

        rafId = window.requestAnimationFrame(loop);
      };

      rafId = window.requestAnimationFrame(loop);

      return () => {
        alive = false;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        stopSpectrum();
        pcmStream.unsubscribe();
      };
    }, [sampleRate, expanded]);

    const handleCanvasMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = specCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const padLeft = expanded ? 34 : 28;
      const padRight = expanded ? 14 : 10;
      const plotW = rect.width - padLeft - padRight;
      if (plotW <= 0) return;
      const x = e.clientX - rect.left - padLeft;
      if (x < 0 || x > plotW) {
        hoverNormXRef.current = null;
        return;
      }
      hoverNormXRef.current = x / plotW;
    };

    const isHiResStream = stats.nyquist > 24500;
    const hasUltrasonic = isHiResStream && stats.ceilingHz > 22500;
    const lufsGaugePct = Number.isFinite(stats.momentaryLufs) && stats.momentaryLufs > -68
      ? clamp(((stats.momentaryLufs + 36) / 36) * 100, 0, 100)
      : 0;

    if (expanded) {
      return (
        <div className="studio-master-grid">
          {/* Left Live Telemetry Dossier (exact locked geometry with Spectral Audit!) */}
          <aside className="studio-dossier">
            {dossierHeader}

            {/* Hero Momentary Loudness Display */}
            <div className="dossier-lufs-hero">
              <div className="dossier-section-label">Momentary Loudness · EBU R128</div>
              <div className="dossier-lufs-value">
                <span>{formatLufs(stats.momentaryLufs)}</span>
                <span className="dossier-lufs-unit">LUFS</span>
              </div>
              <div className="dossier-gauge-track" title="Loudness scale: -36 to 0 LUFS (tick at -14 LUFS)">
                <div
                  className="dossier-gauge-fill is-live-lufs"
                  style={{ width: `${lufsGaugePct}%` }}
                />
                <span
                  className="dossier-gauge-tick"
                  style={{ left: `${((-14 + 36) / 36) * 100}%` }}
                  title="−14 LUFS reference"
                />
              </div>
            </div>

            {/* Swiss Precision Live Telemetry Ledger */}
            <dl className="dossier-ledger">
              <div className="dossier-ledger-row" title="EBU R128 Short-Term Loudness (3.0 s window)">
                <dt>Short-Term (3 s)</dt>
                <dd>{formatLufs(stats.shortTermLufs)} LUFS</dd>
              </div>
              <div
                className={`dossier-ledger-row ${stats.interSampleClip ? 'is-warn' : ''}`}
                title="ITU-R BS.1770-4 4x Oversampled True Peak (dBTP)"
              >
                <dt>4× True Peak</dt>
                <dd>
                  {formatTruePeak(stats.maxTruePeakDb)} dBTP
                  {stats.interSampleClip && <span className="dossier-dd-tag is-warn">ISP</span>}
                </dd>
              </div>
              <div className="dossier-ledger-row" title="Live Peak-to-Loudness Ratio (Dynamic Punch)">
                <dt>Crest / PLR</dt>
                <dd>{stats.crestDb > 0.5 ? `${stats.crestDb.toFixed(1)} dB` : '—'}</dd>
              </div>
              <div className="dossier-ledger-row">
                <dt>{hasUltrasonic ? 'Ultrasonic Ceiling' : 'Live Bandwidth'}</dt>
                <dd className={hasUltrasonic ? 'is-hires-text' : undefined}>
                  {stats.ceilingHz > 1000
                    ? `${formatFreq(stats.ceilingHz)} / ${formatFreq(stats.nyquist)}`
                    : `Nyquist ${formatFreq(stats.nyquist)}`}
                </dd>
              </div>
            </dl>

            {/* Integrated Precision Stereo L/R & Phase Console */}
            <div className="dossier-meters">
              <div className="dossier-meters-head">
                <span>Stereo RMS · 4× Peak</span>
                <span>{stats.pcmReady ? '32-bit Float' : 'Idle'}</span>
              </div>
              <canvas ref={meterCanvasRef} className="spectrum-meter-canvas" />

              <div className="dossier-phase-row">
                <span className="phase-label">Phase</span>
                <span className="phase-scale">−1</span>
                <canvas ref={phaseCanvasRef} className="phase-meter-canvas" />
                <span className="phase-scale">+1</span>
                <span className="phase-val">
                  {stats.phaseCorrelation >= 0 ? '+' : ''}
                  {stats.phaseCorrelation.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="dossier-footer">
              <button
                type="button"
                className="studio-ghost-action"
                onMouseDown={(e) => e.preventDefault()}
                onClick={resetPeaks}
                title="Reset peak hold, True Peak & clip indicator"
              >
                <RotateCcw size={12} />
                <span>Reset Peaks</span>
              </button>
            </div>
          </aside>

          {/* Right Full-Height Silky Live FFT Stage */}
          <section className="studio-viz-stage">
            <div className="studio-viz-bar">
              <span className="studio-viz-caption">
                Real-Time 8192-pt FFT · 20 Hz – {formatFreq(stats.nyquist)} · Hover to inspect
              </span>
              <span className="studio-viz-meta">
                {stats.pcmReady ? '32-bit Float PCM' : 'Spectrum Active'}
              </span>
            </div>

            <div className="studio-viz-canvas-wrap">
              {!stats.specReady ? (
                <div className="studio-empty-state">FFT spectrum unavailable on current host</div>
              ) : (
                <canvas
                  ref={specCanvasRef}
                  className="spectrum-canvas"
                  onMouseMove={handleCanvasMove}
                  onMouseLeave={() => {
                    hoverNormXRef.current = null;
                  }}
                />
              )}
            </div>
          </section>
        </div>
      );
    }

    return (
      <div className="spectrum-body">
        <div className="spectrum-meta-row">
          <div className="spectrum-badges">
            <span className="spectrum-pill">Nyquist {formatFreq(stats.nyquist)}</span>
            {stats.ceilingHz > 1000 && (
              <span className={`spectrum-pill ${hasUltrasonic ? 'is-hires' : ''}`}>
                {hasUltrasonic
                  ? `Ultrasonic ${formatFreq(stats.ceilingHz)}`
                  : `Bandwidth ${formatFreq(stats.ceilingHz)}`}
              </span>
            )}
            {stats.interSampleClip ? (
              <span
                className="spectrum-pill is-clip"
                title={`Inter-sample True Peak overshoot: ${formatTruePeak(stats.maxTruePeakDb)} dBTP`}
              >
                ISP {formatTruePeak(stats.maxTruePeakDb)}
              </span>
            ) : stats.clipped ? (
              <span className="spectrum-pill is-clip" title="0.00 dBFS digital clipping detected">
                CLIP
              </span>
            ) : null}
          </div>

          <div className="spectrum-head-actions">
            {onExpand && !expanded && (
              <button
                type="button"
                className="engine-mini-btn"
                onClick={onExpand}
                title="Open Expanded Studio Analyzer & Hi-Res Spectrogram Audit"
              >
                <Maximize2 size={11} />
                <span>Studio</span>
              </button>
            )}
            <button
              type="button"
              className="engine-mini-btn"
              onClick={resetPeaks}
              title="Reset peak hold, True Peak & clip indicator"
            >
              <RotateCcw size={11} />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className={`spectrum-canvas-box ${expanded ? 'is-expanded' : ''}`}>
          {!stats.specReady ? (
            <div className="output-empty">FFT spectrum unavailable on current host</div>
          ) : (
            <canvas
              ref={specCanvasRef}
              className="spectrum-canvas"
              onMouseMove={handleCanvasMove}
              onMouseLeave={() => {
                hoverNormXRef.current = null;
              }}
            />
          )}
        </div>

        {/* Studio Telemetry Grid: EBU R128 LUFS (M / S), 4x True Peak (dBTP), Live Crest */}
        <div className="studio-kpi-grid">
          <div className="studio-kpi-card" title="EBU R128 Momentary Loudness (400 ms window)">
            <span className="studio-kpi-label">LUFS · M</span>
            <span className="studio-kpi-val">{formatLufs(stats.momentaryLufs)}</span>
          </div>
          <div className="studio-kpi-card" title="EBU R128 Short-Term Loudness (3.0 s window)">
            <span className="studio-kpi-label">LUFS · S</span>
            <span className="studio-kpi-val">{formatLufs(stats.shortTermLufs)}</span>
          </div>
          <div
            className={`studio-kpi-card ${stats.interSampleClip ? 'is-warn' : ''}`}
            title="ITU-R BS.1770-4 4x Oversampled True Peak (dBTP)"
          >
            <span className="studio-kpi-label">True Peak</span>
            <span className="studio-kpi-val">{formatTruePeak(stats.maxTruePeakDb)} dBTP</span>
          </div>
          <div className="studio-kpi-card" title="Live Peak-to-Loudness Ratio (Dynamic Punch)">
            <span className="studio-kpi-label">Crest / PLR</span>
            <span className="studio-kpi-val">
              {stats.crestDb > 0.5 ? `${stats.crestDb.toFixed(1)} dB` : '—'}
            </span>
          </div>
        </div>

        <div className="spectrum-meter-box">
          <div className="spectrum-meter-head">
            <span>Stereo Level (RMS / 4× True Peak)</span>
            <span>{stats.pcmReady ? '32-bit Float PCM' : 'Idle'}</span>
          </div>
          <canvas ref={meterCanvasRef} className="spectrum-meter-canvas" />

          <div className="phase-meter-row">
            <span className="phase-label">Phase</span>
            <span className="phase-scale">−1</span>
            <canvas ref={phaseCanvasRef} className="phase-meter-canvas" />
            <span className="phase-scale">+1</span>
            <span className="phase-val">
              {stats.phaseCorrelation >= 0 ? '+' : ''}
              {stats.phaseCorrelation.toFixed(2)}
            </span>
          </div>
        </div>
      </div>
    );
  },
);

SpectrumAnalyzer.displayName = 'SpectrumAnalyzer';
