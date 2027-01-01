# Changelog

All notable changes to **Atelier for foobar2000** are documented in this file.

---

## [Unreleased]

---

## [1.9.0] - 2026-12-31

### Added
- **Opus Classical Mode — Dual-Mode Library Switcher, Hybrid Partition Engine & Top-Bar Navigation (`ModeSwitcher.tsx`, `OpusTopBar.tsx`, `OpusStageShell.tsx`, `ClassicalSettingsSection.tsx`, `partition.ts`, `bridge.ts`, `classicalPrefs.ts`, `useClassicalLibrary.ts`, `classical.css`):**
  - Added a borderless dual editorial wordmark switcher (`Atelier / Opus`) in the titlebar allowing instant switching between Standard (`Atelier`) and Classical (`Opus`) modes without stopping playback, clearing the queue, or duplicating your foobar2000 library.
  - Added a zero-duplication hybrid partition engine with configurable classical folder roots, genre allowlists/exclusions, priority modes (`Folders first` / `Metadata first`), and `%ATELIER_MODE%` tag overrides managed in `Settings → Opus`, backed by non-blocking chunked tag hydration (`bridge.ts`).
  - Replaced the left sidebar in Opus mode with a transparent full-width `OpusTopBar` (`Explore · Composers · Works · Albums`), active-section root reset, and expandable `Ctrl+F` search while preserving Standard mode's `sidebarOpen` state.
- **Musicological Normalizer, 253-Composer Dictionary, Performer Roles, In-Memory Index & Faceted Search (`composersData.ts`, `composerDictionary.ts`, `performerRoles.ts`, `normalizer.ts`, `classicalIndex.ts`, `search.ts`, `labels.ts`):**
  - Added a local factual dictionary of 253 classical composers (canonical names, multilingual aliases, lifespans, nationalities, and historical periods) plus curated conductor and soloist/instrument role resolvers.
  - Added a musicological normalizer parsing catalog numbers (`BWV`, `K.`, `Op.`, `Hob.`, `D.`, `RV`, `S.`, `WoO`, `TWV`, `Sz.`, `L.`, `Wq.`), multi-movement hierarchies, structural division suffixes, arrangement/editorial notes, and canonical work keys.
  - Added a high-performance in-memory classical index and diacritic-insensitive faceted search engine with multilingual classical form synonyms across composers, works, recordings, performers, and albums.
- **Opus Editorial Views — Explore, Composers, Works & Albums / Box Sets (`OpusExploreView.tsx`, `OpusComposersView.tsx`, `OpusComposerDetailView.tsx`, `OpusWorksView.tsx`, `OpusWorkDetailView.tsx`, `OpusAlbumsView.tsx`, `OpusAlbumDetailView.tsx`, `ComposerPortrait.tsx`, `composerPortraits.ts`, `wikimediaMedia.ts`):**
  - **Explore:** Album-based adaptive Hero (with icon-only dice rotation and global workspace ambient wash), populated *Periods & Forms* borderless postcards with verified CC/public-domain Wikimedia art, *Recently Added Albums*, *Composer in Focus*, *Hi-Res Masterworks*, *By Scale*, *By Listening Time* (`Under 20 min`, `20–45 min`, `45+ min`), and *Compare Interpretations* (rendered when a work has 2+ recordings).
  - **Composers:** Grid with cached historical B&W portraits (strictly public-domain / pre-1955; local typographic monograms for living composers), chronological/name sorting, period filtering, and enriched Composer Detail with *Play All*, List/Grid toggle, and Related Albums.
  - **Works & Unified Work Detail:** Catalog (grouped by composer) and Gallery views with period/form filter sync, unified single-recording vs. horizontal multi-recording interpretation selector, and gapless *Play Work* (`playbackActions.ts`) that automatically pauses active shuffle/random playback order.
  - **Albums & Box Sets:** Cover grid with persisted cover-size slider, *Box Sets* quick filter, disc badges, airy editorial detail view with single-line track rows, and collapsible multi-disc Box Set sections (auto-expanding the disc containing the active track, with *Expand all*, *Collapse all*, and *Play Disc*).
- **Classical Now Playing & PlayerBar Hierarchy, `Group as Work` Tagger, PDF Booklets & Offline Typography (`playbackDisplay.ts`, `NowPlayingView.tsx`, `PlayerBar.tsx`, `GroupAsWorkModal.tsx`, `BookletButton.tsx`, `useAlbumBooklets.ts`, `main.tsx`):**
  - Bundled `@fontsource-variable/newsreader` and `@fontsource/source-sans-3` offline (`OFL-1.1`) for classical editorial typography (composer in `Newsreader`, work title, movement progress, and performer credits in `Source Sans 3`) across `Opus`, `Now Playing`, and `PlayerBar` whenever a classical track is active.
  - Added `GroupAsWorkModal` in Album Detail to batch-write canonical `WORK` and `COMPOSER` tags to selected tracks via `writeWorkTagBatch`, and added `BookletButton` to detect and launch sidecar `.pdf` booklets in album folders across `OpusAlbumDetailView`, `OpusWorkDetailView`, `AlbumDetailPanel`, and `NowPlayingView`.
- **In-App GitHub Releases Update Checker & Verified SHA-256 Updater (`updateChecker.ts`, `updateInstaller.ts`, `useAppUpdates.ts`, `SettingsModal.tsx`, `PlayerBar.tsx`, `modals.css`, `playerbar.css`):**
  - Added an in-app update checker under `Settings → Tools & System → Updates` querying official `j0semvarela/atelier-fb2k` GitHub Releases with 6-hour caching, deferred 3-second startup check (toggleable), subtle `PlayerBar` indicator dot, plain-text release highlights (no raw HTML), strict HTTPS host allowlist, and mandatory `SHA-256` verification from `SHA256SUMS.txt`.
  - Added dual honest update execution: native verified atomic theme installation with `.bak` rollback when running from a local WebView2 theme folder, and assisted direct `.zip` download + verified 1-line PowerShell updater command + *Open Theme Folder* action otherwise.

