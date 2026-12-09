# Sample Player Node

**Navigation:** [Up](orchestron_nodes.md) | [Previous](waveguide_string.md) | [Next](editor_constructs.md)

Use the Orchestron virtual opcode `sample_player` in **oscillator** to play a recording for each MIDI key. The node has no input sockets. The incoming note selects the sample assigned to that exact key on the rack instance. Unassigned keys are silent.

## Wire a sampler

1. Add one `sample_player` node to the main graph of a MIDI instrument. Keep it outside If and Switch cases. Use it separately from `midi_legato`.
2. Connect **Left** and **Right** to the corresponding stereo outputs. To process each hit, put filters or gain controls between the node and the outputs.
3. Save the graph, add it to the rack and [assign samples in Perform](../performance/sample_player.md#assign-and-hear-a-sample).

The graph defines the signal path. Each rack instance keeps its own sample map, so two instances can play different recordings from the same key. A normal note release lets a one-shot finish.

For an instrument with both outputs wired, import the [supplied Sample Player](../../examples/instruments/Sample_Player.orch.instrument.json).

**Navigation:** [Up](orchestron_nodes.md) | [Previous](waveguide_string.md) | [Next](editor_constructs.md)
