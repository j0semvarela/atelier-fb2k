<agent_task id="ola-8" branch="feat/v1.9-classical-mode">
  <objective>
    Completar las dos secciones restantes de Opus:
    1. **Performers:** directorio interactivo con pestañas/filtros por rol (`All`, `Conductors`, `Orchestras & Ensembles`, `Soloists`) y vista de detalle del intérprete mostrando y reproduciendo sus grabaciones con portada.
    2. **Albums & Box Sets:** cuadrícula de portadas coherente con `LibraryView` (ordenamiento y control de tamaño de portada) + vista de **Detalle de Álbum / Box Set** que permite entrar a cualquier disco, ver todas sus piezas organizadas por separadores/subtítulos de disco (`Disc 1`, `Disc 2`...), colapsar limpiamente cajas grandes (10+ discos), abrir `BookletButton` y reproducir pistas o discos completos.
    3. Retirar cualquier resto temporal de listas planas en `OpusStageShell.tsx` para que las 5 secciones de Opus (`Explore`, `Composers`, `Works`, `Performers`, `Albums & Box Sets`) sean 100% reales e interconectadas.
    FUERA DE ALCANCE: Release notes / auditoría final de versión (`ola-9`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§4.4, §4.5 y §5), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/components/LibraryView.tsx`, `ui-src/src/components/AlbumDetailPanel.tsx`, `ui-src/src/styles/library.css`, `ui-src/src/styles/album.css` y `ui-src/src/styles/classical.css`.
    3. Lee `ui-src/src/components/classical/OpusStageShell.tsx` y `ui-src/src/App.tsx`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Directorio `Performers` y Detalle (`ui-src/src/components/classical/OpusPerformersView.tsx` + `OpusPerformerDetailView.tsx`):**
       - UI 100% en inglés, sin título redundante de sección ni botón `Configure Opus`.
       - Filtro segmentado por rol usando `SegmentedControl`: `All`, `Conductors`, `Orchestras & Ensembles`, `Soloists` (con conteos reales) + ordenamiento (`Most recordings` / `Name`).
       - Presentación visual limpia: cada intérprete muestra miniatura de portada representativa de su grabación destacada (o mosaico sutil si tiene varias), nombre en Newsreader serif, rol (`Conductor`, `Orchestra / Ensemble`, `Soloist`) y conteo (`3 recordings · 2 works`).
       - Al hacer clic en un intérprete, abre **`OpusPerformerDetailView`**: botón `Back to Performers`, cabecera tipográfica limpia y cuadrícula/lista visual de sus grabaciones con portada, compositor, obra (clicable hacia `OpusWorkDetailView`), año, specs técnicas y botón `Play Work`.
    2. **Vista `Albums & Box Sets` (`ui-src/src/components/classical/OpusAlbumsView.tsx`):**
       - Cuadrícula de portadas **100% coherente con `LibraryView.tsx`**, reutilizando el mismo control de ordenamiento (`Title A–Z`, `Composer / Artist`, `Newest`, `Oldest`) y slider/control de tamaño de portada (`coverSize` persistido) + filtro opcional rápido (`All` | `Box Sets` solo si existen box sets en la biblioteca).
       - Cada álbum luce portada grande nítida, botón hover play, título en Newsreader, compositores/artista, año y metadata discreta de calidad (`24-bit/96kHz`) + indicador sutil de discos (`12 discs`) si `discCount > 1`.
       - Al hacer clic en un álbum se abre **`OpusAlbumDetailView`**.
    3. **Detalle de Álbum y Box Sets Multidisco (`ui-src/src/components/classical/OpusAlbumDetailView.tsx`):**
       - Cabecera cinemática coherente con `AlbumDetailPanel.tsx` (resplandor ambiental extraído de la portada, portada grande, título del álbum en Newsreader, compositores e intérpretes, año, duración total, badge de calidad, acciones `Play Album`, `Add to Queue` y `BookletButton` si hay `.pdf`).
       - **Soporte completo multidisco y Box Sets:**
         - Si `discCount === 1`: tracklist limpio agrupando visualmente encabezado de obra cuando varias pistas pertenecen a la misma obra, mostrando número de pista, título/movimiento, compositor (si álbum multi-compositor), duración y estado de reproducción activa; clic en cualquier pista reproduce el álbum desde ese índice (`playAlbumTracks`).
         - Si `discCount > 1`: encabezados de disco claros (`Disc 1` + `disc.subtitle` si existe, conteo de pistas y duración total del disco + botón `Play Disc`).
         - **Colapsado limpio para cajas grandes (`collapseDiscsByDefault` cuando `discCount >= 10`):** discos inicialmente colapsados salvo el primero (o el disco que contiene la pista en reproducción), con botones discretos `Expand all` / `Collapse all` y apertura individual por disco con transición limpia.
    4. **Cierre de `OpusStageShell.tsx`:**
       - `OpusStageShell.tsx` actúa como enrutador limpio de las 5 vistas reales (`OpusExploreView`, `OpusComposersView`/`Detail`, `OpusWorksView`/`Detail`, `OpusPerformersView`/`Detail`, `OpusAlbumsView`/`Detail`) + vista unificada de búsqueda facetada interactiva + estado vacío tipográfico. Cero listas placeholder restantes.
       - Soportar navegación cruzada completa: clic en un compositor desde Works → abre `OpusComposerDetailView`; clic en una obra desde Explore/Composers/Performers/Search → abre `OpusWorkDetailView`; clic en un álbum desde Search → abre `OpusAlbumDetailView`.
    5. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `opusPerformers.test.tsx`: tabs por rol (`Conductors`, `Orchestras & Ensembles`, `Soloists`), navegación al detalle del intérprete, clic en obra y disparo de `Play Work`.
       - `opusAlbumsBoxSets.test.tsx`: render en cuadrícula de portadas con ordenamiento, apertura de `OpusAlbumDetailView`, reproducción de pista específica y de un disco individual, y prueba de Box Set de 12 discos verificando colapsado por defecto (`Expand all` / `Collapse all` y expansión individual).
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia estricta con Atelier v1.8.0 (Obsidian Dark-Cinema Matte) — CERO estética genérica de IA:
    1. `OpusAlbumsView` debe sentirse indistinguible en calidad, espaciado, proporción de portadas y fluidez de hover respecto a `LibraryView.tsx` (enriquecida con la tipografía Newsreader y el tono marfil `#EAE5DC` de Opus).
    2. `OpusAlbumDetailView` debe reflejar la misma sobriedad cinemática de `AlbumDetailPanel.tsx` (resplandor ambiental de la portada, divisores `--border-hairline`, filas planas sin cajas).
    3. Cero texto en español visible en toda la interfaz, cero cajas de KPI, cero botones redundantes de Settings en cabeceras.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido renderizar listas planas sin detalle navegable o romper el Modo Estándar (`Atelier`) y sus 662 tests base.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8` completada (**Lote 3 cerrado — listo para revisión visual integral en foobar2000**), siguiente `ola-9`, conteo exacto de tests y resumen de archivos.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las firmas exportadas de las nuevas vistas y navegación de Opus.
  </handoff_protocol>
</agent_task>
