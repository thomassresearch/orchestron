# Synth Bass

**Navigation:** [Up](categories/bass.md) | [Previous](rubber_core_fm_bass.md) | [Next](tb303.md) | [Instruments A–Z](instrument_index.md)

Use a repeated bass note to hear the bright attack return on every step. Follow it with a held note to hear the darker body underneath.

## Play the instrument

[Download Synth Bass](../../examples/instruments/Synth_Bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

**Tone** scales the overall brightness. **Decay** changes how quickly the filter closes. Raise **Drive** for more harmonics, then check the bass against the kick at the same listening level.

| Control | Range | Default |
| --- | --- | --- |
| Tone | 0.5 to 2 | 1 |
| Decay (s) | 0.04 to 0.3 | 0.18 |
| Drive | 1 to 3 | 1.2 |

![Synth Bass controls in Perform](../../screenshots/supplied/synth_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A saw oscillator feeds an envelope-controlled ladder filter. The cutoff drops after each attack. A compensated distortion stage thickens the filtered voice before panning.

![Synth Bass signal path in Instrument Design](../../screenshots/supplied/synth_bass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](rubber_core_fm_bass.md) | [Next](tb303.md) | [Instruments A–Z](instrument_index.md)
