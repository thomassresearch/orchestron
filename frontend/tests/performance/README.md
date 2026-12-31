# Collapsed performance profiling

## Recorded result — 15 September 2026

Chrome 153.0.8010.36, headed, local backend in browser-clock mode. The normalized fixture contains 46 devices: eight melodic, drummer, controller, arpeggiator and piano devices, plus the supported maximum of six MIDI controllers. A temporary preview session uses the versioned `velocity_if.patch.json` voice with explicit melodic notes and drum hits. No saved performance, patch or app-state records are written.

Each sample ran for 15 seconds after a three-second warm-up. This uses a Vite development build with React Profiler and test-only construction counters. Timing includes instrumentation overhead and is not a production benchmark. The driver forwards audible worker events into the real store and mounts the real Perform components; it does not bootstrap the full App or its persistence effects.

| Metric | Expanded | Collapsed |
| --- | ---: | ---: |
| Render calls per device/rack/arranger body | 241 | **0** |
| Mixer body render calls | 241 | **0** |
| Meter renders | 858 | **0** |
| Note-option construction calls | 1,928 | **0** |
| Controller-curve construction calls | 56 | **0** |
| React commits, including visible shell | 894 | 240 |
| React render time | 9,859 ms | 201 ms |
| Main-thread task time | 14.537 s | 0.625 s |
| Main-thread script time | 11.077 s | 0.403 s |
| Style recalculations | 860 | 0 |
| DOM mutation records, including visible shell | 31,686 | 265 |
| DOM elements | 17,558 | 106 |
| Audio underrun increment | 0 | 0 |
| Maximum observed output peak | 0.632 | 0.632 |

All eight collapsed panel body containers were empty throughout the collapsed sample. Mixer contents were also absent. Playback continued; remaining React commits and DOM changes belong to visible headers, summaries and transport. The browser audio context reported 24 kHz; the local backend health endpoint reported a 48 kHz engine. Nonzero output peaks confirm sounding audio in both samples.

**Acceptance result:** hidden visual work was eliminated. Main-thread task time fell by 95.7% in this local run. Both states had zero underruns, so this measurement does not establish a reduction in audio dropouts. A longer production session on representative hardware is needed to measure that separately.

Raw measurements: [collapse-profile-result.json](collapse-profile-result.json).

## Reproduce

1. Run a local backend on port 8000 with browser-clock audio enabled.
2. From `frontend/`, run:

   ```sh
   node node_modules/vite/bin/vite.js --config tests/performance/vite.config.mjs
   ```

3. From the repository root, open `http://127.0.0.1:5178/tests/performance/collapse-profile.html` in an isolated Playwright CLI browser session. Take a snapshot before interacting. The profile page has Start/Stop controls; the measurement script starts its temporary audio session if necessary.
4. Run the measurement with the installed Playwright CLI:

   ```sh
   playwright-cli -s=collapse-profile open http://127.0.0.1:5178/tests/performance/collapse-profile.html --headed
   playwright-cli -s=collapse-profile snapshot
   playwright-cli -s=collapse-profile --raw run-code --filename frontend/tests/performance/measure-collapse.js
   ```

5. Stop the temporary session with **Stop profile audio** before closing the page, then close the isolated browser and stop the profiling server. The Stop action disconnects the audio client and deletes only the preview session it created.

The profiling server reuses the frontend test configuration's fixture isolation: imports of the production drumkit template resolve to the checked-in test snapshot. Counters are injected only by this profiling config. Screenshots go to `output/playwright/`.

## Clip arranger acceptance

The November 2026 [acceptance record](../../../specifications/redesign-arranger/acceptance-follow-up.md)
links the raw layout, accessibility, recovery and native-browser audio results.
The clip fixture uses production components and versioned test data without App
bootstrap/autosave. `measure-clip-arranger.js` checks normal/200% text at three
widths, asserts that sticky headers leave visible timeline space, and measures
16 versus 16,000 beats. `verify-clip-accessibility.js` checks emulated touch,
accessible control names, dialog width and focus return in all four languages.
`verify-clip-recovery.js` uses the default clip-enabled build and a fresh browser context
for its actual backup download; it restores through the production config reader.

