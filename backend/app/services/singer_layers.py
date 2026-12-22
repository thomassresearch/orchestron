"""One pitch timeline for the piano roll, preparation and offline playback."""

from collections import defaultdict
from fractions import Fraction

from backend.app.models.clip_transposition import MODE_INTERVALS, ROOT_PITCH_CLASS, transposed_note_number
from backend.app.models.singer import acoustic_frame
from backend.app.services.singer_harmony import HarmonyRangeError, resolve_sections
from backend.app.services.singer_phrases import RATE, TICKS
from backend.app.services.singer_voicing import chord_classes, choose_voicing, ranges


def part_id(part, index):
    return part.get("partId", f"part-{index}")


def musical_layout(settings, owner):
    """Project active slots before dropping dormant rack settings for synthesis."""
    from backend.app.models.singer import active_parts

    h = settings.get("harmony")
    count = settings.get("count", 1)
    parts = active_parts(h, count) if h else [dict(interval=0, levelDb=0)]
    result = []
    for i, p in enumerate(parts):
        pid = part_id(p, i)
        size = (count + len(parts) - i - 1) // len(parts)
        members = p.get("memberIds") or [f"{pid}-{j}" for j in range(size)]
        order = p.get("memberOrder", members)
        active = set(order[:size])
        result.append(dict(p, partId=pid, memberIds=members, slots=[m for m in members if m in active]))
    if len(parts) == 1:
        result[0]["levelDb"] = 0
        return dict(method="diatonic", lineupId=(h or {}).get("lineupId", owner), parts=result)
    return dict(h, lineupId=h.get("lineupId", owner), parts=result)


class EditIndex(dict):
    """Keep the shared generator isolated from individual singer edits."""

    def __init__(self):
        super().__init__()
        self.members = {}
        self.extra = {}


def edit_index(harmony, lyrics, owner):
    result = EditIndex()
    edits = lyrics.get("harmonyEdits")
    if not edits or edits["lineupId"] != harmony.get("lineupId", owner):
        return result
    ids = {part_id(p, i): i for i, p in enumerate(harmony["parts"])}
    for edit in edits["edits"]:
        target = edit["target"]
        i = ids.get(target["partId"])
        if i is None:
            continue
        note = edit["noteId"]
        if target["kind"] == "member":
            part = harmony["parts"][i]
            member = target["memberId"]
            if member not in part["memberIds"]:
                raise ValueError("missing_harmony_member")
            if member not in part["slots"]:
                continue
            result.members[i, part["slots"].index(member), note] = edit
        elif i:
            result[i, note] = edit["segments"]
        if "segments" in edit:
            result.extra[note] = max(result.extra.get(note, 0), len(edit["segments"]) - 1)
    return result


WHOLE = ({"start": [0, 1], "id": "whole"},)


def inherits(edit, shared, segment):
    if edit is None:
        return True
    if "overrides" in edit:
        return all(o["segmentId"] != segment["id"] for o in edit["overrides"])
    pos = shared.index(segment)
    start = Fraction(*segment["start"])
    end = Fraction(*shared[pos + 1]["start"]) if pos + 1 < len(shared) else 1
    return any("pitch" not in s and start <= Fraction(*s["start"]) < end for s in edit["segments"])


def needs_guide(settings, source, pads):
    h = musical_layout(settings, source.instrument_id)
    if not h.get("reference"):
        return False
    for pad in pads:
        if not pad.vocals:
            continue
        edits = edit_index(h, pad.vocals, source.instrument_id)
        silent = set(pad.vocals.get("silentNoteIds", ()))
        length = pad.length_beats * 4 * TICKS // source.timing.meter_denominator
        for note in pad.notes:
            if note.id in silent or not note.velocity or note.start_ticks >= length:
                continue
            for i in range(1, len(h["parts"])):
                spans = edits.get((i, note.id), WHOLE)
                for segment in spans:
                    if ("pitch" in segment or "generatedPitch" in segment or
                            note.start_ticks + note.duration_ticks * Fraction(*segment["start"]) >= length):
                        continue
                    if any(inherits(edits.members.get((i, j, note.id)), spans, segment)
                           for j in range(len(h["parts"][i]["slots"]))):
                        return True
    return False


def source_bounds(source, timing):
    if not source:
        return {}
    rate = Fraction(timing.beat_rate_denominator, timing.beat_rate_numerator)
    return {n.id: (n.start_ticks * rate, n.duration_ticks * rate) for n in source.notes}


def section_limits(rows, profiles):
    return [[ranges()[d] for b in sorted(set(row)) if (d := profiles[b]["digest"]) in ranges()] for row in rows]


