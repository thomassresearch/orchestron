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

### Arranger refill timing

The archived nine-CPU paired replay (pass F in `scale-down-paired-replay.zip`)
captured a dropout even though both hashes matched. The
worker polled every 20 ms and waited for **queued plus pending** audio to fall below
90 ms. During a burst of slow renders, two requests missed their playback
deadlines. The helper release came later.

| First frame (score s) | Playable / pending at send | Audio requested | Server wait | Render time | Longest batch | Send to ring | Helper change | Missing frames |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 29.040 | 80 / 0 ms | 32 ms | 0.08 ms | 34.46 ms | 12.64 ms | 36.01 ms | None | 0 |
| 29.072 | 80 / 32 ms | 32 ms | 34.67 ms | 81.58 ms | 17.59 ms | 118.65 ms | None | 256 |
| 29.104 | 69.33 / 32 ms | 8 ms | 69.94 ms | 25.10 ms | 13.71 ms | 101.35 ms | None | 0 |
| 29.112 | 0 / 40 ms | 32 ms | 20.43 ms | 42.60 ms | 11.53 ms | 70.01 ms | None | 1,408 |

The probe joined worker sends, server telemetry and ring writes by request ID.
Engine sample ranges associate each request with its coordination batches and
helper changes. A dry callback's read cursor identifies the first missing frame.
Nearby dispatch/receipt and completion/metadata pairs bound the server clock
offset. Both misses began before channel 6 returned CPU 7 at 29.192 s. The release
itself took 0.007 ms. The first delayed request spent 79.54 ms in six coordination
batches. Its render completed about 1.9 ms before ring publication.

The first [worker](../../frontend/src/audio/browserClockWorker.ts) change scheduled
from playable audio with time for a poll and a complete pull. A steady pull's measured
turnaround includes server queueing and PCM delivery. Pending frames still reserve
space against high water. At 48 kHz and `ksmps=16`, 96 blocks span 32 ms, so a
fast stream can request a full chunk below 142 ms (90 + 20 + 32). Slower pulls
advance the next request when space permits. The worker keeps the same socket,
ring, parallel limits and recovery settings.

The [worker and worklet regression](../../frontend/src/audio/browserClockPlayback.test.ts)
replays the rounded delays with the intervening interactive request. The previous
worker starved 12 callbacks in this deterministic test. The updated worker lost
zero frames. Run it with `npm --prefix frontend test -- src/audio/browserClockPlayback.test.ts`.

#### Full-reserve verification

Chrome 159 ran three consecutive 80-second trials with the arranger and keyboard
workload above. Each used a fresh Linux container restricted to CPUs 0–8, seven
startup processes and one helper on CPU 7. The Cython arranger, Rust workers,
controller WebSocket and AudioWorklet ran with Live 90/180 ms watermarks, two
steady requests, 48 kHz stereo, `ksmps=16` and 256-frame coordination.

| Pass | CPU 7 ownership in score seconds | Minimum queued before publication | Longest turnaround | Full-batch p99 | Missing frames |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | Ch 6 at 9.147–29.245, ch 3 at 34.499–68.976 | 34.67 ms | 131.33 ms | 5.72 ms | 0 |
| 2 | Ch 6 at 9.152–29.251, ch 3 at 31.765–69.013 | 58.67 ms | 82.69 ms | 5.49 ms | 0 |
| 3 | Ch 6 at 9.147–29.245 and 49.192–77.344 | 61.33 ms | 78.72 ms | 5.69 ms | 0 |

Queue and turnaround measurements exclude the first second of score. Batch p99
covers 8–64 s. In pass 1, the request at 34.472 s had 114.67 ms playable and
32 ms pending at dispatch. Rendering took 122.98 ms. Channel 3 claimed the
helper after the fifth batch, and the sixth batch took 71.97 ms. There was still
34.67 ms of earlier audio in the ring when the new PCM arrived.

Every pass had zero underruns and overruns. A fresh combined orchestra replayed
each pass's sealed MIDI and controller writes. All 3,840,000 native stereo frames
per pass matched bit for bit, and each worklet's consumed float32 SHA-256 matched
its own reference. Live input timing varies across passes.

Two additional controls used the same 2,325 recorded MIDI deliveries and 121
control writes as pass F while the arranger ran. The original and full-reserve workers
matched the archived native and PCM hashes and played without loss in these fresh
runs. After the first second, median audio queued at the worklet increased from
82.67 to 130.67 ms, and the minimum before publication rose from 16 to 64 ms.
That additional reserve can delay live input. It does not compensate for a
renderer that is consistently slower than real time.

#### Adaptive Live headroom

Slow passages often cost 19–21 ms to render 32 ms of PCM. In a pilot, smoothing
both increases and decreases in cost missed a shorter warning. A 23.89 ms render
followed by two faster ones left the reserve at 16.5%. At 45.216 s the next
request had 90.67 ms playable and nothing pending. Rendering took 98.06 ms,
including a 32.75 ms batch. Publication took 99.82 ms from dispatch. Channel 3
kept the helper throughout. Four callbacks lost 512 frames despite exact PCM.

