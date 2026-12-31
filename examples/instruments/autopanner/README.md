# Autopanner

[Native instrument](../Autopanner.orch.instrument.json) ·
[Original Classic-only patch](autopanner.patch.json) ·
[Controls and routing](../../../documentation/instrument_design/autopanner.md)

Import the native instrument for **Classic** and **3D Binaural**. Classic keeps
channels separate. Depth zero is exact bypass and full depth sweeps each
channel's gain from zero to one. Switch on 3D Binaural with headphones at
44.1 or 48 kHz to move the stereo average around the listener. All controls
are live.

The 3D path uses `3 / meters` before `hrtfmove2`. The fixed 9.54 dB boost
compensates for the binaural filter and the default 1–3 m motion over a full
cycle. Doubling distance still halves the amplitude. Leave headroom for
nearby sounds. The level match depends on frequency and how much of the
stereo signal survives the mono average.

## Reproduce

Run from the repository root:

```sh
.venv/bin/python -m examples.instruments.autopanner.build
.venv/bin/python -m examples.instruments.autopanner.render
```

The builder reproduces the original three-control version in
`output/autopanner/classic/`. It leaves the current native instrument, library
and test fixture untouched.

The renderer loads the current native instrument and sends the same 24-second
stereo chord through each setting, followed by one second of silence. Compare
`default.wav` and `binaural.wav` over two complete cycles of the default 3D
motion. The renderer prints the stereo RMS difference in dB. It also checks
the Classic control endpoints and fixed distances of 1 and 8 m. WAVs and
metrics are saved to `output/autopanner/audio/`.

```sh
uv run --locked --project integrations/skills/orchestron-patch-creator --extra audio python \
  integrations/skills/orchestron-patch-creator/scripts/render_spectrograms.py \
  output/autopanner/audio/default.wav --out-dir output/autopanner/spectrograms
```

Generate and open both Mel and log-STFT images after numerical validation.
Compare previews with identical analysis settings. These checks do not substitute
for listening.

## Regression checks

```sh
.venv/bin/python -m pytest backend/tests/test_autopanner.py -q
.venv/bin/python -m pytest backend/tests/test_api.py -k autopanner -q
npm --prefix frontend run build
docker build --target frontend-build .
```

Tests load the independent snapshot in
`backend/tests/fixtures/patches/autopanner.patch.json`, never the authoring files.
They compare samples to an independent mathematical oracle, covering cycle
duration, fractional beats, phase restart, channel isolation, complementary
gains, exact bypass, silence, bounds, live block sizes, native round trips,
saved instance settings and both CSD export modes. The level regression checks
the combined stereo energy across a complete 12-second motion cycle.

## Original Classic-only validation — 2026-10-20

- All 25 native Csound DSP cases and all 29 shared continuous-effect API cases
  passed, including the three Autopanner persistence and export cases.
- Seven matched 48 kHz stereo previews were finite and unclipped. The highest
  peak was 0.214915; the final second was exactly silent in every preview.
- Both Mel and log-STFT images were opened and inspected for defaults and every
  controller endpoint. They show opposite channel fades, unchanged levels at
  Depth zero, slower cycles at long beat lengths, and faster modulation at short
  beat lengths. Subjective listening was not performed.
- The native instrument was saved to the local library and compiled through its
  API without diagnostics. Frontend production and Docker `frontend-build`
  builds passed; the shared drumkit build input remains intact.
- The graph and control screenshots come from a separate preview database.
  Integrated help covers EN/DE/FR/ES.
