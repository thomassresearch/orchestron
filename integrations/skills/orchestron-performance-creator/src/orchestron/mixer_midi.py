"""Mixer MIDI assignments, separate from instrument-owned automation lanes."""

from collections import defaultdict

from .authored_formats import controller_channel

DEFAULT_CHANNEL = 16
VERSION = 38
CC_FIELDS = {"strips": ("gainCC", "balanceCC"), "sends": ("gainCC",)}


def check_mixer(mixer):
    """Validate one active or historical mixer and return whether it needs v38."""
    if mixer is None:
        return False
    if not isinstance(mixer, dict):
        raise ValueError("Invalid mixer.")
    required = False
    channel = mixer.get("midiChannel", DEFAULT_CHANNEL)
    if type(channel) is not int or not 1 <= channel <= 16:
        raise ValueError("mixer.midiChannel must be an integer from 1 to 16.")
    required |= channel != DEFAULT_CHANNEL
    for section, fields in CC_FIELDS.items():
        if not isinstance(mixer.get(section, {}), dict):
            raise ValueError(f"Invalid mixer.{section}.")
        for identity, state in mixer.get(section, {}).items():
            if not isinstance(state, dict):
                raise ValueError(f"Invalid mixer.{section}.{identity}.")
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
        receiver = controller_channel(binding, config)
        for node, cc in binding.get("performanceControllerMidiCCs", {}).items():
            if cc is not None and receiver:
                targets[receiver, cc].append({"instrumentId": owner, "nodeId": node})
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


def retarget_automation(config):
    """Follow the mixer channel while preserving independent and insert routing."""
    rack = {owner["id"]: owner for owner in config["instruments"]}
    for track in config["sequencer"].get("controllerSequencers", []):
        target = track.get("automationTarget")
        owner = rack.get(target["instrumentId"]) if target else None
        if owner and not owner.get("midiChannel") and owner.get("controllerMidiChannel", "auto") == "auto":
            track["targetChannels"] = [controller_channel(owner, config)]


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
