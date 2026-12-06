import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  StopCircle,
  X,
} from 'lucide-react';
import type { PlaybackOrder, PlaybackSnapshot } from '@/types/models';
import type {
  AudioEngineSnapshot,
  AudiophileComponentStatus,
  RgProcessingMode,
  RgSourceMode,
} from '@/services/audioEngine';
import { setScrubberMode, useScrubberMode } from '@/services/scrubberPrefs';
import { setShowRatings, useShowRatings } from '@/services/uiPrefs';

export interface SavedBypassState {
  presetIndex: number;
  guids: string[];
  label: string;
}

export const RG_SOURCE_OPTIONS: Array<{ value: RgSourceMode; label: string }> = [
  { value: 'none', label: 'Off' },
  { value: 'track', label: 'Track' },
  { value: 'album', label: 'Album' },
  { value: 'auto', label: 'Auto' },
];

export const ORDER_OPTIONS: Array<{ value: PlaybackOrder; label: string }> = [
  { value: 'default', label: 'Sequential' },
  { value: 'repeat-playlist', label: 'Repeat All' },
  { value: 'repeat-track', label: 'Repeat 1' },
  { value: 'shuffle-tracks', label: 'Shuffle Trk' },
  { value: 'shuffle-albums', label: 'Shuffle Alb' },
  { value: 'random', label: 'Random' },
];

const RG_PROC_OPTIONS: Array<{ value: RgProcessingMode; label: string }> = [
  { value: 'gain', label: 'Gain Only' },
  { value: 'gain_and_peak', label: 'Gain + Peak' },
  { value: 'peak', label: 'Peak Only' },
];

const BUFFER_PRESETS_MS = [50, 150, 350, 500, 1000] as const;

