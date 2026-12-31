# Singer instrument

**[Phase 7 qualification and release decision](phase-7.md)** covers the Docker trials and outstanding gates. Phase 6 added portable Singer projects and renders. See the [Mac transfer and Csound checks](phase-6.md) for verified native projects, SCORE, MIDI and audio files. Earlier records cover [unison and SATB choirs](phase-5.md), [Score editing and offline replay](phase-4.md), [solo Csound playback](phase-3.md), [CPU service qualification](phase-2.md), [phase 1 formats](phase-1.md), the [underrun investigation and corrected benchmarks](underruns.md), [original measurements](implementation-record.md) and [reproduction instructions](../../tools/singer_phase0/README.md).

Write a melody in Score, paste “Über den Dächern steht der Mond”, correct a pronunciation, then play the result through an Orchestron patch. Move the track to a piano to check the harmony. Move it back and hear the same performance. Increase **Number of singers** to turn the line into a unison section. Export a Csound package that plays on a machine without the voicebank.

## Reading order

| Document | Decisions |
| --- | --- |
| [Feature specification](specification.md) | Instrument and Score interface, lyrics, phonemes, expression, editing, reassignment, voices and choir |
| [Private renderer](renderer-service.md) | CPU-only Docker deployment, voice installation, internal protocol, capacity and recovery |
| [Playback and exports](playback-and-exports.md) | Phrase timing, cache and take identity, Csound playback, native projects, MIDI and SCORE packages |
| [Implementation plan](implementation-plan.md) | Dependencies, code locations, proof points, rollout and fallback |
| [Acceptance scenarios](acceptance.md) | Worked musical fixtures, failure cases, platform measurements and release criteria |

## Architecture

```text
Browser       Score + rack + patch editor                   AudioWorklet
                         | app API                              ^ queued PCM
                         v                                      |
Orchestron    resolve occurrences -> schedule phrases -> Csound graph and mix
container                |                    ^
                         v                    | prepared frames
              prepare or reuse <------> dry take store ----> native / CSD / audio
                         |                    ^
                         | phrase plan        | verified dry audio
              -----------|--------------------|---------- private Unix socket
                         v                    |
Singer        pronunciation -> DiffSinger     |
container                      CPU only       |
                                   |          |
                                   +-> vocoder and ensemble mix
```

- **Score owns the words.** A valid `singer` node on the assigned instrument reveals the vocal controls. Changing destination never discards vocal data.
- **The rack owns the sound.** Each instance selects installed voices and an ensemble. One reusable Melody patch can serve a soloist and a choir.
- **The renderer prepares phrases.** Compose runs a separate Linux CPU service without a network interface to other services or the host. Only the backend connects over the socket. Installation is a separate operation. Playback works offline.
- **Csound owns the mix.** Playback consumes prepared audio at existing render boundaries. Both CSD modes carry the dry audio and retain the rest of the graph. Native projects keep the editable music and selected takes.

## Scope and evidence

The first release targets English and German with **Vocal: CHiAKi (DiffSinger)** v1.8.1, a voice selector with versioned adapters, 1–32 singers per line, Arrange and Live Score workflows and both renderer modes. A four-part choir uses four written lines. Other voices require separate qualification. The [harmony extension](../singer-harmony/implementation-record.md) adds parallel intervals from one Score. Live keyboard singing, training, cloud inference and a public synthesis API remain outside scope.

The standalone Mac prototype measured **4.484 s** warm for **9.903 s** of English and **4.074 s** for **9.067 s** of German on a 12-core M2 Max. Those runs used CPU inference without the Docker VM or a concurrent Orchestron mix. They justify testing background rendering. They establish no Docker throughput or keyboard latency guarantee. Until measured, throughput targets and resource defaults below are engineering proposals.

The feasibility harness reuses four standalone research modules under `tools/chiaki/`. The production design must build from a clean checkout without that directory, downloaded models, an existing virtual environment or changes to user performances.
