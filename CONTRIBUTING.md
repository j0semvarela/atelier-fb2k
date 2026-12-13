# Contributing to Atelier

Contributions, bug reports, DSP refinements, and UI polish are welcome.

## Local Setup

1. Install **Node.js 20.19+ / 22 LTS** (matching CI and `ui-src/package.json` `engines`).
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

- **Visual language:** Keep surfaces **dark-cinema matte** with restrained monochrome/warm-gold accents and crisp typography (avoid frosted-glass blur overlays).
- **Strict TypeScript & Hooks:** Zero `any` in production code, zero floating promises, and zero `react-hooks/exhaustive-deps` violations (enforced as errors by ESLint).
- **Pure DSP & Worker boundary:** Keep DSP primitives (`audioDsp.ts`) and forensic classification (`hiresAuditCore.ts`) completely free of DOM and `foo-webview-sdk` imports so they run cleanly both inside the Web Worker (`hiresAudit.worker.ts`) and in deterministic Vitest suites.
- **IPC & Testing:** Prefer pure state derivation over repeated C++ IPC polling; place Vitest tests under `ui-src/src/__tests__/` using `helpers/mockFbSdk.ts` for host-integrated services.
- **No proprietary files:** Never commit foobar2000 binaries, user profiles, encoder executables/DLLs, or personal file paths.
