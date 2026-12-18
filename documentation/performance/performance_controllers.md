# Using Performance Controls

**Navigation:** [Up](performance.md) | [Previous](audio_mixer_and_routing.md) | [Next](../configuration/midi_setup_and_inputs.md)

<a id="performance-controllers"></a>

Use an instrument’s performance controls to adjust envelope times, tone or other sound parameters for your song. Each rack instance owns its settings, even when several instances use the same patch.


## DX7 banks

Open **Instrument controls** for a rack instrument that uses the [Orchestron virtual opcode `fm_dx7`](../instrument_design/dx7_voice.md), such as the supplied [Real DX7 instrument](../supplied/real_dx7.md). Choose a **Bank**, then a **Preset**, or click **◀** and **▶** beside either selector to move one entry at a time. Bank arrows skip empty cartridge slots and keep the current preset number. The dot-matrix display shows the bank and preset numbers in smaller type, followed by the voice name on one line. Its color matches the selected instrument in the compact rack. You can switch sounds while playing. Each new note takes the current sound and held notes keep their sound through release.

Bank **00 · Factory** contains the 32 built-in presets. In any bank, **00 · Editor voice** plays the voice saved on the node. Presets **01–32** play the numbered programs in the selected bank.

Click the magnifying glass beside the display and type at least two characters. After a short pause, the list shows matching bank and preset names across the factory bank and all cartridges loaded for this instrument. Choose a row to set both selectors, or press **Escape** to close the search.

### Edit a voice during playback

Click **Edit voice** to open the [DX7 voice editor](../instrument_design/dx7_voice.md) with the selected sound. While the instruments are running, use the keyboard or listen to the part in your song. New notes use the edits, including changes of algorithm. Held notes keep their original sound through release. **Cancel** restores the rack selection. The saved instrument and other instances stay unchanged.

![Live DX7 voice edits with the audition keyboard and locked cartridge destination](../../screenshots/dx7_live_editor.png)

