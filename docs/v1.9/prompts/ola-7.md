<agent_task id="ola-7" branch="feat/v1.9-classical-mode">
  <objective>
    Implementar la vista principal diferencial **Works** (con presentación visual cinemática que luzca las portadas de los discos + detalle comparativo de grabaciones y movimientos desplegables) y la acción **`Play Work`** (*gapless* en orden estricto desactivando/evitando *shuffle* entre movimientos).
    FUERA DE ALCANCE: Vistas definitivas de `Performers` y `Albums & Box Sets` (`ola-8`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§4.3 y §5), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/services/fbActions.ts` (`playAlbumTracks`, `queueTracks`, `playTracksNext`, `LIBRARY_PLAYBACK_PLAYLIST`), `ui-src/src/hooks/usePlayback.ts` (`setPlaybackOrder`) y `ui-src/src/classical/bridge.ts`.
    3. Lee `ui-src/src/components/classical/OpusStageShell.tsx`, `OpusExploreView.tsx`, `OpusComposerDetailView.tsx` y `ui-src/src/styles/classical.css`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Acción `Play Work` (*gapless* en orden estricto, `ui-src/src/classical/playbackActions.ts`):**
       - `isShuffleOrder(order: PlaybackOrder): boolean` (`random`, `shuffle-tracks`, `shuffle-albums`, `shuffle-folders`).
       - `playClassicalWork(recording: ClassicalRecordingEntry, startMovementIndex = 0): Promise<{ ok: boolean; shuffleDisabled: boolean }>`:
         - Toma `recording.movements.map(m => m.track.track)` en su orden estricto precalculado.
         - Consulta `fb.player.getOrder()`. Si el orden activo es de *shuffle* o *random*, cambia el orden a `'default'` vía `fb.player.setOrder('default')` para garantizar reproducción estrictamente secuencial y *gapless* entre movimientos (devolviendo `shuffleDisabled: true` para notificar discretamente con toast `"Shuffle paused for work playback"`).
         - Lanza reproducción vía `playAlbumTracks(tracks, startMovementIndex)` (preservando Next/Prev entre movimientos y sin sobrescribir playlists del usuario).
       - `queueClassicalWork(recording: ClassicalRecordingEntry): Promise<boolean>` (vía `queueTracks`) y `playClassicalWorkNext(recording: ClassicalRecordingEntry): Promise<boolean>` (vía `playTracksNext`).
       - Conectar también `playClassicalWork` al botón `Play Work` de `OpusExploreView` y `OpusComposerDetailView`.
    2. **Vista `Works` (`ui-src/src/components/classical/OpusWorksView.tsx`):**
       - UI 100% en inglés, sin título redundante de sección ni botón `Configure Opus`.
       - Barra compacta de filtros y modo de vista:
         - Filtros activos (sincronizados con saltos desde Explore): Período (`All periods` / períodos disponibles), Forma (`All forms` / formas disponibles), Orden (`Composer`, `Title`, `Recordings`, `Duration`) y toggle de vista **`Gallery`** (predeterminada: cuadrícula visual cinemática donde luce la portada de la grabación principal, compositor en versalitas, título de obra en Newsreader, catálogo/forma, duración y badge sutil si hay múltiples grabaciones `2 recordings`, con botón hover `Play Work`) vs **`Index`** (vista compacta editorial con miniatura de portada).
       - Al hacer clic en una obra se abre **`OpusWorkDetailView`**.
    3. **Detalle de Obra y Comparador de Grabaciones (`ui-src/src/components/classical/OpusWorkDetailView.tsx`):**
       - Cabecera editorial cinemática con resplandor ambiental extraído de la portada principal, navegación de retorno (`Back to Works` / o al compositor de origen), compositor clicable, título de la obra en Newsreader serif, número de catálogo, forma, período y conteo de grabaciones disponibles.
       - Lista de **grabaciones comparables** (ordenadas por calidad/año o preferencia): cada bloque muestra portada limpia, director, orquesta/ensamble y solistas, año, duración total de la obra, badge técnico (`FLAC · 24-bit / 96 kHz` o `16-bit / 44.1 kHz`), `BookletButton` si el álbum tiene PDFs, acción principal **`Play Work`** y menú/acciones secundarias (`Play Next`, `Add to Queue`).
       - **Lista desplegable de movimientos** debajo de cada grabación (expandida por defecto si la obra solo tiene 1 grabación; colapsable si hay varias para facilitar la comparación): muestra número/título de movimiento, duración, indicador visual de movimiento actualmente sonando y clic para iniciar `playClassicalWork(recording, movementIndex)` desde ese movimiento en orden estricto.
    4. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - `playbackActions.test.ts`: verifica que `playClassicalWork` desactiva `shuffle-tracks`/`random` llamando `fb.player.setOrder('default')` antes de `playAlbumTracks`, no llama `setOrder` cuando ya está en `default`/`repeat-playlist`, respeta el orden exacto de movimientos y cubre `queueClassicalWork`/`playClassicalWorkNext`.
       - `opusWorks.test.tsx`: verifica vista `Gallery` (predeterminada con portadas) vs `Index`, filtros por período/forma recibidos desde `Explore`, apertura de `OpusWorkDetailView`, despliegue/colapso de movimientos en obras con múltiples grabaciones y disparo de `Play Work` (incluyendo toast cuando se pausa shuffle).
  </technical_requirements>

  <aesthetic_guardrails>
    Coherencia estricta con Atelier v1.8.0 (Obsidian Dark-Cinema Matte) — CERO estética genérica de IA:
    1. La vista `Gallery` de Works debe lucir las portadas de forma cinemática al nivel de `LibraryView` (mismas proporciones limpias, hover con elevación sutil y botón play discreto sobre la portada, sin marcos ni tarjetas rellenas de bordes gruesos).
    2. En `OpusWorkDetailView`, usar separación limpia con `1px solid var(--border-hairline)`, portadas nítidas y contraste tipográfico (Newsreader para la obra, sans-serif sobria para intérpretes, movimientos y specs técnicas).
    3. Cero cajas de KPI, cero pills llamativos, cero texto en español.
  </aesthetic_guardrails>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido simular `Play Work` sin verificar/desactivar realmente `shuffle` vía `fb.player.getOrder`/`setOrder`.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-7` completada, siguiente `ola-8` y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `playbackActions.ts`, `OpusWorksView` y `OpusWorkDetailView`.
  </handoff_protocol>
</agent_task>
