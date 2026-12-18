"""Wire simple insert chains in signal order, leaving custom cables alone."""

from collections import Counter

from .audio_ports import patch_audio_port_names, patch_output_ports
from .rack_history import descendants
from .song_model import fail, uid

MASTER = "$master"


def main_ports(patch, direction):
    interface = patch.get("audio_interface") or {}
    selected = interface.get("mainInput" if direction == "input" else "mainOutput")
    ports = patch_audio_port_names(patch, opcode="inleta") if direction == "input" else patch_output_ports(patch)
    if not selected:
        return ports
    for group in interface.get("groups", []):
        if group["id"] == selected and group["direction"] == direction and set(group["ports"]) <= set(ports):
            return group["ports"]
    fail("A designated main group is missing or invalid.", code="insert_ports")


def connections(bindings, owner, chain):
    if not chain:
        return []
    result = []
    for source, target in zip([owner, *chain], [*chain, owner]):
        outputs = main_ports(bindings[source], "output")
        inputs = main_ports(bindings[target], "output" if target == owner else "input")
        if not inputs or len(outputs) != len(inputs):
            fail("An insert needs matching main input and output groups.", code="insert_ports")
        for outlet, inlet in zip(outputs, inputs, strict=True):
            result.append({"kind": "insert", "sourceId": source, "sourcePort": outlet,
                           "sourceStage": "raw" if source == owner else "strip",
                           "targetId": target, "targetPort": inlet,
                           "targetStage": "strip" if target == owner else "input"})
    return result


def route_identity(route) -> tuple:
    return tuple(route.get(key) for key in (
        "sourceId", "sourcePort", "targetId", "targetPort", "kind", "sourceStage", "targetStage",
    ))


def _member(route, children, links):
    source, target = route["sourceId"], route["targetId"]
    if source not in children and target not in children:
        return False
    # Feeding a nested processor and returning to its owner belong to the nested chain.
    nested = ((source in children and route["sourceStage"] == "raw" and links.get(target) == source)
              or (target in children and route["targetStage"] == "strip" and links.get(source) == target))
    return route["kind"] != "insert" or not nested


def editable(graph, bindings, owner):
    links = graph["insertOwners"]
    children = {child for child, parent in links.items() if parent == owner}
    routes = [r for r in graph["routes"] if _member(r, children, links)]
    chain = []
    current = owner
    while len(chain) < len(children):
        targets = {r["targetId"] for r in routes if r["sourceId"] == current and r["targetId"] in children}
        if len(targets) != 1 or (current := targets.pop()) in chain:
            fail("The owner has custom routing. Edit its cables explicitly.", code="custom_inserts")
        chain.append(current)
    if Counter(map(route_identity, routes)) != Counter(map(route_identity, connections(bindings, owner, chain))):
        fail("The owner has custom port mappings. Edit its cables explicitly.", code="custom_inserts")
    return chain, routes


def replace_chain(config, catalog, owner, processors):
    bindings = {row["id"]: catalog[row["patchId"]] for row in config["instruments"]}
    bindings[MASTER] = {"has_direct_output": True, "audio_inlet_names": ["left", "right"]}
    if (owner not in bindings or len(set(processors)) != len(processors)
            or owner in processors or MASTER in processors):
        fail("Choose a valid owner and distinct processors.", code="invalid_insert")
    graph = config["audioGraph"]
    links = graph.setdefault("insertOwners", {})
    old, routes = editable(graph, bindings, owner)
    for processor in processors:
        if (not bindings.get(processor, {}).get("always_on") or owner in descendants(links, processor)
                or links.get(processor, owner) != owner):
            fail("Use a dedicated Continuous instance with no other owner.", code="invalid_insert")
        if processor not in old and any(_member(r, {processor}, links) for r in graph["routes"]):
            fail("An insert cannot reuse a connected return.", code="connected_insert")
    detach = [p for p in old if p not in processors]
    if old != processors:
        new = connections(bindings, owner, processors)
        keep_ids = {route_identity(r): r["id"] for r in routes}
        replaced = set(keep_ids.values())
        graph["routes"] = [r for r in graph["routes"] if r["id"] not in replaced]
        graph["routes"].extend({**r, "id": keep_ids.get(route_identity(r)) or uid()} for r in new)
        for key in detach:
            links.pop(key)
            config["mixer"]["strips"].get(key, {}).pop("bypass", None)
        links.update({key: owner for key in processors})
    return {"ownerId": owner, "processors": processors, "detached": detach}


def bypass(config, catalog, binding, enabled):
    patch = catalog[binding["patchId"]]
    ports = main_ports(patch, "input")
    if (binding["id"] not in config["audioGraph"].get("insertOwners", {}) or not patch.get("always_on")
            or not ports or len(ports) != len(main_ports(patch, "output"))):
        fail("Only a matched Continuous insert supports bypass.", code="invalid_insert")
    from .cli.orchestron_cli import default_mixer_strip
    config["mixer"]["strips"].setdefault(binding["id"], default_mixer_strip())["bypass"] = enabled
    return {"bindingId": binding["id"], "bypass": enabled}
