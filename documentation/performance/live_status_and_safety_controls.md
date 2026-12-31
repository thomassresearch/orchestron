# Live Status and Troubleshooting

**Navigation:** [Up](performance.md) | [Previous](instrument_automation.md) | [Next](performance_import_export.md)

<a id="live-status"></a>

During playback, the song position and tempo stay in the shared transport. The status line stays at the bottom of Arrange, Live and Mix.

## Browser Audio Health

If you hear clicks or gaps, watch **Audio Queue**, **Underruns** and **Render Ratio** in the Runtime panel. A falling queue and rising underrun count mean playback is running out of audio. For occasional gaps, try **Listening** mode or [increase the queue targets](../configuration/browser_clock_latency.md#practical-tuning-order). If Render Ratio stays above 100%, try fewer simultaneous voices or effects.

A performance can have up to 128 melodic tracks and drum rows combined. Each drum row counts separately.

## Footer Status Bar

The status bar stays visible in Arrange, Live and Mix. It shows the instrument engine state, MIDI input, unsaved clip edits and the full text of playback errors.

**Playback buffer** sits next to **Parallel playback** on the right. It shows how many milliseconds of audio are ready for the speakers alongside the current refill target. Red LEDs warn of underrun risk, amber shows a partial reserve and green shows a healthy reserve. **Underruns** counts occasions when playback ran out of audio. The target follows the current playback mode and recovery settings. A dash means there is no active reading.

![Parallel CPU readings across the footer, with the playback buffer and Parallel playback checkbox on the right](../../screenshots/perform-playback-status.png)

## Engine Stats and Parallel Playback

**Engine stats** in the status bar shows the renderer and its CPU readings. **Parallel playback** starts enabled. To use a single renderer, stop the instruments, clear the checkbox and start them again.

Parallel playback can spread instruments and voices across several CPUs. A sustained chord may bring an extra CPU into use. Shared effects can limit the benefit.

If you see **Single fallback**, Orchestron is using one renderer. Hover over the label or press Tab until it has focus to see the reason and the engine’s diagnostic code. Press Escape to close the tooltip.

With `capacity_unknown`, the server could not determine the available resources. Look below the code for the detection error. For example, a missing file or a permissions error can prevent the server from reading the CPU limit, even when the computer has many cores. If you report the problem, include the error and file path.

With `insufficient_cpu_capacity`, the server checked the available CPU capacity and found too little left for parallel playback.

![Single fallback tooltip showing capacity_unknown and the path of a missing cpu.max file](../../screenshots/perform-single-fallback.png)

You can use parallel playback with `STKSaxofony` and SoundFont instruments. Connect the `ifilhandle` output of `sfload` directly to the matching `sfinstr3` input. A typed handle number or an expression that changes it causes single fallback. A bank used on several workers needs memory on each one.

To compare the two modes, play the same busy passage with each setting and watch the buffer and underrun count. Reloading the page enables parallel playback again.

On Linux, parallel rendering shows the total load on the logical CPUs used for playback,
for example `cpu0: 60% cpu1: 45% cpu3: 77%`. These CPU readings include other work using those
CPUs. With single rendering, **Server process** shows the combined CPU usage of the server
process: 100% represents one CPU, and the value can exceed 100%. It is not a per-instrument meter.
Unsupported platforms or unavailable readings show **CPU usage unavailable**, not zero.
Scroll horizontally to see additional readings.

- **Green:** 0–50%.
- **Orange:** above 50% through 85%.
- **Red:** above 85%.

CPU readings update about once a second while Perform is visible. The readings follow you between Arrange, Live and Mix. Hiding the browser tab suspends observation while audio keeps playing.

If parallel playback stops with an error, restart the instruments. If the problem repeats, try again with **Parallel playback** turned off.

## Track State Labels (Queued Changes)

A track's state badge can reflect queued actions that apply at the next cycle boundary, for example:

- starting @ step 1
- stopping @ step 1

This helps you understand why a track button press did not take effect immediately while transport is running.

## Error Banner (Transport / Runtime Errors)

Select the error in the bottom status bar to see the full message. The message identifies problems such as the following.

- no active instrument session when trying to start sequencers
- trying to play piano roll notes before the instrument engine is ready
- pad queue request failures
- controller send failures
- changes that could not be applied during playback

## Editing During Playback

Edit notes, curves, tempo or clips while the song plays. You may hear a brief delay after a change. The playhead keeps moving and queued Live launches keep their timing. **Stop** cancels updates that are still waiting to take effect. If you shorten the song past the playhead, playback stops there.

If an edit fails, the previous music keeps playing. Open the error in the status bar, correct your draft and try again. You can also restart playback to retry the edit.

## MIDI Input Reference

The footer's MIDI input display reflects the session's bound external MIDI input (selected in the Instrument Design Runtime panel). If it shows **Internal Loopback**, internal app MIDI is still active, but external hardware/DAW MIDI will not reach the session until a helper-provided input is bound.

See [Runtime Panel and Compilation Workflow](../instrument_design/runtime_panel_and_compilation.md) and [MIDI Setup and Inputs](../configuration/midi_setup_and_inputs.md).

You can refresh the instrument library while playing. Changes to other instruments leave live controls connected. If an instrument in this rack has changed, the mixer and controller panel ask you to stop and restart the engine. Your edits stay in the performance. Check the rack for settings that the revised instrument no longer supports, then restart to hear it.

## Live Performance Safety Checklist

1. Confirm instrument session is running.
2. Confirm expected MIDI input is bound.
3. Check track/controller/piano-roll enable states.
4. Save the performance after major routing changes.

## Definition audition

A preview is temporary and does not save a pattern or change its authored arrangement. If it fails to prepare, current playback continues and your draft remains available. See [Play and jam](multitrack_arranger.md#play-and-jam) for the current clip-editor transport controls.

## Temporary lane output controls

Lane **Mute** and **Solo** affect future output while the track keeps its place in the song. A muted controller leaves its target at the last value received. See [lane controls](multitrack_arranger.md#temporary-lane-mute-and-solo) for the complete behavior and how they differ from mixer controls.

**Navigation:** [Up](performance.md) | [Previous](instrument_automation.md) | [Next](performance_import_export.md)
