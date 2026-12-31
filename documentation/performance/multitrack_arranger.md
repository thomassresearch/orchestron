# Multitrack Arranger

**Navigation:** [Up](performance.md) | [Previous](midi_controllers.md) | [Next](pattern_pads_and_pad_looper.md)

Open **Perform → Arrange**. The multitrack arranger brings melodic, Score, drummer, controller and arpeggiator tracks onto one timeline. Clips set where content plays; reusable patterns, groups and supergroups hold the music.

**New** starts an empty arrangement with one piano keyboard. Stop the engine and choose **+ Add track…** below the timeline. Choose **Melodic**, **Score** or **Drummer** and a **Destination**. The selected instrument group is the default when available. Choose **Add Instrument…** to browse the library. Confirm with **Add track** to create the first clip and pattern, or **Cancel** to leave the rack and song unchanged. Double-click the pattern to edit it.

![Choosing a Score track and its destination](../../screenshots/arranger-track-channels.png)

An **instrument group** shows its name and MIDI input channel once above its tracks. To play one track through a different sound, click the two arrows **⇄** beside **Solo** and choose an instrument from **Move to…**. The track and all its clips move together. The destination opens automatically. Other tracks, automation and rack channels stay where they are. **Undo** reverses the move.

![Moving Piano chords to Strings while leaving the melody on Studio Piano](../../screenshots/arranger-move-track.png)

Choose **Unassign instrument** to keep the track silent, even if another instrument takes its old channel. You can also choose **Unassigned (silent)** when creating a track. Use **Assign instrument…** to reconnect it. For channel-based routing, choose **MIDI Channel** there and pick a free channel. A track routed by channel follows whatever instrument takes that channel.

To change the MIDI input for the whole group, choose **⋮ → Change MIDI channel…** in the group header. Choose a free channel. All tracks and instrument automation follow the instrument. You can also change the channel in the rack. Stop the engine before changing routing.

Each [arpeggiator](arpeggiators.md) has separate **IN** and **OUT** menus. Use **Add chord lane** to create a Melodic or Score part beneath it. To send an existing part to the arpeggiator, choose **Move to… → ARP · Arpeggiator 1 · CH05**, for example. Drummer tracks go directly to instruments.

![ARP input, target instrument and associated chord lanes](../../screenshots/arranger-arp-routing.png)

### Layer tracks on one instrument

Choose **+ Add track** in an instrument group and pick Melodic, Score, Drummer or Controller. The group supplies the destination. This shortcut creates an empty timeline. Double-click empty space or use the track’s **+** to create a clip. Each track has its own timing, editor, Mute, Solo and audition.

![Studio Piano with one MIDI input channel, overlapping melody and Score clips, and two automation curves](../../screenshots/arranger-parallel-instrument-lanes.png)

