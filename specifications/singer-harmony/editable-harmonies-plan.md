# Editable Singer harmonies in the Score editor

**Implementation proposal · Phases 1 and 2 · Phase 3 data model**

The [shipped harmony generator](implementation-record.md) supplies the starting pitches. These phase numbers refer to the new editor. Phase 1 makes its output visible and playable on piano. Phase 2 lets the musician keep, change and subdivide those lines. Phase 3 will let one singer depart from the part.

## The musical acceptance test

Give a single four-beat C4 the syllable “home”. Choose three-part harmony, one singer per part. Split the upper note into four, split the lower into two, and drag the resulting pitches in the piano roll.

| Part | Beat 1 | Beat 2 | Beat 3 | Beat 4 | Sung attacks |
| --- | --- | --- | --- | --- | --- |
| Upper | E4 | F4 | G4 | A4 | One |
| Melody | C4 | held | held | held | One |
| Lower | G3 | held | A3 | held | One |

Each singer pronounces the initial consonant once, sustains the vowel through pitch changes and releases the final consonant once. The Score still has one note, one lyric link and one duration. Make it two beats long and the three parts now move in half beats, two beats and whole beats respectively. Reduce the choir to one, save, reopen and restore three. All six backing pitches and their timing must return.

For a reproducible timing check, use 4/4 at 120 BPM with normal beat rate and no timing spread. The note lasts 80,640 Score ticks or 96,000 samples at 48 kHz. Relative to the sung note onset, upper pitch targets begin at samples 0, 24,000, 48,000 and 72,000. The lower targets start at 0 and 48,000. The melody has one target. All three end at 96,000. Check these numbers in the musical plan before lead-in, acoustic rounding and performance variation.

This is the release test for Phase 2. Use it throughout development with a deterministic renderer and with actual voices. Separate lyrics, independent entrances, new rests, ties across unrelated melody notes, separate audio outputs and individual singer controls belong to later work.

## Product decisions

- **The melody is the source.** Edit it with the existing Score tools. Its normal note edits still drive lyrics, pitch generation and MIDI. The harmony tool edits only the backing lines. A harmony split never splits the source note.
- **One part is one line.** All active singers assigned to that part sing its edited pitches. A voice is the selected model. Several singers can use the same model, and a different model can sing the same line.
- **Automatic is the default.** Displaying, hiding or listening to generated notes does not write them into the song. Persist the musician’s changes. Offer Freeze when every pitch should survive a different generation result.
- **An explicit pitch wins.** It stays at the chosen MIDI pitch in the source pattern when a melody note moves up or down. It follows clip transposition on playback. A range or crossing warning never silently changes it.
- **Changing the lineup is reversible.** Keep inactive parts and members in the project. Deletion is a separate, explicit action. Never migrate an edit by pitch, list position, display name, voice digest or MIDI channel.

## Phase 1 · Show and audition the generated parts

### 1A. Establish one pitch planner

Start with [phrase grouping](../../backend/app/services/singer_phrases.py), [intervals and allocation](../../backend/app/services/singer_harmony.py), [guide resolution and voice leading](../../backend/app/services/singer_voicing.py) and [playback planning](../../backend/app/services/singer_playback.py).

1. Record golden results from the current planner before refactoring. Include original note IDs, phrase boundaries, pitches per part, member allocation, gains and final audio input keys. Include a sparse guide, mixed and dedicated voices, German lyrics, shared notes and transposed repetitions.
2. Extract a pure musical planning step, independent of neural preparation, pronunciation calls, audio assets and Csound. Accept the normalized Score, singer settings, optional resolved guide, authored timing and effective clip transposition. Use the current phrase boundaries for voice-leading resets. Use the existing voice digest and [range catalog](../../backend/app/data/singer_voice_ranges.yaml) for range costs.
3. Return a timeline per part, grouped by **source note ID**. A single note may already represent several syllables in a render plan. Collapse those repeated IDs into one editable pitch span until the musician explicitly splits it. Two adjacent source notes at the same pitch stay distinct.
4. Make preview, Prepare, live playback and both CSD exports consume this planner. Preserve the existing unedited fast path, including exact pitches, phrase grouping and take keys. Keep the TypeScript layout helper for rack counts. Avoid a second harmony algorithm in the browser.

