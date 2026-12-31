# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `6fadd3e`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-7` (**Vista principal `Works` + comparador de grabaciones + acción `Play Work` gapless completados**: `playbackActions.ts` con desactivación real de shuffle/random vía `fb.player.getOrder`/`setOrder('default')` y toast `"Shuffle paused for work playback"`, `OpusWorksView` con modos `Gallery` cinemático por defecto e `Index` compacto + filtros sincronizados desde `Explore` + ordenamiento, `OpusWorkDetailView` con resplandor ambiental de portada, grabaciones comparables, `BookletButton`, `Play Next`/`Add to Queue` y lista desplegable de movimientos)
- **Siguiente oleada:** `ola-8` (Vistas definitivas de `Performers` y `Albums & Box Sets`)

## Gates Verificados tras `ola-7`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 61 archivos, 775 tests: 765 previos + 10 `ola-7`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.42s) |

## Entregables Creados en `ola-7`
- `ui-src/src/classical/playbackActions.ts` — `isShuffleOrder`, `playClassicalWork` (verifica orden activo vía `getPlaybackOrder`, desactiva `random`/`shuffle-*` llamando `setPlaybackOrder('default')` antes de `playAlbumTracks` y devuelve `{ ok, shuffleDisabled }`), `queueClassicalWork`, `playClassicalWorkNext` y constante `SHUFFLE_PAUSED_TOAST`.
- `ui-src/src/components/classical/OpusWorksView.tsx` — Vista definitiva `Works` 100% en inglés sin cabecera redundante ni `Configure Opus`: barra compacta de filtros (`All periods` / `All forms`, sincronizados con saltos desde `Explore`), orden (`Composer`, `Title`, `Recordings`, `Duration`) y toggle `Gallery` (predeterminada con portadas cinemáticas sin marcos, hover `Play Work` y badge `N recordings`) vs `Index` (lista compacta editorial con miniatura).
- `ui-src/src/components/classical/OpusWorkDetailView.tsx` — Detalle de obra con cabecera editorial y resplandor ambiental extraído de la portada principal, retorno contextual (`Back to Works` o `Back to <Composer>`), compositor clicable, lista de grabaciones comparables separadas por `1px solid var(--border-hairline)` (ordenadas por `Quality` / `Newest` / `Oldest`) con créditos, año, duración, badge técnico (`FLAC · 24-bit / 96 kHz`), `BookletButton`, `Play Work`, `Play Next`, `Add to Queue` y lista desplegable de movimientos (expandida si hay 1 grabación, colapsada si hay varias, con indicador de movimiento activo y clic para iniciar desde ese movimiento).
- `ui-src/src/__tests__/classical/playbackActions.test.ts` (5 tests) — Cobertura de `isShuffleOrder`, desactivación previa de `shuffle-tracks`/`random` antes de `playAlbumTracks`, no-op en `default`/`repeat-playlist`, orden exacto y clamping de `startMovementIndex`, `queueClassicalWork` y `playClassicalWorkNext`.
- `ui-src/src/__tests__/classical/opusWorks.test.tsx` (5 tests) — Cobertura de `Gallery` vs `Index`, filtros sincronizados desde `Explore`, apertura de `OpusWorkDetailView` y retorno al compositor de origen, despliegue/colapso de movimientos, `BookletButton`, `Play Next`/`Add to Queue` y toast `"Shuffle paused for work playback"`.

## Archivos Existentes Actualizados en `ola-7`
- `ui-src/src/services/fbActions.ts` — Añadidos wrappers `getPlaybackOrder()` y `setPlaybackOrder(order)` en la frontera de servicio del SDK.
- `ui-src/src/classical/index.ts` — Re-exporta `playbackActions` (`isShuffleOrder`, `playClassicalWork`, `queueClassicalWork`, `playClassicalWorkNext`, `SHUFFLE_PAUSED_TOAST`, `PlayClassicalWorkResult`).
- `ui-src/src/components/classical/OpusStageShell.tsx` — Conecta `playClassicalWork` (con toast cuando se pausa shuffle) a `OpusExploreView`, `OpusComposerDetailView`, `OpusWorksView`, `OpusWorkDetailView` y búsqueda; renderiza `OpusWorksView` y `OpusWorkDetailView` full-bleed con retorno contextual al compositor de origen y `onToast`.
- `ui-src/src/App.tsx` — Pasa `onToast={showToast}` a `OpusStageShell`.
- `ui-src/src/styles/classical.css` — Estilos Obsidian Matte para `OpusWorksView` (`Gallery` e `Index`) y `OpusWorkDetailView` (hero ambiental, bloques de grabación con hairline y lista de movimientos desplegable; 0 `backdrop-filter` añadidos, degradación `prefers-reduced-motion`).
- `ui-src/src/__tests__/classical/opusExploreComposers.test.tsx` y `opusShell.test.tsx` — Ajustadas aserciones async tras conectar `playClassicalWork`.

## Estado de Brechas vs SPEC tras `ola-7`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador (Fixes A–D) + `performerRoles` (190) + indexador + búsqueda facetada | `LISTO (LOTE 1 + OLA 5B)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` en Settings + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación automática de `PlayerBar` (3 líneas) y `NowPlayingView` (densidad adaptativa + `+N`) + `Booklet` PDF | `LISTO (OLA 5 + OLA 5B)` | `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `App.tsx` |
| Vistas completas `Explore` + `Composers` (grid + detalle) + retratos B&N dominio público + navegación real | `LISTO (OLA 6)` | `composerPortraits.ts`, `useComposerPortrait.ts`, `labels.ts`, `ComposerPortrait.tsx`, `OpusExploreView.tsx`, `OpusComposersView.tsx`, `OpusComposerDetailView.tsx`, `OpusStageShell.tsx` |
| Vista definitiva `Works` (`Gallery`/`Index`) + comparador desplegable `OpusWorkDetailView` + `Play Work` gapless | `LISTO (OLA 7)` | `playbackActions.ts`, `OpusWorksView.tsx`, `OpusWorkDetailView.tsx`, `OpusStageShell.tsx`, `fbActions.ts` |
| Vistas definitivas `Performers` + `Albums & Box Sets` | `PENDIENTE` | Previsto para `ola-8` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés:** Cero strings visibles en español en componentes de Opus.
- **Orden estricto gapless en `Play Work`:** Siempre verifica `fb.player.getOrder()` y cambia a `'default'` vía `fb.player.setOrder('default')` si el orden activo es `random` o `shuffle-*` antes de lanzar `playAlbumTracks`.
- **Regla legal/PI de retratos (SPEC §6):** Solo `deathYear !== null && deathYear <= 1965`, únicamente `thumbnail.source` vía Wikipedia REST Summary, cero biografías de terceros.
- **Continuidad de reproducción y preservación del Modo Estándar:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; 0 `backdrop-filter` nuevos en `classical.css`.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
