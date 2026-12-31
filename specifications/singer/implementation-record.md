# Singer phase 0 — CPU feasibility on Apple Silicon

[Phase 7 qualification](phase-7.md) · [Plan](implementation-plan.md) · [Test harness and reproduction](../../tools/singer_phase0/README.md) · [Measured results](measurements/summary.json) · [Acceptance matrix](acceptance.md)

**Correction, 19 December 2026.** The [underrun investigation](underruns.md) supersedes the playback conclusions below. The original fixture consumed ten minutes of audio but stopped sequencing backing notes after 312.5 seconds. Its zero counts for prepared playback did not reproduce. Concurrent inference timings in this record therefore include a lighter second half. The original files and numbers are preserved for comparison.

**Decision — prepare the required takes before Play.** The tested four-CPU Docker worker can generate one solo line faster than it plays on average. It cannot guarantee a delivery deadline. Queue edits for preparation after Stop, retain the previous take, and never wait in a refill. Phase 1 has not started.

## Measurement boundary

Measured 18–19 December 2026 UTC. Base revision `bb5d1350f010f402465409f035d2578dcfab7142` on branch `codex/singer-phase-0`. The six prior design documents and standalone CHiAKi prototype were local, untracked inputs at the start. Commit `0214da62` records the design and four required Python modules. The benchmark code is isolated in `tools/singer_phase0`. The fixture uses independently stored [note and lyric data](../../backend/tests/fixtures/singer/phrases.json), in 512-sample acoustic frames at 44,100 Hz. The real-bank proof imports the standalone prototype read-only. Neither the app nor the synthetic test needs a voicebank.

