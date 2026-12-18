# Instrument Automation Clips

**Navigation:** [Up](performance.md) | [Previous](controller_sequencers.md) | [Next](live_status_and_safety_controls.md)

Choose **Add controller lanes** in the instrument header to select individual mapped controls and fixed `midictrl` CCs. Start with empty lanes or four-beat curves, or select a musical clip first to match its duration. **Automation** shows or hides the resulting lanes.

The dialog lists performance controls with assigned MIDI CCs and `midictrl` opcodes whose Controller input is an integer from 0 to 127 or a direct `const_i` connection. Calculated numbers are omitted. Controls reading the same CC share one lane across the instrument’s musical tracks.

![Three of five controllers selected for a Studio Synth clip](../../screenshots/arranger-add-controller-lanes.png)

Tick the CCs you want, or use **Select all** and clear any you want to leave out. Choose a starting point and click **Apply**.

- **Empty lanes** adds timelines without clips. Double-click an empty position to create a four-beat curve at the nearest quarter beat.
- **Match selected clip** appears when you first select a musical clip header. The curve spans the full window, including joined clips.
- **Four master beats from beat one** creates a short curve at the beginning of the song.

Existing lanes are marked and can receive additional curves. Standalone tracks, including arpeggiators, offer **Add controller lanes** in the Inspector. Where several instruments receive the source channel, choose the rack instance in **Automation instrument**.

![Studio Piano with two shared automation timelines beneath its musical lanes](../../screenshots/arranger-parallel-instrument-lanes.png)

Each new clip contains one equally long curve with zero source offset and Once playback. For a CC read only by `midictrl`, enter an **Initial MIDI value** from 0 to 127. It defaults to zero. If a performance control shares the CC, the first such control in patch order supplies the current rack value through its linear, logarithmic or Boolean mapping.

Generating again preserves existing automation with the same start and length. Other overlaps reject the entire operation. Automation clips can subsequently move, trim, loop or disappear independently. Deleting their source clip or source lane leaves automation intact. Bound automation can exceed 16 controller lanes, within the arranger's 72-lane total; generic controller sequencers retain their 16-device limit.

## Automate a Continuous effect

1. In **Mix → Rack**, assign a [MIDI CC](performance_controllers.md#receive-midi-cc-in-a-performance) to a **Live** control. Leave **Effect MIDI channel** on **Automatic** to follow the host instrument or mixer.
2. In **Arrange**, find the **FX** row. A dedicated insert appears below its instrument. Shared effects and Master inserts can have their own rows without a note track.
3. Choose **Add controller lanes** on the effect row. Select the controls and choose empty lanes or a four-beat curve. For an insert, select a host clip first to match its duration. Open **Controllers** to adjust the effect from Arrange.

![Autopanner beneath Tidal Glass with three independent curves for sweep depth, elevation and distance](../../screenshots/effect_midi_automation.png)

If two rack instances share a channel and CC, the dialog warns you. You can still create separate lanes. Both instances hear events from either lane. Choose different CCs or channels to control them independently.

Changing the effect channel moves its bound lanes with it. **Off** suspends those lanes and preserves their music. A generic controller lane keeps the channel you assigned to it. Audio export and both CSD modes play the saved curves even between notes.

## Edit a slow curve inside its clip

Expand the automation lane and select its curve preview, or double-click the pattern header. Click the curve background to add a point, drag to move it, and double-click an interior point to remove it. Clip headers still move clips, borders trim them, and pattern headers select or move structure. Zoom, scrolling, nested groups, repeated occurrences and source offsets preserve the curve's original coordinates.

The counter allows **10 points including both endpoints**. Endpoint positions stay fixed; their values are independent. Endpoint dragging retains the existing three-unit snapping and Shift override. Use shorter, looped patterns for fast movements.

**Curve duration · master beats** stretches the normalized curve without changing its points or the clip window. **Use clip length** copies the selected window's duration. Trimming crops the existing content. Extending Song end leaves existing curves at their saved durations. Curves can span up to the arrangement limit of 1,000,000 master beats.

Shared curves follow the same [editing scope and saving rules](pattern_pads_and_pad_looper.md#edit-and-save) as musical patterns, including when editing their inline points. Press **Play** and drag a point to hear the curve as the song passes through its clip. Select the instrument track and open **Controllers** to watch its mapped knob follow the edited curve. The curve stays visible on its track. Hold a note to hear a **Live** control follow the curve. For **Next note / phrase**, play another note to hear the new setting.

![The Synth Bass Tone knob following an unsaved automation curve during song playback](../../screenshots/arranger-live-curve-preview.png)

The arranger’s **Cancel** discards all pending edits and restores the last applied curve during playback. Choose **Apply** to keep all pending changes together. **Play edit** loops the selected draft independently of the song position. Performance save, autosave and native/CSD export retain committed definitions; unsaved curves remain session-only. Committed edits use arranger Undo/Redo. Undo can remove newly generated curves and keeps earlier musical edits available. A mapping change that splits or merges automation lanes starts a new clip history.

![Editing an instrument's CC curve directly inside a song-length clip](../../screenshots/clip-arranger-instrument-automation.png)

## Routing and reassignment

Set the shared MIDI channel in the instrument header. Its automation follows channel changes automatically. The curve editor shows the assigned CC. Changing one mapped CC retargets the lane and preserves its music. If controls sharing a lane move to different CCs, their complete automation is copied into independent lanes.

When mappings merge, identical automation combines automatically. If candidates differ, choose which complete lane survives; **Cancel** preserves both the old mapping and all automation. Use the arranger’s **Apply** or **Cancel** to finish pending edits before changing assignments. If a change fails, the previous settings keep playing and you can open the error for details.

Off mappings, removed controls and missing instruments retain their automation with a suspended warning. Suspended lanes send no MIDI. Reassignment uses the same split/merge rules. Removing the instrument groups its notes and curves under **Unassigned instrument**. Choose **Assign instrument** to reconnect them together. Curves resume when the destination has matching mapped controls.

## Step mode and compatibility

Step Mode and [Gate Mode](controller_sequencers.md#gate-mode) share local timing controls and Reset Value. Each has its own 128 cells. Shortening the grid keeps hidden cells. Switching modes applies to the lane and preserves all three datasets. The curve duration is independent of the grid.

To generate another curve on a Step or Gate automation lane, switch that lane back to Curve Mode first. Generation preserves its existing music and does not change the lane mode for you.

Use a current Orchestron version when sharing performances with instrument automation. Older performances retain their existing generic controller behavior.

For note instruments, mapped performance settings affect newly started notes or phrases. Continuous controls marked **Live** can change during playback; **Requires restart** controls retain their values until restart. See [Using Performance Controls](performance_controllers.md).

**Navigation:** [Up](performance.md) | [Previous](controller_sequencers.md) | [Next](live_status_and_safety_controls.md)
