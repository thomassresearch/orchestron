# Phase 2 · Private Singer renderer

[Overview](README.md) · [Implementation plan](implementation-plan.md) · [Protocol target](renderer-service.md) · [Installation](../../INSTALL.docker.md#private-singer-service) · [Measurements](phase-2-results.json)

**Vocal: CHiAKi (DiffSinger) v1.8.1** · [Official source](https://huggingface.co/chiakic/chiaki-diffsinger) · [Creator’s terms](https://chiaki.ch/en/character/chiaki#chiaki-terms)

The app can request a bounded English or German solo phrase over a private socket and receive a verified dry 48 kHz stereo float WAV. The [qualification driver](../../backend/tools/singer_qualification.py) calls the backend coordinator from the app image. It uses the [independent EN/DE fixture](../../backend/tests/fixtures/singer/phrases.json). No Csound playback of generated vocals, authoring UI, choir rendering or export changes are included. Browser and engine buffering defaults are unchanged.

## Deployment and installation

- The [Compose stack](../../docker-compose.yaml) starts the app and renderer independently. The app can run alone. Its only new browser route is `GET /api/singer/status`. This reports disabled, unavailable, protocol mismatch, missing or invalid bank, or ready, with a busy indication when connected. No external render, model, socket, job or audio proxy is exposed.
- The [companion image](../../singer/Dockerfile) uses a separate [hash lock](../../singer/requirements.lock). Regenerate from the repository root with `uv pip compile --python-version 3.12 --universal --generate-hashes --no-emit-index-url --no-header -o singer/requirements.lock singer/requirements.in`. No weights, prototype, GPU stack or project data are copied. Shared phase 1 validation is the only backend module copied. The [publication workflow](../../.github/workflows/docker-publish.yml) builds the companion for both Linux architectures for tags with a renderer. The [release overlay](../../docker-compose.release.yaml) removes the builds and uses an explicit matching tag.
- The standalone [installer](../../singer/install.py) accepts only three pinned archives from official locations or a local directory. It bounds and hashes each copy before inspecting the ZIP, rejects traversal and links, and verifies the [file inventory and ONNX signatures](../../singer/manifest.json) before renaming a complete directory. The bank revision is `507f6be1e8275c59522da86e8727a561b207a5e9`. German OpenUtau packs are pinned to `1d5480d20c81f1e2c35ca28693b35310ada0fb21`. The installer verifies the CMU dictionary from the pinned wheel. Bank credits, terms, vocoder Apache license and notice stay intact. Only the installer needs outbound access for an online install. Models have no removal API. Restart the service to verify and rescan the supported version. New revisions require explicit manifest and adapter review.
- Docker Desktop inspection confirmed no network, no published port, UID and GID 10001, read-only root and models, a 256 MiB temporary filesystem and a separate IPC volume. The app mounts IPC read-only. Each image can initialize directory ownership. The server holds an exclusive lock, refuses non-sockets and live listeners and replaces a refused stale socket. The socket is mode 0660 in a 0750 directory. The default deployment allows four CPUs and 4 GiB. Inference caps threads by quota and affinity, uses sequential CPU ONNX sessions with spinning disabled and limits other math pools.

## Implemented protocol

[HTTP server](../../singer/server.py) · [Validation](../../singer/protocol.py) · [Scheduler](../../singer/jobs.py) · [Backend client](../../backend/app/services/singer_client.py) · [Preparation](../../backend/app/services/singer_preparation.py)

HTTP over `/run/orchestron-singer/renderer.sock` uses protocol 1. The server accepts a single reviewed profile and final-quality solo recipe `singer-2.2`. The controller holds owner identity locally and sends an opaque hash. Project IDs, URLs and model paths are excluded.

| Operation | Contract |
| --- | --- |
| `GET /v1/health` | Epoch, build, catalog status, worker state, limits, thread budget, counters and queue length. No synthesis. |
| `GET /v1/voices` | Profile digest, language alphabets, controls, lexicon digest, hop, sample rate, attribution and installed inventory. |
| `POST /v1/pronounce` | Protocol, voice digest, lexicon digest, language, ordered words and optional word-indexed overrides. Returns ordered syllables with phone strings, IDs, word index, vowel nucleus index and manual flag. |
| `POST /v1/jobs` | Protocol, owner, request ID, [canonical input key](phase-1.md), priority 0–3, deadline in ms and a plan. Identical request bytes reattach for the same owner and request ID. Conflicts return 409. |
| `GET /v1/jobs/{id}` | Renew a 60-second lease. Report processing stage, request, input key, epoch and result or failure. |
| `GET /v1/jobs/{id}/audio` | Lease-bound, retryable IEEE float WAV. Exactly 44 header bytes and eight bytes per stereo frame. |
| `DELETE /v1/jobs/{id}` | Cancel queued or active work or release a ready result. Terminal tombstones remain for 60 seconds. |

A plan uses the pronunciation fields without `protocol`, plus `quality`, `recipe`, `frames`, `notes` and optional `takeRevision`. Each note carries `start` and exclusive `end` in relative 48 kHz frames, MIDI pitch, velocity, zero-based syllable index and optional phase 1 expression. Gaps supply rests. Contiguous repeated indices extend a vowel. Leading and trailing space are part of the requested interval. A phrase break is a request boundary. The first note start is the returned anchor. The caller supplies resolved phrase inputs. The phase 3 occurrence planner is intentionally absent.

The [lexical adapter](../../singer/lexicon.py) uses CMU, both German lexicons and a bounded German G2P fallback. Manual phones replace a word before syllabification and must name the correct alphabet. Unknown words and missing nuclei return the local word index. The [engine](../../singer/engine.py) uses 44,100 Hz with 512-sample hops, 10 pitch, 40 variance and 20 acoustic steps, followed by the bundled vocoder. It fits weighted phone durations to cumulative boundaries. The duration model occasionally assigned over 100 hops of onset to a long note. Automatic prediction is capped at 80 ms per consonant before manual adjustment. Borrow at most 35% of a preceding voiced body or 400 ms of rest. Preserve its onset. Report `clipped_onset` when the requested lead cannot fit. This warning preserves all phones and the score length.

Pitch offsets and vibrato modify the predicted line before variance. Signed breathiness and tension offsets use adapter scales 6 and 0.5 respectively. Velocity divided by 100 and dynamics in dB drive interpolated dry gain. Resample with soxr HQ and trim or zero-fill the final partial hop to the exact frame count. No peak normalization. The two solo channels are identical.

One persistent subprocess owns the eight acoustic pipeline sessions. A separate supervisor ages priorities and rotates owners among equal priorities. Limits are 8 outstanding phrase jobs, 2 per owner, 256 notes, 1,024 phones, 1 MiB per request, 20 seconds including guards and 120 seconds maximum wall time per job. A deadline or active cancellation terminates the native worker. The next job loads fresh sessions. The backend has independent admission bounds and at most 16 cached or pending results per coordinator. Callers sharing an owner and input key can cancel their own futures independently. The last cancellation stops the job. An interrupted connection can reattach. A stale epoch invalidates the partial file and permits one retry.

The backend verifies identity, recipe, profile, lexicon, alignment, anchor, frame count, byte count, header, finite samples and SHA-256 over both PCM and WAV before atomically linking a new private file. A verified take is reusable in that coordinator until explicitly discarded or closed. The cache is temporary. Durable take selection, eviction tied to project references and portable audio belong to later phases.

## Apple Silicon measurements

19 December 2026, Apple M2 Max, 96 GiB, macOS 15.8.3, Docker Desktop Linux arm64 with 12 virtual CPUs and 67,303,403,520 bytes of VM RAM. Native CPUExecutionProvider only, Python 3.12.16, ONNX Runtime 1.32.0, four threads. The user's running app remained separate. The test pair had fresh named volumes and an ephemeral app port bound to loopback. The bank was installed from local archives in a network-disabled setup container. Empty-bank startup reported `missing_bank` with a healthy socket. Stopping Singer returned `unavailable` while the app runtime endpoint still responded in browser-clock mode.

Each row includes the first request followed by five fresh take revisions. The first row of each condition loaded the model, with no attempt to flush OS caches. The second language reused the warm worker. End-to-end time covers backend submit through verified local publication and remote release. The initial standalone pronunciation preview is outside that timer. Warm p95 is the nearest-rank maximum of five samples. RTF is elapsed time divided by WAV duration. The samples are too few to infer a general contention penalty.

| App workload | Language | Audio | First | Warm median | Warm p95 | Warm RTF | Median worker CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Csound mix | English | 9.903 s | 7.869 s | 7.154 s | 7.202 s | 0.722 | 25.84 CPU-s |
| Csound mix | German | 9.067 s | 6.574 s | 6.593 s | 6.667 s | 0.727 | 23.93 CPU-s |
| App running | German | 9.067 s | 7.291 s | 6.524 s | 6.630 s | 0.719 | 23.82 CPU-s |
| App running | English | 9.903 s | 7.122 s | 7.238 s | 7.449 s | 0.731 | 26.29 CPU-s |

English produced 475,359 frames and German 435,235. Both were finite and non-silent with exact channel equality. German reported one constrained onset per ordinary take. No English onset was constrained. Median warm cache lookup took 0.13–0.16 ms and verified transfer about 7–9 ms. Model imports and load took 0.46 s in each cold run. The largest worker high-water mark in this series was 1,348,728 KiB. The [raw measurements](phase-2-results.json) include stage times, hashes, sizes, peak and RMS for each take and two additional expression runs, including explicit German `d i ch` with weights and timing. Timing runs preceded the final lease-sweep and reconnect refinements. Both languages were rendered again with controls on the rebuilt images.

The concurrent case reused the phase 0 [backing mix](../../tools/singer_phase0/backing.py) with the Cython sequencer and real single-worker Csound at 48 kHz. It pulled 7,809 batches of 512 frames over 83.35 seconds, with a nonzero peak in every complete second. Refill p50/p95/p99/max were 11.06/11.72/12.03/22.81 ms. Some calls exceeded a 512-frame interval of 10.67 ms. This is a headless contention test with no browser queue or AudioWorklet counters. It cannot establish zero underruns or justify a buffering change.

A real active cancellation reached terminal state in 21 ms including polling. The next request loaded fresh sessions and rendered all 960,000 frames of a 20-second phrase in 14.86 seconds, using 1,438,168 KiB peak worker RSS. Its verified file was 7,680,044 bytes. A 960,001-frame request was rejected. The [service tests](../../backend/tests/test_singer_preparation.py) cover alternate alphabet and unavailable controls, queue pressure, duplicate requests, disconnects, watchdog, worker death, lease expiry, stale epochs and malformed transfers. The [bank checks](../../singer/tests/check_cpu.py) cover a German compound, missing English word, cross-alphabet refusal, manual weights, expression and interrupted setup.

## Reproduction

From the root of a local checkout on a Docker Desktop Mac, supply the reviewed archives in `archives/`. These commands target a separate test project. Choose a fresh project name for a new empty-volume trial. The release overlay is exercised against locally tagged images with pulling disabled.

```sh
qual() {
  docker compose -p orch-singer-qual -f docker-compose.yaml -f singer/qualification.yaml "$@"
}
qual build singer orchestron
qual up -d --no-build --wait singer
qual run --rm --no-deps -v "$PWD/archives:/archives:ro" singer-install python -m singer.install --offline
qual restart singer
ORCHESTRON_REPOSITORY=orchestron ORCHESTRON_RELEASE=phase2 \
  docker compose -p orch-singer-qual -f docker-compose.yaml -f singer/qualification.yaml \
  -f docker-compose.release.yaml up -d --wait --pull never
qual exec -T singer python - < singer/tests/check_cpu.py
for source in tools/singer_phase0/backing.py tools/singer_phase0/reader.py tools/singer_phase0/pull_trace.py singer/tests/with_csound.py
do
  qual cp "$source" orchestron:/tmp/
done
qual exec -T -e PYTHONPATH=/app orchestron .venv/bin/python /tmp/with_csound.py < backend/tests/fixtures/singer/phrases.json
qual cp orchestron:/tmp/singer-demo ./singer-demo
qual stop singer
qual start --wait singer
for language in de en
do
  qual exec -T orchestron .venv/bin/python -m backend.tools.singer_qualification --language "$language" < backend/tests/fixtures/singer/phrases.json
done
qual exec -T orchestron .venv/bin/python -m backend.tools.singer_qualification --controls --runs 1 < backend/tests/fixtures/singer/phrases.json
qual exec -T orchestron .venv/bin/python - < singer/tests/limits.py
qual down
```

The companion was built for arm64 and amd64. The [AMD64 overlay](../../singer/tests/emulated.yaml) used a Buildx image built with `--platform linux/amd64 --load -t orchestron-singer:phase2-amd64`. On Docker Desktop the emulated x86_64 renderer served both requests to the native app. English took 15.736 s cold and German 12.673 s warm. An unrelated container on the app network had neither a socket nor DNS resolution for Singer. Both `/v1/jobs` and `/api/singer/jobs` returned 404 through the app.

The publish workflow was checked locally with actionlint. The installed version flagged the existing `queue: max` concurrency setting and a ShellCheck style warning on repeated output redirection. The same findings occurred on the previous commit. No new diagnostics appeared. A physical Linux amd64 host, public registry publication and pull, an online voice download, a full ten-minute browser stress matrix, listening evaluation and distribution terms review remain release qualification work. No release was pushed.
