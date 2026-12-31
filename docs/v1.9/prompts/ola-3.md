<agent_task id="ola-3" branch="feat/v1.9-classical-mode">
  <objective>
    Implementar el **Motor de Indexación en Memoria (`Map`)** y la **Búsqueda Facetada del Modo Clásico** dentro de `ui-src/src/classical/`, precalculando compositores, obras con grabaciones comparables, intérpretes, períodos, formas y álbumes/box sets multidisco, validado con pruebas unitarias y benchmark de 10,000 pistas para WebView2.
    FUERA DE ALCANCE: Conectar el motor a React/UI (`App.tsx`, `Sidebar.tsx`, `useLibrary.ts`), lo cual corresponde al Lote 2 (Ola 4 en adelante).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§3 Rendimiento, §4.1–§4.5 y §7 Fase 2–3), `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/classical/types.ts`, `ui-src/src/classical/normalizer.ts` y `ui-src/src/utils/format.ts` (`trackKey`, `getParentDir`, `getTrackQualityInfo`, `isLosslessCodec`).
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/classical/**`, `ui-src/src/__tests__/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: Todos los archivos existentes fuera de la allowlist.
  </scope_guardrails>

  <technical_requirements>
    1. **Motor de Indexación (`ui-src/src/classical/index.ts`):**
       - `buildClassicalIndex(tracks: readonly NormalizedClassicalTrack[], opts?: { recentTrackKeys?: ReadonlySet<string> }): ClassicalLibraryIndex`
       - Estructuras precalculadas en memoria (`Map`) en complejidad lineal/cuasilineal (sin búsquedas $O(N^2)$):
         - `byComposer: Map<string, ClassicalComposerEntry>` (nombre canónico, `sortName`, `birthYear`, `deathYear`, `period`, `nationality`, `workIds: string[]`, `workCount`, `recordingCount`, `trackCount`).
         - `byWork: Map<string, ClassicalWorkEntry>` (`workKey`, `title`, `composerId`, `composerName`, `catalogNumber`, `form`, `period`, `recordings: ClassicalRecordingEntry[]`).
         - `recordingsById: Map<string, ClassicalRecordingEntry>`: agrupa los movimientos de una misma obra dentro de una misma grabación/álbum, ordenados estrictamente por `discNumber`, `trackNumber` y `movementIndex`; calcula `totalDuration`, `year`, `conductors`, `ensembles`, `soloists`, `codecSummary`, `maxSampleRate`, `bitDepth`, `isLossless`, `isHiRes`, `coverTrackPath`, `coverTrackSubsong`, `albumDir`, `movements` (con `movementPosition` 1..N y `movementTotal` N para mostrar `"Mov. 2 de 4"` en PlayerBar/Now Playing).
         - `byTrackKey: Map<string, { track: NormalizedClassicalTrack; workKey: string; recordingId: string; movementPosition: number; movementTotal: number }>` para resolución $O(1)$ de la pista en reproducción activa (PlayerBar / Now Playing).
         - `performers`: `{ conductors: Map<string, ClassicalPerformerEntry>, ensembles: Map<string, ClassicalPerformerEntry>, soloists: Map<string, ClassicalPerformerEntry> }` con conteo de grabaciones y `recordingIds`.
         - `byPeriod: Map<ClassicalPeriod, string[]>` (workKeys) y `byForm: Map<ClassicalForm, string[]>` (workKeys).
         - `albums: ClassicalAlbumEntry[]` (y `albumsById: Map<string, ClassicalAlbumEntry>`): soporte explícito para `discs: Array<{ discNumber: number; subtitle: string; tracks: NormalizedClassicalTrack[] }>`, `discCount`, `isBoxSet` (`discCount >= 3`) y `collapseDiscsByDefault` (`discCount >= 10`).
         - `recentRecordings: ClassicalRecordingEntry[]`: grabaciones marcadas por `recentTrackKeys` o fallback por fecha de pistas recientes.
         - `trackCount`, `workCount`, `composerCount`, `recordingCount`.
    2. **Búsqueda Facetada (`ui-src/src/classical/search.ts`):**
       - `searchClassicalIndex(index: ClassicalLibraryIndex, query: string, opts?: { limit?: number }): ClassicalSearchResult`
       - Normalización insensible a diacríticos/mayúsculas/puntuación.
       - Lógica AND multi-token cruzando facetas (compositor + alias + obra + catálogo + director + orquesta/ensamble + solista + forma + período + año):
         - Ejemplo obligatorio en test: `"Beethoven 9 Karajan"` debe retornar la grabación de Karajan de la Sinfonía nº 9 de Beethoven en el top de `recordings` y la obra correspondiente en `works`, excluyendo grabaciones de Beethoven 9 por otros directores.
         - Ejemplo obligatorio en test: `"bwv 1007"` o `"bach cello"` debe encontrar las suites correspondientes aunque la consulta omita puntos o acentos.
       - Devolver `{ query, composers, works, recordings, performers, albums, totalMatches }` (si `query.trim() === ''`, devolver colecciones vacías sin recorrer todo).
    3. **Barrel limpio (`ui-src/src/classical/indexExport.ts` o `ui-src/src/classical/api.ts`)** (evita colisión con `index.ts` si usas `index.ts` para el motor, o llama al motor `classicalIndex.ts` y usa `index.ts` como barrel limpio — elige nombres claros y sin ambigüedad).
    4. **Pruebas unitarias y benchmark (`ui-src/src/classical/__tests__/classicalIndex.test.ts` y `search.test.ts`):**
       - Agrupación de 2 grabaciones distintas (ej. Karajan 1963 24/96 vs Bernstein 1989 16/44.1) bajo la misma obra, verificando `movementPosition`/`movementTotal`, duración total y orden estricto de movimientos.
       - Resolución $O(1)$ vía `byTrackKey` para `PlayerBar` / `Now Playing`.
       - Box set de 12 discos verificando `discs`, `subtitle` por disco y `collapseDiscsByDefault === true`.
       - Búsqueda facetada `"Beethoven 9 Karajan"`, acentos (`"Sinfonia 9"` ↔ `"Sinfonía"`), catálogos (`"Op 125"` ↔ `"Op. 125"`).
       - **Benchmark de rendimiento:** construir el índice de **10,000 pistas sintéticas** y ejecutar 10 consultas facetadas, verificando integridad de conteos y tiempo razonable (sin regresión cuadrática, p. ej. `< 2000ms` incluso en CI lento).
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido devolver resultados hardcodeados para `"Beethoven 9 Karajan"` o reducir el benchmark por debajo de 10,000 pistas.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-3` completada (**Lote 1 cerrado**), siguiente `ola-4`, conteo exacto de tests y tiempo medido del benchmark de 10k pistas.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las firmas exportadas del motor de indexación y búsqueda facetada.
  </handoff_protocol>
</agent_task>
