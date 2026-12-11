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
- Before editing files under `documentation/`, read `documentation/AGENTS.md`.
- The user manual in `documentation/` and its generated PDF are English-only. Do not add
  translated sections or language-specific subchapters; multilingual UI/help remains separate.
- `documentation/manual.json` owns the User Manual. `documentation/supplied/manual.json`
  owns the Instrument and Effect Guide. The [Wiki sync](tools/README.md#github-wiki) publishes
  both together. Classify each Markdown page once and keep contents and Up/Previous/Next
  links within its own manual. Run `make docs-check`.
  Ordinary cross-links never define PDF order. See [manual maintenance](tools/README.md#user-manual).
- Keep catalog instructions focused on finding, adding and getting help for nodes. List new
  entries with their origin in the [reference](documentation/instrument_design/supported_opcodes.md)
  and cover ports in integrated help. Keep native Csound, plugin, Orchestron virtual opcode
  and editor construct guides under [Instrument Design](documentation/instrument_design/instrument_design.md).
  Keep [workflow examples](documentation/supplied_workflows.md) in the User Manual and complete
  patch guides in the [Instrument and Effect Guide](documentation/supplied/supplied.md).
  Cross-link each node and the instruments that use it.
- README is for user capabilities, screenshots, and getting started. Preserve its title/opening
  through the user-documentation link and the full **Built With Codex** section unless the user
  requests changes. Keep implementation decisions here or in linked technical references.
- Preserve useful decisions as concise current contracts. Before removing detail from this
  guide, verify that a linked reference or source definition covers it.

## Commands and verification

Run from the repository root. Use `make run` or `make run-debug` for the backend and
`make check` for the full code gate. Documentation-only changes need Markdown/link validation
and `git diff --check`. See [development checks](DEVELOPMENT.md) for individual lint, test,
build and benchmark commands, including cold, cached and one-pad sequencer preparation.

## Critical architecture and compatibility decisions

### Audio runtime and live edits

- Synthesis settings belong to the performance (`engineConfig`) and workspace recovery. Ignore legacy
  instrument timing and use engine defaults for omitted settings. Browser buffering and parallel
  batch size are workspace preferences.
- The browser worker refills PCM and AudioWorklet consumes it. The backend advances the sequencer
  and injects MIDI at render boundaries. Preserve these boundaries in both renderer modes and keep
  performance logging disabled during ordinary playback. See [clock owners](CLOCK_OWNERS.md).
- Coalesce live musical edits for 80 ms and prepare them in the persistent compiler process. Apply at
  a block boundary, keeping the playhead and queued launch timing. Edit the displayed pad. Status or
  automatic pad changes must never resubmit configurations. Stop cancels pending application.
- Preparation failures retain the playing configuration and edited draft until another edit or explicit
  restart. Shortening a finite arrangement past the cursor stops playback there. Keep app-state
  validation, storage and serialization off the audio refill path.

### Instruments and graph editing

- Normal Save compiles. Templates may be incomplete and stay excluded from Perform. Keep built-in
  starters available with an empty library. Preserve instrument type through save, clone, recovery
  and native bundles. Legacy always-on becomes Continuous, otherwise use the type inference and
  Melody fallback. Only Continuous uses always-on activation. An inlet is required to receive audio.
- Keep stereo block mappings and underlying named ports synchronized during conversion, grouping and
  renaming. Remove dedicated naming constants while preserving shared consumers, formulas and wiring.
  Apply cleanup to existing valid groups and allow affected performance routes to be repaired.
- Validate If/Switch ownership transfers atomically, including formula bindings. Retain case sizes and
  per-note branch selection across round trips. See [graph contracts](GRAPH_EDITOR.md).
- Compile an isolated draft audition before stopping the original performance. Stopping audition restores
  its playhead with transport stopped. Show audition controls and keyboard only while running. Effects
  use a built-in source. Keep temporary values across restarts of the same draft, clear them on
  instrument/view changes, and latch FM6/DX7 voice edits per note. Cancel restores the opening voice.

### Performance and persistence

- Keep tempo global and local meter, grid and beat ratios exact. Score uses sparse notes and supports
  note chasing and hidden-note retention. Strummed chords preserve individual note durations and owned
  releases. Arpeggiators require unique input channels. See [MIDI and sequencer transport](MIDI_SEQUENCER.md).
- The arranger owns song order. Clip windows reference reusable content. Legacy lanes retain unused
  definitions, trailing rests and separate source/repeat settings. Delete leaves a gap unless the user
  explicitly closes time. Preserve the documented migration fallback.
- Arrangement devices share song position. Independent Manual pads retain phase across song transport.
  Live launchers address saved definitions by ID. Device editors select the displayed pad, while running
  Manual launches queue at the appropriate boundary. Composer Stop preserves a pre-existing engine.
  When composer Play started the engine, Stop shuts it down unless a clip performance retains an
  audition, enabled keyboard or enabled manual CC source. Keep piano-roll Start independent of the song transport.
- Keep auditions, source intent, phase anchors and lane Mute/Solo session-local. Workspace Play and the
  momentary speaker have separate restoration layers. Mute/Solo gates source-tagged MIDI and leaves the
  clock running. Save and export read authored state. See [device transport](BACKEND.md#independent-device-transport)
  and the [browser-clock commands](BACKEND.md#browser-clock-controller-websocket).
- Preserve local/all-linked scope for musical and structural drafts. Play previews the scoped edit.
  One arranger Save commits the batch, and Cancel restores committed playback. Draft Undo/Redo spans
  gestures and tracks. Preserve committed clip and legacy histories through recovery and native bundles.
  See [history metadata](BACKEND.md#arranger-history-metadata) and the arranger reference below.
- Rack and topology changes require a stopped engine. Mixer controls remain live. Master is the fixed
  `$master` endpoint. Direct output bypasses Master and retains strip controls. Legacy Level migrates to
  audio gain in dB. Preserve routes, inserts, device names, instance overrides and display colours.
  Mixer CCs follow the strip owner’s MIDI channel or the independent mixer channel (default 16). Fold static
  coefficients in exports and share changing CC streams. Colours alone never trigger preparation.
- Keep performance, recovery, clip model and native envelope versions independent. Use the
  [snapshot formats](BACKEND.md#snapshot-formats) for feature-dependent writes and supported reads.
  Sample maps belong to rack instances. One-shots survive ordinary note-off and use separate source
  cancellation. See the [Sample Player contract](specifications/sample-player/implementation-record.md).
- Clip transposition combines shared, parent and placement plans. Preparation owns variants and
  occurrence latches. Preserve instrument-bound automation's rack/controller identities and independent
  curve duration. See [transposition](specifications/clip-transposition/implementation-record.md) and
  [automation](documentation/performance/instrument_automation.md).
- Derive `perf_controller` update mode from every wired destination. Live destinations follow the rack or delivered CC during held notes and tails.
  Mixed/I-rate controls latch at note, phrase or Continuous startup. Exports fold static values and share
  changing CCs. Preserve per-instance values and MIDI mappings. See [controller types](BACKEND.md#performance-controller-types).
- Collapsing panels suspends visual work and meter subscriptions, cancels gestures and releases held
  notes. Preserve drafts, zoom, selection, scroll and clipboard on expansion. Reset temporary editors
  on New/Load/Import, respecting [whole-clip clipboard scope](documentation/performance/multitrack_arranger.md#copy-clips-between-versions).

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
| Architecture and backend APIs | [Architecture](ARCHITECTURE.md), [decisions](DECISIONS.md), [backend reference](BACKEND.md) |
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
