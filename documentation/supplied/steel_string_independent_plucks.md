# Steel String Guitar — Independent Plucks

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](e_guitar_warm_electric.md) | [Next](legato_instruments.md) | [Instruments A–Z](instrument_index.md)

For a duet, import [Steel String Guitar — Independent Plucks](../../examples/instruments/Steel_String_Guitar_Independent_Plucks.orch.instrument.json) or the complete [Sunlit Strings performance](../../examples/performances/Sunlit_Strings_Independent_Plucks.orch.json). Each rack assignment generates its own pick noise and a new string seed on every note. The same notes played from an engine restart reproduce the same attacks. With **Parallel playback** enabled, the two guitars can use separate workers while sharing the reverb.

Save the instrument in Instrument Design, then add two instances in Perform and route their outputs to Master. Compare the [Physical Model controls](../instrument_design/steel_string_waveguide.md#playing-controls) on the same phrase.

Play the same note several times and raise **Natural variation** to compare the attacks. The controls match the Physical Model, so you can start with the same settings on both guitars.

![Independent Plucks controls including Natural variation](../../screenshots/supplied/steel_string_guitar_independent_plucks_controls.png)

<!-- pagebreak -->

In this version, follow the noise and note seed from [Instance Noise](../instrument_design/waveguide_string.md#vary-repeated-plucks) to the pluck and string model. The body resonances then shape the stereo output.

![Independent Plucks graph showing the noise source and string model](../../screenshots/supplied/steel_string_guitar_independent_plucks_graph.png)

**Navigation:** [Up](categories/guitars_winds.md) | [Previous](e_guitar_warm_electric.md) | [Next](legato_instruments.md) | [Instruments A–Z](instrument_index.md)
