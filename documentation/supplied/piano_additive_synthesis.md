# Piano Additive Synthesis

**Navigation:** [Up](categories/keys.md) | [Previous](piano_prepiano.md) | [Next](real_dx7.md) | [Instruments A–Z](instrument_index.md)

Play the same phrase softly and firmly in the bass, middle and treble. Listen for the attack and ringing harmonics to change with both register and touch.

## Play the instrument

[Download Piano Additive Synthesis](../../examples/instruments/Piano_Additive_Synthesis.orch.instrument.zip) and import the complete ZIP, including its assets, in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Start with **Hammer hardness** and **Hammer strength** for the attack. **Hammer mass** and **Strike position** change its colour. Adjust **String decay** and **Damper release** separately by holding and releasing a chord. Use **String detune** for beating, **String stiffness** for the overtone spacing and **High-frequency loss** for a darker tail. Set **Output** last.

| Control | Range | Default |
| --- | --- | --- |
| Damper release (s) | 0.05 to 1.5 | 0.25 |
| String decay (s) | 0.5 to 8 | 4 |
| String detune (cents) | 0 to 10 | 4 |
| String stiffness | 0.25 to 2 | 1 |
| High-frequency loss | 0.0001 to 0.01 | 0.002 |
| Hammer mass | 0.5 to 2 | 1 |
| Hammer hardness (Hz) | 2000 to 6000 | 3500 |
| Strike position | 0.08 to 0.2 | 0.09 |
| Hammer strength | 10 to 40 | 30 |
| Output (dB) | -18 to 0 | -3 |

![Piano Additive Synthesis controls in Perform](../../screenshots/supplied/piano_additive_synthesis_controls.png)

<!-- pagebreak -->

## Instrument graph

Csound’s [prepiano](../instrument_design/physical_modeling.md) models the strings. Orchestron’s [If block](../instrument_design/control_flow.md) selects harmonic profiles by register and velocity. Csound’s [adsyn](../instrument_design/oscillators_and_resynthesis.md) adds those partials to the model. The ZIP supplies the analysis files.

![Piano Additive Synthesis signal path in Instrument Design](../../screenshots/supplied/piano_additive_synthesis_graph.png)

To explore one register, open the graph in **Instrument Design**, choose **Fit** and zoom in on one branch. Follow its `adsyn` output back to the mix with the modelled strings.

**Navigation:** [Up](categories/keys.md) | [Previous](piano_prepiano.md) | [Next](real_dx7.md) | [Instruments A–Z](instrument_index.md)
