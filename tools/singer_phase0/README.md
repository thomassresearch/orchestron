# Singer phase 0 CPU proof

This disposable harness exercises the [feasibility plan](../../specifications/singer/implementation-plan.md). No app data, host MIDI device, GPU, product route or library patch is required. The probe is a single-client benchmark with a fixed fixture vocabulary. Do not deploy it as a service.

## Reproduce on Apple Silicon

Run from the repository root. Use a clean checkout, Docker Desktop, the normal Orchestron development dependencies, local Chrome and Node. Reserve at least 12 Docker CPUs for the matched pair if reproducing the recorded load. Leave `ARCH` and `THREADS` unset for the primary run. Default projects `singer-phase0` and `singer-backing` and loopback ports 18871 and 18872 must be free. Use a fresh `output/singer-phase0` directory for each run.

1. Review the [CHiAKi terms](https://chiaki.ch/en/character/chiaki#chiaki-terms). Attribution is **Vocal: CHiAKi (DiffSinger)** v1.8.1. Use the original `Chiaki.zip` and two German pronunciation archives in `tools/chiaki/output/`. If missing, run `.venv/bin/python tools/chiaki/fetch_voice.py` after reviewing the upstream terms. The installer checks the pinned SHA-256 values before extracting into a dedicated Docker volume.
2. Prepare the images. Use the repository's existing local app image if built from compatible sources. The Singer build context contains only this proof. The backend reads its own versioned `realtime_4` benchmark from the app image. The client and server share a socket, with no published Singer port.

```sh
npm --prefix frontend ci
sh tools/singer_phase0/assets.sh
docker build -t visualcsound-browser-clock:local .
docker build --platform linux/arm64 -t orchestron-singer-probe:arm64 tools/singer_phase0
docker build --platform linux/amd64 -t orchestron-singer-probe:amd64 tools/singer_phase0
```

3. Run tests, then measure. The baseline consumes several minutes. Each browser condition consumes ten minutes of audio per renderer, concurrently. Avoid background builds during timing. Use the same backing settings for every condition. Only the backing adapters expose ephemeral test servers on loopback. Chrome runs headless with the output gain muted after the worklet.

```sh
.venv/bin/python -B tools/singer_phase0/test_probe.py
sh tools/singer_phase0/measure.sh baseline
docker run --rm --network none -e PYTHONPATH=/app \
  -v "$PWD/tools/singer_phase0:/proof:ro" -v "$PWD/output/singer-phase0:/results:ro" \
  visualcsound-browser-clock:local .venv/bin/python /proof/reader.py /results/take.f32 \
  > output/singer-phase0/reader.json
for stage in loaded prepared limited backing idle cold amd64
do
  sh tools/singer_phase0/measure.sh "$stage" || exit 1
done
docker compose -f tools/singer_phase0/compose.yaml up -d --force-recreate singer
docker compose -f tools/singer_phase0/compose.yaml run --rm -T client bench en 0 > output/singer-phase0/isolated-lengths-en.jsonl
.venv/bin/python tools/singer_phase0/report.py output/singer-phase0 > output/singer-phase0/summary.json
sh tools/singer_phase0/measure.sh cleanup
```

The fake-service test needs NumPy and local Unix sockets only. For deterministic reader testing without models, run the `reader.py` Docker command without `/results/take.f32`. The two dedicated Compose projects can be stopped with the cleanup command after an interruption. Their data volumes are deliberately preserved. The AMD64 step is a separate portability check under emulation on this Mac.

## What is measured

- `probe.py` reuses the existing standalone inference modules read-only. Each language switches to a fresh set of eight sessions. Every measured request reruns pronunciation, inference and 44.1→48 kHz resampling. A centered dual-mono take travels as little-endian float32 stereo. The client checks the hash, length, finite samples and nonzero peak. Cancellation closes the socket and is observed at the next model boundary. All request times in the JSONL are seconds. The server uses process CPU seconds and Linux peak RSS in KiB. Cold refers to model sessions, with a potentially warm OS file cache.
- `reader.py` compares two sources through the same finite Csound host input. A whole-file float buffer and four shared pages feed the input working buffer before each k-period. The producer owns the file, separate sequence counters publish and release complete pages. The test cuts and seeks at nonaligned positions and also renders an identical trimmed interval from a moved CSD. A forced one-frame page miss after the producer exits checks that stale audio is never replayed.
- `backing.py` runs the production sequencer, router and real Csound worker against the existing mixer workload. A separate finite Csound reader supplies the prepared voice, summed at 0.3 after the backing render. This isolates the transport cost without changing any app graph. The local adapter serializes refills. The browser runs the repository’s actual worker and worklet. `trial.js` reads their shared counters.
- `measure.sh` captures raw trials and `report.py` verifies the two renderer selections, minimum consumed frames, mixer output, and overlap with inference. Distributions use fixed samples, with extra requests only to keep contention active. Inspect underruns and page misses even when the commands succeed. Do not treat the two concurrently running backing mixes as a controlled comparison of the renderers.

## Diagnose refill delays

See the [phase 0 investigation](../../specifications/singer/underruns.md). Start after `assets.sh` and the arm64 baseline have prepared the web assets, images, bank and `take.f32`. The current adapter extends the sequencer end through the entire test. `REPLAY_ORIGINAL=1` in the trace overlay reproduces the historical 312.5-second backing cutoff for diagnosis. Leave it unset for qualification. If comparing to an older build, set `PHASE0_BACKING_IMAGE` to its local tag. Use a new output directory for each series.

`TRACE_DIR` activates the diagnostic overlay. It must be an absolute path under a directory shared with Docker Desktop. Run conditions **sequentially** because each starts the same two dedicated Csound services. The complete sequence takes over two hours. Each arm includes simultaneous single and parallel playback. The paused arm freezes the warm process with Docker while keeping the model memory resident. The resident arm leaves it idle and plays the prepared take.

```sh
set -eu
proof=tools/singer_phase0
root="$PWD/output/singer-phase0/traces"
run_trace() {
    TRACE_DIR="$root/$1" TRIAL_SECONDS="${3:-600}" STALL_MS="${4:-0}" \
      LOW_MS="${5:-0}" REPLAY_ORIGINAL="${6:-0}" sh "$proof/measure.sh" "$2"
}

# 15-second causal controls. Delay pull 97 exactly once in each adapter.
run_trace inject backing 15 250 0 1
run_trace protected backing 15 250 300 1

# Historical playback limit, with tracing.
for arm in idle backing paused prepared loaded limited
do
    run_trace "$arm" "$arm" 600 0 0 1
done

# Sustained backing. Only the steady watermarks change with LOW_MS.
run_trace steady-idle idle
for arm in idle backing prepared resident loaded limited
do
    run_trace "buffer-$arm" "$arm" 600 0 300
done
run_trace steady-backing backing
sh "$proof/measure.sh" cleanup
.venv/bin/python -B "$proof/test_trace.py"
.venv/bin/python -B "$proof/trace_report.py" "$root"/*/ > "$root/underruns.json"
```

The report accepts one or more trial directories. Use the names above for the two short controls. Ordinary runs require ten minutes of consumed frames per renderer. The report verifies the common fixture hash, per-second backing peaks on extended runs, ordered 3,072-frame deliveries, all worklet losses, and concurrent inference coverage. It retains the slowest completed render after the first, every lossy or delayed delivery, timer gaps, per-minute averages, CPU counters, provider checks and timing distributions. Full per-pull arrays stay in the local output tree. No trace overlay or worker wrapper is required for ordinary trials.

- `*-client.json` has two groups of four values per request. Each group holds epoch milliseconds, read frames, written frames and the cumulative worklet counter. The first is sampled on WebSocket send and the second just after the production worker publishes PCM. A final outstanding reply can have an empty second group. A negative `sent_after_previous_ms` means a request was already in flight when the previous chunk arrived.
- `*-server.json` contains adapter receive, owner start and finish times, owner-thread CPU and Linux runnable wait in milliseconds, major faults, involuntary and voluntary context switches, frames, injected delay and WebSocket send completion. The final send may be incomplete when the browser disconnects. Parallel owner CPU excludes child workers. The regular refill percentiles exclude any deliberate sleep. Trace render intervals include it.
- Independent timers in Node and a separate interpreter in each backing container record tick intervals of at least 30 ms at a 10 ms cadence. Container counters report cgroup deltas. Singer status snapshots bracket playback and include the two status requests. Loss reconstruction uses the browser clock and counters. Cross-system timestamps indicate approximate coincidence only. Avoid subtracting guest timestamps from browser timestamps for one-way latency.
