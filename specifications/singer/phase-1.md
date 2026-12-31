# Singer phase 1 implementation record

[Overview](README.md) · [Plan](implementation-plan.md) · [Acceptance scenarios](acceptance.md) · [Snapshot versions](../../BACKEND.md#snapshot-formats)

Phase 1 establishes durable data and routing contracts. Loading and saving a project works without installed banks. Changing a patch on the same rack binding keeps the voice settings, lyrics, expression and selected take references. A piano can play the notes while those settings are dormant. Creating a new binding gives it a separate identity.

There is no Singer authoring panel, registered opcode, synthesis service or audio output in this phase. The browser buffering defaults and audio refill path are unchanged. Runtime and export requests carry source data for future preparation. Selected references alone cannot supply PCM or make a CSD portable.

## Storage and compatibility

The [shared JSON fixture](../../backend/tests/fixtures/singer/contract.json) contains a synthetic German melisma, a silent note, an override, expression, a four-singer roster configuration, one selected take and a reusable Score pattern. It also records defaults, limits, error cases and an input key vector. Its digests are test data and require no weights or recordings.

| Owner | Field | Contract |
| --- | --- | --- |
| Physical Score pad or reusable Score definition payload | `vocals` | v1, required `language` (`en` or `de`) and `words`. Each syllable holds ordered, pad-local `noteIds`. Unassigned text survives with an empty list. |
| Rack binding | `singer` | v1, 1–4 distinct pinned `voices` with `bankId`, `version`, `digest` and `adapterRevision`. Missing banks are valid references. |
| Performance or recovery root | `singerTakes` | v1, up to 4,096 selections unique by `inputKey`. Each records a content digest, recipe build and profile digests, frame anchor, frame count, format, byte size and credit. |
| Session or export sequencer request | `score_tracks[].instrument_id`, `pads[].vocals`, `singer_takes` | Resolved direct binding ID where available, pad inputs alongside timed notes, and selection metadata. Session assignments carry `singer`. |

Use performance **41** and recovery **23** for any of these authored features, including dormant and Undo/Redo-only state. Reusable Score definitions with vocals require clip **13**. Retain the existing version selection for older features. Clip history formats, runtime schedules and the native envelope retain independent versions. Recovery and performance snapshots store the manifest once at the root. In memory the sequencer carries it. Score material with sound carries the entire selection list until a phrase planner can narrow it. In a merge the destination wins duplicate input keys. Music-only material omits take selections.

The [TypeScript reader](../../frontend/src/lib/singer.ts) and [portable Python validator](../../backend/app/models/singer.py) check structural invariants before use. Run `.venv/bin/python tools/sync_skill_contracts.py --check` to check the standalone copy. A missing voice, an unassigned syllable or a stale selection can remain editable. Invalid links, duplicate assignments, malformed curves, inline audio and transient readiness fields fail validation. No bank availability, file contents or audio digests are verified in this phase.

## Values and editing

- The fixture uses English as the default for future new pads. Readers require an explicit language on a vocal payload and leave absent optional values sparse. Revisions and seed default to zero. Count defaults to 1 (solo). For 2–32 singers the default is hybrid, with doubled and independent alternatives. Ensemble defaults are 12 ms, 6 cents and 1 dB, within 0–40 ms, 0–25 cents and 0–3 dB.
- A pad allows 10,000 words and 10,000 syllables within 65,536 UTF-8 bytes of word, separator and syllable text. Existing Score and document quotas still apply. Silent and sung note sets are disjoint. Per syllable allow eight distinct alphabets, 1–32 phones per override, optional relative weights from 0.1 to 10, and onset offset within ±150 ms.
- Per-note curves use strictly increasing integer positions from 0 to 10,000, up to 64 points each and 100,000 per pad. Pitch spans ±200 cents, breathiness and tension ±1, and dynamics −36 to +12 dB. Vibrato delay uses the same position scale, rate 3–9 Hz and depth 0–100 cents. Compatibility choices bind profile, target, control and value digest.
- Note edits preserve IDs. Deleting an attack with surviving continuations marks `needsAttack`. Clearing or trimming removes dangling links and note-specific expression while retaining words. Clipboard paste remaps note, syllable and word IDs, marks partial melismas and rejects mixed-language merges. Reversible clip edits are checked in both directions.
- Manifest entries describe stereo `f32le-stereo-48000` with 1–1,048,576 frames, eight bytes per frame and a zero-based anchor inside the file. Digests are 64 lowercase hex characters. For the input key, hash `singer-v1` followed by one NUL byte and compact sorted UTF-8 JSON with SHA-256. The Python encoder requires ASCII object keys, normalizes string values to NFC and folds integral floats to integers. Future phrase preparation must supply resolved input values and local ordinals, excluding source identities and playback state.

## Resolution and validation

Patch summaries derive `has_singer` from graph nodes. [Score resolution](../../frontend/src/lib/clipArranger/instrumentLanes.ts) prefers explicit lane identity. Detached or orphaned lanes stay unresolved. A legacy or Live route requires exactly one direct channel match and no arpeggiator input. Capability separately reports `unresolved`, `broken`, `dormant`, `disabled`, `unavailable` or `ready`. The caller supplies graph validity, enablement and availability. This helper does not initiate synthesis.

Contract errors include `invalid_singer`, `unsupported_singer_version`, `duplicate_singer_id`, `dangling_singer_note` and `singer_limit`. Persistence checks include `singer_format`, `singer_clip_version` and `singer_history`. Clipboard rejects `singer_language_mismatch`.

[Frontend tests](../../frontend/src/store/singer.test.ts), [backend tests](../../backend/tests/test_singer.py), [API persistence tests](../../backend/tests/test_api.py) and [standalone tests](../../integrations/skills/orchestron-performance-creator/tests/test_singer_contract.py) exercise contract portions of S1–S6 and N1. Full graph compilation, automatic pronunciation, exact take reuse, listening, file transfer and audio export remain later acceptance work.
