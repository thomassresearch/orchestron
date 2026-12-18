"""Reversible rack ownership for native arranger history, including samples and sends."""

from copy import deepcopy

from .sample_player import canonicalize
from .song_model import KEYS, fail, identity, integer


def descendants(links, owner):
    ids = {owner}
    pending = [owner]
    while pending:
        parent = pending.pop()
        for child, target in links.items():
            if target != parent:
                continue
            if child in ids or child == "$master":
                fail("Invalid insert ownership.", code="history_conflict")
            ids.add(child)
            pending.append(child)
    return ids


def _subset(items, ids):
    return {key: deepcopy(value) for key, value in items.items() if key in ids}


def capture(config, owner):
    graph = config["audioGraph"]
    ids = descendants(graph.get("insertOwners", {}), owner)
    bindings = []
    for index, original in enumerate(config["instruments"]):
        if original["id"] not in ids:
            continue
        binding = deepcopy(original)
        if "sampleMap" in binding:
            assets = {entry["assetId"] for entry in binding["sampleMap"]["entries"]}
            binding["sampleAssets"] = {key: deepcopy(config["sampleAssets"][key]) for key in sorted(assets)}
        bindings.append({"index": index, "binding": binding})
    routes = [{"index": i, "route": deepcopy(r)} for i, r in enumerate(graph["routes"])
              if r["sourceId"] in ids or r["targetId"] in ids]
    return {
        "bindings": bindings, "routes": routes,
        "insertOwners": _subset(graph.get("insertOwners", {}), ids),
        "mixer": {"strips": _subset(config["mixer"]["strips"], ids),
                  "sends": _subset(config["mixer"]["sends"], {r["route"]["id"] for r in routes})},
        "layout": _subset(config.get("routingLayout", {}), ids),
        # The CLI edits completed cartridges directly on each binding.
        "banks": {},
    }


def validate_rack(owner, rack):
    identity(owner)
    ids = descendants(rack["insertOwners"], owner)
    rows, routes = rack["bindings"], rack["routes"]
    if (not isinstance(rows, list) or not 1 <= len(rows) <= 64 or not isinstance(routes, list)
            or len(routes) > 1024 or not isinstance(rack["banks"], dict) or not isinstance(rack["layout"], dict)):
        fail("Invalid historical rack.", code="history_conflict")
    members = set()
    for row in rows:
        integer(row["index"], 0, 63)
        binding = row["binding"]
        key = identity(binding["id"])
        identity(binding["patchId"])
        integer(binding["midiChannel"], 0, 16)
        if key in members or key in ("$master", "$output"):
            fail("Duplicate or reserved historical rack ID.", code="history_conflict")
        members.add(key)
    if ids != members:
        fail("Historical rack ownership changed.", code="history_conflict")
    if set(rack["insertOwners"]) - ids or set(rack["banks"]) - ids or set(rack["layout"]) - ids:
        fail("Historical rack would replace unrelated settings.", code="history_conflict")
    route_ids = set()
    for row in routes:
        integer(row["index"], 0, 1023)
        route = row["route"]
        key = identity(route["id"])
        if key in route_ids or not {route["sourceId"], route["targetId"]} & ids:
            fail("Invalid historical rack connection.", code="history_conflict")
        route_ids.add(key)
    if set(rack["mixer"]["strips"]) - ids or set(rack["mixer"]["sends"]) - route_ids:
        fail("Historical rack would replace unrelated mixer settings.", code="history_conflict")
    return ids


def usage(config, owner):
    """Partition owned arranger lanes from shared inputs that must be redirected first."""
    ids = descendants(config["audioGraph"].get("insertOwners", {}), owner)
    channel = {b["midiChannel"]: b["id"] for b in config["instruments"] if b["midiChannel"]}
    seq = config["sequencer"]
    lanes = {lane["id"]: lane for lane in seq.get("clipArrangement", {}).get("lanes", [])}
    owned, shared = set(), set()
    for source, key in KEYS.items():
        for device in seq.get(key, []):
            name = device["id"]
            lane = lanes.get(name, {})
            if source == "arpeggiator":
                target = lane.get("targetInstrumentId", channel.get(device["targetChannel"]))
            elif source == "controller":
                target = (device.get("automationTarget") or {}).get("instrumentId")
                if not target and any(channel.get(c) in ids for c in device.get("targetChannels") or range(1, 17)):
                    shared.add(name)
            elif lane.get("arpeggiatorId"):
                continue
            else:
                target = lane.get("instrumentId", channel.get(device.get("midiChannel")))
            if target in ids:
                (owned if lane and target == owner and source != "arpeggiator" else shared).add(name)
    return owned, shared


