# Orchestron Composition Creator Skill

**Navigation:** [Up](appendix.md) | [Previous](performance_creator_skill.md) | [Next](sung_melody_transcription_skill.md)

Use **Composition Creator** to compare melodies by ear, keep the passages you like and develop an arrangement. You can preview ideas before choosing instruments in Orchestron.

![Three melodic candidates in the composition audition page, with playback, favourites, feedback and locked ranges](../../screenshots/composition_audition.png)

## Try It With an Agent

> Use Composition Creator to propose three
> two-bar melodies in D dorian at 108 BPM, with a calm but slightly syncopated
> character. Include quiet harmony for comparison. Open the audition page and
> wait for my choice. Develop the melody I select, preserving any passages I lock.
> When I accept the phrases, export a score for Orchestron Performance Creator.

The agent creates a session and generates a small shortlist. Each candidate has
a contour display and a player. Compare **With harmony** and **Melody only**, loop
the phrase, or download its MIDI. All candidates use consistent preview sound and
gain. The default simple MIDI synthesizer needs no extra sound installation;
FluidSynth with a local SoundFont is optional. Preview timbre differs from the
instrument eventually chosen in Orchestron.

## Choose and Continue

Mark **Keep**, **Favourite**, **Reject** or **Undecided**, add feedback, and click
**Save selection**. To retain an opening, enter a melody lock such as `0:4` for the
first four quarter notes. Multiple ranges use commas. Complete notes touching a
locked range remain unchanged. Locks protect the melody; ordinary development
also leaves its existing harmony intact.

Return to chat and say **“continue”**. The agent reads the saved selections and
creates related ideas. It can transpose or invert a motif, develop cyclic or
additive material, combine one accepted idea's pitches with another's rhythm,
or append a continuation.

Use **Refresh ideas** to see the next round. Earlier rounds, comments and choices
remain available. The page works in English, German, French and Spanish. Unsaved
changes are marked. A conflicting newer revision must be refreshed before saving.
The session is stored locally and can be resumed after closing the page.

## Compare Endings and Harmonic Settings

When you like an opening but are unsure of its ending, ask the agent to preserve
that opening and compare four alternatives: **Settled ending**, **Suspended ending**,
**Higher peak** and **Spacious ending**. The first descends to a held tonic; the
second holds scale degree two; the third reaches a new high point; the fourth
arrives early and leaves silence. These are intentions to test by listening.

![Four endings sharing a protected opening in the composition audition page](../../screenshots/composition_endings.png)

The opening's notes, dynamics and rests stay fixed. A sustained note crossing the
chosen boundary is retained whole. Existing locks also apply to the tail; a conflict
stops the complete comparison without removing those locks. All four candidates
are saved in one undoable round and wait for your selection. Compare melody alone
and with harmony, then record what works and what you want to change.

After you choose an ending, ask to compare two harmonic settings of it. The complete
melody remains identical, while the selected accompaniment part changes. The
default compares tonic and mediant triads with their bass notes; in the included
A-minor study these are Am and C. Solo previews are identical. Use the mix previews
to hear the difference, and keep listening levels consistent.

![Two harmonic settings of the same selected melody](../../screenshots/composition_harmonies.png)

> Start with a two-bar motif in A minor. Keep the first bar and give me four different endings. Wait for my choice, then play that melody over Am and over C so I can compare them.

Ask the agent to export just the version you choose.

## Follow a Melody's Creation

Open **How this melody was created** beneath a candidate's player. The panel lists the original idea and earlier versions in order. Expand a step to see how the pitches, rhythm and accompaniment changed.

![Expanded creation history showing contributing candidates and recorded musical steps](../../screenshots/composition_creation_history.png)

Parent roles identify where pitches and rhythm came from. Saved feedback and
reviews are captured when a child is created. **Locks applied during creation**
show the ranges used for that operation, with measure/beat positions and exact
quarter-note values. Retained notes, protected silence and discarded generated
notes are available in the details. **Saved locks for future development** are
the current candidate's review and can differ from those historical locks.

Choose **Download history JSON** to keep a record of the melody’s development. Earlier ideas or imported music may have gaps in their history.

## Export and Realise the Song

Ask the agent to arrange the accepted phrases in order, including repeats. Request a WAV to listen to, MIDI or MusicXML to edit elsewhere, and the Orchestron score for [Performance Creator](performance_creator_skill.md).

Give **Performance Creator** the file `orchestron-score.json` and specify the instruments you want for each part. Ask it to save the result in your library. Open the song with **Load Performance**. The app’s **Import** dialog accepts native performance bundles, so use Performance Creator for the score file.

**Navigation:** [Up](appendix.md) | [Previous](performance_creator_skill.md) | [Next](sung_melody_transcription_skill.md)