| Component | Measured configuration |
| --- | --- |
| Computer | Apple M2 Max, 12 CPU cores, 96 GiB, macOS 15.8.3 build 24H241 |
| Docker | Desktop 4.103.0, Engine 29.10.2, Compose 5.8.1, Linux arm64 VM, 12 CPUs, 67,303,403,520 bytes of memory |
| Singer | Linux arm64, Python 3.12.16, ONNX Runtime 1.32.0, NumPy 2.5.5, soxr 1.0.0. One active request, four intra-op threads, idle spinning disabled, 4 CPU quota, 4 GiB memory limit |
| Voice | **Vocal: CHiAKi (DiffSinger)** v1.8.1, [terms](https://chiaki.ch/en/character/chiaki#chiaki-terms), 10 pitch, 40 variance and 20 acoustic steps. Eight model sessions verified CPU-only |
| Orchestron | Local app image `88c7464fe706`, Python 3.13.18, Csound 6.18 double precision, 48 kHz, ksmps 32, performance logging disabled. The worker, Score preparation and workload source hashes matched the checkout |
| Browser | Headless Chrome 159.0.8154.108 on the Mac, 48 kHz interactive AudioContext. Repository browser worker and AudioWorklet. Local Live settings, 90/180 ms steady and 180/320 ms startup watermarks, up to 96 blocks per pull. Mute after the worklet |

The application running before the test was left alone. Two separate test containers ran the same [realtime_4](../../backend/tests/fixtures/parallel_render/qualification_workloads.json) workload concurrently. Each had a four-CPU quota and 6 GiB limit. Each sequenced 16 voices across four instruments at 240 BPM with six ladder filters per voice, delay paths and mixer routing. One used the single worker and Python sequencer. The other used three parallel workers and the Cython sequencer. They are two concurrent stress cases. Differing sequencers and competition for VM resources preclude comparing their speeds as an isolated experiment.

## CPU rendering

End-to-end times start at the client request and include pronunciation, eight neural stages, stereo conversion, local socket transfer and verification. They exclude image build, container creation, later project storage and browser startup. Each warm observation performs new inference. English contains 9.903 seconds of audio with 9.009 seconds of notes. German contains 9.067 seconds with 8.127 seconds of notes. The RTF columns divide median synthesis time by total and note-only duration respectively. Note-only time excludes written rests and is not a measured voicing detector.

| Workload | Language | Warm n | Median request | p95 request | Median synthesis | RTF total / notes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 4 CPUs, solo | EN | 20 | 7.259 s | 8.732 s | 7.231 s | 0.730 / 0.803 |
| 4 CPUs, solo | DE | 20 | 6.716 s | 7.103 s | 6.699 s | 0.739 / 0.824 |
| 4 CPUs, concurrent | EN | 19 | 7.171 s | 7.459 s | 7.142 s | 0.721 / 0.793 |
| 4 CPUs, concurrent | DE | 20 | 6.578 s | 6.634 s | 6.561 s | 0.724 / 0.807 |
| 2 CPUs, concurrent | EN | 22 | 13.171 s | 13.405 s | 13.142 s | 1.327 / 1.459 |
| 2 CPUs, concurrent | DE | 24 | 12.065 s | 12.142 s | 12.046 s | 1.329 / 1.482 |

The four-CPU runs scheduled 20 warm demo passes per language. One English request straddled browser startup and was excluded from concurrent timing. For the two-CPU mitigation run, use every fully overlapping warm demo. Client requests occupied 598.37 of 598.75 seconds and 598.57 of 598.93 seconds of shared playback respectively. The small difference between the four-CPU idle and busy medians does not establish a speedup under load. The Mac's earlier native 12-thread results used different CPU allocations, runtimes and output preparation. Do not attribute the full difference to virtualization.

For the loaded English demo the median variance, acoustic and vocoder stages alone took approximately 2.66, 2.26 and 1.84 seconds. Median time outside the service was about 4 ms. Reusing a take saves much more time than optimizing socket transfer. Each warm demo group returned a different digest on every pass.

### Request time by phrase length

Median wall seconds from three fresh syntheses per cell with four CPUs. Short phrases use the first two or five notes. Longer ones stretch the whole melody or repeat it twice. These are different musical inputs, so avoid interpreting small differences as a language cost.

| Actual audio | EN alone | EN concurrent | DE alone | DE concurrent |
| ---: | ---: | ---: | ---: | ---: |
| 1.498 s | 1.476 | 1.479 | 1.479 | 1.432 |
| 4.505 s | 3.588 | 3.544 | 3.598 | 3.481 |
| 9.996 s | 7.352 | 7.203 | 7.295 | 7.122 |
| 20.004 s | 13.974 | 13.853 | 14.050 | 13.849 |

A browser smoke test overlapped the initial English duration sweep. The table uses a [full isolated repeat](measurements/isolated-lengths-en.jsonl) for all four English solo lengths. The [original log](measurements/solo-en.jsonl) retains the earlier measurements. The short case leaves about 20 ms of margin in English, far too little to rely on just-in-time synthesis.

### Installation, restart and cancellation

The installer verified the three local archive hashes and unpacked the bank into a dedicated named volume. The running service had no network, no published port, a read-only root and model mount, UID/GID 10001 and a mode 0660 Unix socket. The separate non-root client received and validated finite, nonzero stereo 48 kHz float32 bytes. No weights, archives or synthesized audio are included in the measurement files.

Three fresh service starts each loaded English first, then created fresh German model sessions in that process. Median first-request times were **7.737 s** EN (7.696–7.819 s) and **7.066 s** DE (7.061–7.195 s). Median model setup took 0.500 and 0.356 s respectively. The OS file cache was warm. The three first takes for each language had three different hashes. Never assume restarting regenerates the same performance. Preserve selected PCM.

The peak process RSS for the four-CPU duration sweeps stayed below 1.8 GiB. A loaded service used 0.0028 CPU seconds over a three-second idle observation. The [cancellation check](measurements/cancel.json) closed the client 100 ms after acceptance of a 20-second request. The worker observed cancellation at a model boundary and served a status response 677 ms from submission. A subsequent German request succeeded. This single observation is not a worst-case bound for an uninterruptible native call.

Both Linux architectures installed binary wheels. The [amd64 smoke render](measurements/amd64.jsonl) under Docker Desktop emulation returned 1.498 s of valid stereo in 3.787 s, using eight CPU sessions. It proves compatibility on this emulator only. Native Linux amd64 throughput remains unmeasured.

## Playback under load

Each row covers ten minutes of audio consumed in Chrome. The browser and transport are live. The test adapter drives Orchestron's existing sequencer, mixer and renderer. It sums a second, finite Csound voice carrying the prepared German phrase after the backing mix. It does not require a new production opcode. The primary comparison is between the same playback with and without simultaneous inference.

| Condition | Single underruns | Parallel underruns | Single refill p50 / p95 / p99 / max, ms | Parallel refill p50 / p95 / p99 / max, ms |
| --- | ---: | ---: | --- | --- |
| Backing only, Singer stopped | 4 | 0 | 8.99 / 67.54 / 68.87 / 91.76 | 8.01 / 36.47 / 37.24 / 57.48 |
| Backing only, models resident and idle | 72 | 30 | 10.85 / 67.09 / 68.37 / 182.91 | 9.68 / 36.28 / 37.43 / 191.09 |
| Backing and prepared take, Singer stopped | 0 | 0 | 10.05 / 67.48 / 68.25 / 83.90 | 8.86 / 36.58 / 36.99 / 43.42 |
| Prepared plus four-CPU inference | 0 | 8 | 8.89 / 69.20 / 70.27 / 88.94 | 8.17 / 37.92 / 39.89 / 85.78 |
| Prepared plus two-CPU inference | 44 | 14 | 9.53 / 69.33 / 70.58 / 119.31 | 7.63 / 38.13 / 40.23 / 110.45 |

Underruns count AudioWorklet callbacks with insufficient queued audio. Adjacent callbacks may represent one audible gap. Refill time is measured in the backing process, excluding WebSocket delivery and browser scheduling. The counters measure software playback, not a physical audio loopback. The control run also saw underruns. These individual stress runs cannot isolate the cause of each lost quantum. They do show why the lower thread count alone is insufficient. Both CPU quotas and thread counts were changed together. The second run used repeated demo requests, so it tests a mitigation rather than a controlled scaling law.

## Reader and portable audio

The [finite test voice](../../tools/singer_phase0/reader.py) feeds a stereo Csound input buffer from either a whole immutable file or a ring of four 8,192-frame float32 pages. Only the producer process reads files. The ring holds 262,144 bytes or 683 ms at 48 kHz. The reader processes partial first and last blocks in memory. A deliberately short stereo impulse train wraps many times. The German take exercises recorded audio. Each test reads from source frame 113, enters at output frame 13 and cuts 19 frames before the end. The cut is set during playback.

| Input | Sample rate | ksmps | Preloaded render | Paged render |
| --- | ---: | ---: | ---: | ---: |
| Stereo impulses | 44,100 | 1 | 51.61 ms | 56.70 ms |
| Stereo impulses | 44,100 | 32 | 2.01 ms | 2.42 ms |
| Stereo impulses | 48,000 | 1 | 55.85 ms | 60.82 ms |
| Stereo impulses | 48,000 | 32 | 2.18 ms | 2.49 ms |
| German take | 48,000 | 1 | 58.45 ms | 61.74 ms |
| German take | 48,000 | 32 | 2.18 ms | 2.42 ms |

One smoke timing per cell for one second of output rounded down to a full k-block. Setup is excluded. All 12 comparisons matched the expected float32 samples exactly with zero missed frames. The reader retained 32,768 published frames after producer exit, then returned silence and counted the deliberately missing frame. For each input the 48 kHz ksmps 1 output also matched a standalone Csound CLI render using a trimmed float WAV, a relative `diskin2` reader and a relocated directory. This proves the file-reader boundary. It does not exercise the production CSD exporter.

**Reader choice.** Preload short, frequently reused takes within a resident byte budget. For long material, prefill four pages per active stereo reader from a persistent producer. The German paged setup cost 307–331 ms versus 9–11 ms for preload, largely due to starting a Python process. Avoid a new process per phrase. The diagnostic uses Python synchronized counters and allocations. Production needs a preallocated, nonblocking handoff with generation-checked handles on the owning worker. Test the final Csound bridge again before use in the app.

## Phase 0 exit and limits

| Gate | Result on this Mac |
| --- | --- |
| D1, image and isolation | Native arm64 and emulated amd64 CPU inference worked. Three pinned archives, offline runtime, no GPU. Clean release installation and a physical amd64 host remain unqualified. |
| D3, generation | Both languages, four durations, warm and cold runs, and two inference CPU caps measured. The VM remained at 12 CPUs. No host settings were changed to simulate 4- or 8-vCPU VMs. No choir measurements are claimed. |
| D4, ten-minute playback | Original result withdrawn for sustained load. See [corrected trials and decision](underruns.md). |
| P1, reader timing | [Reader evidence](measurements/reader.json) covers both rates and k-periods using synthetic stereo with at least 100 wraps, plus German audio at 48 kHz. Full browser runs covered 48 kHz, ksmps 32 and one sequencer implementation per renderer. The complete cross-product and app scheduling remain future integration tests. |

**Initial admission policy for later implementation.** Use one active solo pass, up to four inference threads and 4 GiB service memory on this host when transport is stopped. Cap each request at 20 s on the bank grid, with at most 8 MiB of returned audio. The longest test rounds to 20.004 s and needs 7,681,536 bytes. Bound concurrent resident pages by physical copies, including handovers. Reject an unprepared launch or keep the previous coherent take when there is no capacity. Finish or cancel in-flight work, verify the required cached assets and prefill before playback. See the [follow-up](underruns.md) for service residency and buffer settings.

The stress runs are one observation per condition on a shared desktop. Both worklets ran at once. The order was four-CPU inference, prepared, two-CPU inference, backing only and idle. The prepared trial completed before a shell edit interrupted the sequence during teardown. Its two saved worklet records and render summaries passed the full-duration checks. The remaining stages were started separately. The isolated fixture deliberately avoids project persistence, actual Singer graph integration and exporter changes.

The [measurement directory](measurements/) contains raw JSONL request and refill summaries, browser counters, cold runs and the aggregate. Regenerate the latter from the repository root with `.venv/bin/python tools/singer_phase0/report.py specifications/singer/measurements`. The report checks fixture identity across runs, sample counts, complete overlap for included requests, and CPU provider use. Keep the original measurements when rerunning on other hardware.