### 1B. Add a read-only preview operation

Propose `POST /api/singer/harmony/preview` alongside [Prepare](../../backend/app/api/singer.py). Keep it stateless, bounded and available with the renderer stopped. Validate the same types and limits as preparation. Do not create a job, touch the take cache, publish a selection or require a voice installation.

| Direction | Contract |
| --- | --- |
| Request | One working Score pattern, tempo and local timing, Singer binding and settings, selected note-only guide payload, optional occurrence transposition and request revision. In Phase 2 include the draft edits. |
| Response | Echoed revision, musical fingerprint, source or occurrence context, phrase IDs, ordered part descriptors and spans. Each span carries source note ID, part ID, segment ID, relative boundaries, resolved pitch, state and warnings. Supply source and sounding pitches where they differ. |
| Diagnostics | Stable codes and track, pattern, part, source note, segment and voice IDs when relevant. Distinguish missing or empty reference, incomplete lyric mapping, out-of-range pitch and invalid timing. Localize messages in the browser. |

Use the [working guide selection](../../frontend/src/lib/singerReference.ts), including unsaved arranger changes. A single late note is valid. Keep the last guide harmony through rests and use scale-only generation before its first note. An empty or missing saved guide stays selected. Show the repair action and preserve manual edits.

For incomplete lyrics, offer a clearly marked **provisional** pitch view over eligible monophonic notes. Exclude silent and hidden notes. If overlapping notes leave the melody ambiguous, ask for a melody selection. Refresh against real phrase boundaries when lyric links are ready. Disable freezing provisional output. An unavailable preview must never erase authored data or masquerade as a prepared take.

Debounce musical changes, cancel superseded requests and discard responses for another draft, pad, occurrence or revision. Track musical changes separately from scrolling, selection, display colour, meters and transport status. Keep the request off the audio refill path. Suspend requests when the panel is collapsed. Bound results by pattern and supported note counts. For a large pattern, plan with full phrase context and page the visible spans without resetting voice leading at the viewport edge.

### 1C. Integrate the Score editor

Extend [ScoreEditor](../../frontend/src/components/sequencer/ScoreEditor.tsx) and the [vocal panel](../../frontend/src/components/sequencer/VocalEditor.tsx). Add a **Harmony** toggle and a collapsible part list. Render each part on the existing pitch and time axes. Use the existing scroll, zoom, visible-note clipping, playhead and clip window.

Opening **Harmony** with active backing parts requests their first preview automatically. **Generate** refreshes it on demand. In Unison, offer a link to the rack’s harmony presets. Keep generation separate from **Prepare vocals**, which renders audio. In Phase 2 a musician can go directly from the preview to a pitch edit without an intermediate save. On narrow screens use a part selector above the roll and a drawer for actions, so the piano roll retains its width.

| Control | Behaviour |
| --- | --- |
| Part row | Show colour, name, assigned voice or Mixed, active member count and warning count. Rack owns voice, level and membership. Link back to it. |
| Focus | Selected line is solid. Other visible lines are translucent. Use text, outline and icons as well as colour. A row selector and a keyboard command cycle through coincident notes. |
| Eye | Change visibility only. Hidden notes remain audible. |
| Piano preview | Play the selected pitch immediately. Play a selection or phrase with per-part Solo and Mute, including an option to hear it against the melody. These switches affect this audition alone. |
| Status | Distinguish automatic, provisional, updating, edited, locked, inactive and needs preparation. Make diagnostics focus the affected note or pattern. |

Use separate hit testing and selection for the overlay. Generated notes must never enter the Score’s normal note list, chord tools, select-all, lyric assignment, clipboard or MIDI export. In melody mode preserve existing gestures. In Phase 1 the overlay is read-only. Release preview notes on pointer cancellation, blur, collapse, transport change and close. Persist view preferences only in editor state. The existing prepared recording is a stereo mix. Individual neural Solo or Mute would require separate audition renders or stems. Keep that out of these two phases.

