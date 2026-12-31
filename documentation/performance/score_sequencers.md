# Score Sequencers

**Navigation:** [Up](performance.md) | [Previous](drummer_sequencers.md) | [Next](arpeggiators.md)

Score Sequencers hold long, polyphonic passages with an independent start, duration
and velocity for every note. Choose **Add track → Score** in the arranger. Choose a **Destination** and confirm with **Add track**. Double-click the first pattern to open the Score editor. Use **Move to…** beside Solo to change the instrument later. A new pattern starts at four local bars.

The **?** button at the top right opens the standard help modal in English,
German, French or Spanish, following the GUI language. Use it from the Score pattern editor.

## Sing a melody

1. Set up [Solo Singer](../supplied/solo_singer.md), including its mixer route. Add a Score directly to that instrument. In Arrange, add a clip with **+**, use **Add content** to add a pattern, then double-click the pattern. Expand the editor and choose **Lyrics** above the piano roll to reach **Vocals**. For a quick trial in Live, open **Edit physical pads** instead.
2. On an empty Score choose **English** or **Deutsch** and **Insert demo notes**. At 120 BPM the English melody takes about ten seconds. Its 13 notes carry 12 syllables. The German melody uses 14 notes and 13 syllables. For a song, allow 20 master beats at the default timing and extend the clip and song end if needed.
3. Review the proposed line. In English try `When the sun goes down we can sail a-cross the sky +`. In German try `Ü-ber den Dä-chern steht der Mond und ich denk an dich +`. A space starts a word, a hyphen separates syllables and a separate **+** sustains the previous syllable onto the next touching note.
4. Choose **Apply lyrics** or press Ctrl+Enter or Command+Enter. **Escape** discards pending text. Select **Prepare vocals**, then use **Audition phrase** to check a dry phrase. **Play edited Score** plays through the patch and mixer. In Live, a physical pad can differ from the named arrangement pattern on the launcher.

![English syllable preview with the last syllable held for two notes](../../screenshots/singer-english-preview.png)

**Prepare vocals** shows a progress bar beside the button as soon as you click it. The counter shows how many parts are ready, one per singer per phrase. For one singer and one phrase, the bar moves while the counter reads **0 / 1**. When the take is ready, the bar disappears and **Audition phrase** becomes available. **Cancel** stops preparation.

![Preparing one solo phrase with the progress bar and Cancel beside Prepare vocals](../../screenshots/singer-prepare-progress.png)

