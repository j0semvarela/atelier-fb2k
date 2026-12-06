import React from 'react';
import {
  Keyboard,
  Palette,
  PictureInPicture2,
  Settings,
  Sliders,
  Tag,
  Trash2,
} from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import {
  setShowRatings,
  setTaskbarProgress,
  setThemeMode,
  useUiPrefs,
  type ThemeMode,
} from '@/services/uiPrefs';
import { setScrubberMode, useScrubberMode } from '@/services/scrubberPrefs';
import { openPreferences } from '@/services/fbActions';
import { openMiniPlayerPopup } from '@/services/windowsIntegration';
import { artworkCache } from '@/services/artworkCache';
import { clearPaletteCache } from '@/utils/colorExtract';
import { clearWaveformCache } from '@/services/waveformCache';

interface SettingsModalProps {
  isOpen: boolean;
  hasActiveTrack: boolean;
  onClose: () => void;
  onOpenMetadata: () => void;
  onToast?: (msg: string) => void;
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'liquid-dark', label: 'Obsidian Matte' },
  { value: 'oled-black', label: 'OLED Black' },
  { value: 'mica', label: 'Win 11 Mica' },
];

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'Space', desc: 'Play / Pause' },
  { keys: '← / →', desc: 'Seek −5s / +5s' },
  { keys: 'Ctrl + ← / →', desc: 'Previous / Next track' },
  { keys: '↑ / ↓', desc: 'Volume +2% / −2%' },
  { keys: 'M', desc: 'Mute / Unmute' },
  { keys: '1 / 2 / 3', desc: 'Library / Playlists / Now Playing' },
  { keys: 'Ctrl + F', desc: 'Search library' },
  { keys: 'Ctrl + Shift + M', desc: 'Floating Mini Player' },
  { keys: 'F11', desc: 'Toggle Fullscreen' },
  { keys: 'Esc', desc: 'Close panel / clear filter' },
];

function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  groupClass = 'engine-seg-two',
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  groupClass?: string;
}) {
  return (
    <div className={groupClass} role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          className={`engine-seg-opt ${value === opt.value ? 'is-active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

const SCRUBBER_OPTIONS = [
  { value: 'minimal', label: 'Minimal' },
  { value: 'waveform', label: 'Waveform' },
] as const;

const ON_OFF_OPTIONS = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' },
] as const;

export const SettingsModal: React.FC<SettingsModalProps> = React.memo(
  ({ isOpen, hasActiveTrack, onClose, onOpenMetadata, onToast }) => {
    const prefs = useUiPrefs();
    const scrubberMode = useScrubberMode();

    const handleClearCache = () => {
      artworkCache.clear(true, true);
      clearPaletteCache();
      clearWaveformCache();
      onToast?.('Artwork, palette & waveform caches cleared');
    };

    return (
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel="Interface Preferences"
        cardClassName="settings-modal-card"
        kickerIcon={<Sliders size={13} />}
        kickerText="Preferences"
        title="Interface & Desktop Controls"
        closeAriaLabel="Close Settings"
      >
        <div className="settings-modal-body">
          {/* Appearance */}
          <section className="settings-group">
            <div className="settings-group-title">
              <Palette size={13} />
              <span>Appearance</span>
            </div>
            <SegmentedToggle
              options={THEME_OPTIONS}
              value={prefs.themeMode}
              onChange={setThemeMode}
              ariaLabel="Theme mode"
              groupClass="engine-seg-group"
            />
          </section>

          {/* Interface & Windows 11 Behavior */}
          <section className="settings-group">
            <div className="settings-row">
              <div>
                <div className="settings-row-title">Seekbar Style</div>
                <div className="settings-row-sub">Minimal Apple line or 600-pt RMS waveform</div>
              </div>
              <SegmentedToggle
                options={SCRUBBER_OPTIONS}
                value={scrubberMode}
                onChange={setScrubberMode}
                ariaLabel="Seekbar style"
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Track Star Ratings</div>
                <div className="settings-row-sub">Opt-in 1–5★ controls &amp; Favorites filter</div>
              </div>
              <SegmentedToggle
                options={ON_OFF_OPTIONS}
                value={prefs.showRatings ? 'on' : 'off'}
                onChange={(v) => setShowRatings(v === 'on')}
                ariaLabel="Track star ratings"
              />
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Windows Taskbar Progress</div>
                <div className="settings-row-sub">Show live playback progress on taskbar icon</div>
              </div>
              <SegmentedToggle
                options={ON_OFF_OPTIONS}
                value={prefs.taskbarProgress ? 'on' : 'off'}
                onChange={(v) => setTaskbarProgress(v === 'on')}
                ariaLabel="Windows taskbar progress"
              />
            </div>
          </section>

          {/* Quick Utilities */}
          <section className="settings-group">
            <div className="settings-actions-grid">
              <button
                type="button"
                className="settings-action-tile"
                onClick={() => {
                  onClose();
                  void openMiniPlayerPopup();
                }}
              >
                <PictureInPicture2 size={15} />
                <span>Open Mini Player</span>
              </button>

              <button
                type="button"
                className="settings-action-tile"
                disabled={!hasActiveTrack}
                onClick={() => {
                  onClose();
                  onOpenMetadata();
                }}
              >
                <Tag size={15} />
                <span>Track Tag Editor</span>
              </button>

              <button
                type="button"
                className="settings-action-tile"
                onClick={handleClearCache}
              >
                <Trash2 size={15} />
                <span>Clear Disk Cache</span>
              </button>

              <button
                type="button"
                className="settings-action-tile"
                onClick={() => {
                  onClose();
                  void openPreferences();
                }}
              >
                <Settings size={15} />
                <span>foobar2000 Native Prefs…</span>
              </button>
            </div>
          </section>

          {/* Keyboard Shortcuts Cheat-sheet */}
          <section className="settings-group">
            <div className="settings-group-title">
              <Keyboard size={13} />
              <span>Keyboard Shortcuts</span>
            </div>
            <div className="shortcuts-grid">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="shortcut-item">
                  <kbd className="shortcut-kbd">{s.keys}</kbd>
                  <span className="shortcut-desc">{s.desc}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </ModalShell>
    );
  },
);

SettingsModal.displayName = 'SettingsModal';