**Phase 1 exit** — With the Singer service stopped, inspect a complete Score, audition parts on piano and see guide edits reflected. Compare every displayed target with the targets subsequently sent to synthesis for the same occurrence. Opening and closing the editor leaves the saved document and audio keys unchanged.

## Phase 2 · Edit pitches and timing

### 2A. Persist identity before allowing edits

Use the rack for shared part definitions and the Score pattern for musical edits. A rack can serve several patterns. Editing one pattern must leave the others unchanged. The following is a proposed schema, with field names to agree in shared test vectors before implementation.

| Owner | Proposed data | Invariant |
| --- | --- | --- |
| Singer rack | `harmony.version = 2`, `lineupId`, ordered `parts`, `enabledPartIds`, `activationOrder`, remembered choir mode, existing generation settings | One melody, up to three backing parts. Display order, intentional enablement and priority when reducing count are distinct. |
| Part | Immutable `partId`, role, label, colour, interval, gain, optional voice pin and ordered `memberIds` | Melody keeps interval zero. Reordering or renaming never changes identity. Preserve the usual mixed-roster rules. |
| Member | Permanent ID allocated to a slot within a part, independent of model and render ordinal | Allocate on demand and retain the high-water list on reduction. Up to 32 slots per part and 32 active singers across the rack. Phase 2 has no per-member pitch controls. |
| Score pattern | Optional `vocals.harmonyEdits` with its own version, lineup identity and sparse edit records | Store only edited subdivisions, explicit pitches and locks. One record per target and source note. No generated cache, sample offsets or UI state. |
| Edit target | Tagged part target with `partId`, or future member target with `partId` and `memberId` | Reserve the member shape and precedence now. Phase 2 writes part targets only. A reader that cannot perform member edits must reject the newer feature version clearly. |
| Edit record | `noteId`, ordered `segments` with stable ID, rational start, optional MIDI pitch and optional lock | First starts at zero, final end is implicitly one. Each end is the next start. Missing pitch means automatic. A lock requires a concrete pitch. |

An unsplit automatic note needs no record. An unsplit manual note has one segment. The following compact example shows the upper part on a four-beat note. Its third pitch remains automatic.

```json
{
  "version": 1,
  "lineupId": "choir-A",
  "edits": [{
    "target": { "kind": "part", "partId": "upper" },
    "noteId": "home-1",
    "segments": [
      { "id": "s1", "start": [0, 1], "pitch": 64 },
      { "id": "s2", "start": [1, 4], "pitch": 65, "locked": true },
      { "id": "s3", "start": [1, 2] },
      { "id": "s4", "start": [3, 4], "pitch": 69 }
    ]
  }]
}
```

**Upgrade path.** For existing harmony v1, derive stable temporary keys from the binding and original part order for display. Materialize IDs once, before the first edit that needs identity, including reordering, changing presets or deactivating a part. Store that conversion and the edit as one undoable operation. Allocate identities in draft state and roll them back on Cancel. Ensure every pattern referring to that binding sees the same lineup. Never generate fresh IDs during rendering or deserialization.

**Persistence gates.** Extend [frontend readers](../../frontend/src/lib/singer.ts), the [portable Python contract](../../backend/app/models/singer.py), [session validation](../../backend/app/models/session.py), [authored versions](../../frontend/src/store/authoredFormats.ts), recovery, clip history, materials, native bundles and the [performance tool](../../integrations/skills/orchestron-performance-creator/src/orchestron). Dispatch harmony v2 explicitly because the current generic Python object checker enforces v1. Keep unchanged v1 writes. Propose performance 42, recovery 24 and clip 14 for affected content if still available. Clip 14 is needed only for edited clip data or its history. Gate retained edits in undo history even after returning to solo. Keep the native envelope independent.

Audit the exact clip-v13 checks in both [clip validation](../../frontend/src/lib/clipArranger/model.ts) and Python. Allow ordinary vocal definitions in either supported Singer clip version, require v14 for edited definitions and reject unknown versions. Check the temporary clip audition path too. A v14 working copy must never be overwritten with v13 when an audition appends a vocal definition. Add explicit regression vectors for a mixed clip, a physical pad without clips and a project containing edited content only in history.

