"""Resolve rack choices before synthesis. Only ordinal banks and sounding pitches reach the worker."""

from backend.app.models.clip_transposition import transposed_note_number
from backend.app.models.singer import active_singer


def layout(settings):
    """Allocate one round at a time so increasing count preserves the existing members."""
    settings = active_singer(settings)
    pins = settings.get("voices", [])
    count = settings.get("count", 1)
    if "harmony" not in settings:
        return pins[:count], []
    parts = settings["harmony"]["parts"]
    roster = [p["digest"] for p in pins]
    usage = dict.fromkeys(roster, 0)
    rows = [[] for _ in parts]
    active = []
    for i in range(count):
        index = i % len(parts)
        row = rows[index]
        voice = parts[index].get("voiceDigest")
        if voice is None:
            cycle = row[len(row) // len(roster) * len(roster) :]
            eligible = [v for v in roster if v not in cycle]
            voice = min(eligible, key=lambda v: (usage[v], (roster.index(v) - index) % len(roster)))
        row.append(voice)
        usage[voice] += 1
        if voice not in active:
            active.append(voice)
    return [pins[roster.index(v)] for v in active], [[active.index(v) for v in row] for row in rows]


def harmony_pitch(pitch, original, root, mode, pair, harmony, interval):
    if not interval:
        return pitch
    if harmony["method"] == "chromatic":
        return pitch + interval
    if scale := harmony.get("scale"):
        target = transposed_note_number(original, scale["root"], scale["mode"], (interval, 0))
        return pitch + target - original
    return transposed_note_number(original, root or "C", mode or "aeolian", (pair[0] + interval, pair[1]))


class HarmonyRangeError(ValueError):
    def __init__(self, note, part, pitch, target, word):
        self.note = note
        self.part = part
        self.target = target
        super().__init__(
            f"Harmony {part} · {word} · MIDI {pitch} → {target} exceeds 0–127. "
            "Reduce the interval or transpose the melody."
        )


def resolve_sections(pad, phrase, harmony, rows, original, pair, *, edits=None):
    sections = []
    for index, (part, banks) in enumerate(zip(harmony["parts"], rows, strict=True)):
        pitches = []
        for note, identity in zip(phrase.plan["notes"], phrase.note_ids, strict=True):
            pitch = harmony_pitch(
                note["pitch"],
                original.score_by_id[identity].pitch,
                pad.scale_root,
                pad.mode,
                pair,
                harmony,
                part["interval"],
            )
            if not 0 <= pitch <= 127 and not (edits and (index, identity) in edits):
                syllable = note["syllable"]
                for word, length in zip(phrase.plan["words"], phrase.syllables, strict=True):
                    if syllable < length:
                        break
                    syllable -= length
                raise HarmonyRangeError(identity, index + 1, note["pitch"], pitch, word)
            pitches.append(pitch)
        sections.append(dict(banks=banks, pitches=pitches, levelDb=part["levelDb"]))
    return sections
