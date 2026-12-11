# Analog Drumkit

**Navigation:** [Up](categories/drums.md) | [Previous](categories/drums.md) | [Next](bass_drum.md) | [Instruments A–Z](instrument_index.md)

Import and save the [Analog Drumkit](../../examples/instruments/Analog_Drumkit.orch.instrument.json) in **Instrument Design**. Add it to the rack in **Perform** and route **Stereo Output** to **Master**. On its MIDI channel, try a kick on 36, a snare on 38 and closed hi-hats on 42.

The kit has shared
**BD snappiness** for notes 35/36, shared **Hi-hat tuning** for 42/46, and **Snare
tuning** for 38. Each defaults to **1**, preserving the original sound. Side stick
37, clap 39, electric snare 40, toms 41/43/45/47/48/50, crash 49, ride 51 and
tambourine 54 each have one individual characteristic control. New notes adopt changes.

![Analog Drumkit with its preserved controls and snappiness, tuning, decay and brightness controls](../../screenshots/analog_drumkit_breakbeat_controls.png)

![Lower controls including individual tom tuning and tambourine decay](../../screenshots/analog_drumkit_breakbeat_controls_lower.png)

## Instrument graph

The MIDI key selects a voice in the [Switch block](../instrument_design/control_flow.md). The rack controls on the left feed the individual voices. Expand the cases to compare the kick on key 36 with the snare on 38. The selected voice feeds the stereo output.

![Analog Drumkit with the percussion cases collapsed into one Switch block](../../screenshots/supplied/analog_drumkit_graph.png)

**Navigation:** [Up](categories/drums.md) | [Previous](categories/drums.md) | [Next](bass_drum.md) | [Instruments A–Z](instrument_index.md)
