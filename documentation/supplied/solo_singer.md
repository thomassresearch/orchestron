# Solo Singer

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) in Instrument Design and save it to your library. This instrument sings an English or German melody from a Score and can add up to three harmony parts. [Install CHiAKi](../../INSTALL.docker.md#private-singer-service) to prepare new audio. Review the linked voice terms before sharing recordings.

In **Perform → Mix → Rack**, add Solo Singer and select **chiaki 1.8.1** under **Solo voice** while stopped. In **Mix → Mixer**, choose **Route through Master** on its strip. A dry phrase audition can play even when the strip has no output route.

To [prepare a choir](../performance/score_sequencers.md#prepare-a-choir), set **Number of singers** to 16. Try **Hybrid** for a full section with four neural takes. Each extra member uses a variation of a take from the same voicebank. A choir made with CHiAKi alone is an ensemble of renditions of that one voice.

![Sixteen singers in Hybrid mode, variation settings and live stereo width](../../screenshots/singer-choir-rack.png)

| Rack control | Range and default | What to listen for |
| --- | --- | --- |
| Number of singers | 1–32, initially 1 | Total performers shared by all parts. In Unison they sing the same line. |
| Choir mode | Hybrid, Doubled or Independent | Doubled uses one neural take per distinct line and bank within a part. Hybrid starts with up to four takes per part and adds more when individual lines require them. Independent prepares each singer separately and can take several minutes. |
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
| Reference track | No reference by default | Follow pitches from another Score or melodic step sequencer. |
| Reference pattern | First pattern with playable notes when you choose a track | Repeats from the beginning of each vocal pattern, even when the guide is muted. [Check an empty pattern](../performance/score_sequencers.md#change-or-remove-a-reference). |
| Interpret as | Bassline or Chords | Infer a triad from the bass or use the written chord tones. |
| Voice leading | Parallel, Smooth or Adaptive | Parallel stays near each interval. Smooth reduces leaps. Adaptive gives more weight to retaining notes. |
| Voice | Mixed roster or a named voice | Use several voices within a part or assign one profile to every member of that part. |
| Level | −36 to 0 dB | Melody starts at 0 dB and backing parts at −3 dB. Prepare again after changing the balance. |

![Twelve singers divided between three dedicated voices, with three neural takes in Doubled mode](../../screenshots/singer-harmony.png)

**Add harmony part** adds a line up to a total of four. Use **×** beside a backing part to deactivate it. **Restore part** brings its voice assignment, level and edits back. The rack divides the singers evenly and gives extra members to the melody first, then to the other parts in order. The count rises if needed to give each part at least one singer.

Reduce **Number of singers** to hear a smaller group. At two singers, use **Keep first** to choose the backing line. At one, only the melody sings. Increase the count to bring the other enabled lines back. **Unison** keeps extra singers on the melody until you restore a backing part. The rack affects every pattern using this instance.

In [Score → Harmony](../performance/score_sequencers.md#edit-harmony-in-the-piano-roll), split a backing note to change pitch during a sustained vowel. Everyone follows the shared line until you [edit one singer](../performance/score_sequencers.md#edit-one-singer). Expand a part and select a singer to change just their pitches or subdivisions. Use **Singer priority → Keep first** in the rack to retain a particular singer when reducing the count. Lock a pitch to protect it, or freeze an entire part in the current pattern. Audition on piano before preparing the new mix.

A named assignment stays with its voice when you reorder the roster. You may use one voice for multiple parts. Before removing an assigned voice, choose another voice on those parts or confirm the switch to **Mixed roster**. Recheck pronunciation and expression when changing voices.

With twelve singers split evenly across three parts and one dedicated voice per part, **Doubled** needs three neural takes. Mixing three different voices in every part needs nine. **Hybrid** and **Independent** both need twelve in this example. If two of the four upper singers each sing a different variation, the dedicated choir needs five takes in Doubled mode. The rack shows the baseline and Score shows the phrase estimate. All singers share words and expression. Each can change pitch at different times within a note. The result plays through one stereo strip.

**Custom** lets you edit intervals. In a diatonic pattern, notes outside the mode keep their alteration relative to the scale degree below. Chromatic clip shifts move the whole harmony together. If a part falls outside MIDI 0–127, reduce its interval or move the melody into range.

[Unison](../../screenshots/singer-harmony-unison.png) · [Custom intervals](../../screenshots/singer-harmony-custom.png) · [Mixed four-part choir](../../screenshots/singer-harmony-mixed.png) · [Mobile controls](../../screenshots/singer-harmony-mobile.png)

## Guide the backing singers

[Try a bassline](../performance/score_sequencers.md#follow-a-bassline-or-chords) or choose a pattern of chords. Harmony intervals become targets when a guide or voice leading is active. Singer keeps the written melody and orders the backing parts above or below it. Smooth and Adaptive start fresh at each phrase. They also work without a guide. A singer may repeat a pitch on a new syllable.

![Three voices using the Verse bass pattern and Smooth voice leading](../../screenshots/singer-reference.png)

**Bassline** prefers a chord rooted on the bass. If the melody falls outside it, Singer looks for an inversion containing both notes. The result is a musical guess. For a specific chord, write its notes together in a reference pattern and use **Chords**. The guide uses the pitches present at the latest attack. Edit the pattern itself to change the reference.

When choosing between available notes, Singer prefers a known comfortable register and penalizes notes outside the extended range more strongly. CHiAKi’s comfortable span is C3–G5 and the extended span is G♯2–G♯5. Voices awaiting listening review have no range preference. These preferences leave the original melody and strict parallel intervals unchanged.

For a rehearsal, finish preparation before starting playback. [Check a saved copy offline](../performance/score_sequencers.md#rehearse-without-a-renderer). Credit the installed voice as **Vocal: CHiAKi (DiffSinger) v1.8.1** and review the [voice terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) before sharing.

Follow [Sing a melody](../performance/score_sequencers.md#sing-a-melody) to try the two examples. Use **Play edited Score** to hear the current notes through the patch. A MIDI keyboard cannot generate syllables.

![Singer wired to the left and right channels of Stereo Output](../../screenshots/solo-singer.png)

The [Singer node](../instrument_design/singer_node.md) starts at −6 dB to leave room for effects. Its width of 1 preserves the recorded stereo image. The instrument contains no voicebank or prerecorded audio.

With a prepared part playing, try lowering the strip by 3 dB, then raise a reverb send until you hear a tail in the gap between words. Mute the Score lane for a beat and bring it back. The voice resumes at the current syllable.

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](sample_player_instrument.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
