"""Compare staged changes with the last acknowledged settings before touching a live session."""

from copy import deepcopy
from urllib.parse import quote

from .mixer_midi import runtime_update
from .song_model import fail
from .song_runtime import contains_wire


def settings(config):
    controllers = {b["id"]: {"values": b.get("performanceControllerValues", {}),
                              **({"controller_midi_channel": b.get("controllerMidiChannel", "auto")} if b.get("midiChannel") == 0 else {}),
                              "midi_ccs": b.get("performanceControllerMidiCCs", {})}
                   for b in config["instruments"]}
    mixer = runtime_update(config) if "audioGraph" in config else None
    return deepcopy({"controllers": controllers, "mixer": mixer})


def _delta(previous, desired, live, path, *, removals=True):
    """Omitted overrides are explicit resets. Omitted mixer fields stay unchanged."""
    keys = set(desired)
    if removals:
        keys.update(previous if previous is not None else live)
    update = {}
    for key in sorted(keys):
        value = desired.get(key)
        if previous is not None and previous.get(key) == value:
            continue
        if live.get(key) == value:
            continue
        if previous is not None and previous.get(key) != live.get(key):
            fail("The same setting changed in the runtime and this draft. Inspect both before pushing.",
                 f"{path}.{key}", "runtime_control_conflict")
        update[key] = value
    return update


def _controllers(previous, desired, live):
    edits = {}
    for owner, values in desired.items():
        prior = previous.get(owner, {})
        snapshot = live.get(owner, {})
        payload = {}
        snapshot = {**snapshot, "values": snapshot.get("initial_values", snapshot.get("values", {}))}
        for field, revisions in (("values", "revisions"), ("midi_ccs", "midi_revisions")):
            delta = _delta(prior.get(field), values[field], snapshot.get(field, {}), f"{owner}.{field}")
            if delta:
                versions = snapshot.get(revisions, {})
                if delta.keys() - versions.keys():
                    fail("Refresh the controller definitions before pushing.", owner, "controller_revision_missing")
                if field == "values" and "initial_revisions" in snapshot:
                    payload["initial_revisions"] = {key: snapshot["initial_revisions"][key] for key in delta}
                payload[field] = delta
                payload[revisions] = {key: versions[key] for key in delta}
        choice = values.get("controller_midi_channel")
        if choice is not None and choice != prior.get("controller_midi_channel") and choice != snapshot.get("controller_midi_channel", "auto"):
            if prior and prior.get("controller_midi_channel", "auto") != snapshot.get("controller_midi_channel", "auto"):
                fail("The effect channel changed in both sessions.", owner, "runtime_control_conflict")
            payload.update(controller_midi_channel=choice, channel_revision=snapshot.get("channel_revision"))
        if payload:
            edits[owner] = payload
    return edits


def _mixer(previous, desired, info):
    if desired is None or previous == desired:
        return {}
    live = info.get("mixer") or {}
    update = {}
    channel = desired["midiChannel"]
    if (previous or {}).get("midiChannel") != channel and live.get("midiChannel", 16) != channel:
        if previous and previous.get("midiChannel") != live.get("midiChannel", 16):
            fail("The mixer channel changed in both sessions.", code="runtime_control_conflict")
        update["midiChannel"] = channel
    for section in ("strips", "sends"):
        defaults = ({"gainDb": 0, "balance": 0, "mute": False, "solo": False, "bypass": False}
                    if section == "strips" else {"gainDb": None, "tap": "post"})
        for identity, fields in desired[section].items():
            before = None if previous is None else {**defaults, **previous[section].get(identity, {})}
            current = {**defaults, **live.get(section, {}).get(identity, {})}
            delta = _delta(before, fields, current, f"{section}.{identity}", removals=False)
            if delta:
                update.setdefault(section, {})[identity] = delta
    if update:
        update["revision"] = info["mixer_revision"]
    return update


def apply(client, prefix, session, info, current, wire, *, sync=False):
    same_session = session.get("attachedSessionId") == info["session_id"]
    baseline = session.get("runtimeSettings", {}) if same_session and not sync else {}
    desired = settings(session["config"])
    mixer = _mixer(baseline.get("mixer"), desired["mixer"], info)
    owners = desired["controllers"]
    old = baseline.get("controllers", {})
    updates = (_controllers(old, owners, client.get(prefix + "/performance-controllers")) if old != owners else {})
    mapping = [key for key, payload in updates.items() if payload.get("midi_ccs") or "controller_midi_channel" in payload]
    generation = current["generation"]
    changed_music = wire is not None and not contains_wire(current["config"], wire)
    if changed_music and generation and (not same_session or session.get("runtimeGeneration") is None):
        fail("Attach this runtime before replacing its prepared music.", code="runtime_draft_differs")
    if wire is not None and mapping:
        if len(updates) != 1:
            fail("Push one mapping owner at a time, or rebuild the runtime.",
                 code="multiple_mapping_transactions", instrumentIds=list(updates))
        if client.get("/performances/capabilities").get("coordinatedPreparation") != "expected_generation":
            fail("Update the backend before coordinating live MIDI mappings.", code="backend_capability_missing")

    # All detectable conflicts are checked before the first write. The API client
    # records successful and unconfirmed operations if a later request fails.
    status = None
    if "midiChannel" in mixer and wire is not None and (changed_music or mapping):
        # The mixer endpoint retargets existing Automatic lanes atomically. Avoid
        # preparing the same music twice, or adopting another writer's generation.
        response = client.put(prefix + "/mixer", mixer)
        mixer = {}
        if "configuration_generation" in response:
            generation += 1
            if response["configuration_generation"] != generation:
                fail("Runtime music changed during mixer routing.", code="runtime_changed")
            if not mapping:
                routed = client.get(prefix + "/sequencer/config")
                if routed["generation"] != generation:
                    fail("Runtime music changed after mixer routing.", code="runtime_changed")
                changed_music = not contains_wire(routed["config"], wire)
    if wire is not None and mapping:
        updates[mapping[0]]["sequencer_config"] = {**wire, "expected_generation": generation}
    if changed_music and not mapping:
        status = client.put(prefix + "/sequencer/config", {**wire, "expected_generation": generation})
        generation = status["configuration_generation"]
    for owner, delta in updates.items():
        response = client.patch(prefix + f"/instruments/{quote(owner, safe='')}/performance-controllers", delta)
        if "sequencer_config" in delta:
            generation = response["configuration_generation"]
    if mixer:
        response = client.put(prefix + "/mixer", mixer)
        generation = (response or {}).get("configuration_generation", generation)
    if wire is not None and status is None:
        status = client.get(prefix + "/sequencer/status")
    session.update(runtimeGeneration=generation, runtimeSettings=desired)
    return status
