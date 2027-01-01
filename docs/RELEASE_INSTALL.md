# Atelier for foobar2000 — Release Installation Guide

This prebuilt archive contains the compiled **Atelier** WebView2 interface (`index.html` and `assets/`), the double-click native WPF installer (`Install.cmd` + `scripts/InstallGui.ps1`), the hardened atomic PowerShell engine (`Install.ps1`), and the MIT `LICENSE`. **Node.js is not required.**

---

## Requirements

- **Windows 10 / 11 (x64)** with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **[foobar2000 v2.x (64-bit)](https://www.foobar2000.org/download)** (standard or portable install).
- **[`foo_ui_webview2` v2.2.0+](https://github.com/NereaFantasia/foo_ui_webview2/releases)** installed in foobar2000 (`Preferences → Components → Install…`).

---

## Method 1 — Double-Click `Install.cmd` (Recommended)

1. Extract `atelier-ui.zip` to a temporary folder (for example, `Downloads\atelier-ui`).
   > Do not extract directly into your target `webview-ui\` folder before running the installer.
2. Double-click **`Install.cmd`** — launches the native dark **Atelier Installer** window directly (with no lingering console window):
   - **Standard foobar2000:** automatically detects and pre-fills `%APPDATA%\foobar2000-v2`.
   - **Portable foobar2000:** click **Browse...** to locate `foobar2000.exe` (automatically resolves its parent folder) or **Folder...** to choose a profile directory directly.
   - **Live status panel:** instantly shows Portable vs Standard detection (and verifies 64-bit x64), whether `foo_ui_webview2` is already installed, and which theme slot (`default` or `atelier`) will be used.
   - **Automatic `foo_ui_webview2` installation:** if `foo_ui_webview2` is missing, leave **"Download & install latest foo_ui_webview2 from GitHub"** checked (or click **"Use local .fb2k-component..."** for offline installs). The installer extracts the x64 component atomically into `<profile>\user-components-x64\foo_ui_webview2\` (make sure foobar2000 is closed first).
   - **Smart `default` vs `atelier` selection:**
     - If no `webview-ui\default\index.html` exists yet, Atelier installs into **`default`** so foobar2000 opens directly into Atelier once *WebView2 UI* is enabled.
     - If you already have another theme in `default`, Atelier leaves `default` untouched and installs into **`atelier`**.
3. Click **Install Atelier**, then **Launch foobar2000** when finished:
   - Choose **WebView2 UI** when foobar2000 prompts (or open **Preferences (`Ctrl + P`) → Display → User Interface Module → WebView2 UI**).
   - If you already had another theme in `default` (so Atelier installed into `atelier`), press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.

---

## Method 2 — Pure Theme `.zip` (Manual / No Scripts)

If you prefer not to run any script, download **`atelier-v<version>-theme.zip`** from [GitHub Releases](https://github.com/j0semvarela/atelier-fb2k/releases/latest) (it contains only `index.html` and `assets/` at the archive root):

1. Locate your foobar2000 profile folder:
   - Standard install: `%APPDATA%\foobar2000-v2`
   - Portable install: `<foobar2000-folder>\profile`
2. Extract `index.html` and `assets\` into:
   - `<profile>\webview-ui\default\` (if no other WebView2 theme is installed), **or**
   - `<profile>\webview-ui\atelier\` (to preserve an existing `default` theme).
3. In foobar2000, enable **WebView2 UI** under **Preferences (`Ctrl + P`) → Display → User Interface Module**. If you installed into `atelier`, press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**, then restart foobar2000.

---

## Method 3 — Unattended PowerShell CLI

For scripted or portable installs from PowerShell (skips all interactive dialogs and pauses automatically when `-TargetDir` or `-NonInteractive` is passed):

```powershell
# Standard foobar2000 profile (auto-detected)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -UsePrebuilt -NonInteractive

# Portable foobar2000 root folder
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -UsePrebuilt

# Portable foobar2000 + download & extract latest foo_ui_webview2 from GitHub Releases
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -UsePrebuilt -InstallWebView2

# Portable foobar2000 + extract a local .fb2k-component archive offline
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -UsePrebuilt -ComponentPath "C:\Downloads\foo_ui_webview2.fb2k-component"

# Explicit theme folder name (overrides default/atelier auto-detection)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2" -ThemeName "atelier" -UsePrebuilt

# Uninstall a single theme slot cleanly (defaults to 'atelier'; close foobar2000 first)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "D:\Portable\foobar2000" -ThemeName "atelier" -Uninstall
```

### Verify Download Integrity (`SHA256SUMS.txt`)

```powershell
Get-FileHash .\atelier-ui.zip -Algorithm SHA256
Get-FileHash .\atelier-v1.9.0-theme.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

---

## Privacy & Troubleshooting

- **100% Local & Offline-First:** Atelier communicates locally with your foobar2000 process via `foo_ui_webview2` with zero telemetry. Optional outbound requests are limited to: downloading `foo_ui_webview2` from official GitHub Releases during installation (opt-in), checking official `j0semvarela/atelier-fb2k` GitHub Releases for updates under `Settings → Tools & System → Updates` (toggleable, allowlisted HTTPS with `SHA-256` verification), on-demand synced lyrics lookup against [LRCLIB](https://lrclib.net) when clicked, and cached public-domain / CC-licensed Wikimedia portraits and period art thumbnails in Opus Classical Mode.
- **Blank window or theme not listed:** Verify `foobar2000 v2.x x64`, `foo_ui_webview2 v2.2.0+`, and that `<profile>\webview-ui\default\index.html` (or `atelier\index.html`) and `assets\` exist. If you have multiple themes, press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.
- **Reloading after an upgrade:** Press `F5` inside foobar2000.

---

## Full Documentation & Links

- Repository & Screenshots: https://github.com/j0semvarela/atelier-fb2k
- Changelog: https://github.com/j0semvarela/atelier-fb2k/blob/main/CHANGELOG.md
- Recommended Audiophile Components: https://github.com/j0semvarela/atelier-fb2k/blob/main/AUDIOPHILE_COMPONENTS.md
- Security Policy: https://github.com/j0semvarela/atelier-fb2k/blob/main/SECURITY.md
- Report a Bug: https://github.com/j0semvarela/atelier-fb2k/issues
