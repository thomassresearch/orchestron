# JP-8000 Supersaw

**Navigation:** [Up](categories/leads.md) | [Previous](../instrument_design/hsb_mono.md) | [Next](mandala_acid_lead.md) | [Instruments A–Z](instrument_index.md)

Play octave melodies or wide chords for a layered trance lead. Allow a rest after the chord to hear the left and right echoes answer each other.

## Play the instrument

[Download JP-8000 Supersaw](../../examples/instruments/JP-8000_Supersaw.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Begin with **Detune** low, then replay at 1 to hear the original spread between voices. The echoes start at 138 BPM. To match another tempo, edit the tempo constant in a copy of the graph.

| Control | Range | Default |
| --- | --- | --- |
| Detune | 0.1 to 5 | 1 |

![JP-8000 Supersaw controls in Perform](../../screenshots/supplied/jp_8000_supersaw_controls.png)

<!-- pagebreak -->

## Instrument graph

Seven saw oscillators surround a stronger centre pitch. A velocity-sensitive filter shapes the attack, then compression and chorus lead into dotted-eighth echoes on the left and quarter notes on the right.

![JP-8000 Supersaw signal path in Instrument Design](../../screenshots/supplied/jp_8000_supersaw_graph.png)

See the [delay nodes](../instrument_design/supported_opcodes.md#delay) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/leads.md) | [Previous](../instrument_design/hsb_mono.md) | [Next](mandala_acid_lead.md) | [Instruments A–Z](instrument_index.md)
