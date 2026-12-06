# Guía de Componentes Audiófilos x64 para foobar2000

foobar2000 v2.x (x64) ya incluye **WASAPI Exclusive** nativo y **EBU R128 / True Peak ReplayGain**, pero para alcanzar el nivel técnico de reproductores de referencia (Roon, Audirvana, HQPlayer, JRiver), se recomienda instalar los siguientes componentes **x64** oficiales.

La interfaz **Atelier** detecta automáticamente cuáles están instalados dentro de `Signal Path -> Engine -> Audiophile Components`.

---

## 1. Componentes Recomendados (x64)

| Componente | Archivo `.fb2k-component` / DLL | Función Audiófila | Fuente Oficial |
| :--- | :--- | :--- | :--- |
| **ASIO Output** | `foo_out_asio` | Salida directa al driver ASIO de DACs dedicados (latencia mínima, DSD nativo / DoP) | [foobar2000.org/components/view/foo_out_asio](https://www.foobar2000.org/components/view/foo_out_asio) |
| **Super Audio CD Decoder** | `foo_input_sacd` + `foo_dsd_processor` | Reproducción de archivos `.dsf`, `.dff` e imágenes `.iso` SACD en DSD nativo, DoP o PCM | [sourceforge.net/projects/sacddecoder](https://sourceforge.net/projects/sacddecoder/) |
| **SoX Resampler** | `foo_dsp_resampler` | Resampling de fase lineal / mínima de altísima precisión (superior al resampler stock) | [hydrogenaud.io — SoX Resampler x64](https://hydrogenaud.io/index.php/topic,67373.0.html) |
| **Convolver (FIR)** | `foo_convolve` | Carga de filtros de respuesta al impulso `.wav` para **AutoEQ / Oratory1990** (auriculares) o corrección de sala (**REW**) | [foobar2000.org/components/view/foo_convolve](https://www.foobar2000.org/components/view/foo_convolve) |
| **Graphic / Parametric EQ** | `foo_dsp_xgeq` o `MathAudio Headphone EQ` | Ecualizador de fase lineal de 31 bandas o paramétrico sin coloración | [foobar2000.org/components/view/foo_dsp_xgeq](https://www.foobar2000.org/components/view/foo_dsp_xgeq) |
| **Playback Statistics** | `foo_playcount` | Conteo de reproducciones, ratings (`%rating%`), fechas de escucha y soporte para listas inteligentes | [foobar2000.org/components/view/foo_playcount](https://www.foobar2000.org/components/view/foo_playcount) |

### Opcionales útiles
- **Bauer Stereophonic-to-Binaural DSP (`foo_dsp_bs2b`) / Meier Crossfeed**: escena sonora más natural en auriculares abiertos/cerrados.
- **Monkey's Audio (`foo_input_monkey`) / TAK (`foo_input_tak`) / HDCD (`foo_hdcd`)**: solo si tienes archivos `.ape`, `.tak` o CDs HDCD.

---

## 2. Cómo instalarlos en modo Portable

1. Descarga el archivo `.fb2k-component` (asegúrate de elegir la versión **x64** para foobar2000 v2.x).
2. En foobar2000 abre **Preferences -> Components -> Install…** y selecciona el archivo `.fb2k-component`.
3. Pulsa **Apply** y permite el reinicio de foobar2000.
4. En modo estándar o portable, foobar2000 guarda automáticamente el componente dentro de `user-components-x64\`.

---

## 3. Configuración Bit-Perfect recomendada

1. **Output Device:** selecciona `Exclusive : [Tu DAC]` (WASAPI Exclusive) o `ASIO : [Tu DAC]`.
2. **Output Data Format:** `24-bit` o `32-bit` (nunca menor a la profundidad máxima de tus archivos FLAC para evitar truncamiento).
3. **Dither:** desactivado (`Off`) para reproducción Bit-Perfect pura.
4. **Fading:** desactivado (`Off`) si buscas cero alteración en transiciones/seeks.
5. **Volumen de foobar2000:** fijado en **`0.00 dB` (100%)** — usa el botón `0.00 dB` en la barra o `Pure Bit-Perfect` en el panel **Engine** y controla el volumen analógicamente desde tu DAC/amplificador.
6. **Output Buffer:** `150 ms`–`350 ms` para DACs USB locales (puedes ajustarlo al vuelo desde `Engine -> Output Buffer`).
