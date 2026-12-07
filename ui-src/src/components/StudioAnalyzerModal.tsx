import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  RefreshCw,
  X,
} from 'lucide-react';
import type { PlaybackSnapshot } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { getModalPortalTarget } from '@/components/ModalShell';
import { formatSampleRate, formatSignedDb } from '@/utils/format';
import {
  getCachedHiResAudit,
  runHiResAudit,
  type AuditMode,
  type AuditProgress,
  type HiResAuditReport,
  type TonalBand,
} from '@/utils/hiresAudit';
import {
  AUDIT_RESPONSE_PAD,
  AUDIT_SPEC_PAD,
  drawAuditCanvas,
  type AuditFreqScale,
  type AuditHoverPoint,
  type AuditSpecPalette,
} from '@/utils/analyzerDraw';
import { exportAuditReportPng } from '@/utils/auditExport';
import { clamp, clamp01 } from '@/utils/math';

interface StudioAnalyzerModalProps {
  isOpen: boolean;
  playback: PlaybackSnapshot;
  coverUrl?: string | null;
  onClose: () => void;
}

type AuditVizMode = 'response' | 'spectrogram';

function describeDynamicCharacter(dr: number): string {
  if (dr >= 12) return 'Wide';
  if (dr >= 8) return 'Balanced';
  if (dr >= 6) return 'Punchy';
  return 'Compressed';
}

interface SpectralGaugeModel {
  label: string;
  valueText: string;
  fillPct: number;
  cdTickPct: number | null;
}

/**
 * Computes an honest spectral coverage gauge:
 * - Standard 44.1 / 48 kHz lossless: linear coverage of the audible Nyquist band (0..nyquist).
 * - Hi-Res (> 48 kHz): dual-zone scale where 0..22.05 kHz occupies 0..60% (exact CD Limit tick at 60%)
 *   and genuine ultrasonic extension (22.05..min(nyquist, 48 kHz)) occupies 60..100%.
 */
function buildSpectralGauge(report: HiResAuditReport): SpectralGaugeModel {
  const isHiRes = report.nyquist > 24500;
  if (!isHiRes) {
    const pct = clamp(Math.round((report.ceilingHz / Math.max(1, report.nyquist)) * 100), 0, 100);
    return {
      label: 'Audible Bandwidth',
      valueText: `${pct}%`,
      fillPct: pct,
      cdTickPct: null,
    };
  }

  const cdHz = 22050;
  const cdSplitPct = 60;
  const ultraCapHz = Math.min(report.nyquist, 48000);
  const fillPct =
    report.ceilingHz <= cdHz
      ? clamp01(report.ceilingHz / cdHz) * cdSplitPct
      : cdSplitPct +
        clamp01((report.ceilingHz - cdHz) / Math.max(1000, ultraCapHz - cdHz)) * (100 - cdSplitPct);

  const overCdKhz = (report.ceilingHz - cdHz) / 1000;
  const valueText =
    overCdKhz >= 0.5
      ? `+${overCdKhz.toFixed(1)} kHz > CD`
      : `${(report.ceilingHz / 1000).toFixed(1)} kHz`;

  return {
    label: 'Spectral Extension',
    valueText,
    fillPct: clamp(Math.round(fillPct), 0, 100),
    cdTickPct: cdSplitPct,
  };
}

const STORAGE_FREQ_SCALE = 'atelier:audit:freqScale';
const STORAGE_SPEC_PALETTE = 'atelier:audit:specPalette';

function readStoredFreqScale(): AuditFreqScale {
  try {
    return window.localStorage.getItem(STORAGE_FREQ_SCALE) === 'log' ? 'log' : 'linear';
  } catch {
    return 'linear';
  }
}

function readStoredSpecPalette(): AuditSpecPalette {
  try {
    return window.localStorage.getItem(STORAGE_SPEC_PALETTE) === 'thermal'
      ? 'thermal'
      : 'silver-gold';
  } catch {
    return 'silver-gold';
  }
}

