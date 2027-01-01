# Atelier v1.9 — Contratos Verificados del Código Base (v1.8.0)

> Documento forense generado en `ola-0` (SHA `cc7c79b`). Contiene únicamente tipos, firmas, stores, acciones, métodos reales del bridge y tokens CSS leídos directamente del código fuente.

---

## 1. Modelos de Dominio (`ui-src/src/types/models.ts`)

```ts
export type HostOutputEntry = OutputGetEntriesSuccess['entries'][number];
export type HostOutputDevice = OutputGetDevicesSuccess['devices'][number];
export type ViewTab = 'library' | 'playlists' | 'now-playing';
export type AlbumSortMode = 'album-asc' | 'artist-asc' | 'year-desc' | 'year-asc';
export type SidebarMode = 'artists' | 'albums' | 'genres' | 'audio';

export interface SidebarFilter {
  type:
    | 'artist'
    | 'genre'
    | 'quality'
    | 'samplerate'
    | 'codec'
    | 'editions'
    | 'recent'
    | 'favorites';
  value: string;
  label: string;
}

export interface AlbumGroup {
  id: string;
  albumId?: string;
  title: string;
  artist: string;
  year: string;
  yearNum: number;
  genre: string;
  coverTrackPath: string;
  coverTrackSubsong: number;
  tracks: Track[];
  trackCount: number;
  discCount: number;
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  minSampleRate?: number;
  bitDepth: number | null;
  isLossless: boolean;
  isMixedQuality?: boolean;
  hasMixedSampleRates?: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  editionLabel?: string;
  editionFolderHint?: string;
  logicalAlbumId?: string;
  searchBlob: string;
}

export interface TrackTechBadge {
  codec: string;
  bitDepth: number | null;
  sampleRate: number;
  bitrate: number;
  channels: number;
  encoding: string;
  profile: string;
}

export interface DynamicPalette {
  accent: string;
  accentBright: string;
  accentRgb: string;
  canvasTop: string;
  canvasMid: string;
  canvasBottom: string;
  glow1: string;
  glow2: string;
  glow3: string;
  surfaceTint: string;
}

export interface AlbumExtraMeta {
  explicitByPath: Record<string, boolean>;
  bitDepthByPath: Record<string, number | null>;
  encodingByPath: Record<string, string>;
  ratingByPath: Record<string, number>;
  releaseDateFormatted: string;
  copyrightLine: string;
  dynamicRange: string;
  albumGain: string;
  composerLine: string;
  catalogNumber: string;
}

export interface VolumeSnapshot {
  volume: number;
  volumeDb: number;
  isMuted: boolean;
}

export interface PlaybackSnapshot {
  state: 'playing' | 'paused' | 'stopped';
  track: Track | null;
  position: number;
  duration: number;
  volume: number;
  volumeDb: number;
  isMuted: boolean;
  order: PlaybackOrder;
  stopAfterCurrent: boolean;
  tech: TrackTechBadge | null;
}
```

Re-exports desde `foo-webview-sdk`: `Track`, `PlaylistInfo`, `ConfigOutputDevice`, `QueueItem`, `PlaybackOrder`.

---

## 2. Bridge SDK Real (`ui-src/node_modules/foo-webview-sdk/dist/index.d.ts`, `foo-webview-sdk@2.2.0`)

### 2.1 Tipos compartidos de pista y orden
```ts
interface Track {
  handle: string;
  path: string;
  absolutePath: string;
  subsong: number;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  albumId?: string;
  albumArtist: string;
  albumArtists: string[];
  genre: string;
  date: string;
  trackNumber: number;
  discNumber: number;
  duration: number;
  fileSize: number;
  bitrate: number;
  sampleRate: number;
  channels: number;
  codec: string;
  rating: number;
}

type PlaybackOrder =
  | 'default'
  | 'repeat-playlist'
  | 'repeat-track'
  | 'random'
  | 'shuffle-tracks'
  | 'shuffle-albums'
  | 'shuffle-folders';

interface EvalFieldsBatchRow {
  path: string;
  success: boolean;
  infoAvailable?: boolean;
  error?: string;
}

interface LibraryRootInfo {
  id: string;
  displayName: string;
  rawPath: string;
  absolutePath: string;
  trackCount: number;
}
```

### 2.2 Namespaces y métodos relevantes del objeto `fb`
- **Ciclo de vida y eventos:**
  - `fb.isAvailable(): boolean`
  - `fb.ready(): Promise<void>`
  - `fb.on(event, handler): () => void` / `fb.off(event, handler): void` / `fb.once(event, handler)`
- **`fb.library`:**
  - `getStatus(): Promise<LibraryGetStatusResponse>`
  - `getCount(): Promise<LibraryGetCountResponse>`
  - `getAll(start?: number, count?: number, opts?: Pick<LibraryGetAllParams, 'useCache' | 'asyncResult'> & { timeout?: number }): Promise<LibraryPagedTracksResponse | ApiFailure>`
  - `getTracks(handles: string[], fields?: string[]): Promise<LibraryGetTracksResponse>` (máximo 5000 handles)
  - `getChanges(params?: LibraryGetChangesParams): Promise<LibraryGetChangesResponse>`
  - `getRecentlyAdded(limit?: number, sortBy?: LibraryGetRecentlyAddedParams['sortBy']): Promise<LibraryGetRecentlyAddedResponse>`
  - `getRoots(): Promise<LibraryGetRootsResponse>`
  - `getFieldValues(field: string, limit?: number, separator?: string): Promise<LibraryGetFieldValuesResponse>`
  - `query(query: string, sort?: string, limit?: number, fields?: string[]): Promise<LibraryQueryResponse>`
  - `search(query: string, limit?: number, options?: Omit<LibrarySearchParams, 'query' | 'limit'>): Promise<LibrarySearchResponse>`
  - `enumerateTracks(options?: LibraryEnumerateTracksOptions): AsyncGenerator<LibraryEnumerateTracksPage, LibraryEnumerateTracksSummary, void>`
  - `invalidateCache()`, `refresh()`, `rescan()`
- **`fb.titleformat`:**
  - `eval(pattern: string, path?: string): Promise<TitleformatEvalResponse>`
  - `evalBatch(pattern: string, paths: string[]): Promise<TitleformatEvalBatchResponse>`
  - `evalFields(path: string, fields: TitleformatFieldMap): Promise<TitleformatEvalFieldsResponse>`
  - `evalFieldsBatch(paths: string[], fields: TitleformatFieldMap): Promise<TitleformatEvalFieldsBatchResponse>` (`results: Array<EvalFieldsBatchRow & Record<string, string>>`)
  - `getBuiltinFields(): Promise<TitleformatGetBuiltinFieldsResponse>`
- **`fb.metadata`:**
  - `read(path: string, opts?: Omit<MetadataReadParams, 'path'>): Promise<MetadataReadResponse>`
  - `readBatch(paths: string[]): Promise<MetadataReadBatchResponse>`
  - `readByPath(path: string, opts?: Omit<MetadataReadByPathParams, 'path'>): Promise<MetadataReadByPathResponse>`
  - `write(path: string, tags: JsonObject, opts?: Omit<MetadataWriteParams, 'path' | 'tags'>): Promise<MetadataWriteResponse>`
  - `writeBatch(items: MetadataWriteBatchItem[]): Promise<MetadataWriteBatchResponse>`
- **`fb.player`:**
  - `play()`, `pause()`, `stop()`, `next()`, `prev()`, `random()`, `toggle()`, `playPause()`, `seek(seconds: number)`
  - `getVolume()`, `setVolume(volume: number)`, `mute(muted?: boolean)`, `toggleMute()`, `volumeUp()`, `volumeDown()`
  - `getState()`, `getCurrentTrack()`, `getPosition()`, `getCurrentTrackIndex(includeTrackInfo?: boolean)`, `getPlayingPlaylist()`
  - `getOrder(): Promise<PlaybackGetPlaybackOrderResponse>`
  - `setOrder(order: PlaybackOrder | number): Promise<PlaybackSetPlaybackOrderResponse>`
  - `getStopAfterCurrent()`, `setStopAfterCurrent(enabled: boolean)`, `toggleStopAfterCurrent()`
  - `playPath(path: string)`, `playPaths(paths: string[], startIndexOrOpts?)`
- **`fb.playlist`:**
  - `getAll()`, `getActive()`, `setActive(playlist)`, `getPlaying()`, `getCount(playlist)`
  - `getTracks(playlist, start?, count?, formats?, fields?)`, `getTracksAt(playlist, rows, formats?, fields?)`
  - `create(name, options?)`, `remove(playlist)`, `rename(playlist, name)`, `duplicate(playlist, name?)`, `clear(playlist)`
  - `add(playlist, paths)`, `addHandles(playlist, handles)`, `insertTracks(playlist, insertIndex, handles, expectedVersion?)`
  - `removeTracks(playlist, indices, expectedVersion?)`, `moveTracks(playlist, indices, delta, expectedVersion?)`, `reorder(playlist, order, expectedVersion?)`
  - `playTrack(playlist, trackIndex, options?)`, `replaceAllAndPlay(options)`
  - `createManagedAutoplaylist(name, query, sort?, keepSorted?)`
- **`fb.queue`:**
  - `get(): Promise<QueueGetResponse>`
  - `getCount(): Promise<QueueGetCountResponse>`
  - `add(opts: QueueAddParams): Promise<QueueAddResponse>`
  - `addPaths(paths: string[], opts?: Omit<QueueAddPathsParams, 'paths'>): Promise<QueueAddPathsResponse>`
  - `remove(target: number | number[], expectedVersion?: string): Promise<QueueRemoveResponse>`
  - `moveToTop(index: number, expectedVersion?: string): Promise<QueueMoveToTopResponse>`
  - `setContents(items: QueueContentRef[], expectedVersion?: string): Promise<QueueSetContentsResponse>`
  - `insertNext(entries: Array<string | QueueListRef>, position?: number, expectedVersion?: string): Promise<QueueInsertNextResponse>`
  - `playNow(index?: number, expectedVersion?: string): Promise<QueuePlayNowResponse>`
  - `flush(): Promise<QueueFlushResponse>`, `clear(): Promise<QueueClearResponse>`
