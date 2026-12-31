# Private Singer renderer

[Overview](README.md) · [Feature specification](specification.md) · [Playback and exports](playback-and-exports.md) · [Plan](implementation-plan.md)

**Design target.** See the [phase 2 implementation record](phase-2.md) for the shipped protocol subset, limits and measurements. The renderer is an internal component of the Docker app. Its job is to turn bounded musical phrases into dry audio on CPU. It owns no project, transport, Csound instance or browser connection.

## 1. Deployment boundary

Extend the existing [Compose stack](../../docker-compose.yaml) with a long-running `singer` service built and released independently of the [app image](../../Dockerfile). Compose starts both by default. Preserve the current `orchestron` service, port 8000, browser clock and external `orchestron_data` volume. A user running the existing app image alone must still be able to open and save projects and use prepared audio.

| Resource | Orchestron container | Singer container |
| --- | --- | --- |
| Network | Current app network and published API | `network_mode: none`, no TCP listener, published ports, host networking or service discovery |
| `singer_ipc` Docker volume | Connect to `/run/orchestron-singer/renderer.sock` | Create and own the Unix domain socket |
| `singer_models` Docker volume | No access required | Read-only, verified banks, dictionaries, vocoders, licenses and manifest |
| `orchestron_data` | Owns project files, references and selected audio | Never mounted |
| Scratch | Managed backend staging and bounded cache | Private bounded temporary storage, no host bind mounts |
| Runtime | Current app dependencies, orchestration client and PCM reader | Separate locked Python environment, CPU ONNX Runtime, pronunciation, resampling and ensemble processing |

Use HTTP over the Unix socket. Only the two services mount the IPC volume. Use a named Linux volume inside Docker Desktop, with a fixed shared group, restricted directory permissions and a mode 0660 socket. Initialize ownership on an empty volume as part of setup. Run inference as an unprivileged user with a read-only root filesystem and bounded scratch. Handle a stale socket after a crash without unlinking arbitrary files or another active server's socket. No Docker daemon access. Verify that a clean install and a restart work on both architectures. The [Docker none driver](https://docs.docker.com/engine/network/drivers/none/) is the proposed network isolation mechanism.

The app discovers availability asynchronously. Its health and startup do not depend on a healthy Singer or installed voice. Use a local health probe through the socket. Distinguish process alive, compatible protocol, catalog ready, bank installed, warming and ready to synthesize. A missing bank is a configuration state. A failed worker restart must not trigger an app restart. A non-Docker installation has no renderer listener or automatic fallback to an external service in this release.

## 2. Installation and upgrades

