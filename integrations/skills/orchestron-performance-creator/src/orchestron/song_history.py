"""Arranger history v2: the same reversible field/tail diffs as the GUI."""

from copy import deepcopy
from . import rack_history
from .song_model import KEYS, fail, identity, integer, model, validate, validate_source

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
    for track in sequencer.get("controllerSequencers", []):
        owner = (track.get("automationTarget") or {}).get("instrumentId")
        if owner in owners:
            track["targetChannels"] = [owners[owner]]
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

    history, warning = read(config)
    if warning:
        fail(warning, code="history_conflict")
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
    if source not in KEYS or change["action"] not in ("add", "delete"):
        raise ValueError("Invalid lane history.")
    device = change["device"]
    validate_source(device, source)
    limit = {"arpeggiator": 8, "controller": 72}.get(source, 16)
    integer(change["index"], 0, limit - 1)
    if not isinstance(change["syncIds"], list) or (source in ("arpeggiator", "controller") and change["syncIds"]):
        raise ValueError("Invalid sync relationships.")
    devices = sequencer[KEYS[source]]
    adding = (change["action"] == "add") == forward
    idx = next((i for i, t in enumerate(devices) if t["id"] == device["id"]), None)
    if adding:
        if idx is not None or not 0 <= change["index"] <= len(devices) < limit:
            raise ValueError("Lane history conflicts with the current devices.")
        devices.insert(change["index"], deepcopy(device))
    else:
        if idx is None:
            raise ValueError("Missing lane history device.")
        change["index"] = idx
        change["device"] = devices.pop(idx)
        change["syncIds"] = [t["id"] for t in sequencer.get("tracks", []) if t.get("syncToTrackId") == device["id"]]
    for track in sequencer.get("tracks", []):
        if track["id"] in change["syncIds"]:
            if adding and not track.get("syncToTrackId"):
                track["syncToTrackId"] = device["id"]
            elif not adding and track.get("syncToTrackId") == device["id"]:
                track["syncToTrackId"] = None


def _devices(entry):
    if sum(k in entry for k in ("instrumentDeletion", "material", "deviceChange")) > 1:
        raise ValueError("Ambiguous device history.")
    if "instrumentDeletion" in entry:
        edit = entry["instrumentDeletion"]
        owner = identity(edit["ownerId"])
        devices = edit["devices"]
        if ("rack" not in edit and not devices or not isinstance(devices, list) or len(devices) > 72
                or any(d["action"] != "delete" or d["source"] == "arpeggiator" for d in devices)):
            raise ValueError("Invalid instrument deletion.")
        if "rack" in edit:
            rack_history.validate_rack(owner, edit["rack"])
        return devices
    if "material" in entry:
        edit = entry["material"]
        devices = edit["devices"]
        if (not isinstance(edit["racks"], list) or len(edit["racks"]) > 64 or not isinstance(devices, list)
                or len(devices) > 128 or not isinstance(edit["presets"], list)
                or any(d["action"] != "add" for d in devices)):
            raise ValueError("Invalid song material history.")
        for rack in edit["racks"]:
            rack_history.validate_rack(rack["ownerId"], rack)
        return devices
    return [entry["deviceChange"]] if "deviceChange" in entry else []