- **`fb.file`:**
  - `list(path: string, opts?: { pattern?: string; recursive?: boolean }): Promise<FileListResponse>` (`FileListSuccess`: `{ success: true; files: string[]; directories: string[]; items: string[] }`; `pattern` soporta `*`, `*.*` o extensión simple `*.pdf`)
  - `exists(path: string): Promise<FileExistsResponse>`
  - `read(path: string, opts?: Omit<FileReadParams, 'path'>): Promise<FileReadResponse>`
  - `getInfo(path: string): Promise<FileGetInfoResponse>`
- **`fb.shell`:**
  - `showInExplorer(path: string): Promise<ShellShowInExplorerResponse>`
  - `openWith(path: string): Promise<ShellOpenWithResponse>` (abre archivo con app asociada en Windows; rechaza ejecutables/scripts/accesos directos con `PERMISSION_DENIED`)
  - `openExternal(url: string): Promise<ShellOpenExternalResponse>` (`http://`, `https://`, `mailto:`)
- **`fb.dialog`:**
  - `openFolder(opts?: DialogOpenFolderParams): Promise<DialogOpenFolderResponse>` (`DialogOpenFolderSuccess`: `{ success: true; canceled: boolean; folderPath: string }`)
  - `openFile(opts?: DialogOpenFileParams)`, `saveFile(opts?: DialogSaveFileParams)`, `confirm(opts?: DialogConfirmParams)`
- **`fb.config`:**
  - `get(key: string, defaultValue?: JsonValue)`, `set(key: string, value: JsonValue)`, `remove(key: string)`
  - `getOutputDevices()`, `getOutputConfig()`, `setOutputDevice(outputId, deviceId)`, `showLibraryPreferences()`

---

## 3. Wrappers de Bridge Actuales en Atelier

### `ui-src/src/services/fbActions.ts`
- **Constantes:** `LIBRARY_PLAYBACK_PLAYLIST = 'Library Playback'`, `WEBVIEW_QUEUE_PLAYLIST = '[WebView Queue]'`, `TRACK_TECH_FIELD_SEP = '<<ATELIER_SEP>>'`.
- **Estado/utilidades:** `isHostAvailable(): boolean`, `isInternalPlaylist(name: string): boolean`, `__resetFbActionsStateForTest(): void`.
- **Reproducción y cola:**
  - `playAlbumTracks(tracks: Track[], startIndex?: number): Promise<boolean>`
  - `queueTracks(tracks: Track[]): Promise<boolean>`
  - `playTracksNext(tracks: Track[]): Promise<boolean>`
  - `playQueueItemNow(queueIndex: number): Promise<boolean>`
  - `pruneInternalQueuePlaylistIfIdle(): Promise<void>`
- **Playlists:** `addTracksToPlaylist`, `createPlaylistWithTracks`, `getAllPlaylists`, `getPlaylistTrackCount`, `getPlaylistTracks`, `setActivePlaylist`, `createPlaylist`, `createManagedAutoplaylist`, `renamePlaylist`, `duplicatePlaylist`, `removePlaylist`, `movePlaylistTracks`, `removePlaylistTracks`, `playPlaylistTrack`, `playPlaylistShuffled`, `subscribePlaylistEvents`.
- **Rating y letras:** `getTrackRating`, `setTrackRating`, `fetchTrackLyrics`, `checkTrackLyricsExists`, `saveTrackLyricsFile`, `httpGetText`.
- **Metadatos y tecnología:**
  - `readTrackMetadata(trackKeyPath: string)`
  - `writeTrackMetadata(trackPath: string, tags: Record<string, string | string[]>, subsong?: number)`
  - `fetchTrackTechInfo(track: Track, options?: FetchTrackTechOptions): Promise<TrackTechBadge>`
  - `fetchAlbumExtraMeta(albumId: string, tracks: Track[]): Promise<AlbumExtraMeta>` (evalúa `advisory`, `copyright`, `publisher`, `releaseDate`, `bitDepth`, `encoding`, `dr`, `albumGain`, `composer`, `catalog`, `rating`)
  - `fetchTrackExplicit(track: Pick<Track, 'path' | 'subsong'>): Promise<boolean>`
  - `fetchTrackEncodings(keys: string[]): Promise<Record<string, string>>`
  - `clearAlbumExtraMetaCache(): void`, `invalidateAlbumExtraMetaPaths(paths: string[]): void`
- **Archivos, artwork y shell:**
  - `showFileInExplorer(filePath: string): Promise<boolean>`
  - `getArtworkUrlByPath(trackPath: string, type?: AlbumArtType, maxSize?: number): Promise<string | null>`
  - `getAvailableTrackArtwork(trackPath: string)`, `getAlbumFolderImages(dirPath: string)`, `readBinaryFileBase64(filePath: string)`
  - `showNativeContextMenu(tracks: Track[])`, `showNowPlayingContextMenu()`, `openPreferences()`, `openLibraryPreferences()`

### `ui-src/src/services/windowsIntegration.ts`
- `setReservedKeys(keys: string[])`, `registerReservedKeysWhenReady(keys: string[]): () => void`
- `toggleFullscreen()`, `startWindowDrag()`, `minimizeWindow()`, `toggleMaximizeWindow()`, `closeWindow()`, `focusWindow(windowId)`, `setWindowDarkMode(dark)`, `setWindowCornerPreference(mode)`, `setWindowSize(w, h)`, `setWindowMinSize(w, h)`, `getWindowMaximized()`
- `syncNativeTitlebarRegions(opts)`, `clearNativeTitlebarRegions()`, `subscribeWindowChromeEvents(handlers)`
- `openMiniPlayerPopup(): Promise<boolean>`, `useWindowsIntegration(playback: PlaybackSnapshot, taskbarProgressEnabled: boolean): void`

---

## 4. Stores, Contexts y Hooks de Estado

| Archivo | Símbolos exportados y firmas |
| :--- | :--- |
| `ui-src/src/contexts/AppContext.tsx` | `AppActionsValue` (`cacheVersion`, `showToast`, `navigateToArtist`, `navigateToTrackAlbum`, `openNowPlaying`, `openStudioAnalyzer`, `openSettings`, `openMetadata`), `AppActionsProvider`, `useAppActions(): AppActionsValue` |
| `ui-src/src/services/uiPrefs.ts` | `ThemeMode = 'liquid-dark'`, `StartupView = ViewTab`, `UiPreferences` (`themeMode`, `startupView`, `showRatings`, `taskbarProgress`), `updateUiPrefs(patch)`, `setShowRatings(enabled)`, `setThemeMode(mode)`, `setStartupView(view)`, `setTaskbarProgress(enabled)`, `getInitialStartupView()`, `useUiPrefs()`, `useShowRatings()` (persiste en `localStorage` `'atelier.uiPrefs.v1'` + `fb.config` `'atelier.uiPrefs'`) |
| `ui-src/src/services/scrubberPrefs.ts` | `ScrubberMode = 'waveform' \| 'minimal'`, `ScrubberVariant = 'bar' \| 'now-playing'`, `DEFAULT_SCRUBBER_MODES`, `setScrubberMode(variant, mode)`, `toggleScrubberMode(variant)`, `useScrubberMode(variant)` |
| `ui-src/src/services/volumeStore.ts` | `volumeStore`, `getVolumeSnapshot()`, `syncVolumeState(next)`, `resetVolumeState()`, `useVolumeState()`, `isUnityVolume(vol)`, `stepVolume(vol, setVolume, delta)` |
| `ui-src/src/services/playbackClock.ts` | `PlaybackTimeSnapshot` (`position`, `duration`), `playbackClock` (`getSnapshot`, `sync`, `subscribe`, `dispose`), `usePlaybackTime()` |
| `ui-src/src/services/diagLog.ts` | `DiagLevel = 'warn' \| 'error'`, `DiagScope = 'playback' \| 'library' \| 'artwork' \| 'audio-console' \| 'spectral-audit' \| 'settings'`, `DiagEntry`, `logDiag(scope, message, err?, level?)`, `getDiagEntries()`, `subscribeDiagLog(listener)`, `useDiagEntries()`, `clearDiagLog()`, `formatDiagReport(meta?)` |
| `ui-src/src/utils/storage.ts` | `readStorage(key)`, `writeStorage(key, value)`, `readJson<T>(key, fallback)`, `writeJson(key, value)`, `usePersistedState<T>(key, fallback, sanitize?)` |
| `ui-src/src/hooks/useLibrary.ts` | `LibraryHookResult` (`tracks`, `albums`, `encodingByPath`, `recentTrackKeys`, `isLoading`, `isReloading`, `libraryEnabled`, `cacheVersion`, `hostAvailable`, `error`, `reloadLibrary`, `clearCaches`), `useLibrary(onToast?)` |
| `ui-src/src/hooks/useLibraryDerived.ts` | `LibraryDerivedParams`, `LibraryDerivedResult` (`trackToAlbumId`, `albumById`, `sortedAllAlbums`, `recentAlbums`, `filteredAlbums`, `matchingTracks`, `selectedAlbum`, `playingAlbumKey`, `playingArtistKey`, `matchBadge`), `useLibraryDerived(params)` |
| `ui-src/src/hooks/usePlayback.ts` | `OutputDeviceState`, `ToggleStopAfterResult`, `PlaybackHookResult` (`playback`, `coverUrl`, `palette`, `outputState`, `togglePlayPause`, `nextTrack`, `prevTrack`, `stopPlayback`, `seekTo`, `setVolume`, `setBitPerfectVolume`, `toggleMute`, `toggleShuffle`, `cycleRepeat`, `setPlaybackOrder`, `toggleStopAfterCurrent`, `refreshOutputDevices`, `selectOutputDevice`, `setOutputBufferMs`), `usePlayback(cacheVersion?)` |
| `ui-src/src/hooks/useQueueData.ts` | `QueueDataOptions` (`includePlaylist`, `playlistScope: 'upcoming' \| 'window'`, `trackSignature?`), `useQueueData(opts)` → `{ queueItems, playlistTracks, playingPlaylistIndex, refreshQueueData, removeQueueItem, clearQueue }` |
| `ui-src/src/hooks/useGlobalShortcuts.ts` | `useGlobalShortcuts(options)` (gestiona `Ctrl+F`, `Ctrl+Shift+M`, `F11`, `Esc`, `Space`, `Ctrl+←/→`, `←/→`, `↑/↓`, `M`, `1`/`2`/`3`, mouse button 3) |

---

## 5. Navegación, Vistas y Helpers Puros

