# Performance

**Navigation:** [Up](../user_documentation.md) | [Previous](../instrument_design/supported_opcodes.md) | [Next](instrument_rack_and_engine_transport.md)

Open **Perform** to arrange a song, play it live or mix its instruments. The top band holds **Project**, **Save Performance** and the song transport, including **Loop**, **Position** and **BPM**. Beside BPM, the clock shows the playhead time and total song length at the current tempo. Type a tempo and press Enter or leave the BPM field to apply it. Escape restores the previous tempo. Directly below, choose **Arrange**, **Live** or **Mix**. Choosing **Mix** reveals a second row with **Mixer** for levels, **Rack** for instruments and **Routing** for connections. Each view remembers its selection, scroll position and open panels. The engine controls and playback status bar are available in all three.

Choose **?** in the top band for help loading and saving a performance, moving through the song and looping a passage. The **?** in the view row explains the selected view. In **Mix**, use the **?** on the next row for the selected Mixer, Rack or Routing page. Each topic follows the language selected in the app header.

![The three help buttons at the right of the project and transport band, the active Mix view and the active Mixer page](../../screenshots/perform-navigation.png)

Open **Project** to load a saved performance or manage the current one. **Delete** is the last action, after **Import**, and asks for confirmation. On smaller screens the actions wrap in the same order.

The performance description field displays three lines with automatic text wrapping and preserves manual line breaks. Longer descriptions scroll vertically within the field. Hover over the description to see its full text in a tooltip.

New performances start in the [multitrack arranger](multitrack_arranger.md) with one piano keyboard. Use **Add track** to create melodic, Score, drummer, controller or arpeggiator tracks, then add clips and patterns to build the song.

## Choose a project folder

Open **Perform → Project** and choose a **Save folder**. To create one, choose **New folder**, enter a path such as `Live/November`, and click **Create**. The path starts at **Library root**. **Save Performance** writes the working copy to that folder. For an existing project, choosing another save folder and saving moves the working copy and its entire version tree together. Older projects open from **Library root**.

To open a song, choose its **Load folder**, then choose the song under **Load Performance**. Browsing folders leaves the open song and its save destination in place until you load a performance. For a new song, the first **Save Version** uses the selected save folder. Later checkpoints always join that song’s history.

An asterisk beside the performance name means **Save Performance** has changes to write. New performances start with an asterisk. Saving clears it, as does undoing changes back to the saved state.

![The asterisk beside Midnight Groove and the active Save Performance button](../../screenshots/performance-save-ready.png)

In Arrange, **Apply** keeps pending edits together and **Cancel** discards them. If you change the tempo while editing a clip, **Save Performance** saves the new tempo and leaves the clip draft open. To include the clip, choose **Apply** first, then **Save Performance**.

## Save versions and branch

**Save Performance** updates the working copy that opens from **Load Performance**. To keep a checkpoint, open **Project → History**, enter a **Version name** and choose **Save Version**. For a new performance, the first checkpoint also creates its working copy. For an existing performance, checkpoints are saved independently.

To try a variation, stop the instruments and choose **Load** beside any version. Edit the song, give the variation a name and choose **Save Version**. The tree places it under the version you loaded, alongside any other takes from that point. **Branch from here** marks the parent of your next checkpoint. **Load working copy** reopens your last ordinary save. Loading replaces the edits on screen, so save anything you want to keep first. Apply pending arranger drafts with the arranger’s **Apply** before capturing a version.

Click the pencil beside a version name to edit it in place. Press **Enter** or click the check mark to save. Press **Escape** or click × to cancel. Choose a name of 1–128 characters that is unique across all branches of this performance. Names ignore case and extra spaces when checking for duplicates. Angle brackets, line breaks and control characters are rejected. If an older project has duplicate names, later copies receive a numbered suffix such as `(2)`.