The worker now measures steady render service time as a fraction of the returned
audio duration. Pressure starts at 100%, rises to a more expensive measurement
immediately and moves a quarter of the way toward each cheaper one. From 55% to
62.5% pressure the worker progressively adds the full lead described above and
raises its projected fill target from low to high water. Below that range it
requests enough whole chunks to cover low water. Pending audio counts toward
the target. Turnaround longer than a full chunk forces full reserve while the
recent peak exceeds that duration. The peak decays by 12.5% per steady delivery.
Interactive pulls affect neither estimate.

A second pilot exposed clustered stalls. A 98.65 ms turnaround at 55.608 s
exceeded low water. By 57.528 s the reserve had fallen to zero. The worker sent
with 82.67 ms playable and nothing pending. The server received the request
about 55 ms later and rendering took another 50.25 ms. At 57.664 s the worker
had 45.33 ms playable and 64 ms pending against a 131.75 ms turnaround. Each
late request lost 1,152 frames. Channel 6 held the helper throughout.

When a steady Live pull takes at least the low-water duration, the worker now
keeps full reserve for five seconds after delivery. The hold respects the steady
high-water and parallel limits. Only observed underruns activate recovery parallelism.
Startup and Listening keep their targets.

The pilot with immediate response replayed the fixed-input control without losing frames.
Both hashes matched the other controls. Median playable audio at the worklet
was 93.33 ms, down from 130.67 ms with full reserve and 10.67 ms above the
original worker. The minimum before publication was 10.67 ms.

The live trials use the same nine-CPU allocation and 80-second keyboard workload
as above. The queue median samples the ring after each 128-frame callback past
the first second. The keyboard offset measures the distance from each scheduled
ring-read position to the engine sample that accepted the note. It includes the
browser timer and queued rendering, and excludes hardware latency. In the three
full-reserve passes the queue median was 130.67 ms each and median keyboard
offsets were 145.33, 148.00 and 146.67 ms.

All six standard passes with this adaptive policy matched their references
and had zero missing frames, underruns and overruns. Pooling the worklet callbacks
gave a 101.33 ms median, with 82.67 ms outside the keyboard passages and 122.67 ms
during them. Across 3,840 note-ons the median keyboard offset was 141.33 ms.
Only the first pass reused CPU 7. The others released it without a second claim.

To exercise release and reuse more consistently, an additional stress workload
doubled six channel 3 chords from eight to sixteen notes at 31–34 s. This adds
48 note-ons per run. The score, 80-second duration, CPU allocation, helper policy
and worker build stayed the same. The first stress run matched the reference but
lost 21,248 frames in two clusters outside the denser passage. At 14.736 s,
dispatch to server receipt took about 217 ms. At 56.032 s, rendering took
319.65 ms, including batches of 149.54 and 99.06 ms. Each stall alone exceeded
the 180 ms Live high-water setting. Adaptive refill cannot guarantee continuity
through a stall longer than the available audio.

Three consecutive repeats of the same stress workload handed CPU 7 from
channel 6 to channel 3. All had zero underruns, overruns and missing frames.
All 3,840,000 native stereo frames per run matched the combined orchestra bit
for bit, and the consumed float32 PCM matched each reference by SHA-256.

| Repeat | Release → reclaim (score s) | Median queue | Minimum before publication | Median keyboard offset | Longest turnaround | Full-batch p99 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 29.251 → 31.157 | 90.67 ms | 32.00 ms | 100.00 ms | 85.08 ms | 5.75 ms |
| 2 | 29.256 → 31.157 | 88.00 ms | 32.00 ms | 102.67 ms | 77.92 ms | 5.75 ms |
| 3 | 29.245 → 31.152 | 88.00 ms | 37.33 ms | 109.33 ms | 47.50 ms | 5.67 ms |

The pooled queue median was 88.00 ms. About 35% of steady pulls used full
reserve. None of the three repeats reached the 90 ms hold threshold. The
[worker tests](../../frontend/src/audio/browserClockPlayback.test.ts) check
the hold, its expiry and the separate boost after a real underrun.

Two further fixed-input controls matched the original native and PCM hashes.
The first had a 101.33 ms median and lost 2,560 frames. At 21.312 s a pull
with 80 ms playable and none pending took 92.78 ms. The next took 123.54 ms.
The five-second hold starts when a slow pull completes, so it cannot protect
the first unexpected stall. On the identical-input repeat these requests took
29.52 and 18.34 ms. The median was 90.67 ms and no frames were missing.

#### Intermittent stalls during adaptive refill

The failed stress and fixed-input captures showed three distinct gaps. Times
below are in milliseconds, indexed by the first engine frame in each request.
The two transit columns use the bounded clock mapping above. Server wait,
render, batch and end-to-end durations each use a single clock.

