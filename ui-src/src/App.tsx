import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useLibraryDerived } from '@/hooks/useLibraryDerived';
import { usePlayback } from '@/hooks/usePlayback';
import { useArtwork } from '@/hooks/useArtwork';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useFileDrop } from '@/hooks/useFileDrop';
import { getAlbumKey, trackKey } from '@/utils/format';
import { usePersistedState } from '@/utils/storage';
import { clamp } from '@/utils/math';
import { useAmbientThumbUrl } from '@/utils/ambientThumb';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Titlebar } from '@/components/Titlebar';
import { Sidebar } from '@/components/Sidebar';
import { AudioConsole, type AudioConsoleTab } from '@/components/AudioConsole';
import { LibraryView } from '@/components/LibraryView';
import { AlbumDetailPanel } from '@/components/AlbumDetailPanel';
import { PlayerBar } from '@/components/PlayerBar';
import { getInitialStartupView, useUiPrefs } from '@/services/uiPrefs';
import {
  registerReservedKeysWhenReady,
  useWindowsIntegration,
} from '@/services/windowsIntegration';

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

const SIDEBAR_MODES: readonly SidebarMode[] = ['artists', 'albums', 'genres', 'audio'];
const SORT_MODES: readonly AlbumSortMode[] = ['album-asc', 'artist-asc', 'year-desc', 'year-asc'];

const sanitizeBool = (v: unknown): boolean => (typeof v === 'boolean' ? v : true);
const sanitizeSidebarMode = (v: unknown): SidebarMode =>
  SIDEBAR_MODES.includes(v as SidebarMode) ? (v as SidebarMode) : 'artists';
const sanitizeSortMode = (v: unknown): AlbumSortMode =>
  SORT_MODES.includes(v as AlbumSortMode) ? (v as AlbumSortMode) : 'album-asc';
const sanitizeCoverSize = (v: unknown): number => clamp(typeof v === 'number' ? v : 216, 156, 284);

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ViewTab>(() => getInitialStartupView());
  const [sidebarOpen, setSidebarOpen] = usePersistedState(
    'atelier.sidebarOpen',
    true,
    sanitizeBool,
  );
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
  const [outputPopoverRequest, setOutputPopoverRequest] = useState<number | null>(null);
  const [sidebarSearchRequest, setSidebarSearchRequest] = useState(false);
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
    const cancelReservedKeys = registerReservedKeysWhenReady(['Ctrl+F', 'F11', 'Ctrl+Shift+M']);
    const id = window.setTimeout(() => {
      void loadNowPlayingView();
    }, 1500);
    return () => {
      cancelReservedKeys();
      window.clearTimeout(id);
    };
  }, []);

  const triggerSidebarSearch = useCallback(() => setSidebarSearchRequest(true), []);
  const handleConsumeSidebarSearchRequest = useCallback(() => setSidebarSearchRequest(false), []);
  const anyModalOpen = studioOpen || settingsOpen || metadataOpen;

  // Discard any unconsumed output popover request whenever switching primary tabs
  useEffect(() => {
    setOutputPopoverRequest(null);
  }, [activeTab]);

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
    albums: library.albums,
    tracks: library.tracks,
    recentTrackKeys: library.recentTrackKeys,
    sortMode,
    activeFilter,
    debouncedQuery,
    selectedAlbumId,
    currentTrack: player.playback.track,
  });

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

  const { reloadLibrary } = library;
  const handleReloadLibrary = useCallback(() => {
    void reloadLibrary();
  }, [reloadLibrary]);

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

  const hasAlbumTheme = activeTab === 'library' && selectedAlbum !== null && albumTheme !== null;
  const selectedAlbumCoverUrl = useArtwork(
    activeTab === 'library' ? selectedAlbum?.coverTrackPath : undefined,
    library.cacheVersion,
  );
  const shellAmbientUrl =
    hasAlbumTheme && selectedAlbumCoverUrl ? selectedAlbumCoverUrl : player.coverUrl;
  const shellAmbientThumbUrl = useAmbientThumbUrl(
    activeTab !== 'now-playing' ? shellAmbientUrl : null,
  );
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
        {/* Unified Living Atmospheric Canvas (Shared 96px GPU Texture across Sidebar + Content) */}
        {activeTab !== 'now-playing' && (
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
            searchOpenRequest={sidebarSearchRequest}
            onConsumeSearchOpenRequest={handleConsumeSidebarSearchRequest}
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
                    encodingByPath={library.encodingByPath}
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
                    error={library.error}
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
                  <ErrorBoundary label="Playlists" resetKey={activeTab}>
                    <Suspense fallback={null}>
                      <PlaylistsView
                        currentTrack={player.playback.track}
                        currentTrackEncoding={player.playback.tech?.encoding}
                        encodingByPath={library.encodingByPath}
                        isPlaying={player.playback.state === 'playing'}
                        cacheVersion={library.cacheVersion}
                        searchQuery={debouncedQuery}
                        onToast={showToast}
                      />
                    </Suspense>
                  </ErrorBoundary>
                </div>
              )}
            </main>
          </div>

          <ErrorBoundary
            label="Audio Console"
            compact
            resetKey={`${audioConsoleTab}:${audioConsoleOpen}`}
            onDismiss={handleCloseAudioConsole}
          >
            <AudioConsole
              isOpen={audioConsoleOpen}
              variant={activeTab === 'now-playing' ? 'now-playing' : 'docked'}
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
          </ErrorBoundary>
        </div>

        {activeTab === 'now-playing' && (
          <div className="now-playing-overlay">
            <ErrorBoundary
              label="Now Playing"
              resetKey={player.playback.track ? trackKey(player.playback.track) : undefined}
            >
              <Suspense fallback={null}>
                <NowPlayingView
                  player={player}
                  cacheVersion={library.cacheVersion}
                  audioConsoleOpen={audioConsoleOpen}
                  onToggleAudioConsole={handleToggleAudioConsole}
                  onCloseAudioConsole={handleCloseAudioConsole}
                  outputPopoverRequest={outputPopoverRequest}
                  onConsumeOutputPopoverRequest={handleConsumeOutputPopoverRequest}
                  onNavigateToArtist={handleNavigateToArtist}
                  onNavigateToTrackAlbum={handleNavigateToTrackAlbum}
                  onToast={showToast}
                />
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
            outputPopoverRequest={outputPopoverRequest}
            onConsumeOutputPopoverRequest={handleConsumeOutputPopoverRequest}
            onOpenNowPlaying={handleOpenNowPlaying}
            onOpenSettings={handleOpenSettings}
            onToast={showToast}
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

        {settingsOpen && (
          <ErrorBoundary label="Settings" onDismiss={handleCloseSettings}>
            <Suspense fallback={null}>
              <SettingsModal
                isOpen={settingsOpen}
                hasActiveTrack={Boolean(player.playback.track)}
                onClose={handleCloseSettings}
                onOpenMetadata={handleOpenMetadata}
                onClearCaches={library.clearCaches}
                onToast={showToast}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {metadataOpen && (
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
