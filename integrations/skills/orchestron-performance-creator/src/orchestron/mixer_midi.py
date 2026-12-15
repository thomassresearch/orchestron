"""Mixer MIDI assignments, separate from instrument-owned automation lanes."""

from collections import defaultdict

DEFAULT_CHANNEL = 16
VERSION = 38
CC_FIELDS = {"strips": ("gainCC", "balanceCC"), "sends": ("gainCC",)}


def requires_v38(config):
    """Check the current mixer and any recoverable rack snapshots."""
    mixers = [config.get("mixer", {})]
    history = config.get("sequencer", {}).get("clipHistory") or {}
    for entry in history.get("entries", []):
        rack = (entry.get("instrumentDeletion") or {}).get("rack") or {}
        mixers.append(rack.get("mixer", {}))
        mixers.extend(r.get("mixer", {}) for r in (entry.get("material") or {}).get("racks", []))
    required = False
    for mixer in mixers:
        channel = mixer.get("midiChannel", DEFAULT_CHANNEL)
        if type(channel) is not int or not 1 <= channel <= 16:
            raise ValueError("mixer.midiChannel must be an integer from 1 to 16.")
        required |= channel != DEFAULT_CHANNEL
        for section, fields in CC_FIELDS.items():
            for identity, state in mixer.get(section, {}).items():
                if section == "sends" and "balanceCC" in state:
                    raise ValueError("Send routes support gainCC only.")
                for key in fields:
                    cc = state.get(key)
                    if cc is not None:
                        if type(cc) is not int or not 0 <= cc <= 119:
                            raise ValueError(f"mixer.{section}.{identity}.{key} must be an integer from 0 to 119 or null.")
                        required = True
    return required


def describe(config):
    """Resolve the listening channel and show shared destinations and authored senders."""
    mixer = config["mixer"]
    channel = mixer.get("midiChannel", DEFAULT_CHANNEL)
    targets = defaultdict(list)
    sources = defaultdict(list)
    strips = {"$master": channel}
    for binding in config["instruments"]:
        owner = binding["id"]
        strips[owner] = binding["midiChannel"] or channel
        for node, cc in binding.get("performanceControllerMidiCCs", {}).items():
            if cc is not None and binding["midiChannel"]:
                targets[strips[owner], cc].append({"instrumentId": owner, "nodeId": node})
    sends = {r["id"]: strips[r["sourceId"]] for r in config["audioGraph"]["routes"] if r["kind"] == "send"}
    channels = {"strips": strips, "sends": sends}
    for section, fields in CC_FIELDS.items():
        for identity, number in channels[section].items():
            state = mixer[section].get(identity, {})
            for key in fields:
                if state.get(key) is not None:
                    targets[number, state[key]].append({"section": section, "id": identity, "field": key})
    for kind in ("controllerSequencers", "midiControllers"):
        for track in config["sequencer"].get(kind, []):
            for number in track.get("targetChannels") or range(1, 17):
                sources[number, track["controllerNumber"]].append(
                    {"kind": kind, "id": track["id"], "enabled": track.get("enabled", True)}
                )
    usage = [
        {"channel": key[0], "cc": key[1], "targets": targets[key], "sources": sources[key]}
        for key in sorted(targets.keys() | sources.keys())
    ]
    return {"midiChannel": channel, "effectiveChannels": channels, "ccUsage": usage}


def runtime_update(config):
    """The mixer endpoint merges fields. Explicit nulls release old live mappings."""
    mixer = config["mixer"]
    update = {"midiChannel": mixer.get("midiChannel", DEFAULT_CHANNEL)}
    owners = {"$master", *(i["id"] for i in config["instruments"])}
    sends = {r["id"] for r in config["audioGraph"]["routes"] if r["kind"] == "send"}
    for section, ids in (("strips", owners), ("sends", sends)):
        states = mixer.get(section, {})
        update[section] = {
            identity: {**dict.fromkeys(CC_FIELDS[section]), **states.get(identity, {})}
            for identity in sorted(ids.union(states))
        }
    return update
