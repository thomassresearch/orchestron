# Song Materials feature specification

[Overview](README.md) · [Implementation plan](implementation-plan.md) · [Acceptance scenarios](acceptance.md)

## 1. User outcome and boundaries

A musician can gather several ideas from different songs, close the originals, open a work in progress and arrange those ideas together. Each placement produces ordinary editable clips, tracks and rack bindings. Nothing in playback requires the source project or the materials library.

The collection belongs to one Orchestron installation and survives workspace replacement, project moves, restarts and source deletion. A material is immutable apart from its name, notes and tags. Collect again to make a variation. A source link is descriptive and may become unavailable. Removing a material never deletes a placement. Saving or exporting a song includes its resulting authored state, never the collection.

Target the clip arranger. Use the existing conversion workflow for legacy arrangements. Leave legacy editing, the ordinary [version clipboard](../../documentation/performance/multitrack_arranger.md#copy-clips-between-versions), whole-project import and live launchers unchanged. An unplaced Manual pad, live MIDI performance or rendered audio selection is outside the first release.

## 2. Collect an idea

1. Select one or more clip headers, a named group, or a ruler range on selected tracks. Choose **Add to Song Materials** beside the existing copy command. Offer the same action in **Project → History → Browse clips** for saved checkpoints without loading them.
2. Freeze the displayed musical and structural draft together with its effective device and rack state. Label unsaved content **Current edits**. For checkpoint capture use that checkpoint's definitions, settings and assets even if a library patch has since changed. Never apply, save or switch the source as a side effect.
3. Show a compact timeline, source name and version, original tempo, meter, span, selected lanes, instruments and inserts. Suggest the group name or a short source-and-position name. Require a nonblank name. Allow duplicate names, optional notes and tags.
4. Show **Included**, **Suggested** and **Needs attention** dependencies with reasons. A musician can add a related controller lane, omit an insert or deliberately collect **Patterns only**. Recalculate the preview after each change. List any omitted send, external control or missing sound explicitly.
5. **Save material** creates one durable entry after validation. Keep the selection and draft open. On error keep the dialog and identify the affected track or asset. Cancel leaves no entry. Saving twice intentionally creates two independent entries.

### Selection rules

- Whole windows span the earliest selected start through the latest selected end. Include all parts of joined windows. Keep inter-track offsets and gaps. A section uses the exact half-open ruler interval, including leading and trailing rests. Slice intersecting windows using the existing section operation. Reject empty selections.
- Normalize positions to the selection origin using arranger ticks. Preserve exact beat ratios, local meter, grid, phase within cropped windows, repeat counts and tails, muted placements, hidden score notes, velocities, durations and transposition at every level. No MIDI flattening.
- Retain each complete clip group, including overlapping memberships. A partial group contributes only its selected windows, without a dangling group. Follow nested pattern, group, supergroup, preset and profile references once per owning scope. Keep full referenced definitions for later editing.
- Include only the chosen time span of added control lanes. Never silently extend the selection to chase a prior command or capture a later release. Warn about a held value, missing initial trigger or release outside the range. Offer **Change range** or explicit acceptance of the boundary behaviour. No invented controller events.
- Copy authored settings, including intentional placement mutes. Exclude transport position, queued launches, temporary audition values, live MIDI state, session Mute/Solo, source undo history and engine configuration.

## 3. Find and place an idea

Open **Song Materials** beside the arranger. Show recent entries first with a lane miniature, name, tags, source, original BPM and duration in beats with source bar context. Search names, tags, notes, instrument names and source titles. Allow rename, tag editing and confirmed removal. An empty panel explains the selection command. Provide keyboard access, visible focus and text equivalents for colours and drag feedback.

Drag an entry onto the timeline. Snap the origin to the destination grid and show every lane as a ghost at its relative offset. Hovering a compatible row suggests a target for the first compatible source lane. Show the actual mapping before accepting an override. Dropping over blank space allows track creation. **Insert at playhead** opens the same review without dragging. Escape cancels. Selecting a subset of an entry is a follow-up. Collect smaller entries for separately reusable parts.

| Sound choice | Behaviour |
| --- | --- |
| **Original sound** (default) | Reuse equivalent instances, otherwise reconstruct captured sounds and private inserts. Destination Master and room effects may change the result. |
| **Adapt to performance** | Prefer compatible existing instances of the same patch even with different settings. Show changed sounds and allow explicit substitutions. Add missing sounds by default. |
| **Patterns only** | Use chosen compatible destination lanes. Create no rack entries, patches, routes or effects. Require explicit compatible targets for included automation or explicitly omit those lanes. |

Offer **Use existing sound** per source in review. A music-only material offers only Patterns only. Show source → destination, reuse/add decisions, channel changes, track creation, omitted dependencies and warnings. Recompute the entire plan after any override. A clean, unambiguous default drop can apply immediately. Always review substitutions, new library definitions, shared controls, omissions, insert-time edits and overwrites. Never silently downgrade Original sound.

Use **Place** by default. Occupied windows block placement on the chosen lane. Offer another lane, **New track**, **Insert time** or **Overwrite**. Insert shifts only mapped tracks by the full span. Overwrite replaces that interval including gaps, preserving outside fragments. Show affected tracks and span before confirmation. Extend song end as needed. Keep destination tempo, meter, loop settings, engine and Master. Do not stretch audio or rescale Hz and second-based parameters. Display a timing warning for tempo-sensitive effects when BPM differs.

Placement is a stopped-engine structural command. If running, offer **Stop and review**. If a destination draft is pending, offer the existing Apply/Cancel editing workflow or return to editing. Never silently discard a draft or stop playback. Replan after either transition. A successful drop selects the new windows, keeps the panel open and marks the working copy dirty. **Play** hears the result in context. **Save Performance** remains separate.

## 4. Resolve instruments and tracks

Resolve once per distinct source rack instance, before mapping lanes. An instrument definition describes the patch. A rack instance adds settings, assets, channel, inserts and routing. A lane belongs to a device and may share its instrument with other lanes. Matching names or MIDI channels alone never establishes identity.

| Condition, in evaluation order | Decision |
| --- | --- |
| User chose a target | Validate its device, sound mode, control and routing constraints. Never rewrite a reused instance to fit. |
| Exactly one unused equivalent rack instance | Reuse it and remap all dependent references to its destination ID. |
| Multiple equally good candidates | Show names, rack positions, channels and differing settings. Require a choice or **Add separate copy**. |
| Same definition, different settings, map, bank or insert chain | Original creates a separate instance. Adapt proposes reuse with differences displayed. |
| No suitable instance, equivalent library definition | Add a rack instance from that definition and restore captured overrides. |
| Definition missing or changed under the same ID or name | Register the captured definition under a fresh ID and unique name after review. Never overwrite the library. |
| No compatible destination or required asset unavailable | Block the affected plan. Offer explicit reassignment, omission where allowed, or Patterns only. |

Compare normalized playable patch content and type, including graph wiring, formulas, stable controller identities and asset digests. Ignore display layout, timestamps, names and library IDs. Prefer a verified original patch ID over an equivalent duplicate definition. Treat unverifiable equivalence conservatively as different. Resolve effective defaults before comparing instance values, controller mappings, sample note maps, DX7 slots, ordered insert settings, bypass and relevant routing. Exclude cosmetic colours and rack position. Reused strips retain gain, pan and sends. Copy gain and pan to new strips by default, with a reset option. Never import global mix state.

Two source instances stay distinct even if identical. Only an explicit compatible merge may share a target. Multiple lanes of one source retain a single binding. Reuse a unique compatible lane when free, otherwise propose a new child lane. Preserve a one-to-one lane map per drop. Match device type, exact beat length and subdivision, drum keys, controller mode and assignment. A new lane inherits source timing. Block lossy conversions. Allocate eligible note channels deterministically, preferring a free source channel then the lowest free valid channel. Reserve unique ARP inputs and respect existing assignments. Continuous effects need no note channel. Exhaustion blocks before mutation.

Allocate fresh IDs for imported objects, including nested placements and groups. Map by source scope and ID, never by label. Two windows sharing a pattern still share one new definition within a drop. A second drop makes another independent set. Preserve internal sync and ARP input/output edges. Require explicit mapping of missing external dependencies or block. Never bind to an unrelated object that happens to have the same ID.

## 5. Sound and effect dependencies

Walk from selected devices to owners, required definitions, private inserts in signal order, parameter targets and referenced assets. Distinguish hard ownership from possible MIDI relationships.

| Relationship | Capture and placement rule |
| --- | --- |
| Owned serial insert | Include its definition, settings, bypass, owner, order, ports and channel mapping. Rebuild once per new owner. Do not append an effect to a reused strip. |
| Instrument-bound automation | Include selected curves and suggest related overlapping lanes. Rewrite rack ID and validate every controller node and mapping before clipboard compatibility checks. Preserve independent curve duration. |
| Plain MIDI CC | Suggest matching writers by channel and CC, including multi-channel targets. Show potentially affected receivers. Require explicit selection for inferred links. |
| Shared return, side input, feedback or bus | Stop traversal at the boundary. Show lost paths and require explicit use of a supported dry route or cancellation. Never pull in unrelated sources. Block if no valid route remains. |
| Master and direct output | Route a normal new strip to destination Master. Preserve supported direct output only after review. Never replace Master, its inserts or other strips. |
| Assets | Pin referenced samples, prepared playback data, SoundFonts, analysis files and DX7 cartridges by verified content. Copy instance maps and slot assignments. Deduplicate bytes, not musical identities. |

Reused instruments can affect existing music through automation even when their patches match. Before adding control events, list all affected existing receivers and any competing writers, including manual initial values and overlapping target channels. Offer isolation by creating a new instance when the control is instance-bound. For a known shared MIDI pair require explicit acceptance of joint control, omission of the relevant material component or cancellation. Keep configured channel and controller numbers unless the musician explicitly changes them. Unknown dynamic MIDI relationships require review, not a claim of complete inference.

### Worked example — gated pad

A four-bar pad uses the supplied [Trance Gate](../../documentation/instrument_design/trance_gate.md) as a serial insert. Include the pad and insert. Read each mode’s enable switch, channel and controller number from the instance, falling back to the patch defaults. Suggest matching lanes for enabled modes only. The defaults are channel 16 CC29 for the LFO and channel 16 CC24 for direct gating. Preserve all six settings, including disabled inputs, and the selected lanes’ start, return and reset values. A held direct gate can mask the sweep. The LFO runs in Hz, so a new BPM can change the feel.

If another gate already listens on these pairs, adding a second gate does not isolate the controls. Show both receivers and require a decision. If the gate was on source Master, flag it as excluded and explain the expected difference. Never attach it to destination Master automatically.

## 6. One insertion, one Undo

A drop is a single committed clip-history entry in the unsaved workspace. Reviewing a plan creates no history. Validate a complete candidate, including limits, routes, ownership, asset availability and reversible history, before publishing it in one store update. Reject stale plans after workspace replacement, rack edits, material deletion or changed dependencies. No partial clips, mixer rows or channel assignments on failure.

| Action | Required result |
| --- | --- |
| Undo | Restore displaced windows, gaps, groups, song end and prior definitions. Remove only the devices, instances, inserts, mixer entries, routes and presets created by this command. Restore affected references and ordering. |
| Redo | Recreate the accepted plan with the same identities, mappings and timing. Do not rerun automatic matching or reread the source material. |
| Conflict | If an owned object has acquired external users, a needed channel is occupied or a dependency changed, refuse the entire replay. Explain the blocker and leave the history cursor unchanged. |
| Later independent edits | Preserve unrelated mix changes and all reused rack objects. Never restore a whole stale workspace snapshot over newer edits. |
| Save, recovery or native transfer | Preserve compatible Undo and Redo, including assets needed only by history. Releasing a material or deleting the original project cannot invalidate replay. |

Keep engine-stop checks for structural Undo and Redo. Follow existing cursor, branching and 25-entry retention rules. New edits after Undo clear the redo branch. Invalid imported history follows the existing compatibility fallback with a visible warning. Never drop history silently to squeeze a new insertion under a size limit.

Library registration is separate from performance history. Explicitly disclose new reusable definitions before registration. Undo removes their new rack uses, never a shared library patch. Cancel before confirmation writes nothing. If registration succeeds but the workspace changes before publication, report the registered definitions and offer a fresh plan. Retry must reuse them. Asset reclamation is reference-based across library, materials, performances, versions, recovery and retained history.
