# Singer phase 0 — Investigating browser underruns

[Original measurements](implementation-record.md) · [Diagnostic results](measurements/underruns.json) · [Reproduction](../../tools/singer_phase0/README.md#diagnose-refill-delays)

**The Live audio buffer sometimes ran out before the next Csound refill arrived.** The large counts also occurred with Singer stopped and with its threads frozen. The idle service consumed very little CPU. The original counters cannot identify what delayed each individual refill. The repeats identify two ways the buffer ran dry, including a delay shared across both renderers.

## What a count means

The [AudioWorklet](../../frontend/src/audio/browserClockProcessor.js) adds one to its counter on every callback that has insufficient PCM. Each callback here represents 128 frames at 48 kHz, or 2.667 ms. Each completed refill supplied 3,072 frames, exactly 24 callbacks. The original 72 and 30 counts therefore represent 192 and 80 ms of missing audio assuming whole quanta. The original logs contain no timestamps for the individual misses. In the repeats we verified whole quanta and counted distinct gaps by changes in the cumulative counter between consecutive buffer writes. After each write there is enough new PCM to separate consecutive gaps. The worklet emits zeros during starvation and resumes at the next available frame. All trials used muted software playback.

The [worker](../../frontend/src/audio/browserClockWorker.ts) polls every 20 ms. It can request more PCM while an earlier request is still in flight. The Live 90/180 ms settings guide refills. They do not guarantee 90 ms of playable audio at every instant. Our adapter serves requests serially. A new 64 ms chunk sometimes takes more than 64 ms to render, and a pending request cannot be played. Only a completed write to the ring extends the deadline.

## Repeating the original conditions

19 December 2026 UTC, branch `codex/singer-phase-0`, based on `ac92565e`. Same [Mac, Docker VM, fixture and engine settings](implementation-record.md#measurement-boundary), CPU-only CHiAKi, browser and simultaneous backing pair. We pinned the original backing image `88c7464fe706` and Singer image `0f001f246fad` locally. Each row ran for 600 seconds of consumed audio per renderer. The first two numeric columns give **missed callbacks / gaps**. Times in the last two columns measure rendering in the adapter and exclude browser and WebSocket scheduling. All prepared cases used the same saved German take.

| Original fixture, Live 90/180 ms | Single | Parallel | Single p50 / p95 / p99 / max (ms) | Parallel p50 / p95 / p99 / max (ms) |
| --- | ---: | ---: | --- | --- |
| Singer warm and idle | 6 / 2 | 8 / 1 | 9.36 / 68.05 / 69.65 / 103.85 | 7.73 / 37.02 / 38.18 / 68.26 |
| Singer stopped | 54 / 6 | 56 / 1 | 9.80 / 67.87 / 68.90 / 128.84 | 8.23 / 36.91 / 38.15 / 238.59 |
| Singer warm and frozen | 52 / 3 | 20 / 1 | 9.59 / 67.99 / 69.35 / 164.96 | 8.00 / 36.80 / 37.53 / 149.66 |
| Prepared, Singer stopped | 66 / 14 | 26 / 3 | 9.39 / 69.59 / 71.24 / 201.85 | 7.51 / 38.78 / 40.01 / 161.36 |
| Prepared, 4 CPU inference | 100 / 10 | 64 / 4 | 10.13 / 70.68 / 73.73 / 218.52 | 8.23 / 39.93 / 46.61 / 191.55 |
| Prepared, 2 CPU inference | 54 / 5 | 46 / 4 | 10.13 / 69.75 / 70.81 / 137.65 | 8.06 / 38.30 / 39.45 / 115.25 |

### What the timing shows

- **Idle Singer.** We warmed English and German and kept the German sessions resident. Over 613.82 seconds bracketing both streams, the service process used 4.233 ms CPU and its entire container used 16.806 ms, including status calls. The process blocks on socket accept between requests. Freezing the warm container during playback still produced substantial gaps. The before and after status calls for this control necessarily ran outside the freeze.
- **Slow refills.** In the idle repeat, single pull 115 arrived 101.44 ms after the preceding write with only 90.67 ms queued then. Rendering took 98.84 ms. That deficit cost four callbacks. Pull 3224 followed a 101.89 ms render. Only 64 ms remained at the preceding write and the next write took 67.94 ms, costing two callbacks. Neither event overlapped a measured garbage collection or a long timer gap. The owner thread was charged almost the full render interval.
- **Shared delays.** The idle parallel worker sent pull 9292 with 69.33 ms playable. Its round trip was 88.88 ms, including 48.86 ms of rendering. Independent 10 ms timers on the Mac and in both containers went 39–45 ms between ticks around dispatch. With Singer stopped, both container timers went 53–57 ms between ticks together. Parallel pull 94 then took 238.60 ms to render. One 305.69 ms interval between writes with 154.67 ms buffered accounted for all 56 parallel misses. In the frozen control both renderers again missed deadlines together.
- **Scope of attribution.** The paired delays are consistent with host or VM scheduling disturbances. A guest thread can accumulate CPU time during a host stall. The measurements cannot assign that interval to a particular macOS process or hypervisor operation. No backing container reported CPU quota throttling, memory pressure or owner-thread major faults in this series. No observed loss coincided with a recorded Python GC pause of 2 ms or more. Prepared playback had zero page misses. These observations distinguish a late refill from a missing vocal page.

### Controlled delay

We delayed pull 97 by 250 ms once per renderer with Singer stopped in two 15-second checks. At 90/180 ms the result was 76 single callbacks across three gaps and 68 parallel callbacks in one gap. The single renderer lost 70 callbacks during the initial delay and six while catching up. At 300/600 ms the same delay produced **zero** on both. Only the two steady watermarks changed. This reproduces the mechanism independently of inference. It does not establish the cause of the original outliers.

## Fixing the workload

The [backing fixture](../../backend/tools/_parallel_render_workload.py) specifies 10,000 transport steps. The [transport](../../backend/app/models/sequencer_constants.py) counts eight steps per beat independently of the local four-step grid. At 240 BPM, 10,000 ÷ 8 ÷ 4 = 312.5 seconds. The idle single renderer averaged 50–52 ms per pull in minutes 1–5 and about 5.5 ms in minutes 7–10. The original prepared-only result of zero underruns cannot establish ten minutes of sustained performance. Its inference timings also mixed two different levels of backing load.

The [test adapter](../../tools/singer_phase0/backing.py) now sets the end to 19,872 transport steps (621 seconds) for the bounded 600-second trials. It measures the peak of the backing signal before mixing vocals. For each full second it uses only pulls entirely inside that second. The report requires at least 600 such seconds and a peak above 0.01 in every second. The shared fixture and the application are unchanged.

## Sustained ten-minute runs

Both renderers had active backing in every second. The reported minimum peak per second was 0.0905. All six 300/600 ms conditions had zero missed callbacks and zero missing vocal frames. The higher steady watermarks were set in the benchmark only. Startup remained 180/320 ms, with the same app worker, request size, CPU limits, mixer and Csound configuration.

| Sustained workload | Steady ms | Single callbacks / gaps | Parallel callbacks / gaps | Single p50 / p95 / p99 / max (ms) | Parallel p50 / p95 / p99 / max (ms) |
| --- | ---: | ---: | ---: | --- | --- |
| Idle | 90/180 | 140 / 12 | 58 / 4 | 64.12 / 68.50 / 69.82 / 295.27 | 35.03 / 37.45 / 40.06 / 217.98 |
| Stopped | 90/180 | 124 / 21 | 38 / 3 | 66.89 / 71.01 / 74.34 / 182.95 | 36.03 / 39.33 / 44.08 / 179.81 |
| Idle | 300/600 | 0 / 0 | 0 / 0 | 63.38 / 69.12 / 72.00 / 169.15 | 35.32 / 37.47 / 40.41 / 137.70 |
| Stopped | 300/600 | 0 / 0 | 0 / 0 | 63.28 / 67.69 / 69.31 / 159.61 | 35.34 / 37.51 / 40.25 / 120.75 |
| Prepared, stopped | 300/600 | 0 / 0 | 0 / 0 | 63.42 / 67.55 / 68.80 / 226.71 | 35.22 / 37.53 / 38.35 / 180.06 |
| Prepared, idle | 300/600 | 0 / 0 | 0 / 0 | 63.91 / 67.99 / 69.17 / 109.57 | 35.88 / 37.79 / 39.48 / 78.72 |
| Prepared, 4 CPU inference | 300/600 | 0 / 0 | 0 / 0 | 67.98 / 70.77 / 72.24 / 115.20 | 37.55 / 39.95 / 46.00 / 116.94 |
| Prepared, 2 CPU inference | 300/600 | 0 / 0 | 0 / 0 | 67.84 / 70.35 / 73.69 / 341.47 | 37.21 / 39.44 / 44.92 / 175.60 |

**One gap reproduced the original count of 72.** About 594 seconds into the sustained idle run, single pull 9281 arrived 296.05 ms after the previous write, which had left 106.67 ms of playable PCM. The worklet lost 72 callbacks. Parallel pull 9265 was late at the same time, costing 46 callbacks. Both independent Docker timers showed repeated delays during that window. The Singer process used 4.133 ms of CPU over 614.05 seconds and its cgroup used 13.889 ms. This is a measured example of how the original count could occur. The original timing sequence remains unknown.

With Singer stopped, the single renderer lost fewer callbacks across more gaps. Both conditions showed late refills. The stopped control ran last, after the buffered series. Differences in the size of individual stalls dominate these totals. The observations do not establish a measurable penalty from keeping the service resident.

The buffered idle run used 4.545 ms of Singer process CPU over 614.07 seconds. Playing a prepared take with the service warm and idle used 4.045 ms over 615.02 seconds. The slowest render across the buffered series took 341.47 ms. The preceding write left 448 ms of audio and the next arrived after 342.16 ms. More queued audio covered that delay.

### Synthesis while both mixes played

The client was busy for 598.30 of 598.70 seconds with four CPUs and 598.45 of 598.85 seconds with two. Only fully overlapping warm requests are included. The four-CPU case used 20 fixed demo passes plus three repetitions of each phrase length per language. The two-CPU case used repeated demos. Each pass ran fresh CPU-only inference. RTF divides median synthesis time by total audio duration.

| CPU budget | Language | Warm demos | Median / p95 request (s) | Synthesis RTF |
| ---: | --- | ---: | ---: | ---: |
| 4 | EN | 20 | 7.320 / 7.722 | 0.736 |
| 4 | DE | 20 | 6.749 / 6.772 | 0.742 |
| 2 | EN | 22 | 13.187 / 13.411 | 1.328 |
| 2 | DE | 23 | 12.180 / 12.630 | 1.341 |

For the 1.498, 4.505, 9.996 and 20.004 second phrases, median four-CPU request times were 1.526, 3.662, 7.396 and 14.093 seconds in English and 1.498, 3.626, 7.351 and 14.087 seconds in German. Short requests still have little or no margin.

## Phase 0 decision

**Allow the service to remain warm for prepared playback on this fixture.** Finishing or cancelling inference before Play and prefilling prepared PCM remains the conservative choice. Unloading an idle model has no demonstrated benefit for these underruns. The larger queue also tolerated continuous inference in these two trials. They provide no guarantee that a requested phrase will be ready by its musical deadline.

For sequenced playback on this Mac, 300/600 ms is the tested option for the two concurrent mixes. The cost is slower response to live changes. In the sustained idle comparison, median playable audio at dispatch increased from 96 to 395 ms for single and from 80 to 293 ms for parallel. Physical input-to-output latency was outside the measurement scope. Keep the app defaults unchanged. The Live 90/180 ms setting remains unqualified for this load.

This is one trial per condition on a shared desktop. Differences between individual maxima cannot rank service configurations. The tests use a disposable adapter, two simultaneous renderers with different sequencers, and one Chrome build. They do not test every engine setting, duplicate event delivery in a future integration, or other hardware. The [diagnostic JSON](measurements/underruns.json) contains the recorded loss intervals, slowest deliveries, per-minute timings, cgroup and process counters and inference distributions. Full per-pull logs remain under `output/singer-phase0/traces/`. No application changes or phase 1 work are included.
