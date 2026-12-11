# Psychedelic Bleep

**Navigation:** [Up](categories/sound_fx.md) | [Previous](orbit_fm_bleeps.md) | [Next](categories/samplers_templates.md) | [Instruments A–Z](instrument_index.md)

Use this unpredictable bleep for small fills between longer phrases. Repeat a single key to hear the filter and stereo position change independently of the tune.

## Play the instrument

[Download Psychedelic Bleep](../../examples/instruments/Psychdelic_Bleep.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**. Look for **Psychdelic Bleep** in the rack.

For less abrupt changes, lengthen the smoothing time in a copy of the graph. Compare the result with [Bleep](bleep.md), which pans with a regular oscillation.

## Instrument graph

Csound’s `randomh` holds each new value briefly. One path passes through `portk` before moving the resonant filter. Another changes the stereo pan. The pitched source is a `vco2` oscillator.

![Psychedelic Bleep signal path in Instrument Design](../../screenshots/supplied/psychdelic_bleep_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/sound_fx.md) | [Previous](orbit_fm_bleeps.md) | [Next](categories/samplers_templates.md) | [Instruments A–Z](instrument_index.md)