### Changed
- **Code-Splitting of Opus Views & Classical Data (`App.tsx`, `Titlebar.tsx`, `SettingsModal.tsx`, `OpusStageShell.tsx`, `OpusAlbumDetailView.tsx`, `GroupAsWorkModal.tsx`, `vite.config.ts`):**
  - Lazy-loaded `OpusStageShell`, `OpusTopBar`, `ClassicalSettingsSection`, `GroupAsWorkModal`, and all 7 Opus subviews (`OpusExploreView`, `OpusComposersView`, `OpusComposerDetailView`, `OpusWorksView`, `OpusWorkDetailView`, `OpusAlbumsView`, `OpusAlbumDetailView`) behind silent `React.lazy` + `Suspense` boundaries, dynamically imported cache-clearing helpers, and split pure classical musicological dictionaries (`composersData`, `composerDictionary`, `performerRoles`) into a dedicated `classical-data` chunk.
  - Reduced the main entry chunk `dist/assets/index-*.js` from `569.31 kB` down to `377.10 kB` (`114.23 kB` gzip) with zero Vite chunk size warnings, keeping Opus UI completely unloaded during Standard (`Atelier`) startup.
- **Expanded Automated Test Coverage (`ui-src/src/__tests__/classical/`, `updateChecker.test.ts`, `updateInstaller.test.ts`, `appUpdatesUi.test.tsx`):**
  - Expanded the Vitest + React Testing Library suite from `44` files / `662` tests to `70` test files / `842` tests passing under strict ESLint (`--max-warnings 0`), TypeScript, Prettier, and per-file V8 coverage thresholds.

### Fixed
- **Opus State Retention & Typography Consistency (`GroupAsWorkModal.tsx`, `OpusAlbumDetailView.tsx`, `OpusStageShell.tsx`, `normalizer.ts`):**
  - Initialized `GroupAsWorkModal` selection synchronously on lazy open to eliminate a 1-frame `0 selected` flash and preserved in-progress modal edits across active playback ticks.
  - Unified UI copy to 100% English across Opus and Updates, prevented composer subtitle duplication on multi-composer recital tracklists, and isolated Opus parchment neutral CSS tokens strictly under `.app-shell[data-library-mode='classical']`.

---

## [1.8.0] - 2026-12-26

### Added
- **Unified Transport Icons & Tactile Spring Choreography (`PlaybackIcons.tsx`, `TransportControls.tsx`, `VolumeControls.tsx`, `NowPlayingView.tsx`, `OutputDevicePopover.tsx`, `base.css`):**
  - Added `PlaybackIcons.tsx` to unify playback and volume iconography across all views, replacing the play-button spin animation with GPU-safe tactile spring micro-animations.
- **Split Independent Seekbar Style Settings (`scrubberPrefs.ts`, `SettingsModal.tsx`, `PlaybackScrubber.tsx`):**
  - Split seekbar style preferences into independent **Player Bar Seekbar** (`minimal` hairline default) and **Now Playing Seekbar** (`waveform` 600-pt RMS default) settings in `SettingsModal`.
- **Inline Expandable Volume Tray & Anchored Player Bar Popovers (`PlayerBar.tsx`, `VolumeControls.tsx`, `playerbar.css`):**
  - Redesigned `PlayerBar` volume as an inline click-to-expand slider tray (`VolumeInlineTray`) with mute toggle and `0.00 dB` Bit-Perfect unity pill, and anchored the *Up Next* and *Audio Output* popovers directly above `PlayerBar`.
- **Mini-Player Controls & Expanded Test Coverage (`MiniPlayerView.tsx`, `miniPlayerLayout.ts`, `mini-player.css`, `miniPlayer.test.tsx`):**
  - Added compact-mode mute toggle and audio quality readout, a resting text visibility toggle in square (*Album Jewel*) mode, and a dedicated `miniPlayer.test.tsx` suite (`44` test files / `662` tests passing under V8 thresholds).

### Changed
- **Single Monochrome Dark Theme & Smoked-Glass Material System (`uiPrefs.ts`, `SettingsModal.tsx`, `ModalShell.tsx`, `MetadataModal.tsx`, `LibrarySubbar.tsx`, `base.css`, `modals.css`, `playerbar.css`, `library.css`, `sidebar.css`, `album.css`, `now-playing.css`):**
  - Consolidated Atelier into a single monochrome dark theme (`liquid-dark`), removing legacy surface theme variants (`OLED` / `Mica`) and resetting any prior Mica host backdrop on startup.
  - Unified `SettingsModal` and `MetadataModal` (Tag Editor) with the editorial system, streamlined the Settings header (removing the duplicate top divider), and applied calibrated smoked-glass (`backdrop-filter`) surfaces with WCAG AA contrast across `PlayerBar` (non-nested layer with crisp top rim), floating popovers, Sidebar/Library dropdowns, `AlbumDetailPanel` sticky header, and modals.
- **Monochrome DAC Schematic Signal Path, 8-Second Dynamics & Audio Output Switcher (`SignalPathTab.tsx`, `SignalOutputMeter.tsx`, `OutputDevicePopover.tsx`, `signal-path.css`, `playerbar.css`, `now-playing.css`):**
  - Redesigned `Signal Path` as a monochrome hi-fi DAC schematic with a horizontal bus, 2×2 Swiss grid matrix, unified Output row, expanded DAC hero display, and a symmetrical 8-second dynamic range meter aligned with Spectrum.
  - Redesigned `OutputDevicePopover` with a monochrome editorial layout, compact header, mode switcher, and proportional windowed scaling in `Now Playing`.
- **Transparent Sidebar, Extended Ambient Hero, PlayerBar & Mini-Player Typography (`Sidebar.tsx`, `LibraryHeroStage.tsx`, `PlayerBar.tsx`, `MiniPlayerView.tsx`, `SyncedLyricsPanel.tsx`, `sidebar.css`, `library.css`, `playerbar.css`, `mini-player.css`, `desktop-extensions.css`):**
  - Made the left `Sidebar` transparent, moved search to the top, merged *Playlists* into the view dropdown (placed second), extended the Hero ambient tint behind both side panels, and added dynamic alpha edge fades to the contained *Recently Added* rail.
  - Mirrored `Now Playing` track metadata layout, integer-px compact typography scale, line spacing, and `Explicit` badge proportions across `PlayerBar` and both `Mini Player` modes.
  - Removed the dark veil over synced lyrics, matched the *Fetch Lyrics* button to the ghost *Save `.lrc`* style (removing the redundant fetch success toast), and polished artist links and split `Now Playing` text brightness.
