# VisualCSound FastAPI Backend

This document describes the FastAPI backend in `backend/app`, how it is wired together, and what every public endpoint does.

## Overview

The playback CI workflow runs Python and Cython suites in separate platform jobs,
with a 60-minute budget per job. macOS uses the checksummed official Csound 6.18.1
installer; a native binding preflight rejects incompatible major versions.
Focused PCM conversion parity checks run before the full suite so platform
floating-point regressions are reported without waiting for all DSP modules.
`python -m backend.tools.run_playback_tests` runs every backend test module in a
fresh process: Csound 6 native state can survive cleanup/reset and crash later DSP
modules (reproduced with Altamax followed by Ambient Techno on Linux). Assertions
are unchanged, failures are never retried, and failed or crashed modules fail the
overall run while remaining modules still execute. Verbose test names and fault
traces retain the location of abrupt exits.

The Trance Gate stress tests additionally run each collected case in a fresh
process because their repeated native renders can also crash within one module.
DSP parity fixtures that deliberately request six or more owners disable CPU
pinning in the test parent only; dedicated capacity/placement tests still exercise
real admission and affinity failures. Production placement is unchanged.
macOS CI builds the STK opcode against the pinned Csound 6 framework, since the
official framework installer does not include `STKSaxofony`.

Known separate acoustic failures (PR #6, workflow run `42499027436`): the tenor
saxophone fixture's stochastic STK excitation sometimes violates the minimum
fundamental-energy or overblown-octave ratios on Linux. Observed cases include
`test_normal_register_is_tuned_and_releases_cleanly[96]` (fundamental fraction
0.0282 versus 0.03) and `test_velocity_changes_loudness_and_overblown_register[76]`
(the normal-velocity note was already octave-dominant). These need an instrument
review; they are outside the rendering/CI correction scope. The fixture and its
assertions remain unchanged, and failures continue to fail CI. Missing-STK compile
errors on macOS are a separate environment issue addressed by the plugin build.

The backend is responsible for four distinct jobs:

1. Serving the FastAPI API used by the frontend.
2. Persisting patches, performances, and application state in SQLite.
3. Compiling patch graphs into Csound orchestra/CSD text.
4. Managing realtime session state, MIDI routing, and browser-clock PCM audio.

At a high level, the code is organized like this:

| Path | Responsibility |
| --- | --- |
| `backend/app/main.py` | App creation, lifespan, router registration, `/api/health`, static/frontend mounting, CLI entrypoint. |
| `backend/app/api/` | FastAPI routers. Each file owns one API area. |
| `backend/app/core/` | Configuration, logging, dependency container. |
| `backend/app/models/` | Pydantic request/response and domain models. |
| `backend/app/services/` | Business logic for opcodes, persistence-backed resources, sessions, MIDI, compilation, assets, and sequencer runtime. |
| `backend/app/engine/` | Csound worker, session runtime object, browser-clock PCM helpers. |
| `backend/app/storage/` | SQLAlchemy database setup and repositories. |

Sessions depend on the internal [RealtimeRenderer contract](backend/app/engine/realtime_renderer.py).
The shared [renderer factory](backend/app/engine/renderer_factory.py) defaults to the original
`CsoundWorker`, including its explicit/mock-on-missing-binding behavior. Native start errors still
propagate. The interface adds no forwarding calls inside rendering, and the public API/PCM format
is unchanged. The single renderer remains the default and compatibility fallback; parallel playback requires an explicit request, supported resource ownership and sufficient capacity. See the [implementation record](specifications/parallel-csound-rendering/implementation-record.md)
for baseline comparisons and remaining work.

T07 adds internal [capacity admission](backend/app/engine/render_capacity.py) and offline
[benchmark evidence validation](backend/app/engine/render_qualification.py). Admission reads visible v1/v2
cgroup ancestors, effective CPU sets, affinity, memory headroom and `/dev/shm`; unknown
capacity stays single. Process-wide leases count running/pending single sessions, all
rendering children (including the suffix), and preparation/API headroom. Capacity is checked
again at Start, leases survive incomplete cleanup, and resource changes never resize an
active renderer. Default single rendering performs no capacity filesystem probes in its
audio loop. The former per-song deployment gate has been replaced by graph selection; benchmark evidence is optional. See the
[T07 contract](specifications/parallel-csound-rendering/contracts.md#12-t07-capacity-and-performance-gate).
For v2 root membership, detection checks `cgroup.type` to distinguish a constrained
namespace root from the actual global root, where CPU and memory quota files are absent.
Unreadable type metadata still makes capacity unknown.
T07 now uses startup-only [Linux CPU placement](backend/app/engine/render_cpu_placement.py)
to keep persistent native owners on distinct allowed logical CPUs. Reservations span live
coordinators in this API process and release after reaping; existing capacity admission still
owns quota/headroom limits. Parent, compiler and default single affinity remain unchanged.
Placement failures retain the existing startup error/single fallback contract.
The [final G7 summary](specifications/parallel-csound-rendering/t07-qualification-summary.md)
records the measured scope, ten-minute soaks, native benefit, controller fan-out and matched
recovery. The evidence predicate requires at least 600 seconds and zero parallel playback
losses; baseline single losses remain visible. Live-input latency is non-blocking under the
user's amended criteria, with historical failures retained. Timing, buffers and CSD exports
are unchanged. T08 exposes the opt-in and a separate CPU observer; see the
[release and rollback contract](specifications/parallel-csound-rendering/t08-release.md).

`CompilerService.analyze_realtime_graph()` produces optional immutable LIVE/MIDI dependency
metadata for the [pure partition planner](backend/app/services/render_partition_plan.py).
It records compiler stage/port order, resource constraints and helper/control/meter ownership.
Control ownership includes every parent mixer write, including the post/pan fields ignored
by raw insert feeds; these known no-op writes must not fail the first PCM request.
Planning uses supplied measured costs when available, otherwise structural weights for branch balancing; it does not inspect CPU capacity, allocate
buffers or start Csound. Even a coarse candidate has `selected_renderer="single"` and
`execution_eligible=false`. Default single-session compile/start never calls this optional path, and
analysis does not replace canonical patch/asset validation. See the
[T03 contract](specifications/parallel-csound-rendering/contracts.md#8-t03-pure-planning-contract).

`CompilerService.compile_realtime_partitions()` is the optional T04 internal LIVE/MIDI
program compiler. Canonical and partition emitters share structured stage lowering;
public compile responses and offline CSD exports preserve canonical output. Internal
programs include ordered native audio-channel adapters, scoped setup and local note/stage
references. Compilation alone never authorizes their execution. The sequential native harness
and an explicitly started internal process coordinator consume them for qualification. See the
[T04 contract](specifications/parallel-csound-rendering/contracts.md#9-t04-internal-realtime-program-contract)
and [compiler tests](backend/tests/test_compiler_partitioned.py).

The T05 [PartitionRenderCoordinator](backend/app/engine/parallel_csound_renderer.py) starts
persistent Csound processes with `spawn`, native-width shared audio slots and bounded
command/reply mailboxes. The parent seals and dispatches one interval; dependent children
acquire every predecessor's publication fence before DSP, and the parent validates every
completion before committing the block. T07 caches dependency topology, channel transfers
and generated meter pointers within the native owner. Empty-event blocks use a compact
descriptor bound to the full bootstrap digest; event/control and lifecycle records retain
the JSON protocol. No next interval can begin ahead of the global completion barrier.
The current interval batches unchanged synthesis steps. Config stores `parallelRenderBatchFrames`
in workspace app state (default 256, integer 32–1024). Parallel session creation sends
`parallel_batch_frames`; omission uses `VISUALCSOUND_PARALLEL_RENDER_BATCH_FRAMES` (same default/range).
The immutable session policy floors this to whole `ksmps` steps, minimum one. Applying is
locked while running/starting; a changed value recreates a stopped parallel session on next start.
Single sessions ignore the setting. Shared buses and
meters hold every step; parent scheduling still runs at each original sample boundary.
Arrivals after sealing target the next unsealed interval. MIDI/control offsets, internal
Csound state advancement and meter sampling remain per-step. See the
[batch coordination contract](specifications/parallel-csound-rendering/coordination-batches.md).
The output child converts native samples to float32; the parent resamples once per request
and withholds an entire failed PCM request. Conversion stays in the native thread to preserve
Csound's float32 subnormal handling; resampling retains that reported mode. The
worker probes narrowing and widening independently: x86 input flushing (DAZ)
does not imply output flushing (FTZ), or vice versa. The parent applies input
flushing before interpolation and output flushing afterward. Both probes use
NumPy array casts, matching the PCM conversion path. Native parity tests cover unchanged,
lower, and higher output sample rates with both subnormal and small normal audio.
When a worker exits during a completion barrier, published pending error replies
are read before reporting a generic process exit, preserving startup diagnostics
such as native sample ABI mismatches.
Startup, cancellation, deadlines and cleanup are internal operations; default single sessions
and CSD exports do not call this coordinator. A caller must supply
already ordered/gated events through its parent-only block preparation callback. The
session-facing facade supplies that callback; T07 admission gates its starts. See the
[T05 contract](specifications/parallel-csound-rendering/contracts.md#10-t05-process-execution-contract)
and [process tests](backend/tests/test_parallel_csound_renderer.py).

Parallel workers use the retained [Rust batch loop](backend/app/engine/rust_worker/README.md)
by default. Python still owns the coordinator, scheduling, protocol and process lifecycle.
The original Python inner loop remains in place, commented **deprecated**; set
`VISUALCSOUND_PARALLEL_WORKER=python` before starting the backend for explicit rollback.
The default is `rust`; other values fail parallel startup. Missing/stale native libraries
or unsupported ABIs use the existing diagnosed startup failure/auto-to-single fallback,
never an implicit Python parallel loop. Active failures still stop playback.

Ordinary editable and wheel builds compile the dependency-free Rust library offline
(tested with Rust/Cargo 1.90). Wheels and Docker include the binary and a checked source/binary
stamp; Docker keeps the compiler out of the runtime image. Editable builds use
`build/rust-worker/target`. Rebuild after Rust source changes with
`uv sync --reinstall-package visualcsound-backend` or
`python -m backend.app.engine.rust_worker.build`.
`VISUALCSOUND_BUILD_RUST_WORKER=off` explicitly omits it from a build; select the deprecated
Python worker separately to use parallel playback without Rust. The Perform UI requests automatic
renderer selection by default. API clients that omit the mode receive single rendering.
See the retained [comparison results](backend/app/engine/rust_worker/RESULTS.md).

T08 adds public `SessionCreateRequest.renderer_mode` (`single` by default, or `auto`) and
optional `browser_settings`. Auto analyses the current whole-instrument graph and admits a
supported layout against capacity; no per-song catalog or exact browser settings are required.
Resource capability v4 supports private standalone `ftgenonce` GEN10/20 handles and
explicitly seeded `grain3` voices, with bounded internal table caches and conservative
fallback for unresolved aliases. See the [granular ownership contract](specifications/parallel-csound-rendering/private-granular-resources.md).
Default structural work estimates count common DSP plus the heaviest case of each
If/Switch block per voice, while resource analysis retains every case. Explicit cost
profiles override this estimate. See [conditional DSP costs](specifications/parallel-csound-rendering/conditional-work-estimates.md).
`VISUALCSOUND_PARALLEL_QUALIFICATION_FILE` is ignored. See the
[whole-instrument contract](specifications/parallel-csound-rendering/whole-instrument-partitioning.md).
`VISUALCSOUND_PARALLEL_PLAYBACK_ENABLED=false`
is the deployment rollback switch. The Perform checkbox is stopped-only, session-local,
and excluded from persistence and exports. See the [T08 release contract](specifications/parallel-csound-rendering/t08-release.md).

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
claiming a spare CPU. While split, the partition sums owner and helper thread CPU time over
windows of at least 250 ms of rendered audio. After two consecutive seconds below 10% of
one CPU, the owner resumes serial rendering at a completed batch boundary and returns the
slot to the session. A window at or above 10% resets the low-load timer. The helper thread
parks, and both native banks retain their state. After release or contention, a partition
waits 250 ms before collecting fresh promotion evidence. Startup processes and the session
capacity reservation last until Stop. On admission failure the renderer retries the ordinary
partition plan when available. Session diagnostics report reserved helpers, most recent
activation and release samples, and cumulative overlapping batches by MIDI channel. See the
[voice-bank qualification procedure](tools/dx7/threaded-rendering.md#compiler-verified-midi-voices).

The older `create_app(renderer_options=SessionRendererOptions(...))` injection remains for
controlled tests/qualification. Only this explicit internal path can use `allow_unqualified`;
there is no corresponding HTTP or deployment override. Default construction still uses the
plain `CsoundWorker`. The optional facade retains its parent scheduler and boundary queue.

`GET /api/sessions/{id}/engine-stats` is observation only: procfs sampling runs in a worker
thread behind a one-second per-session cache. Parallel sessions report total Linux load on
their assigned logical CPUs; single sessions report server-process CPU usage (100% = one
CPU). Unsupported platforms/counter errors return unavailable/null. Reads never render,
change controls or refresh idle retention. The fixed Perform status line suspends polling
when hidden and rejects stale session responses. Its counters are separate from worklet
underruns and render/audio ratios; they do not control admission or playback timing.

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

The REST API routers are mounted under `settings.api_prefix`, which defaults to `/api`. The WebSocket router is mounted without that prefix, so session events live under `/ws/...`.

### Lifespan

The `lifespan()` context manager:

- Loads settings via `get_settings()`.
- Configures logging.
- Ensures the static icon directory and GEN audio asset directory exist.
- Builds the dependency container and stores it on `app.state.container`.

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
| `AUDIO_OUTPUT_MODE` | `browser_clock` | The only supported runtime audio mode. The browser renders PCM via the controller WebSocket. `streaming` is still accepted as a compatibility alias. |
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

The CLI flags update the relevant `VISUALCSOUND_*` environment variables before recreating the app.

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
real playback with live edits/CPU load before lowering watermarks. This change
preserves all buffering defaults. CI builds/tests both implementations on Linux
ARM64/AMD64 and Apple Silicon/Intel macOS; measurements on one architecture do
not establish a speedup on another.

## Persistence and Runtime State

The backend uses both SQLite and in-memory process state.

| Storage | Backing implementation | Contents |
| --- | --- | --- |
| SQLite table `patches` | `PatchRepository` | Saved instrument graphs. |
| SQLite table `performances` | `PerformanceRepository` | Saved performance configs. |
| SQLite table `performance_versions` | Project History | Immutable named snapshots, parent IDs and references to retained assets. The working copy stays in `performances`. |
| SQLite table `app_state` | `AppStateRepository` | The last persisted frontend/application state under the fixed key `last`. |
| Filesystem `backend/data/assets/audio` | `GenAssetService` | Uploaded/imported audio files referenced by GEN or `sfload` nodes. |
| In-memory `SessionService` facade and coordinators | Python dicts | Active session runtimes, compile artifacts, sequencer state, admission leases, connection membership, and frontend heartbeat bookkeeping. |
| In-memory `SessionEventBus` | async queues | Per-session WebSocket subscriptions. |

Important consequence: sessions are **not persisted**. Restarting the backend drops all session state, compile artifacts, and realtime event subscriptions.

## Core Services

### OpcodeService

- Defines the built-in opcode catalog used by the visual patch editor.
- Loads extra opcode help sections from `ADD_OPCODES.md` if present.
- Builds icon URLs under `/static/icons`.
- Exposes categories and per-opcode lookup.

### PatchService

- CRUD service for `PatchDocument`.
- Raises `404` when a patch does not exist.
- Validates patch graphs through Pydantic model validation before persistence.

### PerformanceService

- CRUD service for `PerformanceDocument`.
- Persists arbitrary JSON config payloads.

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

The Sample Player uses the same managed storage, quotas and atomic import batches.
`POST /api/assets/samples` accepts a bounded raw WAV, MP3 or M4A (AAC/ALAC) body with an optional UTF-8
percent-encoded `X-File-Name`, and responds with `{asset_id, asset}`. FFprobe validates
the stream; bounded FFmpeg workers decode mono or stereo to 48 kHz float WAV.
Both the original bytes and canonical WAV are immutable and named by SHA-256.
Set up FFmpeg and FFprobe for local uploads; the Docker runtime includes both.
Unreferenced uploads have a renewable grace lease. Saved performances, recovered
app state and active sessions protect both files from collection.

- Stores raw uploaded audio files for GEN and sample-loading workflows.
- Enforces a 64 MiB size limit.
- Sanitizes original filenames and stored names.
- Resolves stored names safely to avoid path traversal.
- Can import assets from bundle ZIP files while preserving an existing stored name.
- Can create numeric `soundin.<filecode>` aliases for GEN01 workflows.
- Provides the containment boundary for GEN01 and `sfload` runtime sample loading; backend filesystem paths supplied in patch JSON are not trusted.

### CompilerService

- Validates patch graphs before compilation.
- Rejects empty graphs.
- Rejects unknown opcodes.
- Requires at least one `outs` node in every compiled patch.
- Validates connection endpoints and signal-type compatibility.
- Topologically sorts nodes before rendering.
- Emits both `orc` and full `csd` strings.
- Supports multi-instrument session compilation by assigning MIDI channels with `massign`.
- Requires GEN01 and `sfload` runtime sample loading to use uploaded/imported assets. Raw `samplePath` values and legacy `sfload` `filename` parameters are rejected for live session compile/start.
- Offline performance CSD export may compile only relative paths on the export service’s list of bundled assets. The `samplesInSubfolder` request option defaults to true and places instrument `.udo` includes and other companion files under `assets/`. A false value places them beside the CSD. Both modes package one file per opcode name from the selected instruments, including its overloads. SCORE controller-curve helpers stay inline.

Session creation accepts project-wide `engine_config`. Every target, preview and parallel worker uses the same settings. Missing settings use the engine defaults. Saved performances, native bundles and workspace recovery use `engineConfig`. Legacy patch values are ignored.

`compile_patch_bundle()` accepts an internal `CompilationProfile` (`LIVE` by default, or `OFFLINE`), independently of MIDI/score note delivery. Both performance CSD export modes select `OFFLINE`. Mixer compilation reuses `mixer_control_values()` and the same routing stages and instrument references, but emits fixed audio coefficients instead of mixer control-channel reads and ramps, and omits mixer metering. Offline manifests retain `initialControls` as parameter metadata and have an empty `meters` map. Legacy bundles without a mixer graph, standalone patch compilation, patch-authored channel operations, musical controllers and instance settings retain their existing paths. No request or persistence schema changes are needed.

In live mixer graphs with `ksmps > 1`, each gain, pan, tap or bypass coefficient runs
the sample-rate smoother during its 20 ms transition and emits a constant block once
settled. Each control owns its ramp state, including during rapid reversals. At
`ksmps=1` the compiler emits the original smoother directly. See the
[mixer ramp qualification](specifications/mixer-ramps/implementation-record.md).


The catalog's `limit` node retains its audio output for every accepted input rate. The emitter promotes literal, init-rate and control-rate inputs (including combined formulas) to audio before calling Csound's audio overload. Audio connections pass through unchanged. This applies to standalone, mixer, MIDI and SCORE compilation.

Parameter emission retains the instance/route identity, parameter kind and field as the extension point for future mixer automation. An offline profile does not inherently require every future parameter to be constant: authored curves can later supply time-varying coefficients there. No curve schema or lane automation is introduced by the current profile. Csound logging remains unchanged. Run `uv run python -m backend.tools.benchmark_offline_mixer` for a reproducible live/offline mixer render comparison with identical sample timing and fixed inputs.

`zfilter2` expands its init-rate `icoeffs` parameter into a coefficient list. Ordered incoming connections replace that list (no implicit sum or combine formula). The emitter validates literal numerator/denominator counts and guards dynamic init-rate counts before native initialization. Counts are limited to 1–51 numerator and 1–49 denominator coefficients to avoid zero-pole and 50-pole memory bugs in the [Csound 6.18 implementation](https://github.com/csound/csound/blob/6.18.0/Opcodes/filter.c). Only this parameter accepts comma-separated scalar expressions; normal literal validation remains unchanged.

### MidiService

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
Moog Filter clamps its normalized readers to 0–1 before multiplying its I-rate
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
all destinations. Initial-state seeding is unchanged. Mapped `perf_controller`
setters retain startup, final state, the preceding write and a two-sample guard
around each score note's initialization. Values/timestamps are never rounded or
approximated by this pass. Legato instances and orchestras with independent
scheduling/reinitialization retain full mapped streams. MIDI-file mode is unchanged.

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

`PerformanceCsdExportRequest.useOriginalControllerCurves` defaults to `true`.
For SCORE exports, `performance_export_splines.py` observes pad/phase/rest changes
inside the existing offline capture runtime and shares normalized Catmull–Rom
keypoints, pad lengths and occurrence schedules in bounded Csound arrays. It
reconstructs the sequencer's 168-subunit sample-and-hold clock, Python's tie-to-even
CC rounding and 0–127 clamp. Each destination must reproduce capture's changed
values and sample boundaries before substitution; ambiguous clock boundaries,
competing lanes and note-triggered `initc7` retain the existing fallback path.
No live scheduler or native performance data changes are involved.

A shared K-rate evaluator writes continuous CC state after note readers, matching
ordinary SCORE setters. A matching I-rate evaluator lets eligible mapped
`perf_controller` readers query the curve at their score onset, then applies the
original linear/logarithmic/integer/bool mapping. Six-decimal note timestamps and
ten-decimal setter ordering are preserved even within one sample. Existing
channel initialization remains authoritative before a curve's first occurrence.
Legato, independent scheduling and patch-authored channel access retain explicit
mapped writes. Curves hold their last sampled value through rests and after a
finite end; partial exports and rational track timing use the captured phase.
Instrument comments are retained verbatim. Arrays are initialized in bounded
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

- Uses `mido` when available.
- Does not require `python-rtmidi` for the base install; if the native MIDI backend is unavailable, it falls back automatically and the Rust host bridge path still works.
- Falls back to synthetic inputs when the host MIDI backend is unavailable.
- Generates stable MIDI input ids so the frontend can keep selections across backend reordering.
- Can send MIDI messages to a real output or to registered virtual sinks.
- Virtual sinks are used to deliver direct MIDI into a running `ctcsound` worker when host MIDI callbacks are enabled.

Fallback inputs are currently:

- macOS: `IAC Driver Bus 1`, `IAC Driver Bus 2`
- other fallback environments: `Virtual MIDI Input 1`, `Virtual MIDI Input 2`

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

The extracted collaborators are deliberately state-focused or calculation-only.
`SessionService` retains the shared `asyncio.Lock`, task scheduling, engine
side effects, WebSocket notifications, and event publication so those ordering
guarantees remain centralized.

### SessionEventBus

- Fan-out channel used by the session service and sequencer runtime.
- Each subscriber gets an `asyncio.Queue` with max size `100`.
- If a queue is full, the oldest event is dropped before enqueueing the new event.

## API Conventions

Performance Creator uses `GET /performances/capabilities` and bounded, read-only
`POST /performances/validate` for authored/routing validation. Preparation remains
a separate runtime operation. Performance updates may supply `expected_updated_at`;
a conditional SQL update rejects stale writes with 409 while preserving legacy
unconditional clients. `GET /sessions/{id}/sequencer/config` returns the latest
combined request and a generation token; `expected_generation` on configuration
requests protects preview preparation. Separate arpeggiator configuration invalidates
the combined snapshot. See the [Performance Creator implementation record](specifications/performance-creator-arranger/implementation-record.md)
for CLI transactions, history, exports, verification and package identity.

- REST base prefix: `/api`
- WebSocket base path: `/ws`
- Authentication: none
- Content type: JSON for almost all endpoints, except binary uploads/imports and bundle export responses
- Time values: UTC timestamps serialized by FastAPI/Pydantic
- Common error styles:
  - `404` for missing saved resources or unknown sessions/opcodes/MIDI inputs
  - `409` for runtime state conflicts such as sending MIDI to a stopped session or claiming browser-clock control when it is unavailable
  - `422` for request validation errors and compile/sequencer validation failures
  - `500` for engine startup failures or backend MIDI delivery failures

Because this is a standard FastAPI app, `/docs`, `/redoc`, and `/openapi.json` are also available unless disabled elsewhere.

## Endpoint Reference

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
| `POST` | `/api/assets/gen-audio` | raw binary body | `201` `GenAudioAssetUploadResponse` | Optional `X-File-Name` header sets the original filename. `Content-Type` is preserved in the response. Returns `400` for empty uploads, oversize uploads, or invalid filenames. |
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

Bundle behavior:

- If the export payload does not reference stored GEN/sample assets, the response is plain JSON with header `X-Orchestron-Export-Format: json`.
- If the payload references stored audio assets, the response becomes a ZIP archive with header `X-Orchestron-Export-Format: zip`.
- Archive compression and writes run in a worker thread. ZIP output spills to a temporary file above 1 MiB and streams in 64 KiB chunks; assets are copied into the archive without loading each complete file. CSD request parsing and event estimation also run in a worker thread, with the configured bundle JSON size limit.
- Patch exports place the JSON at `instrument.orch.instrument.json`.
- Performance exports place the JSON at `performance.orch.json`.
- Referenced audio files are stored under `audio/<stored_name>` inside the ZIP.
- Offline performance CSD exports reject looping playback, playback range lengths or absolute end positions above 65,536 transport steps, step note lists above 16 notes, and estimated MIDI event counts above 200,000 before export work starts. MIDI synthesis also has an event-count fuse and a 5 second wall-clock fuse.
- Offline performance CSD exports reject raw GEN01/`sfload` `samplePath` values and legacy `sfload` `filename` parameters. Only uploaded/imported assets are rewritten to archive-local references in the selected sample directory.

Import behavior:

- Native UI imports preview first, then send a commit plan with unique source and destination IDs. Library writes share one SQLite transaction; asset writes hold batch ownership and remove only newly created files on failure. Existing asset contents are never overwritten. The legacy expand endpoint still stores assets by default for CLI compatibility.
- Malformed definitions and duplicate source IDs are rejected before normalization or asset writes.
- Raw UTF-8 JSON is returned as parsed JSON.
- ZIP imports must contain exactly one JSON file at the archive root.
- Audio members must live under `audio/`.
- Referenced stored asset names are extracted from:
  - `graph.ui_layout.gen_nodes[*].sampleAsset.stored_name`
  - `graph.ui_layout.sfload_nodes[*].sampleAsset.stored_name`
  - the same structures inside `patch_definitions[*].graph`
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
| `GET` | `/api/patches` | none | `list[PatchListItem]` | Ordered by `updated_at` descending. |
| `GET` | `/api/patches/{patch_id}` | none | `PatchResponse` | `404` if the patch does not exist. |
| `PUT` | `/api/patches/{patch_id}` | `PatchUpdateRequest` | `PatchResponse` | Partial update; omitted fields keep their previous values. |
| `DELETE` | `/api/patches/{patch_id}` | none | `204` | `404` if the patch does not exist. |

#### Patch schema details

`PatchCreateRequest` and `PatchResponse` use this structure:

| Field | Meaning |
| --- | --- |
| `name` | Required patch name, max 128 chars. |
| `description` | Optional description, max 2048 chars. |
| `schema_version` | Patch schema version `1` or `2`; branching promotes to `2`, retained on later updates. |
| `graph` | `PatchGraph` payload. |

`PatchGraph` contains:

| Field | Meaning |
| --- | --- |
| `nodes` | Up to 500 `NodeInstance` entries. Node ids must be unique. |
| `connections` | Up to 2000 `Connection` entries. |
| `control_flow` | Typed If/Switch map keyed by structural node ID; ordered cases own flat nodes and managed CaseResult boundaries. |
| `ui_layout` | Arbitrary JSON used by the frontend for layout and editor-side metadata. |

See [the EN/DE/FR/ES branching format](documentation/instrument_design/control_flow.md#patchapi-format) for exact fields, ports, ownership, Silence and schema validation. Existing create/update/compile endpoints and bundle formats retain the field; no additional endpoints or storage tables are needed.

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
| `PUT` | `/api/performances/{performance_id}` | `PerformanceUpdateRequest` | `PerformanceResponse` | Partial update. |
| `DELETE` | `/api/performances/{performance_id}` | none | `204` | Removes the working copy and its versions together. |
| `POST` | `/api/performances/versions` | `VersionCreateRequest` | `201` `VersionSummary` | Captures the supplied config and current rack patch definitions. Omitting `performance_id` also creates the working copy in the same transaction. |
| `GET` | `/api/performances/{performance_id}/versions` | none | `list[VersionSummary]` | Lists labels, timestamps and parent IDs in creation order. |
| `DELETE` | `/api/performances/{performance_id}/versions/{version_id}?mode={mode}` | Expected descendant IDs as a JSON array | Removed IDs and former parent | Use `reroot` to promote children or `subtree` to remove all descendants. A changed descendant set returns 409. Both modes update the folder copy atomically. |
| `PATCH` | `/api/performances/{performance_id}/versions/{version_id}` | `VersionRenameRequest` | `VersionSummary` | Renames a checkpoint in its project and volume folder. Creation and renaming enforce project-wide uniqueness after Unicode normalization, case folding and whitespace cleanup. A duplicate returns 409 and an invalid label returns 422. |
| `POST` | `/api/performances/{performance_id}/versions/{version_id}/load` | none | `PerformanceResponse` | Reuses or restores matching patches and returns a config with their resolved IDs. |

Performances carry a volume-relative `folder` outside their musical config. Existing rows default to the library root (`""`). `GET /api/performances?folder=Live/November` lists direct members, and omitting the query returns the complete catalog. `GET /api/performances/folders` lists directories including empty ones. `POST /api/performances/folders` takes `{"folder":"Live/November"}` and creates missing directories under `projects/` alongside the catalog database.

Each subfolder's `Orchestron.projects.sqlite3` stores its working copies and complete version records. The main database retains the installation catalog and asset references. Updating a project's folder on ordinary save transfers all of its rows in one attached SQLite transaction. Subsequent checkpoints use the owner's current folder. Moving between folders preserves project and version IDs. Audio assets stay in the shared asset store. Back up the entire data volume to retain the catalog, folders and assets together.

Removing a root while keeping branches promotes its immediate children to independent roots. A supplied parent must belong to the project. Omitting the parent starts a branch at the earliest remaining root if one exists. The editor records its branch base in workspace recovery and, on ordinary Save Performance, in the working copy’s optional `config.versionBase` field. Ordinary native exports contain the open performance. `GET /api/bundles/export/project/{project_id}` reads the saved working copy and immutable versions in one SQLite snapshot. Its ZIP contains a versioned `project.orch.json` manifest, one bounded JSON config per snapshot and deduplicated `audio/` members. Import preview returns the project name and version count. `POST /api/bundles/import/project?folder=…` accepts the original ZIP, validates the tree and assets, and commits a fresh project with remapped parent and working-copy base IDs. Folder storage participates in the same transaction. A same-folder name collision adds a copy suffix.

Performance documents are intentionally loose:

- `name`
- `description`
- `config`: arbitrary JSON blob owned by the frontend/performance workflow

### MIDI

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/midi/inputs` | none | `list[MidiInputRef]` | Lists available MIDI inputs with stable ids. |
| `PUT` | `/api/midi/sessions/{session_id}/midi-input` | `BindMidiInputRequest` | `SessionInfo` | Convenience alias for the session MIDI-binding route. |

`MidiInputRef` fields:

| Field | Meaning |
| --- | --- |
| `id` | Stable backend-generated identifier. |
| `name` | Human-readable backend MIDI port name. |
| `backend` | Usually `mido` or `fallback`. |
| `selector` | Backend-specific selector, typically the input index as a string. |

`BindMidiInputRequest` is:

```json
{
  "midi_input": "mido:my-port:abc123..."
}
```

The service accepts a stable id, backend selector, or literal input name. A successful rebind clears the existing compile artifact so the session will recompile before the next start.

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
restart even if the numeric definition is otherwise identical. All types retain
note/phrase initialization, independent instance channels, and native/CSD persistence.
`update_mode` is derived from all wired destinations (including formula sources):
`live` when all accept K-rate, `init` when none do, `mixed` for both, and `unused`
without destinations. Unknown ports are conservative. Only LIVE compilation of
always-on targets promotes `live` controllers to K-rate; OFFLINE always retains
I-rate reads. The saved `iout` socket and node parameters remain unchanged.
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
The assignment MIDI channel is authoritative; continuous/channel-0 instances reject
bindings. Missing maps mean Off. Native envelope v1 and app-state v4 are unchanged.

`GET /api/sessions/{id}/performance-controllers` returns per-assignment snapshots;
GET on `/instruments/{assignment}/performance-controllers` returns one snapshot.
Snapshots contain `values`, `midi_ccs`, per-node `revisions` and `midi_revisions`.
PATCH accepts partial values/bindings and their expected revisions; binding revisions
remain stable during MIDI input so ongoing automation cannot prevent reassignment; null resets a value or
removes a mapping. A stale revision returns 409 with `detail.snapshot`. Legacy PUT
still replaces the numeric value map, preserving bindings. Session events named
`performance_controllers` carry coalesced snapshots; reconnect fetches current state.
Frontend sessions retain their workspace generation. Loading/importing a performance
invalidates the old session even when rack IDs match; the next start creates a fresh
session. Notifications from an older workspace or compiled patch are ignored.

The worker maps delivered CCs after lane gating, immediately before Csound's next
control period. Definitions and routing are cached; only bounded state/channel writes
occur in rendering. Incoming events update instance overrides and invalidate stale
GUI revisions, including repeated identical CCs. Render completion publishes changes
outside the render thread. Float uses its declared scale, Integer rounds with ties
toward positive infinity, and Bool thresholds at 64. New notes/phrases sample I-rate
channels. Offline exports add initialization-time setters before note instruments;
MIDI setter timestamps follow encoded MIDI ticks and tempo. Extra setters count
against the export budget.

#### Session lifecycle endpoints

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/sessions` | `SessionCreateRequest` | `201` `SessionCreateResponse` | Creates a new in-memory session. |
| `GET` | `/api/sessions` | none | `list[SessionInfo]` | Lists active in-memory sessions only. |
| `GET` | `/api/sessions/{session_id}` | none | `SessionInfo` | `404` if missing. |
| `POST` | `/api/sessions/{session_id}/compile` | none | `CompileResponse` | Compiles the session patches into Csound text. Returns `422` with diagnostics on compile failure. |
| `POST` | `/api/sessions/{session_id}/start` | none | `SessionActionResponse` | Auto-compiles first if needed. Returns `500` on engine startup failure. |
| `POST` | `/api/sessions/{session_id}/stop` | none | `SessionActionResponse` | Stops sequencer, closes browser-clock control, then stops the worker. |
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
- Up to 16 instrument assignments are allowed.
- MIDI channels must be unique across `instruments`.
- Every referenced patch must already exist.

Creation behavior:

- If only `patch_id` is supplied, the backend creates one instrument assignment on MIDI channel `1`.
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
- missing `outs` nodes
- invalid connections or incompatible signal types
- invalid MIDI channel assignments
- missing referenced GEN audio assets

#### Engine start and stop

Worker behavior depends on the installed runtime:

- If `ctcsound` is available, it is used as the realtime backend.
- Otherwise the backend falls back to a mock engine.
- Setting `VISUALCSOUND_FORCE_MOCK_ENGINE=1` forces the mock engine even if `ctcsound` is installed.

`POST /api/sessions/{session_id}/start`:

- compiles on demand if no compile artifact exists
- starts the Csound worker
- syncs direct MIDI sinks when supported
- marks the session as `running`

`POST /api/sessions/{session_id}/stop`:

- stops the sequencer if it exists
- closes any browser-clock controller session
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
| `all_notes_off` | `channel` | `CC 123` and `CC 120` |

Error behavior:

- `409` if the session is not running
- `404` if the bound MIDI input cannot be resolved
- `500` if MIDI sending fails in the backend

#### Browser-clock controller WebSocket

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `WS` | `/ws/sessions/{session_id}/browser-clock` | JSON control messages | JSON status messages and raw PCM render bytes | Only valid when the backend runs in `browser_clock` mode and the session is running. The browser claims controller ownership, requests render chunks, sends manual MIDI, starts/stops the sequencer, queues pads, and releases control. |

Supported message types:

- `claim_controller` opens the controller session and returns the stream configuration.
- `request_render` asks the backend to render PCM blocks and returns JSON metadata followed by the raw PCM bytes.
- `manual_midi` forwards a direct MIDI event through the browser-clock controller path.
- Server `live_input_activity` messages contain `activity`, `held`, and `reset` booleans for the browser Auto/Live/Listening policy. Selected external notes/CCs update bounded per-session note/sustain state and emit one notification per host batch. `stream_config.live_input_held` restores held-input awareness on controller claims. Host removal/replacement, device removal and MIDI rebinding clear external state; Panic clears all browser activity via `reset: true`; engine Stop clears session state. Sequencer output and manual-controller initialization do not generate external activity notifications. Browser policy/timeout live in workspace app state; effective mode and held input are never performance data. Mode transitions adjust refill targets without clearing PCM or reclaiming the controller lease.
- `lane_output` carries `request_id`, a monotonically increasing `revision`, and a complete sparse `lanes` map of `{mute, solo}` controls keyed by device ID. HTTP uses `PUT /api/sessions/{session_id}/sequencer/lane-output` with the same body minus `type`/`request_id`. Unknown lanes fail atomically (422); stale/conflicting revisions fail (409), while identical retries are idempotent. WebSocket failures use `sequencer_error` with `request_id`, without interrupting audio. Status and audible arpeggiator markers include `lane_output` with revision, controls and effective suppression.
- Runtime configuration optionally carries a `lane_output` snapshot so output controls are applied before playback starts or resumes. Older preparation snapshots cannot replace newer controls. This field is runtime-only: performance v16, app-state v2 and native envelopes do not gain fields. Source-tagged MIDI is gated at delivery, with note ownership preventing releases from suppressed attacks or shared-pitch sources from cutting other lanes. Drummer runtime IDs map to one device; arpeggiator solo dependencies preserve required inputs/processing. Gates do not change transport or authored enablement, and remain independent of the mixer. Controller mute holds the last received CC value. Engine restarts retain desired controls; New/Load/Import supplies a cleared snapshot.
- `audition` accepts the same session-only command as `POST /api/sessions/{session_id}/sequencer/audition`, plus `request_id`. `action` is `start`, `cancel`, `stop`, `return`, `preview_start`, `preview_end`, `workspace_start`, or `workspace_end`. Choose `track_ids` (one device; all drummer rows together) or `arpeggiator_id`. Start requires a compiled `sequence` of at most 256 existing pad/pause tokens. Commands run at the render boundary; launches and returns follow the next pad/rest boundary, while Stop is immediate. Seeks/loops resolve pending commands at their destination. Authored configuration stays separate; HTTP acknowledgments and audible PCM markers report `auditions`. No audition state is persisted or exported. Momentary `preview_start`/`preview_end` require `gesture_id` and monotonically increasing per-device `revision`; starts also carry compiled tokens. Start queues at the lane’s next cycle boundary when arranger playback is active; while stopped it applies at the next render block. Ending a queued preview cancels it without releasing notes. End restores previous arrangement/manual/latched-audition playback at the current clock; previously stopped lanes stay stopped. Revisions reject stale/conflicting commands (HTTP 409, request-scoped WebSocket `sequencer_error`); matching retries are idempotent. An end for a different gesture cannot stop a newer preview. Status includes `preview_gesture`/`preview_revision` while held and `preview_active` once launched. Status and audible transport deltas report `arranger_active` separately from the shared clock’s `running`; the frontend freezes its session-only arranger cursor during standalone previews/manual playback and resumes song playback from that cursor. Transport clear discards restoration state. Pending source events are removed on transitions, with ownership-aware releases protecting shared channels.
- All four device workspaces use `workspace_start`/`workspace_end` with compiled `sequence`, `gesture_id` and `revision`, targeting `track_ids` or `arpeggiator_id`. Arpeggiators support both Arranger and Live; Live starts follow its cycle/bar launch quantization when its clock is established, otherwise apply at a render block. Updates follow the workspace token boundaries using pad durations. Live output uses per-device `lane:<id>` ownership without adding it to arranger Mute/Solo routing. Held/input notes stay current across restoration; temporary audition can process input with authored enablement off. Mode/routing changes invalidate restoration. The runtime maintains a workspace layer over the previous lane state and a momentary speaker layer above it. Speaker release restores workspace phase; workspace end clears its speaker and restores the original arrangement/manual/stopped or latched-audition state. Workspace updates wait for a cycle boundary, including during standalone playback; updates made under a speaker take effect when the workspace is restored. Status adds `workspace_gesture`, `workspace_active`, `workspace_queued`, the applied `workspace_sequence`, the pending `workspace_pending_sequence` and its `workspace_revision` for boundary-queued Live launches, and audible `workspace_position` (flattened token index, null before launch or during a speaker preview). PCM-timed markers carry this position even at repeated-pad/rest boundaries; the UI maps it to occurrence ranges only when the displayed sequence matches. Workspace and speaker revisions are ordered independently, and transport clear discards both layers. Empty or over-256-token starts are rejected. Workspace drafts remain frontend editor state and never enter authored configuration.

- `sequencer_start`, `sequencer_stop`, `sequencer_rewind`, and `sequencer_forward` control the sequencer from the browser.
- `queue_pad` queues a pad switch for the active track.
- `release_controller` releases browser ownership of the controller session.

Common `409` cases:

- session not running
- browser-clock controller not ready yet
- `ctcsound` backend not available

Unexpected backend failures return `500`.

#### Session MIDI binding

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `PUT` | `/api/sessions/{session_id}/midi-input` | `BindMidiInputRequest` | `SessionInfo` | Same behavior as `/api/midi/sessions/{session_id}/midi-input`. |

Binding a new MIDI input:

- stores the resolved stable input id on the session
- updates the sequencer input if the sequencer already exists
- re-syncs any direct MIDI sink registration
- clears the compile artifact
- resets the session state to `idle` if the worker is not currently running

#### Sequencer endpoints

Physical pattern editors audition a generated take through the existing workspace command. Legacy note, drum-row and Score tracks can prepare an additional pad at index 8 when the audition schedule references that slot exclusively. The eight authored pads retain their identities. Clip editors use a temporary definition with the selected occurrence’s transposition context.

| Method | Path | Request body | Response | Notes |
| --- | --- | --- | --- | --- |
| `PUT` | `/api/sessions/{session_id}/sequencer/config` | `SessionSequencerConfigRequest` | `SessionSequencerStatus` | Replaces the active sequencer configuration. |
| `POST` | `/api/sessions/{session_id}/sequencer/device-transport` | `SessionDeviceTransportRequest` | `SessionSequencerStatus` | Plays/stops one complete device or the arranger while preserving independent manual playback. |
| `POST` | `/api/sessions/{session_id}/sequencer/start` | `SessionSequencerStartRequest` | `SessionSequencerStatus` | Starts the sequencer thread; auto-starts the session if needed. |
| `POST` | `/api/sessions/{session_id}/sequencer/stop` | none | `SessionSequencerStatus` | Stops the sequencer and sends note-off/all-notes-off cleanup. |
| `GET` | `/api/sessions/{session_id}/sequencer/status` | none | `SessionSequencerStatus` | Reads current transport and track state. |
| `POST` | `/api/sessions/{session_id}/sequencer/rewind` | none | `SessionSequencerStatus` | Moves the stopped transport backward by the runtime’s quantized seek block and returns the new status. |
| `POST` | `/api/sessions/{session_id}/sequencer/forward` | none | `SessionSequencerStatus` | Moves the stopped transport forward by the runtime’s quantized seek block and returns the new status. |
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

Validation rules:

- At least one note track or controller track is required.
- Track ids must be unique across both track lists.
- `sync_to_track_id` cannot point to the same track and must reference an existing note track.

Note-track fields include:

- `track_id`
- `midi_channel`
- `timing`
- `length_beats`
- `velocity`
- `gate_ratio`
- `sync_to_track_id`
- `active_pad`
- `queued_pad`
- `pad_loop_enabled`
- `pad_loop_repeat`
- `pad_loop_sequence`
- `enabled`
- `queued_enabled`
- `pads`

Controller-track fields include:

- `track_id`
- `controller_number`
- `timing`
- `length_beats`
- `active_pad`
- `queued_pad`
- `pad_loop_enabled`
- `pad_loop_repeat`
- `pad_loop_sequence`
- `enabled`
- `pads`
- `target_channels` (the GUI and CLI supply the controller sequencer’s selected channels explicitly)

Sequencer-specific model details:

- Note pads use up to 8 pads per track and allow pad lengths from `1..16` local meter beats.
- Controller pads also use 8 pads but allow lengths from `1..32` local meter beats.
- Pad loop sequences accept either pad indexes `0..7` or pause tokens `-1`, `-2`, `-4`, `-8`, `-16`, `-32`.
- Controller keypoints are normalized into a curve over `position` `0.0..1.0` and `value` `0..127`.
- Explicit curve endpoint values are independent. A missing start defaults to zero;
  a missing end defaults to the start value. Frontend normalization, live playback
  and MIDI/SCORE exports preserve these rules. Endpoint snapping is a drag-only
  editor aid (within 3 CC units; Shift bypasses it), never a persistence or API rule.
- Empty `target_channels` on controller tracks fall back to the session instrument MIDI channels, or channel `1` if none are available.

`SessionSequencerStartRequest`:

```json
{
  "config": { "... optional full config ..." },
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
| `running` | Whether the sequencer thread is active. |
| `timing` | Current transport timing. |
| `step_count` | Visible transport step count. |
| `current_step` | Current transport step. |
| `cycle` | Current playback cycle count. |
| `transport_subunit` | Fine-grained transport position. |
| `tracks` | Note-track runtime status list. |
| `controller_tracks` | Controller-track runtime status list. |

Track status includes pad selection, queue state, local step, active notes, controller value, pad-loop position, and enabled flags.

Preparation caches up to 512 immutable note pads and 512 controller pads per compiler
process. Note keys include the effective steps, velocity, timing, length and scale;
unused trailing steps do not affect the compiled pad. Mutable track state and pad
maps are recreated for every configuration. Only missing pads receive defaults.
Controller compilation samples ascending positions with one interpolation setup per
segment. Rendering reuses timing calculations within an event and local steps within
a pad-switch status payload. Compiler requests retain their existing process-pool
serialization.

The direct Csound binding (used by the macOS fallback) reuses its borrowed NumPy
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

All sequencer validation failures return `422`.

## WebSocket API

| Method | Path | Direction | Purpose |
| --- | --- | --- | --- |
| `WS` | `/ws/sessions/{session_id}` | bidirectional | Real-time session and sequencer events. |

### Server-to-client message shape

Every outbound event uses the `SessionEvent` envelope:

```json
{
  "session_id": "session-uuid",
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

### Event types published today

| Event type | When it is emitted | Typical payload keys |
| --- | --- | --- |
| `session_created` | After a session is created | `patch_id`, `instrument_count` |
| `compile_failed` | After compilation fails | `errors` |
| `compiled` | After compilation succeeds | `diagnostics` |
| `start_failed` | After engine startup fails | `error` |
| `started` | After a session starts | `backend`, `detail`, `midi_input`, `audio_mode` |
| `stopped` | After a session stops | `detail` |
| `panic` | After a panic request | `detail` |
| `midi_event` | After direct MIDI delivery | `type`, `channel`, `output`, plus note/velocity/controller/value when relevant |
| `midi_bound` | After MIDI input rebinding | `midi_input` |
| `session_deleted` | After teardown | none |
| `sequencer_configured` | After config update | `tempo_bpm`, `step_count`, `tracks` |
| `sequencer_started` | After sequencer start | `tempo_bpm`, `step_count` |
| `sequencer_stopped` | After sequencer stop | `cycle` |
| `sequencer_pad_queued` | After queueing a pad change | `track_id`, `pad_index` |
| `sequencer_cycle_rewound` | After transport rewind | `cycle`, `step`, `running` |
| `sequencer_cycle_forwarded` | After transport forward | `cycle`, `step`, `running` |
| `sequencer_step` | As transport advances | `step`, `next_step`, `cycle`, `track_count` |
| `sequencer_pad_switched` | When a track actually changes pad on a boundary | `track_id`, `active_pad`, `cycle` |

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

If `ctcsound` is not importable, the backend still works for API and test flows by using a mock realtime engine. That means:

- session APIs still function
- compile still returns generated `orc`/`csd`
- panic may become a no-op
- browser audio is unavailable

### Frontend disconnect handling

The backend keeps track of frontend WebSocket clients per session. This is used to avoid leaving orphaned audio sessions running after the UI disappears.

### Tests

Backend regression coverage lives primarily in:

- `backend/tests/test_api.py`
- `backend/tests/test_startup_initialization.py`
- `backend/tests/test_compiler_service.py`
- `backend/tests/test_midi_service.py`
- `backend/tests/test_csound_worker.py`

Those tests are the best executable reference for edge cases not obvious from the route signatures alone.

### Performance controller channel selections

Performance config version 13 adds `targetChannels` to manual MIDI controllers and controller sequencers. Frontend and CLI snapshot normalization accepts versions 1–16 and defaults missing selections to channels 1–16. App-state version 2 and native bundle-envelope version 1 are unchanged.

Manual lanes in `PerformanceCsdExportRequest.midiControllers` accept `targetChannels`: a nonempty list of integer channels 1–16, defaulting to all 16 when omitted. Entries are deduplicated and sorted. Both CSD modes seed values per `(channel, controllerNumber)`; later enabled lanes override only matching pairs. Controller sequencers use the existing `target_channels` runtime field; omitted/empty direct runtime requests retain the existing session-channel fallback.

### Internal Master (performance config v14)

`$master` is a reserved mixer endpoint with fixed `left`/`right` inputs and `$direct.left`/`$direct.right` outputs for strip/insert routing. The compiler emits its body internally. It is excluded from patch storage and the 64 user-instrument quota; mixer state allows one additional strip. Frontend and CLI write performance v30 for clip model v6, v29 for DX7 cartridges, v28 for clip model v5, v27 for sample maps, v26 for fixed repetition references, v25 for clip transposition, v24 for instrument automation, v23 for other clips, otherwise v22. Readers accept v1–30. App state uses v12/v11/v10/v9/v8/v7/v6/v5/v4 respectively and reads v1–12.

Clip model v6 supports an independent `mode` on each pattern, group or supergroup reference. In a Once window, the outermost looped placement on the final child path fills the available time. Whole-window loops retain their pass sequence. Runtime schedule v3 stores the scoped source boundary in `loop_start` ticks, so seeking through a long tail takes the same work as seeking through one repetition. Scoped repetitions retain the pitch from their enclosing pass.

Clip model v5 uses `windowGroupId` to show adjoining source windows as one arranger clip when they have independent crops or loops. A gap inside the merge has an explicit rest. `continuityId` identifies halves of a cut. Frontend and CLI schedule builders coalesce adjacent halves only when the source offset continues and the resolved pads, durations, loop mode and transposition agree. The resulting live, MIDI and SCORE schedules use the existing runtime format.

Saved performance/app-state read and write boundaries and native import/export normalize designated legacy Masters through `master_migration`. SQLite startup invokes the same backed-up, idempotent cleanup exposed by `backend.tools.migrate_internal_master`. `POST /api/performances/repair-master` accepts `{config: ...}` and returns a converted config without saving it; it only replaces missing Masters with compatible stereo port mappings. See [migration and repair](documentation/performance/audio_mixer_and_routing.md#upgrading-existing-masters).

### Arpeggiator runtime (performance config v15)

`PerformanceMidiRouter` merges timestamped MIDI input, transport changes, musical pad boundaries, and owned note attacks/releases on the audio sample timeline. Beat positions use fractions. `SessionArpeggiatorConfig.pads` contains eight `ArpeggiatorPadConfig` variations; the inherited flat musical fields remain accepted from earlier API clients. Source context accompanies sequencer/keyboard input for optional scale handling.

`arranger_active` in sequencer start/status is independent of generic `running`. `PUT /api/sessions/{id}/sequencer/arranger` changes arranger intent without stopping independently running sequencers. `POST /api/sessions/{id}/arpeggiators/{arp}/command` accepts `launch` (with `pad_index`), `cancel`, `arrangement`, and `clear`. Commands and validated/coalesced musical configurations apply at render boundaries; generation checks invalidate superseded updates.

Status reports playing/queued pads, manual takeover, phrase cycle/step, held and sounding pitches, effective scale and preview. These are runtime data, not configuration. Native/app-state/performance migration is in `arpeggiator_migration.py`; frontend and standalone CLI normalize matching camelCase v15 data. See [arpeggiators](documentation/performance/arpeggiators.md) for musical behavior and migration defaults.

### Per-note timing (performance config v16)

Melodic steps and drummer cells save `timingOffsetPercent`; the session API accepts strict integer `timing_offset_percent` in −50..50, default 0. The shared note scheduler shifts attacks and owned releases in transport subunits. It retains HOLD length, clips against the next attack, and anticipates early first steps only on confirmed same-pad repeats. Fresh starts and different-pad launches clamp the first attack to the boundary. Later logical steps win equal-time collisions. Live edits preserve transport and do not replay consumed note occurrences. MIDI/SCORE offline capture shares the event path. Arpeggiator migration must not downgrade v16 snapshots.

### Independent device transport

Optional performance/app-state `sequencer.arrangerSongLoopEnabled` defaults to false in the frontend. The frontend maps whole-song looping to the existing finite `playback_start_step`, `playback_end_step` and `playback_loop` configuration; a marked range takes precedence and loops regardless of this flag. Live toggles preserve the current song position. Storage and native bundles retain the field without a version change, and CSD exports remain finite.

`device_transport` on the browser-clock WebSocket and the matching HTTP route accept `action: play|stop`, exactly one of `arranger: true`, `track_ids` (one device, all drummer rows), or `arpeggiator_id`, plus optional `config`, `pad_index` and `position_step`. Configuration preparation and the command apply atomically at a render boundary. Stop invalidates pending commands for its target; arranger commands invalidate all older device starts. Failed preparation retains the previous runtime. Clients serialize starts for different devices and ignore superseded responses.

Arranger Stop accepts an optional `reset_position_subunit` on either transport. The renderer sets the stopped song cursor at the same boundary as source cancellation, so subsequent PCM markers report the reset position. Pause omits the field to hold the current cursor. Independent Manual devices keep their phase.

This command opts the session into a monotonic shared sequencer clock with a separate arrangement-position mapping. First independent Arrangement Play starts at the marked loop start or supplied stopped song cursor; subsequent devices join its position. Manual Play uses the explicitly selected pad. Arranger Play starts Arrangement sources and retains independent Manual pads; arranger Stop ends Arrangement sources and temporary playback. Song seeks, loops and finite endings affect Arrangement sources only. Live arpeggiators retain their independent clock and input behavior.

Sequencer status and sequencer PCM markers carry a session-local `source_transport_revision`. An applied device or arranger transport command advances it, as does a full sequencer stop in independent playback. After the browser accepts a new revision, older sequencer markers or replies from that session cannot restore a finished preview or change the device’s launch state. Arpeggiator markers follow their own clock.

Status and PCM markers add `independent_sources`, `arrangement_running` and `arrangement_transport_subunit`; `arranger_active` continues to describe the global arranger control. `transport_subunit` is the shared clock. Device `runtime_pad_start_subunit` is a signed phase anchor in that clock (it can precede zero when joining partway through a song pad). The GUI keeps a separate stopped arranger cursor. Playback intent, pad overrides and clock mappings are session-only; authored configuration, performance v16, exports and legacy transport clients retain their contracts.

### Arranger history metadata

Performance config v16 and app-state v2 optionally include `arrangerHistory` (metadata version 1): up to 25 arranger transactions, a cursor, and dependencies for safe restoration. Storage, migrations, native bundles and CLI normalization preserve it. The frontend validates metadata against authored lanes on load and invalidates conflicting history after external edits; invalid metadata does not prevent musical data from loading. History never enters runtime configuration or audio preparation signatures. Existing persisted JSON limits include history.

### Meter timing (performance v17, app state v3)

Global BPM is quarter-note based. `SessionSequencerTimingConfig.beat_unit` defaults to `quarter` for old API clients; current frontend/CLI requests explicitly send `meter`. In meter mode the local beat is `4 / meter_denominator` quarters. Subdivisions are 1, 2, 3, 4, 6, 8; all pads must satisfy `length_beats * steps_per_beat <= 128`, including inactive pads. Melodic/drum lengths are 1–16, controller lengths 1–32. Arpeggiator authoring is unchanged.

The shared clock uses 20,160 integer subunits/quarter, eight transport steps/quarter, and 2,520 subunits/transport step. All supported local steps and speed ratios divide exactly, including /8 triplets. Controller sampling quantum is 168 subunits, preserving its former sampling frequency. Browser audible markers, arpeggiator integration and both CSD exports use this same clock. Offset rounding differs from the old clock by at most its previous precision.

`sequencer_timing_migration.py` runs once before normalization for performance v1–16 and app state v1–2. Legacy /8 melodic/drum/controller lengths double and subdivision halves, including rests, nested definitions, workspace drafts, and arranger history basis/before/after data. Arrays and ratios stay intact; derived step counts and compiled sequences are rebuilt by readers. History basis includes the meter denominator, defaulting to 4 for older metadata. Fixtures in `backend/tests/fixtures/sequencers/timing_migration.json` define matching frontend/backend/standalone CLI conversion. Native bundle envelope versions do not change.

### Session lifecycle ownership

Compile, Start, Stop, and Delete serialize through each session's lifecycle lock. Compiling a running engine returns `409`; live configuration edits retain their existing preparation path. A reconnect is checked again after acquiring lifecycle ownership, and a deleting session rejects new controller claims. Engine Start/Stop share render ownership with `performKsmps`, including cleanup after a failed render.


### Drummer ratchets (performance v18)

Drummer cells persist `ratchets` (integer 1–8, default 1) and nullable `ratchetEndVelocity` (0–127, default null). The shared session step API uses strict `ratchets` and `ratchet_end_velocity`; frontend and standalone CLI conversion preserve both. Missing fields retain single-hit playback. App state is v4 and native envelopes v1; the meter migration still runs only below performance v17 / app state v3.

Preparation caches rational, absolute strike offsets and linearly interpolated velocities. A started roll snapshots its strikes, pitch and timing; later count/ramp/timing edits apply to its next occurrence. Zero-velocity strikes release their predecessor without emitting a note-on. Owned releases precede retriggers; later logical cells cancel unfinished rolls. Fresh/different-pad launches clamp the first roll as a group, while confirmed same-pad repeats permit anticipation and late tails. Stops, seeks, different pads, arrangement rests, removals and finite ends clear pending rolls. The existing source contexts retain lane mute/solo ownership and independent-device behavior. MIDI and SCORE capture use the same scheduler; export estimates include repeated strikes and downstream arpeggiator activity.

### Melodic strumming (performance v19)

Melodic steps persist `strumDirection` (`off`/`up`/`down`, default `off`) and `strumSpreadPercent` (strict integer 0–100, default 0); the session API uses snake_case names. Preparation caches pitch-ordered attacks at `round(step_span * spread * index / (100 * (note_count - 1)))`, using rational absolute positions on the shared musical clock. Off, 0% and single notes keep simultaneous playback. Timing shifts the complete gesture. At 100% the last attack is one local grid step after its first, regardless of empty following steps.

`sequencer_strum.py` owns pending attacks and per-pitch releases. Each note preserves the original chord/HOLD duration, shifting its release by the same amount as its attack. Retriggering a pitch replaces its release record; at coincident attacks the later logical step wins for that pitch only. Started gestures snapshot their notes, direction, spacing and timing; live HOLD changes still refresh releases. Same-pad repeats remap owned tails; stop, seek, pad changes, arrangement rests, removal and finite endings cancel them. Source-tagged scheduling preserves mute/solo and independent Manual pads. Both Python and Cython kernels, browser-clock rendering, MIDI capture and SCORE capture use this implementation.

The API rejects active strumming combined with ratchets anywhere in the same track; the melodic GUI does not expose ratchets. Export estimates bound individual attacks and overlapping arpeggiator input, retaining retrigger counts for bypass. Frontend and standalone CLI write v22/read v1–22; app-state v4 and native envelope v1 preserve these fields. Inactive fields, hidden steps and pad/step copies retain settings; clearing resets them. CLI normalization validates/preserves fields and maps them to runtime requests. Author with `edit strum list|set|reset`, score `step_strum` lists, or inline event/progression fields; partial CLI edits preserve omitted settings, reset restores off/0, and invalid edits leave the staged file unchanged. See [CLI strumming](integrations/skills/orchestron-performance-creator/references/step_strum.md).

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


### Controller step mode (performance v20)

Controller tracks accept `controller_mode: "curve" | "step"` (default `curve`) and `reset_value` (strict integer 0–127, default 0). Pads accept `steps`, at most 128 strict integers 0–127 or null. Missing cells are empty; only the active length is compiled. Frontend `controllerMode`/`resetValue` and 128-cell pad `steps` survive native bundles, app-state v4, performance v22 and CLI runtime conversion. Legacy performances load as curves. Curve and step datasets coexist; clear targets only the active mode, and shorter lengths retain hidden cells.

Step events use exact rational local-step offsets without interpolation, implicit zero events, or value deduplication. A runtime occurrence guard survives configuration edits and prevents replay at the current timestamp. Reset initialization precedes step and note events. Start, stop, finite endings, removals, running seeks and preview transitions reset only the chosen CC/channel pairs; stopped seeks do not send. Ordinary loops, pad changes and rests hold the last value. Independent Manual pads retain phase and state through arranger controls. Mute/solo applies through normal MIDI source tagging. Routing edits clean up departing pairs and initialize arriving pairs; unchanged pairs retain their value. Reset-value edits apply at the next reset. Both CSD modes share this scheduler and estimates include repeated values plus lifecycle resets. The compiler caches up to 512 immutable step pads in addition to its existing curve cache.

See [controller workflow](documentation/performance/controller_sequencers.md) for editing and reset examples.

### Score Sequencers (performance v21, app state v4)

Authored `sequencer.scoreTracks` and session `score_tracks` are separate from step
arrays. Notes have stable per-pad IDs, MIDI pitch/velocity and integer
`start_ticks`/`duration_ticks` at 20,160 ticks per quarter before rational speed
conversion. Eight pads retain independent notes, theory and 1–8,192 local-beat
lengths. Session and persisted validators enforce 16 tracks, 10,000 notes per pad
and 50,000 per performance, including hidden notes. Existing JSON/export budgets
also apply. Old supported documents receive an empty score collection; writers
emit v22/v4 and native envelopes remain v1. The standalone CLI's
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


### Clip arranger development preview (performance v23, app state v5)

`sequencer.clipArrangement` version 1 is authoritative for fixed clip windows, independent content duration and reusable pattern/group/supergroup definitions. Existing device records retain lane-wide settings. Legacy pads remain compatibility shadows; new-format runtime compilation projects definitions into up to 512 slots and attaches bounded `clip_schedule` spans. Do not normalize these projected slots back to eight pads.

Drummer runtime IDs use `drumrow:<device-id>:<row-id>`. The row ID is the complete suffix after the second colon and can itself contain colons (including CLI-generated custom-key rows). Clip/audition schedule attachment, status aggregation, device transport, lane-count validation and mute/solo grouping must preserve that suffix and resolve all rows to the same device.

Auditions in every clip model use exact session-only schedules. Runtime slots 512–1023 are reserved for audition payloads; normal song schedules and persisted lanes retain the 512-definition limit. Extra runtime slots must be referenced by an audition schedule or be the single final `live_preview_pad` for a held physical pad. The song schedule cannot use either. A momentary speaker can address the prepared physical slot while a clip draft retains its own audition schedule. A held speaker tracks the original Manual launch deadline, including Score bar launches, and restores the due pad at the elapsed phase. Legacy token requests retain their existing limits; `clip_context` permits selection tokens for the reserved slots. The frontend validates temporary definition headroom only for the auditioned lane and discards unrelated staged additions before projection.

The frontend and standalone CLI compile the same integer 20,160-quarter-tick schedule contract; backend `clip_validation.py` validates authored persistence, and `clip_arrangement.py` validates/prepares the runtime schedule. `clip_playback.py` applies crop/gap/offset boundaries in the existing sequencer runtime. Live and offline exports use the same musical engines; long loops are resolved lazily. Clip-aware editor workspace auditions survive song start/stop/seek, while legacy audition behavior stays unchanged.

Silent clip gaps retain a fixed source origin. Beyond a finite schedule's end, the prepared position has no next boundary (`None`); cyclic lanes still schedule their next cycle. This applies to note, score, controller and arpeggiator sources. A standalone audition or manual source can keep the shared clock running beyond the song without inactive clips generating per-tick pad-switch markers or starving browser-clock refills.

The rollout flag controls new creation and explicit migration, not the ability to read saved v23 data. New data always opens in the compatible clip path. Original configurations are downloaded before conversion; unsupported independent/manual sources and multiple keyboards retain the compatibility view. Session drafts, audition state and input ownership never enter authored exports. Legacy CLI pad mutations reject new-format clip performances instead of changing unused shadow pads.

See the [implementation record](specifications/redesign-arranger/implementation-record.md) for exact limits, source seams, tests, intentional preview limitations and outstanding release gates. Version references in earlier feature histories describe the format in which those features originally shipped.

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
