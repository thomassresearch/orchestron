# Rust coordinator assessment

**Retain the Python coordinator and the Rust workers.** The saved Lake arrangement showed too little improvement in browser underruns to justify a coordinator rewrite. The Rust coordinator remains a disposable experiment. [Browser playback results](BROWSER_RESULTS.md)

## K=2 and K=4 · 28 November 2026

The two-source sequenced rack met the existing adoption criterion at K=2 on both systems. At K=4 it met the criterion on macOS. On Linux the pooled median improved by 10.5% but four of six rounds reached 10%, one short of the criterion. Lake also benefited, particularly at p95, but its results varied more. Keep the coordinator experimental. The measurements establish a workload-dependent benefit above K=1.

These measurements use the current settled-control mixer at K=2 and K=4. **Two** uses the same two-source, 16-voice sequencer fixture as the earlier K=1 study. **Lake** uses the Master-insert routing fixture with scripted notes and CCs on nine channels. Timings are native session service times. Browser underruns were outside this measurement.

Each row compares the shipped Python coordinator with the experimental Rust coordinator using the same three Rust workers. Both render 512 frames of 48 kHz stereo audio per request, in two 256-frame batches. A batch contains 128 synthesis steps at K=2 or 64 at K=4. The Rust implementation reduces parent CPU work at those boundaries. The amount of worker DSP in a request determines how much that saving can affect elapsed time.

The arrows give Python → Rust times in milliseconds. The rounds column counts median reductions of at least 10% across six balanced fresh-process rounds. Passing also requires pooled median and p95 reductions of at least 10%, a p99 increase no greater than 5%, at most 5% median drift between the two Python control arms and at least five qualifying rounds.

| Platform | Workload | K | Median ms | Median reduction | p95 ms | p95 reduction | p99 ms | Rounds | Criterion |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| macOS | Two | 2 | 4.44 → 3.43 | 22.7% | 10.54 → 6.95 | 34.0% | 11.63 → 8.32 | 6/6 | Pass |
| macOS | Two | 4 | 3.22 → 2.70 | 16.1% | 6.14 → 4.35 | 29.2% | 6.47 → 4.63 | 6/6 | Pass |
| macOS | Lake | 2 | 14.15 → 12.75 | 9.9% | 27.05 → 21.07 | 22.1% | 35.27 → 29.65 | 2/6 | Miss |
| macOS | Lake | 4 | 8.03 → 7.27 | 9.4% | 14.45 → 11.36 | 21.4% | 17.74 → 14.40 | 1/6 | Miss |
| Linux | Two | 2 | 6.32 → 5.19 | 17.9% | 12.62 → 10.46 | 17.1% | 17.19 → 13.57 | 5/6 | Pass |
| Linux | Two | 4 | 5.20 → 4.65 | 10.5% | 8.43 → 6.57 | 22.0% | 8.94 → 7.08 | 4/6 | Miss |
| Linux | Lake | 2 | 16.89 → 15.10 | 10.6% | 31.11 → 25.62 | 17.6% | 40.77 → 34.32 | 3/6 | Miss |
| Linux | Lake | 4 | 8.58 → 8.09 | 5.7% | 15.95 → 12.97 | 18.7% | 20.29 → 22.73 | 2/6 | Miss |
| Linux repeat | Lake | 2 | 16.66 → 15.21 | 8.7% | 31.87 → 25.44 | 20.2% | 41.75 → 33.55 | 1/6 | Miss |
| Linux repeat | Lake | 4 | 9.06 → 7.81 | 13.7% | 16.29 → 12.77 | 21.6% | 19.90 → 16.63 | 5/6 | Pass |

| Platform | Workload | K | Median parent CPU ms | Requests exceeding 10.67 ms | Python A/A drift |
| --- | --- | ---: | ---: | ---: | ---: |
| macOS | Two | 2 | 1.89 → 0.86 | 3.2% → 0.6% | 1.0% |
| macOS | Two | 4 | 0.99 → 0.47 | 0.0% → 0.0% | 0.1% |
| macOS | Lake | 2 | 1.99 → 0.46 | 80.4% → 69.5% | 1.3% |
| macOS | Lake | 4 | 1.08 → 0.32 | 15.8% → 6.9% | 1.5% |
| Linux | Two | 2 | 2.14 → 0.99 | 17.4% → 4.3% | 0.5% |
| Linux | Two | 4 | 1.17 → 0.59 | 0.1% → 0.0% | 1.6% |
| Linux | Lake | 2 | 2.19 → 0.52 | 88.3% → 77.3% | 7.0% |
| Linux | Lake | 4 | 1.16 → 0.32 | 29.9% → 19.0% | 3.3% |
| Linux repeat | Lake | 2 | 2.18 → 0.55 | 89.7% → 78.8% | 0.2% |
| Linux repeat | Lake | 4 | 1.15 → 0.30 | 31.1% → 17.4% | 1.6% |

