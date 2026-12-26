import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
import type { PlaybackSnapshot } from '@/types/models';
import { useAppActions } from '@/contexts/AppContext';
import { getModalPortalTarget } from '@/components/ModalShell';
import { StudioAuditDossier } from '@/components/studio/StudioAuditDossier';
import { formatSampleRate, trackKey } from '@/utils/format';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import {
  getCachedHiResAudit,
  runHiResAudit,
  type AuditMode,
  type AuditProgress,
  type HiResAuditReport,
} from '@/utils/hiresAudit';
import {
  AUDIT_RESPONSE_PAD,
  AUDIT_SPEC_PAD,
  clearAuditDrawCaches,
  computeAuditPlotRect,
  drawAuditCanvas,
  type AuditFreqScale,
  type AuditHoverPoint,
  type AuditSpecPalette,
} from '@/utils/analyzerDraw';
import { exportAuditReportPng } from '@/utils/auditExport';
import { readStorage, writeStorage } from '@/utils/storage';
import { fetchTrackTechInfo } from '@/services/fbActions';
import { logDiag } from '@/services/diagLog';
import '../styles/analyzer.css';

interface StudioAnalyzerModalProps {
  isOpen: boolean;
  playback: PlaybackSnapshot;
  coverUrl?: string | null;
  onClose: () => void;
}

type AuditVizMode = 'response' | 'spectrogram';

const STORAGE_FREQ_SCALE = 'atelier:audit:freqScale';
const STORAGE_SPEC_PALETTE = 'atelier:audit:specPalette';

function readStoredFreqScale(): AuditFreqScale {
  return readStorage(STORAGE_FREQ_SCALE) === 'log' ? 'log' : 'linear';
}

function readStoredSpecPalette(): AuditSpecPalette {
  return readStorage(STORAGE_SPEC_PALETTE) === 'thermal' ? 'thermal' : 'silver-gold';
}

export function getAuditLoadingFallbackLabel(mode: AuditMode): string {
  return mode === 'full'
    ? 'Scanning full track with adaptive stereo Blackman-Harris FFT…'
    : 'Computing adaptive stereo Blackman-Harris FFT across 5 balanced passages';
}

