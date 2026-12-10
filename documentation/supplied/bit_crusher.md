# Bit Crusher

**Navigation:** [Up](categories/drive.md) | [Previous](../instrument_design/tube_overdrive.md) | [Next](categories/delay_reverb.md) | [Effects A–Z](effect_index.md)

Use Bit Crusher for gritty drums or a rough, low-resolution synth tone.

[Download Bit Crusher](../../examples/instruments/Bit_Crusher.orch.instrument.json), then import and save it in **Instrument Design**. With instruments stopped, open **Perform → Mix → Routing** and choose **＋ Add insert → Bit Crusher** on the source strip.

## Shape the distortion

| Controller | Range | Default |
| --- | --- | --- |
| Bit Depth | 2–16 | 8 |
| Downsample Factor | 1–64, logarithmic | 4 |
| Drive (dB) | 0–24 | 0 |
| Mix | 0–1 | 1 |
| Output (dB) | −24–0 | −6 |

![Bit Crusher bit depth, downsampling, drive, mix and level](../../screenshots/supplied/bit_crusher_controls.png)

Each channel is driven and hard-clipped, reduced in sample rate, and quantized. Bit Depth rounds to the nearest integer. Downsample Factor 1 preserves the sample rate; 4 produces an effective 12 kHz rate at a 48 kHz engine rate. Fractional factors are supported. Aliasing and stepped waveforms are intentional parts of the sound.

At 2 bits, quiet inputs below ±0.25 quantize to silence; raise Drive to bring them above that threshold. Drive affects the processed path only. Mix 0 gives the original input, and Mix 1 gives the processed signal; Output gain follows the blend. For a send return use Mix 1.

Try a drum loop at **Bit Depth 8**. Lower it to **4** to hear the quieter hits break up. The native Csound [fold](https://csound.com/docs/manual/fold.html) opcode controls the sample-rate reduction.

<!-- pagebreak -->

## Instrument graph

Follow either channel from the input through the sample-rate reduction and stepped levels. The original signal takes a parallel path to the mix control.

![Bit Crusher with separate left and right processing and dry paths](../../screenshots/supplied/bit_crusher_graph.png)

**Navigation:** [Up](categories/drive.md) | [Previous](../instrument_design/tube_overdrive.md) | [Next](categories/delay_reverb.md) | [Effects A–Z](effect_index.md)