Run `verify-arranger-follow-scroll.js` against `clip-arranger.html?workspace=1` to check uninterrupted vertical scrolling across the playhead midpoint, diagonal swipes, manual horizontal scrolling and ruler zoom with Follow on and off across 15 tracks. This check uses simulated transport updates and needs no backend. Pass `true` as the second argument to refresh the Follow playhead screenshot.

For audio, start a separate backend with temporary storage (repository root):

```sh
arranger_profile_dir=$(mktemp -d)
VISUALCSOUND_DATABASE_URL="sqlite:///$arranger_profile_dir/profile.db" \
VISUALCSOUND_GEN_AUDIO_ASSETS_DIR="$arranger_profile_dir/assets" \
VISUALCSOUND_FORCE_MOCK_ENGINE=false \
.venv/bin/python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8029
```

In another terminal, from `frontend/`:

```sh
PROFILE_BACKEND_URL=http://127.0.0.1:8029 VITE_PROFILE_AUDIO=1 \
node node_modules/vite/bin/vite.js --config tests/performance/vite.config.mjs --port 5180
```

Open `/tests/performance/clip-arranger.html` on that server in an isolated Playwright
CLI browser. Import `/tests/performance/clip-audio.js` with `page.evaluate`, then
click **Start isolated clip audio** to unlock audio. Run `measure-clip-audio.js`
through `playwright-cli run-code --filename`. It records three 30-second samples,
exercises edits/audition/seek/reconnect, and stops/deletes its preview session.
On an interrupted check, call `window.__clipAudio.stop()` before closing the
browser and stopping the two servers. No saved library or performance is written.
The profile deliberately reads the real PCM ring independently of unsubscribed
meters; `pcmPeak` is the audio check, while the unused meter `peak` stays zero.

## Automated validation

The default Perform workspace harness uses the same isolated backend and Vite commands above. Open `/tests/performance/workspace.html`, choose **Perform** and import the baseline clip or legacy bundle through **Project**. The [workspace shell checks](../../../specifications/redesign-user-experience/milestone-3-workspace-shell.md) include the fixture, Playwright commands and expected geometry.

For the native [Mix checks](../../../specifications/redesign-user-experience/milestone-6-mix.md), run `verify-workspace-mix.js` with UX Baseline Legacy and `verify-workspace-mix-instances.js` with UX Baseline Clip. Use English, a stopped engine and a fresh workspace page at 1440 × 900 for each. Run from the repository root so Playwright can read the versioned sample fixtures.

Run `verify-workspace-control-rack.js` with UX Baseline Clip on the disposable backend to check the live playback buffer, Shift selection, per-instance insert controls, full rack and shared page header. It loads the versioned patch fixtures and captures the corresponding manual screenshots.

Run `verify-lane-instrument-controls.js` with UX Baseline Clip and UX Baseline Legacy to check the Controllers dock, compact rack selection, insert edits and restoring an open edit. Run `verify-instrument-lanes.js` against `clip-arranger.html?workspace=1` for parallel lanes, shared routing, CC curves, orphan reassignment and narrow headers in all four languages. It captures the Arrange manual screenshots by default. Pass `false` as the second argument to run without updating them. Run `verify-workspace-chrome.js` with UX Baseline Clip to compare header and selector positions on all three pages at desktop, phone and short landscape sizes.

