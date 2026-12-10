# FM Organ

**Navigation:** [Up](categories/keys.md) | [Previous](almost_dx7.md) | [Next](jazz_trio_mellow_grand.md) | [Instruments A–Z](instrument_index.md)

Use sustained chords for an organ part. Hold a chord long enough to hear the stereo movement, then compare it with clipped offbeats.

## Play the instrument

[Download FM Organ](../../examples/instruments/FM_Organ.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

For a steadier position, reduce the depth of the low-frequency oscillator feeding the panner. For a slower sweep, lower its frequency. Audition the same voicing after each change.

## Instrument graph

The Csound `fmb3` organ model receives the key pitch and shaped amplitude. The slow oscillator controls the position of the organ across the stereo field.

![FM Organ signal path in Instrument Design](../../screenshots/supplied/fm_organ_graph.png)

See the [FM nodes](../instrument_design/supported_opcodes.md#fm) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/keys.md) | [Previous](almost_dx7.md) | [Next](jazz_trio_mellow_grand.md) | [Instruments A–Z](instrument_index.md)
