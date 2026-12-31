# Singer phase 7 qualification

**Qualification incomplete.** Single-renderer playback recorded eight worklet underruns with concurrent inference and four in a repeat with new jobs held back. [Parallel playback](#ten-minute-playback-trials) passed on this Mac. Native Linux amd64 and a second installed voice remain unverified. See the [release checklist](../../documentation/docker_images.md#qualify-singer-before-tagging), [acceptance criteria](acceptance.md) and [reproduction guide](../../tools/singer_qualification/README.md).

## Scope and release controls

19 December 2026. Apple M2 Max, 96 GiB, macOS 15.8.3, Docker Desktop Linux arm64, 12 virtual CPUs, 67,303,403,520 bytes VM memory. The companion uses CPUExecutionProvider, four inference threads, a four-CPU quota, 4 GiB memory, 256 MiB scratch and no network. Tested **Vocal: CHiAKi (DiffSinger) v1.8.1** from verified local archives. Its model volume occupied 506,616 KiB. The [voice terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) remain a distribution review item. No weights or project audio accompany this record.

The [release build](../../.github/workflows/docker-publish.yml) now uses the Dockerfile default with authoring enabled. To reproduce the playback-only trials, build the app with `--build-arg SINGER_AUTHORING=0`. In that build the Score and rack show a playback notice and the app refuses to contact the private socket. Existing projects keep their assignments and vocal data. This deployment mode preserves native imports. The [diagnostic stack](../../tools/singer_qualification/images.yaml) used separate containers, loopback ports and volumes throughout. No registry changes, merges, browser buffering changes, worker batch changes or admission-policy changes.

| Tested local images | App ID | Companion ID |
| --- | --- | --- |
| Previous compatible pair | `4522b1e32722` | `b8caa42a5c40` |
| Reader | `a12a218ada34` | `0abcfd7fc3bd` |
| Authoring candidate | `1982892ce6f0` | `0abcfd7fc3bd` |

The initial probes used app `94ceb15b467d` before adding the release switch and help text. The candidate, reader, upgrade, offline browser and export trials used the rebuilt pair. These are local image IDs. An authoring tag still requires a review of both published revision labels, a pull rehearsal and the gates below.

## Acceptance evidence

| Cases | Observations and limits |
| --- | --- |
| S1, S2, S6 | Graph, direct binding, disabled, detached, ARP and dormant cases are covered by [model](../../backend/tests/test_singer.py), [store](../../frontend/src/store/singer.test.ts) and [playback](../../backend/tests/test_singer_playback.py) tests. [The prior browser round trip](phase-4.md) exercised reassignment. A second installed voice was unavailable. |
| S3, S4, S5 | English and German note and word counts, melisma, rejected assignments, word-local errors, hidden material, copy, Undo and scoped history use deterministic fixtures. Real lexicon checks include a German compound, missing English word, manual `d i ch`, nucleus, onset, phone weights and incompatible alphabet. Not every edit combination was repeated interactively. |
| S7 | [Control probe](../../singer/tests/check_cpu.py) checked a +100 cent offset, late 5 Hz vibrato, gain 0.501187 at −6 dB, breathiness and tension. This checks the arrays. Listening and perceptual timing remain open. |
| S8 | Chrome loaded 10,000 notes in one Score. Typed a draft, toggled with Enter and cancelled with Escape. The text survived collapse. No prepare requests on keystrokes. Lyric input and rack had no horizontal overflow at 390 px in EN, DE, ES and FR. Repeated the rack check at 1024 px. This was a desktop browser viewport. |
| P1, P2 | 16 real Csound clock cells, 44.1 and 48 kHz, blocks 1 and 32, single and parallel, Python and Cython. Each delivered 100 starts. Maximum error one sample or one control period respectively. One Cython parallel admission at 48 kHz and block 1 returned `recent_render_pressure` under overlapping load. That cell passed alone with zero samples of error. Offset 16,800 and discontinuities are regression checks. |
| P3, P4, P5 | [Session regressions](../../backend/tests/test_singer_playback.py) exercise mute, launch, audition, scoped replacement, failures and revision ordering. Replaying identical takes in the other engine cost 1–2 ms in preparation. This measures local reuse. |
| P6 | English, German and two transpositions in an 80-second passage cycled 76 page loads through 32 slots. Both modes produced the same float digest with eight starts and no misses or errors. Forced loss and subsequent offset recovery use the deterministic fault test. |
| C1, C3, C5 | One installed profile, all three distribution modes and both languages. Distinct source digests, a duplicate control, stable-prefix and cache tests, release-only slider commits and interruption of a real 32-member Independent render. See [ensemble tests](../../backend/tests/test_singer_choir.py) and [earlier cross-restart measurements](phase-5.md). |
| C2, C4 | Two-bank availability and roster order rely on synthetic compatible profiles. [Phase 5](phase-5.md) measured the four real SATB lines and per-lane mute. A second licensed bank, subjective balance and consonant intelligibility remain unqualified. |
| N1–N4 | API, frontend, native archive, history and CLI regression suites plus the two-store rehearsal below. Corrupt, conflicting, missing, oversized and editable-only cases use [archive tests](../../backend/tests/test_singer_exports.py). |
| E1–E6 | Real relocated SCORE and MIDI plus audio jobs below. Automated range, transposition, silent lane, mixed asset, cancellation, immutable-job and quota checks use test fixtures. A single physical rig containing every possible asset type and a disk-full crash were not exercised. |
| D1, D2 | Fresh volumes reported `missing_bank`. Verified socket `0660`, directory `0750`, UID/GID 10001, no companion port, no app data mount, read-only models, no socket in an unrelated container. Tested damaged archive, offline installation, stale socket after forced exit and restart. Protocol mismatch uses an API regression. |
| D3, D4 | See measurements below. The host provided a single 12-vCPU Docker VM. Its global settings were left intact. Separate four- and eight-vCPU VM trials and native Linux amd64 have no results here. |
| D5, D6 | On a dedicated pair, [the pressure probe](../../tools/singer_qualification/pressure.py) filled eight slots, rejected overflow, reattached a duplicate, cancelled the partial choir, killed the inference child, retrieved a fresh result slowly, expired an unused lease and reached an empty queue without changing the server epoch. The expected counts were two ready, eight cancelled, one failed, one expired, one reattached and one released. At the phrase ceiling 960,000 frames produced 7,680,044 bytes. One extra frame was rejected. Profile rollback used the same reviewed model version. No second real revision or physical memory exhaustion was tested. |

## Paired release rehearsal

On fresh storage, a deliberately damaged archive failed verification. Installed the valid archives with networking disabled, restarted both services, prepared four-member English and German Hybrid parts, repeated installation and recovered a stale socket. Stopped only Singer, verified both saved selections, exported full native ZIPs, both layouts of both CSD modes and 44.1/48 kHz audio jobs. Removed the test stack before native Csound rendering.

Each moved package produced 576,000 stereo frames. All four variants per language matched the corresponding 48 kHz float job exactly. Moving the exchange MIDI notes up two semitones left the audio unchanged. The dry recordings include the selected interval. These comparisons reuse a specific selected take. Independent fresh synthesis may differ.

| Language | Selected PCM SHA-256 | Exported PCM SHA-256 |
| --- | --- | --- |
| English | `0243c97916a41211c9dd317788371873cbb8ec5446913b803d491bb0638efc23` | `42dd3c238ff178926bcd4d2fa51e579ec3ed6fac04f2a9963f5aefa38530a4b3` |
| German | `c3cb7ea6f7e1641b00f3430a39b36f37f21e75d54bd6d78e2f62fe3ac460cc4b` | `c2dceed88619c733f150e9421e8e35a22b7d0f90d1a9a419f28e42b0efd1edd4` |

The second project started with the previous compatible pair and no model. Imported both native ZIPs under remapped patch IDs. After installation, the reader, authoring upgrade and compatible rollback preserved Score data and exact selections. On a separate unprovisioned browser store, English and German reached the ten-second song end with measured peaks 0.27074 and 0.22416. The reader build repeated the German result while reporting `disabled`. Browser peaks are analyser samples. Listening remains a separate gate.

An emulated x86-64 companion on Docker Desktop arm64 passed the lexicon, expression and rollback probes and returned both demos (17.67 and 15.05 seconds). No native x86 performance conclusion follows from emulation.


## CPU and choir measurements

The raw inputs are the [versioned scores](../../backend/tests/fixtures/singer/phrases.json). [The measurement report](measurements/phase-7.json) retains distributions, stage medians, queue, transfer, cache, CPU time, level measurements, reference digests and clock cells. Elapsed time starts at the coordinator and ends at verified local publication. The preliminary pronunciation preview is outside this interval. Each demo is a single prepared phrase, so first playable audio and full preparation coincide. The service does not stream an unfinished phrase. Cold starts are new processes with warm filesystem caches. No attempt was made to evict macOS or VM caches.

The original fixtures last 9.903 seconds (9.009 seconds of written notes) in English and 9.067 seconds (8.127 seconds of notes) in German. The following solo reference samples were measured without a dedicated backing mix. Each language had three cold starts and twenty warm, uncached passes. The p95 interpolates the sorted observations. The loaded series used continuous synthesis during two browser playback sessions. The choir comparison used one headless Csound backing mix. Independent developer checks shared the Mac during parts of the solo and choir series. These measurements characterize the runs and cannot isolate a causal speedup from contention.

| Fixture | Cold median and range, s | Warm median / p95 / max, s | Cache hit median, ms | Verified transfer median, ms |
| --- | --- | --- | --- | --- |
| English | 8.23 (8.11–8.61) | 7.33 / 7.87 / 11.66 | 0.135 | 8.29 |
| German | 7.86 (7.59–8.48) | 6.88 / 8.48 / 8.78 | 0.146 | 7.71 |

### Choir timing

Each cell gives seconds without / with the dedicated backing mix. One render per language, size, mode and condition, 40 renders total. For a single observation the median and both range endpoints equal the recorded value. All source counts matched the plan. No member cache hits. The solo case is common to all modes.

| Singers | Passes | English, s | German, s |
| --- | --- | --- | --- |
| 1 | 1 | 8.40 / 13.11 | 6.87 / 6.72 |
| 4 Doubled | 1 | 7.38 / 7.37 | 6.98 / 6.66 |
| 16 Doubled | 1 | 7.54 / 7.43 | 6.83 / 6.62 |
| 32 Doubled | 1 | 7.69 / 7.43 | 7.10 / 6.70 |
| 4 Hybrid | 4 | 38.76 / 34.44 | 30.31 / 29.99 |
| 16 Hybrid | 4 | 33.23 / 34.24 | 34.21 / 29.39 |
| 32 Hybrid | 4 | 33.65 / 33.01 | 31.48 / 29.38 |
| 4 Independent | 4 | 32.87 / 32.07 | 30.36 / 29.22 |
| 16 Independent | 16 | 138.64 / 131.10 | 123.90 / 119.36 |
| 32 Independent | 32 | 292.61 / 271.66 | 252.67 / 239.76 |

The highest choir worker RSS was 1,445.42 MiB. Observed peaks 0.314–0.578, RMS 0.057–0.135, left/right balance −0.68 to +0.98 dB, mono fold-down RMS ratio 0.882–1.000. Last-millisecond RMS stayed below 0.00007. Every case used one stereo mix per phrase. The first shell invocation reported an error after copying the unloaded takes because the script changed while it was running. All 20 WAV payloads matched their expected lengths and PCM digests. The second series ran from the completed script.

## Code and documentation gates

- `make check` passed on rerun. The original run found an outdated parallel command schema (512, now 528 for eight Singer lanes) and missing choir helpers in the standalone Performance Creator. Regenerated the matching snapshot and synchronized the portable contracts. The running command limit already allowed 528.
- 4,506 backend tests including 665 API cases, 2,150 frontend tests, 32 Patch Creator, 651 Performance Creator and eight plugin tests passed. The standalone package gate, service and transport regressions, browser checks above and report unit tests passed. A Starlette test client deprecation warning remains.
- `make benchmark-runtime` passed. For 128 tracks the browser-clock median render/audio ratio was 0.008 and median sequencer boundary time 0.244 ms. These are separate microbenchmarks.
- `npm --prefix frontend run build`, `docker build --target frontend-build .`, full authoring and reader image builds, both companion architectures and Compose rehearsals passed. Verified 21 local Dockerfile copy sources, four in the companion Dockerfile, the shared raw analog drumkit and the separate test fixture.
- `make docs-check`, a local Wiki preview and both PDF audits passed. Visually reviewed the Score rehearsal, rack screenshot and Solo Singer pages. The user manual has 265 pages and 1,211 internal links. The guide has 211 pages and 1,316 internal links.
- Local actionlint 1.7.12 reports the existing `concurrency.queue` setting on the original workflow and on the revised file. With only that diagnostic excluded, the new build argument passed. No hosted Actions job or tag was run.


### Duration sweep

Medians in seconds, three fresh takes per language, length and condition. Each cell shows no backing / continuous four-thread inference during the browser trial. The first short pair overlaps browser startup. Longer cases stretch complete words with the original rest proportions, repeating the melody once at twenty seconds. The 20-second sweep reached 1,887,612 KiB worker high-water RSS across the series, about 1.80 GiB. Process high-water marks include earlier jobs and resident caches.

| Timeline | English, s | German, s |
| --- | --- | --- |
| 1.5 s | 1.571 / 1.520 | 1.574 / 1.539 |
| 4.5 s | 3.685 / 3.666 | 3.763 / 3.573 |
| 10 s | 7.481 / 7.347 | 7.442 / 7.325 |
| 20 s | 13.983 / 13.938 | 14.050 / 13.936 |

For the first 20 full demo requests per language after the loaded sweep, median / p95 preparation was 7.229 / 7.249 s English and 6.704 / 6.721 s German. The worker consumed median CPU times of 26.09 and 24.06 CPU seconds respectively. The default worker handled 92 requests in the extended measurement window. No cache hits were counted as inference.

| Demo | Median RTF without backing, timeline / notes | Median RTF with backing, timeline / notes |
| --- | --- | --- |
| English | 0.741 / 0.814 | 0.730 / 0.802 |
| German | 0.758 / 0.846 | 0.739 / 0.825 |

RTF divides end-to-end preparation by either the full timeline or the sum of written note durations. Short phrases exceeded their timeline in both languages. Prepare the whole performance before playback. Never schedule live keyboard synthesis against these medians.

## Ten-minute playback trials

Chrome 159.0.8154.108 on the Mac. Two concurrent loopback adapters ran the app image with the production Cython sequencer, one single Csound worker and one three-worker parallel engine. Each adapter had a four-CPU ceiling. The test uses the production browser worker, muted worklet and a bounded test WebSocket adapter. It does not time the full editor UI. The local Live watermarks stayed at 90/180 ms steady and 180/320 ms at startup. At 48 kHz and `ksmps=32` each engine consumed at least 28,800,000 frames and had signal in every complete second. The 44.1 kHz and block-size-one checks above were shorter timing probes.

The four-source reference mix runs at the original rhythmic speed. A fifth source adds the prepared German Score in vocal conditions. The same take plays every 480,000 frames. Each engine rendered 60 occurrences plus one prefetch in every vocal trial. Starts matched the expected sample sequence with no duplicates, missing pages, page errors or browser overruns. Worklet underruns below count render quanta. Consecutive counts can belong to a single interruption. Refill timings measure server work per request and exclude browser scheduling and transit.

| Condition | Single refill p50 / p95 / p99 / max, ms | Parallel refill p50 / p95 / p99 / max, ms | Underruns single / parallel |
| --- | --- | --- | --- |
| Backing only, service stopped | 61.49 / 66.59 / 67.55 / 87.10 | 34.07 / 35.91 / 36.39 / 54.67 | 0 / 0 |
| Backing only, model warm and idle | 60.76 / 65.81 / 67.12 / 101.88 | 33.92 / 35.90 / 36.43 / 64.97 | 0 / 0 |
| Prepared, service stopped | 65.29 / 69.42 / 70.33 / 97.32 | 35.70 / 37.27 / 38.84 / 67.78 | 0 / 0 |
| Prepared, four-thread inference | 69.02 / 72.10 / 73.30 / 96.67 | 37.10 / 39.15 / 44.53 / 67.10 | 8 / 0 |
| Prepared repeat, model resident and new jobs withheld | 64.28 / 69.79 / 70.85 / 93.21 | 35.11 / 37.27 / 38.20 / 55.28 | 4 / 0 |
| Prepared, two-thread inference | 69.90 / 71.90 / 73.10 / 91.59 | 37.27 / 38.60 / 40.73 / 68.89 | 6 / 0 |

**D4 fails the zero-new-underrun gate for the single renderer.** The steady backing had no underruns with the model unloaded or idle. Adding a prepared part with the worker stopped also passed. Single-renderer playback lost worklet quanta both under continuous synthesis and during the warm repeat with new jobs withheld. The counts do not establish a sole cause. The page and start counters isolate a browser supply issue from a missing vocal page or duplicate onset. One trial per condition on a shared desktop cannot establish a reliable latency margin.

The two-CPU limit applied only to the disposable companion. The 52 requests covered the complete measured window. The 14 full demos per language had medians of 12.97 s English and 11.90 s German. Reducing the quota did not clear the single-renderer gate. Leave defaults unchanged. Finish preparation before Play, keep background work out of critical playback and use the parallel renderer where it qualifies. Parallel passed all six conditions on this Mac. This does not authorize relaxing renderer admission.

## Release decision

The original recommendation to ship a playback-only image first has been superseded by the [release defaults](../../documentation/docker_images.md#qualify-singer-before-tagging). The measured underruns remain unresolved. Retain the previous compatible reader, companion and original models. The next qualification needs synchronized refill and host scheduling traces on the single renderer, a clean repeat of the failed condition, native Linux amd64 and registry-pair rehearsals. A second compatible installed bank and revision, the combined routing stress case, listening in stereo and mono and distribution review still need sign-off. Do not downgrade stored data or change watermarks in response to a single run.
