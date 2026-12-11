# Cure Guitar FX

**Navigation:** [Up](categories/multi_fx.md) | [Previous](categories/multi_fx.md) | [Effects A–Z](effect_index.md)

Use this stereo insert to turn clean picked guitar into a wide, moving part with distinct repeats. Try separated arpeggios before playing full chords.

## Add the insert

[Download Cure Guitar FX](../../examples/instruments/Cure_Guitar_FX.orch.instrument.json) and import it in **Instrument Design → File → Import**. Save the effect and stop the instruments. In **Perform → Mix → Routing**, choose **＋ Add insert** on the source strip and select **Cure Guitar FX**. Start playback and open **Instrument controls** for the effect.

## Performance controls

Begin with all three **Mix** controls down. Bring up **Flanger Mix** for a slow sweep and **Chorus Mix** for width. Each **Rate** sets speed and **Depth** sets the extent of the movement. **Flanger Feedback** makes the sweep more pronounced. Add **Delay Mix**, set **Delay Time** for the rhythm, then increase **Delay Feedback** for more repeats. Match the bypassed level with **Output**.

| Control | Range | Default |
| --- | --- | --- |
| Chorus Mix (%) | 0 to 100 | 32 |
| Chorus Rate (Hz) | 0.05 to 3 | 0.7 |
| Chorus Depth (ms) | 0 to 8 | 2.5 |
| Flanger Mix (%) | 0 to 100 | 20 |
| Flanger Rate (Hz) | 0.02 to 2 | 0.18 |
| Flanger Depth (ms) | 0 to 3 | 2 |
| Flanger Feedback (%) | 0 to 65 | 25 |
| Delay Mix (%) | 0 to 100 | 22 |
| Delay Time (ms) | 40 to 1000 | 350 |
| Delay Feedback (%) | 0 to 75 | 35 |
| Output (dB) | -18 to 0 | -3 |

![Cure Guitar FX controls in Perform](../../screenshots/supplied/cure_guitar_fx_controls.png)

<!-- pagebreak -->

## Instrument graph

Follow the two channels through flanging, chorus and feedback delay in that order. Csound’s `flanger` and variable delays create the movement. The last delay repeats the already modulated guitar.

![Cure Guitar FX signal path in Instrument Design](../../screenshots/supplied/cure_guitar_fx_graph.png)

See the [delay nodes](../instrument_design/supported_opcodes.md#delay) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/multi_fx.md) | [Previous](categories/multi_fx.md) | [Effects A–Z](effect_index.md)
