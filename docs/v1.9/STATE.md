# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `cc7c79b`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.3.5`, Vitest `5.1.2`)
- **Oleada completada:** `ola-1`
- **Siguiente oleada:** `ola-2`

## Gates Verificados tras `ola-1`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 46 archivos, 686 tests: 662 base + 24 nuevos) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.22s) |

## Entregables Creados en `ola-1`
- `ui-src/src/classical/types.ts` — Tipos de partición (`LibraryMode`, `PartitionPriority`, `ClassicalPartitionConfig`, `ClassicalRawTags`, `PartitionReason`, `PartitionDecision`, `PartitionLibraryResult`) y defaults (`DEFAULT_CLASSICAL_GENRES`, `DEFAULT_CLASSICAL_PARTITION_CONFIG`).
- `ui-src/src/classical/partition.ts` — Motor puro de partición híbrida: `normalizeWindowsPath`, `isPathInsideRoot`, `classifyTrack`, `partitionLibrary` ($O(N)$ con compilación previa de reglas, sin mutar entrada).
- `ui-src/src/classical/bridge.ts` — Capa IPC segura sobre `foo-webview-sdk@2.2.0`: `CLASSICAL_TITLEFORMAT_FIELDS`, `queryExplicitModePaths` (`%atelier_mode% PRESENT`), `hydrateClassicalTags` (chunks de 300, caché en memoria con generación segura ante invalidación en vuelo, `AbortSignal`), `invalidateClassicalTagCache`, `clearClassicalTagCache`, `listAlbumPdfBooklets`, `openBookletPdf` (bloqueo estricto pre-IPC de no-`.pdf`), `pickClassicalFolder` y `getLibraryRoots`.
- `ui-src/src/__tests__/classical/partition.test.ts` — 12 tests unitarios (rutas Windows/UNC/`file://`, acentos NFC/NFD, prefijos trampa `Classical` vs `ClassicalRock`, múltiples géneros, exclusiones, `folder-first` vs `metadata-first`, `partitionLibrary` con `subsong` y sin mutación).
- `ui-src/src/__tests__/classical/bridge.test.ts` — 12 tests unitarios (mapa de campos, `queryExplicitModePaths`, chunking de 750 pistas en 3 llamadas IPC, hit de caché, invalidación parcial/subsong, carrera de caché en vuelo, cancelación `AbortSignal`, booklet PDF y rechazo de `.exe`/`.bat`/URLs, selector de carpetas y raíces de biblioteca).

> **Nota de convención técnica:** Los tests se ubicaron en `ui-src/src/__tests__/classical/` (en lugar de `ui-src/src/classical/__tests__/`) porque `ui-src/vitest.config.ts` (en denylist) fija `include: ['src/__tests__/**/*.test.{ts,tsx}']` y `coverage.exclude: ['src/__tests__/**']`. En `ui-src/src/classical/bridge.ts`, el SDK se resuelve vía `import('foo-webview-sdk')` + `import type` para respetar `@typescript-eslint/no-restricted-imports` de `ui-src/eslint.config.js` sin usar `eslint-disable` ni modificar archivos fuera de allowlist.

## Estado de Brechas del Bridge vs SPEC
| Capacidad requerida en SPEC | Estado tras `ola-1` | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida (carpetas raíz, géneros, `%ATELIER_MODE%`, exclusiones, prioridad) | `LISTO (AISLADO)` | `ui-src/src/classical/types.ts`, `ui-src/src/classical/partition.ts` |
| Hidratación clásica por lotes + caché + consulta `%atelier_mode% PRESENT` | `LISTO (AISLADO)` | `ui-src/src/classical/bridge.ts` (`CLASSICAL_TITLEFORMAT_FIELDS`, `queryExplicitModePaths`, `hydrateClassicalTags`, `invalidateClassicalTagCache`, `clearClassicalTagCache`) |
| Listar/abrir `.pdf` booklet, selector de carpetas raíz y raíces de biblioteca | `LISTO (AISLADO)` | `ui-src/src/classical/bridge.ts` (`listAlbumPdfBooklets`, `openBookletPdf`, `pickClassicalFolder`, `getLibraryRoots`) |
| Normalizador de metadatos clásico (`Work: Movement`, catálogo regex, fallback compositor/intérpretes) y diccionario de compositores | `PENDIENTE` | Previsto para `ola-2` |
| Acción `Play Work` (*gapless* en orden estricto ignorando/desactivando *shuffle*) | `PENDIENTE` | Previsto para integración en Lote 2 |
| Integración en `useLibrary`, `App.tsx`, `SettingsModal`, Mode Switcher, vistas clásicas, tipografía Serif y tokens pergamino | `PENDIENTE` | Previsto para Lote 2–3 |

## Invariantes y Rutas Congeladas
- **Continuidad de audio:** Cambiar entre Modo Estándar y Modo Clásico NO detiene reproducción ni limpia la cola (`usePlayback`, `playbackClock`, `volumeStore`).
- **Preservación del Modo Estándar:** Ningún archivo del Modo Estándar fue modificado en `ola-1`; cero regresiones en los 662 tests existentes.
- **Una sola Media Library:** Toda partición ocurre en memoria dentro de `ui-src/src/classical/`.
- **Rutas congeladas / prohibidas:** `foobar2000-portable/`, binarios/DLLs, `.github/workflows/ci.yml` y thresholds de `ui-src/vitest.config.ts`.
- **Restricciones legales/IP (SPEC §6):** Cero marcas o iconografía de terceros, cero fuentes propietarias, cero biografías/retratos con copyright.

## Riesgos / Notas para `ola-2`
1. **Desacoplamiento limpio:** `ola-2` puede importar directamente tipos de `ui-src/src/classical/types.ts` (`ClassicalRawTags`, `LibraryMode`) sin tocar `hooks/`, `components/` ni `services/`.
2. **Convención de ubicación de tests:** Mantener los tests unitarios bajo `ui-src/src/__tests__/classical/` mientras `ui-src/vitest.config.ts` siga restringido a `src/__tests__/**/*.test.{ts,tsx}`.
3. **Empaquetado offline de fuente Serif y `Play Work` *gapless*:** Siguen pendientes para Lote 2/3.
