import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  X,
} from 'lucide-react';
import type { PlaybackSnapshot } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { getModalPortalTarget } from '@/components/ModalShell';
import { SpectrumAnalyzer } from '@/components/SpectrumAnalyzer';
import { formatSampleRate } from '@/utils/format';
import { runHiResAudit, type HiResAuditReport } from '@/utils/hiresAudit';
import { drawAuditCanvas } from '@/utils/analyzerDraw';
import { clamp, clamp01 } from '@/utils/math';

interface StudioAnalyzerModalProps {
  isOpen: boolean;
  playback: PlaybackSnapshot;
  coverUrl?: string | null;
  onClose: () => void;
}

type StudioTab = 'live' | 'audit';
type AuditVizMode = 'response' | 'spectrogram';

function describeDynamicCharacter(dr: number): string {
  if (dr >= 13) return 'Wide';
  if (dr >= 9) return 'Balanced';
  if (dr >= 6) return 'Punchy';
  return 'Compressed';
}

export const StudioAnalyzerModal: React.FC<StudioAnalyzerModalProps> = React.memo(
  ({ isOpen, playback, coverUrl, onClose }) => {
    const [tab, setTab] = useState<StudioTab>('live');
    const [auditVizMode, setAuditVizMode] = useState<AuditVizMode>('response');
    const [auditing, setAuditing] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<HiResAuditReport | null>(null);
    const [auditedPathKey, setAuditedPathKey] = useState<string>('');
    const [canvasResizeTick, setCanvasResizeTick] = useState(0);

    const auditCanvasRef = useRef<HTMLCanvasElement>(null);
    const hoverNormXRef = useRef<number | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const track = playback.track;
    const tech = playback.tech;
    const trackKeyStr = track ? `${track.path}|${track.subsong ?? 0}` : '';

    // Clear stale audit if playing track changed; abort in-flight decode if modal closes
    useEffect(() => {
      if (trackKeyStr !== auditedPathKey) {
        abortRef.current?.abort();
        abortRef.current = null;
        setAuditReport(null);
        setAuditError(null);
        setAuditing(false);
      }
    }, [trackKeyStr, auditedPathKey]);

    useEffect(() => {
      if (!isOpen && abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
        setAuditing(false);
      }
    }, [isOpen]);

    // Capture Escape before App's global listener + redraw canvases on resize
    useEffect(() => {
      if (!isOpen) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          onClose();
        }
      };
      const onResize = () => setCanvasResizeTick((n) => n + 1);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', onResize, { passive: true });
      return () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onResize);
      };
    }, [isOpen, onClose]);

    useEffect(() => {
      return () => {
        abortRef.current?.abort();
      };
    }, []);

    const triggerAudit = useCallback(async () => {
      if (!track?.path || auditing) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setAuditing(true);
      setAuditError(null);

      try {
        const report = await runHiResAudit(
          track.path,
          track.subsong ?? 0,
          playback.duration || track.duration || 120,
          tech?.codec || track.codec || 'AUDIO',
          ctrl.signal,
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
        }
      }
    }, [auditing, playback.duration, tech?.codec, track, trackKeyStr]);

    // Auto-run Spectral Audit immediately upon opening the Audit tab
    useEffect(() => {
      if (
        isOpen &&
        tab === 'audit' &&
        track?.path &&
        !auditReport &&
        !auditing &&
        !auditError &&
        auditedPathKey !== trackKeyStr
      ) {
        void triggerAudit();
      }
    }, [
      isOpen,
      tab,
      track?.path,
      auditReport,
      auditing,
      auditError,
      auditedPathKey,
      trackKeyStr,
      triggerAudit,
    ]);

    const paintAuditCanvas = useCallback(() => {
      if (!isOpen || tab !== 'audit' || !auditReport) return;
      const canvas = auditCanvasRef.current;
      if (!canvas) return;
      drawAuditCanvas(canvas, auditReport, auditVizMode, hoverNormXRef.current);
    }, [isOpen, tab, auditReport, auditVizMode]);

    useEffect(() => {
      paintAuditCanvas();
    }, [paintAuditCanvas, canvasResizeTick]);

    const handleAuditMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (auditVizMode !== 'response') return;
      const canvas = auditCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const padLeft = 36;
      const padRight = 14;
      const plotW = rect.width - padLeft - padRight;
      if (plotW <= 0) return;
      const x = e.clientX - rect.left - padLeft;
      hoverNormXRef.current = x >= 0 && x <= plotW ? x / plotW : null;
      paintAuditCanvas();
    };

    const handleAuditMouseLeave = () => {
      if (hoverNormXRef.current !== null) {
        hoverNormXRef.current = null;
        paintAuditCanvas();
      }
    };

    if (!isOpen) return null;

    const portalTarget = getModalPortalTarget();
    if (!portalTarget) return null;

    const codec = (tech?.codec || track?.codec || '').toUpperCase();
    const sr = tech?.sampleRate || track?.sampleRate || 44100;
    const bps = tech?.bitDepth;
    const specSummary = [codec, bps ? `${bps}-bit/${formatSampleRate(sr)}` : formatSampleRate(sr)]
      .filter(Boolean)
      .join(' · ');

    const integrityPct = auditReport
      ? clamp(Math.round((auditReport.ceilingHz / auditReport.nyquist) * 100), 0, 100)
      : 0;
    const cdTickPct =
      auditReport && auditReport.nyquist > 24500
        ? clamp01(22050 / auditReport.nyquist) * 96
        : null;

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
        aria-label="Studio Audio Analyzer"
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
                {track?.album || 'Acoustic Lab'}
              </span>
            </div>

            <nav className="studio-tab-strip" role="tablist" aria-label="Studio analyzer views">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'live'}
                className={`studio-tab-link ${tab === 'live' ? 'is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setTab('live')}
              >
                Spectrum
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'audit'}
                className={`studio-tab-link ${tab === 'audit' ? 'is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setTab('audit')}
              >
                Spectral Audit
              </button>
            </nav>

            <div className="studio-header-right">
              <button
                type="button"
                className="studio-close-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
                title="Close (Esc)"
                aria-label="Close Studio Analyzer"
              >
                <X size={18} strokeWidth={1.7} />
              </button>
            </div>
          </header>

          <div className="studio-stage-body">
            {tab === 'live' ? (
              <SpectrumAnalyzer
                trackPath={track?.path}
                sampleRate={sr}
                isPlaying={playback.state === 'playing'}
                expanded
                dossierHeader={dossierAnchor}
              />
            ) : (
              <div className="studio-master-grid">
                {/* Left Editorial Mastering Certificate Dossier */}
                <aside className="studio-dossier">
                  {dossierAnchor}

                  {!track ? (
                    <div className="dossier-status-msg">
                      Play a track to generate its spectral authenticity dossier.
                    </div>
                  ) : auditing ? (
                    <div className="dossier-status-msg is-loading">
                      <RefreshCw size={16} strokeWidth={1.7} className="spin-icon" />
                      <span>Decoding 32-bit float PCM…</span>
                    </div>
                  ) : auditError ? (
                    <div className="dossier-status-msg is-error">
                      <AlertTriangle size={16} strokeWidth={1.7} />
                      <span>{auditError}</span>
                      <button
                        type="button"
                        className="studio-ghost-action"
                        onClick={() => void triggerAudit()}
                      >
                        <RefreshCw size={12} />
                        <span>Retry</span>
                      </button>
                    </div>
                  ) : auditReport ? (
                    <>
                      <div className={`dossier-verdict is-${auditReport.verdict}`}>
                        <div className="dossier-verdict-kicker">
                          {auditReport.verdict === 'authentic-hires' ||
                          auditReport.verdict === 'clean-lossless' ? (
                            <CheckCircle2 size={14} strokeWidth={2} />
                          ) : (
                            <AlertTriangle size={14} strokeWidth={2} />
                          )}
                          <span>Master Authenticity</span>
                        </div>
                        <h3 className="dossier-verdict-title">{auditReport.verdictTitle}</h3>
                        <p className="dossier-verdict-detail">{auditReport.verdictDetail}</p>
                      </div>

                      {/* Sleek Bandwidth Integrity Gauge */}
                      <div className="dossier-gauge">
                        <div className="dossier-gauge-head">
                          <span>Bandwidth Integrity</span>
                          <strong>{integrityPct}%</strong>
                        </div>
                        <div className="dossier-gauge-track">
                          <div
                            className={`dossier-gauge-fill is-${auditReport.verdict}`}
                            style={{ width: `${integrityPct}%` }}
                          />
                          {cdTickPct !== null && (
                            <span
                              className="dossier-gauge-tick"
                              style={{ left: `${cdTickPct}%` }}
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
                        <div className="dossier-ledger-row">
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
                            {auditReport.truePeakDb > 0 ? '+' : ''}
                            {auditReport.truePeakDb.toFixed(2)} dBTP
                          </dd>
                        </div>
                        {auditReport.nyquist > 24500 && (
                          <div className="dossier-ledger-row">
                            <dt>Ultrasonic (&gt;22k)</dt>
                            <dd>
                              {auditReport.ultrasonicDb > -115
                                ? `${auditReport.ultrasonicDb.toFixed(1)} dB`
                                : 'Noise floor'}
                            </dd>
                          </div>
                        )}
                      </dl>

                      {/* 5-Band Tonal Balance Signature */}
                      <div className="dossier-tonal">
                        <div className="dossier-section-label">Tonal Balance</div>
                        <div className="dossier-tonal-bars">
                          {auditReport.tonalBands.map((b) => (
                            <div
                              key={b.label}
                              className="dossier-tonal-col"
                              title={`${b.label} (${b.range}): ${b.db.toFixed(1)} dB`}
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

                      <div className="dossier-footer">
                        <button
                          type="button"
                          className="studio-ghost-action"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void triggerAudit()}
                          title="Re-run offline spectral audit"
                        >
                          <RefreshCw size={12} />
                          <span>Re-audit Track</span>
                        </button>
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
                            ? `Frequency Response · 0 – ${(auditReport.nyquist / 1000).toFixed(1)} kHz · Hover to inspect`
                            : (auditReport.passageCount ?? 3) >= 3
                              ? 'Time-Frequency Spectrogram · Intro, Mid & Climax Passages'
                              : 'Time-Frequency Spectrogram · Full Track'}
                        </span>
                        <div className="studio-sub-switch" role="tablist" aria-label="Audit visualization mode">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={auditVizMode === 'response'}
                            className={`studio-sub-btn ${auditVizMode === 'response' ? 'is-active' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setAuditVizMode('response')}
                          >
                            Response
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={auditVizMode === 'spectrogram'}
                            className={`studio-sub-btn ${auditVizMode === 'spectrogram' ? 'is-active' : ''}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setAuditVizMode('spectrogram')}
                          >
                            Spectrogram
                          </button>
                        </div>
                      </div>

                      <div className="studio-viz-canvas-wrap">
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
                            Computing 4096-pt FFT across intro, mid-track, and climax passages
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
            )}
          </div>
        </div>
      </div>,
      portalTarget,
    );
  },
);

StudioAnalyzerModal.displayName = 'StudioAnalyzerModal';
