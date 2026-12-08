# Song Materials acceptance scenarios

[Overview](README.md) · [Feature specification](specification.md) · [Implementation plan](implementation-plan.md)

See the [implementation record](implementation-record.md) for coverage and remaining manual checks. Run the musical examples against synthetic fixtures. Compare authored state by scoped identities and exact clock positions. For every rejected command assert unchanged authored state, selection, history cursor and asset ownership, except for explicitly completed library registration in A13.

## Collection and persistence

### A1. Build a collection across projects

In song A at 128 BPM and 4/4, select drums covering quarter beats [8, 40) and two bass windows [12, 20) and [28, 36) sharing a pattern. Group the three windows. Save as **Driving groove**. In song B collect a four-bar gated pad. Restart and open song C. Both entries remain searchable. The groove spans 32 beats, drums start at zero and bass starts at offsets 4 and 20. Ordinary Copy from A is unavailable in C. Collecting a second item never displaces the first.

### A2. Sections and shared content

Select [6, 42) over A1. Expect a 36-beat span with two beats of silence at each end. Repeat with [10, 32). Verify cropped drums and final bass, preserved source phase and no incomplete group. Exercise joined windows, overlapping complete groups, nested repeats, muted children, hidden score notes and transposition. Compare scheduled events inside the range against the source at the same tempo.

### A3. Draft versus checkpoint

Edit a note without applying it. Capture the visible draft, then collect the same passage from an earlier checkpoint whose patch has since changed. The first entry includes the edit. The second uses historical notes and sound. Neither operation applies the draft, restores an old patch into the library or changes the loaded project. Cancel a third capture and verify no new record.

### A4. Independent asset lifetime

Collect a sample kit, a SoundFont part and a DX7 part. Move and delete the source project, then run cleanup and restart. Verify original/prepared sample pairs, maps and cartridge slots still resolve. Two materials sharing a file retain one byte payload. Delete one material, then both after placement. Confirm remaining owners still play and only unreferenced files become eligible for cleanup.

## Placement and sound

### A5. Mixed reuse and creation

Drop A1 at quarter beat 64 in a 124 BPM destination with an equivalent drum rack on a different channel, an available bass definition and no bass instance. Expect one reused drum instance, one new bass binding, drums at [64, 96), bass at [68, 76) and [84, 92). Keep 124 BPM, drum gain, pan and Master. Both bass windows share a fresh definition. Drop again at 96 and edit the first drop. The second drop and material remain unchanged.

### A6. Sound identity and ambiguity

Repeat with a same-name changed patch, a renamed equivalent patch, two equivalent rack instances and two distinct source instances. Verify no name-only reuse, no overwrite, explicit disambiguation and no implicit merging. Change only the sample map, bank slot, controller override or insert bypass. Original sound creates a separate instance. Adapt shows the difference before reuse. Patterns only imports no sound resources.

### A7. Device compatibility and channels

Try mismatched grids, missing drum keys, incompatible controller modes, missing automation nodes, a stale sync target and exhausted MIDI channels. Each reports the affected lane and remedy before mutation. Repeat with a free channel and a valid ARP chain. Verify a unique ARP input, correct chord source and correct output owner. Confirm a controller with multiple target channels cannot silently gain unrelated receivers.

### A8. Collision and boundaries

Place a 16-beat section at 32 over an existing window [28, 52). Place blocks. Overwrite leaves [28, 32) and [48, 52) with correct crop offsets, even when copied content contains gaps. Insert time moves the original material at 32 onward by 16 beats. Unmapped tracks retain their positions. Test a drop beyond song end and restoration of the previous end on Undo.

### A9. Gated pad and shared controls

Use a pad with a private gate followed by reverb. Start with both inputs enabled at their defaults. Include channel 16 CC29 values 127 at beat 0 and 0 at beat 12 of a 16-beat range. Include CC24 at 0. Confirm one serial chain in order, no dry bypass, original parameters and controller timing. Crop away the trigger and check the boundary warning. Add a destination gate or a manual CC24 value of 127. Show shared receivers and competing control before applying. A second gate alone cannot clear the warning. Cancelling changes nothing.

Repeat with direct gating disabled on channel 12 CC55 and the LFO enabled on channel 15 CC31. Only 15/31 should be suggested as an active input. Disable the LFO too and expect no active pair. Preserve both switches and all four numbers across insertion, Undo and Redo.

### A10. Automation and routing boundaries

Remap an instrument-bound curve to an equivalent instance with a different rack ID. Preserve controller node identities and a curve duration longer than its note pattern. Review effects on existing notes. A missing node blocks. Add a shared return, a Master insert and an unrelated source feeding the return. Expect an explicit omission review, no unrelated imports and unchanged destination Master. Reject a broken route or feedback cycle.

## History, resilience and interaction

### A11. Atomic replay

Start with an earlier edit in history. Insert A5 with a new private effect and automation, then adjust an unrelated mixer strip. One Undo removes only additions, restores all displaced content and keeps that mixer change. One Redo restores the same IDs, channel, ordering, routes and groups. Undo again and make a different edit. Redo is unavailable and previous history still works. Exercise retention across the 25-entry boundary.

### A12. Replay conflict and portability

After insertion attach an external lane to the new instance. Undo must refuse to orphan it. Separately, occupy the required channel after Undo. Redo must refuse without advancing the cursor. Remove the conflict and retry. Save once applied and once undone. Test recovery, checkpoint load and native bundle reimport on an empty installation after deleting the original material. Redo from the undone state still restores required patches and assets. Both CSD modes exclude history-only sounds.

### A13. Failure and retry

Inject stale revisions, missing assets, oversized history, malformed IDs, invalid graph references, registration failure and a workspace switch during resolution. Verify no partial placement. Retry a timed-out create or registration with the same operation ID and expect no duplicate. If approved registration completed before the switch, show the retained library definitions, replan and reuse them. Cancel before approval writes nothing.

### A14. Draft, playback and compatibility

Collect from a draft during playback without interrupting audio. Try placing while running and while editing. Decline each prompt and verify playback or draft remains intact. Resolve explicitly and verify a fresh plan. Structural Undo and Redo also require stopped playback. Load older v1/v2 clip histories and legacy pad arrangements. Verify existing cross-version paste, ordinary clipboard clearing and legacy history still work.

### A15. Accessible end-to-end workflow

Perform A1 and A5 by drag and again by keyboard at the playhead. Compare resulting music and mappings. Check focus return, Escape, filter and tag editing, duplicate names, removal confirmation, panel collapse during drag and narrow layouts. Verify visible warnings, accessible names and integrated help in all four UI languages. Confirm a double submit produces one placement and one history entry.
