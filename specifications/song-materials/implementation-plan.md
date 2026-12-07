# Song Materials implementation plan

[Overview](README.md) · [Feature specification](specification.md) · [Acceptance scenarios](acceptance.md)

Work packages in dependency order. See the [implementation record](implementation-record.md) for delivered behavior and test coverage. Paths are relative to the repository root. The first integration milestone is a bass-and-drums drop into a different song with a mixed reuse/add decision and a successful Undo/Redo. Keep incomplete paths unavailable to users until the release gates pass.

## 1. Establish fixtures and contracts

Start with the [clipboard](../../frontend/src/lib/clipArranger/clipboard.ts), [clip history](../../frontend/src/lib/clipArranger/history.ts), [rack deletion history](../../frontend/src/store/instrumentDeletionHistory.ts), [checkpoint service](../../backend/app/services/performance_versions.py) and [snapshot rules](../../BACKEND.md#snapshot-formats). Record baseline tests for cross-version paste, section slicing, loading a different project and reversible instrument removal.

Create shared, synthetic source and destination fixtures under `backend/tests/fixtures/song_materials/`. Include expected normalized fragments, mappings and post-replay state. Follow [fixture isolation](../../backend/tests/fixtures/README.md). Use no production example imports. Exercise both TypeScript and Python readers against identical fixture bytes.

### Proposed v1 contract

| Record | Required fields and invariant |
| --- | --- |
| Summary | Opaque material ID, revision, name, notes, tags, created/updated timestamps, source labels, BPM, meter, duration ticks, lane summaries and warnings. No graphs or audio bytes in lists. |
| Snapshot | Independent format version, source project/checkpoint hints, source tick basis, captured clip-model version, span, relative lanes, groups and scoped definitions. No global performance snapshot. |
| Dependencies | Material-local keys for devices, instances, patches, inserts, routes, presets and assets. Typed edges identify owner, controller nodes, channel sets, ports and external requirements. Every required key resolves exactly once. |
| Asset manifest | Digest, kind, byte length, managed store reference and role. Preserve original/prepared pairs. Hash playable content independently of storage paths. |
| Placement plan | Material revision, workspace generation and relevant state digest, tick, mode, source-to-target maps, allocated IDs, explicit choices, warnings, blocking issues, proposed changes and inverse. Transient only. |
| History extension | Reversible arrangement diff plus ordered additions and affected before/after values outside the arrangement, dependency identities and replay preconditions. No live pointers to the collection. |

Define TypeScript types under `frontend/src/lib/songMaterials/` and Python validation in `backend/app/models/song_material.py`. Use bounded schema validation, reject unknown versions, duplicate keys, cycles, invalid references, unsafe paths and oversized payloads before storing. Use current configured request, JSON, asset and graph limits. Validate index and ID paths on replay. Compare canonical graph objects after a hash match. Normalize defaults, sort object keys, retain ordered arrays and use exact numeric musical values. Test canonicalization against renamed patches, changed formulas and replaced assets.

**Exit gate** — fixtures round-trip with no loss. Prove history-only assets can survive export and reimport before finalizing the history format.

## 2. Build capture and durable storage

1. Extract a pure capture adapter around `selectedClipSection`, the existing range-copy path and `captureClips`. Resolve displayed drafts once. Deep-copy the result without writing to `useClipClipboard`. Traverse owner links and private inserts, filter unused rack entries and collect dependency warnings.
2. Extend the checkpoint read path with a read-only material capture option. The existing clips endpoint alone cannot guarantee historical patch content. Resolve saved definitions within the checkpoint, never by restoring patches into the live library. For current edits send the frozen fragment with expected patch revisions or digests. Reject mixed revisions.
3. Add a main-catalog repository using [database storage](../../backend/app/storage/db.py), independent of project folders. Store indexed metadata separately from immutable payloads. Add transactional material-to-asset references to existing retention scans. Protect capture against simultaneous cleanup. Roll back rows and pins on failure.
4. Add a router in `backend/app/api/song_materials.py`, a service and matching typed frontend client. Reuse existing authorization, validation and request-size handling. Proposed endpoints below share the prefix `/api/song-materials`.

| Method and path | Behaviour |
| --- | --- |
| POST / | Validate capture, resolve and pin dependencies, return 201 with summary and revision. Use a client operation ID for retry deduplication. |
| GET / | Search and page summaries by stable updated-time and ID ordering. |
| GET /{id} | Return validated snapshot, revision and descriptors for placement. |
| PATCH /{id} | Change metadata only with expected revision. |
| DELETE /{id} | Check revision, remove entry and release its references transactionally. |
| POST /{id}/resolve | Dry-run library matching or explicitly register approved missing definitions. Bind requests to revision, digests and operation ID. Return final patch IDs and fingerprints. Never save a destination song. |

Use 404 for absent entries, 409 for stale revisions or conflicting retries, 413 for size limits and 422 for invalid content. Return stable error codes and affected object keys for localized feedback. Make definition registration an all-or-none database transaction using the non-destructive matching approach in the checkpoint service. Do not invoke full performance import.

**Exit gate** — collect, restart, delete source, fetch and validate the same fragment. Failed and repeated requests have deterministic effects. Verify cases A1–A4 and A13.

## 3. Build the placement planner

Implement a pure planner over a snapshot, destination state, library candidates, explicit choices and injectable ID allocator. Split recognition of equivalent patches from comparison of configured instances. Build maps in this order.

1. Verify origin, range and mode. Resolve definitions and reserve existing or new rack identities across the whole selection. Track used targets. Allocate channels against the complete prospective rack and ARP inputs.
2. Rebuild device relationships, inserts, routes, mixer rows, sample maps and banks on a detached candidate. Validate using [routing](../../frontend/src/lib/audioRouting.ts) and [insert ownership](../../frontend/src/lib/insertRouting.ts). Resolve Trance Gate’s direct and LFO inputs independently from the six performance controller nodes, including enable switches and per-instance channel and CC overrides. Require reliable graph evidence or explicit metadata, never a patch-name heuristic. Surface unrecognized dynamic inputs for review.
3. Compute a receiver/writer matrix for ordinary CCs and remap instance-bound targets separately. Rewrite both device targets and clipboard compatibility context. Reject missing nodes, changed update modes and ambiguous channel expansion.
4. Map lanes, then call `pasteCapturedClips` with linking disabled and explicit destinations. Reuse existing place/insert/overwrite operations and validation. Include preset imports and all device changes in the candidate. Produce a review summary from the same diff used for commit.
5. Return structured issues with remedies. Recompute on changes to mode, lane, target, position or material revision. During pointer movement reuse immutable analysis and only update placement checks. Never compile, register patches or fetch assets per pointer event.

**Exit gate** — A5–A10 pass without a running engine or UI. A blocked plan changes no store, library or history state.

## 4. Commit and replay as one edit

Extend `ClipHistoryEntry` in [model.ts](../../frontend/src/lib/clipArranger/model.ts) and the clip history reader/replayer. Use the multi-object capture pattern from [instrument deletion](../../frontend/src/lib/clipArranger/instrumentDeletion.ts). Its single-owner deletion helper cannot represent arbitrary multi-owner additions or ARP changes. Keep legacy pad history untouched.

- Preflight stopped engine, clean draft, history capacity, serialized size, asset pins, current revision and affected-state digest. Build forward and inverse candidates and validate both. On confirmation resolve missing definitions, substitute returned IDs, recheck the destination and publish once. Reject a second submit of the same operation. Keep database registration and workspace publication visibly separate as specified in [Undo handling](specification.md#6-one-insertion-one-undo).
- Forward replay restores bindings, assets, insert ownership, routes and devices before dependent lanes. Inverse replay removes dependent content before owners. Validate the final candidate as a unit. Record indices, ID-based preconditions, external references, mixer/layout deltas and any previous values. Reused objects are dependencies, never owned additions.
- Extend [backend clip validation](../../backend/app/models/clip_validation.py), frontend serialization/recovery, version capture, [native bundles](../../frontend/src/lib/bundleImportExport.ts) and [bundle import](../../backend/app/services/bundle_import_service.py). Collect dependencies from both sides of retained history, including after Undo. Rewrite historical patch and asset references during import. Keep history-only resources outside runtime preparation and CSD selection.
- Introduce a new clip-history representation only when needed, retaining v1/v2 readers. Allocate independent feature-dependent performance and recovery versions if required by compatibility. Check CLI round trips. Test older snapshots, unsupported data, branching, eviction and recovery. Never bump the playback schedule for editor metadata alone.

**Exit gate** — A11–A14 pass, including a native round trip while the insertion is undone.

## 5. Integrate the arranger and release

Add collection entry points beside [clipboard actions](../../frontend/src/components/clipArranger/clipboardCopy.ts) and in [version browsing](../../frontend/src/components/sequencer/VersionClips.tsx). Build the library, dependency checklist, ghost placement and review using [paste controls](../../frontend/src/components/clipArranger/ClipPaste.tsx) as a reference. Keep transient panel state separate from the project clipboard. Cancel pending reads and gestures on workspace replacement. Persist only library entries and normal authored performance state.

Test keyboard-only placement, focus restoration, narrow layouts, interrupted requests, double submission and stopped-engine prompts. Localize labels, errors and integrated help in EN/DE/FR/ES. At implementation time update README, the English arranger manual and relevant routing/import pages with new screenshots. Register any new manual pages in the manifest. Update BACKEND.md with shipped schemas and limits.

Run focused tests after each package, then the complete release checks from the repository root.

```sh
npm --prefix frontend test -- src/lib/clipArranger src/lib/songMaterials src/components/clipArranger
uv run pytest backend/tests/test_api.py backend/tests/test_song_materials.py
make check
make docs-check
git diff --check
```

Record A1–A15 results, observed limits and any compatibility changes in an implementation record before release. Compare capture, list and placement latency on small and large fixtures. Confirm the list reads no audio blobs and playback refill performs no material work.

## Follow-up work

After the core release, evaluate selective extraction from saved materials, shared bus subgraphs and portable bundles. Each needs separate isolation or migration tests. None is required for the first drop into a destination song.
