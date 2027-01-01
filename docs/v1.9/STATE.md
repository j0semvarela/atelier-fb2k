# Atelier v1.9 — Estado del Proyecto (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `f7d7ed8`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.4.6`, Vitest `5.1.2`)
- **Oleada completada:** `ola-8e` (**Pulido final de navegación y tipografía listo para revisión en foobar2000**: Tipografía de compositor unificada en `Newsreader` ligero con retiro completo de `Plus Jakarta Sans`; jerarquía tipográfica editorial unificada `Newsreader` → `Newsreader Italic` → `Source Sans 3` tabular en todas las tarjetas y estanterías de Opus; wordmark dual sin caja `Atelier / Opus` en barra superior izquierda; eliminación total del sidebar izquierdo en Opus y subida de `Explore · Composers · Works · Albums` + buscador desplegable a `OpusTopBar` transparente; limpieza de `Sidebar.tsx` para `Atelier`; escala y respiración ampliada en `OpusAlbumDetailView` con densidad `.is-compact-boxset` automática en box sets grandes)
- **Siguiente oleada:** `ola-9` (Lazy-loading / code-splitting del bundle, auditoría final y preparación de release `v1.9.0`)

## Gates Verificados tras `ola-8e`
| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`--max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 67 archivos, 808 tests) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 3.06s) |

## Entregables y Cambios Clave de `ola-8e`
- **Tipografía de compositor con `Newsreader` (Opción B) y retiro de `Plus Jakarta Sans` (`ui-src/src/main.tsx`, `ui-src/src/styles/classical.css`):**
  - Eliminados los imports `@fontsource/plus-jakarta-sans/*` en `main.tsx` y toda referencia a `'Plus Jakarta Sans'` en `classical.css`; conservados `@fontsource-variable/newsreader` (regular + italic) y `@fontsource/source-sans-3` (`300`, `400`).
  - Token `--font-opus-composer: var(--font-serif);` aplicado en `NowPlayingView` (`.np-classical-composer`: `Newsreader`, `300`, `16px`, `0.01em`, `rgba(234, 229, 220, 0.72)`), `PlayerBar` clásico, Hero de `Explore` y cabeceras de detalle, manteniendo `Source Sans 3` para intérpretes.
- **Unificación tipográfica de tarjetas en `Explore` y `Works` (`OpusExploreView.tsx`, `OpusWorksView.tsx`, `classical.css`):**
  - Invertido el orden en tarjetas de obras (`By Listening Time`, `Hi-Res Masterworks`, `By Scale`, `Compare Interpretations` y `Works` Gallery): título en `Newsreader` marfil → compositor en `Newsreader Italic` → duración/calidad en `Source Sans 3` `tabular-nums`, igualando la cadencia de `Recently Added Albums`.
- **Wordmark editorial dual sin caja `Atelier / Opus` (`ui-src/src/components/ModeSwitcher.tsx`, `Titlebar.tsx`, `classical.css`):**
  - Retirada la cápsula gris `SegmentedControl` de `Sidebar.tsx`.
  - Nuevo `ModeSwitcher` sin caja ni píldora (`Atelier` en sans geométrica `/` `Opus` en `Newsreader Italic` marfil con indicador inferior `1.5px` deslizante y `data-no-drag="true"` / `-webkit-app-region: no-drag`), ubicado en la barra superior izquierda en ambos modos y oculto en `NowPlayingView`.
- **Eliminación del sidebar izquierdo en `Opus` + `OpusTopBar` transparente (`ui-src/src/components/classical/OpusTopBar.tsx`, `App.tsx`, `Titlebar.tsx`, `Sidebar.tsx`, `OpusStageShell.tsx`, `base.css`, `classical.css`):**
  - En `libraryMode === 'classical'` no se monta `<Sidebar/>` ni botón de colapsar sidebar; el escenario ocupa el 100% del ancho con transparencia sobre `.lib-hero-ambient` y mantiene `AudioConsole` 100% funcional. Al volver a `Atelier`, `<Sidebar/>` regresa intacto preservando `sidebarOpen` (incluso tras usar `Ctrl+F` en Opus).
  - Limpiados de `Sidebar.tsx` y `classical.css` toda la navegación y el índice vivo exclusivos de Opus.
  - `OpusTopBar` transparente integrada en la franja superior: `ModeSwitcher` a la izquierda, navegación tipográfica centrada `Explore · Composers · Works · Albums` (re-clicar la sección activa vuelve a la raíz), y lupa desplegable a la derecha (`Search Opus…`, limpieza `X`, cierre `Escape` si está vacío, persistencia mientras haya texto), con `-webkit-app-region: drag / no-drag` y sincronización nativa WebView2.
- **Escala y respiración en `OpusAlbumDetailView` (`OpusAlbumDetailView.tsx`, `classical.css`):**
  - Detección automática `const isCompactBoxSet = album.discCount >= 4 || album.trackCount >= 28;`.
  - Álbumes estándar: encabezados de obra en `Newsreader` `21px` con `margin-top: 38px` y divisor sutil entre obras consecutivas, filas de pista legibles en `15.5px` (`min-height: 46px`, `padding: 12px 10px`, `tabular-nums`).
  - Box sets grandes: clase `.is-compact-boxset` preserva la densidad compacta y colapsado de discos.

## Estado de Brechas vs SPEC tras `ola-8e`
| Capacidad requerida en SPEC | Estado | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Partición híbrida + bridge (`writeWorkTagBatch`) + diccionario (253) + normalizador v2 + `performerRoles` + indexador + búsqueda + `wikimediaMedia` | `LISTO (LOTE 1 + OLA 5B + OLA 8B–8D)` | `ui-src/src/classical/*` |
| Store de modo/partición + `useClassicalLibrary` + pestaña `Opus` + wordmark `ModeSwitcher` + `OpusTopBar` sin sidebar + UI 100% inglés | `LISTO (OLA 4 + OLA 5B + OLA 8E)` | `classicalPrefs.ts`, `useClassicalLibrary.ts`, `ClassicalSettingsSection.tsx`, `ModeSwitcher.tsx`, `OpusTopBar.tsx`, `Titlebar.tsx`, `Sidebar.tsx` |
| Adaptación editorial (`Newsreader` + `Source Sans 3`) en `PlayerBar` y `NowPlayingView` + limpieza remaster + `Booklet` PDF + `GroupAsWorkModal` | `LISTO (OLA 5 + OLA 5B + OLA 8B + OLA 8E)` | `playbackDisplay.ts`, `BookletButton.tsx`, `GroupAsWorkModal.tsx`, `PlayerBar.tsx`, `NowPlayingView.tsx`, `classical.css` |
| Vistas Opus (`Explore`, `Composers`, `Works`, `Albums & Box Sets`) con tipografía unificada, transparencia ambiental y escala adaptativa en `OpusAlbumDetailView` | `LISTO (OLA 8C + OLA 8D + OLA 8E)` | `ui-src/src/components/classical/*`, `App.tsx`, `ui-src/src/styles/classical.css` |
| Lazy-loading del bundle, release notes y auditoría final `v1.9.0` | `PENDIENTE` | Previsto para `ola-9` |

## Invariantes y Rutas Congeladas
- **UI 100% en inglés y tipografía editorial de 2 familias (`Newsreader` + `Source Sans 3`):** Cero `Plus Jakarta Sans`, cero `text-transform: uppercase`, cero `all-small-caps`, cero `backdrop-filter`, cero `'Untitled Work'` y cero cajitas/píldoras en `ModeSwitcher`, `OpusTopBar` y postales de `classical.css`.
- **Orden estricto gapless en `Play Work` / `Play All`:** Verifica `fb.player.getOrder()` y cambia a `'default'` si el orden activo es `random` o `shuffle-*`.
- **Regla legal/PI estricta (SPEC §6):** Compositores vivos bloqueados; históricos (`<= 1965`) vía Wikipedia REST Summary; fallecidos post-1965 y arte de `Periods` únicamente tras verificar licencia libre en `extmetadata.LicenseShortName` vía `wikimediaMedia.ts`.
- **Continuidad de reproducción y preservación del Modo Estándar (`Atelier`):** Cambiar entre `Atelier` y `Opus` no detiene audio, no muta `sidebarOpen` ni altera el Modo Estándar.
- **Rutas congeladas intactas:** `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
