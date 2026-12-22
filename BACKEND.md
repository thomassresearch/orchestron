# Orchestron FastAPI backend

This reference covers backend services and the contracts shared with the frontend and CLI.
The running server exposes the HTTP schemas at `/docs` and `/openapi.json`. The
[router sources](backend/app/api) also include the WebSocket protocols. For CI and
benchmark commands, see [development checks](DEVELOPMENT.md).

## Overview

| Path | Responsibility |
| --- | --- |
| `backend/app/main.py` | App creation, lifespan, router registration, `/api/health`, static/frontend mounting, CLI entrypoint. |
| `backend/app/api/` | FastAPI routers. Each file owns one API area. |
| `backend/app/core/` | Configuration, logging, dependency container. |
| `backend/app/models/` | Pydantic request/response and domain models. |
| `backend/app/services/` | Business logic for opcodes, persistence-backed resources, sessions, MIDI, compilation, assets, and sequencer runtime. |
| `backend/app/engine/` | Csound worker, session runtime object, browser-clock PCM helpers. |
| `backend/app/storage/` | SQLAlchemy database setup and repositories. |

## Realtime renderers

Sessions use the [RealtimeRenderer contract](backend/app/engine/realtime_renderer.py).
The session API defaults to a single `CsoundWorker`. Perform requests `auto` by default.
Auto evaluates the compiled graph and available capacity at startup and can fall back to
single rendering. Both modes use the browser-clock protocol and project engine settings.
See the [renderer factory](backend/app/engine/renderer_factory.py) and the
[parallel implementation record](specifications/parallel-csound-rendering/implementation-record.md).

### Planning and admission

