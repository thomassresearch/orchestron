# Reverb Effect

**Navigation:** [Up](categories/delay_reverb.md) | [Previous](reverse_echo.md) | [Next](categories/movement.md) | [Effects A–Z](effect_index.md)

Use this stereo reverb as a shared return to put several instruments in the same space. Its output carries the reverberation alone.

## Set up a shared return

[Download Reverb Effect](../../examples/instruments/Reverb_Effect.orch.instrument.json) and import it in **Instrument Design → File → Import**. Save the effect and stop the instruments. In **Perform → Mix → Rack**, add it as a separate effect. In **Routing**, connect its output to **Master**. Keep the source connected to Master and add a **Send** from its stereo output to the reverb input. Raise the send from silence as you listen.

## Performance controls

Start with **Feedback** at 0.8 and **Cutoff** at 12000 Hz. Play a short chord, then raise Feedback gradually to extend the decay. Lower Cutoff for a darker tail. Set how far back each source sits with its own send level.

| Control | Range | Default |
| --- | --- | --- |
| Feedback | 0.1 to 0.95 | 0.8 |
| Cutoff | 500 to 19000 | 12000 |

![Reverb Effect controls in Perform](../../screenshots/supplied/reverb_effect_controls.png)

<!-- pagebreak -->

## Instrument graph

The left and right inputs feed Csound’s `reverbsc`. Its two outputs go straight to the return strip. The original sound reaches Master through the source strips, so lowering the return removes only the room sound.

![Reverb Effect signal path in Instrument Design](../../screenshots/supplied/reverb_effect_graph.png)

See the [reverb nodes](../instrument_design/supported_opcodes.md#reverb) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/delay_reverb.md) | [Previous](reverse_echo.md) | [Next](categories/movement.md) | [Effects A–Z](effect_index.md)
