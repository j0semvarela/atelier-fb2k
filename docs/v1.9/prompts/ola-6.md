<agent_task id="ola-6" branch="feat/v1.9-classical-mode">
  <objective>
    Construir las vistas reales de **Explore** y **Composers** (con detalle de compositor y retratos en blanco y negro de dominio público) dentro de `ui-src/src/components/classical/`, eliminar el encabezado grande redundante y el botón redundante `Configure Opus` en el área principal de Opus, y conectar la navegación real entre secciones.
    FUERA DE ALCANCE: Vistas definitivas de `Works` + `Play Work` (`ola-7`) y de `Performers` + `Albums & Box Sets` (`ola-8`), aunque el router de Opus ya puede navegar hacia una obra o grabación seleccionada.
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§4.1, §4.2, §5 y §6), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/components/LibraryView.tsx`, `ui-src/src/components/library/AlbumShowcaseCarousel.tsx` (o los componentes de hero/carrusel existentes en `ui-src/src/components/library/`), `ui-src/src/styles/library.css`, `ui-src/src/styles/classical.css` y `ui-src/src/components/classical/OpusStageShell.tsx`.
    3. Revisa `ui-src/index.html` y `ui-src/src/services/fbActions.ts` (`httpGetText`) para verificar si existe CSP y cómo realiza Atelier peticiones HTTP seguras o carga de imágenes remotas.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **UI 100% en Inglés y Eliminación de Cabecera Redundante:**
       - Todos los textos visibles estrictamente en inglés.
       - Eliminar por completo el gran título repetido de sección (`Explore`, `Composers`, etc.) en el tope del escenario y eliminar el botón redundante `Configure Opus` (el icono de Settings ya existe en `PlayerBar`). Solo en el estado vacío (`trackCount === 0`) mostrar un estado vacío puramente tipográfico sin caja con un botón discreto `Open Opus Settings`.
       - Cuando haya búsqueda activa (`searchQuery.trim() !== ''`), mostrar resultados interactivos y clicables de `searchClassicalIndex` (abriendo compositor, obra o álbum correspondiente).
    2. **Retratos en Blanco y Negro de Compositores — Dominio Público (`ui-src/src/classical/composerPortraits.ts` + `useComposerPortrait.ts`):**
       - **Regla legal/PI estricta (SPEC §6):** Solo buscar retrato remoto para compositores históricos fallecidos (`deathYear !== null && deathYear <= 1965`, evitando fotos con derechos de autor de compositores vivos o recientes). Prohibido hardcodear URLs con hashes inventados de Wikimedia y prohibido copiar/mostrar biografías de terceros.
       - Usar el endpoint oficial `[https://en.wikipedia.org/api/rest_v1/page/summary/](https://en.wikipedia.org/api/rest_v1/page/summary/)<encodeURIComponent(canonicalName)>` únicamente para extraer `thumbnail.source` (con `AbortController`, caché en memoria + persistencia en `localStorage` `'atelier.composerPortraits.v1'` con TTL de 30 días y guardado de negativos para no reintentar indefinidamente).
       - Renderizar el retrato con tratamiento monocromático editorial consistente (`filter: grayscale(100%) contrast(1.12) brightness(0.92)`, viñeta sutil fundida al fondo oscuro).
       - **Fallback impecable:** mientras carga, sin internet o para compositores posteriores a 1965, renderizar un monograma tipográfico refinado en Newsreader serif sobre superficie oscura neutra (cero iconos genéricos ni imágenes rotas).
    3. **Vista `Explore` (`ui-src/src/components/classical/OpusExploreView.tsx`) — Sala de escucha editorial:**
       - **Featured Work Hero:** bloque superior cinemático con resplandor ambiental extraído de la portada de la grabación destacada (`extractPaletteFromUrl` + `useArtwork`), portada grande limpia, compositor en versalitas, título de obra en Newsreader serif, director/orquesta/solistas, duración total y especificaciones técnicas (`24-bit / 96 kHz`), botón principal `Play Work` (usando reproducción en orden de movimientos; en `ola-7` se conectará al helper gapless final), botón discreto `View Work` y botón discreto `Another work` para rotar inteligentemente entre obras de la biblioteca.
       - **Franja Editorial de Períodos y Formas:** botones/chips tipográficos abiertos sin cajas pesadas mostrando ÚNICAMENTE los períodos (`Baroque`, `Classical`, `Romantic`, `20th Century`, `Contemporary`, etc.) y formas (`Symphony`, `Concerto`, `Sonata`, `Quartet`, `Chamber`, `Opera`, etc.) que realmente tienen obras en la biblioteca; al hacer clic, navegan a `Works` pre-filtrado por ese período o forma.
       - **Estanterías cinemáticas horizontales con portadas y desvanecimiento en bordes (estilo Atelier):**
         - `Recently Added Works`: obras completas recientes luciendo portada de disco, compositor, título en Newsreader y duración total (nunca movimientos sueltos).
         - `By Listening Time`: selector segmentado discreto (`Under 20 min` | `20–45 min` | `45+ min`) mostrando obras filtradas por duración real con portada.
         - `Compare Interpretations`: solo se renderiza si existen obras con `recordings.length >= 2`, mostrando cuántas grabaciones hay disponibles y abriendo el comparador en un clic.
    4. **Vista `Composers` y Detalle (`ui-src/src/components/classical/OpusComposersView.tsx` + `OpusComposerDetailView.tsx`):**
       - **Catálogo de compositores:** cuadrícula editorial interactiva (sin tarjetas pesadas con bordes gruesos) mostrando retrato B&N / monograma, nombre en Newsreader serif, años de vida (`1860–1911`), período y conteo de obras (`2 works · 2 recordings`), con filtro discreto por período y ordenamiento (`Last name`, `Chronological`, `Most works`).
       - **Detalle de compositor (`OpusComposerDetailView`):** botón `Back to Composers`, cabecera editorial con retrato B&N, nombre en Newsreader, años, período y nacionalidad (solo datos factuales del diccionario local, cero biografías), seguida de sus **Obras agrupadas** (NO lista plana de álbumes) con portada representativa de su grabación principal, catálogo, forma, conteo de grabaciones y clic directo a la obra / reproducción.
    5. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `composerPortraits.test.ts`: bloquea peticiones para compositores con `deathYear === null` o `deathYear > 1965`, cachea respuestas válidas de Wikipedia REST summary y cae limpio a `null` ante errores de red.
       - `opusExploreComposers.test.tsx`: verifica ausencia de título redundante y botón `Configure Opus` en estado poblado, rotación de `Another work`, filtros de `By Listening Time`, render de `Compare Interpretations` solo con ≥2 grabaciones, cuadrícula de compositores con retratos/monograma y navegación al detalle agrupado por obras.
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia estricta con Atelier v1.8.0 (Obsidian Dark-Cinema Matte) — CERO estética genérica de IA:
    1. PROHIBIDO crear cajas de KPI/métricas, gradientes neón, bordes brillantes, sombras pesadas o tarjetas cerradas alrededor de cada elemento.
    2. El Hero de Explore y las estanterías con portadas deben heredar el lenguaje visual, radios, hover suave (`--motion-hover-in`), desvanecimiento lateral y fondos ambientales de `LibraryView.tsx` y `library.css`.
    3. Reutilizar únicamente tokens de `base.css` y `classical.css` (`--font-serif`, `--text-primary`, `--border-hairline`, `--bg-hover`, `--popover-glass-*`).
    4. Retratos de compositores siempre monocromáticos y sobrios, integrados al lienzo oscuro sin marcos chillones.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido hardcodear biografías, URLs inventadas de Wikimedia o texto en español en la UI.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-6` completada, siguiente `ola-7` y conteo de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las nuevas vistas y `composerPortraits.ts`.
  </handoff_protocol>
</agent_task>
