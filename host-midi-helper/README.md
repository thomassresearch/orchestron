# Host MIDI Helper

`host-midi-helper` is the native sidecar daemon for Orchestron's host MIDI bridge.

It connects to the backend websocket at `/ws/host-midi`, authenticates with `VISUALCSOUND_HOST_MIDI_TOKEN`, publishes the host MIDI input inventory, and forwards inbound MIDI messages with helper-local monotonic timestamps.

## Why it exists

- The backend now runs in browser-clock mode on every platform.
- Internal app MIDI stays inside the session engine and does not need any OS MIDI device.
- External hardware or DAW MIDI needs a host-side process because Docker and browser-clock sessions cannot rely on direct backend access to every native MIDI API.

## Current behavior

- Enumerates host MIDI inputs with `midir`
- Re-scans inputs periodically and republishes inventory when devices change
- Uses the host and native port identifier to distinguish devices with identical display names
- Forwards three-byte note-on, note-off and control change messages, including sustain
- Synchronizes the same monotonic clock used for newly attached ports
- Waits for registration and inventory acknowledgements and reports server errors

The bridge identifies macOS and Linux timestamps as `authoritative` and uses `best_effort` on other platforms.
MIDI clock, program changes, pitch bend and system messages are filtered before batching.
The input queue holds 2,048 events. A packet contains up to 512 events, with 128 by default.
If the receiver falls behind and a release might have been dropped, the helper logs the dropped count,
discards the stale batch and requests a host-specific release of queued and held notes and pedals.
Play any held chord again after recovery.

## Build

```bash
cargo build --manifest-path host-midi-helper/Cargo.toml
```

## Run

Backend:

```bash
VISUALCSOUND_HOST_MIDI_TOKEN=dev-midi-token uv run uvicorn backend.app.main:app --reload
```

Helper:

```bash
VISUALCSOUND_HOST_MIDI_TOKEN=dev-midi-token \
cargo run --manifest-path host-midi-helper/Cargo.toml -- \
  --backend-ws ws://127.0.0.1:8000/ws/host-midi
```

## Notes

- Internal sequencers, piano rolls, and controller lanes do not depend on this helper.
- With no MIDI hardware attached, the helper simply publishes an empty inventory; the app still works through the internal loopback.
- If you upgrade from a helper that used names, select the input again. Keep `--host-id` unique across computers.
- Use the same token on both ends. A rejected or unacknowledged inventory stops the helper with a diagnostic.
- Run `cargo test --locked --manifest-path host-midi-helper/Cargo.toml` to exercise the queue and socket logic.
  From the repository root, `uv run python -m backend.tools.check_host_midi_bridge` drives the Rust test client
  through the Python server with a simulated keyboard. Neither test needs a physical MIDI port.