To keep the sound while playback continues, choose **Export voice .syx** or [save it to a library bank](../instrument_design/dx7_voice.md#export-a-voice-or-build-a-bank). To use it on the instance, click **Stop instruments** in the editor, choose a **Cartridge slot** and **Program**, then **Store in instance**. An empty slot starts with 32 initialized programs. Confirm any replacement and click **Save** in the rack.

If an instrument has several DX7 nodes, **Source node** chooses the starting voice for preset 00. A numbered program or live edit plays the same voice on all DX7 nodes in that instance. Returning to preset 00 restores each node’s saved sound.

### Load a saved bank or SysEx file

Open **Manage banks** beside the selectors. Stop the instruments before changing cartridges. With **Open library**, select a saved bank and highlight the program you want to play. **Load into slot** copies the whole bank into the destination and selects that program. Repeat to refresh the copy after editing the library. To collect a cartridge from a performance, choose its slot, open the library, give the copy a unique name and click **Save bank**.

![DX7 rack with the Stage Collection cartridge, Edit voice and Open library](../../screenshots/dx7_instance_banks.png)

1. Choose a **Cartridge slot** from 01 to 16 and click **Import .syx**. Select a Yamaha DX7 32-voice cartridge to add it to the **Bank** menu. A single-voice file opens the editor so you can choose a destination program before storing it.
2. Use **Export bank .syx** to download a copy. To update an occupied slot, choose **Replace .syx** or **Remove**. Removing the selected bank returns the selector to the factory bank.
3. Click **Save** to keep your changes in the performance. It appears after a cartridge change and disappears after a successful save. You can edit several slots and save once. Use the main **Save Performance** command to keep changes to the bank and preset selections alone.

Save the performance to keep the imported cartridges with this rack instrument. Both CSD export modes include the selected sound and cartridges. If an imported envelope rate or level exceeds 99, it plays at 99.

![DX7 instrument controls in Arrange with search results showing bank and preset names](../../screenshots/performance_dx7_banks.png)

## Define a Controller

To add or wire a control, follow [Performance Controller](../instrument_design/performance_controls.md) in Instrument Design. The rest of this guide explains using controls already supplied by an instrument.

## Tune a Rack Instrument

In Arrange, click **Controllers** in the instrument header. For an arpeggiator, use **Controllers** beside **OUT** in the ARP header. Its instrument and dedicated inserts appear in the lower panel. Choose **Back to editor** to resume your open clip or pad. For a group of instruments, open **Compact rack**, click an instrument, Shift-click others and choose **Instrument controls**. Both paths show compact knobs, integer steppers and toggles below the Arrange timeline. In Live, **Instrument controls** opens the group in Mix.

**Mix → Rack** shows each instance’s controls beside its assignment. Related controls may appear in labeled groups such as Filter or Envelope. The layout adjusts to browser width and zoom without losing unfinished edits. To change group names or wiring, use [Performance Controller](../instrument_design/performance_controls.md).

![Compact controller groups with a horizontal four-control Envelope](../../screenshots/performance_controller_groups_compact.png)

**Float** retains its knob, caption, scale dashes, endpoints, LIN/LOG indicator and current value. Linear ticks are equally spaced; logarithmic ticks follow ratios and mark decade boundaries.

- Drag vertically, or use arrow keys. Hold Shift for fine adjustment.
- Enter an exact number below the knob; Enter or leaving the field applies it. Escape cancels.
- Home and End choose the endpoints. Double-click, Delete, or Backspace on the focused knob resets to the patch default.

**Integer** has two arrows above the number. Click ▲ to add one or ▼ to subtract one. Each button disables at its limit. Type a whole number or use Up/Down, Home and End. Enter or leaving the field applies an entry; Escape cancels it. Fractional entries are rejected, and whole numbers outside the configured range are clamped. Uncommitted drafts survive collapsing and expanding the rack.

**Bool** shows **On** or **Off** in the same row as the numeric values. Click the switch or its displayed state, or focus the switch and press Space or Enter. Off outputs `0` and On outputs `1`. Integer and Bool each provide a **Reset to patch default** button (↺), which removes the instance override.

![Mix → Rack with Level at 0.2, Frequency at 220 Hz and Enabled switched on](../../screenshots/performance_controller_types_rack.png)

Read the timing label under each rack control.

- **Live** follows knob edits and assigned CCs during a held note, a legato phrase and its release. Every connected input must accept K-rate.
- **Next note / phrase** takes effect when a voice starts. One initialization-only input makes all destinations use that timing.
- **Requires restart** applies to initialization-only controls on Continuous instruments.
- **Not connected** means the control has no destination.

![Live and next-note controls on the Feral Wire keyboard instrument](../../screenshots/performance_controller_held_notes.png)

Input formulas follow the same connection rules. If/Switch selectors remain initialization settings. Save the instrument after rewiring; changing a controller’s type or detected timing while it runs requires restarting the rack. Existing instruments are analyzed automatically when loaded or compiled. The same behavior applies with **Parallel playback**, including fallback to single rendering.

Audio file export and both CSD modes reproduce authored controller movement. A mapped knob starts at its saved rack value until its first delivered CC, including a value of zero.

![Stereo Flanger in the Instrument Rack with Live and Requires restart labels beneath its controls](../../screenshots/performance_controller_live_updates.png)

For an instrument using [`midi_legato`](../instrument_design/midi_legato.md), initialization-only settings are sampled at the start of each **phrase**. Touching and overlapping notes keep the same voice; the next note after a gap reads current values.

For sound-specific settings and recipes, see [Instrument and Effect Guide](../supplied/supplied.md). The same rack controls work across instruments, even when their parameter names differ.

<a id="granular-synthesis"></a>
<a id="stereo-chorus-depth"></a>

See [Supplied Instruments](../supplied/instruments.md) for more examples, or try adjusting the depth of [Stereo Chorus](../supplied/stereo_chorus.md).

## Receive MIDI CC in a Performance

In **Mix → Rack**, select **MIDI CC** 1–50 on a control or choose **Off** to remove its mapping. Save the performance to keep the mapping on that rack instance. Note instruments receive on their note channel. Several controls can share a CC.

A Continuous instrument or effect can receive CCs on its **Live** controls. Open **Effect MIDI channel** above its controls. You can change this setting during playback.

- **Automatic** shows the channel in use. An insert follows its host instrument’s note channel. A shared effect, Master insert, Continuous source or insert on another Continuous instrument follows the mixer channel, initially 16.
- **1–16** keeps a fixed channel even if the host or mixer channel changes.
- **Off** pauses the effect’s mapped controls and [automation lanes](instrument_automation.md). Your assignments and curves stay in the performance. Choose a channel again to resume.

Changing the channel clears the live CC override. The control returns to its initial value until another CC arrives. The effect keeps running. Its own MIDI inputs, such as a filter wired to `ctrl7`, keep their original channels.

![Autopanner following its host on channel 3 with three Live controls mapped to CCs 21–23](../../screenshots/autopanner_controls.png)

The engine must be running, although the arranger may be stopped. External input
uses the selected session MIDI input; manual MIDI controller lanes and controller
sequencers also work. Ordinary MIDI delivery continues, including any patch-authored
CC response. Muted controller lanes do not change mapped settings.

| Type | Incoming CC value 0–127 |
| --- | --- |
| Float | Scale across Minimum–Maximum using the controller’s LIN/LOG scale |
| Integer | Scale across Minimum–Maximum and round to the nearest integer; ties go toward positive infinity |
| Bool | 0–63 is Off; 64–127 is On |

Values 0 and 127 reach the exact endpoints. MIDI has 128 positions, so large integer
ranges skip some values. In **Rack** and **Instrument controls**, the amber readout follows the latest delivered CC. A fixed mark shows a knob’s initial position. Hover to compare the initial and live values and see the channel and CC.

![Live MIDI values on a linear knob, integer stepper, switch and logarithmic knob](../../screenshots/performance_controller_live_values.png)

Manual edits set both values. The next CC takes over, even if it repeats the previous message. To keep the live position, open **⋯** (or right-click or press **Shift+F10**) and choose **Use current value as initial value**. Pausing holds song automation. Stopping restores the initial values for controls last changed by the song, as in the [mixer](audio_mixer_and_routing.md#automate-a-fader-pan-or-send). Saving during playback keeps the initial values.

Changing the assignment restores the initial value and waits for the next matching CC. **Off** restores the initial value and removes the mapping. **Reset to patch default** keeps the assignment.

The timing label applies equally to knob edits and MIDI delivery. Native bundles preserve the
assignments. Both CSD export modes preserve authored CC-driven changes; external
hardware gestures are not recorded into the arrangement.

![Mix → Rack with MIDI CC 25 assigned to Amount, 22 to Count, 23 to Enabled and 24 to Time](../../screenshots/performance_controller_midi_assignments.png)

## Save, Reload, and Export

Untouched controls follow the patch default. After a manual edit, an explicit instance override remains until reset, including when it is subsequently set to the current default. App state retains edits immediately through the existing persistence workflow; Save Performance is required to update a saved performance. Native JSON/ZIP bundles and both CSD (MIDI) and CSD (SCORE) exports preserve instance values. The CSD contains its initial settings and runs without a controller client. Mouse edits do not send MIDI CC. Optional assignments receive CC input as described above.

Controls are identified independently of their labels, so duplicate labels can appear. Changing the selected patch clears its overrides. Editing a patch range clamps saved values. Changing to Integer rounds overrides to the nearest integer (ties toward positive infinity) and clamps to the range. Changing to Bool maps values below `0.5` to `0` and values at least `0.5` to `1`. Deleting a controller removes its override. These adjustments show a notice in the rack; untouched defaults remain implicit. Standalone patch export uses defaults. Isolated [draft audition](../instrument_design/runtime_panel_and_compilation.md#audition-a-draft) starts from defaults and offers temporary compact controls; its values survive an audition restart for the same draft but never change a saved performance.

Explore width with [Stereo Widener](../supplied/stereo_widener.md), distortion with [Bit Crusher](../supplied/bit_crusher.md), or pitch intervals with [Harmonizer](../supplied/harmonizer.md). Check each controller’s **Live** or **Requires restart** label to see when edits take effect. Harmonizer aligns its dry signal with its measured 32 ms processing delay at 48 kHz.

## Automation from instrument clips

Choose **Add controller lanes** in the instrument header to select individual mapped controls and fixed `midictrl` CCs. Start with empty lanes or four-beat curves, or select a musical clip first to match its duration. **Automation** shows or hides the resulting lanes. Routing follows this rack instance and retains suspended automation when assignments are switched Off. Curves support song-length durations, ten points and editing directly inside clips. See [Instrument automation clips](instrument_automation.md) for generation and split/merge rules. A Live control follows the curve while the note sounds.

**Navigation:** [Up](performance.md) | [Previous](audio_mixer_and_routing.md) | [Next](../configuration/midi_setup_and_inputs.md)
