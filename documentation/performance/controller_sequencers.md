# Controller Sequencers

**Navigation:** [Up](performance.md) | [Previous](arpeggiators.md) | [Next](instrument_automation.md)

Controller Sequencers automate MIDI CC values using editable curves, discrete steps or rhythmic gates.

Use the pen beside the device name to rename it. See [Device Names](performance.md#device-names) for editing controls, validation, and import/export behavior.

See [Sequencer timing](sequencer_timing.md) for triplets, beat grouping and editing behavior.

## Open and close the editor

Double-click a pattern in Arrange to open its editor. Closing the editor ends **Play edit** and keeps the draft. The arranger **Apply** commits pending edits across tracks together. **Cancel** discards the pending batch.

## What A Controller Sequencer Does

A controller sequencer sends timed MIDI Control Change messages on its selected channels. **Curve Mode** (the default) samples an editable curve. **Step Mode** sends an integer at each populated grid cell. **Gate Mode** sends a pulse and returns to a reset value automatically. The mode applies to every pattern on the track. Switching modes keeps all three sets of edits.

Typical uses:

- filter sweeps
- morph controls
- modulation depth animation
- macro movement synchronized to transport

## Adding / Removing Controller Sequencers

To keep a controller beside the notes, stop the engine and choose **Add track → Controller** on the instrument header. Set **CC** on the new track, then use **+** to add a clip and add a pattern inside it. The track sends only on the instrument’s MIDI channel. It follows channel changes and falls silent if you remove the instrument from the rack. Use **Assign instrument** to reconnect the group.

For a **Trance Gate** insert, match **Gate MIDI channel** to the instrument and use CC24 for the gate level. For **Stereo Moog Filter**, match its MIDI channel and use CC20 for cutoff or CC21 for resonance. Both examples default to channel 16. Restart the rack after changing the insert’s MIDI settings.

For a standalone controller, choose **Add track… → Controller** below the timeline. Open the first pattern and choose the target channels and CC number in **Settings**.

Select a clip on the track to access **Remove track**. A performance can contain up to 16 controller sequencers.

## Per-Controller-Sequencer Controls

Each controller sequencer provides:

- Running/stopped state badge
- `Controller #` (`0..127`)
- **MIDI Channels** checkboxes for standalone tracks, 1–16 in one row beside `Clear Steps`
- `Meter` (`2..7` over `4` or `8`)
- `Subdivision` (1, 2, 3, 4, 6 or 8 steps per local meter beat)
- `Advanced timing → Playback speed` (`1:1`, `2:1`, `3:2`, `4:3`, `3:4`, `5:4`, `4:5`, `7:4`)
- `Pattern length` (every integer from 1–32 local beats, subject to 128 steps)
- CC label preview (`CC N`)
- **Curve Mode / Step Mode / Gate Mode** selector
- Curve editor or step grid
- **Reset Value** (`0..127`, default `0`) in Step and Gate modes
- **No startup reset** (off by default) in Step and Gate modes
- **Gate duration** (1–99%, default 50%) in Gate Mode

### MIDI Channels

On a standalone track, check the channels that receive the sequencer’s CC messages. All 16 are checked by default (OMNI); at least one must remain checked. The row scrolls horizontally on narrow screens. This is a track setting shared by all its patterns.

Changing channels keeps playback running. In Curve Mode, newly selected channels receive the current value and removed channels keep their last value. In Step Mode, added and removed channels receive **Reset Value**. Channels that stay selected hold their value until the next populated step.

Selections survive Save/Load Performance, browser reload, native JSON/ZIP export/import, and both CSD export modes. Older performances without the setting load with all 16 channels checked.

### Pattern Length (1–32 local beats)

This defines the pattern repeat length relative to the controller sequencer's own timing. Step and Gate modes show `length × subdivision` cells, up to 128; shortening hides trailing cells without deleting them. Keypoints stay normalized across the full pattern duration, so the same curve shape stretches automatically when you choose a longer beat length.

`Advanced timing → Playback speed` changes how quickly the controller sequencer moves through that curve relative to the shared transport. Faster ratios create repeating automation polyrhythms without changing the stored keypoint positions.

## Instrument-bound automation

Choose **Add controller lanes** in the instrument header. Select the controls you want to automate, then choose **Empty lanes** or **Four master beats from beat one**. To follow a musical clip’s duration, select that clip first and choose **Match selected clip**. Choose **Apply** in the dialog. Each lane follows its instrument. See [Instrument automation clips](instrument_automation.md) to draw curves and change mappings.

## Edit patterns in the arranger

Editing a pattern’s controller values changes every linked use. For a filter sweep in just one repeat, choose **Shared content → Create variation here**. Use **Play edit** to hear the result alongside the other tracks during playback.

Assemble patterns, groups, supergroups and rests directly inside clips. See [Patterns and Reusable Phrases](pattern_pads_and_pad_looper.md) for linked content, variations and structural editing.

## Gate Mode

Open the pattern’s **Settings** and choose **Gate Mode**. Set **Subdivision** to **Sixteenth notes**, **Gate duration** to **50%** and **Reset Value** to **0**. Choose the CC number and channels that control your instrument. Return to the grid by closing **Settings**.

![Gate Mode settings with a 50% duration and sixteenth-note subdivision](../../screenshots/controller-gate-settings.png)

Click four consecutive blank cells. Each click sets the value to **127**. You now have four pulses per quarter note in 4/4. At 120 BPM each pulse lasts 62.5 ms, followed by 62.5 ms at zero.

![Four separate pulses followed by a longer pulse across steps 5 to 7 and varied pulse levels](../../screenshots/controller-gate-mode.png)

- Enter a value from **0 to 127** and press Enter or leave the cell. Delete the value to clear a pulse.
- Turn on **HOLD** under the cell *after* an attack to replace that cell with a continuation. Turn it off to leave a blank cell. A HOLD without a preceding pulse has no effect.
- **Gate duration** controls the last cell of a pulse. At 50%, a value followed by two HOLD cells lasts 2½ steps. A pulse always ends within its pattern.
- **Reset Value** is the level between pulses. To make rhythmic dips, try a reset of 127 and pulses at 0. A blank cell sends nothing.

Duration and reset apply to the track. Stopping, seeking, muting or cutting a pattern short releases an open pulse. Starting in the middle of a HOLD waits for the next attack. Both CSD exports include the programmed pulses and their returns.

## Step Editor and Reset Value

Enter a whole number from **0 to 127** in a cell. Press Enter or leave the cell to apply; Escape cancels. Delete the text to leave a cell empty. Empty cells send nothing and the receiver holds its previous value. Zero sends a real CC message, and repeated identical values each send again at their own step. Beat/bar groups and the highlighted playing step follow the device's own meter, subdivision and playback speed.

Live playback and CSD (MIDI) retain those repeated messages. CSD (SCORE) can omit writes that leave the receiving channel/CC unchanged, preserving playback and all authored step data. Enabled startup writes remain. Exports with note-triggered `initc7` patches retain repeats. See [offline export](performance_import_export.md#offline-render-export-export-csd-midi--export-csd-score).

By default, **Reset Value** goes to the selected CC and channels on start, before the first step and notes. Choose a value that suits the receiving instrument. For instance, 0 silences a mixer send.

To keep the receiver’s own starting value, open the track’s **Settings** in Step or Gate Mode and check **No startup reset**. Empty steps then leave the receiver alone until the first programmed event. The setting covers every pad on the track, including audio and both CSD exports. Curve Mode is unchanged.

![Keys level track settings with Step Mode and No startup reset selected](../../screenshots/controller_no_startup_reset.png)

Gate pulses still return to **Reset Value**. Stop and finite endings still send MIDI resets. When you press **Stop**, mapped mixer and rack controls last changed by the song return to their own initial settings. **Pause** holds values for Resume and releases open gates.

A seek during playback sends Reset Value, then continues from the new position without replaying earlier cells. A stopped seek sends nothing. Pattern changes, loops and arrangement rests hold the last received value without resetting. **Play edit** follows the startup setting on entry and resets it when restoring playback.

Entering Step Mode while running sends Reset Value unless **No startup reset** is checked. Leaving it resets the old step output before the curve takes over. Editing Reset Value takes effect on the next reset. Reset messages obey lane mute/solo, and only address the selected CC/channel pairs; no automatic “Reset All Controllers” message is sent. Sources sharing a CC/channel still use last-message-wins behavior.

See [Granular Capture](../instrument_design/granular_capture.md) for a complete four-lane stutter, freeze, capture and granular step pattern.

## Curve Editor Interactions

Double-click a curve pattern to edit it below the timeline. The clip shows a preview. Open **Settings → Curve point · Position / Value** to enter exact values. The percentage range shows how much of the pattern the clip plays.

When all keypoints have the same value, the curve appears as a horizontal line across the editor. This also applies to the minimum (`0`) and maximum (`127`) CC values.

Supported interactions:

- Click background to add a point (interior points only)
- Drag a point to change position/value
- Double-click an interior point to remove it
- Endpoints are boundary anchors (positions remain at start/end of the curve)

Start and end values are independent. While dragging either endpoint, it snaps to the
opposite endpoint's value when the difference is **3 CC units or less**. An amber
horizontal guide, endpoint rings and an **Endpoint snap** value label show the snap.
Hold **Shift** to disable snapping; pressing or releasing Shift also works without
moving the pointer during a drag. Only the dragged endpoint changes. Numeric entry
stays exact and never snaps. Interior points do not snap to the endpoints.

For a smooth transition between patterns, match the end of one curve to the start of the next. Try **20 → 50** followed by **50 → 90**. For a repeating curve, match its start and end to avoid a jump. Adjust the nearby points if the speed of the movement changes abruptly.

Save/load, native bundles and MIDI/SCORE exports retain independent endpoint values.
Existing closed curves keep their shape; an omitted end point still defaults to the
start value. Curve playback continues to send only changed CC values.

### Visual Playback Indicators (When Running)

When the main transport is running and the controller sequencer is enabled, the editor shows:

- a vertical playback position line
- a marker showing the currently sampled CC value on the curve

This makes it easy to understand exactly what value is being sent at each transport moment.

## Live Use Notes

In **Live**, find the controller’s target MIDI channels beside its name. Its pattern pads line up with the melodic and drum pads above it. Scroll the controller row sideways to reach more curves while keeping the other instruments’ pads in place.

![Filter automation, melody and drum tracks with their Live pattern pads aligned](../../screenshots/perform-live-controller-row.png)

- You can edit curves, steps and gates while the song plays. Changes take effect without restarting the song.
- See [Editing During Playback](live_status_and_safety_controls.md#editing-during-playback) for failure handling and transport behavior.
- Open the pattern you want to edit, then use **Play edit** to audition its draft.
- You can combine automated controller sequencers with manual MIDI controller knob lanes on the same performance page.
- If you automate the same CC number from multiple sources, the last-sent value wins at the MIDI receiver side (plan mappings accordingly).

## Inline automation editing

Generated instrument automation curves can also be edited directly inside an expanded clip. See [Instrument automation](instrument_automation.md) for generating curves tied to rack controls.

![Controller curves inside the arranger](../../screenshots/clip-arranger-instrument-automation.png)

**Navigation:** [Up](performance.md) | [Previous](arpeggiators.md) | [Next](instrument_automation.md)
