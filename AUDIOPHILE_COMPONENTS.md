# Reference x64 Audio Setup & Optional Components for foobar2000 v2

> **Filename note:** This guide keeps its historical filename (`AUDIOPHILE_COMPONENTS.md`) for link compatibility, while reflecting the engineering reality of **foobar2000 v2.x (64-bit / x64)**: you do **not** need third-party output or resampler plugins to achieve bit-perfect playback.

**Atelier** reports your live host environment (foobar2000 version, x64 architecture, Standard/Portable mode, active output capabilities, input formats, and installed components) under **`Audio Console → Engine → Host Runtime & Capabilities`** — without prescribing unnecessary third-party add-ons.

---

## 1. Zero-Plugin Gold Standard (Bit-Perfect Out of the Box)

**foobar2000 v2.x (x64) is already 100% bit-perfect out of the box** with zero extra components installed. Native **WASAPI Exclusive** (`[exclusive]`) bypasses the Windows Audio Engine mixer directly and hands unmodified PCM frames to your DAC driver.

### Recommended Baseline Configuration (No Plugins Required)

1. **Output Device:** Select **`[exclusive]`** for your DAC (e.g. `Speakers (Your DAC) [exclusive]`) in foobar2000 (`Preferences → Playback → Output`) or from Atelier's Output Device popover.
2. **Volume (`0.00 dB`):** Lock foobar2000's software volume at **`0.00 dB` (100%)** using **`Lock 0 dB`** in **`Audio Console → Signal`** (or **`Restore Bit-Perfect`** in `Audio Console → Signal` / `Audio Console → Engine`), and adjust listening volume in hardware on your DAC or amplifier.
3. **Output Buffer (`1000 ms`):** Keep foobar2000's default **`1000 ms`** buffer (adjustable in **`Audio Console → Engine → Output Buffer`**). Larger buffers improve dropout immunity on USB DACs with zero impact on sound quality; lower values only reduce seek/pause UI latency.
4. **Bit-Depth Selector (WASAPI Exclusive vs. Shared):**
   - Under **WASAPI Exclusive**, set **`Output data format`** (`Preferences → Playback → Output`) to **`24-bit`** (or **`32-bit`** only if your DAC driver explicitly accepts 32-bit integer streams). Many USB DACs in WASAPI Exclusive accept **`24-bit`** reliably and reject **`32-bit int`**, causing playback errors. Choosing `24-bit` for 16-bit and 24-bit PCM sources simply zero-pads the lower 8 bits of 16-bit files without altering a single audio sample (never choose `16-bit` if you play 24-bit files, as that truncates LSBs).
   - Under **WASAPI Shared**, the **`Output data format`** selector does **not** apply — Windows Shared Mode always routes audio through the OS mixer in 32-bit float and resamples to the Windows Control Panel sample rate.
