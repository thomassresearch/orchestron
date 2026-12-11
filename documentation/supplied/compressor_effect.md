# Compressor Effect

**Navigation:** [Up](categories/dynamics_level.md) | [Previous](categories/dynamics_level.md) | [Next](ducker.md) | [Effects A–Z](effect_index.md)

Compressor Effect is a supplied Continuous stereo effect instrument. It processes the left and right channels independently with two native [dam opcodes](../instrument_design/dynamics_and_compression.md#process-a-signal-with-dam). Both channels share the same five controls. For a separate signal that drives the gain reduction, use [Ducker](ducker.md).

## Process a stereo source

1. Import the [Compressor Effect instrument](../../examples/instruments/Compressor_Effect.orch.instrument.json) in Instrument Design and save it.
2. Stop the engine and add **Compressor Effect** to the rack. Open [Mix → Routing](../performance/audio_mixer_and_routing.md).
3. Route the source to the effect’s **Stereo Input** and its **Stereo Output** to **Master**. Remove any direct path from the source to Master to hear only the processed sound.
4. Play a phrase with both quiet and loud notes. Select the effect and open **Instrument controls**.

## Adjust the response

| Control | Starting value | Function |
| --- | --- | --- |
| Threshold | 0.5 | Sets the signal level that separates the two regions. |
| Upper | 0.2 | Sets compression above the threshold. |
| Lower | 0.9 | Sets compression below the threshold. |
| Rise | 0.1 s | Controls how quickly gain increases. |
| Fall | 0.01 s | Controls how quickly gain decreases. |

![Compressor Effect controls showing which settings require a restart](../../screenshots/supplied/compressor_effect_controls.png)

Start with **Threshold** and listen for changes in the louder notes. The **Upper**, **Lower**, **Rise** and **Fall** settings feed initialization inputs. Restart the instrument engine to hear changes to those settings.

<!-- pagebreak -->

## Instrument graph

Follow the two parallel paths from Stereo Input to Stereo Output. Each channel has its own compressor, and the five rack controls feed both.

![Two independent compression paths sharing five controls](../../screenshots/supplied/compressor_effect_graph.png)

**Navigation:** [Up](categories/dynamics_level.md) | [Previous](categories/dynamics_level.md) | [Next](ducker.md) | [Effects A–Z](effect_index.md)
