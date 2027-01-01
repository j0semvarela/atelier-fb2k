# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `677b104`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8f` (**Sistema de verificación y actualización de versiones contra GitHub Releases (`j0semvarela/atelier-fb2k`)**: servicio semver + allowlist HTTPS + parser `SHA256SUMS.txt` + extractor seguro de notas en texto plano + caché 6h; instalador dual honesto sobre `foo-webview-sdk@2.2.0` con modo nativo verificado `SHA-256` cuando WebView2 sirve una carpeta local de tema y modo asistido con descarga directa + comando PowerShell 1-línea verificado + apertura de carpeta del tema; hook `useAppUpdates` con chequeo silencioso diferido 3s; subsección `Updates` smoked-glass en `SettingsModal` e indicador discreto en el botón Settings de `PlayerBar`)
- **Siguiente oleada:** `ola-9` (Lazy-loading / code-splitting del bundle, auditoría final y preparación de release `v1.9.0`)

## Gates Verificados tras `ola-8f`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 70 archivos, 840 tests) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 3.04s) |

## Capacidades Reales Verificadas en `foo-webview-sdk@2.2.0` (Nativo vs Asistido)
Tras inspeccionar `ui-src/node_modules/foo-webview-sdk/dist/index.d.ts` y `dist/index.js`:
- **Modo Nativo (soportado cuando `fb.isAvailable() === true` y `fb.webview.getSource()` reporta una carpeta local de tema `panelTemplate` / `activeTemplate` / `defaultTemplate` + existe `SHA-256` verificado):**
  - Resolución de carpeta activa del tema mediante `fb.webview.getSource()` (validando ruta absoluta segura dentro de `templatesDirectory`).
  - Descarga directa del `themeZip` confiable vía `fb.http.download(url, saveTo, { timeout: 60_000, async: false })`.
  - Ejecución local controlada vía `fb.shell.spawn('powershell.exe', { args: [..., '-EncodedCommand', ...], hidden: true, waitForExitMs: 30_000 })` que verifica `Get-FileHash -Algorithm SHA256`, extrae con protección Zip-Slip (`System.IO.Compression.ZipFile`), valida `index.html` y `assets/`, respalda en `<slot>.bak`, aplica rollback automático en error y recarga con `window.location.reload()`.
- **Modo Asistido (en Standalone Preview, `devServer`/`url`/`builtInPage`, o sin `SHA-256` verificado):**
  - Descarga directa del theme zip (`atelier-v*-theme.zip`) vía `openTrustedUrl` (`fb.shell.openExternal` o `window.open(..., '_blank', 'noopener,noreferrer')`) restringida por `isTrustedReleaseUrl`.
  - Generador seguro `buildPowerShellUpdateCommand` (compatible PowerShell 5.1 y 7) con verificación obligatoria `Get-FileHash -Algorithm SHA256`, protección Zip-Slip, respaldo `.bak` con rollback y aviso de recarga `F5`.
  - Apertura de carpeta del tema (`openThemeFolder`) expuesta únicamente cuando `fb.isAvailable()` y `fb.shell.showInExplorer` disponen de un directorio local resuelto (`webview.getSource` o `misc.getProfilePath`).

## Entregables y Cambios Clave de `ola-8f`
- **`ui-src/src/services/updateChecker.ts`:** `APP_VERSION`/`getCurrentAppVersion()` dinámicos desde `ui-src/package.json`, `compareSemver`, `isTrustedReleaseUrl`, `parseSha256ForAsset` (soporta rutas planas y `dist-release/`), `parseReleaseHighlights` (texto plano seguro sin HTML crudo, máx. 8 puntos), resolución de assets (`themeZip`, `installerZip`, `checksumsFile`), caché `localStorage` con TTL de 6 horas (`atelier.updateCheck.v1`) y cliente HTTP resiliente (`httpGetText` en host / `fetch` con timeout de 10 s).
- **`ui-src/src/services/updateInstaller.ts`:** `detectUpdateCapabilities`, `openTrustedUrl`, `openThemeFolder`, `buildPowerShellUpdateCommand` (con validación estricta de URLs, hashes 64-hex y slot de tema) e `installReleaseUpdate`.
- **`ui-src/src/hooks/useAppUpdates.ts`:** estado reactivo de actualizaciones, chequeo silencioso diferido 3 s al arranque (cancelable, respetando caché 6 h y toggle persistido) y `markUpdateSeen()` para limpiar el badge sin ocultar la tarjeta en Settings.
- **`SettingsModal.tsx`, `PlayerBar.tsx`, `App.tsx`, `modals.css`, `playerbar.css`:** subsección sobria `Updates` en `Tools & System` (UI 100% en inglés, cero `text-transform: uppercase`, cero `backdrop-filter` extra), punto indicador sutil `.pb-update-dot` y `aria-label`/`title` accesibles `Settings (Update vX.Y.Z available)` en `PlayerBar`.
- **Pruebas unitarias y UI (`+32` tests):** `updateChecker.test.ts` (14), `updateInstaller.test.ts` (11), `appUpdatesUi.test.tsx` (7).

## Estado de Brechas vs SPEC tras `ola-8f`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Capa Clásica completa (`partition`, `bridge`, diccionario 253, normalizador v2, `performerRoles`, `classicalIndex`, `search`, `wikimediaMedia`, `composerPortraits`) | `LISTO (OLA 1–8D)` | `ui-src/src/classical/*` |
| UI Opus completa (`ModeSwitcher`, `OpusTopBar`, `Explore`, `Composers`, `Works`, `Albums & Box Sets`, `GroupAsWorkModal`, `BookletButton`, reproducción editorial) | `LISTO (OLA 4–8E)` | `ui-src/src/components/classical/*`, `ModeSwitcher.tsx`, `Titlebar.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx` |
| Verificación y actualización de versiones contra GitHub Releases (`SettingsModal` + `PlayerBar`) | `LISTO (OLA 8F)` | `updateChecker.ts`, `updateInstaller.ts`, `useAppUpdates.ts`, `SettingsModal.tsx`, `PlayerBar.tsx`, `App.tsx` |
| Lazy-loading del bundle, release notes y auditoría final `v1.9.0` | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **Seguridad de actualizaciones:** allowlist HTTPS estricta (`github.com/j0semvarela/atelier-fb2k/`, `objects.githubusercontent.com/`, `release-assets.githubusercontent.com/`), verificación `SHA-256` obligatoria, cero `dangerouslySetInnerHTML`, cero versión hardcodeada.
- **UI 100% en inglés y smoked-glass limpio:** cero `Plus Jakarta Sans`, cero `text-transform: uppercase` en `Updates` y Opus, `backdrop-filter` restringido en `modals.css` a `.settings-modal-card, .metadata-modal-card`.
- **Continuidad de reproducción y preservación del Modo Estándar (`Atelier`):** el chequeo de versiones es silencioso/diferido y nunca interrumpe audio ni bloquea el arranque.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
