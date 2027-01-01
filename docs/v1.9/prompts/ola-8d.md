<agent_task id="ola-8d" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar el refinamiento final de interfaz de Opus antes de `ola-9`:
    1. **Tipografía de 3 familias en `NowPlayingView` (y coherencia en `PlayerBar`/Opus):** `Plus Jakarta Sans` para compositor, `Newsreader` + `Newsreader Italic` para obra y movimiento, y `Source Sans 3` para intérpretes; limpiar también etiquetas de remaster/estudio en la línea de movimiento (ej. `(2022 Remastered, Studio 1961)`).
    2. **Rework del Hero de `Explore` → basado en Álbumes:** destacar álbumes completos (en lugar de works, eliminando definitivamente casos como `Untitled Work`) + corregir el fallback `Untitled Work` en el normalizador.
    3. **Postales de `Periods` y `Forms`:** mayor tamaño/presencia visual y eliminación completa del borde blanco.
    4. **Transparencia real en panel izquierdo y panel derecho (`Signal` / `AudioConsole`) + Sidebar izquierdo con propósito:** conectar el fondo ambiental de Opus al mismo mecanismo global de Atelier para que ambos paneles transparenten el resplandor de la portada exactamente igual que en `Atelier`, y poblar el sidebar izquierdo en Opus con un índice vivo navegable (`Composers | Albums | Periods`).
    5. **Eliminación completa de la sección `Performers`:** retirarla del sidebar, de la navegación, de las rutas y limpiar las vistas/tests/helpers huérfanos sin romper metadatos ni búsqueda.
    FUERA DE ALCANCE: Lazy-loading / code-splitting del bundle y preparación de release `v1.9.0` (`ola-9`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/App.tsx`, `ui-src/src/components/LibraryView.tsx`, `ui-src/src/components/Sidebar.tsx`, `ui-src/src/components/AudioConsole.tsx` (o el panel derecho de Signal Path), `ui-src/src/styles/layout.css`, `ui-src/src/styles/sidebar.css`, `ui-src/src/styles/library.css` y `ui-src/src/styles/classical.css` para entender EXACTAMENTE cómo logra Atelier la transparencia de ambos paneles laterales sobre el fondo ambiental dinámico.
    3. Lee `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/classical/normalizer.ts`, `ui-src/src/classical/playbackDisplay.ts`, `ui-src/src/classical/wikimediaMedia.ts`.
    4. Lee `ui-src/src/components/classical/OpusExploreView.tsx`, `OpusStageShell.tsx`, `OpusComposerDetailView.tsx`, `OpusWorkDetailView.tsx`, `OpusPerformersView.tsx` y `OpusPerformerDetailView.tsx`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Tipografía de 3 Familias Offline (`ui-src/src/main.tsx` + `ui-src/src/styles/classical.css` + `NowPlayingView.tsx`):**
       - Importar únicamente los pesos necesarios (offline, sin CDN):
         - `@fontsource/plus-jakarta-sans/400.css` y `@fontsource/plus-jakarta-sans/500.css`
         - `@fontsource/source-sans-3/300.css` y `@fontsource/source-sans-3/400.css`
       - Definir tokens en `classical.css`:
         - `--font-opus-composer: 'Plus Jakarta Sans', var(--font-sans);`
         - `--font-opus-performers: 'Source Sans 3', var(--font-sans);`
       - Aplicar en `NowPlayingView` (modo clásico):
         - **Compositor:** `font-family: var(--font-opus-composer); font-weight: 500; font-size: 15px; letter-spacing: 0.015em; color: rgba(234, 229, 220, 0.78);` (cero mayúsculas forzadas).
         - **Título de obra:** `var(--font-serif)` (`Newsreader`), tamaño adaptativo existente.
         - **Movimiento:** `var(--font-serif)` (`Newsreader Italic`), manteniendo el balance que ya gustó.
         - **Intérpretes:** `font-family: var(--font-opus-performers); font-weight: 400; font-size: 14.5px; letter-spacing: 0.005em; color: rgba(234, 229, 220, 0.68);` (y `15.5px` con mayor presencia cuando aplica `.is-single-movement`).
       - Usar `--font-opus-composer` y `--font-opus-performers` también en el bloque clásico de `PlayerBar` y en las líneas de compositor/intérpretes del Hero para coherencia tipográfica, sin alterar `--playerbar-h: 72px` ni el Modo Estándar.
       - **Limpieza de ruido en movimientos (`playbackDisplay.ts` / `normalizer.ts`):** además de `(Arr. ...)` / `(Transcr. ...)`, limpiar sufijos editoriales de remasterización o edición entre paréntesis/corchetes al mostrar la línea de movimiento (ej. `(2022 Remastered, Studio 1961)`, `(Remastered 2022)`, `(2018 Remaster)`, `(1961 Recording)`, `[Remastered]`), conservando el texto completo únicamente en el `title` (tooltip).

    2. **Rework del Hero de `Explore` → Basado en Álbumes + Eliminación de `Untitled Work`:**
       - En `OpusExploreView.tsx`:
         - Cambiar el Hero de *Featured Work* a **Featured Album** (`ClassicalAlbumEntry`): priorizar el álbum clásico actualmente en reproducción si existe, o rotar entre álbumes de `index.albums` con el botón compacto de solo ícono de dados (`aria-label="Another album"`, `title="Another album"`, sin texto).
         - Mostrar portada grande del álbum, contexto superior sutil (`Now Playing · 2022` o `Featured Album · 2022` + calidad `24-bit / 96 kHz` o `N tracks · duration`, en formato normal), compositores (`--font-opus-composer`), título del álbum (`--font-serif` Newsreader), intérpretes principales (`--font-opus-performers`), botón principal **`Play Album`** (`playAlbumTracks`), botón ghost sin caja **`View Album`** (abre `OpusAlbumDetailView`) y botón de dados.
       - En `normalizer.ts`:
         - **Erradicar `'Untitled Work'`:** nunca asignar la cadena literal `'Untitled Work'` como `workTitle`. Si una racha de movimientos o pista carece de tag `WORK` y el título del álbum no se pudo segmentar en obras distintas, derivar el nombre de forma segura usando: (a) prefijo común significativo entre las pistas de la racha, (b) el título limpio del álbum (sin prefijo de compositor ni `(Remastered ...)`), o (c) el título limpio de la primera pista.

    3. **Postales de `Periods` y `Forms` en `OpusExploreView.tsx` + `classical.css`:**
       - **Agrandar las postales:** aumentar dimensiones (ej. altura `112px–124px`, ancho mínimo `210px–240px` en cuadrícula fluida `repeat(auto-fill, minmax(220px, 1fr))` con `gap: 14px`), con título Newsreader más generoso (`20px–22px`) y conteo discreto debajo.
       - **Eliminar por completo el borde blanco:** quitar `border` (o usar `border: none; outline: none;`) en las postales de `Periods` y `Forms`, apoyándose únicamente en el arte/portada oscurecido, un degradado oscuro suave para legibilidad del texto y una elevación sutil al hover.

    4. **Transparencia Real en Panel Izquierdo y Panel Derecho (Igual que en `Atelier`):**
       - Auditar `App.tsx`, `layout.css`, `sidebar.css`, `classical.css` y el panel derecho (`AudioConsole` / `Signal`) para identificar exactamente qué regla CSS o prop impedía que el resplandor ambiental de la portada se extendiera detrás del sidebar izquierdo y del panel derecho en modo Opus.
       - Conectar `OpusStageShell` / `OpusExploreView` (y vistas de detalle de álbum/obra/compositor) al **mismo sistema global de fondo ambiental de `App.tsx`** (`onHeroAmbientChange` / variables CSS del contenedor raíz) que utiliza `LibraryView`, y eliminar cualquier `background` opaco en `.opus-stage`, `.opus-view`, `.sidebar` o el panel derecho en modo Opus que corte el gradiente ambiental en los bordes.
       - Verificar explícitamente que el Modo Estándar (`Atelier`) no cambia ni un píxel.

    5. **Sidebar Izquierdo con Propósito en `Opus` (Opción 1 — Índice Vivo Navegable):**
       - En `Sidebar.tsx`, cuando `libraryMode === 'classical'`:
         - Arriba: buscador `Search Opus...` + únicamente **4 secciones** (`Explore`, `Composers`, `Works`, `Albums & Box Sets`) con conteos discretos.
         - Debajo de una línea divisoria fina (`1px solid var(--border-hairline)`): **Índice vivo con scroll propio** (llenando el espacio vertical exactamente como hace el sidebar de `Atelier`):
           - Mini-selector abierto **sin cajitas ni píldoras** (`Composers` | `Albums` | `Periods`) — texto plano con contraste/subrayado sutil en el activo.
           - Lista scrolleable debajo:
             - **`Composers`:** lista alfabética de compositores del índice con conteo discreto de obras; clic navega directo a `OpusComposerDetailView` (resaltando el compositor activo o el que está sonando).
             - **`Albums`:** lista de álbumes clásicos con indicador sutil de reproducción activa; clic navega directo a `OpusAlbumDetailView`.
             - **`Periods`:** lista de períodos activos y formas activas con conteo de obras; clic navega directo a `OpusWorksView` pre-filtrado por ese período o forma.
         - Mantener la misma transparencia, espaciado y sobriedad de `Sidebar.tsx` en modo `Atelier`.

    6. **Eliminación Total de la Sección `Performers`:**
       - Eliminar `'performers'` de `OpusSection` (en `types.ts` / `useClassicalMode.ts`), asegurando que si `localStorage` tenía guardado `'performers'`, haga fallback seguro y silencioso a `'explore'`.
       - Eliminar `ui-src/src/components/classical/OpusPerformersView.tsx`, `ui-src/src/components/classical/OpusPerformerDetailView.tsx` y `ui-src/src/__tests__/classical/opusPerformers.test.tsx`.
       - Limpiar cualquier ruta, import, botón de navegación o enlace muerto hacia `Performers` en `Sidebar.tsx`, `OpusStageShell.tsx`, `OpusComposerDetailView.tsx`, `OpusWorkDetailView.tsx` y `classical.css` (los nombres de intérpretes siguen mostrándose como texto de crédito en Hero, Works, Albums y Now Playing, y los resultados de intérprete en búsqueda pueden filtrar obras o mostrar sus grabaciones sin apuntar a una vista eliminada).
       - Limpiar `INSTRUMENT_PHOTO_PAGES` u otros helpers exclusivamente usados por `OpusPerformersView` en `wikimediaMedia.ts` (y sus tests asociados) para no dejar código muerto.

    7. **Pruebas Unitarias (`ui-src/src/__tests__/classical/`):**
       - Actualizar y ampliar tests cubriendo:
         - `Explore`: Hero basado en Álbum (`Play Album`, `View Album`, botón de dados sin texto) y postales de `Periods`/`Forms` sin borde.
         - `normalizer.ts` / `playbackDisplay.ts`: cero resultados `'Untitled Work'` y limpieza de `(2022 Remastered, Studio 1961)` en línea de movimiento.
         - `Sidebar.tsx` (modo Opus): únicamente 4 secciones (sin `Performers`), migración segura de `'performers'` → `'explore'`, e índice vivo `Composers | Albums | Periods` con navegación real al clic.
         - Propagación de color ambiental desde `OpusExploreView` / `OpusStageShell` hacia el callback global de ambiente.
  </technical_requirements>

  <aesthetic_guardrails>
    1. Coherencia total con Atelier v1.8.0: ambos paneles laterales (izquierdo y Signal Path derecho) deben transparentar el resplandor ambiental de la portada sin cortes ni bloques negros opacos.
    2. Cero cajitas/píldoras en el mini-selector del sidebar (`Composers | Albums | Periods`) ni bordes blancos en las postales de `Periods` y `Forms`.
    3. Cero `text-transform: uppercase` en Opus y UI 100% en inglés.
    4. Cero regresiones visuales o funcionales en Modo Estándar (`Atelier`).
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido dejar archivos/imports/rutas muertas de `OpusPerformersView` o `OpusPerformerDetailView`.
    - Prohibido cargar fuentes desde CDN externo (Google Fonts): usar exclusivamente `@fontsource/plus-jakarta-sans` y `@fontsource/source-sans-3` empaquetados por Vite.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8d` completada (**Refinamiento visual final de Opus listo para inspección en foobar2000**), siguiente `ola-9` y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` retirando `OpusPerformersView`/`OpusPerformerDetailView` y documentando los nuevos tokens tipográficos, Album Hero, propagación ambiental y sidebar vivo de Opus.
  </handoff_protocol>
</agent_task>
