"""Read-only musical handoff report for one paged clip window."""

from collections import Counter, defaultdict
from fractions import Fraction

from .clip_arrangement import window_parts
from .song_model import beat_ticks, fingerprint, find, lane_for, model, source_for
from .song_occurrences import tones
from .song_transpose import contributions, pitch


def notes_in_window(definition, timing, beat, start, end):
    payload = definition["payload"]
    if definition["source"] == "score":
        rate = Fraction(timing["beatRateDenominator"], timing["beatRateNumerator"])
        for note in payload["notes"]:
            at = round(note["startTicks"] * rate)
            off = round((note["startTicks"] + note["durationTicks"]) * rate)
            if note["velocity"] and at < end and off > start:
                yield note["pitch"]
    elif definition["source"] == "sequencer":
        step_ticks = Fraction(beat, timing["stepsPerBeat"])
        steps = payload["steps"][: payload["lengthBeats"] * timing["stepsPerBeat"]]
        for index, cell in enumerate(steps):
            cell = cell if isinstance(cell, dict) else {"note": cell}
            note = cell.get("note")
            if note is None or cell.get("hold") or cell.get("velocity") == 0:
                continue
            stop = index + 1
            while stop < len(steps) and isinstance(steps[stop], dict) and steps[stop].get("hold"):
                stop += 1
            attack = step_ticks * (index + Fraction(cell.get("timingOffsetPercent", 0), 100))
            if attack < end and stop * step_ticks > start:
                yield from note if isinstance(note, list) else tones(note, cell.get("chord", "none"))


def review(config, lane_id, clip_id, start, end, offset, limit):
    from .song_inspect import inspect, page

    arrangement = model(config)
    memberships = defaultdict(list)
    for group in arrangement.get("clipGroups", []):
        for member in group["memberIds"]:
            memberships[member].append(group)
    owners = {part: window for window, part in window_parts(arrangement)}
    if clip_id is None:
        rows = []
        for lane in arrangement["lanes"]:
            if lane_id and lane["id"] != lane_id:
                continue
            for clip in sorted(lane["clips"], key=lambda c: c["start"]):
                if (
                    start is not None
                    and clip["start"] + clip["length"] <= start
                    or end is not None
                    and clip["start"] >= end
                ):
                    continue
                groups = memberships[owners[clip["id"]]]
                group = groups[0] if groups else {}
                rows.append(
                    {
                        "laneId": lane["id"],
                        "clipId": clip["id"],
                        "name": clip["name"],
                        "start": clip["start"],
                        "length": clip["length"],
                        "groupId": group.get("id"),
                        "section": group.get("label"),
                        "groups": [{"id": g["id"], "label": g["label"]} for g in groups],
                    }
                )
        return page(rows, offset, limit)
    lane = lane_for(config, lane_id)
    clip = find(lane["clips"], clip_id)
    window = inspect(
        config,
        lane_id=lane_id,
        clip_id=clip_id,
        view="window",
        start=clip["start"] if start is None else start,
        end=clip["start"] + clip["length"] if end is None else end,
        offset=offset,
        limit=limit,
    )
    uses = Counter(i.get("definitionId") for c in [*lane["clips"], *lane["definitions"]] for i in c.get("children", []))
    signatures = {}
    duplicates = defaultdict(list)
    definitions = {d["id"]: d for d in lane["definitions"]}
    for d in definitions.values():
        if d["kind"] == "pattern":
            payload = dict(d["payload"])
            if "notes" in payload:
                payload["notes"] = [{k: v for k, v in n.items() if k != "id"} for n in payload["notes"]]
            signatures[d["id"]] = fingerprint(payload)
            duplicates[signatures[d["id"]]].append(d["id"])
    timing = source_for(config, lane).get("timing", {})
    for row in window["items"]:
        d = definitions.get(row["definitionId"])
        if not d:
            continue
        row["directUses"] = uses[d["id"]]
        row["duplicateCandidates"] = [i for i in duplicates[signatures[d["id"]]] if i != d["id"]]
        if lane["source"] in ("score", "sequencer"):
            shift = contributions(config, row["target"])["effective"]
            original = notes_in_window(
                d, timing, beat_ticks(config, lane), row["sourceOffset"], row["sourceOffset"] + row["length"]
            )
            payload = d["payload"]
            pitches = [pitch(n, payload["scaleRoot"], payload["mode"], shift) for n in original]
            sounded = [n for n in pitches if n is not None]
            row.update(pitchRange=[min(sounded), max(sounded)] if sounded else None, omittedNotes=pitches.count(None))
    return window