Validate IDs, ownership, duplicate records, pitch bounds, rational ordering, limits and reference shape identically in both languages. Keep missing bindings and inactive data repairable. Preserve existing JSON, note, history and bundle limits. Reject oversized requests before expanding timelines. Generate portable copies from their canonical sources and run contract parity checks.

### 2B. Make lineup changes reversible

Replace the current minimum-count clamp in [singerChoir](../../frontend/src/lib/singerChoir.ts) and the preset replacement logic in [SingerHarmony](../../frontend/src/components/sequencer/SingerHarmony.tsx). Save `count` as the requested total. Derive active parts from enabled parts in activation order up to that total. Keep the melody first. Allocate one member per active part, then distribute the remainder round-robin as today. Reactivate retained slots before allocating IDs. Use the same algorithm in [backend layout](../../backend/app/services/singer_harmony.py).

| Change | Result |
| --- | --- |
| Three parts, 3 → 2 | Default to melody and upper. Offer a compact choice of which backing part remains. Keep the other part’s notes, cuts, locks, model and level inactive. Remember the preference. |
| 2 → 1 | Melody alone. Retain its assigned model even if it is not first in the roster. Keep the backing definitions, reference and previous choir mode dormant. |
| 1 → 2 → 3 | Restore the chosen backing part first, then the remaining enabled part, with their original identities. Refresh automatic notes against the current song. |
| 3 → 12 → 3 | Four singers per part, then one each. Shared pitches are unchanged. Surplus member IDs remain available to return. |
| Switch to Unison | Explicitly enable only the melody. Raising the singer count now adds unison members. Restore harmony with a separate action. |
| Remove or change a model | Keep edits on the part. Resolve missing assignments explicitly and recompute range warnings. No automatic transfer to another singer. |
| Change preset or remove part | Preview affected mappings, match retained roles by identity, and let the musician choose a mapping where ambiguous. Deactivate by default. Permanent deletion lists affected patterns and requires explicit confirmation with Undo. |

Keep active and inactive rows separate. Provide **Restore** and explain any required singer count increase. Raising the count to add a new part is a deliberate action. A disabled or count-limited part must not consume synthesis passes, require a bank or block solo playback on a missing guide. Before restoring it, show any missing dependencies. Project saving remains available throughout.

Build a single active lineup projection before [playback readiness](../../frontend/src/lib/singerReadiness.ts), guide lookup, pronunciation review and cost estimation. Mirror it in Python. If only the melody remains, project its selected voice or mixed roster into the existing solo or unison contract. Update the current assumption in `ensemble_plan` that stored harmony always means multiple sounding sections. If all four part slots are occupied, offer to reuse a named inactive part or explicitly remove one before creating another. Never overwrite a dormant slot to make a preset fit.

### 2C. Edit and regenerate

Use the current Score draft, local versus all-linked scope, Apply, Save, Cancel and Undo/Redo. One drag, multi-note transpose, split, merge, freeze or regeneration is one history transaction. Rack changes affect every pattern on the binding and require a stopped engine. Show that scope before applying them. Cancel a rack change without discarding unrelated musical edits.

| Action | Exact result |
| --- | --- |
| Drag vertically, arrow keys, type pitch, transpose selection | Set explicit source-pattern MIDI pitches. Preserve timing. Reject an out-of-MIDI-range batch atomically. Ordinary manual edits stay manual even when they happen to equal the generated pitch. |
| Regenerate automatic | Replan all eligible automatic segments. Keep every cut, manual pitch and lock. Deterministic inputs give the same result. |
| Reset to automatic / Regenerate selection | Clear selected unlocked overrides and recompute immediately. Keep cuts. Warn before discarding manual values. A separate **Remove subdivisions** operation restores one span. |
| Lock / Unlock | Materialize the displayed pitch and protect its pitch and boundaries. Unlock returns it to manual. Block a gesture that would also move a locked neighbour’s boundary. |
| Freeze part | Materialize and lock every resolved span in the current pattern for that part, in source pitch space. Show the affected note count. Flag uncovered notes added later as automatic. |
| Reset part | Preview the number of overrides and splits to remove. Preserve locked spans and their edges. Require explicit unlocking to remove them. |

