<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/brand/header-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/brand/header-light.svg" />
  <img src="./docs/brand/header-dark.svg" alt="Atelier — Monochrome WebView2 Interface for foobar2000 v2 (x64)" width="880" />
</picture>

<br/>

[![CI](https://img.shields.io/github/actions/workflow/status/j0semvarela/atelier-fb2k/ci.yml?branch=main&style=flat-square&label=CI&labelColor=09090b)](https://github.com/j0semvarela/atelier-fb2k/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/j0semvarela/atelier-fb2k?style=flat-square&label=release&color=18181b&labelColor=09090b)](https://github.com/j0semvarela/atelier-fb2k/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat-square&labelColor=09090b)](./LICENSE)
[![foobar2000](https://img.shields.io/badge/foobar2000-v2.x%20x64-18181b?style=flat-square&labelColor=09090b)](https://www.foobar2000.org/download)
[![foo_ui_webview2](https://img.shields.io/badge/foo__ui__webview2-2.2%2B-18181b?style=flat-square&labelColor=09090b)](https://github.com/NereaFantasia/foo_ui_webview2)

<br/>

Built with **React 19**, **TypeScript**, and [`foo_ui_webview2`](https://github.com/NereaFantasia/foo_ui_webview2) for large local lossless libraries —<br/>
combining Swiss editorial typography, a dedicated **Opus Classical Mode**, artwork-calibrated dark atmosphere, and off-main-thread forensic audio inspection.

[Screenshots](#screenshots) · [Highlights](#highlights) · [Installation](#installation) · [Shortcuts](#keyboard-shortcuts) · [Development](#development) · [Changelog](./CHANGELOG.md)

<br/>

![Atelier — Monochrome Dark Now Playing (Espresso Olive, 24-bit/96 kHz)](./docs/screenshots/now-playing-1.webp)

<table>
  <tr>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-5.webp" alt="Atelier — Now Playing (Deep Crimson)" />
      <br/>
      <sub><em>Deep Crimson</em></sub>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-4.webp" alt="Atelier — Now Playing (Cobalt Mist)" />
      <br/>
      <sub><em>Cobalt Mist</em></sub>
    </td>
    <td width="33.3%" align="center">
      <img src="./docs/screenshots/now-playing-6.webp" alt="Atelier — Now Playing (Monochrome Studio)" />
      <br/>
      <sub><em>Monochrome Studio</em></sub>
    </td>
  </tr>
</table>

<sub><strong>Artwork-Calibrated Dark Atmosphere</strong> — Every album dynamically recalibrates ambient luminance, color temperature, and subtle micro-grain. Click any screenshot to inspect at full resolution.</sub>

<br/><br/>

<table>
  <tr>
    <td width="25%" align="center"><strong>100% Local</strong><br/><sub>Zero telemetry · Offline by default</sub></td>
    <td width="25%" align="center"><strong>Bit-Perfect DAC</strong><br/><sub>Zero-plugin WASAPI Exclusive</sub></td>
    <td width="25%" align="center"><strong>Web Worker DSP</strong><br/><sub>60 fps PCHIP FFT &amp; audit lab</sub></td>
    <td width="25%" align="center"><strong>1-Click Setup</strong><br/><sub>Native dark WPF installer</sub></td>
  </tr>
</table>

</div>

---

## Screenshots

### Editorial Library & Adaptive Hero

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/rediscover-hero.webp" alt="Atelier — Editorial Library (Rediscover Hero)" />
      <br/>
      <sub><strong>Rediscover Hero</strong> — Artwork-calibrated ambient wash, contained <em>Recently Added</em> rail with dynamic alpha fades, and minimalist smoked-glass <code>PlayerBar</code></sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/now-playing-hero.webp" alt="Atelier — Editorial Library (Now Playing Hero)" />
      <br/>
      <sub><strong>Now Playing Hero</strong> — Live deep-crimson ambient backdrop synchronized to the active track with dual-sided rail fades</sub>
    </td>
  </tr>
</table>

### Editorial Album Detail

<div align="center">

![Atelier — Editorial Album Detail View](./docs/screenshots/album.webp)

<sub><strong>Editorial Album Detail</strong> — Artwork-tinted header, lossless tracklist badges, inline explicit markers &amp; minimalist smoked-glass <code>PlayerBar</code></sub>

</div>

### Docked Audio Console — Signal Path & Live Spectrum

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/console-signal-path.webp" alt="Atelier — Monochrome DAC Signal Path & 8s Dynamics" />
      <br/>
      <sub><strong>Monochrome DAC Signal Path</strong> — Bit-Perfect <code>24-bit/192 kHz</code> telemetry, horizontal bus (<code>SRC → OUT</code>), Swiss grid matrix, WASAPI Exclusive &amp; 8 s stereo dynamics</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/console-spectrum.webp" alt="Atelier — Album Detail & Live PCHIP Monotonic FFT Spectrum" />
      <br/>
      <sub><strong>Live Studio Spectrum</strong> — Single-Source Post-DSP · Pre-RG / Pre-Vol PCHIP monotonic FFT (<code>24-bit/96 kHz</code>), EBU R128 LUFS, 4× / 2× True Peak &amp; PSR (3 s)</sub>
    </td>
  </tr>
</table>

### Synced Lyrics & 3D Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/synced-lyrics.webp" alt="Atelier — Now Playing with Frameless Synced Lyrics" />
      <br/>
      <sub><strong>Frameless Synced Lyrics</strong> — Veil-free real-time active-line focus, embedded/sidecar <code>.lrc</code> &amp; optional LRCLIB lookup</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/showcase.webp" alt="Atelier — 3D Perspective Album Showcase" />
      <br/>
      <sub><strong>3D Album Showcase</strong> — Perspective cover-flow browsing with drag scrubbing and A–Z index rail</sub>
    </td>
  </tr>
</table>

### Dual-Mode Floating Mini-Player

<table>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="./docs/screenshots/mini-player-1.webp" width="440" alt="Atelier — Floating Mini-Player (Cinema Pill)" />
      <br/><br/>
      <sub><strong>Cinema Pill (<code>Ctrl+Shift+M</code>)</strong> — Compact always-on-top bar with live mute toggle &amp; lossless quality readout</sub>
    </td>
    <td width="42%" align="center" valign="middle">
      <img src="./docs/screenshots/mini-player-2.webp" width="210" alt="Atelier — Floating Mini-Player (Album Jewel)" />
      <br/><br/>
      <sub><strong>Album Jewel</strong> — Square artwork-first floating window with toggleable resting metadata overlay</sub>
    </td>
  </tr>
</table>

### Forensic Spectral Audit Lab

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/audit-frequency-response.webp" alt="Atelier — Forensic Spectral Audit (Frequency Response)" />
      <br/>
      <sub><strong>Frequency Response &amp; Spectral Profile Dossier</strong> — Adaptive 8192-pt Blackman-Harris FFT (<code>24-bit/96 kHz</code>), <code>35.1 kHz</code> ceiling, narrowband tone exclusion, <code>24-bit</code> Bit-Plane Occupancy &amp; Octave Distribution</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/audit-thermal-spectrogram.webp" alt="Atelier — Forensic Spectral Audit (Thermal Spectrogram)" />
      <br/>
      <sub><strong>Thermal Spectrogram Lab</strong> — Off-main-thread Web Worker Full-Track waterfall with <code>22.05 kHz</code> CD Limit, ceiling markers &amp; 2D crosshair inspection</sub>
    </td>
  </tr>
</table>

---

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Opus Classical Mode</strong>
      <br/>
      Dedicated classical listening mode via the dual <code>Atelier / Opus</code> wordmark switcher with hybrid folder/metadata partitioning, transparent top-bar navigation (<em>Explore · Composers · Works · Albums</em>), gapless <em>Play Work</em> (auto-pausing shuffle), B&amp;W composer portraits, Box Sets, PDF Booklets, and bundled offline <em>Newsreader</em> + <em>Source Sans 3</em> typography.
    </td>
    <td width="50%" valign="top">
      <strong>In-App Updates (GitHub Releases)</strong>
      <br/>
      Built-in release checker under <em>Settings → Tools &amp; System → Updates</em> with 6-hour caching, allowlisted HTTPS verification, direct <code>.zip</code> theme download, verified <code>SHA-256</code> PowerShell updater helper, and native atomic updates when running from a local WebView2 theme folder.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Monochrome Dark &amp; Smoked Glass</strong>
      <br/>
      Consolidated monochrome theme (<code>liquid-dark</code>) with WCAG AA smoked-glass overlays across <code>PlayerBar</code>, popovers, menus, and modals — plus complete <code>prefers-reduced-transparency</code> fallbacks.
    </td>
    <td width="50%" valign="top">
      <strong>Editorial Library &amp; 3D Showcase</strong>
      <br/>
      Transparent <code>Sidebar</code> with top search and integrated <em>Playlists</em>, adaptive hero wash, dynamic-fade <em>Recently Added</em> rail, virtualized album grid, <code>32×32</code> WebP cache, and 3D perspective <em>Showcase</em>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Now Playing &amp; Minimalist Player Bar</strong>
      <br/>
      Independent seekbar modes (<em>Minimal</em> in <code>PlayerBar</code>, 600-pt RMS <em>Waveform</em> in <em>Now Playing</em>), inline expandable volume with <code>0.00 dB</code> lock, classical composer/work/movement hierarchy, frameless synced <code>.lrc</code> / <a href="https://lrclib.net">LRCLIB</a> lyrics, and full-res lightbox.
    </td>
    <td width="50%" valign="top">
      <strong>Monochrome DAC Audio Console</strong>
      <br/>
      Docked <em>Signal / Engine / Spectrum</em> console: horizontal-bus DAC schematic, 2×2 Swiss grid, symmetrical <strong>8 s dynamics</strong>, <strong>Safe DSP A/B</strong>, <em>Restore Bit-Perfect</em>, and live <strong>PCHIP FFT</strong> with LUFS, True Peak &amp; PSR.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Forensic Spectral Audit Lab</strong>
      <br/>
      Off-main-thread <strong>Web Worker</strong> PCM auditor with <strong>Spectral Profile</strong>, <strong>4× / 2× True Peak</strong>, BS.1770-4 LUFS/LRA, TT-DR, <strong>PCM Bit-Plane Occupancy</strong>, thermal waterfall, and <code>1600×900</code> PNG export.
    </td>
    <td width="50%" valign="top">
      <strong>Fluid Motion &amp; Code-Split Startup</strong>
      <br/>
      Damped-spring MSD scrolling across all views, tactile spring transport choreography, GPU-only presence transitions, and lazy-split JS/CSS views keeping Opus UI completely off the Standard-mode startup critical path.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Dual-Mode Floating Mini-Player</strong>
      <br/>
      DPI-aware <em>Cinema Pill</em> and square <em>Album Jewel</em> windows (<code>Ctrl+Shift+M</code>) with compact mute toggle, lossless quality readout, and toggleable resting metadata.
    </td>
    <td width="50%" valign="top">
      <strong>Playlists, Tag Editor &amp; Reliability</strong>
      <br/>
      2×2 mosaic covers, smart autoplaylists with <code>contentVersion</code> guards, hardened multi-value Tag Editor, <em>Group as Work</em> classical batch tagger, atomic cache clearing, diagnostic log export, Error Boundaries, and native foobar2000 menus.
    </td>
  </tr>
</table>

<details>
<summary>Opus Classical Mode — Editorial Architecture &amp; Repertoire Engine</summary>

- **Zero-Duplication Hybrid Partitioning:** Separates classical repertoire from your standard library using configurable folder roots, genre rules, exclusions, priority (`Folders first` / `Metadata first`), and `%ATELIER_MODE%` overrides in `Settings → Opus` — without duplicating files or altering your foobar2000 library. Switching `Atelier / Opus` keeps active playback, `playbackClock`, and the queue completely uninterrupted.
- **Musicological Normalizer &amp; Dictionaries:** Resolves 253 canonical composers (with multilingual aliases, lifespans, nationalities, and historical eras), conductor and soloist/instrument roles, catalog numbers (`BWV`, `K.`, `Op.`, `Hob.`, `D.`, `RV`, `S.`, `WoO`, `TWV`, `Sz.`, `L.`, `Wq.`), multi-movement work hierarchies, and arrangement/editorial notes directly from standard audio tags.
- **Dedicated Top-Bar Listening Room (`Explore · Composers · Works · Albums`):** Unmounts the left sidebar for a wide editorial canvas with Album-based Hero, populated Periods &amp; Forms postcards, *Recently Added Albums*, *Composer in Focus*, *Hi-Res Masterworks*, *By Scale*, *By Listening Time*, *Compare Interpretations*, historical B&amp;W composer portraits (public-domain / CC-verified only; local monograms for living composers), Catalog/Gallery Works views, unified Work Detail with gapless *Play Work* (auto-pausing shuffle), collapsible multi-disc Box Sets, *Group as Work* batch tagger, and sidecar PDF *Booklet / Notes* launcher.
- **Faceted Multilingual Search:** Instant client-side search across composers, works, recordings, performers, and albums with multilingual genre/form synonyms (e.g. *sinfonía / symphonie / symphony*, *cuarteto / quartet*, *sonata*, catalog numbers, and diacritic-insensitive matching).

</details>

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

<details>
<summary>Verify Download Integrity (<code>SHA256SUMS.txt</code>)</summary>

Releases from `v1.6.0` onward include `SHA256SUMS.txt` alongside `atelier-ui.zip` and `atelier-v<version>-theme.zip`:

```powershell
# Compare against the hash listed in SHA256SUMS.txt
Get-FileHash .\atelier-ui.zip -Algorithm SHA256
Get-FileHash .\atelier-v1.9.0-theme.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

</details>

<details>
<summary>Option C — Unattended CLI &amp; Build From Source (PowerShell / Node.js 20.19+)</summary>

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

</details>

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

<details>
<summary>Project Layout</summary>

```text
ui-src/
  src/
    classical/      # Opus hybrid partitioner, normalizer, dictionaries, index & search
    components/     # Views, Opus classical views, ErrorBoundary, and feature UI modules
    contexts/       # Lightweight AppActionsContext
    hooks/          # Playback, library, artwork, queue, updates & shortcut hooks
    services/       # SDK bridge, audio engine, signal path, updater & cache
    styles/         # Feature-scoped stylesheets (core via app.css + lazy-split view CSS)
    utils/          # Pure DSP, forensic audit worker, Canvas & PNG export
    __tests__/      # Vitest + RTL unit & integration suites (V8 coverage)
Build_UI.ps1        # Local dev, CI build & pure theme .zip packager
Install.cmd         # Double-click Windows launcher (dark WPF GUI / CLI)
Install.ps1         # Atomic installer & foo_ui_webview2 x64 extractor
scripts/
  InstallGui.ps1    # Native dark WPF installer UI (HiDPI, async runspace)
```

</details>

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
- **Privacy & Network**: Atelier runs **100% locally and offline-first** with zero telemetry, communicating locally with your foobar2000 process via `foo_ui_webview2`. Optional outbound requests are limited to: downloading `foo_ui_webview2` from official GitHub Releases during installation (opt-in via the installer checkbox or `-InstallWebView2`), checking official `j0semvarela/atelier-fb2k` GitHub Releases for updates under `Settings → Tools & System → Updates` (toggleable startup check cached for 6 hours, allowlisted HTTPS with `SHA-256` verification), on-demand synced lyrics lookup against [LRCLIB](https://lrclib.net) when you manually click the online lookup button inside `SyncedLyricsPanel` (sends track title, artist, album, and duration only), and cached public-domain / CC-licensed Wikimedia thumbnail fetches for historical composers and period cards in Opus Classical Mode.
- **Powered by**:
  - **[`foo_ui_webview2`](https://github.com/NereaFantasia/foo_ui_webview2)** (`GPL-3.0-or-later`, optional user-initiated download — never bundled in this repository or release archives)
  - **[`foo-webview-sdk`](https://github.com/NereaFantasia/foo_ui_webview2)** (`MIT`)
  - React (`MIT`), TanStack Virtual (`MIT`), Lucide Icons (`ISC`), bundled offline `Newsreader` &amp; `Source Sans 3` fonts (`OFL-1.1`), and optional on-demand lyrics lookup via [LRCLIB](https://lrclib.net)

---

<div align="center">
  <sub><strong>Atelier for foobar2000</strong> · Crafted for lossless listening · <a href="./LICENSE">MIT License</a></sub>
</div>
