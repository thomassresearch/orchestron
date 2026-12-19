# Orchestron Virtual Opcodes

**Navigation:** [Up](instrument_design.md) | [Previous](stk_instruments.md) | [Next](fm6_voice.md)

An **Orchestron virtual opcode** is a node provided by Orchestron. It can combine several operations behind one set of ports. Find it by its catalog name, add it to the graph and connect it like any other node.

For example, `fm_dx7` generates mono audio. The [Real DX7 instrument](../supplied/real_dx7.md) combines this node with MIDI inputs, a voice limit and a stereo output. To play that sound straight away, import the instrument.

## Choose a virtual opcode

Use the FM editors to design voices, `midi_legato` to connect notes in a phrase or `perf_controller` to expose a rack control. The remaining guides cover stereo processing, gate and pan signals, physical strings and one-shot samples.

<!-- manual-contents:start -->
- [FM6 Voice](fm6_voice.md)
- [DX7 Voice Editor](dx7_voice.md)
- [Monophonic Legato](midi_legato.md)
- [Performance Controller](performance_controls.md)
- [Granular Processing](granular_processing.md)
- [Swept Gate](swept_gate.md)
- [Waveguide String and Instance Noise](waveguide_string.md)
- [Sample Player Node](sample_player_node.md)
- [Singer Node](singer_node.md)
<!-- manual-contents:end -->

## Which FM editor should I use?

| Feature | [FM6 Voice](fm6_voice.md) | [DX7 Voice](dx7_voice.md) |
| --- | --- | --- |
| Catalog name | `fm6_voice` | `fm_dx7` |
| Example instrument | [Almost DX7](../supplied/almost_dx7.md) | [Real DX7](../supplied/real_dx7.md) |
| Operators | 6 | 6 |
| Algorithms | 8 | 32 |
| Operator envelopes | Attack, decay, sustain and release | Four rates and four levels |
| Yamaha DX7 SysEx import and export | No | Single voices and 32-program banks |

Choose **FM6** to explore how one operator shapes another with familiar ADSR controls. Choose **DX7** to edit a Yamaha program or work with the full set of 32 algorithms. Both editors include 32 starter sounds.

The catalog also includes shortcuts for constants, arithmetic and MIDI input. For function tables and conditional branches, see [Editor Constructs](editor_constructs.md).

**Navigation:** [Up](instrument_design.md) | [Previous](stk_instruments.md) | [Next](fm6_voice.md)
