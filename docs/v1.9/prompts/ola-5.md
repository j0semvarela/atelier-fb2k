<agent_task id="ola-5" branch="feat/v1.9-classical-mode">
  <objective>
    Adaptar `PlayerBar` y `NowPlayingView` para invertir automáticamente su jerarquía tipográfica cuando la pista en reproducción pertenece al universo clásico (sin importar si el usuario está navegando en `Atelier` o en `Opus`), e implementar el soporte discreto de **Booklet / Notas (PDF)** en `NowPlayingView` y en el encabezado de `AlbumDetailPanel`.
    FUERA DE ALCANCE: Vistas completas de Explorar/Compositores/Obras/Intérpretes/Box Sets y acción `Play Work` (`ola-6`..`ola-8`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§2 Continuidad, §4 Adaptación del PlayerBar y Now Playing, §5 Lenguaje Visual, §6 PI), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/AlbumDetailPanel.tsx`, `ui-src/src/App.tsx`.
    3. Lee `ui-src/src/styles/playerbar.css`, `ui-src/src/styles/now-playing.css`, `ui-src/src/styles/album.css` y `ui-src/src/styles/classical.css`.
    4. Revisa las pruebas existentes de `PlayerBar`, `NowPlayingView` y `AlbumDetailPanel` en `ui-src/src/__tests__/` para no romper aserciones ni snapshots del Modo Estándar.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Resolución Pura de Metadatos de Reproducción (`ui-src/src/classical/playbackDisplay.ts`):**
       - Tipo `ClassicalPlaybackMeta`:
         - `composerName: string` (línea superior en versalitas/mayúsculas sutiles, ej. `Ludwig van Beethoven`)
         - `workTitle: string` (título principal en Newsreader serif, ej. `Symphony No. 9 in D minor, Op. 125`)
         - `movementTitle: string` (ej. `II. Molto vivace`)
         - `movementPosition: number`
         - `movementTotal: number`
         - `movementProgressLabel: string` (ej. `II. Molto vivace · Mov. 2 de 4`; si `movementTotal <= 1`, omite el sufijo `Mov. 1 de 1` y muestra solo el movimiento si difiere de `workTitle`)
         - `creditsLine: string` (orquesta/ensamble · director · solistas unidos con ` · `, sin duplicar al compositor)
         - `albumDir: string`
       - Función `resolveClassicalPlaybackMeta(track: Track | null, classicalIndex?: ClassicalLibraryIndex | null, decisions?: ReadonlyMap<string, PartitionDecision> | null): ClassicalPlaybackMeta | null`:
         - Si `track` es `null` o no está clasificado como clásico → retorna `null`.
         - Si existe en `classicalIndex.byTrackKey.get(trackKey(track))` → resolución $O(1)$ usando la grabación e índices de movimiento reales.
         - Fallback seguro si `decisions.get(trackKey(track))?.mode === 'classical'` pero aún está hidratando/fuera del índice → normalización de pista única con `normalizeClassicalTrack(track)`.
    2. **Booklet PDF (`ui-src/src/classical/useAlbumBooklets.ts` + `ui-src/src/components/classical/BookletButton.tsx`):**
       - Hook `useAlbumBooklets(albumDir: string | null | undefined, cacheVersion?: number)`:
         - Consulta `listAlbumPdfBooklets(albumDir)` con caché en memoria por `albumDir` invalidada cuando cambia `cacheVersion` y guard contra condiciones de carrera al cambiar rápido de pista/álbum.
         - Expone `{ booklets: string[]; isLoading: boolean; openBooklet: (path: string) => Promise<boolean> }`.
       - Componente `BookletButton` (`albumDir`, `cacheVersion?`, `variant?: 'compact' | 'header'`, `onToast?`):
         - Si `booklets.length === 0`: retorna `null` (cero ruido visual).
         - Si `booklets.length === 1`: botón discreto (`Booklet / Notas`) que llama directo a `openBookletPdf(booklets[0])` y muestra toast discreto si falla.
         - Si `booklets.length > 1`: botón que abre un popover *smoked glass* con la lista de nombres de archivo `.pdf` (extraídos sin toda la ruta de Windows) para elegir cuál abrir; cierre con `Esc` y clic fuera.
    3. **Adaptación de `PlayerBar.tsx`:**
       - Prop opcional `classicalMeta?: ClassicalPlaybackMeta | null` (para retrocompatibilidad total con tests existentes).
       - Cuando `classicalMeta` es `null` / `undefined`: DOM y estilos 100% idénticos al Modo Estándar.
       - Cuando `classicalMeta` está presente:
         - Mantiene exactamente `--playerbar-h: 72px` y la alineación de controles/badges sin saltos de layout.
         - Muestra jerarquía clásica compacta: línea superior sutil en versalitas/mayúsculas (`composerName`), título principal en `--font-serif` Newsreader (`workTitle`) y línea inferior compacta combinando `movementProgressLabel` y `creditsLine` con truncado limpio (`text-overflow: ellipsis`) y `title` tooltip completo.
    4. **Adaptación de `NowPlayingView.tsx`:**
       - Prop opcional `classicalMeta?: ClassicalPlaybackMeta | null`.
       - Cuando `classicalMeta` es `null` / `undefined`: comportamiento y layout 100% idénticos al Modo Estándar.
       - Cuando `classicalMeta` está presente, invierte la jerarquía según SPEC §4:
         - **Línea superior (versalitas / tracking sutil):** `composerName` (`LUDWIG VAN BEETHOVEN`).
         - **Título principal (`--font-serif` Newsreader):** `workTitle` (`Symphony No. 9 in D minor, Op. 125`).
         - **Subtítulo destacado:** `movementProgressLabel` (`II. Molto vivace · Mov. 2 de 4`).
         - **Créditos inferiores:** `creditsLine` (`Berliner Philharmoniker · Herbert von Karajan`).
         - **Booklet PDF:** integrar `BookletButton` discretamente junto a las acciones/metadatos de `NowPlayingView` usando `classicalMeta.albumDir` (o `getParentDir(currentTrack.path)`).
    5. **Booklet PDF en `AlbumDetailPanel.tsx`:**
       - Integrar `BookletButton` discretamente en el encabezado del álbum usando `getParentDir(album.coverTrackPath || album.tracks[0]?.path || '')`. Solo se renderiza cuando existen `.pdf` en esa carpeta.
    6. **Cableado en `App.tsx`:**
       - Resolver `activeClassicalMeta` vía `useMemo(() => resolveClassicalPlaybackMeta(player.playback.track, classical.classicalIndex, classical.decisions), ...)` **independientemente de `libraryMode`**, y pasarlo a `PlayerBar` y `NowPlayingView`.
    7. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `playbackDisplay.test.ts`: pista estándar devuelve `null`; pista clásica indexada resuelve `Mov. 2 de 4`, compositor, obra y créditos; obra de 1 movimiento omite `Mov. 1 de 1`; fallback seguro cuando la pista clásica aún no está en el índice.
       - `bookletButton.test.tsx`: 0 PDFs no renderiza botón; 1 PDF abre directo `openBookletPdf`; 2+ PDFs abre selector con nombres limpios y abre el elegido; fallo dispara `onToast`.
       - `classicalPlaybackUi.test.tsx`: verifica que `PlayerBar` y `NowPlayingView` muestran la jerarquía clásica cuando reciben `classicalMeta` (incluso estando en modo `Atelier` / estándar) y mantienen el render estándar exacto cuando `classicalMeta` es `null`.
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia estricta con Atelier v1.8.0 — CERO estética genérica de IA:
    1. `BookletButton` debe heredar exactamente el estilo, tamaño, tipografía y comportamiento discreto (ghost/subtle button sin relleno llamativo ni pill decorativa) de los botones de acción ya presentes en `NowPlayingView.tsx` y `AlbumDetailPanel.tsx`.
    2. Su popover multi-PDF debe reutilizar exactamente los tokens *smoked glass* (`--popover-glass-*` / `--np-popover-glass-*`) y el estilo de filas limpias sin cajas de los menús existentes.
    3. La jerarquía clásica en `PlayerBar` y `NowPlayingView` debe apoyarse únicamente en contraste tipográfico (versalitas sutiles en compositor, Newsreader serif en obra, peso/opacidad en movimiento y créditos), sin añadir divisores decorativos, badges extra ni contenedores nuevos alrededor del texto.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido romper la altura de `PlayerBar`, las alineaciones del Mini Player o cualquiera de los tests previos.
    - Prohibido abrir archivos que no sean `.pdf` desde `BookletButton`.
    - Cumplir Prettier y ESLint (`--max-warnings 0`).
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-5` completada (**Lote 2 cerrado — listo para Pausa 2 visual en foobar2000**), siguiente `ola-6`, conteo exacto de tests y archivos modificados.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las firmas exportadas de `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx` y los props opcionales añadidos a `PlayerBar`/`NowPlayingView`.
  </handoff_protocol>
</agent_task>
