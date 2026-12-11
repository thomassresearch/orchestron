# TB303 Style Bass

**Navigation:** [Up](categories/bass.md) | [Previous](tb303.md) | [Next](tb303_using_vco.md) | [Instruments A–Z](instrument_index.md)

Use this acid bass to shape a repeating pattern directly from the rack. Try alternating soft and hard sixteenths on the same pitch.

## Play the instrument

[Download TB303 Style Bass](../../examples/instruments/TB303_style_Bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Begin with **Cutoff** at 1 and **Resonance** at 0.75. Lower Cutoff for a darker line. Raise Resonance slowly to emphasise the moving peak. Replay the phrase after changing the settings.

| Control | Range | Default |
| --- | --- | --- |
| Cutoff | 0.2 to 3 | 1 |
| Resonance | 0.05 to 0.975 | 0.75 |

![TB303 Style Bass controls in Perform](../../screenshots/supplied/tb303_style_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A Csound `vco` feeds a ladder filter. Key pitch, velocity and an envelope all contribute to the cutoff. The two rack controls scale that movement and set the strength of the resonant peak.

![TB303 Style Bass signal path in Instrument Design](../../screenshots/supplied/tb303_style_bass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](tb303.md) | [Next](tb303_using_vco.md) | [Instruments A–Z](instrument_index.md)
