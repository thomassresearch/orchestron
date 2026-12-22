"""Deterministic, phrase-local requests built from *untruncated* Score attacks."""

from bisect import bisect_left
from dataclasses import dataclass, replace
from fractions import Fraction

from backend.app.models.controller_curve import catmull_rom_1d
from backend.app.models.singer import CURVES, acoustic_frame, input_key
from backend.app.services.singer_client import MAX_FRAMES
from backend.app.services.score_sequencer import vocal_attacks

RATE = 48000
LEAD = RATE * 2 // 5
TICKS = 20160


@dataclass(frozen=True, slots=True)
class Phrase:
    start: int  # playable range in canonical frames relative to pad origin
    end: int
    trim: int
    note_ids: tuple[str, ...]
    plan: dict
    syllables: tuple[int, ...]


def compatibility(vocals, profile):
    alphabet = profile["languages"].get(vocals["language"])
    accepted = {
        (c["profileDigest"], c["targetId"], c["control"]): c["valueDigest"]
        for c in vocals.get("compatibilityChoices", [])
    }

    def decision(target, control, value):
        key = (profile["digest"], target, control)
        signature = input_key([alphabet, value])
        if accepted.get(key) != signature:
            return dict(profileDigest=key[0], targetId=target, control=control, valueDigest=signature)

    pending = []
    for word in vocals["words"]:
        for part in word["syllables"]:
            phones = part.get("overrides", [])
            if phones and all(o["alphabet"] != alphabet for o in phones):
                pending.append(decision(part["id"], "phones", phones))
    unsupported = {}
    for row in vocals.get("expression", ()):
        for name, value in row.items():
            if name not in ("noteId", "splines") and name not in profile.get("controls", row):
                authored = {"spline": value} if name in row.get("splines", ()) else value
                unsupported[row["noteId"], name] = authored
    for curve in vocals.get("phraseExpression", ()):
        key = (curve["noteIds"][0], curve["control"])
        if key[1] not in profile.get("controls", CURVES):
            # One review choice even if the first note also has a local accent.
            unsupported[key] = dict(phrase=curve, note=unsupported.get(key))
    pending.extend(decision(target, name, value) for (target, name), value in unsupported.items())
    return [c for c in pending if c]


class LyricMappingError(ValueError):
    """Unfinished lyrics can still support a provisional monophonic preview."""


def _segments(attacks, vocals):
    """Partition only Singer's copy. Score/MIDI and note identities stay unchanged."""
    segments = {}
    following = {}
    for word in reversed(vocals["words"]):
        for part in reversed(word["syllables"]):
            for i, identity in enumerate(part["noteIds"]):
                note = attacks.get(identity)
                if note is None:
                    continue
                position = 0 if i else part.get("startPosition", 0)
                start = note.start + round(Fraction(position * (note.end - note.start), 10000))
                end = following.get(identity, note.end)
                # A continuation can round to zero ticks. Resolve it once we
                # know the phrase origin, but never discard a syllable attack.
                if start >= end and not (i and start == end):
                    raise LyricMappingError(f"Separate Singer attacks for {word['text']} at {identity}")
                following[identity] = start
                segments[part["id"], identity] = replace(note, start=start, end=end)
    return segments


