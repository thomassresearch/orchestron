# PAD with VCOs and LFOs

**Navigation:** [Up](categories/pads.md) | [Previous](logan.md) | [Next](synth_pad.md) | [Instruments A–Z](instrument_index.md)

Hold a chord and listen to the left and right sides change at different speeds. Use open intervals when a dense chord makes the motion hard to hear.

## Play the instrument

[Download PAD with VCOs and LFOs](../../examples/instruments/PAD_with_VCOs_and_LFOs.orch.instrument.json) and import the file in **Instrument Design → File → Import**. Save the instrument. With the engine stopped, add it in **Perform → Mix → Rack** and route its stereo output to **Master**.

For slower movement, lower one of the LFO rates in a copy. Change one side first and listen in stereo before matching the other channel.

## Instrument graph

Two Csound `vco2` voices have moving pulse widths. Each passes through a variable comb filter and a low-pass filter. Separate slow oscillators move cutoff and resonance on each side.

![PAD with VCOs and LFOs signal path in Instrument Design](../../screenshots/supplied/pad_with_vcos_and_lfos_graph.png)

See the [delay nodes](../instrument_design/supported_opcodes.md#delay) in the Opcode and Building Block Reference.

**Navigation:** [Up](categories/pads.md) | [Previous](logan.md) | [Next](synth_pad.md) | [Instruments A–Z](instrument_index.md)