After **Apply lyrics**, check the [words below the notes in Arrange](multitrack_arranger.md#edit-a-pattern). Zoom in to read closely spaced words. A word held over several notes appears once.

### Edit an existing line

Double-click the Score pattern in **Arrange** and choose **Lyrics**. Click the pencil under the syllables to open the lyrics field. On a new line, select notes first or start at the cursor. On a saved or imported line, the field opens with the **Whole line** ready to edit.

![Pencil beside the saved lyric line under the syllables](../../screenshots/singer-lyric-pencil.png)

Keep the same number of syllables and holds to preserve their timing. For example, change *goes down* to *comes down*. Check the placement under the piano roll, then choose **Apply lyrics** or press Ctrl+Enter or Command+Enter. Press **Escape** to restore the original line.

![Editing the line in place with the revised words above Apply lyrics and Cancel](../../screenshots/singer-lyric-inline.png)

To replace just a few words, select the corresponding notes, click the pencil and choose **Selected notes**. Include the whole word and any notes that sustain it. To start at the cursor, click empty space with **Select**, click the pencil and choose **From cursor**. Type the new words or choose **Fill with la**. **Apply lyrics** and **Cancel** both close the field.

An installed English or German voice suggests syllables and supplies phonemes automatically. Use a hyphen to choose the spelling boundary yourself. If the dictionary cannot find a word, mark the syllables and correct the phones after applying. On a playback-only installation, open the performance in an authoring build to edit it.

### Repair lyrics after editing notes

When you replace a note, some syllables can lose their place. An orange outline and **!** mark each note that still needs lyrics. Click the warning in **Vocals** to select the note and bring it into view. The pitch, bar and beat refer to the pattern, starting at bar 1.

![The final G sharp in bar 4 needs lyrics. The first two syllables of afternoon are unassigned.](../../screenshots/score-repair-line.png)

1. Choose **Repair line** or the pencil beside the saved line. Both open the whole linked line, including the missing syllables of partially linked words. You can leave the words as they are.
2. Leave **Share notes between syllables** checked when there are more syllables than notes. In this example, `Sun-day aft-ern-oon` places two syllables on each of the first two notes and the last syllable on the final note.
3. Check the starts under the notes. Orchestron keeps compatible manual starts and looks for missing ones in the available Undo history of this pattern. If a start is no longer available, check the suggested spacing and adjust it after applying. Notes, durations and expression stay in place.
4. Choose **Apply lyrics** to update the draft in one edit, or **Cancel** to leave it unchanged. Choose **Prepare vocals** to check the result. In Arrange, use **Apply** to commit the pending arrangement edits, then **Save Performance**.

![The repaired line places day at 37.08% and ern at 76.67% of their notes.](../../screenshots/score-repair-preview.png)

A partial selection still needs the whole word. If a word extends onto a hidden or muted note, restore the pattern length or the note's velocity before replacing it. Completely unassigned words stay in **Unassigned**. Use **Sing selected notes only** for pitches that should stay silent in the vocal part.

### Resize the piano roll and Vocals

Drag the divider above the pattern toolbar up to enlarge the whole editor. **Expand** temporarily hides the overview. With **Vocals** open, drag the second divider above it down for more pitches or up for more lyrics. Scroll each area separately. Focus either divider and press Up or Down to resize, hold Shift for fine changes, or press Home or End to reach a limit. Escape cancels a drag.

### Time two words on one note

1. Select one long note and click the pencil in **Lyrics**. If the line already has words, choose **Selected notes**. Type `comes down`, leave **Share notes between syllables** checked and choose **Apply lyrics**. Both words now share the same pitch. The second starts halfway through the note.
2. Drag the edge between **comes** and **down** to the right to hold **comes** longer. The gold edge marks a start inside the note. To place it exactly, select **down**, set **Start within note (%)** to `62.5` and press Enter. The two words keep their proportions when you resize the note.
3. Choose **Prepare vocals** and listen with **Audition phrase**. If the consonants sound rushed, move the boundary earlier or lengthen the note.

![Two words sharing G4 with the pronunciation menu open on the second word](../../screenshots/singer-lyric-menu.png)

Drag either side of a shared edge to move just that boundary, including across a pitch change. When two notes touch, the previous syllable can continue until the new start. A dash marks a silent note. A separate `+` in the text holds a syllable onto the next touching note. With a label focused, use Left or Right to move its start in steps of 5% of the note. Escape cancels a drag.

If the previous syllable would carry over too briefly to sing, the next syllable snaps to the start of the note. For example, at 120 BPM, setting **ol** in *Car-ol-ine* to `0.38` on a quarter note leaves less than two milliseconds for **Car**. **Start within note (%)** returns to `0`. Playback and export also handle these tiny holds in older patterns without changing the saved lyrics or MIDI notes.

![The ol syllable in Caroline starts at zero percent on the second G4](../../screenshots/singer-syllable-snap.png)

For a chord, select the complete melody and choose **Sing selected notes only**. The other pitches remain available to ordinary instruments. To keep surplus words for later, clear **Share notes between syllables** before applying. Select free notes, choose an unassigned syllable and use **Link to selected notes**. A broken continuation needs an explicit attack.

### Move a whole word

Try `Go go go for it` on one long note. Drag the centre of the third **go** to the left. Both edges move together, so the word keeps its duration. The previous **go** gets shorter and **for** gets longer. Drag right to do the reverse. The outline previews the new timing. Release to keep the change or press Escape to cancel.

![The outline shows the third “go” moving earlier to give “for” more time](../../screenshots/singer-word-drag.png)

Drag the centre of any syllable to move all the syllables of a word together across touching notes. The pitches and note lengths stay in place. At a rest or phrase break, the first word keeps its start and the last word keeps its end. Dragging either word adjusts the time it shares with its neighbour. A word alone in a phrase stays in place.

### Correct the performance

Right-click a label or focus it and press Shift+F10. Choose **Pronunciation · Phones**. You can also select a syllable with the arrow buttons and open **Pronunciation** below. An installed voice fills in the automatic phones when you first open the word. To correct spelling alone, edit **Spelling** and choose **Apply**.

Suppose you held *Goin* over two notes, then changed the spelling to *Going*. The voice sings **Go** on the first note and **ing** on the second. The next word stays in place. If an older pattern still shows a hold, playback and export use the split automatically. Choose **Apply** beside **Spelling** to keep the suggested split in the pattern.

![Pronunciation suggests Go-ing for Going held across two notes](../../screenshots/singer-held-word.png)

This works when a single syllable spans exactly as many notes as the voice needs, all singers agree and the word uses automatic pronunciation. If you see **Check syllable links**, select the notes for that word and enter its syllables with hyphens, such as `Go-ing`. Check any manual phones before applying the change.

![The second word starts at 62.5 percent of G4 and its automatic phones are d aw n](../../screenshots/singer-lyric-timing.png)

Each sound has a button with its symbol and an example word. The underlined letters show what to listen for. For instance, the vowel in *down* is `aw` as in *now*. Examples follow **Lyric language**. English `ih` sounds like the vowel in *sit*, while German `ih` sounds like the vowel in *Lied*.

1. Click the sound you want to change. Browse vowels and consonants, or search for a word or symbol.
2. Click a speaker to hear the installed voice sing the example. Listening leaves your score unchanged. Some special sounds have no ordinary spelling. You can hear them between two vowels under **Other sounds**.
3. Click a row to replace the sound. **+ Add sound** appends one to the syllable. To delete a sound, open its menu and choose **Remove sound**. Keep one vowel per syllable.
4. Choose **Apply · Phones** to save the pronunciation for the word. **Reset to automatic** clears your corrections for this alphabet.

![The vowel picker for down, with aw highlighted in now and a speaker beside each example](../../screenshots/singer-phoneme-picker.png)

You can also type symbols directly in **Phones** or enter a single syllable as `/w eh n/` in the lyric line. **Preview phones** requests a fresh prediction. **Phone weights** adjust relative sound lengths from 0.1 to 10. Replacing a sound in the picker keeps its weight. **Word onset (ms)** nudges the first consonant up to 150 ms earlier or later. Use **Start within note (%)** for the musical placement.

After a language change, use **Review compatibility** to check pronunciation. You can keep your phonetic overrides and use automatic pronunciation for the new language.

![Manual German pronunciation for Über with the onset set to −8 ms](../../screenshots/singer-german-lyrics.png)

<a id="shape-expression-under-the-syllables"></a>

### Choose who sings a curve

Open **Vocals** and choose an expression control. **All singers** shares your edits across the melody and harmonies. Each singer uses the controls its voice supports. For example, **Tension 4/12** means four of twelve singers can use Tension. Expand **Applied to 4/12** to see which ones. You can prepare the whole choir without clearing the curve.

![The support list shows four CHiAKi singers using Tension while the Lenz Blair and Triton sections skip it](../../screenshots/score-expression-support.png)

To change the delivery of just the backing singers, choose their part under **Expression for**. You can also select the part in **Harmony** and choose **Edit expression**. Even if you selected an individual singer there, expression applies to the part. The curves follow the original Score notes across any pitch subdivisions.

1. Choose **Note** or **Phrase**. Vibrato always belongs to a note.
2. Drag a point on the inherited curve. The part now has its own **Override** for that control and range. You can also click **Override** to keep the current shape before changing the shared curve. **Show shared curve** displays the original as a dotted line.
3. Choose **Off** to suppress just this contribution. For example, turning off a note accent leaves the phrase swell in place. Choose **Inherited** to follow the current shared curve again.
4. Choose **Prepare vocals** and listen. The piano preview plays the pitches only.

![Part 2 has its own falling Tension curve in pink while the dotted shared curve rises](../../screenshots/score-expression-part.png)

**Copy to…** copies the current control and range to another part. Confirm the destination before replacing its setting. If a different phrase overlaps there, reset that phrase first. **Reset part expression** returns every expression control in that part to the shared settings. It keeps your pitch edits.

Changing the voice or reducing the choir preserves your curves. An inactive curve becomes audible again when a compatible voice returns. A question mark means voice support is unknown. To use a different lineup, map the parts in **Harmony**.

### Shape expression in the piano roll

Finish or cancel any lyric edit. Beside **Vocals**, choose **Dynamics (dB)**, **Pitch (ct)** or **Vibrato**. CHiAKi also offers **Breathiness** and **Tension**. All the curves you’ve edited for the voice appear together over the notes. The selected control has a strong line and editable handles. Lighter lines show the other edits, including phrase curves. Choose a different control beside **Vocals** to work on its curve.

Scroll up or down and the curves, points and scale move with the notes. Drag the divider above **Vocals** down for more room. Pinch or use **Ctrl** and the wheel over the piano roll to spread out short notes.

**Shape a whole phrase.** Choose **Dynamics (dB)** and click **Phrase**. The number beside it tells you how many notes are highlighted. With one note selected, the range extends to phrase breaks or rests of at least one second. To choose a different passage, use **Select** first and drag a box around several notes. Reopen **Dynamics (dB)** and choose **Phrase**.

1. Place a point near the start at −12 dB, one halfway through at 0 dB and a third near the end at −12 dB. The voice swells and fades across all the highlighted notes. Read the dB scale at the right of the highlighted phrase. The phrase has one zero line halfway between its highest and lowest notes.
2. Drag the middle point across a note boundary to move the peak. **Position (%)** measures time from the start of the first note to the end of the last, including any rests. The curve continues through syllable changes.
3. To accent a word, switch to **Note** and add a point at +4 dB on its note. The solid line is the curve you are editing. The white dashed curve shows the combined adjustment, limited to the control’s range. In the example, *light* has its own accent.

![Three blue points shape the dynamics of five notes. A dashed line shows the extra accent on light.](../../screenshots/score-expression-phrase.png)

The first point saves the range. Click any syllable in it to return to that curve. **Reset phrase** removes only the current phrase curve and keeps your note accents. To change the range of an existing curve, reset it before selecting another passage. Phrase curves also work for pitch offsets in cents, breathiness and tension. Vibrato stays on individual notes.

**Shape a single note.** Choose **Dynamics (dB)** and **Note**, then click the syllable beneath the note you want to shape. The dashed zero line runs through the centre of each note and means no change. Read the dB scale at the right edge of the selected note.

1. Click near the start of the note at −12 dB, then near the middle at +3 dB and near the end at 0 dB. A smooth spline joins the three points. Each click or drag in empty space adds one point.
2. Drag a point to move it. The point stays on its note, between its neighbours. Press **Escape** during a drag to cancel. Right-click a point to remove it.
3. For an exact edit, click a point, change **Position (%)** or its value and choose **Update point**. You can also choose **Remove point** here. To place a new point by number, use **Add point**.

![Blue dynamics with editable points over Sunday light on the sea, with lighter teal pitch bends and gold vibrato waves](../../screenshots/score-expression-dynamics.png)

If a curve has more than eight points, **Simplify** shows the point count before and after reduction. It keeps the ends and approximates the shape with up to eight points. Use **Undo** to restore the original. Existing straight segments keep their sound until you edit that curve. **Reset to automatic** clears just the chosen control on the selected note.

**Bend a pitch.** Choose **Pitch (ct)** and **Note**. The dashed line through each note is its original pitch. Place a point one key below the start, then another on the line to slide up a semitone (100 cents). Increase **Pitch zoom** for finer control. The teal line shows your adjustment and the gold wave adds a preview of vibrato. A dashed gold line marks the start of *day* within the first note. Both syllables share one curve.

![Teal pitch curves and gold vibrato waves aligned to the piano keys, with Sun and day sharing a G sharp](../../screenshots/score-expression-pitch.png)

**Add vibrato.** Choose **Vibrato**. Drag sideways to set the start and away from the centre of the note to increase depth. For a gentle entry, try **Delay (%)** of 26, **Rate (Hz)** of 5.5 and **Depth (ct)** of 38, then choose **Apply** beside the fields.

![Vibrato on the selected G4 with its delay, rate and depth below the piano roll](../../screenshots/score-expression-vibrato.png)

Click **Expression** to hide the curves or bring them back. **Draw** and **Select** return to editing notes. The voice adds its own pitch and pronunciation during rendering. Choose **Prepare vocals** and **Audition phrase** to hear the result.

When sharing a performance with phrase curves, use an Orchestron version that supports them on both computers. Older versions cannot open these edits, even if they support single-note splines.

Use **New take** to try another rendition. For a solo, listen for changes in pitch inflection and vocal tone. The notes and lyrics stay the same. Enter a previous **Take** number and choose **Prepare vocals** to reproduce that delivery, even after clearing the cache. Keep the Score, voice, renderer version and rendering environment unchanged. To preserve an older recording or move it between computers, transfer the prepared audio.

In Arrange, **Apply** commits the edited clip and **Cancel** restores the previous version. Use **Save Performance** to keep your work. You can save unfinished lyrics without a voice installed. Prepare vocals first to [transfer the selected audio](performance_import_export.md#transfer-singer-vocals) and play it even when the renderer is stopped.

The vocal editor appears only when the Score directly drives an instrument that uses the **Singer** opcode. If you collapse **Vocals**, choose **Show vocal editor** to reopen it. Moving the track to a piano or synth hides the vocal controls. **Vocal data stored** indicates that the pattern still holds your lyrics and vocal edits. Move the track back to Singer to edit them again and reuse matching audio.

### Play after a Singer change

In Arrange, you can keep unfinished variations in the pattern library. **Play** checks the Singer patterns used by the song. If you put an unfinished variation back in a clip, launch it in Live or preview it, [repair any missing lyrics](#repair-lyrics-after-editing-notes) before playing it. The warning gives the bar and beat within that pattern.

If a note or syllable is still too short to sing, the error names the track, pattern and word. Open that pattern and find the word in **Lyrics**. For `short_note`, lengthen the note or move the syllable boundary. For `short_syllable`, give the syllable more time for its sounds. In the vocal editor, click the error to select the affected note.

After changing the voice, choir size, tempo or notes, press **Play** once. If Orchestron needs time to prepare new audio, **Rendering vocals** appears over the workspace. Playback starts automatically when the vocals are ready.

The bar counts completed voice parts across all phrases. For example, four singers singing two phrases give eight parts. For a single part, the counter can stay at **0 / 1** until the phrase is ready. Use **Stop** if you no longer want playback to start.

![Rendering vocals with four of eight voice parts ready before playback](../../screenshots/singer-play-progress.png)

## Rehearse without a renderer

Prepare the parts one at a time. Play the whole arrangement, including the first consonant and last release, then save. [Export a full native ZIP](performance_import_export.md#transfer-singer-vocals) for the rehearsal computer. Open that copy and press **Play** before disconnecting. Preserve the tempo, notes and selected takes.

**Singer playback only** means this build can play matching recordings. On an editing installation, **Voice unavailable** means you can still hear saved takes, but a changed phrase needs its original voice. If you started Docker Compose from source for the first time, wait for the automatic CHiAKi download to finish, then choose **Refresh** in **Mix → Rack**. If the voice is still unavailable, check the version in the rack and follow the [installation and recovery steps](../../INSTALL.docker.md#private-singer-service).

![Four singers with their original voice version and installation steps in the rack](../../screenshots/singer-offline-rack.png)

## Choose a singing voice

Stop the instruments. In Arrange, open **Compact rack**, select the Singer assigned to your Score and click **Instrument controls**. The voice and choir settings open below the timeline. You can also find them on the instrument card in **Mix → Rack**.

![Solo Singer selected in the compact rack with the voice roster and eight singers in Hybrid mode below the timeline](../../screenshots/singer-arrange-controls.png)

Choose a name under **Solo voice** or **Voice roster** to keep that voice and version with the performance. The [private Docker build](../../INSTALL.docker.md#private-singer-service) and [paired release images](../../INSTALL.docker.md#published-images) offer Lenz Blair, Triton, Shirane Kan, Luther, Yura Sashoune and Mimosa AI alongside CHiAKi. Allow time for the first download. Return to **Vocals** and prepare the line again.

All six sing English and German and support pitch, dynamics and vibrato. These six voices skip Breathiness and Tension. [Check the singer count for each control](#choose-who-sings-a-curve) when mixing them with CHiAKi. For a mixed choir, choose **Add voice** and select up to four different voices. In Unison, set the singer count at least as high as the number of voices you want to hear.

## Prepare a choir

1. Stop the instruments and [open the voice settings](#choose-a-singing-voice) for the [Singer instance](../supplied/solo_singer.md) assigned to the Score. Set **Number of singers** from 1 to 32. Release the slider or confirm the number with Enter. In Unison, one singer uses the first voice.
2. Start with **Hybrid**. The rack estimates neural takes per phrase as you drag. Keep **Unison** for one melody or [choose a harmony](#generate-harmony-from-one-score). You can [vary the pitches and rhythm of one singer](#edit-one-singer) within each note. Use separate Scores for independent words, rests or entrances.
3. Return to **Vocals** and choose **Prepare vocals**. The progress bar counts completed members across phrases. **Requested** and **Ready** show the size of the section and the current complete take. **Cancel** stops preparation without selecting a partial choir.
4. Choose **Play edited Score** to hear the mixer and live **Stereo width** control. The phrase player auditions the dry stereo mix. Use **Save Performance** to keep the selected recording locally.

![German lyrics in Score with eight singers requested before choosing Prepare vocals](../../screenshots/singer-choir-score.png)

If a voice is unavailable, its matching saved recording can still play. Install that version to change the music, or explicitly choose a replacement and review pronunciation. A performance can use the same patch twice with different settings for a solo verse and a choral refrain.

## Generate harmony from one Score

1. Stop the instruments. In **Arrange → Compact rack**, select Solo Singer and open **Instrument controls**. You can also use **Mix → Rack**.
2. Choose **Harmony → Third above**. If you started with one singer, the count rises to two. The original melody stays in the first part. The second part sings the same syllables one third higher.
3. With **Diatonic → Follow Score**, try C and D in C major. The upper part sings E and F. To hear E and F♯ instead, choose **Fixed semitones** and set the second interval to **+4**.
4. Choose **Add voice** if you want a different singer for the upper part. Select a **Voice** on each part, then lower the second **Level** to bring the melody forward.
5. Return to **Vocals** and **Prepare vocals**, then play the Score. Your notes and lyrics stay editable. Once you edit a backing line, choose **Regenerate** to adapt its automatic notes to melody changes.

![Third above with Lenz Blair singing the melody and CHiAKi singing the upper part](../../screenshots/singer-harmony-duet.png)

For three parts, select **Three-part harmony**. Ten singers give you four on the melody, three above and three below. Lower **Number of singers** to two to hear one backing part, or one to hear only the melody. **Keep first** chooses which backing part returns first. Raising the count restores the other enabled parts and their edits. Choosing **Unison** explicitly turns off the backing lines. Use **Restore part** to bring each one back.

[See all harmony controls and choir modes](../supplied/solo_singer.md#choose-harmony-parts). A rack setting applies to every Score assigned to that instance. For a solo verse and a harmonized chorus, assign the same instrument twice and use a separate Score lane for each.

![Harmony controls in the compact arranger rack below the original notes](../../screenshots/singer-harmony-arrange.png)

## Edit harmony in the piano roll

1. Choose **Three-part harmony** in the Singer rack. In Score, draw a four-beat C4 and assign the word “home”. Open **Harmony** next to **Lyrics**. If you need more room, collapse **Vocals** or expand the editor.
2. Choose **Part 2** and click its note. Press **4** to split it into four equal lengths. Drag the notes to E4, F4, G4 and A4. Choose **Part 3**, split its note in two and set the pitches to G3 and A3. The melody still has one note. Each singer holds the vowel through their own pitch changes.
3. Click **Piano · phrase** to hear the lines together. **M** mutes a part and **S** isolates it for piano preview. The eye hides a line while keeping it audible. The triangle plays the selection. Click the square to stop.
4. Select F4 and click **Lock** to protect its pitch and both edges. Use **Apply** for the current arranger edit and save the performance. Open **Vocals** and choose **Prepare vocals** to hear the singers. Save again to keep the new recording.

![Four pitches above one held C4 and two below it. The locked F4 starts a quarter of the way through the note.](../../screenshots/singer-editable-harmony.png)

Editing a pitch changes only the selected notes. In this example, raising the last pitch to A4 leaves the preceding E4 in place. The dot marks a manual pitch. The dashed E4 is still automatic.

![The selected A4 and the unchanged automatic E4 in Part 2. Regenerate is above the piano roll.](../../screenshots/singer-regenerate.png)

Choose **Regenerate** to recalculate voice leading for the active backing parts in this pattern. Singer uses the current melody, harmony settings and reference. It keeps manual pitches, locks, subdivisions and individual singer edits. **Undo** reverses regeneration separately from your last pitch edit.

A provisional preview helps while you finish assigning lyrics. Finish the lyrics before freezing a line. You can preview pitches on the piano with the Singer renderer offline. To sing subdivisions, use matching versions of the app and the Singer renderer.

| To change | In Harmony |
| --- | --- |
| Pitch | Click a note. Drag vertically, type a MIDI number or press ↑ or ↓. Hold Shift with an arrow for an octave. Shift-click to select several notes in a part. If lines overlap, select the part above the roll. |
| Timing | Press **2**, **3** or **4** to split the selection. For a different division, click inside a note and choose **Split at cursor**. Drag the dark left edge of a later segment, holding Alt for finer control. You can also enter a fraction such as **1/3** in **Boundary**. The fraction always refers to the full melody note. |
| Fewer pitch changes | Shift-click adjacent segments of one note and choose **Merge** to keep the left pitch. **Remove subdivisions** returns the note to a single pitch. Unlock affected segments first. |
| Automatic pitches | A dot marks a manual pitch. **Reset to automatic** clears unlocked pitches in the selection and keeps the subdivisions. **Reset part** also removes unprotected boundaries. A diamond marks a lock. **Unlock** leaves a manual pitch. |
| Whole part | **Freeze part** locks the current pitches of that line in this pattern. New melody notes still receive automatic pitches. Use **Draw** or **Select** to return to melody editing. |

Moving or shortening the melody moves or scales the divisions. Manual pitches stay fixed when you repitch the melody. Clip transposition shifts the sounding pitches of all parts together. A warning can indicate crossed parts, a note outside the chord or a pitch outside a voice’s preferred range. Listen before deciding whether to change it. If two changes are too close together to sing, undo the last division or lengthen the melody note.

## Edit one singer

Try the four-beat “home” example above with twelve singers in three parts. The rack assigns four singers to each part. In **Score → Harmony**, expand **Part 2** with its triangle. Choose **Expand** in the editor header if the roll is too small.

1. Choose **Singer 3**, select the second pitch F4 and move it to A4. Only Singer 3 changes. Try changing F4 in **Shared part**. The other singers follow, while Singer 3 keeps A4.
2. Choose **Singer 4**. Select one of its notes and choose **Remove subdivisions**, then press **3**. Click the middle third and enter MIDI **71** for B4. The outside thirds inherit E4 and G4 from the shared line at their starts. The original word still has one vowel.
3. Choose **Singer and part** to see the shared line faintly behind the singer. **Compare on piano** plays both together. **S** isolates a singer for **Piano · phrase**. Use **M** to leave a singer out and the eye to hide notes. These controls affect the editor preview only.
4. Use **Apply**, then **Prepare vocals** to hear the full choir. Save the performance to keep the new recording.

![Singer 4 sings three pitches above one sustained C4. The middle B4 starts one third into the note. The faint shared line has four pitches.](../../screenshots/singer-individual-harmony.png)

A singer starts with the shared part’s pitches and timing. You can also select an individual melody singer, including a solo or Unison singer. Editing that singer leaves the original Score notes, lyrics and harmony reference intact.

| To change | What to do |
| --- | --- |
| Pitch only | Select the singer and drag, use the arrows or enter a MIDI pitch. **Inherit pitch** clears the override and keeps the current rhythm. |
| Rhythm | Split, merge or move an edge. This singer now owns the rhythm for this melody note. An inherited pitch follows the shared part at the start of the segment and holds until the singer’s next change. |
| Return to shared timing | **Follow part timing** keeps individual pitches at shared starts. It can discard changes between those starts. **Reset to part** removes the individual edits on the selected melody notes. |
| Protect the line | **Lock** protects a pitch and its edges. **Freeze singer** locks the current line throughout the pattern. Unlock protected notes before using **Reset singer**. |
| Share a variation | Select notes, choose **Copy to singers** and select the recipients. **Promote to shared part** applies the line to the backing part. These commands copy complete melody notes including subdivisions. |
| Edit the shared rhythm | Splitting a shared segment carries individual overrides into its children. When an edit would lose an override or move a locked edge, choose **Preserve individual timing** to keep that singer’s rhythm. |

Reduce the number of singers to six. Singers 3 and 4 in each part become inactive. Raise it to twelve to restore their edits. To keep a particular singer when reducing the choir, choose **Singer priority → Keep first** in the rack. This affects every pattern on the instrument. A singer’s number stays with their edits even when you change the voice model. When moving music to a different Singer, assign both the parts and individual singers explicitly.

## Follow a bassline or chords

Try four long bass notes C, A, F and G under a C major vocal melody of E, C, A and B. Singer can infer C major, A minor, F major and G major without a separate chord track.

1. Stop the instruments. Open Singer’s **Instrument controls** and choose **Three-part harmony**.
2. In **Reference track**, select another Score or melodic step sequencer. Singer selects its first pattern with playable notes, even on a muted track. Check **Reference pattern** and choose a different one if needed.
3. Choose **Interpret as → Bassline** to infer a chord from the lowest note, the melody and the vocal scale. Choose **Chords** to use the written chord tones. A single pitch in Chords mode uses the bass rule.
4. Try **Voice leading → Smooth**. Listen for smaller jumps in the backing parts. Switch to **Adaptive** to let the backing singers stay on a common note more often. Choose **No reference** to use voice leading with the vocal scale alone.
5. **Prepare vocals** again. Change a bass note and repeat to compare. For an edited harmony, choose **Regenerate** before preparing vocals again. To return to exact intervals, choose **No reference** and **Parallel**.

The guide starts at the beginning of each vocal pattern, repeats at its own length and follows its own beat rate. Choosing another clip or launching a different pad does not switch the guide. Singer reads the pattern itself, including edits, independently of the guide track’s clip placements and playback effects. Transposing the vocal clip moves the harmony with it.

Singer checks the guide at each vocal note attack. It holds the last chord through rests until the pattern repeats. Before the first guide note, it uses the vocal settings alone. A chord change in the middle of a long sung note takes effect at the next attack. For a busy bassline, try a simplified guide pattern with only the important notes.

### Change or remove a reference

One short note anywhere inside the pattern is enough. If you see **No playable notes**, stop the instruments and check **Reference pattern** in the rack. For example, **#1** can be empty even when a different pattern on the same track plays in Arrange. Choose the pattern containing the notes, or add a note with velocity above zero inside the selected pattern. Clearing the last note leaves your selection in place for editing or Undo.

![Singer flags an empty first pattern on a bass track](../../screenshots/singer-reference-empty.png)

Renaming or moving a track keeps the connection. Reordering named patterns also preserves the selected pattern. If you delete the track or pattern, **Undo** restores the link when the original item returns. Otherwise select another source or **No reference** in the rack. A missing or empty guide blocks new playback and CSD export while an active backing part still needs automatic pitches. A solo or fully frozen harmony can play without the guide. To keep the pitches and give up the reference, use **Freeze all parts** in each affected pattern, apply your edits, then choose **Detach frozen parts** in the rack. Review the list of patterns that still need pitches before trying again.

Moving a pattern to another Singer leaves its edits attached to the original lineup. In **Harmony**, choose a destination for each backing line and confirm **Assign edits to this Singer** to transfer them. Moving back to the original Singer without assigning them restores the original lines.

![Track removal warning for a bassline used by Singer](../../screenshots/singer-reference-removal.png)

## Edit Score notes

Double-click a Score pattern to open the piano roll. To make a short accent, draw a sixteenth note and drag either edge inward until the note fills half a grid cell. The opposite edge stays fixed. Increase **Time zoom** if the edge is hard to grab.

![Score editor with the second C3 and the selected F3 shortened to 1/32 on a sixteenth-note grid](../../screenshots/score-pattern-editor.png)

Select a Score clip and use **Remove track** to remove its track.

## Draw and edit notes

In the pattern editor, **Settings → Markov Generator** creates a single melodic line. By default it uses the edited pattern’s scale and grid. **Keep pitches** learns pitch transitions between successive onsets inside the pattern. **Keep durations** learns transitions between the notes’ original tick lengths. Notes starting together share an onset. A length of half a grid step appears as **1/2** in the duration graph. Choose the two phrase lengths, adjust any edge percentages, audition the take and choose **Use pattern**. Notes beyond the pattern end and the hidden tails of notes crossing it are preserved. One **Undo** restores the previous score. See the [generator controls](sequencer_tracks_and_steps.md#markov-generator).

The vertical keyboard stays on the left while the score scrolls. All 128 MIDI
pitches remain available. Coloured rows and keyboard markers show scale degrees;
notes outside the selected mode remain editable. Each pattern remembers its own
scale and mode. Changing these controls updates guidance without moving notes.

Press and hold a key on the vertical keyboard to try a pitch. Release it to stop. Focused keys also respond to Enter and Space. Collapsing the editor, leaving it or losing focus releases held keys.

- **With Singer**, you hear a piano immediately, even with no lyrics, voicebank or running engine. The browser plays the note directly, bypassing the mixer. Trying a pitch leaves your vocal takes untouched. Use **Play edited Score** when you want to hear the singing.
- **With other instruments**, you hear the connected instrument at velocity 100 through the device’s MIDI channel. The engine starts automatically if needed, without starting the score or arranger, and stays running until stopped. Releasing during startup cancels the pending note.

![Holding a highlighted key on the Score keyboard to check a Singer melody](../../screenshots/singer-piano-preview.png)

- **Insert a note or chord.** Drag a [Scratchpad](piano_rolls.md#keyboard-scratchpad) badge horizontally to preview the snapped start. All captured pitches keep their octaves and velocity, regardless of the row you point at. Each new note lasts one grid step. Notes already present at the same pitch, start and duration are skipped. The new notes are selected together.
- **Collect a melody:** double-click a key to append a quarter note at velocity 100 to the edited pattern. Start at zero if empty, otherwise exactly after the latest note end, including hidden notes. Subdivision is ignored: a quarter occupies one local beat in /4 or two in /8. Pattern length stays fixed; increase it first if the whole note will not fit. Each insertion is one Undo action and selects and reveals the new note. Insertion works without audio. Collect pitches, then arrange their rhythm and duration.
- **Draw** a note by dragging in empty space. Drag the note to move it. Drawing and moving snap to the selected subdivision. When you drag either edge to resize a note, you can shorten it to 1/32 even on a coarser grid. Changing subdivision leaves existing notes in place.
- **Select:** drag a rectangle around notes. Cmd/Ctrl-click adds or removes a note from the selection; dragging selected notes moves them together.
- **Copy / Paste:** copy selected notes and paste them at the last clicked score position. In Live, you can also paste between physical pads on the same device.
- **Note properties:** right-click a note, or select it and press **Shift+F10**. Set velocity or add a chord from **In scale** or **Out of scale**. Added tones inherit the root's start, duration and velocity, and remain independently editable. Identical pitch/start/duration combinations are not added again.
- Pinch or hold **Ctrl** and turn the wheel over the piano roll to change **Time zoom** around the pointer. The piano keys stay the same height. Turn the wheel alone to scroll through pitches. Use **Pitch zoom** to change the key height or **Fit score** to see the full timeline. The white playhead follows audible time on the sounding pattern, independently of editing another pattern.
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
