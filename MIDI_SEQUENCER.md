# MIDI and sequencer transport

A performance has one global tempo. The engine, song transport and individual devices
can start and stop independently. The session constructs its sequencer with
`clock_mode="render_driven"` and routes its events through `PerformanceMidiRouter`.
Browser render requests advance the shared clock. See the
[runtime wiring](backend/app/services/session_performance_runtime.py) and [clock owners](CLOCK_OWNERS.md).

## From authored music to playback

| Source | What the runtime receives |
| --- | --- |
| Melodic track | Note or chord steps with velocity, holds, timing offsets and optional strumming. Releases stay associated with their source. |
| Drummer | One note track per drum row, named `drumrow:<device-id>:<row-id>`. Preserve the entire row-ID suffix, including embedded colons. Device commands address the rows together. |
| Score | Sparse notes with stable IDs and integer starts and durations. Play and seek can chase a note already in progress. |
| Controller sequencer | Curves, discrete CC steps or timed gates on selected channels. Gate mode pairs each attack with a reset after any HOLD cells. Curves emit changes. Step mode emits each programmed cell, including repeated values. |
| Arpeggiator | A router configuration with a unique input channel, destination channel and pads. The router tracks held input and schedules attacks and releases against engine samples. |
| Piano keyboard and manual CC lanes | Live MIDI gestures. Manual CC lanes target their selected channels. Hardware input enters through the selected host bridge device. |

The transport uses 20,160 subunits per quarter note. Each track can have its own
meter, subdivision and rational beat ratio. Physical devices retain eight authored
pads. Clip definitions and temporary auditions project into separate runtime slots.
The editor supports up to 16 melodic, 16 drummer, 16 Score and 16 generic controller
tracks, plus up to eight arpeggiators and six manual CC lanes. Clip projects use one
keyboard. Legacy projects can retain up to eight. Runtime validators count expanded
drum rows and bound automation lanes separately. See [sequencer timing](documentation/performance/sequencer_timing.md),
[frontend device limits](frontend/src/store/appStoreModel.ts) and [session request models](backend/app/models/session.py).

## Arrangement and manual playback

New performances normally open with an empty clip arrangement and one keyboard.
`sequencer.clipArrangement` stores fixed timeline windows and references to reusable
patterns, groups and supergroups. The frontend and Performance Creator CLI project
these into pad definitions and bounded `clip_schedule` spans for the backend.
This preserves crops, rests, per-occurrence loops and transposition in live and
offline playback. See the [arranger guide](documentation/performance/multitrack_arranger.md)
and [runtime projection](frontend/src/lib/clipArranger/runtime.ts).

Legacy arrangements retain `padLoopPattern` definitions and compile their root
sequences into `padLoopSequence` tokens. Keep unused definitions, trailing rests,
and the separate source and repeat settings. Legacy configurations with independent
manual sources, Live arpeggiators or multiple keyboards can continue in the
compatibility editor. See the [legacy arranger contract](specifications/redesign-arranger/legacy-arranger-reference.md)
and [migration checks](frontend/src/lib/clipArranger/migration.ts).

Arranger Play starts Arrangement devices at the song position. Independently
started Manual devices keep their phase across song seeks, loop wraps, endings
and arranger Stop. A Manual launch can queue at the device's own boundary. Score
pads also support next-bar launches. Workspace Play and momentary speaker previews
maintain temporary playback state. Ending a speaker preview restores the underlying
workspace or lane. A clip editor audition can keep playing through song start, stop
and seek. Legacy arranger transport clears temporary auditions. See [independent device transport](BACKEND.md#independent-device-transport).

## Runtime updates and persistence

- Musical edits are prepared outside the render loop and applied at a block boundary.
  The frontend coalesces edits for 80 ms. A failed preparation leaves the playing
  configuration and the editable draft available. See [live edits](documentation/performance/live_status_and_safety_controls.md#editing-during-playback).
- HTTP commands and the controller WebSocket expose transport actions and status.
  `running` describes the shared clock. Arrangement activity and position have
  separate fields. The browser draws audible progress from PCM-timed segments and
  events. See the [sequencer endpoints](BACKEND.md#sequencer-endpoints).
- Save, recovery and native export retain authored music and compatible committed
  history. Live intent, phase anchors, queued pads, audition layers, temporary lane
  Mute/Solo and editor drafts stay session-local. See the [snapshot formats](BACKEND.md#snapshot-formats)
  and [history metadata](BACKEND.md#arranger-history-metadata).
