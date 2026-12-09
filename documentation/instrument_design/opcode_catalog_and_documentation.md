# Using the Opcode Catalog

**Navigation:** [Up](instrument_design.md) | [Previous](patch_toolbar_and_tabs.md) | [Next](graph_editor.md)

The **Opcode Catalog** lists the building blocks you can add to an instrument. When you place a building block on the graph, it becomes a **node**. Connect nodes to pass signals from one to another.

## What is an opcode?

A Csound opcode performs an operation such as generating a tone (`oscili`) or filtering a signal (`atone`). Orchestron also offers its own nodes in the same catalog. You can find, place and connect both kinds the same way.

| What you find | Examples | Where to learn more |
| --- | --- | --- |
| Csound opcodes | `oscili`, `madsr`, `atone` | [Working with Csound Opcodes](csound_opcodes.md) |
| Orchestron instruments and controls | `fm_dx7`, `midi_legato`, `perf_controller` | [Orchestron-Specific Building Blocks](orchestron_nodes.md) |
| Orchestron graph tools | GEN, If, Switch | [Table editor](gen_table_editor.md) and [control flow](control_flow.md) |
| Csound plugin opcodes | `STKPlucked`, `STKShakers` | [STK requirements](stk_instruments.md) |

Categories describe what a node does. For example, **fm** includes both Csound's `fmbell` and Orchestron's `fm_dx7`. Check **Origin** in the [Opcode and Building Block Reference](supported_opcodes.md) to see which is which.

## Find a node

Search by name, category, description or tag. Try `highpass` if you know what you want to do, or `atone` if you know the opcode name. Each row shows an icon, name and category. The category also helps you recognize related nodes by colour on the graph.

On narrower screens, choose **Add opcode** above the graph to open the catalog.

![Opcode catalog open beside a patch on a laptop](../../screenshots/instrument-design-catalog-drawer.jpg)

## Add a node to the graph

- **Click** a result to add it, then move the node into place.
- **Drag** a result to a specific position. The canvas highlights when you can drop the node.
- **Use the keyboard** in the compact catalog. Press the up or down arrow to highlight a result, Enter to add it, or Tab to reach its help button. Escape returns to the graph toolbar.

## Choose the right help

| If you want to… | Open… |
| --- | --- |
| Learn how to search and add nodes | **?** in the catalog heading |
| Check a node's purpose, syntax, ports, signal types and defaults | **?** on the result or graph node |
| Read the linked reference | **Open Csound Reference** in the node help, when available |

For an Orchestron node, the reference button may lead to a related Csound concept or an Orchestron guide. For example, `midi_legato` handles a whole phrase. See [Monophonic Legato](midi_legato.md) for its wiring and behaviour.

<p align="center">
  <img src="../../screenshots/integrated_help_pages_opcodes.png" alt="Integrated opcode documentation modal" width="1000" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Integrated opcode documentation modal opened from a graph node.</em></p>

Help follows the [interface language](../configuration/gui_language_and_integrated_help.md). English, German, French and Spanish are available.

## Where to go next

Continue to the [Graph Editor](graph_editor.md) to connect your nodes and set input values. For a complete list of names, signal rates and guides, see the [Opcode and Building Block Reference](supported_opcodes.md).

**Navigation:** [Up](instrument_design.md) | [Previous](patch_toolbar_and_tabs.md) | [Next](graph_editor.md)
