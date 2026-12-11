# TB303 Using VCO

**Navigation:** [Up](categories/bass.md) | [Previous](tb303_style_bass.md) | [Next](the_real_tb303.md) | [Instruments A–Z](instrument_index.md)

Use this version for a bass line with two MIDI controller lanes. Start with a simple monophonic pattern so the effect of each lane is easy to hear.

## Play the instrument

[Download TB303 Using VCO](../../examples/instruments/TB303_using_VCO.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

On the instrument’s channel, sweep **CC10** from low to high to open the cutoff. Raise **CC11** gradually for stronger resonance. Near the top the filter can whistle, so start at a low listening level.

## Instrument graph

The Csound `vco2` oscillator feeds a `moogladder2` filter. The two controller inputs change cutoff and resonance alongside the note envelope. Distortion adds bite after the filter.

![TB303 Using VCO signal path in Instrument Design](../../screenshots/supplied/tb303_using_vco_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](tb303_style_bass.md) | [Next](the_real_tb303.md) | [Instruments A–Z](instrument_index.md)