- **8-Wave Codebase Cleanup, Lazy Bundle Splitting & Certified Runtime Optimization (`App.tsx`, `LibraryView.tsx`, `LibraryHeroStage.tsx`, `SignalPathPopover.tsx`, `AlbumShowcaseCarousel.tsx`, `MiniPlayerView.tsx`, `PlaylistsView.tsx`, `SpectrumAnalyzer.tsx`, `StudioAnalyzerModal.tsx`, `playbackClock.ts`, `format.ts`, `app.css`, `lyrics-lightbox.css`, `mini-player.css`):**
  - Pruned zero-reference dead TypeScript exports, test-only legacy exports, dead CSS rules (`engine-mini-btn` and post-v1.8 cascade consolidation), and deduplicated track/album quality formatting helpers into `utils/format.ts` (Waves A1–B2).
  - Reduced the initial critical-path bundle by `-24.30%` raw / `-24.53%` gzip (`index-*.js`: `284,685 B`, `-27.47%`; `index-*.css`: `201,434 B`, `-19.32%`) by lazy-splitting `AudioConsole`, `AlbumDetailPanel`, and `AlbumShowcaseCarousel`, relocating cross-chunk CSS rules, and code-splitting 4 lazy view stylesheets (`showcase.css`, `playlists.css`, `analyzer.css`, `mini-player.css`) out of `app.css` with zero duplicated rules (Waves C1–C2b).
  - Isolated `SignalPathPopover` state/rendering to eliminate `PlayerBar` re-renders, completed `prefers-reduced-transparency: reduce` solid fallbacks across all smoked-glass surfaces (including `lyrics-lightbox.css` and `mini-player.css`), coalesced scroll updates via `requestAnimationFrame`, and added `playbackClock.dispose()` teardown cleanup (Wave C3; certified live telemetry: `p95 = 8.4 ms`, `jank_over_16ms = 0.51%`, `0` LoAF).

### Fixed
- **Now Playing Popovers, Signal Path Dismissal & LRCLIB Bar (`NowPlayingView.tsx`, `SyncedLyricsPanel.tsx`, `OutputDevicePopover.tsx`, `now-playing.css`, `playerbar.css`):**
  - Auto-closed the `Signal Path` console when entering `Now Playing`, opened the `Now Playing` *Audio Output* popover downward, and unblocked `backdrop-filter` sampling and obsidian tint on `Now Playing` popovers.
  - Auto-hid the LRCLIB bar after fetch and offset adjustments (`SyncedLyricsPanel.tsx`).
  - Removed redundant bottom scroll masks on `PlayerBar` and fixed WCAG AA contrast in Library and Sidebar menus.

---

## [1.7.0] - 2026-12-22

### Added
- **Global Damped-Spring Wheel Scroll (`useSmoothWheelScroll.ts`, `LibraryView.tsx`, `AlbumDetailPanel.tsx`, `PlaylistsView.tsx`, `Sidebar.tsx`, `SyncedLyricsPanel.tsx`):**
  - Added a critically damped mass-spring-damper (MSD) wheel scroll hook (`useSmoothWheelScroll`) across all five scrollable views, respecting `prefers-reduced-motion: reduce`.
- **Symmetric GPU-Only Presence Transitions & Lazy Chunk Preloading (`useAnimatedPresence.ts`, `viewPreload.ts`, `App.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `PlaylistsView.tsx`, `ModalShell.tsx`, `PlayerBar.tsx`, `base.css`):**
  - Added `useAnimatedPresence` and `useRetainedValue` (`PERF-12`) to drive symmetric GPU-only `translate3d` + `opacity` enter and exit transitions (zero root `scale()`) for `NowPlayingView`, `AlbumDetailPanel`, `PlaylistsView`, `ModalShell`, and toasts.
  - Added idempotent idle/intent chunk preloading (`createIdempotentLoader`, `scheduleIdlePreload`) for `React.lazy` views.
  - Added full accessibility hygiene during `exiting` phases (`aria-hidden`, `inert`, immediate focus restoration on close) and preserved `LibraryView` without `display: none`.
- **Spring Physics Motion Tokens (`base.css`, `library.css`):**
  - Added `linear()` spring easing curves (`--ease-spring-in`, `--ease-spring-out`) and motion duration tokens (`--motion-fast`, `--motion-base`, `--motion-silky`, `--motion-ambient`, sheet/view/modal/toast timings) with automatic `prefers-reduced-motion: reduce` collapsing.

### Changed
- **Artwork Pipeline, Ambient Cache & Palette Extraction (`ambientThumb.ts`, `CoverArt.tsx`, `artworkCache.ts`, `colorExtract.ts`, `AlbumCard.tsx`):**
  - Replaced `96×96` lossless PNG + blur ambient generation with a concurrency-bounded `32×32` WebP queue (with JPEG fallback) and added hover debouncing in `AlbumCard`.
  - Resolved `PERF-02`, `PERF-03`, `PERF-08`, and `PERF-09` across `CoverArt`, `artworkCache` (bounded concurrent blob fetches, queued delivery settlement, ref-counted LRU), and `colorExtract` (deferred scheduling via `requestIdleCallback` and `createImageBitmap` blob decoding).
- **Virtualizer Isolation, Passive Lyrics Scroll & Compositor Cleanup (`LibraryView.tsx`, `PlaylistsView.tsx`, `Sidebar.tsx`, `SyncedLyricsPanel.tsx`, `playerbar.css`, `album.css`, `library.css`, `base.css`):**
  - Isolated virtualized lists into `React.memo` subcomponents (`LibraryVirtualGrid`, `PlaylistVirtualTracklist`, `SidebarVirtualList`) and trimmed overscan (`LibraryView`: `2`, `PlaylistsView`: `10 → 4`, `Sidebar`: `6 → 3`).
  - Switched `SyncedLyricsPanel` scroll tracking to passive behavior to avoid layout thrashing during playback.
  - Resolved `PERF-10` and `PERF-11` by removing `backdrop-filter: blur(22px)` from `PlayerBar`, replacing non-composited transitions and `transition: all` rules with compositor-only `transform`/`opacity` transitions, and hiding the library scrollbar.
- **Scoped Hero Backdrop & Full-Frame AlbumCard Hover (`LibraryHeroStage.tsx`, `AlbumCard.tsx`, `library.css`):**
  - Removed `LibrarySpotlightWash` and scoped the artwork-calibrated Hero backdrop exclusively to the Hero + *Recently Added* region.
  - Refined `AlbumCard` hover to a clean full-frame lift with no cover clipping and no dimming of sibling cards.

### Fixed
- **Visual & Typographic Polish (`NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `LibraryHeroStage.tsx`, `AlbumCard.tsx`, `Sidebar.tsx`, `App.tsx`, `library.css`, `now-playing.css`, `album.css`, `playerbar.css`, `sidebar.css`):**
  - Removed shifted blurred cover glow elements across the Hero, `NowPlayingView`, `AlbumDetailPanel`, and `AlbumCard`, and removed the *Recently Added* horizontal rail fade masks.
  - Removed the top seam on `PlayerBar` (`border-top: none; box-shadow: none`), removed `.sidebar-playing-dot` from `Sidebar`, and switched the default initial sidebar tab (`atelier.sidebarMode`) from `artists` to `albums`.
  - Replaced the interactive `SignalPathPopover` badge in `NowPlayingView` with a static `Lossless / Hi-Res` inline indicator (`np-lossless-static`), and restored crisp `10px` inline spacing before the `Explicit` (`E`) badge.
  - Fixed Hero title descender clipping (`y`, `g`, `p`), tightened Hero vertical rhythm, and applied `-3px` optical left alignment on the Hero title button.