To keep an effect pattern beside the notes, choose **+ Add track → Controller** in the instrument header. Set **CC** on the track. It sends only on the instrument’s MIDI channel and follows channel changes. Set the insert to listen on that channel and CC. See [Controller sequencers](controller_sequencers.md#adding--removing-controller-sequencers) for examples.

![Studio Piano on channel 6 with a Score track and a filter cutoff curve on CC20](../../screenshots/arranger-instrument-controller.png)

Choose **Collapse all** beside the zoom controls to see one narrow row per instrument. The cyan line shows where any track has a musical clip. Overlapping clips form a single line. Gaps show where there are no clips. A thinner violet line shows automation, including curves hidden by the **Automation** button. Dim sections indicate muted clips or lanes. An amber pencil marks pending edits.

Click an instrument name, its arrow or the compact timeline to open that instrument. **Alt/Option-click** the name or arrow to open just that instrument and fold the others. Choose **Expand all** to reopen every instrument. Your track detail and automation choices are preserved. Standalone tracks and arpeggiators keep their own view.

![Studio Piano collapsed above an open Strings track, with separate lines for music and automation](../../screenshots/arranger-folded-instruments.png)

Folding keeps playback and the open editor running. To move a clip to a folded instrument, hold it over the compact row briefly, then drop it on a compatible track.

Clips on different lanes can play at the same time through the same mixer strip. When two lanes hold the same pitch, it stays held until both release it. Drag a clip vertically between compatible lanes to keep its start beat, including between instruments. The receiving instrument plays it. Hold Alt/Option to copy.

With the engine stopped, select a child lane and choose **Remove track**. Undo restores its sequencer, clips and routing. Removing the last lane leaves the instrument row available. Changing the instrument’s rack channel carries its lanes along. If you use **Remove instrument** in the rack, its lanes show **Unassigned instrument** and stay silent until you choose **Assign instrument** on their shared header. This reconnects the whole group. Curves without a matching MIDI-mapped controller stay suspended.

To delete the entire row, stop the engine and right-click the instrument header or focus it and press **Shift+F10**. Choose **Delete instrument group**. If no other track uses the instrument, the rack instance is removed. The library instrument stays available.

If an ARP or another track uses the instrument, the row disappears while the rack instance, mixer settings and routing stay in place. The ARP keeps its **OUT** selection and all its chord lanes. The row stays hidden when you reopen the performance. To show it again, assign a Melodic, Score or Drummer track to the instrument.

![Studio Piano remains selected under ARP OUT after its separate instrument row was deleted](../../screenshots/arranger-shared-arp-target.png)

An empty row disappears immediately. If the row has any tracks, even without clips, confirm to delete all its tracks, clips and automation, including hidden curves. Choose **Cancel** or press **Escape** to keep everything.

With the engine stopped, choose **Undo** once to restore the entire row, including its rack settings, routing and automation. This works for empty rows too. Earlier edits remain available in the arranger history. **Redo** removes the row again. If another instrument now uses the original MIDI channel, free that channel before retrying **Undo**.

![Delete instrument group on the Studio Piano header above two tracks](../../screenshots/arranger-delete-instrument.png)

Click the pencil beside a track title to rename it. Enter a name such as **Bassline** and press **Enter** to save, or **Escape** to cancel. The device uses the same name throughout the performance.

![Arranger track renamed Bassline with its pencil button](../../screenshots/arranger-track-name.png)

Click a track name to see the patterns and groups inside its clips. A faint cyan band extends from the track name across the timeline. Click another track name to move the highlight there, or click the expanded track name again to collapse it and clear the highlight.

![A faint cyan band across the expanded track header and timeline](../../screenshots/arranger-expanded-track.png)

Click **Controllers** in the instrument header to adjust its rack controls and insert effects in the lower panel. You can open it even before adding a musical lane. Standalone tracks have their own Controllers button when their destination provides controls. Choose **Back to editor** to resume editing your pattern, or **Close** if you opened controls from the timeline. On a very short screen the panel can occupy the working area.

![The Studio Piano header opens its Tone and Pedal controls below the arrangement.](../../screenshots/perform-arrange-instrument-controls.png)

Open **?** at the top right of the arranger for help in your selected language. Start with **Create a track and clip**, or choose a topic such as **Apply and undo edits** or **Patterns and variations**. On a wide screen, the topic list stays beside the instructions. With the list focused, use the Up and Down arrows to switch topics. On a narrow screen, pick a topic from the menu above the text. Close help with **Close**, Escape or a click outside the dialog.

![The arranger help with Move and trim clips selected beside the instructions](../../screenshots/clip-arranger-integrated-help.png)

## Arrange fixed windows

Right-click a clip header, pick **Clip colour**, then choose **Apply colour**. The same colour lightly tints the background behind the clip contents. Select several clips first to colour them together. Patterns, groups and supergroups keep their own colours. Choose **Reset** to restore the default outline and background. The arranger’s **Apply** and **Undo** controls include outline changes.

![Clip outline colour and controls in the arranger context menu](../../screenshots/arranger-clip-outline.png)

Click or right-click a clip header to select its whole window. The continuous outer outline shows the target. Right-click anywhere inside the window and choose **Duplicate clip** or **Delete clip**. The copy takes the first later gap on the same track that fits its length, extending Song end when needed. Its crop, loop settings and transposition travel with it, and its patterns stay linked. Deleting a window leaves a gap and preserves trailing silence.

To move a single clip to another track of the same sequencer type, drag its header onto free space in that track. Drag straight up or down to keep the start beat. Drag diagonally to shift the start in quarter-master-beat steps. The outline previews the drop. A red outline explains a blocked drop. Release to move the clip, or press Escape to cancel. One **Undo** returns it to its original track and beat.

The destination track plays the clip with its own instrument. Patterns and groups used by the moved clip become independent of the source track. Score tracks can use different grids and beat rates when the notes and pattern lengths can be represented exactly. Other sequencers use the same timing, drum-key and controller checks as [Copy clips](#copy-clips-between-versions).

![A Score clip being dragged vertically onto the second Score track at the same start beat](../../screenshots/arranger-cross-track-move.png)

Hold **Option** (Mac) or **Alt** (Windows/Linux) before dragging a clip header to copy it into free space. A vertical drop onto a compatible track keeps the start beat. The plus sign on the preview marks the copy. On the same track, the two clips share their patterns. On another track, the copy has independent patterns and uses the destination instrument. One **Undo** removes the copy.

![Copy preview on the destination Score track with the original clip visible above](../../screenshots/arranger-drag-copy.png)

To select whole clips across tracks, drag in any direction from the arranger background. You can start on an instrument name, in its header row, in a gap between clips, or below the last track. Hold the mouse near or beyond the bottom edge to scroll down through more lanes. Hold near the top edge to scroll back up. Every clip the rectangle touches gets a cyan outline. Release the mouse to keep the selection, or press Escape while dragging to cancel.

- Drag any selected clip header left or right to move the clips together. Each clip keeps its track and its spacing from the others.
- Hold **Option** (Mac) or **Alt** (Windows/Linux) before dragging a selected header to copy the whole selection. Each copy stays on its original track and shares its patterns. Gaps between copies can contain other clips. If any copy would overlap a clip, the entire drop is blocked. One **Undo** removes the copies together.
- Drag the left or right outer edge of a selected clip to resize the same edge on every selected clip by the same number of beats. Zoom in if the handles are hidden. If an edit would overlap clips on a track or produce an invalid length or source offset, the whole selection stays in place.
- Press **Delete** or **Backspace**, or right-click a selected clip and choose **Delete selected clips**. The clips leave gaps on their tracks. One **Undo** reverses the whole gesture.

![A rectangle starting in the instrument header row selects six clips across three tracks](../../screenshots/arranger-rectangle-selection.png)

![A rectangle extended to a lower lane by holding the mouse below the track window](../../screenshots/arranger-rectangle-scroll.png)

![Six copy previews in the free spaces on three tracks](../../screenshots/arranger-selection-copy.png)

<!-- pagebreak -->

### Named clip groups

Select two or more whole clips across tracks, right-click a selected clip and choose **Group clips**. A clip can belong to several groups. Click the pencil beside **Clip Group**, enter a name and press **Enter**. **Escape** cancels the rename. Groups can share a name.

Each outline spans its members from the earliest start to the latest end and across their rows. Overlapping groups have contrasting outlines, separate strokes along shared edges and stacked labels where needed. Hover over a label or focus it with the keyboard to highlight its member clips. Gaps and other clips can lie inside the box. Collapsed automation appears at its instrument header.

As you scroll horizontally, group labels and their pencils slide behind the fixed track headers. Scroll back to the start of a group to see its full name and rename it.

![Fixed track headers with the first group scrolled partly out of view and Variation labels visible on four lanes](../../screenshots/arranger-group-scroll.png)

Drag a group label to move its members along their lanes. With the label focused, Left/Right moves them by a quarter master beat. A shared clip moves once and every group containing it follows its new position. Other clips stay in place. A collision on any member lane, including hidden automation, blocks the whole move.

Hold **Option/Alt** while dragging the label to copy the group's placements. Every group whose members were all copied gets a new label and outline. If two copied groups share a clip, they share its new placement too. Copies on their original lanes share the original patterns.

If the copy looks adjacent but the preview turns red, check the overlap shown on the blocking lane. The message names the track and clip and gives the overlap in master beats. Hidden automation can also block the drop. Choose **Automation** to reveal its lane.

For example, a four-bar group in 4/4 starts at **5.1**. Its Cutoff clip extends **0.01776** master beats past **9.1**. To end it exactly at **9.1**, click the Cutoff clip header and set **Length · master beats** to **16** in the Inspector. Press Tab, then Option/Alt-drag the group label again. Trimming the window preserves the underlying [automation curve](instrument_automation.md#edit-a-slow-curve-inside-its-clip).

![A red marker at 9.1 shows where the copy overlaps the Cutoff clip by 0.01776 master beats](../../screenshots/arranger-group-overlap.png)

Drag a clip’s own name to move it individually. Splitting it gives both pieces all its memberships. Merging requires the selected clips to belong to exactly the same groups. Right-click a label and choose **Ungroup clips** to remove that group. Deleting a clip removes it from every group. A group dissolves when fewer than two members remain. Group edits support **Apply**, **Cancel**, **Undo** and **Redo**.

![Overlapping clip groups with stacked labels, separate outlines and the two Pulse members highlighted](../../screenshots/arranger-named-clip-groups.png)

### Merge and split clips

To **merge clips**, click the first clip header, then Shift-click the last header on the same track. Every clip between the two is selected, in either direction. Right-click any selected header and choose **Merge clips**. The merged window takes the first clip’s name and spans the entire selection. Gaps become rests. Patterns keep their links, and cropped or looping passages keep their source timing and transposition.

![Three clip headers selected on the Warm Lead track, with Merge clips open](../../screenshots/arranger-merge-clips.png)

To **split a clip**, right-click its header and choose **Split clip…**. Click inside the clip or drag the scissors to place the vertical line. Left and Right move it by a quarter of a master beat. Choose **Cut** or press Enter to create two clips. **Cancel** or Escape dismisses the scissors. A held note plays through the cut while the halves remain adjacent and their source timing and content match. Undo reverses a confirmed merge or cut. After arranger **Apply**, Undo restores the complete saved batch.

![A vertical cut marker with its scissors handle, beat position, Cut and Cancel controls](../../screenshots/arranger-split-clip.png)

Click a pattern or group to select its content. Shift-click extends the selection. Right-click within that range to act on those items together. With the target focused, Shift+F10 opens its menu and Delete removes it. Drag the header to move the window, drag its edges to trim it, or enter precise values in the Inspector. Double-click the header to edit the content at that position. Double-click empty lane space to create a four-beat clip on the quarter-beat snap. The track **+** appends one.

To extend a clip beyond **Song end**, drag its right trim handle toward the right edge of the visible timeline and keep holding it. The timeline slides left beneath the pointer. Move closer to the edge to scroll faster, up to one master measure per second. Move back toward the center to stop scrolling, or release to set the new length.

![Extending a clip while the timeline scrolls](../../screenshots/arranger-extend-song.png)

To move a whole clip across several measures, drag its header and hold the pointer near either edge of the visible timeline. Use the edge beside the track names to scroll toward the start, or the right edge to scroll toward and beyond Song end. At either edge the timeline scrolls by one master measure per second. Drag farther past the edge to speed up to ten measures per second. Bring the pointer back toward the edge for precise placement. Release to place the clip at the previewed position.

![Moving the Warm Lead clip beyond its original position](../../screenshots/arranger-move-scroll.png)

When a clip looks narrow at your current zoom, the hand cursor covers the whole window. Drag from either edge, the header or the preview to move the clip. Inside a wider clip, you can grab a narrow pattern to move that occurrence. Zoom in to reveal the trim handles, **+** and **↕** as each item gains enough room. You can also press Tab to reveal a control, then use Enter or Space for a button or Left/Right for a resize handle.

![A short melodic clip moved in the full-song overview, with its former position hatched](../../screenshots/arranger-overview-drag.png)

Trimming a clip hides content. Extending its window reveals retained placements, followed by silence. **Fit clip to content** fits the window to the available phrase.

### Repeat a pattern or phrase

Expand the track and drag the repeat handle on a pattern, group or supergroup to the right. Each step adds another linked placement. For an exact count, select the content and choose **Repeat…**. Enter **4** for the original plus three repeats. Shift-select consecutive items to repeat a phrase with its internal rests. The clip and song grow as needed, up to the next occupied position.

Choose **Fill to clip end** to fill the current window. A partial final placement is cropped at the clip edge. One **Undo** reverses the gesture. Groups and supergroups can hold up to 256 direct items. For longer runs, place the phrase in its own clip and repeat it there.

For a four-bar bass ending, double-click any bar to edit the shared notes. To vary the last three bars, click the second, Shift-click the fourth, and choose **Create variation for selection**. Those bars now share one new bass pattern. For one bar, choose **Create variation here**. Click the arranger’s **Apply** to commit the edits together.

![Three bass placements selected with the range variation command in their context menu](../../screenshots/arranger-linked-placements.png)

To detach a copied section, select its clip headers or right-click its named clip group and choose **Make selected clips independent**. The section gets its own patterns, groups, supergroups and pitch profiles. Repeated uses inside it remain linked to each other. A variation of a single group gives that group its own child order and keeps the links to its child patterns.

![Expanded clip hierarchy and contextual supergroup editor](../../screenshots/clip-arranger-nested.png)

Open **Content** for the selected clip to adopt existing definitions, create a new pattern, add a rest, reorder children, or select adjacent children for Group/Supergroup. Grouping retains reusable definitions. Ungroup opens one level. Removing an occurrence retains its definition. Groups and supergroups have their own contextual child editor.

Drag across the ruler to select a passage, then right-click the highlighted range. Under **Affected tracks**, choose **All tracks** or one named track. **Copy section** captures the exact range, including silence and the portion of each clip between the boundaries. **Close time** removes the range from the affected tracks and shifts later material earlier after you confirm. With the range focused, Enter or Space also opens these commands.

![Selected ruler range with Copy section and Close time on one track](../../screenshots/arranger-ruler-range-menu.png)

To insert time at the playhead, hover over the vertical line until it highlights, then right-click. You can also click its triangular handle on the ruler. Enter the length in master beats and choose **Insert time**. **All tracks** is selected by default. Clear it to affect just the track where you opened the menu, or the selected track when using the ruler handle.

![Insert time at the playhead with a two-beat duration](../../screenshots/arranger-playhead-insert.png)

Pasting, inserting or closing time stages the result on the timeline. The track-order arrows also stage their changes. Adding or removing a track and generating automation set up devices immediately. If pending edits involve a track you want to remove, use the arranger’s **Apply** or **Cancel** first.

When you edit a pattern or clip, an amber border highlights the **Undo / Redo / Apply / Cancel** strip in the arranger toolbar. **Apply** fills with amber when you can commit the edits.

Amber edges and edit marks identify pending changes, including on collapsed tracks. A plus marks a new clip. Hatching shows the former position of a moved or deleted window. Open the change count beside **Apply** to review affected tracks and clips, including linked uses outside the viewport.

Arrange **Play** previews valid edits together. You can edit a copy, move it, close its editor and continue on another track. **Undo** and **Redo** step through gestures across tracks and editors. While typing, the keyboard shortcut edits the text. Elsewhere use Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z.

**Apply** commits the complete batch. One Undo then restores the previous arrangement. **Cancel** restores it at the current transport position and preserves its Undo/Redo history. Undoing every pending gesture leaves Redo available until you cancel. A collision keeps the draft available for correction. **Save Performance** writes the committed arrangement to the library. Autosave and export also use committed data. Up to 25 saved edits survive reload and native bundle import.

![An unapplied song end change with Apply highlighted and Save Performance disabled](../../screenshots/performance-apply-pending.png)

## Copy clips between versions

Open the performance or version you want to edit. In **Project → History**, choose **Browse clips** beside the take that contains the music. Under **Clip groups**, check a group by name to select all its clips across tracks, then choose **Copy clips**. The beat beside the name marks its start in the source version. You can also select individual clips. You can browse any branch while keeping your current edits open. To copy from the timeline instead, select clip headers, then right-click a selected header and choose **Copy clips**.

![Verse Variant 1 selected in Acoustic chorus, with two clips copied for Live mix](../../screenshots/checkpoint-clip-browser.png)

Close the Project menu and click the ruler at the destination beat. Right-click the vertical playhead or click its triangular handle to open the paste commands. The clips keep their spacing, crops, loops and transposition. You can paste the same clipboard contents again at another beat. **Copy clips** preserves each complete group in the selection, including when copying from a saved version. A partially selected group contributes its selected clips. **Copy section** on the ruler also preserves every group whose complete windows fit inside the chosen time range and tracks. Right-click a group label and choose **Copy clips** to capture all its members.

- **Paste clips** places the selected windows into free space. A collision leaves your draft available to edit.
- **Paste and insert** opens time for the whole copied span on the destination tracks.
- **Paste and overwrite** replaces that span on those tracks, including gaps between copied clips.

![Playhead menu with a copied section ready to insert or overwrite](../../screenshots/arranger-playhead-paste.png)

On the original track in the open arrangement, copies share their patterns by default. Clear **Link patterns on the original track** for independent copies. Copies from a checkpoint or another track receive independent definitions. If the verse and chorus you copy use the same pattern, both pasted clips share one new copy of that pattern.

**Destination track** initially matches each original track. Choose another track of the same device type if the original has been removed or you want another instrument to play the part. Each source needs its own destination. Beat length and step subdivision must match. Drum hits map by key. Controller modes and assignments must be compatible. The destination supplies the sound, mix and tempo.

Use arranger **Play** to hear the result, **Undo** to reverse the paste or **Apply** to commit your pending edits. **Save Version** then creates a child of the loaded checkpoint. You can also copy whole clips first and load another version of the same performance before pasting. Loading a different performance clears the clipboard.

## Reuse music across performances

**Song Materials** keeps several editable ideas in one library on this installation. It survives project changes and restarts. Try collecting a bassline and a drum part together so that their pauses and accents stay aligned.

1. Right-click selected clip headers or a group label and choose **Add to Song Materials**. For a passage with leading or trailing silence, drag across the ruler, open the range menu and choose the same command. You can also select clips in **Project → History → Browse clips** without loading that version.
2. Give the idea a name. Add comma-separated tags and notes to help you find it later. The selection includes your displayed edits. Collecting leaves the source open and unchanged.
3. Review the instruments and **Related tracks**. Select the controller lanes that make the sound move. A star suggests a match. Check start and release events near the boundaries. Clear **Keep private inserts** to leave out the strip’s insert chain, or select **Patterns only** to leave all sounds behind.
4. Choose **Save**. Open another song and click **Song Materials** in Arrange. Search by name, tag, source or instrument. Choose **Edit → Delete** to remove an entry. Check its name and choose **Delete** to confirm. **Cancel** or **Escape** returns to the editor. Previously inserted music stays in the song.

![Song Materials confirmation with Cancel and Delete buttons](../../screenshots/song-materials-delete.png)

Select **?** in the **Song Materials** header to open help in your interface language. Press **Esc** to return to the panel.

![Song Materials help in Arrange](../../screenshots/song-materials-help.png)

![Saving an eight-beat bass clip with tags and notes](../../screenshots/song-materials-collect.png)

### Listen before inserting

Press **Play** beside a name to hear the captured instruments, private effects and selected control tracks. A white line follows playback across the little track diagrams. Choose another card to switch sounds. **Stop** or closing Song Materials ends the preview. When a passage finishes, effects have two seconds to fade.

Choose **Original tempo** or **Performance tempo** to try the idea at the open song’s BPM. **Loop** repeats the whole selection, including rests. Changing either setting restarts the preview. The speaker slider changes only the preview volume. If your song is playing, you hear both independently. The preview starts immediately on its own beat and leaves the song’s playhead, rack, unsaved edits and Undo history alone.

**Patterns only** and controller-only entries need a playable sound and note track before you can hear them. For a gated sound, collect the controller tracks that open the gate.

### Insert a material

Stop the engine and apply or cancel any pending destination edits. Drag a card to the desired beat or seek there and choose **Insert at playhead**. The review shows the start in quarter beats from the beginning of the song. The destination sets the tempo.

![Looping a saved bass part in Song Materials](../../screenshots/song-materials-library.png)

| Sound choice | What to expect |
| --- | --- |
| **Original sound** | Reuse matching instruments and settings or add a separate copy. The destination Master and any shared effects can change what you hear. |
| **Adapt to performance** | Prefer the matching instrument already in the rack, even with different settings. Use its menu to choose a particular sound. |
| **Patterns only** | Choose existing compatible tracks. No instruments or effects are added. |

**Place** needs free space. Choose **New** for another lane, **Insert time** to move later music on the mapped tracks or **Overwrite** to replace the whole span, including rests. Review the channel numbers and any excluded routes. An explicit instrument choice uses that strip’s existing settings. Selecting **New** beside the instrument creates a separate instance. Selecting it beside the track creates another part.

![Reviewing a separate bass instance on MIDI channel 2](../../screenshots/song-materials-insert.png)

If a controller track shares a channel and CC with a rack control, a fixed `midictrl` input or [mixer automation](audio_mixer_and_routing.md#automate-a-fader-pan-or-send), review the affected instruments and mixer controls. Check **Use shared MIDI controls** only if you want them to respond together.

For example, **Master · Gain · 16/23** means the new fade will change the level of everything routed through Master. To keep the mix level steady, close the dialog and change the CC assignment before inserting the part.

![Song Materials asking for confirmation before a fade controls Master gain on channel 16, CC 23](../../screenshots/song-materials-mixer-cc.png)

For a [Trance Gate](../instrument_design/trance_gate.md) part, check the active direct and LFO inputs. A second instance can still respond to the same channel and CC. Confirm shared control only if both parts should respond together. For independent rhythms, set different addresses and update the controlling lanes in the source before collecting. The sweep uses seconds and Hz, so its feel may change at a different tempo.

Choose **Insert** and play the song. The new clips are independent of the library and source. Repeated uses of a pattern within the same insertion still share it. Stop playback and use **Undo** once to reverse the entire insertion. **Redo** restores it. New library instrument definitions remain available. **Save Performance** saves the resulting song separately.

## Mute part of a clip

Right-click a pattern, group or supergroup and choose **Mute**. You can also focus its name and press **Shift+F10**. The music falls silent for that span, and everything after it stays on the same beat. Grey diagonal stripes and a crossed-out speaker mark the muted content. You can still see and edit the notes.

![The muted first group and its Unmute command beside a linked group that still plays](../../screenshots/arranger-content-mute.png)

Expand the track to see which group or supergroup carries the speaker symbol. Right-click its name and choose **Unmute**. Any patterns you muted individually stay silent. If the arranger asks about shared content, choose **Only this occurrence** to leave other uses unchanged.

Use arranger **Play** to compare the result, **Cancel** to discard the draft or **Apply** to keep it. Unlike temporary lane mute, saved content mutes are part of the performance and its exports.

## Temporary lane mute and solo

Use **Mute** to silence a track or **Solo** to hear it on its own. These controls leave the track's clock and place in the song unchanged. Soloing a musical lane also plays its instrument’s automation. Sibling notes stay silent unless you solo them too. Several lanes can be soloed together. Muting a curve silences it even when its instrument has a soloed lane. Drum rows are controlled together.

Track Mute/Solo is separate from the mixer, so tracks sharing an instrument can be controlled independently. Existing notes release normally. A muted controller track sends no new values; its target keeps the last value received. Soloing an arpeggiator also keeps its required input tracks active.

These controls are temporary: they are excluded from saved performances and exports and reset when a performance is loaded, imported or replaced.

## Instrument automation

Choose **Add controller lanes** in the instrument header to select individual mapped controls and fixed `midictrl` CCs. Start with empty lanes or four-beat curves, or select a musical clip first to match its duration. **Automation** shows or hides the resulting lanes. Edit song-length curves directly inside expanded clips, with at most ten points. MIDI channel and CC follow the rack instrument. See [Instrument automation clips](instrument_automation.md) for generation, duration, split/merge and suspended-target behavior.

## Edit a pattern

For a new Score track, double-click its first clip to open the **Score sequencer**. In a later empty clip, use its inline **+** and choose **New pattern**. Hold its
piano keys to audition pitches or double-click them to append quarter notes.
See the [Score pattern walkthrough](score_sequencers.md#create-a-score-pattern-in-the-clip-arranger).

Double-click a pattern name or its note preview to open the editor. You can also focus the name and press Enter. The editor toolbar shows the pattern, loop pass and edit scope beside **Play edit**. The notes, drum cells or curve are immediately below. Click the scope or **Settings** to change the scope, rename the pattern or adjust track settings. You can edit notes/chords/holds/strums, sparse score notes, drum velocities/ratchets, controller curves, steps and gates, and arpeggiator parameters/presets. Lane-wide timing, routing and instrument settings affect the whole track.

Press **Play** to hear musical edits at their position in the arrangement. You can keep editing while it plays or switch tracks to hear the result in context.

On a Score track connected to [Singer](score_sequencers.md#sing-a-melody), look below the notes in each pattern to check the lyrics. Each word starts at its first syllable, even when two words share a note. In *Going on a walk*, **Going** spans two notes and **on** starts at the third. If you see **...**, zoom in or hover over the dots to read the words.

![Two repetitions of Going on a walk aligned with the notes in New pattern 2 on a Solo Singer track](../../screenshots/arranger-score-lyrics.png)

Melodic and Score clips use compact Note maps. Drums use step dots with a fixed velocity gradient. Arpeggiators show parameters, because their pitches depend on incoming chords. Controller clips preview curves, step values or gate pulses. Double-click a pattern to edit it in the panel below the timeline. In **Settings**, choose **Curve Mode**, **Step Mode** or **Gate Mode**. Each mode keeps its edits when you switch. For exact curve values, open **Settings → Curve point · Position / Value**.

![A filter cutoff pattern with a preview in the track and one curve editor below the timeline](../../screenshots/arranger-controller-curve-editor.png)

Click a clip header to see its name beside the instrument in the Inspector. Its pencil renames the clip. Use **Move track up** and **Move track down** to reorder sibling lanes. At the edge of an instrument group, the arrow moves the group past its neighbor. You can click the arrow repeatedly to move farther.

To delete a track and its clips, choose **Remove track** below the divider and confirm the track name. With the engine stopped, choose **Undo** once to restore the track in its original position, including its settings, clips and sync links. Earlier edits remain available. **Redo** removes the track again. This works for both standalone tracks and instrument lanes.

![Track inspector with the two move buttons above a divider and Remove track below it](../../screenshots/arranger-track-actions.png)

![Inspector with Verse selected, Audit Synth beside its name, and track-order buttons for Warm Lead](../../screenshots/arranger-inspector-clip.png)

Select a pattern, group or supergroup inside the clip to show its content actions. **Move earlier** and **Move later** shift the selection by one place among its siblings. **Move selection to end of…** appends it to the clip, group or supergroup you choose.

With one item selected, the Inspector shows two pencils. **Clip name** changes the name of the clip window. Click the lower pencil to edit the name of the selected pattern, group or supergroup immediately. The new name applies to every linked use, including loop repeats. If you already chose **Create variation here**, the pencil renames that variation. Type the new name and press Enter or Tab, or click elsewhere, to stage it. Esc cancels typing. Click **Apply** in the arranger toolbar to keep the change.

![Inspector showing separate pencils for the clip name and the selected group name](../../screenshots/arranger-inspector-names.png)

![Renaming a drummer pattern to Backbeat on the second loop pass](../../screenshots/arranger-inspector-rename.png)

You can also right-click a pattern name or its preview and choose **Rename pattern**. Type the new **Pattern name** in the editor and choose **Apply**. To rename just this occurrence, open **Shared content** in the editor toolbar, choose **Create variation here**, then edit **Variation name** in **Settings**. The saved pattern name appears inside each occurrence, including on compact tracks. Use **Loop details** for the beat ranges affected by a local edit.

![The Shared content button showing two occurrences in one clip and both editing choices](../../screenshots/arranger-pattern-scope.png)

Double-click any pattern placement to edit its shared definition. The toolbar shows the number of uses. Open **Shared content** to see the choices without leaving the note grid. **Create variation here** gives the selected placement its own pattern and enables **Apply** immediately.

![A bass repeat selected for a variation, with the arranger change count visible](../../screenshots/arranger-pending-variation.png)

Double-clicking the clip header opens the top-level item at the clicked beat. See [Edit and save](pattern_pads_and_pad_looper.md#edit-and-save) to change one occurrence or all linked uses. A variation within a loop can split its window into before, edited and after parts while preserving the song's timing.

### Manage patterns

Removing a placement leaves its pattern available in **Add content** and **Live**. To remove the pattern itself, open **⋮** beside the track name and choose **Manage patterns**. You can also right-click the track name or focus it and press Shift+F10.

**Uses** counts placements within clip boundaries, including repeats, muted placements and patterns inside groups. A lock means the pattern is still needed. For example, the *Bridge* below has zero uses because the clip ends before it plays. Lengthening the clip can bring it back. *Outro* belongs to a saved group. Pending edits can also protect a pattern.

![Manage patterns for Lead vocal with Verse variation 1 selected, two unused patterns and locks on the saved Outro and hidden Bridge](../../screenshots/arranger-manage-patterns.png)

1. Check **Unused only** to show the patterns you can delete. If you are previewing or launching a pattern on this track in Live, stop it first.
2. Select the variations to remove and choose **Delete selected**, or choose **Delete all unused** for the whole track. Check the names and confirm **Delete patterns**.
3. Choose **Apply** in Arrange to keep the change, then **Save Performance**. The patterns disappear from this track’s picker and Live launcher. Physical pads and patterns on other tracks stay intact.

One **Undo** restores the batch in its original order, including any lyrics. **Redo** removes it again. Before applying, **Cancel** discards all pending arrangement edits.

## Play and jam

Beside **BPM**, the transport shows playhead time / total song length in `mm:ss.ff`, where `ff` is hundredths of a second. The total includes trailing silence up to **Song end**. When a passage loops, the first time follows the playhead back to the loop start and the second still shows the full song length. Changing BPM recalculates both times.

![Arranger transport showing the playhead time and total song length beside BPM](../../screenshots/arranger-transport-time.png)

To harmonize with an unsaved variation, start **Play edit**, then open **Keyboard**. The editor keeps its draft, occurrence and editing scope as you play. On a small screen, **Back to overview** shows the arrangement above the keys. The **Stop edit** button next to **Editor** ends the audition from either pane.

![The second Chorus pass auditioning a local variation with its editor and keyboard open](../../screenshots/perform-arrange-play-edit-keyboard.png)

**Play** (triangle) and **Play edit** start instruments when needed. The tape controls provide rewind/forward by one beat, Play/resume, Pause, and Stop. Pause keeps the engine running and holds the song cursor and automation values for Resume. Stop returns to the selected loop start or song start and restores the initial mixer and rack values last controlled by the song. With the song stopped, Play edit auditions its target. With the song playing, the editor audition temporarily replaces its source lane while other lanes continue. **Stop edit** returns the lane to the arrangement at its current position. Starting or stopping the song clears temporary auditions. Audition state appears in the compact lane header. The open editor follows the audible pattern position with its existing step highlights, score playhead, controller cursor or arpeggiator status; standalone audition leaves the song cursor still. Closing the editor ends its audition and keeps the pattern draft. Use the arranger **Apply** to commit all pending edits or **Cancel** to discard the batch. Leaving Perform ends the audition and keeps the draft for your return.

Arpeggiator **Play edit** waits for incoming notes or a chord on its input channel. Once notes arrive, its existing rhythm-step highlight and generated-note previews follow the audition. The source’s saved enable switch does not need to be on. A reopened performance recalls the authored pattern. Start a new audition to preview it again.

![Arpeggiator audition with an input chord and current rhythm step](../../screenshots/clip-arranger-arpeggiator-playback.png)

![Drummer editor highlighting the current step during Play edit](../../screenshots/clip-arranger-edit-playback.png)

Drag left or right on the numbered ruler above the tracks to loop any passage, including part of a pattern or a gap between clips. The amber highlight previews both boundaries. Release the mouse to turn on **Loop** for all tracks. Drag again to replace the range, or turn off **Loop** to clear it. Click once on the ruler to seek.

During playback, the amber range changes immediately. The cyan playhead, **Position** and song clock follow the audio already in the browser buffer, then jump together when you hear the new passage. With the song stopped, a click moves the playhead immediately.

![The cyan playhead crosses the drums, bass and cutoff lanes at beat 6.4 within a loop from bar 5 through bar 8](../../screenshots/arranger-audible-loop.png)

![An amber range on the position ruler starts and ends inside a clip, with Loop active in the song transport](../../screenshots/arranger-ruler-loop.png)

Click a pattern, or click the first pattern and Shift-click the last, then turn on **Loop** in the playback controls. All tracks repeat that time range, including rests between the patterns. The amber ruler shows the loop boundaries. You can select patterns inside a group or span adjacent repetitions at the top level of a clip. A trimmed clip loops only the visible part of a pattern.

![The amber loop range spans the two selected patterns across a clip repetition](../../screenshots/arranger-selected-pattern-loop.png)

To loop several clips, click the first clip header and Shift-click the last on the same track, in either direction. Turn on **Loop** in the playback controls. All tracks repeat from the earliest selected clip’s start through the latest selected clip’s end, including any gaps.

![The amber loop range covers three selected clips and both gaps between them](../../screenshots/arranger-selected-clips-loop.png)

Select just the clip header before turning on **Loop** to repeat its full window. With no clip selected, it repeats the whole song from the start through **Song end**, including trailing silence. Click empty timeline space or the ruler outside a clip to deselect it; clicking a clip selects it again. Click **Loop** again to turn it off. This is separate from **Loop** in the clip inspector, which repeats its content only within the fixed clip window. The playhead and Position field follow song position through loops and remain stationary during standalone audition. Newly created clips are selected automatically.

Loading selects a clip even when looping is off: a matching saved loop takes priority, then a clip at the cursor, then the earliest clip. Tracks stay compact and the editor stays closed. Explicitly clearing the selection stays cleared through Play, Stop and Rewind. You can toggle the loop without reopening its editor.

**Position** accepts a seek destination in master beats. While you edit it, playback continues without replacing your text or moving focus. Press Enter or leave the field to seek once; Escape cancels and resumes displaying the current song position. Empty or negative values are discarded. Loading or importing a performance clears an unfinished position edit.

**Song end** shows the actual playback boundary in master beats, marked by a dashed amber line. Moving or shortening clips retains trailing silence. To stop at the last clip instead, press **Fit song to clips**, or enter a Song end at or beyond the final clip. This is an undoable arrangement edit, saved with the performance; it does not cut off clips. Position and Song end use master beats, while the ruler uses bar/beat labels.

Check **Follow playhead** beside **Zoom** to scroll the tracks during song playback. At first the vertical line moves across the tracks. When it reaches the middle, it stays there as the ruler and tracks scroll together. Once **Song end** is visible, scrolling stops and the line moves to the end. If the whole song fits on screen, the tracks stay still throughout playback.

The wheel works the same way with **Follow playhead** on or off.

- **Over tracks, clips and instrument headers**, turn the wheel or swipe up or down with two fingers to reach other tracks. While following the song, a slightly diagonal swipe still moves only between tracks.
- **Over the ruler**, roll up to zoom in or down to zoom out.
- **Anywhere in the track window**, hold **Ctrl** and turn the wheel to zoom. On a trackpad, spread two fingers to zoom in or pinch them together to zoom out.

![Lower tracks after scrolling down during playback, with Follow playhead checked and the playhead centered](../../screenshots/arranger-follow-playhead.png)

Uncheck **Follow playhead** to browse another passage while the song plays. Check it again to return to the current position. The arranger remembers your choice when you pause or switch views. It starts unchecked when you create, load or import a performance or reload the page.

When you zoom, the beat stays under the pointer until the view reaches either end. Over the fixed name and controls column, zoom keeps the leftmost visible beat in place. During playback, **Follow playhead** resumes when you finish zooming.

![Two views of the arranger with the pointer on the same bar line before and after zooming in](../../screenshots/arranger-pointer-zoom.png)

![Arranger after zooming in over the Studio Piano channel indicator](../../screenshots/arranger-instrument-header-zoom.png)

To zoom around the middle of the tracks, use the **Zoom** slider. At close zoom the ruler and track backgrounds show subdivisions, beats, bar lines and stronger accents at bars 1, 5, 9 and 13. Zoom out to see intervals of four, sixteen or sixty-four bars.

Expand a track with different timing to see its local meter and speed below the clip. In a 4/4 song, a 6/8 track at normal speed starts a new bar every three quarter notes. Its fifth bar meets master bar four, twelve quarter notes from song start. Collapsed tracks share the master ruler.

![A 6/8 drum track beneath the 4/4 song ruler after zooming and scrolling](../../screenshots/arranger-musical-grid.png)

![The Chorus starts at bar 9 in the center of the tracks at both zoom levels](../../screenshots/clip-arranger-centered-zoom.png)

Move **Zoom** all the way left, or focus the slider and press **Home**, to see the entire song through **Song end**, including trailing silence. The overview adjusts when the song length or timeline width changes.

Choose **Keyboard** to play below the timeline. For hands-on CC control, open **Live** and use the MIDI controller rows. Each device retains its Start/Stop and channel settings. Keyboard velocity, scale and Autochord are under **Keyboard settings**. The Auto/Live/Listening buffer policy applies as you play.

Transport buttons wrap onto another row when the viewport or enlarged text leaves too little space. Track headers reserve less than half the viewport, leaving the timeline reachable at enlarged text sizes. Transposition controls wrap inside their dialog. The timeline keeps its own horizontal scrolling.

For the current scope controls, see [Edit and save](pattern_pads_and_pad_looper.md#edit-and-save).

## Assemble content directly on the timeline

Expand a track and click a content header to select it. Shift-click another header to select the inclusive chronological range. Shift+Left/Right extends or contracts the range, including across loop repetitions and beyond the visible area. **Group** combines consecutive patterns and rests. Select adjacent groups and use **Group** to create a supergroup. Enter a name in the selection toolbar before grouping. Right-click provides the same grouping actions. Double-click opens the musical/container editor.

**↔** marks shared content. Selecting one occurrence gives it a strong outline and every visible use of the same definition on the track a dashed cyan border, including uses nested inside groups in other clips. Compact tracks show these borders on pattern previews. Related uses are not selected for dragging, deleting or grouping. The summary counts nested occurrences, partial repetitions and off-screen clips. Unused saved references are indicated separately, as are repeating lane cycles. Names and colors do not determine sharing. Selecting several items disables the single-content editing actions.

![Related occurrences highlighted without multi-selection](../../screenshots/clip-arranger-relationships.png)

**Content · 1, Content · 2, …** label loop repetitions. For four repetitions `A A A A`, click the pattern in Content 2, Shift-click the pattern in Content 3, choose **Group**, then **Apply**. The result is one clip containing `A [A A] A`. The outer clip keeps its name, start and length; the selected occurrences become a group. Its patterns remain linked to their original definitions.

Grouping keeps the source content of cropped placements, their rests and their transposition. Shift-select within a container or across root placements in one clip. One **Undo** reverses grouping.

![Middle two repetitions grouped inside one unchanged clip](../../screenshots/clip-arranger-repetition-grouping.png)

Each melodic sequencer gets one vote for the scale and mode of a new pattern. Its vote comes from the most common combination among its distinct patterns used in clips. A sequencer with a tie or no placed patterns skips the vote. If the song has no clear winner, the new pattern starts in C major (Ionian).

Use **Add content** or the **+** insertion markers before, between or after boxes to search the track's existing definitions. **Adopt linked** retains sharing; **Create variation** gives the inserted definition its own identity. The picker also offers **New pattern** and explicit rests. Unused saved definitions remain available. Double-click an empty area or rest inside a clip to open the same picker at the clicked position, snapped to a quarter master beat. Inside a group or supergroup, the insertion belongs to that container. Existing content stays in place; an insertion that overlaps it is rejected. Content headers still open their editors on double-click, and automation curves retain their point-editing gestures.

Expand the track to see the cyan **+** buttons for inserting content. Use the indigo **↕** beside a name to transpose that item.

![Insertion and transposition controls on an expanded track](../../screenshots/clip-arranger-content-controls.png)

In **Add content**, patterns appear in green, groups in rose and supergroups in violet. The symbols match the expanded clip. Each container shows its immediate children and rests in playback order, with widths proportional to their duration.

![Pattern, group and supergroup previews in Add content](../../screenshots/clip-content-picker.png)

Right-click a pattern, group or supergroup and choose **Duplicate** to append a linked occurrence at the clip root, immediately after its last musical item. Consecutive sibling selections retain their order and internal rests. Trailing silence is used first; unused silence remains. The clip grows only when needed, and neighboring clips stay in place. **Ungroup** appears only when all selected items are groups or supergroups. Rest-only and cross-repetition selections cannot be duplicated.

**Duplicate** appends the selection once after the final retained item, including any cropped ending. Existing placements keep their pitches and links. One Undo restores the previous structure. To place several copies directly after a phrase, use **Repeat…**.

![Pattern context menu with Rename pattern and Duplicate](../../screenshots/clip-arranger-duplicate.png)

Drag a box or contiguous selection to a quarter-beat position. Moves within a clip/pass leave rests at the source and consume silence at the destination; other content stays in place. Overlapping drops are rejected. Between clips on the same track, dragging copies linked content. Between tracks of the same device type, it copies independent definitions using destination timing. Drum keys must have unambiguous destination rows; controller modes must match. Compact clips accept root drops, and hovering expands the destination track. The destination text shows the position. Self-nesting and moves across loop passes are rejected. Left/Right on a focused content header nudges it by a quarter beat. The toolbar move arrows and **Move into container** retain their explicit reorder behavior. Escape or cancelling a pointer gesture leaves the structure unchanged.

Use **Remove selected**, the matching context-menu action, or Delete/Backspace while a box is focused to remove patterns, rests or containers. The same actions work inside groups and supergroups. Removing content closes its position within the container but does not shrink the clip window; unused pattern definitions remain available. Empty containers disappear. Removing an entire clip’s content leaves a timeline gap; removing one loop pass locally preserves its other passes. The first change to shared structure asks for scope before entering the draft; **Apply** then uses that choice.

![Remove selected in the expanded arranger](../../screenshots/clip-arranger-remove-content.png)

For one item, the confirmation shows its type and name. A rest shows its duration in master beats. For a range, the confirmation shows the number of selected items. Choose **Remove selected** to apply the edit, or press **Escape** to keep the selection.

![Arranger confirmation with Cancel and Remove selected](../../screenshots/arranger-confirm-removal.png)

Use arranger **Play** to hear a duplicate where it was added. Drag a pattern and release it to hear it at the new position, or nudge it with Left/Right. You can make these edits while the song plays. Playback follows the chosen edit scope and the draft’s Undo/Redo. If a proposed change overlaps another clip, the arranger plays the saved structure while you correct the draft.

Use **Cancel** to restore the committed arrangement at the current song position, or **Apply** to keep the whole batch as one Undo step.

Double-click a duplicated pattern to open its note editor. The copy starts linked to the source. Choose **Shared content → Create variation here** to give it its own notes. Use arranger **Play** to hear the original phrase followed by the variation, or **Play edit** to audition the copy on its own. Closing the note editor keeps the edits pending. Use arranger **Apply** to keep the copy and its edits together.

Longer content grows the affected windows if space permits. Loop windows preserve their full and partial repetition span. When you choose **Apply**, Orchestron checks every linked use. If another clip blocks the change, the message names the clips involved. Adjust your draft and try again. Shortening content does not automatically shrink clips. Valid growth extends Song end when necessary.

![Direct selection and reordering of nested patterns](../../screenshots/clip-arranger-direct-content.png)

## Container inspector and musical draft conflicts

Double-click a group or supergroup to open its child inspector. Adopt linked content, add a new pattern or rest, reorder, group, ungroup, rename or remove children there. These controls edit the **same structural draft** as the expanded timeline. The original loop pass opens the linked group or supergroup directly. On a repetition, choose whether to edit the linked container or create a variation. The editor shows the affected definitions and clip boundaries, including collision rejection and empty-container removal. Undo and Redo follow edits across the inspector and the timeline. Choose the arranger’s **Apply** to keep these changes along with the other pending edits.

![Container inspector sharing the structural draft](../../screenshots/clip-arranger-container-structure.png)

![Structural draft with persistent scope and affected clips](../../screenshots/clip-arranger-structure-impact.png)

Closing the child inspector retains pending edits. You can continue working on another track and hear both changes during Arrange playback.

A local edit can fork shared parents or split a loop. The inspector follows the edited occurrence. If another clip blocks its growth, resolve the overlap before choosing **Apply**.

Container **Play edit** loops the structure as it was when you started the audition. Stop and restart **Play edit** to refresh that loop. If the song is playing, **Stop edit** returns the lane to its current position in the arrangement, including pending structural edits.

## Replace an occurrence

Right-click a pattern, group or supergroup and choose **Replace with…**. The picker shows content from the same track with exactly the same duration that fits at that position. Search by name and choose **Replace** beside the content you want. The replacement uses the existing definition and keeps the position and offset of the selected placement. Other uses of the outgoing definition keep their music. Use **Undo** to reverse the swap or arranger **Apply** to keep it.

![Replacement picker showing same-length alternatives for the selected phrase](../../screenshots/arranger-replace-occurrence.png)

## Transpose clips without changing notes

Click the transposition badge on a pattern, group or supergroup in the expanded arranger lane. This opens **Transpose in arranger** for that occurrence without opening or replacing the musical editor. Compact lanes also offer badges on their pattern previews; expand the lane to edit a group or supergroup directly. The existing **Transpose** controls in the detail editor remain available.

An indigo **↕** marks an untransposed item. Group and supergroup badges show their own settings. Pattern badges show the total at the pattern’s scale root. **Σ** means that an enclosing level contributes, even if the offsets cancel to **Σ0**. As you zoom out, **semi** and **step** shorten to **s** and **d**, then only the number remains. Hover over a badge for the full units.

![Effective transposition badges on patterns, groups and supergroups in the arranger lane](../../screenshots/clip-transposition-lane.png)

To write the sounding pitches into a melodic or Score pattern, right-click its transposition badge and choose **Apply transposition**. With the handle focused, **Shift+F10** opens the same menu. The selected occurrence gets an independent pattern, and its effective offset returns to zero. For example, applying three semitones to **Theme** creates **Theme trans +3**. A **D** in the suffix marks diatonic steps. You can edit the new notes immediately and keep the change with arranger **Apply**.

The copy uses the combined offsets for the selected repetition, including enclosing groups. Notes beyond MIDI range drop out as they do during playback. If a melodic step cannot reproduce the resulting chord or strum exactly, the editor keeps the original phrase and explains why.

![Apply transposition on the selected pattern’s transposition handle](../../screenshots/arranger-apply-transposition.png)

Click the badge at the level you want to change. Type a signed number or use **−** and **+**. Choose **Semitones** for chromatic movement or **Diatonic steps** to move along the scale. Switching units keeps the number. **Reset** sets just this level to zero. Other linked placements keep their settings.

The read-only rows show each enclosing level and the selected item. To change a group, close the dialog and click that group’s badge. **Effective transposition** includes the selected level and everything above it. A group can contain several scales, so its total keeps steps and semitones separate.

![A pattern set to minus four semitones with contributions from Rhythm and Chorus](../../screenshots/clip-transposition-lane-editor.png)

On a pattern, the total shows steps when the transposed root belongs to the scale, and semitones otherwise. In C Ionian, **+2 semitones** moves C to D, so the badge reads **+1 step**. The input still shows **+2 semitones**. An E in that same pattern moves to F♯ because playback keeps the authored interval. Playback adds all diatonic steps first, then all semitones. Notes outside MIDI 0–127 are silent. The musical editor keeps the original notes, and timeline Note maps show the sounding pitches.

Older performances can combine both units at one level. The dialog shows both contributions and warns before an edit replaces the pair. Opening and closing the dialog preserves those values. **Ungroup** preserves sounding pitches, including offsets from earlier repetitions. Shortening a clip keeps hidden repetition settings for later extension.

Use the arranger **Apply** to keep transposition, musical edits and placements together.

Close the transposition dialog with **Close** or Escape to continue editing. An asterisk marks pending transposition. Reopen a badge with Enter or Space.

**Play edit** auditions the full selected definition from its own start, using the selected repetition and all enclosing offsets. It retains each reference’s repetition number while auditioning; a group assembled across repetitions therefore preserves its children’s distinct transpositions. Transposition and structural drafts are snapshots for audition. Saving during arrangement playback changes the next occurrence whose notes have not started; an early attack can already belong to the next repetition. A pending indicator names the target clip, repetition and leaf position. Seek or restart uses the latest saved settings immediately.

Melodic, Score and Arpeggiator lanes support these controls. For arpeggiators, the new mapping follows their existing transpose and quantizer, and uses the pattern’s configured scale. Bypass remains unchanged. Drummer, controller and instrument-automation lanes do not offer pitch transposition.

Use a current Orchestron version when sharing performances with transposition. Native bundles and both CSD exports retain saved transposition settings; unsaved drafts and auditions are not exported.

<!-- pagebreak -->

## Resize patterns on the track

In an expanded track, drag the lower left or right border of a pattern. The box follows your drag, and **Length** shows the new total duration in master beats. The opposite edge stays fixed; length follows the pattern editor’s supported beat increments. Notes remain relative to the pattern start, and shortening retains hidden notes. Growing consumes adjacent silence; shortening inserts rests. Occupied time cannot be overwritten. Focus a pattern border and use Left/Right for keyboard resizing. Escape cancels a gesture. Clip borders continue to trim the outer playback window.

A trailing rest has a visible right-edge handle. Drag it or focus it and press Left/Right to change its duration in quarter-master-beat steps. The handle stays reachable at the visible clip edge when the rest extends beyond it; the next resize starts there. Shortening a nested trailing rest also shortens its enclosing containers when they end there. Other content keeps its position. A rest can be shortened to zero when other content remains; an otherwise empty clip keeps a positive duration.

Trimming a clip changes only its playback window and preserves hidden patterns, notes and rests. To remove a silent tail from the content, shorten or delete the trailing rest and **Apply**. Then use **Fit clip to content** to shorten the outer window too. Moving or trimming a clip keeps any pending structural edits and their Undo/Redo history. A genuine change to the underlying content still requires resolving the draft. For repeated clips, use **Only this occurrence** when changing the rest duration would move later repetitions.

![Resized trailing rest inside nested content, with the clip window retained](../../screenshots/clip-arranger-rest-resize.jpg)

Placement, copying and pattern resizing share the structural draft and arranger Apply/Cancel workflow. A first direct action that changes shared definitions is held for **Only this occurrence** or **All linked definitions**. In this dialog, **Cancel** or Escape dismisses the proposed action and keeps your earlier edits and selection. After choosing, the action enters the draft once; subsequent actions reuse the scope. **Change scope** changes the whole draft without losing edits. If a later action requires local scope, choose to switch the entire draft or cancel that action. Root-only changes, cross-repetition grouping and loop duplication are local. All linked editing validates every affected use; collisions retain the draft.

![Scope choice for a proposed structural action](../../screenshots/clip-arranger-structure-scope.png)

New empty clips join the current arrangement edit.

![Empty four-beat clip with inline content button](../../screenshots/clip-arranger-empty.jpg)

![Pattern shortened directly on the track, retaining a trailing rest](../../screenshots/clip-arranger-pattern-resize.jpg)

![Content moved into silence with a leading rest](../../screenshots/clip-arranger-timed-content.jpg)

![Collapsed tracks clear of the horizontal scrollbar](../../screenshots/clip-arranger-scrollbar-clearance.jpg)

**Navigation:** [Up](performance.md) | [Previous](midi_controllers.md) | [Next](pattern_pads_and_pad_looper.md)
