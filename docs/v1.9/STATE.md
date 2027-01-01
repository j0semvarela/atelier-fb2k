# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `3284267`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8b` (**Saneamiento de datos, tipografía y reproducción de Opus**: Normalizador v2 para aperturas sin romano, prefijos de compositor duplicados, herencia inteligente de orquesta sin contaminación cruzada y extracción de arreglos/transcripciones `arrangementNote`; diccionario ampliado de directores e instrumentos reales `resolvePerformerInstrument` + `instrumentLabel`; herramienta `"Group as Work"` con `writeWorkTagBatch` + `GroupAsWorkModal`; eliminación total de `text-transform: uppercase`, `all-small-caps` y cajitas/píldoras en controles de Opus + jerarquía editorial mejorada en `NowPlayingView` y `PlayerBar`)
- **Siguiente oleada:** `ola-8c` (Rediseño estructural de las 5 vistas de `Opus`)

## Gates Verificados tras `ola-8b`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 67 archivos, 798 tests: 782 previos + 16 `ola-8b`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.96s) |

## Entregables Creados en `ola-8b`
- `ui-src/src/components/classical/GroupAsWorkModal.tsx` — Modal ligero reutilizando `ModalShell` para seleccionar pistas de un álbum, definir título canónico de obra (y compositor opcional), previsualizar la agrupación y escribir `WORK` en lote con guarda de inicialización en transición `false→true`, `savingRef` anti-reentrancia, bloqueo de cierre durante guardado y re-hidratación dirigida sin sobrescribir el toast de confirmación.
- `ui-src/src/__tests__/classical/ola8bNormalizer.test.ts` (4 tests) — Fixtures reales de *Eclipse* (*Carmen Fantasy* con `Introduction. Allegro moderato` + 3 movimientos sin caer a `"Eclipse"`), *Homage to Heifetz* (`Ponce: Estrellita` → `Estrellita`, `Debussy: Préludes...` con `(Arr. Spindler...)` en `arrangementNote`), y herencia segura de `Berliner Philharmoniker` para Abbado/Debussy manteniendo aisladas las dos orquestas de Chopin 1 & 2 (Rubinstein).
- `ui-src/src/__tests__/classical/performerRoles.test.ts` (3 tests) — Validación de directores ampliados (`Andrés Orozco-Estrada`, `Manfred Honeck`, `Kurt Masur`, etc.), `resolvePerformerInstrument` (directores, subtipos de ensamble, diccionario de 235 solistas, hints explícitos, inferencia contextual y fallback `'Soloist'`) y persistencia de `instrumentLabel` en `buildClassicalIndex`.
- `ui-src/src/__tests__/classical/groupAsWork.test.tsx` (6 tests) — Validación de `writeWorkTagBatch` (validación, `fb.metadata.writeBatch` esperando `metadata:writeComplete` con timeout, invalidación selectiva de caché, manejo de error/aborto asíncrono y fallback secuencial reutilizando `writeTrackMetadata`), flujo interactivo de `GroupAsWorkModal`, preservación de edición ante re-renders de `OpusAlbumDetailView` y bloqueo de cierre/re-envío durante guardado.
- `ui-src/src/__tests__/classical/ola8bTypographyUi.test.tsx` (2 tests) — Verificación estática de cero `text-transform: uppercase`, cero `all-small-caps` y cero `backdrop-filter` en `classical.css`, movimiento en Newsreader Italic, y render de `NowPlayingView` (1 movimiento `.is-single-movement` vs multimovimiento con tooltip de arreglo) y `PlayerBar`.

