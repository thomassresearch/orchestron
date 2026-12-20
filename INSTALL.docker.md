# Orchestron Installation Manual (Docker)

Docker Compose starts two services by default. `orchestron` serves the app on port 8000 and runs Csound in browser-clock mode. `singer` renders vocals on the CPU and communicates with the app over a private socket. It has no published port and cannot access your projects.

Follow steps 1–6 to build from source. For Linux AMD64 or ARM64 [published images](#published-images), complete steps 1–3 and use the paired release commands below. To run just the app and play saved vocals, see [Pull and Run](documentation/docker_images.md#pull-and-run).

## 1. Prerequisites

Install:

- Docker Engine or Docker Desktop with Docker Compose supporting [`pre_start`](https://docs.docker.com/reference/compose-file/services/#pre_start) and its network and volume overrides. We tested Compose 5.8.1.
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

Create the external app volume once. If you already have `orchestron_data`, reuse it.

```bash
docker volume create orchestron_data
```

Compose creates the other two volumes automatically. Docker prefixes their names with the Compose project name. For example, a project called `visualcsound` uses `visualcsound_singer_models` and `visualcsound_singer_ipc`.

| Volume | Contents | What to back up |
| --- | --- | --- |
| `orchestron_data` | Saved instruments, performances, audio assets and prepared vocal takes | Back up regularly to preserve your work. |
| `singer_models` | Downloaded voices and dictionaries. The default source build stores CHiAKi here. Paired published images store all seven voices here. | Keep a private copy after installation or updates for offline recovery. |
| `singer_ipc` | The socket and lock used by the two services | Skip this volume. Singer recreates them at startup. |

If you can reinstall the same voice versions, **`orchestron_data` is the only volume you need to back up for your projects**. For a fully offline restore of the [private source build](#private-source-builds), also keep the private Singer image with its six UFR voices. Use the same Compose project name when restoring so Compose finds the existing model volume.

## 4. Start the Docker stack

Before building, review the [six voicebanks and their terms](#private-singer-service). The private source build downloads the 1.03 GiB UFR pack. Set `SINGER_TARGET=public` in `.env` to skip that download and build a model-free image.

On first startup, Compose downloads about 434 MiB for [CHiAKi and its pronunciation dictionaries](#private-singer-service). Review the [voice terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) before starting. To skip automatic CHiAKi installation, set `SINGER_AUTO_INSTALL=0` in the project’s `.env` file.

To skip both voice downloads and run only the app from source, use `docker compose up --build orchestron`. To start both services, run the following commands from the repository root.

```bash
export VISUALCSOUND_HOST_MIDI_TOKEN=dev-midi-token
docker compose up --build
```

PowerShell equivalent:

```powershell
$env:VISUALCSOUND_HOST_MIDI_TOKEN = "dev-midi-token"
docker compose up --build
```

During setup, a temporary installer runs before Singer starts. Compose removes it automatically. In another terminal, run `docker compose ps -a` after setup. You should see only `orchestron` and `singer`. The `singer-install` service runs only when you request a [manual installation](#chiaki-installation).

The app image includes the Cython sequencer component. No host compiler
is needed. Startup logs show the selected implementation. To diagnose playback
or roll back to Python, set `VISUALCSOUND_SEQUENCER_IMPLEMENTATION=python` in your
shell and recreate the service with `docker compose up -d`. Restore `auto` to
use the compiled component again. Buffer settings remain unchanged. See
[compiled playback and benchmarks](BACKEND.md#compiled-sequencer-playback).

## 5. Open the application

After startup, open:

- Backend API: `http://localhost:8000`
- Backend-served frontend: `http://localhost:8000/client`

Check [Singer status](http://localhost:8000/api/singer/status). A `ready` status means at least one voice is available. Check [installed voices](http://localhost:8000/api/singer/voices) or choose **Refresh** in **Mix → Rack** to confirm which ones. A [playback-only build](#rehearse-offline) reports `disabled` even when the Singer container is healthy.

After updating the source, use `docker compose up --build` to rebuild both services. If an existing browser tab still shows the previous UI, open `http://localhost:8000/client/?refresh=1` once (use a new value if already visited). This bypasses an older cached entry page without clearing application data. The server now requires entry-page revalidation on reload, while versioned assets remain cacheable.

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

This removes both containers and keeps the volumes. Avoid [`docker compose down -v`](https://docs.docker.com/reference/cli/docker/compose/down/) if you want to keep downloaded voices. It deletes the two Compose-managed volumes, including `singer_models`. The external `orchestron_data` volume survives.

## 7. Additional notes

For implementation details and latency tuning, see [Browser-Clock Latency](documentation/configuration/browser_clock_latency.md).

If you do not need external MIDI hardware or DAW routing, you can ignore Rust entirely. The internal `internal:loopback` path still supports sequencers, piano rolls, and manual controller lanes inside the containerized app.

## Private Singer service

Orchestron starts independently even if a voice is missing or Singer is stopped. You can still edit [Score vocals](documentation/performance/score_sequencers.md#sing-a-melody) on an authoring build and play matching takes saved locally or [imported in native bundles](documentation/performance/performance_import_export.md#transfer-singer-vocals). Allow 4 GiB of memory for the renderer and about 1 GiB of temporary disk space for CHiAKi installation. Set `SINGER_CPUS=2` on a four-CPU Docker VM before starting the stack. The default quota is four CPUs.

### Private source builds

`docker compose up --build` downloads the [UTAU France Pâtisserie pack](https://utaufrance.com/telechargement-du-pack-diffsinger-ufr/) during the Singer build. Allow 2 GiB of temporary disk space. The build checks the pinned archive and individual file hashes. The six voices, shared models and pronunciation packs stay in the image under `/opt/ufr`, separate from the CHiAKi volume. Keep any local working copies under the Git-ignored `output/voices/` directory.

**Keep this image and its build cache private.** Several creators prohibit redistribution. Lenz Blair and Yura Sashoune reference intended use in OpenUTAU. Confirm permission for your use in Orchestron before using them. Published images use the model-free Dockerfile target. The private build uses one tone per voice.

| Voice and terms | Tone |
| --- | --- |
| [Lenz Blair](https://utaufrance.com/voicebank/lenz-blair/) | Energetic |
| [Triton](https://tigermeat.xyz/assets/TGM-Character-and-Software-TOS.pdf) | Gale |
| [Shirane Kan](https://utaufrance.com/voicebank/shirane-kan/) | Core |
| [Luther](https://utaufrance.com/voicebank/luther/) | Core |
| [Yura Sashoune](https://utaufrance.com/voicebank/yura-sashoune/) | Core |
| [Mimosa AI](https://utaufrance.com/voicebank/mimosa/) | Core |

To add the voices to an existing source installation, stop playback and run `docker compose up -d --build --no-deps singer`. Choose **Refresh** in the rack or reopen it. If the download fails, retry the build or select `SINGER_TARGET=public` and rebuild to continue with CHiAKi alone.

### CHiAKi installation

**Vocal: CHiAKi (DiffSinger) v1.8.1** · [Creator’s terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) · [Official voicebank](https://huggingface.co/chiakic/chiaki-diffsinger)

When `docker compose up` creates Singer, Compose runs a temporary installer before starting the renderer. It downloads the pinned archives from the official sources, checks the files and saves the voice in the `singer_models` volume. Compose removes the installer as soon as it finishes. The renderer verifies and reuses installed voices offline on each start.

The app can open while the voice downloads. To follow progress, run `docker compose up` in the foreground and watch the `singer pre_start` output.

If you upgraded from an older setup and see a stopped `singer-init-1` in Docker Desktop, you can delete that container once. Keep the `singer_models` volume.

If the download fails, Singer still starts and matching saved takes remain playable. A simple restart skips the installer. To retry after restoring connectivity, or to install manually with automatic installation disabled, run these commands from the checkout.

```sh
docker compose run --rm singer-install
docker compose restart singer
```

For offline installation, put the pinned `Chiaki.zip`, `g2p-de.zip` and `g2p-de-marzipan.zip` in a local `archives` directory. See the [archive sources and checksums](singer/install.py). Use a read-only input mount. The installer checks these same files for either method.

```sh
docker compose run --rm -v "$PWD/archives:/archives:ro" singer-install python -m singer.install --offline
docker compose restart singer
```

After a manual install, check for CHiAKi in [installed voices](http://localhost:8000/api/singer/voices). The Docker health check only confirms the service responds. The running renderer has no network and mounts `singer_models` read-only. The installed CHiAKi model and dictionaries occupy about 495 MiB. Keep another 434 MiB if retaining the three archives. Budget about 22 MiB per minute of distinct prepared stereo audio, plus space for history, transfers and exports. The Docker images are separate.

### Rehearse offline

1. Open the [Solo Singer guide](documentation/supplied/solo_singer.md). With the renderer ready, insert the demo notes in a Score, choose the lyric language and prepare the line. Check **Ready** against the requested section size. Repeat for each harmony part.
2. Save the performance, then [export its full native ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Keep **Editable only** off. Reopen and press **Play** before going on stage.
3. For a dry run, stop only the renderer with `docker compose stop singer`. Replay the saved version. To change the melody, tempo, words or choir, start it with `docker compose up -d singer` and prepare the changed parts. Keep other renders out of a critical performance.

A [custom playback-only build](documentation/docker_images.md#qualify-singer-before-tagging) displays **Singer playback only** and reports `disabled`. It reads existing selections. Installing a bank alone cannot enable the editor there. An authoring build reports `missing_bank` if no voice is installed, `invalid_bank` if verification leaves no usable voice, `unavailable` if the service cannot be reached and `protocol_mismatch` for an incompatible pair. Keep the old volume and use the [matching pair and rollback procedure](documentation/docker_images.md#qualify-singer-before-tagging). Do not delete app data or replace a project to fix a missing voice.

### Published images

Choose a release that publishes both `ghcr.io/thomassresearch/orchestron` and `ghcr.io/thomassresearch/orchestron-singer`. Use `docker-compose.yaml` and `docker-compose.release.yaml` from that release. In the same directory, set `ORCHESTRON_RELEASE` in `.env` to the exact numeric tag. For example, replace `1.2.3` below with your chosen release.

```dotenv
ORCHESTRON_RELEASE=1.2.3
```

Review the [six UFR voice terms](#private-source-builds) and [CHiAKi terms](#chiaki-installation) before starting. The published images contain no models.

On first startup, the temporary installer downloads CHiAKi and the six UFR voices, checks the archives and files, and stores them in `singer_models`. Allow about 1.46 GiB of downloads and 3 GiB of free disk space during installation. Compose removes the installer and starts the renderer. Later starts verify and reuse the same versions offline. Keep the volume private. Set `SINGER_AUTO_INSTALL=0` before startup to skip both downloads.

Release images enable Singer authoring by default. Once a voice is ready, you can select it and prepare new takes without setting any additional flags. Running the app container alone lets you play saved takes but cannot install voices or render new vocals.

```sh
docker compose -f docker-compose.yaml -f docker-compose.release.yaml up -d --pull always
docker compose -f docker-compose.yaml -f docker-compose.release.yaml ps -a
```

Open [Orchestron](http://localhost:8000/client/). To watch the first installation, omit `-d` and look for both `Verified CHiAKi` and `Verified UFR` in the startup output. If one download fails, the other pack can still run. To retry after restoring connectivity, run

```sh
docker compose -f docker-compose.yaml -f docker-compose.release.yaml run --rm singer-install
docker compose -f docker-compose.yaml -f docker-compose.release.yaml restart singer
```

To stop both services and keep the [volumes](#3-create-the-persistent-docker-volume), run

```sh
docker compose -f docker-compose.yaml -f docker-compose.release.yaml down
```