| Capture / score s | Playable / pending | To server | Server wait | Render | Slowest batch | Completion to ring | Total | Missing frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Stress 14.736 | 74.67 / 0 | 216.68 | 0.19 | 67.18 | 29.60 | 1.58 | 285.63 | 10,240 |
| Stress 14.768 | 58.67 / 32 | 198.59 | 67.51 | 47.07 | 12.63 | 1.27 | 314.44 | 512 |
| Stress 14.800 | 0 / 64 | 139.47 | 114.85 | 45.59 | 21.16 | 3.25 | 303.15 | 768 |
| Stress 56.032 | 112 / 32 | 1.77 | 11.60 | 319.65 | 149.54 | 1.14 | 334.17 | 8,960 |
| Stress 56.064 | 106.67 / 32 | 7.40 | 285.87 | 43.60 | 18.18 | 1.20 | 338.07 | 768 |
| Fixed 21.312 | 80 / 0 | 0.89 | 0.11 | 66.31 | 16.22 | 25.46 | 92.78 | 512 |
| Fixed 21.344 | 37.33 / 32 | 16.61 | 10.30 | 95.91 | 56.27 | 0.71 | 123.54 | 2,048 |

The first three sends arrived together. The later stress stall was inside
rendering. CPU 7 stayed on channel 6 from 9.152 to 30.005 s and on channel 3
from 31.147 to 69.149 s. In the fixed capture channel 6 held CPU 7 from
9.093 to 29.192 s. No helper transition coincided with a miss.

The worker now measures delivery cost from dispatch through PCM publication,
subtracting the server's own receive-to-render wait. At 20.960 and 20.992 s in
the fixed capture, rendering took 17.16 and 16.99 ms for 32 ms of audio.
Delivery cost reached 19.65 and 19.32 ms. When two consecutive steady pulls
each span at least one poll and cost at least 60% of their audio, the worker
keeps targeting high water for 350 ms. It adds up to one poll of headroom
for 350 ms if the second spends at least 2 ms outside rendering and server
queueing and either service alone is below 60% or delivery cost reaches 80%.

At 4.917 s in the stress capture, worklet callbacks paused for 40 and 30 ms
while the ring still held audio. The worker compares elapsed time with the
read cursor, allowing 10% drift. Accumulated lag of two polls or more on
resumption flags a recent clock slip for 15 seconds. It ignores empty rings
and lag of 250 ms or more. A slip is a warning, with no evidence that it
caused the later stalls. A pull lasting a whole steady high-water window
flags a risk of recurrence for one minute.

Those flags normally increase headroom when steady delivery cost reaches
62.5% of the audio after a clock slip or 90% after a severe stall. Each
qualifying pull extends the extra reserve for one second. The allowance
of two recovery increments raises the local default high target from 180 to
420 ms. The worker takes the maximum of precautionary and actual recovery
headroom, subject to Max Underrun Boost. It keeps steady parallelism until a
real underrun. Leaving Live clears the warning history.

A pilot with those protections lost 1,408 frames near 15.256 s. After a
19.5 ms render, two 14 ms renders cleared the reserve. The next four renders
took 25.89, 62.53, 70.81 and 36.91 ms, starting with 72 ms playable. The
third pull had 77.33 ms playable plus 32 ms pending and took 134.55 ms.
Channel 6 held CPU 7 throughout. Limiting the drop in pressure to one
percentage point per pull covered this case, but three fixed-input trials
then had median queues of 120, 101.33 and 112 ms.

The next pilot used the short hold after two costly deliveries to span
brief lulls. During this hold it allows the longer of one poll and one full
request before low water when render load is below 75% and recent turnaround
fits inside the request. At local defaults this puts the trigger at 122 ms.
Higher pressure, a recent low-water stall or an active boost keeps the full
lead. Ordinary light playback still refills toward low water.

The first pilot with that short hold had 14,208 missing frames across two
bursts. At 46.552 s, 66.67 ms was playable and none pending. Two renders
took 71 and 48 ms. At 59.136 s there was 136 ms playable and 32 ms pending.
Server wait reached 86 ms, rendering took 156 ms including a 132 ms batch,
and turnaround reached 251 ms. Repeated renders slower than playback kept
the ring empty intermittently through 59.528 s. Channel 3 retained CPU 7
from 31.184 to 69.184 s. The worklet kept up, but the worker's 20 ms timer
repeatedly took 27–30 ms before each burst.

The next pilot checked for two polls more than a third late within one
second while PCM was available. For five seconds, a costly pull could hold
the steady target for a second. During that period a turnaround reaching low
water counted as a severe stall. With both recent severe stalls and late polls,
delivery cost of at least 75% could use three recovery increments.

One of the three fixed-input trials with late-poll detection lost 14,336
frames despite regular polls. The request at 51.648 s had 56 ms playable
and 8 ms pending. A 160.73 ms render included a 56.46 ms batch. Channel 3
held CPU 7 from 29.925 to 69.939 s. A 107 ms turnaround at 20.160 s and two
consecutive near-real-time deliveries at 50.016 and 50.048 s provided warning.

The worker tracks the audio duration of consecutive deliveries costing at
least 62.5%. After a quarter second of this load, two consecutive pulls each
costing at least 90% can use three recovery increments for two seconds if a
turnaround exhausted the low-water budget in the past minute. For steady
work with less than 70% render load, the worker can shorten the lead to
half a poll after one second of sustained load. That requires turnaround
below two chunks and no active boost or low-water hold.

Two further stress trials exposed different warning intervals. Both kept
the helper on channel 3 through the misses.

| First miss (score s) | Playable / pending | Server wait | Render | Slowest batch | Total | Missing frames in burst |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 38.184 | 114.67 / 32 ms | 44.7 ms | 183.7 ms | 149.5 ms | 233.8 ms | 4,736 |
| 44.064 | 53.33 / 32 ms | 29.4 ms | 151.6 ms | 88.3 ms | 187.1 ms | 7,168 |

