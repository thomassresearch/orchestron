"""Resolve named and direct audio ports without guessing ambiguous stereo pairs."""

from typing import Any


def graph_nodes(graph: dict[str, Any]) -> list[dict[str, Any]]:
    nodes = graph.get("nodes")
    if not isinstance(nodes, list):
        raise ValueError("Patch graph has no valid nodes list.")
    return [node for node in nodes if isinstance(node, dict)]


def graph_connections(graph: dict[str, Any]) -> list[dict[str, Any]]:
    connections = graph.get("connections")
    if not isinstance(connections, list):
        raise ValueError("Patch graph has no valid connections list.")
    return [connection for connection in connections if isinstance(connection, dict)]


def graph_audio_port_names(graph: dict[str, Any], *, opcode: str) -> list[str]:
    names: set[str] = set()
    nodes = graph_nodes(graph)
    nodes_by_id = {str(node.get("id")): node for node in nodes if isinstance(node.get("id"), str)}
    connections_by_target: dict[str, list[tuple[str, str]]] = {}
    for connection in graph_connections(graph):
        if connection.get("to_port_id") != "sname":
            continue
        to_node_id = connection.get("to_node_id")
        from_node_id = connection.get("from_node_id")
        from_port_id = connection.get("from_port_id")
        if isinstance(to_node_id, str) and isinstance(from_node_id, str) and isinstance(from_port_id, str):
            connections_by_target.setdefault(to_node_id, []).append((from_node_id, from_port_id))

    for node in nodes:
        if node.get("opcode") != opcode:
            continue
        node_id = node.get("id")
        if not isinstance(node_id, str):
            continue

        connected_names: set[str] = set()
        for source_node_id, source_port_id in connections_by_target.get(node_id, []):
            source_node = nodes_by_id.get(source_node_id)
            if source_port_id == "sout" and source_node and source_node.get("opcode") == "const_s":
                params = source_node.get("params") if isinstance(source_node.get("params"), dict) else {}
                raw_value = params.get("value")
                if isinstance(raw_value, str) and raw_value.strip():
                    connected_names.add(raw_value.strip())

        if connected_names:
            names.update(connected_names)
            continue

        if node_id in connections_by_target:
            continue

        params = node.get("params") if isinstance(node.get("params"), dict) else {}
        raw_name = params.get("sname")
        if isinstance(raw_name, str) and raw_name.strip():
            names.add(raw_name.strip())
    return sorted(names)


def patch_audio_port_names(patch: dict[str, Any], *, opcode: str) -> list[str]:
    list_key = "audio_inlet_names" if opcode == "inleta" else "audio_outlet_names"
    listed = patch.get(list_key)
    if isinstance(listed, list):
        return sorted({str(value).strip() for value in listed if isinstance(value, str) and value.strip()})
    graph = patch.get("graph")
    if isinstance(graph, dict):
        return graph_audio_port_names(graph, opcode=opcode)
    return []


def patch_output_ports(patch: dict[str, Any]) -> list[str]:
    ports = patch_audio_port_names(patch, opcode="outleta")
    if patch.get("has_direct_output") or any(
        node.get("opcode") == "outs" for node in patch.get("graph", {}).get("nodes", [])
    ):
        ports = [*ports, "$direct.left", "$direct.right"]
    return list(dict.fromkeys(ports))


def stereo_ports(patch: dict[str, Any], *, direction: str) -> list[str] | None:
    ports = patch_output_ports(patch) if direction == "output" else patch_audio_port_names(patch, opcode="inleta")
    interface = patch.get("audio_interface") or patch.get("graph", {}).get("audio_interface") or {}
    selected = interface.get("mainOutput" if direction == "output" else "mainInput")
    if selected:
        group = next((g for g in interface.get("groups", []) if g.get("id") == selected and g.get("direction") == direction), {})
        members = group.get("ports", [])
        if group.get("layout", "stereo") == "stereo" and len(members) == 2 and all(p in ports for p in members):
            return members
    else:
        lower = {p.lower(): p for p in ports}
        dry = ["dryl", "dryr"]
        if direction == "output" and all(p in lower for p in dry):
            return [lower[p] for p in dry]
        pairs = [pair for pair in (("left", "right"), ("l", "r"), ("$direct.left", "$direct.right"))
                 if all(p in lower for p in pair)]
        if len(pairs) == 1:
            return [lower[p] for p in pairs[0]]
    return None
