# Solo Singer

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) in Instrument Design and save it to your library. This instrument sings one English or German line from a Score. [Install CHiAKi](../../INSTALL.docker.md#private-singer-service) to prepare new audio. Review the linked voice terms before sharing recordings.

In **Perform → Mix → Rack**, add Solo Singer and select **chiaki 1.8.1** under **Solo voice** while stopped. In **Mix → Mixer**, choose **Route through Master** on its strip. A dry phrase audition can play even when the strip has no output route.

![Solo Singer rack instance with CHiAKi selected on MIDI channel 1](../../screenshots/singer-rack.png)

Follow [Sing a melody](../performance/score_sequencers.md#sing-a-melody) to try the two examples. Use **Play edited Score** to hear the current notes through the patch. A MIDI keyboard cannot generate syllables.

![Singer wired to the left and right channels of Stereo Output](../../screenshots/solo-singer.png)

The [Singer node](../instrument_design/singer_node.md) starts at −6 dB to leave room for effects. Its width of 1 preserves the recorded stereo image. The instrument contains no voicebank or prerecorded audio.

With a prepared part playing, try lowering the strip by 3 dB, then raise a reverb send until you hear a tail in the gap between words. Mute the Score lane for a beat and bring it back. The voice resumes at the current syllable.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
