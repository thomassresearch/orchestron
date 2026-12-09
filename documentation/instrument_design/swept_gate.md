# Swept Gate

**Navigation:** [Up](orchestron_nodes.md) | [Previous](granular_processing.md) | [Next](waveguide_string.md)

The Orchestron virtual opcode `swept_gate` in **modulation** produces two audio-rate signals, **Gate** and **Pan**. Supply the sound to be gated separately. To hear the rhythm, multiply that sound by **Gate** with `a_mul`. For stereo, use a separate multiplier for each channel and the same gate for both.

## Start and stop a sweep

Set **Start frequency**, **End frequency**, **Sweep time** and **Threshold** before starting the graph. For a steady pulse, set both frequencies to the same value. For an accelerating pulse, choose a higher end frequency.

Switch **Command** on to reset the triangle wave and start the sweep. It holds the end frequency until you switch it off. The frequency then returns to the start and the gate closes. Equal frequencies let the gate stop immediately.

## Use the pan signal

During the sweep and return, **Pan** follows the triangle wave. Each zero-to-positive transition on **Manual gate** also selects a random pan position. Connect **Pan** to your stereo processing if you want movement as well as changes in volume.

The [Trance Gate effect](trance_gate.md) adds MIDI controls and stereo audio paths around this node.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](granular_processing.md) | [Next](waveguide_string.md)
