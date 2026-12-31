# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `74380d5`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.3.5`, Vitest `5.1.2`)
- **Oleada completada:** `ola-2`
- **Siguiente oleada:** `ola-3`

## Gates Verificados tras `ola-2`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 48 archivos, 706 tests: 662 base + 24 `ola-1` + 20 `ola-2`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.27s) |

## Entregables Creados / Actualizados en `ola-2`
- `ui-src/src/classical/types.ts` — Extendido con `KnownClassicalPeriod`, `ClassicalPeriod`, `ClassicalForm`, `ComposerEntry` y `NormalizedClassicalTrack` (sin romper los tipos previos de `ola-1`).
- `ui-src/src/classical/composersData.ts` — Diccionario estático local tipado (elegido por ausencia de `resolveJsonModule` explícito en `ui-src/tsconfig.json`) con **253 compositores clásicos reales** cubriendo las 7 épocas (`medieval`: 8, `renaissance`: 20, `baroque`: 31, `classical`: 20, `romantic`: 68, `20th-century`: 72, `contemporary`: 34). Solo datos factuales/históricos (cero biografías, textos editoriales ni URLs, SPEC §6).
- `ui-src/src/classical/composerDictionary.ts` — Índice de búsqueda rápido en memoria (`COMPOSER_DICTIONARY`, `getComposerCount`, `getComposerById`, `resolveComposer`, `getComposerMatchKeys`, `matchesComposerName`, `formatComposerLifespan`, `normalizeLookupText`), insensible a diacríticos, caracteres latinos especiales (`ł`, `ß`, `ø`, `æ`, `œ`), mayúsculas, puntuación, iniciales (`J.S.` / `J. S.` / `JS`), anotaciones de años y formato `"Apellido, Nombre"`. Cero colisiones de alias entre compositores distintos.
- `ui-src/src/classical/normalizer.ts` — Normalizador musicológico puro (`normalizeClassicalTrack`, `normalizeClassicalTracks`, `extractCatalogNumber`, `inferClassicalPeriod`, `inferClassicalForm`, `parseMovementInfo`, `buildCanonicalWorkKey`, `extractPerformers`):
  - Compositor: `COMPOSER` → fallback `albumArtist` (saltando placeholders como `Various Artists`) → `artist` (`composerInferred: true`), unificando con el diccionario local.
  - Obra y movimiento: `WORK` → `CONTENTGROUP` → `GROUPING`, fallback a nivel de álbum por prefijo común consecutivo antes de `:` o ` - `, y `MOVEMENTNAME` / `MOVEMENT` (texto o índice `1/4`) → sufijo de `TITLE`.
  - Catálogo: `CATALOGNUMBER` → extracción regex soportando `Op.` (incl. `Op. posth.`, `Op. 27, No. 2`, `Op. 18/4`), `BWV` (incl. `BWV Anh.`), `K.`/`KV`, `RV`, `Hob.`, `D.`, `WoO`, `S.`, `L.`, `HWV`, `TWV`, `Sz.`, `Wq.`, `MWV`.
  - Intérpretes: `CONDUCTOR`, `ORCHESTRA`/`ENSEMBLE`, `PERFORMER` + fallback `artists`/`artist`/`albumArtist` excluyendo al compositor y todos sus alias; clasificación heurística de orquestas/ensambles vs solistas.
  - Forma (`FORM` → inferencia multilingüe EN/ES/DE/FR/IT), período (`PERIOD` → `STYLE` → diccionario) y `workKey` canónico convergente (`composerId::catalogNormalized` solo si el catálogo musicológico es unívoco, evitando colisiones de `Op. posth.` o catálogos de sello discográfico).
