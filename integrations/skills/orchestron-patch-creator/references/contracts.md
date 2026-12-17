# Shared authoring contracts

Patch Creator defines the instrument. Performance Creator binds it to the rack.
Use `capabilities --offline` to check the installed client and `capabilities` to
contact the selected server. A successful catalog query does not guarantee that
a specific graph compiles or produces audio.

## Performance controls

Keep each `perf_controller` node ID, its serialized `iout` socket and its
ordered GUI group. The node has no input sockets. Read `update_mode` from the
patch list. Every wired target counts, including connections used in formulas.

| Mode | Destinations | When a changed value is heard |
| --- | --- | --- |
| `live` | All accept K-rate | Throughout held notes, legato phrases, release tails and Continuous playback |
| `init` | None accepts K-rate | At the next note, legato phrase or Continuous startup |
| `mixed` | Only some accept K-rate | The whole control latches as for `init` |
| `unused` | No destination | No audible effect |

Set `controller_type` to `float` (default), `integer` or `bool`. Integers
must be safe whole numbers. Bool uses numeric 0 or 1. Only Float allows a
logarithmic scale, with a positive minimum. See [settings and examples](performance_controllers.md).

Use `orchestron_cli edit performance-controllers list --binding ID` to discover
nodes. Use `set --binding ID --node NODE --value NUMBER` or `reset --binding ID --node NODE`
under the same command. A reset removes the override. Storing a value equal
to the default still pins that instance. Standalone compilation uses defaults.
Patch audition can supply temporary values. Commit and runtime push are separate.

## MIDI and audio routing

| Owner | Input and routing |
| --- | --- |
| Non-Continuous rack instance | Optional CC 1–50 on the instance channel. A delivered CC follows the update mode above. Editing a knob does not emit MIDI. |
| Continuous source, insert or effect | CC 1–50 for Live controls. Use `controllerMidiChannel` with `"auto"` (playable insert owner or mixer), 1–16, or `"off"`. Keep note channel 0. An audio processor needs named inlets. An inlet-free generator can run continuously. |
| Mixer gain, balance and send gain | CC 0–119. Playable strips and sends follow the owning instrument. Other strips and Master use the mixer MIDI channel, initially 16. Inspect effective channels and shared CCs before assigning. |
| Stereo Output | Two `outleta` nodes, normally `left` and `right`. Preserve exact named ports and the group mapping. Route to `$master` for normal playback. |
| Direct Audio Output | `outs` bypasses Master and retains strip controls unless an explicit main route captures its direct ports. A send alone leaves direct playback in place. Quote dollar-prefixed IDs in the shell. |

Native performances retain the entire rack, including unused instances and
reversible history. CSD exports select used instruments, routes and assets.
Static controller values can be folded into code. Changing authored CCs
are reproduced at the corresponding live or latched timing in both CSD modes.

## Independent formats

| Document | Reads | Writes |
| --- | --- | --- |
| Performance config | 1–39 | Feature-dependent 22–39 |
| Workspace recovery | 1–21 | Feature-dependent 4–21, managed by the app |
| Clip model | 1–12 | Determined by arrangement features |
| Native performance envelope | 1 | 1, independent of its config |
| `orchestron-song` input | 1 | 1 |
| Composition Creator score handoff | 1–2 | Current Composition Creator emits 2 |

The highest requirement wins, including data required only for Undo or Redo.
Keep feature introduction versions separate from the current writer.
A basic legacy song writes 22. The first clip format requires 23. Sample maps
require at least 27 and DX7 cartridges 29. Counted placements require 34,
ARP routing 35, muted placements 36, Gate data 37, mixer MIDI 38 and `noStartupReset` 39 (including reversible history).
Do not stamp a fixed config version onto a hand-edited song.
