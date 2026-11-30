# Orchestron Architecture

Orchestron is a browser-based Csound instrument editor and performance workstation.
The frontend owns authoring and audible playback. FastAPI persists projects, compiles
instruments and renders audio on demand. Native and Docker deployments use the same
`browser_clock` runtime.

## Components

| Component | Responsibility |
| --- | --- |
| React, TypeScript, Zustand and Rete.js | Edit serializable instrument graphs and performance data. Arrange, Live and Mix share one rack and session. |
| Browser audio worker | Hold the controller WebSocket lease, request renders, write PCM to the shared ring buffer and publish audible transport updates. |
| AudioContext and AudioWorklet | Consume queued PCM at the output device's pace. |
| FastAPI and Pydantic | Validate requests and expose resources, session commands and event streams. |
| SQLAlchemy, SQLite and the managed asset directory | Store the patch library, performance working copies, checkpoints, workspace recovery and referenced audio. |
| Compiler and session services | Resolve rack instances, routes and project engine settings, generate orchestra/CSD and manage in-memory session lifetimes. |
| Realtime renderer | Advance the sequencer and route MIDI at engine block boundaries, run Csound headlessly and return PCM. |
| Optional Rust host MIDI helper | Discover host inputs and forward timestamped external MIDI. In Docker installations it runs on the host. |

## From an edit to the speakers

```mermaid
flowchart LR
  UI["Editor / Perform"] -->|REST| API["FastAPI"]
  API --> DB["SQLite and assets"]
  API --> S["Session service and compiler"]
  UI -->|commands| W["Browser audio worker"]
  W -->|request_render| S
  H["Host MIDI helper"] -->|timestamped MIDI| S
  S --> R["Sequencer, MIDI router and renderer"]
  R -->|PCM and transport markers| W
  W --> B["Shared ring buffer"]
  B --> A["AudioWorklet and speakers"]
  W -->|audible position| UI
```

1. Instrument Design saves graph topology, formulas and audio ports. A performance
   assigns patch instances to MIDI channels or continuous operation, sets synthesis
   timing and describes mixer connections. Draft audition can compile an unsaved patch
   in an isolated session. See the [graph editor](GRAPH_EDITOR.md) and [effect routing](EFFECT_INSTRUMENTS.md).
2. The session compiles a headless CSD. The session creation API defaults to a single
   renderer. Perform requests `renderer_mode="auto"` by default. Auto can start
   parallel Csound workers when the graph and available capacity support them. Both
   paths use the same musical clock. See the [backend renderer contracts](BACKEND.md#realtime-renderers).
3. The browser worker requests blocks. The backend advances musical time, delivers
   due MIDI and renders audio. The worker associates transport markers with returned
   PCM frames so that the visible playhead follows playback. See [clock ownership](CLOCK_OWNERS.md)
   and [sequencer transport](MIDI_SEQUENCER.md).

## Interfaces and deployment

FastAPI serves the production UI at `/client` and the REST API at `/api` by default.
The browser can use its own origin for both HTTP and WebSocket connections.
`/ws/sessions/{session_id}` carries session events.
`/ws/sessions/{session_id}/browser-clock` carries render requests, PCM, manual MIDI
and transport controls. The optional token-authenticated `/ws/host-midi` connection
supplies external inputs. Internal instruments, sequencers and keyboard gestures work
without host MIDI devices. See the [backend reference](BACKEND.md) and
[host helper setup](host-midi-helper/README.md).

Python 3.13 runs the backend. Vite loads the graph editor, Perform and documentation
on demand. Shared contexts such as `ScoreTransportContext` live outside deferred
editors. React, Rete, documentation and the synchronously accessible drumkit starter
have separate cacheable chunks. Keep the default 500 kB chunk warning enabled and
inspect build output when changing shared imports. See the [build configuration](frontend/vite.config.ts)
and [development checks](DEVELOPMENT.md).
