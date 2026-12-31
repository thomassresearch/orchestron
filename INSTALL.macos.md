# Orchestron Installation Manual (macOS)

This installs the app and Csound directly on macOS. Audio plays in the browser. Run the commands in a terminal.

**To render new vocals, use [Docker Compose](INSTALL.docker.md).** It starts Orchestron and Singer together and shares the renderer socket between them. The native setup below starts only the app. You can still play matching takes from a [full performance ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Leave **Editable only** unchecked when exporting from the installation with Singer.

## 1. Prerequisites

Install the Apple Command Line Tools for Git and the native compilers. If needed, run `xcode-select --install` and finish the installer before continuing.

Install [Homebrew](https://brew.sh/) and [nvm](https://github.com/nvm-sh/nvm#installing-and-updating) if missing. With Homebrew, install uv, Rust with Cargo and FFmpeg (including FFprobe).

```bash
brew install uv rust ffmpeg
```

Install the macOS package from [Csound 6.18.1](https://github.com/csound/csound/releases/tag/6.18.1), the double-precision version used in the [macOS playback checks](.github/workflows/backend-playback.yml). Those checks also show how to build the optional STK plugin for instruments that need it. Rust builds the parallel worker even without external MIDI. The project tests Rust 1.90.

Open a new terminal and check the installed tools.

```bash
git --version
uv --version
cargo --version
csound --version
ffmpeg -version
ffprobe -version
```

## 2. Get the source

If you already have the intended checkout, open its root directory. Otherwise clone the repository.

```bash
git clone https://github.com/thomassresearch/orchestron.git Orchestron
cd Orchestron
```

Select the Node version pinned in [`.nvmrc`](.nvmrc), currently `24.23.0`. With nvm, run these commands from the repository root.

```bash
nvm install
nvm use
node --version
npm --version
```

## 3. Install the backend

Use Python 3.13 and the project lockfile. These commands create `.venv` and build the Rust worker. `uv run` uses the environment automatically.

```bash
uv python install 3.13
uv sync --locked --python 3.13 --extra dev
uv run --locked --extra dev python -c "from backend.app.engine.ctcsound_loader import load_ctcsound_module; print(load_ctcsound_module().libcsound.csoundGetVersion())"
```

The last command checks the Csound library that the app loads. Expect a value in the 6000s, such as `6181`. The install also builds the Cython sequencer, with a Python fallback. To require compilation, set `VISUALCSOUND_BUILD_CYTHON=required` before syncing. For diagnosis, set `VISUALCSOUND_SEQUENCER_IMPLEMENTATION=python` before starting. See [compiled playback](BACKEND.md#compiled-sequencer-playback).

## 4. Build the frontend and run

From the repository root, install the locked frontend dependencies, build the UI and start one server.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
uv run --locked --extra dev uvicorn backend.app.main:app --ws-per-message-deflate false
```

Open [Orchestron](http://127.0.0.1:8000/client/). Press **Ctrl+C** in the server terminal to stop. For later starts, repeat just the `uv run` command. After updating the source, repeat the dependency sync and frontend build steps.

Native installations keep the library and audio assets in `backend/data/`. Stop the server before backing up that directory. Docker uses a separate volume. To move a song between installations, use [performance export and import](documentation/performance/performance_import_export.md). Stop the native server before using Docker on port 8000.

## 5. Verify the installation

In a second terminal, check the running server.

```bash
curl -fsS http://127.0.0.1:8000/api/health
curl -fsS http://127.0.0.1:8000/api/health/realtime
curl -fsS http://127.0.0.1:8000/api/singer/status
curl -fsS http://127.0.0.1:8000/api/render-jobs/capabilities
```

- Both health endpoints should report `ok`. To test sound, choose **Instrument Design → New instrument → Playable instrument → Create**, click **Audition** and play **C4**.
- Singer reports `disabled` by default because the native server has no `ORCHESTRON_SINGER_SOCKET`. Starting just the Singer container leaves its socket inside Docker. Use the [full stack](INSTALL.docker.md) to prepare new takes.
- Check the list of [audio export formats](BACKEND.md#offline-audio-export). If empty, confirm FFmpeg, FFprobe, double-precision Csound and the Rust worker are available, then restart the server.

## 6. Optional development mode

For hot reload, stop the previous server and run the backend from the repository root.

```bash
uv run --locked --extra dev uvicorn backend.app.main:app --reload --ws-per-message-deflate false
```

Set these values in `frontend/.env.development.local` so Vite uses the local backend during development.

```dotenv
VITE_API_BASE=http://127.0.0.1:8000/api
VITE_BACKEND_BASE=http://127.0.0.1:8000
VITE_WS_BASE=ws://127.0.0.1:8000
```

In a second terminal at the repository root, start Vite with the pinned Node version.

```bash
npm --prefix frontend run dev -- --host 127.0.0.1 --strictPort
```

Open [the development UI](http://127.0.0.1:5173/). Restart Vite after changing the settings. The [Makefile](Makefile) also provides `make frontend-build`, `make run` and `make run-debug`.

## 7. Optional external MIDI

The built-in keyboard and sequencers use `internal:loopback` without a helper. For a DAW, open **Audio MIDI Setup → Window → Show MIDI Studio → IAC Driver**. Enable **Device is online**, select or add a bus and send your DAW output to it. For hardware, connect the keyboard directly.

Stop the native server and restart it with a private token. Replace the example value in both terminals.

```bash
export VISUALCSOUND_HOST_MIDI_TOKEN="replace-with-your-token"
uv run --locked --extra dev uvicorn backend.app.main:app --ws-per-message-deflate false
```

In another terminal at the repository root, start the [host MIDI helper](host-midi-helper/README.md).

```bash
export VISUALCSOUND_HOST_MIDI_TOKEN="replace-with-your-token"
cargo run --manifest-path host-midi-helper/Cargo.toml -- --backend-ws ws://127.0.0.1:8000/ws/host-midi
```

Choose the helper input in [Instrument Design → Runtime → MIDI Input](documentation/configuration/midi_setup_and_inputs.md). If the port is missing, check the routing, the token in both terminals and the helper’s connection messages.

## 8. Troubleshooting

- **Mock engine or silent audio** — Check the Csound 6 installation. If the library was installed in a nonstandard location, set `VISUALCSOUND_CSOUNDLIB_PATH` to its full file path before starting the server. The official package normally installs `/Library/Frameworks/CsoundLib64.framework/CsoundLib64`. Repeat the library check in step 3. The API can report healthy even when the mock engine produces silence.
- **Missing compiler or linker** — Check `xcode-select -p` and `cargo --version`. Repeat the sync in step 3.
- **Frontend build missing** — Run `npm --prefix frontend run build` from the repository root and reopen `/client/`.
- **Development UI cannot reach the backend** — Verify the three Vite settings in step 6 and restart Vite. Check older `frontend/.env.local` files for conflicting values.

## 9. Standalone MIDI jitter probe (macOS)

Use the native CLI probe when you want to verify timing behavior independent of the main Orchestron runtime path.

Build both probes and list the available destinations.

```bash
make midi-pulse-build midi-stats-build
./tools/midi_pulse --list
```

Use a listed destination number to test timing at a high event rate.

```bash
./tools/midi_pulse --dest 0 --channel 1 --interval-ms 5 --gate 0.2 --count 5000 --report-every 250
```

The utility prints note-on lateness stats (`mean`, `abs_mean`, `min`, `max`) in milliseconds so you can compare baseline sender jitter against Csound-integrated runs.

To measure receiving intervals, list inputs and select a destination.

```bash
./tools/midi_stats --list
./tools/midi_stats --dest 0 --channel 1 --report-every 250
```

`midi_stats` listens to note-on events (velocity > 0) and prints interval/jitter aggregates every `--report-every` events.