def _apply_devices(seq, entry, forward, before, after):
    devices = _devices(entry)
    expected = {(lane["id"], lane["source"]) for lane in before["lanes"]}
    if "material" in entry:
        ids = {d["device"]["id"] for d in devices}
        if not forward and any(t.get("syncToTrackId") in ids and t["id"] not in ids for t in seq.get("tracks", [])):
            raise ValueError("Other tracks are synchronized to this material.")
        added = entry["material"]["presets"]
        if added:
            preset_ids = {identity(p["id"]) for p in added}
            existing = seq.setdefault("arpeggiatorPresets", [])
            matches = [p for p in existing if p["id"] in preset_ids]
            if len(preset_ids) != len(added) or (matches if forward else len(matches) != len(added)):
                raise ValueError("Song material preset conflict.")
            if forward:
                existing.extend(deepcopy(added))
            else:
                entry["material"]["presets"] = matches
                seq["arpeggiatorPresets"] = [p for p in existing if p["id"] not in preset_ids]
    for change in devices if forward else reversed(devices):
        if "deviceChange" in entry and max(before["version"], after["version"]) < (
                11 if change["source"] == "arpeggiator" else 7):
            raise ValueError("Lane history requires instrument lanes.")
        adding = (change["action"] == "add") == forward
        key = (change["device"]["id"], change["source"])
        lane = next((lane for lane in (after if adding else before)["lanes"]
                     if (lane["id"], lane["source"]) == key), None)
        if lane is None:
            raise ValueError("Missing history lane.")
        if "instrumentDeletion" in entry:
            owner = entry["instrumentDeletion"]["ownerId"]
            target = (change["device"].get("automationTarget") or {}).get("instrumentId", lane.get("instrumentId"))
            if (change["source"] == "controller" and target != owner) or lane.get("instrumentId", owner) != owner:
                raise ValueError("Historical lane belongs to a different instrument.")
        apply_device_change(seq, change, forward)
        if adding:
            expected.add(key)
        else:
            expected.remove(key)
    if {(lane["id"], lane["source"]) for lane in after["lanes"]} != expected:
        raise ValueError("Source topology changed.")
    route = entry.get("nextChannel" if forward else "previousChannel")
    if route is not None:
        lane_id, channel = identity(route["laneId"]), integer(route["channel"], 1, 16)
        lane = next((row for row in after["lanes"] if row["id"] == lane_id), None)
        if lane and lane["source"] in ("sequencer", "score", "drummer") and not (
                lane.get("instrumentId") or lane.get("arpeggiatorId")):
            for track in seq[KEYS[lane["source"]]]:
                if track["id"] == lane_id:
                    track["midiChannel"] = channel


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
                _apply_devices(candidate["sequencer"], deepcopy(entry), forward, before, state)
                candidate["sequencer"]["clipArrangement"] = state
                validate(candidate)
        return h, None
    except (ValueError, KeyError, TypeError, IndexError, AttributeError) as exc:
        return empty(), f"Incompatible history: {exc}"


def record(config, before, label, prior_config=None, *, deletion=None):
    after = model(config)
    if before == after:
        return None

    prior = {lane["id"]: lane for lane in before["lanes"]}
    current = {lane["id"]: lane for lane in after["lanes"]}
    entry = {"label": label[:256], "changes": diff(before, after)}
    changed = prior.keys() ^ current.keys()
    if deletion:
        entry["instrumentDeletion"] = deletion
    elif changed:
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
    if warning:
        fail(warning, code="history_conflict")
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
    entry = h["entries"][index]
    candidate = deepcopy(config)
    before = model(candidate)
    state = apply_entry(before, entry, forward)
    rack_history.replay_racks(candidate, entry, forward)
    _apply_devices(candidate["sequencer"], entry, forward, before, state)
    channels = {b["midiChannel"] for b in candidate["instruments"]}
    if any(arp["inputChannel"] in channels for arp in candidate["sequencer"].get("arpeggiators", [])):
        fail("The ARP input channel is already occupied.", code="history_conflict")
    candidate["sequencer"]["clipArrangement"] = state
    h["basis"], h["cursor"] = deepcopy(state), h["cursor"] + (1 if forward else -1)
    candidate["sequencer"]["clipHistory"] = h
    from .cli.orchestron_cli import set_authored_version
    set_authored_version(candidate)
    prepare_instrument_lanes(candidate)
    validate(candidate)
    config.clear()
    config.update(candidate)
    return {"summary": ("Redid " if forward else "Undid ") + h["entries"][index]["label"], "cursor": h["cursor"]}
