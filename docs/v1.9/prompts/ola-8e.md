<agent_task id="ola-8e" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar la oleada de refinamiento `ola-8e` en `feat/v1.9-classical-mode`:
    1. **Tipografía de compositor con `Newsreader` (Opción B) y unificación tipográfica global en Opus:** retirar por completo `Plus Jakarta Sans`, usar `Newsreader` ligera (`300/400`) para compositor en `NowPlayingView`, `PlayerBar`, Hero y detalles (manteniendo `Source Sans 3` para intérpretes), y unificar la jerarquía editorial de tarjetas (`Newsreader` título → `Newsreader Italic` compositor/subtítulo → `Source Sans 3` tabular en metadatos) en TODAS las estanterías de `Explore` y vistas de Opus.
    2. **Rediseño editorial del switcher `Atelier / Opus`:** sustituir la cápsula gris por un wordmark tipográfico dual sin caja (`Atelier` en sans geométrica `/` `Opus` en `Newsreader Italic` marfil con indicador mínimo deslizante) ubicado en la barra superior izquierda y accesible en ambos modos.
    3. **Eliminar el sidebar izquierdo en `Opus` y subir la navegación a una barra superior editorial transparente:** en `Opus`, el escenario ocupa el 100% del ancho sin panel izquierdo (ni botón de sidebar); `Explore · Composers · Works · Albums` y un buscador discreto desplegable viven siempre a un clic en la barra superior. Al volver a `Atelier`, el sidebar izquierdo regresa intacto exactamente como estaba.
    4. **Mayor escala y respiración en `OpusAlbumDetailView`:** pistas más legibles y encabezados/separaciones de obras más amplios y claros en álbumes estándar (con densidad compacta automática únicamente en box sets grandes).
    FUERA DE ALCANCE: Lazy-loading / code-splitting del bundle y cierre de release `v1.9.0` (`ola-9`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/main.tsx`, `ui-src/src/App.tsx`, `ui-src/src/components/Sidebar.tsx`, `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/PlayerBar.tsx`.
    3. Lee `ui-src/src/components/classical/OpusExploreView.tsx`, `OpusStageShell.tsx`, `OpusAlbumDetailView.tsx`, `OpusWorksView.tsx`, `OpusAlbumsView.tsx` y `OpusComposerDetailView.tsx`.
    4. Lee `ui-src/src/styles/layout.css`, `ui-src/src/styles/sidebar.css`, `ui-src/src/styles/classical.css` y `ui-src/src/styles/now-playing.css` para respetar exactamente la barra de título frameless (`-webkit-app-region: drag / no-drag`), controles de ventana y transparencia sobre el fondo ambiental.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Tipografía de Compositor en `Newsreader` (Opción B) y Retiro de `Plus Jakarta Sans`:**
       - Eliminar los imports `@fontsource/plus-jakarta-sans/...` en `ui-src/src/main.tsx` y toda referencia a `'Plus Jakarta Sans'` en `ui-src/src/styles/classical.css` (conservar `@fontsource/source-sans-3` y `@fontsource-variable/newsreader`).
       - Actualizar `--font-opus-composer: var(--font-serif);` en `classical.css`.
       - En `NowPlayingView` (modo clásico):
         - **Compositor:** `font-family: var(--font-serif); font-weight: 300; font-size: 16px; letter-spacing: 0.01em; color: rgba(234, 229, 220, 0.72);` (sin mayúsculas forzadas, claramente subordinado al título de la obra pero con la misma elegancia editorial).
         - **Obra:** `var(--font-serif)` grande, peso `400`.
         - **Movimiento:** `var(--font-serif)` `Newsreader Italic`.
         - **Intérpretes:** `var(--font-opus-performers)` (`Source Sans 3`), manteniendo el balance que ya gustó (incluyendo `.is-single-movement`).
       - Aplicar el mismo tratamiento de `--font-opus-composer` (`Newsreader` ligero) en `PlayerBar` (modo clásico), Hero de `Explore`, cabeceras de detalle y tarjetas.

    2. **Unificación Tipográfica en Todas las Filas de `Explore` y Tarjetas de Opus:**
       - Igualar el estilo visual de **todas** las estanterías de `OpusExploreView.tsx` (`By Listening Time`, `Hi-Res Masterworks`, `By Scale`, `Composer in Focus`) y tarjetas de `OpusWorksView` (`Gallery`) al nivel logrado en `Recently Added Albums`:
         - **Título principal** (álbum u obra): `Newsreader` regular/medium (`--font-serif`), tono marfil `#EAE5DC`, 1–2 líneas limpias.
         - **Subtítulo** (compositor / años·período): `Newsreader Italic` (`--font-serif`, `font-style: italic`), opacidad suave.
         - **Línea técnica inferior** (duración, movimientos, `24-bit/96kHz`): `Source Sans 3` (`--font-opus-performers`) con `font-variant-numeric: tabular-nums` y opacidad discreta.
       - Invertir el orden en las tarjetas de obras de `By Listening Time`, `Hi-Res Masterworks` y `By Scale` (título de obra en `Newsreader` arriba → compositor en `Newsreader Italic` debajo → duración/calidad abajo) para que toda la página de `Explore` comparta una misma cadencia tipográfica cohesiva con `Recently Added Albums`.

    3. **Wordmark Dual `Atelier / Opus` sin Caja (`ui-src/src/components/ModeSwitcher.tsx` o integrado en el header superior):**
       - Retirar la cápsula gris `Atelier | Opus` de `Sidebar.tsx`.
       - Crear un control tipográfico editorial minimalista sin borde ni fondo de píldora, ubicado en la barra superior izquierda (junto al botón de colapsar sidebar cuando esté en `Atelier`, y en el borde izquierdo cuando esté en `Opus`):
         - **`Atelier`** en sans geométrica sobria (`var(--font-sans)`, `font-weight: 500`, tracking limpio).
         - Separador diagonal fino `/` (`opacity: 0.28`, `aria-hidden="true"`).
         - **`Opus`** en **`Newsreader Italic`** (`var(--font-serif)`, `font-style: italic`, ligeramente más grande ópticamente para balancear con la sans).
         - El modo activo se destaca por luminancia (`#EAE5DC` / `--text-primary`) y un indicador inferior ultra-fino (`1.5px` con transición suave de ancho/opacidad), mientras el inactivo descansa en baja opacidad (`~0.42`) y cobra luz al hover.
         - Totalmente accesible (`role="tablist"` o `role="group"` con `aria-pressed`, `no-drag` para clics limpios en WebView2, oculto cuando `NowPlayingView` está en pantalla completa).

    4. **Eliminación del Sidebar Izquierdo en `Opus` + Barra Superior Editorial (`ui-src/src/components/classical/OpusTopBar.tsx`):**
       - En `App.tsx` / `layout.css`:
         - Cuando `libraryMode === 'classical'`, **NO montar/renderizar el `<Sidebar/>` izquierdo ni el botón de colapsar sidebar**. El contenedor principal de Opus ocupa el ancho completo (sin margen izquierdo reservado) manteniendo la transparencia total sobre el resplandor ambiental de la portada y manteniendo el panel derecho (`Signal` / `AudioConsole`) 100% funcional cuando se abra desde `PlayerBar`.
         - Cuando `libraryMode === 'standard'`, `<Sidebar/>` y su estado `sidebarOpen` regresan intactos sin haber sido mutados durante la estancia en Opus.
       - Limpiar de `Sidebar.tsx` el bloque de navegación y el índice vivo exclusivos de Opus que ya no se renderizan (dejando `Sidebar.tsx` enfocado y limpio para `Atelier`).
       - Crear **`OpusTopBar.tsx`** transparente integrada en la franja superior (misma altura y alineación que los controles de ventana en `titlebar`):
         - **Izquierda:** wordmark dual `Atelier / Opus`.
         - **Centro:** navegación tipográfica abierta sin cajitas ni bordes: `Explore`, `Composers`, `Works`, `Albums` (usando texto limpio con `Newsreader` o `Source Sans 3`, contraste luminoso e indicador fino inferior en la sección activa; hacer clic en la sección ya activa regresa a la raíz de esa sección si el usuario estaba en una vista de detalle).
         - **Derecha (antes de los controles de ventana `- □ ×`):** botón discreto de lupa que despliega suavemente un input limpio sin caja pesada (`Search Opus...`, con botón `X` para limpiar y cierre con `Escape` si está vacío; permanece abierto mientras `searchQuery` tenga texto).
         - Todo control interactivo dentro de `OpusTopBar` DEBE llevar `-webkit-app-region: no-drag`, mientras el espacio vacío de la barra conserva `-webkit-app-region: drag` para arrastrar la ventana normalmente.

    5. **Escala y Respiración en `OpusAlbumDetailView.tsx` + `classical.css`:**
       - Detectar si el álbum es un box set grande (`const isCompactBoxSet = album.discCount >= 4 || album.trackCount >= 28;`).
       - En álbumes normales (`!isCompactBoxSet`, el caso de conciertos, sinfonías y recitales estándar):
         - **Encabezados de obra** (`Violin Concerto in D Major, Op. 61`, etc.): subir a `20px–22px` en `Newsreader`, tono marfil, con separación generosa (`margin-top: 38px` entre obras consecutivas, `margin-bottom: 12px`, divisor sutil encima cuando haya más de una obra en el álbum).
         - **Filas de pista:** aumentar título de pista a `15.5px–16px` (`Source Sans 3` o sans limpia, mayor legibilidad), padding vertical cómodo (`12px 10px`, altura mínima `~46px`), número de pista y duración en `tabular-nums` equilibrados.
       - En box sets grandes (`isCompactBoxSet === true`): aplicar clase `.is-compact-boxset` que mantiene la densidad compacta y colapsado de discos para no obligar a hacer scroll infinito.

    6. **Pruebas Unitarias (`ui-src/src/__tests__/classical/`):**
       - Migrar/actualizar pruebas que antes buscaban las secciones de Opus dentro de `Sidebar.tsx`:
         - Confirmar que en `libraryMode === 'classical'` el sidebar izquierdo NO se renderiza y en `libraryMode === 'standard'` regresa íntegro preservando su estado.
         - Probar el wordmark `Atelier / Opus` (alternancia en ambos sentidos y accesibilidad).
         - Probar `OpusTopBar`: navegación entre `Explore`, `Composers`, `Works`, `Albums`, regreso a raíz al clicar la sección activa, apertura/búsqueda/limpieza y `Escape` del buscador desplegable.
         - Probar `OpusAlbumDetailView`: modo estándar (sin `.is-compact-boxset`) vs box set grande (con `.is-compact-boxset`).
         - Confirmar ausencia de referencias a `Plus Jakarta Sans` en `classical.css` y `main.tsx`.
  </technical_requirements>

  <aesthetic_guardrails>
    1. Coherencia total con Atelier v1.8.0: la barra superior de Opus debe ser completamente transparente sobre el resplandor ambiental (cero fondo sólido opaco ni bordes gruesos) y respetar el aire de la ventana frameless.
    2. Cero cajitas/píldoras en el switcher `Atelier / Opus`, en la navegación superior ni en el buscador.
    3. Cero `text-transform: uppercase` en Opus y UI 100% en inglés.
    4. Cero regresiones visuales o funcionales en Modo Estándar (`Atelier`) ni en `NowPlayingView` estándar.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido dejar imports muertos de `@fontsource/plus-jakarta-sans` o código muerto de Opus en `Sidebar.tsx`.
    - Prohibido bloquear los botones de la barra superior sin `-webkit-app-region: no-drag` o romper los controles de ventana (`- □ ×`).
    - Cumplir Prettier y ESLint (`--max-warnings 0`).
  </anti_cheat_constraints>

  <verification_gates>
    1. `npm --prefix ui-src run format:check`
    2. `npm --prefix ui-src run lint`
    3. `npm --prefix ui-src run typecheck`
    4. `npm --prefix ui-src run test`
    5. `npm --prefix ui-src run build`
  </verification_gates>

  <handoff_protocol>
    Tras pasar los 5 gates:
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8e` completada (**Pulido final de navegación y tipografía listo para revisión en foobar2000**), siguiente `ola-9` y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `OpusTopBar`, el wordmark `ModeSwitcher` y la limpieza de `Sidebar.tsx`.
  </handoff_protocol>
</agent_task>
