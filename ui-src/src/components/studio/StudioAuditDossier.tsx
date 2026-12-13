import React, { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Download, RefreshCw } from 'lucide-react';
import type { Track } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { formatSignedDb } from '@/utils/format';
import type { AuditMode, AuditProgress, HiResAuditReport, TonalBand } from '@/utils/hiresAudit';
import { clamp, clamp01 } from '@/utils/math';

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

export interface StudioAuditDossierProps {
  track: Track | null;
  coverUrl?: string | null;
  specSummary: string;
  auditMode: AuditMode;
  auditing: boolean;
  auditProgress: AuditProgress | null;
  auditError: string | null;
  auditReport: HiResAuditReport | null;
  exportState: 'idle' | 'saving' | 'saved';
  onRetryAudit: () => void;
  onSwitchAuditMode: (mode: AuditMode) => void;
  onCancelAudit: () => void;
  onReaudit: () => void;
  onExportPng: () => void;
}

export const StudioAuditDossier: React.FC<StudioAuditDossierProps> = React.memo(
  ({
    track,
    coverUrl,
    specSummary,
    auditMode,
    auditing,
    auditProgress,
    auditError,
    auditReport,
    exportState,
    onRetryAudit,
    onSwitchAuditMode,
    onCancelAudit,
    onReaudit,
    onExportPng,
  }) => {
    const [hoveredBand, setHoveredBand] = useState<TonalBand | null>(null);

    const gauge = auditReport ? buildSpectralGauge(auditReport) : null;
    const isPositiveVerdict =
      auditReport?.verdict === 'authentic-hires' ||
      auditReport?.verdict === 'dsd-noise-shaped' ||
      auditReport?.verdict === 'clean-lossless';
    const progressPct = auditProgress
      ? clamp(Math.round(auditProgress.fraction * 100), 4, 100)
      : 12;

    return (
      <aside className="studio-dossier">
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
              <div className="dossier-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        ) : auditError && !auditReport ? (
          <div className="dossier-status-msg is-error">
            <AlertTriangle size={16} strokeWidth={1.7} />
            <span>{auditError}</span>
            <button type="button" className="studio-ghost-action" onClick={onRetryAudit}>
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
                title={
                  auditReport.drIsEstimated
                    ? `Estimated TT-DR (${auditReport.drExact.toFixed(1)} dB across ${auditReport.passageCount} passages) — run Full Track for exact AES17 TT-DR`
                    : `Exact AES17 TT-DR: ${auditReport.drExact.toFixed(1)} dB`
                }
              >
                <dt>Dynamic Range</dt>
                <dd>
                  {auditReport.drIsEstimated ? '~' : ''}DR{auditReport.estimatedDr}
                  <span className="dossier-dd-tag">
                    {auditReport.drIsEstimated
                      ? 'Est.'
                      : describeDynamicCharacter(auditReport.estimatedDr)}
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
              {auditReport.integratedLufs !== null && (
                <div
                  className="dossier-ledger-row"
                  title={
                    auditReport.loudnessIsEstimated
                      ? `Estimated ITU-R BS.1770-4 / EBU R128 Integrated Loudness across ${auditReport.passageCount} passages — run Full Track for exact LUFS & LRA`
                      : auditReport.loudnessRangeLu !== null
                        ? `Exact EBU R128 Integrated Loudness (${auditReport.integratedLufs.toFixed(1)} LUFS) · Loudness Range (EBU Tech 3342): ${auditReport.loudnessRangeLu.toFixed(1)} LU`
                        : `Exact EBU R128 Integrated Loudness: ${auditReport.integratedLufs.toFixed(1)} LUFS`
                  }
                >
                  <dt>Loudness</dt>
                  <dd>
                    {auditReport.loudnessIsEstimated ? '~' : ''}
                    {auditReport.integratedLufs.toFixed(1)} LUFS
                    {auditReport.loudnessIsEstimated ? (
                      <span className="dossier-dd-tag">Est.</span>
                    ) : auditReport.loudnessRangeLu !== null ? (
                      <span className="dossier-dd-tag">
                        LRA {auditReport.loudnessRangeLu.toFixed(1)} LU
                      </span>
                    ) : null}
                  </dd>
                </div>
              )}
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
                      onClick={onCancelAudit}
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="dossier-progress-track">
                    <div className="dossier-progress-fill" style={{ width: `${progressPct}%` }} />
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
                        onClick={() => onSwitchAuditMode('quick')}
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
                        onClick={() => onSwitchAuditMode('full')}
                        title="Full-track stereo scan (exact TT-DR, EBU R128 LUFS/LRA, True Peak & continuous spectrogram)"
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
                      onClick={onReaudit}
                      title="Re-run offline spectral audit (bypass cache)"
                    >
                      <RefreshCw size={12} />
                      <span>Re-audit</span>
                    </button>

                    <button
                      type="button"
                      className={`studio-ghost-action ${exportState === 'saved' ? 'is-saved' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onExportPng}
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
    );
  },
);

StudioAuditDossier.displayName = 'StudioAuditDossier';
