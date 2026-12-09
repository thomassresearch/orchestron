# Orchestron-Specific Building Blocks

**Navigation:** [Up](instrument_design.md) | [Previous](input_formula_assistant.md) | [Next](gen_table_editor.md)

Orchestron brings several operations together in a single node. For example, `midi_legato` keeps a phrase sounding as you move between keys, while `fm_dx7` opens a complete synthesizer editor. Use the names in these guides to find the nodes in the catalog.

## Choose a guide

Build a waveform with **GEN**, choose a sound with **If** or **Switch**, or add a knob with `perf_controller` to adjust a rack instrument in Perform. For connected notes with one continuous envelope, start with **Monophonic Legato**.

<!-- manual-contents:start -->
- [GEN Table Editor (GEN Meta-Opcode)](gen_table_editor.md)
- [FM6 Voice and Almost DX7](fm6_voice.md)
- [DX7 Voice Editor and Real DX7](dx7_voice.md)
- [If, Switch and Drumset](control_flow.md)
- [Monophonic Legato](midi_legato.md)
- [Defining Performance Controls](performance_controls.md)
<!-- manual-contents:end -->

## Which FM editor should I use?

| Feature | [FM6 Voice](fm6_voice.md) | [DX7 Voice](dx7_voice.md) |
| --- | --- | --- |
| Catalog name | `fm6_voice` | `fm_dx7` |
| Example instrument | Almost DX7 | Real DX7 |
| Operators | 6 | 6 |
| Algorithms | 8 | 32 |
| Operator envelopes | Attack, decay, sustain and release | Four rates and four levels |
| Yamaha DX7 SysEx import | No | Yes |

Choose **FM6** to explore how one operator shapes another with familiar ADSR controls. Choose **DX7** to edit a Yamaha program or work with the full set of 32 algorithms. Both editors include 32 starter sounds.

For other Orchestron nodes, including [Sample Player](../performance/sample_player.md) and [Granular Clouds](granular_clouds.md), follow the links in the [reference](supported_opcodes.md).

**Navigation:** [Up](instrument_design.md) | [Previous](input_formula_assistant.md) | [Next](gen_table_editor.md)