export const StudioAnalyzerModal: React.FC<StudioAnalyzerModalProps> = React.memo(
  ({ isOpen, playback, coverUrl, onClose }) => {
    const { showToast } = useAppActions();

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
    const [exportState, setExportState] = useState<'idle' | 'saving' | 'saved'>('idle');

    const canvasWrapRef = useRef<HTMLDivElement>(null);
    const auditCanvasRef = useRef<HTMLCanvasElement>(null);
    const canvasRectRef = useRef<DOMRect | null>(null);
    const hoverPointRef = useRef<AuditHoverPoint | null>(null);
    const hoverRafRef = useRef<number | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const exportingRef = useRef(false);
    const exportGenRef = useRef(0);
    const exportTimerRef = useRef<number | null>(null);
    const auditReportRef = useRef<HiResAuditReport | null>(auditReport);
    auditReportRef.current = auditReport;
    const mountedRef = useRef(true);
    const wasOpenRef = useRef(isOpen);

    const track = playback.track;
    const tech = playback.tech;
    const trackKeyStr = track ? trackKey(track) : '';
    const bgThumbUrl = useAmbientThumbUrl(isOpen ? coverUrl : null);

    const trackRef = useRef(track);
    trackRef.current = track;
    const techBitDepthRef = useRef<number | undefined>(tech?.bitDepth ?? undefined);
    techBitDepthRef.current = tech?.bitDepth ?? undefined;
    const lastTrackKeyRef = useRef<string>(trackKeyStr);

    // Clear stale audit ONLY when the active track actually changes (late tech.bitDepth hydration
    // must never abort an in-flight Quick or Full Track audit)
    useEffect(() => {
      if (trackKeyStr === lastTrackKeyRef.current) return;
      lastTrackKeyRef.current = trackKeyStr;

      abortRef.current?.abort();
      abortRef.current = null;
      exportGenRef.current++;
      exportingRef.current = false;
      if (exportTimerRef.current !== null) {
        window.clearTimeout(exportTimerRef.current);
        exportTimerRef.current = null;
      }
      setExportState('idle');
      hoverPointRef.current = null;
      setAuditProgress(null);
      setAuditMode('quick');

      const curTrack = trackRef.current;
      const cached = curTrack?.path
        ? getCachedHiResAudit(
            curTrack.path,
            curTrack.subsong ?? 0,
            'quick',
            techBitDepthRef.current,
          )
        : null;
      if (cached) {
        setAuditReport(cached);
        setAuditedPathKey(trackKeyStr);
        setAuditError(null);
        setAuditing(false);
      } else {
        setAuditReport(null);
        setAuditedPathKey('');
        setAuditError(null);
        setAuditing(false);
      }
    }, [trackKeyStr]);

    useEffect(() => {
      if (!isOpen) {
        exportGenRef.current++;
        exportingRef.current = false;
        if (exportTimerRef.current !== null) {
          window.clearTimeout(exportTimerRef.current);
          exportTimerRef.current = null;
        }
        setExportState('idle');
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
          setAuditing(false);
          setAuditProgress(null);
          if (auditReportRef.current) {
            setAuditMode(auditReportRef.current.mode);
          }
        }
        if (wasOpenRef.current) {
          clearAuditDrawCaches();
        }
      }
      wasOpenRef.current = isOpen;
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

    const hasAuditReport = auditReport !== null;

    // Observe actual canvas container size changes (window resize, DPI, layout shifts)
    useEffect(() => {
      if (!isOpen) return;
      const wrap = canvasWrapRef.current;
      if (!wrap || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        canvasRectRef.current = auditCanvasRef.current?.getBoundingClientRect() ?? null;
        setCanvasResizeTick((n) => n + 1);
      });
      observer.observe(wrap);
      return () => observer.disconnect();
    }, [isOpen, hasAuditReport]);

    useEffect(() => {
      writeStorage(STORAGE_FREQ_SCALE, freqScale);
    }, [freqScale]);

    useEffect(() => {
      writeStorage(STORAGE_SPEC_PALETTE, specPalette);
    }, [specPalette]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        exportingRef.current = false;
        abortRef.current?.abort();
        if (hoverRafRef.current !== null) {
          window.cancelAnimationFrame(hoverRafRef.current);
          hoverRafRef.current = null;
        }
        if (exportTimerRef.current !== null) {
          window.clearTimeout(exportTimerRef.current);
        }
        clearAuditDrawCaches();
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
          const resolvedDuration =
            Number.isFinite(playback.duration) && playback.duration > 0
              ? playback.duration
              : Number.isFinite(track.duration) && track.duration > 0
                ? track.duration
                : 0;

          if (resolvedDuration <= 0) {
            if (!ctrl.signal.aborted && mountedRef.current) {
              if (auditReportRef.current) {
                setAuditMode(auditReportRef.current.mode);
              }
              setAuditError(
                'Track duration is unknown; offline spectral audit requires a known duration.',
              );
            }
            return;
          }

          let resolvedBitDepth = tech?.bitDepth ?? undefined;
          let resolvedSampleRate = tech?.sampleRate || track.sampleRate || undefined;
          let resolvedChannels = tech?.channels || track.channels || undefined;
          let resolvedCodec = tech?.codec || track.codec || 'AUDIO';
          let resolvedEncoding = tech?.encoding || undefined;

          // Resolve authoritative bitDepth & encoding before auditing if track tech metadata is still hydrating
          if (tech === null) {
            try {
              const fetchedTech = await fetchTrackTechInfo(track);
              if (ctrl.signal.aborted || !mountedRef.current) return;
              if (fetchedTech) {
                resolvedBitDepth = fetchedTech.bitDepth ?? undefined;
                resolvedSampleRate = fetchedTech.sampleRate || resolvedSampleRate;
                resolvedChannels = fetchedTech.channels || resolvedChannels;
                resolvedCodec = fetchedTech.codec || resolvedCodec;
                resolvedEncoding = fetchedTech.encoding || resolvedEncoding;
              }
            } catch (techErr) {
              logDiag('spectral-audit', 'Pre-audit track metadata probe failed', techErr);
            }
          }

          const report = await runHiResAudit(
            track.path,
            track.subsong ?? 0,
            resolvedDuration,
            resolvedCodec,
            {
              mode: targetMode,
              bitDepth: resolvedBitDepth,
              sampleRate: resolvedSampleRate,
              channels: resolvedChannels,
              encoding: resolvedEncoding,
              signal: ctrl.signal,
              bypassCache,
              onProgress: (prog) => {
                if (!ctrl.signal.aborted && mountedRef.current) {
                  setAuditProgress(prog);
                }
              },
            },
          );
          if (!ctrl.signal.aborted && mountedRef.current) {
            setAuditReport(report);
            setAuditedPathKey(trackKeyStr);
          }
        } catch (err) {
          if (!ctrl.signal.aborted && mountedRef.current) {
            logDiag('spectral-audit', 'Spectral audit failed', err, 'error');
            if (auditReportRef.current) {
              setAuditMode(auditReportRef.current.mode);
            }
            setAuditError(
              err instanceof Error ? err.message : 'Unable to decode track PCM for spectral audit.',
            );
          }
        } finally {
          if (!ctrl.signal.aborted && mountedRef.current) {
            setAuditing(false);
            setAuditProgress(null);
          }
        }
      },
      [playback.duration, tech, track, trackKeyStr],
    );

    const handleSwitchAuditMode = useCallback(
      (nextMode: AuditMode) => {
        if (!track?.path) return;
        if (nextMode === auditMode && auditReport?.mode === nextMode && !auditing) return;

        const cached = getCachedHiResAudit(
          track.path,
          track.subsong ?? 0,
          nextMode,
          tech?.bitDepth ?? undefined,
        );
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
      [
        auditMode,
        auditReport?.mode,
        auditing,
        tech?.bitDepth,
        track?.path,
        track?.subsong,
        trackKeyStr,
        triggerAudit,
      ],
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

    const handleRetryOrReaudit = useCallback(() => {
      void triggerAudit(auditMode, true);
    }, [auditMode, triggerAudit]);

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
        const cached = getCachedHiResAudit(
          track.path,
          track.subsong ?? 0,
          'quick',
          tech?.bitDepth ?? undefined,
        );
        if (cached) {
          setAuditReport(cached);
          setAuditedPathKey(trackKeyStr);
          return;
        }
        void triggerAudit('quick', false);
      }
    }, [
      isOpen,
      track?.path,
      track?.subsong,
      tech?.bitDepth,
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
      const rect = canvasRectRef.current;
      drawAuditCanvas(canvas, auditReport, auditVizMode, {
        freqScale,
        specPalette,
        hover: hoverPointRef.current,
        cssWidth: rect ? Math.floor(rect.width) : undefined,
        cssHeight: rect ? Math.floor(rect.height) : undefined,
      });
    }, [isOpen, auditReport, auditVizMode, freqScale, specPalette]);

    useEffect(() => {
      canvasRectRef.current = auditCanvasRef.current?.getBoundingClientRect() ?? null;
      paintAuditCanvas();
    }, [paintAuditCanvas, canvasResizeTick]);

    const handleAuditMouseEnter = () => {
      const canvas = auditCanvasRef.current;
      if (canvas) {
        canvasRectRef.current = canvas.getBoundingClientRect();
      }
    };

    const handleAuditMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      const canvas = auditCanvasRef.current;
      if (!canvas) return;
      const rect = canvasRectRef.current ?? canvas.getBoundingClientRect();
      canvasRectRef.current = rect;
      const pad = auditVizMode === 'response' ? AUDIT_RESPONSE_PAD : AUDIT_SPEC_PAD;
      const { padLeft, padTop, plotW, plotH } = computeAuditPlotRect(rect.width, rect.height, pad);
      if (plotW <= 0 || plotH <= 0) return;

      const x = e.clientX - rect.left - padLeft;
      const y = e.clientY - rect.top - padTop;
      if (x >= 0 && x <= plotW && y >= 0 && y <= plotH) {
        hoverPointRef.current = {
          normX: x / plotW,
          normY: y / plotH,
        };
      } else {
        hoverPointRef.current = null;
      }

      if (hoverRafRef.current === null) {
        hoverRafRef.current = window.requestAnimationFrame(() => {
          hoverRafRef.current = null;
          paintAuditCanvas();
        });
      }
    };

    const handleAuditMouseLeave = () => {
      if (hoverRafRef.current !== null) {
        window.cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
      if (hoverPointRef.current !== null) {
        hoverPointRef.current = null;
        paintAuditCanvas();
      }
    };

    const codec = (tech?.codec || track?.codec || '').toUpperCase();
    const sr = tech?.sampleRate || track?.sampleRate || auditReport?.sampleRate || 0;
    const bps = tech?.bitDepth;
    const rateLabel = sr > 0 ? formatSampleRate(sr) : '';
    const formatSpec =
      bps && rateLabel ? `${bps}-bit/${rateLabel}` : bps ? `${bps}-bit` : rateLabel;
    const specSummary = [codec, formatSpec].filter(Boolean).join(' · ');

    const handleExportPng = useCallback(() => {
      if (!auditReport || exportingRef.current) return;
      exportingRef.current = true;
      const gen = exportGenRef.current;
      setExportState('saving');
      void (async () => {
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
          if (!mountedRef.current || gen !== exportGenRef.current) return;
          setExportState('saved');
          if (exportTimerRef.current !== null) window.clearTimeout(exportTimerRef.current);
          exportTimerRef.current = window.setTimeout(() => {
            if (mountedRef.current && gen === exportGenRef.current) setExportState('idle');
            exportTimerRef.current = null;
          }, 1800);
        } catch (err) {
          logDiag('spectral-audit', 'Failed to export PNG forensic report', err);
          if (mountedRef.current && gen === exportGenRef.current) {
            setExportState('idle');
            showToast('Failed to export PNG report');
          }
        } finally {
          if (gen === exportGenRef.current) {
            exportingRef.current = false;
          }
        }
      })();
    }, [
      auditReport,
      auditVizMode,
      coverUrl,
      freqScale,
      showToast,
      specPalette,
      specSummary,
      track?.album,
      track?.artist,
      track?.title,
    ]);

    if (!isOpen) return null;

    const portalTarget = getModalPortalTarget();
    if (!portalTarget) return null;

    return createPortal(
      <div
        className="studio-stage-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Spectral Audit"
      >
        {bgThumbUrl && (
          <img
            src={bgThumbUrl}
            alt=""
            aria-hidden="true"
            className="studio-stage-bg-art"
            decoding="async"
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
              <StudioAuditDossier
                track={track}
                coverUrl={coverUrl}
                specSummary={specSummary}
                auditMode={auditMode}
                auditing={auditing}
                auditProgress={auditProgress}
                auditError={auditError}
                auditReport={auditReport}
                exportState={exportState}
                onRetryAudit={handleRetryOrReaudit}
                onSwitchAuditMode={handleSwitchAuditMode}
                onCancelAudit={handleCancelAudit}
                onReaudit={handleRetryOrReaudit}
                onExportPng={handleExportPng}
              />

              <section className="studio-viz-stage">
                {auditReport ? (
                  <>
                    <div className="studio-viz-bar">
                      <span className="studio-viz-caption">
                        {auditVizMode === 'response'
                          ? `Frequency Response · ${freqScale === 'log' ? '20 Hz' : '0'} – ${(auditReport.nyquist / 1000).toFixed(1)} kHz · ${auditReport.fftSize}-pt FFT${auditReport.isSampled ? ` · Sampled (~${Math.max(1, Math.round(auditReport.analyzedSec))} s)` : ''}`
                          : auditReport.mode === 'full' || !auditReport.isSampled
                            ? `Time-Frequency Spectrogram · Full Track (${
                                auditReport.decodeTruncated
                                  ? 'Truncated Decode'
                                  : auditReport.specHasTimeGaps
                                    ? 'Sampled Envelopes'
                                    : 'Peak-Pooled'
                              }) · ${auditReport.fftSize}-pt`
                            : `Time-Frequency Spectrogram · ${auditReport.passageCount} Passages (Sampled ~${Math.max(1, Math.round(auditReport.analyzedSec))} s) · ${auditReport.fftSize}-pt`}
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
                        onMouseEnter={handleAuditMouseEnter}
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
                        <div className="studio-empty-title">Analyzing Decoded Spectrum…</div>
                        <div className="studio-empty-sub">
                          {auditProgress?.stageLabel || getAuditLoadingFallbackLabel(auditMode)}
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