- **Orquestador raíz (`ui-src/src/App.tsx`):**
  - Estado persistido (`usePersistedState`): `atelier.sidebarOpen` (`boolean`), `atelier.sidebarMode` (`SidebarMode`), `atelier.sortMode` (`AlbumSortMode`), `atelier.coverSize` (`number`, `[156, 284]`).
  - Estado de navegación en memoria: `activeTab: ViewTab`, `searchInput` / `debouncedQuery` (90ms), `activeFilter: SidebarFilter | null`, `selectedAlbumId: string | null`, `albumTheme: DynamicPalette | null`, `heroAmbient: HeroAmbientSnapshot | null`, `selectedPlaylistKey: string | null`, modales (`studioOpen`, `settingsOpen`, `metadataOpen`, `audioConsoleOpen`).
- **Componentes clave (props verificadas):**
  - `ui-src/src/components/Sidebar.tsx` (`SidebarProps`: `isOpen`, `activeTab`, `onTabChange`, `onToggleSidebar`, `mode`, `onModeChange`, `rawAlbums`, `albums`, `playlists?`, `selectedPlaylistKey?`, `onSelectPlaylist?`, `selectedAlbumId`, `activeFilter`, `playingAlbumKey`, `playingArtistKey`, `isPlayingNow`, `cacheVersion`, `searchQuery`, `onSearchChange`, `searchInputRef`, `searchOpenRequest`, `onConsumeSearchOpenRequest`, `matchBadge?`, `onSelectAll`, `onSelectAlbum`, `onSelectFilter`).
  - `ui-src/src/components/PlayerBar.tsx` (`PlayerBarProps`: `player`, `cacheVersion`, `audioConsoleOpen`, `onToggleAudioConsole`, `outputPopoverRequest`, `onConsumeOutputPopoverRequest`, `onOpenNowPlaying`, `onOpenSettings`, `onToast?`).
  - `ui-src/src/components/NowPlayingView.tsx` (`NowPlayingViewProps`: `player`, `cacheVersion`, `audioConsoleOpen`, `onToggleAudioConsole`, `onCloseAudioConsole?`, `outputPopoverRequest`, `onConsumeOutputPopoverRequest`, `onNavigateToArtist?`, `onNavigateToTrackAlbum?`, `onToast?`, `presencePhase?`).
  - `ui-src/src/components/AlbumDetailPanel.tsx` (`AlbumDetailPanelProps`: `album`, `currentTrack`, `isPlaying`, `cacheVersion`, `onClose`, `onNavigateToArtist?`, `onPaletteChange?`, `onToast?`, `presencePhase?`).
  - `ui-src/src/components/LibraryView.tsx` (`LibraryViewProps`: `albums`, `encodingByPath?`, `recentAlbums?`, `totalTracks`, `matchingTracks`, `searchQuery`, `activeFilter`, `onClearFilter`, `sortMode`, `onSortModeChange`, `coverSize`, `onCoverSizeChange`, `selectedAlbumId`, `playingAlbumKey`, `currentTrack`, `isPlaying`, `isLoading`, `isReloading`, `libraryEnabled`, `error?`, `cacheVersion`, `onSelectAlbum`, `onPreloadAlbumDetail?`, `onReloadLibrary`, `heroAmbientStageRef?`, `isHeroAmbientMounted?`, `onHeroAmbientChange?`).
  - `ui-src/src/components/SettingsModal.tsx` (`SettingsModalProps`: `isOpen`, `hasActiveTrack`, `onClose`, `onOpenMetadata`, `onClearCaches?`, `onToast?`; `SettingsTab = 'interface' | 'tools' | 'shortcuts'`).
  - `ui-src/src/components/MetadataModal.tsx` (`MetadataModalProps`: `isOpen`, `track`, `coverUrl?`, `cacheVersion?`, `onClose`, `onToast?`).
  - `ui-src/src/components/FloatingControls.tsx` (`SegmentedOption<T>`, `SegmentedControl<T>`, `ToggleSwitch`).
- **Helpers puros:**
  - `ui-src/src/utils/format.ts`: `formatDuration`, `formatTotalDuration`, `formatLongDuration`, `formatSignedDb`, `formatSampleRate`, `formatBitrate`, `formatChannels`, `extractYear`, `trackKey`, `trackToContextHandle`, `normalizeBufferMs`, `getParentDir`, `LOSSLESS_CODEC_RE`, `DSD_CODEC_RE`, `isLosslessCodec`, `isDsdCodec`, `isEffectiveLossless`, `getTrackQualityInfo`, `resolveAlbumQualityWithEncodings`, `isHiResQuality`, `getAlbumQualityInfo`, `getAlbumKey`, `getArtistKey`, `buildAlbumGroups`, `applyBitDepthsToAlbums`, `sortAlbums` (tipos: `TrackQualityInput`, `TrackQualityInfo`, `EncodingLookup`, `AlbumEncodingQualityOptions`, `AlbumQualityInfo`).
  - `ui-src/src/utils/libraryQueries.ts`: `QualityTier`, `getAlbumQualityTier`, `albumMatchesQuality`, `getAlbumSampleRates`, `getAlbumCodecs`, `splitTaxonomyValues`, `orderRecentAlbums`, `applySidebarFilter`, `ALPHABET`, `getBucketLetter`, `tokenizeQuery`, `searchAlbums`, `buildTrackSearchIndex`, `searchTracks`.
  - `ui-src/src/utils/sidebarTaxonomy.ts`: `ArtistEntry`, `GenreEntry`, `AudioFacetItem`, `AudioFacetSection`, `buildArtistEntries`, `buildGenreEntries`, `buildAudioFacetSections`.
  - `ui-src/src/utils/colorExtract.ts`: `DEFAULT_PALETTE`, `clearPaletteCache`, `invalidatePalettePaths`, `getCachedPaletteForPath`, `extractPaletteFromUrl`.

---

## 6. Tokens CSS y Sistema Visual (`ui-src/src/styles/`)

- **Manifiesto (`ui-src/src/styles/app.css`):** importa 10 módulos CSS (`base.css`, `sidebar.css`, `library.css`, `album.css`, `now-playing.css`, `playerbar.css`, `signal-path.css`, `lyrics-lightbox.css`, `desktop-extensions.css`, `modals.css`). No existen `@font-face`, temas alternos ni atributos `[data-theme]` actualmente; el tema único activo es `liquid-dark` (Obsidian Dark-Cinema Matte).
- **Tipografía raíz (`base.css`, `html, body, #root`):** `'Segoe UI Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`; `font-size: 13px`; `line-height: 1.4`.
- **Paleta base, bordes y texto (`:root` en `base.css`):**
  - `--bg-base: #09090b`, `--bg-hover: rgba(255, 255, 255, 0.08)`, `--bg-selected: rgba(255, 255, 255, 0.14)`
  - `--border-hairline: rgba(255, 255, 255, 0.08)`, `--border-strong: rgba(255, 255, 255, 0.16)`
  - `--text-primary: #f5f5f7`, `--text-secondary: rgba(245, 245, 247, 0.64)`, `--text-muted: rgba(245, 245, 247, 0.42)`
- **Paleta dinámica de portada, ambiente y estado:**
  - `--accent: #fa2d48`, `--accent-bright: #ff4f67`, `--accent-rgb: 250, 45, 72`
  - `--canvas-top: #242428`, `--canvas-mid: #1a1a1e`, `--canvas-bottom: #121215`, `--glow-1`, `--glow-2`, `--glow-3`, `--surface-tint`
  - `--ambient-top: #242428`, `--ambient-mid: #1a1a1e`, `--ambient-bottom: #121215` (sobrescritas inline en `.app-shell`; `.app-shell.has-album-theme` usa `--album-shell-top/mid/bottom`)
  - `--bitperfect: #ffffff`, `--tone-gold: rgba(255, 255, 255, 0.92)`, `--tone-warn: #e09f97`, `--tone-warn-bg: rgba(224, 159, 151, 0.13)`
- **Superficies flotantes y popovers smoked glass:**
  - `--surface-modal`, `--surface-popover`, `--surface-menu`, `--surface-control-track`, `--surface-control-active`, `--border-floating`, `--border-floating-subtle`, `--shadow-popover`, `--shadow-modal`
  - `--popover-glass-bg`, `--popover-glass-bg-solid`, `--popover-glass-blur`, `--popover-glass-border`, `--popover-glass-shadow`
  - `--np-popover-glass-bg`, `--np-popover-glass-blur`, `--np-popover-glass-border`, `--np-popover-glass-shadow`
- **Dimensiones, capas y textura:**
  - `--titlebar-h: 52px`, `--playerbar-h: 72px`, `--sidebar-w: 256px` (`--playerbar-offset` en `.app-shell`)
  - `--z-stage: 1`, `--z-sidebar: 15`, `--z-now-playing: 30`, `--z-overlay-console: 45`, `--z-playerbar: 45`, `--z-titlebar: 60`, `--z-popover: 120`, `--z-studio: 260`, `--z-modal: 300`, `--z-dnd: 400`, `--z-toast: 500`
  - `--grain-tile` (data URI PNG 128×128 para textura sutil del fondo ambiental)
- **Tokens de movimiento y degradación accesible:**
  - `--motion-fast` (`140ms`), `--motion-base` (`180ms`), `--motion-silky` (`200ms`), `--motion-hover-in` (`360ms`), `--motion-hover-out` (`260ms`), `--motion-play-in` (`340ms`), `--motion-play-out` (`240ms`), `--motion-press` (`140ms`), `--motion-hero-btn-in/out`, `--motion-view-in/out`, `--motion-sheet-in/out`, `--motion-modal-in/out`, `--motion-toast-in/out`, `--motion-ambient` (`620ms`)
  - `--ease-spring-in`, `--ease-spring-out`, `--ease-spring`, `--ease-silky`, `--ease-out-soft`
  - Overrides en `@media (prefers-reduced-motion: reduce)` (`0.01ms`) y en `@supports not (backdrop-filter)` / `@media (prefers-reduced-transparency: reduce)` (`--popover-glass-bg: var(--popover-glass-bg-solid)`, `blur: none`).

---

## 7. Capa Clásica — Partición Híbrida y Bridge (`ola-1`)