The Linux Lake K=2 repeat brought Python A/A drift down from 7.0% to 0.2%. Median gain was 8.7% in the repeat, while p95 improved by 20.2%. At K=4, the first Linux Lake run showed a 12.0% p99 increase. The repeat instead improved p99 by 16.4% and passed the criterion. Both runs are reported because the Linux tail result varied in direction.

On the two-source rack at K=2 the Rust coordinator brought p95 within the 10.67 ms of audio delivered per request on both systems. For Lake at K=2, even the optimized median exceeded 10.67 ms on both systems. At K=4 its median fit the budget, while its p95 still exceeded it. Browser buffering can absorb some slow requests, so these deadline counts measure service headroom.

Each row includes 2,304 timed Python requests and 1,152 timed Rust requests. Each trial first warms up for 2,048 frames. Separate untimed runs matched PCM, meters, MIDI, transport markers, status, canonical CSD and final cursor exactly between coordinators. The harness verified matching layouts, native Rust batch execution and cleanup. Both systems used Csound 6.18.1 and the Cython sequencer.

Revision `44b1cd3`, with the experiment extended for these block sizes. Linux ran on Docker Desktop on the same ARM64 host, with four CPUs, 2 GiB memory and a 64 MiB shared-memory limit. Image `sha256:0bbaff0ce0552b6df338ba4377b7d4a8ceba68a56237e0181bc0063f1662d0b9` overlays the checkout on the original coordinator experiment image. The benchmark and Python runtime source hashes matched across platforms. The local evidence directory is `output/rust-coordinator/k24/`. [Reproduction instructions](README.md)

- `macos/report.json` — `b56677d93ad1f4a4789a22df3df0e290d8cecfcbe164b278dd11f5aaf0a4dc38`
- `linux/report.json` — `106af72fedb1005ef1dbe21eb3d339d394c65924b72669b658206b86828a6b32`
- `linux-repeat/report.json` — `b2a79cca4d0fe091472866fb56d428511fd152650f38717a5cd9967ee12fec94`

## K=1 and K=32 · 27 November 2026

**Keep the shipped Python coordinator as the default.** For K=32 with the default 256-frame batch, Rust saved 0.04–0.23 ms per request at the median across the six platform/workload combinations. The Lake probe showed the largest median improvement, 5.5% on Linux. The two-instrument workload with the minimum 32-frame batch changed by 1.9% on macOS and 0.9% on Linux.

**The K=1 workload passed the criterion on both systems.** Median request time fell from 7.74 to 5.80 ms on macOS and from 10.02 to 7.87 ms on Linux. All twelve paired rounds cleared a 10% median improvement. P95 fell from 19.63 to 12.71 ms and from 21.24 to 13.71 ms respectively. Even with Rust, those p95 values exceed the 10.67 ms of audio a request delivers.

| Platform | Workload | Batch frames | Python median ms | Rust median ms | Median reduction | p95 reduction | p99 reduction | Python A/A median drift |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| macOS | Realtime 2 | 256 | 3.459 | 3.422 | 1.1% | 5.0% | 6.1% | 1.0% |
| macOS | Realtime 4 | 256 | 4.073 | 3.971 | 2.5% | 7.8% | 7.5% | 0.4% |
| macOS | Lake probe | 256 | 4.141 | 4.095 | 1.1% | 9.0% | 4.6% | 2.5% |
| macOS | Two, K=1 | 256 | 7.743 | 5.799 | 25.1% | 35.3% | 35.1% | 0.7% |
| Linux | Realtime 2 | 256 | 6.172 | 6.050 | 2.0% | 4.8% | 10.2% | 0.2% |
| Linux | Realtime 4 | 256 | 6.810 | 6.689 | 1.8% | 7.6% | 47.0% | 1.0% |
| Linux | Lake probe | 256 | 4.226 | 3.995 | 5.5% | 9.2% | 7.3% | 0.7% |
| Linux | Two, K=1 | 256 | 10.018 | 7.867 | 21.5% | 35.4% | 34.8% | 0.6% |
| macOS | Realtime 2 | 32 | 4.704 | 4.613 | 1.9% | 1.8% | 1.9% | 0.2% |
| Linux | Realtime 2 | 32 | 7.744 | 7.671 | 0.9% | 0.4% | -2.8% | 0.0% |

