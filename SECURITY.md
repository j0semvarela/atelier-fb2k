# Security Policy

## Supported Versions

Security fixes are applied to the latest minor release line of Atelier for foobar2000:

| Version | Supported |
| :--- | :--- |
| `1.3.x` | Yes |
| `< 1.3.0` | No |

## Security Architecture

- **100% Local-First Execution:** Atelier runs locally inside foobar2000's `foo_ui_webview2` host with no telemetry, no analytics, and no remote code loading. The only optional outbound network request is synced lyrics lookup via [LRCLIB](https://lrclib.net) when explicitly enabled in Settings.
- **Hardened Installer (`Install.ps1`):** Installation requires no administrator elevation and validates `-ThemeName` and destination containment inside `webview-ui\` before writing or replacing theme files.
- **No Binary Redistribution:** This repository publishes source code and prebuilt static HTML/CSS/JS bundles only — never foobar2000 executables, native DLLs, or third-party encoders.

## Reporting a Vulnerability

If you discover a security issue (for example, path handling in `Install.ps1`, HTML/XSS injection from crafted audio metadata tags, or unsafe WebView2 host messaging), please **do not** open a public issue.

Instead, report it privately via **GitHub Security Advisories**:
- https://github.com/j0semvarela/atelier-fb2k/security/advisories/new

Please include a clear description, reproduction steps (or sanitized metadata sample), and the Atelier / `foo_ui_webview2` version affected. We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.
