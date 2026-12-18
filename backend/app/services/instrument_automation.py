"""Validate derived routing against the actual rack, for live and offline playback."""


def validate_automation_routing(config, instruments, proposed_mappings=None, *, patch_ccs=None, channels=None):
    """Return lanes whose destination is unavailable, independently of transport intent."""
    assignments = {item.id: item for item in instruments}
    suspended = set()
    seen = set()
    for track in config.controller_tracks:
        target = track.automation_target
        if target is None:
            continue
        assignment = assignments.get(target.instrument_id)
        mappings = ((proposed_mappings or {}).get(target.instrument_id, assignment.performance_controller_midi_ccs)
                    if assignment else {})
        if assignment:
            static = (patch_ccs.get(assignment.patch_id, {}) if patch_ccs is not None
                      else getattr(assignment, "_static_ccs", {}))
            mappings = {**mappings, **static}
        ccs = {mappings[node] for node in target.controller_node_ids if node in mappings}
        channel = (channels.get(target.instrument_id, 0) if channels is not None else
                   getattr(assignment, "controller_channel", getattr(assignment, "midi_channel", 0)))
        if not assignment or not 1 <= channel <= 16 or len(ccs) != 1 or any(node not in mappings for node in target.controller_node_ids):
            if track.enabled:
                raise ValueError("Unmapped instrument automation must be suspended.")
            suspended.add(track.track_id)
            continue
        cc = next(iter(ccs))
        if track.controller_number != cc or track.target_channels != [channel]:
            raise ValueError("Automation MIDI CC and channel must match the owning rack instrument.")
        key = (target.instrument_id, cc)
        if key in seen:
            raise ValueError("Only one automation lane per rack instrument and MIDI CC is allowed.")
        seen.add(key)
    return suspended
