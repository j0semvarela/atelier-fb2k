import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fb from 'foo-webview-sdk';
import type {
  AlbumGroup,
  AlbumSortMode,
  DynamicPalette,
  SidebarFilter,
  SidebarMode,
  Track,
  ViewTab,
} from '@/types/models';
import { AppActionsProvider } from '@/contexts/AppContext';
import { useLibrary } from '@/hooks/useLibrary';
import { usePlayback } from '@/hooks/usePlayback';
import { useArtwork } from '@/hooks/useArtwork';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useFileDrop } from '@/hooks/useFileDrop';
import { getAlbumKey, getArtistKey, sortAlbums, trackKey } from '@/utils/format';
import {
  applySidebarFilter,
  buildTrackSearchIndex,
  orderRecentAlbums,
  searchAlbums,
  searchTracks,
} from '@/utils/libraryQueries';
import { usePersistedState } from '@/utils/storage';
import { clamp } from '@/utils/math';
import { Titlebar } from '@/components/Titlebar';
import { Sidebar } from '@/components/Sidebar';
import { AudioConsole, type AudioConsoleTab } from '@/components/AudioConsole';
import { LibraryView } from '@/components/LibraryView';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { PlayerBar } from '@/components/PlayerBar';
import { getInitialStartupView, useUiPrefs } from '@/services/uiPrefs';
import { useWindowsIntegration } from '@/services/windowsIntegration';

const loadNowPlayingView = () =>
  import('@/components/NowPlayingView').then((m) => ({ default: m.NowPlayingView }));
