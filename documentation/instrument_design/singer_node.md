# Singer Node

**Navigation:** [Up](orchestron_nodes.md) | [Previous](sample_player_node.md) | [Next](editor_constructs.md)

The Orchestron virtual opcode `singer` plays a prepared solo or [choir phrase](../performance/score_sequencers.md#prepare-a-choir) from a Score. Find it in **oscillator**. A direct assignment reveals [Vocals in Score](../performance/score_sequencers.md#sing-a-melody). Add notes and assign syllables there. Individual MIDI keys stay silent.

## Route a phrase

Start with [Solo Singer](../supplied/solo_singer.md) or add one Singer to a Melody patch. Keep it outside If and Switch cases. Connect **Left** and **Right** to the stereo output, directly or through effects. Leave out Sample Player, MIDI Legato and nodes that need a triggering note or its release.

- **Gain (dB)** adjusts the prepared signal. The default of 0 dB keeps its original level.
- **Width** scales the stereo difference. Use 1 for the original width or 0 for mono. The live rack control **Stereo width** multiplies this input. A centered mono voice stays centered.

Both inputs accept live controls. You can change the mix without preparing a new performance. Singer playback is unavailable in CSD exports.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](sample_player_node.md) | [Next](editor_constructs.md)
