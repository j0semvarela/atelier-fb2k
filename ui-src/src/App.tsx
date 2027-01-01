import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AlbumGroup,
  AlbumSortMode,
  DynamicPalette,
  PlaylistInfo,
  SidebarFilter,
  SidebarMode,
  Track,
  ViewTab,
} from '@/types/models';
import { AppActionsProvider } from '@/contexts/AppContext';
import { useLibrary } from '@/hooks/useLibrary';
import { useLibraryDerived } from '@/hooks/useLibraryDerived';
import { usePlayback } from '@/hooks/usePlayback';
import { useArtwork } from '@/hooks/useArtwork';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useFileDrop } from '@/hooks/useFileDrop';
import { useAnimatedPresence, useRetainedValue } from '@/hooks/useAnimatedPresence';
import { getAlbumKey, trackKey } from '@/utils/format';
import { usePersistedState } from '@/utils/storage';
import { clamp } from '@/utils/math';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import { createIdempotentLoader, scheduleIdlePreload } from '@/utils/viewPreload';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Titlebar } from '@/components/Titlebar';
import { Sidebar } from '@/components/Sidebar';
import type { AudioConsoleTab } from '@/components/AudioConsole';
import { LibraryView } from '@/components/LibraryView';
import type { HeroAmbientSnapshot } from '@/components/library/LibraryHeroStage';
import { PlayerBar } from '@/components/PlayerBar';
import {
  OpusStageShell,
  type OpusActiveSelection,
  type OpusSidebarNavTarget,
} from '@/components/classical/OpusStageShell';
import type { SettingsTab } from '@/components/SettingsModal';
import {
  clearAlbumBookletsCache,
  clearClassicalTagCache,
  clearComposerPortraitCache,
  resolveClassicalPlaybackMeta,
  searchClassicalIndex,
  setClassicalSection,
  setLibraryMode,
  useClassicalLibrary,
  useClassicalPrefs,
  type ClassicalForm,
  type ClassicalPeriod,
  type ClassicalSection,
  type LibraryMode,
} from '@/classical';
import {
  getAllPlaylists,
  isHostAvailable,
  isInternalPlaylist,
  setActivePlaylist,
  subscribePlaylistEvents,
} from '@/services/fbActions';
import { getInitialStartupView, useUiPrefs } from '@/services/uiPrefs';
import {
  registerReservedKeysWhenReady,
  useWindowsIntegration,
} from '@/services/windowsIntegration';

const loadNowPlayingView = createIdempotentLoader(() =>
  import('@/components/NowPlayingView').then((m) => ({ default: m.NowPlayingView })),
);
const loadPlaylistsView = createIdempotentLoader(() =>
  import('@/components/PlaylistsView').then((m) => ({ default: m.PlaylistsView })),
);
const loadAudioConsole = createIdempotentLoader(() =>
  import('@/components/AudioConsole').then((m) => ({ default: m.AudioConsole })),
);
const loadAlbumDetailPanel = createIdempotentLoader(() =>
  import('@/components/AlbumDetailPanel').then((m) => ({ default: m.AlbumDetailPanel })),
);
const PlaylistsView = lazy(loadPlaylistsView);
const NowPlayingView = lazy(loadNowPlayingView);
const AudioConsole = lazy(loadAudioConsole);
const AlbumDetailPanel = lazy(loadAlbumDetailPanel);

const ALBUM_EXIT_MS = 200;
const PLAYLISTS_EXIT_MS = 200;
const NOW_PLAYING_EXIT_MS = 220;
const MODAL_EXIT_MS = 180;
const TOAST_EXIT_MS = 180;

