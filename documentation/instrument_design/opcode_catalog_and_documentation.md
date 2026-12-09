# Using the Opcode Catalog

**Navigation:** [Up](instrument_design.md) | [Previous](patch_toolbar_and_tabs.md) | [Next](graph_editor.md)

The **Opcode Catalog** lists the building blocks you can add to an instrument. When you place a building block on the graph, it becomes a **node**. Connect nodes to pass signals from one to another.

## What is an opcode?

An opcode performs one operation in a graph. For example, a filter takes a signal and changes its tone. An **instrument** is the complete graph you save in Instrument Design and add to the rack in Perform. An **effect instrument** receives audio from another source and processes it.

| What you add to the graph | Example | What it does |
| --- | --- | --- |
| [Native Csound opcode](csound_opcodes.md) | `pareq` | Adjusts one frequency band. |
| [Csound opcode variant](csound_opcodes.md#catalog-names-and-csound-names) | `samphold_a` | Selects the audio form of `samphold`. |
| [Csound plugin opcode](stk_instruments.md) | `STKPlucked` | Uses the STK plugin to model a plucked string. |
| [Orchestron virtual opcode](orchestron_nodes.md) | `fm_dx7` | Plays a six-operator FM voice. |
| [Editor construct](editor_constructs.md) | **Switch** | Chooses which part of the graph will play. |

For example, add **pareq** to design your own filter. To use a complete seven-band stereo effect, import [Parametric Equalizer](parametric_equalizer.md). Its graph contains fourteen `pareq` nodes, one per band on each channel.

Categories group nodes by function. **fm** contains both Csound’s `fmbell` and Orchestron’s `fm_dx7`. The **Origin** column in the [Opcode and Building Block Reference](supported_opcodes.md) identifies the source of each building block. Browse [Supplied Instruments and Effects](../supplied/supplied.md) for complete graphs.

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
