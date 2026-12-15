"""Persisted clip references and bounds. Legacy formats remain unchanged."""
from fractions import Fraction

from backend.app.models.clip_arrangement import MAX_CLIP_TICKS
from backend.app.models.markov_presets import validate_markov_presets

SOURCE_KEYS = {"sequencer": "tracks", "score": "scoreTracks", "drummer": "drummerTracks", "controller": "controllerSequencers", "arpeggiator": "arpeggiators"}
# Indexed by authored clip version, starting at v1.
PERFORMANCE_FORMATS = (23, 24, 25, 26, 28, 30, 31, 32, 33, 34, 35, 36)
RECOVERY_FORMATS = (5, 6, 7, 8, 10, 12, 13, 14, 15, 16, 17, 18)


def latest_document_version(recovery: bool) -> int:
    return 20 if recovery else 38


def clip_group_history_version(document):
    history = document.get("sequencer", {}).get("clipHistory")
    entries = history.get("entries") if isinstance(history, dict) else None
    version = 0
    for entry in entries if isinstance(entries, list) else ():
        if not isinstance(entry, dict):
            continue
        if history.get("version") == 1:
            for snapshot in (entry.get("before"), entry.get("after")):
                if isinstance(snapshot, dict) and snapshot.get("version") in (8, 9, 10, 11, 12):
                    version = max(version, snapshot["version"])
        if not isinstance(entry.get("changes"), list):
            continue
        for change in entry["changes"]:
            if not isinstance(change, dict):
                continue
            path = change.get("path")
            if path == ["version"]:
                for value in (change.get("before"), change.get("after")):
                    if value in (9, 10, 11, 12):
                        version = max(version, value)
            if isinstance(path, list) and path[:1] == ["clipGroups"]:
                version = max(version, 8)
    return version


def validate_clip_groups(model, identity):
    if "clipGroups" not in model:
        return
    groups = model["clipGroups"]
    if model["version"] < 8 or not isinstance(groups, list):
        raise ValueError("Invalid clip groups.")
    available = set()
    for lane in model["lanes"]:
        end, join = None, None
        for clip in sorted(lane["clips"], key=lambda c: c["start"]):
            if not join or join != clip.get("windowGroupId") or end != clip["start"]:
                available.add(clip["id"])
            end, join = clip["start"] + clip["length"], clip.get("windowGroupId")
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError("Invalid clip group.")
        identity(group.get("id"))
        label, members = group.get("label"), group.get("memberIds")
        if (not isinstance(label, str) or not label.strip() or len(label) > 128
                or not isinstance(members, list) or len(members) < 2):
            raise ValueError("A clip group needs a label and at least two windows.")
        within_group = set()
        for member in members:
            if not isinstance(member, str) or member not in available or member in within_group:
                raise ValueError("Clip group members must identify distinct visible windows valid for this format.")
            within_group.add(member)
        if model["version"] < 9:
            available.difference_update(within_group)


def _integer(value, minimum=0, maximum=MAX_CLIP_TICKS):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError("Clip values require bounded integer ticks.")
    return value


def _validate_controller_gates(sequencer, version, recovery):
    tracks = sequencer.get("controllerSequencers", [])
    if not isinstance(tracks, list):
        raise ValueError("Controller sequencers must be a list.")
    for track in tracks:
        if not isinstance(track, dict):
            continue
        pads = track.get("pads", [])
        if not isinstance(pads, list):
            raise ValueError("Controller pads must be a list.")
        if not (track.get("controllerMode") == "gate" or "gatePercent" in track
                or any(isinstance(p, dict) and "gateSteps" in p for p in pads)):
            continue
        if type(version) is not int or not (19 if recovery else 37) <= version <= latest_document_version(recovery):
            raise ValueError("Gate Mode requires performance v37 or recovery v19.")
        _integer(track.get("gatePercent", 50), 1, 99)
        _integer(track.get("resetValue", 0), 0, 127)
        for pad in pads:
            if isinstance(pad, dict) and "gateSteps" in pad:
                from backend.app.models.session import SessionControllerSequencerPadConfig
                SessionControllerSequencerPadConfig(pad_index=0, gate_steps=pad["gateSteps"])