def plan_harmony(pad, phrase, h, rows, original, pair, guide, profiles, tempo, edits, bounds, preview=None):
    """Only a line with an onset may change. Project its timeline onto the shared lyric spans."""
    sections = resolve_sections(pad, phrase, h, rows, original, pair, edits=edits)
    if preview is None and not edits and not edits.members and guide is None and h.get("voiceLeading", "parallel") == "parallel":
        return sections
    root, key = original.scale_root or "C", original.mode or "aeolian"
    custom = h.get("scale", {})
    tonic = ROOT_PITCH_CLASS[custom.get("root", root)]
    scale = tuple((tonic + step) % 12 for step in MODE_INTERVALS[custom.get("mode", key)])
    mode = h.get("voiceLeading", "parallel")
    limits = section_limits(rows, profiles)
    factor = Fraction(60 * RATE, TICKS * tempo)
    origin = phrase.start - phrase.trim
    events = []
    indices = defaultdict(list)
    for j, identity in enumerate(phrase.note_ids):
        indices[identity].append(j)
    for identity in indices:
        note = original.score_by_id[identity]
        start, duration = bounds.get(identity, (note.start, note.end - note.start))
        changes = defaultdict(dict)
        for i in range(len(rows)):
            for segment in edits.get((i, identity), ({"start": [0, 1], "id": "whole"},)):
                offset = Fraction(*segment["start"])
                tick = start + duration * offset if offset else note.start
                if tick < note.end:
                    # An off-grid attack may round up by half a tick. Never order a
                    # tiny first child before its parent, or silently coalesce it.
                    if offset and tick <= note.start:
                        raise ValueError(f"Harmony {i + 1} · {identity} · short subdivision")
                    changes[tick][i] = segment
        for tick, changed in sorted(changes.items()):
            events.append((identity, tick, changed))

    # Look ahead to the next fixed pitch in the same phrase.
    future = {}
    upcoming = []
    for _, _, changed in reversed(events):
        upcoming.append(future.copy())
        for i, segment in changed.items():
            if "pitch" in segment:
                future[i] = transposed_note_number(segment["pitch"], root, key, pair)

    previous = None
    lines = defaultdict(list)
    for identity, tick, changed in events:
        note = original.score_by_id[identity]
        j = indices[identity][0]
        targets = [s["pitches"][j] for s in sections]
        fixed = {i: previous[i] for i in range(len(rows)) if i not in changed}
        for i, segment in changed.items():
            saved = segment.get("pitch", segment.get("generatedPitch"))
            if saved is not None:
                fixed[i] = transposed_note_number(saved, root, key, pair)
            if not 0 <= fixed.get(i, targets[i]) <= 127:
                raise HarmonyRangeError(identity, i + 1, note.pitch, fixed.get(i, targets[i]), identity)
        chord = guide.at(tick) if guide else ()
        allowed = chord_classes(chord, guide.bass, note.pitch, scale) if chord else scale
        if pair != (0, 0):
            allowed = {transposed_note_number(p + 60, root, key, pair) % 12 for p in allowed}
        ahead = upcoming.pop()
        # The melody is fixed by the Score. Stored backing pitches need no voice leading.
        if (not chord and mode == "parallel") or all(i in fixed for i in range(1, len(rows))):
            pitches = [fixed.get(i, target) for i, target in enumerate(targets)]
        else:
            pitches = choose_voicing(targets[0], targets, allowed, previous, mode, limits,
                                     fixed=fixed, upcoming=ahead)
        previous = pitches
        for i, segment in changed.items():
            pitch = pitches[i]
            edge = round(tick * factor) - origin
            lines[i, identity].append((edge, pitch, segment["id"]))
            if preview is None:
                continue
            conflicts = []
            if any((pitch - p) * (targets[i] - targets[k]) <= 0 for k, p in enumerate(pitches) if i != k):
                conflicts.append("crossing")
            if chord and pitch % 12 not in allowed:
                conflicts.append("chord")
            for bank in sorted(set(rows[i])):
                profile = profiles[bank]
                limit = ranges().get(profile["digest"])
                if limit:
                    lo, hi, a, b = limit
                    if not a <= pitch <= b:
                        conflicts.append(("extended" if lo <= pitch <= hi else "outside") + "|" + profile["bankId"])
            preview.append(dict(noteId=identity, partId=part_id(h["parts"][i], i), segmentId=segment["id"],
                                start=segment["start"], pitch=pitch, warnings=conflicts,
                                manual="pitch" in segment, locked=segment.get("locked", False)))

    def project(i, timelines, banks, member=None):
        cuts = []
        pitches = [0] * len(phrase.note_ids)
        for identity, positions in indices.items():
            timeline = timelines.get(identity, lines[i, identity])

            def timing_problem(bank=None, note_id=identity):
                if preview is not None:
                    for span in preview:
                        if (span["partId"] == h["parts"][i]["partId"] and span["noteId"] == note_id
                                and span.get("memberId") in (member, None if note_id not in timelines else member)
                                and "short" not in span["warnings"]):
                            span["warnings"].append("short")
                    return
                detail = f" · {bank}" if bank else ""
                singer = f" · Singer {h['parts'][i]['memberIds'].index(member) + 1}" if member else ""
                raise ValueError(f"Harmony {i + 1}{singer} · {note_id}{detail} · short subdivision")

            if len(timeline) > 1 and (timeline[1][0] <= phrase.plan["notes"][positions[0]]["start"]
                                      or timeline[-1][0] >= phrase.plan["notes"][positions[-1]]["end"]):
                timing_problem()
            for index in positions:
                n = phrase.plan["notes"][index]
                pitch = timeline[0][1]
                edges = [n["start"]]
                for edge, value, segment in timeline[1:]:
                    if edge <= n["start"]:
                        pitch = value
                    elif edge < n["end"]:
                        cuts.append([index, edge, value])
                        edges.append(edge)
                pitches[index] = pitch
                if len(timeline) > 1:
                    edges.append(n["end"])
                    for bank in set(banks):
                        p = profiles[bank]
                        frames = [acoustic_frame(e, p.get("sampleRate", 44100), p.get("hop", 512)) for e in edges]
                        if any(a >= b for a, b in zip(frames, frames[1:])):
                            timing_problem(p["bankId"])
        if len(cuts) + len(phrase.note_ids) > 256:
            raise ValueError(f"Harmony {i + 1} · too many subdivisions in one phrase")
        return dict(pitches=pitches, **({"cuts": sorted(cuts)} if cuts else {}))

    def individual(i, j, bank):
        part = h["parts"][i]
        member = part["slots"][j]
        profile = profiles[bank]
        changes = {}
        for identity in indices:
            edit = edits.members.get((i, j, identity))
            if not edit:
                continue
            note = original.score_by_id[identity]
            start, duration = bounds.get(identity, (note.start, note.end - note.start))
            shared = {sid: pitch for _, pitch, sid in lines[i, identity]}
            inherited = edits.get((i, identity), WHOLE)
            overrides = {item["segmentId"]: item for item in edit.get("overrides", ())}
            timeline = changes[identity] = []
            for segment in edit.get("segments", inherited):
                offset = Fraction(*segment["start"])
                tick = start + duration * offset if offset else note.start
                if tick >= note.end:
                    break
                parent = next(s for s in reversed(inherited) if Fraction(*s["start"]) <= offset)
                override = segment if "segments" in edit else overrides.get(segment["id"], {})
                pitch = (transposed_note_number(override["pitch"], root, key, pair)
                         if "pitch" in override else shared[parent["id"]])
                if not 0 <= pitch <= 127:
                    raise HarmonyRangeError(identity, i + 1, note.pitch, pitch, f"{identity} · {member}")
                edge = round(tick * factor) - origin
                timeline.append((edge, pitch, segment["id"]))
                if preview is None:
                    continue
                conflicts = []
                limit = ranges().get(profile["digest"])
                if limit:
                    lo, hi, a, b = limit
                    if not a <= pitch <= b:
                        conflicts.append(("extended" if lo <= pitch <= hi else "outside") + "|" + profile["bankId"])
                chord = guide.at(tick) if guide else ()
                if chord:
                    allowed = chord_classes(chord, guide.bass, note.pitch, scale)
                    if pair != (0, 0):
                        allowed = {transposed_note_number(p + 60, root, key, pair) % 12 for p in allowed}
                    if pitch % 12 not in allowed:
                        conflicts.append("chord")
                for k, other in enumerate(h["parts"]):
                    if k != i:
                        current = next((v for e, v, _ in reversed(lines[k, identity]) if e <= edge), None)
                        if current is not None and (pitch - current) * (part["interval"] - other["interval"]) <= 0:
                            conflicts.append("crossing")
                            break
                preview.append(dict(noteId=identity, partId=part["partId"], memberId=member, segmentId=segment["id"],
                                    start=segment["start"], pitch=pitch, warnings=conflicts, ownTiming="segments" in edit,
                                    manual="pitch" in override, locked=override.get("locked", False)))
        return changes

    for i, section in enumerate(sections):
        banks = rows[i]
        variants = []
        shared = project(i, {}, [] if edits.members else banks)
        section.update(shared)
        if not edits.members:
            continue
        for j, bank in enumerate(banks):
            timelines = individual(i, j, bank)
            line = project(i, timelines, [bank], h["parts"][i]["slots"][j])
            if line == shared:
                continue
            match = next((v for v in variants if v["pitches"] == line["pitches"] and v.get("cuts") == line.get("cuts")), None)
            if match is None:
                match = dict(line, members=[])
                variants.append(match)
            match["members"].append(j)
        if variants:
            if i and len(variants) == 1 and len(variants[0]["members"]) == len(banks):
                section.pop("cuts", None)
                section.update({k: v for k, v in variants[0].items() if k != "members"})
            else:
                section["variants"] = variants
    return sections
