# Singer phased implementation plan

[Overview](README.md) · [Harmony extension and qualification](../singer-harmony/implementation-record.md) · [Specification](specification.md) · [Private renderer](renderer-service.md) · [Playback and exports](playback-and-exports.md) · [Acceptance](acceptance.md)

**Phases 0–6 implemented.** See the [feasibility record](implementation-record.md), [contract record](phase-1.md), [private renderer](phase-2.md), [solo playback](phase-3.md), [Score authoring](phase-4.md), [choir](phase-5.md) and [portable export checks](phase-6.md). Phase 7 remains planned. Keep experimental authoring behind a development flag until the complete read, playback, portable transfer and export paths pass. A disabled flag must never strip data from an existing Singer project.

## Delivery sequence

| Phase | Depends on | Demonstrable result | Acceptance |
| --- | --- | --- | --- |
| 0. Feasibility | — | CPU inference in Docker and prepared audio playback coexist on the target Mac | D1, D3, D4, P1 |
| 1. Contracts | 0 | A Score and its Singer assignment round-trip through every reader | S1–S6, N1 |
| 2. Renderer | 0, 1 | Isolated EN/DE rendering with cancellation and bounded resource use | D1–D6, S3 |
| 3. Solo playback | 1, 2 | A real English and German phrase plays through a patch in both engines | P1–P6 |
| 4. Authoring | 1–3 | Write, correct, reassign, audition and recover the solo performance | S1–S8, N1–N3 |
| 5. Choir | 2–4 | Compare 1, 4, 16 and 32 singers and play four independent parts | C1–C5, D3–D5 |
| 6. Delivery | 3–5 | Portable native project, CSD SCORE, CSD MIDI and direct audio agree | N1–N4, E1–E6 |
| 7. Qualification | 0–6 | Fresh installs on both CPU architectures, regression suite and release evidence | All cases |

Run the first end-to-end technical test in phase 0. A beautifully edited score has limited value if preparing it starves Csound or if the chosen live reader cannot be synchronized across workers.

## Phase 0 — Prove the two expensive boundaries

1. Inventory the current [app stack](../../docker-compose.yaml), [runtime contracts](../../BACKEND.md), [clock owners](../../CLOCK_OWNERS.md), [parallel rendering](../parallel-csound-rendering/README.md) and [asset precedent](../sample-player/implementation-record.md). Start a separate implementation record when work begins. Record the exact source revision, hardware, Docker VM allocation, browser settings, architecture, engine versions and fixture digests.
2. Characterize the existing English and German CHiAKi demos. Make independent, versioned test inputs following [fixture rules](../../backend/tests/fixtures/README.md). Keep models and downloads out of Git, Docker build context and production imports. Use synthetic audio and a fake service for deterministic CI. Reserve real-bank inference for a separate opt-in qualification run.
3. Build a disposable Linux CPU proof for arm64 and amd64. Verify wheels, provider selection, one-time installation, native socket volume permissions, cold load, warm synthesis, request cancellation, stereo output, RSS and idle cost. Measure 1.5, 4.5, 10 and 20 second inputs. Characterize repeated outputs and the effect of restarting a worker.
4. Feed a known stereo impulse train and dry phrase through a disposable finite Csound patch. Compare preloaded regions with a bounded, prefilled page pool. Prove seek, partial first and last blocks, cancellation and cross-process lifetime. Measure a loaded backing arrangement with inference stopped and running. Compare against a relocated plain Csound file reader.
5. Choose the concrete reader bridge, budgets, thread caps and refusal limits from measurements. If inference causes underruns, reduce concurrency or suspend new inference during playback and require pre-rendering. If a live reader cannot meet its deadlines, redesign it before introducing the UI. Keep the acceptance requirements for transport, long passages and both engine modes.

**Exit** — Publish measurements and a working CPU-only path with zero new worklet underruns on the agreed fixture. A warm real-time factor above one lengthens preparation and does not by itself fail this phase.

## Phase 1 — Preserve music and define capabilities