Give immediate piano feedback while dragging. Recompute on release and show any neighbouring automatic changes. Always compare with the last accepted draft revision. Show a manual marker, lock icon, and accessible labels. Use the YAML ranges for each assigned profile. Warn outside comfortable and more strongly outside extended range. Identify affected models in mixed parts. Unknown range means no range judgement. Flag unisons, crossing and optional chord conflicts. Allow those musical choices.

**Editing an occurrence.** Default to source-pattern pitch. Show the actual sounding pitch of the selected transposed occurrence separately. If the inverse is ambiguous, require editing in the source view. Apply the existing effective clip transformation once to each authored manual pitch. Never save a transposed preview back into the reusable definition. Keep the existing out-of-range policy for source melody notes and report impossible backing pitches precisely.

### 2D. Subdivide a held note independently

Offer **Split into 2 / 3 / 4**, **Split at cursor**, **Move boundary**, **Merge selection** and **Remove subdivisions**. Provide keyboard equivalents, a numeric boundary editor and a touch-sized handle. The chosen backing part owns every operation. The first release keeps the lyric text and its boundaries common to all parts.

1. **Represent time exactly.** Store each start as a reduced fraction of the whole source note’s duration. A third is `[1,3]`. Use exact bounded arithmetic for comparisons and nested splits. Propose at most 32 segments per target per source note and denominators up to 1,000,000. Reject operations that exceed these limits with an actionable message. Avoid iteratively rounding child lengths.
2. **Split and merge predictably.** Splitting retains the left segment ID and gives each new segment a fresh ID. Children of a manual pitch initially inherit it. Automatic children are planned at their own onsets. Merge only adjacent spans belonging to the same part and source note. Keep the left pitch and state by default. Preview conflicting manual pitches before merging. Never erase a lyric boundary, even when a pitch spans it.
3. **Move a boundary** between its immediate neighbours. Snap to the Score grid by default, offer fine positioning, preserve the outer edges and disallow zero-length spans. Reject an impossible new cut during the gesture. Show the shortest feasible duration across assigned models, or mark timing unverified if their specifications are unavailable.
4. **Project once from the source.** For a note starting at tick `S` with duration `D`, the boundary at `a/b` is `S + D × a/b`. Carry the fraction through local beat-rate conversion. Use the existing phrase-relative conversion to 48 kHz and model frames. Round each absolute edge once per timebase and share it between neighbours. Pin endpoints to the original planned span. Preserve the existing transport, lead-in, chase and clip crop rules.
5. **Handle subsequent changes.** Moving or resizing the melody moves or scales its children. Shortening the pattern hides or clips out-of-window material without deleting it. Re-expansion restores the original fractions. If a tempo or duration edit collapses a segment on any active model, retain the draft, identify the part and boundary, and offer Merge or Undo. Do not silently discard an edit.

#### Planning pitches with asynchronous changes

For each phrase, traverse the sorted union of melody attacks and explicit subdivision starts. At each boundary, identify the parts due to change. A continuing part holds its pitch. Only emit new pitch events for parts with an onset. The union is a calculation aid, never a common subdivision grid sent to every singer.

- Use the original melody as the harmonic anchor. Sample the selected guide at each changing automatic segment’s exact musical onset. Preserve the existing latest-attack, pickup, rest, loop, sparse bass, scale and transposition rules. A guide change alone must not add a new edit or force a pitch change mid-note. A later convenience action could create cuts at guide changes explicitly.
- Resolve manual and locked targets first. Treat continuing pitches as fixed. Apply the existing interval, chord, range, ordering and movement costs to the remaining automatic targets. Start with the existing solver and add fixed candidates and a cost toward the next known manual pitch on that line. Reset movement history at phrase boundaries. Do not count a held pitch as a new leap.
- If fixed pitches cross or coincide, keep them and warn. Relax automatic ordering only where strict ordering is impossible around fixed pitches. Choose deterministically and flag the conflict. Retain strict ordering and previous results on untouched material. Check explicit targets before rejecting an out-of-range automatic interval they replace.
- Editing a manual pitch can change neighbouring automatic pitches. Recompute the affected phrase with full context. Never change an unrelated locked or manual span. Changing scale, reference or model recomputes automatic material and warnings only.
- If a guide disappears, preserve edits and the unresolved ID for Undo. Require repair or explicit **No reference** for active automatic material. Offer **Freeze and detach** while the guide is available. A rack reference is shared, so preview all affected patterns and require full frozen coverage across the chosen scope before detaching globally. If only one pattern is frozen, it can play from its stored pitches without changing the rack reference used elsewhere. Never freeze stale or unresolved output.

