# FM Metal

**Navigation:** [Up](categories/plucks.md) | [Previous](fm_bell.md) | [Next](furnace_techno_stab.md) | [Instruments A–Z](instrument_index.md)

Use this metallic FM sound for a pitched percussion line. Compare a repeated low note with a high answer and leave room for the ring.

## Play the instrument

[Download FM Metal](../../examples/instruments/FM_Metal.orch.instrument.zip) and import the complete ZIP, including its assets, in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Try a short chord, then a broken chord. To separate fast notes more clearly, shorten the amplitude release in a copy of the graph. Keep the bundled audio asset with the instrument during import.

## Instrument graph

Csound’s `fmmetal` uses waveform tables to form the metallic spectrum. MIDI pitch sets the note, the envelope controls its level and `pan2` feeds the two outputs.

![FM Metal signal path in Instrument Design](../../screenshots/supplied/fm_metal_graph.png)

See the [FM nodes](../instrument_design/supported_opcodes.md#fm) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/plucks.md) | [Previous](fm_bell.md) | [Next](furnace_techno_stab.md) | [Instruments A–Z](instrument_index.md)
