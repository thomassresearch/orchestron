"""Constraints for the MIDI layer generator. Native graphs compile against the server catalog."""

import math
import re
import sys

from .errors import PatchCliError
from .native_graph import exact_fields
from .opcode_ports import INPUTS, OUTPUTS, REQUIRED


def number(value, path, minimum=None, maximum=None):
    if (type(value) not in (int, float) or abs(value) > sys.float_info.max
            or not math.isfinite(value)):
        raise PatchCliError("invalid_number", f"{path} must be a finite number.", path=path)
    if minimum is not None and value < minimum:
        raise PatchCliError("invalid_number", f"{path} must be at least {minimum}.", path=path)
    if maximum is not None and value > maximum:
        raise PatchCliError("invalid_number", f"{path} must be at most {maximum}.", path=path)
    return value


def check_sections(spec):
    for field in ("performance_controllers", "formulas", "layers", "effects"):
        if field in spec and spec[field] is None:
            raise PatchCliError("invalid_field", f"Omit {field} to use the default.", path=field)
    env = spec.get("envelope", {})
    exact_fields(env, {"attack", "decay", "sustain", "release", "delay", "release_time"}, "envelope")
    for key, value in env.items():
        if key == "release_time" and value == -1:
            continue
        number(value, "envelope." + key, 0, 1 if key == "sustain" else None)
    output = spec.get("output", {})
    exact_fields(output, {"pan", "mode"}, "output")
    number(output.get("pan", .5), "output.pan", 0, 1)
    mode = output.get("mode", 0)
    if type(mode) is not int or mode not in range(4):
        raise PatchCliError("invalid_mode", "output.mode must be an integer from 0 to 3.", path="output.mode")


def stem(entry, fallback, used, path):
    value = entry.get("id", fallback)
    if not isinstance(value, str) or not re.search("[a-zA-Z0-9]", value):
        raise PatchCliError("invalid_id", "Supply a stable ID containing letters or digits.", path=path)
    base = re.sub(r"[^a-zA-Z0-9]+", "_", value.lower()).strip("_")
    candidate = base
    if "id" in entry and candidate in used:
        raise PatchCliError("duplicate_node_id", f"Duplicate normalized ID '{candidate}'.", path=path)
    suffix = 1
    while candidate in used:
        suffix += 1
        candidate = f"{base}_{suffix}"
    used.add(candidate)
    return candidate


def opcode_params(entry, aliases, path, *, layer=False):
    opcode = entry["opcode"]
    params = entry.get("params", {})
    exact_fields(params, INPUTS[opcode], path + ".params")
    result = dict(params)
    metadata = {"params", "id", "opcode"}
    if layer:
        metadata.add("gain")
    for key, value in entry.items():
        if key in metadata:
            continue
        port = aliases.get(key, key)
        if port not in INPUTS[opcode]:
            raise PatchCliError("unknown_field", f"Unknown input '{key}' on {opcode}.", path=path)
        if port in result:
            raise PatchCliError("duplicate_input", f"Repeated input {opcode}.{port}.", path=path)
        result[port] = value
    for port, value in result.items():
        number(value, f"{path}.{port}")
    if opcode == "foscili":
        return {"xcar": 1, "xmod": 2, "kndx": 1, "ifn": 1, **result}
    if opcode == "oscili":
        return {"ifn": 1, **result}
    return result


def check_sockets(graph):
    nodes = {node["id"]: node for node in graph["nodes"]}
    wired = set()
    for edge in graph["connections"]:
        source, target = edge["from_node_id"], edge["to_node_id"]
        output, port = edge["from_port_id"], edge["to_port_id"]
        kind = OUTPUTS.get(nodes[source]["opcode"], {}).get(output)
        accepts = INPUTS.get(nodes[target]["opcode"], {}).get(port, ())
        # Mirror compiler_graph.is_compatible_type, including init to control.
        if not kind or not (kind in accepts or kind == "i" and "k" in accepts):
            raise PatchCliError("invalid_connection", f"Cannot connect {source}.{output} to {target}.{port}.")
        if port in nodes[target].get("params", {}) or (target, port) in wired:
            raise PatchCliError("duplicate_input", f"{target}.{port} is already wired by the generator.")
        wired.add((target, port))
    for node_id, node in nodes.items():
        for port in REQUIRED[node["opcode"]]:
            if (node_id, port) not in wired and port not in node.get("params", {}):
                raise PatchCliError("missing_input", f"Missing input {node_id}.{port}.")
