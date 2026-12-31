# Phase 3 · Solo Score playback

[Overview](README.md) · [Plan](implementation-plan.md) · [Raw measurements](phase-3-results.json) · [Private service](phase-2.md) · [Playback contract](playback-and-exports.md)

## What works

A non-Continuous patch with a top-level [Singer](../../documentation/instrument_design/singer_node.md) receives stereo phrase audio from a directly assigned Score. Import [Solo Singer](../../examples/instruments/Solo_Singer.orch.instrument.json) for a stereo output at −6 dB. A bank is unnecessary for saving or compiling. A prepared phrase plays through one instance of the patch, including ordinary effects and mixer routing. There is no MIDI key trigger. Both offline CSD modes reject a selected Singer until the export phase.

Enable `ORCHESTRON_SINGER_PLAYBACK=1` on the development **app** with the [private CPU service](../../INSTALL.docker.md#private-singer-service) installed and running. The regular session sequencer accepts a Score draft. Its `instrument_id` and channel must match the resolved rack binding. The first installed profile is the development fallback for an unpinned solo binding. An unrelated instrument, a detached Score or an arpeggiator input never submits the lyrics to a voice. The renderer has no host port.

## Measurements on the Mac

19 December 2026, Apple M2 Max, macOS arm64 and Docker Desktop Linux arm64. The private service synthesized the CHiAKi 1.8.1 takes entirely on CPU. [English and German fixtures](../../backend/tests/fixtures/singer/phrases.json) include a continuing final syllable. Measured preparation took 7.298 s for English and 6.802 s for German in the paired run. This includes the service call and transfer. Browser, engine and parallel buffering defaults were left unchanged.

The following times measure rendering **20 seconds of audio** per cell after preparation. The harness plays the same ten-second pad twice through a routed stereo patch with a delay send and Master, with the other source tracks silent. Timings include sequencer advancement and PCM retrieval, exclude initialization and are single runs. Each run used 48 kHz, `ksmps=32`, the compiled sequencer and real double-precision Csound.

| Host | Renderer | English | German | Page misses |
| --- | --- | ---: | ---: | ---: |
| macOS | Single | 1.683 s | 1.668 s | 0 |
| macOS | Parallel, 3 workers | 1.092 s | 1.101 s | 0 |
| Docker | Single | 1.716 s | 1.671 s | 0 |
| Docker | Parallel, 3 workers | 1.228 s | 1.220 s | 0 |

For each language the stereo 16-bit WAVs from all four runs matched byte for byte, including replay with the Python kernel on macOS. The probe verified worker selection, finite audio, signal level, repeated playback and the hashes of the transferred float WAVs. The reference is one selected take. Separate inference jobs can produce different bytes. An additional session API check requested 470 blocks of 32 k-periods through the browser-clock WebSocket per language. Both returned finite, non-silent stereo PCM with peaks of 0.2245 and 0.2291 on the final image. No physical speaker or listening assessment was involved.

An 80 s passage played English, German and two transposed versions twice. The 32-page pool loaded 76 pages in each mode, with zero misses or errors. The two Docker renderers produced the same float PCM digest. Single took 6.936 s and parallel took 5.023 s. A second run on the final image, including per-word readiness checks before playback, took 7.668 s and 7.036 s respectively. Again there were no misses and the two modes matched within that run. These are throughput measurements. They do not measure browser underruns or certify a realtime deadline. The harness requests a specific renderer with the repository diagnostic cost profile. The macOS diagnostic measures logical CPUs, available memory and a 16 MiB shared memory allocation because the production capacity detector targets Linux. No production admission default changed.

### Timing reference

[Clock mode](../../backend/tools/singer_playback_qualification.py) repeatedly plays a deterministic stereo signal with a local eighth-note beat at double speed. The scheduler logged 100 attacks in each cell. The table gives maximum absolute engine-frame error against a cumulative reference. Both native Mac Python modes and both Docker Cython modes agreed. The reader chases the local offset at each boundary.

| Engine rate | ksmps | Maximum error |
| --- | ---: | ---: |
| 44,100 Hz | 1 | 1 frame |
| 48,000 Hz | 1 | 0 frames |
| 44,100 Hz | 32 | 32 frames |
| 48,000 Hz | 32 | 24 frames |

## Reproduce

Use a fresh Compose project with the three [local archives](phase-2.md) in `tools/chiaki/output`. Run from the repository root. The qualification overlays isolate the app data, service socket and host port. Keep generated takes out of source control.

```sh
qualify_solo() {
  docker compose -p orch-singer3 -f docker-compose.yaml -f singer/qualification.yaml -f singer/playback-qualification.yaml "$@"
}
qualify_solo build singer orchestron
qualify_solo run --rm --no-deps -v "$PWD/tools/chiaki/output:/archives:ro" singer-install python -m singer.install --offline
qualify_solo up -d --wait singer orchestron
probe_solo() {
  qualify_solo exec -T orchestron .venv/bin/python -m backend.tools.singer_playback_qualification "$@"
}
probe_solo --clock
probe_solo --save-takes /tmp/takes
probe_solo --passage
mkdir -p output/singer-phase3
qualify_solo cp orchestron:/tmp/takes output/singer-phase3/takes
qualify_solo cp orchestron:/tmp/phase3 output/singer-phase3/docker
uv sync --locked --inexact --extra dev --reinstall-package visualcsound-backend
.venv/bin/python -m backend.tools.singer_playback_qualification --replay output/singer-phase3/takes --output output/singer-phase3/mac
VISUALCSOUND_SEQUENCER_IMPLEMENTATION=python .venv/bin/python -m backend.tools.singer_playback_qualification --clock
```

For a private draft, pipe a single [Score track](../../backend/app/models/session.py) with `instrument_id` set to `source0`, channel 1 and `pads[].vocals` into `probe_solo --draft - --mode single --seconds 10`. The probe uses 120 BPM and writes `/tmp/phase3/draft-single.wav` in the app container. On completion, `qualify_solo down --volumes` removes only this disposable project's resources, including its installed model copy.

## Handoff and limits

- The [sequencer compiler](../../backend/app/services/sequencer_preparation.py) resolves direct Score identities and the existing pad, crop and transposition indexes. [Phrase preparation](../../backend/app/services/singer_phrases.py) uses untruncated note IDs, exact tick scaling, a 400 ms lead trimmed at true starts, explicit breaks, one-second rests and bounded whole-word groups. It rejects overlaps and broken continuations. The service validates final phone durations. Long connected lines split at a legal word boundary with short edge fades. Cross-word neural context across forced splits is limited.
- [Session preparation](../../backend/app/services/singer_playback.py) validates the complete revision outside the refill loop. Matching take keys share verified immutable audio. Explicit digest mismatches fail. The session status includes preparation progress, selections, previous playback and page counters. Generation checks prevent a superseded result applying. A failed edit leaves the old configuration in place. A replacement at the same position keeps its sounding take until the next phrase or discontinuity.
- [The reader](../../backend/app/engine/singer_bus.py) has four stereo slots per Singer channel and eight active Score lanes per session. Up to 16 distinct takes share a session spool. The first 48,000 engine frames of each take stay resident, with 32 more stereo float pages and three pages of lookahead. One producer reads and resamples. A missing page silences only the affected range and increments a counter. Arbitrary seeks into cold pages can miss. The fixed session ceiling also applies to repeated new takes.
- The shared playback kernel advances before DSP. Lane gates, actual pad, phase and source offsets determine the owner. The existing per-block event envelope carries cuts and starts with alternating cut channels. The Rust and Python bounds include the additional slots. The single worker writes Csound audio channels, and the parallel owner receives exactly those channels through its double-buffered shared inputs. The parent retains no native pointer to a temporary file. Neither the browser nor Csound opens a Singer WAV.
- [Regression coverage](../../backend/tests/test_singer_playback.py) includes hidden attacks, transposed and cropped repetition, the worked seek offset, pause and resume, rapid seeks, two lanes sharing a take, mute and solo, pad queueing, workspace and speaker auditions, audible transport markers, pending and failed revisions, page loss and recovery. The [API regression](../../backend/tests/test_api.py) also checks opt-in, failure isolation and session teardown.

The editor, persistent take library, choir and export implementation remain outside this phase.
