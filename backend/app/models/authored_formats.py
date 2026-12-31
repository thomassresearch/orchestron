"""Feature requirements shared with the standalone Performance Creator.

Keep this module dependency-free. Run tools/sync_skill_contracts.py after changes.
"""

from typing import NamedTuple

from .singer import editable_harmony, member_harmony, part_expression, singer_features

# Indexed by clip model version. Working copies and recovery have separate formats.
PERFORMANCE_FORMATS = {1: 23, 2: 24, 3: 25, 4: 26, 5: 28, 6: 30, 7: 31, 8: 32, 9: 33, 10: 34, 11: 35, 12: 36, 13: 41, 14: 42, 15: 43, 16: 44}
RECOVERY_FORMATS = {1: 5, 2: 6, 3: 7, 4: 8, 5: 10, 6: 12, 7: 13, 8: 14, 9: 15, 10: 16, 11: 17, 12: 18, 13: 23, 14: 24, 15: 25, 16: 26}


class Requirements(NamedTuple):
    history_version: int
    lane_history: bool
    gate: bool
    mixer_midi: bool
    no_startup_reset: bool
    effect_midi: bool = False
    singer: bool = False
    editable: bool = False
    members: bool = False
    expression: bool = False

    def minimum(self, clip_version, *, recovery=False):
        formats = RECOVERY_FORMATS if recovery else PERFORMANCE_FORMATS
        model = max(clip_version, self.history_version, 7 if self.lane_history else 0)
        if self.expression or model == 16:
            return 26 if recovery else 44
        if self.members or model == 15:
            return 25 if recovery else 43
        if self.editable or model == 14:
            return 24 if recovery else 42
        if self.singer or model == 13:
            return 23 if recovery else 41
        if self.effect_midi:
            return 22 if recovery else 40
        if self.no_startup_reset:
            return 21 if recovery else 39
        if self.mixer_midi:
            return 20 if recovery else 38
        if self.gate:
            return 19 if recovery else 37
        return formats.get(model, 4 if recovery else 22)


def _objects(value):
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                yield item


def uses_gate(track):
    return (track.get("controllerMode") == "gate" or "gatePercent" in track
            or any("gateSteps" in pad for pad in _objects(track.get("pads"))))


def effect_midi(binding):
    if not isinstance(binding, dict):
        return False
    value = binding.get("controllerMidiChannel", "auto")
    if value not in ("auto", "off") and (type(value) is not int or not 1 <= value <= 16):
        raise ValueError("Controller MIDI channel must be auto, off or 1–16.")
    if binding.get("midiChannel") != 0:
        if value != "auto":
            raise ValueError("Separate controller channels require Continuous instruments.")
        return False
    return value != "auto" or bool(binding.get("performanceControllerMidiCCs"))


def controller_channel(binding, document):
    if binding.get("midiChannel"):
        return binding["midiChannel"]
    choice = binding.get("controllerMidiChannel", "auto")
    if choice != "auto":
        return 0 if choice == "off" else choice
    owners = (document.get("audioGraph") or {}).get("insertOwners", {})
    owner = owners.get(binding.get("id"))
    rack = document.get("instruments", document.get("sequencerInstruments", []))
    source = next((b.get("midiChannel") for b in _objects(rack) if owner and b.get("id") == owner), None)
    return source or (document.get("mixer") or {}).get("midiChannel", 16)


def requirements(document, check_mixer, check_gate=uses_gate):
    """Scan live and reversible features once. Keep validating even after finding the latest format."""
    sequencer = document.get("sequencer") or {}
    history = sequencer.get("clipHistory")
    history = history if isinstance(history, dict) else {}
    version = 0
    lanes = gate = no_startup_reset = False

    def controller(track):
        nonlocal no_startup_reset, gate
        skip = track.get("noStartupReset", False)
        if not isinstance(skip, bool):
            raise ValueError("noStartupReset must be a boolean.")
        no_startup_reset |= skip
        gate |= check_gate(track)

    effects = False
    for binding in _objects(document.get("instruments", document.get("sequencerInstruments"))):
        effects |= effect_midi(binding)
    mixer_midi = check_mixer(document.get("mixer"))
    for track in _objects(sequencer.get("controllerSequencers")):
        controller(track)
    for entry in _objects(history.get("entries")):
        lanes |= "deviceChange" in entry or "material" in entry
        if history.get("version") == 1:
            for snapshot in (entry.get("before"), entry.get("after")):
                value = snapshot.get("version") if isinstance(snapshot, dict) else None
                if type(value) is int and value in PERFORMANCE_FORMATS:
                    version = max(version, value)
        for change in _objects(entry.get("changes")):
            path = change.get("path")
            if path == ["version"]:
                for value in (change.get("before"), change.get("after")):
                    if type(value) is int and value in PERFORMANCE_FORMATS:
                        version = max(version, value)
            if isinstance(path, list) and path[:1] == ["clipGroups"]:
                version = max(version, 8)
        change = entry.get("deviceChange")
        if isinstance(change, dict) and change.get("source") == "controller" and isinstance(change.get("device"), dict):
            controller(change["device"])
        for key in ("instrumentDeletion", "material"):
            edit = entry.get(key)
            if not isinstance(edit, dict):
                continue
            for rack in _objects([edit.get("rack")] if key == "instrumentDeletion" else edit.get("racks")):
                mixer_midi |= check_mixer(rack.get("mixer"))
                for item in _objects(rack.get("bindings")):
                    effects |= effect_midi(item.get("binding"))
            for device in _objects(edit.get("devices")):
                if device.get("source") == "controller" and isinstance(device.get("device"), dict):
                    controller(device["device"])
    return Requirements(version, lanes, gate, mixer_midi, no_startup_reset, effects, singer_features(document), editable_harmony(document), member_harmony(document), part_expression(document))