---

## [1.6.0] - 2026-12-21

### Changed
- **Audio DSP & Metering Precision (`audioDsp.ts`, `audioMeters.ts`, `liveSpectrumFft.ts`, `math.ts`):**
  - Hardened ITU-R BS.1770-4 K-weighting coefficients and filter state handling, added `NaN`/`Infinity` input resilience, refined DC/Nyquist FFT bin handling, switched live meters to time-based (`dt`) ballistics, and hardened 5.1/7.1 multichannel spectrum processing.
- **Hi-Res Forensics & Analyzer Lifecycles (`hiresAuditCore.ts`, `hiresAudit.ts`, `hiresAudit.worker.ts`, `canvasCurves.ts`, `analyzerMath.ts`, `auditExport.ts`, `analyzerDraw.ts`, `analyzerSpectrogram.ts`, `SpectrumAnalyzer.tsx`, `StudioAnalyzerModal.tsx`, `StudioAuditDossier.tsx`, `SignalOutputMeter.tsx`):**
  - Strengthened the Hi-Res spectral audit classifier, Web Worker teardown cleanup, monotonic PCHIP curve math, analyzer calculations, and `1600×900` PNG export reliability.
  - Hardened canvas `save`/`restore` symmetry, spectrogram cache management, `SpectrumAnalyzer` and `StudioAnalyzerModal` lifecycles (including minimize/restore recovery), and delta-time (`dt`) meter ballistics.
- **Signal Path, Output Classification & Audio Console (`signalPath.ts`, `format.ts`, `outputDevices.ts`, `libraryQueries.ts`, `sidebarTaxonomy.ts`, `AudioConsole.tsx`, `SignalPathPopover.tsx`, `OutputDevicePopover.tsx`, `AudioEngineTab.tsx`, `SignalPathTab.tsx`):**
  - Hardened bit-perfect signal path verdicts, WASAPI/UPnP output classification, library taxonomy queries, and audio display formatters.
  - Hardened `AudioConsole`, `SignalPathPopover`, `OutputDevicePopover`, and the Engine/Signal tabs against stale or partial host state.
- **Backend Bridge, Playback, Library & Lyrics (`fbActions.ts`, `windowsIntegration.ts`, `audioEngine.ts`, `diagLog.ts`, `miniPlayerLayout.ts`, `usePlayback.ts`, `useQueueData.ts`, `playbackClock.ts`, `volumeStore.ts`, `uiPrefs.ts`, `scrubberPrefs.ts`, `storage.ts`, `useLibrary.ts`, `useFileDrop.ts`, `useGlobalShortcuts.ts`, `lrcParser.ts`, `SyncedLyricsPanel.tsx`):**
  - Hardened SDK contracts, host actions, Windows integration, `audioEngine`, bounded ring-buffer diagnostic logging (`Copy Diagnostic Log`), and mini-player layout handling.
  - Stabilized playback and queue state, playback clock synchronization, `volumeStore`, and persisted UI/scrubber preferences and storage guards.
  - Hardened library handle/`infoAvailable` guards, drag-and-drop handling, `Escape` key typing guards, LRC parsing/panel rendering, and lyrics subsong/overwrite protection.
- **Media Caches & Settings (`artworkDb.ts`, `artworkCache.ts`, `ambientThumb.ts`, `colorExtract.ts`, `waveformCache.ts`, `NowPlayingBackdrop.tsx`, `SettingsModal.tsx`):**
  - Hardened `artworkDb`/`artworkCache` lifecycle recovery, ambient thumbnails, WCAG-aware palette extraction with LRU eviction, and abortable waveform caching with LRU bounds.
  - Made **Clear Local Caches** (IndexedDB) atomic and properly awaited, returned a boolean launch result from `openPreferences`, and hardened `SettingsModal` feedback and error handling.
- **Metadata Editor & Playlist Write Safety (`MetadataModal.tsx`, `PlaylistsView.tsx`, `PlaylistHero.tsx`, `PlaylistSwitcherBar.tsx`, `fbActions.ts`):**
  - Added accurate multi-value tag round-tripping (`string[]`), intact scalar semicolon preservation, empty-array tag clearing, inline validation (`TRACKNUMBER`, `DISCNUMBER`, `DATE`), async write-completion error reporting (including read-only files), save reentrancy locking, and a declarative unsaved-changes discard confirmation dialog across all close paths.
  - Added optimistic `contentVersion` checks against stale playlist edits, locked/autoplaylist edit guards, and declarative in-app delete confirmation dialogs.

