# EBM DW — Dark Saw Lead

**Navigation:** [Up](categories/leads.md) | [Previous](categories/leads.md) | [Next](pwm_lead.md) | [Instruments A–Z](instrument_index.md)

Play a spare melody around MIDI 48–84. Leave a rest at the end of each line so the filtered repeats can answer it.

## Play the instrument

[Download EBM DW — Dark Saw Lead](../../examples/instruments/EBM_DW_Dark_Saw_Lead.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**. Use this export for an adjustable release.

## Performance controls

Start with **Echo** and **Chorus** low. Increase **Detune** to hear beating between the saws. Add **Vibrato** for pitch movement, then restore the stereo effects. Set **Tone** for bite and **Attack** and **Release** for the gaps between notes.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.01 |
| Release (s) | 0.02 to 1.5 | 0.25 |
| Tone (Hz) | 300 to 7000 | 2600 |
| Detune (cents) | 0 to 18 | 6 |
| Vibrato (cents) | 0 to 25 | 3 |
| Chorus | 0 to 1 | 0.2 |
| Echo | 0 to 0.65 | 0.12 |

![EBM DW — Dark Saw Lead controls in Perform](../../screenshots/supplied/ebm_dw_dark_saw_lead_controls.png)

<!-- pagebreak -->

## Instrument graph

Detuned saws pass through a resonant low-pass filter. Modulated delays widen the lead before a quieter, filtered echo follows the main signal.

![EBM DW — Dark Saw Lead signal path in Instrument Design](../../screenshots/supplied/ebm_dw_dark_saw_lead_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

<!-- pagebreak -->

## Alternate export

[Download dark_saw_lead](../../examples/instruments/dark_saw_lead.orch.instrument.json). Both files use the same library name. Choose a different name during import to keep both versions.

This file shows the same controls, but the Release knob has no connection to the amplitude envelope. Use the first download on this page if you want to adjust the tail from Perform.

![EBM DW — Dark Saw Lead controls in the alternate export](../../screenshots/supplied/dark_saw_lead_controls.png)

Follow the Release control in this graph and compare it with the wire leading to the envelope in the first export.

![EBM DW — Dark Saw Lead alternate export graph](../../screenshots/supplied/dark_saw_lead_graph.png)

**Navigation:** [Up](categories/leads.md) | [Previous](categories/leads.md) | [Next](pwm_lead.md) | [Instruments A–Z](instrument_index.md)