### `ui-src/src/classical/types.ts`
```ts
export type LibraryMode = 'standard' | 'classical';
export type PartitionPriority = 'folder-first' | 'metadata-first';

export interface ClassicalPartitionConfig {
  folderRoots: string[];
  classicalGenres: string[];
  priority: PartitionPriority;
  excludedFolders: string[];
  excludedGenres: string[];
}

export const DEFAULT_CLASSICAL_GENRES: readonly string[];
export const DEFAULT_CLASSICAL_PARTITION_CONFIG: ClassicalPartitionConfig;

export interface ClassicalRawTags {
  composer?: string;
  work?: string;
  contentGroup?: string;
  grouping?: string;
  movementName?: string;
  movement?: string;
  catalogNumber?: string;
  conductor?: string;
  orchestra?: string;
  ensemble?: string;
  performer?: string;
  period?: string;
  style?: string;
  form?: string;
  atelierMode?: string;
  discSubtitle?: string;
  bitDepth?: number | null;
  encoding?: string;
}

export type PartitionReason =
  | 'explicit-tag-exclude'
  | 'excluded-folder'
  | 'explicit-tag-classical'
  | 'folder-root'
  | 'excluded-genre'
  | 'classical-genre'
  | 'default-standard';

export interface PartitionDecision {
  mode: LibraryMode;
  reason: PartitionReason;
}

export interface PartitionLibraryResult {
  classicalTracks: Track[];
  standardTracks: Track[];
  decisions: Map<string, PartitionDecision>;
}
```

### `ui-src/src/classical/partition.ts`
```ts
export function normalizeWindowsPath(rawPath: string): string;
export function isPathInsideRoot(trackPath: string, rootPath: string): boolean;
export function classifyTrack(
  track: Pick<Track, 'path' | 'absolutePath' | 'genre'>,
  config: ClassicalPartitionConfig,
  rawTags?: ClassicalRawTags,
): PartitionDecision;
export function partitionLibrary(
  tracks: readonly Track[],
  config: ClassicalPartitionConfig,
  rawTagsByKey?: ReadonlyMap<string, ClassicalRawTags>,
): PartitionLibraryResult;
```

### `ui-src/src/classical/bridge.ts`
```ts
export const CLASSICAL_TITLEFORMAT_FIELDS: Readonly<Record<keyof ClassicalRawTags, string>>;
export const DEFAULT_HYDRATE_CHUNK_SIZE = 300;
export const EXPLICIT_MODE_QUERY = '%atelier_mode% PRESENT';

export interface HydrateClassicalTagsOptions {
  chunkSize?: number;
  force?: boolean;
  signal?: AbortSignal;
}

export interface PickClassicalFolderOptions {
  title?: string;
  defaultPath?: string;
}

export interface WriteWorkTagBatchOptions {
  composer?: string;
  movementNames?: string[];
}

export interface WriteWorkTagBatchResult {
  ok: boolean;
  updatedCount: number;
  error?: string;
}

export function clearClassicalTagCache(): void;
export function invalidateClassicalTagCache(paths?: string[]): void;
export function queryExplicitModePaths(limit?: number): Promise<string[]>;
export function hydrateClassicalTags(
  tracks: readonly Pick<Track, 'path' | 'subsong'>[],
  opts?: HydrateClassicalTagsOptions,
): Promise<Map<string, ClassicalRawTags>>;
export function listAlbumPdfBooklets(dirPath: string): Promise<string[]>;
export function openBookletPdf(filePath: string): Promise<boolean>;
export function pickClassicalFolder(opts?: PickClassicalFolderOptions): Promise<string | null>;
export function getLibraryRoots(): Promise<LibraryRootInfo[]>;
export function writeWorkTagBatch(
  tracks: readonly Pick<Track, 'path' | 'subsong'>[],
  workTitle: string,
  opts?: WriteWorkTagBatchOptions,
): Promise<WriteWorkTagBatchResult>;
```

---

## 8. Capa Clásica — Diccionario de Compositores y Normalizador Musicológico (`ola-2`)

### Extensiones en `ui-src/src/classical/types.ts`
```ts
export type KnownClassicalPeriod =
  | 'medieval'
  | 'renaissance'
  | 'baroque'
  | 'classical'
  | 'romantic'
  | '20th-century'
  | 'contemporary';

export type ClassicalPeriod = KnownClassicalPeriod | 'unknown';

export type ClassicalForm =
  | 'symphony'
  | 'concerto'
  | 'sonata'
  | 'quartet'
  | 'chamber'
  | 'opera'
  | 'choral'
  | 'solo'
  | 'suite'
  | 'other';

export interface ComposerEntry {
  id: string;
  canonicalName: string;
  sortName: string;
  aliases: readonly string[];
  birthYear: number;
  deathYear: number | null;
  period: KnownClassicalPeriod;
  nationality: string;
}

export interface NormalizedClassicalTrack {
  track: Track;
  trackKey: string;
  composerId: string;
  composerName: string;
  composerSortName: string;
  composerBirthYear: number | null;
  composerDeathYear: number | null;
  composerLifespan: string;
  composerAliases: string[];
  composerInferred: boolean;
  period: ClassicalPeriod;
  nationality: string;
  workKey: string;
  workTitle: string;
  workInferred: boolean;
  movementTitle: string;
  movementIndex: number | null;
  arrangementNote?: string;
  catalogNumber: string;
  catalogNormalized: string;
  form: ClassicalForm;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  discNumber: number;
  trackNumber: number;
  discSubtitle: string;
  year: string;
  bitDepth: number | null;
  encoding: string;
}
```

### `ui-src/src/classical/composersData.ts`
```ts
export const COMPOSERS_DATA: readonly ComposerEntry[]; // 253 compositores clásicos reales
```

### `ui-src/src/classical/composerDictionary.ts`
```ts
export type { ClassicalPeriod, ComposerEntry, KnownClassicalPeriod };

export const COMPOSER_DICTIONARY: readonly ComposerEntry[];
export function normalizeLookupText(raw: string): string;
export function formatComposerLifespan(birthYear: number | null, deathYear: number | null): string;
export function getComposerCount(): number;
export function getComposerById(id: string): ComposerEntry | undefined;
export function resolveComposer(rawName: string): ComposerEntry | undefined;
export function getComposerMatchKeys(composerId: string): ReadonlySet<string> | undefined;
export function matchesComposerName(
  candidate: string,
  composerEntry?: ComposerEntry,
  rawComposerName?: string,
): boolean;
```

### `ui-src/src/classical/normalizer.ts`
```ts
export type {
  ClassicalForm,
  ClassicalPeriod,
  ComposerEntry,
  KnownClassicalPeriod,
  NormalizedClassicalTrack,
};

export interface CatalogExtraction {
  catalogNumber: string;
  catalogNormalized: string;
  isMusicological: boolean;
  isUnivocal: boolean;
}

export interface ParsedMovementInfo {
  movementTitle: string;
  movementIndex: number | null;
  isLikelyMovement: boolean;
}

export interface ExtractedPerformers {
  conductors: string[];
  ensembles: string[];
  soloists: string[];
}

export function inferClassicalPeriod(
  rawPeriod?: string,
  rawStyle?: string,
  composerPeriod?: ClassicalPeriod,
): ClassicalPeriod;
export function inferClassicalForm(
  workTitle: string,
  trackTitle?: string,
  rawForm?: string,
): ClassicalForm;
export function extractCatalogNumber(text: string): CatalogExtraction | null;
export function extractArrangementNote(text: string): {
  cleanText: string;
  arrangementNote?: string;
};
export function extractEditorialNote(text: string): {
  cleanText: string;
  editorialNote?: string;
};
export function parseMovementInfo(text: string): ParsedMovementInfo;
export function extractPerformers(
  track: Track,
  rawTags: ClassicalRawTags | undefined,
  composerEntry: ComposerEntry | undefined,
  composerName: string,
  rawComposerName: string,
  allowAlbumEnsembleFallback?: boolean,
): ExtractedPerformers;
export function stripStructuralDivisionSuffix(workTitle: string): string;
export function buildCanonicalWorkKey(
  composerId: string,
  workTitle: string,
  catalogNormalized?: string,
): string;
export function normalizeClassicalTrack(
  track: Track,
  rawTags?: ClassicalRawTags,
): NormalizedClassicalTrack;
export function normalizeClassicalTracks(
  tracks: readonly Track[],
  rawTagsByKey?: ReadonlyMap<string, ClassicalRawTags>,
): NormalizedClassicalTrack[];
```

### `ui-src/src/classical/performerRoles.ts` (`ola-5b` + `ola-8b`)
```ts
export interface ConductorHintResult {
  isConductor: boolean;
  cleanName: string;
  hasExplicitRole: boolean;
}

export const KNOWN_CONDUCTORS: readonly string[]; // 248 directores clásicos curados
export const KNOWN_SOLOIST_INSTRUMENTS: Readonly<Record<string, string>>; // 235 solistas clásicos curados
export function getKnownConductorCount(): number;
export function isKnownConductor(rawName: string): boolean;
export function parseConductorHint(token: string): ConductorHintResult;
export function resolvePerformerInstrument(
  name: string,
  role: ClassicalPerformerRole,
  contextWorkTitles?: readonly string[],
  rawTagHint?: string,
): string;
```

---

## 9. Capa Clásica — Motor de Indexación en Memoria, Búsqueda Facetada y Barrel (`ola-3`)

