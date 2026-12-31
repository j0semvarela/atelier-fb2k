<agent_task id="ola-0" branch="feat/v1.9-classical-mode">
  <objective>
    Ejecutar una auditoría forense de SOLO LECTURA sobre el código fuente de Atelier (v1.8.0) para mapear con exactitud las capacidades reales del bridge con foobar2000, los stores de estado, el sistema de navegación, los tokens CSS y los comandos de QA. Generar los artefactos fundacionales `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md` que gobernarán las Olas 1 a 9.
    FUERA DE ALCANCE: Modificar cualquier archivo de código fuente (`src/`), configuración de build/lint, `package.json` o `foobar2000-portable/`.
  </objective>

  <grounding_first>
    1. Lee `docs/v1.9/SPEC.md`.
    2. Lee `package.json` para confirmar los scripts exactos de QA (`format:check`, `lint`, `typecheck`, `test`, `build` o equivalentes reales).
    3. Inspecciona la estructura real de directorios (`src/`, bridge/SDK de foobar2000, stores, sidebar, player bar, now playing, settings y hojas de estilo).
    4. Verifica en el código real (NO supongas):
       - Qué tags de metadatos expone hoy el bridge/Media Library (`COMPOSER`, `WORK`, `CONTENTGROUP`, `GROUPING`, `MOVEMENTNAME`, `MOVEMENT`, `CATALOGNUMBER`, `CONDUCTOR`, `ORCHESTRA`, `ENSEMBLE`, `PERFORMER`, `PERIOD`, `STYLE`, `ATELIER_MODE`, rutas de archivo, discnumber/discsubtitle, bit depth/sample rate).
       - Qué métodos existen hoy para manipular la cola de reproducción, orden estricto (*gapless*) y leer/modificar el estado de *shuffle*.
       - Si existe API de sistema de archivos para listar `.pdf` en el directorio del álbum y abrirlos con la app predeterminada de Windows.
  </grounding_first>

  <scope_guardrails>
    - ALLOWLIST (únicos archivos que puedes crear/editar):
      - `docs/v1.9/STATE.md`
      - `docs/v1.9/CONTRACTS.md`
    - DENYLIST ESTRICTA: Todo lo demás (`src/**`, `tests/**`, `package.json`, `foobar2000-portable/**`, `.github/**`).
  </scope_guardrails>

  <technical_requirements>
    1. `docs/v1.9/STATE.md` DEBE tener ≤ 150 líneas y contener exactamente estas 5 secciones:
       - `## Metadata` (rama, SHA actual obtenido de `git rev-parse --short HEAD`, oleada completada `ola-0`, siguiente `ola-1`).
       - `## Inventario del Repo y Gates Reales` (comandos exactos de `package.json` verificados).
       - `## Brechas Detectadas del Bridge vs SPEC` (tabla concisa: Capacidad requerida en SPEC | Estado actual [EXPUESTO / FALTANTE / PARCIAL] | Archivo y símbolo exacto).
       - `## Invariantes y Rutas Congeladas` (incluyendo continuidad de audio, Modo Estándar y `foobar2000-portable/`).
       - `## Deuda y Riesgos para Lote 1`.
    2. `docs/v1.9/CONTRACTS.md` DEBE contener únicamente firmas, tipos, nombres de stores/acciones, métodos reales del bridge y variables CSS reales observadas en el repositorio (nunca implementaciones completas ni tipos inventados), citando la ruta exacta de cada archivo.
  </technical_requirements>

  <anti_cheat_constraints>
    - Prohibido inventar nombres de archivos, tipos o métodos del bridge: cada símbolo citado en `CONTRACTS.md` debe haber sido leído directamente del archivo fuente.
    - Si un tag o método NO existe en el bridge actual, márcalo explícitamente como `FALTANTE` en la tabla de brechas; jamás asumas que existe "por defecto".
    - No ejecutes `git push` ni modifiques ramas.
  </anti_cheat_constraints>

  <verification_gates>
    - `git status --porcelain` solo muestra cambios en `docs/v1.9/STATE.md` y `docs/v1.9/CONTRACTS.md`.
    - `docs/v1.9/STATE.md` tiene ≤ 150 líneas.
    - Todos los comandos de QA detectados en `package.json` se ejecutan en modo lectura/verificación y su resultado base queda registrado en `STATE.md`.
  </verification_gates>
</agent_task>