const PlaylistsView = lazy(() =>
  import('@/components/PlaylistsView').then((m) => ({ default: m.PlaylistsView })),
);
const NowPlayingView = lazy(loadNowPlayingView);
const StudioAnalyzerModal = lazy(() =>
  import('@/components/StudioAnalyzerModal').then((m) => ({ default: m.StudioAnalyzerModal })),
);
const SettingsModal = lazy(() =>
  import('@/components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const MetadataModal = lazy(() =>
  import('@/components/MetadataModal').then((m) => ({ default: m.MetadataModal })),
);

const TRACK_MATCH_LIMIT = 80;
const SIDEBAR_MODES: readonly SidebarMode[] = ['artists', 'albums', 'genres', 'audio'];
const SORT_MODES: readonly AlbumSortMode[] = ['album-asc', 'artist-asc', 'year-desc', 'year-asc'];

const sanitizeBool = (v: unknown): boolean => (typeof v === 'boolean' ? v : true);
const sanitizeSidebarMode = (v: unknown): SidebarMode =>
  SIDEBAR_MODES.includes(v as SidebarMode) ? (v as SidebarMode) : 'artists';
const sanitizeSortMode = (v: unknown): AlbumSortMode =>
  SORT_MODES.includes(v as AlbumSortMode) ? (v as AlbumSortMode) : 'album-asc';
const sanitizeCoverSize = (v: unknown): number =>
  clamp(typeof v === 'number' ? v : 216, 156, 284);

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ViewTab>(() => getInitialStartupView());
  const [sidebarOpen, setSidebarOpen] = usePersistedState('atelier.sidebarOpen', true, sanitizeBool);
  const [sidebarMode, setSidebarMode] = usePersistedState<SidebarMode>(
    'atelier.sidebarMode',
    'artists',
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
  const [studioOpen, setStudioOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [audioConsoleOpen, setAudioConsoleOpen] = useState(false);
  const [audioConsoleTab, setAudioConsoleTab] = useState<AudioConsoleTab>('signal');
  const [outputPopoverSignal, setOutputPopoverSignal] = useState(0);
  const [sidebarSearchSignal, setSidebarSearchSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const uiPrefs = useUiPrefs();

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
  const player = usePlayback(library.cacheVersion);
  useWindowsIntegration(player.playback, uiPrefs.taskbarProgress);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(searchInput), 90);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  // Reserve Ctrl+F & F11 ONCE on mount + pre-warm NowPlaying chunk during idle so switching is 0ms
  useEffect(() => {
    if (fb.isAvailable()) {
      void fb.keyboard.setReservedKeys(['Ctrl+F', 'F11', 'Ctrl+Shift+M']);
    }
    const id = window.setTimeout(() => {
      void loadNowPlayingView();
    }, 1500);
    return () => window.clearTimeout(id);
  }, []);

  const triggerSidebarSearch = useCallback(() => setSidebarSearchSignal((n) => n + 1), []);
  const anyModalOpen = studioOpen || settingsOpen || metadataOpen;

  useGlobalShortcuts({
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
  });

  const { isDraggingFiles, dragHandlers } = useFileDrop(showToast);

  // O(1) track -> exact album/edition ID lookup so multi-master albums highlight accurately
  const trackToAlbumId = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < library.albums.length; i++) {
      const alb = library.albums[i];
      for (let j = 0; j < alb.tracks.length; j++) {
        map.set(trackKey(alb.tracks[j]), alb.id);
      }
    }
    return map;
  }, [library.albums]);

  const albumById = useMemo(() => {
    const map = new Map<string, AlbumGroup>();
    for (let i = 0; i < library.albums.length; i++) {
      map.set(library.albums[i].id, library.albums[i]);
    }
    return map;
  }, [library.albums]);

  const sortedAllAlbums = useMemo(
    () => sortAlbums(library.albums, sortMode),
    [library.albums, sortMode],
  );

  const allRecentAlbums = useMemo(
    () => orderRecentAlbums(library.recentTrackKeys, trackToAlbumId, albumById),
    [library.recentTrackKeys, trackToAlbumId, albumById],
  );
  const recentAlbums = useMemo(() => allRecentAlbums.slice(0, 16), [allRecentAlbums]);

  const filteredAlbums = useMemo(
    () => searchAlbums(applySidebarFilter(sortedAllAlbums, activeFilter, allRecentAlbums), debouncedQuery),
    [sortedAllAlbums, activeFilter, allRecentAlbums, debouncedQuery],
  );

  const trackSearchIndex = useMemo(() => buildTrackSearchIndex(library.tracks), [library.tracks]);

  const matchingTracks = useMemo(
    () => searchTracks(library.tracks, trackSearchIndex, debouncedQuery, TRACK_MATCH_LIMIT),
    [library.tracks, trackSearchIndex, debouncedQuery],
  );

  const selectedAlbum = useMemo<AlbumGroup | null>(() => {
    if (!selectedAlbumId) return null;
    return albumById.get(selectedAlbumId) ?? null;
  }, [albumById, selectedAlbumId]);

  const playingAlbumKey = useMemo(() => {
    const t = player.playback.track;
    if (!t) return null;
    return trackToAlbumId.get(trackKey(t)) ?? getAlbumKey(t);
  }, [player.playback.track, trackToAlbumId]);

  const playingArtistKey = useMemo(() => {
    const t = player.playback.track;
    return t ? getArtistKey(t) : null;
  }, [player.playback.track]);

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

  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), [setSidebarOpen]);
  const handleClearFilter = useCallback(() => setActiveFilter(null), []);
  const handleSelectGridAlbum = useCallback((album: AlbumGroup) => {
    setSelectedAlbumId((prev) => (prev === album.id ? null : album.id));
  }, []);
  const handleCloseAlbum = useCallback(() => setSelectedAlbumId(null), []);
  const handleOpenNowPlaying = useCallback(() => setActiveTab('now-playing'), []);
  const handleOpenStudioAnalyzer = useCallback(() => setStudioOpen(true), []);
  const handleCloseStudioAnalyzer = useCallback(() => setStudioOpen(false), []);
  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleCloseSettings = useCallback(() => setSettingsOpen(false), []);
  const handleOpenMetadata = useCallback(() => setMetadataOpen(true), []);
  const handleCloseMetadata = useCallback(() => setMetadataOpen(false), []);
  const handleToggleAudioConsole = useCallback(() => setAudioConsoleOpen((v) => !v), []);
  const handleCloseAudioConsole = useCallback(() => setAudioConsoleOpen(false), []);
  const handleRequestOutputPopover = useCallback(() => setOutputPopoverSignal((n) => n + 1), []);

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

  const handleReloadLibrary = useCallback(() => {
    void library.reloadLibrary();
  }, [library.reloadLibrary]);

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

  const matchBadge = debouncedQuery.trim()
    ? `${filteredAlbums.length} alb · ${matchingTracks.length}${matchingTracks.length >= TRACK_MATCH_LIMIT ? '+' : ''} trk`
    : undefined;

  const hasAlbumTheme = activeTab === 'library' && selectedAlbum !== null && albumTheme !== null;
  const selectedAlbumCoverUrl = useArtwork(
    activeTab === 'library' ? selectedAlbum?.coverTrackPath : undefined,
    library.cacheVersion,
  );
  const shellAmbientUrl =
    hasAlbumTheme && selectedAlbumCoverUrl ? selectedAlbumCoverUrl : player.coverUrl;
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

  const showPlayerBar = activeTab !== 'now-playing' && Boolean(player.playback.track);

  return (
    <AppActionsProvider value={appActionsValue}>
      <div
        className={`app-shell ${activeTab === 'now-playing' ? 'is-now-playing' : ''} ${hasAlbumTheme ? 'has-album-theme' : ''} ${sidebarOpen && activeTab !== 'now-playing' ? 'has-sidebar-open' : ''} ${showPlayerBar ? 'has-player-bar' : ''}`}
        style={shellStyle}
        {...dragHandlers}
      >
        {/* Unified Living Atmospheric Canvas (Shared DNA with Now Playing across Sidebar + Content) */}
        {activeTab !== 'now-playing' && (
          <div
            className={`app-ambient-backdrop ${hasAlbumTheme ? 'is-album-rich' : ''} ${shellAmbientUrl ? 'has-art' : ''}`}
            aria-hidden="true"
          >
            {shellAmbientUrl && (
              <img
                key={shellAmbientUrl}
                src={shellAmbientUrl}
                alt=""
                className="app-ambient-art"
                decoding="async"
              />
            )}
            <div className="app-ambient-scrim" />
            <div className="app-ambient-grain" />
          </div>
        )}

        <div className="workspace-body">
          <Sidebar
            isOpen={sidebarOpen && activeTab !== 'now-playing'}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onToggleSidebar={handleToggleSidebar}
            mode={sidebarMode}
            onModeChange={setSidebarMode}
            rawAlbums={library.albums}
            albums={sortedAllAlbums}
            selectedAlbumId={selectedAlbumId}
            activeFilter={activeFilter}
            playingAlbumKey={playingAlbumKey}
            playingArtistKey={playingArtistKey}
            isPlayingNow={player.playback.state === 'playing'}
            nowPlayingTitle={player.playback.track?.title}
            cacheVersion={library.cacheVersion}
            searchQuery={searchInput}
            onSearchChange={setSearchInput}
            searchInputRef={searchInputRef}
            searchOpenSignal={sidebarSearchSignal}
            matchBadge={matchBadge}
            onSelectAll={handleSelectAll}
            onSelectAlbum={handleSidebarAlbumSelect}
            onSelectFilter={handleSidebarFilterSelect}
          />

          <div className="app-content-column">
            <Titlebar
              activeTab={activeTab}
              onTabChange={setActiveTab}
              sidebarOpen={sidebarOpen}
              onToggleSidebar={handleToggleSidebar}
            />

            <main className="main-stage">
              <div className={`stage-pane ${activeTab === 'library' ? 'is-visible' : 'is-hidden'}`}>
                <div className={`library-stage ${selectedAlbum ? 'is-album-open' : ''}`}>
                  <LibraryView
                    albums={filteredAlbums}
                    recentAlbums={recentAlbums}
                    totalTracks={library.tracks.length}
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
                    cacheVersion={library.cacheVersion}
                    onSelectAlbum={handleSelectGridAlbum}
                    onReloadLibrary={handleReloadLibrary}
                  />

                  <AlbumDetailPanel
                    album={selectedAlbum}
                    currentTrack={player.playback.track}
                    isPlaying={player.playback.state === 'playing'}
                    cacheVersion={library.cacheVersion}
                    onClose={handleCloseAlbum}
                    onNavigateToArtist={handleNavigateToArtist}
                    onPaletteChange={setAlbumTheme}
                    onToast={showToast}
                  />
                </div>
              </div>

              {activeTab === 'playlists' && (
                <div className="stage-pane stage-pane-overlay is-visible">
                  <Suspense fallback={null}>
                    <PlaylistsView
                      currentTrack={player.playback.track}
                      isPlaying={player.playback.state === 'playing'}
                      cacheVersion={library.cacheVersion}
                      searchQuery={debouncedQuery}
                      onToast={showToast}
                    />
                  </Suspense>
                </div>
              )}
            </main>
          </div>

          {activeTab !== 'now-playing' && (
            <AudioConsole
              isOpen={audioConsoleOpen}
              variant="docked"
              activeTab={audioConsoleTab}
              onTabChange={setAudioConsoleTab}
              playback={player.playback}
              outputState={player.outputState}
              onClose={handleCloseAudioConsole}
              onLockBitPerfectVolume={player.setBitPerfectVolume}
              onSetPlaybackOrder={player.setPlaybackOrder}
              onToggleStopAfterCurrent={player.toggleStopAfterCurrent}
              onSetOutputBufferMs={player.setOutputBufferMs}
              onOpenStudioAnalyzer={handleOpenStudioAnalyzer}
              onOpenMetadata={handleOpenMetadata}
              onOpenOutputDevice={handleRequestOutputPopover}
              onToast={showToast}
            />
          )}
        </div>

        {activeTab === 'now-playing' && (
          <div className="now-playing-overlay">
            <Suspense fallback={null}>
              <NowPlayingView
                player={player}
                cacheVersion={library.cacheVersion}
                audioConsoleOpen={audioConsoleOpen}
                onToggleAudioConsole={handleToggleAudioConsole}
                outputPopoverSignal={outputPopoverSignal}
                onNavigateToArtist={handleNavigateToArtist}
                onNavigateToTrackAlbum={handleNavigateToTrackAlbum}
                onToast={showToast}
              />
            </Suspense>
            <AudioConsole
              isOpen={audioConsoleOpen}
              variant="now-playing"
              activeTab={audioConsoleTab}
              onTabChange={setAudioConsoleTab}
              playback={player.playback}
              outputState={player.outputState}
              onClose={handleCloseAudioConsole}
              onLockBitPerfectVolume={player.setBitPerfectVolume}
              onSetPlaybackOrder={player.setPlaybackOrder}
              onToggleStopAfterCurrent={player.toggleStopAfterCurrent}
              onSetOutputBufferMs={player.setOutputBufferMs}
              onOpenStudioAnalyzer={handleOpenStudioAnalyzer}
              onOpenMetadata={handleOpenMetadata}
              onOpenOutputDevice={() => {
                setAudioConsoleOpen(false);
                handleRequestOutputPopover();
              }}
              onToast={showToast}
            />
          </div>
        )}

        {showPlayerBar && (
          <PlayerBar
            player={player}
            cacheVersion={library.cacheVersion}
            audioConsoleOpen={audioConsoleOpen}
            onToggleAudioConsole={handleToggleAudioConsole}
            outputPopoverSignal={outputPopoverSignal}
            onOpenNowPlaying={handleOpenNowPlaying}
            onOpenSettings={handleOpenSettings}
            onToast={showToast}
          />
        )}

        {studioOpen && (
          <Suspense fallback={null}>
            <StudioAnalyzerModal
              isOpen={studioOpen}
              playback={player.playback}
              coverUrl={player.coverUrl}
              onClose={handleCloseStudioAnalyzer}
            />
          </Suspense>
        )}

        {settingsOpen && (
          <Suspense fallback={null}>
            <SettingsModal
              isOpen={settingsOpen}
              hasActiveTrack={Boolean(player.playback.track)}
              onClose={handleCloseSettings}
              onOpenMetadata={handleOpenMetadata}
              onToast={showToast}
            />
          </Suspense>
        )}

        {metadataOpen && (
          <Suspense fallback={null}>
            <MetadataModal
              isOpen={metadataOpen}
              track={player.playback.track}
              coverUrl={player.coverUrl}
              onClose={handleCloseMetadata}
              onToast={showToast}
            />
          </Suspense>
        )}

        {isDraggingFiles && (
          <div className="dnd-overlay" aria-hidden="true">
            <div className="dnd-overlay-card">
              <h3>Drop audio files or folders</h3>
              <p>Release to play immediately · Hold Shift to add to queue</p>
            </div>
          </div>
        )}

        {toast && (
          <div className="toast-pill" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </div>
    </AppActionsProvider>
  );
};

export default App;
