# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `1222689`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8d` (**Refinamiento visual final de Opus listo para inspección en foobar2000**: Tipografía de 3 familias offline `Plus Jakarta Sans` + `Newsreader`/`Newsreader Italic` + `Source Sans 3`; limpieza de sufijos de remaster/estudio en movimientos con tooltip completo; Hero de `Explore` basado en Álbumes + erradicación total de `'Untitled Work'`; postales ampliadas de `Periods`/`Forms` sin borde blanco; transparencia real de panel izquierdo y panel derecho `Signal`/`AudioConsole` conectada al backdrop ambiental global; índice vivo navegable `Composers | Albums | Periods` en Sidebar Opus; eliminación completa de la sección `Performers` y código muerto)
- **Siguiente oleada:** `ola-9` (Lazy-loading / code-splitting del bundle, auditoría final y preparación de release `v1.9.0`)

## Gates Verificados tras `ola-8d`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 67 archivos, 806 tests) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 3.07s) |

## Entregables y Cambios Clave de `ola-8d`
- **Tipografía de 3 familias offline (`ui-src/src/main.tsx`, `ui-src/src/styles/classical.css`, `NowPlayingView.tsx`, `PlayerBar.tsx`):**
  - Importados pesos locales de `@fontsource/plus-jakarta-sans` (`400`, `500`) y `@fontsource/source-sans-3` (`300`, `400`).
  - Tokens `--font-sans`, `--font-opus-composer` (`Plus Jakarta Sans`) y `--font-opus-performers` (`Source Sans 3`) aplicados en `NowPlayingView` (compositor `15px` w500, obra/movimiento `Newsreader`/`Italic`, intérpretes `14.5px` / `15.5px` en `.is-single-movement`), `PlayerBar` clásico y cabeceras Hero.
- **Limpieza de movimientos y erradicación de `'Untitled Work'` (`normalizer.ts`, `classicalIndex.ts`, `playbackDisplay.ts`, `types.ts`):**
  - Nuevo `extractEditorialNote` limpia sufijos de remasterización/estudio entre paréntesis/corchetes (`(2022 Remastered, Studio 1961)`, `(1961 Recording)`, `[Remastered]`, etc.) preservando el texto completo en `editorialNote` para el tooltip `title`.
  - Erradicada completamente la cadena `'Untitled Work'`: derivación segura vía prefijo común significativo, subtítulo de disco, título limpio del álbum o título limpio de la primera pista.
- **Rework del Hero de `Explore` → Álbumes + Postales sin borde (`OpusExploreView.tsx`, `classical.css`):**
  - Hero centrado en `ClassicalAlbumEntry` (prioriza álbum en reproducción o rota `index.albums` con botón de dados sin texto `aria-label="Another album"`), acciones `Play Album` y `View Album`.
  - Postales de `Periods` y `Forms` ampliadas (`minmax(220px, 1fr)`, `min-height: 118px`, `gap: 14px`, título `21px` Newsreader) con `border: none; outline: none;`.
- **Transparencia global de paneles laterales en Opus (`App.tsx`, `OpusStageShell.tsx`, `OpusExploreView.tsx`, `OpusAlbumDetailView.tsx`, `OpusWorkDetailView.tsx`, `OpusComposerDetailView.tsx`, `classical.css`):**
  - Las 4 vistas Hero de Opus propagan su gradiente al contenedor global `.lib-hero-ambient` en `.workspace-body` (con sincronización de scroll GPU) y ocultan el backdrop local bajo `.app-shell.has-hero-ambient`, transparentando el resplandor detrás de `Sidebar` y `AudioConsole` igual que en `Atelier`.
- **Sidebar Opus con índice vivo + eliminación total de `Performers` (`Sidebar.tsx`, `classicalPrefs.ts`, `OpusStageShell.tsx`, `wikimediaMedia.ts`):**
  - Sidebar en modo Opus muestra únicamente 4 secciones (`Explore`, `Composers`, `Works`, `Albums & Box Sets`) más índice vivo scrolleable sin cajitas (`Composers` | `Albums` | `Periods`) con navegación directa a vistas de detalle/filtro.
  - Retirado `'performers'` de `ClassicalSection` (con migración silenciosa a `'explore'`), eliminados `OpusPerformersView.tsx`, `OpusPerformerDetailView.tsx`, `PerformerPortrait.tsx`, `opusPerformers.test.tsx`, `INSTRUMENT_PHOTO_PAGES` y `getInstrumentPhotoPage`.

## Estado de Brechas vs SPEC tras `ola-8d`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge (`writeWorkTagBatch`) + diccionario (253) + normalizador v2 + `performerRoles` + indexador + búsqueda + `wikimediaMedia` | `LISTO (LOTE 1 + OLA 5B + OLA 8B–8D)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` + Mode Switcher + Sidebar vivo + UI 100% inglés | `LISTO (OLA 4 + OLA 5B + OLA 8D)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `Sidebar.tsx`, `classical.css` |
| Adaptación editorial 3 familias en `PlayerBar` y `NowPlayingView` + limpieza remaster + `Booklet` PDF + `GroupAsWorkModal` | `LISTO (OLA 5 + OLA 5B + OLA 8B + OLA 8D)` | `playbackDisplay.ts`, `BookletButton.tsx`, `GroupAsWorkModal.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `classical.css` |
| Refinamiento visual final de Opus (`Explore` Album Hero, `Composers`, `Works`, `Albums & Box Sets`, transparencia global 3 columnas) | `LISTO (OLA 8C + OLA 8D)` | `ui-src/src/components/classical/*`, `App.tsx`, `ui-src/src/styles/classical.css` |
| Lazy-loading del bundle, release notes y auditoría final `v1.9.0` | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés y tipografía editorial unificada:** Cero strings visibles en español en Opus; cero `text-transform: uppercase`, cero `all-small-caps`, cero `backdrop-filter`, cero `'Untitled Work'` y cero cajitas/bordes blancos en controles y postales de `classical.css`.
- **Orden estricto gapless en `Play Work` / `Play All`:** Verifica `fb.player.getOrder()` y cambia a `'default'` si el orden activo es `random` o `shuffle-*`.
- **Regla legal/PI estricta (SPEC §6):** Compositores vivos bloqueados; históricos (`<= 1965`) vía Wikipedia REST Summary; fallecidos post-1965 y arte de `Periods` únicamente tras verificar licencia libre en `extmetadata.LicenseShortName` vía `wikimediaMedia.ts`.
- **Continuidad de reproducción y preservación del Modo Estándar (`Atelier`):** Cambiar entre `Atelier` y `Opus` no detiene audio ni altera el Modo Estándar.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
