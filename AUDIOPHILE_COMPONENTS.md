# Recommended x64 Audiophile Components for foobar2000

foobar2000 v2.x (64-bit) ships with native **WASAPI Exclusive** output and **EBU R128 / True Peak ReplayGain**, but pairing it with the official **x64** components below unlocks full mastering-grade playback (native DSD, ASIO, FIR room/headphone convolution, high-precision resampling, and play statistics).

**Atelier** automatically detects which of these components are installed under `Audio Console → Engine → Audiophile Components`.

---

## 1. Recommended Components (x64)

| Component | Package / Module | Audiophile Role | Official Source |
| :--- | :--- | :--- | :--- |
| **ASIO Output** | `foo_out_asio` | Direct ASIO driver output for dedicated DACs (minimal latency, native DSD / DoP) | [foobar2000.org/components/view/foo_out_asio](https://www.foobar2000.org/components/view/foo_out_asio) |
| **Super Audio CD Decoder** | `foo_input_sacd` + `foo_dsd_processor` | Playback of `.dsf`, `.dff`, and SACD `.iso` images via native DSD, DoP, or PCM | [sourceforge.net/projects/sacddecoder](https://sourceforge.net/projects/sacddecoder/) |
| **SoX Resampler** | `foo_dsp_resampler` | High-precision linear / minimum-phase resampling (superior to stock resampler) | [hydrogenaud.io — SoX Resampler x64](https://hydrogenaud.io/index.php/topic,67373.0.html) |
| **Convolver (FIR)** | `foo_convolve` | Loads `.wav` impulse-response filters for **AutoEQ / Oratory1990** (headphones) or **REW** room correction | [foobar2000.org/components/view/foo_convolve](https://www.foobar2000.org/components/view/foo_convolve) |
| **Graphic / Parametric EQ** | `foo_dsp_xgeq` or `MathAudio Headphone EQ` | 31-band linear-phase graphic EQ or clean parametric headphone EQ | [foobar2000.org/components/view/foo_dsp_xgeq](https://www.foobar2000.org/components/view/foo_dsp_xgeq) |
| **Playback Statistics** | `foo_playcount` | Play counts, 1–5★ ratings (`%rating%`), listening timestamps, and Smart Autoplaylists | [foobar2000.org/components/view/foo_playcount](https://www.foobar2000.org/components/view/foo_playcount) |

### Optional Extras
- **Bauer Stereophonic-to-Binaural DSP (`foo_dsp_bs2b`) / Meier Crossfeed**: more natural soundstage on headphones.
- **Monkey's Audio (`foo_input_monkey`) / TAK (`foo_input_tak`) / HDCD (`foo_hdcd`)**: only needed if your library contains `.ape`, `.tak`, or HDCD-encoded files.

---

## 2. Installation

1. Download the `.fb2k-component` package (make sure to select the **x64** build for foobar2000 v2.x).
2. In foobar2000, open **Preferences → Components → Install…** and select the downloaded `.fb2k-component` file.
3. Click **Apply** and allow foobar2000 to restart.
4. foobar2000 automatically stores the component inside `user-components-x64\` (works identically in standard and portable installs).

---

## 3. Recommended Bit-Perfect Configuration

1. **Output Device**: choose `Exclusive : [Your DAC]` (WASAPI Exclusive) or `ASIO : [Your DAC]`.
2. **Output Data Format**: set to `24-bit` or `32-bit` (never lower than your highest-resolution FLAC files to avoid bit truncation).
3. **Dither**: set to `Off` for pure Bit-Perfect output.
4. **Fading**: set to `Off` to prevent gain ramps during track transitions and seeks.
5. **foobar2000 Volume**: lock at **`0.00 dB` (100%)** using **`Lock 0 dB`** or **`Restore Bit-Perfect`** in **Audio Console → Engine**, and control listening volume on your DAC/amplifier.
6. **Output Buffer**: `150 ms`–`350 ms` for local USB DACs (adjustable on the fly in **Audio Console → Engine → Output Buffer**).
