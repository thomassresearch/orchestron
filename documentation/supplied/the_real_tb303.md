# The Real TB303

**Navigation:** [Up](categories/bass.md) | [Previous](tb303_using_vco.md) | [Next](categories/leads.md) | [Instruments A–Z](instrument_index.md)

Program a single-note acid line with velocity codes. Use **1–63** for normal steps, **64–95** for slide, **96–111** for accent and **112–127** for both. Velocity chooses an articulation here.

## Play the instrument

[Download The Real TB303](../../examples/instruments/The_Real_TB303.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Start with a normal note. Leave at least 50 ms after note-off before the next note so the voice can reuse its pitch history. **Slide** sets glide time. **Accent** boosts level and filter emphasis. **Env Mod** and **Decay** shape the filter sweep. Use **iamp / Drive** for saturation. Send **CC10** for cutoff and **CC11** for resonance.

| Control | Range | Default |
| --- | --- | --- |
| iamp / Drive | 0.1 to 32 | 1 |
| Slide | 0.1 to 2 | 1 |
| Env Mod | 0 to 1 | 0.6 |
| Decay (s) | 0.03 to 3 | 0.3 |
| Accent | 0 to 2 | 1 |

![The Real TB303 controls in Perform](../../screenshots/supplied/the_real_tb303_controls.png)

<!-- pagebreak -->

## Instrument graph

A saw oscillator follows smoothed pitch. The velocity range determines the slide time and accent boost. A separate filter envelope opens the ladder filter before the sound reaches the saturation and stereo stages.

![The Real TB303 signal path in Instrument Design](../../screenshots/supplied/the_real_tb303_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](tb303_using_vco.md) | [Next](categories/leads.md) | [Instruments A–Z](instrument_index.md)
