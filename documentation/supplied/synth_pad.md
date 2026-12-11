# Synth Pad

**Navigation:** [Up](categories/pads.md) | [Previous](pad_with_vcos_and_lfos.md) | [Next](undertow_motion_pad.md) | [Instruments A–Z](instrument_index.md)

Play slow, widely spaced chords for a soft pad with its own stereo ambience. Leave gaps between changes until you can hear how long the previous chord lingers.

## Play the instrument

[Download Synth Pad](../../examples/instruments/Synth_Pad.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Adjust touch and note length first. To make a drier arrangement, clone the patch and reduce the reverb time on both output paths. To change the harmonic colour, explore the [GEN table editor](../instrument_design/gen_table_editor.md).

## Instrument graph

A PADsynth table supplies the oscillator waveform. Csound’s `poscil3` plays it at the incoming pitch. Velocity and the envelope shape the level before separate reverb paths feed the stereo outputs.

![Synth Pad signal path in Instrument Design](../../screenshots/supplied/synth_pad_graph.png)

See the [function tables nodes](../instrument_design/supported_opcodes.md#tables) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/pads.md) | [Previous](pad_with_vcos_and_lfos.md) | [Next](undertow_motion_pad.md) | [Instruments A–Z](instrument_index.md)
