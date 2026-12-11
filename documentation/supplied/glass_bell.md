# EBM DW — Glass Bell

**Navigation:** [Up](categories/plucks.md) | [Previous](alloy_sequence_voice.md) | [Next](industrial_stab.md) | [Instruments A–Z](instrument_index.md)

Play isolated notes around MIDI 48–88 for a cold bell with a dark trail. Let the last note fade before repeating the phrase.

## Play the instrument

[Download EBM DW — Glass Bell](../../examples/instruments/glass_bell.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Compare **Ratio** at 2 and 2.414 for a purer or more metallic ring. **FM Depth** sets the intensity of the strike. **Decay** softens the held note and **Release** sets the fade after key-up. Adjust **Attack**, **Tone** and **Space** for distance.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 0.5 | 0.003 |
| Release (s) | 0.02 to 4 | 1.5 |
| Ratio | 1 to 5 | 2.414 |
| FM Depth | 0.05 to 6 | 1.8 |
| Decay (s) | 0.3 to 5 | 2.5 |
| Tone (Hz) | 800 to 12000 | 6500 |
| Space | 0 to 0.7 | 0.25 |

![EBM DW — Glass Bell controls in Perform](../../screenshots/supplied/glass_bell_controls.png)

<!-- pagebreak -->

## Instrument graph

An FM oscillator produces partials that fall between the normal harmonics of the played note. The modulation fades, then filtering, quiet echoes and reverb darken the tail.

![EBM DW — Glass Bell signal path in Instrument Design](../../screenshots/supplied/glass_bell_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/plucks.md) | [Previous](alloy_sequence_voice.md) | [Next](industrial_stab.md) | [Instruments A–Z](instrument_index.md)
