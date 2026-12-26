<div align="center">

# Atelier

**Dark-cinema matte WebView2 interface for foobar2000 v2.x (x64)**

[![CI](https://img.shields.io/github/actions/workflow/status/j0semvarela/atelier-fb2k/ci.yml?branch=main&style=flat-square&label=CI&labelColor=09090b)](https://github.com/j0semvarela/atelier-fb2k/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/j0semvarela/atelier-fb2k?style=flat-square&label=release&color=18181b&labelColor=09090b)](https://github.com/j0semvarela/atelier-fb2k/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat-square&labelColor=09090b)](./LICENSE)
[![foobar2000](https://img.shields.io/badge/foobar2000-v2.x%20x64-18181b?style=flat-square&labelColor=09090b)](https://www.foobar2000.org/download)
[![foo_ui_webview2](https://img.shields.io/badge/foo__ui__webview2-2.2%2B-18181b?style=flat-square&labelColor=09090b)](https://github.com/NereaFantasia/foo_ui_webview2)

Built with **React 19**, **TypeScript**, and [`foo_ui_webview2`](https://github.com/NereaFantasia/foo_ui_webview2) for large local lossless libraries —<br/>
combining editorial typography, artwork-calibrated dark atmosphere, and off-main-thread forensic audio inspection.

[Screenshots](#screenshots) · [Highlights](#highlights) · [Installation](#installation) · [Shortcuts](#keyboard-shortcuts) · [Development](#development) · [Changelog](./CHANGELOG.md)

<br/>

![Atelier — Dark-Cinema Now Playing (Warm Amber)](./docs/screenshots/now-playing-1.png)

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-2.png" alt="Atelier — Now Playing (Espresso Olive)" />
      <br/>
      <sub><em>Espresso Olive</em></sub>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-3.png" alt="Atelier — Now Playing (Deep Crimson)" />
      <br/>
      <sub><em>Deep Crimson</em></sub>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-4.png" alt="Atelier — Now Playing (Coastal Slate)" />
      <br/>
      <sub><em>Coastal Slate</em></sub>
    </td>
  </tr>
</table>

<sub><strong>Artwork-Calibrated Atmosphere</strong> — Every album dynamically recalibrates ambient luminance, color temperature, and micro-grain. Click any screenshot to inspect at full resolution.</sub>

</div>

---

## Screenshots

### Editorial Library & Adaptive Hero

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/library-rediscover.png" alt="Atelier — Editorial Library (Rediscover Hero)" />
      <br/>
      <sub><strong>Rediscover Hero</strong> — Artwork-calibrated backdrop scoped to Hero &amp; <em>Recently Added</em>, lossless metadata &amp; virtualized <em>All Albums</em> grid</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/library-now-playing.png" alt="Atelier — Editorial Library (Now Playing Hero)" />
      <br/>
      <sub><strong>Now Playing Hero</strong> — Live crimson-burgundy wash &amp; adaptive editorial typography</sub>
    </td>
  </tr>
</table>

### Synced Lyrics & 3D Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/synced-lyrics.png" alt="Atelier — Now Playing with Frameless Synced Lyrics" />
      <br/>
      <sub><strong>Frameless Synced Lyrics</strong> — Real-time active-line focus, embedded/sidecar <code>.lrc</code> &amp; optional LRCLIB lookup</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/showcase.png" alt="Atelier — 3D Perspective Album Showcase" />
      <br/>
      <sub><strong>3D Album Showcase</strong> — Perspective cover-flow browsing with drag scrubbing and A–Z index rail</sub>
    </td>
  </tr>
</table>

### Album Detail & Docked Audio Console

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/console-signal-path.png" alt="Atelier — Album Detail & 8-Stage Signal Path" />
      <br/>
      <sub><strong>8-Stage Signal Path</strong> — Bit-Perfect transport telemetry, Safe DSP A/B &amp; Host Runtime &amp; Capabilities</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/console-spectrum.png" alt="Atelier — Album Detail & Live PCHIP Monotonic FFT Spectrum" />
      <br/>
      <sub><strong>Live Studio Spectrum</strong> — Single-Source Post-DSP · Pre-RG / Pre-Vol PCHIP monotonic FFT, EBU R128 LUFS, 4× / 2× True Peak &amp; PSR (3 s)</sub>
    </td>
  </tr>
</table>

### Forensic Spectral Audit Lab

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/audit-frequency-response.png" alt="Atelier — Forensic Spectral Audit (Frequency Response)" />
      <br/>
      <sub><strong>Frequency Response &amp; Spectral Profile Dossier</strong> — Adaptive 4096/8192/16384-pt Blackman-Harris FFT, ITU-R BS.1770-4 LUFS/LRA, 4× / 2× True Peak, TT-DR, PCM Bit-Plane Occupancy &amp; Octave Energy Distribution (0 dB/oct = Pink Slope)</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/audit-thermal-spectrogram.png" alt="Atelier — Forensic Spectral Audit (Thermal Spectrogram)" />
      <br/>
      <sub><strong>Thermal Spectrogram Lab</strong> — Off-main-thread Web Worker waterfall with 2D crosshair inspection</sub>
    </td>
  </tr>
</table>

---

## Highlights

- **Editorial Library & 3D Showcase** — Transparent left `Sidebar` (search moved to top, *Playlists* integrated into the view dropdown), full-bleed *Rediscover / Now Playing* hero whose artwork-calibrated ambient tint extends behind both side panels, contained *Recently Added* rail with rAF-coalesced dynamic alpha edge fades, virtualized album grid scaling smoothly across thousands of albums, full-frame spring-physics `AlbumCard` hover lift, 3-tier zero-flicker HiDPI artwork pipeline backed by a queued `32×32` WebP ambient cache, and a 3D perspective *Showcase* view with drag scrubbing and A–Z jumping.
- **Monochrome Dark Visual System & Smoked-Glass Surfaces** — Single consolidated monochrome dark theme (`liquid-dark`) paired with calibrated smoked-glass (`backdrop-filter`) overlays with WCAG AA contrast across `PlayerBar` (non-nested backdrop layer with crisp top rim), floating popovers (*Audio Output*, *Up Next*, *Volume*), Sidebar/Library dropdowns, `AlbumDetailPanel` sticky header, and Settings/Tag Editor modals — with complete `prefers-reduced-transparency: reduce` solid fallbacks.
- **Fluid Motion, Code-Split Startup & GPU-Only Architecture** — Critically damped mass-spring-damper (MSD) wheel scrolling across all five scrollable views (respecting `prefers-reduced-motion: reduce`), `linear()` spring physics tokens, unified transport icons (`PlaybackIcons`) with tactile spring choreography, symmetric GPU-only `translate3d` + `opacity` enter/exit transitions (`NowPlayingView`, `AlbumDetailPanel`, `PlaylistsView`, modals, and toasts), lazy-split `AudioConsole` / `AlbumDetailPanel` / `AlbumShowcaseCarousel` chunks plus 4 code-split view stylesheets (`showcase.css`, `playlists.css`, `analyzer.css`, `mini-player.css`) reducing the initial critical-path payload by `-24.30%` raw / `-24.53%` gzip, isolated memoized virtualizers with trimmed overscan, rAF-coalesced scroll listeners, passive synced-lyrics scrolling, and clean `playbackClock.dispose()` teardown.
- **Dark-Cinema Now Playing & Minimalist Player Bar** — Luminance-calibrated blurred artwork backdrop with micro-grain, split independent seekbar style settings (*Minimal* hairline default in `PlayerBar`, 600-pt RMS *Waveform* default in `Now Playing`), mirrored compact metadata typography and explicit badge sizing, inline click-to-expand `PlayerBar` volume slider tray with `0.00 dB` unity pill, *Up Next* and *Audio Output* popovers anchored above `PlayerBar` (opening downward with proportional windowed scaling in `Now Playing`), frameless synced `.lrc` lyrics (embedded tags, sidecar files, and optional on-demand [LRCLIB](https://lrclib.net) lookup with ghost-style Fetch/Save controls and auto-hiding bar), virtualized *Playing Next* queue, Zen idle mode, and full-resolution artwork/booklet lightbox.
- **Docked Audio Console (Signal Path, Engine & Spectrum)** — Persistent side console across all views (auto-dismissed when entering `Now Playing`) backed by deduplicated host snapshot polling and `SignalPathPopover` state isolation, monochrome DAC schematic `Signal Path` with horizontal bus, 2×2 Swiss grid matrix, unified Output row, expanded DAC hero display, and symmetrical **8-second dynamic range meter** aligned with Spectrum, **Host Runtime & Capabilities** inspection, **Safe DSP A/B** (preserves saved presets and prompts for confirmation before clearing unsaved DSP chains), 1-click *Restore Bit-Perfect* / *Lock 0 dB* controls, live ReplayGain/DSP/buffer/output switching (monochrome *Audio Output* popover with mode switcher), and a **Single-Source Post-DSP · Pre-RG / Pre-Vol** live spectrum with a **PCHIP monotonic FFT** curve, EBU R128 LUFS, **4× / 2× True Peak**, and **PSR (3 s)**.
- **Forensic Spectral Audit Lab** — Double-buffered host-decode + off-main-thread **Web Worker** PCM auditor for high-resolution FFT inspection, **Spectral Profile** classification, **4× / 2× True Peak**, ITU-R BS.1770-4 LUFS/LRA, AES17 TT-DR dynamic range, **PCM Bit-Plane Occupancy**, and **Octave Energy Distribution (0 dB/oct = Pink Slope)**. Includes `Quick (5 Passages)` vs. exact `Full Track` scan modes, `Lin / Log` scales, `Silver / Thermal` spectrograms, and 1-click `1600×900` PNG dossier export.
- **Dual-Mode Floating Mini-Player** — DPI-aware *Cinema Pill* and square *Album Jewel* popup modes (`Ctrl+Shift+M`) with aligned `Now Playing` / `PlayerBar` metadata typography and badges, compact-mode mute toggle and quality readout, resting text toggle in square mode, and `prefers-reduced-transparency: reduce` fallbacks.
- **Unified Playlists & Album Detail** — 2×2 mosaic covers, smart autoplaylists with locked/autoplaylist edit guards, optimistic `contentVersion` playlist checks and declarative delete confirmation dialogs, track reordering, hardened metadata/tag editor (multi-value `string[]` round-tripping, scalar semicolon preservation, inline `TRACKNUMBER`/`DISCNUMBER`/`DATE` validation, async write-completion error reporting, save reentrancy lock, and an unsaved-changes discard confirmation dialog), atomic awaited **Clear Local Caches** and **Copy Diagnostic Log** in Settings, recoverable view Error Boundaries, and native foobar2000 context menus (Convert, Properties, File Operations).

<details>
<summary>Technical DSP &amp; Forensic Audit Specifications</summary>

- **FFT Engine**: Adaptive `4096 / 8192 / 16384-pt` `Float64Array` periodic 4-term Blackman-Harris window (`< -90 dB` sidelobes) with single-pass `L + jR` Hermitian stereo FFT, DC/Nyquist bin accuracy, and `NaN`/`Infinity` input resilience running in a dedicated Web Worker with safe teardown; live console spectrum uses **Single-Source Post-DSP · Pre-RG / Pre-Vol** PCM frames with **PCHIP monotonic FFT** interpolation and 5.1/7.1 multichannel spectrum support.
- **True Peak**: Overlap-save ITU-R BS.1770-4 Kaiser-sinc **`4× / 2× True Peak`** polyphase FIR oversampling detector (`2×` at `>= 176.4 kHz`, `4×` below).
- **Loudness & Dynamics**: Hardened ITU-R BS.1770-4 / EBU R128 K-weighting and Integrated LUFS, EBU Tech 3342 Loudness Range (LRA), delta-time (`dt`) ballistics, live **`PSR (3 s)`**, and continuous AES17 TT-DR blocks (`Quick (5 Passages)` transparently tags sampled estimates as `~` / `Est.` vs. exact `Full Track` scans, and discloses truncated or host-resampled decodes).
- **Spectral Profile & PCM Forensics**: **`Spectral Profile`** decoded-energy classification (observing frequency energy without claiming prior mastering provenance), **`PCM Bit-Plane Occupancy`** (Q23 active-LSB inspection distinguishing active 24-bit PCM from 16/20-bit zero-padded containers), brickwall / DSD noise-shaping / narrowband tone exclusion, and **`Octave Energy Distribution (0 dB/oct = Pink Slope)`**.

</details>

See [CHANGELOG.md](./CHANGELOG.md) for the complete version history.

---

## Requirements

- **Windows 10 / 11 (x64)** with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **[foobar2000 v2.x (64-bit)](https://www.foobar2000.org/download)** (standard or portable install).
- **[`foo_ui_webview2` v2.2.0+](https://github.com/NereaFantasia/foo_ui_webview2/releases)** (installed automatically by the Atelier GUI installer, or manually via `Preferences → Components → Install...`).
- *(Optional)* See [AUDIOPHILE_COMPONENTS.md](./AUDIOPHILE_COMPONENTS.md) for the zero-plugin WASAPI Exclusive bit-perfect setup guide and verified x64 optional modules (acoustic correction via `foo_dsp_vst3` / `foo_dsp_xgeq` / x64 FIR convolvers, niche SACD/HDCD decoders, and non-destructive `foo_truepeak` / `foo_playcount`).

---

## Installation

### Option A — Double-Click Graphical Installer (Recommended, No Node.js required)

1. Download the latest **`atelier-ui.zip`** from [**GitHub Releases**](https://github.com/j0semvarela/atelier-fb2k/releases/latest) and extract it to a temporary folder.
2. Double-click **`Install.cmd`** — opens the native dark **Atelier Installer** window directly (no black console window or `ExecutionPolicy` prompts):
   - **Auto-detection & native picker:** automatically pre-fills a standard `%APPDATA%\foobar2000-v2` installation, or click **Browse...** to locate `foobar2000.exe` (for portable installs) or **Folder...** to choose a profile directory directly.
   - **Live status preview:** immediately displays whether the target is Portable or Standard (and verifies 64-bit x64), whether `foo_ui_webview2` is already installed, and which theme slot will be used.
   - **Automatic `foo_ui_webview2` installation:** if `foo_ui_webview2` is missing, the installer can automatically download and extract the latest official `.fb2k-component` from GitHub Releases directly into `<profile>\user-components-x64\foo_ui_webview2\` (or click **Use local .fb2k-component...** to extract an offline copy).
   - **Smart theme slot detection:** installs into `default` on fresh setups so foobar2000 launches straight into Atelier once *WebView2 UI* is enabled. If you already have another theme in `default`, your existing `default` folder is left untouched and Atelier installs into `atelier`.
3. Click **Launch foobar2000** (when available) and activate Atelier:
   - Choose **WebView2 UI** when foobar2000 prompts (or open **Preferences (`Ctrl + P`) → Display → User Interface Module → WebView2 UI**).
   - If you already had another theme in `default` (so Atelier installed into `atelier`), press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.

### Option B — Pure Theme `.zip` (Manual / Drag-and-Drop, No Scripts)

If you prefer not to run any installer script:

1. Download **`atelier-v<version>-theme.zip`** from [**GitHub Releases**](https://github.com/j0semvarela/atelier-fb2k/releases/latest) (contains `index.html`, `assets/`, `LICENSE`, and `THIRD_PARTY_LICENSES.txt` at the archive root).
2. Extract its contents into `<profile>\webview-ui\default\` (or `<profile>\webview-ui\atelier\` to keep an existing `default` theme).
3. In foobar2000, enable **WebView2 UI** under **Preferences (`Ctrl + P`) → Display → User Interface Module**. If you extracted to `atelier`, press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.

#### Verify Download Integrity (`SHA256SUMS.txt`)

Releases from `v1.6.0` onward include `SHA256SUMS.txt` alongside `atelier-ui.zip` and `atelier-v<version>-theme.zip`:

```powershell
# Compare against the hash listed in SHA256SUMS.txt
Get-FileHash .\atelier-ui.zip -Algorithm SHA256
Get-FileHash .\atelier-v1.8.0-theme.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

### Option C — CLI / Build From Source (Node.js 20.19+ / 22 LTS)

```powershell
git clone https://github.com/j0semvarela/atelier-fb2k.git
cd atelier-fb2k

# Launch native dark WPF installer (no console window)
.\Install.cmd

# Unattended CLI install (portable target)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 `
  -TargetDir "D:\Portable\foobar2000"

# Portable install + automated foo_ui_webview2 download
powershell -ExecutionPolicy Bypass -File .\Install.ps1 `
  -TargetDir "D:\Portable\foobar2000" `
  -InstallWebView2

# Portable install + offline local .fb2k-component
powershell -ExecutionPolicy Bypass -File .\Install.ps1 `
  -TargetDir "D:\Portable\foobar2000" `
  -ComponentPath "C:\Downloads\foo_ui_webview2.fb2k-component"

# Standard profile install into a named theme slot
powershell -ExecutionPolicy Bypass -File .\Install.ps1 `
  -TargetDir "$env:APPDATA\foobar2000-v2" `
  -ThemeName "atelier"

# Uninstall a single theme slot cleanly (defaults to 'atelier'; close foobar2000 first)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 `
  -TargetDir "D:\Portable\foobar2000" `
  -ThemeName "atelier" `
  -Uninstall
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `←` / `→` | Seek −5s / +5s (or previous/next album in Showcase) |
| `Ctrl+←` / `Ctrl+→` | Previous / Next track |
| `↑` / `↓` | Volume ±2% |
| `M` | Mute / Unmute |
| `Ctrl+F` | Open sidebar & focus library search |
| `1` / `2` / `3` | Switch to Library / Playlists / Now Playing |
| `F11` | Toggle fullscreen |
| `Ctrl+Shift+M` | Open floating Mini-Player |
| `Esc` / Mouse Back | Close modal, album detail, or return to Library |

---

## Development

Requires **Node.js `>=20.19.0`** (CI runs **Node.js 22 LTS** on `windows-latest`).

```powershell
# Install dependencies & run strict QA gates
npm --prefix ui-src ci
npm --prefix ui-src run format:check
npm --prefix ui-src run lint
npm --prefix ui-src run typecheck
npm --prefix ui-src run test:coverage
npm --prefix ui-src run build

# Launch local Vite dev server (offline DEMO_TRACKS, no foobar2000)
npm --prefix ui-src run dev

# Preview the compiled production bundle locally
npm --prefix ui-src run preview

# Build to ./ui-src/dist (or auto-deploy to portable profile)
powershell -ExecutionPolicy Bypass -File .\Build_UI.ps1

# Build directly into a custom foobar2000 profile folder
powershell -ExecutionPolicy Bypass -File .\Build_UI.ps1 `
  -OutDir "$env:APPDATA\foobar2000-v2\webview-ui\atelier"

# Package normalized ZIPs + SHA256SUMS.txt (atelier-ui.zip, dist-release/atelier-v<version>-theme.zip)
powershell -ExecutionPolicy Bypass -File .\Build_UI.ps1 -PackageZip
```

### Project Layout

```text
ui-src/
  src/
    components/     # Views, ErrorBoundary, and feature UI modules
    contexts/       # Lightweight AppActionsContext
    hooks/          # Playback, library, artwork, queue & shortcut hooks
    services/       # SDK bridge, audio engine, signal path & cache
    styles/         # Feature-scoped stylesheets (core via app.css + lazy-split view CSS)
    utils/          # Pure DSP, forensic audit worker, Canvas & PNG export
    __tests__/      # Vitest + RTL unit & integration suites (V8 coverage)
Build_UI.ps1        # Local dev, CI build & pure theme .zip packager
Install.cmd         # Double-click Windows launcher (dark WPF GUI / CLI)
Install.ps1         # Atomic installer & foo_ui_webview2 x64 extractor
scripts/
  InstallGui.ps1    # Native dark WPF installer UI (HiDPI, async runspace)
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for architecture rules, coding standards, and PR guidelines.

---

## Troubleshooting

- **Blank window or WebView2 prompt on launch:** Ensure **Microsoft Edge WebView2 Runtime** (Evergreen x64) is installed and that you are running **foobar2000 v2.x 64-bit** with **`foo_ui_webview2` v2.2.0+** installed under `Preferences → Components`.
- **Theme not listed in WebView2 UI preferences:** Verify `index.html` and `assets/` exist inside `<profile>\webview-ui\default\` or `<profile>\webview-ui\atelier\` (or re-run `Install.cmd` / `Install.ps1 -TargetDir "<your-foobar-folder>"`). If you already had another theme in `default`, press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.
- **WASAPI Exclusive / ASIO reports device in use:** Exclusive output drivers lock the hardware DAC exclusively to foobar2000; close other exclusive audio apps or switch output endpoints from the Audio Console / Output Device popover.
- **Reloading or inspecting the UI:** Press `F5` inside foobar2000 to reload Atelier after rebuilding, or open WebView2 DevTools (`F12` when enabled in `foo_ui_webview2` preferences) to inspect console logs.

---

## Legal Notice, Security & Credits

- **License**: Released under the [MIT License](./LICENSE). Bundled third-party runtime notices are listed in [THIRD_PARTY_LICENSES.txt](./THIRD_PARTY_LICENSES.txt).
- **Security**: See [SECURITY.md](./SECURITY.md) for supported versions and responsible vulnerability reporting.
- **Independence**: Atelier is an independent open-source interface. It is **not affiliated with, endorsed by, or sponsored by** foobar2000 / Peter Pawłowski or any third-party audio hardware or software vendor.
- **No Proprietary Redistribution**: This repository contains **source code only** and does **not** redistribute foobar2000 binaries, third-party encoders, or proprietary DLLs.
- **Artwork & Media in Screenshots**: All album artwork, track titles, and artist names shown in screenshots belong to their respective copyright holders, are displayed solely for illustrative purposes of the user interface, and will be removed promptly upon request.
- **Trademarks**: `foobar2000`, `Windows`, `WebView2`, `ASIO`, `DSD`, and all other product or technology names mentioned are trademarks or registered trademarks of their respective owners.
- **Privacy & Network**: Atelier runs **100% locally and offline** by default, communicating only with your local foobar2000 process via `foo_ui_webview2`. Optional external requests occur strictly under explicit user action: downloading `foo_ui_webview2` from official GitHub Releases during installation (opt-in via the installer checkbox or `-InstallWebView2`), and on-demand synced lyrics lookup against [LRCLIB](https://lrclib.net) when you manually click the online lookup button inside the Lyrics panel (`SyncedLyricsPanel`; sends track title, artist, album, and duration only).
- **Powered by**:
  - **[`foo_ui_webview2`](https://github.com/NereaFantasia/foo_ui_webview2)** (`GPL-3.0-or-later`, optional user-initiated download — never bundled in this repository or release archives)
  - **[`foo-webview-sdk`](https://github.com/NereaFantasia/foo_ui_webview2)** (`MIT`)
  - React (`MIT`), TanStack Virtual (`MIT`), Lucide Icons (`ISC`), and optional on-demand lyrics lookup via [LRCLIB](https://lrclib.net)
