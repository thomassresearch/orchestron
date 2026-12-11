# Editor Constructs

**Navigation:** [Up](instrument_design.md) | [Previous](sample_player_node.md) | [Next](gen_table_editor.md)

Use an editor construct to describe a table or organize a graph. Orchestron turns the choices you make in the editor into Csound table definitions or conditional statements.

- Choose **GEN** when a node needs a table number. For example, draw a waveform and connect the table’s `ift` output to an oscillator.
- Choose **If** for two alternatives, such as a soft and a loud attack.
- Choose **Switch** for several alternatives, such as a different drum sound for each MIDI key. The Drumset starter shows how to arrange the cases.

<!-- manual-contents:start -->
- [GEN Table Editor](gen_table_editor.md)
- [If, Switch and Drumset](control_flow.md)
<!-- manual-contents:end -->

For a synthesizer or processor with its own signal inputs and outputs, browse [Orchestron Virtual Opcodes](orchestron_nodes.md).

**Navigation:** [Up](instrument_design.md) | [Previous](sample_player_node.md) | [Next](gen_table_editor.md)
