# Granular Clouds

[Import the native instrument](../Granular_Clouds.orch.instrument.json) or read the [insert and performance controls guide](../../../documentation/instrument_design/granular_clouds.md). Use an Orchestron build with the `granular_clouds` opcode.

Run from the repository root with the backend dependencies installed.

```sh
.venv/bin/python -m examples.instruments.granular_clouds.build
.venv/bin/python -m examples.instruments.granular_clouds.save
.venv/bin/python -m examples.instruments.granular_clouds.render
.venv/bin/python -m pytest backend/tests/test_granular_clouds.py -q
```

The builder compiles before writing the [raw graph](granular_clouds.patch.json) and native instrument. The save command requires the updated backend on localhost port 8000 or an explicit `--api-url`. It preflights a temporary session and preserves existing library entries. The tests load a separate committed graph fixture.

The render command writes source, default and freeze auditions and `benchmark.json` under `output/granular-clouds/`. Each run warms up for two seconds and times three seconds of stereo audio at 48 kHz, 32 samples per block. The four-instance probe runs four complete mixer engines serially. Stress settings request 100 grains/s at 500 ms with an eight-second history. The 32-voice limit skips excess launches.

Compare `realtime_fraction` with 1 and the reported block times with 667 µs. Peak RSS growth is the change in process high-water mark in platform units. Run on an idle machine for timing comparisons. Use native allocation tracing during steady-state rendering to check heap activity separately.
