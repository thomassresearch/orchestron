# Orchestron Coding Agent Guide

Orchestron uses a React/TypeScript/Tailwind/Rete.js frontend and a FastAPI/Python/Csound backend.
Legacy paths and environment variables retain the VisualCSound name. Keep this guide below
400 lines and around 1,500 words; link to detailed procedures and source definitions.

## Working rules

- Keep `frontend/src` and `backend/app` API contracts and behavior aligned.
- Use `visualcsound-opcode-support` whenever adding or updating opcodes. Use the patch and
  performance skills linked below for instrument/performance authoring.
- For backend behavior changes, add or update regression tests in `backend/tests/test_api.py`
  and the relevant service tests.
- Keep instrument/performance test data in versioned test fixtures, independent of developer
  `examples/`. Tests must not read examples directly or through production imports. Frontend
  tests resolve the drumkit import to the shared `backend/tests/fixtures/patches/` snapshot.
- Instrument/example work must be additive. Preserve existing examples and templates, especially
  `examples/instruments/template/analog_drumkit.patch.json`, imported by
  `frontend/src/lib/audioTemplates.ts` and copied by `Dockerfile`. Native
  `*.orch.instrument.json` exports cannot replace that raw patch build dependency.
- Before moving, renaming, converting, or removing examples, use `rg` to find frontend imports,
  Docker copies, tests, and documentation/skill links. Update affected references together,
  preserve required inputs in `.dockerignore`, and include them in the same version-controlled change.
- Before finishing instrument/example changes, verify shared build inputs exist; run
  `npm --prefix frontend run build` and `docker build --target frontend-build .`.
  Report Docker validation as unperformed if unavailable. Patch/audio validation does not
  substitute for either build.
- For user-visible workflow/UI changes, update README and relevant `documentation/` pages.
  When layout or interaction changes, take new screenshots, save to `screenshots/` (or update existing)
  and update the relevant documentation to reference the new screenshots.
  Keep labels and integrated help consistent across EN/DE/FR/ES.
  Remember the target audience for the `documentation/` pages is the end user, don't put information
  that is only relevant for developers.
- The user manual in `documentation/` and its generated PDF are English-only. Do not add
  translated sections or language-specific subchapters; multilingual UI/help remains separate.
