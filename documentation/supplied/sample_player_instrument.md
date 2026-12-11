# Sample Player

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](categories/samplers_templates.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)

Use your own recordings to build a playable keyboard or drum kit. Import the [Sample Player instrument](../../examples/instruments/Sample_Player.orch.instrument.json) in Instrument Design and save it. Add it to the rack, route its stereo output to Master and [assign samples in Perform](../performance/sample_player.md). Each rack instance has its own note map.

Open **Samples** and assign a recording to a key. Play that key, then try an unassigned one to hear the difference.

![Sample Player note assignments and preview controls](../../screenshots/perform-workspace-mix-samples.png)

The [Sample Player virtual opcode](../instrument_design/sample_player_node.md) sends both channels of the selected recording straight to Stereo Output.

![Sample Player node wired to the left and right outputs](../../screenshots/supplied/sample_player_graph.png)

**Navigation:** [Up](categories/samplers_templates.md) | [Previous](categories/samplers_templates.md) | [Next](basic_adsr_midi_instrument.md) | [Instruments A–Z](instrument_index.md)
