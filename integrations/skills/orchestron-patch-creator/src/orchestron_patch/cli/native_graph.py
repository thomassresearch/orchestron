"""Lossless native instrument input and revision-bound change previews."""

from copy import deepcopy
from hashlib import sha256
import json
from typing import get_args

from .errors import PatchCliError
from .instrument_type import InstrumentType, infer_instrument_type


PATCH_FIELDS = ("name", "description", "schema_version", "graph", "is_template", "always_on", "instrument_type")
ALIASES = {"instrumentType": "instrument_type", "isTemplate": "is_template", "alwaysOn": "always_on"}
READ_ONLY = {"sourcePatchId", "id", "created_at", "updated_at", "midi_inputs", "performance_controllers"}
GRAPH_FIELDS = {"nodes", "connections", "ui_layout", "audio_interface", "control_flow", "engine_config"}
EDGE_FIELDS = {"from_node_id", "from_port_id", "to_node_id", "to_port_id"}


def exact_fields(value, allowed, path):
    if not isinstance(value, dict):
        raise PatchCliError("invalid_field", f"{path} must be an object.", path=path)
    unknown = set(value) - set(allowed)
    if unknown:
        raise PatchCliError("unknown_field", f"Unknown fields in {path}: {', '.join(sorted(map(str, unknown)))}.", path=path)


def check_metadata(patch):
    for key, limit in (("name", 128), ("description", 2048)):
        value = patch.get(key, "")
        if not isinstance(value, str) or len(value) > limit or (key == "name" and not value.strip()):
            raise PatchCliError("invalid_field", f"Supply a valid {key} of at most {limit} characters.", path=key)
    for key in ("is_template", "always_on"):
        if key in patch and type(patch[key]) is not bool:
            raise PatchCliError("invalid_field", f"{key} must be a boolean.", path=key)
    version = patch.get("schema_version", 1)
    if type(version) is not int or version not in (1, 2):
        raise PatchCliError("invalid_schema", "Supported graph versions are 1 and 2.", path="schema_version")
    kind = patch.get("instrument_type")
    if "instrument_type" in patch and kind not in get_args(InstrumentType):
        raise PatchCliError("invalid_instrument_type", "Unknown instrument type.", path="instrument_type")
    if kind and "always_on" in patch and (kind == "continuous") != patch["always_on"]:
        raise PatchCliError("invalid_activation", "Only Continuous instruments use always-on activation.")


def editable_patch(patch):
    return {key: patch[key] for key in PATCH_FIELDS if key in patch}


def check_graph_structure(graph):
    exact_fields(graph, GRAPH_FIELDS, "graph")
    nodes = graph.get("nodes")
    edges = graph.get("connections")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise PatchCliError("invalid_graph", "Provide graph.nodes and graph.connections arrays.")
    ids = set()
    for i, node in enumerate(nodes):
        path = f"graph.nodes[{i}]"
        exact_fields(node, {"id", "position", "opcode", "params"}, path)
        if not all(isinstance(node.get(k), str) and node[k].strip() for k in ("id", "opcode")):
            raise PatchCliError("invalid_graph", "Each node needs an ID and opcode.", path=path)
        if node["id"] in ids:
            raise PatchCliError("duplicate_node_id", f"Duplicate node ID '{node['id']}'.", path=path)
        ids.add(node["id"])
        exact_fields(node.get("position", {}), {"x", "y"}, path + ".position")
        if not isinstance(node.get("params", {}), dict):
            raise PatchCliError("invalid_graph", "Node params must be an object.", path=path)
    for i, edge in enumerate(edges):
        path = f"graph.connections[{i}]"
        exact_fields(edge, EDGE_FIELDS | {"id"}, path)
        if "id" in edge and (not isinstance(edge["id"], str) or not edge["id"]):
            raise PatchCliError("invalid_graph", "Supply a nonempty connection ID or omit it.", path=path)
        if not all(isinstance(edge.get(k), str) and edge[k] for k in EDGE_FIELDS):
            raise PatchCliError("invalid_graph", "Connections need both node and port IDs.", path=path)
        if edge["from_node_id"] not in ids or edge["to_node_id"] not in ids:
            raise PatchCliError("invalid_graph", "Connection references an absent node.", path=path)
    if not isinstance(graph.get("ui_layout", {}), dict) or not isinstance(graph.get("ui_layout", {}).get("input_formulas", {}), dict):
        raise PatchCliError("invalid_graph", "ui_layout and input_formulas must be objects.", path="graph.ui_layout")


