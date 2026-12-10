# FM PAD

**Navigation:** [Up](categories/pads.md) | [Previous](enough.md) | [Next](granular_synthesis.md) | [Instruments A–Z](instrument_index.md)

Hold a low chord and move the modulation wheel slowly to change the brightness of the pad. Try this behind a sparse melody.

## Play the instrument

[Download FM PAD](../../examples/instruments/FM_PAD.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Send **MIDI CC1** on the instrument’s channel. Start low and increase it gradually. Listen for the FM harmonics to become more pronounced as the wheel rises.

## Instrument graph

The wheel changes the modulation index of Csound’s `foscili`. An oscillator and noise add variation to the FM voice. A separate envelope shapes the low-pass filter before panning.

![FM PAD signal path in Instrument Design](../../screenshots/supplied/fm_pad_graph.png)

Find the Csound FM oscillator `foscili` in the [oscillator reference](../instrument_design/supported_opcodes.md#oscillator).

**Navigation:** [Up](categories/pads.md) | [Previous](enough.md) | [Next](granular_synthesis.md) | [Instruments A–Z](instrument_index.md)
