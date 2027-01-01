<agent_task id="ola-8f" branch="feat/v1.9-classical-mode">
  <objective>
    Implementar en Atelier el sistema de verificación y actualización de versiones desde `SettingsModal` apuntando a GitHub Releases de `j0semvarela/atelier-fb2k`:
    1. Servicio de verificación semver contra `https://api.github.com/repos/j0semvarela/atelier-fb2k/releases/latest` con detección de los assets oficiales (`atelier-v*-theme.zip`, `atelier-ui.zip`, `SHA256SUMS.txt`), caché local con TTL y validación estricta de URLs.
    2. Flujo de actualización honesto adaptado a las capacidades reales de `foo-webview-sdk` (auto-actualización con verificación `SHA-256` y respaldo si el SDK expone escritura/ejecución en host, o actualización asistida con descarga directa del theme zip + comando PowerShell de 1 línea verificado con `SHA-256` listo para copiar + apertura de carpeta del tema si el SDK la soporta).
    3. Sección `Updates` limpia en `SettingsModal` (coherente con el diseño smoked-glass de Atelier, UI 100% en inglés) e indicador discreto en el botón de Settings del `PlayerBar` cuando exista una versión más nueva.
    FUERA DE ALCANCE: Code-splitting / lazy-loading de Opus y release `v1.9.0` (`ola-9`), así como cambios a `Install.ps1` o `ui-src/package.json`.
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Inspecciona las declaraciones TypeScript reales de `ui-src/node_modules/foo-webview-sdk` (`.d.ts`) y `ui-src/src/services/fbActions.ts` para verificar con certeza qué métodos de red (`httpGetText`), sistema de archivos, ruta de perfil o apertura externa existen realmente en el host.
    3. Lee `ui-src/package.json` (solo lectura) y `ui-src/vite.config.ts` para comprobar cómo se expone la versión actual de la app en tiempo de compilación (ej. `__APP_VERSION__` o import de `package.json`).
    4. Lee `ui-src/src/components/SettingsModal.tsx`, `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/App.tsx`, `ui-src/src/styles/modals.css` y `ui-src/src/styles/playerbar.css`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Servicio de Verificación de Releases (`ui-src/src/services/updateChecker.ts`):**
       - Constantes oficiales:
         - `UPDATE_REPO = 'j0semvarela/atelier-fb2k'`
         - `GITHUB_LATEST_RELEASE_URL = 'https://api.github.com/repos/j0semvarela/atelier-fb2k/releases/latest'`
         - `UPDATE_CACHE_KEY = 'atelier.updateCheck.v1'` (TTL de 6 horas para chequeos automáticos).
         - `AUTO_CHECK_UPDATES_KEY = 'atelier.autoCheckUpdates.v1'` (boolean, por defecto `true`).
         - `DISMISSED_UPDATE_TAG_KEY = 'atelier.dismissedUpdateTag.v1'`.
       - Obtener la versión actual instalada de forma dinámica (usando el mecanismo existente del repo o importando `version` desde `../../package.json` si TypeScript/Vite lo permite; prohibido dejar una versión hardcodeada que quede obsoleta).
       - **Comparador Semver puro (`compareSemver(a: string, b: string): -1 | 0 | 1`):** tolera prefijo `v`, compara `major.minor.patch` y maneja prereleases (ej. `1.9.0-beta.1 < 1.9.0`, `v1.9.0 > 1.8.0`).
       - **Seguridad de URLs (`isTrustedReleaseUrl(url: string): boolean`):** aceptar únicamente URLs `https://` de hosts oficiales de GitHub (`github.com/j0semvarela/atelier-fb2k/`, `objects.githubusercontent.com/`, `release-assets.githubusercontent.com/`). Rechazar cualquier URL fuera de esta allowlist.
       - **Resolución de assets del release:**
         - `themeZip`: asset cuyo nombre coincida con `/^atelier-v[\d.]+(?:-[\w.]+)?-theme\.zip$/i` (fallback: cualquier `.zip` con `theme` en el nombre).
         - `installerZip`: asset `atelier-ui.zip`.
         - `checksumsFile`: asset `SHA256SUMS.txt`.
       - **Parser de `SHA256SUMS.txt` (`parseSha256ForAsset(content: string, filename: string): string | null`):** soporta formato estándar `<64-hex>  <filename>` y `<64-hex> *<filename>` (case-insensitive), validando exactamente 64 caracteres hexadecimales.
       - **Parser seguro de notas de versión (`parseReleaseHighlights(body: string): string[]`):** extrae hasta 8 líneas/viñetas limpias de texto plano desde el markdown del release (eliminando sintaxis markdown cruda como `**`, `#`, enlaces `[text](url)` → `text`, bloques de código). Prohibido renderizar HTML crudo o `dangerouslySetInnerHTML`.
       - **Petición HTTP resiliente:** usar el helper HTTP seguro del proyecto (`httpGetText` si es preferible en WebView2 o `fetch` con `AbortController` y timeout de 10 s), con mensajes claros y limpios ante sin conexión, rate-limit `403/429` de GitHub o respuesta inválida. Si el release tiene `checksumsFile` confiable, intentar obtener el hash esperado de `themeZip` (sin fallar el chequeo entero si el archivo de checksums falla).

    2. **Flujo de Instalación / Actualización Asistida (`ui-src/src/services/updateInstaller.ts`):**
       - **Regla de honestidad técnica:** tras inspeccionar `foo-webview-sdk` en `grounding_first`:
         - **Modo Nativo (ÚNICAMENTE si `foo-webview-sdk` realmente expone escritura de archivos o ejecución local + resolución de carpeta del tema):** implementar descarga de `themeZip` + validación `SHA-256` contra `SHA256SUMS.txt` + respaldo `.bak` + extracción con rollback en error + `window.location.reload()`.
         - **Modo Asistido (si `foo-webview-sdk` está aislado sin escritura/ejecución en host):**
           - `openTrustedUrl(url: string)` usando el mecanismo seguro del host (o `<a target="_blank" rel="noopener noreferrer">`) exclusivamente para URLs validadas por `isTrustedReleaseUrl`.
           - `buildPowerShellUpdateCommand(release: AppReleaseInfo, themeSlot?: string): string`: genera un comando limpio de PowerShell (compatible con PowerShell 5.1 y 7) que:
             1. Descarga `themeZip` a `$env:TEMP` (y `SHA256SUMS.txt` si existe).
             2. Verifica `Get-FileHash -Algorithm SHA256` contra el hash esperado (abortando si no coincide).
             3. Detecta la carpeta `<profile>\webview-ui\atelier` (o el slot activo / `%APPDATA%\foobar2000-v2\webview-ui\atelier`), respalda los archivos actuales, extrae el contenido limpio del theme zip y muestra un mensaje indicando presionar `F5` en foobar2000.
             4. Escapa estrictamente cualquier carácter peligroso y rechaza URLs no confiables o hashes malformados antes de construir el comando.
           - Exponer `canOpenThemeFolder` y `openThemeFolder()` únicamente si `foo-webview-sdk` tiene un método real para abrir directorios locales.

    3. **Hook de Estado (`ui-src/src/hooks/useAppUpdates.ts`):**
       - Expone: `currentVersion`, `status` (`'idle' | 'checking' | 'up-to-date' | 'available' | 'error'`), `release`, `expectedSha256`, `errorMessage`, `lastCheckedAt`, `autoCheckEnabled`, `setAutoCheckEnabled`, `hasUnseenUpdate`, `checkForUpdates(force?: boolean)`, `markUpdateSeen()`.
       - Al montar la app, si `autoCheckEnabled` es `true`, programa un chequeo silencioso diferido (`~3000 ms`, cancelable al desmontar) que respeta el caché de 6 horas y nunca interrumpe la reproducción ni bloquea el arranque.
       - Abrir la sección de actualizaciones en `SettingsModal` marca el badge como visto (`markUpdateSeen`) sin ocultar la tarjeta de actualización disponible dentro de Settings.

    4. **Integración en `SettingsModal.tsx`, `PlayerBar.tsx` y `App.tsx`:**
       - **`SettingsModal.tsx`:** integrar una subsección **Updates** sobria y coherente con el resto de Settings (sin cajitas ruidosas ni bordes llamativos, UI 100% en inglés, cero `text-transform: uppercase` forzado):
         - Versión actual (`Atelier vX.Y.Z`) y estado (`Up to date`, `Update available: vY.Z.W`, `Checking...` o mensaje de error discreto) + hora de última comprobación.
         - Toggle existente del modal: `Check for updates on startup`.
         - Botón `Check for Updates` (deshabilitado mientras verifica).
         - Cuando `status === 'available'`: mostrar título/versión del release, fecha de publicación, lista limpia de hasta 6–8 puntos de `highlights`, hash `SHA-256` acortado con tooltip completo si está disponible, y las acciones:
           - Si existe modo nativo real: botón principal `Install Update` + botón secundario `View on GitHub`.
           - Si es modo asistido: botón principal `Download Theme (.zip)` (descarga directa de `atelier-vX.Y.Z-theme.zip`), botón secundario `Copy PowerShell Updater` (copia al portapapeles con confirmación visual `Copied` / toast), enlace discreto `Release Notes` (y `Open Theme Folder` solo si el SDK lo soporta).
       - **`PlayerBar.tsx`:**
         - Cuando `hasUnseenUpdate` sea `true`, mostrar un punto indicador sutil (mismo lenguaje minimalista que el indicador activo del panel Signal) sobre el botón del engranaje de Settings, actualizando `title` y `aria-label` a `Settings (Update vX.Y.Z available)`.
       - **`App.tsx`:** conectar `useAppUpdates` y pasar las props mínimas necesarias a `PlayerBar` y `SettingsModal` (sin afectar el Modo Estándar ni Opus ni la continuidad de audio).

    5. **Pruebas Unitarias (`ui-src/src/__tests__/`):**
       - `updateChecker.test.ts`: cubre `compareSemver` (incluyendo prefijo `v` y prereleases), `isTrustedReleaseUrl` (acepta GitHub oficial del repo y rechaza dominios ajenos o `http://`), `parseSha256ForAsset`, `parseReleaseHighlights` (stripping de markdown/HTML), caché de 6h vs `force: true`, y errores HTTP (`403` rate limit, red caída).
       - `updateInstaller.test.ts`: verifica generación segura de `buildPowerShellUpdateCommand` (incluye verificación `Get-FileHash`, hash exacto y URL del theme zip; rechaza URLs no confiables o hashes inválidos).
       - `appUpdatesUi.test.tsx`: verifica estados en `SettingsModal` (`up-to-date`, `available` con highlights sin HTML crudo, `Copy PowerShell Updater`, toggle `Check for updates on startup`, estado `error`) y aparición/ocultación del indicador de actualización en el engranaje de `PlayerBar`.
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido usar `dangerouslySetInnerHTML` para renderizar notas de GitHub Releases.
    - Prohibido fingir o stubear una instalación automática si `foo-webview-sdk` no soporta escritura/ejecución en host.
    - Prohibido hardcodear la versión instalada como literal fijo si puede leerse de `package.json`/build define.
    - UI 100% en inglés, cero regresiones en los tests existentes y cumplimiento estricto de Prettier + ESLint (`--max-warnings 0`).
  </anti_cheat_constraints>

  <verification_gates>
    1. `npm --prefix ui-src run format:check`
    2. `npm --prefix ui-src run lint`
    3. `npm --prefix ui-src run typecheck`
    4. `npm --prefix ui-src run test`
    5. `npm --prefix ui-src run build`
  </verification_gates>

  <handoff_protocol>
    Tras pasar los 5 gates:
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8f` completada, documentando explícitamente qué capacidades de actualización soportó `foo-webview-sdk` (nativo vs asistido), siguiente `ola-9` y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `updateChecker.ts`, `updateInstaller.ts`, `useAppUpdates.ts` y las nuevas props de `SettingsModal` y `PlayerBar`.
  </handoff_protocol>
</agent_task>
