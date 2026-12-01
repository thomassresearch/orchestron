# Adaptive rendering on DX7 UDO

The [benchmark](../../backend/tools/benchmark_threaded_dx7.py) runs the saved **DX7 UDO** performance three ways in one OS process. A single Csound instance renders the canonical orchestra. The serial mode renders six independent upstream Csound instances and their shared downstream mix on one thread. Adaptive mode starts with the same seven instances on one thread. The six branches come from the startup planner and include the five DX7s and the drumkit. The channel 5 chorus stays with its source.

## Original two-CPU experiment

In the first prototype the helper slept until the 95th-percentile render time reaches 4.00 ms in two consecutive windows of 24 batches. Those windows cover 256 ms of audio at 48 kHz. At the following batch boundary, the helper started rendering the existing channel 6 keyboard instance. The main thread renders the other five branches, waits for the helper and renders the mix in its original order. Bus buffers stay in the process. The held voice, its operator phases and its envelopes stay in the same Csound instance throughout. That experiment allowed one promotion per run and fixed the candidate to the live keyboard. The current prototype selects branches by measured cost. See [startup placement from planner weights](#startup-placement-from-planner-weights).

### Measurement

The Linux serving image ran double-precision Csound 6.18 with two allowed logical CPUs. The render thread used CPU 0 and the prestarted helper used CPU 1. Each batch rendered sixteen `ksmps=16` control blocks, giving a **5.333 ms budget** for 256 stereo frames. Timings cover event delivery into the native loops, synthesis, bus transfers, meters, output conversion and, when active, helper dispatch and synchronization. Input projection, startup, pressure calculation, reference capture and browser playback are outside the timer.

Each workload used three fresh processes per mode. Mode order rotated across repetitions. The light workload held the entire rack idle for eight seconds, then played one keyboard note for eight seconds. The two arrangement workloads replayed the same 258 sequenced MIDI messages. An extra keyboard note (MIDI 43) stayed held from 0 to 16 seconds. From 8 to 16 seconds, live chords on the same channel changed every half second. Each render continued through 18 seconds to capture the releases.

| Light workload | Combined median | Serial median | Adaptive median |
| --- | ---: | ---: | ---: |
| Rack idle | 0.332 ms | 0.333 ms | 0.337 ms |
| One held note | 0.467 ms | 0.474 ms | 0.475 ms |

The helper stayed parked in all three light runs. All three modes met every deadline in the measured light intervals. The idle statistics exclude the first 48 batches of each process. The one-note statistics include the attack. On this rack the extra cost of keeping seven serial instances ready was 0.007 ms at the one-note median.

The live interval contributed 4,500 batches per row. Times below are wall-clock milliseconds.

| Live chord | Mode | Median | p95 | p99 | Batches over 5.333 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 4 notes | Combined orchestra | 7.02 | 12.07 | 14.55 | 4,277 (95.0%) |
| 4 notes | Serial instances | 5.87 | 10.09 | 13.55 | 3,672 (81.6%) |
| 4 notes | Adaptive helper | 3.38 | 8.18 | 10.77 | 781 (17.4%) |
| 8 notes | Combined orchestra | 6.93 | 10.26 | 16.85 | 4,425 (98.3%) |
| 8 notes | Serial instances | 5.71 | 6.72 | 8.78 | 3,790 (84.2%) |
| 8 notes | Adaptive helper | 3.27 | 3.93 | 5.90 | 59 (1.3%) |

Four-note adaptive deadline misses were 51.1%, 0.3% and 0.7% across the three fresh starts. The eight-note results ranged from 1.0% to 1.9%. The first four-note trial also had the slowest median in both comparison modes. The workload ordering and run-to-run variation limit comparisons between chord sizes. Each late batch measures pressure on the renderer. The offline experiment measured render time. The subsequent browser experiment measured underruns at playback.

### Audio at the handoff

Each 18-second render produced 864,000 stereo frames. Comparing the float64 bit patterns against the combined orchestra gave zero differing samples across both chord workloads and all repetitions, including attacks, retriggers and releases. The float32 PCM stream also had the same SHA-256 digest in all nine runs of each workload.

| Added chord | Helper starts in seconds of audio, by trial | Float32 PCM SHA-256 |
| --- | --- | --- |
| 4 notes | 2.816, 8.704, 8.704 | `1211b8dda9d2ed72aa4cad2e0cdf079d5294ebeb67d5e223a059b35c612726b8` |
| 8 notes | 8.192, 8.192, 8.192 | `5d8289a413369b75042dca70aea6a9b5fe4f0f1e766dff99344ca17b011ba1b5` |

In five of the six switches a live chord was already sounding. In two additional combined-orchestra renders we removed only the sustained MIDI 43 note. This changed all 256 stereo frames of the preceding batch and all 256 of the following batch at every measured switch. The separate render calls on the two threads overlapped in 11,776 of the 11,850 batches scheduled after a handoff.

## Multi-helper browser qualification

The first multi-helper experiment started every independent branch on the main thread. The benchmark retains that starting condition as `adaptive-cold`. After two consecutive 128 ms windows whose p95 render time reaches 75% of the 5.333 ms budget, it evaluates moving each remaining branch to an idle helper. It uses the per-branch timings of those same 48 batches and keeps simultaneous attacks together in the calculation. For each candidate it predicts the p95 of the longest concurrent path plus the shared mix. A move must shorten this by more than the measured median coordination overhead. The scheduler makes at most one move per decision, then requires two fresh high-load windows for another promotion.

The ceiling counts the main render thread and all active helpers. It uses the smallest of the requested limit, 12, and the whole CPUs available under process affinity, effective cpuset and cgroup quota. Fractional capacity below one CPU or an unknown capacity permits just the main thread. On this rack the six upstream branches give a second ceiling of six concurrent render threads. The mixer runs on the main thread after joining all helpers. The prototype keeps every Csound instance in one process. Helper assignments last for the run.

The [browser adapter](../../backend/tools/benchmark_dx7_browser.py) synthesizes on demand for the application's unmodified PCM WebSocket worker, shared ring and AudioWorklet. Each fresh trial uses a 48 kHz AudioContext in local Live mode (90/180 ms steady and 180/320 ms startup watermarks). A downstream worklet records the consumed stereo samples and reads the production underrun and overrun counters at 8, 16 and 18 seconds of consumed music. One underrun is one partially or fully starved callback. A silent gap contributes to the missing-frame count. The PCM hash covers the actual score frames consumed by the browser. The tap leaves the physical output silent. The combined-orchestra comparison runs after playback.

### Matched browser trials

Headless Chrome 158.0.8127.90 played two passes of each workload on the same host with 12 effective render CPUs available to the Linux container. Each pass created a fresh AudioContext and new Csound instances. Mode order was reversed on the second pass. Live-chord render times below pool 3,000 batches per row and include the scheduler's timing and decision work. The two underrun counts in each cell are separate passes. They count 128-frame worklet callbacks up to the quantum crossing each musical boundary.

| Keyboard chord | Render mode | Active helpers | Median batch | p95 batch | Underruns during chords | Underruns in full 18 s |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 4 notes | Combined | 0 | 7.12 ms | 8.33 ms | 970 / 1,036 | 1,020 / 1,140 |
| 4 notes | One helper allowed | 1 | 3.86 ms | 5.92 ms | 0 / 58 | 0 / 58 |
| 4 notes | Adaptive | 2 | 3.53 ms | 4.29 ms | 0 / 0 | 0 / 0 |
| 8 notes | Combined | 0 | 7.24 ms | 8.58 ms | 1,022 / 1,274 | 1,072 / 1,378 |
| 8 notes | One helper allowed | 1 | 3.44 ms | 4.33 ms | 40 / 0 | 40 / 0 |
| 8 notes | Adaptive | 2 | 3.48 ms | 4.38 ms | 0 / 0 | 0 / 26 |

All four unrestricted runs selected the sequenced DX7 on channel 1 and the keyboard DX7 on channel 6. The four-note first pass chose channel 1 first, and the other three runs chose the keyboard first. The second promotion happened between 8.960 and 11.648 seconds. With eight notes, the pooled p95 was similar with one and two helpers. The second eight-note adaptive pass had ten underrun callbacks before the chord passage and sixteen during release, totaling 3,264 missing frames (68 ms). All twelve trials had zero ring overruns.

All twelve native float64 captures matched their full combined-orchestra reference by bit pattern. For each chord size the 864,000 consumed stereo float32 frames also reproduced the canonical digest in the handoff table above. Runs with underruns had additional silent frames in wall-clock playback, counted independently. Offline controls kept the light workload and the explicit one-lane replay on one render thread. A container with four CPU IDs in its affinity mask, a 1.5-CPU quota and a request for 99 workers also used one thread. The placement regression covers a 32-CPU host, where the ceiling is 12.

### Keyboard events sent during playback

Four additional trials sent the key presses and releases through the production browser worker and its MIDI WebSocket while the arrangement played. The adapter sealed each received message into the first available synthesis batch. After the browser consumed all 864,000 score frames, a fresh combined orchestra replayed the recorded deliveries at their exact sample positions. This includes the held anchor note and attack/release overlap across helper activation.

| Live keys | Pass | MIDI messages | Promoted channels in order (seconds of music) | Chord underrun callbacks | Whole-run missing frames |
| ---: | ---: | ---: | --- | ---: | ---: |
| 4 | 1 | 128 | ch 6 (8.832 s), ch 1 (11.648 s) | 0 | 0 |
| 4 | 2 | 128 | ch 6 (8.832 s) | 0 | 0 |
| 8 | 1 | 256 | ch 6 (8.320 s), ch 1 (8.832 s) | 20 | 2,560 |
| 8 | 2 | 256 | ch 6 (8.320 s), ch 1 (8.704 s) | 0 | 0 |

Every native stereo sample matched the canonical replay by bit pattern. Every worklet PCM digest matched its replay as well. Receipt times varied between keyboard runs, so each has its own reference. The missing-frame and underrun counters include any silence inserted while waiting for the next samples. These trials used scripted browser key events on this host. Physical MIDI devices and speaker latency were outside the measurement.

## Startup placement from planner weights

The default adaptive mode now starts rendering on two or more helpers when branch independence and CPU capacity permit. The [scheduler](../../backend/tools/dx7_adaptive_workers.py) asks the existing [partition planner](../../backend/app/services/render_partition_plan.py) for layouts at different worker counts. Each compiled branch carries the sum of its original stage weights, including the program-specific four-note DX7 attack estimate, private effects and routing. These are relative work estimates. The common downstream mix runs after the join in every candidate.

The startup policy chooses the smallest layout that captures at least 90% of the best estimated reduction in peak upstream work, measured from a serial start. It leaves at least one eligible lane available for a later split whenever the two-helper minimum permits. If that reserve puts 90% out of reach, it uses the best estimate achievable with the reserve. One available CPU runs everything on the main thread. Two available CPUs allow one helper. The existing CPU quota, affinity and 12-thread ceilings apply.

For the saved rack, serial upstream work totals 1,346 units. Both four lanes and full spreading reach a peak of 352 units. Three lanes peak at 500 and capture 85.1% of the maximum estimated saving. The default uses four lanes. This puts the live keyboard on its own helper before its first note.

| Initial thread | MIDI channels | Branch weights | Total |
| --- | --- | --- | ---: |
| Main | 1 (sequenced DX7) and 2 (drumkit) | 265 + 33 | 298 |
| First helper | 6 (live DX7) | 344 | 344 |
| Second helper | 3 (sequenced DX7) | 352 | 352 |
| Third helper | 4 and 5 (including channel 5 chorus) | 196 + 156 | 352 |

Every thread renders its assigned branches serially from batch zero. After two consecutive high-load windows the scheduler can move one independent branch from any multi-branch group onto a spare helper at the next batch boundary. It evaluates measured branch times, overlapping work on other threads, mix time and dispatch overhead before splitting. Each native Csound handle retains exclusive ownership within a batch. Helpers join before mixing. Further moves require two fresh high-load windows.

### Browser results with planner startup

Chrome 158 played four- and eight-note chords via the production MIDI WebSocket on the same 12-CPU Linux Csound runtime at 48 kHz and `ksmps=16`. Each 18-second run held an anchor note and added 16 successive chords from seconds 8 to 16. Each layout had two live passes per chord size. The one-thread start and 80% target ran in alternating order. The 90% target ran afterward, with reversed chord-size order on its second pass. Times and underruns can vary with host scheduling. Counts in a pair are separate passes. The render p95 pools the 3,000 chord-passage batches.

| Live chord | Startup | Helpers at start | Helpers at end | Chord underruns | Whole-run underruns | Chord batch p95 |
| --- | --- | ---: | --- | --- | --- | ---: |
| 4 notes | One thread | 0 | 2 / 2 | 0 / 0 | 2 / 0 | 4.29 ms |
| 4 notes | 80% target | 2 | 3 / 3 | 30 / 21 | 30 / 21 | 4.30 ms |
| 4 notes | 90% target | 3 | 4 / 3 | 0 / 0 | 0 / 24 | 4.31 ms |
| 8 notes | One thread | 0 | 2 / 2 | 1 / 19 | 5 / 19 | 4.54 ms |
| 8 notes | 80% target | 2 | 3 / 3 | 0 / 0 | 0 / 0 | 4.29 ms |
| 8 notes | 90% target | 3 | 3 / 3 | 0 / 0 | 16 / 0 | 4.30 ms |

The 80% target put channels 5 and 6 on a shared helper. Under live chords the measured scheduler separated the keyboard in all four runs. With the 90% target the keyboard already owned a helper from batch zero.

- With 4-note chords, pass one recorded channel 1 at 7.168 s. Pass two recorded no further split.
- With 8-note chords, pass one recorded no further split. Pass two recorded no further split.

All twelve live trials matched an independent combined-orchestra replay of their exact received MIDI times, bit for bit across 864,000 stereo float64 frames. The digest of consumed float32 PCM also matched in each AudioWorklet capture. Separate fixed-timing four- and eight-note runs with the 90% target matched the original canonical hashes and recorded 18 and 0 whole-run underrun callbacks, respectively. Underruns measure extra silence in wall-clock playback.

The idle-to-single-note control kept its three startup helpers and added none. With a two-thread allowance the same control used one helper. Four CPU IDs in the affinity mask, a 1.5-CPU cgroup quota and a request for 99 workers yielded one render thread.

A separate offline stress case added simultaneous eight-note chords to channels 4 and 5 from seconds 4 to 12, alongside the original arrangement and the channel 6 live-chord workload. Both stressed branches began on the same helper. Measured splits moved channel 4 at 4.608 s. The final layout used 5 render threads and matched the combined orchestra bit for bit.

### WebSocket and render-thread ownership

Each qualification connection has a dedicated render coordinator thread. The WebSocket loop receives timestamp probes, keyboard messages and PCM pulls while the coordinator renders. Pulls retain wire order through a bounded queue. Each pull carries the keyboard messages received since its predecessor. The coordinator seals those messages at the next unrendered batch, runs the upstream helpers, joins them and renders the shared mix. A send lock keeps each metadata frame adjacent to its PCM payload. The coordinator owns Csound initialization, rendering, reference comparison and teardown, including on early disconnect. It counts as the main lane in the existing CPU limit.

For adaptive playback, append `&trace=true` to the trial URL. After playback, `window.trial.server.batch_trace_ns` contains one entry per 256-frame batch. Its `branches` entries follow `trace_branches` order. Each records the monotonic start and end and the CPU time consumed by that branch's thread. Batch entries also record mix start/end, mix CPU time, coordinator CPU time, and completion after the scheduler observation. Use `initial_groups` and the batch-indexed `promotions` to identify the owner at the time of a stall. Group zero is the coordinator. Groups one and above are helpers pinned to the corresponding entry in `cpus`. Per-request telemetry includes server receipt, render start and PCM-ready times. The earlier browser measurements above used the synchronous adapter.

#### Playback with a dedicated coordinator

At 48 kHz and `ksmps=16`, Chrome 158 played three 18-second trials per workload on the 12-CPU Linux runtime. Two additional trials rendered the exact accepted MIDI from the previously failing live releases. Counts below are starved 128-frame callbacks for each pass.

| Keyboard input | Chords (8–16 s) | Release (16–18 s) |
| --- | --- | --- |
| Fixed four-note replay | 0 / 0 / 0 | 0 / 0 / 0 |
| Live four-note chords | 0 / 0 / 0 | 0 / 0 / 0 |
| Live eight-note chords | 16 / 11 / 0 | 0 / 0 / 0 |
| Archived four- and eight-note MIDI, one pass each | 0 / 0 | 0 / 0 |

Channel 6, the keyboard DX7 on helper 1, finished last upstream in all 4,125 release batches. Eighteen batches exceeded their 5.333 ms budget. The largest accumulated overrun spanned 17.339–17.371 s in the first live eight-note pass. Rendering 32 ms of audio took 42.6 ms. Channel 6 consumed 39.7 ms of its thread's CPU time, the coordinator spent 0.65 ms between the last upstream completion and mix start, and mixing took 1.33 ms. The buffer absorbed the burst. A separate 10.19 ms batch during the archived four-note release included 6.43 ms on channel 6 and 2.95 ms evaluating placement after the mix.

The three starved refills during live eight-note chords finished synthesis 14.8–27.8 ms after their first dry worklet callbacks. Completed PCM reached the ring another 0.8–3.5 ms later. Channel 6 owned its own helper throughout those runs. During the largest burst it consumed 139.8 ms of thread CPU in 155.8 ms of render wall time for 64 ms of audio.

Both original tail intervals covered 90.7 ms of audio. With identical MIDI, the four-note interval at 17.520 s took 60.0 ms (originally 181.3 ms), and the eight-note interval at 16.544 s took 60.8 ms (originally 157.3 ms). Those earlier captures lack per-branch timings. All eleven native renders and all eleven browser PCM captures matched their references across 864,000 stereo frames per trial. The worklet counted silence inserted during starvation separately.

### Splitting channel 6 voices

Use `?mode=adaptive-voices&keys=8&manual=true&trace=true` on the qualification server. The prototype assigns successive keyboard note starts alternately to two persistent Csound instances. In the original qualification both advanced on the channel 6 lane until its elapsed render time consumed a full 256-frame batch of headroom, or its p95 exceeded 75% of the deadline for two consecutive 24-batch windows. The generalized prototype measures recoverable voice work as described below. At the next batch boundary a prewarmed helper takes over the second instance. Held notes keep their original oscillators, feedback history and envelopes. The helper counts toward the existing effective-CPU and 12-lane ceiling. When startup placement leaves no free lane, the benchmark uses the ordinary branch renderer.

Each bank renders the original `fm_dx7` and publishes per-note native mono samples, its done flag and its release duration. One channel 6 Csound instance retains the original note order, stereo pan, RMS calculation, 16-slot allocator, stealing fades, summation and strip. It sees individual samples in the original order, preserving rounding. The banks receive retirement decisions before the next batch. A bank can speculatively compute the rest of the current batch for a retired note. Its dedicated output row prevents those samples from entering another note. The prototype reserves 16 scratch rows per bank. A row holds one batch of samples and lifecycle data. Every note start gets a generation number. The allocator marks its row retired only after the voice finishes or its stealing fade ends. The next batch barrier publishes free rows to both banks. When a bank sees its generation lose ownership, it uses the original exact-instance turnoff to return the native instrument and its nested UDOs to Csound’s pool. Both banks and the allocator see starts in the same order and choose the same first free row in the assigned bank. If that bank is full, the allocator executes the original FM call locally for that note's entire lifetime. The scratch pool limits simultaneous offload and can be reused throughout a performance.

`adaptive-voices-serial` keeps both banks on one worker for comparison. Inspect `window.trial.server.voice_workers` for the activation batch, trigger, extra CPU, measured overlap count and per-batch times for the two banks, the shared allocator/strip and the entire keyboard branch. Multiply the activation batch by 256/48,000 to obtain seconds of score time.

#### Eight-note voice-split results

Chrome 158 played three interleaved 18-second passes per mode with the same scripted live keyboard workload. Each mode contributed 4,500 chord-passage batches. The 5.333 ms budget covers the whole rack. Each underrun counts a 128-frame worklet callback.

| Channel 6 rendering | Active lanes | Browser underruns by pass | Median batch | p95 batch | p99 batch | Batches over budget |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Original branch | 4 | 5 / 0 / 0 | 3.43 ms | 4.27 ms | 7.00 ms | 76 |
| On-demand voice split | 5 after activation | 0 / 0 / 0 | 2.22 ms | 3.33 ms | 8.80 ms | 67 |

The extra helper activated at 9.120 s in every split pass while the anchor and an eight-note chord were held. The two banks overlapped during 1,664–1,665 subsequent batches per pass. All live renders matched an independent combined-orchestra replay of their own accepted MIDI times, bit for bit across 864,000 stereo frames. All worklet float32 hashes matched. The original branch's five dry callbacks inserted 13.3 ms of silence during the chord passage.

An additional identical-timing comparison used a previously recorded eight-note keyboard timeline. Whole-rack chord p95 was 4.42 ms for the original branch, 3.90 ms for the two serial voice banks and 3.25 ms with the second bank on a helper. All three had zero browser underruns and matched the archived native and PCM hashes. The three live passes per mode and this fixed replay measure this host and workload.

A 38-second native render replayed the MIDI from the first live split pass. The extra helper activated at 9.120 s. The final key-up was at 16.128 s and the last nonzero channel 6 output was at 29.194 s. The combined orchestra and the split matched bit for bit across all 1,824,000 stereo frames, including the complete release and subsequent silence. The two-lane control kept channel 6 whole and matched its original eight-note reference.

## Reproduce

Save the response from `GET /api/performances/{id}` for **DX7 UDO** as `performance.json`. From the repository root, use the project Python environment to write the arranged MIDI once. The preparation command enables each saved track and plays the arrangement once.

```sh
PYTHONPATH=.:integrations/skills/orchestron-performance-creator/src \
  .venv/bin/python -m backend.tools.benchmark_threaded_dx7 performance.json events.json prepare
```

On Linux with the project's Csound and compiled Rust batch library, run each command in a fresh process with the same allowed CPUs. Set `keys=8` for the larger chord. For the light workload add `--light` to all three runs and use a different reference filename.

```sh
keys=4
render() {
  mode=$1
  shift
  .venv/bin/python -m backend.tools.benchmark_threaded_dx7 \
    performance.json events.json "$mode" --keys "$keys" --reference "reference-$keys.npy" "$@"
}
render combined --write-reference > "combined-$keys.json"
render serial > "serial-$keys.json"
render adaptive > "adaptive-$keys.json"
```

The reference is created exclusively. Reuse it without `--write-reference` when repeating runs. Output JSON contains all 3,375 batch times in nanoseconds, initial groups and planner weights, each measured promotion with source and destination lanes, the number of batches with measured overlap and the two audio hashes. For the held-note control, run combined mode again with `--omit-held` and write a separate reference.

### Browser playback

Create `reference-4.npy` and `reference-8.npy` with the combined renderer as above. From the repository root, bundle the production worker and start the local qualification server. Pass the directory containing those references as the last argument.

```sh
sh tools/dx7/browser/build.sh /tmp/dx7-browser-assets
.venv/bin/python -m backend.tools.benchmark_dx7_browser performance.json events.json /tmp/dx7-browser-assets .
```

Open `http://127.0.0.1:18792/?mode=adaptive&keys=8&limit=12` in Chromium and select **Play trial**. Use `mode=adaptive-cold` for the one-thread-start control, `limit=2` for a ceiling of one helper, or `mode=combined` for the canonical orchestra. Reload for a fresh render. The page reports **Passed** only after collecting all score frames, verifying native output and matching the digest of samples read from the worklet. Inspect `window.trial` for all three counter snapshots, hashes, costs and promotions. Add `&manual=true` to send the chord presses and releases from the browser during playback. In that mode the server records their first unsealed render batches and replays those exact MIDI deliveries through the canonical orchestra for comparison.

### Long eight-note qualification

Append `&manual=true&long=true&trace=true` to the eight-note trial URL. Playback lasts 80 seconds at 48 kHz with 16-sample control blocks. The arrangement repeats four times. One keyboard note spans 0–64 seconds, with eight-note chords changing every half second from 8–64 seconds and 16 seconds for the release. The browser records the exact batch that accepted each MIDI message. When playback finishes, the server compares every native sample against a fresh combined-orchestra replay of that timeline. The worklet compares consumed stereo PCM and counts any inserted silence separately. For a fixed-timing long run, first generate `reference-long-8.npy` with `combined --long-trial --keys 8 --write-reference` and the corresponding `--reference` path.

`voice_workers` reports note starts, scratch claims, reused rows and peak occupancy. Its `phases_ns` rows contain the two bank start offsets relative to channel 6 entry, the CPU time for each bank, the wait after the last bank finished, and the audio-table copy time. The existing `batches_ns` rows contain wall time for each bank, the allocator/strip and the entire channel. Bank work overlaps after promotion.

The earlier short run’s p99 regression was concentrated in keyboard attacks. Channel 6 finished last in all 45 slowest split batches and 40 contained a note-on. Outside attack batches p99 fell from 4.91 to 3.96 ms. In two controlled replays of identical MIDI, allowing retired bank instances to linger yielded a median of 2.47–2.50 ms inside FM initialization on the critical bank and 2,108–2,109 minor faults across both bank threads per attack batch. Returning each completed native instance to Csound’s pool reduced those medians to 0.30 ms and two minor faults. The fixed replay matched the combined-orchestra hashes in both passes.

With prompt retirement, the final parallel run activated its fifth render lane at 9.152 s, used 24 scratch rows at peak, and reused rows 872 times for 897 note starts. All 3,840,000 stereo frames matched the combined reference. Channel 6 last produced a nonzero sample at 77.194 s. Restricting the pool to two total rows in a separate fixed 18-second test sent 120 of 129 starts through the local FM fallback. That render also matched bit for bit.

| Channel 6 in the 80-second trial | Chord p95 | Chord p99 | Over 5.333 ms out of 10,500 chord batches | Browser underrun callbacks |
| --- | ---: | ---: | ---: | ---: |
| Original branch | 4.41 ms | 7.10 ms | 180 | 18 |
| Two banks on one worker, prompt retirement | 3.89 ms | 6.58 ms | 161 | 2 |
| Two banks on separate workers after activation, prompt retirement | 3.05 ms | 4.87 ms | 67 | 0 |

These are single live browser passes per condition. Over the first eight seconds of chords, the split renderer’s p99 was 8.29 ms with delayed native retirement and 4.38 ms with prompt retirement. The full 56-second chord passage includes a longer interval after the initial allocations.

### Eligibility beyond the DX7

The unit of work can be a whole independent instrument voice or a verified per-voice subgraph. A compiler can extend the existing instrument resource analysis to follow nested UDOs and track state at voice scope. Delay lines, envelopes and feedback private to a voice stay with it throughout its life. Replicate sample-timed read-only inputs and deterministic per-note state. Keep cross-voice decisions such as stealing, shared mutations, ordered events and floating-point summation with their original owner. Unknown native effects need an explicit resource contract before a split. Measure the cost of eligible work against dispatch, sample transfer and join overhead before activating a helper.

A CPU-cost list can identify candidates including `platerev`. An independent plate per voice or send can run as a whole on a helper. A single shared plate needs its excitation sum and evolving plate state on one owner. Dividing that simulation requires an implementation of the solver itself that preserves its numerical update order. See the [Csound UDO calling rules](https://csound.com/docs/manual/opcode.html) and [plate model](https://csound.com/docs/manual/platerev.html).

### Compiler-verified MIDI voices

The qualification compiler now issues an optional voice certificate on each eligible partition. It checks the assigned MIDI instrument, every node’s shipped semantic identity, the resource analysis, and inputs that can preserve state across note initializations. A generic voice can read immutable inputs and own its oscillators, filters and envelopes. Its ordered, named audio outlets come from the compiler’s lowered stage. Random streams, numbered tables, legato phrase state, audio inputs, unverified opcodes and multi-instrument partitions retain whole-branch rendering. The DX7 certificate covers its private FM work and keeps the shared allocator in its original execution order. The production parallel browser-clock renderer now consumes the same certificate when startup admission finds spare capacity.

The generic banks publish native samples separately for every voice and outlet. The output instance runs note initialization to establish the original release lifetime, reads individual rows in Csound’s native note order, then feeds the original outlets and mixer. Each active note renews its scratch row during the batch. A row goes back to the pool after an entire batch without renewal, including for immediate MIDI note-offs. Overflow voices execute locally until they finish. The direct single-instrument regression exercises both an audible envelope release and an instrument with immediate turnoff.

Use `channel=N` (1–16, default 6) to choose the live MIDI assignment in the browser and `--channel N` for the native replay. The prototype can lend one spare CPU to that instrument under the existing 12-lane ceiling. The opt-in compilation can isolate even a lone MIDI source ahead of Master. The normal extent of parallelism still comes from the startup planner. In adaptive mode, debt grows only by the part of a missed deadline that overlapping the shorter voice bank could recover. Two consecutive 24-batch windows with combined bank CPU p95 above 75% of budget also trigger a promotion. The explicit `parallel-voices` qualification control starts the two banks on separate lanes immediately if capacity permits.

For a long live trial open `?mode=adaptive-voices&channel=7&keys=8&manual=true&long=true&trace=true`. Use `parallel-voices` to exercise concurrent voices even on a light patch, or `adaptive` for a whole-branch control. A fixed channel-7 trial reads `reference-long-8-ch7.npy`. The exact live replay creates its own independent combined-orchestra reference. `voice_workers` reports the certified instrument, channel, kernel, actual overlap and activation. The consumed-PCM digest and worklet underrun counter remain separate measurements.

#### Verified-voice playback results

Chrome 158 played one 80-second pass per condition at 48 kHz and `ksmps=16`. For the non-DX7 runs, a scratch copy of the rack used **Enough** on channel 7, with the original sequenced accompaniment. Each pass included a 64-second held note, 112 live eight-note chords and 16 seconds for release. Percentiles below are for whole-rack 256-frame batches during the chord passage (5.33 ms budget).

| Live instrument and mode | Voice helper | p95 | p99 | Browser underruns |
| --- | --- | ---: | ---: | ---: |
| DX7 UDO, adaptive voice banks | Activated at 9.152 s | 2.99 ms | 5.09 ms | 0 |
| Enough, adaptive voice banks | Stayed serial | 2.23 ms | 2.75 ms | 0 |
| Enough, forced parallel voice banks | Active from start | 2.32 ms | 2.99 ms | 0 |
| Enough, ordinary whole branch | No voice banks | 2.26 ms | 2.80 ms | 0 |

All 3,840,000 native stereo frames per pass matched the independent combined orchestra bit for bit on the accepted MIDI timeline. All consumed browser PCM hashes matched. The forced Enough banks overlapped in 12,275 batches and reused scratch rows 880 times. Final keyboard output fell silent at 77.194 s for the DX7 and 64.296–64.328 s for Enough.

### Production browser-clock renderer

With Parallel playback enabled, the production planner can reserve helper CPUs for certified instruments. Each instrument keeps its allocator and two persistent banks in its existing partition process. A bank can claim one of the reserved CPUs after measured load crosses the promotion threshold. Partial browser pulls contribute their actual number of control blocks. The session reports `voice_helpers_reserved` and `voice_banks` with the most recent activation and release samples and cumulative overlap per MIDI channel.

The long trial used the public session WebSocket, production manual MIDI scheduler, shared-memory partition coordinator, refill worker and AudioWorklet. On a 12-CPU Linux runtime each rack started seven processes with four available helper slots. The packaged Cython sequencer ran four phrases from the saved clip schedules. Chrome sent 112 eight-note chords, with an additional anchor note held from sample zero to 64 seconds. Each 80-second trial used 48 kHz stereo and `ksmps=16`. A fresh combined orchestra ran in a separate process after playback, using the MIDI and control writes the production coordinator actually sealed.

| Live instrument | Helper activation | Overlapping batches | Full-batch chord p99 | Underruns during intro / chords / release | Missing frames |
| --- | --- | ---: | ---: | --- | ---: |
| DX7 UDO, running arranger | 9.109 s | 12,855 | 5.69 ms | 0 / 0 / 0 | 0 |
| Enough, running arranger | Stayed serial | 0 | 4.43 ms | 0 / 0 / 0 | 0 |
| DX7 UDO, captured-score control 1 | 9.109 s | 12,854 | 5.87 ms | 0 / 18 / 0 | 2,240 |
| DX7 UDO, captured-score control 2 | 9.099 s | 12,853 | 6.12 ms | 0 / 1 / 0 | 128 |
| Enough, captured-score control | Stayed serial | 0 | 5.12 ms | 0 / 0 / 0 | 0 |

The controls replayed the saved arrangement's captured MIDI through the scheduler. The first DX7 control preceded the change to short-pull load accounting. A full 256-frame batch had a 5.33 ms budget. Each pass matched all 3,840,000 native stereo frames bit for bit and the browser's consumed float32 PCM matched the combined reference. With the arranger running, the last nonzero sample on the live branch was at 77.194 s for DX7 and 64.296 s for Enough. The native regression also forces an Enough helper to activate during a held chord and checks canonical PCM across partial pulls and release.

### Voice-helper scale-down and slot reuse

Two 80-second DX7 UDO runs used the production arranger, Chrome's Live buffer settings (90/180 ms steady watermarks), 48 kHz stereo, `ksmps=16` and 256-frame coordination. Channel 6 held an anchor note from the first sample to 64 s. Chrome sent alternating eight-note chords on channel 6 from 8–16 s, channel 3 from 28–44 s, and channel 6 again from 48–64 s. A fresh combined orchestra replayed each run’s sealed MIDI and control changes.

| Available CPUs | Startup workers | Helper slots | Peak active lanes | Full-batch p99, 8–64 s | Browser underruns, 0–8 / 8–64 / 64–80 s | Missing frames |
| ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 9 | 7 | 1 | 8 | 8.28 ms | 0 / 39 / 32 | 8,896 |
| 12 | 7 | 4 | 9 | 5.82 ms | 0 / 10 / 0 | 1,216 |

With one slot, channel 6 claimed CPU 7 at 9.093 s and returned it at 29.192 s while the anchor still sounded. Channel 3 took CPU 7 at 29.581 s and returned it at 69.089 s. Channel 6 reclaimed CPU 7 at 71.921 s, during its release tail, and returned it at 77.939 s. With four slots, channels 3 and 6 could overlap. Channel 6 reclaimed CPU 7 at 49.516 s. Both runs finished on the original seven workers.

All 3,840,000 native stereo frames in each run matched its combined orchestra bit for bit. Channel 6's last nonzero sample was at 77.222 s and 77.194 s respectively. The consumed browser float32 PCM also matched each reference by SHA-256. The worklet counted missing playback frames separately, including partial callbacks.
