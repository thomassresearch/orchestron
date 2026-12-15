"""Feature requirements shared with the standalone Performance Creator.

Keep this module dependency-free. Run tools/sync_skill_contracts.py after changes.
"""

from typing import NamedTuple

# Indexed by clip model version. Working copies and recovery have separate formats.
PERFORMANCE_FORMATS = {1: 23, 2: 24, 3: 25, 4: 26, 5: 28, 6: 30, 7: 31, 8: 32, 9: 33, 10: 34, 11: 35, 12: 36}
RECOVERY_FORMATS = {1: 5, 2: 6, 3: 7, 4: 8, 5: 10, 6: 12, 7: 13, 8: 14, 9: 15, 10: 16, 11: 17, 12: 18}


class Requirements(NamedTuple):
    history_version: int
    lane_history: bool
    gate: bool
    mixer_midi: bool
    no_startup_reset: bool

    def minimum(self, clip_version, *, recovery=False):
        formats = RECOVERY_FORMATS if recovery else PERFORMANCE_FORMATS
        model = max(clip_version, self.history_version, 7 if self.lane_history else 0)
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
            for device in _objects(edit.get("devices")):
                if device.get("source") == "controller" and isinstance(device.get("device"), dict):
                    controller(device["device"])
    return Requirements(version, lanes, gate, mixer_midi, no_startup_reset)
