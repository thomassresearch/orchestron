# Melodic Sequencers and Step Editing

**Navigation:** [Up](performance.md) | [Previous](sequencer_timing.md) | [Next](drummer_sequencers.md)

Melodic sequencers are step-based pattern sequencers used for note playback.

This page covers the **melodic sequencer** editor. Drum-machine style programming is documented in [Drummer Sequencers](drummer_sequencers.md).

Drag a [Scratchpad](piano_rolls.md#keyboard-scratchpad) badge onto a step to replace the pitch and chord together. The preview shows the proposed change. A single note clears the chord. Velocity, Hold, timing and strum settings stay in place. Chromatic chords are welcome. If the pitches cannot be reproduced exactly, the step stays unchanged and you can use Score instead.

Use the pen beside the device name to rename it. See [Device Names](performance.md#device-names) for editing controls, validation, and import/export behavior.

See [Sequencer timing](sequencer_timing.md) for triplets, beat grouping and editing behavior.

## Open and close the editor

Double-click a pattern in Arrange to open its editor. Closing the editor ends **Play edit** and keeps the draft. The arranger **Apply** commits pending edits across tracks together. **Cancel** discards the pending batch.

![A saved C–D–G pattern below the Arrange timeline, with the lane, editing scope and Play edit visible](../../screenshots/first-performance-pattern.png)

## Global Sequencer Clock

The sequencer section contains a global clock with:

- Running/stopped state badge
- `BPM` field (range `30..300`)

The backend runs the step timing (native runtime clock), which reduces browser timing jitter during playback.

## Adding / Removing Melodic Sequencers

Choose **Add track → Melodic** in the arranger, choose the destination instrument under **Destination** and confirm with **Add track**, then double-click the first clip to edit its pattern. Select a clip on the track to access **Remove track**. A performance can contain up to 16 melodic sequencers.

## Per-Sequencer Controls

The title bar identifies the track and pattern. Open **Actions** from the note grid or from **Settings**. To rename the track, use the pencil beside its name in Arrange.

![Melodic pattern toolbar with the Actions menu open](../../screenshots/melodic-pattern-actions.png)

The melodic pattern editor provides:

- sequencer state badge (running/stopped or queued start/stop state)
- **Actions** with **Markov Generator** and **Clear Steps**
- `MIDI Channel` (`1..16`)
- `Scale` (root + scale type)
- `Mode` (Ionian, Dorian, Phrygian, Lydian, Mixolydian, Aeolian, Locrian)
- `Meter` (`2..7` over `4` or `8`)
- `Subdivision` (1, 2, 3, 4, 6 or 8 steps per local meter beat)
- `Advanced timing → Playback speed` (`1:1`, `2:1`, `3:2`, `4:3`, `3:4`, `5:4`, `4:5`, `7:4`)
- `Pattern length` (every integer from 1–16 local beats; whole bars show both units)

The step editor width is derived from the sequencer's own timing and length:

- steps per beat = the sequencer's selected `Subdivision`
- pad steps = `beats * steps per beat`
- default timing (`4/4`, grid `4`) gives `16` steps for a `4`-beat pad
- odd meters can still use matching one-bar pad lengths such as `3` beats in `3/4` or `5` beats in `5/4`

`Advanced timing → Playback speed` changes how quickly the sequencer advances relative to the shared transport beat without changing its stored pad length, meter, or grid:

- `1:1` keeps normal speed
- ratios above `1:1` make the melodic sequencer run faster
- ratios below `1:1` make the melodic sequencer run slower

This is separate from `Meter` and `Subdivision`, so you can combine polymeter and true polyrhythm on the same performance page.

### Queued Start/Stop State Labels

When changes are queued to take effect at the next cycle boundary, the sequencer state label can show queued states such as:

- starting at step 1
- stopping at step 1

## Scale, Scale Type, and Mode

Orchestron separates:

- Scale root (for example `C`, `Db`, `F#`)
- Scale type (`major`, `neutral`, `minor`)
- Mode (7 diatonic modes)

This supports guided note entry and better readability in the sequencer step editor and piano roll highlighting.

## Edit patterns in the arranger

Double-click a pattern inside an expanded clip to open this editor. The breadcrumb identifies the occurrence being edited. **Play edit** auditions its draft; during song playback, other tracks continue. **Apply** lets you update **Only this occurrence** or **All linked occurrences**. Cancel keeps the draft.

Assemble patterns, groups, supergroups and rests directly inside clips. See [Patterns and Reusable Phrases](pattern_pads_and_pad_looper.md) for linked content, variations and structural editing.

## Step Editor (Per-Step Note Programming)

The drag handle, step number, properties menu (⋮) and **HOLD** share one row. The note, chord, octave and velocity fields line up across the pattern.

![Melodic steps 98 through 101 with aligned headers and note fields](../../screenshots/melodic-step-headers.png)

Each step cell supports:

- Rest or note selection
- Chord selection, including the standard `5` power chord (root + perfect fifth)
- Hold toggle (`HOLD`)
- Octave field (separate from pitch class)
- In-scale/out-of-scale status display
- Playhead highlighting during playback

### Step Note Entry Workflow

Each step has a pitch-class dropdown grouped into:

- `Rest`
- In-scale notes (for the current sequencer scale/mode)
- Out-of-scale notes

The octave is edited separately via the `OCT` field.

This split note/octave design makes pattern entry faster than selecting full MIDI note numbers.

### Theory Aids In Steps

- In-scale notes are highlighted
- In-scale notes show degree labels (`1..7`)
- Out-of-scale notes remain selectable (for chromatic writing)
- Enharmonic note labels are available where relevant (for example sharps/flats)
- Chord choices are grouped as none, diatonic, or chromatic for the selected step root and mode. A `5` power chord is diatonic only when both the root and perfect fifth are in the current mode.

### Hold Toggle

Each step includes a `HOLD` toggle.

Use `HOLD` to sustain behavior across steps according to the sequencer runtime logic and the note/gate pattern.

### Step Cell Visual States

Step cells visually indicate:

- Active playhead step (when the melodic sequencer + transport are running)
- In-scale programmed note
- Out-of-scale programmed note
- Rest / hold combinations

## Markov Generator

In the pattern editor, open **Actions → Markov Generator**. **Pitch** uses the edited pattern’s scale and mode, its upper root and a rest. **Octave** chooses the register. **Duration** measures the time to the next event in local grid steps. A sustained note becomes one attack followed by HOLD steps.

On a pattern that contains notes, **Keep pitches** uses the exact pitches present when you opened the generator, including octaves and chord tones. **Keep durations** uses the existing note lengths, including HOLD steps. Each switch learns its own transition percentages. If C leads to D twice and to E once, the C row starts at 66.7% for D and 33.3% for E. The count includes the transition from the last event back to the first.

**Start** uses the first event. Notes starting together share an onset, and each can lead to any note at the next onset. A silent gap counts as one Rest in the pitch graph. A state that never occurs uses the overall frequencies of the observed destinations. Your edge edits carry through **Generate** and **Play**. Turn a switch off and on again to relearn that graph from the pattern.

![Markov Generator with compact preset controls above the graphs and the pattern preview beside Play and Generate](../../screenshots/markov-generator.png)

Drag the lower-right corner to give the graphs more room. The preset controls stay above each graph. On narrow screens, the graphs stack and the preview moves above the playback buttons.

1. Choose a **Phrase length** in each graph. The menu shows fractions that divide the pattern into whole steps. On a 16-step pattern, try eight steps of pitch over four steps of rhythm. Reverse the lengths to repeat the pitch order with different timing.
2. Drag a percentage up or down to change it immediately. Hold **Shift** for fine control. Click a percentage for a slider and exact entry, then choose **Apply** or **Cancel**. Other active destinations share the remainder proportionally. Lowering a 100% edge shares the remainder equally.
3. Press **Play** to loop the take through the track’s instrument. Change an edge and apply it to hear the same seed with the new probabilities. **Generate** draws another take. The graphs highlight the sounding states. If the phrase cannot fill the grid or return through an allowed transition, the last successful take with the current filters remains available.
4. **Use pattern** writes the displayed take into the open pattern. **Close** discards it. For an arranger clip, choose the arranger **Apply** before **Save Performance**. Unstored generator settings stay in the editing session. Stored presets stay in the performance even when you close without using the take.

The rhythm repeats its durations and rest positions. Every pitch phrase uses the same ordered pitches and rests, which requires equal event counts in its repeated windows. Changing the track’s playback speed changes how fast the pattern sounds.

### Explore and edit transitions

Drag the background to rotate, Shift-drag to pan and scroll to zoom. Click the zoom percentage to reset. Nearer nodes and arrows appear brighter. Select a node or use **From** to highlight outgoing transitions, including zero weights. **Start** controls the first event. For larger sets, page through destinations while keeping the selected source. **Matrix** shows sources down the left and destinations across the top. Type a percentage and press Enter.

Drag a node vertically to set **Activity**. As it fades to grey, its ring and percentage show how much remains. Double-click to restore 100%. Right-click to switch between zero and the previous level. You can also use the arrow keys or enter an exact activity in Matrix.

At 50% activity, a 40% incoming transition drops to 20% when the other nodes are fully active. Each row shares the difference among allowed destinations, respecting their activity limits. Zero edges stay closed. If the row cannot reach 100%, raise activity or open another edge. The last valid preview stays available.

### Reuse presets across patterns

Each performance has ten shared **Pitch** slots and ten independent **Duration** slots. Select a number, enter a name and choose **Store**. A dot marks a compatible preset. A triangle means the states differ. **Recall** copies the weights, Start row, activity levels and disabled states into the current graph. Your seed and phrase lengths stay unchanged. Editing a recalled graph leaves the slot intact. **Replace** and **Clear slot** ask for confirmation and affect the whole performance.

Pitch must match the same notes including octaves and Rest. Drum hits use the same bank and require matching row identities and combinations. Duration and hit spacing match by musical length across grids. For example, one step at four steps per quarter note matches two at eight. A graph with more than 129 states can still generate music, but cannot be stored as a preset.

Choose **Save Performance** to keep the banks. Native performance and project exports include them. CSD SCORE and MIDI exports contain the resulting music without the presets.

## Early and Late Notes

Timing moves an individual attack by **−50% to +50% of one local step**, in 1% increments. Zero means **On grid**. The millisecond readout follows the current tempo, grid and beat ratio: at 120 BPM with 4/4, Subdivision 4 and speed 1×, −20% is 25 ms early. Timing belongs to each pad and does not change its length, meter or playback speed.

Moving a note also moves its release, preserving its length and any HOLD extension. A following attack can shorten an ordinary preceding note to avoid overlap. Timing moves the entire chord, including its strum. Strummed notes retain their individual durations and can overlap later steps. For coincident ordinary attacks, the later logical step wins; for strummed notes this applies only to identical pitches.

An early first step plays before the boundary when the same pad repeats. On a fresh start or a different-pad launch it plays at the boundary instead. Queued stops, pauses and finite arrangement ends suppress repeat anticipation. A command received after an anticipated attack has already sounded cannot undo that attack.

Copying steps or pads preserves timing. Clear Steps resets it. Inactive drum cells retain their timing for reactivation. Old performances load on grid; Save/Load, browser restoration, native bundles and both CSD export modes preserve offsets. Timing edits during playback use the normal coalesced live-edit workflow.

Right-click a melodic note or chord, press **Shift+F10** while focusing a step, or click its **⋮** button to open **Step properties** above the grid. Use the **Timing** slider or signed percentage field; the reset arrow restores zero. Timing remains available for rests. Nonzero timing appears as a clickable badge in the step. The slider supports arrow keys; the note/chord copy handle also copies timing.

## Strummed Chords

In **Step properties**, select **Strum → Low → High** or **High → Low**. Notes play in pitch order, including the chord's octave and voicing. **Off** plays the chord together. **Spread** sets the time from the first to the last note as an integer **0–100% of one local grid step**; the slider, percentage field and reset share the same value. The millisecond readout follows tempo, meter, subdivision and playback speed. Spread uses the next grid boundary, even if that step is empty.

For a three-note chord at 120 BPM, 4/4, Subdivision 4 and speed 1×, a step lasts 125 ms:

| Spread | First note | Second note | Last note |
| --- | --- | --- | --- |
| 0% | 0 ms | 0 ms | 0 ms |
| 40% | 0 ms | 25 ms | 50 ms |
| 100% | 0 ms | 62.5 ms | 125 ms |

Timing shifts all these attacks together. At 100%, the last note lands at the next step relative to the shifted start. Each note keeps the original chord duration, including HOLD extensions, so later notes may overlap following steps. A repeated pitch retriggers: the newer note replaces that pitch's old release. Different pitches sounding together at a step boundary are retained. This is one strum per chord occurrence; melodic steps have no ratchet controls.

Select a note and chord to enable Strum. Removing the chord or changing the note to a rest disables strumming but retains the settings for reuse. **Off** retains Spread; **0%** plays simultaneously. A compact **↑ 40%** or **↓ 40%** badge opens the same panel. Step/pad copies, hidden steps, saves, browser restoration and native bundles preserve the settings; **Clear Steps** resets them. MIDI and SCORE exports use the same attacks and durations.

The panel edits the displayed pad and closes on pad changes, collapse, removal, New/Load/Import, or Escape. Direction, spread and timing edits to a strum already in progress apply on its next occurrence; live HOLD edits still update its release. Same-pad repeats can carry delayed notes across their boundary. Stops, seeks, a different pad, arrangement rests and finite endings cancel unfinished strums and release their notes.

## Clear Steps

Choose **Actions → Clear Steps** in the editor toolbar and confirm to empty the pattern you are editing. Choose **Cancel** to keep the steps. If the pattern is shared, check the editing scope before clearing.

## Related Features

- Linked patterns, local variations, transposition and grouping are documented in [Patterns and Reusable Phrases](pattern_pads_and_pad_looper.md).

**Navigation:** [Up](performance.md) | [Previous](sequencer_timing.md) | [Next](drummer_sequencers.md)