### Extensiones en `ui-src/src/classical/types.ts`
```ts
export type ClassicalPerformerRole = 'conductor' | 'ensemble' | 'soloist';

export interface ClassicalMovementEntry {
  track: NormalizedClassicalTrack;
  trackKey: string;
  movementTitle: string;
  movementIndex: number | null;
  movementPosition: number;
  movementTotal: number;
  discNumber: number;
  trackNumber: number;
  duration: number;
}

export interface ClassicalRecordingEntry {
  id: string;
  workKey: string;
  workTitle: string;
  composerId: string;
  composerName: string;
  catalogNumber: string;
  form: ClassicalForm;
  period: ClassicalPeriod;
  albumId: string;
  albumTitle: string;
  albumDir: string;
  year: string;
  yearNum: number;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  coverTrackPath: string;
  coverTrackSubsong: number;
  movements: ClassicalMovementEntry[];
  trackCount: number;
  discNumber: number;
  isRecent: boolean;
}

export interface ClassicalWorkEntry {
  workKey: string;
  title: string;
  composerId: string;
  composerName: string;
  catalogNumber: string;
  catalogNormalized: string;
  form: ClassicalForm;
  period: ClassicalPeriod;
  recordings: ClassicalRecordingEntry[];
  recordingCount: number;
  trackCount: number;
}

export interface ClassicalComposerEntry {
  id: string;
  name: string;
  sortName: string;
  birthYear: number | null;
  deathYear: number | null;
  lifespan: string;
  period: ClassicalPeriod;
  nationality: string;
  aliases: string[];
  workIds: string[];
  workCount: number;
  recordingCount: number;
  trackCount: number;
}

export interface ClassicalPerformerEntry {
  id: string;
  name: string;
  role: ClassicalPerformerRole;
  instrumentLabel: string;
  recordingIds: string[];
  recordingCount: number;
  workCount: number;
  trackCount: number;
}

export interface ClassicalPerformersIndex {
  conductors: Map<string, ClassicalPerformerEntry>;
  ensembles: Map<string, ClassicalPerformerEntry>;
  soloists: Map<string, ClassicalPerformerEntry>;
}

export interface ClassicalTrackLookupEntry {
  track: NormalizedClassicalTrack;
  workKey: string;
  recordingId: string;
  movementPosition: number;
  movementTotal: number;
}

export interface ClassicalAlbumDisc {
  discNumber: number;
  subtitle: string;
  tracks: NormalizedClassicalTrack[];
  totalDuration: number;
  trackCount: number;
}

export interface ClassicalAlbumEntry {
  id: string;
  title: string;
  albumArtist: string;
  albumDir: string;
  year: string;
  yearNum: number;
  coverTrackPath: string;
  coverTrackSubsong: number;
  discs: ClassicalAlbumDisc[];
  discCount: number;
  isBoxSet: boolean;
  collapseDiscsByDefault: boolean;
  tracks: NormalizedClassicalTrack[];
  trackCount: number;
  totalDuration: number;
  codecSummary: string;
  maxSampleRate: number;
  bitDepth: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  isDsd: boolean;
  composerIds: string[];
  composerNames: string[];
  workKeys: string[];
  recordingIds: string[];
  conductors: string[];
  ensembles: string[];
  soloists: string[];
}

export interface ClassicalLibraryIndex {
  byComposer: Map<string, ClassicalComposerEntry>;
  byWork: Map<string, ClassicalWorkEntry>;
  recordingsById: Map<string, ClassicalRecordingEntry>;
  byTrackKey: Map<string, ClassicalTrackLookupEntry>;
  performers: ClassicalPerformersIndex;
  byPeriod: Map<ClassicalPeriod, string[]>;
  byForm: Map<ClassicalForm, string[]>;
  albums: ClassicalAlbumEntry[];
  albumsById: Map<string, ClassicalAlbumEntry>;
  recentRecordings: ClassicalRecordingEntry[];
  trackCount: number;
  workCount: number;
  composerCount: number;
  recordingCount: number;
}

export interface BuildClassicalIndexOptions {
  recentTrackKeys?: ReadonlySet<string>;
  recentLimit?: number;
}

export interface ClassicalSearchOptions {
  limit?: number;
}

export interface ClassicalSearchResult {
  query: string;
  composers: ClassicalComposerEntry[];
  works: ClassicalWorkEntry[];
  recordings: ClassicalRecordingEntry[];
  performers: ClassicalPerformerEntry[];
  albums: ClassicalAlbumEntry[];
  totalMatches: number;
}
```

### `ui-src/src/classical/classicalIndex.ts`
```ts
export function buildClassicalIndex(
  tracks: readonly NormalizedClassicalTrack[],
  opts?: BuildClassicalIndexOptions,
): ClassicalLibraryIndex;
```

### `ui-src/src/classical/search.ts`
```ts
export function searchClassicalIndex(
  index: ClassicalLibraryIndex,
  query: string,
  opts?: ClassicalSearchOptions,
): ClassicalSearchResult;
```

### `ui-src/src/classical/index.ts` (Barrel público `@/classical`)
Re-exporta la API pública completa de `types`, `partition`, `bridge`, `composerDictionary`, `performerRoles`, `normalizer`, `classicalIndex` (`buildClassicalIndex`), `search` (`searchClassicalIndex`), `classicalPrefs`, `useClassicalLibrary`, `playbackDisplay` y `useAlbumBooklets`.

---

## 10. Integración UI React, Store de Modo Opus y Lenguaje Visual (`ola-4`)

### `ui-src/src/classical/classicalPrefs.ts`
Persistencia dual en `localStorage` (`'atelier.classicalPrefs.v1'`) + `fb.config` (`'atelier.classicalPrefs'`), con sanitización segura de defaults (`libraryMode: 'standard'`, `activeSection: 'explore'`, `partition: DEFAULT_CLASSICAL_PARTITION_CONFIG`), guarda de epoch en hidratación y sincronización `storage` entre ventanas sin eco.
```ts
export type ClassicalSection = 'explore' | 'composers' | 'works' | 'albums';

export interface ClassicalPreferences {
  libraryMode: LibraryMode;
  activeSection: ClassicalSection;
  partition: ClassicalPartitionConfig;
}

export function getClassicalPrefs(): ClassicalPreferences;
export function setLibraryMode(mode: LibraryMode): void;
export function setClassicalSection(section: ClassicalSection): void;
export function updatePartitionConfig(patch: Partial<ClassicalPartitionConfig>): void;
export function resetPartitionConfig(): void;
export function useClassicalPrefs(): ClassicalPreferences;
export function useLibraryMode(): LibraryMode;
export function __resetClassicalPrefsForTest(): void;
```

### `ui-src/src/classical/useClassicalLibrary.ts`
```ts
export interface UseClassicalLibraryParams {
  tracks: readonly Track[];
  albums: AlbumGroup[];
  recentTrackKeys: readonly string[];
  cacheVersion: number;
  partitionConfig: ClassicalPartitionConfig;
}

export interface UseClassicalLibraryResult {
  standardTracks: Track[];
  standardAlbums: AlbumGroup[];
  classicalTracks: Track[];
  classicalIndex: ClassicalLibraryIndex;
  decisions: Map<string, PartitionDecision>;
  isHydrating: boolean;
  classicalTrackCount: number;
  standardTrackCount: number;
  refreshClassicalTags: (trackKeys?: readonly string[]) => void;
}

export function useClassicalLibrary(
  params: UseClassicalLibraryParams,
): UseClassicalLibraryResult;
```

### Nuevas Props Retrocompatibles en Componentes Existentes
- **`ui-src/src/components/SettingsModal.tsx`:**
  ```ts
  export type SettingsTab = 'interface' | 'opus' | 'tools' | 'shortcuts';
  // Props opcionales añadidas a SettingsModalProps:
  initialTab?: SettingsTab;
  classicalSummary?: { classicalCount: number; standardCount: number };
  ```
- **`ui-src/src/components/Sidebar.tsx`:**
  ```ts
  // Props opcionales añadidas a SidebarProps:
  libraryMode?: LibraryMode; // default 'standard'
  onLibraryModeChange?: (mode: LibraryMode) => void;
  classicalSection?: ClassicalSection; // default 'explore'
  onClassicalSectionChange?: (section: ClassicalSection) => void;
  classicalIndex?: ClassicalLibraryIndex;
  ```

### Nuevos Componentes Clásicos (`ui-src/src/components/classical/`)
- **`ClassicalSettingsSection.tsx`:**
  ```ts
  export interface ClassicalSummary {
    classicalCount: number;
    standardCount: number;
  }
  // Props: { summary?: ClassicalSummary; onToast?: (msg: string) => void }
  ```
- **`OpusStageShell.tsx`:**
  ```ts
  export interface OpusStageShellProps {
    classicalIndex: ClassicalLibraryIndex;
    activeSection: ClassicalSection;
    searchQuery: string;
    searchResult: ClassicalSearchResult | null;
    isHydrating: boolean;
    currentTrack: Track | null;
    isPlaying: boolean;
    cacheVersion: number;
    onOpenOpusSettings: () => void;
  }
  ```

### Tokens CSS del Modo Opus (`ui-src/src/styles/classical.css`, importado al final de `app.css`)
- **Fuentes offline (`ui-src/src/main.tsx`):** `@fontsource-variable/newsreader` y `@fontsource-variable/newsreader/wght-italic.css`.
- **`:root`:** `--font-serif: 'Newsreader Variable', 'Newsreader', Georgia, 'Times New Roman', serif;`
- **Encapsulado estrictamente en `.app-shell[data-library-mode='classical']`:**
  - `--text-primary: #eae5dc;`
  - `--text-secondary: rgba(234, 229, 220, 0.66);`
  - `--text-muted: rgba(234, 229, 220, 0.44);`
  - `--border-hairline: rgba(234, 229, 220, 0.1);`
  - `--border-strong: rgba(234, 229, 220, 0.18);`
- Incluye degradación explícita en `@media (prefers-reduced-motion: reduce)` y `@media (prefers-reduced-transparency: reduce)`, con cero `backdrop-filter` adicionales.

---

## 11. Reproducción Clásica en `PlayerBar` / `NowPlayingView` y Booklet PDF (`ola-5` + `ola-5b`)

### `ui-src/src/classical/playbackDisplay.ts`
```ts
export interface ClassicalPlaybackMeta {
  composerName: string;
  workTitle: string;
  movementTitle: string;
  movementPosition: number;
  movementTotal: number;
  movementProgressLabel: string; // título limpio del movimiento sin "Mov. X of/de Y", "(Arr. ...)" ni sufijos remaster/estudio; '' en piezas individuales sin movimiento real
  arrangementNote?: string; // nota extraída de arreglo/transcripción (p. ej. "Arr. Spindler for Violin & Orchestra")
  editorialNote?: string; // nota editorial de remasterización/estudio (p. ej. "2022 Remastered, Studio 1961") conservada únicamente para tooltips
  creditsList: string[]; // orden: soloists -> conductors -> ensembles (deduplicado, sin compositor)
  primaryCredits: string[]; // máximo 3 créditos principales
  overflowCreditsCount: number; // Math.max(0, creditsList.length - 3)
  creditsLine: string; // creditsList.join(' · ')
  albumDir: string;
}

export function resolveClassicalPlaybackMeta(
  track: Track | null,
  classicalIndex?: ClassicalLibraryIndex | null,
  decisions?: ReadonlyMap<string, PartitionDecision> | null,
): ClassicalPlaybackMeta | null;
```

### `ui-src/src/classical/useAlbumBooklets.ts`
```ts
export interface UseAlbumBookletsResult {
  booklets: string[];
  isLoading: boolean;
  openBooklet: (path: string) => Promise<boolean>;
}

export function clearAlbumBookletsCache(): void;
export function useAlbumBooklets(
  albumDir: string | null | undefined,
  cacheVersion?: number,
): UseAlbumBookletsResult;
```

