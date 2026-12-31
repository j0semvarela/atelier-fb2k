<agent_task id="ola-5b" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar la oleada de saneamiento previa al Lote 3 para corregir los hallazgos reales de la Pausa 2:
    1. **Unificación 100% a inglés en toda la UI de Opus** (alineada con Atelier en inglés; conservar los sinónimos multilingües internos del buscador `search.ts`).
    2. **Corrección de 4 bugs reales del normalizador e indexador** descubiertos sobre álbumes FLAC reales:
       - Sufijos de división interna que parten una sinfonía en varias obras (`Erste Abteilung`, `Dritte Abteilung`, `Part I/II`, `Act I`, etc.).
       - Pistas sin tag `WORK` cuyo `TITLE` es únicamente un movimiento (`I. Moderato`, `II. Adagio sostenuto`, `III. Allegro scherzando` seguido de `I. Allegro ma non tanto`...) que deben agruparse por ciclos de movimientos y cruzarse con el título del álbum.
       - Fuga de `ALBUM ARTIST` mezclando orquestas/directores de otro concierto del mismo disco cuando la pista ya tiene su propio `ARTIST`.
       - Clasificación de directores famosos como `Soloist` cuando falta el tag `CONDUCTOR`.
    3. **Desaturación y consistencia de `NowPlayingView` y `PlayerBar`** según las decisiones aprobadas del usuario.
    FUERA DE ALCANCE: Construir las vistas completas de Explore/Composers/Works/Performers/Albums (`ola-6`..`ola-8`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/classical/normalizer.ts`, `ui-src/src/classical/classicalIndex.ts`, `ui-src/src/classical/playbackDisplay.ts`.
    3. Lee `ui-src/src/components/Sidebar.tsx`, `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/classical/ClassicalSettingsSection.tsx`, `ui-src/src/components/classical/OpusStageShell.tsx`, `ui-src/src/components/classical/BookletButton.tsx`.
    4. Lee `ui-src/src/styles/classical.css`, `ui-src/src/styles/now-playing.css` y `ui-src/src/styles/playerbar.css`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **UI 100% en Inglés (REGLA PERMANENTE desde `ola-5b`):**
       - Auditar y traducir al inglés TODO texto visible de UI, labels, placeholders, aria-labels y toasts en `Sidebar.tsx` (sección Opus: `Explore`, `Composers`, `Works`, `Performers`, `Albums & Box Sets`, placeholder `Search Opus...`), `ClassicalSettingsSection.tsx` (`Folders first`, `Metadata first`, `Root Folders`, `Classical Genres`, `Manual Exclusions`, etc.), `OpusStageShell.tsx`, `BookletButton.tsx` (`Booklet`, `Booklet / Notes`), y `playbackDisplay.ts`.
       - Cero strings en español visibles en la interfaz de usuario. (Conservar los sinónimos multilingües de consulta en `search.ts`.)
    2. **Corrección del Normalizador (`ui-src/src/classical/normalizer.ts` + `ui-src/src/classical/performerRoles.ts`):**
       - **Fix A — Sufijos estructurales de obra:** Limpiar sufijos de división interna al derivar `workTitle` y `workKey` (ej. `, Erste Abteilung`, `, Zweite Abteilung`, `, Dritte Abteilung`, `, Vierte Abteilung`, `, Part I/II/III/1/2`, `, Pt. 1`, `, Teil I/II`, `, Act I/II`, `, Book I/II`, `, Parte I/II`, `, Livre I/II` tras coma, dos puntos o guion), de modo que `Symphony No. 5 in C-Sharp Minor, Erste Abteilung`, `Symphony No. 5 in C-Sharp Minor` y `Symphony No. 5 in C-Sharp Minor, Dritte Abteilung` converjan en la **misma obra** (`Symphony No. 5 in C-Sharp Minor`) y **1 sola grabación** de 5 movimientos.
       - **Fix B — Ciclos de movimientos desnudos + extracción desde título del álbum:** En `normalizeClassicalTracks`, cuando varias pistas de un mismo álbum carezcan de `WORK`/`CONTENTGROUP`/`GROUPING` y de prefijo `Work: Movement` en `TITLE`, y sus `TITLE` sean movimientos desnudos (`isLikelyMovement === true`, ej. `I. Moderato`, `II. Adagio sostenuto`, `III. Allegro scherzando`, `I. Allegro ma non tanto`, `II. Intermezzo`, `III. Finale - alla breve`):
         - Segmentar en rachas consecutivas (iniciando nueva obra cuando el índice de movimiento reinicia a `1` o retrocede respecto al anterior, o cambia el compositor).
         - Limpiar `track.album` (quitando prefijo `Composer:` y sufijos entre paréntesis/corchetes como `(Remastered 2022)` / `[Hi-Res]`) y dividir títulos multi-obra por ` & `, ` / `, ` + ` o `; ` cuando el número de segmentos coincida con el número de rachas (o asignar el título limpio del álbum si solo hay 1 racha).
         - Extraer `catalogNumber` y `form` desde el `workTitle` resultante.
       - **Fix C — No contaminar intérpretes con `ALBUM ARTIST`:** En `extractPerformers`, si la pista ya posee intérpretes específicos (`CONDUCTOR`, `ORCHESTRA`, `ENSEMBLE`, `PERFORMER`, o `track.artists`/`track.artist` con nombres distintos al compositor), NO mezclar `track.albumArtist`/`track.albumArtists` dentro de los créditos de esa pista. Usar `albumArtist` únicamente como respaldo cuando los tags propios de la pista no aporten intérpretes.
       - **Fix D — Clasificación de Directores vs Solistas (`ui-src/src/classical/performerRoles.ts`):** Crear un diccionario estático curado de ~150 directores de orquesta clásicos reconocidos (incluyendo obligatoriamente Paavo Järvi, Neeme Järvi, Kristjan Järvi, Gustavo Dudamel, Esa-Pekka Salonen, Stanislaw Skrowaczewski, Alfred Wallenstein, Herbert von Karajan, Leonard Bernstein, Claudio Abbado, Simon Rattle, Pierre Boulez, Georg Solti, Karl Böhm, Carlos Kleiber, Bernard Haitink, Seiji Ozawa, Daniel Barenboim, Riccardo Muti, Zubin Mehta, John Eliot Gardiner, Nikolaus Harnoncourt, Jordi Savall, Neville Marriner, Riccardo Chailly, Mariss Jansons, Christian Thielemann, Andris Nelsons, Kirill Petrenko, Teodor Currentzis, Yannick Nézet-Séguin, Marin Alsop, Wilhelm Furtwängler, Arturo Toscanini, Bruno Walter, Otto Klemperer, Fritz Reiner, George Szell, Eugene Ormandy, Evgeny Mravinsky, Valery Gergiev, Vladimir Ashkenazy, Colin Davis, Charles Munch, Lorin Maazel, Iván Fischer, Herbert Blomstedt, François-Xavier Roth, Klaus Mäkelä, etc.) más heurísticas (`cond.`, `conductor`, `dir.`) para clasificarlos como `conductors` cuando vengan en `ARTIST` sin tag explícito `CONDUCTOR`.
    3. **Pulido de `playbackDisplay.ts`, `NowPlayingView.tsx` y `PlayerBar.tsx`:**
       - **Eliminar `· Mov. X of Y` / `· Mov. X de Y`:** `movementProgressLabel` (o `movementDisplay`) muestra únicamente el título limpio del movimiento (ej. `I. Allegro moderato`) cuando la obra tiene movimientos diferenciados, y queda vacío (`''`) para piezas individuales de un solo movimiento cuyo `movementTitle` coincide con `workTitle` o no es un movimiento real.
       - **Créditos ordenados y estructurados:** Exponer `creditsList: string[]` en `ClassicalPlaybackMeta` priorizando `soloists`, luego `conductors`, luego `ensembles` (deduplicados y sin compositor), más `primaryCredits` (máximo 3 elementos) y `overflowCreditsCount` (`Math.max(0, creditsList.length - 3)`).
       - **`NowPlayingView.tsx` + `classical.css`:**
         - Orden consistente siempre: `COMPOSER` (versalitas sutiles) → `Work Title` (Newsreader serif con tamaño adaptativo según longitud — ej. `data-title-density="short" | "medium" | "long"` — y `line-height` holgado con `-webkit-line-clamp: 2` y `padding-bottom` suficiente para que NUNCA asome una 3.ª línea cortada) → `Movement` (omitido si pieza individual; hasta 2 líneas limpias con opacidad suavizada) → `Performers` (Opción 1 aprobada: hasta **2 líneas** compactas `12px`, `--text-muted`, mayor respiración vertical sobre el waveform; si hay más de 3 créditos, mostrar los 3 principales + indicador discreto `+N` con tooltip/popover *smoked glass* mostrando el elenco completo).
       - **`PlayerBar.tsx` + `classical.css`:**
         - Simplificar el bloque clásico del `PlayerBar` a exactamente **3 líneas limpias** dentro de `--playerbar-h: 72px`:
           1. `COMPOSER` (versalitas micro, 1 línea)
           2. `Work Title` (Newsreader, 1 línea con ellipsis)
           3. `Movement` (1 línea con ellipsis; si es pieza individual sin movimiento, mostrar `creditsLine` en esta 3.ª línea).
         - Mantener el tooltip completo (`title`) con obra, movimiento y créditos completos.
    4. **Pruebas unitarias obligatorias:**
       - Suite de regresión con fixtures fieles a los 4 álbumes reales de la Pausa 2:
         - Mahler Symphony No. 5 (Dudamel / Berliner Philharmoniker, con `Erste Abteilung`, sin sufijo y `Dritte Abteilung`) → 1 obra, 1 grabación, 5 movimientos, Dudamel en `conductors`.
         - Rachmaninoff Piano Concertos Nos. 2 & 3 (Buniatishvili / Järvi / Czech Philharmonic Orchestra, 6 pistas con títulos solo de movimiento `I..III` y `I..III`) → 2 obras (`Piano Concerto No. 2 in C Minor, Op. 18` y `Piano Concerto No. 3 in D Minor, Op. 30`), 2 grabaciones de 3 movimientos cada una, Järvi en `conductors` y Buniatishvili en `soloists`.
         - Chopin Piano Concertos Nos. 1 & 2 (Rubinstein con 2 orquestas y 2 directores distintos por concierto) → 2 obras sin mezclar orquestas/directores entre conciertos, Skrowaczewski y Wallenstein en `conductors`, Rubinstein en `soloists`.
         - Schoenberg & Sibelius Violin Concertos (Hilary Hahn / Esa-Pekka Salonen / Swedish Radio Symphony Orchestra) → 2 obras, Salonen en `conductors`, Hahn en `soloists`.
         - Total del fixture completo: **5 composers, 7 works, 7 recordings, 4 albums**.
       - Tests de `playbackDisplay`, `PlayerBar` (3 líneas exactas, pieza individual vs concierto) y `NowPlayingView` (sin `Mov. X of Y`, `+N` en >3 créditos, `data-title-density` para títulos largos y cero strings en español).
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido hardcodear strings de Mahler/Rachmaninoff/Chopin dentro de `normalizer.ts` para pasar los tests: las reglas de sufijos estructurales, ciclos de movimientos y no-fuga de `albumArtist` deben ser generales para cualquier álbum clásico.
    - Prohibido dejar textos visibles en español en componentes de Opus.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-5b` completada, siguiente `ola-6`, y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `performerRoles.ts` y los cambios de firma en `ClassicalPlaybackMeta`.
  </handoff_protocol>
</agent_task>
