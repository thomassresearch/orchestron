# Moog

**Navigation:** [Up](categories/leads.md) | [Previous](minimoog_monophonic.md) | [Next](categories/pads.md) | [Instruments A–Z](instrument_index.md)

Use this single-oscillator instrument to hear how a ladder filter shapes a held note. Try a low riff and then play it one octave higher.

## Play the instrument

[Download Moog](../../examples/instruments/Moog.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

Move the modulation wheel on **CC1** while playing. Listen for changes in the filter sweep and resonance. In the graph, trace the separate slow movement of the stereo pan.

## Instrument graph

A Csound `vco` oscillator feeds `moogladder`. An envelope, slow oscillators and the wheel change the filter response. The panner moves the result across stereo.

![Moog signal path in Instrument Design](../../screenshots/supplied/moog_graph.png)

See the [filter nodes](../instrument_design/supported_opcodes.md#filter) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/leads.md) | [Previous](minimoog_monophonic.md) | [Next](categories/pads.md) | [Instruments A–Z](instrument_index.md)
