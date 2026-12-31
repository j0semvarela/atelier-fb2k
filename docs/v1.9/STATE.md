# Atelier v1.9 — Estado Fundacional (Modo Clásico)

## Metadata
- **Rama activa:** `feat/v1.9-classical-mode`
- **SHA base (`git rev-parse --short HEAD`):** `cc7c79b`
- **Versión UI base (`ui-src/package.json`):** `1.8.0` (`foo-webview-sdk@2.2.0`, React `19.1.0`, TS `5.8.3`, Vite `6.3.5`, Vitest `5.1.2`)
- **Oleada completada:** `ola-0`
- **Siguiente oleada:** `ola-1`

## Inventario del Repo y Gates Reales
No existe `package.json` en la raíz: la aplicación WebView2 vive en `ui-src/` y el empaquetado PowerShell en raíz (`Build_UI.ps1`, `Install.ps1`, `Install.cmd`, `scripts/InstallGui.ps1`). El CI (`.github/workflows/ci.yml`) ejecuta todos los comandos vía `npm --prefix ui-src run <script>`.

| Gate (`ui-src/package.json`) | Comando exacto verificado | Resultado base (`cc7c79b`) |
| :--- | :--- | :--- |
| `format:check` | `npm --prefix ui-src run format:check` (`prettier --check "src/**/*.{ts,tsx,css}" vite.config.ts vitest.config.ts eslint.config.js`) | PASS (exit 0) |
| `lint` | `npm --prefix ui-src run lint` (`eslint src vite.config.ts vitest.config.ts eslint.config.js --max-warnings 0`) | PASS (exit 0, 0 warnings) |
| `typecheck` | `npm --prefix ui-src run typecheck` (`tsc --noEmit`) | PASS (exit 0) |
| `test` | `npm --prefix ui-src run test` (`vitest run`) | PASS (exit 0; 44 archivos, 662 tests) |
| `build` | `npm --prefix ui-src run build` (`tsc --noEmit && vite build`) | PASS (exit 0; `ui-src/dist/` en 2.39s) |
| `test:coverage` (CI) | `npm --prefix ui-src run test:coverage` (`vitest run --coverage`, 59 umbrales por archivo en `ui-src/vitest.config.ts`) | Registrado en CI (no ejecutado para no mutar `ui-src/coverage/` trackeado o local) |

- **Directorios clave `ui-src/src/`:** `components/` (+ `library/`, `now-playing/`, `playlists/`, `signal-path/`, `studio/`), `contexts/` (`AppContext.tsx`), `hooks/` (`useLibrary`, `useLibraryDerived`, `usePlayback`, `useQueueData`, `useGlobalShortcuts`, `useArtwork`, `useFileDrop`), `services/` (`fbActions`, `uiPrefs`, `scrubberPrefs`, `volumeStore`, `playbackClock`, `windowsIntegration`, `diagLog`, `artworkCache`, `audioEngine`, `signalPath`, `waveformCache`), `styles/` (`app.css` + 10 módulos CSS), `types/models.ts`, `utils/` (`format`, `libraryQueries`, `sidebarTaxonomy`, `storage`, `colorExtract`), `__tests__/`.

## Brechas Detectadas del Bridge vs SPEC
| Capacidad requerida en SPEC | Estado actual | Archivo y símbolo exacto |
| :--- | :--- | :--- |
| Tags base de pista (`path`, `absolutePath`, `discNumber`, `sampleRate`, `genre`, `title`, `artist`, `albumArtist`, `album`, `date`, `trackNumber`, `codec`, `duration`) | `EXPUESTO` | `ui-src/node_modules/foo-webview-sdk/dist/index.d.ts` (`Track`, `fb.library.getAll`, `fb.library.getTracks`, `fb.player.getCurrentTrack`); `ui-src/src/hooks/useLibrary.ts` (`useLibrary`) |
| `bitDepth` (`$info(bitspersample)`) y `encoding` | `PARCIAL` | Ausente en `Track`; sondeado por portada de álbum en `ui-src/src/hooks/useLibrary.ts` y por pista en `ui-src/src/services/fbActions.ts` (`fetchTrackTechInfo`, `fetchAlbumExtraMeta` vía `fb.titleformat.evalFieldsBatch`) |
| `COMPOSER` y `CATALOGNUMBER` | `PARCIAL` | Ausentes en `Track` y sin índice de biblioteca; solo leídos bajo demanda por álbum en `ui-src/src/services/fbActions.ts` (`fetchAlbumExtraMeta`) y `COMPOSER` en `ui-src/src/components/MetadataModal.tsx` (`readTrackMetadata`) |
| `WORK`, `CONTENTGROUP`, `GROUPING`, `MOVEMENTNAME`, `MOVEMENT`, `CONDUCTOR`, `ORCHESTRA`, `ENSEMBLE`, `PERFORMER`, `PERIOD`, `STYLE`, `FORM`, `ATELIER_MODE`, `DISCSUBTITLE` | `FALTANTE` | Ausentes en `Track`, `useLibrary.ts` y `fbActions.ts`. El SDK expone evaluador genérico `fb.titleformat.evalFieldsBatch` y `fb.metadata.readBatch`, pero no existe pipeline ni caché de hidratación clásica |
| Manipulación de cola de reproducción | `EXPUESTO` | `fb.queue.{get,getCount,add,addPaths,remove,moveToTop,setContents,insertNext,playNow,flush,clear}`; `ui-src/src/services/fbActions.ts` (`queueTracks`, `playTracksNext`, `playQueueItemNow`, `pruneInternalQueuePlaylistIfIdle`); `ui-src/src/hooks/useQueueData.ts` (`useQueueData`) |
| Lectura y modificación de `shuffle` / `PlaybackOrder` | `EXPUESTO` | `fb.player.{getOrder,setOrder}` (`PlaybackOrder`); `ui-src/src/hooks/usePlayback.ts` (`playback.order`, `toggleShuffle`, `cycleRepeat`, `setPlaybackOrder`) |
| Acción `Play Work` (*gapless* en orden estricto ignorando/desactivando *shuffle*) | `FALTANTE` | `ui-src/src/services/fbActions.ts` (`playAlbumTracks` inserta en `LIBRARY_PLAYBACK_PLAYLIST` pero NO consulta ni desactiva `shuffle-*`/`random`; no existe helper `playWork`) |
| Listar `.pdf` en carpeta del álbum y abrir con app predeterminada de Windows | `PARCIAL` | SDK expone `fb.file.list(path, { pattern: '*.pdf' })` y `fb.shell.openWith(path)` (rechaza ejecutables/scripts); wrappers **FALTANTES** en `ui-src/src/services/fbActions.ts` (hoy solo `getAlbumFolderImages` y `showFileInExplorer`) |
| Selector de carpetas raíz clásicas en Settings | `PARCIAL` | SDK expone `fb.dialog.openFolder` y `fb.library.getRoots`; wrappers **FALTANTES** en `ui-src/src/services/fbActions.ts` |
| Persistencia de preferencias en host + `localStorage` | `EXPUESTO` | `fb.config.{get,set}`; `ui-src/src/services/uiPrefs.ts` (`HOST_CONFIG_KEY = 'atelier.uiPrefs'`, `updateUiPrefs`) y `ui-src/src/utils/storage.ts` (`usePersistedState`) |
| Partición híbrida, Mode Switcher, estado de modo, normalizador clásico, diccionario de compositores, vistas clásicas, tipografía Serif y tokens pergamino | `FALTANTE` | No existen en `ui-src/src/` (pendientes para Olas 1–9) |

