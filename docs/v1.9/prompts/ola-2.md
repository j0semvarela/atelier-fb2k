<agent_task id="ola-2" branch="feat/v1.9-classical-mode">
  <objective>
    Implementar el **Normalizador Musicológico** en TypeScript puro y el **Diccionario Estático Local de Compositores (~150+ compositores)** dentro de `ui-src/src/classical/`, cubriendo toda la tabla de fallbacks inteligentes de `SPEC.md` §3 y los límites legales/PI de §6.
    FUERA DE ALCANCE: Indexación/búsqueda (`ola-3`) y cualquier cambio en UI, stores o archivos existentes fuera de `ui-src/src/classical/`.
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md` (§3, §4.1 y §6), `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md` y `ui-src/src/classical/types.ts`.
    2. Lee `ui-src/tsconfig.json` para confirmar si `resolveJsonModule` está activo (si está activo usa `composers.json` + wrapper tipado; si no, usa `composersData.ts`).
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/classical/**`, `ui-src/src/__tests__/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: Todos los archivos existentes fuera de la allowlist.
  </scope_guardrails>

  <technical_requirements>
    1. **Diccionario Estático Local (`ui-src/src/classical/composers.json` o `composersData.ts` + `composerDictionary.ts`):**
       - Mínimo **150 compositores clásicos reales** cubriendo `medieval`, `renaissance`, `baroque`, `classical`, `romantic`, `20th-century` y `contemporary`.
       - Cada entrada: `id` (slug kebab-case), `canonicalName`, `sortName` (`"Beethoven, Ludwig van"`), `aliases: string[]` (variantes habituales en tags: apellidos solos, siglas como `"J.S. Bach"`, transliteraciones comunes como `"Tchaikovsky"` / `"Chaikovski"` / `"Tschaikowsky"`), `birthYear: number`, `deathYear: number | null`, `period: ClassicalPeriod`, `nationality: string`.
       - **Regla legal/PI estricta (SPEC §6):** Solo datos factuales/históricos (nombre, años, período, nacionalidad). Cero biografías, textos editoriales ni URLs de retratos.
       - Índice de búsqueda rápido (`resolveComposer(rawName: string)`): insensible a diacríticos, mayúsculas, puntuación y formato `"Apellido, Nombre"`.
    2. **Normalizador Musicológico (`ui-src/src/classical/normalizer.ts`):**
       - Exportar `ClassicalPeriod`, `ClassicalForm`, `NormalizedClassicalTrack` en `types.ts` (o re-exportar desde `normalizer.ts`).
       - **Compositor:** `rawTags.composer` → fallback `track.albumArtist` → `track.artist` (marcar `composerInferred: true`), resolviendo contra el diccionario local para unificar `composerId`, `composerName`, `composerLifespan`, `period` (si falta `PERIOD`/`STYLE`) y `nationality`.
       - **Obra (`workTitle`) y Movimiento (`movementTitle`, `movementIndex`):**
         - Prioridad `WORK` → `CONTENTGROUP` → `GROUPING`.
         - Fallback inteligente a nivel de álbum (`normalizeClassicalTracks(tracks, rawTagsByKey)`): si varias pistas consecutivas del mismo álbum carecen de tag de obra pero comparten un prefijo común en `TITLE` antes de `:` o ` - ` (ej. `"Symphony No. 9 in D minor, Op. 125: I. Allegro ma non troppo"`), extraer ese prefijo como `workTitle` y el sufijo como `movementTitle`.
         - Prioridad movimiento `MOVEMENTNAME` / `MOVEMENT` → sufijo tras `:` o ` - ` reconociendo patrones (`I.`, `II.`, `III.`, `IV.`, `No. 1`, `Allegro`, `Adagio`, `Andante`, `Presto`, `Largo`, `Scherzo`, `Finale`, `Act`, `Scene`, `Variation`, `Movement`, `Mov.`).
       - **Catálogo (`catalogNumber`):** Prioridad `CATALOGNUMBER` → extracción regex desde `workTitle` o `title` soportando `Op.` (incl. `Op. posth.`, `Op. 27, No. 2`), `BWV`, `K.`/`KV`, `RV`, `Hob.`, `D.`, `WoO`, `S.`, `L.`, `HWV`, `TWV`, `Sz.`, `Wq.`, `MWV`.
       - **Intérpretes (`conductors`, `ensembles`, `soloists`):** Prioridad `CONDUCTOR`, `ORCHESTRA`/`ENSEMBLE`, `PERFORMER`; fallback desde `track.artists` / `track.artist` / `track.albumArtist` **excluyendo el compositor y cualquiera de sus alias** para evitar duplicarlo como intérprete. Clasificación heurística limpia de orquestas/ensambles (`Philharmonic`, `Orchestra`, `Orquesta`, `Quartet`, `Ensemble`, `Choir`, `Chorus`, `Sinfonieorchester`, `Academy of`, etc.) frente a solistas cuando viene solo en `ARTIST`.
       - **Forma / Instrumentación (`form`):** Prioridad `FORM` → inferencia por palabras clave en `workTitle`/`title` (`symphony`, `concerto`, `sonata`, `quartet`, `chamber`, `opera`, `choral`, `solo`, `suite`, `other`) cubriendo inglés, español, alemán, francés e italiano básicos (`Sinfonía`, `Konzert`, `Klaviersonate`, `Streichquartett`, `Ópera`, `Requiem`).
       - **Clave canónica de Obra (`workKey`):** Clave estable normalizada (`composerId + catalogNormalizado` cuando hay número de catálogo unívoco, o `composerId + título normalizado sin puntuación/diacríticos`) de modo que dos grabaciones de la misma obra con títulos ligeramente distintos converjan en la misma `workKey`.
    3. **Pruebas unitarias (`ui-src/src/classical/__tests__/normalizer.test.ts` y `composerDictionary.test.ts`):**
       - Verificar integridad del diccionario (≥ 150 entradas, IDs únicos, años coherentes, cero campos vacíos o textos largos).
       - Fixtures hostiles reales: pistas sin `WORK`/`MOVEMENTNAME` agrupadas por prefijo común `:` y ` - `, catálogo `Op. posth.`/`BWV`/`KV`/`Hob.`, `COMPOSER` duplicado en `ARTIST`, formato `"Bach, Johann Sebastian"`, álbum recopilatorio multi-compositor, y convergencia de `workKey` entre dos grabaciones distintas de Beethoven Op. 125.
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido generar un diccionario de juguete (< 150 compositores) o copiar biografías de servicios externos.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-2` completada, siguiente `ola-3`, conteo real de compositores en diccionario y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con las nuevas firmas exportadas de `composerDictionary` y `normalizer`.
  </handoff_protocol>
</agent_task>