K means Csound’s synthesis block size (`ksmps`). All rows use K=32 except those marked K=1. Linux Realtime 4’s 47% pooled p99 reduction is sensitive to outliers. One Python B trial accounted for 33 of the 37 Python requests above 10.67 ms, while each of the six Python A trials had a p99 below 9 ms.

Median parent CPU time for K=1 dropped from 3.36 to 1.38 ms on macOS and from 3.89 to 1.74 ms on Linux. At K=32 with default batching the parent used only 0.23–0.30 ms per request with Python. K=1 has 256 synthesis steps per default batch. Avoiding per-step meter dictionaries and repeated Python descriptor construction can save much more work there. The benchmark varies both implementation and language and does not attribute a fraction of the gain to either optimization alone.

## What was measured

Each request produced 512 stereo frames at 48 kHz, or 10.67 ms of audio. Each trial rendered 2,048 warmup frames followed by 98,304 measured frames in 192 requests. Each configuration ran six fresh-process rounds in all six orderings of Python A, Python B and Rust. Both Python controls used the shipped coordinator. All three arms used the same three Rust workers, Csound programs, batch size, Cython sequencer and callbacks. Timing covered the session render call. The CPU measurement covers the parent process and excludes the worker processes.

The default coordination batch was 256 frames. The additional 32-frame run repeats the same two-instrument workload, engine settings and request size with eight times as many coordination barriers. The Lake case uses the versioned *Evening at the Lake* Master-insert instrument and routing fixture with a repeating nine-channel MIDI/CC probe. The K=1 case uses a separate fixture. These service measurements cover the native rendering portion of playback. Browser buffering, audible latency, long-running underruns and x86 hosts would need separate measurements.

The assessment used the earlier worker experiment’s criterion, set before timing. Median and p95 request times must both fall at least 10%, p99 may rise at most 5%, Python A/A median drift must be at most 5%, and at least five of six paired rounds must show a 10% median gain. A positive percentage below denotes a shorter request with the Rust coordinator.

## Correctness and reproducibility

Before timing each case, both coordinators ran separate traces and had to match the full PCM byte stream, scheduled MIDI, meter and transport-marker sequences, status, final cursor and canonical CSD. Every trial checked the plan, artifact, worker count, coordination size and cleanup. The trial harness counts native batches to verify the candidate actually ran. The macOS and Linux cases exercised their respective native completion transports.

All 16 additional macOS checks passed. These cover exact output and meters with partial batches and resampling, sample playback and source cancellation, mailbox splitting without draining MIDI twice, oversized-command rejection, corrupt or duplicate completions, worker death, timeout, concurrent Stop and cleanup.

macOS ARM64 used an explicit four-CPU admission budget. Linux ARM64 ran in a disposable Docker Desktop container with an enforced four-CPU quota, 2 GiB memory and 64 MiB shared memory. Timing runs were sequential across platforms. Normal host activity was uncontrolled. The Python A/A drift and per-round comparisons give a measure of that variation. See the [build and rerun instructions](README.md).

## Evidence

Local raw reports and per-trial samples are under `output/rust-coordinator/`. Each report records native source/binary hashes, runtime versions and plan identities. These report hashes identify the completed runs:

- `macos/report.json` — `7ac33e50a3e0b09d1f8b30c941b5d12d287d38edd59ceeb8c2d3bdb3d2a859c9`
- `linux/report.json` — `7d7703d191b1a704e7a597a8132e8819b0b4411e68b6f3529fbee5154fa2cca5`
- `macos-batch32/report.json` — `a7f10d2b4ae93642de427f36d3774b6fbaf82b6d26e9194407f03fc150591218`
- `linux-batch32/report.json` — `65296b5156a05c56974a02a11d10796e6edee8af4b1d19c7e88a4ea6111f992e`

Host source revision was `28be642dc538b92f0d9cc190fd368ea32266a2ac`. The Linux experiment image was `sha256:15b0df8085cda76bc8e40c656aab054a13242c00f0d2673263fd18612dd7488a`. The benchmark and fixture sources matched across both platforms.
