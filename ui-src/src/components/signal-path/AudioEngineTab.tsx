import React, { useMemo, useState } from 'react';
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
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { HostOutputEntry, PlaybackOrder, PlaybackSnapshot } from '@/types/models';
import {
  REPLAYGAIN_PREAMP_MAX_DB,
  REPLAYGAIN_PREAMP_MIN_DB,
  type AudioEngineSnapshot,
  type HostRuntimeCapabilities,
  type HostVersionInfo,
  type RgProcessingMode,
  type RgSourceMode,
} from '@/services/audioEngine';
import { classifyOutputBackend } from '@/services/signalPath';
import { ToggleSwitch } from '@/components/FloatingControls';

export interface SavedBypassState {
  presetName: string;
}

export const RG_SOURCE_OPTIONS: Array<{ value: RgSourceMode; label: string }> = [
  { value: 'none', label: 'Off' },
  { value: 'track', label: 'Track' },
  { value: 'album', label: 'Album' },
  { value: 'auto', label: 'Auto' },
];

const ORDER_LABEL_MAP: Record<PlaybackOrder, string> = {
  default: 'Sequential',
  'repeat-playlist': 'Repeat All',
  'repeat-track': 'Repeat One',
  'shuffle-tracks': 'Shuffle Tracks',
  'shuffle-albums': 'Shuffle Albums',
  'shuffle-folders': 'Shuffle Folders',
  random: 'Random',
};

export const ORDER_OPTIONS: Array<{ value: PlaybackOrder; label: string }> = [
  { value: 'default', label: ORDER_LABEL_MAP.default },
  { value: 'repeat-playlist', label: ORDER_LABEL_MAP['repeat-playlist'] },
  { value: 'repeat-track', label: ORDER_LABEL_MAP['repeat-track'] },
  { value: 'shuffle-tracks', label: ORDER_LABEL_MAP['shuffle-tracks'] },
  { value: 'shuffle-albums', label: ORDER_LABEL_MAP['shuffle-albums'] },
  { value: 'shuffle-folders', label: ORDER_LABEL_MAP['shuffle-folders'] },
  { value: 'random', label: ORDER_LABEL_MAP.random },
];

const RG_PROC_OPTIONS: Array<{ value: RgProcessingMode; label: string }> = [
  { value: 'none', label: 'Off' },
  { value: 'gain', label: 'Gain Only' },
  { value: 'gain_and_peak', label: 'Gain + Peak' },
  { value: 'peak', label: 'Peak Only' },
];

const BUFFER_PRESETS_MS = [50, 150, 350, 500, 1000, 2000] as const;