#### Reconcile pitches and lyrics

Keep two timelines. One records target pitches. The other records the existing word, syllable and expression spans. Intersect them per part only when building a render plan.

| Case | Output |
| --- | --- |
| One syllable, four pitches | Four contiguous pitch targets with the same syllable ordinal. The first carries the attack. The remaining three continue it. |
| Two syllables share one melody note | Preserve the exact original attack of the second syllable. A pitch crossing that boundary is carried into the new syllable. |
| One syllable already spans multiple melody notes | Keep the existing continuation across touching notes. Extra cuts retain the syllable identity and apply independently within each parent. |
| A cut coincides with a syllable boundary | Emit one boundary and one syllable change. Reject distinct authored edges that collapse at model resolution. |
| Rest, silent note or missing lyric link | Never fill a rest or create a sung attack from a harmony edit. Keep silent-note edits dormant. Preserve the existing lyric repair flow. |

Run [automatic held-word correction](../../backend/app/services/singer_playback.py) on the original linked notes before expanding harmony subdivisions. Extra pitch targets must never count as additional syllables. Retain original manual phone overrides, language, word breaks, onset budget, note velocity and take revision. Evaluate pitch bends, dynamics, tension, breathiness and vibrato against the original time domain. Starting a new pitch must not restart the vibrato delay, phase or gain ramp.

### 2E. Extend rendering and playback

**First proof before building the full editing UI.** Send the acceptance example through the private service. The current [section validator](../../singer/protocol.py) requires one pitch for every base timing segment. The [ensemble renderer](../../singer/ensemble.py) substitutes pitches by position. The [engine](../../singer/engine.py) already groups successive pitch targets with the same syllable into one phone-duration budget. Verify this with both voice families and multi-syllable material before committing to the full wire representation.

1. **Keep the common path.** If every active part shares the original boundaries, lower the result to the current `sections[].pitches` contract, including manual edits that only change pitch. One active melody returns to the solo or unison path. Strip all editing metadata, inactive rows and unused pins from render requests.
2. **Add a negotiated capability** such as `harmonySubdivisions: 1`. For subdivided phrases preserve the base bank plans and attach a section-specific sequence of `{baseIndex, endFrame, pitch}` entries. Here `endFrame` is an exclusive phrase-local 48 kHz sample boundary. Each run covers exactly one original lyric segment. Its first start is the original start and subsequent starts equal the prior end. This representation cannot introduce a rest, extend a word or alter pronunciation. The melody retains its original spans. Use a distinct validated wire variant and reject mixed representations.
3. **Validate before synthesis.** Require ordered exhaustive coverage of base segments, valid bank assignments, legal pitches, matching common frame budgets, no overlaps, and positive durations after per-model [acoustic rounding](../../backend/app/models/singer.py). Check the existing note, phone, frame, byte and admission limits for the most expanded active section. When necessary, partition all parts together at legal word boundaries before planning. If a single word exceeds the budget, name it and offer fewer cuts. Use the same partition in preview, preparation and export.
4. **Materialize per source.** Resolve the bank’s already validated syllables once. Expand only the currently rendered part’s note targets, carrying its own pitches and inherited syllable ordinals. Generate the expression envelope on the original timed spans and sample it continuously through child pitches. Preserve adapter-specific controls. Validate actual expanded note groups before any acoustic job. Ensure reported indexes map back to the correct word, part, parent note and cut.
5. **Mix and cache.** Keep Doubled, Hybrid and Independent scheduling, pan within each part, gain law and one stereo take. A subdivision changes a part’s performance, not its member count. Include the effective expanded pitch/timing stream in that source’s cache identity and the canonical final plan in the stereo key. Keep labels, colour, focus, locks, dormant slots and editor IDs out of audio keys. Identical effective sound can reuse a verified take. Never promise identical random variation after changing ensemble layout.
6. **Compatibility and failure.** Try verified saved selections before requiring the new renderer. A worker without the capability must report an upgrade requirement only for new subdivided synthesis. Never flatten the requested line silently. Keep existing jobs, leases, progress, credits, cancellation, saved-only playback, one mix scratch file and resource quotas. Test the application and renderer together and independently.
7. **Playback and export.** Invalidate outstanding preview and Prepare requests when their musical inputs change. Reject late results by revision. Use the existing 80 ms live edit path and block-boundary replacement. On failure retain the playing revision and the editable draft. Keep all planning, rendering and persistence off the audio refill path. [CSD export](../../backend/app/services/singer_export.py), native bundles and downloaded performances must resolve the same take as playback. Never emit extra MIDI notes for the overlay.

