# Reverse Echo

**Navigation:** [Up](categories/delay_reverb.md) | [Previous](../instrument_design/stereo_delay.md) | [Next](reverb_effect.md) | [Effects A–Z](effect_index.md)

Play a short phrase and leave a gap. The effect waits for silence, then plays the captured phrase backwards. Use it to answer a guitar line or vocal fragment.

## Add the insert

[Download Reverse Echo](../../examples/instruments/Reverse_Echo.orch.instrument.json) and import it in **Instrument Design → File → Import**. Save the effect and stop the instruments. In **Perform → Mix → Routing**, choose **＋ Add insert** on the source strip and select **Reverse Echo**. Start playback and open **Instrument controls** for the effect.

## Performance controls

If the echo never starts, raise **Silence threshold** above the background noise. Lengthen **Silence duration** to bridge rests within a phrase. **Maximum phrase** keeps the newest part of a long line. **Tempo sync** waits for the next quarter note at the manually entered **Tempo**, counted from effect startup. **Fog** adds reverb before reversal and **Fog tail cap** limits the wait. Separate the parts with **Dry pan** and **Wet pan**. Set **Wet / dry** to 100% for a shared return and trim **Output** to match.

| Control | Range | Default |
| --- | --- | --- |
| Silence threshold (dBFS) | -80 to -20 | -50 |
| Silence duration (ms) | 30 to 1000 | 180 |
| Maximum phrase (s) | 0.25 to 12 | 3 |
| Tempo sync | Off or On | Off |
| Tempo (BPM) | 40 to 240 | 120 |
| Fog (%) | 0 to 100 | 0 |
| Fog tail cap (s) | 0 to 3 | 0.75 |
| Wet / dry (%) | 0 to 100 | 40 |
| Output (dB) | -60 to 6 | 0 |
| Dry pan | -100 to 100 | 0 |
| Wet pan | -100 to 100 | 0 |

![Reverse Echo controls in Perform](../../screenshots/supplied/reverse_echo_controls.png)

<!-- pagebreak -->

## Instrument graph

A level follower detects phrases on the stereo input. Moving delay taps read the captured audio backwards. A crossfade replaces the previous echo as a new one arrives, then the wet and dry paths meet at the output.

![Reverse Echo signal path in Instrument Design](../../screenshots/supplied/reverse_echo_graph.png)

See the [delay nodes](../instrument_design/supported_opcodes.md#delay) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/delay_reverb.md) | [Previous](../instrument_design/stereo_delay.md) | [Next](reverb_effect.md) | [Effects A–Z](effect_index.md)