`CompilerService.analyze_realtime_graph()` describes stage order, resource dependencies,
controls, helpers and meters. The planner uses measured costs when supplied. Otherwise it
counts common DSP plus the heaviest If/Switch case per voice, while checking resource
ownership in every case. The planner supports whole-instrument STK saxophone voices and local SoundFont playback.
See [bank ownership and memory accounting](specifications/parallel-csound-rendering/whole-instrument-partitioning.md#soundfonts-and-stk-saxophone).
Private GEN10/20 handles and explicitly seeded granular voices
can be partitioned when their ownership is known. A candidate plan still requires
canonical validation, partition compilation and startup admission. See the
[planner](backend/app/services/render_partition_plan.py), [conditional costs](specifications/parallel-csound-rendering/conditional-work-estimates.md)
and [granular ownership contract](specifications/parallel-csound-rendering/private-granular-resources.md).

`compile_realtime_partitions()` shares stage lowering with the canonical compiler.
The internal programs carry ordered audio adapters, scoped setup and local instrument
references. Public compile responses and offline exports use the canonical program.
See [partition compilation](specifications/parallel-csound-rendering/contracts.md#9-t04-internal-realtime-program-contract)
and the [compiler tests](backend/tests/test_compiler_partitioned.py).

Startup admission checks cgroup CPU and memory limits, affinity, available logical CPUs,
shared memory and existing process leases. It reserves headroom for preparation and the API.
Unknown capacity selects single rendering. Linux placement reserves distinct CPUs for native
workers until they are reaped. Active sessions keep their allocation. The deployment switch
`VISUALCSOUND_PARALLEL_PLAYBACK_ENABLED=false` disables parallel startup. Perform's checkbox
is session-local and can be changed while stopped. The older qualification-file setting is
ignored. See [capacity admission](backend/app/engine/render_capacity.py), [CPU placement](backend/app/engine/render_cpu_placement.py),
[whole-instrument planning](specifications/parallel-csound-rendering/whole-instrument-partitioning.md)
and the [qualification measurements](specifications/parallel-csound-rendering/t07-qualification-summary.md).

### Coordination and native workers

The coordinator spawns persistent Csound processes with shared native-width audio slots
and bounded command/reply queues. The parent schedules each k-period, seals a batch and
commits it after all dependent workers finish. Input arriving after sealing targets the
next unsealed interval. The session's optional `parallel_batch_frames` uses the workspace
preference or backend default (256 frames, range 32–1024) and rounds down to whole k-periods,
with a minimum of one. Changing it takes effect on a new parallel session. See the
[coordinator](backend/app/engine/parallel_csound_renderer.py) and [batch contract](specifications/parallel-csound-rendering/coordination-batches.md).

The output worker converts samples to float32. The parent resamples once per request and
publishes only a complete request. Input and output subnormal flushing are probed independently
so native conversion and interpolation agree at every output rate. See the
[process and PCM tests](backend/tests/test_parallel_csound_renderer.py).

Python owns coordination and the process lifecycle. The default batch loop is Rust.
Editable builds, wheels and Docker compile the library and stamp it against its source.
After editing the Rust worker, rebuild with `uv sync --reinstall-package visualcsound-backend`
or `python -m backend.app.engine.rust_worker.build`. A missing or incompatible binary
follows diagnosed startup fallback. To explicitly use the deprecated Python loop, set
`VISUALCSOUND_PARALLEL_WORKER=python` before startup. Building with
`VISUALCSOUND_BUILD_RUST_WORKER=off` only omits the binary. See the
[Rust worker guide](backend/app/engine/rust_worker/README.md) and [comparison results](backend/app/engine/rust_worker/RESULTS.md).

### Voice splitting

Parallel browser-clock sessions can split voices of an isolated MIDI instrument when the
compiler certifies its note state, release behavior and ordered outlets. The Rust worker uses
two persistent Csound banks and one output owner inside the instrument's partition process.
It keeps Csound's native outlet summation order and sends each bank the same sealed MIDI and
control changes. A note keeps its bank through release. Excess simultaneous voices run in
the output owner. The current table indexing supports double-precision, power-of-two `ksmps`.

Startup admission reserves memory for the extra native instances and scratch tables. The
existing process planner uses up to eight processes. Processes and concurrent voice helpers
share an overall ceiling of twelve render lanes, subject to effective CPU capacity, other
sessions and API headroom. Banks run serially until their measured CPU demand justifies
claiming a spare CPU. A claim requires one batch of recoverable overrun or two consecutive
24-batch windows with combined bank CPU p95 at least 55% of the batch duration. This leaves
time for the ordered output, dependent mix and coordination. Both banks keep the compiler's
full DX7 preallocation so attacks can overlap retiring notes.

While split, the partition sums owner and helper thread CPU time over windows of at least
250 ms of rendered audio. After two consecutive seconds below 10% of one CPU, the owner
resumes serial rendering at a completed batch boundary and returns the slot to the session.
When another bank has tried to claim a busy slot, the release threshold rises to 27.5%
while that demand persists. The demand signal expires after the retry delay and two
promotion windows. Each owner writes only its own signal. The semaphore controls ownership.
A window at or above the applicable threshold resets the low-load timer. The helper thread
parks, and both native banks retain their state. After release or contention, a partition
waits 250 ms before collecting fresh promotion evidence. Startup processes and the session
capacity reservation last until Stop. On admission failure the renderer retries the ordinary
partition plan when available. Session diagnostics report reserved helpers, most recent
activation and release samples, and cumulative overlapping batches by MIDI channel. See the
[voice-bank qualification procedure](tools/dx7/threaded-rendering.md#compiler-verified-midi-voices).

### Session integration and diagnostics

The `create_app(renderer_options=SessionRendererOptions(...))` injection is available for
controlled tests/qualification. Only this explicit internal path can use `allow_unqualified`;
there is no corresponding HTTP or deployment override. The parallel facade retains its parent scheduler and boundary queue.

`GET /api/sessions/{id}/engine-stats` is observation only: procfs sampling runs in a worker
thread behind a one-second per-session cache. Parallel sessions report total Linux load on
their assigned logical CPUs; single sessions report server-process CPU usage (100% = one
CPU). Unsupported platforms/counter errors return unavailable/null. Reads never render,
change controls or refresh idle retention. The fixed Perform status line suspends polling
when hidden and rejects stale session responses. Its counters are separate from worklet
underruns and render/audio ratios; they do not control admission or playback timing.

When `renderer.fallback_reason` is `capacity_unknown`, session and engine stats responses
include the failed probe’s exception and resource path when available in `renderer.capacity_error`
(up to 512 characters). Other selections return `null` for that field. The full probe history
stays on the server.

The facade drains parent events and controls once per block and maps partition meters to the
canonical mixer identities. Live preparation, auditions and device commands use the existing
parent boundary queue, including while PCM requests pause. Explicit Stop/delete/shutdown signal
cancellation before waiting for lifecycle ownership. Automatic disconnect cleanup still allows
a reconnect to win while it waits. Generation and browser-lease checks reject stale responses.
Auto startup failure cleans all children before attempting single; active rendering failure
revokes the audio stream, stops transport and publishes `renderer_failed`. The browser discards
queued PCM/markers and shows the session error. Auto mode quarantines parallel execution until
a fresh session; explicit restart uses single from sample zero, without replaying the failed request.
Opted-in `SessionInfo.renderer` reports selection, reason and committed/published cursors;
ordinary sessions return `null`. See the [T06 contract](specifications/parallel-csound-rendering/contracts.md#11-t06-session-integration-contract).

## Application Lifecycle

### App creation

`create_app()` in `backend/app/main.py` builds the FastAPI app and applies:

- `CORSMiddleware` with origins from `VISUALCSOUND_CORS_ORIGINS` or the defaults `http://localhost:5173` and `http://127.0.0.1:5173`.
- A static mount at `/static` backed by `backend/app/static`.
- A frontend mount at `/client` backed by `frontend/dist` when the frontend has been built.
- A fallback `GET /client` handler that returns `503` with build instructions if `frontend/dist` does not exist.

The REST API routers are mounted under `settings.api_prefix`, which defaults to `/api`. The WebSocket router exposes its own paths under `/ws`.

### Lifespan

The `lifespan()` context manager:

- Loads settings via `get_settings()`.
- Configures logging.
- Ensures the static icon directory and GEN audio asset directory exist.
- Builds the dependency container, starts the shared configuration compiler, and shuts down session services on exit.

### Dependency container

`AppContainer` is a plain dataclass that holds singleton-ish services for the running process:

- `Database`
- `PatchRepository`
- `AppStateRepository`
- `PerformanceRepository`
- `OpcodeService`
- `GenAssetService`
- `PatchService`
- `PerformanceService`
- `AppStateService`
- `CompilerService`
- `MidiService`
- `SessionEventBus`
- `SessionService`

FastAPI dependencies obtain it through `get_container()` from `backend/app/api/deps.py`.

## Configuration

Settings come from `backend/app/core/config.py` using `pydantic-settings` with the prefix `VISUALCSOUND_`.

The most important settings are:

| Setting | Default | Meaning |
| --- | --- | --- |
| `APP_NAME` | `Orchestron API` | FastAPI title. |
| `APP_VERSION` | `0.1.0` | FastAPI version string. |
| `DEBUG` | `false` | Enables debug logging. |
| `API_PREFIX` | `/api` | Prefix for REST routers. |
| `DATABASE_URL` | `sqlite:///backend/data/visualcsound.db` | SQLite database path by default. |
| `STATIC_DIR` | `backend/app/static` | Static asset root. |
| `FRONTEND_DIST_DIR` | `frontend/dist` | Built frontend root for `/client`. |
| `ICONS_URL_PREFIX` | `/static/icons` | Prefix used when building opcode icon URLs. |
| `GEN_AUDIO_ASSETS_DIR` | `backend/data/assets/audio` | Filesystem directory for uploaded/imported GEN audio assets. |
| `DEFAULT_RTMIDI_MODULE` | platform-dependent | Default rtmidi module for Csound startup (`coremidi`, `alsaseq`, or `winmme`). |
| `DEFAULT_MIDI_DEVICE` | `internal:loopback` | Preferred MIDI input selector when creating sessions. |
| `AUDIO_OUTPUT_MODE` | `browser_clock` | The backend renders PCM on request and the browser plays it. The settings validator accepts `streaming` as a compatibility alias and rejects `local`. |
| `FRONTEND_DISCONNECT_GRACE_SECONDS` | `5.0` | Delay before auto-stopping a running session after the last frontend disconnects. |
| `FRONTEND_HEARTBEAT_TIMEOUT_SECONDS` | `5.0` | Heartbeat timeout for active WebSocket clients. |

### CLI flags

`python -m backend.app.main` also accepts runtime flags:

- `--audio-output-mode browser_clock`
- `--host`
- `--port`
- `--log-level`
- `--reload/--no-reload`
- `--access-log/--no-access-log`
- `--debug/--no-debug`

Audio mode and debug flags update the corresponding settings before the app is recreated. Host, port, reload and log options are passed to Uvicorn.

## Compiled sequencer playback

`sequencer_runtime.py` binds timing/event methods to one kernel at import time.
`_sequencer_playback.py` is the shared Python reference and Cython source;
`_sequencer_playback.pxd` gives its pure timing helpers direct C calls. Session
locks, state ownership, MIDI delivery and preparation stay in the runtime/services.
Musical positions and signed phase anchors retain arbitrary-size Python integers.
Only bounded meter/grid/rate arithmetic uses C integers. Render-duration
temporaries use C doubles with the existing operation order; fast-math is disabled.

Set `VISUALCSOUND_SEQUENCER_IMPLEMENTATION` before starting the backend:

| Value | Startup behavior |
| --- | --- |
| `auto` (default) | Use the extension; fall back on a missing, incompatible or stale binary. |
| `python` | Bypass the extension for diagnosis or rollback. |
| `cython` | Require a current extension; otherwise fail startup. |

Startup logs the selection and fallback reason. Source stamps detect edits to
the Python kernel/declarations after compilation, including during development
reloads. Playback exceptions propagate; partially processed blocks are never
retried through another implementation.

The Hatch hook builds editable installs and wheels on macOS/Linux, with pinned
Cython/setuptools build dependencies and no Cython runtime dependency.
`VISUALCSOUND_BUILD_CYTHON=auto|required|off` selects compilation with a compiler
failure fallback, mandatory compilation, or a Python-only package. Generated
binaries/stamps are ignored by Git and Docker's build context. `uv` rebuilds when
the kernel, declarations, build hook or build setting changes. Restart running
processes after rebuilding. Docker compiles in `backend-build`, copies the native
artifact/stamp into the runtime image and verifies it without retaining compilers.

Native Csound and development dependencies are required for these comparisons:

```bash
make benchmark-runtime
make benchmark-playback
uv run --extra dev python -m backend.tools.benchmark_cython_playback \
  --baseline-source /path/to/frozen/baseline --output output/playback-baseline
uv run --extra dev python -m backend.tools.benchmark_cython_playback \
  --check-only --output output/playback-parity
uv run --extra dev python -m backend.tools.benchmark_cython_playback \
  --profile --suite dense --output output/playback-profile
```

The longer benchmark alternates fresh processes, records A/A controls and raw
median/p95/p99/maximum samples, and checks PCM, MIDI and transport fingerprints.
Dense and audible API cases use versioned fixtures. Use separate output directories
for different parameters; completed runs can resume. Keep builds, tests, profiling
and other benchmark platforms outside timing runs. Run quota experiments separately.

Processing headroom is not an observed dropout rate. Check AudioWorklet
`underrunCount`, browser `queuedFrames` and backend `render_service_time_ms` during
real playback with live edits/CPU load before lowering watermarks. Measure each
architecture independently. See [Playback CI and benchmarks](DEVELOPMENT.md#playback-ci-and-benchmarks)
for the platform matrix and regression coverage.

## Persistence and Runtime State

Authored data lives in SQLite and the asset directory. Each running session belongs to the backend process.

| Storage | Backing implementation | Contents |
| --- | --- | --- |
| SQLite table `dx7_banks` | DX7 library | Named 32-program Yamaha dumps with independent revisions. Rack cartridges are snapshots. |
| SQLite table `patches` | `PatchRepository` | Saved instrument graphs. |
| SQLite table `performances` | `PerformanceRepository` | Saved performance configs. |
| SQLite table `performance_versions` | Project History | Immutable musical snapshots with editable labels, parent IDs and references to retained assets. The working copy stays in `performances`. |
| SQLite table `app_state` | `AppStateRepository` | The last persisted frontend/application state under the fixed key `last`. |
| Filesystem `backend/data/assets/audio` | `GenAssetService` | Uploaded/imported audio files referenced by GEN or `sfload` nodes. |
| In-memory `SessionService` facade and coordinators | Python dicts | Active session runtimes, compile artifacts, sequencer state, admission leases, connection membership, and frontend heartbeat bookkeeping. |
| In-memory `SessionEventBus` | async queues | Per-session WebSocket subscriptions. |

Important consequence: sessions are **not persisted**. Restarting the backend drops all session state, compile artifacts, and realtime event subscriptions.

## Core Services

### OpcodeService

- Loads and validates the [JSON opcode catalog](backend/app/data/opcodes.json), including port specs, templates and help text.
- Builds icon URLs under `/static/icons`.
- Exposes categories and per-opcode lookup.

### PatchService

- CRUD service for `PatchDocument`.
- Raises `404` when a patch does not exist.
- Validates patch graphs through Pydantic model validation before persistence.

### PerformanceService

- CRUD service for `PerformanceDocument`.
- Normalizes known performance fields, verifies referenced samples and enforces persisted JSON limits before storage.

### AppStateService

- Reads and overwrites the singleton application state record with id `last`.
- `GET /api/app-state` returns `404` until something has been saved.
- App-state request decoding, model validation, persistence and response serialization
  run in a worker thread, behind the existing pre-parse request-size limit.
  Autosave uses `PUT /api/app-state?return_state=false` for an empty `204` response;
  the default still returns `AppStateResponse`. This avoids cancelling a multi-megabyte
  response and triggering Csound's SIGPIPE handler. Controller-value-only rack updates
  defer automatic workspace snapshots during song playback, just like sequencer edits;
  stop flushes the latest values, and explicit saves and other setting changes still work.

### GenAssetService

Startup and quota retries use the same reference lock as saves. The scan reads
one patch graph or performance configuration at a time and keeps the filenames
needed by the library, versions, materials, recovery and live sessions.

Startup and quota cleanup retain all primary files, including GEN01 sources,
SoundFonts, Sample Player originals and decoded playback WAVs, even with an
empty reference list. Only expired upload/import staging files and disposable
numeric aliases can be collected. Retained files count toward quotas. DX7
cartridges live inline in performance and recovery data. Back up the database
and audio directory together. Before manual removal, check every library
sharing the directory, including history and recovery.

The Sample Player uses the same managed storage, quotas and atomic import batches.
`POST /api/assets/samples` accepts a bounded raw WAV, MP3 or M4A (AAC/ALAC) body with an optional UTF-8
percent-encoded `X-File-Name`, and responds with `{asset_id, asset}`. FFprobe validates
the stream; bounded FFmpeg workers decode mono or stereo to 48 kHz float WAV.
Both the original bytes and canonical WAV are immutable and named by SHA-256.
Set up FFmpeg and FFprobe for local uploads; the Docker runtime includes both.
Unreferenced uploads have a renewable grace lease. Saved performances, recovered
app state and active sessions protect both files from collection.

- Stores raw uploaded audio files for GEN and sample-loading workflows.
- Enforces configured per-file, aggregate storage and file-count quotas.
- Sanitizes original filenames and stored names.
- Resolves stored names safely to avoid path traversal.
- Can import assets from bundle ZIP files while preserving an existing stored name.
- Can create numeric `soundin.<filecode>` aliases for GEN01 workflows.
- Provides the containment boundary for GEN01 and `sfload` runtime sample loading; backend filesystem paths supplied in patch JSON are not trusted.

### CompilerService

- Validates patch graphs before compilation.
- Rejects empty graphs.
- Rejects unknown opcodes.
- Requires at least one direct output (`outs`) or named outlet (`outleta`) in a compiled patch. A receiving audio route also needs an inlet on its target.
- Validates connection endpoints and signal-type compatibility.
- Topologically sorts nodes before rendering.
- Emits both `orc` and full `csd` strings.
- Supports multi-instrument session compilation by assigning MIDI channels with `massign`.
- Requires GEN01 and `sfload` runtime sample loading to use uploaded/imported assets. Raw `samplePath` values and legacy `sfload` `filename` parameters are rejected for live session compile/start.
- Offline performance CSD export may compile only relative paths on the export service’s list of bundled assets. The `samplesInSubfolder` request option defaults to true and places instrument `.udo` includes and other companion files under `assets/`. A false value places them beside the CSD. Both modes package one file per opcode name from the selected instruments, including its overloads. SCORE controller-curve helpers stay inline.

Session creation accepts project-wide `engine_config`. Every target, preview and parallel worker uses the same settings. Missing settings use the engine defaults. Saved performances, native bundles and workspace recovery use `engineConfig`. Legacy patch values are ignored.

`compile_patch_bundle()` accepts an internal `CompilationProfile` (`LIVE` by default, or `OFFLINE`), independently of MIDI/score note delivery. Both performance CSD export modes select `OFFLINE`. Mixer compilation reuses `mixer_control_values()` and the same routing stages and instrument references, but emits fixed audio coefficients for stationary mixer controls, and omits mixer metering. Offline manifests retain `initialControls` as parameter metadata and have an empty `meters` map. Legacy bundles without a mixer graph, standalone patch compilation, patch-authored channel operations, musical controllers and instance settings retain their existing paths. Mixer MIDI assignments live on the mixer snapshot. Strip `gainCC` and `balanceCC` and send `gainCC` accept 0–119 or null. Playable owners use the rack channel. Other owners use `mixer.midiChannel` (1–16, default 16). The controller number selects a destination and the delivered byte spans 0–127. A live send retains its automated amount behind mute/solo gates. Live delivery overlays the authored snapshot, so an unrelated mixer edit preserves the automated value. Exports fold manual controller seeds into startup coefficients. Sequenced changes use shared CC setters and 20 ms mixer ramps, including at sample zero. A mapped mixer CC on an arpeggiator input keeps its original source and timestamp for lane gating and delivery. Arpeggiator bypass can also forward the CC to its target. See [mixer automation](documentation/performance/audio_mixer_and_routing.md#automate-a-fader-pan-or-send).

In live mixer graphs with `ksmps > 1`, each gain, pan, tap or bypass coefficient runs
the sample-rate smoother during its 20 ms transition and emits a constant block once
settled. Each control owns its ramp state, including during rapid reversals. At
`ksmps=1` the compiler emits the original smoother directly. See the
[mixer ramp qualification](specifications/mixer-ramps/implementation-record.md).

The catalog's `limit` node retains its audio output for every accepted input rate. The emitter promotes literal, init-rate and control-rate inputs (including combined formulas) to audio before calling Csound's audio overload. Audio connections pass through unchanged. This applies to standalone, mixer, MIDI and SCORE compilation.

Parameter emission retains the instance/route identity, parameter kind and field.
Run `uv run python -m backend.tools.benchmark_offline_mixer` to compare live and offline
mixer rendering at the same sample timing and inputs.

`zfilter2` expands its init-rate `icoeffs` parameter into a coefficient list. Ordered incoming connections replace that list (no implicit sum or combine formula). The emitter validates literal numerator/denominator counts and guards dynamic init-rate counts before native initialization. Counts are limited to 1–51 numerator and 1–49 denominator coefficients to avoid zero-pole and 50-pole memory bugs in the [Csound 6.18 implementation](https://github.com/csound/csound/blob/6.18.0/Opcodes/filter.c). Only this parameter accepts comma-separated scalar expressions; normal literal validation remains unchanged.

### Effect compilation and SCORE controller export

The `swept_gate` virtual opcode emits `vcs_swept_gate` once in standalone and mixer
compilation, including both offline modes. Its instance-local UDO uses `setksmps 1`,
integer sample travel and integrated linear frequency for a resettable 0–1 triangle.
Only command 127/0 changes the latch; release returns at the outgoing speed and
closes at the start endpoint. Parameters clamp to the documented frequency/time/
threshold bounds. Its second audio output holds the selected pan: triangle while
active, otherwise instance-local noise sampled on manual zero-to-positive edges.
Pan holds through release; the patch applies `tg_stereo` after the shared envelope.
MIDI reads remain ordinary explicit-channel `ctrl7` nodes;
no shared controller writes or scheduler changes are involved. See
[Trance Gate](documentation/instrument_design/trance_gate.md).

The `initc7` opcode initializes one explicit MIDI channel/controller pair when its
instrument starts. SCORE compilation uses an init-only assignment to the same
controller array read by `ctrl7`, preserving Csound's internal `ivalue * 127 + 0.5`
representation. Later CC events, including exported time-zero events, replace it.
This is shared controller state, not an instance override. The supplied Stereo
Moog Filter clamps its normalized readers to 0–1 before multiplying its per-instance
cutoff and resonance settings.

SCORE controller setters are compacted after offline capture, ordered by time and
capture sequence, using the last emitted value per `(MIDI channel, CC)`. The first
write and every time-zero write remain; changed values (including resets) keep
their original times. The merged stream handles competing lanes across pad and
rest boundaries. Note collection, panic/release handling, initial-state emission,
MIDI-file output, live scheduling and event budgets still use the full capture.
Compaction is disabled if an exported note-triggered patch contains `initc7`:
its inputs may be expressions, and later note/legato initialization can overwrite
shared state. Always-on initializers run at startup and remain safe to compact.

After merging/deduplication, the SCORE exporter inspects the compiled orchestra
for literal `gk_vcs_score_cc` reads, including routed/continuous consumers. It
omits unread destinations after time zero; unknown/dynamic array access retains
all destinations. Initial-state seeding is unchanged. Initialization-only mapped `perf_controller`
setters can retain startup, final state, the preceding write and a two-sample guard
around each score note's initialization. Values/timestamps are never rounded or
approximated by this pass. For SCORE legato collectors the same guard covers
possible phrase starts. Independent scheduling or reinitialization retains the
full mapped stream.

`performance_export_compaction.py` narrows these observation times when all direct
consumers of a mapped controller belong to Switch cases selected by an unmodified
`notnum` connection. It includes formula bindings and unions the notes of all
consuming cases; Default covers the remaining MIDI pitches. Root/shared uses,
If blocks and calculated/unknown selectors retain all note starts. Startup,
sample-boundary guards and final state still apply.

Before serializing SCORE, identical setter and `linseg` p-fields are factored into
native Csound score macros when their definitions plus references save bytes.
Occurrences retain their instrument number, start time and ordering; expansion
restores the exact original numeric strings, including durations and precision.
Macro expansion does not change instrument code/comments. MIDI-file export remains unchanged.

`performance_export_patterns.py` groups the final SCORE events by master bar and
note instrument or raw CC address. Identical groups share one definition
(`i 8965`) in a private array. The score places calls to the players (`8966`–`8982`)
under the measure comments. They initialize at zero and use `event_i` to queue
notes and setters. Absolute transport ticks must round back to the original
six-decimal onset. Durations and values come from the score, with legato sequence
numbers supplied separately at each placement.

Definition comments identify the shared `p4` address and destination. Consecutive
placements share one range, using absolute master measure numbers and elapsed
MM:SS from the export start through the boundary after the last bar. Times are
clipped to the playback range, excluding release tails. Only queued placements
contribute to the ranges, and the size comparison includes the comments.

Player numbers follow destination order, and simultaneous notes retain Csound's
duration ordering. A higher-numbered explicit attack keeps earlier attacks on
that sample explicit. Startup CC writes, samples, mapped setters and curve helpers
stay on their existing paths. Independent scheduling and note-triggered `initc7`
disable the player. Definitions hold at most 100 rows and the player queues
at most 8,192 events. Remaining rows stay inline. The exporter compares both
versions after macro compaction and includes the player only for a smaller CSD.

`PerformanceCsdExportRequest.removeUnusedBranches` defaults to `false` and applies
only to SCORE. After MIDI capture, `performance_export_branches.py` selects cases
on each private rack graph using its channel's positive-velocity attacks. Direct
`notnum`, table-free `ampmidi` with an exact fixed scale, and literal or wired
constants can resolve If/Switch inputs. Comparisons must agree in both single
and double precision. Unknown selectors keep their cases. Required arms with
unused synthesis become Silence. Only exclusive, side-effect-free upstream nodes
are eligible for cleanup. A change in surviving root order or controller latching
keeps the original graph. Resolve assets and plan controller writes from the
surviving graphs. Instrument comments describe each specialization.

`PerformanceCsdExportRequest.useOriginalControllerCurves` defaults to `true`.
For SCORE exports, `performance_export_splines.py` observes pad/phase/rest changes
inside the existing offline capture runtime and shares normalized Catmull–Rom
keypoints, pad lengths and occurrence schedules in bounded Csound arrays. It
reconstructs the sequencer's 168-subunit sample-and-hold clock, Python's tie-to-even
CC rounding and 0–127 clamp. Each destination must reproduce capture's changed
values and sample boundaries before substitution; ambiguous clock boundaries,
competing lanes and note-triggered `initc7` retain the existing fallback path.
No live scheduler or native performance data changes are involved.

A validated spline shared by mapped live controls has one SCORE start per MIDI
address. The writer schedules its next lookup on the sequencer grid or occurrence
boundary, initializes changed per-instance values before voices run and forwards
raw writes at the ordinary SCORE setter priority. Pure single-control arithmetic
can be evaluated once at the same boundary. Initialization-only readers with known
onsets query the curve at note start. Ambiguous initialization timing keeps explicit
writes for the entire shared address. Raw-only readers share a cached evaluator.
Mapped snapshots use ten-decimal setter times and raw CC uses six. Rack defaults
hold until a CC arrives. A finite curve holds its last sample across rests and
release tails. Instrument comments are retained verbatim. Arrays are initialized in bounded
chunks rather than taking table numbers from patches.

`approximateControllerCurves: false` disables both original-curve substitution
and approximation, retaining exact events plus lossless compaction. Setting only
`useOriginalControllerCurves: false` selects the previous piecewise-linear path.
`controllerCurveTolerance` remains a strict integer from 1–10 (default 1), but
applies only to fallback approximation, never to original curves. MIDI exports
ignore all curve-export settings.

Fallback `performance_export_curves.py` fits eligible single-owner Curve Mode
streams with a vertical CC-error bound at both ends of every held interval.
Ramer-Douglas-Peucker uses overlapping 1,024-point windows. Up to 16 segments
share a `linseg` event (helpers 8984–8999); the original-curve writer uses 8983,
ordinary setters 9000. Startup, coincident writes, jumps greater than one unit,
run endpoints and resets remain explicit. Step lanes, competing destinations
and note-triggered `initc7` disable fitting; mapped I-rate fallback writes remain
exact. Only exports that actually approximate curves emit the accuracy warning.
The accuracy dialog explains that its setting applies to fallback curves.

SCORE setters extend their duration at initialization to at least `1 / kr`.
External hosts can use larger control blocks, in which the exported one-sample
events would otherwise initialize without performing. Retain the k-rate write
after startup `initc7` initialization so compacted startup values still win.
Event times, channel isolation, compaction and reset values remain unchanged.

### MidiService

The input list starts with `internal:loopback`, followed by helper-published host
inputs and backend discovery entries. The optional native MIDI backend supplies
`mido` entries when available. Its synthetic fallback names support discovery
and diagnostics. Session playback uses the engine queue. External session input
comes from the selected device on the host bridge. See [MIDI discovery](backend/app/services/midi_service.py)
and [session runtime wiring](backend/app/services/session_performance_runtime.py).

### SessionService

- Is the facade and locking boundary for the lifetime of all sessions.
- Creates `RuntimeSession` objects in memory.
- Compiles, starts, stops, and deletes sessions.
- Handles MIDI input binding.
- Delegates admission quotas, connection membership, Host MIDI bridge leases,
  browser-clock calculations, and performance runtime construction to focused
  service modules.
- Coordinates the browser-clock controller lifecycle and sequencer runtime.
- Tracks frontend heartbeat and auto-stop tasks; connection membership itself
  is held by `SessionConnectionRegistry`.
- Auto-stops running sessions when the last frontend disconnects or a heartbeat times out.

`SessionService` coordinates admission, session and connection registries under
its shared lock. Per-session lifecycle, host-input and configuration locks protect
their respective operations. See [lifecycle ownership](#session-lifecycle-ownership).

### SessionEventBus

- Fan-out channel used by the session service and sequencer runtime.
- Each subscriber gets an `asyncio.Queue` with max size `100`.
- If a queue is full, the oldest event is dropped before enqueueing the new event.

## API Conventions

Performance Creator uses `GET /api/performances/capabilities` and bounded, read-only
`POST /api/performances/validate` for authored and routing validation. Validation and
session creation resolve each patch once per request and check rack values and MIDI
assignments against its controller definitions. HTTP 422 diagnostics identify the
rack assignment and controller. Saves can retain a project that needs repair after
an instrument change. Preparation remains a separate runtime operation. Performance updates may supply `expected_updated_at`;
a conditional SQL update rejects stale writes with 409 while preserving legacy
unconditional clients. `GET /api/sessions/{id}/sequencer/config` returns the latest
committed request and a generation token. Configuration writes and coordinated
controller updates return `configuration_generation`. Pass it back as
`expected_generation` on the next configuration, including a controller PATCH's
nested `sequencer_config`. A stale edit returns 409 before any mapping changes.
Sequencer status includes `workspace_revisions` keyed by runtime device ID, including
released workspaces. Use a revision above every targeted row when launching from
another client. Suspended automation retains transport intent and stays silent until
its rack destination is available again.
Device transport, audition and lane output also accept an optional
`expected_generation` so a stale pattern index or device ID cannot act on
newly prepared music. Lane output retains its own monotonic revision. Both session
details and a validated performance proposal with engine settings report the
normalized `engine_config` for comparison before live updates.

Separate arpeggiator configuration invalidates the combined snapshot and advances
the token. Use `?include_generation=true` to receive it alongside the arpeggiators. See the [Performance Creator implementation record](specifications/performance-creator-arranger/implementation-record.md)
for CLI transactions, history, exports, verification and package identity.

- REST base prefix: `/api`
- WebSocket base path: `/ws`
- Session and resource REST routes have no application login. The optional host MIDI WebSocket requires the configured bearer token.
- Content type: JSON for almost all endpoints, except binary uploads/imports and bundle export responses
- Time values: UTC timestamps serialized by FastAPI/Pydantic
- Common error styles:
  - `404` for missing saved resources or unknown sessions/opcodes/MIDI inputs
  - `409` for runtime state conflicts such as sending MIDI to a stopped session or claiming browser-clock control when it is unavailable
  - `422` for request validation errors and compile/sequencer validation failures
  - `413` for request or asset size limits and `429` for admission rate limits
  - `500` for engine startup failures

Because this is a standard FastAPI app, `/docs`, `/redoc`, and `/openapi.json` are also available unless disabled elsewhere.

## Endpoint Reference

### Singer and prepared takes

The [Score API](backend/app/api/singer.py) operates on a single authored pad. The app alone connects to the renderer’s Unix socket. There is no public job proxy. The service uses CPU inference and has no access to project files. Keep the two [image revisions](documentation/docker_images.md#qualify-singer-before-tagging) together.

| Endpoint | Contract |
| --- | --- |
| `GET /api/singer/status` | Reports `disabled`, `unavailable`, `protocol_mismatch`, `missing_bank`, `invalid_bank` or `ready`. A reachable service includes a busy flag. Health does not imply an installed model. |
| `POST /api/singer/harmony/preview` | Resolve one working Score pattern and optional note-only reference with the shared pitch planner. Echo the revision, fingerprint, provisional flag, active banks and source-relative spans. No audio asset, renderer, cache or session is required. |
| `GET /api/singer/voices` | Installed, versioned profiles with language, alphabet and control support. |
| `POST /api/singer/pronounce` and `/review` | Preview syllables and check compatibility. No neural jobs. |
| `POST /api/singer/prepare` | Supply the patch ID, bound Score track with one pad, tempo and optional instance settings, selections and progress token. Returns phrase alignment, warnings, selected digests and counts. `saved_only` returns an empty list on a selection miss. Disconnect to cancel this request. |
| `GET /api/singer/progress/{token}` | Completed and total members for the pending request. No private renderer identifiers. |
| `GET /api/singer/takes/{key}/{identity}` | Verified selected stereo WAV by input key and audio digest, or 404. |

A Singer guide is one authored Score or melodic step pattern. [Reference and voicing rules](specifications/singer-harmony/implementation-record.md#reference-patterns-and-voice-leading) cover selection, timing, deletion and take reuse. For standalone preparation send a single note-only `reference_score` or `reference_track` matching the pinned track and pattern. Runtime and offline CSD preparation look up the guide in their sequencer snapshot. Never resolve by name or channel.

Optional rack [Singer Harmony](specifications/singer-harmony/implementation-record.md) v1 settings derive up to four sections before submission. Each resolved section carries per-segment pitches, ordinal banks per member and a level. The private service advertises `harmony: 1` on health. A missing capability prevents new harmony renders. Saved takes and legacy unison inputs keep the original protocol, manifest and snapshot versions.

Individual editing uses [member timelines](specifications/singer-harmony/implementation-record.md#individual-singers). Preview includes active member IDs, spans for edited singer notes and predicted neural passes by phrase. New synthesis with private variants or solo cuts requires `harmonyMembers: 1`. Matching saved audio works offline.

[Part expression](specifications/singer-harmony/implementation-record.md#part-expression) filters controls per voice and leaves incompatible pronunciation subject to review. Only different expressions for sections sharing a bank require the private renderer capability `harmonyExpression: 1` for new audio.

A Singer v1 syllable may set `startPosition` to an integer from 0 to 9,999 in
ten-thousandths of its first note’s sounding duration. Omission means zero.
Repeated links to one note require strictly increasing positions in lyric order.
A continuation occupies position zero and a silent note excludes all links.
A syllable without a note cannot have a nonzero start. The phrase planner ends
each segment at the next attack or note release, sampling note expression over
that interval. The Score notes and MIDI retain their original IDs and durations.
Older readers reject the optional field, so use matching versions for timed lyrics.

The editor reserves one acoustic frame (512 samples at 44.1 kHz) for a new
continuation. Preparation checks the rounded phrase-relative boundaries of
existing holds, including the lead-in. When a shared continuation occupies
zero frames, the next syllable takes the whole prefix before expression
slicing and take lookup. Independent attacks and complete notes remain intact.
Optional Score `track_name` and pad `pattern_name` identify errors and stay
outside the take key. Renderer timing indices refer to segments, while
pronunciation indices refer to words.

During pronunciation lookup, a single automatic syllable held over multiple
notes can expand to one syllable per note when every active bank returns
exactly that count for the word. Other mismatches still require editing.
Keep the authored plan key for offline selection and session reuse. The
renderer verifies a separate key over the resolved plan, with the same
syllable indices across all banks. Pitches, timing and expression stay intact.

An expression row may list the curve names in `splines`. Each entry must be unique
and refer to an existing pitch, dynamics, breathiness or tension curve in that row.
The saved points are anchors. During phrase preparation the planner samples the
controller Catmull–Rom spline within the control bounds, retaining every anchor
within the renderer’s 64-point limit before splitting syllables. Unchanged linear
curves retain their interpolation and existing take keys. The renderer receives
ordinary point lists. Earlier readers reject rows containing `splines`.

Optional `vocals.phraseExpression` entries store `noteIds`, one curve `control`
and sparse `points`. A note belongs to at most one phrase curve per control.
The same point limits apply to both layers. Positions span the first audible
member’s start to the last member’s release, including rests. Preparation
samples the spline once before slicing it at note and syllable boundaries,
even across render groups. Add local offsets, clamp to the control bounds
and limit the combined samples to 64 per segment. Vibrato remains note-local.
An unsupported phrase control is reviewed under the first stored note ID,
together with any local adjustment to the same control there. Earlier readers
reject `phraseExpression`.

Both performance CSD endpoints accept `singerAudioFormat` at the request root. The default `wav` writes 48 kHz stereo float32 directly. After slicing, fades and PCM deduplication, FFmpeg encodes each unique phrase once for `flac` (24-bit), `opus` (Ogg, 160 kbps) or `mp3` (256 kbps). Numeric `soundin.N` references stay unchanged. Compressed packages list the source PCM and encoded file hashes separately. Storage checks still budget for uncompressed audio. Audio render jobs always use float WAV phrases.

Release and local builds enable Singer authoring by default. Building the app with `--build-arg SINGER_AUTHORING=0` sets both `VITE_SINGER_AUTHORING=0` for the frontend build and `ORCHESTRON_SINGER_AUTHORING=0` for the backend. This disables renderer access and the vocal and choir editors. Existing native data, saved takes and CSD export remain readable. A bank or socket failure does not invalidate a stored selection. See [rehearsal and dependency handling](INSTALL.docker.md#rehearse-offline) and [clock ownership](CLOCK_OWNERS.md#prepared-singer-audio).

### Health, Hosting, and Static Content

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | none | `{status, audio_output_mode, browser_clock_enabled, browser_audio_sample_rate}` | Lightweight process health check. `browser_audio_sample_rate` is currently hardcoded to `48000`. |
| `GET` | `/api/health/realtime` | none | `{status, running_sessions}` | Counts in-memory sessions whose state is `running`. |
| `GET` | `/client` | none | Built frontend app or `503` JSON | Served by `StaticFiles` when `frontend/dist` exists. |
| `GET` | `/static/...` | none | Static files | Includes opcode icons and other app static files. |

The frontend entry URLs (`/client`, `/client/`, `/client/index.html`) send `Cache-Control: no-cache`, including conditional `304` responses, so browser reloads revalidate which content-hashed bundles to load after a deployment. Static asset caching remains unchanged.

### Opcodes

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/opcodes` | none | `list[OpcodeSpec]` | Optional `category` query param filters the list. |
| `GET` | `/api/opcodes/categories` | none | `dict[str, int]` | Returns category -> opcode count. |
| `GET` | `/api/opcodes/{opcode_name}` | none | `OpcodeSpec` | `404` if the opcode does not exist. |
| `GET` | `/api/opcodes/{opcode_name}/icon` | none | redirect | Redirects to the opcode icon URL. `404` if the opcode does not exist. |

`OpcodeSpec` contains:

| Field | Meaning |
| --- | --- |
| `name` | Opcode identifier used in patch graphs. |
| `category` | Display category used by the frontend palette. |
| `description` | Short summary. |
| `icon` | Public icon URL, usually under `/static/icons/...`. |
| `documentation_markdown` | Markdown help shown in the UI. |
| `documentation_url` | Csound manual or overview URL. |
| `inputs` / `outputs` | Lists of `PortSpec` entries. |
| `template` | Compiler template used to render the Csound line(s). |
| `tags` | Extra frontend metadata. |

Each `PortSpec` includes `id`, `name`, `signal_type`, `accepted_signal_types`, `required`, `default`, and `description`.

### Assets

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/opcodes/fm_dx7/voices` | Raw SysEx | Decodes one voice or a complete cartridge into named base64 VCED voices. |
| `POST` | `/api/opcodes/fm_dx7/sysex` | `voices` (one or 32 base64 VCED strings), optional `channel` (0–15) | Returns 163 or 4,104 bytes of validated SysEx. |
| `GET`, `POST` | `/api/opcodes/fm_dx7/banks` | Create with `name` and base64 `data` | List metadata or create a named cartridge. Names are case-insensitive. |
| `GET`, `PUT`, `DELETE` | `/api/opcodes/fm_dx7/banks/{id}` | Mutations require a `revision` query parameter | Read, replace or delete a library bank. A revision conflict returns 409. |
| `POST` | `/api/assets/gen-audio` | raw binary body | `201` `GenAudioAssetUploadResponse` | Optional `X-File-Name` header sets the original filename. `Content-Type` is preserved in the response. Returns `400` for invalid input and `413` for size or storage limits. |
| `GET` | `/api/assets/gen-audio/{stored_name}/waveform` | `channel` (0 for all, otherwise one-based) | `duration`, `channels`, `buckets` | Resolves an existing asset. Returns up to 2048 min/max pairs. Decoded preview must be under 64 MiB. |
| `POST` | `/api/gen/verify` | `config` (numeric GEN settings), `resolution` (1–2048) | `length`, `minimum`, `maximum`, `buckets`, `diagnostics` | Silent five-second child process for GEN02/07/08/10/11/17/19/20. Both preview routes share two slots per process. Busy returns 429. |
| `POST` | `/api/assets/samples` | raw WAV/MP3/M4A | `201` `SampleUpload` | Stores original and canonical WAV together; `400` for invalid media, `413` for size/storage limits. |

`GenAudioAssetUploadResponse` returns:

- `asset_id`: generated UUID
- `original_name`: sanitized original filename
- `stored_name`: filename persisted on disk
- `content_type`
- `size_bytes`

### Import/Export Bundles

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/bundles/export/patch` | arbitrary JSON object | `application/json` or `application/zip` | Exports a patch payload. |
| `POST` | `/api/bundles/export/performance` | arbitrary JSON object | `application/json` or `application/zip` | Exports a performance payload. |
| `POST` | `/api/bundles/export/performance-csd` | `PerformanceCsdExportRequest` | `application/zip` | Exports an offline Csound render package. |
| `POST` | `/api/bundles/import/expand` | raw JSON bytes or ZIP bytes | expanded JSON payload | Optional `X-File-Name` header helps ZIP detection. `?preview=true` validates without storing assets. Returns `400` for malformed imports. |
| `POST` | `/api/bundles/import/commit` | multipart `bundle` file and JSON `plan` field | imported patches and optional performance | Commits selected definitions and assets together after confirmation. |
| `POST` | `/api/bundles/import/stage` | raw JSON or ZIP | token and preview metadata | Returns `revisionedPlan: 1` and unique historical bindings alongside the active rack in the preview. Retains one temporary upload while the user resolves conflicts. |
| `POST` | `/api/bundles/import/stage/commit` | `X-Import-Token` and JSON choices | imported IDs | Uses rack-ordered `patchIds` in place of the full performance config. With `checkNames` or `requireResolved`, every overwrite and every `reusedPatches` entry needs the destination’s `expected_updated_at`. `requireResolved` also requires explicit mappings for active and historical IDs. Stale choices return 409 and roll back the whole plan. |
| `DELETE` | `/api/bundles/import/stage` | `X-Import-Token` | 204 | Discards a pending upload. |

Bundle behavior:

- A backend process retains up to four pending imports for 15 minutes each. Route follow-up requests to the same process. A token is single-use and also works on the project import and legacy expansion endpoints in place of the request body. The browser discards cancelled uploads. Shutdown closes remaining files.
- Native JSON input is parsed incrementally. Output is encoded into temporary storage before response headers are sent so a size or validation failure cannot produce a partial download. Each active configuration still needs to fit in memory. The default JSON, performance storage and recovery limits are 128 MiB each. Archive and individual instrument limits apply independently.

- If the export payload does not reference stored GEN/sample assets, the response is plain JSON with header `X-Orchestron-Export-Format: json`.
- If the payload references stored audio assets, the response becomes a ZIP archive with header `X-Orchestron-Export-Format: zip`.
- Archive compression and writes run in a worker thread. ZIP output spills to a temporary file above 1 MiB and streams in 64 KiB chunks; assets are copied into the archive without loading each complete file. CSD request parsing and event estimation also run in a worker thread, with the configured bundle JSON size limit.
- Patch exports place the JSON at `instrument.orch.instrument.json`.
- Performance exports place the JSON at `performance.orch.json`.
- Referenced audio files are stored under `audio/<stored_name>` inside the ZIP.
- Offline performance CSD exports reject looping playback, playback range lengths or absolute end positions above 65,536 transport steps, step note lists above 16 notes, and estimated MIDI event counts above 200,000 before export work starts. The offline event capture also enforces event-count and wall-clock limits.
- Offline performance CSD exports reject raw GEN01/`sfload` `samplePath` values and legacy `sfload` `filename` parameters. Only uploaded/imported assets are rewritten to archive-local references in the selected sample directory.

Import behavior:

- Native UI imports preview first, then send a commit plan with unique source and destination IDs. Library writes share one SQLite transaction; asset writes hold batch ownership and remove only newly created files on failure. Existing asset contents are never overwritten. The legacy expand endpoint still stores assets by default for CLI compatibility.
- Malformed definitions and duplicate source IDs are rejected before normalization or asset writes.
- Raw UTF-8 JSON is returned as parsed JSON.
- ZIP imports must contain exactly one JSON file at the archive root.
- Audio members must live under `audio/`.
- The [asset reference collector](backend/app/services/gen_asset_references.py) walks GEN, SoundFont and analysis-file metadata and the Sample Player manifest. Sample Player uses both the original file and the canonical WAV.
- Missing referenced assets, invalid ZIP layout, invalid JSON, or conflicting asset contents return `400`.

### Application State

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/app-state` | none | `AppStateResponse` | Returns the singleton state record. `404` if nothing has been saved yet. |
| `PUT` | `/api/app-state` | `AppStateUpdateRequest` | `AppStateResponse`, or empty `204` with `return_state=false` | Creates or overwrites the singleton state record. |

Schemas:

- `AppStateUpdateRequest`: `{ "state": { ... arbitrary JSON ... } }`
- `AppStateResponse`: `{ "state": { ... }, "updated_at": "<UTC timestamp>" }`

### Runtime Configuration

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/runtime-config` | none | `RuntimeConfigResponse` | Returns runtime-mode flags used by the frontend. |

`RuntimeConfigResponse` currently contains two fields:

- `audio_output_mode`: backend startup mode reflected to the frontend
- `browser_clock_enabled`: boolean flag indicating whether the backend started in `browser_clock` mode

### Patches

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/patches` | `PatchCreateRequest` | `201` `PatchResponse` | Creates a new patch document. |
| `POST` | `/api/patches/compile` | `{patch, engine_config?}` | `CompileArtifact` | Checks the proposed graph and assets. Returns ORC, CSD, manifest and diagnostics without storing a patch or allocating a runtime. |
| `GET` | `/api/patches` | none | `list[PatchListItem]` | Ordered by `updated_at` descending. |
| `GET` | `/api/patches/{patch_id}` | none | `PatchResponse` | `404` if the patch does not exist. |
| `PUT` | `/api/patches/{patch_id}` | `PatchUpdateRequest` | `PatchResponse` | Omitted fields keep their previous values. Pass the loaded `expected_updated_at` for an atomic revision check. Stale updates return 409. |
| `DELETE` | `/api/patches/{patch_id}` | none | `204` | `404` if the patch does not exist. |

#### Patch schema details

`PatchCreateRequest` and `PatchResponse` use this structure:

| Field | Meaning |
| --- | --- |
| `name` | Required patch name, max 128 chars. |
| `description` | Optional description, max 2048 chars. |
| `instrument_type`, `always_on`, `is_template` | The musical type determines always-on activation. Template patches are excluded from performance sessions. |
| `schema_version` | Patch schema version `1` or `2`; branching promotes to `2`, retained on later updates. |
| `graph` | `PatchGraph` payload. |

`PatchGraph` contains:

| Field | Meaning |
| --- | --- |
| `nodes` | Up to 500 `NodeInstance` entries. Node ids must be unique. |
| `connections` | Up to 2000 `Connection` entries. |
| `audio_interface` | Named port groups, role and designated main input/output. |
| `control_flow` | Typed If/Switch map keyed by structural node ID; ordered cases own flat nodes and managed CaseResult boundaries. |
| `ui_layout` | Arbitrary JSON used by the frontend for layout and editor-side metadata. |

See [the control-flow format](specifications/manual-reference/control_flow.md#patchapi-format) for exact fields, ports, ownership, Silence and schema validation. Existing create/update/compile endpoints and bundle formats retain the field; no additional endpoints or storage tables are needed.

`NodeInstance` contains `id`, `opcode`, `params`, and `position`.

`Connection` contains:

- `from_node_id`
- `from_port_id`
- `to_node_id`
- `to_port_id`

Session `engine_config` fields:

| Field | Meaning |
| --- | --- |
| `sr` | Audio sample rate, must be between `22000` and `48000`. |
| `control_rate` | Control sample rate, must be between `25` and `48000`. |
| `ksmps` | Samples per control period. If `control_rate` is omitted, it is derived from `sr / ksmps`. |
| `nchnls` | Output channel count. |
| `software_buffer` | Must be between `32` and `8192`. |
| `hardware_buffer` | Must be between `32` and `8192`. |
| `0dbfs` | Serialized as `0dbfs`, stored on the model as `zero_dbfs`. |

### Performances

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/performances` | `PerformanceCreateRequest` | `201` `PerformanceResponse` | Creates a new saved performance. |
| `GET` | `/api/performances` | none | `list[PerformanceListItem]` | Ordered by `updated_at` descending. |
| `GET` | `/api/performances/{performance_id}` | none | `PerformanceResponse` | `404` if the performance does not exist. |
| `PUT` | `/api/performances/{performance_id}` | `PerformanceUpdateRequest` | `PerformanceResponse` | With `expected_updated_at`, a changed working copy returns 409 and retains the earlier writer's changes. |
| `POST` | `/api/performances/{performance_id}/restore-instruments?expected_updated_at=…` | none | Source ID to library ID map | Restores missing embedded instruments from one revision atomically. Existing IDs remain live and a matching name alone never selects a different instrument. |
| `DELETE` | `/api/performances/{performance_id}` | none | `204` | Removes the working copy and its versions together. |
| `POST` | `/api/performances/versions` | `VersionCreateRequest` | `201` `VersionSummary` | Captures the supplied config and current rack patch definitions. Omitting `performance_id` also creates the working copy in the same transaction. |
| `GET` | `/api/performances/{performance_id}/versions` | none | `list[VersionSummary]` | Lists labels, timestamps and parent IDs in creation order. |
| `DELETE` | `/api/performances/{performance_id}/versions/{version_id}?mode={mode}` | Expected descendant IDs as a JSON array | `VersionDeleteResult` | Returns the removed IDs, former parent, and the working copy’s `previous_updated_at` and `updated_at`. Follow the revision change only if the loaded revision equals `previous_updated_at`. Use `reroot` to promote children or `subtree` to remove all descendants. A changed descendant set returns 409. Both modes update the folder copy atomically. |
| `PATCH` | `/api/performances/{performance_id}/versions/{version_id}` | `VersionRenameRequest` | `VersionSummary` | Renames a checkpoint in its project and volume folder. Creation and renaming enforce project-wide uniqueness after Unicode normalization, case folding and whitespace cleanup. A duplicate returns 409 and an invalid label returns 422. |
| `GET` | `/api/performances/{performance_id}/versions/{version_id}/clips` | none | Performance version and sequencer data | Reads checkpoint material for clip copying without restoring historical rack patches. |
| `POST` | `/api/performances/{performance_id}/versions/{version_id}/load` | Optional `expected_updated_at` query parameter | `PerformanceResponse` | Both clients read the working revision first. A mismatch returns 409 before restoring historical patches. The returned timestamp belongs to the checkpoint. Retain the original working revision for Save. |

Performances carry a volume-relative `folder` outside their musical config. Existing rows default to the library root (`""`). `GET /api/performances?folder=Live/November` lists direct members, and omitting the query returns the complete catalog. `GET /api/performances/folders` lists directories including empty ones. `POST /api/performances/folders` takes `{"folder":"Live/November"}` and creates missing directories under `projects/` alongside the catalog database.

Each subfolder's `Orchestron.projects.sqlite3` stores its working copies and complete version records. The main database retains the installation catalog and asset references. Updating a project's folder on ordinary save transfers all of its rows in one attached SQLite transaction. Subsequent checkpoints use the owner's current folder. Moving between folders preserves project and version IDs. Audio assets stay in the shared asset store. Back up the entire data volume to retain the catalog, folders and assets together.

Removing a root while keeping branches promotes its immediate children to independent roots. A supplied parent must belong to the project. Omitting the parent starts a branch at the earliest remaining root if one exists. The editor records its branch base in workspace recovery and, on ordinary Save Performance, in the working copy’s optional `config.versionBase` field. Ordinary native exports contain the open performance. `GET /api/bundles/export/project/{project_id}` reads the saved working copy and immutable versions in one SQLite snapshot. Its ZIP contains a versioned `project.orch.json` manifest, one bounded JSON config per snapshot and deduplicated `audio/` members. Import preview returns the project name and version count. `POST /api/bundles/import/project?folder=…` accepts the original ZIP, validates the tree and assets, and commits a fresh project with remapped parent and working-copy base IDs. Folder storage participates in the same transaction. A same-folder name collision adds a copy suffix.

The versioned `config` JSON carries the authored performance. The [performance service](backend/app/services/performance_service.py) applies migrations and validates supported structures, samples and storage limits. The project name, description and library folder are separate fields.

### MIDI

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/midi/inputs` | none | `list[MidiInputRef]` | Lists available MIDI inputs with stable ids. |
| `PUT` | `/api/midi/sessions/{session_id}/midi-input` | `BindMidiInputRequest` | `SessionInfo` | Convenience alias for the session MIDI-binding route. |

Each `MidiInputRef` has a stable `id`, display `name`, provider `backend` and
provider-specific `selector`. Bind with a request such as `{"midi_input":"internal:loopback"}`.
The service accepts a listed ID, selector or name. Changing the binding releases
input owned by the previous host source, updates the session and publishes
`midi_bound`. Internal MIDI and the compiled artifact remain usable during a rebind.

### Sessions

Sessions are the runtime bridge between saved patch documents and a live Csound worker. They are not stored in SQLite.

#### Performance controller types

`PerformanceControllerDefinition.controller_type` is `float` (legacy default),
`integer`, or `bool`. Definitions originate in `perf_controller` node parameters
and are included in patch listings and compiler manifests. Float retains finite
linear/logarithmic ranges. Integer requires linear scale and safe integral
min/max/default values (±(2^53−1)); Bool fixes min/max to 0/1, scale to linear,
and permits only numeric default 0/1. Discrete types default to 0.

Overrides remain numeric maps keyed by controller node ID. Definition/value
validation is shared by compile, export and session updates; external fractional
Integer values and non-binary Bool values fail validation. Frontend reconciliation
rounds/clamps saved Integer values and thresholds Bool at 0.5 with a notice.
Type is part of the running-manifest compatibility check, so a change requires
restart even if the numeric definition is otherwise identical. All types retain independent instance channels and native/CSD persistence.
`update_mode` is derived from all wired destinations (including formula sources):
`live` when all accept K-rate, `init` when none do, `mixed` for both, and `unused`
without destinations. Unknown ports are conservative. LIVE compilation promotes fully compatible controllers on all instrument types. Offline compilation folds static effective values at initialization. A changing mapped value observed by a held voice uses a shared global K-rate variable. Unknown voice lifetimes conservatively include release tails. SCORE dispatches each delivered channel/CC to both raw and mapped consumers, preserving per-instance initial values until the first delivery. The saved socket remains `iout`.
Save/get/list responses and compiler manifests expose the freshly derived mode;
imports cannot override it. Running definition compatibility includes the mode.

`controller_group` is optional display metadata on controller definitions and node
parameters. It defaults to empty, trims surrounding whitespace, and accepts at most
128 Unicode characters. Frontend and patch CLI apply the same validation. It is
included in patch listings and compiler manifests, preserved in native bundles,
and excluded from running-definition compatibility checks. Channel identity remains
assignment/node-ID based; grouping does not change orchestra emission or values.

#### Performance-controller MIDI bindings

Performance config v22 adds `instruments[].performanceControllerMidiCCs`, a node-ID
map of strict integers 1–50. Session assignments use `performance_controller_midi_ccs`.
Each rack instance owns its mapping. Missing maps mean Off. Note instruments
receive on their note channel. Continuous instruments keep note channel 0 and
accept mappings only for controls with derived update mode `live`.

Performance v40 and recovery v22 add `controllerMidiChannel` for Continuous
instances. Omitted or `"auto"` follows a playable insert owner’s note channel,
falling back to the mixer channel (default 16). An integer 1–16 pins the channel.
`"off"` suspends bound tracks and keeps mappings. The session field is
`controller_midi_channel`. Snapshots also expose `resolved_controller_channel`
(0 while Off) and `channel_revision`. PATCH the choice with that revision and,
for bound automation, a `sequencer_config` with `expected_generation`. A mixer
channel change retargets following effects in the current prepared music.
The response includes `configuration_generation` when preparation was needed.
Apply the routes and music together at the render boundary, clearing temporary
overrides. A channel and CC shared by several instances reaches all of them.
Each instance keeps its own lane identities. Offline rendering keeps changing
Continuous controls active across the entire render, including gaps and tails.

`GET /api/sessions/{id}/performance-controllers` returns per-assignment snapshots;
`GET /api/sessions/{id}/instruments/{assignment}/performance-controllers` returns one snapshot.
Snapshots contain effective `values`, authored `initial_values`, active override IDs in
`live_nodes`, `midi_ccs` and per-node `revisions`, `initial_revisions` and `midi_revisions`.
PATCH accepts partial values and bindings. Use `initial_revisions` for manual edits and
`midi_revisions` for assignments so incoming CCs cannot invalidate either edit.
Legacy `revisions` still check the effective value. A null entry resets a value or
removes a mapping. A stale revision returns 409 with `detail.snapshot`. Legacy PUT
still replaces the numeric value map, preserving bindings. Session events named
`performance_controllers` carry coalesced per-instance changes. Within an instance,
only nodes listed in `revisions` change. For each such node, replace both values, live status
and MIDI mapping from the event. An absent value or mapping clears that field.
Deltas also list cleared keys in `removed_values` and `removed_midi_ccs`. Ignore
older revisions. Compilation publishes a full snapshot outside the PCM refill path.
Fetch a full GET snapshot on connection and after a sequence gap.
Frontend sessions retain their workspace generation. Loading/importing a performance
invalidates the old session even when rack IDs match; the next start creates a fresh
session. Notifications from an older workspace or compiled patch are ignored.

The worker maps delivered CCs after lane gating, immediately before Csound's next
control period. Definitions and routing are cached; only bounded state/channel writes
occur in rendering. Delivered CCs temporarily override the initial settings
and advance effective revisions, including repeated identical CCs. Render completion publishes changes
outside the render thread. Float uses its declared scale, Integer rounds with ties
toward positive infinity, and Bool thresholds at 64. Compatible inputs follow changes
on sustained voices. Mixed and initialization-only inputs latch at note or phrase start.
Offline preparation folds constant streams into initialization. A changing control shared
across voices has one instance-scoped value. Its first delivered CC supersedes the saved
value independently of raw MIDI initialization. MIDI setter timestamps follow encoded
ticks and tempo. SCORE shares a source timeline per MIDI channel and CC.

#### Mixer automation

GET and PUT responses for `/api/sessions/{id}/mixer` include an `automation` snapshot with its own monotonic
`revision` and a complete list of live `controls`. Each entry uses a strip or send `id`,
`parameter` (gain, balance or send) and effective `value` (null for silence).
The `mixer_automation` event also carries `mixer_revision`. Refresh both mixer and
performance controller snapshots on connection and after event gaps. Only manual
edits and explicit capture update authored values. Changing a mapping clears its override.

#### Session lifecycle endpoints

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/sessions` | `SessionCreateRequest` | `201` `SessionCreateResponse` | Creates a new in-memory session. |
| `PATCH` | `/api/sessions/{session_id}/instruments/{assignment_id}/dx7-preview` | `voice` (base64 VCED or null) | Temporarily override an instance’s program at note-on or restore its selection. The renderer applies all 145 parameters and activation together at a block boundary. |
| `POST` | `/api/sessions/preview` | Session configuration and draft patch documents | `201` `SessionCreateResponse` | Creates an isolated session using the supplied draft definitions. |
| `POST` | `/api/sessions/validate-instruments` | `SessionInstrumentValidationRequest` | `SessionInstrumentValidationResponse` | Validates the rack and routing. |
| `GET` | `/api/sessions` | none | `list[SessionInfo]` | Lists active in-memory sessions only. |
| `GET` | `/api/sessions/{session_id}` | none | `SessionInfo` | `404` if missing. |
| `POST` | `/api/sessions/{session_id}/compile` | none | `CompileResponse` | Compiles the session patches into Csound text. Returns `422` with diagnostics on compile failure. |
| `POST` | `/api/sessions/{session_id}/start` | none | `SessionActionResponse` | Auto-compiles first if needed. Returns `500` on engine startup failure. |
| `POST` | `/api/sessions/{session_id}/stop` | none | `SessionActionResponse` | Closes browser-clock control, stops transport and shuts down the renderer. |
| `POST` | `/api/sessions/{session_id}/panic` | none | `SessionActionResponse` | Best-effort panic/turnoff request to the worker. |
| `DELETE` | `/api/sessions/{session_id}` | none | `204` | Fully tears down the worker, sequencer, event subscriptions, and frontend tracking. |

`SessionCreateRequest` supports two creation modes:

```json
{
  "patch_id": "single-patch-id"
}
```

or

```json
{
  "instruments": [
    { "patch_id": "patch-a", "midi_channel": 1 },
    { "patch_id": "patch-b", "midi_channel": 2 }
  ]
}
```

Validation rules:

- At least one of `patch_id` or `instruments` must be provided.
- Up to 64 rack assignments are allowed. Note-triggered assignments require unique channels 1–16. Continuous instances share channel 0.
- Ordinary sessions resolve saved non-template patches. Preview sessions can supply draft definitions.

Creation behavior:

- If only `patch_id` is supplied, the backend creates one assignment, using channel 1 for a note-triggered patch or channel 0 for a continuous patch.
- The default MIDI input is resolved from `VISUALCSOUND_DEFAULT_MIDI_DEVICE`; if that is unavailable, the first listed input is used.
- A `SessionSequencerRuntime` is created immediately, but it does not start running until explicitly configured and started.

Important session response fields:

| Field | Meaning |
| --- | --- |
| `session_id` | Runtime UUID. |
| `patch_id` | The first instrument patch id. For multi-instrument sessions this is not the full instrument list. |
| `instruments` | Full list of patch/channel assignments. |
| `state` | `idle`, `compiled`, `running`, or `error`. |
| `midi_input` | Stable MIDI input id bound to the session. |
| `created_at` / `started_at` | UTC timestamps. |

#### Compilation

`POST /api/sessions/{session_id}/compile` returns:

| Field | Meaning |
| --- | --- |
| `session_id` | Session id. |
| `state` | Usually `compiled`; becomes `error` on failure. |
| `orc` | The generated orchestra text. |
| `csd` | The wrapped CSD document used to start Csound. |
| `diagnostics` | Compiler warnings/notes; compile failures are returned as HTTP `422` with `detail.diagnostics`. |

Compile failures include conditions such as:

- empty graphs
- unknown opcodes
- a graph with neither `outs` nor `outleta`
- invalid connections or incompatible signal types
- invalid MIDI channel assignments
- missing referenced GEN audio assets

#### Engine start and stop

For native binding selection and mock behavior, see [Mock vs real engine](#mock-vs-real-engine).

`POST /api/sessions/{session_id}/start`:

- compiles on demand if no compile artifact exists
- starts the Csound worker
- marks the session as `running`

`POST /api/sessions/{session_id}/stop`:

- invalidates pending configuration and closes any browser-clock controller session
- stops the sequencer and MIDI router
- stops the worker
- returns the session to `compiled` when a compile artifact still exists, otherwise `idle`

#### Direct MIDI events

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/sessions/{session_id}/midi-event` | `SessionMidiEventRequest` | `SessionActionResponse` | Session must already be running, otherwise `409`. |

`SessionMidiEventRequest` supports four event types:

| `type` | Required fields | Sent MIDI bytes |
| --- | --- | --- |
| `note_on` | `channel`, `note`, optional `velocity` | `0x90 + channel-1, note, velocity` |
| `note_off` | `channel`, `note` | `0x80 + channel-1, note, 0` |
| `control_change` | `channel`, `controller`, `value` | `0xB0 + channel-1, controller, value` |
| `all_notes_off` | `channel` | CC123 plus CC120 for non-sampler destinations. Sample Player releases the input gesture and lets one-shots finish. |

Delivery to a stopped engine or rejection by the engine queue returns `409`.
Direct events use the internal router independently of the external input binding.

#### Browser-clock controller WebSocket

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `WS` | `/ws/sessions/{session_id}/browser-clock` | JSON control messages | JSON status messages and raw PCM render bytes | Only valid when the backend runs in `browser_clock` mode and the session is running. The browser claims controller ownership, requests render chunks, sends manual MIDI, starts/stops the sequencer, queues pads, and releases control. |

The [WebSocket handler](backend/app/api/ws.py) dispatches clock sync, timing reports, render, mixer and transport commands.
The packaged server and both Make launch targets disable WebSocket per-message deflate
for all routes to keep float PCM compression off the event loop. External Uvicorn launches
can select the same behavior with `--ws-per-message-deflate false`.

- `claim_controller` opens the controller session and returns the stream configuration.
- `request_render` asks the backend to render PCM blocks and returns JSON metadata followed by the raw PCM bytes.
- `manual_midi` forwards a direct MIDI event through the browser-clock controller path.
- Server `live_input_activity` messages contain `activity`, `held`, and `reset` booleans for the browser Auto/Live/Listening policy. Selected external notes/CCs update bounded per-session note/sustain state and emit one notification per host batch. `stream_config.live_input_held` restores held-input awareness on controller claims. Host removal/replacement, device removal and MIDI rebinding clear external state; Panic clears all browser activity via `reset: true`; engine Stop clears session state. Sequencer output and manual-controller initialization do not generate external activity notifications. Browser policy/timeout live in workspace app state; effective mode and held input are never performance data. Mode transitions adjust refill targets without clearing PCM or reclaiming the controller lease.
- `lane_output` carries `request_id`, a monotonically increasing `revision`, and a complete sparse `lanes` map of `{mute, solo}` controls keyed by device ID. HTTP uses `PUT /api/sessions/{session_id}/sequencer/lane-output` with the same body minus `type`/`request_id`. Unknown lanes fail atomically (422); stale/conflicting revisions fail (409), while identical retries are idempotent. WebSocket failures use `sequencer_error` with `request_id`, without interrupting audio. Status and audible arpeggiator markers include `lane_output` with revision, controls and effective suppression.
- Runtime configuration optionally carries a `lane_output` snapshot so output controls are applied before playback starts or resumes. Older preparation snapshots cannot replace newer controls. This field stays in the runtime configuration. Source-tagged MIDI is gated at delivery, with note ownership preventing releases from suppressed attacks or shared-pitch sources from cutting other lanes. Musical tracks can carry their rack instance in `instrument_id`. Solo keeps controller tracks with the same `automation_target.instrument_id` audible unless explicitly muted. Drummer runtime IDs map to one device; arpeggiator solo dependencies preserve required inputs/processing. Gates do not change transport or authored enablement, and remain independent of the mixer. Controller mute holds the last received CC value. Engine restarts retain desired controls; New/Load/Import supplies a cleared snapshot.
- `audition` accepts the same session-only command as `POST /api/sessions/{session_id}/sequencer/audition`, plus `request_id`. `action` is `start`, `cancel`, `stop`, `return`, `preview_start`, `preview_end`, `workspace_start`, or `workspace_end`. Choose `track_ids` (one device; all drummer rows together) or `arpeggiator_id`. Start requires a compiled `sequence` of at most 256 existing pad/pause tokens. Commands run at the render boundary; launches and returns follow the next pad/rest boundary, while Stop is immediate. Seeks/loops resolve pending commands at their destination. Authored configuration stays separate; HTTP acknowledgments and audible PCM markers report `auditions`. No audition state is persisted or exported. Momentary `preview_start`/`preview_end` require `gesture_id` and monotonically increasing per-device `revision`; starts also carry compiled tokens. Start queues at the lane’s next cycle boundary when arranger playback is active; while stopped it applies at the next render block. Ending a queued preview cancels it without releasing notes. End restores previous arrangement/manual/latched-audition playback at the current clock; previously stopped lanes stay stopped. Revisions reject stale/conflicting commands (HTTP 409, request-scoped WebSocket `sequencer_error`); matching retries are idempotent. An end for a different gesture cannot stop a newer preview. Status includes `preview_gesture`/`preview_revision` while held and `preview_active` once launched. Status and audible transport deltas report `arranger_active` separately from the shared clock’s `running`; the frontend freezes its session-only arranger cursor during standalone previews/manual playback and resumes song playback from that cursor. Transport clear discards restoration state. Pending source events are removed on transitions, with ownership-aware releases protecting shared channels.
- Pattern workspaces use `workspace_start`/`workspace_end` with compiled `sequence`, `gesture_id` and `revision`, targeting `track_ids` or `arpeggiator_id`. Arpeggiators support both Arranger and Live; Live starts follow its cycle/bar launch quantization when its clock is established, otherwise apply at a render block. Updates follow the workspace token boundaries using pad durations. Live output uses per-device `lane:<id>` ownership without adding it to arranger Mute/Solo routing. Held/input notes stay current across restoration; temporary audition can process input with authored enablement off. Mode/routing changes invalidate restoration. The runtime maintains a workspace layer over the previous lane state and a momentary speaker layer above it. Speaker release restores workspace phase; workspace end clears its speaker and restores the original arrangement/manual/stopped or latched-audition state. Workspace updates wait for a cycle boundary, including during standalone playback; updates made under a speaker take effect when the workspace is restored. Status adds `workspace_gesture`, `workspace_active`, `workspace_queued`, the applied `workspace_sequence`, the pending `workspace_pending_sequence` and its `workspace_revision` for boundary-queued Live launches, and audible `workspace_position` (flattened token index, null before launch or during a speaker preview). PCM-timed markers carry this position even at repeated-pad/rest boundaries; the UI maps it to occurrence ranges only when the displayed sequence matches. Workspace and speaker revisions are ordered independently, and transport clear discards both layers. Empty or over-256-token starts are rejected. Workspace drafts remain frontend editor state and never enter authored configuration.

- `sequencer_start`, `sequencer_stop`, `sequencer_rewind`, and `sequencer_forward` control the sequencer from the browser.
- `queue_pad` queues a pad switch for the active track.
- `release_controller` releases browser ownership of the controller session.

Controller commands require a running session and the active lease. The WebSocket
reports errors in protocol messages such as `engine_error` and request-scoped
`sequencer_error` or `mixer_error`. See the handler for close codes and retry behavior.

#### Session MIDI binding

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `PUT` | `/api/sessions/{session_id}/midi-input` | `BindMidiInputRequest` | `SessionInfo` | Same behavior as `/api/midi/sessions/{session_id}/midi-input`. |

Both routes use the same [MIDI binding rules](#midi).

#### Sequencer endpoints

Physical pattern editors audition a generated take through the workspace command. Legacy note, drum-row and Score tracks can prepare an additional pad at index 8 when the audition schedule references that slot exclusively. The eight authored pads retain their identities. Clip editors use a temporary definition with the selected occurrence’s transposition context.

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `PUT` | `/api/sessions/{session_id}/sequencer/config` | `SessionSequencerConfigRequest` | `SessionSequencerStatus` | Replaces the active sequencer configuration. |
| `POST` | `/api/sessions/{session_id}/sequencer/device-transport` | `SessionDeviceTransportRequest` | `SessionSequencerStatus` | Plays/stops one complete device or the arranger while preserving independent manual playback. |
| `POST` | `/api/sessions/{session_id}/sequencer/start` | `SessionSequencerStartRequest` | `SessionSequencerStatus` | Auto-starts the engine if needed and starts render-driven transport at a block boundary. |
| `POST` | `/api/sessions/{session_id}/sequencer/stop` | none | `SessionSequencerStatus` | Stops the sequencer and sends note-off/all-notes-off cleanup. |
| `GET` | `/api/sessions/{session_id}/sequencer/status` | none | `SessionSequencerStatus` | Reads current transport and track state. |
| `POST` | `/api/sessions/{session_id}/sequencer/seek` | `SessionSequencerSeekRequest` | `SessionSequencerStatus` | Sets the song position at a render boundary. |
| `POST` | `/api/sessions/{session_id}/sequencer/rewind` | none | `SessionSequencerStatus` | Seeks to the previous quarter-note boundary within the playback range. |
| `POST` | `/api/sessions/{session_id}/sequencer/forward` | none | `SessionSequencerStatus` | Seeks to the next quarter-note boundary within the playback range. |
| `POST` | `/api/sessions/{session_id}/sequencer/tracks/{track_id}/queue-pad` | `SessionSequencerQueuePadRequest` | `SessionSequencerStatus` | Queues a pad switch for a note or controller track, or switches immediately when stopped. |

`SessionSequencerConfigRequest` contains:

| Field | Meaning |
| --- | --- |
| `timing` | Global timing baseline. |
| `step_count` | Visible transport step count. |
| `playback_start_step` | Start of the playback window. |
| `playback_end_step` | End of the playback window, must be greater than `playback_start_step`. |
| `playback_loop_subunits` | Optional exact start and exclusive end in transport ticks for a loop between step boundaries. The start rounds down to `playback_start_step` and the end rounds up to `playback_end_step`. |
| `playback_loop` | Whether transport loops at the playback boundary. |
| `tracks` | Note sequencer tracks. |
| `controller_tracks` | Controller automation tracks. |
| `score_tracks` | Sparse Score tracks. |
| `arpeggiators` | Arpeggiator definitions and MIDI routes. |

Validation rules:

- Configure at least one note, Score or controller track, or an arpeggiator. Track IDs are unique across the three track collections. Arpeggiator routing has its own channel and identity checks.
- A sync target must exist and differ from the source track. Physical pads, clip projections and auditions have different slot budgets. See the [session request models](backend/app/models/session.py) and the [clip arranger](#clip-arranger).
- Physical note and drum pads span 1–16 local beats, controller pads 1–32. Legacy loop tokens select pads 0–7 or encode rests of 1, 2, 4, 8, 16 or 32 local beats as negative integers.
- Controller keypoints use normalized positions and values from 0 to 127.
- Explicit curve endpoint values are independent. A missing start defaults to zero;
  a missing end defaults to the start value. Frontend normalization, live playback
  and MIDI/SCORE exports preserve these rules. Endpoint snapping is a drag-only
  editor aid (within 3 CC units; Shift bypasses it), never a persistence or API rule.
- Empty `target_channels` on controller tracks fall back to the session instrument MIDI channels, or channel `1` if none are available.

To start from step zero using an already configured sequencer, send the following
`SessionSequencerStartRequest`. To prepare new material as part of Start, also
supply a complete `SessionSequencerConfigRequest` in the optional `config` field.

```json
{
  "position_step": 0
}
```

`SessionSequencerQueuePadRequest`:

```json
{
  "pad_index": 3
}
```

Setting `pad_index` to `null` clears a queued pad change.

`SessionSequencerStatus` returns:

| Field | Meaning |
| --- | --- |
| `session_id` | Session id. |
| `running` | Whether the shared sequencer clock is running. Independent device playback can keep it running after arranger Stop. |
| `timing` | Current transport timing. |
| `step_count` | Visible transport step count. |
| `current_step` | Current transport step. |
| `cycle` | Current playback cycle count. |
| `transport_subunit` | Fine-grained transport position. |
| `tracks` | Note-track runtime status list. |
| `controller_tracks`, `score_tracks`, `arpeggiators` | Controller, Score and arpeggiator runtime status. |
| `arranger_active`, `arrangement_running`, `arrangement_transport_subunit` | Arranger intent and song-position mapping for independently running devices. |

Track status includes pad selection, queue state, local step, active notes, controller value, pad-loop position, and enabled flags.

Preparation caches up to 512 immutable note pads and 512 controller pads per compiler
process. Note keys include the effective steps, velocity, timing, length and scale;
unused trailing steps do not affect the compiled pad. Mutable track state and pad
maps are recreated for every configuration. Only missing pads receive defaults.
Controller compilation samples ascending positions with one interpolation setup per
segment. Rendering reuses timing calculations within an event and local steps within
a pad-switch status payload. Compiler requests retain their existing process-pool
serialization.

The direct Csound binding (used when the stock binding cannot load) reuses its borrowed NumPy
output view across render blocks. Compile, Start, Stop, Cleanup and Reset invalidate
the view before calling Csound. PCM responses still copy the samples into their own
buffers; the stock `ctcsound` binding is unchanged.

The browser render loop checks boundary actions, channel controls and MIDI every
k-period, including at `ksmps=1`. Empty queues bypass allocation and locking;
nonempty queues still drain under their existing locks. MIDI publishes an advisory
next-event sample after every heap mutation, including cancellation and reset.
The sample cursor still advances after every completed period. PCM copying caches
only borrowed mono/stereo/multichannel layout views within a single render request;
samples are copied before the next performance call and returned bytes own their data.

When Csound performance logging is disabled, the runtime appends `-m0` to its
headless CSD options before compilation, then also sets the API message level to
zero after startup. Csound 6 caches some flags during startup, so changing only
the API level leaves `rtevent` output active. Explicit diagnostic logging retains
the compiled verbosity options; native worker tests exercise both settings.

`make benchmark-render-loop` measures real Csound at 48 kHz / `ksmps=1` with
512-frame requests, including idle, 24 sustained voices and eight sequencer tracks.
The harness in `backend/tools/benchmark_render_loop.py` accepts `--source-root` for
a frozen baseline and `--compare` for its JSON report. Both runs must use the same
Csound, Python and sequencer implementation. Keep matching Cython extensions with
the baseline, or explicitly select the Python kernel for both runs. Timing excludes
compilation, warmup and tracing; a separate pass checks PCM bytes, MIDI sample/order,
meter/transport frames, final state and a prepared live edit. Reports include source
hashes and chunk p99 timings. Do not run timing comparisons alongside other tests.

Invalid sequencer payloads return `422`. State conflicts, including superseded generations, can return `409`.

## WebSocket API

The following envelope and heartbeat apply to the session event connection. The [browser-clock controller](#browser-clock-controller-websocket) uses its own message protocol.

| Method | Path | Direction | Purpose |
| --- | --- | --- | --- |
| `WS` | `/ws/sessions/{session_id}` | bidirectional | Real-time session and sequencer events. |

### Server-to-client message shape

Every outbound event uses the `SessionEvent` envelope. Each observer's `sequence`
starts at 1 and counts all events, including entries dropped from its bounded
queue. Reconnecting starts a new sequence. Reconcile controller values from a
fresh GET if any event arrives out of sequence, even a status message.

```json
{
  "session_id": "session-uuid",
  "sequence": 1,
  "ts": "2026-03-15T12:34:56.000000Z",
  "type": "started",
  "payload": {
    "backend": "ctcsound"
  }
}
```

### Client-to-server message shape

The WebSocket currently understands heartbeat messages only:

```json
{
  "type": "heartbeat"
}
```

If a connected frontend stops sending heartbeats for longer than `FRONTEND_HEARTBEAT_TIMEOUT_SECONDS`, the backend treats that connection as lost and may stop the session immediately if it was the last frontend connection.

If the last frontend disconnects normally, the backend waits `FRONTEND_DISCONNECT_GRACE_SECONDS` before auto-stopping the session.

### Session events

| Event type | When it is emitted | Typical payload keys |
| --- | --- | --- |
| `session_created` | After a session is created | `patch_id`, `instrument_count` |
| `compile_failed` | After compilation fails | `errors` |
| `compiled` | After compilation succeeds | `diagnostics` |
| `start_failed` | After engine startup fails | `error` |
| `started` | After a session starts | `backend`, `detail`, `midi_input`, `audio_mode` |
| `stopped` | After a session stops | `detail` |
| `panic` | After a panic request | `detail` |
| `midi_event` | After MIDI is accepted by the session router | `type`, `channel`, `output`, plus note/velocity/controller/value when relevant |
| `midi_bound` | After MIDI input rebinding | `midi_input` |
| `session_deleted` | After teardown | none |
| `sequencer_configured` | After config update | `tempo_bpm`, `step_count`, `tracks` |
| `sequencer_started` | After sequencer start | `tempo_bpm`, `step_count` |
| `sequencer_stopped` | After sequencer stop | `cycle` |
| `sequencer_pad_queued` | After queueing a pad change | `track_id`, `pad_index` |
| `sequencer_cycle_rewound` | After transport rewind | `cycle`, `step`, `running` |
| `sequencer_cycle_forwarded` | After transport forward | `cycle`, `step`, `running` |
| `performance_controllers` | After controller values or mappings change | Changed nodes and per-node revisions |
| `mixer_automation` | After mixer automation changes | Revisioned live controls and mixer revision |
| `renderer_failed` | After a fatal parallel render failure | Failure detail |

In render-driven sessions the normal step and pad-switch updates travel as frame-timed
`step` and `pad_switches` markers in the PCM metadata. Simultaneous switches share a
transport delta. The browser applies these at the audible cursor. See [clock owners](CLOCK_OWNERS.md).

### Host MIDI bridge

`/ws/host-midi` accepts the configured `VISUALCSOUND_HOST_MIDI_TOKEN` as a bearer
token. With no token configured, the bridge is disabled. The helper registers,
publishes device inventories, synchronizes its monotonic clock and forwards batches
of timestamped MIDI. Only running sessions bound to the source device receive its
events. Protocol 1 returns `host_registered` and `device_inventory_ack`. A device has `id`, `name`,
`backend`, `selector`, `host_id` and `timestamp_quality`. A batch has at most 512 events with
`device_id`, three `midi` bytes and an optional `timestamp_ns`. After `input_overflow` with
a positive `dropped_events` count, the server releases the bridge's queued and delivered notes
and sustain at a render boundary and replies `host_input_reset`. Other sources stay active.
See the [bridge handlers](backend/app/api/ws.py) and [helper setup](host-midi-helper/README.md).

## Backend Behavior Notes

### Session state machine

The session state enum is:

- `idle`
- `compiled`
- `running`
- `error`

Typical transitions:

1. `POST /api/sessions` -> `idle`
2. `POST /api/sessions/{id}/compile` -> `compiled`
3. `POST /api/sessions/{id}/start` -> `running`
4. `POST /api/sessions/{id}/stop` -> `compiled` if a compile artifact still exists, otherwise `idle`

Compile/start failures can set the state to `error`.

### Mock vs real engine

The worker tries the stock `ctcsound` module, then a direct native Csound binding.
If both are unavailable, or `VISUALCSOUND_FORCE_MOCK_ENGINE=1` is set, the single
renderer uses a mock engine. Mock requests still advance transport and MIDI and
return silent stereo PCM. Native engine startup errors propagate. See the
[binding loader](backend/app/engine/ctcsound_loader.py) and [worker](backend/app/engine/csound_worker.py).

### Tests

Session and sequencer API coverage lives in [session tests](backend/tests/test_api_sessions.py)
and [sequencer tests](backend/tests/test_api_sequencer.py), alongside the
[API suite](backend/tests/test_api.py) and the service-specific tests in
[backend/tests](backend/tests). See [development checks](DEVELOPMENT.md) for CI isolation and commands.

### Markov preset banks

Optional top-level `markovPresets` is editor metadata like arranger history. Performance snapshots, recovery and native bundles carry two ten-entry arrays (`melody`, `duration`). Each slot is null or a named matrix with unique ordered state keys, disabled keys and a final Start row. Optional `activity` gives the last positive percentage for each key, defaulting to 100 for legacy slots. Disabled keys override it to zero. The editor matches durations as reduced fractions of a whole note. Existing document versions and playback schedules are unchanged. Both CSD requests omit the banks. See [validation](backend/app/models/markov_presets.py).

### Snapshot formats

Performance config, app-state recovery, clip model and native bundle envelope have
independent version fields. Performance readers accept v1–44 and recovery readers
accept v1–26. Writers choose the first applicable row, so a project with a DX7
cartridge and a v6 arrangement uses performance v30. Feature headings below
identify the format in which a feature first appeared.

| Highest applicable feature | Performance config | App-state recovery |
| --- | ---: | ---: |
| [Part expression](specifications/singer-harmony/implementation-record.md#part-expression), clip v16 or retained expression override history | 44 | 26 |
| Individual singer edits, melody-only lineups, member priority, clip v15 or retained member history | 43 | 25 |
| Editable Singer parts, dormant lineups and pattern edits, including clip v14 and retained history | 42 | 24 |
| [Singer](specifications/singer/phase-1.md) Score data, clip v13, rack settings or selected takes, including reversible history | 41 | 23 |
| Continuous CC mappings or a nondefault effect channel, including reversible history | 40 | 22 |
| Controller startup reset suppressed, including reversible history | 39 | 21 |
| Mixer MIDI assignments or a nondefault mixer MIDI channel | 38 | 20 |
| Controller Gate Mode, retained gate cells or gate duration | 37 | 19 |
| Muted placements or their reversible history | 36 | 18 |
| ARP routing or its reversible history | 35 | 17 |
| Finite placement counts or their reversible history | 34 | 16 |
| Overlapping clip groups or their reversible history | 33 | 15 |
| Named clip groups or their reversible history | 32 | 14 |
| Instrument lane bindings or reversible child device history | 31 | 13 |
| Clip model v6, per-occurrence playback modes | 30 | 12 |
| DX7 cartridges | 29 | 11 |
| Clip model v5, joined windows and cuts | 28 | 10 |
| Sample maps | 27 | 9 |
| Clip model v4, fixed repetition references | 26 | 8 |
| Clip model v3, transposition | 25 | 7 |
| Clip model v2, instrument automation | 24 | 6 |
| Clip model v1 | 23 | 5 |
| No feature above | 22 | 4 |

Clip model v8 adds optional `clipGroups` records with a stable `id`, editable `label`, and `memberIds` identifying whole clip windows. A joined window uses its leading part ID. Labels can repeat. Each group requires at least two distinct windows. In v8 each window can belong to one group. Clip model v9 allows the same window ID in multiple groups. A reversible transition to or from v9 retains the overlapping-group format even when the current groups are disjoint. Group metadata is excluded from musical schedules.

Clip model v10 supports a positive `placementCount` including the first pass. Runtime schedule v4 sends `placement_count`. A phrase ends at its source duration times the count. A repeating tail ends at the first source duration plus the tail duration times the number of subsequent passes. Crops and offsets apply to this finite source. The scheduler seeks arithmetically and returns silence through the end of an extended window.

Clip model v12 (performance v36, recovery v18) allows `muted: true` on a musical placement. Omit the property to unmute. A muted ancestor silences every descendant without rewriting its own mute state. Project each affected leaf as a rest of the same duration with empty transposition references. Runtime schedules and native envelopes keep their existing versions.

Clip model v11 (performance v35, recovery v17) adds mutually exclusive `arpeggiatorId` and `instrumentId` ownership for Melodic and Score lanes. An ARP lane retains `targetInstrumentId` (null for an unassigned output). Resolve the chord source against the ARP device input and the ARP output against its rack instance for playback and both offline modes. Missing targets consume notes silently. Removing the ARP transfers its chord lanes to its target in the same reversible device edit. The native envelope and runtime schedule formats are unchanged.

When a destination edit starts on an unassigned MIDI channel, the history entry retains `previousChannel` with the lane ID (`laneId`) and `channel` (1–16). Undo restores that channel only if the restored lane has no owner. The reverse transition from silent to channel-based routing records the same fields under `nextChannel` for Redo. An explicitly detached note track uses its own lane ID as a missing `instrumentId` so runtime and CSD export skip it even if the old channel is reused. The arranger shows this as a standalone track. A missing rack ID shared by orphaned tracks retains its group header.

See the [frontend serializer and readers](frontend/src/store/appStoreModel.ts)
and [Performance Creator normalization](integrations/skills/orchestron-performance-creator/src/orchestron/cli/orchestron_cli.py).
The native performance bundle has its own v1 envelope.

### Performance controller channel selections

Performance config version 13 adds `targetChannels` to manual MIDI controllers and controller sequencers. Frontend and CLI normalization default missing channel selections to channels 1–16.

Manual lanes in `PerformanceCsdExportRequest.midiControllers` accept `targetChannels`: a nonempty list of integer channels 1–16, defaulting to all 16 when omitted. Entries are deduplicated and sorted. Both CSD modes seed values per `(channel, controllerNumber)`; later enabled lanes override only matching pairs. Controller sequencers use the existing `target_channels` runtime field; omitted/empty direct runtime requests retain the existing session-channel fallback.

### Internal Master (performance config v14)

`$master` is a reserved mixer endpoint with fixed `left`/`right` inputs and `$direct.left`/`$direct.right` outputs for strip/insert routing. The compiler emits its body internally. It is excluded from patch storage and the 64 user-instrument quota; mixer state allows one additional strip.

Saved performance/app-state read and write boundaries and native import/export normalize designated legacy Masters through `master_migration`. SQLite startup invokes the same backed-up, idempotent cleanup exposed by `backend.tools.migrate_internal_master`. `POST /api/performances/repair-master` accepts `{config: ...}` and returns a converted config without saving it; it only replaces missing Masters with compatible stereo port mappings. See [migration and repair](documentation/performance/audio_mixer_and_routing.md#upgrading-existing-masters).

### Arpeggiator runtime (performance config v15)

`PerformanceMidiRouter` merges timestamped MIDI input, transport changes, musical pad boundaries, and owned note attacks/releases on the audio sample timeline. Beat positions use fractions. `SessionArpeggiatorConfig.pads` contains eight `ArpeggiatorPadConfig` variations; the inherited flat musical fields remain accepted from earlier API clients. Source context accompanies sequencer/keyboard input for optional scale handling.

`arranger_active` in sequencer start/status is independent of generic `running`. `PUT /api/sessions/{id}/sequencer/arranger` changes arranger intent without stopping independently running sequencers. `POST /api/sessions/{id}/arpeggiators/{arp}/command` accepts `launch` (with `pad_index`), `cancel`, `arrangement`, and `clear`. Commands and validated/coalesced musical configurations apply at render boundaries; generation checks invalidate superseded updates.

Status reports playing/queued pads, manual takeover, phrase cycle/step, held and sounding pitches, effective scale and preview. These are runtime data, not configuration. Native/app-state/performance migration is in `arpeggiator_migration.py`; frontend and standalone CLI normalize matching camelCase v15 data. See [arpeggiators](documentation/performance/arpeggiators.md) for musical behavior and migration defaults.

### Per-note timing (performance config v16)

Melodic steps and drummer cells save `timingOffsetPercent`; the session API accepts strict integer `timing_offset_percent` in −50..50, default 0. The shared note scheduler shifts attacks and owned releases in transport subunits. It retains HOLD length, clips against the next attack, and anticipates early first steps only on confirmed same-pad repeats. Fresh starts and different-pad launches clamp the first attack to the boundary. Later logical steps win equal-time collisions. Live edits preserve transport and do not replay consumed note occurrences. MIDI/SCORE offline capture shares the event path. Arpeggiator migration must not downgrade v16 snapshots.

### Independent device transport

The persisted melodic `sync_to_track_id` applies only when both devices are playing Live launches. Manual Play from Live uses `live_launch: true` on the device transport request. A launched pattern uses the applied `live-launcher` workspace gesture. The launch origin survives view changes. Song schedules, ordinary device starts, editor auditions, speaker previews and offline rendering never trigger or follow these resets.

Optional performance/app-state `sequencer.arrangerSongLoopEnabled` defaults to false in the frontend. The frontend maps whole-song looping to the existing finite `playback_start_step`, `playback_end_step` and `playback_loop` configuration; a marked range takes precedence and loops regardless of this flag. Live toggles preserve the current song position. Storage and native bundles retain the field without a version change, and CSD exports remain finite.

`device_transport` on the browser-clock WebSocket and the matching HTTP route accept `action: play|pause|stop` (pause is arranger-only), exactly one of `arranger: true`, `track_ids` (one device, all drummer rows), or `arpeggiator_id`, plus optional `config`, `pad_index` and `position_step`. Configuration preparation and the command apply atomically at a render boundary. Stop invalidates pending commands for its target; arranger commands invalidate all older device starts. Failed preparation retains the previous runtime. Clients serialize starts for different devices and ignore superseded responses.

Arranger Stop accepts an optional `reset_position_subunit` on either transport. The renderer sets the stopped song cursor at the same boundary as source cancellation, so subsequent PCM markers report the reset position. Pause holds the current cursor and keeps the engine and effective controller values for Resume. Open gate pulses release. Explicit Stop and fresh Play restore the controls last written by the song, including when the engine remains running. Natural endings allow release tails until fresh Play. Independent Manual devices keep their phase and their latest CCs, as do live MIDI sources.

This command opts the session into a monotonic shared sequencer clock with a separate arrangement-position mapping. First independent Arrangement Play starts at the marked loop start or supplied stopped song cursor; subsequent devices join its position. Manual Play uses the explicitly selected pad. Arranger Play starts Arrangement sources and retains independent Manual pads. Arranger Stop ends song playback. Legacy arranger commands clear temporary auditions. In clip mode an editor workspace audition can span song start, stop and seek. Song seeks, loops and finite endings affect Arrangement sources only. Live arpeggiators retain their independent clock and input behavior.

Sequencer status and sequencer PCM markers carry a session-local `source_transport_revision`. An applied device or arranger transport command advances it, as does a full sequencer stop in independent playback. After the browser accepts a new revision, older sequencer markers or replies from that session cannot restore a finished preview or change the device’s launch state. Arpeggiator markers follow their own clock.

Status and PCM markers add `independent_sources`, `arrangement_running` and `arrangement_transport_subunit`; `arranger_active` continues to describe the global arranger control. `transport_subunit` is the shared clock. Device `runtime_pad_start_subunit` is a signed phase anchor in that clock (it can precede zero when joining partway through a song pad). The GUI keeps a separate stopped arranger cursor. Playback intent, pad overrides and clock mappings are session-only.

### Song Materials

The installation catalog stores immutable v1 fragments with separately indexed IDs, editable summaries and retained asset references. See the [capture model](backend/app/models/song_material.py), [API](backend/app/api/song_materials.py) and [implementation record](specifications/song-materials/implementation-record.md).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/song-materials` | Read recent summaries with `q`, `offset` and `limit` without reading payloads. |
| `POST /api/song-materials` | Capture a bounded fragment. The operation UUID deduplicates identical retries. A checkpoint ID selects historical definitions. |
| `GET /api/song-materials/{id}` | Retrieve a snapshot and its current metadata revision. |
| `PATCH` or `DELETE /api/song-materials/{id}?revision=N` | Update metadata or release the entry and its asset pins. |
| `POST /api/song-materials/{id}/resolve` | Supply `revision` and optional `register` source patch IDs. Return equivalent playable library IDs. Only requested missing definitions are registered. |

Material auditions use `POST /api/sessions/preview` with `isolated: true`. Every assignment must have a supplied patch and the session starts on internal loopback. This path uses normal session quotas and cleanup. The browser owns a separate clock client and output gain, with no mixer transport registration, global lane output or meter publication. No rendered preview is stored.

The checkpoint clips endpoint also accepts `material=true` for the authored rack, graph, sample manifest and mixer. It does not restore historical patches. A clip-history v2 entry may contain `material` with added devices, rack groups and presets. This extension accompanies the ordinary reversible arrangement diff. Native saves, checkpoints and archives retain the referenced patches even on the Redo branch. Runtime schedules and CSD selection ignore this editor metadata.

### Arranger history metadata

Legacy arrangements retain optional top-level `arrangerHistory` (metadata v1) with
up to 25 transactions, a cursor and restoration dependencies. Clip arrangements
persist `sequencer.clipHistory`. Its v2 representation stores reversible changes
and a basis, accepts older v1 history and retains up to 25 entries across Undo
and Redo. The frontend validates history against authored material on load.
Incompatible history can be cleared while the performance still loads. Both
histories count toward persisted JSON limits and stay outside the audio
configuration. Draft Undo/Redo is session-local. See [legacy history](frontend/src/store/arrangerHistory.ts)
and [clip history](frontend/src/lib/clipArranger/history.ts).

### Meter timing (performance v17, app state v3)

Global BPM is quarter-note based. `SessionSequencerTimingConfig.beat_unit` defaults to `quarter` for old API clients; current frontend/CLI requests explicitly send `meter`. In meter mode the local beat is `4 / meter_denominator` quarters. Subdivisions are 1, 2, 3, 4, 6, 8; all pads must satisfy `length_beats * steps_per_beat <= 128`, including inactive pads. Melodic/drum lengths are 1–16, controller lengths 1–32. Arpeggiator authoring is unchanged.

The shared clock uses 20,160 integer subunits/quarter, eight transport steps/quarter, and 2,520 subunits/transport step. All supported local steps and speed ratios divide exactly, including /8 triplets. Controller sampling quantum is 168 subunits, preserving its former sampling frequency. Browser audible markers, arpeggiator integration and both CSD exports use this same clock. Offset rounding differs from the old clock by at most its previous precision.

`sequencer_timing_migration.py` runs once before normalization for performance v1–16 and app state v1–2. Legacy /8 melodic/drum/controller lengths double and subdivision halves, including rests, nested definitions, workspace drafts, and arranger history basis/before/after data. Arrays and ratios stay intact; derived step counts and compiled sequences are rebuilt by readers. History basis includes the meter denominator, defaulting to 4 for older metadata. Fixtures in `backend/tests/fixtures/sequencers/timing_migration.json` define matching frontend/backend/standalone CLI conversion. Native bundle envelope versions do not change.

### Session lifecycle ownership

Compile, Start, Stop, and Delete serialize through each session's lifecycle lock. Compiling a running engine returns `409`; live configuration edits retain their existing preparation path. A reconnect is checked again after acquiring lifecycle ownership, and a deleting session rejects new controller claims. Engine Start/Stop share render ownership with `performKsmps`, including cleanup after a failed render.

### Drummer ratchets (performance v18)

Drummer cells persist `ratchets` (integer 1–8, default 1) and nullable `ratchetEndVelocity` (0–127, default null). The shared session step API uses strict `ratchets` and `ratchet_end_velocity`; frontend and standalone CLI conversion preserve both. Missing fields retain single-hit playback. The meter migration runs only below performance v17 / app state v3.

Preparation caches rational, absolute strike offsets and linearly interpolated velocities. A started roll snapshots its strikes, pitch and timing; later count/ramp/timing edits apply to its next occurrence. Zero-velocity strikes release their predecessor without emitting a note-on. Owned releases precede retriggers; later logical cells cancel unfinished rolls. Fresh/different-pad launches clamp the first roll as a group, while confirmed same-pad repeats permit anticipation and late tails. Stops, seeks, different pads, arrangement rests, removals and finite ends clear pending rolls. The existing source contexts retain lane mute/solo ownership and independent-device behavior. MIDI and SCORE capture use the same scheduler; export estimates include repeated strikes and downstream arpeggiator activity.

### Melodic strumming (performance v19)

Melodic steps persist `strumDirection` (`off`/`up`/`down`, default `off`) and `strumSpreadPercent` (strict integer 0–100, default 0); the session API uses snake_case names. Preparation caches pitch-ordered attacks at `round(step_span * spread * index / (100 * (note_count - 1)))`, using rational absolute positions on the shared musical clock. Off, 0% and single notes keep simultaneous playback. Timing shifts the complete gesture. At 100% the last attack is one local grid step after its first, regardless of empty following steps.

`sequencer_strum.py` owns pending attacks and per-pitch releases. Each note preserves the original chord/HOLD duration, shifting its release by the same amount as its attack. Retriggering a pitch replaces its release record; at coincident attacks the later logical step wins for that pitch only. Started gestures snapshot their notes, direction, spacing and timing; live HOLD changes still refresh releases. Same-pad repeats remap owned tails; stop, seek, pad changes, arrangement rests, removal and finite endings cancel them. Source-tagged scheduling preserves mute/solo and independent Manual pads. Both Python and Cython kernels, browser-clock rendering, MIDI capture and SCORE capture use this implementation.

The API rejects active strumming combined with ratchets anywhere in the same track; the melodic GUI does not expose ratchets. Export estimates bound individual attacks and overlapping arpeggiator input, retaining retrigger counts for bypass. Performance, recovery and native export preserve these fields. Inactive fields, hidden steps and pad/step copies retain settings; clearing resets them. CLI normalization validates/preserves fields and maps them to runtime requests. Author with `edit strum list|set|reset`, score `step_strum` lists, or inline event/progression fields; partial CLI edits preserve omitted settings, reset restores off/0, and invalid edits leave the staged file unchanged. See [CLI strumming](integrations/skills/orchestron-performance-creator/references/step_strum.md).

### Opt-in monophonic phrases

`compiler_legato.py` lowers a root-level `midi_legato` into per-assignment note
collectors and a persistent synthesis instrument. Collectors have lower instrument
numbers than every audio stage and nominate the newest held serial each control
period. The synthesis prelude consumes the complete boundary, then clears the
nomination. No nomination means release; a later nomination begins a new phrase.
This avoids grace windows and stale gates after collector removal. A shared raw
MIDI observer handles CC120 (which Csound 6 does not release natively), preserving
note-on order even at a panic boundary. CC123 uses native MIDI release.

`madsr` uses the generated phrase ADSR; `cpsmidi`, `ampmidi`, `notnum` and
`midi_note` read phrase-initial values. Reinitialization runs only for a new phrase,
including I-rate performance controllers and initialization contours. Live pitch
is immediate and velocity uses `portk` with 10 ms half-time. Output declicks run
outside reinitialization and are all computed before any audio outlet consumes a
buffer. A release interrupted by a new phrase blends from the last output sample
for 2 ms. Native release/turnoff constructs other than `madsr` are rejected.

The compiler manifest distinguishes `instrumentReferences` (audio stages) from
`noteInstrumentReferences` (MIDI/score collectors); `legatoInstanceIds` selects
phrase targets. Helpers never occupy rack slots or inherit synthesis `maxalloc`.
SCORE export passes captured event sequence in p6 and channel in p7 so Csound's
sorting of equal-time events cannot change last-note priority. Ordinary patches
retain their original compilation path. Runtime source cancellation balances
previously deferred shared-pitch note-offs when the last source releases, so no
collector remains stranded. No phrase state enters saved performance data.

### Feedback-loop diagnostics

`audio_feedback.py` finds strongly connected components in the resolved compiler stage graph after topological ordering fails. Only route nodes inside a cyclic component are reported, excluding downstream consumers left unresolved by the failed sort. Each component supplies all cyclic route/instance IDs and one deterministic closed path; parallel stereo routes are grouped by endpoints, stages and kind. Raw output and processed strip remain distinct, so ordinary insert returns are valid. Legacy effect routes use the same diagnostic builder with generated route IDs.

`CompilationError.detail()` preserves the string `diagnostics` list and adds structured `audioDiagnostics` for feedback across session creation, validation, compilation and CSD export. Unused-port and incomplete-stereo warnings identify the instance, port direction and exact unconnected port names. Mix → Routing previews feedback locally while placing a cable and validates the edited graph after the gesture. Results apply only to the rack, patches, graph and mixer snapshot submitted. See [routing and repair](documentation/performance/audio_mixer_and_routing.md#routing-and-repair).

### Live insert bypass

`MixerStrip.bypass` is an optional boolean (default false), preserved by performance/app-state and native bundle serialization. Session validation and mixer updates accept enabled bypass only for continuous instances in `audioGraph.insertOwners` with matching main input/output channel counts. Updates use existing revision checks and render-block control delivery.

`compiler_mixer` inserts a 20 ms linear wet/dry crossfade after each eligible live effect's raw output. Input routes also feed its dry inputs; all effect processing continues. Main channels map by declared group order, falling back to existing port order; auxiliary outputs fade to silence. Nested inserts retain their own bypass state. No inferred latency compensation is applied.

Offline selection replaces bypass-only definitions with port metadata before asset resolution. Shared definitions stay intact if an active instance needs them. Offline lowering omits the bypassed patch body, global synthesis setup, controllers and alwayson statement, and directly connects incoming route outputs to consumers. Existing strip/route stages preserve custom branches, nested inserts, mute/solo, sends and gain. No bypass crossfade or extra pass-through instrument is emitted. See [user workflow](documentation/performance/audio_mixer_and_routing.md#compare-inserts-with-bypass).

### Controller gate mode (performance v37, recovery v19)

Controller tracks accept `controller_mode: "gate"` and `gate_percent` (integer 1–99, default 50). Pads store up to 128 `gate_steps` independently of steps and keypoints. A null cell is empty, an integer 0–127 attacks, and `"hold"` extends the preceding attack. The final cell releases to `reset_value` at the configured percentage. Holds never cross pattern boundaries. Saved fields use `gatePercent` and `gateSteps`. Clip model and native envelope versions are unchanged.

Playback and export budgets share the pulse compiler. Releases require a matching attack. Interrupted gates release on loop cuts, rest or pattern transitions, edits to the sounding pulse, and transport changes. The output scheduler tracks delivered gates by channel and CC so muting a lane can release a gate it still owns.

### Controller step mode (performance v20)

Curve and Step tracks accept `controller_mode: "curve" | "step"` (default `curve`) and `reset_value` (strict integer 0–127, default 0). Pads accept `steps`, at most 128 strict integers 0–127 or null. Missing cells are empty; only the active length is compiled. Frontend `controllerMode`/`resetValue` and 128-cell pad `steps` survive native bundles, recovery, performance saves and CLI runtime conversion. Legacy performances load as curves. Curve and step datasets coexist; clear targets only the active mode, and shorter lengths retain hidden cells.

Step events use exact rational local-step offsets without interpolation, implicit zero events, or value deduplication. A runtime occurrence guard survives configuration edits and prevents replay at the current timestamp. By default reset initialization precedes step and note events. Start, stop, finite endings, removals, running seeks and preview transitions reset only the chosen CC/channel pairs; stopped seeks do not send. Ordinary loops, pad changes and rests hold the last value. Independent Manual pads retain phase and state through arranger controls. Mute/solo applies through normal MIDI source tagging. Routing edits clean up departing pairs and initialize arriving pairs; unchanged pairs retain their value. Reset-value edits apply at the next reset. Both CSD modes share this scheduler and estimates include repeated values plus lifecycle resets. The compiler caches up to 512 immutable step pads in addition to its existing curve cache.

With optional `noStartupReset: true` on a controller track (runtime `no_startup_reset`, default false), Step and Gate skip startup initialization in live playback, audio rendering and both CSD modes. Running seeks and gate releases still reset. Curve mode ignores this flag.

See [controller workflow](documentation/performance/controller_sequencers.md) for editing and reset examples.

### Score Sequencers (performance v21, app state v4)

Authored `sequencer.scoreTracks` and session `score_tracks` are separate from step
arrays. Notes have stable per-pad IDs, MIDI pitch/velocity and integer
`start_ticks`/`duration_ticks` at 20,160 ticks per quarter before rational speed
conversion. Eight pads retain independent notes, theory and 1–8,192 local-beat
lengths. Session and persisted validators enforce 16 tracks, 10,000 notes per pad
and 50,000 per performance, including hidden notes. Existing JSON/export budgets
also apply. Older documents receive an empty score collection. The standalone CLI's
[dedicated score authoring](integrations/skills/orchestron-performance-creator/references/score_sequencer.md)
does not reinterpret composition-score v1/v2 inputs.

`services/score_sequencer.py` prepares cached sparse indexes in the existing
compiler process. Immutable notes are sorted by attack; event offsets, per-pitch
search indexes and ID lookup tables avoid scanning an entire score in the render
path. The shared Python/Cython playback dispatch uses these indexes. Runtime
tracks carry `is_score`; public status separates `score_tracks`, while source
transport, auditions, lane ownership and audible markers retain the same IDs.

A voice belongs to its source, pad occurrence and pitch. Releases precede
coincident attacks. A repeated pitch replaces the earlier release; other pitches
retain independent durations. Play, seek, loop relocation and audition restoration
chase notes spanning the destination for their remaining duration. Chasing uses
at most 128 pitch searches. Live reconciliation looks up active voice IDs, retains
unchanged attacks, adjusts releases and releases deleted/moved notes; newly
inserted attacks behind the cursor wait for their next occurrence. Preparation
failure preserves current playback and the edited draft.

Manual `launch_quantization: bar` chooses the next local bar or earlier score end;
`score` waits for the pad boundary. Later requests replace queued pads. Source
phase anchors preserve independently started Manual scores through arranger
operations. Length changes preserve stored notes, suppress later attacks and clip
crossing releases; finite shortening past the cursor stops without rewinding.
Arranger range operations expand to whole score occurrences. Score editor history
is separate, session-only and capped at 25 actions per pad; it is reset with editor
state on New/Load/Import. Duration changes invalidate conflicting arranger history.
MIDI and SCORE export use the same runtime, including range-start chasing, and
count score attacks and downstream arpeggiator events in their budget estimates.

The [user guide](documentation/performance/score_sequencers.md) covers gestures,
pad selection, hidden notes, workspace editing and transport. SVG output is
viewport-limited; time-grid density coarsens at low zoom. Drag previews remain
local until pointer-up, and the audible playhead updates outside persisted state.

Run `.venv/bin/python -m backend.tools.benchmark_score_sequencer` for five/ten-minute
scores with 128/10,000 notes, cold/cached/one-pad preparation in the compiler process,
and 1,000 render blocks at the start and near the end alongside eight existing
note tracks and eight controller tracks from the versioned TB303 fixture. On the
October 2026 macOS ARM run, dense preparation medians were 38–40 ms cold/edited
and 3.3 ms cached; cached process round trips were 90–94 ms. Near-end scheduling maxima
were 0.161 ms; the largest start sample was 1.227 ms against a 1.333 ms block
budget (all 99th percentiles below 0.14 ms). These are observations, not portable
performance guarantees or synthesis benchmarks. The existing browser-clock and
boundary benchmarks remain available through `make benchmark-runtime`.

### Clip arranger

When present, `sequencer.clipArrangement` is authoritative for fixed clip windows, independent content duration and reusable pattern/group/supergroup definitions. Existing device records retain lane-wide settings. Legacy pads remain compatibility shadows; new-format runtime compilation projects definitions into up to 512 slots and attaches bounded `clip_schedule` spans. Do not normalize these projected slots back to eight pads.

Drummer runtime IDs use `drumrow:<device-id>:<row-id>`. The row ID is the complete suffix after the second colon and can itself contain colons (including CLI-generated custom-key rows). Clip/audition schedule attachment, status aggregation, device transport, lane-count validation and mute/solo grouping must preserve that suffix and resolve all rows to the same device.

Auditions in every clip model use exact session-only schedules. Runtime slots 512–1023 are reserved for audition payloads; normal song schedules and persisted lanes retain the 512-definition limit. Extra runtime slots must be referenced by an audition schedule or be the single final `live_preview_pad` for a held physical pad. The song schedule cannot use either. A momentary speaker can address the prepared physical slot while a clip draft retains its own audition schedule. A held speaker tracks the original Manual launch deadline, including Score bar launches, and restores the due pad at the elapsed phase. Legacy token requests retain their existing limits; `clip_context` permits selection tokens for the reserved slots. The frontend validates temporary definition headroom only for the auditioned lane and discards unrelated staged additions before projection.

The frontend and standalone CLI compile the same integer 20,160-quarter-tick schedule contract; backend `clip_validation.py` validates authored persistence, and `clip_arrangement.py` validates/prepares the runtime schedule. `clip_playback.py` applies crop/gap/offset boundaries in the existing sequencer runtime. Live and offline exports use the same musical engines; long loops are resolved lazily. See [independent device transport](#independent-device-transport) for clip workspace auditions during song transport.

Silent clip gaps retain a fixed source origin. Beyond a finite schedule's end, the prepared position has no next boundary (`None`); cyclic lanes still schedule their next cycle. This applies to note, score, controller and arpeggiator sources. A standalone audition or manual source can keep the shared clock running beyond the song without inactive clips generating per-tick pad-switch markers or starving browser-clock refills.

New performances use clips by default. Setting `VITE_CLIP_ARRANGER=0` at build or dev-server startup uses legacy arrangements for new projects and disables explicit migration. Saved clip arrangements still open in the clip editor. Original configurations are downloaded before conversion; unsupported independent/manual sources and multiple keyboards retain the compatibility view. Session drafts, audition state and input ownership never enter authored exports. Legacy CLI pad mutations reject new-format clip performances instead of changing unused shadow pads.

See the [implementation record](specifications/redesign-arranger/implementation-record.md) for implementation contracts and regression coverage.

Clip model v5 uses `windowGroupId` to display joined source windows with independent
crops or loops. `continuityId` identifies halves of a cut. Frontend and CLI projection
coalesce adjacent halves when source offset, pads, durations, loop mode and transposition
are continuous. A gap in a join is an explicit rest.

Clip model v6 allows a `mode` on pattern, group and supergroup references. In a Once
window the outermost looped reference on the final child path fills the available time.
Runtime schedule v3 records `loop_start` in ticks so seeking into the tail avoids
iterating over prior repetitions. Scoped repeats retain pitch from the enclosing pass.

Clip model v7 permits Melodic, Score, Drummer and Controller lanes to reference a rack instance through `instrumentId`. Resolve the instance’s current channel at preparation and export. Missing owners suspend output. A Controller child has exactly one `targetChannels` entry, a configurable `controllerNumber` and no `automationTarget`. It counts toward the generic controller limit. Standalone controllers never infer ownership from their channel. Each child retains its own device ID and schedule. An arranger history entry can carry a reversible `deviceChange` for the source device, its position and incoming sync references. Instrument lane setup and replay of these entries require a stopped engine.

### Instrument automation (performance v24, app state v6, clip model v2)

Bound controller tracks persist `automationTarget` with rack-instance and controller-node identities. Runtime requests use `automation_target`; MIDI channel/CC are checked against the actual rack, with disabled output required for missing/unmapped owners. Bound lanes share the 72-lane arranger ceiling; generic controllers remain limited to 16. Controller pad payloads retain the complete step grid and optionally carry `curveDurationTicks` (`curve_duration_ticks` on the wire), from 1 through 20,160,000,000 quarter ticks. Only Curve Mode uses this duration; Step Mode retains its existing grid and reset contract. Bound curves require 2–10 distinct points including both endpoints.

`controller_curve.compact_controller_events` partitions Catmull–Rom segments at derivative extrema and uses bounded searches for rounded MIDI-value changes on the existing 168-tick sampling grid. Long-curve preparation scales with points/value changes rather than elapsed quanta. Generic curves retain their original sampler. Runtime status exposes the active curve duration. Clip schedules, seeks, audition, preparation caching and MIDI/SCORE export resolve the same duration.

The revision-checked performance-controller PATCH accepts optional `sequencer_config`. The service validates derived routes against proposed mappings, prepares without changing the current configuration, checks the configuration generation and controller revisions, then applies mapping, lane gates and prepared sequencers at one render boundary. A mapping for existing bound automation cannot change through an uncoordinated PATCH. Frontend split/merge reconciliation preserves complete lanes and suspended identities; differing merges require an explicit survivor. Authored drafts remain outside persistence. See the [user workflow](documentation/performance/instrument_automation.md).

### Sample Player (performance v27, app state v9)

Rack assignments own optional `sampleMap` v1 with sorted unique integer MIDI notes.
The performance or recovery snapshot stores only the reachable `sampleAssets` manifest
with both file references, sizes, digests, formats, decoded frame/channel metadata and
decoder revision. Sessions take `sample_map` and `sample_assets` at creation and validation.
All mapped bindings are verified off the rendering thread, including unused bindings at
save/import. File checks cache against content metadata and the filesystem identity;
canonical WAV is never regenerated during import.

One root `sample_player` node is allowed in a MIDI patch. The compiler preloads one
table per playback identity in each Csound process that owns a mapped instance.
Parallel playback assigns each whole sampler patch to one worker. The parent owns the
voice slots and lifetimes across all workers. For each k-block it sends mapped attacks
and forced cuts only to their owner, which resolves the local instrument and table.
Admission charges every worker copy against both memory capacity and the 256 MiB sampler
budget. In auto mode an over-budget plan falls back to single rendering.
The engine translates exact-note attacks into finite instances of the whole patch.
Output fades at the sample edges; forced cancellation ramps the patch output over 5 ms.
Ordinary note-off only changes MIDI ownership. A separate bounded voice registry handles
overlap, source and audition cancellation, cleanup and Panic. Per rack instance and
engine caps are 64 and 256 voices; excess attacks are dropped and counted in engine stats.
Tables are limited to 256 MiB at double precision, with at most 120 seconds per sample.

`POST /api/sessions/{id}/instruments/{assignment_id}/sample-preview` starts/stops a
gesture scoped to the running instance's routed sample. It does not mutate the map.
Native bundles include both physical files for every used asset. Offline MIDI/SCORE
packages include only selected instances' canonical files as `soundin.*` in the chosen
sample directory. Both modes schedule the same finite sampler score voices; MIDI mode also
retains the standard captured MIDI. The render extends to the latest surviving sample
or range end, whichever is later, then adds the effect tail.

### Clip transposition (performance v25, app state v7, clip model v3)

Runtime clip schedule v2 carries an interned sparse plan bank, per-leaf references and source repeat bases. Shared definition profiles, parent references and full-path clip placements add diatonic/chromatic pairs; each leaf uses its configured scale. Prepared melodic/score variants and arpeggiator pitch maps apply before output-note ownership. Live changes retain the current occurrence’s pair, including an anticipated next occurrence, and adopt the latest pair at the next uncommitted boundary. Seek/restart resets this state. Session-only audition schedules freeze the selected context and retain exact rest durations.
Content-loop placements can also carry a sparse `loopPlan`. Index zero identifies the original and index one its first repeat. For these clips frontend and CLI projection freeze the inherited pitch contributions at the source repetition and set `loop_transpose_by_iteration` on the v3 schedule. The renderer selects the resulting pitch using the generated iteration, including after a seek or crop.

Readers validate authored and runtime forms independently. Preparation bounds distinct variants and transformed score records; the content-keyed LRU also has an explicit byte budget. No pitch transformation or cache miss occurs in the render path. See the [implementation record](specifications/clip-transposition/implementation-record.md) for contracts, executable acceptance coverage, measured limits and remaining release evidence.

### Fixed repetition references (performance v26, app state v8, clip model v4)

Definition-bearing content references optionally carry a strict integer `repeatIndex`
(0–40,320,000,000). Descendants inherit the nearest explicit reference index; absent
an override, the clip base plus source pass remains the default. Each shared, parent
and placement contribution uses its owning reference’s index. Rest references reject
this metadata. Earlier formats reject it and retain their existing behavior.

Cross-repetition grouping expands complete intersecting source passes into one Once
clip while retaining its ID/window and linked definitions. Frontend and standalone
CLI projection freeze fixed-index contributions into constant plans in runtime
schedule v2. Authored profiles remain linked, so later profile edits are projected
again. Persistence, native bundles and both CSD modes accept v26; native envelope
versions are unchanged. See the [structural contract](specifications/redesign-arranger/implementation-record.md#grouping-across-loop-repetitions).

## Offline audio export

The audio renderer runs on macOS and Linux with the packaged native Rust worker, double-precision Csound, FFmpeg and FFprobe. Use one FastAPI process per server. The queue and ownership tokens live in that process. Keep the Docker init process enabled. The server needs writable temporary storage for staged assets, an intermediate stereo float WAV (384,000 bytes/s at 48 kHz), and the encoded result.

| Method and path under the API prefix | Contract |
| --- | --- |
| GET `/render-jobs/capabilities` | Supported formats, maximum duration, workers, queueSize, clientLimit and retentionSeconds |
| POST `/render-jobs` | Send the performance CSD export JSON, an opaque `X-Render-Client` identifier and query parameters `format`, `sampleRate`, `bits`, `bitrate` and `normalize`. Returns HTTP 202 with an ID and secret token. |
| GET `/render-jobs/{id}` | Poll status and renew the active job lease. Timing fields are in seconds. |
| POST `/render-jobs/{id}/continue?normalize=true` | Resolve a pending peak warning once. Use false to accept possible clipping. A second decision returns 409. |
| DELETE `/render-jobs/{id}` | Request cancellation. Continue polling until cleanup is confirmed. |
| GET `/render-jobs/{id}/download` | Stream the verified file during the retention period. |

All ID routes require the secret `X-Render-Token` header. The client identifier limits simultaneous jobs per client and grants no access to results. Keep tokens out of URLs and logs. The browser stores each job and its token in session storage so reloading the same tab can reconnect. Finished status includes the remaining retention time in `expiresIn` seconds.

By default five workers serve all clients, with four additional queue slots. `VISUALCSOUND_RENDER_CLIENT_LIMIT` caps each client at five active jobs by default. Admission counts staging, queued, running, cancelling and decision-pending jobs. It reserves space for intermediate and output audio before staging. A full queue or client limit returns HTTP 429 and insufficient free space returns HTTP 507.

Shared export preparation selects routed instruments and captures timestamped events. In audio jobs the native worker applies those events directly at the selected sample rate. Sample Player attacks and cancels use the offline score. CSD package defaults and native bundles remain unchanged.

The independent watchdog owns a backend lifetime pipe and starts each stage in a private process group. Cancellation, timeout and pipe loss stop the group and reap the child. Linux workers also request a parent-death signal and use a private cgroup when delegation permits it. The API publishes cancellation after verified exit and temporary file removal. It retries failed final cleanup every five seconds independently of other jobs.

The API, watchdog and workers share locks on the job directory and its `.owner` file. Completed results stay locked during retention. Cleanup removes the marker last. A sweep at startup and every five minutes skips locked directories and live process groups. It only examines private, server-owned temporary directories matching the render naming pattern. Without a marker it waits at least 24 hours and accepts only empty directories or a single old audio result with a known output name and no symbolic or hard links. Unrecognized contents are left alone. Failed deletions are logged and retried.

The `VISUALCSOUND_RENDER_` settings in [Settings](backend/app/core/config.py) control worker count, queue depth, maximum duration, timeout, heartbeat lease, file retention and temporary byte budget. Times are in seconds. Keep the existing event capture budgets independent of the longer synthesis timeout.
