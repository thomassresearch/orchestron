# Offline MIDI singer

**Vocal: CHiAKi (DiffSinger) v1.8.1.**

| Language | Audio | Score | Words | Timing |
| --- | --- | --- | --- | --- |
| German | [Über den Dächern](demo-de.wav) | [MIDI](demo-de.mid) | [Lyrics](lyrics-de.txt) | [Report](benchmark-de.json) |
| English | [When the sun goes down](demo.wav) | [MIDI](demo.mid) | [Lyrics](lyrics.txt) | [Report](benchmark.json) |

This standalone Python prototype sings monophonic melodies in English or German on the CPU. It reads
the original [CHiAKi voicebank](https://huggingface.co/chiakic/chiaki-diffsinger) directly
with ONNX Runtime. It needs no editor, DAW, Csound process or running server.

## Render offline

The environment, voice and German pronunciation packs are already installed on the
demo Mac. Use `--language de` for German. English is the default. From this directory, run

```sh
.venv/bin/python render.py demo-de.mid --language de -o output/take-de.wav
.venv/bin/python render.py demo.mid -o output/take.wav
```

To supply your own text, override the MIDI lyrics with a UTF-8 file.

```sh
.venv/bin/python render.py demo-de.mid --language de --lyrics lyrics-de.txt -o output/another-take-de.wav
.venv/bin/python render.py demo.mid --lyrics lyrics.txt -o output/another-take.wav
```

The renderer writes mono, 44.1 kHz, 16-bit PCM with a 90% peak target. A new take
may sound slightly different because the generative models sample noise. The command
writes to the specified WAV path, replacing an existing file there.

## Prepare a new installation

For a fresh checkout, review the [voicebank terms](https://chiaki.ch/en/character/chiaki#chiaki-terms).
Run the following commands once with internet access from this directory on macOS
with [uv](https://docs.astral.sh/uv/) and curl installed.

```sh
uv sync --locked --python 3.12
.venv/bin/python fetch_voice.py
```

The installer verifies SHA-256 checksums, unpacks the singing voice under
`output/Chiaki/` and keeps OpenUtau’s two German packs in `output/g2p-de*.zip`.
To upgrade an English-only installation, run `.venv/bin/python fetch_voice.py --german-only`
once with internet access. The packs total about 3.6 MB. English still works without them.
After setup use the local Python command above, even without Wi-Fi. The renderer never
calls the downloader. To move the prototype to a new path, recreate the virtual
environment there and copy the installed voice folder and German packs or repeat setup.

Credit **Vocal: CHiAKi (DiffSinger)** when publishing generated vocals. The terms
shipped with the model are in `output/Chiaki/terms.txt`. Share the upstream link
for the voicebank. Its bundled NSF-HiFiGAN vocoder has its own Apache 2.0 license
and notice in `output/Chiaki/dsvocoder/`.

## Write a melody

- Use a type 0 or type 1 MIDI file with ticks per beat. Select a single melody with
  `--track 1` if needed. Tracks start at zero. Tempo changes from other tracks still apply.
  Without a selection all tracks are merged. Overlapping notes are rejected.
- Insert MIDI lyrics events in singing order (UTF-8 or Latin-1) or use
  `--lyrics words.txt` (UTF-8). The renderer assigns one syllable per note and ignores
  event offsets for lyrics. Hyphenated fragments like `Dä- chern` join into one word.
- For German, type umlauts and ß directly. Two dictionaries and a local ONNX model
  supply pronunciations. Unusual names and compounds can need corrections. Enclose
  dot-separated Marzipan phonemes in slashes to override a word. For example,
  `/n.a.xh.t/` sings “Nacht” and `/d.i.ch/` sings “dich”. Use one override per
  syllable to force the split. English uses the first CMU pronunciation or an
  ARPAbet override such as `/s.k.ay/`.
- Put a separate `+` on each additional connected note of a sustained syllable.
  The German demo has 13 syllables across 14 notes. Its last two notes share “dich”.

  > Über den Dächern steht der Mond,
  > und ich denk an dich +

  The English demo has 12 syllables across 13 notes. The last two notes both sing “sky”.

  > When the sun goes down,
  > we can sail across the sky +

- Keep the melody around C3–G5 for this voice. Allow some initial space for consonants.
  Use normal note gaps for rests. Timing rounds to 512-sample frames (about 11.6 ms).
  The WAV ends at the last note release. Rests of at least a second split phrases
  and skip unused silence during inference. Use short clips for continuous passages
  because a phrase is processed in memory as a whole.
- The prototype ignores MIDI velocity, CC, pedal and pitch bend. The voice models
  generate pitch inflection, tension and breathiness. Choose one language per render.

## Performance on the test Mac

Apple M2 Max, 12 CPU cores, 96 GiB RAM, macOS 15.8.3, Python 3.12.9 and ONNX Runtime
1.32.0. All eight singing models used the CPU provider. Both demos were rendered offline
with 12 threads using the voicebank's suggested 10 pitch, 40 variance and 20 acoustic steps.

The 9.067 s German demo took 4.653 s to the first WAV. Three further synthesis passes
had a median of 4.074 s (2.23× real time). The table shows the earlier English run.

| English measurement | Result |
| --- | ---: |
| Demo duration | 9.903 s |
| Python imports and score preparation | 0.102 s |
| Model loading | 0.492 s |
| First synthesis | 4.567 s |
| Time to first WAV, including the stages above and file writing | 5.162 s |
| Five further synthesis passes, median | 4.484 s |
| Warm range | 4.429–4.659 s |
| Warm real-time factor | 0.453 |
| Audio seconds per second of warm synthesis | 2.21 |

Timing starts at entry to the Python main function. The first pass uses newly loaded
models. The operating system may already have cached the files. Subsequent passes
reuse the sessions and recompute all model outputs. Only the first pass writes audio.
Real-time factor is synthesis time divided by clip duration, including rests. This
measures throughput on a known score, so it does not predict live keyboard latency.

Repeat either benchmark or run the checks from this directory.

```sh
.venv/bin/python render.py demo-de.mid --language de --lyrics lyrics-de.txt -o output/bench-de.wav --runs 4 --report output/bench-de.json
.venv/bin/python render.py demo.mid -o output/bench.wav --threads 12 --runs 6 --report output/bench.json
.venv/bin/python checks.py -v
```

The JSON contains per-pass timings for all eight models. The checks cover tempo
changes, track selection, pronunciation, text encoding, rests, phone alignment and both demo WAVs.
The audio check estimates pitch from autocorrelation of the waveform for each note.

## How it works

`score.py` converts notes and lyrics to phone groups. Each word's onset consonants
can occupy the end of the preceding group, leaving the vowel near the beat.
`german.py` looks up German words in the [OpenUtau pronunciation packs](https://github.com/openutau/OpenUtau/tree/1d5480d20c81f1e2c35ca28693b35310ada0fb21/OpenUtau.Core/G2p/Data)
and runs the Marzipan grapheme-to-phoneme model for unknown words. This work is
included in score preparation. The singer receives the selected language's phonemes
and language ID at each stage.
`singer.py` runs the three linguistic encoders and their corresponding duration, pitch
and variance predictors. It fits the predicted phoneme lengths to the musical grid,
converts continuous MIDI pitch to Hz and conditions the acoustic model on that pitch,
breathiness and tension. The vocoder turns the resulting mel spectrogram and pitch into
audio. `render.py` handles WAV export and timing.

For the model conventions see [OpenVPI DiffSinger](https://github.com/openvpi/DiffSinger/blob/main/docs/BestPractices.md)
and the [OpenUtau DiffSinger renderer](https://github.com/openutau/OpenUtau/tree/master/OpenUtau.Core/DiffSinger).