### Fixed
- **Installer, PowerShell 5.1/WPF & Release Packaging (`Install.ps1`, `Install.cmd`, `scripts/InstallGui.ps1`, `Build_UI.ps1`):**
  - Hardened `Build_UI.ps1` with `-OutDir` and reparse-point guards while allowing repo-embedded portable `webview-ui` staging, and stripped `ReadOnly` attributes cleanly in `Remove-SafeDirectoryTree` in both `Install.ps1` and `Build_UI.ps1`.
  - Added GitHub Release SHA-256 asset digest verification (when published by the API), 64-bit x64 PE signature checks (`0x8664`) on `foobar2000.exe` and `foo_ui_webview2.dll`, component swap rollback on theme staging failure, PowerShell 5.1 Runspace `stderr` capture, WPF GUI hardening, and slot-scoped CLI `-Uninstall`.
  - Unified PowerShell 5.1 / `pwsh` ZIP packaging with forward-slash entries and UTF-8 encoding (`SHA256SUMS.txt` generated alongside `atelier-ui.zip` and `atelier-v1.6.0-theme.zip`).
- **CI & Test Suite Hardening (`.github/workflows/ci.yml`, `ui-src/eslint.config.js`, `ui-src/vitest.config.ts`, `ui-src/tsconfig.json`, `ui-src/src/__tests__/`):**
  - Expanded per-file V8 coverage thresholds, ESLint rules, Prettier formatting compliance across `ui-src/`, test isolation, timer/collation assertions, `settingsModal.test.tsx`, and Windows PowerShell 5.1 CI smoke tests (including repo-embedded portable staging and `ReadOnly` directory cleanup).

---

## [1.5.0] - 2026-12-16

### Added
- **Deterministic WASAPI Exclusive Detection & Host Runtime Discovery (`audioEngine.ts`, `AudioEngineTab.tsx`, `signalPath.ts`, `outputDevices.ts`, `OutputDevicePopover.tsx`, `SignalPathPopover.tsx`, `AudioConsole.tsx`):**
  - Added deterministic WASAPI Exclusive classification using host `OutputEntry` capability flags (`!supportsMultipleStreams && (needsBitdepthConfig || needsDitherConfig)` vs. `supportsMultipleStreams && !needsBitdepthConfig`) alongside a dedicated `WASAPI Exclusive` group in the output device switcher, accurately resolving native foobar2000 v2.x WASAPI Exclusive vs. Shared modules that both expose `name: "Default"`.
  - Added live host inspection surfacing foobar2000 version, architecture (`64-bit` / `32-bit`), installation mode (`Portable` / `Standard`), active output module capability flags (`Low Latency`, `High Latency`, `Multi-Stream`, `Bit-Depth Control`, `Dither Control`), registered input format count, and collapsible installed component metadata.
- **Single-Source Live PCM FFT Engine & Monotonic PCHIP Curves (`liveSpectrumFft.ts`, `canvasCurves.ts`, `SpectrumAnalyzer.tsx`):**
  - Added a dedicated real-time `LiveSpectrumFft` pipeline driven from the same `Post-DSP · Pre-RG / Pre-Vol` PCM stream as the live loudness/peak meters (with explicit `Post-RG Spectrum (PCM meters unavailable)` fallback disclosure when PCM streaming is unavailable).
  - Replaced Bezier/Catmull-Rom curve smoothing with Fritsch–Carlson monotonic **PCHIP** interpolation (`canvasCurves.ts`), preventing artificial visual overshoot or ringing on steep spectral transitions.
- **Safe DSP A/B Guardrails (`AudioConsole.tsx`, `AudioEngineTab.tsx`, `SignalPathTab.tsx`):**
  - Preserved saved DSP presets for lossless 1-click A/B bypass/restore, and added an inline confirmation guard before clearing active DSP chains that have no saved preset (preventing accidental loss of unsaved DSP parameters).

### Changed
- **Metadata Contracts & Honest Lossless / Hi-Res Badges (`fbActions.ts`, `usePlayback.ts`, `format.ts`, `outputDevices.ts`, `models.ts`):**
  - Hardened track metadata queries to propagate `$info(encoding)` (`lossless` / `lossy` / `hybrid`) alongside codec, bit depth, and sample rate, preventing lossy formats inside lossless containers (or misclassified codecs) from displaying false lossless or Hi-Res badges.
  - Refined output device icon classification, host output capability matching (`findMatchingOutputEntry`), and output telemetry (`formatOutputTelemetry`) so `{bitDepth}-bit` is omitted on WASAPI Shared / non-exclusive outputs (`needsBitdepthConfig: false`) instead of displaying misleading fixed bit-depth labels.
- **Truthful Signal Path & Refined Audio Engine UI (`signalPath.ts`, `SignalPathTab.tsx`, `SignalOutputMeter.tsx`, `AudioEngineTab.tsx`, `signal-path.css`):**
  - Replaced the static third-party "Audiophile Components" checklist with live **Host Runtime & Capabilities** telemetry and accurate DSD/DoP transport reporting (no unverified hardware claims such as direct 1-bit DSD or hardware DAC lock).
  - Refined `AudioEngineTab` with a compact single-row 6-step `Output Buffer` selector and a pill-free typographic layout for `Host Runtime & Capabilities` and collapsible `Installed Components`.
  - Kept post-DSP sample-rate and channel telemetry synchronized between live PCM taps (`SignalOutputMeter`, `SpectrumAnalyzer`) and the Signal Path report.
- **Live Metrology Accuracy (`audioMeters.ts`, `SpectrumAnalyzer.tsx`, `analyzerDraw.ts`, `analyzerMath.ts`):**
  - Unified live FFT and EBU R128 / ITU-R BS.1770-4 metering onto one PCM tap with accurate Nyquist bounds, `4× / 2× True Peak` oversampling labels (`2×` at `>= 176.4 kHz`, `4×` below), `Short-Term (3 s)` LUFS, and **`PSR (3 s)`** (replacing ambiguous `Crest Factor` / `Crest / PLR` labels).
