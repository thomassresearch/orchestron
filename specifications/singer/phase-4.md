# Phase 4 · Score authoring and local takes

[Overview](README.md) · [Implementation plan](implementation-plan.md) · [Score instructions](../../documentation/performance/score_sequencers.md#sing-a-melody) · [Solo Singer routing](../../documentation/supplied/solo_singer.md)

## What changes

- A directly assigned Singer opens the vocal editor. A Score with saved words keeps them on another instrument, with the editor collapsed. The editor remains available without a voice installation. The rack pins a specific installed profile while stopped. The phase 3 development flag is no longer required.
- A preview maps words, hyphens, explicit phones and `+` continuations to note IDs before committing. A chord requires an explicit selection. Corrections include pronunciation, relative phone weights, word onset, expression offsets and vibrato. Changing language or profile can require compatibility review. Unsupported settings can remain stored while automatic values play.
- **Prepare vocals** renders off the audio path. The phrase player auditions dry audio. **Play edited Score** plays the displayed pad through Csound and the mixer. Check the strip output if only the dry audition is audible. An arrangement window can point to a different pattern from the physical pad.
- Preparing the same input first checks verified local audio. A new take changes the input key. An arrangement edit stages selections until Apply. Cancel discards the staged choices. Playback acknowledgements do not create musical edits. The performance CLI reports vocal content for Score pads and reusable definitions.
- [Local storage](../../backend/app/services/singer_assets.py) lives under the app's audio asset directory in `singer/`. It checks format, length, SHA-256 and the selected manifest before playback, with separate count and byte limits using the configured audio asset ceilings. Sessions read verified private copies. A broken selected recording needs explicit repair. It is never silently replaced by another render.
- Startup collection marks manifests in performances, their versions, workspace recovery and Song Materials, including nested history. Only unreferenced files older than the grace period are eligible. Previous take selections can be retained by a project even after an edit. Collection is deliberately conservative and does not run during a session.

## Mac Docker check · 19 December 2026

Apple M2 Max, macOS arm64, Docker Desktop Linux arm64, private CPU service with four CPUs and 4 GiB, CHiAKi 1.8.1, recipe `singer-2.2`. The renderer used a shared Unix socket with networking disabled. The existing installation and all buffering defaults were left alone.

Used a disposable Compose project with an empty data volume and a loopback port. Installed from the local archive cache. Loaded the [Solo Singer fixture](../../backend/tests/fixtures/patches/solo_singer.patch.json) into the new library. Selected CHiAKi, routed the strip through Master and used a directly assigned Score. Browser checks used Chromium via Playwright. The harness seeded 20-beat arrangement windows at 120 BPM via the performance API, using the edited English pad and an empty German definition. The lyric, pronunciation, audition, apply and playback checks ran in the browser.

| Browser action | English | German |
| --- | --- | --- |
| Demo notes and lyric preview | `When the sun goes down we can sail a-cross the sky +` | `Ü-ber den Dä-chern steht der Mond und ich denk an dich +` |
| Words / syllables / notes | 11 / 12 / 13 | 11 / 13 / 14 |
| Pronunciation and correction | `When` → `w eh n`, weights 1, 1.2, 1, onset +12 ms | `Über` → `ueh` and `b er`, onset −8 ms |
| Offline song playback | Single Csound | Parallel Csound, three workers |
| Web Audio peak | 0.27217 | 0.19053 |
| Polls above 0.001, first run / repeat | 231 / 229 | 229 / 227 |
| Reported underruns / page misses | 0 / 0 | 0 / 0 |

The German editor refused a leading `+`. Verified keyboard Apply, Undo, Redo, Cancel, re-edit, phrase audition, Save and reopen. During playback a fresh German take produced a different digest. Cancel restored the prior selection. While stopped, switched to a tine piano, saved and reopened, checked the dormant words and corrections and switched back to Singer. The same recording became ready. Also checked English physical-pad playback in parallel mode, German song playback in single mode, the four UI languages, Tab focus and a 390 × 844 viewport. Automated checks cover collapsed drafts and a 10,000-note viewport.

For the offline rows above, stopped the Singer container, restarted the app container and reloaded each saved performance. Checked that rendering was unavailable. Sampled a Web Audio analyser connected alongside the browser output every 40 ms during a 13.6 s run per song at 48 kHz. Repeated with a rebuilt app container using the same data volume and Singer still stopped. The peaks, selected recordings and zero error counts matched. These checks measure signal and identity. Pronunciation and timbre still need listener review.

The edited dry WAVs yielded these SHA-256 digests of the stereo float PCM, excluding the WAV header.

| Language | Digest |
| --- | --- |
| English | `d546d02fb28376cdcae0ab8ea4b29e503a888452c177ec5c16948919164b5b8f` |
| German | `06426860848f0d13adcd19d97767544dbd463b3f3289f22299b75d06f3c22eec` |

A separate one-pass preparation check with the [unedited playback fixtures](../../backend/tools/singer_playback_qualification.py) took 7.915 s for 480,069 English frames (10.001 s) and 6.584 s for 439,389 German frames (9.154 s). These are individual request times, including transfer.

## Repeat the check

Use a fresh project name. The qualification overlay creates isolated volumes and publishes a random loopback port. The following assumes the local CHiAKi archives from the [private service setup](phase-2.md) are already available.

```sh
printf 'services:\n  orchestron:\n    image: orchestron:phase4\n' >/tmp/orch-singer4.yaml
singer_check() {
  docker compose -p orch-singer4 -f docker-compose.yaml -f singer/qualification.yaml -f /tmp/orch-singer4.yaml "$@"
}
singer_check build singer orchestron
singer_check run --rm --no-deps -v "$PWD/tools/chiaki/output:/archives:ro" singer-install python -m singer.install --offline
singer_check up -d --no-build --wait singer orchestron
singer_check port orchestron 8000
```

Open the printed address over HTTP. Follow [Solo Singer](../../documentation/supplied/solo_singer.md) and [Sing a melody](../../documentation/performance/score_sequencers.md#sing-a-melody) for each language. For arrangement playback, edit the clip's definition and extend the clip and song to 20 beats. Apply the corrections above, prepare and save. Run `singer_check stop singer` and `singer_check restart orchestron`. Reload each performance and verify the take, phrase audition and routed playback.

Phase 4 covers local solo projects. Choir, additional voice qualification, portable take assets and CSD rendering remain in later phases.