### `ui-src/src/components/classical/BookletButton.tsx`
```ts
export type BookletButtonVariant = 'compact' | 'header';

export interface BookletButtonProps {
  albumDir: string | null | undefined;
  cacheVersion?: number;
  variant?: BookletButtonVariant;
  onToast?: (msg: string) => void;
}

export function extractBookletFilename(filePath: string): string;
export const BookletButton: React.NamedExoticComponent<BookletButtonProps>;
```

### Props Opcionales Retrocompatibles Añadidas en `ola-5`
- **`ui-src/src/components/PlayerBar.tsx` (`PlayerBarProps`):**
  ```ts
  classicalMeta?: ClassicalPlaybackMeta | null;
  ```
- **`ui-src/src/components/NowPlayingView.tsx` (`NowPlayingViewProps`):**
  ```ts
  classicalMeta?: ClassicalPlaybackMeta | null;
  ```
- **`ui-src/src/components/AlbumDetailPanel.tsx`:** Integra `<BookletButton variant="header" />` en `.album-hero-actions` sin cambios en `AlbumDetailPanelProps`.

---

## 12. Vistas Clásicas `Explore` y `Composers` + Retratos de Dominio Público (`ola-6`)

### `ui-src/src/classical/composerPortraits.ts`
Persistencia en memoria + `localStorage` (`'atelier.composerPortraits.v1'`, TTL 30 días, caché negativo en 404/sin miniatura). Regla legal estricta: solo solicita `https://en.wikipedia.org/api/rest_v1/page/summary/<encodeURIComponent(canonicalName)>` cuando `deathYear !== null && deathYear <= 1965`, extrayendo exclusivamente `thumbnail.source`.
```ts
export const COMPOSER_PORTRAIT_STORAGE_KEY = 'atelier.composerPortraits.v1';
export const MAX_PUBLIC_DOMAIN_DEATH_YEAR = 1965;
export const PORTRAIT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function isPortraitEligible(deathYear: number | null | undefined): boolean;
export function getComposerMonogram(name: string | null | undefined): string;
export function getCachedComposerPortrait(
  canonicalName: string | null | undefined,
  deathYear: number | null | undefined,
): { hit: boolean; url: string | null };
export function fetchComposerPortrait(
  canonicalName: string,
  deathYear: number | null | undefined,
  signal?: AbortSignal,
): Promise<string | null>;
export function clearComposerPortraitCache(): void;
export function __resetComposerPortraitCacheForTest(): void;
```

### `ui-src/src/classical/useComposerPortrait.ts`
```ts
export interface UseComposerPortraitResult {
  url: string | null;
  isLoading: boolean;
  monogram: string;
}

export function useComposerPortrait(
  canonicalName: string | null | undefined,
  deathYear: number | null | undefined,
): UseComposerPortraitResult;
```

### `ui-src/src/classical/labels.ts`
```ts
export const CLASSICAL_PERIOD_ORDER: readonly KnownClassicalPeriod[];
export const CLASSICAL_PERIOD_LABELS: Readonly<Record<ClassicalPeriod, string>>;
export const CLASSICAL_FORM_ORDER: readonly Exclude<ClassicalForm, 'other'>[];
export const CLASSICAL_FORM_LABELS: Readonly<Record<ClassicalForm, string>>;
export const CLASSICAL_PERFORMER_ROLE_LABELS: Readonly<Record<ClassicalPerformerRole, string>>;
export function formatPeriodLabel(period: ClassicalPeriod): string;
export function formatFormLabel(form: ClassicalForm): string;
export function pluralizeClassical(count: number, singular: string, plural: string): string;
export function formatRecordingCredits(rec: ClassicalRecordingEntry): string;
export function formatClassicalTechSpec(
  codecSummary: string,
  bitDepth: number | null,
  maxSampleRate: number,
): string;
export function formatClassicalResolution(bitDepth: number | null, maxSampleRate: number): string;
```

### Nuevos Componentes Clásicos y Router Actualizado (`ui-src/src/components/classical/`)
- **`ComposerPortrait.tsx`:**
  ```ts
  export type ComposerPortraitSize = 'sm' | 'md' | 'lg';
  export interface ComposerPortraitProps {
    name: string;
    deathYear: number | null;
    size?: ComposerPortraitSize;
    className?: string;
  }
  ```
- **`OpusExploreView.tsx`:**
  ```ts
  export interface OpusExploreViewProps {
    classicalIndex: ClassicalLibraryIndex;
    playingWorkKey: string | null;
    playingRecordingId: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onPlayRecording: (recording: ClassicalRecordingEntry) => void;
    onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
    onSelectComposer: (composerId: string) => void;
    onBrowsePeriod: (period: ClassicalPeriod) => void;
    onBrowseForm: (form: ClassicalForm) => void;
  }
  ```
- **`OpusComposersView.tsx`:**
  ```ts
  export type ComposerSortMode = 'last-name' | 'chronological' | 'most-works';
  export interface OpusComposersViewProps {
    classicalIndex: ClassicalLibraryIndex;
    onSelectComposer: (composerId: string) => void;
  }
  ```
- **`OpusComposerDetailView.tsx`:**
  ```ts
  export interface OpusComposerDetailViewProps {
    composer: ClassicalComposerEntry;
    works: readonly ClassicalWorkEntry[];
    playingWorkKey: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onBack: () => void;
    onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
    onPlayRecording: (recording: ClassicalRecordingEntry) => void;
  }
  ```
- **`OpusStageShell.tsx` (props opcionales añadidas en `ola-6` y `ola-7`):**
  ```ts
  export interface OpusWorkFilter {
    period?: ClassicalPeriod;
    form?: ClassicalForm;
  }
  // Props opcionales en OpusStageShellProps:
  onNavigateSection?: (section: ClassicalSection) => void;
  onClearSearch?: () => void;
  onToast?: (msg: string) => void;
  navigationResetKey?: number;
  ```

---

## 13. Vista `Works`, Comparador `OpusWorkDetailView` y Acción Gapless `Play Work` (`ola-7`)

### Wrappers de Orden en `ui-src/src/services/fbActions.ts`
```ts
export function getPlaybackOrder(): Promise<PlaybackOrder | null>;
export function setPlaybackOrder(order: PlaybackOrder): Promise<boolean>;
```

### `ui-src/src/classical/playbackActions.ts`
```ts
export const SHUFFLE_PAUSED_TOAST = 'Shuffle paused for work playback';

export interface PlayClassicalWorkResult {
  ok: boolean;
  shuffleDisabled: boolean;
}

export function isShuffleOrder(order: PlaybackOrder): boolean;
export function playClassicalWork(
  recording: ClassicalRecordingEntry,
  startMovementIndex?: number,
): Promise<PlayClassicalWorkResult>;
export function queueClassicalWork(recording: ClassicalRecordingEntry): Promise<boolean>;
export function playClassicalWorkNext(recording: ClassicalRecordingEntry): Promise<boolean>;
```

### Nuevos Componentes Clásicos (`ui-src/src/components/classical/`)
- **`OpusWorksView.tsx`:**
  ```ts
  export type WorksSortMode = 'composer' | 'title' | 'recordings' | 'duration';
  export type WorksViewMode = 'gallery' | 'index';

  export interface OpusWorkFilter {
    period?: ClassicalPeriod;
    form?: ClassicalForm;
  }

  export interface OpusWorksViewProps {
    classicalIndex: ClassicalLibraryIndex;
    filter: OpusWorkFilter | null;
    onFilterChange: (next: OpusWorkFilter | null) => void;
    playingWorkKey: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onSelectWork: (workKey: string, opts?: { compare?: boolean }) => void;
    onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
  }
  ```
- **`OpusWorkDetailView.tsx`:**
  ```ts
  export type RecordingSortMode = 'quality' | 'year-desc' | 'year-asc';

  export interface OpusWorkDetailViewProps {
    work: ClassicalWorkEntry;
    compareMode?: boolean;
    backLabel?: string;
    currentTrackKey: string | null;
    playingRecordingId: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onBack: () => void;
    onSelectComposer: (composerId: string) => void;
    onPlayRecording: (recording: ClassicalRecordingEntry, startMovementIndex?: number) => void;
    onPlayNext: (recording: ClassicalRecordingEntry) => void;
    onQueueRecording: (recording: ClassicalRecordingEntry) => void;
    onToast?: (msg: string) => void;
  }
  ```

---

## 14. Vista `Albums & Box Sets` y Enrutado Completo de Opus (`ola-8`, refinado en `ola-8d`)

### Componentes Clásicos (`ui-src/src/components/classical/`)
- **`OpusAlbumsView.tsx`:**
  Persiste ordenamiento (`'atelier.opusAlbumSortMode'`) y tamaño de portada (`'atelier.opusCoverSize'`, rango `[156, 284]`).
  ```ts
  export type OpusAlbumSortMode = 'title-asc' | 'artist-asc' | 'year-desc' | 'year-asc';
  export type OpusAlbumFilterMode = 'all' | 'box-sets';

  export interface OpusAlbumsViewProps {
    classicalIndex: ClassicalLibraryIndex;
    playingAlbumId: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onSelectAlbum: (albumId: string) => void;
    onPlayAlbum: (album: ClassicalAlbumEntry, startIndex?: number) => void;
  }
  ```
- **`OpusAlbumDetailView.tsx`:**
  ```ts
  export interface OpusAlbumDetailViewProps {
    album: ClassicalAlbumEntry;
    currentTrackKey: string | null;
    isPlaying: boolean;
    cacheVersion: number;
    onBack: () => void;
    onPlayAlbum: (album: ClassicalAlbumEntry, startIndex?: number) => void;
    onPlayDisc: (disc: ClassicalAlbumDisc) => void;
    onQueueAlbum: (album: ClassicalAlbumEntry) => void;
    onSelectComposer?: (composerId: string) => void;
    onSelectWork?: (workKey: string) => void;
    onTagsUpdated?: (trackKeys?: readonly string[]) => void;
    onToast?: (msg: string) => void;
    onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
  }
  ```