- **Forensic Honesty in Studio Analyzer (`hiresAuditCore.ts`, `hiresAudit.ts`, `audioDsp.ts`, `StudioAuditDossier.tsx`, `StudioAnalyzerModal.tsx`, `auditExport.ts`, `analyzer.css`):**
  - Reframed audit verdicts as **`Spectral Profile`** with an explicit caveat that decoded frequency energy cannot prove prior mastering provenance, replaced subjective tonal targets with **`Octave Energy Distribution (0 dB/oct = Pink Slope)`**, and aligned the `0 dB` reference line to the exact `50%` midpoint of the bar track in both the interactive modal and the `1600×900` PNG export (`computeOctaveZeroLineY`).
  - Renamed effective bit-depth inspection to **`PCM Bit-Plane Occupancy`** (Q23 active-LSB occupancy across 100% of decoded samples, distinguishing zero-padded containers without claiming analog ENOB), labeled narrowband spurious spikes as `Narrowband Tone`, and surfaced **`Incomplete Decode`** (host-truncated) and **`Host-Resampled`** integrity disclosures in both the dossier and PNG export.
  - Propagated `Sampled (~N s)` / `Est.` qualifiers consistently across Quick 5-passage metrics and clarified `BS.1770 Layout` assumptions on multichannel decodes.
- **Reference x64 Documentation (`AUDIOPHILE_COMPONENTS.md`, `README.md`):**
  - Rewrote `AUDIOPHILE_COMPONENTS.md` around foobar2000 v2.x (x64)'s zero-plugin bit-perfect WASAPI Exclusive baseline (`[exclusive]`, `0.00 dB`, `1000 ms` buffer, accurate `Bit-Depth` behavior, `Lock 0 dB` in `Audio Console → Signal`), debunked legacy ASIO / SoX / built-in decoder / 32-bit plugin myths, and documented verified x64 optional modules and exact standard/portable `user-components-x64\` paths.
  - Aligned `README.md` screenshots, highlights, technical specifications, and requirements with the actual audio engine, live spectrum, and forensic audit implementation.

---

## [1.4.0] — Architectural Consolidation, DSP & UI Hardening, Dark WPF Installer & Strict QA

### Added
- **Dedicated Volume Store & SDK Boundary (`volumeStore.ts`, `fbActions.ts`, `windowsIntegration.ts`, `audioEngine.ts`):**
  - Isolated volume/mute state into an external `useSyncExternalStore` (`volumeStore.ts`), eliminating root `App` re-render cascades during volume adjustments, and encapsulated all runtime `foo-webview-sdk` calls outside `src/components/**` (enforced via ESLint `no-restricted-imports`).
- **Adaptive High-Resolution DSP & EBU R128 Loudness (`audioDsp.ts`, `audioMeters.ts`, `hiresAuditCore.ts`, `hiresAudit.ts`):**
  - Adaptive `4096 / 8192 / 16384-pt` `Float64Array` FFT plans keeping ~10–12 Hz/bin spectral resolution from 44.1 kHz through 192/384 kHz, paired with a single-pass Hermitian `L + jR` real stereo FFT and full multichannel (`1..N` planes) DSP & bit-depth processing.
  - Streaming ITU-R BS.1770-4 / EBU R128 Integrated Loudness (`LUFS`), EBU Tech 3342 Loudness Range (`LRA`), 3 s PSR crest factor, and `Float64Array` Kaiser-sinc True Peak (`2×` at `>= 176.4 kHz`, `4×` below) down to `8 kHz` sample rates.
  - Double-buffered C++ host PCM decode + Web Worker execution pipeline (`decodeWindow(i + 1)` overlapped with Worker DSP on window `i`).
- **Session Diagnostic Ring Buffer & Settings Export (`diagLog.ts`, `SettingsModal.tsx`):**
  - Added bounded in-memory diagnostic log capturing IPC/runtime errors across Playback, Library, Audio Console, Artwork, and Spectral Audit, with 1-click *Copy Diagnostic Log* in Settings.
- **Standardized React Testing Library Suite, Worker Tests & V8 Branch Gates:**
  - Adopted `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`, and `@testing-library/user-event` (`setupTests.ts`), adding `hiresAuditWorker.test.ts` (`>= 90%` coverage), deterministic `createDeferred` utilities (`0` `flushMicrotasks`), full `foo-webview-sdk`-typed `mockFbSdk.ts`, ESLint `--max-warnings 0` (with `no-explicit-any` enabled across tests), and V8 branch/line/function thresholds in `vitest.config.ts`.
- **Native Dark WPF Installer, Automatic `foo_ui_webview2` Extraction & Pure Theme Archive (`Install.cmd`, `scripts/InstallGui.ps1`, `Install.ps1`, `Build_UI.ps1`):**
  - Added double-click `Install.cmd` launching a HiDPI-clean dark WPF GUI (`scripts/InstallGui.ps1`) with live Standard/Portable/x64 detection, smart `default` vs `atelier` theme-slot selection (preserving pre-existing `default` themes), and automatic atomic download/extraction of `foo_ui_webview2` x64 (`-InstallWebView2` or offline `-ComponentPath`, rejecting 32-bit `foobar2000.exe`).
  - Added `Build_UI.ps1 -PackageZip` and CI release packaging for **`atelier-v1.4.0-theme.zip`** (pure `index.html` + `assets/` at archive root for zero-script manual installs) alongside **`atelier-ui.zip`**.
- **Self-Contained Release Guide (`docs/RELEASE_INSTALL.md`):**
  - Packaged as `INSTALL.md` inside `atelier-ui.zip` with automated CI verification for zero broken relative links and release tag parity (`v1.4.0`).

### Changed
- **Signal Path, Live Meters & Audio Console (`signalPath.ts`, `audioEngine.ts`, `AudioConsole.tsx`, `SpectrumAnalyzer.tsx`, `SignalOutputMeter.tsx`, `StudioAnalyzerModal.tsx`, `ErrorBoundary.tsx`):**
  - Enforced `>= 24-bit` output check for WASAPI Exclusive `DSD DoP`, propagated `failedDomains` so IPC failures never falsify `Bit-Perfect`, purged stale `hostData` immediately on track change, paused `rAF` loops when idle or `document.hidden`, removed `shadowBlur` in live canvas draws, and fixed `ErrorBoundary` dismiss reset.
- **IndexedDB, Artwork/Waveform/Palette/Ambient Caches & Core Hooks (`artworkDb.ts`, `waveformCache.ts`, `artworkCache.ts`, `colorExtract.ts`, `ambientThumb.ts`, `uiPrefs.ts`, `useLibrary.ts`, `usePlayback.ts`, `useQueueData.ts`, `useFileDrop.ts`):**
  - Hardened IndexedDB lifecycle recovery and `|subsong:N` waveform invalidation, added `inFlight` request deduplication, pure LRU reads with deferred blob revocation, chunk-committed bit-depth probing, pre-pagination change cursors, 720→1400 px artwork upgrade unblocking, and serialized `[WebView Queue]` staging.
  - Waited for genuine library initialization on cold start (`useLibrary.ts`) instead of flashing empty states prematurely, and cleared stale `albumMetaInFlight` entries during invalidation (`fbActions.ts`).
