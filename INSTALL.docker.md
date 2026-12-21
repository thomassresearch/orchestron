# Orchestron Installation Manual (Docker)

[Download one Compose file](#published-images), create the library volume once and run `docker compose up -d`. Compose pulls the latest published images and starts two containers. `orchestron` serves the app and runs Csound. `singer` prepares vocals on the CPU through a private Unix socket. Singer has no published port or access to your projects.

## Before you start

1. Install [Docker Desktop or Docker Engine with Compose](https://docs.docker.com/get-docker/) and start Docker. Use Linux containers on AMD64 or ARM64. Check `docker compose version`. We tested **Compose 5.8.1**. Update Compose if it rejects [`pre_start`](https://docs.docker.com/reference/compose-file/services/#pre_start) or its network and volume overrides.
2. Stop any previous Orchestron container or native server on port 8000. If upgrading from a single container, [back up your library](#storage-and-backups) first. Compose reuses the existing `orchestron_data` volume. Never run two app instances against the same library.
3. Review the [six UFR voicebanks](#private-source-builds) and [CHiAKi terms](#chiaki-installation). Allow about 1.46 GiB of downloads and 3 GiB of working space for voices, plus room for the Docker images and your projects. Singer defaults to four CPUs and has a 4 GiB memory limit.

## Published images

Compose selects the latest published versions of Orchestron and Singer automatically. You only need [one file](docker-compose.release.yaml).

Create an empty folder and [download docker-compose.release.yaml](https://raw.githubusercontent.com/thomassresearch/orchestron/main/docker-compose.release.yaml) into it as **`compose.yaml`**. To download it from a terminal, open the folder and run the command for your platform.

**macOS or Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/thomassresearch/orchestron/main/docker-compose.release.yaml -o compose.yaml
```

**Windows PowerShell**

```powershell
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/thomassresearch/orchestron/main/docker-compose.release.yaml -OutFile compose.yaml
```

### Start the release

On first startup, a temporary installer downloads and verifies all seven voices in `singer_models`. To skip the downloads, put `SINGER_AUTO_INSTALL=0` in an optional `.env` next to `compose.yaml` before starting. You can [install later](#install-or-retry-voices). On a four-CPU Docker VM, add `SINGER_CPUS=2` on its own line to leave room for the app.

Run these commands in the same folder on any platform. The first creates the external library volume once. Skip it if you already have `orchestron_data`. Compose creates the voice and socket volumes automatically.

```sh
docker volume create orchestron_data
docker compose up -d
```

Open [Orchestron](http://localhost:8000/client/). The app listens on localhost. You can start using it while the voices download.

## Verify the installation

```sh
docker compose ps -a
```

After setup, expect two running services, `orchestron` and `singer`. Compose removes the temporary `pre_start` installer. The separate `singer-install` service runs only on request. To watch the initial installation, omit `-d` from your startup command and look for `singer pre_start` in the terminal.

1. Check [API health](http://localhost:8000/api/health) for a `status` of `ok`.
2. Check [Singer status](http://localhost:8000/api/singer/status). A `ready` status means at least one voice is usable. Docker health alone only confirms the renderer responds.
3. Check [installed voices](http://localhost:8000/api/singer/voices) or choose **Refresh** in **Mix → Rack**. A full install lists CHiAKi and six UFR voices. Try the [Solo Singer demo](documentation/supplied/solo_singer.md).

If a service fails, run `docker compose logs --tail 100 orchestron singer`. For missing voices, see [Install or retry voices](#install-or-retry-voices).

## Stop, restart and update

Run these commands in the installation folder.

| Task | Command |
| --- | --- |
| Stop both services and keep the containers | `docker compose stop` |
| Start the same containers again, including offline | `docker compose start` |
| Check for the latest images and apply updates | `docker compose up -d` |
| Remove both containers and keep the volumes | `docker compose down` |

[`docker compose down -v`](https://docs.docker.com/reference/cli/docker/compose/down/) **preserves the external `orchestron_data` library** but deletes `singer_models` and `singer_ipc`. Use plain `docker compose down` to keep downloaded voices too.

Before updating, stop playback and [back up your data](#storage-and-backups). If the release changes the Compose configuration, [download the file](#published-images) again into the same folder. Run `docker compose up -d` to update both services together. If Singer reports `protocol_mismatch` during publication, retry once both images have finished publishing. If a browser tab still shows the old UI, open [the app with a fresh URL](http://localhost:8000/client/?refresh=1).

<a id="3-create-the-persistent-docker-volume"></a>

## Storage and backups

The [external library volume](https://docs.docker.com/reference/compose-file/volumes/#external) keeps the name `orchestron_data` across installations. Compose prefixes the other two volumes with the project name, which defaults to the installation folder name. For example, `orchestron-release` gets `orchestron-release_singer_models` and `orchestron-release_singer_ipc`. If you change folders, set `COMPOSE_PROJECT_NAME` in `.env` to the previous project name to reuse those volumes.

| Volume | Created by | Contents and backup |
| --- | --- | --- |
| `orchestron_data` | You, once | Back up this volume regularly. It holds instruments, performances, audio assets and prepared vocal takes at `/app/backend/data`. |
| `singer_models` | Compose | Keep a private copy for offline recovery. It holds downloaded voices and dictionaries under `/models`. You can reinstall them if the same versions remain available. |
| `singer_ipc` | Compose | Skip this volume in backups. Singer recreates the socket and lock under `/run/orchestron-singer`. |

For an offline restore of a default source build, also keep the private Singer image. Its six UFR voices live in the image. The published pair stores all seven voices in the model volume.

## Audio and external MIDI

The browser plays Csound audio in [browser-clock mode](documentation/configuration/browser_clock_latency.md). The on-screen keyboard, sequencers and controller lanes work without MIDI hardware. The app image includes [compiled sequencer playback](BACKEND.md#compiled-sequencer-playback). For diagnosis, set `VISUALCSOUND_SEQUENCER_IMPLEMENTATION=python` in `.env` and run `docker compose up -d`. Restore `auto` the same way.

For a hardware keyboard or DAW, install Rust and Cargo on the host and get the [host MIDI helper](host-midi-helper/README.md) from the matching source checkout. Add `VISUALCSOUND_HOST_MIDI_TOKEN` with a private value to the **Compose folder’s** `.env`, then run `docker compose up -d` there. Set the same environment variable in the host terminal. From the **source checkout**, run the helper.

```sh
cargo run --manifest-path host-midi-helper/Cargo.toml -- --backend-ws ws://127.0.0.1:8000/ws/host-midi
```

Choose the helper’s input in [Instrument Design → Runtime → MIDI Input](documentation/configuration/midi_setup_and_inputs.md). See the host prerequisites for [macOS](INSTALL.macos.md), [Linux](INSTALL.linux.md) or [Windows](INSTALL.windows.md).

## Build from source

For development, use the repository’s [`docker-compose.yaml`](docker-compose.yaml). It builds local images and expects an external project volume. Create that volume once if it does not already exist. The development file [publishes port 8000](https://docs.docker.com/engine/network/port-publishing/) on all host interfaces by default. To restrict it to localhost, change `"8000:8000"` to `"127.0.0.1:8000:8000"`.

```sh
git clone https://github.com/thomassresearch/orchestron.git Orchestron
cd Orchestron
docker volume create orchestron_data
```

Choose your voice setup before starting. Put optional settings on separate lines in the repository root’s `.env`.

| Voices on a fresh install | Settings | What happens |
| --- | --- | --- |
| All seven (default) | None | The private build downloads the six [UFR voices](#private-source-builds) into the image. First startup installs [CHiAKi](#chiaki-installation) in the model volume. |
| CHiAKi only | `SINGER_TARGET=public` | Builds a model-free image and installs CHiAKi at startup. |
| No voice downloads | `SINGER_TARGET=public` and `SINGER_AUTO_INSTALL=0` | Starts both services and reuses any installed models. |

**Keep the default Singer image and its build cache private.** Run from the repository root.

```sh
docker compose config --services
docker compose up -d --build
```

The service list should show `orchestron` and `singer`. For the app alone, use `docker compose up -d --build orchestron` instead on a fresh installation. This skips both voice downloads and leaves new vocal rendering unavailable.

## Private Singer service

Orchestron starts independently of Singer. If the renderer stops or a voice is missing, you can still play matching takes saved locally or [imported in native bundles](documentation/performance/performance_import_export.md#transfer-singer-vocals). The running renderer has no network and mounts `singer_models` read-only. The installer gets write access to the models and can download voices.

### Private source builds

The default source build downloads the 1.03 GiB [UTAU France Pâtisserie pack](https://utaufrance.com/telechargement-du-pack-diffsinger-ufr/). Allow 2 GiB of temporary disk space. The build checks the pinned archive and individual file hashes. The six voices, shared models and pronunciation packs stay in the image under `/opt/ufr`, separate from the CHiAKi volume. Keep any local working copies under `output/voices/`.

**Keep this image and its build cache private.** Several creators prohibit redistribution. Lenz Blair and Yura Sashoune reference intended use in OpenUTAU. Confirm permission for your use in Orchestron before using them. Published images use the model-free Dockerfile target. The private build uses one tone per voice.

| Voice and terms | Tone |
| --- | --- |
| [Lenz Blair](https://utaufrance.com/voicebank/lenz-blair/) | Energetic |
| [Triton](https://tigermeat.xyz/assets/TGM-Character-and-Software-TOS.pdf) | Gale |
| [Shirane Kan](https://utaufrance.com/voicebank/shirane-kan/) | Core |
| [Luther](https://utaufrance.com/voicebank/luther/) | Core |
| [Yura Sashoune](https://utaufrance.com/voicebank/yura-sashoune/) | Core |
| [Mimosa AI](https://utaufrance.com/voicebank/mimosa/) | Core |

To add the UFR pack to a CHiAKi-only source build, remove `SINGER_TARGET=public` from `.env`, stop playback and run `docker compose up -d --build --no-deps singer`. If the download fails, retry the build or restore `SINGER_TARGET=public` and rebuild for CHiAKi alone.

### CHiAKi installation

**Vocal: CHiAKi (DiffSinger) v1.8.1** · [Creator’s terms](https://chiaki.ch/en/character/chiaki#chiaki-terms) · [Official voicebank](https://huggingface.co/chiakic/chiaki-diffsinger)

The first installation downloads about 434 MiB. The installed CHiAKi model and dictionaries occupy about 495 MiB. Allow about 22 MiB per minute of distinct prepared stereo audio in the project volume, plus space for history, transfers and exports.

### Install or retry voices

A failed download can leave Singer running with only one pack or no usable voices. A simple restart skips installation. To retry after restoring connectivity or to install manually with automatic downloads disabled, run these commands in your installation folder.

```sh
docker compose run --rm singer-install
docker compose restart singer
```

For published images the installer checks both packs. Look for `Verified CHiAKi` and `Verified UFR`. For source builds it checks CHiAKi only. The six UFR voices require the [private source build](#private-source-builds). Recheck [installed voices](http://localhost:8000/api/singer/voices) after the restart.

For offline CHiAKi installation, put the pinned `Chiaki.zip`, `g2p-de.zip` and `g2p-de-marzipan.zip` in an `archives` subfolder. See the [archive sources and checksums](singer/install.py). Run the following from the installation folder.

```sh
docker compose run --rm -v "$PWD/archives:/archives:ro" singer-install python -m singer.install --offline
docker compose restart singer
```

### Rehearse offline

1. Open the [Solo Singer guide](documentation/supplied/solo_singer.md). With the renderer ready, insert the demo notes in a Score, choose the lyric language and prepare the line. Check **Ready** against the requested section size. Repeat for each harmony part.
2. Save the performance, then [export its full native ZIP](documentation/performance/performance_import_export.md#transfer-singer-vocals). Keep **Editable only** off. Reopen and press **Play** before going on stage.
3. For a dry run, stop only the renderer with `docker compose stop singer`. Replay the saved version. To change the melody, tempo, words or choir, start it with `docker compose start singer` and prepare the changed parts. Keep other renders out of a critical performance.

Without a configured renderer socket, [Singer status](http://localhost:8000/api/singer/status) reports `disabled`. A custom playback-only build also reports `disabled` and displays **Singer playback only**. Installing a voice alone cannot enable the editor there. An authoring build reports `missing_bank` if no voice is installed, `invalid_bank` if verification leaves no usable voice, `unavailable` if the service cannot be reached and `protocol_mismatch` for an incompatible pair. [Update both services](#stop-restart-and-update) together. Do not delete app data or replace a project to fix a missing voice.
