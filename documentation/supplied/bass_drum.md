# Bass Drum

**Navigation:** [Up](categories/drums.md) | [Previous](analog_drumkit.md) | [Next](distorted_bd.md) | [Instruments A–Z](instrument_index.md)

Use this rounded, noise-based kick to anchor a drum pattern. Repeat one key on the beat, then add a quieter pickup before the downbeat.

## Play the instrument

[Download Bass Drum](../../examples/instruments/Bass_Drum.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Compare two copies with different filter sweeps. In **Instrument Design**, shorten the decay feeding the filter for a tighter thump. Check the result with your bass line playing.

## Instrument graph

The source is noise. An envelope moves the cutoff of the Csound `moogladder2` filter, making a pitched thump emerge from the noise. Follow the drive and pan stages to the stereo pair.

![Bass Drum signal path in Instrument Design](../../screenshots/supplied/bass_drum_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/drums.md) | [Previous](analog_drumkit.md) | [Next](distorted_bd.md) | [Instruments A–Z](instrument_index.md)
