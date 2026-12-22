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


def edit_index(harmony, lyrics, owner):
    edits = lyrics.get("harmonyEdits")
    if not edits or edits["lineupId"] != harmony.get("lineupId", owner):
        return {}
    ids = {part_id(p, i): i for i, p in enumerate(harmony["parts"]) if i}
    return {(ids[e["target"]["partId"]], e["noteId"]): e["segments"] for e in edits["edits"]
            if e["target"]["partId"] in ids}


def needs_guide(settings, source, pads):
    h = settings.get("harmony", {})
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
                spans = edits.get((i, note.id))
                if not spans or any("pitch" not in s and
                                    note.start_ticks + note.duration_ticks * Fraction(*s["start"]) < length
                                    for s in spans):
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
    if preview is None and not edits and guide is None and h.get("voiceLeading", "parallel") == "parallel":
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
            if "pitch" in segment:
                fixed[i] = transposed_note_number(segment["pitch"], root, key, pair)
            if not 0 <= fixed.get(i, targets[i]) <= 127:
                raise HarmonyRangeError(identity, i + 1, note.pitch, fixed.get(i, targets[i]), identity)
        chord = guide.at(tick) if guide else ()
        allowed = chord_classes(chord, guide.bass, note.pitch, scale) if chord else scale
        if pair != (0, 0):
            allowed = {transposed_note_number(p + 60, root, key, pair) % 12 for p in allowed}
        ahead = upcoming.pop()
        if not chord and mode == "parallel":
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

    def timing_problem(index, identity, bank=None):
        if preview is not None:
            for span in preview:
                if span["partId"] == part_id(h["parts"][index], index) and span["noteId"] == identity:
                    if "short" not in span["warnings"]:
                        span["warnings"].append("short")
            return
        detail = f" · {bank}" if bank else ""
        raise ValueError(f"Harmony {index + 1} · {identity}{detail} · short subdivision")

    for i, section in enumerate(sections):
        cuts = []
        for identity, positions in indices.items():
            timeline = lines[i, identity]
            if len(timeline) > 1 and (timeline[1][0] <= phrase.plan["notes"][positions[0]]["start"]
                                      or timeline[-1][0] >= phrase.plan["notes"][positions[-1]]["end"]):
                timing_problem(i, identity)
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
                section["pitches"][index] = pitch
                if len(timeline) > 1:
                    edges.append(n["end"])
                    for bank in set(rows[i]):
                        p = profiles[bank]
                        frames = [acoustic_frame(e, p.get("sampleRate", 44100), p.get("hop", 512)) for e in edges]
                        if any(a >= b for a, b in zip(frames, frames[1:])):
                            timing_problem(i, identity, p["bankId"])
        if cuts:
            if len(cuts) + len(phrase.note_ids) > 256:
                raise ValueError(f"Harmony {i + 1} · too many subdivisions in one phrase")
            section["cuts"] = sorted(cuts)
    return sections