At 37.696 s a render took 32.6 ms for 32 ms of audio after a light pull.
That sudden change now permits two recovery increments for 650 ms. In the
other trial, unqueued deliveries took 62 and 101 ms at 36.848 and 37.136 s.
The next burst followed nearly seven seconds later. When delivery costs
reach half of low water and then all of low water within a second, the
worker keeps two increments available for ten seconds. Concurrent allowances
use the largest applicable amount. All extra PCM drains through playback.

#### Releasing excess headroom

Three stress runs and three fixed-input runs with the extended hold had
zero missing frames and exact audio. Their queue medians were 88, 90.67 and
112 ms under stress, and 474.67, 296 and 90.67 ms with fixed input.
In the first fixed run, 60.72 ms of a 99.64 ms turnaround was spent waiting
for the preceding render. At 13.696 s this single slow pull armed a minute
of sensitivity to ordinary spikes. Repeated renewals kept 360 ms of extra
audio queued through most of the second half of the run.

The worker now reserves that minute of heightened sensitivity to single
spikes for turnarounds that reach **high** water. Two deliveries within
one second each costing at least half of low water count as a slow pull,
even if neither turnaround includes the other render. That starts the
five-second hold within the normal window.

With two late polls in a second, the worker flags timer jitter for five
seconds. With significant delivery overhead, the allowance for polling rises
from one to two polls for 350 ms. The larger three-increment allowance
requires sustained pressure and **two** consecutive costly pulls. For
15 seconds after a slow pull, late polls can lower the required cost from
90% to 75%. With local defaults, the highest temporary target is 540 ms.
Timer jitter alone adds no headroom.

An intermediate version held high water for 650 ms whenever a steady
delivery cost at least 55% of its audio during timer jitter. In three
stress and three fixed-input runs all 23,040,000 stereo frames matched,
with no gaps. But the pooled queue medians were 104 and 125.33 ms
respectively. The first stress run had 245 polls longer than 26.67 ms.
Even 18 ms deliveries of 32 ms of audio could continually renew the hold.

One fixed-input request again slowed at 21.312 s. With 101.33 ms playable
and 32 ms pending it took 124.29 ms, including 65.91 ms waiting on the
server and 38.91 ms rendering. The worklet still had 10.67 ms of earlier
audio when the PCM arrived. Simply lowering the trigger throughout the
passage lost frames in timing replay.

The [worker](../../frontend/src/audio/browserClockWorker.ts) now checks for
a jump of at least ten percentage points from below the adaptive range
to its midpoint or higher. With recent timer jitter, it allows a poll
and a chunk of lead for 200 ms. A rise after a lull can add two polls of
headroom for 350 ms and keep one poll of lead while that allowance drains.
For moderate work below 75% render load and turnaround under two chunks,
it fills only to the dispatch threshold during jitter. A protective boost
or the five-second low-water hold still allows the full window.

#### Repeat verification on nine CPUs

Six consecutive 80-second runs used the same worker build, Live settings and
CPU allocation described above. The stress runs used 688 scheduled note-ons
each. The fixed runs used the same archived deliveries as pass F. Each row
shows CPU 7's first release by channel 6, its next claimant, and the steady
worklet measurements in milliseconds.

| Workload | Release → reclaim (score s) | Median queue | Minimum before publication | Longest turnaround | Batch p99 | Missing frames |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Stress 1 | 29.208 → 31.168, ch 3 | 104.00 | 37.33 | 88.72 | 6.21 | 0 |
| Stress 2 | 29.173 → 29.189, ch 3 | 104.00 | 32.00 | 70.46 | 6.10 | 0 |
| Stress 3 | 29.200 → 31.195, ch 3 | 93.33 | 34.67 | 126.47 | 5.49 | 0 |
| Fixed 1 | 29.189 → 38.757, ch 3 | 88.00 | 32.00 | 55.99 | 5.34 | 0 |
| Fixed 2 | 29.189 → 60.595, ch 6 | 98.67 | 34.67 | 51.67 | 5.49 | 0 |
| Fixed 3 | 29.189 → 29.539, ch 3 | 96.00 | 37.33 | 65.10 | 5.13 | 0 |

All six had zero underruns and overruns. All 23,040,000 native stereo frames
matched bit for bit. Consumed float32 PCM matched by SHA-256 against each
stress run's combined-orchestra replay or the common fixed reference.
In Stress 3 a 108.88 ms render included a 51.40 ms batch at 77.336 s.
The worker sent with 168 ms playable and nothing pending. After 126.47 ms
of turnaround the ring still held 40 ms of earlier PCM.

Pooling callbacks after the first second gave **96 ms** of playable audio,
101.33 ms under stress and 93.33 ms with identical input. Outside keyboard
passages these medians were 85.33 and 82.67 ms respectively. During those
passages both rose to 128 ms. The median offset across 2,064 scheduled
note-ons was 130.67 ms. The queue is only one component of live latency.