- Review the current [authored formats](../../backend/app/models/authored_formats.py), [rack history](../../backend/app/models/rack_bindings.py), [Score validation](../../backend/app/models/score_validation.py), [clip validation](../../backend/app/models/clip_validation.py) and [session](../../backend/app/models/session.py) and [export](../../backend/app/models/export.py) schemas. Allocate available feature versions. Document field names, defaults, domain limits, canonical key encoding, compatibility rules and error codes in shared fixtures.
- Implement optional vocal payloads, voice references, take manifests and instance configurations across [frontend types](../../frontend/src/types/index.ts), [store serialization](../../frontend/src/store/appStoreModel.ts), [clip model](../../frontend/src/lib/clipArranger/model.ts), backend and standalone Performance Creator. Explicitly project binding IDs and phrase inputs into runtime DTOs. Do not serialize temporary readiness or PCM.
- Audit note constructors, normalizers, CLI transforms, pads, linked clones, material collection, histories, editor clipboard, patch replacement and import remaps. Test readers before enabling any writer. Keep missing dependencies distinct from invalid structure.
- Specify shared `has_singer` detection and resolution tests for [patch summaries](../../frontend/src/lib/patchCatalog.ts) and [instrument lanes](../../frontend/src/lib/clipArranger/instrumentLanes.ts). Include disabled, broken and dormant capability states.

**Exit** — Cross-language fixtures survive a piano round trip, version selection sees history-only data and invalid documents leave saved state intact.

## Phase 2 — Package the private synthesis service

- Create a separately locked application component and dedicated image outside `tools/`. Implement the [private protocol](renderer-service.md), model installer, profile registry, bounded queue, status, watchdog and verified result transfer. Add the Compose service, socket and model volumes, health probes, release-image pairing and limits. Preserve the original app image's build inputs.
- Port pronunciation, timing and inference behind an adapter. Confirm EN/DE with real banks. Add explicit manual phones, duration constraints, F0/variance controls and float output. Implement a second test adapter with a different alphabet and unavailable controls to prove independence from CHiAKi.
- Add a backend client and owner-scoped preparation coordinator. Model idempotency, leases, queue pressure, cancellation, stale epochs, malformed input and verified atomic ingestion. Keep the service alive without an installed bank. Benchmark with the app running.
- Add API tests in [test_api.py](../../backend/tests/test_api.py) and service-level tests from this phase onward for every backend behavior change. Prove clean installation, then run disconnected. Exercise the published image workflow as well as local builds.

**Exit** — A backend request produces a verified 48 kHz phrase in both languages without a GPU. A direct connection from the browser or host has no published renderer endpoint. Stopping Singer leaves Orchestron functional.

## Phase 3 — Play a solo phrase through the complete graph

- Follow [opcode support](../../ADD_OPCODES.md) and the `visualcsound-opcode-support` skill when adding the virtual node. Use the repository patch and performance creator skills for authored fixtures. Extend [graph checks](../../backend/app/services/compiler_graph.py), [orchestra lowering](../../backend/app/services/compiler_orchestra.py), capability summaries and cost estimates. Test invalid ownership, port rates and graph placement. Provide an additive starter.
- Extend [sequencer preparation](../../backend/app/services/sequencer_preparation.py), [Score indexes](../../backend/app/services/score_sequencer.py), [clip projection](../../frontend/src/lib/clipArranger/runtime.ts) and shared scheduler with immutable phrase ranges, context, chase and owner data. Build golden plans before attaching neural output.
- Implement the measured live reader, preparation status, cache and take selection. Update [playback kernel](../../backend/app/services/_sequencer_playback.py), [Cython declarations](../../backend/app/services/_sequencer_playback.pxd), [single worker](../../backend/app/engine/csound_worker.py), [parallel renderer](../../backend/app/engine/parallel_csound_renderer.py) and native protocol as required. Maintain source ownership, generation safety and capacity admission.
- Exercise pending edits, audible-time markers, nested and cropped repetitions, rapid seek, pause, manual launch, speaker, audition, mixer and effects. Wire basic draft playback through a private development surface. Demonstrate an assortment of phrases longer than the resident buffer.

**Exit** — A deterministic fixture matches the reference timing and real CHiAKi audio survives repeated playback. No model call or storage work occurs in the refill path.

## Phase 4 — Complete Score authoring and local project storage

