# Furnace Techno Stab

**Navigation:** [Up](categories/plucks.md) | [Previous](fm_metal.md) | [Next](prism_fm_pluck.md) | [Instruments A–Z](instrument_index.md)

Play your own short chord on the offbeat. Each key contributes one pitch, so you can move between single-note stabs and full chords without changing patches.

## Play the instrument

[Download Furnace Techno Stab](../../examples/instruments/Furnace_Techno_Stab.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Use **Tone** to set the brightness after the attack. Shorten **Decay** until the chord clears the kick. Raise **Drive** for more bite and check the level again with the whole chord.

| Control | Range | Default |
| --- | --- | --- |
| Tone (Hz) | 200 to 6000 | 1100 |
| Decay (s) | 0.06 to 1 | 0.22 |
| Drive | 1 to 8 | 2 |

![Furnace Techno Stab controls in Perform](../../screenshots/supplied/furnace_techno_stab_controls.png)

<!-- pagebreak -->

## Instrument graph

A saw and a square wave share the played pitch. Saturation adds harmonics before a resonant filter sweeps down. A high-pass filter keeps the low end clear.

![Furnace Techno Stab signal path in Instrument Design](../../screenshots/supplied/furnace_techno_stab_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/plucks.md) | [Previous](fm_metal.md) | [Next](prism_fm_pluck.md) | [Instruments A–Z](instrument_index.md)
