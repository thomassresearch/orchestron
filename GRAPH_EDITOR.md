# Graph editor

Instrument Design edits a serializable patch. Rete.js displays the nodes, positions
and typed sockets. The backend validates the graph independently when compiling.
The [editor guide](documentation/instrument_design/graph_editor.md) covers canvas
navigation, selection, wiring and stereo groups.

## Graph and compiler contracts

- `graph.nodes` and `graph.connections` hold the topology. Node parameters hold
  stored input values. Stable node and port IDs identify endpoints across saves,
  edits and native exports. The [patch model](backend/app/models/patch.py) defines
  these fields, the audio interface, branch ownership and layout metadata.
- The compiler validates endpoints, required inputs and signal types. It accepts
  matching rates, init-to-control promotion and the extra rates declared by each
  destination port. Root and case graphs must sort topologically. Every compiled
  patch needs at least one direct output (`outs`) or named outlet (`outleta`).
  Templates can be saved with incomplete graphs. See the [graph compiler](backend/app/services/compiler_graph.py).
- Stereo blocks group ordinary `inleta` or `outleta` nodes. Preserve member IDs,
  exact channel names, connections, stored inputs and formulas during grouping or
  conversion. `outs` sends audio directly. See [effects and routing](EFFECT_INSTRUMENTS.md).
- If/Switch instruments select one case per note. Schema v2 stores membership
  and result boundaries in `graph.control_flow`. Moving members across a boundary
  validates their connections and formula bindings together. See the
  [control-flow format](specifications/manual-reference/control_flow.md#patchapi-format).

## Input values and formulas

Open **ƒx** beside an input, double-click its socket or press Enter on the focused
socket. For ordinary numeric inputs, resolution follows this order.

1. A saved expression in `graph.ui_layout.input_formulas`.
2. Connected signals. Multiple distinct sources default to a sum in connection order.
3. A stored node parameter, then the catalog default.
4. An unset required input produces a compile diagnostic.

A formula can use zero, one or several connections. Each entry is keyed by
`<to_node_id>::<to_port_id>` and contains an `expression` and an `inputs` list
binding tokens such as `in1` to `from_node_id` and `from_port_id`. Operators and pure functions follow the
[formula grammar](backend/app/services/formula_language.py). I/K conditions can select audio
branches. Infer rates from referenced bindings after resolving live controller modes.
Keep the standalone CLI copies of the grammar in sync with the backend.
For example, `in1 * 0.8 + in2 * 0.2` mixes two
sources using their saved identities.

Saving an unconnected finite numeric literal stores the parameter directly. Reset
removes both stored layers and keeps the wires. String and literal-only inputs
have dedicated editing rules. In particular, `zfilter2.icoeffs` consumes an
ordered coefficient list. See the [input assistant](documentation/instrument_design/input_formula_assistant.md),
[frontend formula handling](frontend/src/lib/graphFormula.ts) and
[compiler expression parser](backend/app/services/compiler_formula.py).
