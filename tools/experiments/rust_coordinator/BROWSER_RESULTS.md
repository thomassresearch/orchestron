# Saved Lake arrangement in the browser · 28 November 2026

**Keep the Python coordinator and the Rust workers.** Across eight runs, the Rust coordinator reduced the pooled underrun callback rate by 1.4% at K=2 and 3.4% at K=4. At K=4 the direction reversed between passes. Both coordinators repeatedly exhausted the browser’s audio queue at both settings. The playback improvement on this host is too small to justify a rewrite.

## Worklet counters

| ksmps | Python callbacks | Rust callbacks | Callbacks per minute, Python → Rust | Rate reduction |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 161,120 | 159,204 | 15,957 → 15,741 | 1.4% |
| 4 | 118,610 | 114,360 | 11,728 → 11,326 | 3.4% |

Each cell with two values gives Python first and Rust second. The render/audio ratio comes from the browser refill worker’s diagnostic snapshots.

| ksmps | Pass | Measured seconds | Underrun callbacks | Callbacks/min | Rate reduction | PCM seconds consumed | p95 render/audio ratio |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 1 | 302.9 / 303.4 | 81,313 / 80,277 | 16,107 / 15,875 | 1.4% | 86.1 / 89.3 | 6.42 / 5.68 |
| 2 | 2 | 302.9 / 303.4 | 79,807 / 78,927 | 15,808 / 15,608 | 1.3% | 90.1 / 92.9 | 5.83 / 5.45 |
| 4 | 1 | 303.4 / 302.9 | 59,021 / 59,497 | 11,671 / 11,785 | -1.0% | 146.0 / 144.2 | 3.00 / 2.94 |
| 4 | 2 | 303.4 / 302.9 | 59,589 / 54,863 | 11,784 / 10,867 | 7.8% | 144.5 / 156.6 | 3.00 / 2.77 |

On pass two a separate browser-side observation recorded the counters when the ring read cursor advanced through 60 seconds of PCM after warmup. It sampled every 100 ms. Small overshoots are included below. This compares similar playback progress when the coordinators reach different musical positions in five minutes of wall time.

| ksmps | Coordinator | PCM seconds | Elapsed seconds | Underrun callbacks |
| ---: | --- | ---: | ---: | ---: |
| 2 | Python | 60.00 | 169.57 | 41,085 |
| 2 | Rust | 60.01 | 161.19 | 37,941 |
| 4 | Python | 60.01 | 97.30 | 13,983 |
| 4 | Rust | 60.01 | 92.62 | 12,227 |

## Playback and measurement

The Linux ARM64 backend and headless Chromium on macOS played the versioned *Evening at the Lake* Master-insert arrangement from the beginning, with song looping enabled. This is the saved six-melodic-track, three-drum-track sequencer performance. Instruments, musical content, mixer state, 48 kHz sample rate, browser listening settings and device were shared. Each session used the settled-control mixer, the same three native Rust workers and 256-frame coordination batches. Docker Desktop supplied four CPUs and 2 GiB memory. A test-only factory selected the coordinator before opening the session.

Each of two comparisons per block size used fresh, sequential five-minute sessions on the same host. The order was Python/Rust then Rust/Python at K=2, and Rust/Python then Python/Rust at K=4. The baseline counter was captured after a ten-second warmup following transport start and first nonzero PCM. Counts subtract that initial reading from the final AudioWorklet reading. Rates divide by the actual measured wall time, including the small capture overshoot. Empty or partial audio in one callback counts once. Adjacent starved callbacks can belong to one audible interruption.

Headless Chromium 158 used its normal refill and recovery behavior. The listening queue used 36,000 / 72,000-frame steady watermarks and reached 55,200 / 91,200 frames during recovery, with a 288,000-frame ring. The latency profile and AudioContext rate were checked across all runs. Each start and end check identified the live coordinator class, the three worker PIDs and the resolved engine block size. The canonical program and three compiled worker programs had to contain the settled-control mixer and the expected synthesis settings. Rust runs also had to show increasing native batch counts. Playback was still active with nonzero PCM and no reported frontend or worker errors at the final capture.

The intervals have equal wall duration. An underrunning session advances through less of the score, so the rendered musical position can differ between arms. Consumed PCM seconds below are calculated from the ring read cursor at 48 kHz. The runs measure the opening playback windows on this browser and machine.

## Evidence and reproduction

The raw captures, coordinator checks, progress logs and `measurements.json` are under `output/rust-coordinator/k24/browser/`. The adjacent `browser-replay.tar.gz` contains the isolated fixture server, Playwright setup and capture scripts, launcher and replay instructions. The fixture is `backend/tests/fixtures/parallel_render/evening_at_the_lake_master_insert_config.json.gz` (SHA-256 `cdac2cacba95230898affbb089a9f287ae02ecfeb4da709a399d4d9aa892fd00`). The Linux image was `sha256:0bbaff0ce0552b6df338ba4377b7d4a8ceba68a56237e0181bc0063f1662d0b9`, shared with the [native benchmark](RESULTS.md).