const PresenceReadySignal: React.FC<{ onReadyChange: (ready: boolean) => void }> = ({
  onReadyChange,
}) => {
  useLayoutEffect(() => {
    onReadyChange(true);
    return () => onReadyChange(false);
  }, [onReadyChange]);
  return null;
};
const StudioAnalyzerModal = lazy(() =>
  import('@/components/StudioAnalyzerModal').then((m) => ({ default: m.StudioAnalyzerModal })),
);
const SettingsModal = lazy(() =>
  import('@/components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const MetadataModal = lazy(() =>
  import('@/components/MetadataModal').then((m) => ({ default: m.MetadataModal })),
);

const SIDEBAR_MODES: readonly SidebarMode[] = ['artists', 'albums', 'genres', 'audio'];
const SORT_MODES: readonly AlbumSortMode[] = ['album-asc', 'artist-asc', 'year-desc', 'year-asc'];

const sanitizeBool = (v: unknown): boolean => (typeof v === 'boolean' ? v : true);
const sanitizeSidebarMode = (v: unknown): SidebarMode =>
  SIDEBAR_MODES.includes(v as SidebarMode) ? (v as SidebarMode) : 'artists';
const sanitizeSortMode = (v: unknown): AlbumSortMode =>
  SORT_MODES.includes(v as AlbumSortMode) ? (v as AlbumSortMode) : 'album-asc';
const sanitizeCoverSize = (v: unknown): number => clamp(typeof v === 'number' ? v : 216, 156, 284);
const getPlaylistKey = (pl: PlaylistInfo): string => pl.guid || `idx:${pl.index}`;

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ViewTab>(() => getInitialStartupView());
  const [sidebarOpen, setSidebarOpen] = usePersistedState(
    'atelier.sidebarOpen',
    true,
    sanitizeBool,
  );
  const [sidebarMode, setSidebarMode] = usePersistedState<SidebarMode>(
    'atelier.sidebarMode',
    'albums',
    sanitizeSidebarMode,
  );
  const [sortMode, setSortMode] = usePersistedState<AlbumSortMode>(
    'atelier.sortMode',
    'album-asc',
    sanitizeSortMode,
  );
  const [coverSize, setCoverSize] = usePersistedState('atelier.coverSize', 216, sanitizeCoverSize);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<SidebarFilter | null>(null);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [albumTheme, setAlbumTheme] = useState<DynamicPalette | null>(null);
  const [heroAmbient, setHeroAmbient] = useState<HeroAmbientSnapshot | null>(null);
  const [opusHeroAmbient, setOpusHeroAmbient] = useState<HeroAmbientSnapshot | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('interface');
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [audioConsoleOpen, setAudioConsoleOpen] = useState(false);
  const [audioConsoleTab, setAudioConsoleTab] = useState<AudioConsoleTab>('signal');
  const [outputPopoverRequest, setOutputPopoverRequest] = useState<number | null>(null);
  const [sidebarSearchRequest, setSidebarSearchRequest] = useState(false);
  const [sidebarPlaylists, setSidebarPlaylists] = useState<PlaylistInfo[]>([]);
  const [selectedPlaylistKey, setSelectedPlaylistKey] = useState<string | null>(null);
  const [playlistsViewNonce, setPlaylistsViewNonce] = useState(0);
  const [opusNavNonce, setOpusNavNonce] = useState(0);
  const [opusNavTarget, setOpusNavTarget] = useState<OpusSidebarNavTarget | null>(null);
  const [opusActiveSelection, setOpusActiveSelection] = useState<OpusActiveSelection>({
    composerId: null,
    albumId: null,
    period: null,
    form: null,
  });
  const [toast, setToast] = useState<string | null>(null);
  const opusNavTargetSeqRef = useRef(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const heroAmbientStageRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const playlistsSeqRef = useRef(0);
  const playlistsRefreshTimerRef = useRef<number | null>(null);
  const prevFocusBeforeNpRef = useRef<HTMLElement | null>(null);
  const wasNowPlayingOpenRef = useRef(false);
  const uiPrefs = useUiPrefs();
  const classicalPrefs = useClassicalPrefs();
  const libraryMode = classicalPrefs.libraryMode;
  const classicalSection = classicalPrefs.activeSection;
  const isClassicalMode = libraryMode === 'classical';
  const [nowPlayingReady, setNowPlayingReady] = useState(false);
  const [playlistsReady, setPlaylistsReady] = useState(false);
  const [albumDetailReady, setAlbumDetailReady] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const library = useLibrary(showToast);
  const classicalLibrary = useClassicalLibrary({
    tracks: library.tracks,
    albums: library.albums,
    recentTrackKeys: library.recentTrackKeys,
    cacheVersion: library.cacheVersion,
    partitionConfig: classicalPrefs.partition,
  });
  const player = usePlayback(library.cacheVersion);
  useWindowsIntegration(player.playback, uiPrefs.taskbarProgress);

  const refreshSidebarPlaylists = useCallback(async () => {
    if (!isHostAvailable()) return;
    const seq = ++playlistsSeqRef.current;
    const res = await getAllPlaylists();
    if (seq !== playlistsSeqRef.current || !res.success) return;
    const visible = res.playlists.filter((p) => !isInternalPlaylist(p.name));
    setSidebarPlaylists(visible);
    const active = visible.find((p) => p.isActive) ?? null;
    setSelectedPlaylistKey((prev) => {
      if (active) return getPlaylistKey(active);
      if (prev && visible.some((p) => getPlaylistKey(p) === prev)) return prev;
      return visible[0] ? getPlaylistKey(visible[0]) : null;
    });
  }, []);

  useEffect(() => {
    void refreshSidebarPlaylists();
    if (!isHostAvailable()) return;
    const scheduleRefresh = () => {
      if (playlistsRefreshTimerRef.current !== null) {
        window.clearTimeout(playlistsRefreshTimerRef.current);
      }
      playlistsRefreshTimerRef.current = window.setTimeout(() => {
        playlistsRefreshTimerRef.current = null;
        void refreshSidebarPlaylists();
      }, 150);
    };
    const handleImmediateRefresh = () => {
      if (playlistsRefreshTimerRef.current !== null) {
        window.clearTimeout(playlistsRefreshTimerRef.current);
        playlistsRefreshTimerRef.current = null;
      }
      void refreshSidebarPlaylists();
    };
    const unsub = subscribePlaylistEvents({
      onChange: scheduleRefresh,
      onActivated: handleImmediateRefresh,
      onLockChanged: handleImmediateRefresh,
      onReordered: scheduleRefresh,
      onAutoplaylistConfigChanged: scheduleRefresh,
    });
    return () => {
      if (playlistsRefreshTimerRef.current !== null) {
        window.clearTimeout(playlistsRefreshTimerRef.current);
        playlistsRefreshTimerRef.current = null;
      }
      unsub();
    };
  }, [refreshSidebarPlaylists]);

  useEffect(() => {
    if (activeTab === 'playlists') {
      void refreshSidebarPlaylists();
    }
  }, [activeTab, refreshSidebarPlaylists]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(searchInput), 90);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  // Reserve Ctrl+F & F11 ONCE on mount + pre-warm lazy view chunks during idle
  useEffect(() => {
    const cancelReservedKeys = registerReservedKeysWhenReady(['Ctrl+F', 'F11', 'Ctrl+Shift+M']);
    const cancelIdlePreload = scheduleIdlePreload(() => {
      void loadNowPlayingView();
      void loadPlaylistsView();
    }, 1200);
    return () => {
      cancelReservedKeys();
      cancelIdlePreload();
    };
  }, []);

  const triggerSidebarSearch = useCallback(() => setSidebarSearchRequest(true), []);
  const handleConsumeSidebarSearchRequest = useCallback(() => setSidebarSearchRequest(false), []);
  const anyModalOpen = studioOpen || settingsOpen || metadataOpen;

  // Discard any unconsumed output popover request whenever switching primary tabs
  useEffect(() => {
    setOutputPopoverRequest(null);
  }, [activeTab]);

  // Always close Audio Console whenever Now Playing is active so it never overlays Now Playing
  useEffect(() => {
    if (activeTab === 'now-playing') {
      setAudioConsoleOpen(false);
    }
  }, [activeTab]);

  const handleTabChange = useCallback((nextTab: ViewTab) => {
    if (nextTab === 'now-playing') {
      setAudioConsoleOpen(false);
    }
    setActiveTab(nextTab);
  }, []);

  const handleShortcutSetActiveTab = useCallback<React.Dispatch<React.SetStateAction<ViewTab>>>(
    (next) => {
      if (typeof next === 'function') {
        setActiveTab(next);
        return;
      }
      if (next === 'now-playing') {
        setAudioConsoleOpen(false);
      }
      setActiveTab(next);
    },
    [],
  );

  const handleShortcutSetAudioConsoleOpen = useCallback<
    React.Dispatch<React.SetStateAction<boolean>>
  >(
    (next) => {
      setAudioConsoleOpen((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        return activeTab === 'now-playing' ? false : resolved;
      });
    },
    [activeTab],
  );

  useGlobalShortcuts({
    player,
    activeTab,
    setActiveTab: handleShortcutSetActiveTab,
    setSidebarOpen,
    triggerSidebarSearch,
    searchInputRef,
    searchInput,
    setSearchInput,
    selectedAlbumId,
    setSelectedAlbumId,
    activeFilter,
    setActiveFilter,
    audioConsoleOpen: audioConsoleOpen && activeTab !== 'now-playing',
    setAudioConsoleOpen: handleShortcutSetAudioConsoleOpen,
    anyModalOpen,
  });

  const { isDraggingFiles, dragHandlers } = useFileDrop(showToast);

  const {
    trackToAlbumId,
    albumById,
    sortedAllAlbums,
    recentAlbums,
    filteredAlbums,
    matchingTracks,
    selectedAlbum,
    playingAlbumKey,
    playingArtistKey,
    matchBadge,
  } = useLibraryDerived({
    albums: classicalLibrary.standardAlbums,
    tracks: classicalLibrary.standardTracks,
    recentTrackKeys: library.recentTrackKeys,
    sortMode,
    activeFilter,
    debouncedQuery,
    selectedAlbumId,
    currentTrack: player.playback.track,
  });

  const classicalSearchResult = useMemo(
    () =>
      isClassicalMode
        ? searchClassicalIndex(classicalLibrary.classicalIndex, debouncedQuery)
        : null,
    [isClassicalMode, classicalLibrary.classicalIndex, debouncedQuery],
  );

  const activeClassicalMeta = useMemo(
    () =>
      resolveClassicalPlaybackMeta(
        player.playback.track,
        classicalLibrary.classicalIndex,
        classicalLibrary.decisions,
      ),
    [player.playback.track, classicalLibrary.classicalIndex, classicalLibrary.decisions],
  );

  const sidebarMatchBadge = isClassicalMode
    ? debouncedQuery.trim()
      ? `${classicalSearchResult?.totalMatches ?? 0}`
      : undefined
    : matchBadge;

  const handleLibraryModeChange = useCallback(
    (nextMode: LibraryMode) => {
      if (nextMode === libraryMode) return;
      setLibraryMode(nextMode);
      setSearchInput('');
      setDebouncedQuery('');
      if (nextMode === 'classical') {
        setSelectedAlbumId(null);
        setAlbumTheme(null);
        if (activeTab === 'playlists') {
          setActiveTab('library');
        }
      }
    },
    [libraryMode, activeTab],
  );

  const handleClassicalSectionChange = useCallback((section: ClassicalSection) => {
    setClassicalSection(section);
    setActiveTab('library');
    setOpusNavNonce((n) => n + 1);
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
  }, []);

  const handleOpusProgrammaticSectionChange = useCallback((section: ClassicalSection) => {
    setClassicalSection(section);
    setActiveTab('library');
  }, []);

  const handleSidebarClassicalComposer = useCallback((composerId: string) => {
    setSearchInput('');
    setDebouncedQuery('');
    setClassicalSection('composers');
    setActiveTab('library');
    setOpusNavTarget({ kind: 'composer', composerId, nonce: ++opusNavTargetSeqRef.current });
  }, []);

  const handleSidebarClassicalAlbum = useCallback((albumId: string) => {
    setSearchInput('');
    setDebouncedQuery('');
    setClassicalSection('albums');
    setActiveTab('library');
    setOpusNavTarget({ kind: 'album', albumId, nonce: ++opusNavTargetSeqRef.current });
  }, []);

  const handleSidebarClassicalPeriod = useCallback((period: ClassicalPeriod) => {
    setSearchInput('');
    setDebouncedQuery('');
    setClassicalSection('works');
    setActiveTab('library');
    setOpusNavTarget({ kind: 'period', period, nonce: ++opusNavTargetSeqRef.current });
  }, []);

  const handleSidebarClassicalForm = useCallback((form: ClassicalForm) => {
    setSearchInput('');
    setDebouncedQuery('');
    setClassicalSection('works');
    setActiveTab('library');
    setOpusNavTarget({ kind: 'form', form, nonce: ++opusNavTargetSeqRef.current });
  }, []);

  const playingClassicalLookup = useMemo(() => {
    const tr = player.playback.track;
    if (!tr) return null;
    const lookup = classicalLibrary.classicalIndex.byTrackKey.get(trackKey(tr));
    if (!lookup) return null;
    const rec = classicalLibrary.classicalIndex.recordingsById.get(lookup.recordingId);
    return {
      composerId: rec?.composerId ?? lookup.track.composerId,
      albumId: rec?.albumId ?? null,
    };
  }, [player.playback.track, classicalLibrary.classicalIndex]);

  const playingAlbumTrackPaths = useMemo(() => {
    if (!playingAlbumKey) return undefined;
    const alb = albumById.get(playingAlbumKey);
    return alb && alb.tracks.length > 0 ? alb.tracks.map(trackKey) : undefined;
  }, [albumById, playingAlbumKey]);

  const handleSelectAll = useCallback(() => {
    setActiveTab('library');
    setActiveFilter(null);
    setSelectedAlbumId(null);
  }, []);

  const handleSidebarAlbumSelect = useCallback((album: AlbumGroup) => {
    setActiveTab('library');
    setSelectedAlbumId(album.id);
  }, []);

  const handleSidebarFilterSelect = useCallback((filter: SidebarFilter | null) => {
    setActiveTab('library');
    setActiveFilter(filter);
    setSelectedAlbumId(null);
  }, []);

  const handleSidebarPlaylistSelect = useCallback(
    (playlist: PlaylistInfo) => {
      const nextKey = getPlaylistKey(playlist);
      setSelectedPlaylistKey(nextKey);
      setActiveTab('playlists');
      void setActivePlaylist(playlist.guid || playlist.index).then((ok) => {
        if (!ok) {
          showToast(`Failed to activate playlist “${playlist.name}”`);
          return;
        }
        setPlaylistsViewNonce((n) => n + 1);
        void refreshSidebarPlaylists();
      });
    },
    [refreshSidebarPlaylists, showToast],
  );

  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), [setSidebarOpen]);
  const handleClearFilter = useCallback(() => setActiveFilter(null), []);
  const handleSelectGridAlbum = useCallback((album: AlbumGroup) => {
    setSelectedAlbumId((prev) => (prev === album.id ? null : album.id));
  }, []);
  const handleCloseAlbum = useCallback(() => setSelectedAlbumId(null), []);
  const handleOpenNowPlaying = useCallback(() => handleTabChange('now-playing'), [handleTabChange]);
  const handlePreloadNowPlaying = useCallback(() => {
    void loadNowPlayingView();
  }, []);
  const handlePreloadAudioConsole = useCallback(() => {
    void loadAudioConsole();
  }, []);
  const handlePreloadAlbumDetail = useCallback(() => {
    void loadAlbumDetailPanel();
  }, []);
  const handleOpenStudioAnalyzer = useCallback(() => setStudioOpen(true), []);
  const handleCloseStudioAnalyzer = useCallback(() => setStudioOpen(false), []);
  const handleOpenSettings = useCallback(() => {
    setSettingsInitialTab('interface');
    setSettingsOpen(true);
  }, []);
  const handleOpenOpusSettings = useCallback(() => {
    setSettingsInitialTab('opus');
    setSettingsOpen(true);
  }, []);
  const handleCloseSettings = useCallback(() => setSettingsOpen(false), []);
  const handleOpenMetadata = useCallback(() => setMetadataOpen(true), []);
  const handleCloseMetadata = useCallback(() => setMetadataOpen(false), []);
  const handleToggleAudioConsole = useCallback(() => {
    if (activeTab === 'now-playing') {
      setAudioConsoleOpen(false);
      return;
    }
    setAudioConsoleOpen((v) => !v);
  }, [activeTab]);
  const handleCloseAudioConsole = useCallback(() => setAudioConsoleOpen(false), []);
  const handleRequestOutputPopover = useCallback(
    () => setOutputPopoverRequest((n) => (n ?? 0) + 1),
    [],
  );
  const handleConsumeOutputPopoverRequest = useCallback(() => setOutputPopoverRequest(null), []);
  const handleConsoleOpenOutputDevice = useCallback(() => {
    if (activeTab === 'now-playing') {
      setAudioConsoleOpen(false);
    }
    handleRequestOutputPopover();
  }, [activeTab, handleRequestOutputPopover]);

  const handleNavigateToArtist = useCallback((artistName: string) => {
    const clean = artistName.trim();
    if (!clean) return;
    setActiveTab('library');
    setSelectedAlbumId(null);
    setActiveFilter({ type: 'artist', value: clean.toLowerCase(), label: clean });
  }, []);

  const handleNavigateToTrackAlbum = useCallback(
    (track: Track) => {
      const albId = trackToAlbumId.get(trackKey(track)) ?? getAlbumKey(track);
      if (albumById.has(albId)) {
        setActiveTab('library');
        setSelectedAlbumId(albId);
      } else {
        const artistName = (track.albumArtist || track.artist || '').trim();
        if (artistName) {
          setActiveTab('library');
          setSelectedAlbumId(null);
          setActiveFilter({
            type: 'artist',
            value: artistName.toLowerCase(),
            label: artistName,
          });
        }
      }
    },
    [trackToAlbumId, albumById],
  );

  const { reloadLibrary, clearCaches } = library;
  const handleReloadLibrary = useCallback(() => {
    void reloadLibrary();
  }, [reloadLibrary]);
  const handleClearCaches = useCallback(async () => {
    clearClassicalTagCache();
    clearAlbumBookletsCache();
    clearComposerPortraitCache();
    await clearCaches();
  }, [clearCaches]);

  const appActionsValue = useMemo(
    () => ({
      cacheVersion: library.cacheVersion,
      showToast,
      navigateToArtist: handleNavigateToArtist,
      navigateToTrackAlbum: handleNavigateToTrackAlbum,
      openNowPlaying: handleOpenNowPlaying,
      openStudioAnalyzer: handleOpenStudioAnalyzer,
      openSettings: handleOpenSettings,
      openMetadata: handleOpenMetadata,
    }),
    [
      library.cacheVersion,
      showToast,
      handleNavigateToArtist,
      handleNavigateToTrackAlbum,
      handleOpenNowPlaying,
      handleOpenStudioAnalyzer,
      handleOpenSettings,
      handleOpenMetadata,
    ],
  );

  const nowPlayingOpen = activeTab === 'now-playing';
  const isAudioConsoleVisible = audioConsoleOpen && !nowPlayingOpen;
  const playlistsOpen = activeTab === 'playlists';

  const albumPresence = useAnimatedPresence(selectedAlbum !== null, ALBUM_EXIT_MS, {
    ready: albumDetailReady,
  });
  const retainedAlbum = useRetainedValue(selectedAlbum, albumPresence.mounted);

  const playlistsPresence = useAnimatedPresence(playlistsOpen, PLAYLISTS_EXIT_MS, {
    ready: playlistsReady,
  });

  const nowPlayingPresence = useAnimatedPresence(nowPlayingOpen, NOW_PLAYING_EXIT_MS, {
    ready: nowPlayingReady,
  });

  const settingsPresence = useAnimatedPresence(settingsOpen, MODAL_EXIT_MS);
  const metadataPresence = useAnimatedPresence(metadataOpen, MODAL_EXIT_MS);

  const toastPresence = useAnimatedPresence(toast !== null, TOAST_EXIT_MS);
  const retainedToast = useRetainedValue(toast, toastPresence.mounted);

  // Restore focus immediately when closing Now Playing
  useEffect(() => {
    if (nowPlayingOpen && !wasNowPlayingOpenRef.current) {
      prevFocusBeforeNpRef.current = document.activeElement as HTMLElement | null;
    } else if (!nowPlayingOpen && wasNowPlayingOpenRef.current) {
      const prev = prevFocusBeforeNpRef.current;
      prevFocusBeforeNpRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      }
    }
    wasNowPlayingOpenRef.current = nowPlayingOpen;
  }, [nowPlayingOpen]);

  const hasAlbumTheme =
    !isClassicalMode && activeTab === 'library' && selectedAlbum !== null && albumTheme !== null;
  const selectedAlbumCoverUrl = useArtwork(
    !isClassicalMode && activeTab === 'library' ? selectedAlbum?.coverTrackPath : undefined,
    library.cacheVersion,
  );
  const shellAmbientUrl =
    hasAlbumTheme && selectedAlbumCoverUrl ? selectedAlbumCoverUrl : player.coverUrl;
  const shellAmbientThumbUrl = useAmbientThumbUrl(shellAmbientUrl);
  const activePalette = hasAlbumTheme ? albumTheme : player.palette;
  const shellStyle = {
    '--ambient-top': activePalette.canvasTop,
    '--ambient-mid': activePalette.canvasMid,
    '--ambient-bottom': activePalette.canvasBottom,
    ...(hasAlbumTheme
      ? {
          '--album-shell-top': albumTheme.canvasTop,
          '--album-shell-mid': albumTheme.canvasMid,
          '--album-shell-bottom': albumTheme.canvasBottom,
        }
      : {}),
  } as React.CSSProperties;

  const showPlayerBar = !nowPlayingOpen && Boolean(player.playback.track);
  const activeHeroAmbient = isClassicalMode ? opusHeroAmbient : heroAmbient;
  const showWorkspaceHeroAmbient =
    activeTab === 'library' &&
    (isClassicalMode ? opusHeroAmbient !== null : selectedAlbum === null && heroAmbient !== null);

  return (
    <AppActionsProvider value={appActionsValue}>
      <div
        className={`app-shell ${nowPlayingOpen ? 'is-now-playing' : ''} ${nowPlayingPresence.phase === 'entered' ? 'is-now-playing-settled' : ''} ${hasAlbumTheme ? 'has-album-theme' : ''} ${showWorkspaceHeroAmbient ? 'has-hero-ambient' : ''} ${sidebarOpen && !nowPlayingOpen ? 'has-sidebar-open' : ''} ${showPlayerBar ? 'has-player-bar' : ''}`}
        data-library-mode={libraryMode}
        style={shellStyle}
        {...dragHandlers}
      >
        {/* Unified Living Atmospheric Canvas (kept mounted to avoid remount/blur cost on NP close) */}
        <div
          className={`app-ambient-backdrop ${hasAlbumTheme ? 'is-album-rich' : ''} ${shellAmbientThumbUrl ? 'has-art' : ''}`}
          aria-hidden="true"
        >
          {shellAmbientThumbUrl && (
            <img
              key={shellAmbientThumbUrl}
              src={shellAmbientThumbUrl}
              alt=""
              className="app-ambient-art"
              decoding="async"
            />
          )}
          <div className="app-ambient-scrim" />
          <div className="app-ambient-grain" />
        </div>

        <div className="workspace-body">
          {showWorkspaceHeroAmbient && activeHeroAmbient && (
            <div
              className={`lib-hero-ambient ${activeHeroAmbient.hasRecentShelf ? 'has-recent-shelf' : ''}`}
              aria-hidden="true"
            >
              <div ref={heroAmbientStageRef} className="lib-hero-ambient-stage">
                <div
                  className="lib-hero-backdrop-layer"
                  data-phase={activeHeroAmbient.phases[0]}
                  data-key={activeHeroAmbient.slots[0]?.key ?? ''}
                  style={
                    activeHeroAmbient.slots[0]
                      ? { backgroundImage: activeHeroAmbient.slots[0].gradient }
                      : undefined
                  }
                />
                <div
                  className="lib-hero-backdrop-layer"
                  data-phase={activeHeroAmbient.phases[1]}
                  data-key={activeHeroAmbient.slots[1]?.key ?? ''}
                  style={
                    activeHeroAmbient.slots[1]
                      ? { backgroundImage: activeHeroAmbient.slots[1].gradient }
                      : undefined
                  }
                />
                <div className="lib-hero-ambient-scrim" />
              </div>
            </div>
          )}

          <Sidebar
            isOpen={sidebarOpen && activeTab !== 'now-playing'}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onToggleSidebar={handleToggleSidebar}
            mode={sidebarMode}
            onModeChange={setSidebarMode}
            libraryMode={libraryMode}
            onLibraryModeChange={handleLibraryModeChange}
            classicalSection={classicalSection}
            onClassicalSectionChange={handleClassicalSectionChange}
            classicalIndex={classicalLibrary.classicalIndex}
            playingClassicalComposerId={playingClassicalLookup?.composerId ?? null}
            playingClassicalAlbumId={playingClassicalLookup?.albumId ?? null}
            activeClassicalComposerId={opusActiveSelection.composerId}
            activeClassicalAlbumId={opusActiveSelection.albumId}
            activeClassicalPeriod={opusActiveSelection.period}
            activeClassicalForm={opusActiveSelection.form}
            onSelectClassicalComposer={handleSidebarClassicalComposer}
            onSelectClassicalAlbum={handleSidebarClassicalAlbum}
            onBrowseClassicalPeriod={handleSidebarClassicalPeriod}
            onBrowseClassicalForm={handleSidebarClassicalForm}
            rawAlbums={classicalLibrary.standardAlbums}
            albums={sortedAllAlbums}
            playlists={sidebarPlaylists}
            selectedPlaylistKey={selectedPlaylistKey}
            onSelectPlaylist={handleSidebarPlaylistSelect}
            selectedAlbumId={selectedAlbumId}
            activeFilter={activeFilter}
            playingAlbumKey={playingAlbumKey}
            playingArtistKey={playingArtistKey}
            isPlayingNow={player.playback.state === 'playing'}
            cacheVersion={library.cacheVersion}
            searchQuery={searchInput}
            onSearchChange={setSearchInput}
            searchInputRef={searchInputRef}
            searchOpenRequest={sidebarSearchRequest}
            onConsumeSearchOpenRequest={handleConsumeSidebarSearchRequest}
            matchBadge={sidebarMatchBadge}
            onSelectAll={handleSelectAll}
            onSelectAlbum={handleSidebarAlbumSelect}
            onSelectFilter={handleSidebarFilterSelect}
          />

          <div className="app-content-column">
            <Titlebar
              activeTab={activeTab}
              onTabChange={handleTabChange}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={handleToggleSidebar}
            />

            <main className="main-stage">
              <div className={`stage-pane ${activeTab === 'library' ? 'is-visible' : 'is-hidden'}`}>
                {isClassicalMode ? (
                  <ErrorBoundary label="Opus" resetKey={classicalSection}>
                    <OpusStageShell
                      classicalIndex={classicalLibrary.classicalIndex}
                      activeSection={classicalSection}
                      searchQuery={debouncedQuery}
                      searchResult={classicalSearchResult}
                      isHydrating={classicalLibrary.isHydrating}
                      currentTrack={player.playback.track}
                      isPlaying={player.playback.state === 'playing'}
                      cacheVersion={library.cacheVersion}
                      onOpenOpusSettings={handleOpenOpusSettings}
                      onNavigateSection={handleOpusProgrammaticSectionChange}
                      onClearSearch={handleClearSearch}
                      onTagsUpdated={classicalLibrary.refreshClassicalTags}
                      onToast={showToast}
                      navigationResetKey={opusNavNonce}
                      externalNavTarget={opusNavTarget}
                      onActiveSelectionChange={setOpusActiveSelection}
                      heroAmbientStageRef={heroAmbientStageRef}
                      isHeroAmbientMounted={showWorkspaceHeroAmbient}
                      onHeroAmbientChange={setOpusHeroAmbient}
                    />
                  </ErrorBoundary>
                ) : (
                  <div
                    className={`library-stage ${albumPresence.mounted ? 'is-album-open' : ''} ${albumPresence.phase === 'entered' ? 'is-album-settled' : ''}`}
                  >
                    <div
                      className="library-layer"
                      aria-hidden={albumPresence.mounted ? true : undefined}
                      inert={albumPresence.mounted}
                    >
                      <LibraryView
                        albums={filteredAlbums}
                        encodingByPath={library.encodingByPath}
                        recentAlbums={recentAlbums}
                        totalTracks={classicalLibrary.standardTrackCount}
                        matchingTracks={matchingTracks}
                        searchQuery={debouncedQuery}
                        activeFilter={activeFilter}
                        onClearFilter={handleClearFilter}
                        sortMode={sortMode}
                        onSortModeChange={setSortMode}
                        coverSize={coverSize}
                        onCoverSizeChange={setCoverSize}
                        selectedAlbumId={selectedAlbumId}
                        playingAlbumKey={playingAlbumKey}
                        currentTrack={player.playback.track}
                        isPlaying={player.playback.state === 'playing'}
                        isLoading={library.isLoading}
                        isReloading={library.isReloading}
                        libraryEnabled={library.libraryEnabled}
                        error={library.error}
                        cacheVersion={library.cacheVersion}
                        onSelectAlbum={handleSelectGridAlbum}
                        onPreloadAlbumDetail={handlePreloadAlbumDetail}
                        onReloadLibrary={handleReloadLibrary}
                        heroAmbientStageRef={heroAmbientStageRef}
                        isHeroAmbientMounted={showWorkspaceHeroAmbient}
                        onHeroAmbientChange={setHeroAmbient}
                      />
                    </div>

                    {albumPresence.mounted && retainedAlbum && (
                      <Suspense fallback={null}>
                        <AlbumDetailPanel
                          album={retainedAlbum}
                          currentTrack={player.playback.track}
                          isPlaying={player.playback.state === 'playing'}
                          cacheVersion={library.cacheVersion}
                          onClose={handleCloseAlbum}
                          onNavigateToArtist={handleNavigateToArtist}
                          onPaletteChange={setAlbumTheme}
                          onToast={showToast}
                          presencePhase={albumPresence.phase}
                        />
                        <PresenceReadySignal onReadyChange={setAlbumDetailReady} />
                      </Suspense>
                    )}
                  </div>
                )}
              </div>

              {playlistsPresence.mounted && (
                <div
                  className="stage-pane stage-pane-overlay is-visible"
                  aria-hidden={playlistsPresence.phase === 'exiting' ? true : undefined}
                  inert={playlistsPresence.phase === 'exiting'}
                >
                  <ErrorBoundary label="Playlists" resetKey="playlists">
                    <Suspense fallback={null}>
                      <PlaylistsView
                        key={playlistsViewNonce}
                        currentTrack={player.playback.track}
                        currentTrackEncoding={player.playback.tech?.encoding}
                        encodingByPath={library.encodingByPath}
                        isPlaying={player.playback.state === 'playing'}
                        cacheVersion={library.cacheVersion}
                        searchQuery={debouncedQuery}
                        onToast={showToast}
                        presencePhase={playlistsPresence.phase}
                      />
                      <PresenceReadySignal onReadyChange={setPlaylistsReady} />
                    </Suspense>
                  </ErrorBoundary>
                </div>
              )}
            </main>
          </div>

          {isAudioConsoleVisible && (
            <ErrorBoundary
              label="Audio Console"
              compact
              resetKey={`${audioConsoleTab}:${isAudioConsoleVisible}`}
              onDismiss={handleCloseAudioConsole}
            >
              <Suspense fallback={null}>
                <AudioConsole
                  isOpen={isAudioConsoleVisible}
                  variant="docked"
                  activeTab={audioConsoleTab}
                  onTabChange={setAudioConsoleTab}
                  playback={player.playback}
                  outputState={player.outputState}
                  albumTrackPaths={playingAlbumTrackPaths}
                  onClose={handleCloseAudioConsole}
                  onLockBitPerfectVolume={player.setBitPerfectVolume}
                  onSetPlaybackOrder={player.setPlaybackOrder}
                  onToggleStopAfterCurrent={player.toggleStopAfterCurrent}
                  onSetOutputBufferMs={player.setOutputBufferMs}
                  onOpenStudioAnalyzer={handleOpenStudioAnalyzer}
                  onOpenMetadata={handleOpenMetadata}
                  onOpenOutputDevice={handleConsoleOpenOutputDevice}
                  onToast={showToast}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>

        {nowPlayingPresence.mounted && (
          <div
            className="now-playing-overlay"
            data-presence={nowPlayingPresence.phase}
            aria-hidden={nowPlayingPresence.phase === 'exiting' ? true : undefined}
            inert={nowPlayingPresence.phase === 'exiting'}
          >
            <ErrorBoundary
              label="Now Playing"
              resetKey={player.playback.track ? trackKey(player.playback.track) : undefined}
            >
              <Suspense fallback={null}>
                <NowPlayingView
                  player={player}
                  cacheVersion={library.cacheVersion}
                  audioConsoleOpen={isAudioConsoleVisible}
                  onToggleAudioConsole={handleToggleAudioConsole}
                  onCloseAudioConsole={handleCloseAudioConsole}
                  outputPopoverRequest={outputPopoverRequest}
                  onConsumeOutputPopoverRequest={handleConsumeOutputPopoverRequest}
                  onNavigateToArtist={handleNavigateToArtist}
                  onNavigateToTrackAlbum={handleNavigateToTrackAlbum}
                  onToast={showToast}
                  presencePhase={nowPlayingPresence.phase}
                  classicalMeta={activeClassicalMeta}
                />
                <PresenceReadySignal onReadyChange={setNowPlayingReady} />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}

        {showPlayerBar && (
          <PlayerBar
            player={player}
            cacheVersion={library.cacheVersion}
            audioConsoleOpen={audioConsoleOpen}
            onToggleAudioConsole={handleToggleAudioConsole}
            onPreloadAudioConsole={handlePreloadAudioConsole}
            outputPopoverRequest={outputPopoverRequest}
            onConsumeOutputPopoverRequest={handleConsumeOutputPopoverRequest}
            onOpenNowPlaying={handleOpenNowPlaying}
            onPreloadNowPlaying={handlePreloadNowPlaying}
            onOpenSettings={handleOpenSettings}
            onToast={showToast}
            classicalMeta={activeClassicalMeta}
          />
        )}

        {studioOpen && (
          <ErrorBoundary
            label="Spectral Audit"
            resetKey={player.playback.track ? trackKey(player.playback.track) : undefined}
            onDismiss={handleCloseStudioAnalyzer}
          >
            <Suspense fallback={null}>
              <StudioAnalyzerModal
                isOpen={studioOpen}
                playback={player.playback}
                coverUrl={player.coverUrl}
                onClose={handleCloseStudioAnalyzer}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {settingsPresence.mounted && (
          <ErrorBoundary label="Settings" onDismiss={handleCloseSettings}>
            <Suspense fallback={null}>
              <SettingsModal
                isOpen={settingsOpen}
                hasActiveTrack={Boolean(player.playback.track)}
                initialTab={settingsInitialTab}
                classicalSummary={{
                  classicalCount: classicalLibrary.classicalTrackCount,
                  standardCount: classicalLibrary.standardTrackCount,
                }}
                onClose={handleCloseSettings}
                onOpenMetadata={handleOpenMetadata}
                onClearCaches={handleClearCaches}
                onToast={showToast}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {metadataPresence.mounted && (
          <ErrorBoundary
            label="Metadata Editor"
            resetKey={player.playback.track ? trackKey(player.playback.track) : undefined}
            onDismiss={handleCloseMetadata}
          >
            <Suspense fallback={null}>
              <MetadataModal
                isOpen={metadataOpen}
                track={player.playback.track}
                coverUrl={player.coverUrl}
                cacheVersion={library.cacheVersion}
                onClose={handleCloseMetadata}
                onToast={showToast}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {isDraggingFiles && (
          <div className="dnd-overlay" aria-hidden="true">
            <div className="dnd-overlay-card">
              <h3>Drop audio files or folders</h3>
              <p>Release to play immediately · Hold Shift to add to queue</p>
            </div>
          </div>
        )}

        {toastPresence.mounted && retainedToast !== null && (
          <div
            className="toast-pill"
            role="status"
            aria-live="polite"
            data-presence={toastPresence.phase}
            aria-hidden={toastPresence.phase === 'exiting' ? true : undefined}
          >
            {retainedToast}
          </div>
        )}
      </div>
    </AppActionsProvider>
  );
};

export default App;
