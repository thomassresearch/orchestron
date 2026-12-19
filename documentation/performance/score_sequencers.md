# Score Sequencers

**Navigation:** [Up](performance.md) | [Previous](drummer_sequencers.md) | [Next](arpeggiators.md)

Score Sequencers hold long, polyphonic passages with an independent start, duration
and velocity for every note. Choose **Add track → Score** in the arranger. Choose a **Destination** and confirm with **Add track**. Double-click the first pattern to open the Score editor. Use **Move to…** beside Solo to change the instrument later. A new pattern starts at four local bars.

The **?** button at the top right opens the standard help modal in English,
German, French or Spanish, following the GUI language. Use it from the Score pattern editor.

## Sing a melody

1. Set up [Solo Singer](../supplied/solo_singer.md), including its mixer route. Add a Score directly to that instrument. In Arrange, add a clip with **+**, use **Add content** to add a pattern, then double-click the pattern. Expand the editor and scroll below the piano roll to **Vocals**. For a quick trial in Live, open **Edit physical pads** instead.
2. On an empty Score choose **English** or **Deutsch** and **Insert demo notes**. At 120 BPM the English melody takes about ten seconds. Its 13 notes carry 12 syllables. The German melody uses 14 notes and 13 syllables. For a song, allow 20 master beats at the default timing and extend the clip and song end if needed.
3. Review the proposed line. In English try `When the sun goes down we can sail a-cross the sky +`. In German try `Ü-ber den Dä-chern steht der Mond und ich denk an dich +`. A space starts a word, a hyphen separates syllables and a separate **+** sustains the previous syllable onto the next touching note.
4. Choose **Apply lyrics** or press Ctrl+Enter or Command+Enter. **Escape** discards pending text. Select **Prepare vocals**, then use **Audition phrase** to check a dry phrase. **Play edited Score** plays through the patch and mixer. In Live, a physical pad can differ from the named arrangement pattern on the launcher.

![English syllable preview with the last syllable held for two notes](../../screenshots/singer-english-preview.png)

For your own line, select notes or click a starting position with the selection tool. Enter the words or choose **Fill with la**. Check the counts before applying. **Edit full line** recalls the linked words. For a chord, select the complete melody and choose **Sing selected notes only**. This keeps the other notes for ordinary instruments. Unassigned text remains available. Select free notes, choose an unassigned syllable and use **Link to selected notes**. A broken continuation needs an explicit attack.

### Correct the performance

Use the syllable labels or arrow buttons to find a word. Open **Pronunciation → Preview phones** to check its automatic vowels. Change spelling separately or edit the phone groups for all its syllables. A single syllable can also be entered as `/w eh n/`. Keep a vowel in each group. The weights adjust relative phone lengths from 0.1 to 10. The first onset can move by up to 150 ms in either direction. **Apply · Phones** stores the reviewed sequence. **Reset to automatic** removes the override for this alphabet. After a language change, **Review compatibility** lets you retain unsupported settings and use automatic values for the new language.

![German pronunciation and onset correction for Über, with a prepared phrase ready to play](../../screenshots/singer-german-lyrics.png)

Select a note and open **Expression**. Draw pitch, breathiness, tension or dynamics relative to the dashed zero line, or enter a percentage and value with **Add point**. Vibrato has its own delay, rate and depth. Use **New take** to try another rendition. Enter a previous take number to return to it with the same music.

