<agent_task id="ola-8c" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar el rediseño visual integral de las 5 vistas de Opus para alinearlas al nivel editorial y cinemático de Atelier v1.8.0 (cero cajitas, cero mayúsculas forzadas, cero portadas clonadas innecesarias):
    1. **Explore:** Hero con botón de dados sin texto; `Recently Added Albums` (en vez de Works repetidos); `Periods` con arte clásico de dominio público verificado y `Forms` con fondos de portada propios atenuados; `By Listening Time` sin caja; nuevas estanterías editoriales (*Composer in Focus*, *Hi-Res Masterworks*, *Chamber & Solo / Orchestral*).
    2. **Composers & Detail:** subtítulos en `Newsreader Italic`, verificación real de licencia libre en Wikimedia Commons para permitir retratos B&N de compositores del siglo XX (ej. Ginastera) con cumplimiento legal estricto; detalle enriquecido con resplandor ambiental, `Play All`, toggle **Grid / List**, filtro por forma/ordenamiento y franja de álbumes/intérpretes relacionados.
    3. **Works & Detail:** vista predeterminada de catálogo editorial agrupado por compositor (evitando el muro de portadas repetidas) con toggle sin caja a `Gallery`; **`OpusWorkDetailView` completamente rediseñado** (1 sola portada cinemática + elenco completo + movimientos directos cuando hay 1 grabación; selector compacto de interpretaciones cuando hay 2+).
    4. **Performers:** eliminar el mosaico de portadas repetidas y mostrar **fotografías en blanco y negro de instrumentos / orquesta / dirección** (dominio público / CC verificado vía Wikimedia Commons API con caché local + fallback monograma Newsreader) y el instrumento real (`Violin`, `Piano`, `Conductor`, `Orchestra / Ensemble`).
    5. **Albums & Box Sets:** subtítulo `Newsreader Italic` en cuadrícula; cabecera descongestionada en `OpusAlbumDetailView`, filas limpias de 1 sola línea (únicamente número, título/movimiento y duración, sin compositor/featuring debajo) y acceso discreto a **`Group as Work`**.
    FUERA DE ALCANCE: Lazy-loading / code-splitting del bundle y preparación de release `v1.9.0` (`ola-9`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§4, §5 y §6), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/classical/composerPortraits.ts`, `ui-src/src/components/classical/OpusExploreView.tsx`, `OpusComposersView.tsx`, `OpusComposerDetailView.tsx`, `OpusWorksView.tsx`, `OpusWorkDetailView.tsx`, `OpusPerformersView.tsx`, `OpusPerformerDetailView.tsx`, `OpusAlbumsView.tsx`, `OpusAlbumDetailView.tsx`, `OpusStageShell.tsx` y `GroupAsWorkModal.tsx`.
    3. Lee `ui-src/src/styles/classical.css`, `ui-src/src/styles/library.css` y `ui-src/src/styles/album.css`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Resolución de Arte Libre Verificado (`ui-src/src/classical/wikimediaMedia.ts` + actualización de `composerPortraits.ts`):**
       - **Regla legal/PI estricta (SPEC §6):** Prohibido hardcodear URLs de Wikimedia con hashes inventados, prohibido mostrar imágenes sin licencia libre verificada y prohibido copiar biografías.
       - Crear helper `fetchVerifiedWikimediaThumbnail(pageTitle: string, opts?: { allowLiveFallbackForPublicDomain?: boolean; signal?: AbortSignal })` que consulte Wikipedia/Wikimedia Commons API (`action=query&prop=pageimages|imageinfo&iiprop=extmetadata|url&piprop=thumbnail|name`) y verifique en `extmetadata.LicenseShortName` que la licencia sea libre (`Public domain`, `PD`, `CC0`, `CC BY`, `CC BY-SA`, `CC-BY`). Guardar resultados (incluyendo negativos) en `localStorage` con TTL de 30 días.
       - **Retratos de Compositores (`composerPortraits.ts`):** mantener consulta directa para históricos (`deathYear !== null && deathYear <= 1965`) y habilitar también la búsqueda con verificación estricta de licencia libre para compositores fallecidos posteriores a 1965 (como Alberto Ginastera, Shostakovich, Britten, etc.), cayendo al monograma Newsreader si no existe imagen libre verificada.
       - **Arte de Períodos (`PERIOD_ART_PAGES`):** mapear cada período clásico a una pintura histórica famosa de dominio público (ej. `medieval`: Giotto, `renaissance`: Botticelli/Rafael, `baroque`: Vermeer *The Music Lesson*, `classical`: Canaletto / Jacques-Louis David, `romantic`: Caspar David Friedrich *Wanderer above the Sea of Fog*, `20th-century`: Claude Monet *Water Lilies*, `contemporary`: textura minimalista CSS oscura sin foto), renderizado oscurecido/desaturado detrás del texto Newsreader del período.
       - **Fotografías B&N de Instrumentos / Roles para `Performers` (`INSTRUMENT_PHOTO_PAGES`):** mapear cada instrumento/rol (`Violin`, `Piano`, `Cello`, `Viola`, `Flute`, `Clarinet`, `Oboe`, `Trumpet`, `Horn`, `Harp`, `Organ`, `Guitar`, `Soprano`/`Voice`, `Conductor`, `Orchestra / Ensemble`, `String Quartet`, `Choir`, `Soloist`) a un artículo estándar de Wikipedia/Commons de ese instrumento/concepto (ej. `'Violin'`, `'Grand piano'`, `'Cello'`, `'Symphony orchestra'`, `'Conducting'`, `'String quartet'`), resolviendo una foto verificada de licencia libre, renderizada en **blanco y negro de alto contraste** coherente con `Composers`, con fallback elegante a un monograma tipográfico Newsreader si no hay conexión o falla la consulta.
    2. **Rediseño de `OpusExploreView.tsx`:**
       - **Hero:** dejar el botón de rotación solo con el icono de dados (`aria-label="Another work"`, `title="Another work"`, sin texto visible al lado); compositor en formato normal; sin cajitas.
       - **Periods & Forms:** sustituir las dos líneas planas vacías por una franja editorial atractiva:
         - Tarjetas apaisadas sobrias para **Periods** activos con la pintura clásica de dominio público muy atenuada de fondo, título en Newsreader y conteo discreto.
         - Tarjetas apaisadas sobrias para **Forms** activos usando de fondo muy oscurecido y suavizado la portada de una grabación real del usuario de esa forma, con título en Newsreader y conteo discreto.
       - **`Recently Added Works` → `Recently Added Albums`:** mostrar álbumes únicos recientes (sin repetir la misma carátula 3–4 veces), clicables hacia `OpusAlbumDetailView`, con subtítulo en `Newsreader Italic`.
       - **`By Listening Time`:** eliminar el contenedor en caja y usar pestañas abiertas en línea sin borde; mostrar obras filtradas por duración.
       - **Nuevas secciones editoriales (se renderizan solo cuando tienen contenido real en la biblioteca):**
         - **Composer in Focus:** franja horizontal sobria destacando un compositor de la biblioteca con su retrato B&N, años en `Newsreader Italic`, acceso directo a su detalle y sus principales obras/álbumes (rota junto con los dados o con su propio botón de dados discreto).
         - **Hi-Res Masterworks:** carrusel audiophile con obras/grabaciones `isHiRes` o `isDsd` (deduplicado por álbum o mostrando variedad de portadas).
         - **By Scale (`Chamber & Solo` | `Orchestral & Concertos`):** pestaña abierta en línea que separa música íntima (solo, sonata, cuarteto, cámara) de gran repertorio orquestal (sinfonías, conciertos, suites, ópera).
    3. **Rediseño de `OpusComposersView.tsx` y `OpusComposerDetailView.tsx`:**
       - Quitar cajitas de los filtros de período y ordenamiento; usar controles abiertos en línea.
       - Debajo del nombre del compositor en la cuadrícula: `1810–1849 · Romantic` en **`Newsreader Italic`** y `2 works · 2 recordings` en línea discreta con `font-variant-numeric: tabular-nums`.
       - En `OpusComposerDetailView`: cabecera con resplandor ambiental sutil, formato normal (`Romantic · Russian`), botón principal `Play All` (reproduce las obras del compositor en orden), controles abiertos sin caja para alternar **Grid / List**, filtrar por **Form** (si tiene >1 forma) y ordenar (`Title`, `Duration`, `Recordings`), y debajo una franja discreta de **Albums** y **Performers** vinculados a ese compositor (clicable hacia sus detalles).
    4. **Rediseño de `OpusWorksView.tsx` y `OpusWorkDetailView.tsx`:**
       - En `OpusWorksView`: quitar cajitas y mayúsculas; establecer como vista predeterminada un **Catálogo Editorial agrupado por compositor** (`Catalog` — filas amplias limpias con miniatura nítida de portada, obra en Newsreader, forma/duración/intérpretes y `2 recordings` sin caja, evitando el muro repetitivo de portadas cuadradas) con opción abierta en línea para cambiar a `Gallery`.
       - En **`OpusWorkDetailView`** (rediseño completo):
         - **Si la obra tiene 1 grabación:** layout unificado estilo `AlbumDetailPanel` — UNA sola portada grande con resplandor ambiental, compositor clicable en formato normal, título en Newsreader, elenco completo (`soloists · conductors · ensembles`, clicables hacia `OpusPerformerDetailView`), metadatos (`year · duration · FLAC 24-bit / 96 kHz`), botón `Play Work` + botones ghost sin caja (`Play Next`, `Add to Queue`, `BookletButton` si hay PDF) y la **lista de movimientos directamente debajo** sin sección redundante `Recordings 1` ni `Hide movements`.
         - **Si la obra tiene 2+ grabaciones:** mismo encabezado cinemático superior reflejando la grabación activa + barra limpia horizontal de selección de interpretaciones (`Recordings (2)`) donde elegir otra grabación cambia portada, elenco, calidad y lista de movimientos al instante (con botón `Play Work` por grabación).
    5. **Rediseño de `OpusPerformersView.tsx` y `OpusPerformerDetailView.tsx`:**
       - Quitar cajitas de los filtros (`All`, `Conductors`, `Orchestras & Ensembles`, `Soloists`) y del ordenamiento; quitar mayúsculas forzadas.
       - **Reemplazar el mosaico de portadas repetidas** por retratos/fotografías en **blanco y negro de instrumentos / orquesta / dirección** correspondientes a `performer.instrumentLabel` (mismo lenguaje monocromático de alto contraste que `Composers`, con fallback limpio a monograma Newsreader).
       - Mostrar `performer.instrumentLabel` (`Violin`, `Piano`, `Conductor`, `Orchestra / Ensemble`) en `Newsreader Italic` debajo del nombre, en lugar de `SOLOIST`.
       - En `OpusPerformerDetailView`: cabecera editorial limpia con la foto B&N del instrumento/rol, formato normal y sus grabaciones clicables/reproducibles.
    6. **Pulido de `OpusAlbumsView.tsx` y `OpusAlbumDetailView.tsx`:**
       - En `OpusAlbumsView`: subtítulo de compositores en `Newsreader Italic` + año/calidad en `tabular-nums`.
       - En `OpusAlbumDetailView`:
         - Más aire vertical en la cabecera (agrupar compositores largos limpiamente, sin amontonar metadatos ni encerrar `Add to Queue` en cajita).
         - Encabezados de obra en formato normal (sin mayúsculas).
         - **Filas de pista estrictamente de 1 sola línea:** mostrar únicamente número de pista, título limpio de la pista/movimiento y duración — **ELIMINAR** cualquier subtítulo de compositor o featuring debajo del nombre de la pista.
         - Añadir un botón ghost discreto **`Group as Work`** en la cabecera del álbum que abra `GroupAsWorkModal` precargado con las pistas del álbum y refresque el índice tras guardar.
    7. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `wikimediaMedia.test.ts`: verifica aceptación de licencias libres (`Public domain`, `CC BY-SA 4.0`, `CC0`) y rechazo estricto de imágenes sin licencia libre o `All rights reserved`, caché TTL y fallback limpio sin red.
       - Actualizar y ampliar `opusExploreComposers.test.tsx`, `opusWorks.test.tsx`, `opusPerformers.test.tsx` y `opusAlbumsBoxSets.test.tsx` cubriendo: botón de dados sin texto en Hero, `Recently Added Albums`, `Composer in Focus`, `Hi-Res Masterworks`, `OpusComposerDetailView` Grid/List, `OpusWorkDetailView` unificado de 1 grabación vs 2+ grabaciones, `OpusPerformersView` con `instrumentLabel` y foto B&N de instrumento (sin mosaico de portadas), y `OpusAlbumDetailView` con filas limpias de 1 línea + apertura de `GroupAsWorkModal`.
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia absoluta con Atelier v1.8.0 (Obsidian Dark-Cinema Matte) — CERO estética de IA:
    1. CERO cajitas, píldoras con borde grueso o contenedores encapsulados en barras de filtro, ordenamiento, toggles de vista o botones secundarios.
    2. CERO `text-transform: uppercase` en nombres de compositores, encabezados, etiquetas de período/forma o roles.
    3. Unidad tipográfica en todo Opus: Newsreader para títulos/nombres principales, `Newsreader Italic` para subtítulos editoriales (años·período, compositor en tarjetas de álbum, instrumento en Performers, movimiento en Now Playing), sans-serif limpia con `tabular-nums` para metadatos técnicos y conteos.
    4. Todas las fotos de compositores e instrumentos con tratamiento monocromático editorial consistente, y el arte de `Periods` muy contenido y oscurecido para que nunca compita con el texto.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido hardcodear URLs de Wikimedia con hashes inventados, mostrar imágenes sin licencia verificada o dejar textos en español en la UI.
    - Prohibido romper cualquiera de los tests del Modo Estándar (`Atelier`).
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8c` completada (**Rediseño editorial de Opus listo para inspección visual en foobar2000**), siguiente `ola-9`, y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `wikimediaMedia.ts` y las firmas actualizadas de las vistas rediseñadas.
  </handoff_protocol>
</agent_task>
