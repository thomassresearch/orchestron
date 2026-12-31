# Phase 5 · Solo and choir

[Plan](implementation-plan.md) · [Acceptance scenarios](acceptance.md#c-choir) · [Raw observations](phase-5-results.json) · [Rack controls](../../documentation/supplied/solo_singer.md) · [Score workflow](../../documentation/performance/score_sequencers.md#prepare-a-choir)

## Playback and preparation contract

- Each stopped rack instance selects 1–32 members and up to four ordered, pinned profiles. Sliding previews the cost. Release or numeric confirmation commits. One singer keeps the original solo sound and input key. Only the active roster prefix contributes to an ensemble key. **Reshuffle** advances the seed.
- The Score resolves pronunciation and compatible controls for each active bank. The private renderer validates all participating profiles, note boundaries, indexed word and syllable mappings and overrides before admitting the phrase. A missing pin cannot be replaced implicitly. A complete local take carries its contributing profiles and credits and remains playable offline.
- The [scheduler](../../singer/jobs.py) rotates at neural pass boundaries. Doubled renders one source per active bank. Hybrid uses up to four neural sources. Independent renders the requested number. Bank assignments cycle through the roster. Every derived member uses its own bank's sources.
- The [ensemble mixer](../../singer/ensemble.py) derives variations from bank, member index, ensemble seed and take revision. The neural path adjusts consonant lead and a slow pitch contour before acoustic synthesis and vocoding. Derived doubles use a varying fractional delay with bounded drift and fixed endpoints. Only pan and gain are rebalanced when the section grows. A worker-local LRU holds at most 64 performances and 96 MiB of mono PCM. One stereo scratch file per active phrase keeps intermediate storage independent of count.
- Equal-power panning spans ±0.8. The fixed amplitude factor is `N^-0.68` for ordinary sections. Coherent copies use `unique^0.32 / N` and trigger a warning. The mixer does not peak-normalize individual phrases. Width is an instance-scoped live performance controller multiplying the patch input. It acts on the side signal in Csound and is excluded from the neural key.
- The parent deadline scales with neural work. Each pass retains the 120 s watchdog. A request publishes one verified stereo take only on completion. Stopping or cancelling removes incomplete scratch data. The Score shows the requested size, completed work and size of the selected result. Preparing an unchanged Score enables **Save Performance**.
- During a vocal Play request the browser polls for active preparation. A confirmed preparation renews only that outstanding command's response timer. This fixed a timeout observed during first playback of the four-part test. Ordinary commands retain their five-second timeout. No audio buffer, block size or batch setting changed.

## Docker Desktop on the Mac

19 December 2026, Apple M2 Max, arm64 macOS and Linux, four Singer CPUs, 4 GiB service limit, CPUExecutionProvider, network disabled on the private service. CHiAKi 1.8.1 was the only installed real profile. This is unison singing with one bank. Two- and three-bank assignment, stale versions, distinct alphabets and invalid phones have synthetic coverage. A second real voice remains unqualified.

### Fresh neural work

The [qualification tool](../../backend/tools/singer_choir_qualification.py) read the [English and German fixtures](../../backend/tests/fixtures/singer/phrases.json). The 48 kHz timelines are 9.903 s and 9.067 s. Each row is one run with zero neural cache hits. The English solo started a cold worker with a warm filesystem. Subsequent rows used a resident worker. Times include queueing, inference, mixing, verification and transfer. Peak RSS is the worker's cumulative high-water mark, in MiB. It is not a per-phrase allocation. The machine also ran development and browser checks during qualification.

| Language | Singers | Neural sources | Wall s | Peak MiB | Audio peak | RMS | L/R dB | Mono ratio | Range dB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| English | 1 | 1 | 7.76 | 1001 | .459 | .142 | 0 | 1.000 | 13.31 |
| English | 4 Hybrid | 4 | 31.31 | 1257 | .473 | .099 | −.02 | .902 | 12.12 |
| English | 16 Hybrid | 4 | 31.51 | 1293 | .397 | .078 | .28 | .926 | 11.44 |
| English | 32 Hybrid | 4 | 31.65 | 1300 | .386 | .074 | −.18 | .936 | 13.05 |
| German | 1 | 1 | 6.55 | 1331 | .405 | .117 | 0 | 1.000 | 12.46 |
| German | 4 Hybrid | 4 | 29.19 | 1336 | .394 | .087 | −.34 | .906 | 14.55 |
| German | 16 Hybrid | 4 | 29.35 | 1369 | .353 | .064 | −.20 | .906 | 12.12 |
| German | 32 Hybrid | 4 | 29.63 | 1376 | .341 | .062 | .40 | .929 | 11.85 |
| English | 4 Independent | 4 | 37.60 | 1330 | .496 | .108 | .13 | .892 | 10.52 |
| English | 16 Independent | 16 | 129.34 | 1351 | .502 | .083 | .35 | .929 | 11.10 |
| English | 32 Independent | 32 | 275.80 | 1361 | .439 | .073 | .35 | .934 | 8.71 |

A second cold-worker English four-member Hybrid run took 32.50 s. Across both runs the median was 31.91 s, range 31.31–32.50 s. All four source hashes differed within each run and none repeated after restart. The seed controls the deviations. Fresh diffusion output can differ. A saved recording is the reproducible audio identity.

One fresh English 32-member Doubled run took 7.24 s. Reusing the matching neural performance took 0.11, 0.22 and 0.21 s at 4, 16 and 32 respectively. A 4-member Independent render using four cached performances produced the exact same PCM as 4-member Hybrid at the same seed. The raw record separates warm cache hits, fresh work and concurrent jobs.

Mono ratio is mid-channel RMS divided by stereo RMS. Range is the 90th minus 10th percentile of levels in 50 ms blocks above .001 RMS. The coherent duplicate control has zero side energy and mono ratio 1. All real sections produced nonzero stereo difference. All outputs were finite and ended at the planned frame count. Phone order matched. German `steht` requested 13–14 frames of lead for `sh t`. The duration model allowed nine frames (about 104 ms) to preserve the previous vowel, including in the solo baseline. These objective checks cannot establish the subjective clarity or naturalness of the recordings.

### Browser and Csound

Loaded the [Solo Singer fixture](../../backend/tests/fixtures/patches/solo_singer.patch.json) and seeded three performances using [independent Score and routing fixtures](../../backend/tools/singer_choir_performance.py) via the app API. Correction to the fixture during testing supplied explicit C major / Ionian theory for arranger previews. The browser used the rack, Score, Save Performance and song transport. Browser timings include the Score's guard frames and differ slightly from the service fixtures.

| Chromium song | Mode | Web Audio peak | Maximum absolute L−R | Reported underruns / page misses |
| --- | --- | ---: | ---: | ---: |
| English, 16 Hybrid | Single Csound | .18658 | .14432 | 0 / 0 |
| German, 8 Hybrid | Single Csound | .18929 | .13054 | 0 / 0 |
| English SATB, four Doubled sections of two | Parallel Csound, five workers | .19412 | .22466 | 0 / 0 |

The browser analyser sampled 2,048-frame windows every 40 ms alongside the normal output. Turning live width from 1 to 0 and back during English playback produced 68 non-silent mono windows. No new take was selected. The German rack fit a 390 px viewport. In the SATB test each Score had a distinct melody, binding, MIDI channel, stereo Master route and selected recording. Muting soprano, alto, tenor and bass in separate runs left the correct single lane muted and the other three audible. Peaks were .15182, .13391, .13749 and .19202 respectively. The four onset and release patterns follow the same lyrics, “When the sun goes down”.

During a new German 32-member Independent preparation, cancelled after one completed member. The service reported one cancellation and zero failures. The editor offered no partial audio. Restoring eight Hybrid singers reselected the original German digest. The last millisecond of every benchmark mix measured below .00003 RMS.

After restarting the app and stopping the private Singer service, reloaded the saved performances and played the two unison songs again. Both returned their original PCM digests with service status `unavailable`. English and German peaks at full width were .19634 and .18929. Both runs had zero reported underruns and page misses. The English peak in the table above includes the live mono comparison.

### Reproduction

Follow the [isolated Compose setup](phase-4.md#repeat-the-check) with a new project name and distinct local image tags for the app and both Singer services. Build the current sources. With `singer_check` pointing at that project, run the following from the repository root.

```sh
singer_check exec -T orchestron .venv/bin/python -m backend.tools.singer_choir_qualification \
  --cases en:hybrid:1:4:16:32 de:hybrid:1:4:16:32 en:doubled:4:16:32 en:independent:4:16:32 \
  < backend/tests/fixtures/singer/phrases.json
singer_check restart singer
singer_check up -d --no-build --wait singer
singer_check exec -T orchestron .venv/bin/python -m backend.tools.singer_choir_qualification \
  --cases en:hybrid:4 en:doubled:32 en:independent:32 < backend/tests/fixtures/singer/phrases.json
singer_check exec -T orchestron .venv/bin/python -m backend.tools.singer_choir_qualification \
  --cases en:independent:4:16:32 --seed 880 < backend/tests/fixtures/singer/phrases.json
```

For the browser test, follow the [Score instructions](../../documentation/performance/score_sequencers.md#prepare-a-choir). Use 120 BPM and 20 master beats for the unison demos. For SATB use a separate 10-beat test project with the four contours in the fixture, each strip at −8 dB. Save, reopen and play. The checks cover local takes only. Portable archives and CSD packaging remain future work.
