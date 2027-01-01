import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Layers, RefreshCw } from 'lucide-react';
import type { Track } from '@/types/models';
import { pluralizeClassical } from '@/classical/labels';
import { writeWorkTagBatch } from '@/classical/bridge';
import { ModalShell } from '@/components/ModalShell';
import { formatDuration, trackKey } from '@/utils/format';

export interface GroupAsWorkModalProps {
  isOpen: boolean;
  tracks: readonly Track[];
  initialSelectedTrackKeys?: readonly string[];
  initialWorkTitle?: string;
  initialComposer?: string;
  albumTitle?: string;
  onClose: () => void;
  onTagsUpdated?: (result: { workTitle: string; updatedCount: number }) => void;
  onToast?: (msg: string) => void;
}

export const GroupAsWorkModal: React.FC<GroupAsWorkModalProps> = React.memo(
  ({
    isOpen,
    tracks,
    initialSelectedTrackKeys,
    initialWorkTitle = '',
    initialComposer = '',
    albumTitle,
    onClose,
    onTagsUpdated,
    onToast,
  }) => {
    const workInputId = useId();
    const composerInputId = useId();

    const [workTitle, setWorkTitle] = useState(initialWorkTitle);
    const [composer, setComposer] = useState(initialComposer);
    const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => {
      if (!isOpen) return new Set();
      if (initialSelectedTrackKeys && initialSelectedTrackKeys.length > 0) {
        return new Set(initialSelectedTrackKeys);
      }
      return new Set(tracks.map((tr) => trackKey(tr)));
    });
    const [saving, setSaving] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const mountedRef = useRef(true);
    const wasOpenRef = useRef(isOpen);
    const savingRef = useRef(false);
    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    useEffect(() => {
      const wasOpen = wasOpenRef.current;
      wasOpenRef.current = isOpen;
      if (!isOpen || wasOpen) return;

      setWorkTitle(initialWorkTitle);
      setComposer(initialComposer);
      setErrorMsg(null);
      setSaving(false);
      savingRef.current = false;

      if (initialSelectedTrackKeys && initialSelectedTrackKeys.length > 0) {
        setSelectedKeys(new Set(initialSelectedTrackKeys));
      } else {
        setSelectedKeys(new Set(tracks.map((tr) => trackKey(tr))));
      }
    }, [isOpen, tracks, initialSelectedTrackKeys, initialWorkTitle, initialComposer]);

    const handleRequestClose = useCallback(() => {
      if (savingRef.current) return;
      onClose();
    }, [onClose]);

    const keyedTracks = useMemo(
      () => tracks.map((track, idx) => ({ track, key: trackKey(track), idx })),
      [tracks],
    );

    const selectedTracks = useMemo(
      () => keyedTracks.filter((item) => selectedKeys.has(item.key)).map((item) => item.track),
      [keyedTracks, selectedKeys],
    );

    const selectedCount = selectedTracks.length;
    const allSelected = keyedTracks.length > 0 && selectedCount === keyedTracks.length;
    const cleanWorkTitle = workTitle.trim();
    const canSave = !saving && selectedCount > 0 && cleanWorkTitle.length > 0;

    const handleToggleTrack = (key: string) => {
      setErrorMsg(null);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    };

    const handleSelectAll = () => {
      setErrorMsg(null);
      setSelectedKeys(new Set(keyedTracks.map((item) => item.key)));
    };

    const handleClearSelection = () => {
      setErrorMsg(null);
      setSelectedKeys(new Set());
    };

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (savingRef.current || !canSave) return;

      savingRef.current = true;
      setSaving(true);
      setErrorMsg(null);

      try {
        const res = await writeWorkTagBatch(selectedTracks, cleanWorkTitle, {
          composer: composer.trim() || undefined,
        });

        if (!mountedRef.current) return;
        savingRef.current = false;
        setSaving(false);

        if (res.ok) {
          onTagsUpdated?.({ workTitle: cleanWorkTitle, updatedCount: res.updatedCount });
          onToast?.(
            `Grouped ${pluralizeClassical(res.updatedCount, 'track', 'tracks')} as “${cleanWorkTitle}”`,
          );
          onClose();
        } else {
          const msg = res.error || 'Failed to write WORK tags';
          setErrorMsg(msg);
          onToast?.(msg);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        savingRef.current = false;
        setSaving(false);
        const msg = err instanceof Error ? err.message : 'Failed to write WORK tags';
        setErrorMsg(msg);
        onToast?.(msg);
      }
    };

    const subtitle = albumTitle
      ? `${albumTitle} · ${pluralizeClassical(tracks.length, 'track', 'tracks')}`
      : pluralizeClassical(tracks.length, 'track', 'tracks');

    return (
      <ModalShell
        isOpen={isOpen}
        onClose={handleRequestClose}
        ariaLabel="Group tracks as a classical work"
        cardClassName="metadata-modal-card opus-group-work-modal"
        kickerIcon={<Layers size={13} strokeWidth={1.8} aria-hidden="true" />}
        kickerText="Classical Metadata"
        title="Group as Work"
        subtitle={subtitle}
        glassSurface
        closeAriaLabel="Close Group as Work dialog"
      >
        <form className="opus-group-work-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="opus-group-work-body">
            <div className="opus-group-work-fields">
              <label className="opus-group-work-field" htmlFor={workInputId}>
                <span className="opus-group-work-label">Work title</span>
                <input
                  id={workInputId}
                  type="text"
                  className="opus-group-work-input"
                  value={workTitle}
                  onChange={(e) => {
                    setWorkTitle(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="e.g. Carmen Fantasy, Op. 25"
                  autoFocus
                  disabled={saving}
                />
              </label>

              <label className="opus-group-work-field" htmlFor={composerInputId}>
                <span className="opus-group-work-label">Composer (optional)</span>
                <input
                  id={composerInputId}
                  type="text"
                  className="opus-group-work-input"
                  value={composer}
                  onChange={(e) => {
                    setComposer(e.target.value);
                    setErrorMsg(null);
                  }}
                  placeholder="Leave blank to keep existing composer tag"
                  disabled={saving}
                />
              </label>
            </div>

            <div className="opus-group-work-tracks-head">
              <span className="opus-group-work-label">
                Tracks ({selectedCount} of {keyedTracks.length} selected)
              </span>
              <div className="opus-group-work-bulk">
                <button
                  type="button"
                  className="opus-disc-bulk-btn"
                  disabled={saving || allSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleSelectAll}
                >
                  Select all
                </button>
                <span className="opus-meta-dot" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  className="opus-disc-bulk-btn"
                  disabled={saving || selectedCount === 0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleClearSelection}
                >
                  Clear
                </button>
              </div>
            </div>

            <div
              className="opus-group-work-tracklist"
              role="group"
              aria-label="Select tracks to group"
            >
              {keyedTracks.map(({ track, key, idx }) => {
                const checked = selectedKeys.has(key);
                const numLabel = track.trackNumber > 0 ? track.trackNumber : idx + 1;
                return (
                  <label
                    key={`${key}-${idx}`}
                    className={`opus-group-work-track-row ${checked ? 'is-selected' : ''}`}
                  >
                    <input
                      type="checkbox"
                      className="opus-group-work-checkbox"
                      checked={checked}
                      disabled={saving}
                      onChange={() => handleToggleTrack(key)}
                    />
                    <span className="opus-group-work-track-num">{numLabel}</span>
                    <span className="opus-group-work-track-title" title={track.title || track.path}>
                      {track.title || track.path}
                    </span>
                    <span className="opus-group-work-track-dur">
                      {formatDuration(track.duration)}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="opus-group-work-preview" role="status" aria-live="polite">
              {selectedCount > 0 && cleanWorkTitle
                ? `${pluralizeClassical(selectedCount, 'track', 'tracks')} will be grouped under “${cleanWorkTitle}”`
                : 'Select at least one track and enter a canonical work title.'}
            </div>

            {errorMsg && (
              <div className="opus-group-work-error" role="alert">
                <AlertTriangle size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          <footer className="opus-group-work-footer">
            <button
              type="button"
              className="opus-rec-action-btn"
              disabled={saving}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRequestClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="opus-rec-play-btn"
              disabled={!canSave}
              onMouseDown={(e) => e.preventDefault()}
            >
              {saving ? (
                <>
                  <RefreshCw size={13} className="spin-icon" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Check size={13} strokeWidth={2} aria-hidden="true" />
                  <span>Group {pluralizeClassical(selectedCount, 'track', 'tracks')}</span>
                </>
              )}
            </button>
          </footer>
        </form>
      </ModalShell>
    );
  },
);

GroupAsWorkModal.displayName = 'GroupAsWorkModal';
