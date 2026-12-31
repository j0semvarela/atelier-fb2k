# Especificación de Producto y Arquitectura: Modo Clásico para Atelier

## 1. Contexto y Objetivo
**Atelier** es un reproductor de música de escritorio construido sobre **foobar2000** (motor de audio y Media Library) con interfaz web en **WebView2 (React / TypeScript)**. Su identidad visual es minimalista, oscura monocromática, con superficies *smoked glass* y acentos dinámicos extraídos de portadas.

El objetivo de esta funcionalidad es integrar una **biblioteca dedicada a música clásica** dentro de la misma aplicación, separada lógicamente de la biblioteca estándar (inspirada en el concepto de separación de experiencia de Apple Music / Apple Music Classical, pero con identidad visual y arquitectura propias).

### Principio fundamental de datos
La música popular se organiza como `Artista → Álbum → Canción`. La música clásica requiere una jerarquía distinta:
`Compositor → Obra → Movimiento → Grabación (Director, Orquesta/Ensamble, Solistas)`.

Mezclar ambos paradigmas en una sola vista rompe la navegación y contamina las listas de artistas. Por ello, Atelier implementará una **partición lógica con cambio de contexto total** sobre la misma Media Library de `foobar2000`.

---

## 2. Arquitectura de Separación y Cambio de Modo

No se crearán dos instancias ni dos bases de datos de `foobar2000`. La separación ocurre en la capa de indexación/filtrado en memoria de Atelier.

