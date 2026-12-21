import { useEffect, useRef } from 'react';
import type React from 'react';
import type { SidebarFilter, ViewTab } from '@/types/models';
import type { PlaybackHookResult } from '@/hooks/usePlayback';
import { openMiniPlayerPopup, toggleFullscreen } from '@/services/windowsIntegration';
import { playbackClock } from '@/services/playbackClock';
import { getVolumeSnapshot, stepVolume } from '@/services/volumeStore';

const INTERACTIVE_SPACE_ROLES = new Set(['button', 'switch', 'tab', 'checkbox', 'radio', 'option']);

function isInteractiveSpaceTarget(target: HTMLElement | null): boolean {
  if (!target || typeof target.getAttribute !== 'function') return false;
  if (target.tagName === 'BUTTON' || target.tagName === 'A') return true;
  const role = target.getAttribute('role')?.toLowerCase();
  if (role && INTERACTIVE_SPACE_ROLES.has(role)) return true;
  return (
    typeof target.closest === 'function' &&
    Boolean(
      target.closest(
        'button, a, [role="button"], [role="switch"], [role="tab"], [role="checkbox"], [role="radio"], [role="option"]',
      ),
    )
  );
}

interface GlobalShortcutsOptions {
  player: PlaybackHookResult;
  activeTab: ViewTab;
  setActiveTab: React.Dispatch<React.SetStateAction<ViewTab>>;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  triggerSidebarSearch: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchInput: string;
  setSearchInput: React.Dispatch<React.SetStateAction<string>>;
  selectedAlbumId: string | null;
  setSelectedAlbumId: React.Dispatch<React.SetStateAction<string | null>>;
  activeFilter: SidebarFilter | null;
  setActiveFilter: React.Dispatch<React.SetStateAction<SidebarFilter | null>>;
  audioConsoleOpen: boolean;
  setAudioConsoleOpen: React.Dispatch<React.SetStateAction<boolean>>;
  anyModalOpen: boolean;
}

export function useGlobalShortcuts({
  player,
  activeTab,
  setActiveTab,
  setSidebarOpen,
  triggerSidebarSearch,
  searchInputRef,
  searchInput,
  setSearchInput,
  selectedAlbumId,
  setSelectedAlbumId,
  activeFilter,
  setActiveFilter,
  audioConsoleOpen,
  setAudioConsoleOpen,
  anyModalOpen,
}: GlobalShortcutsOptions): void {
  const playerRef = useRef(player);
  playerRef.current = player;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(
          target?.isContentEditable ||
            (typeof target?.getAttribute === 'function' &&
              target.getAttribute('contenteditable') !== null &&
              target.getAttribute('contenteditable')?.toLowerCase() !== 'false'),
        );
      const isSliderFocused =
        typeof target?.getAttribute === 'function' && target.getAttribute('role') === 'slider';

      if (!anyModalOpen && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (activeTab === 'now-playing') setActiveTab('library');
        setSidebarOpen(true);
        triggerSidebarSearch();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        void openMiniPlayerPopup();
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }

      if (e.key === 'Escape') {
        // Popovers and modals own their Escape handling; never also collapse the view underneath.
        if (anyModalOpen || e.defaultPrevented) return;
        const isSearchFocused =
          searchInputRef.current !== null &&
          document.activeElement === searchInputRef.current &&
          (!target || target === searchInputRef.current);
        if (isSearchFocused) {
          if (searchInput) setSearchInput('');
          searchInputRef.current?.blur();
        } else if (isTyping) {
          return;
        } else if (audioConsoleOpen) {
          setAudioConsoleOpen(false);
        } else if (activeTab === 'now-playing') {
          setActiveTab('library');
        } else if (selectedAlbumId) {
          setSelectedAlbumId(null);
        } else if (activeFilter) {
          setActiveFilter(null);
        }
        return;
      }

      if (isTyping || anyModalOpen) return;

      const p = playerRef.current;

      if (e.code === 'Space') {
        if (e.ctrlKey || e.altKey || e.metaKey || isInteractiveSpaceTarget(target)) return;
        e.preventDefault();
        void p.togglePlayPause();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') {
        e.preventDefault();
        void p.nextTrack();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowLeft') {
        e.preventDefault();
        void p.prevTrack();
        return;
      }

      if (!isSliderFocused && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const snap = playbackClock.getSnapshot();
          const dur = snap.duration || p.playback.duration || 0;
          if (dur > 0) void p.seekTo(Math.min(dur, snap.position + 5));
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const snap = playbackClock.getSnapshot();
          void p.seekTo(Math.max(0, snap.position - 5));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          stepVolume(getVolumeSnapshot(), p.setVolume, 2);
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          stepVolume(getVolumeSnapshot(), p.setVolume, -2);
          return;
        }
        if (e.key.toLowerCase() === 'm') {
          e.preventDefault();
          void p.toggleMute();
          return;
        }
        if (e.key === '1') {
          setActiveTab('library');
          return;
        }
        if (e.key === '2') {
          setActiveTab('playlists');
          return;
        }
        if (e.key === '3') {
          setActiveTab('now-playing');
          return;
        }
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        if (anyModalOpen) return;
        if (activeTab !== 'library') {
          setActiveTab('library');
        } else if (selectedAlbumId) {
          setSelectedAlbumId(null);
        } else if (activeFilter) {
          setActiveFilter(null);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [
    activeFilter,
    activeTab,
    anyModalOpen,
    audioConsoleOpen,
    searchInput,
    searchInputRef,
    selectedAlbumId,
    setActiveFilter,
    setActiveTab,
    setAudioConsoleOpen,
    setSearchInput,
    setSelectedAlbumId,
    setSidebarOpen,
    triggerSidebarSearch,
  ]);
}
