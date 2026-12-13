# Atelier for foobar2000 — Release Installation Guide

This prebuilt archive contains the compiled **Atelier** WebView2 interface (`index.html` and `assets/`), the hardened PowerShell installer (`Install.ps1`), and the MIT `LICENSE`. **Node.js is not required.**

---

## Requirements

- **Windows 10 / 11 (x64)** with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **[foobar2000 v2.x (64-bit)](https://www.foobar2000.org/download)** (standard or portable install).
- **[`foo_ui_webview2` v2.2.0+](https://github.com/NereaFantasia/foo_ui_webview2/releases)** installed in foobar2000 (`Preferences → Components → Install…`).

---

## Quick Install (Recommended)

1. Extract `atelier-ui.zip` to a temporary folder (for example, `Downloads\atelier-ui`).
   > Do not extract directly into your target `webview-ui\atelier` folder before running `Install.ps1`.
2. Open PowerShell in the extracted folder and run:

   **Standard foobar2000 installation** (auto-detects `%APPDATA%\foobar2000-v2`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\Install.ps1 -UsePrebuilt
   ```

   **Portable foobar2000 installation** (pass the portable root folder containing `portable_mode_enabled` or `profile\`):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -UsePrebuilt
   ```

   **Custom profile or `webview-ui` directory:**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2" -UsePrebuilt
   ```

3. Activate Atelier inside foobar2000:
   - Open **Preferences → Display → User Interface Module** and select **WebView2 UI**.
   - Open **Preferences → Display → WebView2 UI** and select theme folder **`atelier`**.
   - Restart foobar2000 (or press `F5` if WebView2 UI is already active).

---

## Manual Installation

If you prefer not to run PowerShell:

1. Locate your foobar2000 profile folder:
   - Standard install: `%APPDATA%\foobar2000-v2`
   - Portable install: `<foobar2000-folder>\profile`
2. Create `webview-ui\atelier\` inside the profile folder.
3. Copy `index.html` and the entire `assets\` folder from this archive into `webview-ui\atelier\`.
4. Select **`atelier`** in **Preferences → Display → WebView2 UI** and restart foobar2000.

---

## Privacy & Troubleshooting

- **100% Local & Offline by Default:** Atelier communicates only with your local foobar2000 process via `foo_ui_webview2`. The sole optional outbound request is on-demand synced lyrics lookup against [LRCLIB](https://lrclib.net), triggered only when you manually click the lookup button inside the Lyrics panel.
- **Blank window or theme not listed:** Verify `foobar2000 v2.x x64`, `foo_ui_webview2 v2.2.0+`, and that `<profile>\webview-ui\atelier\index.html` and `assets\` exist.
- **Reloading after an upgrade:** Press `F5` inside foobar2000.

---

## Full Documentation & Links

- Repository & Screenshots: https://github.com/j0semvarela/atelier-fb2k
- Changelog: https://github.com/j0semvarela/atelier-fb2k/blob/main/CHANGELOG.md
- Recommended Audiophile Components: https://github.com/j0semvarela/atelier-fb2k/blob/main/AUDIOPHILE_COMPONENTS.md
- Security Policy: https://github.com/j0semvarela/atelier-fb2k/blob/main/SECURITY.md
- Report a Bug: https://github.com/j0semvarela/atelier-fb2k/issues