- `ui-src/src/__tests__/classical/composerDictionary.test.ts` — 7 tests (integridad de las 253 entradas, 7 períodos, cumplimiento SPEC §6, cero colisiones de alias, diacríticos, transliteraciones, desambiguación familiar).
- `ui-src/src/__tests__/classical/normalizer.test.ts` — 13 tests (todos los sistemas de catálogo, formas multilingües, períodos, movimientos, fixtures hostiles con prefijos `:` y ` - `, compositor duplicado en `ARTIST`, recopilatorio multi-compositor, convergencia `workKey` de Beethoven Op. 125 y Mozart K. 550, no-colisión `Op. posth.`, subsongs).

> **Nota de convención técnica:** Los tests continúan en `ui-src/src/__tests__/classical/` porque `ui-src/vitest.config.ts` (en denylist) fija `include: ['src/__tests__/**/*.test.{ts,tsx}']`.

## Estado de Brechas del Bridge y Capa Clásica vs SPEC
| Capacidad requerida en SPEC | Estado tras `ola-2` | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida (carpetas raíz, géneros, `%ATELIER_MODE%`, exclusiones, prioridad) | `LISTO (AISLADO)` | `ui-src/src/classical/types.ts`, `ui-src/src/classical/partition.ts` |
| Hidratación clásica por lotes + caché + consulta `%atelier_mode% PRESENT` | `LISTO (AISLADO)` | `ui-src/src/classical/bridge.ts` |
| Listar/abrir `.pdf` booklet, selector de carpetas raíz y raíces de biblioteca | `LISTO (AISLADO)` | `ui-src/src/classical/bridge.ts` |
| Diccionario estático local (253 compositores) y normalizador musicológico completo | `LISTO (AISLADO)` | `ui-src/src/classical/composersData.ts`, `composerDictionary.ts`, `normalizer.ts` |
| Motor de indexación en memoria (`Map`) y búsqueda facetada clásica | `PENDIENTE` | Previsto para `ola-3` |
| Acción `Play Work` (*gapless* en orden estricto ignorando/desactivando *shuffle*) | `PENDIENTE` | Previsto para integración en Lote 2 |
| Integración en `useLibrary`, `App.tsx`, `SettingsModal`, Mode Switcher, vistas clásicas, tipografía Serif y tokens pergamino | `PENDIENTE` | Previsto para Lote 2–3 |

## Invariantes y Rutas Congeladas
- **Continuidad de audio:** Cambiar entre Modo Estándar y Modo Clásico NO detiene reproducción ni limpia la cola (`usePlayback`, `playbackClock`, `volumeStore`).
- **Preservación del Modo Estándar:** Ningún archivo del Modo Estándar fue modificado en `ola-1` ni `ola-2`; cero regresiones en los 662 tests base.
- **Una sola Media Library:** Toda partición y normalización ocurre en memoria dentro de `ui-src/src/classical/`.
- **Rutas congeladas / prohibidas:** `foobar2000-portable/`, binarios/DLLs, `.github/workflows/ci.yml` y thresholds de `ui-src/vitest.config.ts`.
- **Restricciones legales/IP (SPEC §6):** Cero marcas o iconografía de terceros, cero fuentes propietarias, cero biografías/retratos con copyright.

## Notas para `ola-3`
1. `NormalizedClassicalTrack` ya expone `composerId`, `composerName`, `composerSortName`, `composerBirthYear`, `composerDeathYear`, `composerLifespan`, `composerAliases`, `period`, `nationality`, `workKey`, `workTitle`, `movementTitle`, `movementIndex`, `catalogNumber`, `catalogNormalized`, `form`, `conductors`, `ensembles`, `soloists`, `discNumber`, `trackNumber`, `discSubtitle`, `year`, `bitDepth`, `encoding`, `track` y `trackKey` listos para `buildClassicalIndex` y `searchClassicalIndex`.
2. Reutilizar `normalizeLookupText` de `ui-src/src/classical/composerDictionary.ts` en `search.ts` para consistencia total en normalización de acentos/puntuación.
3. Mantener tests bajo `ui-src/src/__tests__/classical/`.
