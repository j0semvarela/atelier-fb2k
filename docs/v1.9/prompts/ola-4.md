<agent_task id="ola-4" branch="feat/v1.9-classical-mode">
  <objective>
    Conectar el núcleo clásico de Lote 1 a la aplicación React de Atelier:
    - Store persistente de modo activo (`Atelier` = `'standard'` | `Opus` = `'classical'`) y configuración de partición híbrida.
    - Hook `useClassicalLibrary` que particiona la biblioteca en memoria, hidrata tags clásicos sin bloquear el arranque y construye `ClassicalLibraryIndex`.
    - Pestaña `Opus` en `SettingsModal` para configurar carpetas raíz, géneros, prioridad y exclusiones.
    - Mode Switcher compacto `Atelier | Opus` en la parte superior del `Sidebar` con navegación propia en modo Opus y continuidad total de reproducción.
    - Sistema visual del modo Opus: fuente Serif abierta **Newsreader** (empaquetada offline) + desplazamiento sutil de neutros hacia marfil/pergamino (`#EAE5DC`) estrictamente encapsulado en `[data-library-mode="classical"]`.
    - Vista shell funcional `OpusStageShell` en el área principal para modo Opus (cabecera editorial Newsreader, resumen del índice, onboarding a Settings si está vacío, resultados de búsqueda facetada y lista rápida reproducible de grabaciones/álbumes clásicos) para validación visual inmediata en Pausa 2.
    FUERA DE ALCANCE: Adaptación de `PlayerBar`, `NowPlayingView` y `Booklet PDF` (`ola-5`), así como las vistas completas de Explorar/Compositores/Obras/Intérpretes/Box Sets (`ola-6`..`ola-8`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§2, §4, §5 y §6), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/main.tsx`, `ui-src/src/App.tsx`, `ui-src/src/components/Sidebar.tsx`, `ui-src/src/components/SettingsModal.tsx`, `ui-src/src/components/FloatingControls.tsx` y `ui-src/src/services/uiPrefs.ts`.
    3. Lee `ui-src/src/styles/app.css`, `ui-src/src/styles/base.css`, `ui-src/src/styles/sidebar.css`, `ui-src/src/styles/library.css`, `ui-src/src/styles/album.css`, `ui-src/src/styles/modals.css` y `ui-src/src/components/LibraryView.tsx` para copiar exactamente los patrones de densidad, cabeceras, estados vacíos, botones y hover de Atelier.
    4. Revisa `ui-src/vitest.config.ts` para conocer los umbrales de cobertura de los archivos existentes que toques (mantén cambios mínimos y limpios en archivos existentes; preferir nuevos módulos bajo `ui-src/src/classical/` y `ui-src/src/components/classical/`).
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Persistencia de Modo y Partición (`ui-src/src/classical/classicalPrefs.ts`):**
       - Tipo `ClassicalSection = 'explore' | 'composers' | 'works' | 'performers' | 'albums'`.
       - Estado persistido `ClassicalPreferences`: `{ libraryMode: LibraryMode; activeSection: ClassicalSection; partition: ClassicalPartitionConfig }`.
       - Persistencia dual siguiendo exactamente el patrón de `uiPrefs.ts`: `localStorage` (`'atelier.classicalPrefs.v1'`) + `fb.config` (`'atelier.classicalPrefs'`), con sanitización segura de defaults (`libraryMode: 'standard'`, `activeSection: 'explore'`, `partition: DEFAULT_CLASSICAL_PARTITION_CONFIG`).
       - Exportar `getClassicalPrefs`, `setLibraryMode`, `setClassicalSection`, `updatePartitionConfig`, `resetPartitionConfig`, `useClassicalPrefs`, `useLibraryMode`, `__resetClassicalPrefsForTest`.
    2. **Hook de Biblioteca Clásica (`ui-src/src/classical/useClassicalLibrary.ts`):**
       - Entrada: `{ tracks, albums, recentTrackKeys, cacheVersion, partitionConfig }`.
       - Flujo no bloqueante en WebView2:
         - Sondea `queryExplicitModePaths()` una vez por `cacheVersion` (cuando el host está disponible).
         - Ejecuta `partitionLibrary` en memoria sobre `tracks` (O(N)).
         - Hidrata en segundo plano con `hydrateClassicalTags` + `AbortController` las pistas candidatas (clásicas + rutas con `%ATELIER_MODE%`), actualizando `rawTagsByKey` sin congelar el hilo principal.
         - Construye `normalizedTracks` y `classicalIndex` (`buildClassicalIndex`) memoizados.
         - Calcula `standardAlbums` filtrando `albums` a las pistas de `standardTracks` (cuando `classicalTracks.length === 0`, devuelve `albums` intacto sin recalcular nada para 0% overhead en Modo Estándar).
       - Expone `{ standardTracks, standardAlbums, classicalTracks, classicalIndex, decisions, isHydrating, classicalTrackCount, standardTrackCount }`.
    3. **Settings de Partición (`ui-src/src/components/classical/ClassicalSettingsSection.tsx` + integración mínima en `SettingsModal.tsx`):**
       - Añadir pestaña `'opus'` en `SettingsModal.tsx` (`SettingsTab = 'interface' | 'opus' | 'tools' | 'shortcuts'`), etiqueta `Opus`, manteniendo props existentes retrocompatibles (`initialTab?: SettingsTab`, `classicalSummary?: { classicalCount: number; standardCount: number }` opcionales).
       - Controles con estética Atelier (`SegmentedControl`, superficies smoked glass, sin romper `modals.css`):
         - Prioridad de partición: `Carpetas primero` (`folder-first`) vs `Metadatos primero` (`metadata-first`).
         - **Carpetas raíz de Opus:** lista editable con botón `Añadir carpeta` (`pickClassicalFolder`), sugerencias rápidas desde `getLibraryRoots()` si hay raíces disponibles y botón eliminar por ruta.
         - **Géneros clásicos:** chips removibles + input para añadir género + botón restaurar predeterminados.
         - **Exclusiones manuales (OST / crossover):** carpetas excluidas (con selector) y géneros excluidos (chips + input).
         - Resumen en vivo de cuántas pistas pertenecen a `Opus` vs `Atelier`.
    4. **Mode Switcher (`Sidebar.tsx`) y Orquestación (`App.tsx`):**
       - En la parte superior del sidebar izquierdo (`Sidebar.tsx`), añadir el selector segmentado compacto **`Atelier | Opus`** usando `SegmentedControl` (prop opcional `libraryMode?: LibraryMode` y `onLibraryModeChange?: (mode: LibraryMode) => void` para no romper tests existentes de `Sidebar`).
       - Al activar `Opus`:
         - El sidebar mantiene su barra de búsqueda arriba y reemplaza las pestañas estándar por las 5 secciones clásicas (`Explorar`, `Compositores`, `Obras`, `Intérpretes`, `Álbumes y Box Sets`) con conteos reales del `classicalIndex` y selección activa controlada por `classicalSection` / `onClassicalSectionChange`.
         - El cambio de modo aísla el alcance de la búsqueda (usando `searchClassicalIndex` en `Opus`) y **JAMÁS detiene la reproducción, vacía la cola ni altera `usePlayback`, `playbackClock` o `volumeStore`**.
       - En `App.tsx`:
         - Aplicar el atributo `data-library-mode={libraryMode}` en `.app-shell`.
         - En modo `standard` (`Atelier`): comportamiento, atajos, filtros y vistas 100% preservados usando `standardAlbums`/`standardTracks`.
         - En modo `classical` (`Opus`): cuando el usuario está en la pestaña principal de biblioteca, renderizar `OpusStageShell` (`ui-src/src/components/classical/OpusStageShell.tsx`), pasando `classicalIndex`, `activeSection`, `searchQuery`, `searchResult`, `isHydrating`, `currentTrack`, `isPlaying`, `cacheVersion` y `onOpenOpusSettings`.
         - `OpusStageShell` debe mostrar: cabecera editorial en Newsreader serif, una sola línea tipográfica discreta de conteos separados por `·` (ej. `12 compositores · 48 obras · 86 grabaciones`) al estilo de `LibraryView`, estado de hidratación discreto si está indexando, un estado vacío puramente tipográfico sin caja (siguiendo el empty state existente de `LibraryView.tsx`) con un botón nativo discreto hacia Settings si `classicalIndex.trackCount === 0`, resultados en vivo de `searchClassicalIndex` cuando hay búsqueda activa y una lista editorial sin cajas (filas limpias con divisores `1px solid var(--border-hairline)` y hover `--bg-hover`) de grabaciones/álbumes clásicos disponibles con botón de reproducción (`playAlbumTracks`) para poder probar el audio clásico en Pausa 2.
    5. **Lenguaje Visual del Modo Opus (`ui-src/src/styles/classical.css` + `app.css` + `main.tsx`):**
       - Importar la fuente offline Newsreader (`@fontsource-variable/newsreader` y `@fontsource-variable/newsreader/wght-italic.css`) en `ui-src/src/main.tsx`.
       - Crear `ui-src/src/styles/classical.css` e importarlo al final de `ui-src/src/styles/app.css`:
         - Token `--font-serif: 'Newsreader Variable', 'Newsreader', Georgia, 'Times New Roman', serif;`.
         - Bajo `.app-shell[data-library-mode='classical']`: desplazar sutilmente los neutros hacia marfil/pergamino (`--text-primary: #eae5dc`, `--text-secondary: rgba(234, 229, 220, 0.66)`, `--text-muted: rgba(234, 229, 220, 0.44)`, `--border-hairline: rgba(234, 229, 220, 0.10)`, `--border-strong: rgba(234, 229, 220, 0.18)`) preservando el fondo oscuro, las superficies *smoked glass* y los acentos dinámicos de portada.
         - Aplicar `--font-serif` exclusivamente a títulos editoriales, nombres de compositores y nombres de obras; mantener sans-serif geométrica en controles, navegación y badges técnicos (`FLAC`, `24-bit/96kHz`).
         - Garantizar contraste accesible (WCAG AA) y respeto a `@media (prefers-reduced-motion: reduce)` y `@media (prefers-reduced-transparency: reduce)`.
    6. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `classicalPrefs.test.ts`: persistencia, sanitización de valores corruptos, sincronización con `fb.config`.
       - `useClassicalLibrary.test.ts`: partición en memoria, hidratación asíncrona no bloqueante, cancelación en desmontaje, preservación intacta de `standardAlbums` cuando no hay pistas clásicas.
       - `opusShell.test.tsx`: render de Mode Switcher `Atelier | Opus`, cambio de modo sin tocar reproducción, render de pestaña `Opus` en `SettingsModal` (agregar carpeta, añadir/quitar género, cambiar prioridad) y `OpusStageShell` (estado vacío → botón Settings, estado poblado y búsqueda facetada).
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia estricta con Atelier v1.8.0 (Obsidian Dark-Cinema Matte) — CERO estética genérica de IA ("AI slop"):
    1. PROHIBIDO crear tarjetas/cajitas de KPI o métricas (stat boxes), banners con gradientes decorativos, bordes brillantes/neón, sombras pesadas o íconos encerrados en círculos/cuadros de color.
    2. PROHIBIDO envolver cada fila, resultado o sección en cajas con fondo y borde propio: usa composición abierta, jerarquía tipográfica (Newsreader serif para compositor/obra + sans-serif para metadatos técnicos), divisores finos (`var(--border-hairline)`) y hover plano (`var(--bg-hover)`).
    3. PROHIBIDO inventar colores hex, opacidades o radios arbitrarios cuando ya existan tokens en `base.css` (`--bg-hover`, `--bg-selected`, `--border-hairline`, `--border-strong`, `--surface-control-track`, `--surface-control-active`, `--popover-glass-*`, `--motion-*`).
    4. En `ClassicalSettingsSection` (pestaña `Opus` de `SettingsModal`), reutilizar exactamente las mismas clases, espaciados, filas de ajuste, chips discretos y controles de las pestañas existentes de `SettingsModal.tsx` y `modals.css`.
    5. En el `Sidebar`, el switcher `Atelier | Opus` y los ítems de sección clásica deben fundirse con la barra lateral transparente actual sin añadir contenedores pesados ni romper la altura/alineación existente.
    6. Cualquier incumplimiento visible de estas reglas (cajitas innecesarias, exceso de pills/badges o estilos ajenos a `base.css`) cuenta como hallazgo HIGH en auditoría.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido usar fuentes propietarias (*SF Pro*, *New York*), marcas de terceros ("Apple Music Classical") o romper cualquiera de los 721 tests existentes.
    - Todas las props nuevas en componentes existentes (`Sidebar`, `SettingsModal`) deben ser opcionales con defaults seguros para preservar retrocompatibilidad.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-4` completada, siguiente `ola-5`, conteo exacto de tests y archivos nuevos/modificados.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las firmas exportadas de `classicalPrefs.ts`, `useClassicalLibrary.ts`, nuevos props de `Sidebar`/`SettingsModal` y tokens CSS de `classical.css`.
  </handoff_protocol>
</agent_task>
