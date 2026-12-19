# Singer Node

**Navigation:** [Up](orchestron_nodes.md) | [Previous](sample_player_node.md) | [Next](editor_constructs.md)

The Orchestron virtual opcode `singer` plays a prepared solo vocal phrase from a Score. Find it in **oscillator**. Playback is experimental and requires a development session with prepared vocals. Playing a keyboard or adding ordinary notes will leave it silent. There is no lyric editor in this version.

## Route a phrase

Start with [Solo Singer](../supplied/solo_singer.md) or add one Singer to a Melody patch. Keep it outside If and Switch cases. Connect **Left** and **Right** to the stereo output, directly or through effects. Leave out Sample Player, MIDI Legato and nodes that need a triggering note or its release.

- **Gain (dB)** adjusts the prepared signal. The default of 0 dB keeps its original level.
- **Width** scales the stereo difference. Use 1 for the original width or 0 for mono. A centered mono voice stays centered.

Both inputs accept live controls. You can change the mix without preparing a new performance. Singer playback is unavailable in CSD exports.

**Navigation:** [Up](orchestron_nodes.md) | [Previous](sample_player_node.md) | [Next](editor_constructs.md)
