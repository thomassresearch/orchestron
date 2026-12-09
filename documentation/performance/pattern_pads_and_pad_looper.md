# Patterns and Reusable Phrases

**Navigation:** [Up](performance.md) | [Previous](multitrack_arranger.md) | [Next](sequencer_timing.md)

A pattern holds the musical content for one track. A clip places that content on the song timeline. The same pattern can appear in several clips, so you can reuse a phrase and choose whether an edit affects one occurrence or all linked occurrences.

## Create and reuse patterns

1. Stop the instruments and choose **Add track…** below the [arranger timeline](multitrack_arranger.md).
2. Choose the track type and destination, click **Add track** and double-click its first pattern to edit.
3. For another clip, double-click empty track space or use the track's **+**. If you used **Add track** in an instrument header, the track starts empty, so use this step for its first clip too.
4. Open the clip's **+** or **Add content** and choose **New pattern**, then double-click the pattern to edit it.

Use **Adopt linked** in the content picker to reuse a saved definition. **Create variation** inserts an independent copy. Removing an occurrence from the timeline keeps its definition available for reuse.

Melodic patterns hold notes, chords, holds, strums and timing offsets. Drummer patterns hold hits, velocities, ratchets and ramps for each row. Score patterns hold notes with independent starts and durations. Controller patterns retain curves and step values. Arpeggiator patterns hold rhythm, expression, harmony and random-seed settings.

Pattern duration and clip duration are independent. Trimming a clip hides content without deleting it; **Fit clip to content** explicitly matches the window to the content. Meter, subdivision and playback speed belong to the track, while tempo is shared across the performance.

## Groups and supergroups

Expand a track to see the patterns and rests inside its clips. Click one content header, then Shift-click another or use Shift+Left/Right to select adjacent content. Choose **Group** and name the phrase. Patterns and rests form a group. Selecting two or more groups creates a supergroup.

Groups and supergroups are reusable definitions. **Ungroup** opens one level and retains the definition. Use the content picker to insert saved phrases into another clip on the track. See [Assemble content directly on the timeline](multitrack_arranger.md#assemble-content-directly-on-the-timeline) for selection across repetitions, rests, movement and duplication.

![Grouped repetitions inside a clip](../../screenshots/clip-arranger-repetition-grouping.png)

## Edit and save

Double-click a pattern to open its editor. The breadcrumb shows which occurrence you opened. Double-click a group or supergroup to work on the phrases inside it.

Edits to a shared pattern affect every linked use. The **Shared content** button in the editor toolbar shows the number of linked uses. Open it to see how many clips are affected and choose **Create variation here** to give one placement its own pattern. To switch back, open **Editing this occurrence only** and choose **Edit linked pattern**. Your note edits stay in the draft. Press Escape to close the choices without changing scope. To give several bars the same new pattern, Shift-select them and choose **Create variation for selection**. You can apply a variation immediately and edit its notes later. **Undo** restores the original links.

![Choosing linked or local scope for a repeated pattern](../../screenshots/arranger-pattern-scope.png)

Press **Play** to hear your pattern at its place in the song. If the song is already playing, edit notes, drum hits, arpeggiator settings or controller values as it runs. You can select another track or edit a second pattern and still hear both drafts. A local variation sounds only at the chosen occurrence. A linked edit sounds at every use.

**Close editor** keeps your draft. Choose **Undo** to reverse one change or use the arranger’s **Cancel** to discard all pending edits across tracks. Playback returns to the last applied arrangement at the current playhead.

Choose **Apply** to keep all pending edits together. You can then use **Save Performance** to update the library copy. Apply changes before exporting. Drafts survive view switches but are lost on browser reload. If **New**, **Load** or **Import** asks you to discard drafts, choose **Cancel** in that dialog to continue editing.

## Audition a phrase

Use **Play edit** to hear a draft and **Stop edit** to return to the song. Audition does not save your work. See [Play and jam](multitrack_arranger.md#play-and-jam) for how previews interact with song playback, looping and arpeggiator input.

## Transpose reusable content

Use the arranger's transposition controls to change pitch without rewriting notes. Shared repetition settings and local placement offsets can combine. Review the affected occurrences before saving. See [Transpose clips without changing notes](multitrack_arranger.md#transpose-clips-without-changing-notes).

**Navigation:** [Up](performance.md) | [Previous](multitrack_arranger.md) | [Next](sequencer_timing.md)
