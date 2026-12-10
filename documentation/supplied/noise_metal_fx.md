# EBM DW — Noise Metal FX

**Navigation:** [Up](categories/sound_fx.md) | [Previous](chakra_vowel_talker.md) | [Next](event_horizon_riser.md) | [Instruments A–Z](instrument_index.md)

Hold a low key for a mechanical sweep under a transition. Move to another key to change the pitched metal layer against the noise.

## Play the instrument

[Download EBM DW — Noise Metal FX](../../examples/instruments/noise_metal_fx.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Change **Metal Blend** to separate the pitched and noisy layers. **Color** centres the filter sweep. Set **Sweep Depth** for its extent and **Motion Rate** for its speed. Use **Attack**, **Release** and **Space** to fade the texture around the next section.

| Control | Range | Default |
| --- | --- | --- |
| Attack (s) | 0.001 to 4 | 0.8 |
| Release (s) | 0.02 to 8 | 3 |
| Metal Blend | 0 to 1 | 0.4 |
| Color (Hz) | 200 to 7000 | 1700 |
| Sweep Depth | 0 to 1 | 0.6 |
| Motion Rate (Hz) | 0.02 to 2 | 0.15 |
| Space | 0 to 0.75 | 0.4 |

![EBM DW — Noise Metal FX controls in Perform](../../screenshots/supplied/noise_metal_fx_controls.png)

<!-- pagebreak -->

## Instrument graph

Noise and an FM oscillator feed a slowly moving ladder filter. A high-pass stage clears the low end. Filtered echoes and reverb spread the texture across stereo.

![EBM DW — Noise Metal FX signal path in Instrument Design](../../screenshots/supplied/noise_metal_fx_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/sound_fx.md) | [Previous](chakra_vowel_talker.md) | [Next](event_horizon_riser.md) | [Instruments A–Z](instrument_index.md)