5. **Dither, Fading, ReplayGain & DSP:** Leave **Dither** `Off`, **Fading** `Off`, **ReplayGain** `Off`, and the **DSP Chain** empty for pure Bit-Perfect transport. *(If you intentionally enable ReplayGain or EQ/DSP for loudness normalization or acoustic correction, Atelier's Signal Path transparently reports `Enhanced` rather than penalizing deliberate DSP.)*

---

## 2. What You Do NOT Need (Common Myths & Obsolete x86 Packages)

Before installing any third-party plugin, rule out legacy recommendations from the foobar2000 v1.x (32-bit) era:

- **`foo_out_asio` (ASIO Output):** As Peter Pawłowski states directly on the official component page ([foobar2000.org/components/view/foo_out_asio](https://www.foobar2000.org/components/view/foo_out_asio)), ASIO provides **no sound-quality advantage** over native WASAPI Exclusive for PCM playback, and buggy third-party ASIO drivers frequently degrade stability. Only consider ASIO if you use a dedicated studio audio interface that relies on ASIO routing, or if your DAC requires **Native DSD** (in which case the modern x64 component is **`foo_out_asio+dsd`**, not legacy `foo_out_asio`).
- **SoX Resampler (`foo_dsp_resampler`):** Not needed for typical playback. foobar2000 v2 already includes **`Resampler (dBpoweramp/SSRC)`** built into `foo_dsp_std` with clean, transparent performance. Furthermore, resampling inherently **breaks Bit-Perfect output**; only engage the built-in resampler if a specific DAC hardware/driver rejects a given sample rate (for example, 88.2 kHz or 176.4 kHz).
- **Already Built-In Decoders (`foo_input_monkey`, `foo_input_tak`):** Do **not** install separate Monkey's Audio (`.ape`) or TAK (`.tak`) decoder plugins — both formats are natively built into foobar2000 v2.x out of the box alongside FLAC, ALAC, WavPack, WAV, AIFF, Opus, Vorbis, AAC, and MP3.
- **32-Bit-Only Legacy Components (`foo_convolve`, `foo_dsp_bs2b`):** The official `foo_convolve` (Convolver) and `foo_dsp_bs2b` (Bauer Stereophonic-to-Binaural DSP) packages are **32-bit (x86) only** and will not load in 64-bit foobar2000 v2.x. Do not attempt to install x86 `.fb2k-component` packages on an x64 host.

---

## 3. Verified Optional Modules for foobar2000 v2 (x64)

Install these **only** when you have a concrete acoustic, format, or library-management requirement. All modules below have verified **64-bit (x64)** builds for foobar2000 v2.x.

### Acoustic Correction & Studio DSP

| Component | Exact Module | Purpose | Source |
| :--- | :--- | :--- | :--- |
| **VST 2.x/3.x Adapter** | `foo_dsp_vst3` | Official out-of-process x64 VST3/VST2 host for parametric EQ, headphone/room correction plugins, and studio tools | [foobar2000.org/components/view/foo_dsp_vst3](https://www.foobar2000.org/components/view/foo_dsp_vst3) |
| **Graphic Equalizer** | `foo_dsp_xgeq` | Official x64 (`v0.4.0+`) 31-band (1/3-octave) minimum-phase graphic equalizer with master gain and preset import/export | [foobar2000.org/components/view/foo_dsp_xgeq](https://www.foobar2000.org/components/view/foo_dsp_xgeq) |
| **x64 FIR Convolver** | `foo_dsp_stereoconv` *(or community x64 FIR convolver builds)* | Loads `.wav` FIR impulse responses for AutoEQ / Oratory1990 headphone targets or REW room correction on x64 | Community x64 component (no fixed official `foobar2000.org` page) |

### Niche Formats *(Only If Your Library Contains Them)*

| Component | Exact Module | Purpose & Transport Notes | Source |
| :--- | :--- | :--- | :--- |
| **Super Audio CD Decoder** | `foo_input_sacd` | Decodes `.dsf`, `.dff`, and SACD `.iso` images. **Important:** Native **WASAPI Exclusive** only supports **DSD over PCM (DoP)** (at `>= 24-bit` output depth) and does **not** support Native DSD | [sourceforge.net/projects/sacddecoder](https://sourceforge.net/projects/sacddecoder/) |
| **ASIO+DSD Output** | `foo_out_asio+dsd` | Modern x64 ASIO output component enabling **Native DSD** (as well as DoP/PCM) on DACs with native DSD ASIO drivers | Distributed alongside the `sacddecoder` project family |
| **HDCD Decoder** | `foo_hdcd` | Official x64 decoder and scanner for HDCD-encoded 16-bit lossless streams (`.flac`, `.wav`, `.wv`, `.tak`) | [foobar2000.org/components/view/foo_hdcd](https://www.foobar2000.org/components/view/foo_hdcd) |

### Non-Destructive Metrology & Library Integrity

| Component | Exact Module | Purpose | Source |
| :--- | :--- | :--- | :--- |
| **True Peak Scanner** | `foo_truepeak` | Official x64 ITU-R BS.1770 batch True Peak, ReplayGain, LRA, and DR scanner | [foobar2000.org/components/view/foo_truepeak](https://www.foobar2000.org/components/view/foo_truepeak) |
| **Playback Statistics** | `foo_playcount` | Separate from the audio pipeline: tracks play counts, listening timestamps, and 1–5★ `%rating%` tags in foobar2000's internal database **without** modifying audio files or invalidating FLAC MD5 hashes | [foobar2000.org/components/view/foo_playcount](https://www.foobar2000.org/components/view/foo_playcount) |

---

## 4. Installation & Exact x64 Component Paths

1. Download the **64-bit (`x64`)** `.fb2k-component` package for foobar2000 v2.x.
2. In foobar2000, open **`Preferences (Ctrl + P) → Components → Install…`** and select the `.fb2k-component` file.
3. Click **`Apply`** and allow foobar2000 to restart.
4. Verify the component appears under **`Audio Console → Engine → Host Runtime & Capabilities → Installed Components`**.

foobar2000 extracts installed x64 user components to the following directories:

- **Standard installation:** `%APPDATA%\foobar2000-v2\user-components-x64\`
- **Portable installation:** `<portable-folder>\profile\user-components-x64\`