- **Views, Modals, GPU Compositor & Accessibility:**
  - Selected playlists by `guid` with honest IPC error banners, `ResizeObserver` scroll margins, and clarified filtered playlist track/duration counters (`PlaylistsView.tsx`, `PlaylistHero.tsx`); guarded `MetadataModal` writes during `loading`, eliminated `ArtworkLightbox` blob eviction races, added reusable cyclic `useModalFocusTrap`, unified global `--z-*` scale (`--z-toast: 500`), fixed compact `MiniPlayer` (`240×112 px`), clamped *Recently Added* card sizing, fixed *Now Playing* panel height and lyrics divider border, and added an inline `favicon.ico` in `index.html`.
  - Upgraded ambient backdrops to lossless PNG `96×96` thumbnails (`ambientThumb.ts`) paired with a crisp 1:1 fine grain tile (`base.css`, `now-playing.css`, `showcase.css`), migrated `PlaybackScrubber` to GPU `transform`, paused animations on hidden panes, and closed final keyboard/ARIA/`:focus-visible` (`>= 3:1`) and `prefers-reduced-motion: reduce` gaps across `AlbumShowcaseCarousel`, `LibraryHeroStage`, `AlbumDetailPanel`, and `modals.css`.
- **Hardened Installer, Build & CI Supply Chain (`Install.ps1`, `Build_UI.ps1`, `vite.config.ts`, `ci.yml`):**
  - Added strict `-ThemeName` (including Windows reserved names) and `-TargetDir`/`-OutDir` validation (`GetUnresolvedProviderPathFromPSPath`, virgin portable `portable_mode_enabled`, standard-install rejection, self-destruction guard), sibling staging + atomic swap with rollback, guarded `emptyOutDir` in `vite.config.ts`, workflow `concurrency`, 12-case PowerShell 5.1 CI smoke tests, and 40-char commit SHA pinning for all GitHub Actions.
- **Documentation Alignment:** Clarified manual on-demand LRCLIB lyrics lookup in `README.md` and `SECURITY.md`, updated `AUDIOPHILE_COMPONENTS.md` to `Audio Console → Engine` (`Lock 0 dB` / `Restore Bit-Perfect`), and aligned `CONTRIBUTING.md`, PR/Issue templates, and `SECURITY.md` (`1.4.x`).

---

## [1.3.0] — DSP Web Worker, Zero-IPC-Storm Architecture & 120 fps UI Polish

### Added
- **Off-Main-Thread Forensic DSP Web Worker (`hiresAudit.worker.ts`, `hiresAuditCore.ts`):**
  - Moved 4096-pt FFTs, 4× polyphase FIR True Peak, TT-DR, and forensic classification into an inlined Web Worker (`?worker&inline`) with `Transferable` buffer passing, immediate C++ shared-memory release (`pcm.release()`), instant `worker.terminate()` cancellation, and automatic in-process fallback.
- **Seamless Streaming DSP Primitives (`audioDsp.ts`):**
  - Added overlap-save `measureChannelTruePeakStreaming` (preserving inter-sample peaks across chunk seams) and `DrBlockStream` (exact continuous 3 s TT-DR blocks across chunk boundaries).
- **Resilient View Error Boundaries (`ErrorBoundary.tsx`):**
  - Wrapped lazy views, modals, and `AudioConsole` in recoverable Dark-Cinema Matte error boundaries with automatic `resetKey` recovery.
- **Quality & CI Hardening:**
  - Added ESLint (`typescript-eslint` + `react-hooks/exhaustive-deps: error`), Prettier, `.editorconfig`, per-file V8 coverage thresholds in `vitest.config.ts`, mocked `foo-webview-sdk` integration suites (`signalPath`, `audioEngine`, `audioConsoleSnapshot`, `artworkCache`, `hiresAuditRunner`, `storage`, `errorBoundary`), GitHub Issue/PR templates, and a least-privilege CI workflow with an automated `Install.ps1` smoke test.

### Changed
- **DSP & Signal Path Precision:**
  - Upgraded `audioDsp.ts` to a periodic (DFT-even) 4-term Blackman-Harris window and `Float64Array` radix-2 FFT (`< -90 dB` sidelobes), excluded 32-bit float containers from 24-bit zero-padding checks, and bounded `buildFullTrackWindows` strictly to `<= 20 MiB` aligned to 3 s multiples using actual track `sampleRate` and `channels` (up to 384 kHz / multichannel).
  - Labeled Quick 5-passage Dynamic Range honestly as estimated (`~DR · Est.`) vs. exact Full Track TT-DR in both the Studio Dossier and PNG export.
  - Hardened `classifyOutputBackend` to prioritize `outputName` and structural foobar2000 tags (preventing false Bit-Perfect flags from hardware names like `"Exclusive"` / `"KS"`), and made DSD signal path reporting honest (`DSD→PCM`) on Windows Shared Mixer, active DSP chains, or PCM-rate SACD output.
- **Architecture & Zero IPC Storms:**
  - Unified Signal Path + Audio Engine host polling into a single deduplicated `fetchAudioConsoleSnapshot` batch with pure synchronous `buildSignalPathReport` derivation — eliminating C++ IPC storms during volume drags and playback-order switches.
  - Consolidated `AudioConsole` into a single mounted instance across Library/Playlists/Now Playing (preserving `bypassSnapshot` and drawer state), extracted `useLibraryDerived`, fixed `Recently Added` invalidation and removed-track cache cleanup in `useLibrary.ts`, and added optimistic `volumeDb` + IPC error guards in `usePlayback.ts`.
