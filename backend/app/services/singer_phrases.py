"""Deterministic, phrase-local requests built from *untruncated* Score attacks."""

from dataclasses import dataclass, replace
from fractions import Fraction

from backend.app.models.singer import input_key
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
    for row in vocals.get("expression", ()):
        for name, value in row.items():
            if name != "noteId" and name not in profile.get("controls", row):
                pending.append(decision(row["noteId"], name, value))
    return [c for c in pending if c]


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
                if start >= end:
                    raise ValueError(f"Separate Singer attacks at {identity}")
                following[identity] = start
                segments[part["id"], identity] = replace(note, start=start, end=end)
    return segments


def _expression_slice(expression, source, note):
    """Keep curve time relative to the whole note across new syllable boundaries."""
    if note == source:
        return expression
    scale = Fraction(10000, source.end - source.start)
    a, b = (note.start - source.start) * scale, (note.end - source.start) * scale

    def local(x):
        return round(10000 * (x - a) / (b - a))

    def sample(points, x):
        if x <= points[0][0]:
            return points[0][1]
        for (p, y), (q, z) in zip(points, points[1:]):
            if x <= q:
                return float(y + (z - y) * (x - p) / (q - p))
        return points[-1][1]

    result = {}
    for name, values in expression.items():
        if name == "vibrato":
            if values["delay"] < b:
                result[name] = dict(values, delay=max(0, local(values["delay"])))
            continue
        points = [[local(x), y] for x, y in values if a < x < b and 0 < local(x) < 10000]
        # Constant extrapolation needs no extra endpoint. This also preserves the 64-point limit.
        if values[0][0] <= a or not points:
            points.insert(0, [0, sample(values, a)])
        if values[-1][0] >= b:
            points.append([10000, sample(values, b)])
        result[name] = points
    return result


def phrase_groups(pad, vocals, tempo):
    attacks = vocal_attacks(pad, vocals)
    segments = _segments(attacks, vocals)
    linked = {
        identity for word in vocals["words"] for syllable in word["syllables"] for identity in syllable["noteIds"]
    }
    missing = min(
        (n for identity, n in attacks.items() if identity not in linked), key=lambda n: (n.start, n.id), default=None
    )
    if missing:
        raise ValueError(f"Assign a Singer syllable or silence to {missing.id}")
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
                    raise ValueError(f"Broken Singer continuation at {identity}")
                if note.start < (entries[-1][1].end if entries else previous):
                    raise ValueError(f"Overlapping Singer notes at {identity}")
                entries.append((i, note))
        if not entries:
            continue
        if len({i for i, _ in entries}) != len(syllables) or any(s.get("needsAttack") for s in syllables):
            raise ValueError(f"Repair syllables for {word['text']}")
        start, end = entries[0][1].start, entries[-1][1].end
        if len(entries) > 256 or (end - start) * scale + LEAD > MAX_FRAMES:
            raise ValueError(f"Shorten Singer word {word['text']} or split it at a new attack")
        if (
            not groups
            or word.get("breakBefore")
            or (start - previous) * scale >= RATE
            or count + len(entries) > 256
            or (end - group_start) * scale + LEAD > MAX_FRAMES
        ):
            groups.append([])
            group_start = start
            count = 0
        groups[-1].append((word, entries))
        previous = end
        count += len(entries)

    previous = 0
    for group in groups:
        origin = round(group[0][1][0][1].start * scale) - LEAD
        start = max(previous, origin)
        previous = round(group[-1][1][-1][1].end * scale)
        yield start, previous, origin, group


def phrases(pad, vocals, tempo, profile, *, groups=None):
    scale = Fraction(60 * RATE, TICKS * tempo)
    expressions = {
        e["noteId"]: {k: v for k, v in e.items() if k != "noteId" and k in profile.get("controls", e)}
        for e in vocals.get("expression", ())
    }
    language = vocals["language"]
    alphabet = profile["languages"].get(language)
    if not alphabet:
        raise ValueError(f"Unsupported Singer language {language}")
    pending = {c["targetId"] for c in compatibility(vocals, profile)}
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
                if expressions.get(note.id):
                    controls = _expression_slice(expressions[note.id], pad.score_by_id[note.id], note)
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
