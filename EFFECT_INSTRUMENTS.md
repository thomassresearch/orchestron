# Continuous instruments and effect routing

In Instrument Design, **Instrument Type → Continuous** starts a rack instance
with the engine. Continuous generators can produce audio without an inlet.
An effect that processes another instrument needs a named `inleta`. All other
instrument types, including Effects / Noise, use MIDI note activation. The
patch model derives `always_on` from the type and recognizes legacy always-on
patches. See the [patch model](backend/app/models/patch.py) and [instrument types](documentation/instrument_design/patch_toolbar_and_tabs.md#patch-metadata).

## Rack and signal flow

A rack assignment identifies an instance of a library patch. Continuous instances
normalize to MIDI channel 0 and start with `alwayson`. Note-triggered instances
use unique channels 1–16 and are mapped with `massign`. The fixed `$master`
endpoint has its own mixer strip and insert chain outside the rack.

**Mix → Routing** connects exact output and input ports. A stereo block represents
two ordinary named `outleta` or `inleta` nodes. A named outlet can feed another
instance or Master. Direct Audio Output (`outs`) bypasses Master and retains the
source strip controls.

- An insert processes the summed signal of its owning strip. Serial order, send
  stage and channel mapping matter. An eligible insert can be bypassed live
  through a 20 ms wet/dry crossfade while its DSP continues running.
- A shared return is a continuous rack instance with its own strip. Several sources
  can feed it. Master receives only the routes connected to it.
- Routing and rack changes require a stopped engine. Existing gains, pans, sends
  and eligible bypass controls can change during playback. The compiler checks
  the resolved stage graph for feedback and reports participating routes.

The authored topology lives in `audioGraph`, including its routes and
`insertOwners`. Strip and send values live in `mixer`. Session requests use
`audio_graph`. See the [routing workflow](documentation/performance/audio_mixer_and_routing.md),
[mixer compiler](backend/app/services/compiler_mixer.py) and [feedback diagnostics](BACKEND.md#feedback-loop-diagnostics).

## Legacy effect routes

Older performances may describe a connection on the receiving assignment using
`effectRoutes`, for example `{"sourceId":"rack-1","channel":"dryl"}`, or list
source IDs. The legacy resolver first matches the source outlet name to an inlet,
then tries stereo-side labels. Equal-size port lists allow positional mapping.
The final fallback is the first available inlet. A routed target needs an inlet,
and self-routes and feedback cycles fail validation. Resolve these fields during
migration and keep exact endpoint mappings in the explicit graph. See the
[legacy resolver](backend/app/services/audio_routing_service.py).

## Export and controller behavior

Native performance bundles retain the whole rack, its patch definitions, routing,
mixer and instance settings. Both offline CSD modes select the instruments needed
for the render, including routed continuous effects and direct continuous
generators. Bypassed inserts pass audio through and their exclusive assets can
be omitted. The finite score leaves time for release tails. See
[export selection](backend/app/services/performance_export_selection.py) and
[the export guide](documentation/performance/performance_import_export.md).

Continuous effects receive mapped MIDI CC 1–50 on Live performance controls.
Their [controller channel](BACKEND.md#performance-controller-types) follows a
playable insert owner or the mixer, with fixed-channel and Off overrides. The
assignment stays on note channel 0. Patch-authored `ctrl7` inputs continue to
read their explicit MIDI channels independently. Granular Capture
uses per-instance channel/CC settings. Stereo Moog Filter initializes its shared
CC20/21 values with `initc7`, so startup affects other receivers on the same
channel. Trance Gate reads channel 16 CC24 and CC29 for its manual gate and
sweep. Its stereo pan holds through release. The wiring of each `perf_controller`
determines whether that instance setting can update live. See
[controller modes](BACKEND.md#performance-controller-types), [Granular Capture](documentation/instrument_design/granular_capture.md),
[Stereo Moog Filter](documentation/instrument_design/stereo_moog_filter.md) and [Trance Gate](documentation/instrument_design/trance_gate.md).
