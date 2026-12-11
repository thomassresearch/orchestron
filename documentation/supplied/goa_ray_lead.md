# Goa Ray Lead

**Navigation:** [Up](categories/leads.md) | [Previous](gleissendes_licht.md) | [Next](../instrument_design/goa_trance_fm_lead.md) | [Instruments A–Z](instrument_index.md)

Use this bright, moving lead above a steady bass. Repeat a short motif, then hold its last note to hear the changing tone.

## Play the instrument

[Download Goa Ray Lead](../../examples/instruments/Goa_Ray_Lead.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Try the dry rack sound first. In a copy, lower the flanger feedback for a gentler sweep or reduce the FM layer to soften the attack. Use the main stereo pair for the full sound.

## Instrument graph

Saw and pulse waves combine with an FM oscillator. A high-pass filter and drive stage feed a resonant ladder filter. A slowly moving flanger adds the final sweep before panning.

![Goa Ray Lead signal path in Instrument Design](../../screenshots/supplied/goa_ray_lead_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/leads.md) | [Previous](gleissendes_licht.md) | [Next](../instrument_design/goa_trance_fm_lead.md) | [Instruments A–Z](instrument_index.md)