To reuse part of another take, choose **Browse clips** beside its version name. Select the clips, choose **Copy clips**, close the Project menu and paste at the desired beat in Arrange. Browsing keeps the current branch and pending edits open. [Copy clips between versions](multitrack_arranger.md#copy-clips-between-versions)

Each checkpoint keeps the song, rack, mix, instrument definitions and referenced samples. If a library instrument has changed, loading a checkpoint restores its earlier sound as a separate library instrument. **Export with history** saves the working copy and all branches in one ZIP. Use **Project → Import** to restore that ZIP into a [folder you choose](performance_import_export.md#transfer-a-project-with-its-history). Deleting a performance removes its version tree.

![Renaming a version of Evening variations in its two-branch history](../../screenshots/perform-project-actions.png)

Long version names wrap within the tree. **Load**, **Browse clips** and the trash button stay aligned on the right.

![Project history with a long version name on a nested branch](../../screenshots/perform-version-history.png)

Click the trash button to delete a checkpoint. For a version with descendants, **Delete and keep branches** moves its immediate children to its parent. If you remove a top-level version, each child becomes a top-level version. **Delete with all descendants** permanently removes the selected version and every version below it. The confirmation shows how many descendants are affected. Your working arrangement stays available even if you delete every checkpoint.

![Version deletion dialog offering Cancel, Delete and keep branches, and Delete with all descendants for Original take](../../screenshots/perform-delete-version.png)

## Chapter Contents

<!-- manual-contents:start -->
- [Instrument Rack and Engine Transport](instrument_rack_and_engine_transport.md)
- [Sample Player](sample_player.md)
- [Audio mixer and routing](audio_mixer_and_routing.md)
- [Using Performance Controls](performance_controllers.md)
- [MIDI Setup and Inputs](../configuration/midi_setup_and_inputs.md)
- [Piano Rolls](piano_rolls.md)
- [MIDI Controllers](midi_controllers.md)
- [Multitrack Arranger](multitrack_arranger.md)
- [Patterns and Reusable Phrases](pattern_pads_and_pad_looper.md)
- [Sequencer Timing](sequencer_timing.md)
- [Melodic Sequencers and Step Editing](sequencer_tracks_and_steps.md)
- [Drummer Sequencers](drummer_sequencers.md)
- [Score Sequencers](score_sequencers.md)
- [Arpeggiators](arpeggiators.md)
- [Controller Sequencers](controller_sequencers.md)
- [Instrument Automation Clips](instrument_automation.md)
- [Live Status and Troubleshooting](live_status_and_safety_controls.md)
- [Performance Import / Export](performance_import_export.md)
<!-- manual-contents:end -->

## What You Can Do Here

- Assemble an instrument rack from saved patches and assign MIDI channels
- Map WAV, MP3 and M4A files to MIDI notes on each Sample Player instance
- Mix audio with dB faders, pan/balance, mute/solo, meters, inserts and pre/post sends
- Route instruments and returns through Master or explicit direct paths
- Start/stop the instrument engine session
- Create multiple melodic sequencers, drummer sequencers, and controller sequencers
- Add arpeggiators that turn held notes into routed arpeggiated instrument output
- Edit reusable patterns and phrases, assemble song order in the arranger, and audition drafts in context
- Arrange multiple track timelines in the multitrack arranger with shared transport and loop-range playback
- Copy song sections across all or selected lanes, overwrite destinations, or insert time and shift later material together
- Perform live with piano rolls and manual MIDI controller knobs
- Save/load/clone/delete performances
- Import/export performance bundles (with optional patch definitions)
- Export offline Csound render ZIPs either with `.csd` + `.mid` playback or with inline Csound score playback

## Practical Workflow

1. Save at least one patch in Instrument Design.
2. Open **Compact rack** and choose **＋** to add a saved instrument. Its entry shows its MIDI channel. Use **Mix → Rack** to change assignments or reorder instruments.
3. Open **Mix → Routing**, click an output socket, then click the effect, Master or output destination. Guided instruments connect to Master automatically.
4. Open **Mix → Mixer** to check gain and mute on the instrument and Master strips. Choose **Start Instruments** when ready to play.
5. In **Arrange**, choose **Add track**, choose a track type and destination, confirm with **Add track** and open the first pattern. Choose the scope for shared content, then choose **Apply** to keep the arrangement edits together.
6. Save the performance to retain the rack, routes and current mix.
7. Export the performance bundle for backup/sharing, or use `Export CSD (MIDI)` / `Export CSD (SCORE)` when you need an offline Csound render package.

Tracks start compact. Expand a track to work with nested patterns, groups and supergroups. Double-click content to edit it and use **Play edit** to audition the draft. Lane Mute/Solo is temporary and independent of the instrument mixer; see [lane controls](multitrack_arranger.md#temporary-lane-mute-and-solo).

<a id="arrange-in-the-workspace-preview"></a>

## Arrange

In **Arrange**, click a clip or one of its patterns to see its properties in the right-hand **Inspector**. Double-click a pattern or select it and choose **Editor** to open it below the timeline. The toolbar names the track, clip, pattern and loop pass. Once you choose an edit scope, the first note, drum cell or curve point is ready to edit. Open **Settings** for naming, routing and timing. Press Escape or select **Settings** again to return to the grid. Closing the editor keeps your work available. The arranger **Cancel** restores the committed arrangement at the current playhead.

For a fill on just one chorus repeat, choose **Create variation here**, edit the notes, then choose the arranger **Apply**. To change the phrase everywhere it plays, choose the linked scope. Open the change summary to see affected clips across tracks. You can switch to Live to edit a physical pad and return to the same unfinished clip. **Save Performance** stores the song.

![The first melodic step and its note, chord, octave and velocity controls below the Arrange toolbar](../../screenshots/perform-arrange-pattern-editor.png)

For a legacy performance, double-click a pad occurrence to edit that physical pad. Every occurrence that refers to the pad plays the change. Use **Edit pad in Live** when you want to move to the launcher. The performance stays in its original format until you explicitly convert it.

<a id="launch-pads-in-the-live-preview"></a>

## Launch pads in Live

**Sync To** appears beside each melodic sequencer when you have at least two. On the sequencer you want to restart, choose the one it should follow. Launch both from Live. Each time the leader returns to its first step, the follower releases its notes and starts again at step one. With an eight-step leader and a sixteen-step follower at the same speed and subdivision, you hear only the first eight steps of the follower.

Choose **none** to let the follower run freely. The performance remembers your choice. Switching views leaves running Live launches alone. Song playback, **Play edit** and speaker previews do not participate in sync.

![The second melodic sequencer follows Warm Lead in Live](../../screenshots/live-sequencer-sync.png)

Open **Live** and find the device you want to play. The MIDI channel sits beside its name, with the assigned rack instrument underneath. The compact launcher keeps both in view above the keyboard. Arpeggiators show input → output. Controller devices list their target channels, or **MIDI 1–16** for all channels. Open the **Inspector** to read a long instrument list.

For a device without an arranger lane, **Remove device** appears below the divider in the Inspector. Check the device name in the confirmation before removing it.

Each arranger track has a pad for every saved pattern, including variations and patterns inside groups. The pad shows its Arrange name. A numbered pattern used alone in a uniquely named clip can show the clip title. Scroll a row with its arrows or swipe sideways to reach later patterns. Each instrument keeps its own scroll position. Tab moves between pads and Enter selects one.

**Selected** shows the pattern ready to launch. **Playing** follows the audible pattern. **Queued** shows the pattern that will take over at the next boundary.

![The Melody track in Live with Introduction selected and four more named patterns available](../../screenshots/perform-live-pattern-names.png)

1. Select a pattern and press **Play** in its device row. Tap a different pattern while the device is playing to queue it. You can change the queued pattern before it starts. To play alongside a song with a separate set of physical pads, choose **Add live device**.
2. Open **Keyboard**. Click the MIDI channel and instrument name beside the piano roll name and choose the instrument you want to play. Open **Keyboard settings** to adjust velocity and Autochord. Hold a focused key with Space or Enter and click another pad. On a touch screen, keep one finger on the key and tap a pad with the other.
3. Watch the queued pad turn into the playing pad at the device’s launch boundary. The compact launcher stays above the keys on a phone. Use the song transport to bring in the arrangement. An independently started Manual device keeps playing through a song seek or stop.
4. To edit an Arrange pattern, open it in Arrange. To work on one of the device’s eight physical pads, select **Edit physical pads** in the pad mode menu, choose a pad, then open the row’s editor. Use **Settings** for MIDI routing, timing or the reusable pattern workspace. **Save Performance** stores physical pad edits with the project.

A hollow dot marks a pattern with no playable content in its current length. When viewing physical pads, a filled green dot also identifies pads with playable content. You can launch either. A controller pad sends values to its assigned destination, and an arpeggiator needs input notes to sound.

![The first controller endpoint available to drag in the Live pad editor](../../screenshots/perform-live-curve-editor.png)

**Listen before launching.** Hold the speaker beside a pad for a quarter of a second. On a narrow bank, choose **Preview pads**, then hold the pad’s speaker with a finger, Space or Enter. Release to hear the underlying part again. A Manual pad already in the queue keeps its launch time. Choose **Launch pads** to resume launching. [Phone view with a held key and pad preview](../../screenshots/perform-workspace-live-pad-preview.png)

**Prepare a variation.** Choose **Pad actions** on the device. Select the source pad, choose a destination under **Copy pad to…**, and press the button showing both pad numbers. You can also drag a pad onto another slot in this mode. For a melodic pad, select the copy and use the arrows to move its notes in scale. Hold an arrow to move the key by one degree, or choose **Move key by degree** and press an arrow once. [Build a legacy phrase from pads](pattern_pads_and_pad_looper.md#build-a-legacy-phrase-from-pads)

![Pad actions on a melodic track with its legacy phrase open below](../../screenshots/perform-workspace-live-pad-actions.png)

**Set the playing order.** Drag the dotted grip by a melodic device’s name onto the upper or lower half of another melodic row. A cyan line shows where it will land. Hold near the top or bottom of the launcher to scroll through a longer set, or press Escape to cancel. **Move up** and **Move down** also work by touch or keyboard. During playback, the editing pad, MIDI channel and queued launch stay with their device. **Save Performance** keeps the order for the next session.

![Sub bass moved to the first melodic row with its draft still open below](../../screenshots/perform-live-device-order.png)

![Live launcher with pad 1 playing, pad 2 queued and a held chord on the keyboard](../../screenshots/perform-workspace-live-launcher.png)

**Mix** recalls the selected instance, open controls and channel-bank position when you return. To reach a kit or effect from Arrange or Live, open **Compact rack**, select its patch number, then choose a destination. [Mix a performance](audio_mixer_and_routing.md#mix-a-performance)

Keep holding the chord and switch to **Mix**. Open the instrument’s controls and turn a live insert knob. The keys continue playing on the piano roll’s MIDI channel until you release them. Closing **Keyboard**, changing its destination or leaving Perform releases held notes. The Live overview also contains the manual MIDI controllers and their channel selectors.

## Sequencer timing

Use Meter, Pattern length and Subdivision for melodic, drum and controller sequencers. A one-bar 4/4 pad with three steps per beat displays twelve steps in four labeled beat groups. Playback speed is under Advanced timing. See [Sequencer timing](sequencer_timing.md) for the full guide.

## Device Names

Melodic sequencers, drummer sequencers, controller sequencers, arpeggiators, piano rolls, and MIDI controllers all support custom names. Click the pen immediately to the right of a device name to edit it. The input receives focus with its current name selected.

- **Save** or Enter applies the name; **Cancel** or Escape discards the draft. Clicking elsewhere does not save.
- Use a nonempty name of at most 65 characters, without angle brackets. Names must be unique across device types in the performance, ignoring case and surrounding spaces.
- Renaming keeps the music, routing and playback state. Names are retained by Save Performance and native exports. Switching performances or removing the device discards an unfinished name edit.

## Collapsible Panels

The editor and keyboard open independently. Close either to return its space to the overview. The initial split leaves room for a complete melodic step. A short window gives the editor the available space. On a desktop, drag the editor divider or focus it and use the arrow keys. Shift changes its height one pixel at a time. Home and End reach the limits. **Expand** gives the editor the working area above the keys and **Restore split** brings back the overview.

On a narrow or short screen, **Back to overview** returns from the editor. With a clip and keyboard open, this lets you see the song while your edit keeps sounding. **Editor** brings the same draft back. **Keyboard** toggles the keys. The **Inspector** opens over the right edge. Escape closes it and returns focus to the Inspector button.

On a short landscape screen, **Back to overview** sits beside the song transport. The grid opens above the keys. On a short screen, swipe across the editor toolbar to reach further actions. If a save or playback error appears, select the red message in the status bar to read and scroll its full text. Press Escape or tap the message again to close it.

![Arrange on a 640 × 360 screen with the drum editor, keyboard, Back to overview control and a transport message in the status bar](../../screenshots/arrange-small-editor.png)

![The Inspector drawer showing clip properties on a phone](../../screenshots/perform-workspace-shell-drawer.png)

Draft names and controller values, validation feedback, arpeggiator preset drafts, clip selections, open containers, arranger selections, range clipboard and undo history, zoom and scroll positions survive collapse/expand and switching away from Perform. Nested Mixer sections remember their open state when a parent collapses. New, Load and Import clear these editor settings after successfully replacing the workspace, even when reloading the same performance. Whole clips copied with **Copy clips** stay available when you load the working copy or another version of that performance. Saving does not clear retained editor state. Removed devices and invalid selections are discarded; restored scroll positions are limited to the current content. This temporary editor state is not stored in performance files or browser storage and does not survive a page reload.

Collapsing a panel closes its temporary menus and pickers and cancels its active drag previews. Closing the keyboard releases manually held piano notes. Already-applied edits remain, and existing input save/commit rules still apply. Sequenced notes continue playing. Collapsing reduces visual work and can help on a busy display.

**Compact rack** shows the instances available in this performance. Select an instance to open its controls or samples. [Compact rack](instrument_rack_and_engine_transport.md#compact-rack)

**Navigation:** [Up](../user_documentation.md) | [Previous](../instrument_design/supported_opcodes.md) | [Next](instrument_rack_and_engine_transport.md)