- **120 fps Rendering & Modularization:**
  - Added offscreen HiDPI caching for *Frequency Response* + `requestAnimationFrame` hover coalescing + cached `DOMRect` in `StudioAnalyzerModal`.
  - Shared the cached `96×96` GPU ambient texture (`ambientThumb.ts`) across `App`, `LibraryHeroStage`, `LibrarySpotlightWash`, `AlbumCard` under-glow, and `NowPlayingBackdrop` (55×–210× lower GPU blur bandwidth).
  - Eliminated `LibraryView` hover re-renders via CSS `:has(.album-card:hover)` dimming and imperative `LibrarySpotlightWash`, switched un-decoded `CoverArt` blobs to `decoding="async"`, deferred `URL.revokeObjectURL` while retained in `artworkCache`, and throttled the Zen idle timer in `NowPlayingView`.
  - Split monolithic modules into focused units (`analyzerMath.ts`, `analyzerSpectrogram.ts`, `StudioAuditDossier.tsx`, `sidebar.css`) and surfaced PNG export failures via toast + warning log.
- **Installer & Docs Security:**
  - Hardened `Install.ps1` with strict `-ThemeName` validation, destination containment checks before `Remove-Item`, and `Build_UI.ps1` exit-code verification; aligned docs and `package.json` `engines` to **Node.js 20.19+ / 22 LTS** and added Troubleshooting & Privacy documentation.

---

## [1.2.0] — Forensic Spectral Audit Overhaul & Library Hover Polish

### Added
- **Pure DSP Measurement Primitives (`audioDsp.ts`):**
  - 4096-point radix-2 FFT with a 4-term minimum Blackman-Harris window (`-92 dB` sidelobe rejection) and Parseval band-power integration.
  - Per-channel ITU-R BS.1770-4 4× oversampled polyphase Kaiser-sinc True Peak detector.
  - Block-based AES17 TT-DR Dynamic Range estimator (3 s RMS blocks, top 20% RMS vs. 2nd-highest peak, averaged across channels).
  - Effective Bit Depth analyzer distinguishing active 24-bit PCM from 16-bit / 20-bit zero-padded 24-bit containers.
  - Studio-calibrated 5-band Tonal Balance signature with fractional-bin power integration (accurate up to 192 kHz+).
- **Full-Track Scanning & LRU Cache (`hiresAudit.ts`):**
  - Default `Quick` mode upgraded to 5 balanced stereo passages (`360` spectrogram columns) plus on-demand `Full Track` chunked stereo scanning (`420` continuous columns, memory-bounded `< 24 MiB` per decode) with live progress and instant cancellation.
  - In-memory LRU cache (last 10 tracks by scan depth) for instant `0 ms` reopening.
- **Studio Visualization & Forensic Export (`analyzerDraw.ts`, `auditExport.ts`, `StudioAnalyzerModal.tsx`):**
  - `Lin / Log` frequency axis toggle on both Frequency Response and Spectrogram.
  - `Silver / Thermal` Dark-Cinema mastering palettes with a transparent silence floor, `22.05 kHz · CD Limit` reference line, real `mm:ss` passage/timeline ticks, right-edge `0` to `-108 dB` scale bar, and 2D spectrogram hover crosshair (`kHz · mm:ss · dB`).
  - Persisted `Lin / Log` and `Silver / Thermal` view preferences in `localStorage`.
  - 1-click **Export PNG** composing a self-contained `1600×900` Dark-Cinema forensic mastering card.
- **Expanded Test Suite:** Added `audioDsp.test.ts`, `hiresAudit.test.ts`, and expanded `analyzerDraw.test.ts` (11 suites · 59 tests).

### Changed
- **Stereo Forensic Classifier (`hiresAudit.ts`):**
  - Switched from mono downmix to native stereo decoding (`(P_L + P_R) / 2` + `max(L, R)`) to preserve out-of-phase high-frequency air and accurate per-channel peaks.
  - Replaced fixed `-76 dB` ceiling and diluted `22.5–44 kHz` ultrasonic averaging with adaptive noise-floor ceiling detection, near-ultrasonic (`22.5–30 kHz`) analysis, real brickwall cliff detection (`16–20 / 22.05 / 24 kHz`), DSD sigma-delta noise-shaping recognition, and narrowband spurious hardware-tone filtering — eliminating false `Upsampled` warnings on organic 96/192 kHz analog masters.
- **Collision-Free Frequency Response & Editorial Dossier:**
  - Sampled Frequency Response directly from all 2048 FFT bins with `-116 dB` clipped plot bounds (removing bottom-axis glow artifacts), dual Mean + Peak hover markers, and deterministic anti-collision placement for `CD Limit`, `Ceiling`, `Tone`, and band headers across 44.1 / 96 / 192 kHz.
  - Redesigned the Hi-Res spectral coverage bar into a dual-zone `Spectral Extension` gauge (`0–22.05 kHz` audible + champagne-gold ultrasonic extension) with exact `22.05 kHz` tick alignment, opaque `#07070a` backdrop (zero bleed-through), `ResizeObserver`, and non-breaking `kHz` typography.
- **Library Album Card Hover Spotlight (`library.css`):**
  - Coupled `.album-card-meta` with a synchronized `-2 px` parallax lift, lifted resting-to-hover luminance contrast on both album title and artist name, and added subtle shadow separation over bright cover under-glows in *Recently Added* and *All Albums*.

---

## [1.1.0] — Audio Console, 8-Stage Signal Path, Spectral Audit & Zero-Flicker HiDPI Artwork

- Docked atmospheric **Audio Console** (`Signal`, `Engine`, `Spectrum`) with an 8-stage real-time signal chain, live HiDPI `L/R` stereo output meter, and frameless inline Engine controls.
- Unified **Dark-Cinema Matte** floating surfaces (`ModalShell`, `FloatingControls`, `SettingsModal`, `MetadataModal`, `OutputDevicePopover`, Queue & Volume popovers).
- 3-tier zero-flicker HiDPI artwork pipeline (`720 px` library/IndexedDB v4, `1400 px` Now Playing LRU, `maxSize: 0` Lightbox) with album route aliasing and double-buffered `CoverArt`.

---

## [1.0.0] — Initial Release

- Initial open-source release of **Atelier for foobar2000** (Dark-Cinema Matte React 19 + TypeScript UI for `foo_ui_webview2` v2.2.0+, editorial Library & 3D Showcase, synced `.lrc` lyrics, Studio Analyzer, floating Mini-Player, and universal `Install.ps1` / CI release packaging).

[Unreleased]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.9.0...HEAD
[1.9.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/j0semvarela/atelier-fb2k/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/j0semvarela/atelier-fb2k/releases/tag/v1.0.0
