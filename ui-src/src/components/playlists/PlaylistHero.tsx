import React, { useEffect, useRef, useState } from 'react';
import type { PlaylistInfo } from 'foo-webview-sdk';
import {
  Copy,
  ListMusic,
  MoreHorizontal,
  Pencil,
  Play,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { CoverArt } from '@/components/CoverArt';
import { useDismissable } from '@/hooks/useDismissable';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import { formatTotalDuration } from '@/utils/format';

interface PlaylistHeroProps {
  playlist: PlaylistInfo;
  isLibAuto: boolean;
  trackCount: number;
  totalTrackCount?: number;
  activeSearchQuery?: string;
  totalSec: number;
  collagePaths: string[];
  leadCoverUrl: string | null;
  cacheVersion: number;
  onPlay: () => void;
  onShuffle: () => void;
  onRename: (pl: PlaylistInfo, nextName: string) => Promise<void>;
  onDuplicate: (pl: PlaylistInfo) => Promise<void>;
  onDelete: (pl: PlaylistInfo) => Promise<void>;
  onLayoutChange?: () => void;
  heroRef?: React.RefObject<HTMLElement | null>;
}

export const PlaylistHero: React.FC<PlaylistHeroProps> = React.memo(
  ({
    playlist,
    isLibAuto,
    trackCount,
    totalTrackCount,
    activeSearchQuery = '',
    totalSec,
    collagePaths,
    leadCoverUrl,
    cacheVersion,
    onPlay,
    onShuffle,
    onRename,
    onDuplicate,
    onDelete,
    onLayoutChange,
    heroRef,
  }) => {
    const [isRenaming, setIsRenaming] = useState(false);
    const [renameValue, setRenameValue] = useState('');
    const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const actionsMenuRef = useRef<HTMLDivElement>(null);
    const deleteBusyRef = useRef(false);
    const renameBusyRef = useRef(false);
    const resolvedTotalTrackCount = totalTrackCount ?? trackCount;
    const trimmedSearchQuery = activeSearchQuery.trim();
    const canDeleteOrRename = !playlist.isLocked && !isLibAuto && Boolean(playlist.guid);

    useDismissable(actionsMenuOpen, actionsMenuRef, () => setActionsMenuOpen(false));

    useEffect(() => {
      setIsRenaming(false);
      setActionsMenuOpen(false);
      setConfirmDeleteOpen(false);
      setDeleteBusy(false);
      deleteBusyRef.current = false;
      renameBusyRef.current = false;
    }, [playlist.index, playlist.guid]);

    useEffect(() => {
      if (!canDeleteOrRename) {
        setIsRenaming(false);
        setConfirmDeleteOpen(false);
      }
    }, [canDeleteOrRename]);

    useEffect(() => {
      onLayoutChange?.();
    }, [
      isRenaming,
      confirmDeleteOpen,
      trimmedSearchQuery,
      trackCount,
      resolvedTotalTrackCount,
      onLayoutChange,
    ]);

    const handleCommitRename = async () => {
      const trimmed = renameValue.trim();
      setIsRenaming(false);
      if (!canDeleteOrRename || !trimmed || trimmed === playlist.name || renameBusyRef.current) {
        return;
      }
      renameBusyRef.current = true;
      try {
        await onRename(playlist, trimmed);
      } finally {
        renameBusyRef.current = false;
      }
    };

    const handleConfirmDelete = async () => {
      if (!canDeleteOrRename || deleteBusyRef.current) return;
      deleteBusyRef.current = true;
      setDeleteBusy(true);
      try {
        await onDelete(playlist);
      } finally {
        deleteBusyRef.current = false;
        setDeleteBusy(false);
        setConfirmDeleteOpen(false);
      }
    };

    const glowThumbUrl = useAmbientThumbUrl(leadCoverUrl);
    const isMosaic = collagePaths.length >= 4;

    return (
      <header ref={heroRef} className="pl-hero">
        <div className="pl-hero-art-wrap">
          {glowThumbUrl && (
            <img
              src={glowThumbUrl}
              alt=""
              className="pl-hero-art-glow"
              aria-hidden="true"
              decoding="async"
            />
          )}
          {isMosaic ? (
            <div className="pl-mosaic-frame" aria-label={playlist.name}>
              {collagePaths.slice(0, 4).map((p, idx) => (
                <CoverArt
                  key={`${p}-${idx}`}
                  path={p}
                  cacheVersion={cacheVersion}
                  alt=""
                  className="pl-mosaic-cell"
                  iconSize={22}
                />
              ))}
            </div>
          ) : collagePaths[0] ? (
            <CoverArt
              src={leadCoverUrl}
              path={collagePaths[0]}
              cacheVersion={cacheVersion}
              alt={playlist.name}
              className="pl-hero-art"
              iconSize={56}
            />
          ) : (
            <div className="pl-hero-art-empty">
              {playlist.isAutoplaylist ? (
                <Sparkles size={44} strokeWidth={1.4} />
              ) : (
                <ListMusic size={44} strokeWidth={1.4} />
              )}
            </div>
          )}
        </div>

        <div className="pl-hero-copy">
          <div className="pl-hero-eyebrow">
            <span>
              {playlist.isAutoplaylist
                ? 'Smart Autoplaylist'
                : isLibAuto
                  ? 'System Playlist'
                  : 'Playlist'}
            </span>
          </div>

          {isRenaming ? (
            <input
              type="text"
              className="pl-hero-rename-input"
              aria-label="Rename playlist"
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={() => void handleCommitRename()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') void handleCommitRename();
                else if (e.key === 'Escape') setIsRenaming(false);
              }}
            />
          ) : (
            <h1 className="pl-hero-title">{playlist.name}</h1>
          )}

          <div className="pl-hero-stats">
            {trimmedSearchQuery ? (
              <>
                <span>
                  {trackCount.toLocaleString()} of {resolvedTotalTrackCount.toLocaleString()} tracks
                </span>
                <span className="pl-hero-dot">·</span>
                <span>Filtered by &quot;{trimmedSearchQuery}&quot;</span>
              </>
            ) : (
              <span>
                {trackCount.toLocaleString()} {trackCount === 1 ? 'track' : 'tracks'}
              </span>
            )}
            {totalSec > 0 && (
              <>
                <span className="pl-hero-dot">·</span>
                <span>{formatTotalDuration(totalSec)}</span>
              </>
            )}
          </div>

          <div className="pl-hero-actions">
            {trackCount > 0 && (
              <>
                <button
                  type="button"
                  className="pl-play-pill"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onPlay}
                >
                  <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                  <span>Play</span>
                </button>

                <button
                  type="button"
                  className="pl-action-circle"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onShuffle}
                  title="Shuffle Playlist"
                  aria-label="Shuffle Playlist"
                >
                  <Shuffle size={15} strokeWidth={1.75} />
                </button>
              </>
            )}

            {!playlist.isLocked && (
              <div className="pl-more-wrap" ref={actionsMenuRef}>
                <button
                  type="button"
                  className={`pl-action-circle ${actionsMenuOpen ? 'is-open' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setActionsMenuOpen((v) => !v)}
                  title="Playlist options"
                  aria-label="Playlist options"
                  aria-haspopup="menu"
                  aria-expanded={actionsMenuOpen}
                >
                  <MoreHorizontal size={16} />
                </button>

                {actionsMenuOpen && (
                  <div className="pl-actions-menu" role="menu">
                    {canDeleteOrRename && (
                      <button
                        type="button"
                        role="menuitem"
                        className="pl-menu-item"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setActionsMenuOpen(false);
                          setConfirmDeleteOpen(false);
                          setRenameValue(playlist.name);
                          setIsRenaming(true);
                        }}
                      >
                        <Pencil size={13} />
                        <span>Rename</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="pl-menu-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setActionsMenuOpen(false);
                        void onDuplicate(playlist);
                      }}
                    >
                      <Copy size={13} />
                      <span>Duplicate</span>
                    </button>
                    {canDeleteOrRename && (
                      <>
                        <div className="pl-menu-sep" />
                        <button
                          type="button"
                          role="menuitem"
                          className="pl-menu-item is-danger"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setActionsMenuOpen(false);
                            setConfirmDeleteOpen(true);
                          }}
                        >
                          <Trash2 size={13} />
                          <span>Delete Playlist</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {confirmDeleteOpen && canDeleteOrRename && (
            <div
              className="engine-confirm-bar"
              role="alertdialog"
              aria-label={`Delete playlist ${playlist.name}`}
            >
              <span className="engine-confirm-text">
                Delete playlist “{playlist.name}” ({resolvedTotalTrackCount.toLocaleString()}{' '}
                {resolvedTotalTrackCount === 1 ? 'track' : 'tracks'})?
              </span>
              <div className="engine-confirm-actions">
                <button
                  type="button"
                  className="engine-confirm-btn"
                  disabled={deleteBusy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setConfirmDeleteOpen(false)}
                >
                  Cancel delete
                </button>
                <button
                  type="button"
                  className="engine-confirm-btn is-danger"
                  disabled={deleteBusy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleConfirmDelete()}
                >
                  Confirm delete
                </button>
              </div>
            </div>
          )}
        </div>
      </header>
    );
  },
);

PlaylistHero.displayName = 'PlaylistHero';