Separately, the timing replay used each of the seven failed captures at
the recorded poll times and 20 one-millisecond phase offsets. It preserved
worklet callback spacing, transit and render durations, and recomputed
server waiting time in request order. The earlier workers lost frames in
all 147 cases. The final worker lost none, including in another 189 cases
from nine successful pilots. These replays used dummy PCM. The six browser
runs above provide the audio comparison.

#### Backend rendering and transport

The next trial kept the worker-owned socket, ring, 90/180 ms Live settings,
two steady requests and the nine-CPU allocation above. The diagnostic build
matched each request ID and sample interval to the coordinator's preparation,
dispatch, barrier and commit timestamps. Each worker recorded wake, decode,
dependency wait, render, thread CPU, bank CPU and page faults. The socket
trace covered Uvicorn receipt, application receipt, render start, completion
and publication in the browser. The fixed-input probe also timed the ASGI
binary send. Timing hooks were confined to the probe.

The first 24-batch pressure check took place at about 0.123 s. The whole
batch took 34.25 ms on the original fixed input. Moving garbage collection
before startup still left a 28.32 ms batch. Replacing NumPy's first percentile
call with inclusive twentieths from Python's statistics module reduced this
to 0.96 ms in the next pilot. The DX7 voice banks also retain the compiler's
full preallocation. At 9.088 s the original keyboard worker incurred 3,074
minor page faults during a chord attack.

The parent now encodes a MIDI-only batch once. Each child checks its own
bootstrap, revision, interval and event order before synthesis. The parent
validates every meter row in bulk and builds dictionaries at report boundaries
and the final step. See the [coordination contract](../../specifications/parallel-csound-rendering/coordination-batches.md).

One pilot with WebSocket compression lost 512 frames at 7.232 s with 69.33 ms
playable. Rendering took 33.66 ms and another 41.09 ms elapsed before the ring
write. The ASGI send finished about 1 ms after rendering. Chrome's socket
trace showed most of the gap before the next read. Turning off per-message
deflate removes a measurable event-loop cost. It cannot account for the
entire gap. The previous six-run benchmark already used uncompressed sockets.