- `documentation/manual.json` owns manual order and parentage. Classify every documentation
  Markdown page once; align contents and Up/Previous/Next links, then run `make docs-check`.
  Ordinary cross-links never define PDF order. See [manual maintenance](tools/README.md#user-manual).
- README is for user capabilities, screenshots, and getting started. Preserve its title/opening
  through the user-documentation link and the full **Built With Codex** section unless the user
  requests changes. Keep implementation decisions here or in linked technical references.
- Preserve useful decisions as concise current contracts. Before removing detail from this
  guide, verify that a linked reference or source definition covers it.

## Commands and verification

Run from the repository root; select checks appropriate to the change. Documentation-only
changes need Markdown/link validation and `git diff --check`.

| Task | Command |
| --- | --- |
| Run / debug backend | `make run` / `make run-debug` |
| Frontend lint, tests, build | `npm --prefix frontend run check` |
| Backend tests | `uv run --extra dev pytest backend/tests` |
| Backend lint / full checks | `make backend-check` / `make check` |
| Render and sequencer-boundary benchmarks | `make benchmark-runtime` |

For preparation timing, run `.venv/bin/python -m backend.tools.benchmark_sequencer_preparation`;
it measures cold, cached, and one-pad preparation using the versioned TB303 test fixture.

## Critical architecture and compatibility decisions

### Audio runtime and live edits

- Synthesis settings belong to the performance (optional `engineConfig`) and workspace recovery. Ignore legacy instrument timing. Missing project values use engine defaults. Browser buffering and parallel batch size remain workspace preferences.
- All runtimes use `browser_clock`. A dedicated browser worker owns PCM WebSocket refills and
  SharedArrayBuffer writes; AudioContext/AudioWorklet own playback. Csound renders on demand
  with `performKsmps()`; React observes PCM-timed audible markers outside the refill path.
- Internal MIDI uses an engine-local timestamped scheduler through `internal:loopback`, even
  without OS MIDI devices. Session **MIDI Input** selects optional external MIDI from the Rust
  host helper, including host timestamps.
- Keep Csound performance logging disabled normally to avoid blocking rendering through stdout.
  Temporarily enable `VISUALCSOUND_CSOUND_PERFORMANCE_LOGGING=true` for diagnostics.
- Live edits prepare in a persistent compiler process and apply at an engine block boundary
  without resetting transport. Buffering and synthesis settings are independent of preparation.
  Notes/curves edit the displayed pad; rapid edits coalesce after 80 ms.
- Playback/status updates and automatic pad changes must not resubmit full configurations.
  Queued launches retain loop-boundary timing. Stop cancels pending application.
- Failed preparation retains the previous playing configuration and edited draft, reports the
  error, and waits for another edit or explicit restart to retry. Shortening a finite arrangement
  past the playhead stops playback without rewinding.
- App-state validation, database work, and response serialization run in a worker thread so
  autosave cannot block audio refills.

### Instruments and graph editing

- Normal Save compiles; templates may save incomplete graphs and stay excluded from Perform.
  Built-in starters work with an empty library. Continuous instruments need no MIDI notes or
  inlet unless receiving audio; other types use MIDI activation.
- Preserve instrument types through save, clone, restored tabs, and native bundle round trips.
  Legacy inference defaults to Melody; existing always-on patches become Continuous.
- Stereo blocks wrap ordinary `inleta`/`outleta`; `outs` is Direct Audio Output. Keep nodes,
  channel mappings, and renames synchronized. Grouping/conversion preserves wiring and formulas,
  removes dedicated naming `const_s` nodes, and retains shared constants for other consumers.
  Apply cleanup to existing valid groups; repair performance routes after port changes.
- If/Switch choose one synthesis case per note. Membership transfers require connected endpoints
  and formula bindings to move together or already belong to the destination. Preserve graph
  ownership, case sizes, and formulas through save/reload and export/import.
- Draft audition is an isolated start/stop toggle: compile before stopping the original performance.
  Stop restores its playhead with transport stopped. Compact controls and keyboard exist only while
  running; effects use the built-in source. Temporary values start from defaults and survive audition
  restarts for the same draft; switching instruments/view clears them. FM6 and DX7 editor values latch
  per note and Cancel restores the opening voice. Other graph edits require restart.

### Performance and persistence

- Tempo is global; sequencers retain independent meter, grid, and rational beat ratios.
  Preserve polymeter/polyrhythm without floating-point clock drift. Note and controller pads
  switch at loop boundaries; arpeggiators run in the backend with unique input MIDI channels.
- Score Sequencers use sparse 20,160-quarter-tick notes, eight pads and whole-score arranger occurrences;
  next-bar/end launches, note chasing, hidden-note retention and limits are defined in the
  [score guide](documentation/performance/score_sequencers.md) and backend score contract.
- Melodic strums spread ordered chord attacks across 0–100% of a local step, preserving each
  note’s duration. Same-pitch retriggers replace owned releases; see backend strumming contracts.
- Arranger alone edits song order. Playback source uses `padLoopEnabled`; lane end behavior
  uses `padLoopRepeat`. Delete leaves equivalent rests; closing time is explicit. Retain unused
  definitions and trailing rests. See the arranger reference for hierarchy and import fallback.
- Melodic/drummer/controller/arpeggiator pattern workspaces keep loose items and per-definition drafts in editor state;
  Group creates a definition, Apply updates all uses, and only the arranger edits song order.
  Workspace Play is a temporary layer below 250 ms speaker previews; stopping restores prior playback.
- Audition is session-only and uses the shared clock. Live arpeggiator audition follows cycle/bar launch quantization;
  arranger speaker previews use a 250 ms hold, then the next cycle boundary while the arranger runs,
  or a render block while stopped without moving its cursor. Release restores prior playback. Save/export reads
  authored state. Arranger Play clears auditions, starts Arrangement tracks and preserves independent Manual pads; Stop clears
  auditions and preserves independently started Manual pads tracks. Composer Stop also stops the engine when composer Play started it; an already running engine stays running. Piano-roll Start is independent
  of arranger playback; retain the documented seek/reset behavior.
- Device editors select stopped/Arrangement pads for editing. Running Manual pads queue at pattern boundaries (orange queued, cyan playing). In Live, each arranger lane launches its saved patterns by definition ID through a session-only workspace. Arrangement devices share a song-position mapping. Manual pads retain phase through song seeks, loops, endings and arranger controls. Runtime intent and signed phase anchors never enter saved configuration. See backend independent-device transport.
- Musical and structural clip drafts retain upfront local/all-linked editing scope in session-only metadata.
  Arrange Play previews scoped musical edits and valid structural drafts, including duplicates and timed moves. Note edits on provisional duplicates fork the copy within the structural draft. Cancel restores committed playback. One arranger Save commits the session-wide batch. Draft Undo/Redo follows gestures across tracks and editors. Scope changes never commit content; ordinary Save consumes established intent. Relationship highlights
  are not multi-selection. See the arranger guide for pending gestures and local-only operations.
- Committed arranger Undo/Redo stores 25 atomic batches and a cursor in optional `arrangerHistory` metadata;
  preserve it through save/load/autosave/native bundles. External conflicting edits clear it; runtime
  data and unrelated edits do not. See the arranger reference for scope and history controls.
- Arranger lane Mute/Solo gates source-tagged MIDI without stopping its clock; controls are
  temporary, independent of the mixer, and excluded from save/export. See arranger and backend
  references for dependency, revision, and note-release contracts.
- Rack/topology changes lock while instruments run; mixer controls remain live. Direct output
  bypasses Master but retains strip controls. Legacy Level migrates to dB audio gain, not velocity.
- Mixer persistence arrived in performance config v11; serializers/CLI write v30 for occurrence playback modes, v29 for DX7 cartridges, v28 for clip joins/cuts, v27 for sample maps, v26 for fixed repetition references, v25 for transposition, v24 for instrument automation, v23 for other clips, otherwise v22; readers accept v1–30.
  App state writes v12 for occurrence playback modes, v11 for DX7 cartridges, v10 for clip joins/cuts, v9 for sample maps, v8 for fixed repetition references, v7 for transposition, v6 for automation, v5 for other clips, otherwise v4; readers accept v1–12. These are independent of the native bundle envelope version.
  Sample Player maps belong to rack instances. Ordinary MIDI release leaves one-shots playing; source cancellation uses separate ownership. See the [Sample Player contract](specifications/sample-player/implementation-record.md).
  Preserve types, device names, routing, mixer state, instance overrides and optional
  `padLoopPattern.definitionColors` display metadata across round trips. Colours never trigger audio preparation.
- Master is the fixed `$master` endpoint, with no library patch or rack slot. Preserve its
  strip/inserts and direct-output bypass; see routing docs for legacy migration and backups.
- Clip transposition uses shared profiles plus additive parent/placement plans; preparation owns pitch variants and occurrence latches. See the [transposition contract](specifications/clip-transposition/implementation-record.md).
- Instrument-bound automation uses clip model v2 (also supported in v3–4), ten-point curves and independent master-tick duration;
  routing follows rack/controller identities. See [automation](documentation/performance/instrument_automation.md).
- `perf_controller` values are per-instance settings: new notes/phrases sample at initialization. Continuous
  instruments update live only when all wired inputs accept K-rate; mixed/I-only controllers require restart.
  Recompute derived `update_mode` from wiring; both offline CSD modes retain I-rate reads. Per-performance CC 1–50 mappings use the instance MIDI channel;
  continuous instances have none. Save Performance, native bundles, and both CSD modes preserve values and mappings.
- Collapsed panels suspend visual work and meter subscriptions while playback continues.
  Preserve drafts, selections, clipboard, zoom, and scroll on expansion. Collapse closes menus,
  cancels drags, and releases held notes. Temporary editor state resets on New/Load/Import;
  collapse preferences survive view switches until reload and are not performance data.
  The whole-clip clipboard survives loads within one performance. Crossing a workspace or track boundary
  copies the captured definitions and preserves sharing within the paste. See [clip transfer](documentation/performance/multitrack_arranger.md#copy-clips-between-versions).

### Exports and limits

- Native bundles preserve the whole rack. CSD exports select assigned note instruments and
  routed/Master/insert continuous instances, counting stopped/empty devices and implicit direct
  continuous generators. Omit unused instances, routes, and exclusive assets before compilation.
- Both CSD modes seed enabled manual MIDI controller values and instance settings, render at
  48 kHz with `ksmps=1` and 32-bit float WAV, and retain always-on effect release tails.
  MIDI mode packages a MIDI file; SCORE embeds events and rewrites supported MIDI opcodes.
- GEN01/`sfload` require uploaded/imported assets; reject raw backend paths before compile/start.
  Keep asset bundling and render instructions consistent with the export reference.
- Enforce bundle limits before parsing, persisted JSON limits before storage, and GEN limits
  before storage/emission. Preserve session/observer/MIDI quotas and bounded offline exports.
  Read current values from settings and validators below; avoid duplicating default tables here.

## References by task

Read the relevant reference before changing a subsystem; these contain detailed contracts,
UI interactions, validation ranges, and operational procedures.

| Task | Reference |
| --- | --- |
| Backend services and APIs | [Backend reference](BACKEND.md) |
| Test fixture isolation and drumkit snapshots | [Fixture rules](backend/tests/fixtures/README.md) |
| Audio settings, MIDI, and live editing | [Browser clock](documentation/configuration/browser_clock_latency.md), [engine settings](documentation/configuration/audio_engine_settings.md), [live edits](documentation/performance/live_status_and_safety_controls.md#editing-during-playback) |
| Library, types, opcode defaults, and plugins | [Patch toolbar](documentation/instrument_design/patch_toolbar_and_tabs.md), [opcode catalog](documentation/instrument_design/opcode_catalog_and_documentation.md) |
| Graph interfaces, branches, and audition | [Graph editor](documentation/instrument_design/graph_editor.md), [control flow](documentation/instrument_design/control_flow.md), [audition](documentation/instrument_design/runtime_panel_and_compilation.md#audition-a-draft) |
| Devices, timing, and editor state | [Performance](documentation/performance/performance.md), [arranger](documentation/performance/multitrack_arranger.md), [compatibility contracts](specifications/redesign-arranger/legacy-arranger-reference.md), [manual index](documentation/user_documentation.md) |
| Mixer, effects, and instance settings | [Routing](documentation/performance/audio_mixer_and_routing.md), [effect implementation](EFFECT_INSTRUMENTS.md), [performance controllers](documentation/performance/performance_controllers.md) |
| Import/export formats and selection rules | [Instruments](documentation/instrument_design/instrument_import_export.md), [performances](documentation/performance/performance_import_export.md) |
| Resource defaults and validation | [Settings](backend/app/core/config.py), [JSON limits](backend/app/services/persisted_json_limits.py), [GEN validation](backend/app/models/patch.py), [export limits](backend/app/models/export.py) |
| Author instruments, formulas, and audio validation | [Patch creator skill](integrations/skills/orchestron-patch-creator/SKILL.md) |
| Author performances, routes, and runtime updates | [Performance creator skill](integrations/skills/orchestron-performance-creator/SKILL.md) |
| Interactive melody generation, audition, and score handoff | [Composition creator skill](integrations/skills/orchestron-composition-creator/SKILL.md) |
| External MIDI and native timing probes | [MIDI setup](documentation/configuration/midi_setup_and_inputs.md), [host helper](host-midi-helper/README.md), [diagnostic tools](tools/README.md) |
| Docker publishing, recovery, and retention | [Release procedures](documentation/docker_images.md) |
