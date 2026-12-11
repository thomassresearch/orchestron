# EBM DW — FM Bass

**Navigation:** [Up](categories/bass.md) | [Previous](ebm_dw_ebm_analog_bass.md) | [Next](sequencer_bass.md) | [Instruments A–Z](instrument_index.md)

Use short notes around MIDI 28–55 for a metallic attack above a steady bass. Compare the same phrase with [EBM Analog Bass](ebm_dw_ebm_analog_bass.md).

## Play the instrument

[Download EBM DW — FM Bass](../../examples/instruments/fm_bass.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Raise **FM Depth** to emphasise the attack. Change **Ratio** to alter the overtone spacing and **FM Decay** to shorten the bright part. Use **Tone** and **Drive** for colour, then set **Attack** and **Release** for clean gaps.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.003 |
| Release (s) | 0.02 to 1.5 | 0.06 |
| FM Depth | 0.05 to 8 | 2.8 |
| Ratio | 0.5 to 4 | 2 |
| FM Decay (s) | 0.02 to 0.6 | 0.09 |
| Tone (Hz) | 300 to 9000 | 4000 |
| Drive | 1 to 6 | 1.4 |

![EBM DW — FM Bass controls in Perform](../../screenshots/supplied/fm_bass_controls.png)

<!-- pagebreak -->

## Instrument graph

A fast envelope reduces the modulation index of Csound’s `foscili` as each note settles. A ladder filter and saturation shape the remaining bass tone.

![EBM DW — FM Bass signal path in Instrument Design](../../screenshots/supplied/fm_bass_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/bass.md) | [Previous](ebm_dw_ebm_analog_bass.md) | [Next](sequencer_bass.md) | [Instruments A–Z](instrument_index.md)
