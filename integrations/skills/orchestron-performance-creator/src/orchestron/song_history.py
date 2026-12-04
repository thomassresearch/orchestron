"""Arranger history v2: the same reversible field/tail diffs as the GUI."""

from copy import deepcopy
from .song_model import KEYS, fail, model, validate, validate_source

MISSING = object()


def diff(before, after, path=()):
    if before == after:
        return []
    if isinstance(before, list) and isinstance(after, list):
        common = min(len(before), len(after))
        changes = [c for i in range(common) for c in diff(before[i], after[i], (*path, i))]
        if len(before) != len(after):
            changes.append(
                {
                    "kind": "splice",
                    "path": list(path),
                    "index": common,
                    "before": deepcopy(before[common:]),
                    "after": deepcopy(after[common:]),
                }
            )
        return changes
    if isinstance(before, dict) and isinstance(after, dict):
        return [
            c
            for k in dict.fromkeys([*before, *after])
            for c in diff(before.get(k, MISSING), after.get(k, MISSING), (*path, k))
        ]
    return [
        {
            "kind": "replace",
            "path": list(path),
            **({"before": deepcopy(before)} if before is not MISSING else {}),
            **({"after": deepcopy(after)} if after is not MISSING else {}),
        }
    ]


def apply_entry(basis, entry, forward):
    result = deepcopy(basis)
    for change in entry["changes"] if forward else reversed(entry["changes"]):
        path = change["path"]
        if (
            not isinstance(path, list)
            or not 1 <= len(path) <= 64
            or any(p in ("__proto__", "constructor", "prototype") for p in path)
        ):
            fail("Invalid history path.", code="history_conflict")
        expected = change.get("before" if forward else "after", MISSING)
        replacement = change.get("after" if forward else "before", MISSING)
        parent = result
        for key in path[:-1]:
            parent = parent[key]
        key = path[-1]
        actual = parent.get(key, MISSING) if isinstance(parent, dict) else parent[key]
        if change["kind"] == "splice":
            index = change["index"]
            if not isinstance(actual, list) or actual[index:] != expected:
                fail("History no longer matches this arrangement.", code="history_conflict")
            actual[index:] = deepcopy(replacement)
        elif change["kind"] == "replace" and actual == expected:
            if replacement is MISSING:
                del parent[key]
            else:
                parent[key] = deepcopy(replacement)
        else:
            fail("History no longer matches this arrangement.", code="history_conflict")
    return result


def empty():
    return {"version": 2, "cursor": 0, "basis": None, "entries": []}


