import React, { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Download, RefreshCw } from 'lucide-react';
import type { Track } from '@/types/models';
import { CoverArt } from '@/components/CoverArt';
import { formatSignedDb } from '@/utils/format';
import { OCTAVE_REF_NORM } from '@/utils/audioDsp';
import type { AuditMode, AuditProgress, HiResAuditReport, TonalBand } from '@/utils/hiresAudit';
import { clamp, clamp01 } from '@/utils/math';

function formatSampledBadge(analyzedSec: number): string {
  const safe = Number.isFinite(analyzedSec) ? Math.max(1, Math.round(analyzedSec)) : 1;
  return `Sampled (~${safe} s)`;
}

function safeKhz(hz: number): string {
  return Number.isFinite(hz) && hz >= 0 ? `${(hz / 1000).toFixed(1)} kHz` : '—';
}

function safeFixed(val: number, decimals: number): string {
  return Number.isFinite(val) ? val.toFixed(decimals) : '—';
}

function safeTruePeak(db: number): string {
  if (db === Number.NEGATIVE_INFINITY) return '−∞ dBTP';
  if (!Number.isFinite(db)) return '—';
  return `${db >= 0.005 ? '+' : ''}${db.toFixed(2)} dBTP`;
}

function safeLufs(val: number): string {
  if (val === Number.NEGATIVE_INFINITY) return '−∞ LUFS';
  if (!Number.isFinite(val)) return '—';
  return `${val.toFixed(1)} LUFS`;
}

function safeLra(val: number): string {
  if (!Number.isFinite(val)) return '—';
  return `${val.toFixed(1)} LU`;
}

function safeDb(val: number, unit = 'dB'): string {
  if (val === Number.NEGATIVE_INFINITY) return `−∞ ${unit}`;
  if (!Number.isFinite(val)) return '—';
  return `${val.toFixed(1)} ${unit}`;
}

function safeDr(dr: number): string {
  return Number.isFinite(dr) ? `DR${dr}` : 'DR—';
}

function describeDynamicCharacter(dr: number): string {
  if (!Number.isFinite(dr)) return '—';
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
  tooltip?: string;
}

/**
 * Computes an honest spectral coverage gauge:
 * - Standard 44.1 / 48 kHz lossless: linear coverage of the audible Nyquist band (0..nyquist).
 * - Hi-Res (> 48 kHz): dual-zone scale where 0..22.05 kHz occupies 0..60% (exact CD Limit tick at 60%)
 *   and genuine ultrasonic extension (22.05..min(nyquist, 48 kHz)) occupies 60..100%.
 */