def native_patch(raw):
    """Accept a standalone native definition or the API document, never a generator."""
    exact_fields(raw, set(PATCH_FIELDS) | set(ALIASES) | READ_ONLY, "instrument")
    if not isinstance(raw.get("graph"), dict):
        raise PatchCliError("invalid_native_patch", "Supply a complete native instrument definition with a graph.")
    patch = deepcopy(editable_patch(raw))
    for key, alias in ALIASES.items():
        if key in raw:
            if alias in patch and patch[alias] != raw[key]:
                raise PatchCliError("invalid_native_patch", f"Conflicting {key} and {alias}.")
            patch[alias] = raw[key]
    check_metadata(patch)
    graph = patch["graph"]
    check_graph_structure(graph)
    # Authored engine settings live on the performance in every supported format.
    graph.pop("engine_config", None)
    patch.setdefault("description", "")
    patch.setdefault("is_template", False)
    patch.setdefault("schema_version", 1)
    if graph.get("control_flow"):
        patch["schema_version"] = 2
    patch.setdefault("instrument_type", infer_instrument_type(
        patch["name"], patch["description"], patch.get("always_on", False)))
    patch["always_on"] = patch["instrument_type"] == "continuous"
    return patch


def _changed_keys(before, after):
    return sorted(k for k in before.keys() | after.keys()
                  if k not in before or k not in after or before[k] != after[k])


def _diff(before, after):
    return {"added": sorted(after.keys() - before.keys()), "removed": sorted(before.keys() - after.keys()),
            "changed": sorted(key for key in before.keys() & after.keys() if before[key] != after[key])}


def change_plan(existing, proposed):
    old, new = existing["graph"], proposed["graph"]
    previous = {n["id"]: n for n in old["nodes"]}
    current = {n["id"]: n for n in new["nodes"]}

    def controllers(nodes):
        return {key: n for key, n in nodes.items() if n["opcode"] == "perf_controller"}

    def edges(graph):
        return {tuple(e[k] for k in sorted(EDGE_FIELDS)): e for e in graph["connections"]}

    def formulas(graph):
        return graph.get("ui_layout", {}).get("input_formulas", {})

    before, after = edges(old), edges(new)
    token = json.dumps([existing["id"], existing.get("updated_at"), proposed],
                       sort_keys=True, allow_nan=False, separators=(",", ":")).encode()
    return {
        "applyToken": sha256(token).hexdigest(),
        "patchId": existing["id"], "expectedUpdatedAt": existing.get("updated_at"),
        "metadata": [k for k in PATCH_FIELDS if k != "graph" and existing.get(k) != proposed.get(k)],
        "nodes": _diff(previous, current),
        "controllers": _diff(controllers(previous), controllers(current)),
        "connections": {"removed": [before[k] for k in sorted(before.keys() - after.keys())],
                        "added": [after[k] for k in sorted(after.keys() - before.keys())]},
        "formulas": _changed_keys(formulas(old), formulas(new)),
        "managedAssets": {
            key: _changed_keys(old.get("ui_layout", {}).get(key, {}), new.get("ui_layout", {}).get(key, {}))
            for key in ("gen_nodes", "sfload_nodes", "adsyn_nodes")
            if old.get("ui_layout", {}).get(key, {}) != new.get("ui_layout", {}).get(key, {})
        },
        "graphFields": _changed_keys(old, new),
    }


def native_definition(patch):
    result = deepcopy(editable_patch(patch))
    result["sourcePatchId"] = patch["id"]
    for key, alias in ALIASES.items():
        if alias in result:
            result[key] = result.pop(alias)
    return result