def prepare_instrument_lanes(config):
    """Keep rack channels and older direct-route groups consistent at authoring boundaries."""
    sequencer = config.get("sequencer", {})
    arrangement = sequencer.get("clipArrangement")
    if not arrangement:
        return
    owners = {b["id"]: b["midiChannel"] for b in config.get("instruments", []) if b.get("id") and b.get("midiChannel")}
    arps = {a["id"]: a for a in sequencer.get("arpeggiators", []) if a.get("id")}
    arp_inputs = {arp.get("inputChannel") for arp in arps.values()}
    groups = {}
    inferred = {}
    for lane in arrangement["lanes"]:
        if lane["id"] in arps and lane.get("targetInstrumentId") in owners:
            arps[lane["id"]]["targetChannel"] = owners[lane["targetInstrumentId"]]
        if lane["source"] not in ("sequencer", "score", "drummer"):
            continue
        track = next((t for t in sequencer.get(KEYS[lane["source"]], []) if t.get("id") == lane["id"]), None)
        if track is None:
            continue
        if lane.get("arpeggiatorId") in arps:
            track["midiChannel"] = arps[lane["arpeggiatorId"]]["inputChannel"]
            continue
        owner = lane.get("instrumentId")
        if owner is not None:
            if owner not in owners:
                continue
            track["midiChannel"] = owners[owner]
        else:
            channel = track.get("midiChannel")
            matches = [key for key, value in owners.items() if value == channel]
            if len(matches) != 1 or channel in arp_inputs:
                continue
            owner = matches[0]
            inferred[lane["id"]] = owner
        groups[owner] = groups.get(owner, 0) + 1
    inferred = {lane: owner for lane, owner in inferred.items() if groups[owner] > 1}
    if not inferred:
        return

    def bind(snapshot):
        snapshot["version"] = max(snapshot["version"], 7)
        for lane in snapshot["lanes"]:
            if lane["id"] in inferred and "arpeggiatorId" not in lane:
                lane.setdefault("instrumentId", inferred[lane["id"]])

    history, _ = read(config)
    entries = history["entries"]
    if entries:
        cursor = history["cursor"]
        snapshots = [None] * (len(entries) + 1)
        snapshots[cursor] = deepcopy(arrangement)
        for i in range(cursor - 1, -1, -1):
            snapshots[i] = apply_entry(snapshots[i + 1], entries[i], False)
        for i in range(cursor, len(entries)):
            snapshots[i + 1] = apply_entry(snapshots[i], entries[i], True)
        for snapshot in snapshots:
            bind(snapshot)
        for i, entry in enumerate(entries):
            entry["changes"] = diff(snapshots[i], snapshots[i + 1])
        history["basis"] = snapshots[cursor]
    if "clipHistory" in sequencer:
        sequencer["clipHistory"] = history
    bind(arrangement)
    config["version"] = max(config["version"], 31)


def apply_device_change(sequencer, change, forward):
    source = change["source"]
    if source not in ("sequencer", "score", "drummer", "arpeggiator") or change["action"] not in ("add", "delete"):
        raise ValueError("Invalid lane history.")
    device = change["device"]
    validate_source(device, source)
    devices = sequencer[KEYS[source]]
    adding = (change["action"] == "add") == forward
    idx = next((i for i, t in enumerate(devices) if t["id"] == device["id"]), None)
    if adding:
        if idx is not None or not 0 <= change["index"] <= len(devices) < (8 if source == "arpeggiator" else 16):
            raise ValueError("Lane history conflicts with the current devices.")
        devices.insert(change["index"], deepcopy(device))
    else:
        if idx is None:
            raise ValueError("Missing lane history device.")
        change["device"] = devices.pop(idx)
        change["syncIds"] = [t["id"] for t in sequencer.get("tracks", []) if t.get("syncToTrackId") == device["id"]]
    for track in sequencer.get("tracks", []):
        if track["id"] in change["syncIds"]:
            if adding and not track.get("syncToTrackId"):
                track["syncToTrackId"] = device["id"]
            elif not adding and track.get("syncToTrackId") == device["id"]:
                track["syncToTrackId"] = None


def read(config):
    raw = config.get("sequencer", {}).get("clipHistory")
    if not raw:
        return empty(), None
    try:
        h = deepcopy(raw)
        if h.get("version") not in (1, 2) or not 0 <= h["cursor"] <= len(h["entries"]) <= 25:
            raise ValueError("Invalid cursor/version")
        if not h["entries"]:
            return empty(), None
        if h["version"] == 1:
            entries = h["entries"]
            basis = entries[h["cursor"] - 1]["after"] if h["cursor"] else entries[0]["before"]
            if any(a["after"] != b["before"] for a, b in zip(entries, entries[1:])):
                raise ValueError("Discontinuous history")
            h = {
                "version": 2,
                "cursor": h["cursor"],
                "basis": basis,
                "entries": [{"label": e["label"], "changes": diff(e["before"], e["after"])} for e in entries],
            }
        if h["basis"] != model(config):
            raise ValueError("External arrangement changes")
        for forward, indexes in [
            (False, range(h["cursor"] - 1, -1, -1)),
            (True, range(h["cursor"], len(h["entries"]))),
        ]:
            candidate = deepcopy(config)
            for i in indexes:
                before = model(candidate)
                entry = h["entries"][i]
                state = apply_entry(before, entry, forward)
                expected = {(l["id"], l["source"]) for l in before["lanes"]}
                if change := entry.get("deviceChange"):
                    if max(before["version"], state["version"]) < (11 if change["source"] == "arpeggiator" else 7):
                        raise ValueError("Lane history requires instrument lanes.")
                    apply_device_change(candidate["sequencer"], deepcopy(change), forward)
                    key = (change["device"]["id"], change["source"])
                    if (change["action"] == "add") == forward:
                        expected.add(key)
                    else:
                        expected.remove(key)
                if {(l["id"], l["source"]) for l in state["lanes"]} != expected:
                    raise ValueError("Source topology changed")
                candidate["sequencer"]["clipArrangement"] = state
                validate(candidate)
        return h, None
    except (ValueError, KeyError, TypeError, IndexError) as exc:
        return empty(), f"Discarded incompatible history: {exc}"


