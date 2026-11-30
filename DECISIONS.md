# Orchestron implementation decisions

These decisions explain why the main boundaries exist. The [architecture overview](ARCHITECTURE.md)
shows how the components fit together.

## One repository and one deployable application

The frontend and backend share a repository so changes to graph, session and
performance contracts can land together. The Python project uses `uv` and the
root lockfile. Vite builds the frontend for `/client`. FastAPI serves the build
alongside the API, which lets the client use same-origin HTTP and WebSocket URLs.
A missing frontend build produces a 503 with build instructions. Static directories
are created before they are mounted. See [application setup](backend/app/main.py)
and the [client](frontend/src/api/client.ts).

## Serializable graphs and a typed opcode catalog

Zustand holds authored patch data. Rete projects that data into an interactive
graph, so save, restore, compile and export share stable node and port identities.
The catalog lives in version-controlled JSON. `OpcodeService` validates each
entry and supplies typed ports, emission templates, documentation and icon URLs
to the editor and compiler. See the [catalog](backend/app/data/opcodes.json) and
[catalog loader](backend/app/services/opcode_service.py).

The compiler checks connections and sorts dependencies before emitting orchestra and
CSD text. Ports declare accepted rates and multiple sources can feed an ordinary
numeric input. A restricted arithmetic grammar makes formulas reproducible and
lets diagnostics identify the offending input. The API returns compile diagnostics
with HTTP 422. See the [graph contracts](GRAPH_EDITOR.md).

## Performance settings and persistence

Synthesis timing belongs to the performance so all instruments and routes render
on the same engine timeline. Browser buffering and coordination batch size are
workspace preferences. Legacy instrument timing is discarded on authored patch
input. See [engine settings](documentation/configuration/audio_engine_settings.md)
and the [patch and engine models](backend/app/models/patch.py).

SQLite stores authored documents, workspace recovery and version checkpoints.
Managed files hold referenced audio. A running session, compiled artifact and controller
lease belong to the backend process. This lets restoring a project recreate its music
without resuming transient transport or MIDI state. See [storage ownership](BACKEND.md#persistence-and-runtime-state).

## Browser playback and session observation

Rendering on demand keeps sequencer events, MIDI delivery and Csound DSP on one
engine timeline across deployments. Each session has a logical internal MIDI
endpoint. The optional Rust helper brings physical or DAW MIDI from the host,
including when the backend is in Docker. A mock renderer supports API and transport
tests when native synthesis is unavailable. See [clock ownership](CLOCK_OWNERS.md).

A per-session event stream carries lifecycle and configuration notifications.
The browser-clock connection separately carries PCM and frame-timed events because
the backend may already have rendered beyond the audible playhead. See the
[WebSocket handlers](backend/app/api/ws.py).
