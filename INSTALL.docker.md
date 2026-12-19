# Orchestron Installation Manual (Docker)

This guide runs Orchestron in Docker using the unified browser-clock runtime.

Prebuilt release images are also published to `ghcr.io/thomassresearch/orchestron` for Linux AMD64 and ARM64. See [Docker image publishing and retention](documentation/docker_images.md) for pull/run commands and the two-image retention policy. The Compose instructions below build from your local source checkout.

## 1. Prerequisites

Install:

- Docker Engine with Docker Compose support, or Docker Desktop
- Rust toolchain on the Docker host only if you want to run `host-midi-helper` for external MIDI devices

Confirm Docker is available:

```bash
docker --version
docker compose version
```

Optional host-side Rust install examples:

- macOS: `brew install rust`
- Linux: `curl https://sh.rustup.rs -sSf | sh -s -- -y`
- Windows: `winget install Rustlang.Rustup`

## 2. Get the source

If you already have the repository, skip this section.

```bash
git clone https://github.com/thomassresearch/orchestron.git Orchestron
cd Orchestron
```

## 3. Create the persistent Docker volume

The Compose setup uses an external volume for persistent `backend/data` storage.

```bash
docker volume create orchestron_data
```

## 4. Start the Docker stack

Run the backend in browser-clock mode with Docker Compose:

```bash
export VISUALCSOUND_HOST_MIDI_TOKEN=dev-midi-token
docker compose up --build
```

PowerShell equivalent:

```powershell
$env:VISUALCSOUND_HOST_MIDI_TOKEN = "dev-midi-token"
docker compose up --build
```

The image builds and includes the Cython sequencer component; no host compiler
is needed. Startup logs show the selected implementation. To diagnose playback
or roll back to Python, set `VISUALCSOUND_SEQUENCER_IMPLEMENTATION=python` in your
shell and recreate the service with `docker compose up -d`. Restore `auto` to
use the compiled component again. Buffer settings remain unchanged. See
[compiled playback and benchmarks](BACKEND.md#compiled-sequencer-playback).

## 5. Open the application

After startup, open:

- Backend API: `http://localhost:8000`
- Backend-served frontend: `http://localhost:8000/client`

After updating the source, use `docker compose up --build` to rebuild and recreate the service. If an existing browser tab still shows the previous UI, open `http://localhost:8000/client/?refresh=1` once (use a new value if already visited). This bypasses an older cached entry page without clearing application data. The server now requires entry-page revalidation on reload, while versioned assets remain cacheable.

The Compose setup runs Csound in `browser_clock` mode. The browser owns the PCM queue through `AudioContext` + `AudioWorklet`, and the backend renders Csound blocks on demand over a controller WebSocket. The Config page exposes the main browser-clock latency controls whenever this runtime mode is active.

For localhost and LAN browser connections, the browser-clock client uses a low-latency queue profile with smaller render chunks and an urgent render request after live note-on events. This improves realtime piano-keyboard response compared with the older conservative buffering defaults.

Internal sequencers, piano rolls, and controller lanes work in Docker even when no OS MIDI devices exist.

Csound performance-time messages are disabled by default in the Docker runtime. This prevents high-volume
instrument lifecycle output from blocking the audio render path through Docker's logging driver. To inspect
those messages temporarily, start Compose with `VISUALCSOUND_CSOUND_PERFORMANCE_LOGGING=true`; normal backend
and Csound startup errors remain visible with the default setting.

If you want external hardware or DAW MIDI:

1. Keep the backend container running with `VISUALCSOUND_HOST_MIDI_TOKEN` set.
2. Run `host-midi-helper` on the Docker host, not in the container.
3. Point the helper at the published backend websocket:

```bash
VISUALCSOUND_HOST_MIDI_TOKEN=dev-midi-token \
cargo run --manifest-path host-midi-helper/Cargo.toml -- \
  --backend-ws ws://127.0.0.1:8000/ws/host-midi
```

4. Route your DAW or MIDI device into the host OS MIDI API that the helper can see.
5. In Orchestron, bind the helper-published input in the Runtime panel.

Because the helper runs on the host, this works even when the container itself has no direct MIDI device access.

## 6. Stop the stack

When you are done:

```bash
docker compose down
```

## 7. Additional notes

For implementation details and latency tuning, see [Browser-Clock Latency](documentation/configuration/browser_clock_latency.md).

If you do not need external MIDI hardware or DAW routing, you can ignore Rust entirely. The internal `internal:loopback` path still supports sequencers, piano rolls, and manual controller lanes inside the containerized app.

## Private Singer service

Compose starts the optional CPU renderer alongside the app. Orchestron starts independently even if the voice is missing or the service is stopped. You can still edit [Score vocals](documentation/performance/score_sequencers.md#sing-a-melody) and play matching takes saved locally or [imported in native bundles](documentation/performance/performance_import_export.md#transfer-singer-vocals). Only the app exposes a port. The app connects over a private Unix socket. Allow 4 GiB for the renderer and about 1 GiB of temporary disk space for installation. Set `SINGER_CPUS=2` on a four-CPU Docker VM before starting the stack. The default quota is four CPUs.

**Vocal: CHiAKi (DiffSinger) v1.8.1** · [Creator’s terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) · [Official voicebank](https://huggingface.co/chiakic/chiaki-diffsinger)

To install once from upstream after building the stack, run these commands from the checkout.

```sh
docker compose run --rm singer-install
docker compose restart singer
```

For offline installation, put the pinned `Chiaki.zip`, `g2p-de.zip` and `g2p-de-marzipan.zip` in a local `archives` directory. See the [archive sources and checksums](singer/install.py). Use a read-only input mount. The installer checks these same files for either method.

```sh
docker compose run --rm -v "$PWD/archives:/archives:ro" singer-install python -m singer.install --offline
docker compose restart singer
```

Wait for `docker compose ps` to show a healthy service. Check `http://localhost:8000/api/singer/status`. A missing bank is expected before installation. Restart Singer after an installation to refresh the catalog. The running renderer has no network and reads the verified models from a dedicated named volume. Never remove the volume while a project could depend on it. The installed model and dictionaries occupy about 495 MiB. Keep another 434 MiB if retaining the three archives. Budget about 22 MiB per minute of distinct prepared stereo audio, plus space for history, transfers and exports. The Docker images are separate.

### Rehearse offline

1. Open the [Solo Singer guide](documentation/supplied/solo_singer.md). With the renderer ready, insert the demo notes in a Score, choose the lyric language and prepare the line. Check **Ready** against the requested section size. Repeat for each harmony part.
2. Save the performance, then [export its full native ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Keep **Editable only** off. Reopen and press **Play** before going on stage.
3. For a dry run, stop only the renderer with `docker compose stop singer`. Replay the saved version. To change the melody, tempo, words or choir, start it with `docker compose up -d singer` and prepare the changed parts. Keep other renders out of a critical performance.

A playback-only release displays **Singer playback only** and reports `disabled`. It reads existing selections. Installing a bank alone cannot enable the editor there. An authoring build reports `missing_bank` for an empty model volume, `invalid_bank` for a failed verification, `unavailable` if the service cannot be reached and `protocol_mismatch` for an incompatible pair. Keep the old volume and use the [matching pair and rollback procedure](documentation/docker_images.md#qualify-singer-before-tagging). Do not delete app data or replace a project to fix a missing voice.

For paired releases, set `ORCHESTRON_RELEASE` to a tag containing both images. Use a Compose version supporting `!reset` and `!override`. Add both `-f` options to subsequent commands as well.

```sh
docker compose -f docker-compose.yaml -f docker-compose.release.yaml up -d --pull always
```
