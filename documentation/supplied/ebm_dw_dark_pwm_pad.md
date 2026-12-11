# EBM DW — Dark PWM Pad

**Navigation:** [Up](categories/pads.md) | [Previous](ambient_wavetable_cloud.md) | [Next](enough.md) | [Instruments A–Z](instrument_index.md)

Hold a minor chord for several seconds to hear a dark pad slowly change colour. Try MIDI 43–79 and let one chord fade into the next.

## Play the instrument

[Download EBM DW — Dark PWM Pad](../../examples/instruments/EBM_DW_Dark_PWM_Pad.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**. Use this export for an adjustable release.

## Performance controls

Raise **Pulse Blend** to bring the moving pulse forward. **Motion Depth** sets how far it changes and **Motion Rate** sets the speed. Lower **Tone** for a darker bed, then adjust **Attack**, **Release** and **Space** to keep successive chords distinct.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 4 | 1.2 |
| Release (s) | 0.02 to 8 | 4 |
| Tone (Hz) | 200 to 5000 | 1300 |
| Pulse Blend | 0 to 1 | 0.55 |
| Motion Depth | 0 to 1 | 0.45 |
| Motion Rate (Hz) | 0.02 to 0.8 | 0.13 |
| Space | 0 to 0.7 | 0.3 |

![EBM DW — Dark PWM Pad controls in Perform](../../screenshots/supplied/ebm_dw_dark_pwm_pad_controls.png)

<!-- pagebreak -->

## Instrument graph

A triangle and a pulse oscillator feed a moving ladder filter. Slow pulse-width modulation changes the balance of harmonics. Chorus and a small amount of reverb widen the result.

![EBM DW — Dark PWM Pad signal path in Instrument Design](../../screenshots/supplied/ebm_dw_dark_pwm_pad_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

<!-- pagebreak -->

## Alternate export

[Download dark_pwm_pad](../../examples/instruments/dark_pwm_pad.orch.instrument.json). Both files use the same library name. Choose a different name during import to keep both versions.

This file shows the same controls, but the Release knob has no connection to the amplitude envelope. Use the first download on this page if you want to adjust the tail from Perform.

![EBM DW — Dark PWM Pad controls in the alternate export](../../screenshots/supplied/dark_pwm_pad_controls.png)

Follow the Release control in this graph and compare it with the wire leading to the envelope in the first export.

![EBM DW — Dark PWM Pad alternate export graph](../../screenshots/supplied/dark_pwm_pad_graph.png)

**Navigation:** [Up](categories/pads.md) | [Previous](ambient_wavetable_cloud.md) | [Next](enough.md) | [Instruments A–Z](instrument_index.md)
