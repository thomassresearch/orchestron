# Working with Csound Opcodes

**Navigation:** [Up](instrument_design.md) | [Previous](performance_controls.md) | [Next](timing_and_comparisons.md)

These examples show how to wire selected Csound opcodes in Orchestron. Start with the sound or behaviour you want. For a complete list of supported nodes, see the [Opcode and Building Block Reference](supported_opcodes.md).

## Choose a task

Sample a changing signal, remove low frequencies, make room for a kick drum, create a continuously rising tone or model an acoustic instrument. The STK instruments require an additional plugin and sound files.

<!-- manual-contents:start -->
- [Timing, Triggers and Signal Comparisons](timing_and_comparisons.md)
- [Filters and Equalization](filters_and_equalization.md)
- [Dynamics and Compression](dynamics_and_compression.md)
- [Oscillators and Additive Resynthesis](oscillators_and_resynthesis.md)
- [Physical Modeling](physical_modeling.md)
- [STK Instruments](stk_instruments.md)
<!-- manual-contents:end -->

## Read the examples

The letters on ports tell you when a value can change. An **i** input takes a value at initialization, **k** follows control updates and **a** carries individual audio samples. Open **?** on the node to check the rates it accepts.

A prefilled required input gives you a starting value in Orchestron. Leaving an optional input unset usually lets Csound supply its default. When an example produces mono audio, connect it to both inputs of `outs` to hear it in the centre.

**Navigation:** [Up](instrument_design.md) | [Previous](performance_controls.md) | [Next](timing_and_comparisons.md)