def record(config, before, label, prior_config=None):
    after = model(config)
    if before == after:
        return None

    prior = {l["id"]: l for l in before["lanes"]}
    current = {l["id"]: l for l in after["lanes"]}
    entry = {"label": label[:256], "changes": diff(before, after)}
    changed = prior.keys() ^ current.keys()
    if changed:
        lane_id = next(iter(changed))
        adding = lane_id in current
        lane = (current if adding else prior)[lane_id]
        if len(changed) != 1 or not prior_config or not lane.get("instrumentId"):
            config["sequencer"]["clipHistory"] = empty()
            return "History reset because source topology changed."
        seq = (config if adding else prior_config)["sequencer"]
        devices = seq[KEYS[lane["source"]]]
        index = next(i for i, t in enumerate(devices) if t["id"] == lane_id)
        entry["deviceChange"] = {"action": "add" if adding else "delete", "source": lane["source"],
            "index": index, "device": deepcopy(devices[index]),
            "syncIds": [t["id"] for t in seq.get("tracks", []) if t.get("syncToTrackId") == lane_id]}
    old = prior_config or {**config, "sequencer": {**config["sequencer"], "clipArrangement": before}}
    h, warning = read(old)
    entries = h["entries"][: h["cursor"]] + [entry]
    config["sequencer"]["clipHistory"] = {
        "version": 2,
        "cursor": min(len(entries), 25),
        "basis": deepcopy(after),
        "entries": entries[-25:],
    }
    return warning


def replay(config, forward):
    h, warning = read(config)
    if warning:
        fail(warning, code="history_conflict")
    index = h["cursor"] if forward else h["cursor"] - 1
    if not 0 <= index < len(h["entries"]):
        return {"summary": "Nothing to redo." if forward else "Nothing to undo."}
    state = apply_entry(model(config), h["entries"][index], forward)
    if change := h["entries"][index].get("deviceChange"):
        apply_device_change(config["sequencer"], change, forward)
    previous = h["entries"][index].get("previousChannel")
    if not forward and previous is not None:
        if not isinstance(previous, dict) or type(previous.get("channel")) is not int or not 1 <= previous["channel"] <= 16:
            fail("Invalid previous channel.", code="history_conflict")
        lane = next((l for l in state["lanes"] if l["id"] == previous.get("laneId")), None)
        if lane and lane["source"] in ("sequencer", "score") and not (lane.get("instrumentId") or lane.get("arpeggiatorId")):
            for track in config["sequencer"][KEYS[lane["source"]]]:
                if track["id"] == lane["id"]:
                    track["midiChannel"] = previous["channel"]
    config["sequencer"]["clipArrangement"] = state
    h["basis"], h["cursor"] = deepcopy(state), h["cursor"] + (1 if forward else -1)
    config["sequencer"]["clipHistory"] = h
    prepare_instrument_lanes(config)
    validate(config)
    return {"summary": ("Redid " if forward else "Undid ") + h["entries"][index]["label"], "cursor": h["cursor"]}