export const StudioAnalyzerModal: React.FC<StudioAnalyzerModalProps> = React.memo(
  ({ isOpen, playback, coverUrl, onClose }) => {
    const [auditVizMode, setAuditVizMode] = useState<AuditVizMode>('response');
    const [freqScale, setFreqScale] = useState<AuditFreqScale>(readStoredFreqScale);
    const [specPalette, setSpecPalette] = useState<AuditSpecPalette>(readStoredSpecPalette);
    const [auditMode, setAuditMode] = useState<AuditMode>('quick');

    const [auditing, setAuditing] = useState(false);
    const [auditProgress, setAuditProgress] = useState<AuditProgress | null>(null);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<HiResAuditReport | null>(null);
    const [auditedPathKey, setAuditedPathKey] = useState<string>('');
    const [canvasResizeTick, setCanvasResizeTick] = useState(0);
    const [hoveredBand, setHoveredBand] = useState<TonalBand | null>(null);
    const [exportState, setExportState] = useState<'idle' | 'saving' | 'saved'>('idle');

    const canvasWrapRef = useRef<HTMLDivElement>(null);
    const auditCanvasRef = useRef<HTMLCanvasElement>(null);
    const hoverPointRef = useRef<AuditHoverPoint | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const exportTimerRef = useRef<number | null>(null);

    const track = playback.track;
    const tech = playback.tech;
    const trackKeyStr = track ? `${track.path}|${track.subsong ?? 0}` : '';

    // Clear stale audit if playing track changed; restore LRU cache hit immediately when present
    useEffect(() => {
      if (trackKeyStr !== auditedPathKey) {
        abortRef.current?.abort();
        abortRef.current = null;
        hoverPointRef.current = null;
        setHoveredBand(null);
        setAuditProgress(null);
        setAuditMode('quick');

        const cached = track?.path
          ? getCachedHiResAudit(track.path, track.subsong ?? 0, 'quick')
          : null;
        if (cached) {
          setAuditReport(cached);
          setAuditedPathKey(trackKeyStr);
          setAuditError(null);
          setAuditing(false);
        } else {
          setAuditReport(null);
          setAuditError(null);
          setAuditing(false);
        }
      }
    }, [trackKeyStr, auditedPathKey, track?.path, track?.subsong]);

    useEffect(() => {
      if (!isOpen && abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        setAuditing(false);
        setAuditProgress(null);
      }
    }, [isOpen]);

    // Capture Escape before App's global listener
    useEffect(() => {
      if (!isOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          onClose();
        }
      };
      window.addEventListener('keydown', onKey, true);
      return () => {
        window.removeEventListener('keydown', onKey, true);
      };
    }, [isOpen, onClose]);

    // Observe actual canvas container size changes (window resize, DPI, layout shifts)
    useEffect(() => {
      if (!isOpen) return;
      const wrap = canvasWrapRef.current;
      if (!wrap || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        setCanvasResizeTick((n) => n + 1);
      });
      observer.observe(wrap);
      return () => observer.disconnect();
    }, [isOpen, auditReport !== null]);

    useEffect(() => {
      try {
        window.localStorage.setItem(STORAGE_FREQ_SCALE, freqScale);
      } catch {
        // Ignore storage quota / privacy errors
      }
    }, [freqScale]);

    useEffect(() => {
      try {
        window.localStorage.setItem(STORAGE_SPEC_PALETTE, specPalette);
      } catch {
        // Ignore storage quota / privacy errors
      }
    }, [specPalette]);

    useEffect(() => {
      return () => {
        abortRef.current?.abort();
        if (exportTimerRef.current !== null) {
          window.clearTimeout(exportTimerRef.current);
        }
      };
    }, []);

    const triggerAudit = useCallback(
      async (targetMode: AuditMode, bypassCache = false) => {
        if (!track?.path) return;
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setAuditMode(targetMode);
        setAuditing(true);
        setAuditError(null);
        setAuditProgress(null);

        try {
          const report = await runHiResAudit(
            track.path,
            track.subsong ?? 0,
            playback.duration || track.duration || 120,
            tech?.codec || track.codec || 'AUDIO',
            {
              mode: targetMode,
              bitDepth: tech?.bitDepth ?? undefined,
              signal: ctrl.signal,
              bypassCache,
              onProgress: (prog) => {
                if (!ctrl.signal.aborted) {
                  setAuditProgress(prog);
                }
              },
            },
          );
          if (!ctrl.signal.aborted) {
            setAuditReport(report);
            setAuditedPathKey(trackKeyStr);
          }
        } catch (err) {
          if (!ctrl.signal.aborted) {
            setAuditError(
              err instanceof Error ? err.message : 'Unable to decode track PCM for spectral audit.',
            );
          }
        } finally {
          if (!ctrl.signal.aborted) {
            setAuditing(false);
            setAuditProgress(null);
          }
        }
      },
      [playback.duration, tech?.bitDepth, tech?.codec, track, trackKeyStr],
    );

    const handleSwitchAuditMode = useCallback(
      (nextMode: AuditMode) => {
        if (!track?.path) return;
        if (nextMode === auditMode && auditReport?.mode === nextMode && !auditing) return;

        const cached = getCachedHiResAudit(track.path, track.subsong ?? 0, nextMode);
        if (cached) {
          abortRef.current?.abort();
          abortRef.current = null;
          setAuditing(false);
          setAuditProgress(null);
          setAuditError(null);
          setAuditMode(nextMode);
          setAuditReport(cached);
          setAuditedPathKey(trackKeyStr);
          return;
        }
        void triggerAudit(nextMode, false);
      },
      [auditMode, auditReport?.mode, auditing, track?.path, track?.subsong, trackKeyStr, triggerAudit],
    );

    const handleCancelAudit = useCallback(() => {
      abortRef.current?.abort();
      abortRef.current = null;
      setAuditing(false);
      setAuditProgress(null);
      if (auditReport) {
        setAuditMode(auditReport.mode);
      }
    }, [auditReport]);

    // Auto-run Spectral Audit immediately upon opening the modal if not cached
    useEffect(() => {
      if (
        isOpen &&
        track?.path &&
        !auditReport &&
        !auditing &&
        !auditError &&
        auditedPathKey !== trackKeyStr
      ) {
        void triggerAudit('quick', false);
      }
    }, [
      isOpen,
      track?.path,
      auditReport,
      auditing,
      auditError,
      auditedPathKey,
      trackKeyStr,
      triggerAudit,
    ]);

    const paintAuditCanvas = useCallback(() => {
      if (!isOpen || !auditReport) return;
      const canvas = auditCanvasRef.current;
      if (!canvas) return;
      drawAuditCanvas(canvas, auditReport, auditVizMode, {
        freqScale,
        specPalette,
        hover: hoverPointRef.current,
      });
    }, [isOpen, auditReport, auditVizMode, freqScale, specPalette]);

    useEffect(() => {
      paintAuditCanvas();
    }, [paintAuditCanvas, canvasResizeTick]);

    const handleAuditMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = auditCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const pad = auditVizMode === 'response' ? AUDIT_RESPONSE_PAD : AUDIT_SPEC_PAD;
      const plotW = rect.width - pad.left - pad.right;
      const plotH = rect.height - pad.top - pad.bottom;
      if (plotW <= 0 || plotH <= 0) return;

      const x = e.clientX - rect.left - pad.left;
      const y = e.clientY - rect.top - pad.top;
      if (x >= 0 && x <= plotW && y >= 0 && y <= plotH) {
        hoverPointRef.current = {
          normX: x / plotW,
          normY: y / plotH,
        };
      } else {
        hoverPointRef.current = null;
      }
      paintAuditCanvas();
    };

    const handleAuditMouseLeave = () => {
      if (hoverPointRef.current !== null) {
        hoverPointRef.current = null;
        paintAuditCanvas();
      }
    };

    const codec = (tech?.codec || track?.codec || '').toUpperCase();
    const sr = tech?.sampleRate || track?.sampleRate || 44100;
    const bps = tech?.bitDepth;
    const specSummary = [codec, bps ? `${bps}-bit/${formatSampleRate(sr)}` : formatSampleRate(sr)]
      .filter(Boolean)
      .join(' · ');

    const handleExportPng = useCallback(async () => {
      if (!auditReport || exportState === 'saving') return;
      setExportState('saving');
      try {
        await exportAuditReportPng({
          report: auditReport,
          vizMode: auditVizMode,
          freqScale,
          specPalette,
          title: track?.title || 'Untitled Track',
          artist: track?.artist || 'Unknown Artist',
          album: track?.album || undefined,
          specSummary,
          coverUrl,
        });
        setExportState('saved');
        if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
        exportTimerRef.current = window.setTimeout(() => {
          setExportState('idle');
          exportTimerRef.current = null;
        }, 1800);
      } catch {
        setExportState('idle');
      }
    }, [
      auditReport,
      auditVizMode,
      coverUrl,
      exportState,
      freqScale,
      specPalette,
      specSummary,
      track?.album,
      track?.artist,
      track?.title,
    ]);

    if (!isOpen) return null;

    const portalTarget = getModalPortalTarget();
    if (!portalTarget) return null;

    const gauge = auditReport ? buildSpectralGauge(auditReport) : null;
    const isPositiveVerdict =
      auditReport?.verdict === 'authentic-hires' ||
      auditReport?.verdict === 'dsd-noise-shaped' ||
      auditReport?.verdict === 'clean-lossless';

    const progressPct = auditProgress ? clamp(Math.round(auditProgress.fraction * 100), 4, 100) : 12;

    const dossierAnchor = (
      <div className="dossier-anchor">
        <CoverArt
          src={coverUrl}
          alt={track?.album || 'Current Track'}
          className="dossier-cover"
          iconSize={26}
        />
        <div className="dossier-track-meta">
          <h2 className="dossier-track-title" title={track?.title}>
            {track?.title || 'No Active Track'}
          </h2>
          <div className="dossier-track-artist" title={track?.artist}>
            {track?.artist || 'Idle'}
          </div>
          {specSummary && <div className="dossier-track-spec">{specSummary}</div>}
        </div>
      </div>
    );

    return createPortal(
      <div
        className="studio-stage-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Spectral Audit"
      >
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            aria-hidden="true"
            className="studio-stage-bg-art"
          />
        )}
        <div className="studio-stage-scrim" aria-hidden="true" />

        <div className="studio-stage-inner">
          <header className="studio-stage-header">
            <div className="studio-header-left">
              <span className="studio-header-album">
                {track?.album ? `Spectral Audit · ${track.album}` : 'Spectral Audit'}
              </span>
            </div>

            <nav className="studio-tab-strip" role="tablist" aria-label="Spectral audit views">
              <button
                type="button"
                role="tab"
                aria-selected={auditVizMode === 'response'}
                className={`studio-tab-link ${auditVizMode === 'response' ? 'is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  hoverPointRef.current = null;
                  setAuditVizMode('response');
                }}
              >
                Frequency Response
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={auditVizMode === 'spectrogram'}
                className={`studio-tab-link ${auditVizMode === 'spectrogram' ? 'is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  hoverPointRef.current = null;
                  setAuditVizMode('spectrogram');
                }}
              >
                Spectrogram
              </button>
            </nav>

            <div className="studio-header-right">
              <button
                type="button"
                className="studio-close-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
                title="Close (Esc)"
                aria-label="Close Spectral Audit"
              >
                <X size={18} strokeWidth={1.7} />
              </button>
            </div>
          </header>

          <div className="studio-stage-body">
            <div className="studio-master-grid">
              {/* Left Editorial Mastering Certificate Dossier */}
              <aside className="studio-dossier">
                {dossierAnchor}

                {!track ? (
                  <div className="dossier-status-msg">
                    Play a track to generate its spectral authenticity dossier.
                  </div>
                ) : auditing && !auditReport ? (
                  <div className="dossier-progress-block">
                    <div className="dossier-status-msg is-loading">
                      <RefreshCw size={15} strokeWidth={1.7} className="spin-icon" />
                      <span>{auditProgress?.stageLabel || 'Decoding stereo 32-bit float PCM…'}</span>
                    </div>
                    <div className="dossier-progress-track">
                      <div
                        className="dossier-progress-fill"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                ) : auditError && !auditReport ? (
                  <div className="dossier-status-msg is-error">
                    <AlertTriangle size={16} strokeWidth={1.7} />
                    <span>{auditError}</span>
                    <button
                      type="button"
                      className="studio-ghost-action"
                      onClick={() => void triggerAudit(auditMode, true)}
                    >
                      <RefreshCw size={12} />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : auditReport && gauge ? (
                  <>
                    <div className={`dossier-verdict is-${auditReport.verdict}`}>
                      <div className="dossier-verdict-kicker">
                        {isPositiveVerdict ? (
                          <CheckCircle2 size={14} strokeWidth={2} />
                        ) : (
                          <AlertTriangle size={14} strokeWidth={2} />
                        )}
                        <span>Master Authenticity</span>
                      </div>
                      <h3 className="dossier-verdict-title">{auditReport.verdictTitle}</h3>
                      <p className="dossier-verdict-detail">{auditReport.verdictDetail}</p>
                    </div>

                    {/* Calibrated Spectral Extension / Bandwidth Gauge */}
                    <div className="dossier-gauge">
                      <div className="dossier-gauge-head">
                        <span>{gauge.label}</span>
                        <strong>{gauge.valueText}</strong>
                      </div>
                      <div className="dossier-gauge-track">
                        <div
                          className={`dossier-gauge-fill is-${auditReport.verdict}`}
                          style={{ width: `${gauge.fillPct}%` }}
                        />
                        {gauge.cdTickPct !== null && (
                          <span
                            className="dossier-gauge-tick"
                            style={{ left: `${gauge.cdTickPct}%` }}
                            title="22.05 kHz CD Limit"
                          />
                        )}
                      </div>
                    </div>

                    {/* Swiss Precision Spec Ledger */}
                    <dl className="dossier-ledger">
                      <div className="dossier-ledger-row">
                        <dt>Effective Ceiling</dt>
                        <dd>{(auditReport.ceilingHz / 1000).toFixed(1)} kHz</dd>
                      </div>
                      <div className="dossier-ledger-row">
                        <dt>Nyquist Limit</dt>
                        <dd>{(auditReport.nyquist / 1000).toFixed(1)} kHz</dd>
                      </div>
                      <div
                        className="dossier-ledger-row"
                        title={`TT-DR (AES17): ${auditReport.drExact.toFixed(1)} dB`}
                      >
                        <dt>Dynamic Range</dt>
                        <dd>
                          DR{auditReport.estimatedDr}
                          <span className="dossier-dd-tag">
                            {describeDynamicCharacter(auditReport.estimatedDr)}
                          </span>
                        </dd>
                      </div>
                      <div
                        className={`dossier-ledger-row ${auditReport.truePeakDb > 0.05 ? 'is-warn' : ''}`}
                      >
                        <dt>4× True Peak</dt>
                        <dd>
                          {auditReport.truePeakDb >= 0.005 ? '+' : ''}
                          {auditReport.truePeakDb.toFixed(2)} dBTP
                        </dd>
                      </div>
                      {auditReport.effectiveBitDepth !== null && (
                        <div
                          className={`dossier-ledger-row ${auditReport.isZeroPaddedBitDepth ? 'is-amber' : ''}`}
                        >
                          <dt>Effective Bit Depth</dt>
                          <dd>
                            {auditReport.effectiveBitDepth}-bit
                            <span className="dossier-dd-tag">
                              {auditReport.isZeroPaddedBitDepth ? 'Zero-padded' : 'Active'}
                            </span>
                          </dd>
                        </div>
                      )}
                      {auditReport.nyquist > 24500 && (
                        <div className="dossier-ledger-row">
                          <dt>Ultrasonic (22–30k)</dt>
                          <dd>
                            {auditReport.ultrasonicDb > -115
                              ? `${auditReport.ultrasonicDb.toFixed(1)} dB`
                              : 'Noise floor'}
                          </dd>
                        </div>
                      )}
                      {auditReport.brickwallCutoffHz !== null && (
                        <div className="dossier-ledger-row is-amber">
                          <dt>Brickwall Cutoff</dt>
                          <dd>{(auditReport.brickwallCutoffHz / 1000).toFixed(1)} kHz</dd>
                        </div>
                      )}
                      {auditReport.spuriousToneHz !== null && (
                        <div className="dossier-ledger-row">
                          <dt>Hardware Tone</dt>
                          <dd>
                            {(auditReport.spuriousToneHz / 1000).toFixed(1)} kHz
                            <span className="dossier-dd-tag">Ignored</span>
                          </dd>
                        </div>
                      )}
                    </dl>

                    {/* Pink-Calibrated 5-Band Tonal Balance Signature */}
                    <div className="dossier-tonal">
                      <div className="dossier-tonal-head">
                        <span className="dossier-section-label">Tonal Balance</span>
                        {hoveredBand ? (
                          <span className="dossier-tonal-readout">
                            {hoveredBand.range} · {formatSignedDb(hoveredBand.tiltDb, 1)}
                          </span>
                        ) : (
                          <span className="dossier-tonal-ref">vs. Studio Ref</span>
                        )}
                      </div>
                      <div className="dossier-tonal-bars">
                        {auditReport.tonalBands.map((b) => (
                          <div
                            key={b.label}
                            className={`dossier-tonal-col ${hoveredBand?.label === b.label ? 'is-hovered' : ''}`}
                            title={`${b.label} (${b.range}): ${formatSignedDb(b.tiltDb, 1)} vs. studio ref (${b.db.toFixed(1)} dBFS)`}
                            onMouseEnter={() => setHoveredBand(b)}
                            onMouseLeave={() => setHoveredBand(null)}
                          >
                            <div className="dossier-tonal-track">
                              <div
                                className="dossier-tonal-fill"
                                style={{ height: `${Math.round(b.norm * 100)}%` }}
                              />
                            </div>
                            <span>{b.label}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Scan Depth & Utility Footer */}
                    <div className="dossier-footer">
                      {auditing ? (
                        <div className="dossier-progress-block">
                          <div className="dossier-progress-head">
                            <span className="dossier-progress-label">
                              <RefreshCw size={11} strokeWidth={1.8} className="spin-icon" />
                              {auditProgress?.stageLabel || 'Scanning track…'}
                            </span>
                            <button
                              type="button"
                              className="studio-inline-cancel"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={handleCancelAudit}
                            >
                              Cancel
                            </button>
                          </div>
                          <div className="dossier-progress-track">
                            <div
                              className="dossier-progress-fill"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="dossier-mode-row">
                            <span className="dossier-mode-label">Scan Depth</span>
                            <div
                              className="studio-inline-toggle"
                              role="radiogroup"
                              aria-label="Audit scan depth"
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={auditMode === 'quick'}
                                className={`studio-inline-opt ${auditMode === 'quick' ? 'is-active' : ''}`}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleSwitchAuditMode('quick')}
                                title="Fast 5-passage stereo audit (~16 s)"
                              >
                                Quick
                              </button>
                              <span className="studio-inline-sep" aria-hidden="true">
                                /
                              </span>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={auditMode === 'full'}
                                className={`studio-inline-opt ${auditMode === 'full' ? 'is-active' : ''}`}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleSwitchAuditMode('full')}
                                title="Full-track stereo scan (exact TT-DR, True Peak & continuous spectrogram)"
                              >
                                Full Track
                              </button>
                            </div>
                          </div>

                          <div className="dossier-footer-actions">
                            <button
                              type="button"
                              className="studio-ghost-action"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => void triggerAudit(auditMode, true)}
                              title="Re-run offline spectral audit (bypass cache)"
                            >
                              <RefreshCw size={12} />
                              <span>Re-audit</span>
                            </button>

                            <button
                              type="button"
                              className={`studio-ghost-action ${exportState === 'saved' ? 'is-saved' : ''}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => void handleExportPng()}
                              disabled={exportState === 'saving'}
                              title="Export 1600×900 PNG forensic report"
                            >
                              {exportState === 'saved' ? (
                                <>
                                  <Check size={12} />
                                  <span>Saved PNG</span>
                                </>
                              ) : (
                                <>
                                  <Download size={12} />
                                  <span>{exportState === 'saving' ? 'Exporting…' : 'Export PNG'}</span>
                                </>
                              )}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                ) : null}
              </aside>

              {/* Right Acoustic Visualization Stage */}
              <section className="studio-viz-stage">
                {auditReport ? (
                  <>
                    <div className="studio-viz-bar">
                      <span className="studio-viz-caption">
                        {auditVizMode === 'response'
                          ? `Frequency Response · ${freqScale === 'log' ? '20 Hz' : '0'} – ${(auditReport.nyquist / 1000).toFixed(1)} kHz`
                          : auditReport.mode === 'full' || auditReport.passageCount <= 1
                            ? 'Time-Frequency Spectrogram · Full Track'
                            : `Time-Frequency Spectrogram · ${auditReport.passageCount} Passages`}
                      </span>

                      <div className="studio-viz-controls">
                        {auditVizMode === 'response' ? (
                          <div className="studio-viz-legend" aria-hidden="true">
                            <span className="studio-legend-item">
                              <span className="studio-legend-line is-mean" />
                              Mean
                            </span>
                            <span className="studio-legend-item">
                              <span className="studio-legend-line is-peak" />
                              Peak
                            </span>
                            {auditReport.nyquist > 24500 && (
                              <span className="studio-legend-item is-gold">
                                <span className="studio-legend-dot" />
                                Ultrasonic
                              </span>
                            )}
                          </div>
                        ) : (
                          <div
                            className="studio-inline-toggle"
                            role="radiogroup"
                            aria-label="Spectrogram palette"
                          >
                            <button
                              type="button"
                              role="radio"
                              aria-checked={specPalette === 'silver-gold'}
                              className={`studio-inline-opt ${specPalette === 'silver-gold' ? 'is-active' : ''}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setSpecPalette('silver-gold')}
                            >
                              Silver
                            </button>
                            <span className="studio-inline-sep" aria-hidden="true">
                              /
                            </span>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={specPalette === 'thermal'}
                              className={`studio-inline-opt ${specPalette === 'thermal' ? 'is-active' : ''}`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => setSpecPalette('thermal')}
                            >
                              Thermal
                            </button>
                          </div>
                        )}

                        <span className="studio-viz-divider" aria-hidden="true" />

                        <div
                          className="studio-inline-toggle"
                          role="radiogroup"
                          aria-label="Frequency axis scale"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={freqScale === 'linear'}
                            className={`studio-inline-opt ${freqScale === 'linear' ? 'is-active' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setFreqScale('linear')}
                          >
                            Lin
                          </button>
                          <span className="studio-inline-sep" aria-hidden="true">
                            /
                          </span>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={freqScale === 'log'}
                            className={`studio-inline-opt ${freqScale === 'log' ? 'is-active' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setFreqScale('log')}
                          >
                            Log
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="studio-viz-canvas-wrap" ref={canvasWrapRef}>
                      <canvas
                        ref={auditCanvasRef}
                        className="spectrogram-canvas"
                        onMouseMove={handleAuditMouseMove}
                        onMouseLeave={handleAuditMouseLeave}
                      />
                    </div>
                  </>
                ) : (
                  <div className="studio-empty-state">
                    {auditing ? (
                      <>
                        <RefreshCw size={22} strokeWidth={1.6} className="spin-icon" />
                        <div className="studio-empty-title">Auditing Master Spectrum…</div>
                        <div className="studio-empty-sub">
                          {auditProgress?.stageLabel ||
                            'Computing stereo 4096-pt Blackman-Harris FFT across 5 balanced passages'}
                        </div>
                      </>
                    ) : (
                      <div className="studio-empty-sub">
                        {auditError || 'Play a track to inspect its spectral profile.'}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>,
      portalTarget,
    );
  },
);

StudioAnalyzerModal.displayName = 'StudioAnalyzerModal';