## Archivos Existentes Actualizados en `ola-8b`
- `ui-src/src/classical/normalizer.ts` — Normalizador v2: aperturas sin numeral (`Introduction`, `Introduzione`, `Prélude`, `Overture`, `Vorspiel`, `Sinfonia`, etc.) como índice `0` con anclaje de título desde `WORK` o pista con prefijo sin caer al título genérico del álbum; remoción de prefijos de apellido/nombre de compositor duplicados; herencia inteligente de ensamble único desde `albumArtist` si el álbum no mezcla múltiples orquestas; `extractArrangementNote` hacia `arrangementNote`.
- `ui-src/src/classical/performerRoles.ts` — Diccionario ampliado de directores (248 entradas), diccionario curado `KNOWN_SOLOIST_INSTRUMENTS` (235 solistas) y `resolvePerformerInstrument`.
- `ui-src/src/classical/types.ts`, `ui-src/src/classical/classicalIndex.ts`, `ui-src/src/classical/playbackDisplay.ts`, `ui-src/src/classical/useClassicalLibrary.ts`, `ui-src/src/classical/index.ts` — Campos `arrangementNote?: string` e `instrumentLabel: string`, cálculo de `instrumentLabel` en indexación, propagación de `arrangementNote` a `ClassicalPlaybackMeta` y `refreshClassicalTags` para re-hidratación dirigida de tags sin borrado masivo de cachés.
- `ui-src/src/classical/bridge.ts`, `ui-src/src/__tests__/helpers/mockFbSdk.ts` — `writeWorkTagBatch` suscrito previamente a `metadata:writeComplete` (con timeout y manejo de error/aborto por pista) con fallback secuencial vía `writeTrackMetadata` e invalidación selectiva de caché al confirmar escritura en disco; `mockFbSdk` emite `metadata:writeComplete` por elemento en `metadata.writeBatch`.
- `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/components/classical/OpusPerformersView.tsx`, `ui-src/src/components/classical/OpusPerformerDetailView.tsx`, `ui-src/src/components/classical/OpusAlbumDetailView.tsx`, `ui-src/src/components/classical/OpusStageShell.tsx`, `ui-src/src/App.tsx`, `ui-src/src/styles/classical.css` — Limpieza tipográfica global (0 `uppercase`, controles abiertos sin cajitas), instrumentos reales en Performers, integración memoizada de `GroupAsWorkModal` en `OpusAlbumDetailView` conectada a `refreshClassicalTags` en `App.tsx`, y jerarquía refinada en `NowPlayingView` / `PlayerBar`.
- `ui-src/src/__tests__/classical/useClassicalLibrary.test.ts` (+1 test) — Regresión de `refreshClassicalTags` verificando re-hidratación dirigida sin borrado de caché global.

## Estado de Brechas vs SPEC tras `ola-8b`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge (`writeWorkTagBatch`) + diccionario (253) + normalizador v2 + `performerRoles` (`resolvePerformerInstrument`) + indexador + búsqueda | `LISTO (LOTE 1 + OLA 5B + OLA 8B)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación editorial `PlayerBar` (3 líneas sin mayúsculas) y `NowPlayingView` (Newsreader Italic + `.is-single-movement` + `arrangementNote`) + `Booklet` PDF + `GroupAsWorkModal` | `LISTO (OLA 5 + OLA 5B + OLA 8B)` | `playbackDisplay.ts`, `BookletButton.tsx`, `GroupAsWorkModal.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `classical.css` |
| Vistas `Explore`, `Composers`, `Works`, `Performers` (instrumentos reales), `Albums & Box Sets` + controles abiertos sin cajitas | `LISTO (OLA 6–8B)` | `ui-src/src/components/classical/*` |
| Rediseño estructural de las 5 vistas de `Opus` | `PENDIENTE` | Previsto para `ola-8c` |
| Lazy-loading del bundle, release notes y auditoría final v1.9 | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés y tipografía natural:** Cero strings visibles en español en Opus; cero `text-transform: uppercase`, cero `all-small-caps` y cero `backdrop-filter` en `classical.css`.
- **Orden estricto gapless en `Play Work`:** Verifica `fb.player.getOrder()` y cambia a `'default'` vía `fb.player.setOrder('default')` si el orden activo es `random` o `shuffle-*`.
- **Regla legal/PI de retratos (SPEC §6):** Solo `deathYear !== null && deathYear <= 1965`, únicamente `thumbnail.source` vía Wikipedia REST Summary, cero biografías de terceros.
- **Continuidad de reproducción y preservación del Modo Estándar:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; 662+ tests base intactos.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
