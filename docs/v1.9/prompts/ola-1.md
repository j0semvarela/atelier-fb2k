<agent_task id="ola-1" branch="feat/v1.9-classical-mode">
  <objective>
    Implementar en módulos aislados dentro de `ui-src/src/classical/` el **Motor de Partición Híbrida** (rutas raíz prioritarias + respaldo por género / `%ATELIER_MODE%` + exclusiones manuales) y la **Capa Bridge Clásica** (hidratación por lotes de tags clásicos vía `fb.titleformat.evalFieldsBatch`, consulta nativa `%atelier_mode% PRESENT`, detección/apertura de Booklet PDF y selector de carpetas) con cobertura unitaria exhaustiva.
    FUERA DE ALCANCE: Modificar `App.tsx`, `useLibrary.ts`, `fbActions.ts`, `SettingsModal.tsx` o cualquier componente UI/CSS del Modo Estándar.
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§2 y §3), `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/types/models.ts`, `ui-src/src/utils/format.ts` (especialmente `trackKey` y `getParentDir`) y `ui-src/src/services/fbActions.ts` (para replicar el estilo de llamadas seguras a `fb` y manejo de errores).
    3. Revisa `ui-src/vitest.config.ts` y un archivo de prueba existente en `ui-src/src/__tests__/` para seguir la convención exacta de Vitest y mocking de `foo-webview-sdk`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/classical/**`, `ui-src/src/__tests__/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: Todos los archivos existentes fuera de esa allowlist (especialmente `ui-src/src/hooks/**`, `ui-src/src/components/**`, `ui-src/src/services/**`, `ui-src/vitest.config.ts`, `foobar2000-portable/**`).
  </scope_guardrails>

  <technical_requirements>
    1. `ui-src/src/classical/types.ts`:
       - `LibraryMode = 'standard' | 'classical'`
       - `PartitionPriority = 'folder-first' | 'metadata-first'`
       - `ClassicalPartitionConfig`: `folderRoots: string[]`, `classicalGenres: string[]`, `priority: PartitionPriority`, `excludedFolders: string[]`, `excludedGenres: string[]`.
       - Exportar `DEFAULT_CLASSICAL_GENRES` (`['Classical', 'Baroque', 'Romantic', 'Chamber', 'Opera', 'Orchestral', 'Choral', 'Symphonic', 'Early Music', 'Renaissance', 'Medieval', 'Contemporary Classical', 'Solo Instrumental']`) y `DEFAULT_CLASSICAL_PARTITION_CONFIG`.
       - `ClassicalRawTags`: campos opcionales `composer`, `work`, `contentGroup`, `grouping`, `movementName`, `movement`, `catalogNumber`, `conductor`, `orchestra`, `ensemble`, `performer`, `period`, `style`, `form`, `atelierMode`, `discSubtitle`, `bitDepth` (`number | null`), `encoding`.
       - `PartitionReason` y `PartitionDecision` (`{ mode: LibraryMode; reason: PartitionReason }`).
    2. `ui-src/src/classical/partition.ts` (funciones puras):
       - `normalizeWindowsPath(rawPath: string): string`: limpia prefijos `file://` / `file:///`, decodifica `%20` cuando proceda, unifica separadores a `/`, colapsa barras repetidas, remueve barra final (salvo raíz de unidad `c:/`) y pasa a minúsculas para comparación insensible a mayúsculas en Windows.
       - `isPathInsideRoot(trackPath: string, rootPath: string): boolean`: garantiza coincidencia de límite de segmento (`C:\Music\Classical` NO debe hacer match con `C:\Music\ClassicalRock\track.flac`).
       - `classifyTrack(track: Pick<Track, 'path' | 'absolutePath' | 'genre'>, config: ClassicalPartitionConfig, rawTags?: ClassicalRawTags): PartitionDecision`:
         - Exclusiones explícitas primero: `%ATELIER_MODE%` igual a `'standard'` / `'exclude'` / `'none'` → `standard`; `excludedFolders` → `standard`.
         - Inclusión explícita por tag: `%ATELIER_MODE%` igual a `'classical'` → `classical`.
         - Si `priority === 'folder-first'`: evaluar `folderRoots` → luego `excludedGenres` → luego `classicalGenres` (soportando múltiples géneros separados por `;`, `,`, `/` o `|`).
         - Si `priority === 'metadata-first'`: evaluar `excludedGenres` / `classicalGenres` antes de `folderRoots`.
       - `partitionLibrary(tracks: readonly Track[], config: ClassicalPartitionConfig, rawTagsByKey?: ReadonlyMap<string, ClassicalRawTags>)`: devuelve `{ classicalTracks: Track[]; standardTracks: Track[]; decisions: Map<string, PartitionDecision> }` en $O(N)$ sin mutar `tracks`.
    3. `ui-src/src/classical/bridge.ts` (IPC seguro sobre `foo-webview-sdk@2.2.0`):
       - `CLASSICAL_TITLEFORMAT_FIELDS`: mapa exacto de campos a evaluar (`composer`, `work`, `contentGroup`, `grouping`, `movementName`, `movement`, `catalogNumber`, `conductor`, `orchestra`, `ensemble`, `performer`, `period`, `style`, `form`, `atelierMode`, `discSubtitle`, `bitDepth: '$info(bitspersample)'`, `encoding: '$info(encoding)'`).
       - `queryExplicitModePaths()`: usa `fb.library.query('%atelier_mode% PRESENT')` en 1 sola llamada IPC (devuelve `string[]` vacío si host no disponible o falla, sin lanzar excepción no controlada).
       - `hydrateClassicalTags(tracks: readonly Pick<Track, 'path' | 'subsong'>[], opts?: { chunkSize?: number; force?: boolean; signal?: AbortSignal })`: evalúa en lotes (default `chunkSize = 300`) mediante `fb.titleformat.evalFieldsBatch`, mantiene caché en memoria por `trackKey(track)`, soporta `invalidateClassicalTagCache(paths?: string[])` y `clearClassicalTagCache()`.
       - Wrappers seguros listos para Lote 2: `listAlbumPdfBooklets(dirPath: string): Promise<string[]>` (`fb.file.list(dirPath, { pattern: '*.pdf' })` filtrando solo `.pdf`), `openBookletPdf(filePath: string): Promise<boolean>` (rechaza cualquier archivo que no termine en `.pdf` antes de llamar `fb.shell.openWith`), `pickClassicalFolder(): Promise<string | null>` (`fb.dialog.openFolder`) y `getLibraryRoots()`.
    4. Pruebas unitarias en `ui-src/src/classical/__tests__/partition.test.ts` y `bridge.test.ts`:
       - Casos borde de Windows: prefijos trampa (`Classical` vs `ClassicalRock`), `file:///C:/Música/Clásica/`, acentos, mayúsculas/minúsculas, múltiples géneros (`"Classical; Baroque"`), OST excluido dentro de carpeta clásica, prioridad `folder-first` vs `metadata-first`.
       - Chunking real de 750 pistas en `hydrateClassicalTags` verificando 3 llamadas IPC + hit de caché en segunda llamada + invalidación parcial + cancelación con `AbortSignal` + rechazo de `.exe`/`.bat` en `openBookletPdf`.
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip` o mocks que anulen la lógica bajo prueba.
    - Prohibido modificar cualquier archivo existente fuera de la allowlist.
    - Cumplir estrictamente Prettier y ESLint (`--max-warnings 0`).
  </anti_cheat_constraints>

  <verification_gates>
    Ejecuta los 5 gates reales:
    1. `npm --prefix ui-src run format:check`
    2. `npm --prefix ui-src run lint`
    3. `npm --prefix ui-src run typecheck`
    4. `npm --prefix ui-src run test`
    5. `npm --prefix ui-src run build`
  </verification_gates>

  <handoff_protocol>
    Tras pasar todos los gates:
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-1` completada, siguiente `ola-2`, archivos nuevos creados y conteo exacto de tests.
    2. Añade a `docs/v1.9/CONTRACTS.md` una sección compacta con únicamente las firmas exportadas de `ui-src/src/classical/types.ts`, `partition.ts` y `bridge.ts`.
  </handoff_protocol>
</agent_task>
