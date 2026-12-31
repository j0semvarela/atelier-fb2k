# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `1c61bd9`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-6` (**Vistas clásicas Explore & Composers completadas**: sala de escucha editorial `OpusExploreView`, catálogo + detalle de compositores agrupado por obras, retratos B&N de dominio público con guarda legal `deathYear <= 1965`, eliminación de cabecera redundante y botón `Configure Opus`, navegación real entre secciones y búsqueda clicable)
- **Siguiente oleada:** `ola-7` (Vista definitiva de `Works` + comparador de grabaciones + helper gapless `Play Work`)

## Gates Verificados tras `ola-6`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 59 archivos, 765 tests: 755 previos + 10 `ola-6`) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.49s) |

## Entregables Creados en `ola-6`
- `ui-src/src/classical/composerPortraits.ts` — Resolución de retratos públicos vía Wikipedia REST Summary (`thumbnail.source` únicamente, sin biografías), guarda legal estricta `deathYear !== null && deathYear <= 1965`, `AbortController`, caché en memoria + `localStorage` `'atelier.composerPortraits.v1'` (TTL 30 días + caché negativo), y generador de monogramas (`getComposerMonogram`).
- `ui-src/src/classical/useComposerPortrait.ts` — Hook React síncrono en cache hits y cancelable en unmount para retratos de compositores.
- `ui-src/src/classical/labels.ts` — Etiquetas en inglés, orden canónico de períodos/formas y utilidades compartidas (`formatRecordingCredits`, `formatClassicalTechSpec`, `pluralizeClassical`).
- `ui-src/src/components/classical/ComposerPortrait.tsx` — Componente editorial monocromático (`filter: grayscale(100%) contrast(1.12) brightness(0.92)`, viñeta fundida) con fallback inmediato a monograma en Newsreader serif.
- `ui-src/src/components/classical/OpusExploreView.tsx` — Sala de escucha editorial: Featured Work Hero con resplandor ambiental extraído de portada (`extractPaletteFromUrl` + `useArtwork`), `Play Work`, `View Work` y rotación inteligente `Another work`; franja editorial abierta de períodos y formas poblados; estanterías horizontales con desvanecimiento lateral (`Recently Added Works`, `By Listening Time` con `Under 20 min` / `20–45 min` / `45+ min`, y `Compare Interpretations` solo con ≥2 grabaciones).
- `ui-src/src/components/classical/OpusComposersView.tsx` — Cuadrícula editorial interactiva de compositores con retrato B&N / monograma, años de vida, período, conteo (`works · recordings`), filtro por período y orden (`Last name`, `Chronological`, `Most works`).
- `ui-src/src/components/classical/OpusComposerDetailView.tsx` — Detalle de compositor con `Back to Composers`, datos factuales locales sin biografías y obras agrupadas con portada representativa, catálogo, forma, conteo de grabaciones y reproducción directa.
- `ui-src/src/__tests__/classical/composerPortraits.test.ts` (5 tests) — Bloqueo `deathYear === null` / `> 1965`, caché Wikipedia REST + `localStorage`, caché negativo, fallo limpio a `null` ante red/abort y monogramas.
- `ui-src/src/__tests__/classical/opusExploreComposers.test.tsx` (5 tests) — Ausencia de cabecera redundante y `Configure Opus`, rotación `Another work`, filtros `By Listening Time`, `Compare Interpretations` condicional, cuadrícula de compositores con retratos/monograma, detalle agrupado por obras y navegación desde búsqueda interactiva.

## Archivos Existentes Actualizados en `ola-6`
- `ui-src/src/components/classical/OpusStageShell.tsx` — Eliminada cabecera grande redundante y botón `Configure Opus` (estado vacío puramente tipográfico con `Open Opus Settings`); enrutamiento real entre `Explore`, `Composers` (grid + detalle), `Works` (filtros de período/forma y obra enfocada), `Performers`, `Albums` y resultados clicables de `searchClassicalIndex`.
- `ui-src/src/App.tsx` — Conexión de `onNavigateSection`, `onClearSearch`, `navigationResetKey` (re-clic en Sidebar vuelve a la raíz de la sección) y `clearComposerPortraitCache()` en `handleClearCaches`.
- `ui-src/src/classical/index.ts` — Re-exporta `composerPortraits`, `useComposerPortrait` y `labels`.
- `ui-src/src/styles/classical.css` — Estilos editoriales Obsidian Matte para Explore Hero, franja taxonómica abierta, estanterías con edge fade, retratos B&N, cuadrícula y detalle de compositores (0 `backdrop-filter` añadidos, degradación `prefers-reduced-motion`).
- `ui-src/src/__tests__/classical/opusShell.test.tsx` — Actualizado a `Open Opus Settings` en vacío y nueva vista `Explore` sin cabecera redundante.

## Estado de Brechas vs SPEC tras `ola-6`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge + diccionario (253) + normalizador (Fixes A–D) + `performerRoles` (190) + indexador + búsqueda facetada | `LISTO (LOTE 1 + OLA 5B)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` en Settings + Mode Switcher + UI 100% inglés | `LISTO (OLA 4 + OLA 5B)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación automática de `PlayerBar` (3 líneas) y `NowPlayingView` (densidad adaptativa + `+N`) + `Booklet` PDF | `LISTO (OLA 5 + OLA 5B)` | `playbackDisplay.ts`, `useAlbumBooklets.ts`, `BookletButton.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `AlbumDetailPanel.tsx`, `App.tsx` |
| Vistas completas `Explore` + `Composers` (grid + detalle) + retratos B&N dominio público + navegación real | `LISTO (OLA 6)` | `composerPortraits.ts`, `useComposerPortrait.ts`, `labels.ts`, `ComposerPortrait.tsx`, `OpusExploreView.tsx`, `OpusComposersView.tsx`, `OpusComposerDetailView.tsx`, `OpusStageShell.tsx` |
| Vista definitiva `Works` + comparador desplegable + `Play Work` gapless | `PENDIENTE` | Previsto para `ola-7` |
| Vistas definitivas `Performers` + `Albums & Box Sets` | `PENDIENTE` | Previsto para `ola-8` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés:** Cero strings visibles en español en componentes de Opus.
- **Regla legal/PI de retratos (SPEC §6):** Solo `deathYear !== null && deathYear <= 1965`, únicamente `thumbnail.source` vía Wikipedia REST Summary, cero biografías de terceros y cero hashes de Wikimedia hardcodeados.
- **Continuidad de reproducción y preservación del Modo Estándar:** Cambiar entre `Atelier` y `Opus` no detiene audio ni limpia cola; 0 `backdrop-filter` nuevos en `classical.css`.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
