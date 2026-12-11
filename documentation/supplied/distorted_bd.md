# Distorted BD

**Navigation:** [Up](categories/drums.md) | [Previous](bass_drum.md) | [Next](roland_tr808.md) | [Instruments A–Z](instrument_index.md)

Choose this kick when you want a pitched drop and a rougher attack than [Bass Drum](bass_drum.md). Leave a little space after the hit so the downward sweep is audible.

## Play the instrument

[Download Distorted BD](../../examples/instruments/Distorted_BD.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Start with a low strip level. In a clone, shorten the pitch fall for a tighter click or reduce the noise before the shaping stage for a clearer drum tone.

## Instrument graph

Separate exponential curves lower the oscillator’s pitch, tone level and noise level. The oscillator and noise meet at Csound’s `tanh` waveshaper before the stereo pan.

![Distorted BD signal path in Instrument Design](../../screenshots/supplied/distorted_bd_graph.png)

See the [distortion nodes](../instrument_design/supported_opcodes.md#distortion) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/drums.md) | [Previous](bass_drum.md) | [Next](roland_tr808.md) | [Instruments A–Z](instrument_index.md)
