# Alloy Sequence Voice

**Navigation:** [Up](categories/plucks.md) | [Previous](categories/plucks.md) | [Next](glass_bell.md) | [Instruments A–Z](instrument_index.md)

Use this short metallic voice for a repeating line above a bass part. Try MIDI notes 48–84 and leave a gap after every fourth step.

## Play the instrument

[Download Alloy Sequence Voice](../../examples/instruments/Alloy_Sequence_Voice.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Compare **Ratio** at 2 and 2.414. The second setting makes the overtones less closely related to the note. Increase **Clang** for a harder strike and shorten **Decay** until each step clears the next.

| Control | Range | Default |
| --- | --- | --- |
| Clang | 0.2 to 8 | 3 |
| Ratio | 1 to 4 | 2.414 |
| Decay (s) | 0.03 to 0.7 | 0.14 |

![Alloy Sequence Voice controls in Perform](../../screenshots/supplied/alloy_sequence_voice_controls.png)

<!-- pagebreak -->

## Instrument graph

The Csound FM oscillator `foscili` takes its pitch from the key. The envelope pulls the metallic edge back after the attack. A high-pass filter leaves space for the bass before the sound spreads to stereo.

![Alloy Sequence Voice signal path in Instrument Design](../../screenshots/supplied/alloy_sequence_voice_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/plucks.md) | [Previous](categories/plucks.md) | [Next](glass_bell.md) | [Instruments A–Z](instrument_index.md)
