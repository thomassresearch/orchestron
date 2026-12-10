# FM Bell

**Navigation:** [Up](categories/plucks.md) | [Previous](resonant_pluck.md) | [Next](fm_metal.md) | [Instruments A–Z](instrument_index.md)

Play a high, widely spaced arpeggio. Let the bell notes overlap so you can hear the slight movement behind each strike.

## Play the instrument

[Download FM Bell](../../examples/instruments/FM_bell.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Compare single notes with two-note intervals. In a clone, reduce the modulation of the delay for a steadier chime or shorten the envelope release to clear space between strikes.

## Instrument graph

Csound’s `fmbell` creates the strike and ringing body. A slow oscillator changes the short delay time in `vdelayxs`, giving the two channels their movement.

![FM Bell signal path in Instrument Design](../../screenshots/supplied/fm_bell_graph.png)

See the [FM nodes](../instrument_design/supported_opcodes.md#fm) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/plucks.md) | [Previous](resonant_pluck.md) | [Next](fm_metal.md) | [Instruments A–Z](instrument_index.md)
