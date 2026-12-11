# Steel String Guitar — Polyphonic

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](../instrument_design/steel_string_waveguide.md) | [Next](lake_bamboo_flute.md) | [Instruments A–Z](instrument_index.md)

Use this guitar for chords and hand-timed strums. Import the [polyphonic guitar](../../examples/instruments/Steel_String_Guitar_Polyphonic.orch.instrument.json) in Instrument Design, save it and add it in Perform. Route its stereo output to Master. Each note starts its own Csound `wgpluck2` string. Compare a chord with a [single sliding phrase](legato_instruments.md).

Play a chord and shorten **Release** to hear how the notes die away when you lift your fingers. Each key starts its own string, so this version has no Slide control.

![Polyphonic guitar pluck, brightness, resonance, sustain and release controls](../../screenshots/supplied/steel_string_guitar_polyphonic_controls.png)

<!-- pagebreak -->

Follow each pluck through the string model and body resonances to the stereo output.

![Polyphonic guitar with a separate pluck for each note](../../screenshots/supplied/steel_string_guitar_polyphonic_graph.png)

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](../instrument_design/steel_string_waveguide.md) | [Next](lake_bamboo_flute.md) | [Instruments A–Z](instrument_index.md)