1. Publish paired `linux/arm64` and `linux/amd64` images. Use native architecture on Apple Silicon. Pin interpreter, CPU wheels and DSP libraries per platform. Prove compatible wheels and native dependencies with a real render before selecting a final Python/ONNX Runtime combination. The Mac prototype used Python 3.12 and ONNX Runtime 1.32.0. The app has its own Python environment.
2. Provide a documented one-time **Install Singer voices** operation for Compose. Use a separate, short-lived provisioning command with outbound access, a writable model volume and no project access. Offer the same operation from supplied local archives on an offline host. Avoid any requirement for host Python or a GPU. Provisioning is the only step that may fetch voice data. Neither Play nor opening a project may download anything.
3. Use a reviewed manifest of official upstream revisions, archive hashes, file sizes, languages, phone alphabets, supported controls and notices. Validate archive paths, link types, member counts, expansion limits, hashes and expected ONNX signatures before publishing a version directory atomically. Reject untrusted models and executable plug-ins from projects. Leave the prior installation usable after an interrupted update.
4. Pin the initial [CHiAKi bank](https://huggingface.co/chiakic/chiaki-diffsinger) to v1.8.1, upstream revision `507f6be1e8275c59522da86e8727a561b207a5e9`. Verify the English dictionary and both [OpenUtau German packs](https://github.com/openutau/OpenUtau/tree/1d5480d20c81f1e2c35ca28693b35310ada0fb21/OpenUtau.Core/G2p/Data). Carry the vocoder license and notice. Record exact digests independently from the prototype. Review all dependency and data terms before distribution.
5. Re-scan installations on explicit refresh or restart. Never upgrade a saved voice implicitly. Allow versions to coexist. Evict idle sessions before loading another bank under pressure. Complete or cancel existing work against the pinned version before removal. Block removal of an in-use version. Explain which projects may need it again.

Display **Vocal: CHiAKi (DiffSinger)**, the installed version and a [link to the creator's terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) in setup, voice details and release documentation. Include the credit and version in export notices and make attribution easy to copy for publishing. Keep model files and identity intact. Distribute links to the official bank, never a standalone bank archive. Review the creator notification requirement if the embedding product charges users. A second voice needs its own adapter tests, profile, terms and credit.

## 3. Roles and interfaces

**Browser to Orchestron.** Extend the existing app API with catalog/status, scoped pronunciation preview, prepare, cancel and retry for a session, draft or captured export. Authorize against the existing owner, validate the snapshot and bound work before scheduling. Return a revision, readiness by phrase, totals, estimate and actionable errors. Allow the UI to leave and reconnect. A status read cannot start a render, apply a configuration or advance the clock. The browser sees neither socket names nor internal job credentials. There is no public pass-through to the synthesis protocol.

**Backend to Singer.** Negotiate protocol major `1`. Reject incompatible majors. Add optional minor capabilities only with documented defaults. The app controls ordering, snapshot ownership and durable reuse. The renderer validates every request independently. These proposed operations exist only on the socket.

| Operation | Request and result |
| --- | --- |
| `GET /v1/health` | Liveness, protocol, process epoch, build and queue state. Cheap during inference. |
| `GET /v1/voices` | Validated profiles, installed revisions and digests, language and control capabilities, phone inventory, sample rate, hop, limits, credits and availability. No paths or downloadable models. |
| `POST /v1/pronounce` | Bounded words for one language, voice and override set. Return syllable candidates, token IDs by word index, nucleus, diagnostics and dictionary revision. No acoustic work. |
| `POST /v1/jobs` | Submit one immutable phrase plan with an idempotency key. Return accepted ID, epoch, state and lease. Same key and bytes reattach. A conflicting payload is an error. |
| `GET /v1/jobs/{id}` | Renew lease and report queued, warming, rendering, mixing, ready, failed, cancelling, cancelled or expired. Include completed members, current stage and result metadata when ready. |
| `GET /v1/jobs/{id}/audio` | Stream one bounded float WAV for a ready result. No JSON audio, backend file references or redirects. Support a retry within the lease. |
| `DELETE /v1/jobs/{id}` | Idempotently cancel or release. Confirm terminal state and cleanup before recycling buffers. |

### Phrase request and response

| Request group | Required content |
| --- | --- |
| Identity | Protocol, opaque request ID, canonical input digest, renderer recipe, priority, deadline and requested quality. Use one final-quality recipe in v1. |
| Musical timing | Relative attack and end boundaries, leading context, intended output frames and trailing guard in the canonical 48 kHz timeline. Ordered effective pitches, velocities, continuations, rests and phrase breaks. |
| Words | Language, local syllable indices, spelling, reviewed overrides, duration constraints, per-member voice revisions and lexicon digests. Send only text belonging to this phrase. |
| Controls | Note-relative curves, take revisions, roster, ensemble mode and size, seed, pitch/timing/level variation and the mixing recipe version. |

Use contiguous request-local indices in place of project IDs. The app retains the mapping for diagnostics. Exclude absolute playhead, clip names, full patch graphs, unrelated lyrics, mixer, host paths and user URLs. Validate finite, sorted, in-range arrays, all referenced indices, frame and byte bounds, membership counts and bank capabilities before dispatch. Reject a stale catalog digest and return the current revision.

The response identifies the request, plan digest, exact recipe/bank versions and a separate audio digest. Include sample rate, channels, frame count, frame of the first musical anchor, phone alignments per bank, measured stage times, member count and warnings. Emit little-endian, stereo **48 kHz float32 WAV** at the contracted length, before patch gain, width and effects. Even a centered solo has the same stereo interface. Compensate resampler delay and account for guard frames. Do not apply the prototype's 16-bit conversion or peak normalization.

The app streams into a private staging file, verifies actual bytes, header, frame count, anchors, finite samples and checksum, then atomically publishes an immutable asset. Invalid, duplicate, late and truncated results cannot replace a selected take. Release the remote result after successful ingestion. Server-generated handles only.

## 4. CPU pipeline and scheduling

1. Resolve language and phones using pinned local data. Run duration, pitch and variance predictions with their linguistic encoders. Fit durations to cumulative boundaries and apply the [authored adjustments](specification.md#vocal-expression). For CHiAKi the prototype used 44,100 Hz, a 512-sample hop and 10 pitch, 40 variance and 20 acoustic steps. Verify these per profile.
2. Run the acoustic model and bundled vocoder. Preserve dynamics and pre-beat consonants. Align output to the requested canonical interval. Apply deterministic rendition and ensemble variation, then mix. Version every change affecting sound.
3. Use one persistent inference worker initially, with reusable CPU sessions and a responsive supervisor for status, cancellation and deadlines. Explicitly select `CPUExecutionProvider`, cap intra-op threads, use sequential execution, bound other math-library pools and disable idle spinning initially. Measure alternative settings using the [ONNX Runtime threading controls](https://onnxruntime.ai/docs/performance/tune-performance/threading.html). Never assume the VM can use all host cores.
4. Reserve CPU for Orchestron with container CPU and memory limits. Begin trials at two Singer CPUs on a four-vCPU VM and four on an eight-vCPU VM. Cap active threads by the effective quota, affinity and configured ceiling. Reduce background dispatch during refill pressure. A cache hit must still play when all inference is paused.
5. Schedule by user intent, first the next required playback boundary or explicit phrase audition, then visible edits, then remaining song material and batch exports. Age waiting work and rotate owners to avoid starvation. Split ensemble work at member boundaries so one 32-member job cannot hold the entire queue. Check cancellation between stages. A stuck native call is terminated by the supervisor on deadline, with sessions reloaded lazily.
6. Deduplicate equivalent plans across consumers within an authorized scope. Cancel a worker job only when its last consumer leaves. A cancelled draft must never cancel a captured export that still requires that plan. Keep any per-member memoization bounded and keyed by the individual effective performance. The final mixed asset is sufficient for playback.

### Initial budgets to qualify

| Resource | Starting policy |
| --- | --- |
| Inference | 1 active neural pass, 8 admitted phrase jobs, up to 2 outstanding per owner. Bound the backend queue independently and generate the next request lazily. |
| Phrase | At most 20 seconds including guards, 256 notes, 1,024 phones per line, 1 MiB request, 8 MiB audio. Count the choir multiplier separately. |
| Worker | Begin at 4 GiB memory, 256 MiB scratch and one loaded bank. Measure peak RSS, reload cost and multi-bank staging before fixing defaults. |
| Recovery | Poll active jobs every 1–2 s, 60 s renewable result/owner lease. Start with a 120 s watchdog per neural pass and an independent bounded job deadline scaled by member count. Never extend the parent export deadline. |
| Storage | Account for service scratch, app staging, pinned takes, cache and live resident audio separately. Reserve capacity before work. Evict only unreferenced results. |

At 48,000 frames/s × 2 channels × 4 bytes a 20-second phrase is 7,680,000 bytes of PCM. The app receives one mix even for 32 members. Admission checks must also cover intermediate member data and decoder workspace. Change provisional budgets from measured evidence and report configured limits to the client. Over-budget work must fail early with the limiting quantity and a suggested shorter range or smaller ensemble.

## 5. Failures and observability

Return stable error codes with retryability, scope and affected local indices. Distinguish invalid music, unsupported control, missing bank, protocol mismatch, full queue, resource limit, deadline, cancellation, worker loss and corrupted audio. Give actionable UI text in all four UI languages. A deterministic input failure waits for a change. Back off on pressure. Reconnect to the same epoch and job after transient disconnect. After a restart, reconcile the local asset store first, then retry still-current work at most once automatically. Ignore late completions from the old epoch. Reap abandoned jobs and partial files on lease expiry and restart.

Expose aggregate queue wait, cold load, phonemization, each model stage, resampling, ensemble mix, transfer, cache hits, memory, cancelled work and failures. Keep lyrics, phoneme text, audio, tokens and paths out of logs. Keep measurement collection off the audio callback and detailed Csound performance logging off during ordinary playback. Run the [Docker qualification](acceptance.md#d-docker-and-performance) with outbound connectivity disabled after provisioning.
