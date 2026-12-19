# Song schema and exact time

`edit schema` returns the machine-readable `orchestron-song` version 1 schema.
Its version is independent of the composition score, performance, clip model,
runtime schedule and native bundle formats.
The runtime performs additional source-specific and relational checks.
See [independent formats](contracts.md#independent-formats) and the
[complete three-mode controller example](../assets/controller-modes.json).

Root fields: `schema`, `version`, `id`, optional `songMeter: [4,4]`, `tempo`,
`end`, `loop`, `instruments`, `lanes`, `automation`, `clipGroups`. Unknown authoring fields fail.
Use stable IDs across retries. `create` rejects existing unrelated identities;
retrying its identical document is safe. `update` preserves omitted objects;
`replace --scope LANE` replaces only explicitly managed lanes, reports removals,
and requires every supplied lane to be in that scope. Repeat `--scope` as needed.

Each lane has `id`, `source` (`sequencer`, `drummer`, `score`, `controller`,
`arpeggiator`), optional `name`, `channel`, `timing`, `settings`, `definitions`,
`clips`. Lane names are display labels; IDs are exact operation selectors.
Timing uses global tempo and independent `meterNumerator`, `meterDenominator`,
`stepsPerBeat`, `beatRateNumerator`, `beatRateDenominator`.

Melodic (`sequencer`), Score and Drummer lanes can specify the rack instance
in `instrumentId`. Lanes with the same owner share its channel and can play
simultaneously. Omit `channel` to inherit the rack channel. An empty `clips` list
creates an empty timeline. Saving rack ownership uses clip v7 and performance v31.

Definitions have `id`, optional `name`, `kind` (default `pattern`), and `music`
or a source-specific `payload` patch. Container definitions have `children`.
Children are definition-ID strings or objects with `definitionId` or `rest`.
References can have an explicit `id`, additive `transpose` plan and fixed
`repeatIndex` and placement `mode: once|loop`. In a Once clip, the outermost looped placement on its final branch repeats to the window boundary. A following rest ends that branch. Groups hold patterns/rests; supergroups hold groups/rests.
Unused definitions are retained and validated.

To silence one placement while keeping its timing and shared music, supply
`"children": ["riff", {"definitionId": "riff", "muted": true}, "riff"]`.
The second riff stays editable and the third starts on its original beat.
A muted group or supergroup silences all descendants. To unmute, resubmit
the children with the same IDs and omit `muted` on that reference. Any mutes
inside the group remain. Rests cannot be muted. Only literal `true` is valid.
The first mute upgrades the clip model to v12 and the performance to v36.

| Source | Convenient `music` fields | Detailed payload controls |
| --- | --- | --- |
| sequencer | `lengthBeats`, `steps`, `grid`, `velocity`, `scaleRoot`, `scaleType`, `mode` | `steps`: notes/chords/holds, velocities, timing, ratchets, strums |
| drummer | `lengthBeats`, `hits`, `groove` | `rows` with `rowId` and full stored cells |
| score | `lengthBeats`, theory fields, `notes` | Sparse `{id,pitch,velocity,startTicks,durationTicks}` notes |
| controller | `lengthBeats`, `curve`, `steps`, `gateSteps` | Retain step and gate cells, `keypoints` and owned `curveDurationTicks` |
| arpeggiator | `lengthBeats` | Rate, pattern, octaves, gate, swing, probability, steps, scale, seed and other editor fields |

For a Singer Score, use `music.vocals` with `version: 1`, `language` (`en` or `de`)
and ordered `words`. Each syllable references notes in the same pattern. Omit
`startPosition` to begin on the note. To sing two words on one long note, give
the second syllable the same note ID and a later start in ten-thousandths of
that note (1–9999). For example, these words divide `n3` at 62.5%.

```json
{"version":1,"language":"en","words":[
  {"id":"w1","text":"comes","syllables":[{"id":"s1","text":"comes","noteIds":["n3"]}]},
  {"id":"w2","text":"down","syllables":[{"id":"s2","text":"down","noteIds":["n3"],"startPosition":6250}]}
]}
```

Positions must increase within a note. Additional IDs on one syllable continue
it across touching notes. The renderer supplies phones automatically. Preserve
existing overrides and positions on unrelated edits. Use matching CLI and app
versions when writing shared notes.

Use `edit inspect --view payload --lane ID --definition ID` to discover exact
stored controls, including inactive and hidden data. A payload-only or
length/theory edit retains other fields; a new musical expression replaces its
musical material. Changing a clip window never trims source notes.

Each clip has `id`, optional `name`, `start`, `offset`, `children`, and either
`length` with `mode: once|loop`, or integer `repeat`. `repeat` derives a Loop
window from one content cycle; it never duplicates the definition. Once clips
can retain trailing silence. `repeatIndexBase` and `transposePlacements` are
advanced fields for retained logical repeat identity and exact occurrence paths.

All integer times are transport ticks, with 20,160 ticks per master quarter.
String suffixes: `t` ticks, `b` master quarters, `l` lane-local beats, `bar`
bars in explicit `songMeter`. Fractions such as `3/2b` must resolve to an exact
integer tick; there is no floating-point rounding. Positions are zero-origin.
Pattern `lengthBeats` uses local beats; Score note ticks remain score-local;
automation `curveDurationTicks` is independent master time. Arpeggiators use
their own rate with master-quarter clip lengths.

Instrument entries use discovered `patchId` with stable instance `id`, MIDI
`channel`, optional `values` and `mappings` keyed by controller node ID. Prefer
the existing instrument/routing commands when discovering a rack. Effects,
routes, mixer, Master and instance overrides remain performance-level data.

Limits remain the app's: 72 lanes, 512 definitions and 2048 clips per lane,
256 children per container, 65,536 leaves per content cycle, 10,000 notes per
Score pattern/50,000 authored Score notes, and at most 10 points per owned curve.
Long loops remain scalar windows. Explicit materialization checks capacity first.

Named clip groups use `{id,label,memberIds}`. Supply at least two distinct visible window IDs. A window can belong to multiple groups. Moving a group moves each member once. Copying it reproduces all fully contained groups with fresh IDs and one new placement per original window. Joined windows use their first part ID. Omitted groups retain their membership through edits.
