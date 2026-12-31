# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `6e6a5fd`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.3.5`, Vitest `5.1.2`)
- **Oleada completada:** `ola-3` (**Lote 1 cerrado**)
- **Siguiente oleada:** `ola-4` (inicio Lote 2 — integración UI/React)

## Gates Verificados tras `ola-3`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 50 archivos, 721 tests: 662 base + 24 `ola-1` + 20 `ola-2` + 15 `ola-3`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.24s) |

## Benchmark 10,000 Pistas (`ola-3`)
- **Escenario:** 10,000 pistas sintéticas (50 compositores, 500 obras, 2,500 grabaciones, 1,250 álbumes bidisco) + 10 consultas facetadas multi-token con `limit: 25`.
- **Tiempo medido:** **209 ms** en ejecución aislada (`vitest run` individual) / **599 ms** bajo carga paralela completa de 50 workers (muy por debajo del presupuesto `< 2000 ms`, sin regresión cuadrática).

## Entregables Creados / Actualizados en `ola-3`
- `ui-src/src/classical/types.ts` — Extendido con `ClassicalPerformerRole`, `ClassicalMovementEntry`, `ClassicalRecordingEntry`, `ClassicalWorkEntry`, `ClassicalComposerEntry`, `ClassicalPerformerEntry`, `ClassicalPerformersIndex`, `ClassicalTrackLookupEntry`, `ClassicalAlbumDisc`, `ClassicalAlbumEntry`, `ClassicalLibraryIndex`, `BuildClassicalIndexOptions`, `ClassicalSearchOptions`, `ClassicalSearchResult`.
- `ui-src/src/classical/classicalIndex.ts` — Motor de indexación en memoria (`buildClassicalIndex`, complejidad $O(N \log N)$):
  - `byComposer`, `byWork`, `recordingsById` (movimientos ordenados estrictamente por `discNumber`, `trackNumber`, `movementIndex`, `subsong`, `path`, con `movementPosition` 1..N y `movementTotal` N, calidad Hi-Res/Lossless/DSD, duración total, `albumDir`, `coverTrackPath`/`Subsong`).
  - `byTrackKey` para resolución $O(1)$ de la pista activa (`PlayerBar` / `Now Playing`, con soporte de subsongs).
  - `performers` (`conductors`, `ensembles`, `soloists` con fusión insensible a mayúsculas y conteos de grabaciones/obras/pistas).
  - `byPeriod`, `byForm`, `albums` / `albumsById` (con `discs`, `subtitle` por disco, `discCount`, `isBoxSet` ≥ 3, `collapseDiscsByDefault` ≥ 10 y fusión de subcarpetas `CD01..CD12`), y `recentRecordings` (vía `recentTrackKeys` o fallback por fecha descendente).
- `ui-src/src/classical/search.ts` — Motor de búsqueda facetada (`searchClassicalIndex`) con caché `WeakMap` por instancia de índice, normalización insensible a diacríticos/mayúsculas/puntuación (`normalizeLookupText` + `getComposerMatchKeys`), sinónimos multilingües de formas/períodos/roles, variantes de catálogo (`Op 125` ↔ `Op. 125`, `KV 550` ↔ `K. 550`, `bwv1007` ↔ `BWV 1007`), lógica AND multi-token sin falsos positivos numéricos ni contaminación entre grabaciones, y retorno inmediato vacío cuando `query.trim() === ''`.
- `ui-src/src/classical/index.ts` — Barrel público limpio del módulo `@/classical` re-exportando tipos, partición, bridge, diccionario, normalizador, indexador y búsqueda facetada.
- `ui-src/src/__tests__/classical/classicalIndex.test.ts` — 8 tests (índice vacío, agrupación Karajan 1963 24/96 vs Bernstein 1989 16/44.1, orden estricto de movimientos y fallback `movementIndex`, resolución $O(1)$ `byTrackKey` con subsong, box set de 12 discos con subtítulos y umbrales 2/4/12, `recentRecordings`, separación de ediciones colisionantes, smoke del barrel).
- `ui-src/src/__tests__/classical/search.test.ts` — 7 tests (queries vacías, `"Beethoven 9 Karajan"` excluyendo Bernstein y Beethoven 5 de 1969, no-contaminación cruzada entre grabaciones, `"bwv 1007"`/`"bwv1007"`/`"bach cello"`/`"JS Bach"`, acentos/catálogos/formas multilingües, `opts.limit` vs `totalMatches`, y benchmark de 10,000 pistas).

## Estado de Brechas del Bridge y Capa Clásica vs SPEC (Cierre Lote 1)
| Capacidad requerida en SPEC | Estado tras `ola-3` | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida (carpetas raíz, géneros, `%ATELIER_MODE%`, exclusiones, prioridad) | `LISTO (LOTE 1)` | `ui-src/src/classical/types.ts`, `partition.ts` |
| Hidratación clásica por lotes + caché + `%atelier_mode% PRESENT` + booklet PDF + folder picker | `LISTO (LOTE 1)` | `ui-src/src/classical/bridge.ts` |
| Diccionario estático local (253 compositores) y normalizador musicológico completo | `LISTO (LOTE 1)` | `ui-src/src/classical/composersData.ts`, `composerDictionary.ts`, `normalizer.ts` |
| Motor de indexación en memoria (`Map`) y búsqueda facetada clásica + barrel limpio | `LISTO (LOTE 1)` | `ui-src/src/classical/classicalIndex.ts`, `search.ts`, `index.ts` |
| Acción `Play Work` (*gapless* en orden estricto ignorando/desactivando *shuffle*) | `PENDIENTE` | Previsto para Lote 2 (`ola-4+`) |
| Integración en `useLibrary`, `App.tsx`, `SettingsModal`, Mode Switcher, vistas clásicas, tipografía Serif y tokens pergamino | `PENDIENTE` | Previsto para Lote 2–3 (`ola-4+`) |

## Invariantes y Rutas Congeladas
- **Continuidad de audio:** Cambiar entre Modo Estándar y Modo Clásico NO detiene reproducción ni limpia la cola (`usePlayback`, `playbackClock`, `volumeStore`).
- **Preservación del Modo Estándar:** Ningún archivo del Modo Estándar fue modificado en el Lote 1 (`ola-1`..`ola-3`); cero regresiones en los 662 tests base.
- **Una sola Media Library:** Toda partición, normalización, indexación y búsqueda ocurre en memoria dentro de `ui-src/src/classical/`.
- **Rutas congeladas / prohibidas:** `foobar2000-portable/`, binarios/DLLs, `.github/workflows/ci.yml` y thresholds de `ui-src/vitest.config.ts`.
- **Restricciones legales/IP (SPEC §6):** Cero marcas o iconografía de terceros, cero fuentes propietarias, cero biografías/retratos con copyright.

## Notas para `ola-4` (Inicio Lote 2)
1. Todo el Lote 1 está consumible desde el barrel `@/classical` (`partitionLibrary`, `hydrateClassicalTags`, `normalizeClassicalTracks`, `buildClassicalIndex`, `searchClassicalIndex`, `listAlbumPdfBooklets`, `openBookletPdf`, etc.).
2. `index.byTrackKey.get(trackKey(currentTrack))` entrega en $O(1)$ `{ track, workKey, recordingId, movementPosition, movementTotal }` listo para invertir la jerarquía tipográfica en `PlayerBar` y `NowPlayingView`.
3. Mantener tests bajo `ui-src/src/__tests__/` (`vitest.config.ts` incluye `src/__tests__/**/*.test.{ts,tsx}`).