- Extend the [Score editor](../../frontend/src/components/sequencer/ScoreEditor.tsx), [Score devices](../../frontend/src/components/sequencer/ScoreSequencers.tsx) and [note operations](../../frontend/src/lib/scoreSequencer.ts). Provide lyric preview, phoneme and timing inspection, expression drawing, phrase audition, take selection, visible readiness and route-sensitive display. Keep errors navigable by keyboard.
- Add rack voice selection, availability, installation instructions, capability-aware controls and explicit compatibility review. Test stopped routing changes, running musical edits, assignment to piano and back, Cancel and Undo. Keep the stored vocal payload accessible without the service.
- Persist selected assets with ownership and collection rules across performance, recovery, history and materials. Reuse bounded asset mechanics where applicable. Add CLI inspection, lossless round trips and validation. Unavailable rendering must never block saving a draft.
- Keep EN/DE/FR/ES interface labels and integrated help aligned throughout implementation. Test desktop, small-screen, keyboard, focus, collapse and large-score viewport behavior.

**Exit** — A musician can reproduce both demonstration melodies from a fresh library, correct them, reopen them and hear the same selected performance with inference disabled.

## Phase 5 — Add choir and alternative profiles

- Implement the instance slider, requested versus ready count, roster, Hybrid, Doubled and Independent modes, bounded member scheduling, deterministic spread, gain law and live width. Support cancellation, progress and cache reuse when changing count. Validate all member profiles before spending compute.
- Measure peak memory and wall time at 1, 4, 16 and 32 singers. Check identical-output behavior across worker restarts. Test center balance, mono fold-down, dynamic range, consonant clarity and release timing. Compare to an intentionally duplicated control.
- Qualify the selector using CHiAKi plus a second compatible installed profile when available. Require the synthetic adapter tests regardless. List only genuinely installed and qualified real banks. Record which profiles were heard. Use four independently routed Scores for the SATB test.

**Exit** — The UI reports the actual requested and rendered member counts. An interrupted ensemble never replaces the chosen take with a partial mix.

## Phase 6 — Make projects and renders portable

- Extend [native bundles](../../backend/app/api/bundles.py), [import staging](../../backend/app/services/bundle_import_service.py), [project archives](../../backend/app/services/project_archive.py) and [Song Materials](../../backend/app/services/song_materials.py). Include selected takes, conflict remapping, checksums, reference tracking, quota preflight and explicit editable-only transfer.
- Add immutable export preparation and cancellation to [export selection](../../backend/app/services/performance_export_selection.py), [event capture](../../backend/app/services/performance_export_service.py), [render jobs](../../backend/app/services/render_jobs.py) and [browser export projection](../../frontend/src/lib/bundleImportExport.ts). Extend both compilers and packaging with sliced dry assets and finite events. Check combined Sample Player, GEN01, SoundFont, UDO and cartridge assets.
- Render extracted SCORE and MIDI archives outside the app with both folder layouts. Compare them with audio jobs, test exports during edits, missing models, export cancellation, resource refusal and moved projects. Verify all required licenses and credits.

**Exit** — Native import remains editable on a second installation. Both CSD packages produce the same vocal timeline without the app or service.

## Phase 7 — Qualify and release together

Run the complete [acceptance matrix](acceptance.md) and capture results, platform omissions and changed budgets in an implementation record. Follow [development checks](../../DEVELOPMENT.md) and [repository instructions](../../AGENTS.md). At minimum run the relevant frontend, service, API, CLI and plugin suites, `make check`, `make benchmark-runtime`, `npm --prefix frontend run build`, `docker build --target frontend-build .`, full app and Singer image builds, Compose integration, `make docs-check` and `git diff --check`. Verify the shared analog drumkit input and all Docker copies. Report unperformed platform gates explicitly.

Before changing the manual, read [documentation instructions](../../documentation/AGENTS.md). Update README, installation, release, API and clock references, English manuals, integrated help, screenshots and the generated PDF. Document first installation, offline operation, attribution, disk cost, rehearsal, deployment limits and CSD editing. Include fresh-volume and upgrade rehearsals in the image release process.

**Rollout and rollback.** Release builds enable authoring by default. [Qualify the release pair](../../documentation/docker_images.md#qualify-singer-before-tagging) and test a separate playback-only build before tagging. Keep the last compatible image pair and model revisions available. A service rollback may disable new rendering on protocol mismatch. Preserve existing playback and saved data. Roll back the app only to a reader supporting the newest stored formats. Do not rewrite user projects to simulate a downgrade.
