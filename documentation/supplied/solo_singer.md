# Solo Singer

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) in Instrument Design to route a prepared English or German vocal through a stereo patch. This experimental instrument needs a development session with a prepared vocal Score. A keyboard, a blank Score and the standard app alone produce no singing.

![Singer wired to the left and right channels of Stereo Output](../../screenshots/solo-singer.png)

The [Singer node](../instrument_design/singer_node.md) starts at −6 dB to leave room for effects. Its width of 1 preserves the recorded stereo image. The instrument contains no voicebank or prerecorded audio.

With a prepared part playing, route the stereo output to Master. Try lowering the strip by 3 dB, then raise a reverb send until you hear a tail in the gap between words. Mute the Score lane for a beat and bring it back. The voice resumes at the current syllable.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
