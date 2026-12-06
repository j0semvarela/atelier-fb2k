# Contributing to Atelier

Contributions, bug reports, and UI refinements are welcome.

## Local Setup

1. Install **Node.js 18+**.
2. Install frontend dependencies:
   ```powershell
   npm --prefix ui-src install
   ```
3. Run checks before opening a Pull Request:
   ```powershell
   npm --prefix ui-src run typecheck
   npm --prefix ui-src run test
   npm --prefix ui-src run build
   ```

## Guidelines

- Keep the visual language consistent: **dark-cinema matte** surfaces, restrained monochrome/warm-gold accents, and crisp typography without frosted-glass overlays.
- Keep components focused and place reusable pure logic under `ui-src/src/utils/` with Vitest tests in `ui-src/src/__tests__/`.
- Never commit foobar2000 binaries, user profiles, encoder executables/DLLs, or personal file paths.
