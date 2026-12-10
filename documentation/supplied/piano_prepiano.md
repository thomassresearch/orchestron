# Piano — prepiano

**Navigation:** [Up](categories/keys.md) | [Previous](jazz_trio_mellow_grand.md) | [Next](piano_additive_synthesis.md) | [Instruments A–Z](instrument_index.md)

Use this modelled piano when you want to change the instrument’s physical character. Try a quiet broken chord and a firm bass octave before adjusting the hammer.

## Play the instrument

[Download Piano — prepiano](../../examples/instruments/Piano_prepiano.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Increase **Hammer hardness** for a brighter attack. Compare different **Hammer mass**, **Hammer strength** and **Strike position** settings on one note. **String detune** adds beating and **String stiffness** changes the spacing of upper partials. Adjust **High-frequency loss**, **String decay** and **Damper release** for the tail. Match levels with **Output**.

| Control | Range | Default |
| --- | --- | --- |
| Damper release (s) | 0.05 to 1.5 | 0.25 |
| String decay (s) | 0.5 to 8 | 4 |
| String detune (cents) | 0 to 10 | 4 |
| String stiffness | 0.25 to 2 | 1 |
| High-frequency loss | 0.0001 to 0.01 | 0.002 |
| Hammer mass | 0.5 to 2 | 1 |
| Hammer hardness (Hz) | 2000 to 6000 | 3500 |
| Strike position | 0.08 to 0.2 | 0.09 |
| Hammer strength | 10 to 40 | 30 |
| Output (dB) | -18 to 0 | -3 |

![Piano — prepiano controls in Perform](../../screenshots/supplied/piano_prepiano_controls.png)

<!-- pagebreak -->

## Instrument graph

Csound’s [prepiano](../instrument_design/physical_modeling.md) creates the vibrating strings. Noise adds a hammer transient and oscillators reinforce individual harmonics. Compare the same notes with [Piano Additive Synthesis](piano_additive_synthesis.md), which uses bundled harmonic profiles.

![Piano — prepiano signal path in Instrument Design](../../screenshots/supplied/piano_prepiano_graph.png)

See the [physical modelling nodes](../instrument_design/supported_opcodes.md#physical_modeling) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/keys.md) | [Previous](jazz_trio_mellow_grand.md) | [Next](piano_additive_synthesis.md) | [Instruments A–Z](instrument_index.md)
