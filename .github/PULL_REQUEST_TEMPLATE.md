## Summary
Brief overview of the changes and why they are needed.

## Verification Checklist
- [ ] `npm --prefix ui-src ci` installs cleanly without modifying `package-lock.json`
- [ ] `npm --prefix ui-src run format:check` passes with 0 formatting diffs
- [ ] `npm --prefix ui-src run lint` passes with 0 errors and 0 warnings
- [ ] `npm --prefix ui-src run typecheck` passes with 0 errors
- [ ] `npm --prefix ui-src run test:coverage` passes (including per-file thresholds)
- [ ] `npm --prefix ui-src run build` succeeds cleanly
- [ ] No foobar2000 binaries, profiles, or proprietary DLLs are included
