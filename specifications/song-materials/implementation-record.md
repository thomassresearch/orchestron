# Song Materials implementation record

[Overview](README.md) · [Specification](specification.md) · [Plan](implementation-plan.md) · [Acceptance scenarios](acceptance.md)

6 December 2026. The clip arranger can collect snapshots from more than one performance, including checkpoints, and place them in a different song. See the [illustrated workflow](../../documentation/performance/multitrack_arranger.md) and [API reference](../../BACKEND.md#song-materials).

## Five implementation phases

1. **Contracts and fixtures.** The [v1 capture model](../../backend/app/models/song_material.py) uses the existing clip, routing and sample validators. [Frontend types and planning](../../frontend/src/lib/songMaterials/material.ts) reuse clip section timing and the rack snapshot used by deletion history. Source IDs are local to one snapshot. The [gate settings fixture](../../backend/tests/fixtures/song_materials/gate.json) exercises non-default addresses.
2. **Capture and storage.** The [catalog API](../../backend/app/api/song_materials.py) stores metadata, a frozen fragment and asset references separately in the installation database. A create UUID deduplicates retries. Metadata and removal use revisions. Capture reads either the resolved editor frame or the checkpoint’s own patch definitions. Cleanup considers both catalog and history owners. The ordinary clipboard remains independent.
3. **Placement.** The [resolver](../../backend/app/services/song_materials.py) compares graph digests, instrument type, activation and schema. Patch names and node positions do not determine equivalence. Original sound also checks instance controls, mappings, samples, cartridges, insert order, bypass and routing. A drop over an unrelated instrument leaves automatic matching in charge. Adapt permits explicit substitutions. Patterns only uses existing devices. The planner allocates fresh IDs and channels and applies Place, Insert time or Overwrite on a detached arrangement.
4. **Commit and replay.** The UI checks workspace identity, resolves approved definitions, validates the resulting configuration and rechecks the destination before publishing. Library registration is durable even if placement subsequently fails. A single [clip history entry](../../frontend/src/lib/clipArranger/history.ts) carries the arrangement changes plus added devices, presets and racks. [Rack replay](../../frontend/src/store/instrumentDeletionHistory.ts) checks for conflicts before publication. History remains v2 with an optional material field. Native transfer retains hidden Redo resources. CSD excludes editor history.
5. **Arranger integration.** The [library and review dialog](../../frontend/src/components/clipArranger/SongMaterials.tsx) support drag, keyboard placement, metadata editing, search and deletion. Every insertion gets a review. Placement and structural replay require a stopped engine. Labels and help are supplied in English, German, French and Spanish. The English manual includes capture, library and insertion screenshots.

### Configurable Trance Gate

The direct and LFO inputs each use three performance controller node IDs. Read the instance override first and the graph default second. For each enabled mode, match overlapping controller tracks by channel and CC. A disabled mode keeps its numbers for later use. A matching track is suggested and requires selection. The review compares incoming controls with existing receivers and writers, including enabled manual CC sources. Shared controls require acknowledgement. A new insert can still listen to the same MIDI pair.

The default pairs are 16/24 and 16/29. With direct disabled at 12/55 and LFO enabled at 15/31, only 15/31 is active. With both disabled, neither pair is active. The feature does not rewrite controller numbers or infer arbitrary MIDI reads from patch names.

## Verification

The [material tests](../../frontend/src/lib/songMaterials/material.test.ts), [catalog tests](../../backend/tests/test_song_materials.py) and [API tests](../../backend/tests/test_api.py) cover the cases below. Browser checks used a separate SQLite database and Chromium. Each row records the checks performed, including narrower coverage where the original scenario combines several variations.

| Case | Evidence |
| --- | --- |
| A1 | Collected a grouped 32-beat drum and bass selection. In Chromium, saved a material, switched projects, used the original material and saw two entries after reload. API tests reopened the catalog. |
| A2 | Verified two leading beats in a 36-beat range, complete group preservation and incomplete group removal after cropping. The existing arranger suite covers clip operations. No independent audio comparison of every nested repeat was made. |
| A3 | Captured a pending window edit while the store reported playback, cancelled the draft and retained the captured edit. The API rejected stale live revisions and retained the checkpoint definition after source deletion. |
| A4 | Tested a SoundFont-style asset reference through cleanup, a current DX7 bank independent of the source rollback copy, and original/prepared sample files across native transfer and cleanup. These are data checks. Real cartridge and SoundFont playback after relocation remains a listening check. |
| A5 | Reused drums on channel 4 and added bass at beat 64 in a 124 BPM destination. Bass starts at 68 and 84, shares one definition and ends within the 96-beat arrangement. Repeated drops create independent definitions. |
| A6 | Exercised ambiguous matches, changed controls and bank data, Original sound refusal of an incompatible override, Adapt reuse, Patterns only and non-destructive registration after the source patch changed. |
| A7 | Checked exhausted channels, independent ARP input allocation, chord source and output links, plus missing controller nodes. Grid and drum compatibility use the existing clipboard checks. |
| A8 | Placed a 16-beat span at 32 across [28, 52). Place refused. Overwrite retained [28, 32) and [48, 52). Insert moved the ending to 68. Undo restored the original model in each case. |
| A9 | Read defaults from the versioned Trance Gate patch and tested alternate addresses and switches. Transferred a serial stereo gate and step lane at 15/31. Checked ownership, routes, settings and Redo after serialization. A second reverb and audible sweep timing were not auditioned. |
| A10 | Remapped automation to a new rack ID on channel 4, preserved curve duration and blocked missing targets. Shared returns and Master effects stay outside the captured private chain. |
| A11 | Tested replay after unrelated mixer edits, history branching, a 26th insertion at the 25-entry cap and restoration of the same routing after Redo. |
| A12 | External automation blocked Undo and a channel conflict blocked Redo. Browser recovery retained replay. Native import into a separate installation preserved history-only sample files. Tested patch ID rewriting and exclusion of history in the shared CSD payload. |
| A13 | Tested duplicate create, conflicting retry, stale metadata and source revisions, invalid capture, missing definition and repeated registration. Concurrent workspace switches and network loss at every transaction boundary were not fault-injected. |
| A14 | Tested capture from a running draft, refusal of running placement and both replay directions, and the existing migration and clipboard regression suite. No audio continuity measurement was made during collection. |
| A15 | Browser checks covered dragging across the library, playhead insertion, Escape and focus return, tag filtering, deletion, narrow layout, four translated library headings and duplicate submission. Two simultaneous submits added one clip and a single Undo removed it. No screen-reader audit was performed. |

### Local timings and limits

Median of 21 runs after two warm-ups on the development machine. The frontend fixture used one sequencer lane with a shared pattern. Measurements exclude rendering, network and patch registration. The list measurement used FastAPI TestClient and a page limit of 20.

| Operation | Small | Larger |
| --- | ---: | ---: |
| Capture including selection | 1.52 ms for 1 window | 1.95 ms for 128 windows |
| Plan including history | 3.41 ms for 1 window | 6.28 ms for 128 windows |
| Read first summary page | 1.23 ms for 1 entry | 1.66 ms for 128 entries |

The list query selects summaries without reading fragment payloads or audio. Collection and planning run outside audio refill. The API limits capture to 128 devices and 64 rack bindings, with the configured performance JSON limits. The UI pages 40 entries at a time.

### Scope and remaining checks

Graph matching is conservative. Graph metadata beyond node positions can cause an extra library definition. Known gate controls use the supplied node IDs. Dynamic custom MIDI relationships need manual review. Shared buses, Master inserts and arbitrary feedback networks are excluded. The library is local to the installation. Portable material libraries remain a follow-up.

Run `make check`, `make docs-check` and `git diff --check` from the repository root. For a focused rerun use `npm --prefix frontend test -- src/lib/songMaterials` and `uv run --extra dev pytest backend/tests/test_song_materials.py backend/tests/test_api.py -k material`.

## Independent audition — 7 December 2026

Each playable card starts a private session from its frozen definitions. [Audition setup](../../frontend/src/lib/songMaterials/audition.ts) runs the placement planner against an empty arrangement, then uses the [shared sequencer compiler](../../frontend/src/sequencerConfig.ts) with explicit bindings and no playback queues or editor drafts. The private client has its own output gain, ignores global lane controls and leaves the main mixer transport and meters alone. The server requires a complete set of preview patches and selects internal loopback.

[Playback lifecycle](../../frontend/src/hooks/useMaterialAudition.ts) starts Web Audio in the click gesture, cancels stale loads and waits for any late session ID before releasing it. Switching tracks, changing the tempo choice or toggling loop starts a fresh preview. Natural completion allows two seconds for tails. Manual Stop fades and disconnects. No preview audio cache or synchronization with the performance transport is involved.

- Chromium and Csound played an eight-beat material at 120 BPM and at the test song’s 96 BPM. Preview volume at zero measured silence, then raising it restored the signal. Switching while the main song was running left its transport playing.
- A browser probe substituted a synthetic frozen material for the item detail response. The normal compiler and audio pipeline produced a nonzero signal with the LFO on 15/31 and silence with both gate switches off. Eight preview creations were paired with eight session deletions across the browser checks.
- [Lifecycle tests](../../frontend/src/hooks/useMaterialAudition.test.tsx) exercise late creation, rapid switching, volume, unmount and failed startup. Backend tests cover rejection of missing patches, MIDI isolation, admission limits and capacity recovery.
