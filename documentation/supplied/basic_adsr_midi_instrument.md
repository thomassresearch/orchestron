# Basic ADSR MIDI Instrument (Template)

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](../performance/standard_effects.md) | [Instruments A–Z](instrument_index.md)

Use this template to start a MIDI instrument with a ready-made volume envelope. It has no sound source yet and stays out of the Perform rack until you finish it.

## Build a playable voice

[Download Basic ADSR MIDI Instrument (Template)](../../examples/instruments/Basic_ADSR_midi_instrument.orch.instrument.json) and import it in **Instrument Design → File → Import**. Save it as a template. Choose **New instrument** and select the saved template to start a separate draft.

Add a Csound `vco2` oscillator. Connect the pitch from `cpsmidi` to its frequency input. Multiply the `madsr` envelope by the velocity signal from `ampmidi` and use the result for amplitude. Connect the oscillator output to both sides of Stereo Output. Start at low volume and audition a note. Clear **Template?** in **Patch details** and save the finished instrument under a new name.

## Instrument graph

Follow the four constants into `madsr`. They set attack, decay, sustain and release. Lengthen the attack for a slow swell or shorten the release to stop the sound sooner after key-up. The open space between these nodes and the outputs is where your voice goes.

![Basic ADSR MIDI Instrument (Template) signal path in Instrument Design](../../screenshots/supplied/basic_adsr_midi_instrument_graph.png)

See the [envelope nodes](../instrument_design/supported_opcodes.md#envelope) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](../performance/standard_effects.md) | [Instruments A–Z](instrument_index.md)