function formatPreamp(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)} dB`;
}

const NON_WASAPI_NAMED_OUTPUT_RE = /\b(?:directsound|ds|upnp|null(?:\s+output)?|waveout)\b/i;

function getOutputEntryCapabilityLabels(entry: HostOutputEntry): string[] {
  const labels: string[] = [];
  if (entry.isLowLatency) labels.push('Low Latency');
  if (entry.isHighLatency) labels.push('High Latency');
  if (entry.supportsMultipleStreams) labels.push('Multi-Stream');
  if (entry.needsBitdepthConfig) labels.push('Bit-Depth');
  if (entry.needsDitherConfig) labels.push('Dither');
  return labels;
}

function formatHostRuntimeValue(versionInfo: HostVersionInfo): string {
  const parts: string[] = [];
  const label = versionInfo.foobar2000?.trim() || versionInfo.version?.trim() || '';
  if (label) parts.push(label);
  if (typeof versionInfo.is64bit === 'boolean') {
    parts.push(versionInfo.is64bit ? '64-bit' : '32-bit');
  }
  if (typeof versionInfo.isPortable === 'boolean') {
    parts.push(versionInfo.isPortable ? 'Portable' : 'Standard');
  }
  return parts.join(' · ');
}

function formatResolvedOutputEntryName(entry: HostOutputEntry): string {
  const kind = classifyOutputBackend(entry.name, undefined, entry);
  switch (kind) {
    case 'asio':
      return 'ASIO';
    case 'ks':
      return 'Kernel Streaming';
    case 'wasapi-exclusive':
      return 'WASAPI Exclusive';
    default: {
      const raw = entry.name.trim();
      if (raw && NON_WASAPI_NAMED_OUTPUT_RE.test(raw)) {
        return raw;
      }
      if (
        (entry.supportsMultipleStreams && !entry.needsBitdepthConfig) ||
        /^default$/i.test(raw) ||
        /^wasapi(?:\s*\(\s*shared\s*\))?$/i.test(raw)
      ) {
        return 'WASAPI Shared';
      }
      return raw || 'Standard Output';
    }
  }
}

function formatComponentDllId(filename: string | undefined): string {
  if (!filename) return '';
  return filename.trim().replace(/\.dll$/i, '');
}

interface AudioEngineTabProps {
  playback: PlaybackSnapshot;
  engine: AudioEngineSnapshot;
  rgStageBadge?: string;
  isTrackRgUntagged?: boolean;
  hostCapabilities: HostRuntimeCapabilities | null;
  activeOutputEntry: HostOutputEntry | null;
  showComponents: boolean;
  onToggleShowComponents: () => void;
  mutating: boolean;
  refreshError?: string | null;
  availableDspsLoaded?: boolean;
  showAddDsp: boolean;
  bypassSnapshot: SavedBypassState | null;
  pendingDspClearAction: 'bypass' | 'pure' | null;
  pendingPureSteps: string[];
  currentBufferMs: number;
  hasSetOutputBufferMs: boolean;
  hasSetPlaybackOrder: boolean;
  hasToggleStopAfterCurrent: boolean;
  onPureBitPerfect: () => void;
  onConfirmDspClear: () => void;
  onCancelDspClear: () => void;
  onScanCurrentTrackRg: () => void;
  onScanAlbumRg: () => void;
  onClearCurrentTrackRg: () => void;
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
    isTrackRgUntagged,
    hostCapabilities,
    activeOutputEntry,
    showComponents,
    onToggleShowComponents,
    mutating,
    refreshError,
    availableDspsLoaded = false,
    showAddDsp,
    bypassSnapshot,
    pendingDspClearAction,
    pendingPureSteps,
    currentBufferMs,
    hasSetOutputBufferMs,
    hasSetPlaybackOrder,
    hasToggleStopAfterCurrent,
    onPureBitPerfect,
    onConfirmDspClear,
    onCancelDspClear,
    onScanCurrentTrackRg,
    onScanAlbumRg,
    onClearCurrentTrackRg,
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
    const [dspQuery, setDspQuery] = useState('');
    const [orderExpanded, setOrderExpanded] = useState(false);

    const filteredAvailableDsps = useMemo(() => {
      const q = dspQuery.trim().toLowerCase();
      if (!q) return engine.availableDsps;
      return engine.availableDsps.filter((d) => d.name.toLowerCase().includes(q));
    }, [engine.availableDsps, dspQuery]);

    const currentOrderLabel =
      ORDER_OPTIONS.find((o) => o.value === playback.order)?.label ?? playback.order ?? 'Unknown';

    const hasSavedPreset =
      engine.activePresetIndex >= 0 &&
      Boolean(engine.activePreset && engine.activePreset.trim().length > 0);

    const outputCapabilityLabels = useMemo(
      () => (activeOutputEntry ? getOutputEntryCapabilityLabels(activeOutputEntry) : []),
      [activeOutputEntry],
    );

    const hostRuntimeValue = useMemo(
      () =>
        hostCapabilities?.versionInfo ? formatHostRuntimeValue(hostCapabilities.versionInfo) : '',
      [hostCapabilities?.versionInfo],
    );

    const activeOutputLabel = useMemo(
      () => (activeOutputEntry ? formatResolvedOutputEntryName(activeOutputEntry) : ''),
      [activeOutputEntry],
    );

    const hasRuntimeData = Boolean(
      hostCapabilities?.available &&
      (hostCapabilities.versionInfo ||
        activeOutputEntry ||
        hostCapabilities.components.length > 0 ||
        !hostCapabilities.failedDomains.includes('input-formats')),
    );

    return (
      <div className="engine-body">
        {refreshError && (
          <div className="engine-refresh-error output-empty" role="alert">
            {refreshError}
          </div>
        )}
        {pendingPureSteps.length > 0 && (
          <div className="engine-pure-bar">
            <button
              type="button"
              className="signal-pure-link"
              disabled={mutating}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onPureBitPerfect}
            >
              <ShieldCheck size={13} strokeWidth={2} />
              <span>Restore Bit-Perfect</span>
              <span className="signal-pure-hint">{pendingPureSteps.join(' · ')}</span>
            </button>
            {pendingDspClearAction === 'pure' && (
              <div className="engine-confirm-bar" role="alert">
                <p className="engine-confirm-text">
                  Active DSP chain has no saved preset. Clearing it will discard custom DSP
                  parameters and cannot be restored via SDK.
                </p>
                <div className="engine-confirm-actions">
                  <button
                    type="button"
                    className="engine-confirm-btn is-danger"
                    disabled={mutating}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onConfirmDspClear}
                  >
                    Clear DSP &amp; Continue
                  </button>
                  <button
                    type="button"
                    className="engine-confirm-btn"
                    disabled={mutating}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onCancelDspClear}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ReplayGain (Borderless Inline Text Selector) */}
        <section className="engine-section">
          <div className="engine-section-head">
            <span className="engine-section-title">ReplayGain</span>
            <div className="engine-head-actions">
              <span className="engine-section-status">
                {engine.rgSourceMode === 'none' || engine.rgProcessingMode === 'none'
                  ? 'Bypassed'
                  : rgStageBadge && rgStageBadge !== 'Off'
                    ? rgStageBadge
                    : 'Off'}
              </span>
            </div>
          </div>

          <div className="engine-text-tabs" role="radiogroup" aria-label="ReplayGain source mode">
            {RG_SOURCE_OPTIONS.map((opt) => {
              const selected = engine.rgSourceMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={mutating}
                  className={`engine-text-tab ${selected ? 'is-active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onRgSource(opt.value)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {playback.track && (
            <div className="engine-rg-actions">
              <button
                type="button"
                className="engine-text-action"
                disabled={mutating}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onScanCurrentTrackRg}
                title="Scan EBU R128 ReplayGain for the playing track"
              >
                <ScanLine size={12} />
                <span>Scan</span>
              </button>
              <button
                type="button"
                className="engine-text-action"
                disabled={mutating}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onScanAlbumRg}
                title="Scan EBU R128 ReplayGain for the playing album"
              >
                <ScanLine size={12} />
                <span>Scan Album</span>
              </button>
              <button
                type="button"
                className="engine-text-action"
                disabled={mutating}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClearCurrentTrackRg}
                title="Clear ReplayGain tags from the playing track"
              >
                <Trash2 size={12} />
                <span>Clear RG</span>
              </button>
            </div>
          )}

          {engine.rgSourceMode !== 'none' && (
            <div className="engine-rg-details">
              <div
                className="engine-inline-choices"
                role="radiogroup"
                aria-label="ReplayGain processing"
              >
                {RG_PROC_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={engine.rgProcessingMode === opt.value}
                    disabled={mutating}
                    className={`engine-inline-choice ${engine.rgProcessingMode === opt.value ? 'is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onRgProc(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="engine-preamp-rows">
                <div className="engine-preamp-row">
                  <span className="engine-preamp-label">Preamp with RG</span>
                  <div className="engine-stepper">
                    <button
                      type="button"
                      disabled={mutating || engine.preampWithRg <= REPLAYGAIN_PREAMP_MIN_DB}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('with', engine.preampWithRg - 0.5)}
                      aria-label="Decrease ReplayGain preamp"
                    >
                      <Minus size={12} />
                    </button>
                    <button
                      type="button"
                      className="engine-stepper-val"
                      disabled={mutating}
                      title="Click to reset to 0.0 dB"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('with', 0)}
                    >
                      {formatPreamp(engine.preampWithRg)}
                    </button>
                    <button
                      type="button"
                      disabled={mutating || engine.preampWithRg >= REPLAYGAIN_PREAMP_MAX_DB}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('with', engine.preampWithRg + 0.5)}
                      aria-label="Increase ReplayGain preamp"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>

                <div className="engine-preamp-row">
                  <span className="engine-preamp-label">Preamp without RG</span>
                  <div className="engine-stepper">
                    <button
                      type="button"
                      disabled={mutating || engine.preampWithoutRg <= REPLAYGAIN_PREAMP_MIN_DB}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('without', engine.preampWithoutRg - 0.5)}
                      aria-label="Decrease non-RG preamp"
                    >
                      <Minus size={12} />
                    </button>
                    <button
                      type="button"
                      className="engine-stepper-val"
                      disabled={mutating}
                      title="Click to reset to 0.0 dB"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('without', 0)}
                    >
                      {formatPreamp(engine.preampWithoutRg)}
                    </button>
                    <button
                      type="button"
                      disabled={mutating || engine.preampWithoutRg >= REPLAYGAIN_PREAMP_MAX_DB}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPreampStep('without', engine.preampWithoutRg + 0.5)}
                      aria-label="Increase non-RG preamp"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              </div>

              {isTrackRgUntagged && (
                <div className="engine-empty-note">
                  This track has no ReplayGain tags (0.00 dB pass-through) — click Scan above or
                  adjust Preamp without RG.
                </div>
              )}
            </div>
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
                  className="engine-text-action"
                  disabled={mutating}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onBypassOrRestoreDsp}
                  title={
                    hasSavedPreset
                      ? `Bypass preset "${engine.activePreset}" for A/B comparison`
                      : 'Clear unsaved DSP chain (confirmation required)'
                  }
                >
                  <span>Bypass</span>
                </button>
              ) : bypassSnapshot ? (
                <button
                  type="button"
                  className="engine-text-action is-accent"
                  disabled={mutating}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onBypassOrRestoreDsp}
                  title={`Restore preset "${bypassSnapshot.presetName}"`}
                >
                  <RotateCcw size={11} />
                  <span>Restore</span>
                </button>
              ) : null}

              <button
                type="button"
                className={`engine-text-action ${showAddDsp ? 'is-active' : ''}`}
                disabled={mutating}
                onMouseDown={(e) => e.preventDefault()}
                onClick={onToggleAddDsp}
              >
                {showAddDsp ? (
                  <span>Done</span>
                ) : (
                  <>
                    <Plus size={12} />
                    <span>Add</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {pendingDspClearAction === 'bypass' && (
            <div className="engine-confirm-bar" role="alert">
              <p className="engine-confirm-text">
                This DSP chain has no saved preset. Clearing it will discard custom DSP parameters
                and cannot be restored via SDK.
              </p>
              <div className="engine-confirm-actions">
                <button
                  type="button"
                  className="engine-confirm-btn is-danger"
                  disabled={mutating}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onConfirmDspClear}
                >
                  Clear DSP Chain
                </button>
                <button
                  type="button"
                  className="engine-confirm-btn"
                  disabled={mutating}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onCancelDspClear}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {engine.dsps.length === 0 ? (
            <div className="engine-empty-note">
              {engine.failedDomains.includes('dsp')
                ? 'Unable to read active DSP chain from foobar2000'
                : 'Bypassed — signal passes directly without DSP processing'}
            </div>
          ) : (
            <div className="engine-dsp-rack">
              {engine.dsps.map((d, idx) => (
                <div key={`${d.guid}-${d.index}`} className="engine-dsp-row">
                  <span className="engine-dsp-idx">{String(idx + 1).padStart(2, '0')}</span>
                  <span className="engine-dsp-name">{d.name}</span>
                  <div className="engine-dsp-actions">
                    {engine.dsps.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={mutating || idx === 0}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onMoveDsp(idx, idx - 1)}
                          title="Move earlier in chain"
                          aria-label={`Move ${d.name} up`}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={mutating || idx === engine.dsps.length - 1}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => onMoveDsp(idx, idx + 1)}
                          title="Move later in chain"
                          aria-label={`Move ${d.name} down`}
                        >
                          <ArrowDown size={12} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={mutating}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onRemoveDsp(idx, d.name)}
                      title={`Remove ${d.name}`}
                      aria-label={`Remove ${d.name}`}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {showAddDsp && (
            <div className="engine-add-wrap">
              {engine.availableDsps.length >= 6 && (
                <div className="engine-dsp-search">
                  <Search size={12} className="engine-dsp-search-icon" />
                  <input
                    type="text"
                    value={dspQuery}
                    onChange={(e) => setDspQuery(e.target.value)}
                    placeholder="Filter installed DSPs…"
                    aria-label="Filter installed DSPs"
                  />
                  {dspQuery && (
                    <button
                      type="button"
                      className="engine-dsp-search-clear"
                      onClick={() => setDspQuery('')}
                      aria-label="Clear DSP filter"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
              <div className="engine-add-list">
                {engine.availableDsps.length === 0 ? (
                  <div className="engine-empty-note">
                    {engine.failedDomains.includes('dsp-available')
                      ? 'Unable to load installed DSP processors'
                      : availableDspsLoaded
                        ? 'No DSP processors installed'
                        : 'Loading installed DSP processors…'}
                  </div>
                ) : filteredAvailableDsps.length === 0 ? (
                  <div className="engine-empty-note">No DSP matching “{dspQuery}”</div>
                ) : (
                  filteredAvailableDsps.map((d) => (
                    <button
                      key={d.guid}
                      type="button"
                      disabled={mutating}
                      className="engine-preset-row"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onAddDsp(d.guid, d.name)}
                    >
                      <Plus size={12} className="engine-row-lead" />
                      <span className="engine-preset-name">{d.name}</span>
                      {d.hasConfig && <span className="engine-dsp-cfg-hint">Config</span>}
                    </button>
                  ))
                )}
              </div>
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onApplyPreset(p.index, p.name)}
                  >
                    <span className="engine-preset-check">{p.active && <Check size={13} />}</span>
                    <span className="engine-preset-name">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Output Buffer (Hi-Fi Horizontal Scale · 50–2000 ms) */}
        {hasSetOutputBufferMs && (
          <section className="engine-section">
            <div className="engine-section-head">
              <span className="engine-section-title">Output Buffer</span>
              <span className="engine-section-status">
                {currentBufferMs > 0 ? `${currentBufferMs} ms` : 'Unavailable'}
              </span>
            </div>
            <div className="engine-scale" role="radiogroup" aria-label="Output buffer length">
              <span className="engine-scale-rail" aria-hidden="true" />
              {BUFFER_PRESETS_MS.map((ms) => {
                const isNear = currentBufferMs > 0 && Math.abs(currentBufferMs - ms) <= 20;
                return (
                  <button
                    key={ms}
                    type="button"
                    role="radio"
                    aria-checked={isNear}
                    disabled={mutating}
                    className={`engine-scale-stop ${isNear ? 'is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onBufferSelect(ms)}
                  >
                    <span className="engine-scale-dot" aria-hidden="true" />
                    <span className="engine-scale-label">{ms}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Playback Order & Stop After Current (Compact Hairline Ledger) */}
        {(hasSetPlaybackOrder || hasToggleStopAfterCurrent) && (
          <section className="engine-section">
            {hasSetPlaybackOrder && (
              <div className="engine-order-block">
                <button
                  type="button"
                  className="engine-collapse-head"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setOrderExpanded((v) => !v)}
                  aria-expanded={orderExpanded}
                >
                  <span className="engine-section-title">Playback Order</span>
                  <span className="engine-collapse-meta is-value">
                    <span>{currentOrderLabel}</span>
                    <ChevronDown
                      size={13}
                      className={`engine-chevron ${orderExpanded ? 'is-open' : ''}`}
                    />
                  </span>
                </button>
                {orderExpanded && (
                  <div className="engine-order-list" role="radiogroup" aria-label="Playback order">
                    {ORDER_OPTIONS.map((opt) => {
                      const selected = playback.order === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={mutating}
                          className={`engine-preset-row ${selected ? 'is-active' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            onOrderSelect(opt.value);
                            setOrderExpanded(false);
                          }}
                        >
                          <span className="engine-preset-check">
                            {selected && <Check size={13} />}
                          </span>
                          <span className="engine-preset-name">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {hasToggleStopAfterCurrent && (
              <div className="engine-toggle-row">
                <div>
                  <div className="engine-section-title">Stop After Current</div>
                  <div className="engine-empty-note">Pause queue when this track ends</div>
                </div>
                <ToggleSwitch
                  checked={playback.stopAfterCurrent}
                  onChange={onToggleStopAfter}
                  ariaLabel="Stop after current track"
                  disabled={mutating}
                />
              </div>
            )}
          </section>
        )}

        {/* Host Runtime & Capabilities (Pure Atelier Typographic Key-Value Ledger) */}
        {hasRuntimeData && hostCapabilities && (
          <section className="engine-section engine-runtime-section">
            <div className="engine-section-head">
              <span className="engine-section-title">Host Runtime &amp; Capabilities</span>
            </div>

            <dl className="engine-runtime-ledger">
              <div className="engine-runtime-ledger-row">
                <dt>Host</dt>
                <dd className={hostRuntimeValue ? undefined : 'is-muted'}>
                  {hostRuntimeValue || 'Unavailable'}
                </dd>
              </div>

              {activeOutputEntry && (
                <>
                  <div className="engine-runtime-ledger-row">
                    <dt>Active Output</dt>
                    <dd>{activeOutputLabel}</dd>
                  </div>
                  <div className="engine-runtime-ledger-row">
                    <dt>Capabilities</dt>
                    <dd className={outputCapabilityLabels.length > 0 ? undefined : 'is-muted'}>
                      {outputCapabilityLabels.length > 0
                        ? outputCapabilityLabels.join(' · ')
                        : 'Standard'}
                    </dd>
                  </div>
                </>
              )}

              {!hostCapabilities.failedDomains.includes('input-formats') && (
                <div className="engine-runtime-ledger-row">
                  <dt>Input Formats</dt>
                  <dd>{hostCapabilities.inputFormats.length} supported</dd>
                </div>
              )}
            </dl>

            {hostCapabilities.components.length > 0 && (
              <div className="engine-runtime-components">
                <button
                  type="button"
                  className="engine-collapse-head"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onToggleShowComponents}
                  aria-expanded={showComponents}
                >
                  <span className="engine-sub-label">Installed Components</span>
                  <span className="engine-collapse-meta">
                    <span>{hostCapabilities.components.length}</span>
                    {showComponents ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </span>
                </button>
                {showComponents && (
                  <div className="engine-runtime-comp-list">
                    {hostCapabilities.components.map((c) => {
                      const displayName = c.name?.trim() || c.filename?.trim() || 'Component';
                      const dllId = formatComponentDllId(c.filename);
                      const showDllId = Boolean(
                        dllId && dllId.toLowerCase() !== displayName.toLowerCase(),
                      );
                      const rowTitle = c.about?.trim() || c.filename?.trim() || undefined;
                      return (
                        <div
                          key={`${c.filename || c.name}-${c.version}`}
                          className="engine-runtime-comp-row"
                          title={rowTitle}
                        >
                          <div className="engine-runtime-comp-main">
                            <span className="engine-runtime-comp-name">{displayName}</span>
                            {showDllId && <span className="engine-runtime-comp-file">{dllId}</span>}
                          </div>
                          {c.version && (
                            <span className="engine-runtime-comp-ver">{c.version}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    );
  },
);

AudioEngineTab.displayName = 'AudioEngineTab';