### Actualizaciones de Navegación Cruzada (`ola-8` / `ola-8d`)
- **`OpusWorksView.tsx` (`OpusWorksViewProps`):** incluye prop opcional `onSelectComposer?: (composerId: string) => void` para abrir `OpusComposerDetailView` al pulsar el compositor desde `Works` (`Catalog` y `Gallery`).
- **`OpusStageShell.tsx`:** enruta las 4 secciones reales y sus vistas de detalle (`Explore`, `Composers`/`Detail`, `Works`/`Detail`, `Albums & Box Sets`/`Detail`) más búsqueda facetada interactiva y estado vacío tipográfico, con retorno contextual a compositor o álbum de origen desde `OpusWorkDetailView`. Las vistas `OpusPerformersView`, `OpusPerformerDetailView` y `PerformerPortrait` fueron eliminadas en `ola-8d`.

---

## 15. Saneamiento de Datos, Instrumentos Reales, `GroupAsWorkModal` y Tipografía (`ola-8b`)

### `ui-src/src/components/classical/GroupAsWorkModal.tsx`
```ts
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

export const GroupAsWorkModal: React.NamedExoticComponent<GroupAsWorkModalProps>;
```

### Props Opcionales Retrocompatibles Añadidas en `ola-8b`
- **`OpusAlbumDetailView.tsx` (`OpusAlbumDetailViewProps`):** `onTagsUpdated?: (trackKeys?: readonly string[]) => void` (integra acción `Group as Work` que abre `GroupAsWorkModal` con `tracks` memoizados y callbacks estabilizados).
- **`OpusStageShell.tsx` (`OpusStageShellProps`):** `onTagsUpdated?: (trackKeys?: readonly string[]) => void` (conectada en `App.tsx` a `classicalLibrary.refreshClassicalTags` para re-hidratar tags clásicos de forma dirigida sin borrar cachés de portada/waveform ni sobrescribir el toast de confirmación).

---

## 16. Arte Libre Verificado Wikimedia y Rediseño Editorial de Opus (`ola-8c` + `ola-8d`)

### `ui-src/src/classical/wikimediaMedia.ts`
Persistencia en memoria + `localStorage` (`'atelier.wikimediaMedia.v1'`, TTL 30 días, caché positivo y negativo). Consulta `https://en.wikipedia.org/w/api.php` (`action=query&prop=pageimages|imageinfo&iiprop=extmetadata|url&piprop=thumbnail|name`) y exige verificación estricta en `extmetadata.LicenseShortName` (`Public domain`, `PD`, `CC0`, `CC BY`, `CC BY-SA`, `CC-BY`).
```ts
export const WIKIMEDIA_MEDIA_STORAGE_KEY = 'atelier.wikimediaMedia.v1';
export const WIKIMEDIA_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const PERIOD_ART_PAGES: Readonly<Partial<Record<KnownClassicalPeriod, string>>>;

export interface FetchVerifiedWikimediaOptions {
  allowLiveFallbackForPublicDomain?: boolean;
  signal?: AbortSignal;
  thumbWidth?: number;
}

export function isVerifiedFreeLicense(licenseShortName: unknown): boolean;
export function getPeriodArtPage(period: string | null | undefined): string | null;
export function getCachedWikimediaThumbnail(
  pageTitle: string | null | undefined,
): { hit: boolean; url: string | null };
export function fetchVerifiedWikimediaThumbnail(
  pageTitle: string,
  opts?: FetchVerifiedWikimediaOptions,
): Promise<string | null>;
export function clearWikimediaMediaCache(): void;
export function __resetWikimediaMediaCacheForTest(): void;
```

### `ui-src/src/classical/useWikimediaThumbnail.ts`
```ts
export interface UseWikimediaThumbnailOptions {
  allowLiveFallbackForPublicDomain?: boolean;
  thumbWidth?: number;
}

export interface UseWikimediaThumbnailResult {
  url: string | null;
  isLoading: boolean;
}

export function useWikimediaThumbnail(
  pageTitle: string | null | undefined,
  opts?: UseWikimediaThumbnailOptions,
): UseWikimediaThumbnailResult;
```

### Actualización de `ui-src/src/classical/composerPortraits.ts`
```ts
export function isHistoricalPublicDomainComposer(deathYear: number | null | undefined): boolean;
export function isPortraitEligible(deathYear: number | null | undefined): boolean; // true para cualquier compositor fallecido; false para compositores vivos (null/undefined)
```
- Históricos (`deathYear <= 1965`): Wikipedia REST Summary `thumbnail.source`.
- Fallecidos post-1965 (`deathYear > 1965`): delega a `fetchVerifiedWikimediaThumbnail` con verificación estricta de licencia libre.

---

## 17. Refinamiento Final de Opus: Tipografía 3 Familias, Album Hero, Transparencia Global y Sidebar Vivo (`ola-8d`)

### Tipografía Offline de 3 Familias (`ui-src/src/main.tsx` + `ui-src/src/styles/classical.css`)
- **Imports offline (Vite):** `@fontsource/plus-jakarta-sans/400.css`, `@fontsource/plus-jakarta-sans/500.css`, `@fontsource/source-sans-3/300.css`, `@fontsource/source-sans-3/400.css` (adicionales a `@fontsource-variable/newsreader`).
- **Tokens `:root` en `classical.css`:**
  - `--font-sans: 'Segoe UI Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;`
  - `--font-serif: 'Newsreader Variable', 'Newsreader', Georgia, 'Times New Roman', serif;`
  - `--font-opus-composer: 'Plus Jakarta Sans', var(--font-sans);`
  - `--font-opus-performers: 'Source Sans 3', var(--font-sans);`
- **Aplicación:** `NowPlayingView` (`.np-classical-composer` `15px` w500; obra/movimiento `Newsreader` + `Italic`; `.np-classical-credits` `14.5px` / `15.5px` en `.is-single-movement`), `PlayerBar` clásico (`.pb-classical-composer`, `.pb-classical-sub`) y cabeceras Hero.

### Album Hero, Propagación Ambiental Global y Postales sin Borde
- **`OpusExploreView.tsx` (`OpusExploreViewProps`):** Hero basado en `ClassicalAlbumEntry` (prioriza álbum en reproducción o rota `classicalIndex.albums` con botón de dados sin texto `aria-label="Another album"`, `Play Album`, `View Album`), postales de `Periods`/`Forms` ampliadas (`min-height: 118px`, `border: none; outline: none;`), y callback `onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void`.
- **`OpusStageShell.tsx` (`OpusStageShellProps`):**
  ```ts
  export type OpusSidebarNavTarget =
    | { kind: 'composer'; composerId: string; nonce: number }
    | { kind: 'album'; albumId: string; nonce: number }
    | { kind: 'period'; period: ClassicalPeriod; nonce: number }
    | { kind: 'form'; form: ClassicalForm; nonce: number };

  export interface OpusActiveSelection {
    composerId: string | null;
    albumId: string | null;
    period: ClassicalPeriod | null;
    form: ClassicalForm | null;
  }
  // Nuevas props opcionales en OpusStageShellProps:
  externalNavTarget?: OpusSidebarNavTarget | null;
  onActiveSelectionChange?: (selection: OpusActiveSelection) => void;
  heroAmbientStageRef?: React.RefObject<HTMLDivElement | null>;
  isHeroAmbientMounted?: boolean;
  onHeroAmbientChange?: (ambient: HeroAmbientSnapshot | null) => void;
  ```
- **`App.tsx` + `classical.css`:** `opusHeroAmbient` alimenta el mismo `.lib-hero-ambient` de 3 columnas en `.workspace-body` detrás de `Sidebar` y `AudioConsole` (con `.app-shell.has-hero-ambient .opus-hero-backdrop { opacity: 0; }` y sincronización GPU en scroll).
- **`OpusComposerDetailView.tsx` / `OpusWorkDetailView.tsx` / `OpusAlbumDetailView.tsx`:** propagan `onHeroAmbientChange` al contenedor raíz; `OpusWorkDetailView` muestra el elenco como texto de crédito limpio sin enlaces a vistas eliminadas.

### Sidebar Izquierdo Vivo en Modo Opus (`ui-src/src/components/Sidebar.tsx`)
- **4 secciones fijas:** `Explore`, `Composers`, `Works`, `Albums & Box Sets` (sin `Performers`; valores legacy `'performers'` en `classicalPrefs.ts` migran silenciosamente a `'explore'`).
- **Índice vivo navegable debajo del divisor fino:** mini-selector abierto sin cajitas ni píldoras (`Composers` | `Albums` | `Periods`) + lista scrolleable con nuevas props opcionales en `SidebarProps`:
  ```ts
  playingClassicalComposerId?: string | null;
  playingClassicalAlbumId?: string | null;
  activeClassicalComposerId?: string | null;
  activeClassicalAlbumId?: string | null;
  activeClassicalPeriod?: ClassicalPeriod | null;
  activeClassicalForm?: ClassicalForm | null;
  onSelectClassicalComposer?: (composerId: string) => void;
  onSelectClassicalAlbum?: (albumId: string) => void;
  onBrowseClassicalPeriod?: (period: ClassicalPeriod) => void;
  onBrowseClassicalForm?: (form: ClassicalForm) => void;
  ```

---

## 18. Pulido Final de Navegación Editorial y Tipografía Unificada (`ola-8e`)

### Tipografía Unificada (`Newsreader` + `Source Sans 3`) y Retiro de `Plus Jakarta Sans`
- **`ui-src/src/main.tsx`:** Retirados `@fontsource/plus-jakarta-sans/400.css` y `@fontsource/plus-jakarta-sans/500.css`; se mantienen únicamente `@fontsource-variable/newsreader`, `@fontsource-variable/newsreader/wght-italic.css`, `@fontsource/source-sans-3/300.css` y `@fontsource/source-sans-3/400.css`.
- **`ui-src/src/styles/classical.css`:**
  - `--font-opus-composer: var(--font-serif);` (cero referencias a `'Plus Jakarta Sans'`).
  - `NowPlayingView` (`.np-classical-composer`): `font-family: var(--font-serif); font-weight: 300; font-size: 16px; letter-spacing: 0.01em; color: rgba(234, 229, 220, 0.72);`.
  - Unificación de jerarquía de tarjetas en todas las estanterías de `OpusExploreView.tsx` y `OpusWorksView.tsx` (`Gallery`): `.opus-work-card-title` (`Newsreader`, `#EAE5DC`) → `.opus-work-card-composer` (`Newsreader Italic`) → `.opus-work-card-sub` (`Source Sans 3`, `tabular-nums`).

