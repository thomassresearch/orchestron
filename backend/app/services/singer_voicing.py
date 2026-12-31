"""Resolve authored guide patterns and choose harmony notes during phrase preparation."""

from bisect import bisect_right
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import yaml


class SingerReferenceError(ValueError):
    """An authored reference must be repaired before preparing new audio."""

    def __init__(self, message, code="missing_reference"):
        self.code = code
        super().__init__(message)


@dataclass(frozen=True)
class Guide:
    length: int
    starts: tuple
    pitches: tuple
    bass: bool

    def at(self, tick):
        # Sustain the latest harmony through rests. Leave an initial pickup unharmonized by the guide.
        index = bisect_right(self.starts, tick % self.length) - 1
        return self.pitches[index] if index >= 0 else ()


def resolve_guide(settings, source, request, config):
    ref = settings.get("harmony", {}).get("reference")
    if not ref:
        return None
    identity = ref["trackId"]
    if source.track_id == identity or identity.startswith("drumrow:"):
        raise SingerReferenceError("Choose a different melodic track as the Singer reference.")
    score = ref["kind"] == "score"
    tracks = request.score_tracks if score else request.tracks
    track = next((t for t in tracks if t.track_id == identity), None)
    runtime = config.tracks.get(identity)
    if not track or not runtime or runtime.is_score != score:
        raise SingerReferenceError("Missing Singer reference track. Reselect it in the rack or choose No reference.")
    if "patternId" in ref:
        matches = [p for p in track.pads if p.pattern_id == ref["patternId"]]
    else:
        matches = [
            p for p in track.pads if p.pad_index == ref["padIndex"] and not p.pattern_id and not track.clip_schedule
        ]
    if len(matches) != 1 or matches[0].pad_index not in runtime.pads:
        raise SingerReferenceError("Missing Singer reference pattern. Reselect it in the rack or choose No reference.")
    pad = runtime.pads[matches[0].pad_index]
    attacks = {}
    if score:
        active = {}
        for note in pad.score_notes:
            if note.start not in attacks:
                active = {k: end for k, end in active.items() if end > note.start}
            active[note.pitch] = note.end
            attacks[note.start] = tuple(sorted(active))
    else:
        for tick, step in zip(pad.note_offsets, pad.note_step_indices, strict=True):
            item = pad.steps[step]
            if item.notes and item.velocity:
                attacks[tick] = tuple(sorted(item.notes))
    if not attacks:
        raise SingerReferenceError("The Singer reference pattern contains no notes. Choose a nonempty pattern.", "empty_reference")
    starts = tuple(sorted(attacks))
    return Guide(
        pad.transport_subunit_count, starts, tuple(attacks[t] for t in starts), ref["interpretation"] == "bass"
    )


def midi(note):
    split = 2 if note[1] == "#" else 1
    octave = int(note[split:])
    return 12 * (octave + 1) + "C C# D D# E F F# G G# A A# B".split().index(note[:split])


@cache
def ranges():
    catalog = yaml.safe_load((Path(__file__).parents[1] / "data/singer_voice_ranges.yaml").read_text(encoding="utf-8"))
    return {
        v["digest"]: (*map(midi, v["extended"]), *map(midi, v["comfortable"]))
        for v in catalog["voices"]
        if v["comfortable"] is not None
    }


def chord_classes(notes, bass, melody, scale):
    """Prefer a root-position diatonic triad, then an inversion that contains both bass and melody."""
    pcs = {x % 12 for x in notes}
    if not bass and len(pcs) >= 2:
        return pcs
    root = notes[0] % 12
    if root not in scale:
        return {root, (root + 7) % 12}
    index = scale.index(root)
    choices = [{scale[(index + d - offset) % 7] for d in (0, 2, 4)} for offset in (0, 2, 4)]
    return next((triad for triad in choices if melody % 12 in triad), choices[0])


def range_cost(pitch, limits):
    return sum(12 * max(lo - pitch, pitch - hi, 0) + 2 * max(a - pitch, pitch - b, 0) for lo, hi, a, b in limits)


def choose_voicing(melody, targets, classes, previous, mode, limits, *, fixed=None, upcoming=None, relax=False):
    """Find a minimum-cost strictly ordered voicing. Keep the written melody fixed."""
    smooth = {"parallel": 0, "smooth": 2, "adaptive": 5}[mode]
    # Entries are (cost, pitches in ascending interval order). Only the last pitch
    # constrains the next row, so keep the cheapest prefix ending at each pitch.
    fixed = fixed or {}
    paths = [(0, ())]
    order = sorted(range(len(targets)), key=targets.__getitem__)
    for i in order:
        target = targets[i]
        options = (
            [melody] if i == 0 else [p for p in range(max(0, target - 24), min(128, target + 25)) if p % 12 in classes]
        )
        if i in fixed:
            options = [fixed[i]]
        updated = []
        for p in options:
            best = min(((cost + (10000 if pitches and pitches[-1] >= p else 0), pitches)
                        for cost, pitches in paths if relax or not pitches or pitches[-1] < p), default=None)
            if best is None:
                continue
            distance = abs(target - p)
            cost = distance * 3 + max(0, distance - 7) ** 2
            if smooth and upcoming and i in upcoming:
                cost += smooth * abs(upcoming[i] - p)
            if previous and smooth:
                motion = abs(previous[i] - p)
                cost += smooth * motion + max(0, motion - 3) ** 2
            if i:
                cost += range_cost(p, limits[i])
                if p % 12 == melody % 12 and (target - melody) % 12:
                    cost += 8
                if abs(p - melody) == 1 and abs(target - melody) > 1:
                    cost += 12
            updated.append((best[0] + cost, best[1] + (p,)))
        paths = updated
    if not paths and fixed and not relax:
        return choose_voicing(melody, targets, classes, previous, mode, limits,
                              fixed=fixed, upcoming=upcoming, relax=True)
    if not paths:
        raise SingerReferenceError("No ordered harmony fits the MIDI range. Move the melody or adjust the intervals.", "transposition_range")
    result = list(targets)
    for i, pitch in zip(order, min(paths)[1], strict=True):
        result[i] = pitch
    return result
