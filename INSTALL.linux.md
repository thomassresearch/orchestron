# Orchestron Installation Manual (Linux)

This installs the app and Csound directly on Linux. Audio plays in the browser. Run the commands in a terminal.

**To render new vocals, use [Docker Compose](INSTALL.docker.md).** It starts Orchestron and Singer together and shares the renderer socket between them. The native setup below starts only the app. You can still play matching takes from a [full performance ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Leave **Editable only** unchecked when exporting from the installation with Singer.

## 1. Prerequisites

This example uses the dependencies from the [Ubuntu 24.04 build](.github/workflows/application.yml). Adjust package names for other distributions. Use double-precision Csound 6 with its plugins. FFmpeg and FFprobe support sample imports and audio export.

```bash
sudo apt update
sudo apt install -y git curl build-essential pkg-config libasound2-dev alsa-utils \
  csound csound-plugins libcsound64-dev libcsnd-dev libjack-jackd2-0 stk ffmpeg libsndfile1
```

Install [uv](https://docs.astral.sh/uv/getting-started/installation/), [Rust with Cargo](https://rustup.rs/) and [nvm](https://github.com/nvm-sh/nvm#installing-and-updating) if missing. Rust builds the parallel worker even when you use no external MIDI devices. The project tests Rust 1.90. You can use another Node version manager with the version in [`.nvmrc`](.nvmrc).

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

The built-in keyboard and sequencers use `internal:loopback` without a helper. For a hardware keyboard, check access to `/dev/snd/seq` and list ALSA ports with `aconnect -l`. For a DAW, route MIDI to a virtual ALSA input. Enable a JACK/ALSA bridge first if your DAW uses JACK.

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

- **Mock engine or silent audio** — Check the Csound 6 runtime, plugins and development libraries in step 1. If an STK instrument cannot find its samples, check that `/usr/share/stk/rawwaves` exists and set `export RAWWAVE_PATH=/usr/share/stk/rawwaves` before starting the server. Repeat the library check in step 3. The API can report healthy even when the mock engine produces silence.
- **Missing compiler or linker** — Check `build-essential` and `cargo --version`. Repeat the sync in step 3.
- **Frontend build missing** — Run `npm --prefix frontend run build` from the repository root and reopen `/client/`.
- **Development UI cannot reach the backend** — Verify the three Vite settings in step 6 and restart Vite. Check older `frontend/.env.local` files for conflicting values.
