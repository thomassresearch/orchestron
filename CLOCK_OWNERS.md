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

Two consecutive steady deliveries signal pressure if the first costs
at least 55% of its audio duration and the next at least 60%.
During a light passage, two deliveries at 40%
or more also qualify if the first cost ratio at least doubled and each
spent at least 2 ms outside rendering after server queue time is removed.
The first pair interrupts settled playback. Repeated pairs during the
same hold can settle again. The hold normally targets high water for
350 ms, overlapping the poll and render allowances under moderate load.
Significant delivery overhead extends the hold to one
second and adds a poll of headroom for the first 350 ms. If polls have
also been late, it adds one recovery increment for the full second.
The first cost jump after an 850 ms lull can trigger the same protection.
It must rise from below half of real time into the adaptive range's upper
half. A rise of at least 20 percentage points qualifies if the worker
requested the chunk within two polls (40 ms) of the previous steady PCM
delivery. With recently delayed polls, ten points suffice if the gap was
at most a quarter of the chunk duration or the delivery allowance is
still active. Overlapping pulls have no idle gap. This prevents the first
pull after the surplus drains from repeatedly rebuilding that surplus.
Isolated jumps still reset the 850 ms quiet period.

In normal Live playback, once a second has elapsed since the most recent
cost jump, new pair or end of the extra allowance, the worker can tolerate
turnaround below two full chunks. With this settled load, the worker
refills to low water up to 62.5% render load. It increases the reserve
linearly from there to full reserve at 75%. This avoids dropping all
the headroom as render load fluctuates around 70%. While costs are
changing, the ramp spans 55% to 62.5% and turnaround longer than a
chunk calls for full reserve. When steady delivery cost first crosses
55% from below during settled playback, the worker uses the earlier
ramp with the larger of render load and delivery cost ratio until the
next steady delivery. This lets it react before a short keyboard pull
can defer a refill by a poll. Interactive audio still counts toward the
target and its cost never updates the steady estimates.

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

## Prepared Singer audio

The renderer has no transport clock. It completes a bounded phrase and releases a verified 48 kHz stereo take to the app. A preparation may finish during playback. The existing revision and launch checks own when the new audio can become audible. A failed draft leaves the last coherent revision playing.

The runtime maps Score positions to source frames. A producer keeps the attack and upcoming pages resident. Before each DSP block the sequencer emits owner-specific starts, cuts and seek offsets. The parent supplies the same input to the single Csound instance or to its owning parallel worker. A lost page silences the affected span and increments the source counter. It does not advance the browser queue or initiate synthesis. A browser underrun counts a different failure at the worklet.

For measurement use the [Singer transport trials](tools/singer_qualification/README.md) and record both counters. Keep synthesis timing, renderer refill times and audible consumption separate. No extra latency preset is applied to Singer.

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