### 2F. Handle editing, copying and recovery

| Operation | Required result |
| --- | --- |
| Delete a source note | Remove its edits, including inactive targets, in the same history operation. Undo restores the original IDs and cuts. |
| Change text, phones or syllable boundaries | Preserve note-based edits. Recompute their intersection with the lyrics. Show conflicts before rendering. |
| Copy, paste, duplicate or split a source note | Extend [Score paste and lyric retention](../../frontend/src/lib/singer.ts). Remap note and child IDs. On a source split, intersect and renormalize each child timeline to its new parent. Do not confuse this with splitting a harmony alone. |
| Edit one clip occurrence | Use the existing local versus all-linked draft machinery. A local copy gets its own pattern edits. Other occurrences keep their original notes. Scope, audition, Undo, Redo, Save and Cancel cover both sets of data. |
| Move to another Singer or a non-Singer | Keep original data dormant. On another Singer show an explicit part mapping before adoption. On return restore by original lineup ID. |
| Clone or import a whole rack | Remap the rack and its targets consistently in the same operation. Reject ambiguous mappings. Preserve disconnected data for repair. |
| Hide, reorder or deactivate | Do not prune data because the part is invisible, unassigned, outside a crop or currently silent. Keep it through reload, project versions, history replay and native ZIP. |

## Phase 3 compatibility contract

Phase 2 should prove these rules in design fixtures and model tests. Leave individual editing and its rendering capability disabled until Phase 3.

- Target a persistent member under its parent part. The future resolver uses **member edit → resolved part → automatic generation**. Edits do not follow the model if a voice is swapped. A new member starts with full inheritance.
- Reserve a canonical whole-note segment identity for an automatic unsplit note. Materialize it on the first dependent edit so a future member can override an otherwise unedited part. For example, a member target can be `{"kind":"member","partId":"upper","memberId":"u3"}` on `home-1`, overriding inherited segment `s2` with pitch 69. Test this shape under the future schema even while its public writer remains disabled.
- A member pitch edit can reference an inherited segment ID. Changing that part pitch updates all other members. **Reset to part** removes the member override. A separate member subdivision can own a replacement timeline for just one source note, with omitted pitches inherited at the relevant boundaries.
- Preserve segment lineage. When a shared segment splits, propagate an existing member value across its descendants unless the member owns its timing. Merging conflicting member overrides requires a preview and explicit resolution. Never silently lose the right-hand edit. If structural remapping is ambiguous, preserve data and block the affected operation until resolved.
- A reduction from four members to two retains the two dormant identities and their edits. Re-expansion reuses them. A singer moved to another part in a future editor needs an explicit mapping or reset. Record per-member model pins separately from member identity.
- Plan future rendering by distinct **effective timing, pitch, bank and expression** within a part, then apply the requested doubling mode. A divergent singer needs a separate source even in Doubled mode. Keep panning and gain based on the original part membership. Do not consume an extra musical part for each divergent singer. Update cost estimates, progress and admission together.
- Prove the model with four upper singers. Singer 3 alone changes beat two. Change the shared pitches on beats one and two, reduce to two singers, change model, restore four and reopen. Only Singer 3 keeps its private beat two. Verify a Phase 2 reader rejects a future active member payload rather than playing the wrong notes.