The [Arrange acceptance checks](../../../specifications/redesign-user-experience/milestone-4-arrange.md#replay-the-browser-checks) exercise draft isolation during playback, inline automation, scoped saves, the first-note workflow and legacy conversion. Use the isolated database for these checks. The first-note exercise creates a playable patch there.

The [Live acceptance checks](../../../specifications/redesign-user-experience/milestone-5-live.md#replay-the-browser-checks) exercise native pad boundaries, held MIDI notes, a multi-touch phone viewport, controller gestures and Save/Load for independent devices in a clip performance.

`verify-live-pad-preparation.js` uses the stopped UX Baseline Legacy on a disposable server. It copies and transposes a physical pad, groups and applies a 1–2–1 phrase, checks the original Manual queue under a held speaker, exercises a two-finger preview and reloads a separately named performance. It also copies Drummer, controller, Score and arpeggiator pads and checks that the Score copy retains hidden notes with independent IDs. The clip replay verifies that the physical preview uses a separate compiled slot and preserves the dirty variation.

For the shared keyboard, run `verify-workspace-arrange.js` and `verify-workspace-first-track.js` on UX Baseline Clip. They exercise an unsaved second chorus pass and an arpeggiator audition driven by a held key. On UX Baseline Legacy, `verify-workspace-live.js` adds a Stereo Moog Filter to the disposable rack. It checks the engine’s cutoff value while the chord is held, the MIDI releases after switching to Mix, and release on exit to Config. `verify-workspace-shell.js` checks document bounds and usable workspace height at five window sizes. [Stage 1 acceptance](../../../specifications/redesign-user-experience/perform-workflow-follow-up-plan.md#stage-1-keep-the-keyboard-playable-during-editing-and-mixing)

Run `verify-mix-comparison.js` on a fresh disposable clip or legacy baseline. It previews the ten-second sample fixture through a nested insert chain, measures audible output before, during and after Mute, and checks the compact controls with the editor and keyboard open. It exercises the expanded editor, a scrolled-out channel, Master inserts, duplicate processors, multi-selection and disabled Bypass. Pair it with `verify-workspace-mix.js` for independent direct output and meter subscriptions, and `verify-workspace-live.js` for comparison during a held chord with mouse and touch.

`npm --prefix frontend run check` passed: frontend lint, **308 tests in 29 files**, and the production build. The 15 collapse regressions and two workspace-generation regressions cover hidden construction, current playback on expansion, animation/observer/listener/subscription cleanup, nested visibility, retained drafts and selections, clipboard/zoom/scroll, held-note cleanup, pending Mixer synchronization, asynchronous result isolation, successful workspace replacement, deletion and ordinary saves. Strict Mode and repeated toggles are included.

README, performance/Mixer documentation and integrated EN/DE/FR/ES help were updated. `node tools/build_user_docs_pdf.mjs` rebuilt the 115-page PDF; the cover, table of contents, Mixer page and complete performance-panel explanation were rendered and visually checked.

For the shipped workspace, run the [milestone 7 release checks](../../../specifications/redesign-user-experience/milestone-7-release.md#replay). Add `?workspace=1` to the collapse and clip profiling URLs to mount the bounded workspace with the same fixtures and counters. The URLs without that parameter replay the original measurements.

## Timing editor review

With the same isolated Vite server running, open `/tests/performance/timing-review.html`. It loads one melodic, drum and controller fixture locally, with a twelve-step 4/4 triplet melody. It does not bootstrap API, audio or autosave. Timing selectors update the real store. Inspect controls and beat/bar headers at 1440 and 390 pixels, including subdivision 1, partial bars and 32-beat controller curves. The editors retain horizontal scrolling and their usual collapse behavior.

## Frontend edit-cost review — 6 November 2026

Run `node frontend/tests/performance/measure-edit-cost.mjs` from the repository root.
Optionally pass a Git revision to compare its two sequencer edit modules against the
working tree. The review baseline is `8efd2d85ee2f5c30b9d2f01fb26760aa0cc8ba30`.
The Vite SSR harness uses the real store with synthetic default tracks, fixture
isolation, no application bootstrap/autosave, and a temporary dependency cache.
It starts no HTTP or WebSocket listener. Formula samples compare the original
per-node scan with the indexed implementation, including fresh indexing each time.

Local Node 23.10.0 medians after five warm-ups, 25 measured samples (milliseconds):

| Operation | Size | Before | After |
| --- | ---: | ---: | ---: |
| Single-note store edit | 1 track | 1.024 | 0.066 |
| Single-note store edit | 8 tracks | 7.406 | 0.075 |
| Single-note store edit | 16 tracks | 15.091 | 0.079 |
| Formula presentation | 100 nodes/formulas | 3.380 | 0.181 |
| Formula presentation | 300 nodes/formulas | 21.287 | 0.260 |
| Formula presentation | 600 nodes/formulas | 95.495 | 0.528 |

These are CPU microbenchmarks, not browser frame times or audio-latency measurements.
Regression tests assert reference preservation and one validation pass per formula
rather than hardware-dependent timing limits. Browser fixture checks covered Position
drafts through transport ticks, Enter/Escape behavior, note edits preserving the
transport, graph dragging, parameter focus, and formula presentation refresh.
