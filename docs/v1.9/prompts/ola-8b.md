<agent_task id="ola-8b" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar el saneamiento de datos, tipografía y reproducción de Opus:
    1. **Normalizador v2 (`normalizer.ts`):** resolver los edge cases reales detectados en pruebas en vivo (aperturas sin romano como `Introduction. Allegro moderato`, prefijo de apellido duplicado como `Ponce: Estrellita`, herencia inteligente de orquesta desde `albumArtist` sin contaminación cruzada y separación de notas `(Arr. ...)` / `(Transcr. ...)`).
    2. **Diccionario ampliado de Directores e Instrumentos (`performerRoles.ts`):** corregir directores faltantes (ej. Andrés Orozco-Estrada, Manfred Honeck, Kurt Masur, etc.) y resolver el instrumento real de cada solista (`Violin`, `Piano`, `Cello`, `Viola`, `Flute`, `Soprano`, etc.) en lugar de mostrar siempre `Soloist`.
    3. **Blindaje permanente `"Group as Work"` (`bridge.ts` + modal ligero reutilizable):** acción para escribir el tag `WORK` en un lote de pistas vía `fb.metadata.writeBatch` con invalidación inmediata del caché clásico.
    4. **Limpieza tipográfica global + `NowPlayingView` + `PlayerBar`:** eliminar TODO `text-transform: uppercase` forzado en Opus y todas las cajitas/píldoras de controles; aplicar jerarquía editorial mejorada en `NowPlayingView` (compositor normal, obra en Newsreader, movimiento en Newsreader Italic, créditos más legibles y balance vertical en obras de 1 movimiento) y quitar mayúsculas en `PlayerBar`.
    FUERA DE ALCANCE: Rediseño estructural de las 5 vistas de `Opus` (`ola-8c`) y lazy-loading del bundle (`ola-9`).
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    2. Lee `ui-src/src/classical/normalizer.ts`, `ui-src/src/classical/performerRoles.ts`, `ui-src/src/classical/classicalIndex.ts`, `ui-src/src/classical/bridge.ts`, `ui-src/src/classical/playbackDisplay.ts`.
    3. Lee `ui-src/src/components/NowPlayingView.tsx`, `ui-src/src/components/PlayerBar.tsx`, `ui-src/src/styles/classical.css`, `ui-src/src/styles/now-playing.css` y `ui-src/src/styles/playerbar.css`.
    4. Revisa `ui-src/src/services/fbActions.ts` (`writeTrackMetadata`) para seguir exactamente el patrón seguro de escritura de tags con `foo-webview-sdk`.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST: `ui-src/src/**`, `docs/v1.9/STATE.md`, `docs/v1.9/CONTRACTS.md`.
    - DENYLIST ESTRICTA: `ui-src/vitest.config.ts`, `ui-src/package.json`, `ui-src/package-lock.json`, `foobar2000-portable/**`, `.github/**`.
  </scope_guardrails>

  <technical_requirements>
    1. **Normalizador v2 (`ui-src/src/classical/normalizer.ts`):**
       - **Aperturas sin número romano:** en la segmentación por rachas de movimientos desnudos, reconocer aperturas instrumentales/vocales sin numeral (`Introduction`, `Introduzione`, `Prelude`, `Prélude`, `Overture`, `Ouvertüre`, `Prologue`, `Vorspiel`, `Sinfonia` seguidas de puntuación o tempo, ej. `Introduction. Allegro moderato`) como índice inicial `0` que se agrupa con los movimientos inmediatos del mismo compositor (ej. las 4 pistas de *Carmen Fantasy* en *Eclipse* deben agruparse juntas en 1 obra y NO caer al nombre genérico del álbum cuando el título del álbum no lista la obra, usando `WORK` si existe o el nombre de la pieza si aparece en una de las pistas/título).
       - **Limpieza de prefijo de compositor duplicado:** si `workTitle` comienza por `<ApellidoCompositor>:` o `<NombreCompleto>:` (ej. `Ponce: Estrellita`, `Debussy: Préludes...`), remover ese prefijo redundante manteniendo el título limpio (`Estrellita`, `Préludes...`).
       - **Herencia inteligente de orquesta/ensamble:** cuando `extractPerformers` obtenga directores o solistas propios de la pista pero `ensembles` quede vacío, inspeccionar `track.albumArtist` / `track.albumArtists` y heredar el ensamble ÚNICAMENTE si es un nombre de orquesta/ensamble reconocido y el álbum completo no contiene múltiples ensambles diferentes entre sus pistas (así `Prélude à l'après-midi d'un faune` de Claudio Abbado recupera `Berliner Philharmoniker`, sin volver a mezclar las dos orquestas de los conciertos de Chopin de Rubinstein).
       - **Arreglos / transcripciones:** extraer notas entre paréntesis como `(Arr. Spindler for Violin & Orchestra)` o `(Transcr. ...)` a un campo opcional `arrangementNote?: string` en `NormalizedClassicalTrack` / `ClassicalPlaybackMeta` para mantener limpio el texto principal del movimiento (`VIII. La fille aux cheveux de lin`) sin perder el dato en tooltips ni en el detalle.
    2. **Directores e Instrumentos reales (`ui-src/src/classical/performerRoles.ts` + `types.ts` + `classicalIndex.ts`):**
       - Ampliar el diccionario de directores con nombres omitidos en pruebas reales (`Andrés Orozco-Estrada`, `Manfred Honeck`, `Kurt Masur`, `Semyon Bychkov`, `Antonio Pappano`, `Fabio Luisi`, `Gianandrea Noseda`, `Christoph Eschenbach`, `Alan Gilbert`, `Kent Nagano`, `Jakub Hrůša`, `Santtu-Matias Rouvali`, `Mirga Gražinytė-Tyla`, `Elim Chan`, `Susanna Mälkki`, `Lahav Shani`, `Tugan Sokhiev`, `Daniele Gatti`, `Robin Ticciati`, `Vladimir Jurowski`, `Marek Janowski`, `Rafael Kubelík`, `Antal Doráti`, `Neville Marriner`, `André Previn`, `Charles Dutoit`, `Michael Tilson Thomas`, `Esa-Pekka Salonen`, `Paavo Järvi`, `Gustavo Dudamel`, etc.).
       - Implementar `resolvePerformerInstrument(name: string, role: ClassicalPerformerRole, contextWorkTitles?: readonly string[], rawTagHint?: string): string`:
         1. Si `role === 'conductor'` → `'Conductor'`; si `role === 'ensemble'` → `'Orchestra / Ensemble'` (o `'String Quartet'` / `'Choir'` / `'Chamber Ensemble'` según patrón del nombre).
         2. Si `role === 'soloist'`:
            - Detectar instrumento explícito en paréntesis/coma en el tag (`"Hilary Hahn (violin)"` → `'Violin'`).
            - Consultar un diccionario curado (~120 solistas clásicos reconocidos, incluyendo obligatoriamente Hilary Hahn, María Dueñas, Maxim Vengerov, Jascha Heifetz, Itzhak Perlman, Anne-Sophie Mutter, David Oistrakh, Janine Jansen, Augustin Hadelich, Joshua Bell, Leonidas Kavakos, Gil Shaham, Pinchas Zukerman, Yehudi Menuhin, Arthur Rubinstein, Martha Argerich, Khatia Buniatishvili, Vladimir Horowitz, Sviatoslav Richter, Glenn Gould, Maurizio Pollini, Krystian Zimerman, Alfred Brendel, Murray Perahia, Mitsuko Uchida, Daniil Trifonov, Yuja Wang, Lang Lang, Evgeny Kissin, Grigory Sokolov, Itamar Golan, Nicolas Economou, Leif Ove Andsnes, Víkingur Ólafsson, Seong-Jin Cho, Yunchan Lim, Yo-Yo Ma, Mstislav Rostropovich, Jacqueline du Pré, Gautier Capuçon, Sheku Kanneh-Mason, Pablo Casals, Mischa Maisky, Sol Gabetta, Emmanuel Pahud, James Galway, Albrecht Mayer, Sabina Meyer, Martin Fröst, Luciano Pavarotti, Maria Callas, Cecilia Bartoli, Jonas Kaufmann, Dietrich Fischer-Dieskau, Jessye Norman, etc.).
            - Inferencia contextual desde los `workTitles` donde aparece el solista: si todas o la mayoría de sus obras mencionan un instrumento inequívoco (`Violin Concerto` / `for Violin` → `'Violin'`; `Piano Concerto` / `Piano Sonata` → `'Piano'`; `Cello Concerto` / `Cello Suite` → `'Cello'`; `Viola` → `'Viola'`; `Flute` → `'Flute'`; `Clarinet` → `'Clarinet'`; `Oboe` → `'Oboe'`; `Trumpet` → `'Trumpet'`; `Horn` → `'Horn'`; `Harp` → `'Harp'`; `Organ` → `'Organ'`; `Guitar` → `'Guitar'`).
            - Fallback limpio `'Soloist'` únicamente cuando sea genuinamente ambiguo.
       - Guardar `instrumentLabel: string` en `ClassicalPerformerEntry` dentro de `classicalIndex.ts`.
    3. **Herramienta `"Group as Work"` (`ui-src/src/classical/bridge.ts` + `ui-src/src/components/classical/GroupAsWorkModal.tsx`):**
       - En `bridge.ts`, añadir `writeWorkTagBatch(tracks: readonly Pick<Track, 'path' | 'subsong'>[], workTitle: string, opts?: { composer?: string; movementNames?: string[] }): Promise<{ ok: boolean; updatedCount: number; error?: string }>`:
         - Valida que `tracks.length > 0` y `workTitle.trim() !== ''`.
         - Escribe `{ WORK: workTitle.trim() }` (y `COMPOSER` / `MOVEMENTNAME` si se proporcionan) mediante `fb.metadata.writeBatch` (o fallback secuencial a `fb.metadata.write` si el host no soporta batch).
         - Llama a `invalidateClassicalTagCache(paths)` al finalizar.
       - Crear `GroupAsWorkModal.tsx` reutilizando `ModalShell` y estilos de `modals.css`: permite marcar/desmarcar pistas de un álbum, escribir el nombre canónico de la obra (opcionalmente compositor), previsualizar cuántas pistas se agruparán y guardar los tags (disparando callback `onTagsUpdated` para refrescar la biblioteca/índice y toast de confirmación).
    4. **Eliminación global de Mayúsculas Forzadas y Cajitas + Rediseño Tipográfico de `NowPlayingView` y `PlayerBar`:**
       - **CERO `text-transform: uppercase`** en `ui-src/src/styles/classical.css` y en cualquier componente clásico (`NowPlayingView`, `PlayerBar`, `OpusExploreView`, `OpusComposersView`, `OpusComposerDetailView`, `OpusWorksView`, `OpusWorkDetailView`, `OpusPerformersView`, `OpusPerformerDetailView`, `OpusAlbumsView`, `OpusAlbumDetailView`). Todos los nombres de compositores, encabezados y roles en formato natural (`Frédéric Chopin`, `Claude Debussy`, `Romantic · Russian`, `Violin`, `Conductor`, `Works`, `Recordings`).
       - **CERO cajitas/píldoras en controles de filtro, orden y vista:** reemplazar en `classical.css` los fondos encapsulados y bordes gruesos de barras de filtro (`By Listening Time`, filtros de período, toggles de orden, `Gallery | Index`, pestañas de `Performers` y botones secundarios `Play Next` / `Add to Queue`) por controles abiertos tipográficos al estilo de Atelier (texto limpio, contraste de opacidad, línea inferior o brillo sutil únicamente en el activo, hover `--bg-hover` sin caja).
       - **`NowPlayingView.tsx` + `classical.css`:**
         - Compositor en formato normal (`Frédéric Chopin`), `14–15px`, `--text-secondary`, sin mayúsculas ni tracking exagerado.
         - Título de obra en `--font-serif` Newsreader adaptativo (`data-title-density`), sin recorte de 3.ª línea.
         - **Movimiento en `Newsreader Italic`** (`font-family: var(--font-serif); font-style: italic; font-size: 17px–18px; color: rgba(234, 229, 220, 0.84)`), mostrando el movimiento limpio sin el ruido de `(Arr. ...)` (guardando el texto completo con arreglo en `title`).
         - **Intérpretes:** mejor presencia (`13px`, `--text-secondary` en lugar de muted casi invisible), hasta 2 líneas + `+N` discreto; cuando es una **pieza sin línea de movimiento** (`!movementDisplay`, ej. *Prélude à l'après-midi d'un faune*), aplicar un modificador `.is-single-movement` que da mayor cuerpo (`14px`) y balance vertical al bloque de intérpretes (+ año o nota de arreglo sutil si existe) para que nunca se vea vacío ni solitario sobre el waveform.
       - **`PlayerBar.tsx` + `classical.css`:** quitar `text-transform: uppercase` del compositor manteniendo intacto el layout de 3 líneas y `--playerbar-h: 72px`.
    5. **Pruebas unitarias (`ui-src/src/__tests__/classical/`):**
       - Fixtures reales de *Eclipse* (*Carmen Fantasy* con `Introduction. Allegro moderato` + 3 movimientos), *Homage to Heifetz* (`Ponce: Estrellita` → `Estrellita`, `(Arr. Spindler...)` separado), Debussy *Prélude* recuperando `Berliner Philharmoniker` sin romper el aislamiento de orquestas de Chopin 1 & 2.
       - Tests de `performerRoles.ts` verificando instrumentos (`Hilary Hahn` → `Violin`, `Martha Argerich` → `Piano`, `Andrés Orozco-Estrada` → `Conductor`, inferencia contextual y fallback `'Soloist'`).
       - Tests de `writeWorkTagBatch` y `GroupAsWorkModal` (selección de pistas, escritura vía `fb.metadata.writeBatch`, invalidación de caché y manejo de errores).
       - Tests verificando ausencia de `uppercase` en `classical.css` (o clases de compositor) y render de `NowPlayingView` en pieza de 1 movimiento vs concierto multimovimiento.
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `as any`, `test.only`/`test.skip`.
    - Prohibido dejar `text-transform: uppercase` en estilos clásicos o romper cualquiera de los 662 tests base del Modo Estándar.
    - Prohibido hardcodear títulos específicos de álbumes del usuario en `normalizer.ts`: todas las reglas deben ser generales.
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
    1. Sobrescribe `docs/v1.9/STATE.md` (≤ 150 líneas) marcando `ola-8b` completada, siguiente `ola-8c` y conteo exacto de tests.
    2. Actualiza `docs/v1.9/CONTRACTS.md` con `resolvePerformerInstrument`, `writeWorkTagBatch`, `GroupAsWorkModal` y `arrangementNote`.
  </handoff_protocol>
</agent_task>
