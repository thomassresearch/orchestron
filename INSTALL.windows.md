# Orchestron Installation Manual (Windows)

This installs the app and Csound directly on Windows. Audio plays in the browser. Use PowerShell for all commands.

**To render new vocals, use [Docker Compose](INSTALL.docker.md).** It starts Orchestron and Singer together and shares the renderer socket between them. The native setup below starts only the app. You can still play matching takes from a [full performance ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Leave **Editable only** unchecked when exporting from the installation with Singer.

## 1. Prerequisites

Install the following for a 64-bit Windows setup.

- [Git for Windows](https://git-scm.com/download/win) and [Node.js with npm](https://nodejs.org/en/download/archive). Choose the version in [`.nvmrc`](.nvmrc), currently `24.23.0`.
- Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK for the Rust linker.
- [Csound 6.18.1](https://github.com/csound/csound/releases/tag/6.18.1) for x64. Add the directory containing `csound.exe` to `PATH`. Keep the Csound 6 plugins installed.
- [FFmpeg and FFprobe](https://ffmpeg.org/download.html) on `PATH` for sample imports and compressed Singer files in Csound exports. Direct [audio file export](BACKEND.md#offline-audio-export) requires a Linux or macOS backend. Docker Desktop with Linux containers supports that workflow on Windows.

Install [uv](https://docs.astral.sh/uv/getting-started/installation/#winget) and [Rust with Cargo](https://rustup.rs/) if needed. The default build uses the Rust MSVC toolchain even without external MIDI.

```powershell
winget install --id astral-sh.uv -e
winget install --id Rustlang.Rustup -e
```

Open a new PowerShell window and check the installed tools.

```powershell
git --version
uv --version
cargo --version
node --version
npm.cmd --version
csound --version
ffmpeg -version
ffprobe -version
```

## 2. Get the source

If you already have the intended checkout, open its root directory. Otherwise clone the repository.

```powershell
git clone https://github.com/thomassresearch/orchestron.git Orchestron
Set-Location Orchestron
```

Compare `node --version` with the version shown by `Get-Content .nvmrc`.

## 3. Install the backend

Use Python 3.13 and the project lockfile. These commands create `.venv` and build the Rust worker. `uv run` uses the environment automatically.

```powershell
uv python install 3.13
uv sync --locked --python 3.13 --extra dev
uv run --locked --extra dev python -c "from backend.app.engine.ctcsound_loader import load_ctcsound_module; print(load_ctcsound_module().libcsound.csoundGetVersion())"
```

The last command checks the Csound library that the app loads. Expect a value in the 6000s, such as `6181`. Windows uses the Python sequencer. Native worker validation covers macOS and Linux. If you need to build without Rust, use the deprecated Python worker fallback. Set `$env:VISUALCSOUND_BUILD_RUST_WORKER = "off"` before syncing and `$env:VISUALCSOUND_PARALLEL_WORKER = "python"` before starting. Keep both settings in that shell. See [compiled playback](BACKEND.md#compiled-sequencer-playback).

## 4. Build the frontend and run

From the repository root, install the locked frontend dependencies, build the UI and start one server.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
uv run --locked --extra dev uvicorn backend.app.main:app --ws-per-message-deflate false
```

Open [Orchestron](http://127.0.0.1:8000/client/). Press **Ctrl+C** in the server terminal to stop. For later starts, repeat just the `uv run` command. After updating the source, repeat the dependency sync and frontend build steps.

Native installations keep the library and audio assets in `backend/data/`. Stop the server before backing up that directory. Docker uses a separate volume. To move a song between installations, use [performance export and import](documentation/performance/performance_import_export.md). Stop the native server before using Docker on port 8000.

## 5. Verify the installation

In a second terminal, check the running server.

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health
Invoke-RestMethod http://127.0.0.1:8000/api/health/realtime
Invoke-RestMethod http://127.0.0.1:8000/api/singer/status
Invoke-RestMethod http://127.0.0.1:8000/api/render-jobs/capabilities
```

- Both health endpoints should report `ok`. To test sound, choose **Instrument Design → New instrument → Playable instrument → Create**, click **Audition** and play **C4**.
- Singer reports `disabled` by default because the native server has no `ORCHESTRON_SINGER_SOCKET`. Starting just the Singer container leaves its socket inside Docker. Use the [full stack](INSTALL.docker.md) to prepare new takes.
- An empty list of audio export formats is expected on a native Windows backend.

## 6. Optional development mode

For hot reload, stop the previous server and run the backend from the repository root.

```powershell
uv run --locked --extra dev uvicorn backend.app.main:app --reload --ws-per-message-deflate false
```

Set these values in `frontend/.env.development.local` so Vite uses the local backend during development.

```dotenv
VITE_API_BASE=http://127.0.0.1:8000/api
VITE_BACKEND_BASE=http://127.0.0.1:8000
VITE_WS_BASE=ws://127.0.0.1:8000
```

In a second terminal at the repository root, start Vite.

```powershell
npm.cmd --prefix frontend run dev -- --host 127.0.0.1 --strictPort
```

Open [the development UI](http://127.0.0.1:5173/). Restart Vite after changing the settings. Use the direct commands above in PowerShell. The Makefile expects a Unix shell.

## 7. Optional external MIDI

The built-in keyboard and sequencers use `internal:loopback` without a helper. For a DAW, create a virtual input with [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and send your DAW output to that port. For hardware, connect the keyboard directly.

Stop the native server and restart it with a private token. Replace the example value in both terminals.

```powershell
$env:VISUALCSOUND_HOST_MIDI_TOKEN = "replace-with-your-token"
uv run --locked --extra dev uvicorn backend.app.main:app --ws-per-message-deflate false
```

In another terminal at the repository root, start the [host MIDI helper](host-midi-helper/README.md).

```powershell
$env:VISUALCSOUND_HOST_MIDI_TOKEN = "replace-with-your-token"
cargo run --manifest-path host-midi-helper/Cargo.toml -- --backend-ws ws://127.0.0.1:8000/ws/host-midi
```

Choose the helper input in [Instrument Design → Runtime → MIDI Input](documentation/configuration/midi_setup_and_inputs.md). If the port is missing, check the routing, the token in both terminals and the helper’s connection messages.

## 8. Troubleshooting

- **Mock engine or silent audio** — Check that `Get-Command csound` finds the x64 executable. For a custom installation, set `$env:VISUALCSOUND_CSOUNDLIB_PATH` to the full path of `csound64.dll` and `$env:OPCODE6DIR64` to the directory containing the plugin DLLs in the server terminal. Repeat the library check in step 3. The API can report healthy even when the mock engine produces silence.
- **Missing compiler or linker** — Check the MSVC build tools, Windows SDK and `cargo --version`. Repeat the sync in step 3.
- **Frontend build missing** — Run `npm.cmd --prefix frontend run build` from the repository root and reopen `/client/`.
- **Development UI cannot reach the backend** — Verify the three Vite settings in step 6 and restart Vite. Check older `frontend/.env.local` files for conflicting values.
- **PowerShell blocks activation or npm scripts** — Use `uv run` and `npm.cmd` as shown above. No activation script or execution policy change is required.
