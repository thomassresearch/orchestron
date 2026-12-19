# Solo Singer

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) in Instrument Design and save it to your library. This instrument sings one English or German line from a Score. [Install CHiAKi](../../INSTALL.docker.md#private-singer-service) to prepare new audio. Review the linked voice terms before sharing recordings.

In **Perform → Mix → Rack**, add Solo Singer and select **chiaki 1.8.1** under **Solo voice** while stopped. In **Mix → Mixer**, choose **Route through Master** on its strip. A dry phrase audition can play even when the strip has no output route.

To [prepare a choir](../performance/score_sequencers.md#prepare-a-choir), set **Number of singers** to 16. Try **Hybrid** for a full section with four neural takes. Each extra member uses a variation of a take from the same voicebank. A choir made with CHiAKi alone is an ensemble of renditions of that one voice.

![Sixteen singers in Hybrid mode, variation settings and live stereo width](../../screenshots/singer-choir-rack.png)

| Rack control | Range and default | What to listen for |
| --- | --- | --- |
| Number of singers | 1–32, initially 1 | More singers thicken one melodic line. |
| Choir mode | Hybrid, Doubled or Independent | Hybrid uses up to four neural takes. Doubled uses one per active bank. Independent prepares each singer separately and can take several minutes. |
| Timing | 0–40 ms, initially 12 | Reduce the spread if consonants blur. |
| Tuning | 0–25 cents, initially 6 | Increase it for more movement on held vowels. |
| Level | 0–3 dB, initially 1 | Vary the balance between members. |
| Stereo width | 0–1, initially 1 | Turn down to check mono while playing. Restore to 1 to hear the full spread. |

Open **Variation** to adjust the spreads or use **Reshuffle** to try a different distribution. Prepare the Score again after changing the section. Width responds immediately during playback.

With multiple compatible banks installed, use **Add voice** to build an ordered roster of up to four profiles. Members cycle through it. For example, a 16-member section with two active profiles assigns eight singers to each. Check the displayed version and supported languages before preparing.

For a rehearsal, finish preparation before starting playback. [Check a saved copy offline](../performance/score_sequencers.md#rehearse-without-a-renderer). Credit the installed voice as **Vocal: CHiAKi (DiffSinger) v1.8.1** and review the [voice terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) before sharing.

Follow [Sing a melody](../performance/score_sequencers.md#sing-a-melody) to try the two examples. Use **Play edited Score** to hear the current notes through the patch. A MIDI keyboard cannot generate syllables.

![Singer wired to the left and right channels of Stereo Output](../../screenshots/solo-singer.png)

The [Singer node](../instrument_design/singer_node.md) starts at −6 dB to leave room for effects. Its width of 1 preserves the recorded stereo image. The instrument contains no voicebank or prerecorded audio.

With a prepared part playing, try lowering the strip by 3 dB, then raise a reverb send until you hear a tail in the gap between words. Mute the Score lane for a beat and bring it back. The voice resumes at the current syllable.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
