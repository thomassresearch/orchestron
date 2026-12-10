# Gleissendes Licht

**Navigation:** [Up](categories/leads.md) | [Previous](pwm_lead.md) | [Next](goa_ray_lead.md) | [Instruments A–Z](instrument_index.md)

Play a line from C3 to C6 with alternating soft and hard attacks. Each fresh note starts a bright metallic ripple above a quieter, steady pitch.

## Play the instrument

[Download Gleissendes Licht](../../examples/instruments/Gleissendes_Licht.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

## Performance controls

Increase **Brilliance** until the upper harmonics stand out. **Motion** changes the ripple. Shorten **Release** for quick repeated notes or lengthen it to join a slower melody.

| Control | Range | Default |
| --- | --- | --- |
| Brilliance | 1.4 to 4.8 | 2.8 |
| Motion | 0 to 0.65 | 0.36 |
| Release (s) | 0.06 to 0.9 | 0.26 |

![Gleissendes Licht controls in Perform](../../screenshots/supplied/gleissendes_licht_controls.png)

<!-- pagebreak -->

## Instrument graph

A bright FM layer and a quieter oscillator meet before filtering and panning. The envelope and slow modulation change the FM spectrum while the lower tone anchors the note.

![Gleissendes Licht signal path in Instrument Design](../../screenshots/supplied/gleissendes_licht_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/leads.md) | [Previous](pwm_lead.md) | [Next](goa_ray_lead.md) | [Instruments A–Z](instrument_index.md)
