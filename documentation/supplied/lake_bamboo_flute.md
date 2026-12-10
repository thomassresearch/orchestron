# Lake Bamboo Flute

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](steel_string_polyphonic.md) | [Next](tenor_saxophone.md) | [Instruments A–Z](instrument_index.md)

Play a connected melody around E3–E5. Soft attacks settle on the written pitch. A firmer attack can briefly jump up an octave, and a hard blow can sustain the upper register.

## Play the instrument

[Download Lake Bamboo Flute](../../examples/instruments/Lake_Bamboo_Flute.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Try two overlapping notes and then repeat them with a gap. The gap starts a fresh breath. Set **Attack** and **Release** for the phrase, **Breath** for air, **Tone** for brightness and **Vibrato** for pitch movement.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.015 to 0.18 | 0.075 |
| Release (s) | 0.08 to 1.2 | 0.22 |
| Breath | 0 to 1 | 0.55 |
| Tone (Hz) | 1000 to 7500 | 4800 |
| Vibrato (cents) | 0 to 15 | 9 |

![Lake Bamboo Flute controls in Perform](../../screenshots/supplied/lake_bamboo_flute_controls.png)

<!-- pagebreak -->

## Instrument graph

Orchestron’s [MIDI Legato virtual opcode](../instrument_design/midi_legato.md) keeps one breath moving across connected notes. Filtered air noise starts first. Oscillators build the lower and upper resonances as pressure changes.

![Lake Bamboo Flute signal path in Instrument Design](../../screenshots/supplied/lake_bamboo_flute_graph.png)

See the [oscillator nodes](../instrument_design/supported_opcodes.md#oscillator) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](steel_string_polyphonic.md) | [Next](tenor_saxophone.md) | [Instruments A–Z](instrument_index.md)
