# Granular Synthesis

**Navigation:** [Up](categories/pads.md) | [Previous](fm_pad.md) | [Next](lillian_frances_evolving_fm_pad.md) | [Instruments A–Z](instrument_index.md)

[Download Granular Synthesis](../../examples/instruments/Granular_Synthesis.orch.instrument.json). The instrument uses two instances of the native Csound opcode `grain3` to create overlapping streams of grains. Its 30 settings cover harmonic source shaping, grain
windows, density and duration, pitch and phase scatter, random distributions,
internal motion, filters, ADSR and stereo width. Pan and level use the rack mixer.
The controls are grouped into Source, Grains, Pitch, Grain Position, Motion,
Stereo, Filter and Envelope. Settings apply to new notes; held notes continue their initialized internal modulation.

Import and save the instrument in **Instrument Design**, then add it to a performance. Play a long note, raise the grain density, and play the note again to hear more grains overlap.

![Granular Synthesis controller groups](../../screenshots/granular_controller_groups.png)

## Instrument graph

Trace the two grain streams from the source tables to the filters. The envelope shapes each note, and the stereo controls spread the streams across the output.

![Granular Synthesis graph showing two grain streams and their output paths](../../screenshots/supplied/granular_synthesis_graph.png)

**Navigation:** [Up](categories/pads.md) | [Previous](fm_pad.md) | [Next](lillian_frances_evolving_fm_pad.md) | [Instruments A–Z](instrument_index.md)
