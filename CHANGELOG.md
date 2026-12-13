# Changelog

All notable changes to **Atelier for foobar2000** are documented in this file.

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
