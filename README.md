# Atelier for foobar2000

[![CI & Release](https://github.com/j0semvarela/atelier-fb2k/actions/workflows/ci.yml/badge.svg)](https://github.com/j0semvarela/atelier-fb2k/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/j0semvarela/atelier-fb2k?label=release&color=222228)](https://github.com/j0semvarela/atelier-fb2k/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-222228.svg)](./LICENSE)
[![foobar2000](https://img.shields.io/badge/foobar2000-v2.x%20x64-222228.svg)](https://www.foobar2000.org/download)
[![foo_ui_webview2](https://img.shields.io/badge/foo__ui__webview2-2.2%2B-222228.svg)](https://github.com/NereaFantasia/foo_ui_webview2)

A dark-cinema matte WebView2 user interface for **foobar2000 v2.x (x64)** built with React 19, TypeScript, and [`foo_ui_webview2`](https://github.com/NereaFantasia/foo_ui_webview2).

Designed for large local lossless libraries with an emphasis on typography, dark artwork-calibrated atmosphere, and studio-grade audio inspection tools.

![Atelier — Dark-Cinema Now Playing](./docs/screenshots/now-playing.png)

---

## Screenshots

### Editorial Library & Recently Added
![Atelier — Library View](./docs/screenshots/library.png)

### Album Detail
![Atelier — Album Detail](./docs/screenshots/album.png)

### Spectral Audit & Mastering Lab
![Atelier — Spectral Audit](./docs/screenshots/studio.png)

---

## Highlights

- **Editorial Library & 3D Showcase** — Full-bleed *Rediscover / Now Playing* hero, *Recently Added* cinema shelf, virtualized album grid (scales smoothly across thousands of albums), *Pure Art* hover mode, synchronized cover & metadata hover spotlight, zero-flicker 3-tier HiDPI artwork pipeline, and a 3D perspective *Showcase* view with drag scrubbing and A–Z jumping.
- **Dark-Cinema Now Playing** — Luminance-calibrated blurred artwork backdrop with micro-grain, frameless synced `.lrc` lyrics (embedded tags, sidecar files, and optional [LRCLIB](https://lrclib.net) lookup), virtualized *Playing Next* queue, Zen idle mode, and full-resolution artwork/booklet lightbox.
- **Docked Audio Console (Signal Path, Engine & Spectrum)** — Atmospheric side console with an 8-stage real-time signal chain inspection (*Source → Core/DSD → ReplayGain → DSP → Volume → Bit-Depth → Transport → Output Endpoint*), live 60 fps stereo `L/R` output meter, 1-click *Restore Bit-Perfect* lock, live ReplayGain/DSP/buffer/output switching, and a silky Bezier FFT spectrum with EBU R128 LUFS, True Peak, and Crest Factor.
- **Forensic Spectral Audit Lab** — Zero-copy stereo PCM auditor powered by a 4096-pt 4-term Blackman-Harris FFT (`-92 dB` sidelobes), ITU-R BS.1770-4 4× oversampled polyphase FIR True Peak, AES17 block-based TT-DR, Effective Bit Depth detection (active 24-bit vs. 16/20-bit zero-padded), brickwall/upsampling/DSD noise-shaping & spurious hardware-tone classification, studio-calibrated 5-band Tonal Balance, `Quick (5 Passages)` & `Full Track` scan modes with LRU caching, `Lin / Log` scales, `Silver / Thermal` spectrograms with 2D crosshair inspection, and 1-click `1600×900` PNG forensic report export.
- **Dual-Mode Floating Mini-Player** — DPI-aware *Cinema Pill* and square *Album Jewel* popup modes (`Ctrl+Shift+M`).
- **Unified Playlists & Album Detail** — 2×2 mosaic covers, smart autoplaylists, track reordering, inline metadata/tag editor, and native foobar2000 context menus (Convert, Properties, File Operations).

See [CHANGELOG.md](./CHANGELOG.md) for full release history.

---

## Requirements

- **Windows 10 / 11 (x64)** with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **[foobar2000 v2.x (64-bit)](https://www.foobar2000.org/download)** (standard or portable install).
- **[`foo_ui_webview2` v2.2.0+](https://github.com/NereaFantasia/foo_ui_webview2/releases)** installed in foobar2000 (`Preferences → Components → Install…`).
- *(Optional)* See [AUDIOPHILE_COMPONENTS.md](./AUDIOPHILE_COMPONENTS.md) for recommended x64 DSP/output components (ASIO, SACD/DSD, SoX Resampler, Convolver, Playback Statistics).

---

## Installation

### Option A — Prebuilt Release (No Node.js required)

1. Download the latest `atelier-ui.zip` from **GitHub Releases** and extract it.
2. Run the included installer in PowerShell (auto-detects standard `%APPDATA%\foobar2000-v2` installs):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\Install.ps1
   ```
   For a **portable** foobar2000 install, pass its folder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000"
   ```
3. In foobar2000:
   - Open **Preferences → Display → User Interface Module** and select **WebView2 UI**.
   - Open **Preferences → Display → WebView2 UI** and choose **`atelier`**.
   - Restart foobar2000.

### Option B — Build & Install From Source (Node.js 20.19+ / 22 LTS)

```powershell
git clone https://github.com/j0semvarela/atelier-fb2k.git
cd atelier-fb2k
powershell -ExecutionPolicy Bypass -File .\Install.ps1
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

```powershell
# Install dependencies & run unit tests / lint
npm --prefix ui-src install
npm --prefix ui-src run lint
npm --prefix ui-src run test:coverage

# TypeScript strict check
npm --prefix ui-src run typecheck

# Build to ./ui-src/dist (or auto-deploy if ./foobar2000-portable/profile exists)
powershell -ExecutionPolicy Bypass -File .\Build_UI.ps1

# Build directly into a custom foobar2000 profile folder
powershell -ExecutionPolicy Bypass -File .\Build_UI.ps1 -OutDir "$env:APPDATA\foobar2000-v2\webview-ui\atelier"
```

### Project Layout

```text
ui-src/
  src/
    components/       # Views & modular feature folders (library/, now-playing/, playlists/, signal-path/)
    contexts/         # Lightweight AppActionsContext
    hooks/            # Playback, library, artwork, queue, shortcuts, drag-and-drop hooks
    services/         # SDK actions, audio engine, signal path, playback clock, preferences, IndexedDB cache
    styles/           # Feature-scoped stylesheets bundled via app.css
    utils/            # Formatting, library queries, sidebar taxonomy, DSP primitives, forensic audit, Canvas 2D & PNG export
    __tests__/        # Vitest unit & mocked-SDK integration suites
Build_UI.ps1          # Local dev / CI build helper
Install.ps1           # Universal 1-command installer for standard & portable foobar2000
```

---

## Troubleshooting

- **Blank window or WebView2 prompt on launch:** Ensure **Microsoft Edge WebView2 Runtime** (Evergreen x64) is installed and that you are running **foobar2000 v2.x 64-bit** with **`foo_ui_webview2` v2.2.0+** installed under `Preferences → Components`.
- **Theme not listed in WebView2 UI preferences:** Verify `atelier/index.html` and `atelier/assets/` exist inside `<profile>\webview-ui\atelier\` (or re-run `Install.ps1 -TargetDir "<your-foobar-folder>"`).
- **WASAPI Exclusive / ASIO reports device in use:** Exclusive output drivers lock the hardware DAC exclusively to foobar2000; close other exclusive audio apps or switch output endpoints from the Audio Console / Output Device popover.
- **Reloading or inspecting the UI:** Press `F5` inside foobar2000 to reload Atelier after rebuilding, or open WebView2 DevTools (`F12` when enabled in `foo_ui_webview2` preferences) to inspect console logs.

---

## Legal Notice & Credits

- **License**: Released under the [MIT License](./LICENSE).
- **Independence**: Atelier is an independent open-source interface. It is **not affiliated with, endorsed by, or sponsored by** foobar2000 / Peter Pawłowski or any third-party audio hardware or software vendor.
- **No Proprietary Redistribution**: This repository contains **source code only** and does **not** redistribute foobar2000 binaries, third-party encoders, or proprietary DLLs.
- **Privacy & Network**: Atelier runs **100% locally and offline** by default, communicating only with your local foobar2000 process via `foo_ui_webview2`. The sole optional external request is synced lyrics lookup against [LRCLIB](https://lrclib.net) when online lyrics are enabled in Settings (sends track title, artist, album, and duration only).
- **Powered by**: [`foo_ui_webview2` / `foo-webview-sdk`](https://github.com/NereaFantasia/foo_ui_webview2) (MIT), React (MIT), TanStack Virtual (MIT), Lucide Icons (ISC), and optional lyrics lookup via [LRCLIB](https://lrclib.net).