### Regla de partición híbrida (Configurable en Settings)
El usuario debe poder definir qué pistas pertenecen al Modo Clásico mediante dos criterios combinables (con prioridad configurable):
1. **Por ruta de carpeta (Recomendado / Prioritario):** Cualquier pista ubicada dentro de una o más rutas raíz definidas por el usuario (ej. `...\Music\Classical\`) pertenece al Modo Clásico y se excluye del Modo Estándar.
2. **Por metadatos (Respaldo):** Pistas cuyo `%genre%` coincida con una lista editable (`Classical`, `Baroque`, `Romantic`, `Chamber`, `Opera`, `Orchestral`, etc.) o que contengan un tag explícito (ej. `%ATELIER_MODE% = classical`).
3. **Exclusiones manuales (Casos grises):** Soportar exclusión explícita (por carpeta o tag) para manejar bandas sonoras (OST), minimalismo o *crossover* según preferencia del usuario.

### Mode Switcher y Continuidad de Reproducción
* **Control en UI:** Selector segmentado compacto en la parte superior del sidebar izquierdo (ej. `Standard | Classical` o nombres propios como `Atelier | Opus`).
* **Cambio de contexto:** Al alternar de modo, se reemplazan las vistas del sidebar, el alcance de la búsqueda global y el caché de navegación.
* **Audio continuo:** Cambiar de modo **no detiene la reproducción ni limpia la cola**. El `PlayerBar` y el `Now Playing` permanecen activos y adaptan su jerarquía tipográfica automáticamente según si la pista en reproducción pertenece al universo estándar o al clásico.

---

## 3. Normalización de Metadatos y Pipeline de Fallbacks

Dado que los archivos locales (FLAC, ALAC, etc.) suelen tener etiquetado inconsistente, el Modo Clásico debe incluir una capa normalizadora en TypeScript con fallbacks seguros antes de indexar las vistas:

| Entidad | Tags prioritarios | Fallback inteligente si el tag falta |
| :--- | :--- | :--- |
| **Compositor** | `COMPOSER` | `ALBUM ARTIST` o `ARTIST` (marcar internamente como inferido). |
| **Obra (Work)** | `WORK` → `CONTENTGROUP` / `GROUPING` | Extraer prefijo de `TITLE` antes de `:` o ` - ` cuando varias pistas consecutivas del mismo álbum comparten dicho prefijo. |
| **Movimiento** | `MOVEMENTNAME` / `MOVEMENT` | Extraer sufijo de `TITLE` posterior a `:`, detectando patrones comunes (`I.`, `II.`, `No. 1`, `Allegro`, `Adagio`, etc.). |
| **Catálogo** | `CATALOGNUMBER` | Extracción mediante regex desde `WORK` o `TITLE` (`Op.`, `BWV`, `K.`, `KV`, `RV`, `Hob.`, `D.`, `WoO`). |
| **Intérpretes** | `CONDUCTOR`, `ORCHESTRA` / `ENSEMBLE`, `PERFORMER` | `ARTIST` y `ALBUM ARTIST` filtrando/excluyendo el nombre del `COMPOSER` para evitar duplicación visual. |
| **Período / Era** | `PERIOD` o `STYLE` | **Diccionario JSON estático local** embebido en la app con los ~150 compositores principales (años de vida, período histórico y nacionalidad). |

### Rendimiento
* Precalcular índices en memoria (`Map` por compositor, por clave normalizada de obra y por intérprete) al cargar o actualizar la biblioteca para evitar lag en WebView2.

---

## 4. Navegación, Vistas y Experiencia de Usuario (UX)

Al activar el Modo Clásico, el sidebar reemplaza las pestañas estándar por las siguientes secciones:

1. **Explorar (Inicio):**
   * Accesos rápidos por **Período** (Barroco, Clásico, Romántico, Siglo XX, Contemporáneo).
   * Accesos por **Forma / Instrumentación** (Sinfonía, Concierto, Sonata, Cuarteto, Ópera — inferible por palabras clave en `WORK` o tag `FORM`).
   * Grabaciones agregadas recientemente.
2. **Compositores:**
   * Catálogo editorial mostrando nombre, años de vida (desde el JSON local) y conteo de obras disponibles en la biblioteca.
   * Al entrar a un compositor, se muestran sus **Obras agrupadas**, no una lista plana de álbumes.
3. **Obras (Vista principal diferencial):**
   * Agrupa todas las grabaciones/interpretaciones disponibles en disco para una misma obra (ej. *Symphony No. 9 in D minor, Op. 125*).
   * Cada grabación muestra: director, orquesta/solistas, año, duración total de la obra y especificaciones de audio (ej. `24-bit / 96 kHz`).
   * Lista desplegable de movimientos debajo de cada grabación.
   * **Acción principal `Play Work`:** Añade todos los movimientos de esa grabación a la cola en orden estricto (*gapless*) y desactiva temporalmente o ignora el *shuffle* entre movimientos.
4. **Intérpretes:**
   * Directorio con pestañas o filtros para **Directores**, **Orquestas / Ensambles** y **Solistas**.
5. **Álbumes y Box Sets:**
   * Vista de portadas tradicional para escuchar discos completos tal como fueron masterizados.
   * Soporte claro para separadores de disco (`Disc 1`, `Disc 2`, subtítulos de disco) y colapsado limpio para cajas grandes (10+ discos).

### Adaptación del PlayerBar y Now Playing
Cuando suena una pista clasificada como clásica, invertir la jerarquía habitual:
* **Línea superior (versalitas / sutil):** Compositor (`LUDWIG VAN BEETHOVEN`).
* **Título principal:** Nombre de la Obra (`Symphony No. 9 in D minor, Op. 125`).
* **Subtítulo destacado:** Movimiento actual e indicador de progreso (`II. Molto vivace · Mov. 2 de 4`).
* **Créditos inferiores:** Orquesta, director y solistas (`Berliner Philharmoniker · Herbert von Karajan`).
* **Soporte para Booklet PDF:** Si el directorio del álbum contiene uno o más archivos `.pdf`, mostrar un botón discreto **Booklet / Notas** en el encabezado del álbum y en Now Playing para abrir el libreto.

---

## 5. Lenguaje Visual (Coherente con Atelier)

El Modo Clásico debe sentirse inmediatamente distinto pero parte del mismo ecosistema visual:
* **Sistema tipográfico:** Mantener la fuente sans-serif geométrica para controles, navegación y metadatos técnicos (`FLAC`, `24-bit/96kHz`), e introducir una **fuente Serif editorial de licencia abierta** (ej. *Newsreader*, *Cormorant Garamond* o *Instrument Serif*) exclusivamente para encabezados, nombres de compositores y títulos de obras.
* **Temperatura de color:** Ajustar sutilmente los neutros del Modo Clásico desplazando el blanco puro de texto/bordes hacia un marfil/pergamino tenue (ej. `#EAE5DC`) manteniendo las superficies oscuras y el efecto *smoked glass*.

---

## 6. Restricciones Legales y de Propiedad Intelectual
* **Permitido:** Separación en dos modos, jerarquía musicológica (`Compositor → Obra → Movimiento → Grabación`), agrupación de grabaciones comparables, filtros por época y números de catálogo.
* **Evitar estrictamente:**
  * Nombres o marcas registradas de terceros ("Apple Music Classical") o su iconografía.
  * Fuentes propietarias (no usar *SF Pro* ni *New York*).
  * Textos editoriales/biografías copiadas de servicios de streaming o retratos con derechos de autor (usar diseño puramente tipográfico o activos verificados de dominio público).
  * Clonar el *trade dress* (esquema blanco/rojo y layout exacto).

---

## 7. Hoja de Ruta de Implementación Sugerida

### Fase 1: Base funcional y cambio de contexto
* Configuración de regla de partición (carpeta + géneros) en Settings.
* Implementación del Mode Switcher en el sidebar y estado global de modo activo.
* Normalizador de metadatos en TypeScript + parser regex para `Work: Movement` y números de catálogo.
* Carga de tipografía Serif, ajuste sutil de paleta y adaptación del `PlayerBar` / `Now Playing`.

### Fase 2: Vistas clásicas e indexación
* Construcción de índices en memoria (`Map`) para compositores y obras normalizadas.
* Integración del diccionario JSON estático local de compositores (épocas y fechas).
* Implementación de las vistas **Compositores**, **Obras** (con grabaciones comparables y acción `Play Work` *gapless*) y detector de **Booklet PDF**.

### Fase 3: Búsqueda y pulido avanzado
* Búsqueda facetada en Modo Clásico (ej. `"Beethoven 9 Karajan"` cruzando compositor + obra + director).
* Vista dedicada de **Intérpretes** (Directores, Orquestas, Solistas).
* Mejoras de UX y colapsado para **Box Sets** multidisco.
