# Tabla

**Navigation:** [Up](categories/drums.md) | [Previous](distorted_bd.md) | [Next](roland_tr808.md) | [Instruments A–Z](instrument_index.md)

Play the open **Ge** stroke on the low bayan. A tap gives a rounded attack. About 30 milliseconds later, the simulated heel pressure starts lifting the pitch. The bend peaks at 150 milliseconds and relaxes as the drum rings.

## Play the instrument

[Download Tabla](../../examples/instruments/Tabla.orch.instrument.json) and choose **Instrument Design → File → Import**. In **Perform → Mix → Rack**, choose **Add instrument/effect → Percussion → Tabla** with the engine stopped. Route Stereo Output to Master.

Tap MIDI note **42** (F♯2) twice, first softly and then firmly. Leave a beat between taps. Play **36** for a deeper stroke. The tuning follows your keyboard within 46–184 Hz and stays at those limits beyond that range. You supply the rhythm with notes. There is no internal pattern.

## Performance controls

| Control | Range | Default | When it changes |
| --- | --- | --- | --- |
| Bend depth (st) | 0 to 7 semitones | 2.8 | Live, including the ringing part of a stroke |

Repeat the same notes with **Bend depth** at 0 and then 7. Listen just after the attack. At 0 the pitch stays level. At 7 it rises a fifth before it falls.

![Tabla in the Perform rack with Bend depth set to 2.8 semitones](../../screenshots/supplied/tabla_controls.png)

<!-- pagebreak -->

## Instrument graph

A short pulse excites four native Csound [mode resonators](../instrument_design/physical_modeling.md#shape-a-drum-stroke). The lowest follows the key. The others move with it and fade sooner. A brief burst of filtered noise supplies the hand sound. MIDI velocity controls the level of the centred stereo output.

![Tabla graph with four parallel membrane resonators and the hand noise path below them](../../screenshots/supplied/tabla_graph.png)

Adapted from [NebulaePD tabla.instr, instrument 31](https://github.com/uglifruit/nebulae-unbound/blob/aa1b45b76d658eb8d48c0dd0957d99ccb6878041/instr/tabla.instr#L385-L426). Copyright (c) 2026 NebulaePD contributors. The export includes the MIT license.

**Navigation:** [Up](categories/drums.md) | [Previous](distorted_bd.md) | [Next](roland_tr808.md) | [Instruments A–Z](instrument_index.md)