## Invariantes y Rutas Congeladas
- **Continuidad de audio:** Cambiar entre Modo Estándar y Modo Clásico NO detiene la reproducción, NO limpia la cola ni reinicia `usePlayback` / `playbackClock` / `volumeStore`. `PlayerBar` y `NowPlayingView` adaptan su jerarquía tipográfica según la clasificación de la pista activa, sin importar el modo navegado.
- **Preservación del Modo Estándar:** No degradar vistas, atajos (`1`/`2`/`3`, `Space`, `Ctrl+F`, `Esc`, `F11`, `Ctrl+Shift+M`), ordenamientos ni playlists existentes (`LIBRARY_PLAYBACK_PLAYLIST`, `WEBVIEW_QUEUE_PLAYLIST`). Nunca sobrescribir playlists de usuario.
- **Una sola Media Library:** Prohibido crear instancias o bases de datos separadas de `foobar2000`; toda partición ocurre en memoria dentro de `ui-src/src/`.
- **Rutas congeladas / prohibidas:** `foobar2000-portable/` (gitignored y ausente en checkout limpio; jamás modificar en entornos locales), binarios/DLLs, `.github/workflows/ci.yml` y umbrales de `ui-src/vitest.config.ts` (no reducir ninguno de los 59 thresholds).
- **Restricciones legales/IP (SPEC §6):** Cero marcas o iconografía de terceros ("Apple Music Classical"), cero fuentes propietarias (*SF Pro*, *New York*), solo fuentes Serif de licencia abierta empaquetadas localmente o declaradas en `THIRD_PARTY_LICENSES.txt`, y cero biografías/retratos con copyright.

## Deuda y Riesgos para Lote 1
1. **Latencia IPC al hidratar tags clásicos en bibliotecas grandes (10k–100k pistas):** `Track` de `library.getAll` no incluye tags clásicos. Hidratar con `fb.titleformat.evalFieldsBatch` toda la biblioteca al arranque bloquearía WebView2; se recomienda filtrar primero por ruta raíz/género (O(N) sobre `Track` ya cargado) y luego hidratar por lotes (chunks de ~250–500 rutas) con caché persistente (IndexedDB) invalidada incrementalmente vía `library:itemsModified`/`library.getChanges`.
2. **Detección del tag `%ATELIER_MODE%` y exclusiones por tag:** Al no venir en `Track`, cualquier pista fuera de carpetas clásicas y con género no clásico que dependa solo de `%ATELIER_MODE%` requiere un sondeo liviano dedicado (o consulta `fb.library.query('%atelier_mode% PRESENT')` en 1 sola llamada IPC nativa del host — ventaja clave de `foo-webview-sdk@2.2.0`!).
3. **Semántica de *gapless* + *shuffle* en `Play Work`:** En `foobar2000`, `playAlbumTracks` usa `LIBRARY_PLAYBACK_PLAYLIST`, que respeta el `PlaybackOrder` global (si `shuffle-*`/`random` está activo, desordena movimientos). Hay que definir en Ola 1/2 si `Play Work` cambia temporalmente a `default` (o encola vía `fb.queue.*` + `playNow(0)`, que en foobar2000 reproduce la cola FIFO estricta sin alterar `order`).
4. **Empaquetado offline de fuente Serif:** WebView2 puede ejecutarse sin internet; la fuente Serif abierta elegida debe servirse localmente desde `ui-src/` (verificando `vite.config.ts` `base: './'`) y cumplir `THIRD_PARTY_LICENSES.txt`.
5. **Cobertura Vitest estricta:** `ui-src/vitest.config.ts` exige thresholds elevados en `useLibrary.ts` (90/88/65), `useLibraryDerived.ts` (97/97/82), `fbActions.ts` (75/86/63), `uiPrefs.ts` (85/89/66) y `SettingsModal.tsx` (81/59/77). Toda edición en estos módulos debe acompañarse de pruebas unitarias para no romper `test:coverage` en CI.