In Arrange, **Apply** commits the edited clip and **Cancel** restores the previous version. Use **Save Performance** to keep your work. You can save unfinished lyrics without a voice installed. Prepare vocals first to [transfer the selected audio](performance_import_export.md#transfer-singer-vocals) and play it even when the renderer is stopped. Changes to the music, tempo or voice may require a new render.

Moving to a piano collapses Vocals and displays **Vocal data stored**. Use **Show vocal editor** to keep editing on any Score. Returning to the same Singer reuses matching audio. A missing or ambiguous instrument or an arpeggiator input requires a direct Singer assignment for vocal playback.

## Rehearse without a renderer

Prepare the parts one at a time. Play the whole arrangement, including the first consonant and last release, then save. [Export a full native ZIP](performance_import_export.md#transfer-singer-vocals) for the rehearsal computer. Open that copy and press **Play** before disconnecting. Preserve the tempo, notes and selected takes.

**Singer playback only** means this build can play matching recordings. On an editing installation, **Voice unavailable** means you can still hear saved takes, but a changed phrase needs its original voice. If you started Docker Compose from source for the first time, wait for the automatic CHiAKi download to finish, then choose **Refresh** in **Mix → Rack**. If the voice is still unavailable, check the version in the rack and follow the [installation and recovery steps](../../INSTALL.docker.md#private-singer-service).

![Four singers with their original voice version and installation steps in the rack](../../screenshots/singer-offline-rack.png)

## Choose a singing voice

Stop playback and open **Mix → Rack**. On the Singer assigned to your Score, choose **Voice**. The [private Docker build](../../INSTALL.docker.md#private-singer-service) and [paired authoring releases](../../INSTALL.docker.md#published-images) offer Lenz Blair, Triton, Shirane Kan, Luther, Yura Sashoune and Mimosa AI alongside CHiAKi. Allow time for the first download. Choose a name to keep that voice and version with the performance. Return to **Vocals** and prepare the line again.

All six sing English and German and support pitch, dynamics and vibrato. Review any breathiness or tension edits when switching from CHiAKi. The six voices cannot apply those two controls. For a mixed choir, choose **Add voice** and select up to four different voices. Set the singer count at least as high as the number of voices you want to hear.

## Prepare a choir

1. Stop the instruments. In **Mix → Rack**, choose the [Singer instance](../supplied/solo_singer.md) assigned to the Score. Set **Number of singers** from 1 to 32. Release the slider or confirm the number with Enter. One singer uses the first voice.
2. Start with **Hybrid**. The rack estimates neural takes per phrase as you drag. All singers follow the same melody. Use a separate Score for each harmony part, for example soprano, alto, tenor and bass.
3. Return to **Vocals** and choose **Prepare vocals**. The progress bar counts completed members across phrases. **Requested** and **Ready** show the size of the section and the current complete take. **Cancel** stops preparation without selecting a partial choir.
4. Choose **Play edited Score** to hear the mixer and live **Stereo width** control. The phrase player auditions the dry stereo mix. Use **Save Performance** to keep the selected recording locally.

![Eight German voices ready from four neural takes in Score](../../screenshots/singer-choir-score.png)

If a voice is unavailable, its matching saved recording can still play. Install that version to change the music, or explicitly choose a replacement and review pronunciation and expression compatibility. A performance can use the same patch twice with different settings for a solo verse and a choral refrain.

## Edit Score notes

Select a Score clip and use **Remove track** to remove its track.

![Score pattern editor with its occurrence breadcrumb and draft controls](../../screenshots/score-pattern-editor.png)

## Draw and edit notes

In the pattern editor, **Settings → Markov Generator** creates a single melodic line. By default it uses the edited pattern’s scale and grid. **Keep pitches** learns pitch transitions between successive onsets inside the pattern. **Keep durations** learns transitions between the notes’ original tick lengths. Notes starting together share an onset. A length of half a grid step appears as **1/2** in the duration graph. Choose the two phrase lengths, adjust any edge percentages, audition the take and choose **Use pattern**. Notes beyond the pattern end and the hidden tails of notes crossing it are preserved. One **Undo** restores the previous score. See the [generator controls](sequencer_tracks_and_steps.md#markov-generator).

The vertical keyboard stays on the left while the score scrolls. All 128 MIDI
pitches remain available. Coloured rows and keyboard markers show scale degrees;
notes outside the selected mode remain editable. Each pattern remembers its own
scale and mode. Changing these controls updates guidance without moving notes.

- **Insert a note or chord.** Drag a [Scratchpad](piano_rolls.md#keyboard-scratchpad) badge horizontally to preview the snapped start. All captured pitches keep their octaves and velocity, regardless of the row you point at. Each new note lasts one grid step. Notes already present at the same pitch, start and duration are skipped. The new notes are selected together.
- **Play a key:** press and hold a vertical piano key to audition its pitch at velocity 100 through this device's MIDI channel. Release to stop; focused keys also respond to Enter and Space. The instrument engine starts automatically if needed, without starting the score or arranger, and remains running until stopped. Releasing during startup cancels that pending note. Collapsing, leaving the editor or losing focus releases held keys.
- **Collect a melody:** double-click a key to append a quarter note at velocity 100 to the edited pattern. Start at zero if empty, otherwise exactly after the latest note end, including hidden notes. Subdivision is ignored: a quarter occupies one local beat in /4 or two in /8. Pattern length stays fixed; increase it first if the whole note will not fit. Each insertion is one Undo action and selects and reveals the new note. Insertion works without audio. Collect pitches, then arrange their rhythm and duration.
- **Draw:** drag empty space to set a note's start and duration. Drag a note to move it; drag either edge to resize it. Creation, movement and resizing snap to the selected subdivision. Changing subdivision leaves existing notes in place.
- **Select:** drag a rectangle around notes. Cmd/Ctrl-click adds or removes a note from the selection; dragging selected notes moves them together.
- **Copy / Paste:** copy selected notes and paste them at the last clicked score position. In Live, you can also paste between physical pads on the same device.
- **Note properties:** right-click a note, or select it and press **Shift+F10**. Set velocity or add a chord from **In scale** or **Out of scale**. Added tones inherit the root's start, duration and velocity, and remain independently editable. Identical pitch/start/duration combinations are not added again.
- **Time zoom**, **Pitch zoom**, and **Fit score** control the view. Scroll to reach other pitches or later passages. The white playhead follows audible time on the sounding pattern, independently of editing another pattern.
- **− ♪ / + ♪** transpose notes by a scale degree using the same calculation as melodic sequencers. Hold Shift for an octave. To copy the entire score in Live, open **Pad actions**, select the source pad, choose a destination under **Copy pad to…** and confirm the copy. This includes the length, scale and mode.

Keyboard commands apply within the focused editor: Delete/Backspace removes
selected notes; Cmd/Ctrl+A selects all; Cmd/Ctrl+C/V copies/pastes; Cmd/Ctrl+Z
undoes and Cmd/Ctrl+Shift+Z redoes. Escape or a cancelled pointer gesture discards
the note preview. A completed drag is one undo action.

In Live, each physical pad has its own 25-action Undo/Redo history. In Arrange, use the arranger’s **Undo** and **Redo** for pending edits across tracks. Selection,
clipboard, history, zoom and scroll survive collapse and view switches during
the session. New, Load and Import reset this temporary editor state. These
settings are not stored in a performance or its arranger history.

<!-- pagebreak -->

## Duration and hidden notes

The grid ends exactly at Pattern length. Drawing a note, dragging its right edge,
or moving it can place its end exactly on that boundary. Resizing its left edge
keeps the end fixed. Blank space after the boundary is outside the pattern and
does not create notes.

**Pattern length** accepts 1–8,192 whole local beats and displays bars, beats and
elapsed time at the current tempo and playback speed. Meter, subdivision and
speed apply to all patterns in the device; length applies only to the selected pattern.
Global tempo remains quarter-note based. See [Sequencer timing](sequencer_timing.md).

**Set length to arrangement** uses the other arranged lanes and rounds up to a
whole local beat. An arrangement exceeding the score capacity is rejected.

Shortening keeps the music at its original positions. Notes starting beyond the
end are silent, and releases crossing the end are clipped during playback. The
**Hidden notes** count includes both cases. Expand the length to recover them.
**Trim hidden notes** removes later notes and cuts crossing notes to the current
end; Undo restores the original material.

Each pattern supports 10,000 stored notes, including hidden notes. A performance
supports 16 Score Sequencers and 50,000 score notes in total. Operations exceeding
these limits are rejected as a whole. General save and export size limits also
apply.

## Transport and arrangement

Use the arranger's **Play**, **Pause** and **Stop** controls for the song. **Play edit** auditions the open Score pattern while retaining the current song cursor. During song playback it replaces that track while the other tracks continue. **Stop edit** restores the arrangement at its current position. If you add a Score track during playback, use the arranger **Apply** to keep the pattern you auditioned. Closing the editor returns the new track to the song at the current playhead. If its clip has already passed, you’ll hear it the next time the song reaches it.

Use clips, groups and supergroups to arrange Score patterns on the timeline. Edit partial passages inside the Score editor. Pattern duration and clip duration are independent; trimming a clip retains the notes beyond its window.

Different pitches sustain independently. A repeated pitch retriggers it and replaces its previous release. Starting, seeking or returning from an audition inside a sustained note retriggers only its remaining duration.

When you edit during playback, unchanged notes keep sounding. Changing a note’s length moves its release. Deleting or moving a note releases it. New
attacks behind the playhead wait for the next occurrence. A failed preparation
keeps the playing version and the edited draft. Shortening a finite arrangement
past its cursor stops it without rewinding.

## Save, export and authoring

Save/Load, clone, autosave and native JSON/ZIP bundles preserve saved Score patterns, hidden material, timing and arrangement. Use the arranger **Apply** to include pending notes before saving or exporting the performance.

Both [MIDI and SCORE exports](performance_import_export.md) retain the musical timing, including the remaining duration of notes already sounding at the export range's start.
Score notes can also feed arpeggiators through their input MIDI channel.

Optional agent-assisted score authoring is covered in [Performance Creator](../appendix/performance_creator_skill.md).

<!-- pagebreak -->

## Clip transposition

The clip arranger supports [shared repetition transpositions and independent nested offsets](multitrack_arranger.md#transpose-clips-without-changing-notes). Saved settings are preserved by native bundles and both MIDI and SCORE CSD exports. Use a current Orchestron version when sharing transposed performances.

## Create a Score pattern in the clip arranger

Score patterns are edited directly from their clips in the [multitrack arranger](multitrack_arranger.md).

1. Choose **Add track → Score** and choose a rack instrument as the destination.
2. Use the track's first pattern, or add another clip with the track's **+** or by double-clicking empty lane space.
3. For an empty clip, use its inline **+** / **Add content**, then **New pattern** to insert a Score pattern. Existing definitions can also be adopted as linked patterns.
4. Double-click the nested pattern box, or focus its name and press **Enter**. The Score sequencer opens in context with the clip breadcrumb and draft controls.
5. Hold piano keys to try pitches and double-click to collect quarter notes; then move and resize notes. The **?** opens the same multilingual help.
6. Use **Play edit** to audition the pattern. Every placement opens the shared Score pattern. Choose **Shared content → Create variation here** to edit only the selected placement. You can apply the variation immediately, even with identical notes. The shared arranger **Apply** commits Score edits together with changes on other tracks.

Pattern length and the clip window are independent. Saving musical edits keeps
the clip boundaries; use **Fit clip to content** when the clip should match its
content.

**Navigation:** [Up](performance.md) | [Previous](drummer_sequencers.md) | [Next](arpeggiators.md)
