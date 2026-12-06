import React from 'react';
import {
  AlertTriangle,
  AudioLines,
  Cpu,
  Disc3,
  ShieldCheck,
  SlidersHorizontal,
  Speaker,
  Volume2,
} from 'lucide-react';
import type {
  SignalPathReport,
  SignalVerdictKind,
  StageIconKind,
} from '@/services/signalPath';

interface SignalPathTabProps {
  report: SignalPathReport | null;
  quickTone: SignalVerdictKind;
  loading: boolean;
  onOpenEngineTab: () => void;
  onLockVolume: () => Promise<void>;
}

function renderStageIcon(kind: StageIconKind) {
  switch (kind) {
    case 'source':
      return <Disc3 size={14} />;
    case 'replaygain':
      return <SlidersHorizontal size={14} />;
    case 'dsp':
      return <Cpu size={14} />;
    case 'volume':
      return <Volume2 size={14} />;
    case 'output':
      return <Speaker size={14} />;
  }
}

function renderVerdictIcon(kind: SignalVerdictKind) {
  switch (kind) {
    case 'bit-perfect':
      return <ShieldCheck size={16} strokeWidth={2.1} />;
    case 'enhanced':
      return <SlidersHorizontal size={15} strokeWidth={2.1} />;
    case 'os-mixer':
      return <AlertTriangle size={15} strokeWidth={2.1} />;
    default:
      return <AudioLines size={15} strokeWidth={2.1} />;
  }
}

export const SignalPathTab: React.FC<SignalPathTabProps> = React.memo(
  ({ report, quickTone, loading, onOpenEngineTab, onLockVolume }) => (
    <>
      <div className="signal-hero">
        <div
          className={`signal-emblem is-${report?.verdict ?? quickTone}`}
          aria-hidden="true"
        >
          {renderVerdictIcon(report?.verdict ?? quickTone)}
        </div>
        <div className="signal-hero-copy">
          <div className="signal-hero-title">
            {report?.verdictTitle || 'Inspecting Signal Path…'}
          </div>
          {report?.verdictSubtitle && (
            <div className="signal-hero-sub">{report.verdictSubtitle}</div>
          )}
        </div>
      </div>

      {report && report.telemetryChips.length > 0 && (
        <div className="signal-telemetry-strip">
          {report.telemetryChips.map((chip, idx) => (
            <span
              key={`${chip.label}-${idx}`}
              className={`signal-chip ${chip.warn ? 'is-warn' : chip.highlight ? 'is-highlight' : ''}`}
            >
              {chip.label}
            </span>
          ))}
        </div>
      )}

      <div className="signal-rows">
        {!report || report.stages.length === 0 ? (
          <div className="output-empty">
            {loading
              ? 'Analyzing audio pipeline…'
              : 'Start playing a track to inspect Signal Path'}
          </div>
        ) : (
          report.stages.map((stage) => {
            const opensEngine = stage.id === 'replaygain' || stage.id === 'dsp';
            return (
              <div
                key={stage.id}
                className={`signal-row ${opensEngine ? 'is-interactive' : ''}`}
                onClick={opensEngine ? onOpenEngineTab : undefined}
                title={opensEngine ? 'Click to configure in Audio Engine' : undefined}
              >
                <div className={`signal-row-icon tone-${stage.tone}`} aria-hidden="true">
                  {renderStageIcon(stage.id)}
                </div>
                <div className="signal-row-main">
                  <div className="signal-row-label">{stage.label}</div>
                  <div className="signal-row-sub" title={stage.subtitle}>
                    {stage.subtitle}
                  </div>
                </div>
                {stage.action === 'lock-volume' ? (
                  <button
                    type="button"
                    className="signal-lock-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onLockVolume();
                    }}
                    title="Set volume to 0.00 dB (Bit-Perfect)"
                  >
                    Lock 0 dB
                  </button>
                ) : (
                  <span className={`signal-row-badge tone-${stage.tone}`}>
                    {stage.badge}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>
    </>
  ),
);

SignalPathTab.displayName = 'SignalPathTab';
