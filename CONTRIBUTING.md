# Contributing to Atelier

Contributions, bug reports, DSP refinements, and UI polish are welcome.

## Local Setup

1. Install **Node.js `>=20.19.0`** (CI runs **Node.js 22 LTS**, matching `ui-src/package.json` `engines`).
2. Install frontend dependencies:
   ```powershell
   npm --prefix ui-src ci
   ```
3. Run the full verification gate before opening a Pull Request:
   ```powershell
   npm --prefix ui-src run format:check
   npm --prefix ui-src run lint
   npm --prefix ui-src run typecheck
   npm --prefix ui-src run test:coverage
   npm --prefix ui-src run build
   ```

## Architecture & Code Guidelines

- **Visual language:** Keep surfaces in Atelier's single **monochrome dark-cinema** language (`liquid-dark`) with restrained monochrome accents, crisp typography, and calibrated WCAG AA smoked-glass (`backdrop-filter`) overlays that provide complete `prefers-reduced-transparency: reduce` solid fallbacks.
- **Formatting & EditorConfig:** Run Prettier (`npm --prefix ui-src run format:check`) across `src/**/*.{ts,tsx,css}` and config files. Follow `.editorconfig` (UTF-8, LF line endings, 2-space indentation for web files, 4-space for `.ps1`; `Install.cmd` requires CRLF).
- **Strict TypeScript & Hooks:** Zero `any` in production code, zero floating promises, and zero `react-hooks/exhaustive-deps` violations (enforced as errors by ESLint `--max-warnings 0`).
- **Pure DSP & Worker boundary:** Keep DSP primitives (`audioDsp.ts`) and forensic classification (`hiresAuditCore.ts`) completely free of DOM and `foo-webview-sdk` imports so they run cleanly both inside the Web Worker (`hiresAudit.worker.ts`) and in deterministic Vitest suites.
- **IPC & Testing:** Prefer pure state derivation over repeated C++ IPC polling; place Vitest + React Testing Library tests under `ui-src/src/__tests__/` using `helpers/mockFbSdk.ts` for host-integrated services. All per-file V8 coverage thresholds in `ui-src/vitest.config.ts` must pass.
- **Installer & PowerShell 5.1 CI:** Changes to `Install.ps1`, `scripts/InstallGui.ps1`, `Install.cmd`, or `Build_UI.ps1` must parse cleanly under Windows PowerShell 5.1 and pass the automated smoke tests in `.github/workflows/ci.yml` (including ZIP normalization and `SHA256SUMS.txt` verification).
- **No proprietary files:** Never commit foobar2000 binaries, user profiles, encoder executables/DLLs, or personal file paths.
