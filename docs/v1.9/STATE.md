# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `f4e2ee5`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8c` (**Rediseño editorial de Opus listo para inspección visual en foobar2000**: Helper `wikimediaMedia.ts` con verificación estricta de licencia libre en Wikimedia Commons y caché TTL 30 días; retratos B&N de compositores post-1965 verificados + arte de dominio público para `Periods` + fotografía B&N de instrumentos para `Performers`; rediseño integral de `Explore`, `Composers`/`Detail`, `Works` (`Catalog` predeterminado) + `OpusWorkDetailView` unificado, `Performers`/`Detail`, y `Albums` con filas estrictas de 1 línea y `Group as Work`)
- **Siguiente oleada:** `ola-9` (Lazy-loading / code-splitting del bundle, auditoría final y preparación de release `v1.9.0`)

## Gates Verificados tras `ola-8c`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 68 archivos, 805 tests: 798 previos + 7 `ola-8c`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 3.23s) |

## Entregables Creados en `ola-8c`
- `ui-src/src/classical/wikimediaMedia.ts` — Helper `fetchVerifiedWikimediaThumbnail` consultando Wikipedia/Wikimedia Commons API (`action=query&prop=pageimages|imageinfo&iiprop=extmetadata|url&piprop=thumbnail|name`) con validación estricta `isVerifiedFreeLicense` (`Public domain`, `PD`, `CC0`, `CC BY`, `CC BY-SA`, `CC-BY`), caché en memoria + `localStorage` TTL 30 días (positivos y negativos), mapas `PERIOD_ART_PAGES` y `INSTRUMENT_PHOTO_PAGES`.
- `ui-src/src/classical/useWikimediaThumbnail.ts` — Hook React con cancelación `AbortController` y lectura síncrona de caché para arte de `Periods` y fotografía B&N de `Performers`.
- `ui-src/src/components/classical/PerformerPortrait.tsx` — Retrato monocromático de alto contraste para instrumentos/roles (`Violin`, `Piano`, `Conductor`, `Orchestra / Ensemble`, etc.) con fallback tipográfico a monograma `Newsreader`.
- `ui-src/src/__tests__/classical/wikimediaMedia.test.ts` (5 tests) — Verifica aceptación de licencias libres, rechazo de `All rights reserved`/`Fair use`/sin licencia, caché TTL 30 días, fallback offline/aborto y mapas de períodos/instrumentos.

## Archivos Existentes Actualizados en `ola-8c`
- `ui-src/src/classical/composerPortraits.ts`, `ui-src/src/classical/index.ts` — Mantiene bloqueo total para compositores vivos (`deathYear === null`), consulta directa para históricos (`<= 1965`) y habilita búsqueda con verificación estricta de licencia libre vía `fetchVerifiedWikimediaThumbnail` para fallecidos post-1965 (ej. Ginastera, Shostakovich, Britten).
- `ui-src/src/components/classical/OpusExploreView.tsx` — Hero con botón de dados sin texto (`aria-label="Another work"`); tarjetas apaisadas editoriales de `Periods` (arte PD atenuado) y `Forms` (portadas suavizadas); `Recently Added Albums` (álbumes únicos clicables con subtítulo `Newsreader Italic`); `By Listening Time` con pestañas abiertas sin caja; nuevas secciones `Composer in Focus`, `Hi-Res Masterworks` y `By Scale` (`Chamber & Solo` | `Orchestral & Concertos`).
- `ui-src/src/components/classical/OpusComposersView.tsx`, `OpusComposerDetailView.tsx` — Filtros/ordenamiento abiertos sin caja; años·período en `Newsreader Italic` y conteos `tabular-nums`; detalle full-bleed con resplandor ambiental, `Play All`, toggle abierto **List / Grid**, filtro por forma, ordenamiento y franjas interactivas de `Albums` y `Performers` relacionados.
- `ui-src/src/components/classical/OpusWorksView.tsx`, `OpusWorkDetailView.tsx` — Vista predeterminada `Catalog` agrupada por compositor con toggle abierto a `Gallery`; `OpusWorkDetailView` unificado (1 sola portada cinemática + elenco clicable hacia `Performers` + movimientos directos sin `Recordings 1` ni `Hide movements` en 1 grabación; barra horizontal selectora de interpretaciones + `Play Work` por grabación cuando hay 2+).
- `ui-src/src/components/classical/OpusPerformersView.tsx`, `OpusPerformerDetailView.tsx` — Eliminado el mosaico de portadas repetidas; fotografía B&N de instrumentos/roles vía `PerformerPortrait` + `instrumentLabel` en `Newsreader Italic` + controles abiertos sin caja.
- `ui-src/src/components/classical/OpusAlbumsView.tsx`, `OpusAlbumDetailView.tsx`, `OpusStageShell.tsx`, `ui-src/src/styles/classical.css` — Subtítulos `Newsreader Italic` en tarjetas de álbum; cabecera descongestionada con agrupación limpia de compositores largos, filas estrictas de 1 sola línea (número, título/movimiento, duración) y acceso ghost a `Group as Work`; enrutamiento full-bleed y cross-navigation completa.
- `ui-src/src/__tests__/classical/composerPortraits.test.ts` (+1 test), `opusExploreComposers.test.tsx`, `opusWorks.test.tsx`, `opusPerformers.test.tsx`, `opusAlbumsBoxSets.test.tsx` (+1 test), `opusShell.test.tsx` — Cobertura integral de las 5 vistas rediseñadas y licencia verificada.

## Estado de Brechas vs SPEC tras `ola-8c`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge (`writeWorkTagBatch`) + diccionario (253) + normalizador v2 + `performerRoles` + indexador + búsqueda + `wikimediaMedia` | `LISTO (LOTE 1 + OLA 5B + OLA 8B–8C)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación editorial `PlayerBar` y `NowPlayingView` + `Booklet` PDF + `GroupAsWorkModal` | `LISTO (OLA 5 + OLA 5B + OLA 8B)` | `playbackDisplay.ts`, `BookletButton.tsx`, `GroupAsWorkModal.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `classical.css` |
| Rediseño editorial completo de las 5 vistas de `Opus` (`Explore`, `Composers`, `Works`, `Performers`, `Albums & Box Sets`) | `LISTO (OLA 8C)` | `ui-src/src/components/classical/*`, `ui-src/src/styles/classical.css` |
| Lazy-loading del bundle, release notes y auditoría final `v1.9.0` | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés y tipografía editorial unificada:** Cero strings visibles en español en Opus; cero `text-transform: uppercase`, cero `all-small-caps`, cero `backdrop-filter` y cero cajitas en filtros/toggles de `classical.css`.
- **Orden estricto gapless en `Play Work` / `Play All`:** Verifica `fb.player.getOrder()` y cambia a `'default'` si el orden activo es `random` o `shuffle-*`.
- **Regla legal/PI estricta (SPEC §6):** Compositores vivos bloqueados; históricos (`<= 1965`) vía Wikipedia REST Summary; fallecidos post-1965, arte de `Periods` e instrumentos de `Performers` únicamente tras verificar licencia libre en `extmetadata.LicenseShortName` vía `wikimediaMedia.ts`; cero URLs hardcodeadas, cero biografías de terceros.
- **Continuidad de reproducción y preservación del Modo Estándar:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; suite base intacta.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
