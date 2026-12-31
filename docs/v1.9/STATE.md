# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `8563188`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-5` (**Lote 2 cerrado — listo para Pausa 2 visual en foobar2000**: jerarquía tipográfica clásica en `PlayerBar` y `NowPlayingView` independiente del modo de navegación + soporte discreto de Booklet PDF en `NowPlayingView` y `AlbumDetailPanel`)
- **Siguiente oleada:** `ola-6` (Vistas clásicas completas — Explorar / Compositores)

## Gates Verificados tras `ola-5`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 56 archivos, 745 tests: 733 previos + 12 `ola-5`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.37s) |

## Entregables Creados en `ola-5`
- `ui-src/src/classical/playbackDisplay.ts` — Tipo `ClassicalPlaybackMeta` y función pura `resolveClassicalPlaybackMeta(track, classicalIndex?, decisions?)` con resolución $O(1)$ vía `byTrackKey` + `recordingsById`, formato `Mov. X de Y` (omitiendo `Mov. 1 de 1`), créditos `orquesta · director · solistas` deduplicados sin repetir al compositor y fallback de pista única con `normalizeClassicalTrack`.
- `ui-src/src/classical/useAlbumBooklets.ts` — Hook `useAlbumBooklets(albumDir, cacheVersion?)` y `clearAlbumBookletsCache()` con caché en memoria por carpeta invalidada por `cacheVersion` / epoch y guarda contra condiciones de carrera al cambiar rápido de pista o álbum.
- `ui-src/src/components/classical/BookletButton.tsx` — Componente discreto `BookletButton` (`variant?: 'compact' | 'header'`) y helper `extractBookletFilename`: retorna `null` con 0 PDFs, abre directo con 1 PDF (`openBookletPdf`, con toast discreto si falla) y despliega popover *smoked glass* con nombres limpios `.pdf` para 2+ archivos (cierre con `Esc` y clic fuera; bloquea archivos no-`.pdf`).
- `ui-src/src/__tests__/classical/playbackDisplay.test.ts` (4 tests), `bookletButton.test.tsx` (4 tests), `classicalPlaybackUi.test.tsx` (4 tests).

## Archivos Existentes Actualizados en `ola-5`
- `ui-src/src/classical/index.ts` — Re-exporta `resolveClassicalPlaybackMeta`, `ClassicalPlaybackMeta`, `useAlbumBooklets`, `clearAlbumBookletsCache` y `UseAlbumBookletsResult`.
- `ui-src/src/components/PlayerBar.tsx` — Añade prop opcional retrocompatible `classicalMeta?: ClassicalPlaybackMeta | null`; mantiene `--playerbar-h: 72px` y DOM idéntico en Modo Estándar, e invierte jerarquía clásica compacta (compositor en versalitas/mayúsculas, obra en Newsreader serif y línea inferior truncada con tooltip completo).
- `ui-src/src/components/NowPlayingView.tsx` — Añade prop opcional retrocompatible `classicalMeta?: ClassicalPlaybackMeta | null`; invierte jerarquía tipográfica clásica según SPEC §4 e integra `BookletButton` (`variant="compact"`) usando `classicalMeta.albumDir` o `getParentDir(track.absolutePath || track.path)`.
- `ui-src/src/components/AlbumDetailPanel.tsx` — Integra `BookletButton` (`variant="header"`) discretamente en `.album-hero-actions` usando `getParentDir(album.coverTrackPath || album.tracks[0]?.path || '')`.
- `ui-src/src/App.tsx` — Calcula `activeClassicalMeta` vía `useMemo` independientemente de `libraryMode`, lo cablea a `PlayerBar` y `NowPlayingView` e invalida `clearAlbumBookletsCache()` al limpiar cachés.
- `ui-src/src/styles/classical.css` — Añade estilos tipográficos clásicos para `PlayerBar`/`NowPlayingView` y estilos discretos para `BookletButton` y su popover *smoked glass* reutilizando `--popover-glass-*` / `--np-popover-glass-*` vía `.output-popover` (0 nuevos `backdrop-filter` en `classical.css`, respetando `prefers-reduced-motion`).

## Estado de Brechas vs SPEC tras `ola-5`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador + indexador + búsqueda facetada | `LISTO (LOTE 1)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` en Settings + Mode Switcher + Newsreader/marfil | `LISTO (OLA 4)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación automática de `PlayerBar` y `NowPlayingView` + `Booklet / Notas (PDF)` en `NowPlayingView` y `AlbumDetailPanel` | `LISTO (OLA 5)` | `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `App.tsx` |
| Vistas completas Explorar / Compositores / Obras (`Play Work` gapless) / Intérpretes / Box Sets | `PENDIENTE` | Previsto para `ola-6`..`ola-8` |

## Invariantes y Rutas Congeladas
- **Continuidad de reproducción y tipografía:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; una pista clásica mantiene su jerarquía clásica en `PlayerBar` y `NowPlayingView` incluso navegando en `Atelier`.
- **Preservación del Modo Estándar:** Con `classicalMeta = null` y 0 PDFs, `PlayerBar`, `NowPlayingView` y `AlbumDetailPanel` conservan exactamente su DOM y geometría originales (`--playerbar-h: 72px`).
- **Seguridad PDF:** `BookletButton` y `openBookletPdf` rechazan estrictamente cualquier ruta que no termine en `.pdf`.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
