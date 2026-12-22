# Singer harmony and editable backing parts

[User workflow](../../documentation/performance/score_sequencers.md#generate-harmony-from-one-score) · [Rack reference](../../documentation/supplied/solo_singer.md#choose-harmony-parts) · [Unison baseline](../singer/phase-5.md) · [Qualification results](qualification-results.json)

## Authored contract

[The rack](../../frontend/src/components/sequencer/SingerHarmony.tsx) owns an optional `singer.harmony` object. Omission preserves the original solo and unison plan, digest inputs, count, choir mode and lookup rules. A preset expands to data before saving. The [TypeScript reader](../../frontend/src/lib/singer.ts) and [portable Python contract](../../backend/app/models/singer.py) enforce the same limits.

| Field | Meaning |
| --- | --- |
| version | 1 for legacy harmony, 2 for persistent lineups |
| method | diatonic or chromatic |
| scale | Optional root and mode for a diatonic override. By default follow each prepared pattern. |
| parts | One through four parts for v2, two through four for v1. Active parts are bounded by the singer count. |
| interval | Distinct integer offsets. First is zero. Limits are ±14 scale steps or ±24 semitones. |
| levelDb | Finite gain adjustment from −36 through 0 dB, applied while mixing |
| voiceDigest | Optional exact profile reference in the pinned roster. Omission mixes roster voices. |

Unedited v1 harmony uses performance 41, recovery 23 and clip 13 for vocal definitions. V2 lineups and edited patterns use performance 42 and recovery 24. An edited clip definition requires clip 14. The native envelope is unchanged. A missing installed profile is valid authored data. Older strict readers reject the new field. Rebuild both images before authoring harmonies. The renderer advertises `harmony: 1` on private health. Stored selections work without a renderer.

## From a Score to one dry take

1. [Allocate members](../../backend/app/services/singer_harmony.py) round by round in part order. The melody gets the first remainder. Dedicated rows always use their pin. Each mixed row exhausts its own bank cycle before repeating. Prefer the least used eligible bank, counting dedicated members already assigned. Resolve ties in roster order rotated by the part index. The [rack estimate](../../frontend/src/lib/singerChoir.ts) runs the same algorithm. The first use of a profile determines its index, its credit order and which voice leads pronunciation.
2. [Plan each phrase](../../backend/app/services/singer_playback.py) from the Score’s original segments. For Follow Score, combine the harmony steps with the effective occurrence steps before applying the chromatic offset. For a custom mode, measure the interval at the authored note and add that distance to the sounding note. Fixed intervals add semitones to the sounding note. Range errors retain the original note ID. Every part shares the same syllables, holds, tempo, timing, expression slicing and revision.
3. Keep each active bank’s melody plan and validate shared timing and pitches as before. Send one extra `ensemble.sections` array. Each row contains a pitch for every segment, an active bank index for every singer and the part gain. [Validation](../../singer/protocol.py) rejects invalid ranges, unresolved banks, inconsistent lengths and incomplete assignments. The server still owns the active job limit, pass watchdog and single mix scratch file.
4. [Schedule sources](../../singer/ensemble.py) separately for each row. Doubled covers every distinct bank and line in the row. Hybrid adds sources up to four where possible. Independent uses one per singer. Rotate doubles through that line’s matching sources. Use the part ordinal and member position for variation. Apply gain after synthesis and pan symmetrically within each part, centering a singleton. Preserve the existing global gain law. Count completed singers across all rows.
5. Keep mixed audio in one stereo take. The final key includes resolved pitches, banks and gains. The mono neural cache excludes gains and live width. Changing gain can reuse resident sources. The selected stereo recording is the durable audio identity. Playback, native bundles and CSD exports use the same key. No extra playback lanes, rack instances, MIDI streams or work at refill boundaries are required.

## Editable harmony

[Score → Harmony](../../documentation/performance/score_sequencers.md#edit-harmony-in-the-piano-roll) uses the same [timeline planner](../../backend/app/services/singer_layers.py) for [preview](../../backend/app/services/singer_preview.py), preparation, live playback and export. The browser can audition pitches with its piano while inference is offline. The preview endpoint returns one bounded pattern, including the source pitches, optional occurrence pitches and provisional status. The roll mounts visible notes only. Overlay selection and piano Mute and Solo are local to the editor.

A v1 rack uses its binding ID and stable `part-0` through `part-3` keys until an identity-bearing change. When writing a pattern with edits, the snapshot materializes the lineup. Cancelling the draft leaves the rack untouched. V2 stores the permanent part and member IDs, activation priority and enabled parts separately. Reducing the total reuses a prefix of the enabled priority order. Explicit Unison disables the backing parts. Restore and priority changes keep slots, intervals, colours, locks, references and the last choir mode. Only active assignments reach preparation.

[Pattern edits](../../frontend/src/lib/harmonyEdits.ts) use a sparse `vocals.harmonyEdits` collection keyed by lineup, part and note. Starts are reduced fractions of the whole note. The first start is zero and the implicit last end is one. Each line allows 32 segments per note with denominators up to one million. A lock requires a pitch. An untouched note has an implicit `whole` segment. Edit version 2 adds member-owned timelines and sparse overrides by inherited segment ID.

The planner visits the union of all pitch changes. Continuing parts hold their pitch while moving parts resolve their next target. A fixed pitch survives a crossing or a range warning. The reference is required only when active automatic material depends on it. The wire carries one pitch per original lyric span plus optional ordered `cuts` tuples of base note index, next absolute phrase sample and next pitch. A cut exactly on a lyric boundary only changes the next base pitch. A worker must advertise `harmonySubdivisions: 1` for new synthesis of cuts. The [worker](../../singer/engine.py) expands one section at a time, preserving the original vowel, consonants and expression timeline. The canonical audio key excludes edit IDs, locks, labels, colours and inactive parts.

The [shared vector](../../backend/tests/fixtures/singer/layers.json) covers one four-beat C4, four upper pitches and two lower pitches. [Regression tests](../../backend/tests/test_singer_layers.py) verify exact timing, timing errors, resized notes, transposition, inactive members and compatibility.

A shared edit stores the other active automatic pitches in `generatedPitch`, using the written pitches before clip transposition. This field and manual `pitch` are mutually exclusive. Only a manual pitch can be locked. Fully specified backing parts bypass voice leading. **Regenerate** previews the active lines without the saved automatic pitches and saves the new result as a single Score edit. Member overrides, private timing, hidden notes and dormant parts survive.

## Individual singers

V2 edits, single-part lineups or explicit member priority require performance 43 and recovery 25. V2 edits in a clip require clip 15. The roster retains its high-water `memberIds`. Optional `memberOrder` is a permutation for activation. The original ID index supplies the display number. A member target belongs to one lineup, part and source note. It stores either sparse pitch overrides referencing the shared segment ID or a complete private sequence of fractional starts. Missing pitches sample the resolved shared line at the private onset. No member event changes the shared solver or inserts a lyric attack.

The preview returns shared spans plus replacements for individual notes with edits. A member without a replacement inherits the shared note. The worker sees only bank ordinals, pitches, sample cuts and the original member slots in each section. Extra `variants` require `harmonyMembers: 1`. An individual solo uses the existing solo pitches and optional validated cuts. An unedited unison stays on the original render path.

[Source allocation](../../backend/app/models/singer.py) covers each distinct bank and resolved line within a section first. Hybrid fills the remaining baseline slots in order. Independent schedules every member. [Mixing](../../singer/ensemble.py) preserves the original section width, member position and gain law. Only the stereo take is persisted. [Shared fixtures](../../backend/tests/fixtures/singer/members.json) cover a beat-two exception and private thirds.

## Part expression

The shared note and phrase curves remain in `vocals.expression` and `vocals.phraseExpression`. An optional [expressionOverrides v1](../../backend/tests/fixtures/singer/expression.json) belongs to one lineup, with one sparse layer per stable part ID including melody. The layer targets a part, independent of model, order, pitch edits or active count. Inactive layers remain authored. Mapping a different lineup transfers pitch and expression targets together.

- A note row addresses a Score note ID and a map of controls. A phrase row names one control and its explicit note IDs. Within a target, same-control phrases cannot overlap.
- Omission inherits. An override replaces one contribution with linear or spline points, or note-only vibrato parameters. Off suppresses only that contribution. Resolve note and phrase separately and combine with the existing bounds. A partial override leaves the rest of the parent curve on its original time axis.
- [Resolution](../../backend/app/services/singer_expression.py) precedes syllable slicing and pitch cuts. Skip unsupported controls per model. Pronunciation review remains independent. The first use of a bank carries the canonical expression. Sections differing from that bank send sparse replacement maps indexed by original phrase note, including an empty map to clear expression. Only those jobs require `harmonyExpression: 1`. Apply replacements before member variants and cache by effective audio inputs.
- Performance 44, recovery 26 and clip 16 protect authored overrides, including undo history. Shared-only edits retain the existing formats. Copy and deletion remap note IDs and prune empty layers.
- Version 2 reserves a member target containing both part and member IDs. The member would inherit from its part per control and scope, with the same note and phrase records. Public readers reject v2 until member rendering and editing are enabled. The internal validator tests the future shape separately.

## Reference patterns and voice leading

The optional fields below extend harmony v1. Omission retains the original parallel pitches and audio keys. See the [listening exercise](../../documentation/performance/score_sequencers.md#follow-a-bassline-or-chords) and [rack reference](../../documentation/supplied/solo_singer.md#guide-the-backing-singers).

| Field | Contract |
| --- | --- |
| `voiceLeading` | `parallel` by default, `smooth` or `adaptive`. Works independently of a guide. |
| `reference` | Optional choice of `trackId`, `kind` (`score` or `sequencer`), `interpretation` (`bass` or `chords`) and exactly one pattern identity. |
| `patternId` | Stable clip definition ID. Browser and portable CLI map it to the matching wire pad with `pattern_id` when compiling the current snapshot. |
| `padIndex` | Physical pad 0–7 for a legacy source. Never use this as a fallback for a missing named pattern. |

The [editor](../../frontend/src/lib/singerReference.ts) derives the guide from the working arrangement. Standalone preparation sends only one guide pad. Playback and CSD export resolve its notes from their own compiled snapshot. A guide supplies authored pitches even when muted. The guide repeats from the start of each vocal pad on the shared subunit clock. It is independent of the guide lane’s playback order, repetitions, placement shifts and live launch state. Vocal clip shifts carry the harmony along. No per-block harmony work or recursive synthesis occurs.

The [voicing planner](../../backend/app/services/singer_voicing.py) samples the latest attack at each automatic pitch onset. It groups simultaneous attacks, includes sustained Score notes at the attack and holds the result through rests. Before the first attack, use the vocal settings alone. For bass, prefer the diatonic root triad, then a triad containing the bass and sung pitch. A chromatic bass outside the scale gets a root and fifth. For written chords, use their pitch classes directly. A single pitch class falls back to bass inference.

At each attack, search for an ordered assignment around the requested intervals, keeping the authored melody fixed. Minimize displacement from the interval targets, close clashes and deviations from known registers. Smooth and Adaptive also penalize movement from the preceding voicing within the phrase. Adaptive places greater weight on retaining pitches. Shared-note syllables keep one voicing. The output uses the existing section protocol.

The [source catalog](../../backend/app/data/singer_voice_ranges.yaml) pins the model digest. Comfortable and extended endpoints are inclusive. The extended span contains the comfortable span. Both influence candidate ranking, with a higher cost outside the extended span. Neither changes the melody or imposes a hard limit on strict parallel harmony. CHiAKi uses the recommendation in the pinned bank readme. Leave unreviewed voices null until the listener supplies both spans. Update their source to `listening`, run the [catalog tests](../../backend/tests/test_singer_voice_ranges.py) and rebuild the application. No user-facing range editor or automatic inference is involved.

### Reference lifetime

- Recompute from musical data after guide edits. Invalidate editor previews and abort outstanding preparation when that data changes. A different resolved pitch sequence requires a different take. Unchanged results, including renames, may reuse verified audio.
- Warn on direct track removal. Missing, detached, empty and self-referential guides fail preparation. Preserve unresolved identities for repair or undo. Never substitute the next slot, another track on the channel or a same-name replacement. Recovery and native archives retain authored intent. As with other failed live edits, a previously running configuration stays intact until a valid replacement is ready.
- [Planner tests](../../backend/tests/test_singer_voicing.py), [export tests](../../backend/tests/test_singer_exports.py) and [rack tests](../../frontend/src/components/sequencer/SingerRack.test.tsx) cover both guide types, changes, deletion, restoration and stale selection rejection.

## Verification and reproduction

Use [shared vectors](../../backend/tests/fixtures/singer/harmony.json), [planner and synthesis tests](../../backend/tests/test_singer_harmony.py), [export tests](../../backend/tests/test_singer_exports.py) and the rack tests. Run `make check`, `make skill-parity`, `make browser-test` and `make docs-check`.

For real audio use a fresh, isolated application volume and IPC volume. The default Compose application volume is external. Confirm the actual mount names before writing fixtures. Use read-only installed models. Create the test [Singer patch](../../backend/tests/fixtures/patches/solo_singer.patch.json) through the test API. Build the English or German track with [score()](../../backend/tools/singer_playback_qualification.py), set its first pad to C Ionian, and use the first N profiles in the order recorded in the results, where N is the number of parts. Set the level to 0 dB for the melody and −3 dB for each backing part. Use the recorded offsets, default spreads, seed zero and 120 BPM. Pin each part in order for dedicated cases. Leave the pin off every row for mixed cases.

Submit one pad to `/api/singer/prepare`. Repeat with the returned selections and `saved_only`, save a fixture performance, download its verified WAV and measure the stereo float samples after the 44-byte header. Check member count, neural passes, frame count, finite samples and nonzero output. Times include lookup, save and transfer on a shared machine with a warm worker for some cases. They do not establish throughput targets or subjective vocal quality.

The 12-member dedicated Doubled fixture ran in single Csound. Four instances at −15 dB per strip ran in parallel with five workers. Browser spot checks reported zero underruns. With the renderer stopped and the app restarted, the 32-member recording also played with zero observed underruns. For the English 12-member Hybrid fixture, the native ZIP contained one stereo WAV. Both CSD modes rendered 576,000 stereo frames at 48 kHz with zero sample difference. German fixtures reported a shortened consonant lead-in (`clipped_onset`). This existing warning can occur when the requested consonant duration would encroach on the preceding vowel.
