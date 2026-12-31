# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `f52f349`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8` (**Lote 3 cerrado — listo para revisión visual integral en foobar2000**: vistas definitivas `Performers` + `OpusPerformerDetailView`, `Albums & Box Sets` + `OpusAlbumDetailView` multidisco/Box Sets con colapsado automático 10+ discos y `BookletButton`, retiro total de listas placeholder en `OpusStageShell` y navegación cruzada completa en las 5 secciones reales de Opus)
- **Siguiente oleada:** `ola-9` (Release notes y auditoría final de versión)

## Gates Verificados tras `ola-8`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 63 archivos, 782 tests: 775 previos + 7 `ola-8`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.43s) |

## Entregables Creados en `ola-8`
- `ui-src/src/components/classical/OpusPerformersView.tsx` — Directorio `Performers` 100% en inglés sin cabecera redundante ni `Configure Opus`: filtro segmentado por rol con conteos reales (`All`, `Conductors`, `Orchestras & Ensembles`, `Soloists`), ordenamiento (`Most recordings` / `Name`), portada representativa o mosaico sutil (2 o 2×2 portadas), nombre en Newsreader serif, rol y conteos (`N recordings · M works`).
- `ui-src/src/components/classical/OpusPerformerDetailView.tsx` — Detalle de intérprete con `Back to Performers`, cabecera tipográfica + arte representativo, lista de grabaciones con portada, compositor clicable, obra clicable hacia `OpusWorkDetailView`, año, specs técnicas (`LosslessWaveGlyph`) y acción `Play Work` gapless.
- `ui-src/src/components/classical/OpusAlbumsView.tsx` — Cuadrícula de portadas `Albums & Box Sets` coherente con `LibraryView.tsx`: ordenamiento (`Title A–Z`, `Composer / Artist`, `Newest`, `Oldest`), control deslizante `ThinSlider` de tamaño de portada persistido (`atelier.opusCoverSize`), filtro rápido `All` | `Box Sets` (visible solo si hay box sets), botón hover play, títulos en Newsreader, indicador de discos (`12 discs`) y specs discretas (`24-bit/96kHz`).
- `ui-src/src/components/classical/OpusAlbumDetailView.tsx` — Detalle cinemático de álbum/Box Set coherente con `AlbumDetailPanel.tsx`: resplandor ambiental extraído de la portada, compositores clicables, intérpretes, `Play Album`, `Add to Queue`, `BookletButton` si hay `.pdf`, agrupación visual de obras en disco único y soporte multidisco con encabezados (`Disc N`, subtítulo, conteo, duración, `Play Disc`), colapsado por defecto en cajas 10+ discos (salvo disco en reproducción o Disc 1) y controles `Expand all` / `Collapse all`.
- `ui-src/src/__tests__/classical/opusPerformers.test.tsx` (3 tests) — Cobertura de pestañas por rol con conteos reales, ordenamiento, detalle de intérprete, `Play Work` con pausa de shuffle + toast, salto a obra y navegación cruzada desde Works y Search.
- `ui-src/src/__tests__/classical/opusAlbumsBoxSets.test.tsx` (4 tests) — Cobertura de cuadrícula con ordenamiento, slider persistido, filtro `Box Sets`, detalle con `BookletButton` y pistas agrupadas, reproducción de pista exacta y `Play Disc`, y Box Set de 12 discos verificando colapsado por defecto (Disc 1 o disco activo), `Expand all` / `Collapse all` y apertura desde Search.

## Archivos Existentes Actualizados en `ola-8`
- `ui-src/src/components/classical/OpusStageShell.tsx` — Retiradas todas las listas placeholder; enrutador limpio de las 5 vistas reales + detalles (`Explore`, `Composers`/`Detail`, `Works`/`Detail`, `Performers`/`Detail`, `Albums & Box Sets`/`Detail`), búsqueda facetada interactiva y navegación cruzada completa con retorno contextual (`Back to <Composer>` / `<Performer>` / `<Album>` / `Works`).
- `ui-src/src/components/classical/OpusWorksView.tsx` — Añadida prop opcional `onSelectComposer` para navegar directamente al compositor desde `Works` (modos `Gallery` e `Index`).
- `ui-src/src/styles/classical.css` — Estilos Obsidian Matte para `OpusPerformersView`, `OpusPerformerDetailView`, `OpusAlbumsView` y `OpusAlbumDetailView` (0 `backdrop-filter` añadidos, degradación `prefers-reduced-motion`).

## Estado de Brechas vs SPEC tras `ola-8`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador (Fixes A–D) + `performerRoles` (190) + indexador + búsqueda facetada | `LISTO (LOTE 1 + OLA 5B)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` en Settings + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación automática de `PlayerBar` (3 líneas) y `NowPlayingView` (densidad adaptativa + `+N`) + `Booklet` PDF | `LISTO (OLA 5 + OLA 5B)` | `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `App.tsx` |
| Vistas completas `Explore` + `Composers` (grid + detalle) + retratos B&N dominio público + navegación real | `LISTO (OLA 6)` | `composerPortraits.ts`, `useComposerPortrait.ts`, `labels.ts`, `ComposerPortrait.tsx`, `OpusExploreView.tsx`, `OpusComposersView.tsx`, `OpusComposerDetailView.tsx`, `OpusStageShell.tsx` |
| Vista definitiva `Works` (`Gallery`/`Index`) + comparador desplegable `OpusWorkDetailView` + `Play Work` gapless | `LISTO (OLA 7)` | `playbackActions.ts`, `OpusWorksView.tsx`, `OpusWorkDetailView.tsx`, `OpusStageShell.tsx`, `fbActions.ts` |
| Vistas definitivas `Performers` + `Albums & Box Sets` + cierre de `OpusStageShell` y navegación cruzada completa | `LISTO (OLA 8)` | `OpusPerformersView.tsx`, `OpusPerformerDetailView.tsx`, `OpusAlbumsView.tsx`, `OpusAlbumDetailView.tsx`, `OpusWorksView.tsx`, `OpusStageShell.tsx` |
| Release notes y auditoría final v1.9 | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés:** Cero strings visibles en español en componentes de Opus.
- **Orden estricto gapless en `Play Work`:** Siempre verifica `fb.player.getOrder()` y cambia a `'default'` vía `fb.player.setOrder('default')` si el orden activo es `random` o `shuffle-*` antes de lanzar `playAlbumTracks`.
- **Regla legal/PI de retratos (SPEC §6):** Solo `deathYear !== null && deathYear <= 1965`, únicamente `thumbnail.source` vía Wikipedia REST Summary, cero biografías de terceros.
- **Continuidad de reproducción y preservación del Modo Estándar:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; 0 `backdrop-filter` nuevos en `classical.css`; 662+ tests base intactos.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
