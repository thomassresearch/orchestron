# Audio Engine Settings

**Navigation:** [Up](configuration.md) | [Previous](gui_language_and_integrated_help.md) | [Next](browser_clock_latency.md)

<a id="audio-engine-settings-config-page"></a>

Open **Audio settings** with the gear in the header.

## Where These Settings Are Stored

Sample rate, target control rate and the Csound buffers apply to every instrument in the project. **Save Performance** stores the settings with the performance. Native performance exports include them, and workspace recovery restores applied settings after a reload.

New projects and older projects without saved engine settings use the defaults. Opening, importing or reordering instruments keeps the project's settings. Browser latency and parallel batch size are playback preferences saved in workspace recovery.

## Parallel Playback

**Parallel playback** lets Orchestron use several CPU cores. It starts enabled in Perform. Stop the instruments before changing it in the status bar. See [Engine Stats and Parallel Playback](../performance/live_status_and_safety_controls.md#engine-stats-and-parallel-playback) to compare settings.

A smaller batch can make live playing feel more immediate. A larger one can reduce CPU demand. At 48 kHz the default 256 samples span about 5.3 ms, compared with 21.3 ms for 1024 samples.

In **Audio settings → Parallel Playback**, enter a **Batch size (samples)** from **32 to 1024**
and click **Apply Batch Size**. The default is **256**. Stop playback before applying;
the choice takes effect on the next start with **Parallel playback** enabled in Perform.
Orchestron remembers the batch size on this computer after reload. It rounds the value down to a whole number of synthesis blocks, with a minimum of one block. For a 32-sample block, entering 255 gives 224 samples. Try 128 if live notes feel slow to respond.

![Parallel playback batch size in Audio settings](../../screenshots/config_parallel_batch.png)

<a id="editable-settings-config-page"></a>

## Editable Settings

<a id="patch-engine-section"></a>

### Project Engine Section

### Audio Sample Rate (`sr`)

- Field label: `Audio Sample Rate (Hz)`
- Allowed range: **22000 .. 48000**
- Integer only

### Control Sample Rate (`control_rate` target)

- Field label: `Control Sample Rate (Hz)`
- Allowed range: **25 .. 48000**
- Integer only

This is the target control-rate value used to derive `ksmps`.

### Software Buffer (`-b`)

- Field label: `Software Buffer (-b)`
- Allowed range: **32 .. 8192**
- Integer only

### Hardware Buffer (`-B`)

- Field label: `Hardware Buffer (-B)`
- Allowed range: **32 .. 8192**
- Integer only

<p align="center">
  <img src="../../screenshots/config.png" alt="Audio engine settings normal state" width="1100" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Audio settings page audio engine settings in a valid state.</em></p>

## Derived Values Shown In The UI

The Audio settings page previews derived values before applying:

- Derived `ksmps`
- Actual control rate (`sr / ksmps`)

This helps you see the real runtime effect of your target control-rate choice.

<a id="current-patch-engine-values-read-only-panel"></a>

## Current Project Engine Values

The right-side panel shows the normalized engine values applied to the project:

- `sr`
- `control_rate`
- `ksmps`
- `software_buffer`
- `hardware_buffer`

These values apply to both workspaces, including instrument auditions.

## Browser-Clock Latency Section

Choose **Auto** for mixed use, **Live** for playing a keyboard or **Listening** for uninterrupted song playback. Click **Apply Browser-Clock Settings**. If you hear clicks or a delay between playing a note and hearing it, follow [Browser-Clock Latency](browser_clock_latency.md) to tune the browser queue. The project’s Software and Hardware Buffer controls affect Csound separately.

## Validation Behavior

The page validates:

- integer format
- allowed range
- high-water fields must be greater than their matching low-water fields

`Apply Configuration` is disabled until all visible values are valid.

<p align="center">
  <img src="../../screenshots/config_audio_engine_validation_state.png" alt="Audio engine settings validation state" width="760" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Audio settings page validation messages with invalid values entered.</em></p>

## Apply Configuration

Stop the instruments and choose **Apply Configuration**. The next compilation, audition or engine start uses the project settings. Choose **Save Performance** to update the named project. Offline CSD exports use their dedicated 48 kHz, single-sample render settings.

## Tuning Tips

- Lower buffers reduce latency but increase glitch risk.
- Higher buffers improve stability but increase latency.
- Use the Runtime panel and live testing to find a stable setting for your machine and patch complexity.
- On the browser-clock path, start by adjusting browser-clock low/high water, render blocks, and parallel request limits before changing the project’s `-b/-B`.
- For live MIDI sessions, prefer `ksmps <= 32`. The runtime warns when a live session starts with a larger `ksmps` because MIDI execution is still quantized to the k-period.

**Navigation:** [Up](configuration.md) | [Previous](gui_language_and_integrated_help.md) | [Next](browser_clock_latency.md)
