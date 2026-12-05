"""Static MIDI inputs shared by patch discovery and automation routing."""

from backend.app.models.patch import PatchGraph, MidiInput


def midi_inputs(graph: PatchGraph) -> list[MidiInput]:
    from backend.app.services.compiler_orchestra import OrchestraEmitter

    nodes = {node.id: node for node in graph.nodes}
    wires = {}
    for edge in graph.connections:
        wires.setdefault((edge.to_node_id, edge.to_port_id), []).append(edge)
    formulas = graph.ui_layout.get("input_formulas") or {}
    result = []
    for node in graph.nodes:
        if node.opcode != "midictrl" or isinstance(formulas, dict) and f"{node.id}::inum" in formulas:
            continue
        edges = wires.get((node.id, "inum"), [])
        value = node.params.get("inum", 1)
        if edges:
            source = nodes.get(edges[0].from_node_id)
            if len(edges) != 1 or not source or source.opcode != "const_i" or edges[0].from_port_id != "iout":
                continue
            if isinstance(formulas, dict) and f"{source.id}::value" in formulas:
                continue
            value = source.params.get("value", 1)
        number = OrchestraEmitter._gen_number(value, default=None)
        if number is None or not 0 <= number <= 127 or int(number) != number:
            continue
        label = node.params.get("label")
        result.append(MidiInput(node_id=node.id, cc=int(number), label=label.strip() if isinstance(label, str) else ""))
    return result
