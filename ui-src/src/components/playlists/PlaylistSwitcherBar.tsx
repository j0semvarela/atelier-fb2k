import React, { useRef, useState } from 'react';
import type { PlaylistInfo } from 'foo-webview-sdk';
import { Plus, Sparkles } from 'lucide-react';
import { useDismissable } from '@/hooks/useDismissable';

const SMART_PRESETS: Array<{ label: string; name: string; query: string; sort: string }> = [
  {
    label: 'Hi-Res',
    name: 'Hi-Res Masters',
    query: '%samplerate% GREATER 48000',
    sort: '%album artist% | %date% | %album% | %discnumber% | %tracknumber%',
  },
  {
    label: 'Lossless',
    name: 'All Lossless',
    query: '%codec% IS FLAC OR %codec% IS ALAC OR %codec% IS WAV OR %codec% IS WavPack',
    sort: '%album artist% | %album% | %discnumber% | %tracknumber%',
  },
  {
    label: 'Top Rated',
    name: 'Top Rated (4★+)',
    query: '%rating% GREATER 3',
    sort: '%rating% | %album artist% | %album%',
  },
  {
    label: 'DSD',
    name: 'DSD / SACD',
    query: '%codec% HAS DSD OR %codec% HAS DST',
    sort: '%album artist% | %album% | %tracknumber%',
  },
];

interface PlaylistSwitcherBarProps {
  playlists: PlaylistInfo[];
  selectedIndex: number;
  selectedGuid?: string | null;
  hasError?: boolean;
  onSelectPlaylist: (pl: PlaylistInfo) => void;
  onCreateNormal: (name: string) => Promise<boolean>;
  onCreateSmart: (name: string, query: string, sort: string) => Promise<boolean>;
}

function hasBalancedParens(input: string): boolean {
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

export const PlaylistSwitcherBar: React.FC<PlaylistSwitcherBarProps> = React.memo(
  ({
    playlists,
    selectedIndex,
    selectedGuid,
    hasError = false,
    onSelectPlaylist,
    onCreateNormal,
    onCreateSmart,
  }) => {
    const [createMode, setCreateMode] = useState<'none' | 'normal' | 'smart'>('none');
    const [newName, setNewName] = useState('');
    const [smartQuery, setSmartQuery] = useState('');
    const [smartSort, setSmartSort] = useState(
      '%album artist% | %date% | %album% | %discnumber% | %tracknumber%',
    );
    const [formError, setFormError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const createPopoverRef = useRef<HTMLDivElement>(null);
    const submittingRef = useRef(false);

    useDismissable(createMode !== 'none', createPopoverRef, () => {
      if (!submittingRef.current) {
        setCreateMode('none');
        setFormError(null);
      }
    });

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (submittingRef.current) return;

      const trimmed = newName.trim();
      if (!trimmed) {
        setFormError('Playlist name cannot be empty.');
        return;
      }
      const dup = playlists.some((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase());
      if (dup) {
        setFormError(`A playlist named “${trimmed}” already exists.`);
        return;
      }

      if (createMode === 'smart') {
        const q = smartQuery.trim();
        if (!q) {
          setFormError('Smart playlist query cannot be empty.');
          return;
        }
        if (!hasBalancedParens(q)) {
          setFormError('Smart playlist query has unbalanced parentheses.');
          return;
        }
        setFormError(null);
        submittingRef.current = true;
        setSubmitting(true);
        try {
          const ok = await onCreateSmart(trimmed, q, smartSort.trim());
          if (ok) {
            setNewName('');
            setSmartQuery('');
            setCreateMode('none');
          }
        } finally {
          submittingRef.current = false;
          setSubmitting(false);
        }
        return;
      }

      setFormError(null);
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const ok = await onCreateNormal(trimmed);
        if (ok) {
          setNewName('');
          setCreateMode('none');
        }
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    };

    return (
      <div className="pl-switcher-bar">
        <div className="pl-switcher-rail" role="tablist" aria-label="Playlists">
          {playlists.length === 0
            ? !hasError && <span className="pl-switcher-empty">No playlists yet</span>
            : playlists.map((pl) => {
                const isSelected =
                  selectedGuid && pl.guid ? pl.guid === selectedGuid : pl.index === selectedIndex;
                return (
                  <button
                    key={pl.guid || pl.index}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`pl-tab-pill ${isSelected ? 'is-selected' : ''} ${pl.isPlaying ? 'is-playing' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onSelectPlaylist(pl)}
                  >
                    {pl.isAutoplaylist && <Sparkles size={12} className="pl-tab-icon" />}
                    <span className="pl-tab-name">{pl.name}</span>
                    {pl.isPlaying && <span className="pl-tab-dot" aria-label="Playing" />}
                  </button>
                );
              })}
        </div>

        <div className="pl-switcher-actions" ref={createPopoverRef}>
          <button
            type="button"
            className={`pl-tool-btn ${createMode === 'smart' ? 'is-active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setFormError(null);
              setCreateMode((m) => (m === 'smart' ? 'none' : 'smart'));
            }}
            title="New Smart Autoplaylist"
            aria-label="New Smart Autoplaylist"
            aria-haspopup="dialog"
            aria-expanded={createMode === 'smart'}
          >
            <Sparkles size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className={`pl-tool-btn ${createMode === 'normal' ? 'is-active' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setFormError(null);
              setCreateMode((m) => (m === 'normal' ? 'none' : 'normal'));
            }}
            title="New Playlist"
            aria-label="New Playlist"
            aria-haspopup="dialog"
            aria-expanded={createMode === 'normal'}
          >
            <Plus size={15} strokeWidth={1.8} />
          </button>

          {createMode !== 'none' && (
            <form className="pl-create-popover" onSubmit={(e) => void handleSubmit(e)}>
              <div className="pl-create-title">
                {createMode === 'smart' ? 'New Smart Playlist' : 'New Playlist'}
              </div>

              {createMode === 'smart' && (
                <div className="pl-preset-chips">
                  {SMART_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="pl-preset-chip"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setNewName(p.name);
                        setSmartQuery(p.query);
                        setSmartSort(p.sort);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}

              <input
                type="text"
                className="pl-matte-input"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder={createMode === 'smart' ? 'Smart playlist name…' : 'Playlist name…'}
                aria-label={createMode === 'smart' ? 'Smart playlist name' : 'Playlist name'}
                autoFocus
              />

              {createMode === 'smart' && (
                <input
                  type="text"
                  className="pl-matte-input is-mono"
                  value={smartQuery}
                  onChange={(e) => {
                    setSmartQuery(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Query (e.g. %samplerate% GREATER 48000)"
                  aria-label="Smart playlist query"
                  spellCheck={false}
                />
              )}

              {formError && (
                <div className="library-error-banner" role="alert">
                  <span className="library-error-banner-text">{formError}</span>
                </div>
              )}

              <div className="pl-create-footer">
                <button
                  type="button"
                  className="pl-cancel-btn"
                  disabled={submitting}
                  onClick={() => {
                    setFormError(null);
                    setCreateMode('none');
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="pl-submit-btn" disabled={submitting}>
                  Create
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  },
);

PlaylistSwitcherBar.displayName = 'PlaylistSwitcherBar';
