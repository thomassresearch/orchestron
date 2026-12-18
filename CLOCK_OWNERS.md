# Clock owners in Orchestron

The browser owns audible time. The backend render path owns the engine sample cursor
and decides which MIDI events enter each Csound control block. These positions can
differ by all the audio already rendered and waiting in the browser queue.

## Clock domains

| Owner | Unit or clock | What advances or uses it |
| --- | --- | --- |
| AudioContext / AudioWorklet | Output frames at the browser sample rate | The worklet consumes the shared PCM ring after startup buffering. Its power-of-two frame capacity covers at least six seconds, keeping addresses continuous across unsigned 32-bit rollover. Its read cursor determines when transport markers become audible. |
| Dedicated browser worker | Queued and pending output frames | The worker requests refills, writes PCM and associates timeline segments, events and meters with output frames. React reads visual updates independently. |
| Browser input and host MIDI helper | Browser performance timestamps or helper-local monotonic timestamps | Capture when a user played a note or changed a controller. |
| Session service | Backend monotonic nanoseconds | Clock sync and timing reports map input timestamps to engine samples using queued and pending audio. With no fresh mapping, browser events target the current render cursor. |
| Backend renderer and Csound | Engine samples and control periods (`ksmps`) | The renderer advances musical state and delivers due MIDI before DSP. Csound advances its instruments over that block. |

`browser_clock` is the realtime mode across supported platforms. The settings validator
accepts the legacy alias `streaming` and rejects `local`. See the
[settings](backend/app/core/config.py) and [runtime mode tests](backend/tests/test_csound_worker.py).

## One render request

1. The browser worker requests audio under its session's controller lease. The
   backend calls `advance_render_block` for the sequencer and MIDI router at each
   engine k-period. Direct API input, timestamped manual MIDI and selected host
   input converge on the engine scheduler. Session MIDI Input selects the external
   binding. Sequencer output uses the internal path independently.
2. The single renderer drains due MIDI before `performKsmps()` and advances its
   cursor after the block. In parallel playback the parent prepares MIDI and controls
   at the same k-period boundaries and seals a batch. Dependent processes wait for
   their inputs. The coordinator commits the completed interval and publishes PCM
   only for a successful request. See the [batch contract](specifications/parallel-csound-rendering/coordination-batches.md).
3. The server returns `render_chunk` metadata followed by PCM bytes. Its timeline
   segments and frame-offset transport events describe starts, loops and pad changes
   inside the chunk. The worker releases markers as the worklet consumes their
   frames. This keeps a queued pad change or loop wrap from appearing early.
   An explicit sequencer status request reads the backend's current transport state.

The sequencer's musical position and independent device phases are described in
[MIDI and sequencer transport](MIDI_SEQUENCER.md). The render callback and timestamp
mapping live in the [session service](backend/app/services/session_service.py) and
[browser-clock runtime](backend/app/services/browser_clock_runtime.py). The
[browser worker](frontend/src/audio/browserClockWorker.ts) tracks consumed frames.

## Latency and observation

After priming, the worker checks playable PCM to start a refill and counts
pending frames toward its target. Live normally requests enough to cover low
water. As steady rendering takes a larger fraction of the audio duration,
the worker refills earlier and aims closer to high water. Pressure rises
immediately and recedes gradually. Full reserve allows one 20 ms poll plus
the longer of a full request's audio duration and recent dispatch-to-ring
turnaround. Listening and underrun recovery use full reserve.
A Live pull taking the low-water duration keeps that reserve for five seconds.
So do two deliveries within a second that each cost half that duration.
Only steady pulls update these estimates. Startup keeps its own target.

Two consecutive costly deliveries keep Live targeting high water for
350 ms. Under moderate load, the poll and render allowances overlap
during this hold. Significant delivery overhead extends the hold to one
second and adds a poll of headroom for the first 350 ms. If polls have
also been late, it adds one recovery increment for the full second.
The first sharp cost increase after an 850 ms lull can trigger the same
protection. This requires a rise from below half of real time into the
adaptive range's upper half by at least 20 percentage points, or ten with
recently delayed polls.

In normal Live playback, once a second has elapsed since the last sharp
increase or the end of the extra delivery allowance, the worker can refill
just to low water again. This requires a measured render load under 70%
and recent turnaround below two full chunks. Otherwise, turnaround longer
than a chunk calls for full reserve. This allows surplus PCM to drain as
the cost settles, even if a second request is still in flight.
To measure delivery cost the worker subtracts the time a request waited
behind another render, using the server's monotonic timestamps. After a
worklet clock slip or severe stall, renewed render pressure can briefly add
two recovery increments. A sudden render over budget or clustered long
deliveries can also trigger this protection. After a previous slow pull,
two more costly deliveries under sustained pressure can raise the allowance
to three increments. Late polls briefly lower the threshold for this check.
The larger of this allowance and actual underrun recovery applies, subject to
the configured boost ceiling. Only real underruns raise recovery parallelism.
The worker lets excess audio drain and leaves the ring and socket in place. See the
[arranger refill measurements](tools/dx7/threaded-rendering.md#arranger-refill-timing).

A larger browser queue buys refill headroom and increases the delay before newly
played notes can be heard. MIDI delivery is quantized by the Csound control period.
Live startup reports a warning above `ksmps=32`. Browser buffering, project synthesis
timing and parallel coordination batch size are separate settings. See
[browser latency](documentation/configuration/browser_clock_latency.md) and
[engine settings](documentation/configuration/audio_engine_settings.md).

The Perform CPU display polls an HTTP observer approximately once per second while
visible. These reads neither advance the engine nor extend idle-session retention.
Use worklet underruns and render telemetry to investigate refills. Csound performance
logging is disabled by default to keep stdout off the render path. Enable
`VISUALCSOUND_CSOUND_PERFORMANCE_LOGGING=true` for temporary diagnostics.

## Sequencer clock selection

Live sessions explicitly select `render_driven`. The PCM owner calls
`advance_render_block` and collects transport markers. The standalone
`wall_clock` adapter retains its own scheduler thread for direct callers.
Neither path accepts manual offline steps.

For exports, configure an `offline` sequencer and call `start()` without a thread.
Use `step_offline(elapsed_seconds, observe)` until it returns `None`. Each
duration advances the caller's MIDI router and sample clock. A curve observer
can read immutable controller positions at the current musical boundary.
After router shutdown, `finish_offline(consumed_channels)` drains remaining
source-tagged note releases once. The export service owns time and event budgets.
