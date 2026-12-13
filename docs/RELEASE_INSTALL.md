# Atelier for foobar2000 — Release Installation Guide

This prebuilt archive contains the compiled **Atelier** WebView2 interface (`index.html` and `assets/`), the double-click Windows launcher (`Install.cmd`), the hardened atomic PowerShell installer (`Install.ps1`), and the MIT `LICENSE`. **Node.js is not required.**

---

## Requirements

- **Windows 10 / 11 (x64)** with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **[foobar2000 v2.x (64-bit)](https://www.foobar2000.org/download)** (standard or portable install).
- **[`foo_ui_webview2` v2.2.0+](https://github.com/NereaFantasia/foo_ui_webview2/releases)** installed in foobar2000 (`Preferences → Components → Install…`).

---

## Method 1 — Double-Click `Install.cmd` (Recommended)

1. Extract `atelier-ui.zip` to a temporary folder (for example, `Downloads\atelier-ui`).
   > Do not extract directly into your target `webview-ui\` folder before running the installer.
2. Double-click **`Install.cmd`**.
   - **Standard foobar2000:** automatically detects `%APPDATA%\foobar2000-v2` and offers it as the default option.
   - **Portable foobar2000:** opens the native Windows folder picker so you can browse to your portable foobar2000 folder with the mouse.
   - **Missing `foo_ui_webview2`:** displays the download link and optionally lets you pick an already-downloaded `.fb2k-component` file to open in foobar2000 for installation.
   - **Smart `default` vs `atelier` selection:**
     - If no `webview-ui\default\index.html` exists yet, Atelier installs into **`default`** so foobar2000 opens directly into Atelier once *WebView2 UI* is enabled.
     - If you already have another theme in `default`, Atelier leaves `default` untouched and installs into **`atelier`**.
3. Activate Atelier inside foobar2000:
   - Open **Preferences (`Ctrl + P`) → Display → User Interface Module** and select **WebView2 UI**, then restart foobar2000.
   - If you already had another theme in `default` (so Atelier installed into `atelier`), press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**, then restart foobar2000 (or press `F5` if already active).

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

# Explicit theme folder name (overrides default/atelier auto-detection)
powershell -ExecutionPolicy Bypass -File .\Install.ps1 -TargetDir "$env:APPDATA\foobar2000-v2" -ThemeName "atelier" -UsePrebuilt
```

---

## Privacy & Troubleshooting

- **100% Local & Offline by Default:** Atelier communicates only with your local foobar2000 process via `foo_ui_webview2`. The sole optional outbound request is on-demand synced lyrics lookup against [LRCLIB](https://lrclib.net), triggered only when you manually click the lookup button inside the Lyrics panel.
- **Blank window or theme not listed:** Verify `foobar2000 v2.x x64`, `foo_ui_webview2 v2.2.0+`, and that `<profile>\webview-ui\default\index.html` (or `atelier\index.html`) and `assets\` exist. If you have multiple themes, press **`Ctrl + P` → Display → WebView2 UI** and select **`atelier`**.
- **Reloading after an upgrade:** Press `F5` inside foobar2000.

---

## Full Documentation & Links

- Repository & Screenshots: https://github.com/j0semvarela/atelier-fb2k
- Changelog: https://github.com/j0semvarela/atelier-fb2k/blob/main/CHANGELOG.md
- Recommended Audiophile Components: https://github.com/j0semvarela/atelier-fb2k/blob/main/AUDIOPHILE_COMPONENTS.md
- Security Policy: https://github.com/j0semvarela/atelier-fb2k/blob/main/SECURITY.md
- Report a Bug: https://github.com/j0semvarela/atelier-fb2k/issues
