# Solo Singer

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) in Instrument Design and save it to your library. This instrument sings an English or German melody from a Score and can add up to three harmony parts. [Install CHiAKi](../../INSTALL.docker.md#private-singer-service) to prepare new audio. Review the linked voice terms before sharing recordings.

In **Perform → Mix → Rack**, add Solo Singer and select **chiaki 1.8.1** under **Solo voice** while stopped. In **Mix → Mixer**, choose **Route through Master** on its strip. A dry phrase audition can play even when the strip has no output route.

To [prepare a choir](../performance/score_sequencers.md#prepare-a-choir), set **Number of singers** to 16. Try **Hybrid** for a full section with four neural takes. Each extra member uses a variation of a take from the same voicebank. A choir made with CHiAKi alone is an ensemble of renditions of that one voice.

![Sixteen singers in Hybrid mode, variation settings and live stereo width](../../screenshots/singer-choir-rack.png)

| Rack control | Range and default | What to listen for |
| --- | --- | --- |
| Number of singers | 1–32, initially 1 | Total performers shared by all parts. In Unison they sing the same line. |
| Choir mode | Hybrid, Doubled or Independent | In each part, Hybrid uses up to four neural takes. Doubled uses one per active bank in that part. Independent prepares each singer separately and can take several minutes. |
| Timing | 0–40 ms, initially 12 | Reduce the spread if consonants blur. |
| Tuning | 0–25 cents, initially 6 | Increase it for more movement on held vowels. |
| Level | 0–3 dB, initially 1 | Vary the balance between members. |
| Stereo width | 0–1, initially 1 | Turn down to check mono while playing. Restore to 1 to hear the full spread. |

Open **Variation** to adjust the spreads or use **Reshuffle** to try a different distribution. Prepare the Score again after changing the section. Width responds immediately during playback.

With multiple compatible banks installed, use **Add voice** to build an ordered roster of up to four profiles. In Unison, members cycle through it. For example, a 16-member section with two active profiles assigns eight singers to each. Check the displayed version and supported languages before preparing.

## Choose harmony parts

With instruments stopped, open **Harmony** in the rack. [Try a duet](../performance/score_sequencers.md#generate-harmony-from-one-score) before adding more singers.

| Control | Choices | Musical effect |
|---|---|---|
| Harmony | Unison by default | Octaves, thirds and fifths add a line above or below. Octave spread adds both octaves. |
| Three-part harmony | Third above and below | The written line sits between two backing parts. |
| Triad / Four-part stack | Third and fifth above | Four-part stack adds an octave below. These parallel intervals follow the tune and can clash with accompaniment. |
| Method | Diatonic or Fixed semitones | Diatonic counts scale steps. Fixed intervals keep the same distance in semitones. Check the intervals after switching units. |
| Scale | Follow Score or Custom | Follow each pattern’s root and mode or pick a common root and mode. |
| Interval | Up to two octaves in either direction | Choose a different interval for each backing part. A third moves two scale steps. |
| Voice | Mixed roster or a named voice | Use several voices within a part or assign one profile to every member of that part. |
| Level | −36 to 0 dB | Melody starts at 0 dB and backing parts at −3 dB. Prepare again after changing the balance. |

![Twelve singers divided between three dedicated voices, with three neural takes in Doubled mode](../../screenshots/singer-harmony.png)

**Add harmony part** adds a line up to a total of four. Use **×** beside a part to remove it. The rack divides the singers evenly and gives extra members to the melody first, then to the other parts in order. The count rises if needed to give each part at least one singer.

A named assignment stays with its voice when you reorder the roster. You may use one voice for multiple parts. Before removing an assigned voice, choose another voice on those parts or confirm the switch to **Mixed roster**. Recheck pronunciation and expression when changing voices.

With twelve singers split evenly across three parts and one dedicated voice per part, **Doubled** needs three neural takes. Mixing three different voices in every part needs nine. **Hybrid** and **Independent** both need twelve in this example. All parts share the words, timing and expression. Each sings its own pitches. The result plays through one stereo strip.

**Custom** lets you edit intervals. In a diatonic pattern, notes outside the mode keep their alteration relative to the scale degree below. Chromatic clip shifts move the whole harmony together. If a part falls outside MIDI 0–127, reduce its interval or move the melody into range.

[Unison](../../screenshots/singer-harmony-unison.png) · [Custom intervals](../../screenshots/singer-harmony-custom.png) · [Mixed four-part choir](../../screenshots/singer-harmony-mixed.png) · [Mobile controls](../../screenshots/singer-harmony-mobile.png)

For a rehearsal, finish preparation before starting playback. [Check a saved copy offline](../performance/score_sequencers.md#rehearse-without-a-renderer). Credit the installed voice as **Vocal: CHiAKi (DiffSinger) v1.8.1** and review the [voice terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) before sharing.

Follow [Sing a melody](../performance/score_sequencers.md#sing-a-melody) to try the two examples. Use **Play edited Score** to hear the current notes through the patch. A MIDI keyboard cannot generate syllables.

![Singer wired to the left and right channels of Stereo Output](../../screenshots/solo-singer.png)

The [Singer node](../instrument_design/singer_node.md) starts at −6 dB to leave room for effects. Its width of 1 preserves the recorded stereo image. The instrument contains no voicebank or prerecorded audio.

With a prepared part playing, try lowering the strip by 3 dB, then raise a reverb send until you hear a tail in the gap between words. Mute the Score lane for a beat and bring it back. The voice resumes at the current syllable.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