### Wordmark Editorial Dual `ModeSwitcher` (`ui-src/src/components/ModeSwitcher.tsx`)
Control tipográfico sin caja ni fondo de píldora ubicado en la barra superior izquierda y oculto en `NowPlayingView`:
```ts
export interface ModeSwitcherProps {
  mode: LibraryMode;
  onChange: (mode: LibraryMode) => void;
  className?: string;
}

export const ModeSwitcher: React.NamedExoticComponent<ModeSwitcherProps>;
```
- `role="group" aria-label="Library mode"`, botones `Atelier` (`var(--font-sans)`) y `Opus` (`Newsreader Italic`) con `aria-pressed`, separador `/` con `aria-hidden="true"`, indicador inferior deslizante de `1.5px` y `data-no-drag="true"` / `-webkit-app-region: no-drag`.

### Barra Superior Editorial Transparente `OpusTopBar` (`ui-src/src/components/classical/OpusTopBar.tsx`)
Reemplaza el sidebar izquierdo cuando `libraryMode === 'classical'`, integrada dentro de `Titlebar.tsx` con la misma altura (`--titlebar-h`) y controles de ventana (`- □ ×`):
```ts
export interface OpusTopBarProps {
  libraryMode: LibraryMode;
  onLibraryModeChange: (mode: LibraryMode) => void;
  activeSection: ClassicalSection;
  onSectionChange: (section: ClassicalSection) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  searchOpenRequest?: boolean;
  onConsumeSearchOpenRequest?: () => void;
  matchBadge?: string;
  onLayoutChange?: () => void;
  windowControls?: React.ReactNode;
}

export const OpusTopBar: React.NamedExoticComponent<OpusTopBarProps>;
```
- **Izquierda:** `<ModeSwitcher />`.
- **Centro:** `<nav aria-label="Opus sections">` con 4 secciones abiertas (`Explore`, `Composers`, `Works`, `Albums`); re-clicar la sección activa dispara `onSectionChange` e incrementa `navigationResetKey` para regresar a la raíz de esa sección.
- **Derecha (antes de `.window-controls`):** botón discreto de lupa que despliega un input limpio sin caja pesada (`Search Opus…`, limpieza con `X`, `Escape` limpia texto o cierra si está vacío, permanece abierto mientras `searchQuery` tenga texto). Todo control interactivo lleva `data-no-drag="true"` y `-webkit-app-region: no-drag`.

### Actualización de `Titlebar.tsx`, Limpieza de `Sidebar.tsx` y `OpusStageShell.tsx`
- **`ui-src/src/components/Titlebar.tsx` (`TitlebarProps`):** añade props opcionales retrocompatibles `libraryMode`, `onLibraryModeChange`, `classicalSection`, `onClassicalSectionChange`, `opusSearchQuery`, `onOpusSearchChange`, `opusSearchInputRef`, `opusSearchOpenRequest`, `onConsumeOpusSearchOpenRequest`, `opusMatchBadge`, re-sincronizando `syncNativeTitlebarRegions` ante cambios de modo o expansión de búsqueda.
- **`ui-src/src/components/Sidebar.tsx`:** retirados la cápsula `SegmentedControl`, la navegación Opus y el índice vivo Opus (incluidas sus props y estilos `.sidebar-mode-wrap` / `.opus-sidebar-*`); `App.tsx` no monta `<Sidebar/>` en `libraryMode === 'classical'` y preserva `sidebarOpen` intacto al regresar a `Atelier`.
- **`ui-src/src/components/classical/OpusStageShell.tsx`:** retirados los contratos obsoletos del sidebar vivo (`OpusSidebarNavTarget`, `OpusActiveSelection`, `externalNavTarget`, `onActiveSelectionChange`).

### Escala Adaptativa en `OpusAlbumDetailView.tsx`
- Calcula `const isCompactBoxSet = album.discCount >= 4 || album.trackCount >= 28;` y aplica `.is-compact-boxset` únicamente a box sets grandes.
- Álbumes estándar (`!isCompactBoxSet`): encabezados de obra en `Newsreader` (`21px`, `margin-top: 38px` + divisor superior sutil en obras consecutivas `.has-prev-work`, `margin-bottom: 12px`) y filas de pista en `Source Sans 3` (`15.5px`, `min-height: 46px`, `padding: 12px 10px`, `tabular-nums`).

---

## 19. Verificación y Actualización de Versiones (`ola-8f`)

### `ui-src/src/services/updateChecker.ts`
Persistencia local en `localStorage` (`'atelier.updateCheck.v1'` con TTL de 6 horas, `'atelier.autoCheckUpdates.v1'` por defecto `true`, `'atelier.dismissedUpdateTag.v1'`). Versión instalada leída dinámicamente desde `ui-src/package.json`.
```ts
export const UPDATE_REPO = 'j0semvarela/atelier-fb2k';
export const GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/j0semvarela/atelier-fb2k/releases/latest';
export const GITHUB_RELEASES_PAGE_URL =
  'https://github.com/j0semvarela/atelier-fb2k/releases/latest';
export const UPDATE_CACHE_KEY = 'atelier.updateCheck.v1';
export const AUTO_CHECK_UPDATES_KEY = 'atelier.autoCheckUpdates.v1';
export const DISMISSED_UPDATE_TAG_KEY = 'atelier.dismissedUpdateTag.v1';
export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const UPDATE_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_RELEASE_HIGHLIGHTS = 8;
export const APP_VERSION: string;

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  size: number;
  contentType?: string;
  digest?: string;
}

export interface AppReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  htmlUrl: string;
  publishedAt: string;
  prerelease: boolean;
  highlights: string[];
  themeZip: ReleaseAssetInfo | null;
  installerZip: ReleaseAssetInfo | null;
  checksumsFile: ReleaseAssetInfo | null;
  expectedSha256?: string | null;
}

export interface UpdateCheckResult {
  status: 'up-to-date' | 'available' | 'error';
  currentVersion: string;
  release: AppReleaseInfo | null;
  expectedSha256: string | null;
  checkedAt: number;
  fromCache: boolean;
  errorMessage?: string;
}

export interface CheckForUpdatesOptions {
  force?: boolean;
  signal?: AbortSignal;
  currentVersion?: string;
  now?: number;
}

export function getCurrentAppVersion(): string;
export function compareSemver(a: string, b: string): -1 | 0 | 1;
export function isTrustedReleaseUrl(url: string): boolean;
export function parseSha256ForAsset(content: string, filename: string): string | null;
export function extractDigestSha256(digest: string | null | undefined): string | null;
export function parseReleaseHighlights(body: string): string[];
export function resolveReleaseAssets(assets: readonly ReleaseAssetInfo[]): {
  themeZip: ReleaseAssetInfo | null;
  installerZip: ReleaseAssetInfo | null;
  checksumsFile: ReleaseAssetInfo | null;
};
export function readCachedUpdateCheck(
  currentVersion?: string,
  now?: number,
): UpdateCheckResult | null;
export function clearUpdateCheckCache(): void;
export function getAutoCheckUpdates(): boolean;
export function setAutoCheckUpdates(enabled: boolean): void;
export function getDismissedUpdateTag(): string | null;
export function setDismissedUpdateTag(tag: string | null): void;
export function checkForUpdates(options?: CheckForUpdatesOptions): Promise<UpdateCheckResult>;
```

### `ui-src/src/services/updateInstaller.ts`
Soporta detección honesta de capacidades sobre `foo-webview-sdk@2.2.0` (`fb.webview.getSource`, `fb.misc.getProfilePath`, `fb.http.download`, `fb.shell.spawn`, `fb.shell.openExternal`, `fb.shell.showInExplorer`).
```ts
export type UpdateInstallMode = 'native' | 'assisted';
export type NativeInstallStage = 'downloading' | 'verifying' | 'installing';

export interface UpdateCapabilities {
  mode: UpdateInstallMode;
  canInstallNatively: boolean;
  canOpenThemeFolder: boolean;
  themeDirectory: string | null;
  themeSlot: string;
  source: string;
}

export interface BuildPowerShellCommandOptions {
  themeSlot?: string;
  expectedSha256?: string | null;
  targetDirectory?: string | null;
}

export interface NativeInstallOptions {
  themeDirectory?: string;
  reload?: () => void;
  onProgress?: (stage: NativeInstallStage) => void;
}

export interface NativeInstallResult {
  ok: boolean;
  reloaded: boolean;
  backupDirectory?: string;
  error?: string;
}

export function isValidSha256(hash: string | null | undefined): hash is string;
export function isValidThemeSlot(slot: string): boolean;
export function sanitizeThemeSlot(slot: string | null | undefined): string;
export function isSafeThemeDirectory(
  dir: string | null | undefined,
  templatesDir?: string | null,
): dir is string;
export function detectUpdateCapabilities(): Promise<UpdateCapabilities>;
export function openTrustedUrl(url: string): Promise<boolean>;
export function openThemeFolder(themeDirectory?: string | null): Promise<boolean>;
export function buildPowerShellUpdateCommand(
  release: AppReleaseInfo,
  themeSlotOrOptions?: string | BuildPowerShellCommandOptions,
): string;
export function installReleaseUpdate(
  release: AppReleaseInfo,
  expectedSha256: string | null,
  opts?: NativeInstallOptions,
): Promise<NativeInstallResult>;
```

### `ui-src/src/hooks/useAppUpdates.ts`
```ts
export type AppUpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';

export interface AppUpdatesState {
  currentVersion: string;
  status: AppUpdateStatus;
  release: AppReleaseInfo | null;
  expectedSha256: string | null;
  errorMessage: string | null;
  lastCheckedAt: number | null;
  autoCheckEnabled: boolean;
  setAutoCheckEnabled: (enabled: boolean) => void;
  hasUnseenUpdate: boolean;
  checkForUpdates: (force?: boolean) => Promise<void>;
  markUpdateSeen: () => void;
}

export const STARTUP_UPDATE_CHECK_DELAY_MS = 3_000;
export function useAppUpdates(): AppUpdatesState;
```

### Nuevas Props Retrocompatibles Añadidas en `ola-8f`
- **`ui-src/src/components/SettingsModal.tsx` (`SettingsModalProps`):**
  ```ts
  updates?: AppUpdatesState;
  ```
- **`ui-src/src/components/PlayerBar.tsx` (`PlayerBarProps`):**
  ```ts
  hasUnseenUpdate?: boolean;
  availableUpdateVersion?: string | null;
  ```