def _validate_mixer_version(document, sequencer, recovery):
    from backend.app.models.audio import MixerState

    version = document.get("version")
    minimum = 20 if recovery else 38
    mixers = [document.get("mixer")]
    history = sequencer.get("clipHistory")
    entries = history.get("entries") if isinstance(history, dict) else None
    for entry in entries if isinstance(entries, list) else ():
        if not isinstance(entry, dict):
            continue
        deletion, material = entry.get("instrumentDeletion"), entry.get("material")
        racks = material.get("racks") if isinstance(material, dict) else None
        if isinstance(racks, list):
            mixers.extend(r.get("mixer") for r in racks if isinstance(r, dict))
        if isinstance(deletion, dict) and isinstance(deletion.get("rack"), dict):
            mixers.append(deletion["rack"].get("mixer"))
    for raw in mixers:
        if isinstance(raw, dict):
            state = MixerState.model_validate(raw)
            if (state.midi_channel != 16 or state.has_cc_assignments) and (type(version) is not int or version < minimum):
                raise ValueError("Mixer MIDI requires performance v38 or recovery v20.")


def validate_authored_clips(document, *, recovery=False):
    if isinstance(document, dict) and "markovPresets" in document:
        validate_markov_presets(document["markovPresets"])
    sequencer = document.get("sequencer", {}) if isinstance(document, dict) else {}
    if isinstance(document, dict) and isinstance(sequencer, dict):
        _validate_mixer_version(document, sequencer, recovery)
        _validate_controller_gates(sequencer, document.get("version"), recovery)
    if not isinstance(sequencer, dict) or "clipArrangement" not in sequencer:
        if isinstance(sequencer, dict) and any(isinstance(t, dict) and t.get("automationTarget") for t in sequencer.get("controllerSequencers", [])):
            raise ValueError("Instrument automation requires a clip arrangement.")
        return document
    formats = RECOVERY_FORMATS if recovery else PERFORMANCE_FORMATS
    version = document.get("version")
    maximum = latest_document_version(recovery)
    model = sequencer["clipArrangement"]
    clip_version = model.get("version") if isinstance(model, dict) else None
    if type(clip_version) is not int or not 1 <= clip_version <= len(formats):
        raise ValueError("Unsupported clip arrangement version.")
    if type(version) is not int or not formats[clip_version - 1] <= version <= maximum:
        kind = "app state" if recovery else "performance"
        raise ValueError(f"Clip arrangement v{clip_version} requires {kind} v{formats[clip_version - 1]}–{maximum}.")
    history = sequencer.get("clipHistory")
    entries = history.get("entries") if isinstance(history, dict) else None
    lane_history = isinstance(entries, list) and any(isinstance(e, dict) and "deviceChange" in e for e in entries)
    group_version = clip_group_history_version(document)
    if group_version and version < formats[group_version - 1]:
        raise ValueError("Clip group history requires a newer saved format.")
    if lane_history and version < formats[6]:
        raise ValueError("Instrument lanes require performance v31 or app state v13.")
    _integer(model.get("revision"))
    end = _integer(model.get("end"), 1)
    lanes = model.get("lanes")
    if not isinstance(lanes, list) or len(lanes) > 72:
        raise ValueError("Invalid clip lane count.")
    if sum(not t.get("automationTarget") for t in sequencer.get("controllerSequencers", [])) > 16:
        raise ValueError("At most 16 generic controller sequencers are allowed.")
    seen = set()
    bound_routes = set()

    def identity(value):
        if not isinstance(value, str) or not 1 <= len(value) <= 128 or value in seen:
            raise ValueError("Clip identities must be unique nonempty strings.")
        seen.add(value)

    score_count = 0
    for lane in lanes:
        if not isinstance(lane, dict):
            raise ValueError("Invalid clip lane.")
        identity(lane.get("id"))
        source = lane.get("source")
        if source not in SOURCE_KEYS:
            raise ValueError("Invalid clip source type.")
        tracks = sequencer.get(SOURCE_KEYS[source], [])
        if not isinstance(tracks, list) or any(not isinstance(t, dict) for t in tracks):
            raise ValueError("Invalid clip sources.")
        track = next((t for t in tracks if t.get("id") == lane["id"]), None)
        if track is None:
            raise ValueError("Missing clip source lane.")
        if "arpeggiatorId" in lane:
            arp_id = lane["arpeggiatorId"]
            if (clip_version < 11 or source not in ("sequencer", "score") or "instrumentId" in lane
                    or not isinstance(arp_id, str) or not 1 <= len(arp_id) <= 128
                    or not any(isinstance(a, dict) and a.get("source") == "arpeggiator" and a.get("id") == arp_id for a in lanes)):
                raise ValueError("Invalid chord lane binding.")
        if "targetInstrumentId" in lane:
            target_id = lane["targetInstrumentId"]
            if (clip_version < 11 or source != "arpeggiator"
                    or target_id is not None and (not isinstance(target_id, str) or not 1 <= len(target_id) <= 128)):
                raise ValueError("Invalid arpeggiator destination.")
        if "instrumentId" in lane:
            owner = lane["instrumentId"]
            if model["version"] < 7 or source == "arpeggiator" or not isinstance(owner, str) or not 1 <= len(owner) <= 128:
                raise ValueError("Invalid instrument lane binding.")
            if source == "controller":
                instruments = document.get("instruments", document.get("sequencerInstruments", []))
                binding = next((i for i in instruments if isinstance(i, dict) and i.get("id") == owner), None)
                channels = track.get("targetChannels")
                if track.get("automationTarget") is not None or not isinstance(channels, list) or len(channels) != 1:
                    raise ValueError("An instrument controller requires one MIDI channel and a configurable CC.")
                _integer(channels[0], 1, 16)
                _integer(track.get("controllerNumber"), 0, 127)
                if binding and binding.get("midiChannel") and channels != [binding["midiChannel"]]:
                    raise ValueError("Controller routing must match its instrument.")
        target = track.get("automationTarget")
        if target is not None:
            from backend.app.models.session import AutomationTarget
            if source != "controller" or model["version"] < 2 or not isinstance(target, dict):
                raise ValueError("Automation targets require controller lanes in clip model v2.")
            AutomationTarget(instrument_id=target.get("instrumentId"), controller_node_ids=target.get("controllerNodeIds"))
            instruments = document.get("instruments", document.get("sequencerInstruments", []))
            owner = next((i for i in instruments if isinstance(i, dict) and i.get("id") == target["instrumentId"]), None)
            if owner:
                mappings = owner.get("performanceControllerMidiCCs", {})
                ccs = {mappings[n] for n in target["controllerNodeIds"] if n in mappings}
                if len(ccs) == 1 and 1 <= owner.get("midiChannel", 0) <= 16:
                    cc = next(iter(ccs))
                    if track.get("controllerNumber") != cc or track.get("targetChannels") != [owner["midiChannel"]]:
                        raise ValueError("Automation routing must match its rack instance.")
                    route = (target["instrumentId"], cc)
                    if route in bound_routes:
                        raise ValueError("Duplicate instrument/CC automation lane.")
                    bound_routes.add(route)
            for pad in track.get("pads", []):
                _validate_pattern_payload(source, pad, target)
        timing = track.get("timing", {})
        if not isinstance(timing, dict):
            raise ValueError("Invalid clip timing.")
        denominator = _integer(timing.get("beatRateDenominator", 1), 1, 64)
        numerator = _integer(timing.get("beatRateNumerator", 1), 1, 64)
        meter = _integer(timing.get("meterDenominator", 4), 1, 64)
        beat = Fraction(20160) if source == "arpeggiator" else Fraction(20160 * 4 * denominator, meter * numerator)
        if beat.denominator != 1:
            raise ValueError("Clip timing must resolve exactly.")
        definitions, clips = lane.get("definitions"), lane.get("clips")
        if not isinstance(definitions, list) or len(definitions) > 512 or not isinstance(clips, list) or len(clips) > 2048:
            raise ValueError("Clip resource limit exceeded.")
        if any(not isinstance(d, dict) or not isinstance(d.get("id"), str) for d in definitions) or any(not isinstance(c, dict) for c in clips):
            raise ValueError("Invalid clip definitions or windows.")
        defs = {d["id"]: d for d in definitions}
        cycle = lane.get("cycleTicks")
        if cycle is not None:
            _integer(cycle, 1)
        lengths = {}
        leaf_counts = {}

        def resolve(items, level, check_ids=False):
            if not isinstance(items, list) or not 1 <= len(items) <= 256:
                raise ValueError("Clip content requires 1–256 items.")
            total = count = 0
            for item in items:
                if not isinstance(item, dict):
                    raise ValueError("Invalid clip child.")
                if "muted" in item and (clip_version < 12 or "restTicks" in item or item["muted"] is not True):
                    raise ValueError("Invalid occurrence mute.")
                if "mode" in item and (model["version"] < 6 or "restTicks" in item or item["mode"] not in ("once", "loop")):
                    raise ValueError("Invalid occurrence playback mode.")
                if check_ids:
                    identity(item.get("id"))
                if "restTicks" in item:
                    total += _integer(item["restTicks"], 1)
                    count += 1
                else:
                    d = defs.get(item.get("definitionId"))
                    if not d:
                        raise ValueError("Missing clip definition.")
                    rank = {"pattern": 0, "group": 1, "supergroup": 2}.get(d.get("kind"), 3)
                    if rank >= level:
                        raise ValueError("Invalid or cyclic clip nesting.")
                    if d["id"] not in lengths:
                        length, leaves = resolve(d.get("children"), rank)
                        lengths[d["id"]], leaf_counts[d["id"]] = length, leaves
                    total += lengths[d["id"]]
                    count += leaf_counts[d["id"]]
                if count > 65536:
                    raise ValueError("Clip content expansion limit exceeded.")
            return _integer(total, 1), count

        for d in definitions:
            identity(d.get("id"))
            if not isinstance(d.get("name"), str) or not d["name"].strip() or len(d["name"]) > 128:
                raise ValueError("Invalid clip definition name.")
            _integer(d.get("revision"))
            if d.get("kind") == "pattern":
                if d.get("source") != source or not isinstance(d.get("payload"), dict):
                    raise ValueError("Clip pattern source mismatch.")
                payload = d["payload"]
                _validate_pattern_payload(source, payload, target)
                length = _integer(payload.get("lengthBeats"), 1, 8192 if source == "score" else 32 if source == "controller" else 16)
                duration = payload.get("curveDurationTicks") if source == "controller" and track.get("controllerMode", "curve") == "curve" else None
                lengths[d["id"]], leaf_counts[d["id"]] = _integer(duration if duration is not None else length * int(beat), 1), 1
                if source == "score":
                    from backend.app.models.session import SessionScoreNoteConfig
                    notes = payload.get("notes", [])
                    if not isinstance(notes, list) or len(notes) > 10000 or any(not isinstance(n, dict) for n in notes) or len({n.get("id") for n in notes}) != len(notes):
                        raise ValueError("Invalid clip score notes.")
                    for n in notes:
                        SessionScoreNoteConfig(id=n.get("id"), pitch=n.get("pitch"), velocity=n.get("velocity"), start_ticks=n.get("startTicks"), duration_ticks=n.get("durationTicks"))
                    score_count += len(notes)
                    if score_count > 50000:
                        raise ValueError("Clip score capacity exceeded.")
            elif d.get("kind") not in ("group", "supergroup"):
                raise ValueError("Unknown clip definition type.")
        for d in definitions:
            if d["kind"] != "pattern":
                resolve(d.get("children"), 1 if d["kind"] == "group" else 2, True)
        previous_end = 0
        for clip in sorted(clips, key=lambda c: _integer(c.get("start"))):
            identity(clip.get("id"))
            for key in ("windowGroupId", "continuityId"):
                if key in clip and (model["version"] < 5 or not isinstance(clip[key], str) or not 1 <= len(clip[key]) <= 128):
                    raise ValueError("Invalid clip window link.")
            start = _integer(clip.get("start"))
            finish = start + _integer(clip.get("length"), 1)
            _integer(clip.get("offset"))
            if start < previous_end or finish > end or cycle is not None and finish > cycle:
                raise ValueError("Clip overlap or invalid extent.")
            if clip.get("mode") not in ("once", "loop") or not isinstance(clip.get("name"), str) or not 1 <= len(clip["name"]) <= 128:
                raise ValueError("Invalid clip name or mode.")
            previous_end = finish
            duration, _ = resolve(clip.get("children"), 3, True)
            if "placementCount" in clip:
                if model["version"] < 10:
                    raise ValueError("Finite placements require clip model v10.")
                _integer(clip["placementCount"], 1, 2 * MAX_CLIP_TICKS)
                from backend.app.models.clip_transposition_validation import occurrence_loop_path
                if clip["mode"] != "loop" and not occurrence_loop_path(clip, defs):
                    raise ValueError("A counted sequence needs a repeat source.")
            base = _integer(clip.get("repeatIndexBase", 0), 0, 40320000000)
            _integer(base + ((clip["offset"] + clip["length"] - 1) // duration if clip["mode"] == "loop" else 0), 0, 40320000000)
    from backend.app.models.clip_transposition_validation import validate_transpositions
    validate_transpositions(model, identity)
    validate_clip_groups(model, identity)
    return document


def _validate_pattern_payload(source, payload, target=None):
    """Use existing musical validators without normalizing or dropping authored fields."""
    import re
    from backend.app.models.session import (
        ArpeggiatorPadConfig, SessionControllerSequencerPadConfig,
        SessionSequencerPadConfig, SessionSequencerStepConfig,
    )
    def wire(value):
        if isinstance(value, list):
            return [wire(item) for item in value]
        if isinstance(value, dict):
            return {re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower(): wire(item) for key, item in value.items()}
        return value
    if source == "arpeggiator":
        ArpeggiatorPadConfig.model_validate(wire(payload))
    elif source == "controller":
        if not isinstance(payload.get("steps"), list) or not isinstance(payload.get("keypoints"), list):
            raise ValueError("Controller patterns require both steps and keypoints.")
        SessionControllerSequencerPadConfig.model_validate({**wire(payload), "pad_index": 0})
        points = payload["keypoints"]
        if target is not None and len(points) > 10:
            raise ValueError("Automation curves allow at most 10 points including endpoints.")
        if payload.get("curveDurationTicks") is not None:
            if target is None:
                raise ValueError("Extended curves require an automation target.")
            _integer(payload["curveDurationTicks"], 1)
        if len(points) < 2 or len({p.get("id") for p in points}) != len(points):
            raise ValueError("Curve points require distinct IDs and both endpoints.")
        positions = sorted(p["position"] for p in points)
        if positions[0] != 0 or positions[-1] != 1 or len(set(positions)) != len(positions):
            raise ValueError("Curve positions require distinct points and both endpoints.")
    elif source == "sequencer":
        if not isinstance(payload.get("steps"), list):
            raise ValueError("Melodic patterns require steps.")
        SessionSequencerPadConfig.model_validate({**wire(payload), "pad_index": 0})
    elif source == "drummer":
        rows = payload.get("rows")
        if not isinstance(rows, list) or len(rows) > 128 or any(not isinstance(row, dict) for row in rows):
            raise ValueError("Invalid drummer rows.")
        if len({row.get("rowId") for row in rows}) != len(rows):
            raise ValueError("Duplicate drummer row.")
        for row in rows:
            steps = row.get("steps")
            if not isinstance(steps, list) or len(steps) > 128 or any(not isinstance(step, dict) for step in steps):
                raise ValueError("Invalid drummer steps.")
            for step in steps:
                SessionSequencerStepConfig.model_validate(wire(step))
