# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `4b5afc0`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-5b` (**Saneamiento post-Pausa 2 completado**: UI 100% en inglés en Opus, 4 fixes reales del normalizador/intérpretes + diccionario de directores `performerRoles.ts`, desaturación y consistencia en `NowPlayingView` y `PlayerBar`)
- **Siguiente oleada:** `ola-6` (Vistas clásicas completas — Explore / Composers)

## Gates Verificados tras `ola-5b`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 57 archivos, 755 tests: 745 previos + 10 `ola-5b`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.47s) |

## Entregables Creados en `ola-5b`
- `ui-src/src/classical/performerRoles.ts` — Diccionario curado de 190 directores clásicos reconocidos (`KNOWN_CONDUCTORS`, `getKnownConductorCount`, `isKnownConductor`, `parseConductorHint`) tolerando acentos, `ł`, honoríficos (`Sir`/`Dame`/`Maestro`), formato `"Last, First"` y heurísticas (`cond.`, `conductor`, `dir.`).
- `ui-src/src/__tests__/classical/pausa2Regression.test.ts` (9 tests) — Suite de regresión fiel a los 4 álbumes FLAC reales de Pausa 2 (Mahler 5, Rachmaninoff Concertos 2 & 3, Chopin Concertos 1 & 2, Schoenberg & Sibelius Violin Concertos → exactamente 5 compositores, 7 obras, 7 grabaciones, 4 álbumes) + reglas generales sin hardcodeo.

## Archivos Existentes Actualizados en `ola-5b`
- `ui-src/src/classical/normalizer.ts` — **Fix A** (`stripStructuralDivisionSuffix` limpiando `, Erste/Zweite/Dritte/Vierte Abteilung`, `, Part I/II`, `, Pt. 1`, `, Teil`, `, Act`, `, Book`, `, Parte`, `, Livre` al derivar `workTitle` y `workKey`), **Fix B** (segmentación de ciclos consecutivos de movimientos desnudos + limpieza/división multi-obra del título del álbum con expansión plural `Nos.` y extracción de catálogo/forma), **Fix C** (`albumArtist`/`albumArtists` usado solo como respaldo cuando los tags propios de la pista no aportan intérpretes), **Fix D** (integración de `performerRoles.ts` respetando roles instrumentales explícitos).
- `ui-src/src/classical/playbackDisplay.ts` — Elimina `· Mov. X de Y` / `· Mov. X of Y` (omite movimiento en piezas individuales sin movimiento real); expone `creditsList`, `primaryCredits` (máximo 3) y `overflowCreditsCount` priorizando `soloists → conductors → ensembles`.
- `ui-src/src/classical/index.ts` — Re-exporta `performerRoles` y `stripStructuralDivisionSuffix`.
- `ui-src/src/components/NowPlayingView.tsx` & `ui-src/src/styles/classical.css` — Jerarquía consistente `COMPOSER` → `Work Title` (`data-title-density="short" | "medium" | "long"`, `line-height: 1.34`, `-webkit-line-clamp: 2` sin 3.ª línea cortada) → `Movement` (omitido en piezas individuales, hasta 2 líneas) → `Performers` (2 líneas compactas `12px`, `--text-muted`, botón discreto `+N` con popover *smoked glass* reutilizando `.output-popover`, 0 `backdrop-filter` nuevos en `classical.css`).
- `ui-src/src/components/PlayerBar.tsx` — Bloque clásico simplificado a exactamente 3 líneas dentro de `72px` (`COMPOSER`, `Work Title`, `Movement` o `creditsLine` en piezas individuales) manteniendo tooltip completo (`work · movement · credits`).
- `ui-src/src/components/Sidebar.tsx`, `ClassicalSettingsSection.tsx`, `OpusStageShell.tsx`, `BookletButton.tsx` — Unificación 100% a inglés en toda la UI visible de Opus (conservando sinónimos multilingües de búsqueda en `search.ts`).
- `ui-src/src/__tests__/classical/{opusShell,bookletButton,playbackDisplay,classicalPlaybackUi}.test.{ts,tsx}` — Actualizados a inglés y ampliados con aserciones de 3 líneas en `PlayerBar`, `+N` en `NowPlayingView`, `data-title-density` y cero strings en español.

## Estado de Brechas vs SPEC tras `ola-5b`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador (Fixes A–D) + `performerRoles` (190) + indexador + búsqueda facetada | `LISTO (LOTE 1 + OLA 5B)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` en Settings + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación automática de `PlayerBar` (3 líneas) y `NowPlayingView` (densidad adaptativa + `+N`) + `Booklet` PDF | `LISTO (OLA 5 + OLA 5B)` | `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `App.tsx` |
| Vistas completas Explore / Composers / Works (`Play Work` gapless) / Performers / Albums & Box Sets | `PENDIENTE` | Previsto para `ola-6`..`ola-8` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés (regla permanente desde `ola-5b`):** Cero strings visibles en español en componentes de Opus; sinónimos multilingües internos conservados en `search.ts`.
- **Continuidad de reproducción y tipografía:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; pistas clásicas conservan su jerarquía clásica en `PlayerBar` y `NowPlayingView` incluso navegando en `Atelier`.
- **Preservación del Modo Estándar:** Con `classicalMeta = null` y 0 PDFs, `PlayerBar`, `NowPlayingView` y `AlbumDetailPanel` conservan su DOM y geometría originales (`--playerbar-h: 72px`).
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