function buildSpectralGauge(report: HiResAuditReport): SpectralGaugeModel {
  const safeNyq = Number.isFinite(report.nyquist) && report.nyquist > 0 ? report.nyquist : 0;
  const safeCeil =
    Number.isFinite(report.ceilingHz) && report.ceilingHz >= 0 ? report.ceilingHz : 0;
  const isHiRes = safeNyq > 24500;
  if (!isHiRes) {
    const pct =
      safeNyq > 0 && Number.isFinite(report.ceilingHz)
        ? clamp(Math.round((safeCeil / safeNyq) * 100), 0, 100)
        : 0;
    return {
      label: 'Audible Bandwidth',
      valueText: Number.isFinite(report.ceilingHz) ? `${pct}%` : '—',
      fillPct: pct,
      cdTickPct: null,
    };
  }

  const cdHz = 22050;
  const cdSplitPct = 60;
  const ultraCapHz = Math.min(safeNyq, 48000);
  const fillPct =
    safeCeil <= cdHz
      ? clamp01(safeCeil / cdHz) * cdSplitPct
      : cdSplitPct +
        clamp01((safeCeil - cdHz) / Math.max(1000, ultraCapHz - cdHz)) * (100 - cdSplitPct);

  const overCdKhz = (safeCeil - cdHz) / 1000;
  const valueText = !Number.isFinite(report.ceilingHz)
    ? '—'
    : overCdKhz >= 0.5
      ? `+${overCdKhz.toFixed(1)} kHz > CD`
      : safeKhz(safeCeil);

  const isCapped = safeNyq > 48000;
  return {
    label: isCapped ? 'Spectral Extension (48 kHz cap)' : 'Spectral Extension',
    valueText,
    fillPct: clamp(Math.round(fillPct), 0, 100),
    cdTickPct: cdSplitPct,
    tooltip: isCapped
      ? 'Dual-zone scale: 0–22.05 kHz (60%) · 22.05–48 kHz display cap (40%)'
      : undefined,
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
    const sampledLabel = auditReport?.isSampled
      ? formatSampledBadge(auditReport.analyzedSec)
      : null;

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
            Play a track to inspect its decoded spectral profile.
          </div>
        ) : auditing && !auditReport ? (
          <div className="dossier-progress-block">
            <div className="dossier-status-msg is-loading">
              <RefreshCw size={15} strokeWidth={1.7} className="spin-icon" />
              <span>{auditProgress?.stageLabel || 'Decoding 32-bit float PCM…'}</span>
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
            {auditError && (
              <div className="dossier-status-msg is-error" role="alert">
                <AlertTriangle size={14} strokeWidth={1.7} />
                <span>{auditError}</span>
              </div>
            )}
            <div className={`dossier-verdict is-${auditReport.verdict}`}>
              <div className="dossier-verdict-kicker">
                {isPositiveVerdict ? (
                  <CheckCircle2 size={14} strokeWidth={2} />
                ) : (
                  <AlertTriangle size={14} strokeWidth={2} />
                )}
                <span>Spectral Profile</span>
                {sampledLabel && <span className="dossier-sampled-tag">{sampledLabel}</span>}
              </div>
              <h3 className="dossier-verdict-title">{auditReport.verdictTitle}</h3>
              <p className="dossier-verdict-detail">{auditReport.verdictDetail}</p>
              <p className="dossier-verdict-caveat">
                Observes decoded frequency energy only; does not prove prior mastering chain.
              </p>
            </div>

            <div className="dossier-gauge" title={gauge.tooltip}>
              <div className="dossier-gauge-head">
                <span>{gauge.label}</span>
                <strong>
                  {auditReport.isSampled && Number.isFinite(auditReport.ceilingHz)
                    ? `~${gauge.valueText}`
                    : gauge.valueText}
                </strong>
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
              {auditReport.decodeTruncated && (
                <div
                  className="dossier-ledger-row is-warn"
                  title="The host truncated one or more decoded PCM windows; results reflect a partial decode."
                >
                  <dt>Incomplete Decode</dt>
                  <dd>Truncated by host</dd>
                </div>
              )}
              {auditReport.decodeResampled && (
                <div
                  className="dossier-ledger-row is-amber"
                  title="The host resampled the decoded PCM stream; spectral ceiling and bit-plane metrics reflect resampled output."
                >
                  <dt>Host-Resampled</dt>
                  <dd>Not native PCM</dd>
                </div>
              )}
              <div
                className="dossier-ledger-row"
                title={
                  auditReport.isSampled
                    ? `Estimated broadband ceiling across ${auditReport.passageCount} sampled passages (~${Math.max(1, Math.round(auditReport.analyzedSec))} s)`
                    : 'Observed broadband spectral ceiling across full decoded track'
                }
              >
                <dt>Effective Ceiling</dt>
                <dd>
                  {auditReport.isSampled && Number.isFinite(auditReport.ceilingHz) ? '~' : ''}
                  {safeKhz(auditReport.ceilingHz)}
                  {auditReport.isSampled && <span className="dossier-dd-tag">Est.</span>}
                </dd>
              </div>
              <div className="dossier-ledger-row">
                <dt>Nyquist Limit</dt>
                <dd>{safeKhz(auditReport.nyquist)}</dd>
              </div>
              <div
                className="dossier-ledger-row"
                title={
                  auditReport.drIsEstimated
                    ? `Estimated TT-DR (${safeFixed(auditReport.drExact, 1)} dB across ${auditReport.passageCount} passages) — run Full Track for exact AES17 TT-DR`
                    : `Exact AES17 TT-DR: ${safeFixed(auditReport.drExact, 1)} dB`
                }
              >
                <dt>Dynamic Range</dt>
                <dd>
                  {auditReport.drIsEstimated && Number.isFinite(auditReport.estimatedDr) ? '~' : ''}
                  {safeDr(auditReport.estimatedDr)}
                  <span className="dossier-dd-tag">
                    {auditReport.drIsEstimated
                      ? 'Est.'
                      : describeDynamicCharacter(auditReport.estimatedDr)}
                  </span>
                </dd>
              </div>
              <div
                className={`dossier-ledger-row ${Number.isFinite(auditReport.truePeakDb) && auditReport.truePeakDb > 0.05 ? 'is-warn' : ''}`}
                title={
                  auditReport.isSampled
                    ? `Estimated ${auditReport.truePeakOversample}× oversampled BS.1770 True Peak across ${auditReport.passageCount} sampled passages — run Full Track for exact True Peak`
                    : `${auditReport.truePeakOversample}× oversampled BS.1770 True Peak across full decoded track`
                }
              >
                <dt>{auditReport.truePeakOversample}× True Peak</dt>
                <dd>
                  {auditReport.isSampled && Number.isFinite(auditReport.truePeakDb) ? '~' : ''}
                  {safeTruePeak(auditReport.truePeakDb)}
                  {auditReport.isSampled && <span className="dossier-dd-tag">Est.</span>}
                </dd>
              </div>
              {auditReport.integratedLufs !== null && (
                <div
                  className="dossier-ledger-row"
                  title={
                    (auditReport.loudnessIsEstimated
                      ? `Estimated ITU-R BS.1770-4 / EBU R128 Integrated Loudness across ${auditReport.passageCount} passages — run Full Track for exact LUFS & LRA`
                      : auditReport.loudnessRangeLu !== null
                        ? `Exact EBU R128 Integrated Loudness (${safeLufs(auditReport.integratedLufs)}) · Loudness Range (EBU Tech 3342): ${safeLra(auditReport.loudnessRangeLu)}`
                        : `Exact EBU R128 Integrated Loudness: ${safeLufs(auditReport.integratedLufs)}`) +
                    (auditReport.loudnessLayoutAssumption
                      ? ` · ${auditReport.loudnessLayoutAssumption}`
                      : '')
                  }
                >
                  <dt>Loudness</dt>
                  <dd>
                    {auditReport.loudnessIsEstimated && Number.isFinite(auditReport.integratedLufs)
                      ? '~'
                      : ''}
                    {safeLufs(auditReport.integratedLufs)}
                    {auditReport.loudnessIsEstimated ? (
                      <span className="dossier-dd-tag">Est.</span>
                    ) : auditReport.loudnessRangeLu !== null ? (
                      <span className="dossier-dd-tag">
                        LRA {safeLra(auditReport.loudnessRangeLu)}
                      </span>
                    ) : null}
                  </dd>
                </div>
              )}
              {auditReport.loudnessLayoutAssumption && (
                <div className="dossier-ledger-row is-amber">
                  <dt>BS.1770 Layout</dt>
                  <dd>{auditReport.loudnessLayoutAssumption}</dd>
                </div>
              )}
              {auditReport.effectiveBitDepth !== null && (
                <div
                  className={`dossier-ledger-row ${auditReport.isZeroPaddedBitDepth ? 'is-amber' : ''}`}
                  title={
                    auditReport.bitDepthNote ??
                    'Q23 integer PCM bit-plane occupancy across 100% of decoded samples (active LSBs include dither/processing; not analog ENOB).'
                  }
                >
                  <dt>Bit-Plane Occupancy</dt>
                  <dd>
                    {auditReport.effectiveBitDepth}-bit
                    <span className="dossier-dd-tag">
                      {auditReport.isZeroPaddedBitDepth ? 'Zero-padded' : 'Active LSBs'}
                      {auditReport.isSampled ? ' · Est.' : ''}
                    </span>
                  </dd>
                </div>
              )}
              {auditReport.nyquist > 24500 &&
                (() => {
                  const ultraHiKhz = Math.min(30, (auditReport.nyquist * 0.94) / 1000);
                  const ultraRange =
                    ultraHiKhz < 29.95 ? `22.5–${ultraHiKhz.toFixed(1)}k` : '22.5–30k';
                  const ultraDbValid = Number.isFinite(auditReport.ultrasonicDb);
                  return (
                    <div
                      className="dossier-ledger-row"
                      title={
                        auditReport.isSampled
                          ? `Estimated ${ultraRange} Hz broadband energy across ${auditReport.passageCount} sampled passages`
                          : `Observed ${ultraRange} Hz broadband energy across full track`
                      }
                    >
                      <dt>Ultrasonic ({ultraRange})</dt>
                      <dd>
                        {!ultraDbValid
                          ? '—'
                          : auditReport.ultrasonicDb > -115
                            ? `${auditReport.isSampled ? '~' : ''}${safeDb(auditReport.ultrasonicDb)}`
                            : 'Noise floor'}
                        {auditReport.isSampled && <span className="dossier-dd-tag">Est.</span>}
                      </dd>
                    </div>
                  );
                })()}
              {auditReport.brickwallCutoffHz !== null && (
                <div className="dossier-ledger-row is-amber">
                  <dt>Brickwall Cutoff</dt>
                  <dd>
                    {Number.isFinite(auditReport.brickwallCutoffHz) ? '~' : ''}
                    {safeKhz(auditReport.brickwallCutoffHz)}
                    {auditReport.isSampled && <span className="dossier-dd-tag">Est.</span>}
                  </dd>
                </div>
              )}
              {auditReport.spuriousToneHz !== null && (
                <div className="dossier-ledger-row">
                  <dt>Narrowband Tone</dt>
                  <dd>
                    {Number.isFinite(auditReport.spuriousToneHz) ? '~' : ''}
                    {safeKhz(auditReport.spuriousToneHz)}
                    <span className="dossier-dd-tag">Excluded</span>
                  </dd>
                </div>
              )}
            </dl>

            <div className="dossier-tonal">
              <div className="dossier-tonal-head">
                <span className="dossier-section-label">Octave Distribution</span>
                {hoveredBand ? (
                  <span className="dossier-tonal-readout">
                    {hoveredBand.range} · {formatSignedDb(hoveredBand.tiltDb, 1)}
                  </span>
                ) : (
                  <span className="dossier-tonal-ref">
                    {sampledLabel
                      ? `${sampledLabel} · 0 dB/oct = Pink Slope`
                      : '0 dB/oct = Pink Slope'}
                  </span>
                )}
              </div>
              <div className="dossier-tonal-bars">
                <div className="dossier-tonal-stage">
                  <div
                    className="dossier-tonal-zero-line"
                    style={{ top: `${Math.round((1 - OCTAVE_REF_NORM) * 100)}%` }}
                    aria-hidden="true"
                  >
                    <span>0 dB</span>
                  </div>
                  {auditReport.tonalBands.map((b) => (
                    <div
                      key={b.label}
                      className={`dossier-tonal-track ${hoveredBand?.label === b.label ? 'is-hovered' : ''}`}
                      title={`${b.label} (${b.range}): ${formatSignedDb(b.tiltDb, 1)} vs. Midband (${safeDb(b.db, 'dBFS')})`}
                      onMouseEnter={() => setHoveredBand(b)}
                      onMouseLeave={() => setHoveredBand(null)}
                    >
                      <div
                        className="dossier-tonal-fill"
                        style={{ height: `${Math.round(b.norm * 100)}%` }}
                      />
                    </div>
                  ))}
                </div>
                <div className="dossier-tonal-labels">
                  {auditReport.tonalBands.map((b) => (
                    <span
                      key={b.label}
                      className={`dossier-tonal-label ${hoveredBand?.label === b.label ? 'is-hovered' : ''}`}
                      title={`${b.label} (${b.range}): ${formatSignedDb(b.tiltDb, 1)} vs. Midband (${safeDb(b.db, 'dBFS')})`}
                      onMouseEnter={() => setHoveredBand(b)}
                      onMouseLeave={() => setHoveredBand(null)}
                    >
                      {b.label}
                    </span>
                  ))}
                </div>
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
                        title="Full-track scan (exact TT-DR, EBU R128 LUFS/LRA, True Peak & peak-pooled spectrogram)"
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