A live pilot lost 512 frames after consecutive 58.34 and 57.20 ms renders
for 32 ms requests at 30.016 and 30.048 s. Several workers slowed together
while channel 3 already had the helper. In a fixed-input pilot at 58.568 s
channel 6 ran both banks serially while channel 3 retained the only helper.
A 93.31 ms render and its backlog cost 1,280 frames. The last 22.09 ms
batch spent 21.08 ms rendering channel 6, with 10.00 and 9.87 ms of bank CPU.
The helper now considers two windows at 55% bank CPU, leaving room for the
ordered output and dependent mix. A waiting bank can reclaim a slot from
a lightly loaded owner under the [contention policy](../../BACKEND.md#voice-splitting).

Two more pilots illustrate the limits of a small queue. At 8.328 s a fixed
request took 121.52 ms to render, including an 84.55 ms batch, and missed
1,920 frames. A live burst near 42 s lost 5,248 frames. One 63.71 ms batch
included 44.26 ms from descriptor preparation to the last upstream worker
waking. The preceding request took 79.21 ms from render completion to ring
publication. A late response and multiple slow batches can exhaust even a
worker that has already raised its target.

The [Live worker](../../frontend/src/audio/browserClockWorker.ts) now uses
one rule for returning to low water after pressure settles. It replaces
the separate late-poll and half-poll lead rules. The first cost jump after
a lull can still trigger an early refill on a jittery timer. Isolated cost
spikes no longer renew this hold indefinitely. See the
[worker policy](../../CLOCK_OWNERS.md#latency-and-observation).

In the first six-run series after these backend changes, all three live
stress runs passed at median queues of 82.67, 80 and 80 ms. The first two
fixed runs also passed. The median time to prepare a live batch containing
events was 0.035 ms, down from 1.223 ms on an instrumented run of the previous
code. The median of the slowest worker's decode time for those batches went
from 1.053 to 0.056 ms. The p99 from worker dispatch to server receipt went
from 2.23 to 1.98 ms. Completion to ring p99 was 1.26 and 1.34 ms respectively.
Request turnaround p99, including the server queue, went from 49.18 to
42.00 ms. The original socket was already uncompressed in this comparison.
Host scheduling and accepted event positions vary across live runs.

The third fixed run lost **2,432 frames** despite matching both reference
hashes. At 39.352 s the last worker finished 4.18 ms into a 48.54 ms batch.
In the following 83.30 ms batch, the critical worker woke 42.51 ms after
descriptor preparation, then spent 33.66 ms rendering. Neither batch had
new events or a helper transition. The request spent 16.51 ms waiting,
149.31 ms rendering and about 3.76 ms in transit. The ring held 82.67 ms
at send, with 32 ms pending. Several processes slowed together. These
timestamps do not identify which host or VM scheduling event caused it.

At 38.568 s, during a series of late timer polls, a sudden cost increase
had already triggered a 350 ms delivery allowance. It expired before the
first 52.05 ms render at 39.160 s. By then the renderer could no longer
build up a reserve. The worker now keeps one recovery increment for a
second if a cost jump follows late polls. A sharper increase on a regular
timer can trigger the smaller one-poll allowance. Sustained steady work
can still return to low water. The [regression test](../../frontend/src/audio/browserClockPlayback.test.ts)
replays the lull followed by the measured burst.

Replaying the earlier 16 timing captures at their recorded poll times
gave zero missing frames. Two of 320 additional poll shifts, 16 and 17 ms
on the same stress capture, lost 128 frames each at 38.248 s. The revised
worker also covered the recorded first-chord, 42 s burst and 39.352 s
misses in timing replay. With the old compressed transport delays it still
lost 512 frames. These simulations preserve the old service and transit
times and use dummy PCM. They test the worker in isolation.

#### Nine-CPU verification after backend changes

The trials alternated live stress and fixed input. All used the same
instrumented build. Each live run included 688 note-ons. The fixed runs
used the same sealed 2,325 MIDI events and 121 control writes. Queue and
turnaround summaries exclude the first second. The minimum counts playable
audio just before publishing the new chunk. Batch p99 covers full 256-frame
batches from 8–64 s. All times except helper changes are milliseconds.

| Run | Ch 6 release → ch 3 claim (s) | Median queue | Minimum at publication | Longest turnaround | Batch p99 | Missing frames |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Live stress 1 | 29.187 → 29.352 | 82.67 | 5.33 | 76.37 | 4.39 | 0 |
| Live stress 2 | 29.565 → 29.995 | 101.33 | 37.33 | 54.85 | 4.44 | 0 |
| Live stress 3 | 29.208 → 29.749 | 80.00 | 26.67 | 57.47 | 4.71 | 0 |
| Fixed input 1 | 29.181 → 29.349 | 85.33 | 16.00 | 73.51 | 4.57 | 0 |
| Fixed input 2 | 29.184 → 29.352 | 112.00 | 42.67 | 59.99 | 4.45 | 0 |
| Fixed input 3 | 29.320 → 32.312 | 80.00 | 37.33 | 45.24 | 3.93 | 0 |

All six runs had zero missing frames, underruns and overruns across
23,040,000 stereo frames. Both native float64 and consumed float32 PCM
matched the references bit for bit. The live runs used individual
combined-orchestra replays and the fixed runs used the archived reference.
CPU 7 passed from channel 6 to channel 3 in every run.

Pooling worklet callbacks after the first second gave a median queue of
**85.33 ms**, down from 96 ms in the previous six-run qualification.
The live and fixed groups each had the same pooled median. The median
keyboard scheduling offset across 2,064 note-ons was 97.33 ms. Neither
measurement includes hardware output latency.

For the fixed input, median preparation of eventful batches fell from
1.227 to 0.041 ms. Median slowest-child decode fell from 1.330 to
0.066 ms and median commit time from 0.153 to 0.041 ms. The first
pressure check's batch took 0.66–0.67 ms. At the 9.088 s chord, the
same worker incurred 670–673 minor page faults. Across all fixed requests,
render service p99 went from 31.94 to 23.63 ms, and request turnaround
p99 from 52.96 to 40.69 ms.

Median time inside the ASGI binary send was 0.445 ms in the compression
pilot and 0.0033 ms across the final fixed runs. Estimated worker send
to server receipt p99 went from 3.49 ms in the original uncompressed
fixed run to 2.29 ms. The largest final fixed ingress delay was 10.57 ms.
The last Uvicorn receive callback to application receipt took 0.41 ms
at p99. One callback can deliver multiple messages. The remaining delay
includes browser and server scheduling and host-to-container transport.

The second pair had 337 and 318 worker polling intervals over 26.67 ms
for fixed and stress respectively. The 120 ms temporary allowance was
active at 48.5% and 45.4% of their dispatches. Their higher queue medians
show the latency cost when timer jitter persists despite relatively short
render times. The smallest observed margin in the first stress run was
5.33 ms, two worklet callbacks. These measurements cover this host,
allocation, build and workload.

#### Worker timer jitter and refill pressure

The 112 ms fixed-input run and the 101.33 ms live run each had about
4,000 worker ticks over 80 seconds. Separating timer ticks from checks
on PCM arrival showed that all the late intervals with a following tick
had a short next interval. After a gap above 26.67 ms, the next gap was
14.16 ms at the median in fixed input and 14.01 ms in live stress. The
longest gaps were 30.52 and 30.51 ms. The browser kept the overall 20 ms
cadence. Two delayed ticks within a second kept the guard sensitive to
small cost increases for five seconds. Repeated pairs kept extending it.

This amplified an idle gap on the render path. For example, in the
fixed-input run at 16.768 s, the worker dispatched a request 194 ms
after the last steady PCM delivery. It compared the new cost of 22.07 ms
with 15.86 ms before the pause and started another second with 120 ms of
extra allowance. At 20.608 s a 192 ms gap led to the same response.
The worker now checks how long the steady request stream was idle.
See [the timing rules](../../CLOCK_OWNERS.md#latency-and-observation).
Overlapping requests, sustained pressure, clock slips and actual
underruns retain protection. The worker still owns the socket and ring.
The 20 ms timer is unchanged.

The first live pilot exposed a separate issue at 51.088 s. Its longest
poll interval was 25.52 ms. Several 25–26 ms renders were each followed
by five near 20 ms. As measured load crossed below 70%, the worker kept
switching from full lead to none. At 51.024 s the load was 67.6% and
only 80 ms was playable. Consecutive renders of 69.4 and 55.3 ms
exhausted the queue, losing 512 frames despite matching the reference.
Replaying this timing with the previous worker reproduced the same loss.

For settled playback the worker now increases reserve linearly between
62.5% and 75% render load. The earlier ramp still applies to unsettled
playback. All three live runs with this ramp matched their references
with zero misses. Two fixed runs passed. The last fixed run lost 3,584
frames at 76.992 s despite matching the reference. Its longest poll
interval was 25.64 ms. The 69.33 ms queue ran dry during a 137 ms render
that included consecutive batches taking 32.61 and 40.97 ms.

At 76.800 s a 5.74 ms delivery was followed by 15.16 and 14.28 ms
deliveries, each spending over 2 ms outside service and server wait.
Both were below half the 32 ms request duration. The worker now checks
for a doubled cost ratio confirmed by a second elevated delivery with
transit overhead.

In a subsequent fixed-input pilot at 19.232 s, the render load was
61.5%. The last two deliveries took over 60% of their chunk duration
and the queue held 90.67 ms at publication. The settled policy overrode
the warning and waited 18.6 ms to dispatch. The next two renders took
74.8 and 39.3 ms and the worklet lost 768 frames. The first costly pair
now interrupts settled playback, while successive pairs can settle again.
The [worker tests](../../frontend/src/audio/browserClockPlayback.test.ts)
cover the three bursts, repeating poll delays and the first pull after
a long idle gap.

In dummy playback the worker covered the recorded times of all
48 captures (16 older traces, 18 backend-study traces and 14 pilots).
For the two high-latency captures, simulated median queue fell from
106.67 to 88 ms for fixed input and from 101.33 to 88 ms for live
stress. The simulation recomputes request overlap, so its median can
differ from playback. With the 51 s pilot, testing the recorded timer
position and 1–19 ms shifts produced a miss in 19 of 20 trials with
the previous worker. The 76.992 s pilot missed in all 20 trials and
the 19.232 s pilot missed in 12. The final worker covered all 60 cases.
These checks use recorded worklet progress and request costs with
dummy audio. The nine-CPU tests below check real PCM.

A pilot with these changes had a clean 80 ms fixed-input run
and a 104 ms live run with 4,992 missing frames. The latter had a
2.08 s worklet callback gap at 3.744 s. Later, at 47.880 s, the worker
detected a 35.9 ms render and raised its target by 240 ms. Several
more expensive renders limited how fast it could build reserve. At
48.144 s it had 109.33 ms playable and 8 ms pending when a request
took 175 ms to render. Its slowest batch took 140.68 ms. The final
mix worker finished at 50.43 ms but the parent cleared the barrier
only at 137.91 ms. There was no evidence of timer jitter immediately
before this miss. The traces cannot establish a common cause for
the two interruptions. Reference parity still held.

Three more fixed runs passed at 80, 80 and 82.67 ms. Two live runs
passed at 82.67 and 85.33 ms. The third (90.67 ms) lost 1,280 frames.
At 5.824 s, with 69.33 ms playable, a request took 99.73 ms, including
about 19.23 ms to reach the server and 78.25 ms to render. Channel 3
claimed the helper at the end of the third batch. Dispatch alone had
already taken 7.94 ms in that batch. The slowdown began before the
claim. No poll in this run exceeded 26.67 ms.

To reproduce the original timer pattern, a test wrapper delayed every
twelfth refill tick by a requested 9 ms. It left PCM delivery, clock
sync and worklet callbacks alone. The first fixed run lost 768 frames
at 55.776 s. A 144.13 ms render followed 20.97 ms of server wait.
The worker already had 112 ms of playable audio, 32 ms pending and
120 ms of extra allowance. The last three batches took 34.39, 34.94
and 58.47 ms. No helper changed hands in this request.

The opportunity to refill earlier came at 55.576 s. A 17.97 ms render
left 88 ms playable and a pending 8 ms keyboard pull. That brought the
projection to 96 ms, above low water. The worker waited another 19.28 ms
before asking for more audio. Testing the keyboard request alone as a
signal still lost audio in 14 of 20 timing replays with different poll
offsets. The worker now uses the earlier ramp for one steady delivery
when cost first crosses 55%. Including transit at this point lifts the
measured cost from 56.15% to about 59.8% of real time. That permits the next
steady request immediately, even with 8 ms pending. This works whether
the keyboard request has already completed or is still in flight.

The six delayed-timer pilots had 310–326 late intervals each. The
120 ms allowance applied to 11.7–24.1% of dispatches, compared with
45.4–48.5% in the original high-latency pair. The three live medians
were 85.33, 82.67 and 82.67 ms. Fixed medians were 82.67, 90.67 and
85.33 ms. Only the first fixed run missed frames. All six matched
both references. These pilots predate the change at the 55% crossing.

The previous worker lost audio at 55.776 s for all 20 timer offsets.
The final one covered the recorded timing and 18 of the 19 shifts.
The 14 ms shift still lost 256 frames. These timing replays use
fixed costs and cannot predict the frequency of stalls on a live host.

In the next live pilot, the 42.312 s request took 93.44 ms, including
88.75 ms of rendering. It was sent with 77.33 ms playable, after a
27.6 ms idle gap. The worklet missed 640 frames. The longest poll was
25.70 ms and channel 3 kept the helper. The first warning came at
42.048 s. The delivery cost crossed 55%, then the overlapping request
cost over 60%. The pending 32 ms already brought projected audio
above the first warning's target. The next delivery failed to confirm
the warning because the worker required both to reach 60%.

The worker now accepts a first delivery at 55% followed by a second
at 60%. This uses the existing start of the reserve ramp. In timing
replay, the first version lost frames in all 20 offsets at 42.312 s.
The revised worker covered all 20. Requiring both pulls to cost only
55% also covered this burst, but raised the original high-latency
replays to 96 and 98.67 ms.

A fixed-input pilot in that series lost 7,040 frames in six requests
from 59.936 to 60.392 s. No poll exceeded 25.61 ms. A 48.5 ms render
at 59.776 s triggered 240 ms of extra allowance. Subsequent 63.7,
104.1 and 74.1 ms renders and a 30.1 ms delivery delay exhausted the
available audio before the queue could grow. CPU 7 had already
passed to channel 6 at 58.752 s.

The last live pilot lost 1,792 frames at 33.040 s. The previous
delivery had left 181.33 ms in the ring. After the temporary 20 ms
allowance expired, the worker sent the next request with 96 ms
playable and nothing pending. It took 135.78 ms to deliver, including
132.25 ms of rendering. The longest batch took 39.19 ms. Channel 3
held the helper throughout the request. Both audio comparisons passed
in all six pilots despite the three runs with missing frames.

The final worker also replayed the timings of the 20 later pilots
separately from the original 48. It covered 17 of 20, including all
six delayed-timer recordings. The previous worker covered 14 of 20.
Three stalls still exhausted the simulated queue on both builds.
These were the live 175 ms render at 48.144 s, the combined ingress
and render delay at 5.824 s and the fixed-input cluster near 60 s.
Across the five bursts tested with 20 timer positions each, the final
worker covered 99 of 100. These timing tests use dummy PCM.

#### Nine-CPU verification of the worker changes

The six consecutive runs used the same instrumented worker, a fresh
Chrome instance and a Linux container pinned to CPUs 0–8 for each
run. Seven render workers shared one helper on CPU 7. Each run lasted
80 seconds at 48 kHz stereo with `ksmps=16`, 256-frame batches, a 20 ms
refill timer and unchanged Live watermarks of 90 and 180 ms. Each
live run sent 688 note-ons. Fixed input used the same sealed 2,325 MIDI
deliveries and 121 control writes each time.

The median samples playable audio after each 128-frame callback. The
minimum counts earlier audio remaining just before publication. Queue
and turnaround summaries exclude the first second. Audio comparison
and missing-frame counts cover the entire run.

| Run | Ch 6 release → ch 3 claim (s) | Median queue (ms) | Minimum at publication (ms) | Longest turnaround (ms) | Missing frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 1 | 29.203 → 29.235 | 82.67 | 26.67 | 62.35 | 0 |
| Live 1 | 29.320 → 29.608 | 82.67 | 45.33 | 47.18 | 0 |
| Fixed 2 | 29.187 → 30.253 | 82.67 | 16.00 | 70.03 | 0 |
| Live 2 | 29.192 → 29.363 | 82.67 | 42.67 | 76.64 | 0 |
| Fixed 3 | 29.187 → 29.352 | 85.33 | 40.00 | 113.84 | 0 |
| Live 3 | 29.187 → 29.352 | 88.00 | 0.00 | 133.63 | 768 |

The pooled queue median was **82.67 ms**. The median keyboard scheduling
offset was 97.33 ms. All 23,040,000 stereo frames matched the native
and consumed PCM references bit for bit. All six runs reused the helper
and had zero overruns. Five runs had uninterrupted playback. No worker
timer interval exceeded 26.67 ms during this series. The earlier timer
replays provide the comparison under sustained polling jitter.

Live 3 lost six 128-frame callbacks (16 ms) at 65.664 s. The preceding
32 ms request took 51.69 ms to render. With 48 ms playable and 32 ms
pending, the next request took 100.60 ms to publish, including 94.49 ms
of rendering. By the time the earlier PCM arrived and triggered a
240 ms allowance, the slow request was already in flight. The longest
poll in Live 3 was 25.53 ms. Channel 6 held the helper continuously
from 50.859 to 77.248 s.

The first two batches in the missed request took 43.47 and 31.84 ms.
Worker 1 spent 41.40 and 30.44 ms rendering them. In the first batch
its first voice bank alone used 40.23 ms of thread CPU. Worker 0 also
used 31.52 ms of thread CPU. The corresponding two Live 1 batches
each finished in under 2.3 ms. These measurements locate the delay
inside rendering but cannot identify the cause of the simultaneous
slowdown.

In a separate replay of Live 3, the revised worker missed frames at
18 of 20 timer positions. The previous worker missed at all 20. Before
the burst the two delivery costs had been about 67% and 57% of real
time. A simulation accepting the 60% and 55% thresholds in either
order still missed 256 frames at the recorded position. It raised the
two original jitter replays from 88 ms each to 93.33 and 96 ms. The
production rule remains unchanged.
