"""Project authored clip definitions into the runtime's musical wire serializers.

The authored document is never rewritten into numeric slots. This module has no
backend dependency so the installed CLI uses the same compact schedule protocol.
"""
from copy import deepcopy
from fractions import Fraction

from .clip_transposition import occurrence_loop_path

KEYS = {"sequencer": "tracks", "score": "scoreTracks", "drummer": "drummerTracks", "controller": "controllerSequencers", "arpeggiator": "arpeggiators"}


PERFORMANCE_FORMATS = {1: 23, 2: 24, 3: 25, 4: 26, 5: 28, 6: 30, 7: 31, 8: 32, 9: 33, 10: 34, 11: 35, 12: 36}


def _continuous_source(left, right, duration):
    offset = left["offset"] + left["length"]
    if offset == right["offset"] and left.get("repeat_index_base") == right.get("repeat_index_base"):
        return True
    if "loop_start" in left:
        return False
    if left["mode"] == "once":
        return offset >= duration and right["offset"] >= duration
    return (offset % duration == right["offset"] % duration
            and left.get("repeat_index_base", 0) + offset // duration
            == right.get("repeat_index_base", 0) + right["offset"] // duration)


def instrument_lane_channel(lane, version, instruments):
    if "instrumentId" not in lane:
        return None
    owner = lane["instrumentId"]
    if (version < 7 or lane["source"] not in ("sequencer", "score", "drummer")
            or not isinstance(owner, str) or not 1 <= len(owner) <= 128):
        raise ValueError("Invalid instrument lane binding.")
    return next((b["midiChannel"] for b in instruments if b.get("id") == owner), 0)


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


def window_parts(model):
    """Yield (visible window ID, source part ID) pairs for every lane."""
    for lane in model["lanes"]:
        end, join = None, None
        for clip in sorted(lane["clips"], key=lambda c: c["start"]):
            if not join or join != clip.get("windowGroupId") or end != clip["start"]:
                window = clip["id"]
            yield window, clip["id"]
            end, join = clip["start"] + clip["length"], clip.get("windowGroupId")


def _version_without_groups(sequencer):
    version = 1
    automation = {track["id"] for track in sequencer.get("controllerSequencers", []) if track.get("automationTarget")}
    for lane in sequencer["clipArrangement"]["lanes"]:
        if "instrumentId" in lane:
            return 7
        if "transposeProfiles" in lane:
            version = max(version, 3)
        if lane["id"] in automation:
            version = max(version, 2)
        for item in [*lane["definitions"], *lane["clips"]]:
            if any("loopPlan" in p for p in item.get("transposePlacements", [])):
                version = 6
            elif "windowGroupId" in item or "continuityId" in item:
                version = max(version, 5)
            elif "transposePlacements" in item or "repeatIndexBase" in item:
                version = max(version, 3)
            for child in item.get("children", []):
                if "mode" in child:
                    version = 6
                elif "repeatIndex" in child:
                    version = max(version, 4)
                elif "transpose" in child:
                    version = max(version, 3)
    return version


def update_group_version(sequencer):
    model = sequencer["clipArrangement"]
    if model["version"] >= 11:
        if not model.get("clipGroups"):
            model.pop("clipGroups", None)
        return
    if any("placementCount" in c for lane in model["lanes"] for c in lane["clips"]):
        model["version"] = 10
        if not model.get("clipGroups"):
            model.pop("clipGroups", None)
        return
    if not model.get("clipGroups"):
        model.pop("clipGroups", None)
        model["version"] = _version_without_groups(sequencer)
        return
    seen = set()
    for group in model["clipGroups"]:
        members = group["memberIds"]
        if not isinstance(members, list) or not all(isinstance(i, str) for i in members):
            raise ValueError("Expected clip window IDs.")
        if seen.intersection(members):
            model["version"] = 9
            return
        seen.update(members)
    model["version"] = 8


def track_clip_groups(config):
    """Capture current membership. Supply new-part to original-part IDs after an edit."""
    sequencer = config["sequencer"]
    model = sequencer["clipArrangement"]
    if not model.get("clipGroups"):
        return lambda origins=None: None
    groups = model["clipGroups"]
    owners = {}
    for group in groups:
        for member in group["memberIds"]:
            owners.setdefault(member, []).append(group["id"])
    part_owners = {part: owners.get(window, ()) for window, part in window_parts(model)}

    def finish(origins=None):
        origins = origins or {}
        members = {group["id"]: {} for group in groups}
        window_owners = {}
        for window, part in window_parts(model):
            source = origins.get(part, part)
            if source not in part_owners:
                continue
            owner = part_owners[source]
            if window in window_owners and window_owners[window] != owner:
                raise ValueError("Ungroup the clips before merging across a clip group boundary.")
            window_owners[window] = owner
            for group_id in owner:
                members[group_id][window] = None
        model["clipGroups"] = [
            group if set(group["memberIds"]) == members[group["id"]].keys()
            else {**group, "memberIds": list(members[group["id"]])}
            for group in groups if len(members[group["id"]]) >= 2
        ]
        update_group_version(sequencer)

    return finish


def validate_clip_groups(model, identity):
    if "clipGroups" not in model:
        return
    groups = model["clipGroups"]
    if model["version"] < 8 or not isinstance(groups, list):
        raise ValueError("Invalid clip groups.")
    available = {window for window, _ in window_parts(model)}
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


def has_lane_history(config):
    history = config.get("sequencer", {}).get("clipHistory")
    entries = history.get("entries") if isinstance(history, dict) else None
    return isinstance(entries, list) and any(isinstance(entry, dict) and "deviceChange" in entry for entry in entries)


def project_clips(config):
    result = deepcopy(config)
    sequencer = result["sequencer"]
    model = sequencer.pop("clipArrangement")
    version = model.get("version")
    if type(version) is not int or version not in PERFORMANCE_FORMATS or config.get("version") not in range(23, 38):
        raise ValueError("Unsupported clip arrangement version.")
    minimum = PERFORMANCE_FORMATS[max(version, clip_group_history_version(config))]
    if config["version"] < minimum:
        raise ValueError(f"Clip arrangement or its history requires performance v{minimum}.")
    if sum(not t.get("automationTarget") for t in sequencer.get("controllerSequencers", [])) > 16:
        raise ValueError("At most 16 generic controller sequencers are allowed.")
    from .clip_transposition import validate_transpositions
    identities = set()
    def identity(value):
        if not isinstance(value, str) or not 1 <= len(value) <= 128 or value in identities:
            raise ValueError("Clip identities must be unique nonempty strings.")
        identities.add(value)

    def validate_item(item):
        identity(item["id"])
        if "muted" in item and (version < 12 or "restTicks" in item or item["muted"] is not True):
            raise ValueError("Invalid occurrence mute.")
        if "mode" in item and (version < 6 or "restTicks" in item or item["mode"] not in ("once", "loop")):
            raise ValueError("Invalid occurrence playback mode.")

    for lane in model["lanes"]:
        identity(lane["id"])
        for definition in lane["definitions"]:
            identity(definition["id"])
            for item in definition.get("children", []):
                validate_item(item)
        for clip in lane["clips"]:
            identity(clip["id"])
            for key in ("windowGroupId", "continuityId"):
                if key in clip and (model["version"] < 5 or not isinstance(clip[key], str) or not 1 <= len(clip[key]) <= 128):
                    raise ValueError("Invalid clip window link.")
            for item in clip["children"]:
                validate_item(item)
    validate_transpositions(model, identity)
    validate_clip_groups(model, identity)
    schedules = {}
    silent = set()
    if len(model["lanes"]) > 72 or type(model["end"]) is not int or not 0 < model["end"] <= 20160000000:
        raise ValueError("Invalid clip arrangement extent or lane count.")
    for lane in model["lanes"]:
        tracks = sequencer[KEYS[lane["source"]]]
        track = next(t for t in tracks if t["id"] == lane["id"])
        channel = instrument_lane_channel(lane, model["version"], result.get("instruments", []))
        if "arpeggiatorId" in lane:
            if model["version"] < 11 or lane["source"] not in ("sequencer", "score") or channel is not None:
                raise ValueError("Invalid chord lane binding.")
            channel = next((a["inputChannel"] for a in sequencer["arpeggiators"] if a["id"] == lane["arpeggiatorId"]), 0)
        if "targetInstrumentId" in lane:
            if model["version"] < 11 or lane["source"] != "arpeggiator":
                raise ValueError("Invalid arpeggiator target.")
            target = next((b["midiChannel"] for b in result.get("instruments", []) if b["id"] == lane["targetInstrumentId"]), 0)
            if target:
                track["targetChannel"] = target
            else:
                track["processingMode"] = "mute"
        if channel == 0:
            silent.add(track["id"])
        elif channel is not None:
            track["midiChannel"] = channel
        target = track.get("automationTarget")
        if target:
            if model["version"] < 2 or lane["source"] != "controller":
                raise ValueError("Instrument automation requires clip model v2 and performance v24.")
            nodes = target.get("controllerNodeIds")
            if (not isinstance(target.get("instrumentId"), str) or not 1 <= len(target["instrumentId"]) <= 128
                    or not isinstance(nodes, list) or not 1 <= len(nodes) <= 256
                    or any(not isinstance(n, str) or not 1 <= len(n) <= 256 for n in nodes) or len(set(nodes)) != len(nodes)):
                raise ValueError("Invalid automation target.")
            binding = next((b for b in result.get("instruments", []) if b.get("id") == target["instrumentId"]), None)
            mappings = binding.get("performanceControllerMidiCCs", {}) if binding else {}
            ccs = {mappings[node] for node in target["controllerNodeIds"] if node in mappings}
            if not track.get("automationSuspended") and binding and binding.get("midiChannel", 0) in range(1, 17) and len(ccs) == 1 and all(node in mappings for node in nodes):
                track["targetChannels"] = [binding["midiChannel"]]
                track["controllerNumber"] = next(iter(ccs))
            else:
                track["enabled"] = False
                track["targetChannels"] = track.get("targetChannels", [1])[:1] or [1]
        definitions = {d["id"]: d for d in lane["definitions"]}
        if len(definitions) != len(lane["definitions"]) or not 0 <= len(definitions) <= 512 or len(lane["clips"]) > 2048:
            raise ValueError("Invalid clip definition/clip count.")
        patterns = [d for d in lane["definitions"] if d["kind"] == "pattern"]
        if target and any(not 2 <= len(d["payload"].get("keypoints", [])) <= 10 for d in patterns):
            raise ValueError("Automation curves require 2–10 points.")
        if lane["source"] == "controller":
            for pattern in patterns:
                payload = pattern["payload"]
                duration = payload.get("curveDurationTicks")
                if duration is not None and (not target or type(duration) is not int or not 0 < duration <= 20160000000):
                    raise ValueError("Invalid instrument automation duration.")
                if target:
                    positions = sorted(p["position"] for p in payload["keypoints"])
                    if positions[0] != 0 or positions[-1] != 1 or len(set(positions)) != len(positions):
                        raise ValueError("Automation curves require distinct points and both endpoints.")
        slots = {d["id"]: i for i, d in enumerate(patterns)}
        timing = track.get("timing", {})
        beat = Fraction(20160) if lane["source"] == "arpeggiator" else Fraction(20160 * 4 * timing.get("beatRateDenominator", 1), timing.get("meterDenominator", 4) * timing.get("beatRateNumerator", 1))
        plans, plan_indexes = [], {}
        profiles = {p["id"]: p["plan"] for p in lane.get("transposeProfiles", [])}
        def intern(plan, index=None):
            import json
            if index is not None:
                plan = {"base": next((e["offset"] for e in plan["repetitions"] if e["index"] == index), plan["base"]), "repetitions": []}
            key = json.dumps(plan, sort_keys=True, separators=(",", ":"))
            if key not in plan_indexes:
                plan_indexes[key] = len(plans)
                plans.append(deepcopy(plan))
            return plan_indexes[key]
        loop_lengths = {}
        def leaves(items, rank=3, path=(), refs=(), placements=None, repeat_index=None, inherited_mute=False):
            if not 1 <= len(items) <= 256:
                raise ValueError("Invalid clip child count.")
            spans = []
            for item in items:
                muted = inherited_mute or item.get("muted", False)
                index = item.get("repeatIndex", repeat_index)
                if "repeatIndex" in item and (model["version"] < 4 or "restTicks" in item or type(index) is not int or not 0 <= index <= 40320000000):
                    raise ValueError("Invalid content repetition index.")
                if "restTicks" in item:
                    spans.append({"pad": None, "length": item["restTicks"], **({"transpose_refs": []} if model["version"] >= 3 else {})})
                else:
                    definition = definitions[item["definitionId"]]
                    first_span = len(spans)
                    item_path = (*path, item["id"])
                    contributions = list(refs)
                    if not muted and definition.get("transposeProfileId"):
                        contributions.append(intern(profiles[definition["transposeProfileId"]], index))
                    if not muted and "transpose" in item:
                        contributions.append(intern(item["transpose"], index))
                    if not muted and item_path in placements:
                        record = placements[item_path]
                        contributions.append(intern(record["plan"], index))
                        if "loopPlan" in record:
                            active = loop_path and item_path[:len(loop_path)] == loop_path
                            contributions.append(intern(record["loopPlan"], None if active else 0))
                    child_rank = {"pattern": 0, "group": 1, "supergroup": 2}[definition["kind"]]
                    if child_rank >= rank:
                        raise ValueError("Invalid clip nesting.")
                    if not child_rank:
                        if definition["source"] != lane["source"]:
                            raise ValueError("Invalid clip source.")
                        payload = definition["payload"]
                        extended = payload.get("curveDurationTicks") if lane["source"] == "controller" and track.get("controllerMode", "curve") == "curve" else None
                        duration = Fraction(extended) if extended is not None else payload["lengthBeats"] * beat
                        if extended is not None and (not track.get("automationTarget") or len(payload.get("keypoints", [])) > 10 or type(extended) is not int):
                            raise ValueError("Invalid instrument automation curve.")
                        if duration.denominator != 1:
                            raise ValueError("Clip duration must resolve to exact ticks.")
                        spans.append({"pad": None if muted else slots[definition["id"]], "length": int(duration),
                                      **({"transpose_refs": [] if muted else contributions} if version >= 3 else {})})
                    else:
                        spans.extend(leaves(definition["children"], child_rank, item_path, contributions, placements, index, muted))
                    if item.get("mode") == "loop" and definition["id"] not in loop_lengths:
                        loop_lengths[definition["id"]] = sum(span["length"] for span in spans[first_span:])
                if len(spans) > 65536:
                    raise ValueError("Clip expansion limit exceeded.")
            if any(type(s["length"]) is not int or not 0 < s["length"] <= 20160000000 for s in spans):
                raise ValueError("Invalid clip duration.")
            return spans
        clips = []
        previous_source = None
        for clip in sorted(lane["clips"], key=lambda c: c["start"]):
            records = {tuple(p["path"]): p for p in clip.get("transposePlacements", [])}
            loop = occurrence_loop_path(clip, definitions)
            loop_path = tuple(loop[0]) if loop and any("loopPlan" in p for p in records.values()) else ()
            clips.append({**{k: clip[k] for k in ("id", "start", "length", "offset", "mode")}, "content": leaves(clip["children"], placements=records, repeat_index=clip.get("repeatIndexBase", 0) if loop_path else None), **({"repeat_index_base": clip.get("repeatIndexBase", 0)} if model["version"] >= 3 else {})})
            duration = sum(s["length"] for s in clips[-1]["content"])
            if "placementCount" in clip:
                count = clip["placementCount"]
                if version < 10 or type(count) is not int or not 1 <= count <= 40320000000 or not (loop or clip["mode"] == "loop"):
                    raise ValueError("Invalid finite placement count.")
                clips[-1]["placement_count"] = count
            if clip.get("repeatIndexBase", 0) + ((clip["offset"] + clip["length"] - 1) // duration if clip["mode"] == "loop" else 0) > 40320000000:
                raise ValueError("Logical repetition extent exceeded.")
            if loop_path:
                clips[-1]["loop_transpose_by_iteration"] = True
            if loop:
                clips[-1].update(mode="loop", loop_start=duration - loop_lengths[loop[1]])
            source = clip.get("continuityId")
            if source and source == previous_source and len(clips) > 1:
                left, right = clips[-2:]
                if (left["start"] + left["length"] == right["start"]
                        and left["mode"] == right["mode"] and left.get("placement_count") == right.get("placement_count") and left.get("loop_transpose_by_iteration") == right.get("loop_transpose_by_iteration") and left.get("loop_start") == right.get("loop_start") and left["content"] == right["content"]
                        and _continuous_source(left, right, duration)):
                    left["length"] += right["length"]
                    clips.pop()
            previous_source = source
        schedules[lane["id"]] = {"version": 4 if any("placement_count" in c for c in clips) else 3 if any("loop_start" in c for c in clips) or any("loopPlan" in p for c in lane["clips"] for p in c.get("transposePlacements", [])) else 2 if model["version"] >= 3 else 1, **({"transpose_plans": plans} if model["version"] >= 3 else {}), "end": model["end"], "cycle_ticks": lane["cycleTicks"], "clips": clips}
        # A newly created empty lane still owns a silent source clock. Its empty
        # schedule prevents the fallback shadow pad from emitting notes.
        projected_pads = [deepcopy(d["payload"]) for d in patterns] or deepcopy(track.get("pads", [])[:1])
        track.update(pads=projected_pads, activePad=0, queuedPad=None, queuedEnabled=None,
                     padLoopEnabled=True, padLoopRepeat=False, padLoopPattern={"rootSequence": [], "groups": [], "superGroups": []})
    if silent:
        for key in ("tracks", "scoreTracks", "drummerTracks"):
            sequencer[key] = [t for t in sequencer.get(key, []) if t["id"] not in silent]
        for track in sequencer["tracks"]:
            if track.get("syncToTrackId") in silent:
                track["syncToTrackId"] = None
    return result, schedules, model["end"]


def attach_schedules(wire, schedules, end, config=None):
    config = config or {}
    lanes = config.get("sequencer", {}).get("clipArrangement", {}).get("lanes", [])
    explicit = {lane["id"]: lane["instrumentId"] for lane in lanes
                if lane.get("instrumentId")}
    # Older single-lane songs identify their rack instrument by an unambiguous direct channel.
    channels = {}
    for binding in config.get("instruments", []):
        channel = binding.get("midiChannel")
        channels[channel] = binding.get("id") if channel not in channels else None
    for arp in wire["arpeggiators"]:
        channels.pop(arp["input_channel"], None)
    for key in ("tracks", "score_tracks", "controller_tracks", "arpeggiators"):
        for track in wire[key]:
            identity = track.get("track_id", track.get("arpeggiator_id"))
            if identity.startswith("drumrow:"):
                identity = next((key for key in sorted(schedules, key=len, reverse=True) if identity.startswith("drumrow:" + key + ":")), identity)
            if identity in schedules:
                if key in ("tracks", "score_tracks"):
                    owner = explicit.get(identity) or channels.get(track["midi_channel"])
                    if owner:
                        track["instrument_id"] = owner
                track["clip_schedule"] = schedules[identity]
                if key != "arpeggiators":
                    track.update(pad_loop_enabled=True, pad_loop_sequence=[], queued_pad=None)
    wire["playback_end_step"] = (end + 2519) // 2520
    return wire
