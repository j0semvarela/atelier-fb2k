# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `96873b6`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-4` (Lote 2 — conexión React, Settings Opus, Mode Switcher, Newsreader + paleta marfil y shell reproducible)
- **Siguiente oleada:** `ola-5` (`PlayerBar`, `NowPlayingView` y `Booklet PDF`)

## Gates Verificados tras `ola-4`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 53 archivos, 733 tests: 721 previos + 12 `ola-4`) |
| `test:coverage` | `npm --prefix ui-src run test:coverage` | PASS (exit 0; todos los umbrales de `vitest.config.ts` cumplidos) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.35s con fuentes Newsreader `.woff2` offline) |

## Entregables Creados en `ola-4`
- `ui-src/src/classical/classicalPrefs.ts` — Store persistente (`ClassicalSection`, `ClassicalPreferences`) con persistencia dual `localStorage` (`'atelier.classicalPrefs.v1'`) + `fb.config` (`'atelier.classicalPrefs'`), sanitización de valores corruptos, hidratación con guarda de epoch, sincronización `storage` sin eco y hooks `useClassicalPrefs` / `useLibraryMode`.
- `ui-src/src/classical/useClassicalLibrary.ts` — Hook `useClassicalLibrary` que sondea `queryExplicitModePaths()` por `cacheVersion`, particiona en memoria (`partitionLibrary`), hidrata tags clásicos en segundo plano con `AbortController`, construye `ClassicalLibraryIndex` memoizado y devuelve `albums` intacto (`===`) cuando hay 0 pistas clásicas.
- `ui-src/src/components/classical/ClassicalSettingsSection.tsx` — Pestaña `Opus` para `SettingsModal` (prioridad `Carpetas primero` / `Metadatos primero`, carpetas raíz con `pickClassicalFolder` + sugerencias de `getLibraryRoots()`, géneros clásicos editables + restaurar predeterminados, exclusiones manuales OST/crossover y resumen en vivo Opus vs Atelier).
- `ui-src/src/components/classical/OpusStageShell.tsx` — Vista shell editorial en modo Opus (título Newsreader serif, línea tipográfica de conteos con `·`, estado de hidratación, estado vacío tipográfico con acceso a Settings, resultados en vivo de `searchClassicalIndex` y lista reproducible con `playAlbumTracks`).
- `ui-src/src/styles/classical.css` — Token `--font-serif` (`Newsreader Variable`), desplazamiento marfil/pergamino (`#eae5dc`) encapsulado en `.app-shell[data-library-mode='classical']`, estilos abiertos sin cajitas para switcher, navegación Opus, `OpusStageShell` y `ClassicalSettingsSection`, respetando `prefers-reduced-motion` y `prefers-reduced-transparency`.
- `ui-src/src/__tests__/classical/classicalPrefs.test.ts` (4 tests), `useClassicalLibrary.test.ts` (3 tests), `opusShell.test.tsx` (5 tests).

## Archivos Existentes Actualizados en `ola-4`
- `ui-src/src/main.tsx` — Importación offline de `@fontsource-variable/newsreader` y `@fontsource-variable/newsreader/wght-italic.css`.
- `ui-src/src/styles/app.css` — Importación de `./classical.css` al final del manifiesto.
- `ui-src/src/classical/index.ts` — Re-exporta `classicalPrefs` y `useClassicalLibrary`.
- `ui-src/src/components/SettingsModal.tsx` — Añade pestaña `'opus'` (`interface | opus | tools | shortcuts`) y props opcionales retrocompatibles `initialTab` y `classicalSummary`.
- `ui-src/src/components/Sidebar.tsx` — Integra switcher compacto `Atelier | Opus` (`SegmentedControl`) dentro de `.sidebar-top-bar` y navegación de 5 secciones clásicas con conteos en modo Opus (props opcionales retrocompatibles).
- `ui-src/src/App.tsx` — Orquesta `useClassicalPrefs`, `useClassicalLibrary`, `data-library-mode`, `OpusStageShell`, búsqueda facetada aislada en Opus y apertura directa de Settings en la pestaña `'opus'` sin afectar reproducción ni cola.
- `ui-src/src/__tests__/helpers/mockFbSdk.ts` y `ui-src/src/__tests__/settingsModal.test.tsx` — Mocks por defecto de `library.query`, `library.getRoots`, `dialog.openFolder`, `file.list`, `shell.openWith` y navegación por teclado de 4 pestañas en `SettingsModal`.

## Estado de Brechas vs SPEC tras `ola-4`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador + indexador + búsqueda facetada | `LISTO (LOTE 1)` | `ui-src/src/classical/*` |
| Store de modo/partición + hook `useClassicalLibrary` + pestaña `Opus` en Settings | `LISTO (OLA 4)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `SettingsModal.tsx` |
| Mode Switcher `Atelier \| Opus` + continuidad de audio + tipografía Newsreader + tokens pergamino + `OpusStageShell` | `LISTO (OLA 4)` | `Sidebar.tsx`, `App.tsx`, `OpusStageShell.tsx`, `classical.css`, `main.tsx` |
| Adaptación de `PlayerBar`, `NowPlayingView` y detector/botón `Booklet PDF` | `PENDIENTE` | Previsto para `ola-5` |
| Vistas completas Explorar / Compositores / Obras (`Play Work` gapless) / Intérpretes / Box Sets | `PENDIENTE` | Previsto para `ola-6`..`ola-8` |

## Invariantes y Rutas Congeladas
- **Continuidad de audio verificada:** Cambiar entre `Atelier` y `Opus` no llama a `stop`, `toggle` ni `queue.clear`, ni altera `playbackClock` ni `volumeStore`.
- **Preservación del Modo Estándar:** Cuando `classicalTrackCount === 0`, `standardAlbums` conserva la referencia exacta de `albums`; todos los tests previos de Atelier pasan sin regresiones.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