function formatPreamp(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)} dB`;
}

interface AudioEngineTabProps {
  playback: PlaybackSnapshot;
  engine: AudioEngineSnapshot;
  rgStageBadge?: string;
  components: AudiophileComponentStatus[];
  showComponents: boolean;
  onToggleShowComponents: () => void;
  mutating: boolean;
  showAddDsp: boolean;
  bypassSnapshot: SavedBypassState | null;
  pendingPureSteps: string[];
  currentBufferMs: number;
  hasSetOutputBufferMs: boolean;
  hasSetPlaybackOrder: boolean;
  hasToggleStopAfterCurrent: boolean;
  onPureBitPerfect: () => void;
  onScanCurrentTrackRg: () => void;
  onRgSource: (mode: RgSourceMode) => void;
  onRgProc: (proc: RgProcessingMode) => void;
  onPreampStep: (target: 'with' | 'without', nextVal: number) => void;
  onBypassOrRestoreDsp: () => void;
  onToggleAddDsp: () => void;
  onMoveDsp: (from: number, to: number) => void;
  onRemoveDsp: (index: number, name: string) => void;
  onAddDsp: (guid: string, name: string) => void;
  onApplyPreset: (index: number, name: string) => void;
  onBufferSelect: (ms: number) => void;
  onOrderSelect: (order: PlaybackOrder) => void;
  onToggleStopAfter: () => void;
}

export const AudioEngineTab: React.FC<AudioEngineTabProps> = React.memo(
  ({
    playback,
    engine,
    rgStageBadge,
    components,
    showComponents,
    onToggleShowComponents,
    mutating,
    showAddDsp,
    bypassSnapshot,
    pendingPureSteps,
    currentBufferMs,
    hasSetOutputBufferMs,
    hasSetPlaybackOrder,
    hasToggleStopAfterCurrent,
    onPureBitPerfect,
    onScanCurrentTrackRg,
    onRgSource,
    onRgProc,
    onPreampStep,
    onBypassOrRestoreDsp,
    onToggleAddDsp,
    onMoveDsp,
    onRemoveDsp,
    onAddDsp,
    onApplyPreset,
    onBufferSelect,
    onOrderSelect,
    onToggleStopAfter,
  }) => {
    const scrubberMode = useScrubberMode();
    const showRatings = useShowRatings();
    const installedCompCount = components.filter((c) => c.installed).length;

    return (
      <div className="engine-body">
        {pendingPureSteps.length > 0 && (
          <button
            type="button"
            className="engine-pure-banner"
            disabled={mutating}
            onClick={onPureBitPerfect}
          >
            <ShieldCheck size={14} />
            <span>Pure Bit-Perfect</span>
            <span className="engine-pure-hint">{pendingPureSteps.join(' · ')}</span>
          </button>
        )}

        {/* ReplayGain Controls */}
        <section className="engine-section">
          <div className="engine-section-head">
            <span className="engine-section-title">ReplayGain</span>
            <div className="engine-head-actions">
              {playback.track && (
                <button
                  type="button"
                  className="engine-mini-btn"
                  disabled={mutating}
                  onClick={onScanCurrentTrackRg}
                  title="Scan EBU R128 ReplayGain for the playing track"
                >
                  <ScanLine size={11} />
                  <span>Scan Track</span>
                </button>
              )}
              <span className="engine-section-status">
                {engine.rgSourceMode === 'none'
                  ? 'Bypassed'
                  : rgStageBadge && rgStageBadge !== 'Off'
                    ? `Now: ${rgStageBadge}`
                    : 'Active'}
              </span>
            </div>
          </div>

          <div className="engine-seg-group" role="radiogroup" aria-label="ReplayGain source mode">
            {RG_SOURCE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={engine.rgSourceMode === opt.value}
                disabled={mutating}
                className={`engine-seg-opt ${engine.rgSourceMode === opt.value ? 'is-active' : ''}`}
                onClick={() => onRgSource(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {engine.rgSourceMode !== 'none' && (
            <>
              <div className="engine-chip-row">
                {RG_PROC_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={mutating}
                    className={`engine-proc-pill ${engine.rgProcessingMode === opt.value ? 'is-active' : ''}`}
                    onClick={() => onRgProc(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="engine-preamp-grid">
                <div className="engine-preamp-item">
                  <span className="engine-preamp-label">With RG</span>
                  <div className="engine-stepper">
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => onPreampStep('with', engine.preampWithRg - 0.5)}
                      aria-label="Decrease ReplayGain preamp"
                    >
                      <Minus size={11} />
                    </button>
                    <button
                      type="button"
                      className="engine-stepper-val"
                      disabled={mutating}
                      title="Click to reset to 0.0 dB"
                      onClick={() => onPreampStep('with', 0)}
                    >
                      {formatPreamp(engine.preampWithRg)}
                    </button>
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => onPreampStep('with', engine.preampWithRg + 0.5)}
                      aria-label="Increase ReplayGain preamp"
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                </div>

                <div className="engine-preamp-item">
                  <span className="engine-preamp-label">No RG</span>
                  <div className="engine-stepper">
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => onPreampStep('without', engine.preampWithoutRg - 0.5)}
                      aria-label="Decrease non-RG preamp"
                    >
                      <Minus size={11} />
                    </button>
                    <button
                      type="button"
                      className="engine-stepper-val"
                      disabled={mutating}
                      title="Click to reset to 0.0 dB"
                      onClick={() => onPreampStep('without', 0)}
                    >
                      {formatPreamp(engine.preampWithoutRg)}
                    </button>
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => onPreampStep('without', engine.preampWithoutRg + 0.5)}
                      aria-label="Increase non-RG preamp"
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* DSP Chain & Presets */}
        <section className="engine-section">
          <div className="engine-section-head">
            <span className="engine-section-title">DSP Chain</span>
            <div className="engine-head-actions">
              {engine.dsps.length > 0 ? (
                <button
                  type="button"
                  className="engine-mini-btn"
                  disabled={mutating}
                  onClick={onBypassOrRestoreDsp}
                  title="Temporarily bypass all DSPs for A/B comparison"
                >
                  <span>Bypass All</span>
                </button>
              ) : bypassSnapshot ? (
                <button
                  type="button"
                  className="engine-mini-btn is-accent"
                  disabled={mutating}
                  onClick={onBypassOrRestoreDsp}
                  title={`Restore ${bypassSnapshot.label}`}
                >
                  <RotateCcw size={11} />
                  <span>Restore</span>
                </button>
              ) : null}

              <button
                type="button"
                className={`engine-mini-btn ${showAddDsp ? 'is-active' : ''}`}
                onClick={onToggleAddDsp}
              >
                <Plus size={11} />
                <span>Add DSP</span>
              </button>
            </div>
          </div>

          {engine.dsps.length === 0 ? (
            <div className="engine-empty-note">
              Bypassed — signal passes directly without DSP processing
            </div>
          ) : (
            <div className="engine-dsp-rack">
              {engine.dsps.map((d, idx) => (
                <div key={`${d.guid}-${d.index}`} className="engine-dsp-row">
                  <span className="engine-dsp-idx">{idx + 1}</span>
                  <span className="engine-dsp-name">{d.name}</span>
                  <div className="engine-dsp-actions">
                    {engine.dsps.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={mutating || idx === 0}
                          onClick={() => onMoveDsp(idx, idx - 1)}
                          title="Move earlier in chain"
                          aria-label={`Move ${d.name} up`}
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          type="button"
                          disabled={mutating || idx === engine.dsps.length - 1}
                          onClick={() => onMoveDsp(idx, idx + 1)}
                          title="Move later in chain"
                          aria-label={`Move ${d.name} down`}
                        >
                          <ArrowDown size={11} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => onRemoveDsp(idx, d.name)}
                      title={`Remove ${d.name}`}
                      aria-label={`Remove ${d.name}`}
                    >
                      <X size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {showAddDsp && (
            <div className="engine-add-list">
              {engine.availableDsps.length === 0 ? (
                <div className="engine-empty-note">Loading installed DSP processors…</div>
              ) : (
                engine.availableDsps.map((d) => (
                  <button
                    key={d.guid}
                    type="button"
                    disabled={mutating}
                    className="engine-preset-row"
                    onClick={() => onAddDsp(d.guid, d.name)}
                  >
                    <Plus size={12} className="engine-row-lead" />
                    <span className="engine-preset-name">{d.name}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {engine.presets.length > 0 && (
            <div className="engine-presets-block">
              <div className="engine-sub-label">Saved Presets</div>
              <div className="engine-preset-list">
                {engine.presets.map((p) => (
                  <button
                    key={`${p.index}-${p.name}`}
                    type="button"
                    disabled={mutating}
                    className={`engine-preset-row ${p.active ? 'is-active' : ''}`}
                    onClick={() => onApplyPreset(p.index, p.name)}
                  >
                    <span className="engine-preset-check">
                      {p.active && <Check size={13} />}
                    </span>
                    <span className="engine-preset-name">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Output Buffer & Playback Order */}
        {hasSetOutputBufferMs && (
          <section className="engine-section">
            <div className="engine-section-head">
              <span className="engine-section-title">Output Buffer</span>
              <span className="engine-section-status">{currentBufferMs} ms</span>
            </div>
            <div className="engine-chip-row">
              {BUFFER_PRESETS_MS.map((ms) => {
                const isNear = Math.abs(currentBufferMs - ms) <= 20;
                return (
                  <button
                    key={ms}
                    type="button"
                    disabled={mutating}
                    className={`engine-proc-pill ${isNear ? 'is-active' : ''}`}
                    onClick={() => onBufferSelect(ms)}
                  >
                    {ms} ms
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {(hasSetPlaybackOrder || hasToggleStopAfterCurrent) && (
          <section className="engine-section">
            <div className="engine-section-head">
              <span className="engine-section-title">Playback Order</span>
              {hasToggleStopAfterCurrent && (
                <button
                  type="button"
                  className={`engine-mini-btn ${playback.stopAfterCurrent ? 'is-accent' : ''}`}
                  onClick={onToggleStopAfter}
                  title="Stop playback automatically when the current track finishes"
                >
                  <StopCircle size={11} />
                  <span>Stop After</span>
                </button>
              )}
            </div>
            {hasSetPlaybackOrder && (
              <div className="engine-order-grid">
                {ORDER_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={mutating}
                    className={`engine-proc-pill ${playback.order === opt.value ? 'is-active' : ''}`}
                    onClick={() => onOrderSelect(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Seekbar Style Switch */}
        <section className="engine-section engine-inline-row">
          <div>
            <div className="engine-section-title">Seekbar Style</div>
            <div className="engine-empty-note">Right-click seekbar to toggle anytime</div>
          </div>
          <div className="engine-seg-two" role="radiogroup" aria-label="Seekbar style">
            <button
              type="button"
              role="radio"
              aria-checked={scrubberMode === 'minimal'}
              className={`engine-seg-opt ${scrubberMode === 'minimal' ? 'is-active' : ''}`}
              onClick={() => setScrubberMode('minimal')}
            >
              Minimal
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={scrubberMode === 'waveform'}
              className={`engine-seg-opt ${scrubberMode === 'waveform' ? 'is-active' : ''}`}
              onClick={() => setScrubberMode('waveform')}
            >
              Waveform
            </button>
          </div>
        </section>

        {/* Opt-in Track Star Ratings */}
        <section className="engine-section engine-inline-row">
          <div>
            <div className="engine-section-title">Track Ratings</div>
            <div className="engine-empty-note">Show 1–5★ controls &amp; Favorites filter</div>
          </div>
          <div className="engine-seg-two" role="radiogroup" aria-label="Show track ratings">
            <button
              type="button"
              role="radio"
              aria-checked={!showRatings}
              className={`engine-seg-opt ${!showRatings ? 'is-active' : ''}`}
              onClick={() => setShowRatings(false)}
            >
              Off
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={showRatings}
              className={`engine-seg-opt ${showRatings ? 'is-active' : ''}`}
              onClick={() => setShowRatings(true)}
            >
              On
            </button>
          </div>
        </section>

        {/* Audiophile Component Readiness Strip */}
        {components.length > 0 && (
          <section className="engine-section">
            <button
              type="button"
              className="engine-collapse-head"
              onClick={onToggleShowComponents}
              aria-expanded={showComponents}
            >
              <span className="engine-section-title">Audiophile Components</span>
              <span className="engine-collapse-meta">
                <span>
                  {installedCompCount}/{components.length} Ready
                </span>
                {showComponents ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
            </button>
            {showComponents && (
              <div className="engine-comp-list">
                {components.map((c) => (
                  <div key={c.id} className="engine-comp-row">
                    <span
                      className={`engine-comp-dot ${c.installed ? 'is-ok' : 'is-miss'}`}
                      aria-hidden="true"
                    />
                    <span className="engine-comp-name">{c.label}</span>
                    <span className="engine-comp-role">
                      {c.installed ? c.version || 'Installed' : c.role}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    );
  },
);

AudioEngineTab.displayName = 'AudioEngineTab';
