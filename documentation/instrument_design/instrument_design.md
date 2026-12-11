# Instrument Design

**Navigation:** [Up](../user_documentation.md) | [Previous](../getting_started.md) | [Next](patch_toolbar_and_tabs.md)

This chapter covers the complete **Instrument Design** workflow on the `Instrument Design` page.

You can start with a built-in instrument even when your library is empty. If you are new to the app, complete [Getting Started](../getting_started.md) first.

To play a complete sound or process a mixer channel, start with [Working with Supplied Instruments and Effects](../supplied_workflows.md). To build your own, choose nodes from the catalog.

Create or load an instrument, connect its graph, compile and audition it, then save it. The following guides explain each step and the more advanced authoring tools.

## Chapter Contents

<!-- manual-contents:start -->
- [Patch Toolbar and Instrument Tabs](patch_toolbar_and_tabs.md)
- [Using the Opcode Catalog](opcode_catalog_and_documentation.md)
- [Graph Editor](graph_editor.md)
- [Input Formula Assistant](input_formula_assistant.md)
- [Working with Native Csound Opcodes](csound_opcodes.md)
- [STK Plugin Opcodes](stk_instruments.md)
- [Orchestron Virtual Opcodes](orchestron_nodes.md)
- [Editor Constructs](editor_constructs.md)
- [Runtime Panel and Compilation Workflow](runtime_panel_and_compilation.md)
- [Instrument Import / Export and CSD Export](instrument_import_export.md)
- [Opcode and Building Block Reference](supported_opcodes.md)
<!-- manual-contents:end -->

## What You Can Do Here

- Build instruments visually from Csound opcodes and Orchestron nodes using the graph editor.
- Maintain multiple instrument tabs (parallel drafts or different patches).
- Use localized integrated help and opcode-level documentation without leaving the app.
- Choose built-in instrument, effect and output starters and define grouped stereo audio interfaces.
- Compile the current graph, inspect generated ORC, and audition drafts in isolation with compact performance controls and a mini keyboard.
- Define advanced input-combine formulas when multiple signals feed the same input.
- Use the [GEN Table Editor](gen_table_editor.md) to create Csound function tables, including `GEN01` audio-file tables and `GENpadsynth`.
- Export instruments as Orchestron bundle files and as `.csd`.

<p align="center">
  <img src="../../screenshots/instrument_toolbar_current.jpg" alt="Instrument Design page overview" width="1100" style="max-width: 100%; height: auto;" />
</p>
<p align="center"><em>Instrument Design with the First Sound starter. The starter opens with the full signal path in view. Audition, Compile and Save stay together above the graph. Choose Show Runtime to inspect compilation output.</em></p>

## Recommended Workflow

1. Create or load a patch in the patch toolbar.
2. Add opcodes from the catalog (click or drag-and-drop).
3. Connect signals and set constant values.
4. If needed, define an Input Formula on a socket with multiple inputs.
5. Compile and inspect the runtime panel output.
6. Save the patch.
7. Export a `.csd` or an Orchestron instrument bundle.

## Important Behavior

- The graph header shows whether the current draft has compiled and whether its contents match the library copy.
- Runtime starts collapsed to give more graph space; open it with `Show runtime`. Open **Patch details** to edit metadata. Closing it gives the space back to the graph. Both choices survive view switches until browser reload.
- Saving a normal patch performs compile validation first; a failing compile prevents a bad save.
- Saving a patch marked `Template?` skips compile validation so incomplete starter graphs can be stored and reused. Template patches remain loadable in Instrument Design but are not selectable as Perform rack instruments.

**Navigation:** [Up](../user_documentation.md) | [Previous](../getting_started.md) | [Next](patch_toolbar_and_tabs.md)