def remove(config, owner, *, allowed=(), expected=None):
    graph = config["audioGraph"]
    rack = capture(config, owner)
    ids = validate_rack(owner, rack)
    users, shared = usage(config, owner)
    if unhandled := (users | shared) - set(allowed):
        fail("Reassign the affected devices before removing this instrument.",
             code="rack_in_use", devices=sorted(unhandled))
    if expected:
        def signature(snapshot):
            return {(b["binding"]["id"], b["binding"]["patchId"]) for b in snapshot["bindings"]}
        if signature(expected) != signature(rack):
            fail("The restored rack now uses a different patch or insert.", code="history_conflict")
    config["instruments"] = [b for b in config["instruments"] if b["id"] not in ids]
    removed = {r["route"]["id"] for r in rack["routes"]}
    graph["routes"] = [r for r in graph["routes"] if r["id"] not in removed]
    for key in ids:
        graph.get("insertOwners", {}).pop(key, None)
        config["mixer"]["strips"].pop(key, None)
        config.get("routingLayout", {}).pop(key, None)
    for key in removed:
        config["mixer"]["sends"].pop(key, None)
    canonicalize(config, enforce_version=False)
    return rack


def restore(config, owner, rack):
    ids = validate_rack(owner, rack)
    graph, mixer = config["audioGraph"], config["mixer"]
    live = {b["id"] for b in config["instruments"]}
    routes = {r["id"] for r in graph["routes"]}
    channels = {b["midiChannel"] for b in config["instruments"]} | {
        a["inputChannel"] for a in config["sequencer"].get("arpeggiators", [])
    }
    if (ids & live or len(live) + len(ids) > 64 or len(routes) + len(rack["routes"]) > 1024
            or ids & graph.get("insertOwners", {}).keys()):
        fail("Historical rack IDs or capacity conflict with the current mixer.", code="history_conflict")
    for row in rack["bindings"]:
        binding = deepcopy(row["binding"])
        channel = binding["midiChannel"]
        if channel and channel in channels:
            fail("A restored MIDI channel is already occupied.", code="history_conflict", channel=channel)
        channels.add(channel)
        for key, asset in binding.pop("sampleAssets", {}).items():
            config.setdefault("sampleAssets", {}).setdefault(key, asset)
        # Runtime-only normalization fields never enter the saved instruments list.
        for key in ("level", "effectSourceIds", "effectRoutes", "performanceControllerNotice"):
            binding.pop(key, None)
        config["instruments"].insert(row["index"], binding)
    for row in rack["routes"]:
        route = row["route"]
        if route["id"] in routes:
            fail("A historical connection ID is already in use.", code="history_conflict")
        graph["routes"].insert(row["index"], deepcopy(route))
    graph.setdefault("insertOwners", {}).update(rack["insertOwners"])
    for kind in ("strips", "sends"):
        mixer[kind].update(deepcopy(rack["mixer"][kind]))
    if rack["layout"]:
        config.setdefault("routingLayout", {}).update(deepcopy(rack["layout"]))
    canonicalize(config, enforce_version=False)


def replay_racks(config, entry, forward):
    edit = entry.get("instrumentDeletion") or entry.get("material")
    if not edit:
        return
    owned = {d["device"]["id"] for d in edit["devices"]}
    if "instrumentDeletion" in entry:
        owner, rack = edit["ownerId"], edit.get("rack")
        if rack:
            if forward:
                current = remove(config, owner, expected=rack, allowed=owned)
                current["banks"] = rack["banks"]
                edit["rack"] = current
            else:
                restore(config, owner, rack)
    else:
        for rack in edit["racks"] if forward else reversed(edit["racks"]):
            owner = rack["ownerId"]
            if forward:
                restore(config, owner, rack)
            else:
                current = remove(config, owner, expected=rack, allowed=owned)
                if {r["route"]["id"] for r in current["routes"]} != {r["route"]["id"] for r in rack["routes"]}:
                    fail("A material instrument has new connections.", code="history_conflict")
                rack.update({**current, "banks": rack["banks"]})
