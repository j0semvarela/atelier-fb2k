# Security Policy

## Supported Versions

Security fixes are applied to the latest minor release line of Atelier for foobar2000:

| Version | Supported |
| :--- | :--- |
| `1.9.x` | Yes |
| `< 1.9.0` | No |

## Security Architecture

- **100% Local-First Execution:** Atelier runs locally inside foobar2000's `foo_ui_webview2` host with no telemetry, no analytics, and no remote code loading. Optional outbound requests are strictly constrained:
  - **In-App Update Check (`Settings → Tools & System → Updates`):** Queries the official `j0semvarela/atelier-fb2k` GitHub Releases API (toggleable startup check cached for 6 hours, or on-demand), enforces a strict HTTPS allowlist (`github.com/j0semvarela/atelier-fb2k/`, `objects.githubusercontent.com/`, `release-assets.githubusercontent.com/`), strips release highlights to plain text (zero raw HTML rendering), and requires verified `SHA-256` digests from `SHA256SUMS.txt` before native theme updates or generated PowerShell updater commands.
  - **Synced Lyrics Lookup (`SyncedLyricsPanel`):** Triggered strictly on demand when you manually click the online lookup button against [LRCLIB](https://lrclib.net).
  - **Opus Composer Portraits & Period Art:** Optional cached thumbnail fetches from Wikimedia / Wikipedia restricted to verified public-domain / CC-licensed historical works (strictly skipped for living or post-1955 composers, which render local typographic monograms only).
- **Hardened Installer & Integrity Verification (`Install.ps1`, `Build_UI.ps1`):** Installation requires no administrator elevation, validates `-ThemeName` (including Windows reserved names), profile directory markers, reparse points, and destination containment inside `webview-ui\`, blocks self-destructive installs, strips `ReadOnly` attributes safely during cleanup, and deploys via sibling staging + atomic swap with rollback (including component rollback on theme failure). Optional `foo_ui_webview2` downloads verify the SHA-256 digest when published by the GitHub Releases API, validate 64-bit x64 PE signatures (`0x8664`) on both `foobar2000.exe` and `foo_ui_webview2.dll` (rejecting x86 `0x014C`), and block Zip Slip path traversal. Official release archives (`atelier-ui.zip` and `atelier-v<version>-theme.zip`) ship with `SHA256SUMS.txt` for independent verification.
- **No Binary Redistribution:** This repository publishes source code and prebuilt static HTML/CSS/JS bundles only — never foobar2000 executables, native DLLs, or third-party encoders.

## Reporting a Vulnerability

If you discover a security issue (for example, path handling in `Install.ps1`, HTML/XSS injection from crafted audio metadata tags, or unsafe WebView2 host messaging), please **do not** open a public issue.

Instead, report it privately via **GitHub Security Advisories**:
- https://github.com/j0semvarela/atelier-fb2k/security/advisories/new

Please include a clear description, reproduction steps (or sanitized metadata sample), and the Atelier / `foo_ui_webview2` version affected. We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.
