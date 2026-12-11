# World Drumkit

**Navigation:** [Up](categories/drums.md) | [Previous](roland_tr808.md) | [Next](categories/sound_fx.md) | [Instruments A–Z](instrument_index.md)

Build a percussion part from 55 synthesised strokes. Try djembe bass, tone and slap on MIDI 40, 41 and 42. Holding a key lets the hit decay naturally. Unlisted notes are silent.

## Play the instrument

[Download World Drumkit](../../examples/instruments/World_Drumkit.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Use **Kit tuning** for the whole kit and **Tabla tuning** for the tabla relationship. Start with both at 1 for a dayan tuned to C4. Shorten **Decay** for dense patterns and raise **Brightness** to bring the lighter strokes forward.

| Control | Range | Default |
| --- | --- | --- |
| Kit tuning | 0.8 to 1.25 | 1 |
| Decay | 0.6 to 1.6 | 1 |
| Brightness | 0.6 to 1.4 | 1 |
| Tabla tuning | 0.75 to 1.5 | 1 |

![World Drumkit controls in Perform](../../screenshots/supplied/world_drumkit_controls.png)

<!-- pagebreak -->

## World Drumkit note map

| MIDI notes | Strokes in note order |
| --- | --- |
| 36–37 | Dunun open, Dunun muted |
| 38–39 | Surdo open, Surdo damped |
| 40–43 | Djembe bass, tone, slap, muted |
| 44–47 | Conga low open, high open, muted, slap |
| 48–51 | Bongo low open, high open, rim, muted |
| 52–55 | Darbuka doum, tek, ka, slap |
| 56–58 | Frame drum centre, rim, muted |
| 60–63 | Tabla dayan na, tin, tun, te (dry) |
| 64–66 | Tabla bayan ge, ke (muted), pressure bend |
| 67–68 | Tabla dha (na + ge), dhin (tin + ge) |
| 70–72 | Udu bass air pulse, clay tap, hole slap |
| 74–76 | Cajon bass, snare slap, edge |
| 77–79 | Claves, Woodblock low, Woodblock high |
| 80–81 | Cowbell open, damped |
| 82–83 | Agogo low, Agogo high |
| 84–86 | Shekere short, accent, long |
| 87–88 | Cabasa short, Cabasa long |
| 89–90 | Guiro short, Guiro long |
| 91–93 | Tambourine hit, shake, damped |

<!-- pagebreak -->

## Instrument graph

The MIDI note number selects a branch of Orchestron’s [If block](../instrument_design/control_flow.md). Oscillators create tuned bodies, filtered noise creates skin and shaker textures, and each stroke has its own decay. The selected branch feeds the stereo output.

![World Drumkit signal path in Instrument Design](../../screenshots/supplied/world_drumkit_graph.png)

See the [noise nodes](../instrument_design/supported_opcodes.md#noise) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/drums.md) | [Previous](roland_tr808.md) | [Next](categories/sound_fx.md) | [Instruments A–Z](instrument_index.md)