## Delivery order and verification

Each milestone should be independently reviewable. Include tests with the behaviour they protect. Keep incomplete editing controls behind a development flag until the relevant readers, renderer and recovery paths are ready.

| Milestone | Work and exit condition |
| --- | --- |
| P1.1 · Planner parity | Extract the common planner. Existing unedited pitch vectors and take keys match. Prove the 4/1/2 audio example in a separate experimental renderer test before Phase 2 design is finalized. |
| P1.2 · Preview | Add API, cancellation, diagnostics, offline pitch planning and occurrence context. Simulate stale replies, guide changes and deletion. No synthesis or saving from preview. |
| P1.3 · Score layers | Add accessible layers, focus, selection, visibility and piano audition. Verify overlapping pitches, zoom, scrolling, collapse and narrow screens. Phase 1 can ship independently. |
| P2.1 · Storage and lineup | Introduce IDs, migration, inactive rows, feature gates, copy/undo and portable validation. Prove 3 → 2 → 1 → 3 and 12 → 3 → 12 through Save and reopen before enabling edit commands. |
| P2.2 · Pitch edits | Deliver overrides, locks, freeze, regeneration, warnings and fixed-pitch voice leading. Verify pitch-only projects on the existing renderer. |
| P2.3 · Timing and synthesis | Implement fractional cuts, lyric intersection, continuous expression, protocol negotiation and expansion. Pass real audio and malformed-request tests before enabling split controls. |
| P2.4 · Editor integration | Deliver drag, keyboard, split, merge, reset and draft operations. Test multi-part editing, conflicting locks and linked clips end to end. |
| P2.5 · Release | Test transfer, offline selection, renderer downgrade, both CSD modes, large scores, repeated edits, both renderer modes and documentation. Enable the finished workflow. |

### Required evidence

- **Shared vectors.** Add fixtures under [backend/tests/fixtures/singer](../../backend/tests/fixtures/singer) for legacy harmony, fractional thirds, nested splits, multiple syllables on a note, a syllable spanning notes, off-grid pickups, odd meters, beat ratios and tempo changes. Cover every edge immediately before, on and after a guide attack. Include malformed IDs, oversized data, hidden notes, zero velocity and sub-frame cuts.
- **Regression tests.** Add service tests alongside [voicing](../../backend/tests/test_singer_voicing.py) and [exports](../../backend/tests/test_singer_exports.py), API coverage in [test_api.py](../../backend/tests/test_api.py), private renderer tests, portable tool round trips and React tests for the Score, rack and store. Verify manual pitches survive regeneration, locks survive bulk actions and only intended automatic material changes.
- **Listening and timing.** Test English and German on CHiAKi and at least one installed alternative. Compare the same phrase before and after splitting. Inspect target pitches, syllable attacks, phone alignment, expression continuity and exact common sample length. Listen for repeated consonants, retriggers or gaps. Include a solo, a three-singer trio, twelve singers and the 32-member limit. Record cold and warm costs, memory, actual neural passes and underruns.
- **Portability.** Reopen a native ZIP with inference disabled. Compare the same prepared audio through playback and both CSD modes. Test cropped and transposed repeats, changed reference, removed reference with Undo, muted guides, cancelled preparation, interrupted live edits and stale results. Use isolated test libraries and read-only installed voice models.
- **Release checks.** Run `make check`, `make skill-parity`, `make browser-test` and `make docs-check`. Build both images and verify mixed-version behaviour. Update the README, English manuals, screenshots, generated PDFs and integrated help in EN/DE/FR/ES. Keep the source YAML as the only location for manual vocal ranges.

**Done** means the musician can generate, hear, edit, subdivide, reduce, restore, save and reopen the example at the top, then render the same arrangement offline. The project must also retain the untouched original melody and its single lyric link.