def _spline(points, bounds, *, shared=False):
    """Sample controller-style Catmull-Rom in note or phrase time, before splitting syllables.

    Keep every anchor and distribute the renderer's 63 intervals across the spans.
    Mirror sampleSpline in singerExpression.ts, including half-up position rounding.
    """
    low, high = bounds
    spans = len(points) - 1
    result = [points[0]]
    for i, ((x, b), (end, c)) in enumerate(zip(points, points[1:])):
        a = points[max(0, i - 1)][1]
        d = points[min(spans, i + 2)][1]
        count = min(24 if shared else 12, end - x, (i + 1) * 63 // spans - i * 63 // spans)
        for j in range(1, count):
            offset = (2 * j * (end - x) + count) // (2 * count)
            value = catmull_rom_1d(a, b, c, d, offset / (end - x))
            result.append([x + offset, max(low, min(high, value))])
        result.append(points[i + 1])
    return result


def _sample(points, x, exact=True):
    index = bisect_left(points, [x])
    if not index:
        return points[0][1]
    if index == len(points):
        return points[-1][1]
    p, y = points[index - 1]
    q, z = points[index]
    if exact and x == q:
        return z
    return float(y + (z - y) * (x - p) / (q - p))


def _expression_slice(expression, source, note, *, shared=False):
    """Keep curve time relative to the whole note across new syllable boundaries."""
    if note == source:
        return expression
    scale = Fraction(10000, source.end - source.start)
    a, b = (note.start - source.start) * scale, (note.end - source.start) * scale

    def local(x):
        return round(10000 * (x - a) / (b - a))

    result = {}
    for name, values in expression.items():
        if name == "vibrato":
            if values["delay"] < b:
                result[name] = dict(values, delay=max(0, local(values["delay"])))
            continue
        points = [[local(x), y] for x, y in values if a < x < b and 0 < local(x) < 10000]
        # Constant extrapolation needs no extra endpoint. This also preserves the 64-point limit.
        if values[0][0] <= a or not points:
            # Preserve legacy interpolation rounding in the keys of saved note-only takes.
            points.insert(0, [0, _sample(values, a, shared)])
        if values[-1][0] >= b:
            points.append([10000, _sample(values, b, shared)])
        result[name] = points
    return result


def _phrase_curves(pad, vocals, profile):
    """Index shared splines once, independent of syllable and renderer boundaries."""
    curves = {}
    if not vocals.get("phraseExpression"):
        return curves
    attacks = vocal_attacks(pad, vocals)
    for entry in vocals["phraseExpression"]:
        key = entry["control"]
        if key not in profile.get("controls", CURVES):
            continue
        members = [attacks[n] for n in entry["noteIds"] if n in attacks]
        if not members:
            continue
        start = min(n.start for n in members)
        end = max(n.end for n in members)
        source = replace(members[0], start=start, end=end)
        samples = _spline(entry["points"], CURVES[key], shared=True)
        for note in members:
            curves.setdefault(note.id, {})[key] = source, samples
    return curves


def _combine_curves(phrase, accent, bounds):
    if not accent:
        return phrase
    low, high = bounds
    positions = sorted({x for x, _ in phrase} | {x for x, _ in accent})
    result = [[x, min(high, max(low, _sample(phrase, x) + _sample(accent, x)))] for x in positions]
    # Keep both ends and the sharpest changes when the combined samples exceed
    # the renderer's per-control budget. Authored points are never discarded.
    if len(result) > 64:
        def deviation(i):
            a, b = result[i - 1], result[i + 1]
            x, y = result[i]
            return abs(y - _sample([a, b], x))

        remove = set(sorted(range(1, len(result) - 1), key=deviation)[:len(result) - 64])
        result = [p for i, p in enumerate(result) if i not in remove]
    return result


def phrase_groups(pad, vocals, tempo, *, edits=None):
    # Bound sections before rendering. Reserve additional targets once per source
    # note, even when several lyric segments share that note.
    extra = dict(getattr(edits, "extra", {}))
    for (_, identity), parts in (edits or {}).items():
        extra[identity] = max(extra.get(identity, 0), len(parts) - 1)
    attacks = vocal_attacks(pad, vocals)
    segments = _segments(attacks, vocals)
    linked = {
        identity for word in vocals["words"] for syllable in word["syllables"] for identity in syllable["noteIds"]
    }
    missing = min(
        (n for identity, n in attacks.items() if identity not in linked), key=lambda n: (n.start, n.id), default=None
    )
    if missing:
        raise LyricMappingError(f"Assign a Singer syllable or silence to {missing.id}")
    scale = Fraction(60 * RATE, TICKS * tempo)
    groups = []
    previous = count = group_start = 0
    for word in vocals["words"]:
        entries = []
        syllables = word["syllables"]
        for i, syllable in enumerate(syllables):
            for j, identity in enumerate(syllable["noteIds"]):
                note = segments.get((syllable["id"], identity))
                if note is None:
                    continue
                if j and (not entries or entries[-1][0] != i or entries[-1][1].end != note.start):
                    raise LyricMappingError(f"Broken Singer continuation for {word['text']} at {identity}")
                if note.start < (entries[-1][1].end if entries else previous):
                    raise LyricMappingError(f"Overlapping Singer notes for {word['text']} at {identity}")
                entries.append((i, note))
        if not entries:
            continue
        if len({i for i, _ in entries}) != len(syllables) or any(s.get("needsAttack") for s in syllables):
            raise LyricMappingError(f"Repair syllables for {word['text']}")
        start, end = entries[0][1].start, entries[-1][1].end
        size = len(entries) + sum(extra.get(identity, 0) for identity in {n.id for _, n in entries})
        if size > 256 or (end - start) * scale + LEAD > MAX_FRAMES:
            raise ValueError(f"Shorten Singer word {word['text']} or split it at a new attack")
        if (
            not groups
            or word.get("breakBefore")
            or (start - previous) * scale >= RATE
            or count + size > 256
            or (end - group_start) * scale + LEAD > MAX_FRAMES
        ):
            groups.append([])
            group_start = start
            count = 0
        groups[-1].append((word, entries))
        previous = end
        count += size

    # Only a held prefix shared with the next attack may disappear. A whole
    # short note or a separate syllable must still reach renderer validation.
    # Use the same phrase-relative rounding as the renderer, including lead-in.
    previous = 0
    snap = None
    for group in groups:
        first = group[0][1][0][1]
        origin = round((attacks[first.id].start if first.id == snap else first.start) * scale) - LEAD
        for _, entries in group:
            kept = []
            for ordinal, note in entries:
                if note.id == snap:
                    note = replace(note, start=attacks[note.id].start)
                    snap = None
                if kept and kept[-1][0] == ordinal and note.end < attacks[note.id].end:
                    left = acoustic_frame(round(note.start * scale) - origin)
                    right = acoustic_frame(round(note.end * scale) - origin)
                    if left == right:
                        snap = note.id
                        continue
                kept.append((ordinal, note))
            entries[:] = kept
        start = max(previous, origin)
        previous = round(group[-1][1][-1][1].end * scale)
        yield start, previous, origin, group


def phrases(pad, vocals, tempo, profile, *, groups=None):
    scale = Fraction(60 * RATE, TICKS * tempo)
    expressions = {e["noteId"]: e for e in vocals.get("expression", ())}
    language = vocals["language"]
    alphabet = profile["languages"].get(language)
    if not alphabet:
        raise ValueError(f"Unsupported Singer language {language}")
    unresolved = {(c["targetId"], c["control"]) for c in compatibility(vocals, profile)}
    pending = {target for target, _ in unresolved}
    shared = _phrase_curves(pad, vocals, profile)
    for entry in vocals.get("phraseExpression", ()):
        if (entry["noteIds"][0], entry["control"]) in unresolved:
            pending.update(entry["noteIds"])
    for start, end, origin, group in phrase_groups(pad, vocals, tempo) if groups is None else groups:
        notes, words, overrides, ids, revisions = [], [], [], [], []
        index = 0
        for word, entries in group:
            revisions.append(word.get("takeRevision", 0))
            syllables = word["syllables"]
            manual = [next((o for o in s.get("overrides", ()) if o["alphabet"] == alphabet), None) for s in syllables]
            if any(s["id"] in pending for s in syllables) or any(n.id in pending for _, n in entries):
                raise ValueError(f"Incompatible Singer controls for {word['text']}")
            if any(manual):
                if not all(manual):
                    raise ValueError(f"Supply phones for every syllable of {word['text']}")
                overrides.append(
                    dict(
                        word=len(words),
                        alphabet=alphabet,
                        phones=[p for row in manual for p in row["phones"]],
                        weights=[w for row in manual for w in row.get("weights", [1] * len(row["phones"]))],
                        onsetMs=manual[0].get("onsetMs", 0),
                    )
                )
            words.append(word["text"])
            for ordinal, note in entries:
                ids.append(note.id)
                notes.append(
                    dict(
                        start=round(note.start * scale) - origin,
                        end=round(note.end * scale) - origin,
                        pitch=note.pitch,
                        velocity=note.velocity,
                        syllable=index + ordinal,
                    )
                )
                row = expressions.get(note.id, {})
                if row or note.id in shared:
                    curves = {
                        k: _spline(v, CURVES[k]) if k in row.get("splines", ()) else v
                        for k, v in row.items()
                        if k not in ("noteId", "splines") and k in profile.get("controls", row)
                    }
                    controls = _expression_slice(curves, pad.score_by_id[note.id], note)
                    for key, (source, samples) in shared.get(note.id, {}).items():
                        phrase = _expression_slice({key: samples}, source, note, shared=True)[key]
                        controls[key] = _combine_curves(phrase, controls.get(key), CURVES[key])
                    if controls:
                        notes[-1]["expression"] = controls
            index += len(syllables)
        plan = dict(
            voice=profile["digest"],
            lexicon=profile["lexicon"],
            language=language,
            recipe=profile["recipe"],
            quality="final",
            words=words,
            notes=notes,
            frames=notes[-1]["end"],
        )
        if overrides:
            plan["overrides"] = overrides
        if any(revisions) or vocals.get("takeRevision"):
            plan["takeRevision"] = int(input_key([vocals.get("takeRevision", 0), revisions])[:7], 16)
        yield Phrase(start, end, start - origin, tuple(ids), plan, tuple(len(word["syllables"]) for word, _ in group))
