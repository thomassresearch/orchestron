# EBM DW — EBM Analog Bass

**Navigation:** [Up](categories/bass.md) | [Previous](../instrument_design/ambient_techno.md) | [Next](fm_bass.md) | [Instruments A–Z](instrument_index.md)

Use short notes between MIDI 28 and 55 for a firm, dry bass. Alternate eighth notes and sixteenths to check how well the attacks separate.

## Play the instrument

[Download EBM DW — EBM Analog Bass](../../examples/instruments/EBM_DW_EBM_Analog_Bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Lower **Cutoff** and raise **Resonance** slightly to hear the filter snap. **Filter Decay** sets how quickly it settles. Add **Sub** for weight and **Drive** for edge. Keep **Attack** and **Release** short for tight steps.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.003 |
| Release (s) | 0.02 to 1.5 | 0.06 |
| Cutoff (Hz) | 80 to 3000 | 380 |
| Resonance | 0 to 0.8 | 0.3 |
| Filter Decay (s) | 0.025 to 0.5 | 0.13 |
| Sub | 0 to 1 | 0.3 |
| Drive | 1 to 8 | 2 |

![EBM DW — EBM Analog Bass controls in Perform](../../screenshots/supplied/ebm_dw_ebm_analog_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A second oscillator reinforces the octave below the main voice. A short envelope sweeps the ladder filter, then saturation adds upper harmonics that help the line cut through.

![EBM DW — EBM Analog Bass signal path in Instrument Design](../../screenshots/supplied/ebm_dw_ebm_analog_bass_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/bass.md) | [Previous](../instrument_design/ambient_techno.md) | [Next](fm_bass.md) | [Instruments A–Z](instrument_index.md)
