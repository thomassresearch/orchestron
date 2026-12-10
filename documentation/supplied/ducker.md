# Ducker

**Navigation:** [Up](categories/dynamics_level.md) | [Previous](compressor_effect.md) | [Next](categories/filters_eq.md) | [Effects A–Z](effect_index.md)

Ducker is a supplied Continuous stereo effect instrument. Use it to make a bass line dip each time a kick drum plays. The **Audio** input carries the bass. The **Control** input determines how much quieter the bass becomes. Only the processed bass reaches **Stereo Output**.

## Listen to the demo

[Download Ducker Demo](../../examples/performances/Ducker_Demo.orch.zip). In Perform, choose **Project → Import** and [import the performance and its instruments](../performance/performance_import_export.md#import-a-performance). Start the arranger and select **Ducker** in the rack.

A kick plays on each beat under sustained bass chords. Turn **Depth** down to **0 dB** for comparison, then return it to **12 dB**. Lengthen **Release** to hear the bass swell back more slowly. The demo uses a pre-fader send, so you can lower the audible kick without weakening the ducking.

## Route two instruments through Ducker

1. Import and save the [Ducker instrument](../../examples/instruments/Ducker.orch.instrument.json) in Instrument Design. With the engine stopped, add it as a separate rack effect in **Mix → Rack**.
2. In [Mix → Routing](../performance/audio_mixer_and_routing.md), route the bass to **Ducker → Audio** and **Ducker → Stereo Output** to **Master**. Remove the direct bass-to-Master route so the dry bass cannot bypass the effect.
3. Keep the kick connected to **Master**. Add a **Pre-fader** send from the kick to **Ducker → Control**. Raise the send level from silence until the bass dips on each beat.
4. Start playback and adjust the three controls in **Instrument controls**. Save the performance to keep the routing and settings.

Here the Analog Drumkit sends the kick to **Control** and plays through Master. Ambient Rounded Sub reaches Master through **Ducker**, so only the bass dips on each beat.

![Bass routed through Ducker with a separate drum send to Control](../../screenshots/supplied/ducker_routing.png)

## Shape the dip

| Control | Range | Starting value | What to listen for |
| --- | --- | --- | --- |
| Attack half-time | 1–100 ms | 5 ms | Shorten it for a faster dip. |
| Release half-time | 10–1000 ms | 150 ms | Lengthen it for a slower recovery. |
| Depth | 0–24 dB | 12 dB | Increase it to leave more room for the kick. |

![Ducker attack, release and depth controls](../../screenshots/supplied/ducker_controls.png)

All three controls respond during playback. The graph uses the higher of the two Control channel RMS levels to reduce both Audio channels together. At a steady RMS level of 0.25, the target reduction is half the selected depth in dB. At 0.5 or higher it reaches full depth.

To build a peak-sensitive sidechain inside a graph, see [Sidechain compression with compress2](../instrument_design/dynamics_and_compression.md#sidechain-compression-with-compress2).

## Instrument graph

Trace **Control** through the level detectors to the gain controls on the **Audio** path. The kick determines when the gain falls. Only the bass passes through to the output.

![Control signal driving the gain of both Ducker audio channels](../../screenshots/supplied/ducker_graph.png)

**Navigation:** [Up](categories/dynamics_level.md) | [Previous](compressor_effect.md) | [Next](categories/filters_eq.md) | [Effects A–Z](effect_index.md)
