# Oscillators and Additive Resynthesis

**Navigation:** [Up](csound_opcodes.md) | [Previous](dynamics_and_compression.md) | [Next](physical_modeling.md)

Use `hsboscil` to create a tone that seems to rise or fall endlessly. Choose `adsyn` to recreate the changing partials of a recorded sound from an analysis file.

## Create a rising tone with hsboscil

[`hsboscil`](https://csound.com/docs/manual/hsboscil.html), in **oscillator**, separates cyclic **Tonality** from **Brightness**, both measured in octaves relative to **BaseFrequency** (initially 220 Hz). Ramp tonality with fixed brightness for a Risset glissando. Amplitude, tonality and brightness accept control or init rate. **Octaves** is an optional init-rate count from 2 to 10, default 3; **Phase** defaults to 0, with -1 skipping initialization.

`hsboscil` needs two function tables. **WaveformTable** defaults to the built-in sine table 1. **OctaveTable** must be supplied: add a **GEN** node with routine **19**, normalization disabled, table size **1024**, and a [GEN19 partial row](gen_table_editor.md#gen19-sinusoidal-partials-with-dc-offset) with **Partial number 1**, **Strength 0.5**, **Phase 270°**, and **DC offset 0.5**; connect its `ift` output to **OctaveTable**. Connect a second GEN node to **WaveformTable** for a custom waveform. Table numbers use init-rate ports, matching GEN's `ift` output. They are distinct from the `f` signals used by spectral nodes.

Connect the mono output to both inputs of `outs`. Increase **Tonality** steadily while holding **Brightness** constant, then try moving **Brightness** on its own to hear the difference.

Play the supplied [HSB Mono instrument](hsb_mono.md) to hear this oscillator with MIDI controls and legato phrasing.

## Additive Resynthesis with adsyn

[`adsyn`](https://csound.com/docs/manual/adsyn.html) resynthesizes sinusoidal
partials from a Csound `hetro` analysis file. Find it in **oscillator**, add it
to the graph, and open its configuration button to upload the analysis.
The selected filename is saved with the instrument. Use **Clear Asset** to
remove a selection or upload another file to replace it.

![adsyn analysis-file configuration](../../screenshots/adsyn_analysis_file.png)

The three control-rate inputs also accept init-rate connections and formulas:

| Input | Default | Meaning |
| --- | --- | --- |
| `kamod` | 1 | Amplitude multiplier |
| `kfmod` | 1 | Frequency multiplier; 2 raises every partial by an octave |
| `ksmod` | 1 | Analysis playback speed; 2 traverses the envelopes twice as fast |

Connect the mono audio output `ares` to your envelope/effects chain and then
an audio output. Add your own release envelope for MIDI articulation. `adsyn`
can be placed in the main graph or inside an If/Switch synthesis case.
The analysis file is chosen when each note initializes; the three controls
can change at control rate during playback.

Upload analysis data, not a WAV recording. Generate it outside Orchestron
with [Csound hetro](https://csound.com/docs/manual/hetro.html), for example:

```sh
csound -U hetro -f440 -h16 source.wav source.het
```

Set `-f` to the approximate fundamental of the source. SDIF data must first
be converted with Csound's `sdif2ad` utility. The file picker allows arbitrary
extensions because Csound analysis files need not be named `.het`.

Orchestron accepts portable HETRO text and legacy native-endian binary analysis.
Malformed tracks are rejected before compilation or CSD export.
Orchestron resolves uploaded/imported files from its asset storage; raw paths
and numeric Csound filename aliases are not supported. Instrument/performance
ZIPs carry the analysis file, and both performance CSD modes include it under
`assets/`. No analysis-generation tool or piano conversion is included.

**Navigation:** [Up](csound_opcodes.md) | [Previous](dynamics_and_compression.md) | [Next](physical_modeling.md)
