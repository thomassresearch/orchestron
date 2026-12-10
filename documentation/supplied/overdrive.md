# Overdrive

**Navigation:** [Up](categories/drive.md) | [Previous](categories/drive.md) | [Next](../instrument_design/tube_overdrive.md) | [Effects A–Z](effect_index.md)

Use this simple stereo insert when you want to change the shape of a guitar, bass or drum sound with one control. For separate valve-style tone shaping, see [Tube Overdrive](../instrument_design/tube_overdrive.md).

## Add the insert

[Download Overdrive](../../examples/instruments/Overdrive.orch.instrument.json) and import it in **Instrument Design → File → Import**. Save the effect and stop the instruments. In **Perform → Mix → Routing**, choose **＋ Add insert** on the source strip and select **Overdrive**. Start playback and open **Instrument controls** for the effect.

## Performance controls

Lower the strip level first. Set **Drive** to 1 for a neutral reference, then compare it with the default 0.5. Below 1 the quiet part of the waveform comes forward. Above 1 the peaks stand out and the sound can become quieter. Match the listening levels before choosing.

| Control | Range | Default |
| --- | --- | --- |
| Drive | 0.1 to 25 | 0.5 |

![Overdrive controls in Perform](../../screenshots/supplied/overdrive_controls.png)

<!-- pagebreak -->

## Instrument graph

Each side passes through its own Csound `powershape` waveshaper. One Orchestron performance control sets the same curve on both sides. The shaped channels go directly to the stereo output.

![Overdrive signal path in Instrument Design](../../screenshots/supplied/overdrive_graph.png)

See the [distortion nodes](../instrument_design/supported_opcodes.md#distortion) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/drive.md) | [Previous](categories/drive.md) | [Next](../instrument_design/tube_overdrive.md) | [Effects A–Z](effect_index.md)
