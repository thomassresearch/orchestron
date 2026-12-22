"""Protocol v1. Validate immutable, relative phrase inputs before queuing."""

import os
from pathlib import Path
import re
import unicodedata

from backend.app.models.singer import CURVES, digest, input_key, items, number, obj, require, text, vocals
from backend.app.models.singer import acoustic_frame, bank_plans, neural_count, singer_config
from .install import CREDIT, TERMS, LEXICON, DIGEST

SOCKET = Path("/run/orchestron-singer/renderer.sock")
BUILD = "singer-2.2"
LIMITS = dict(
    phrases=8,
    perOwner=2,
    notes=256,
    phones=1024,
    frames=960000,
    requestBytes=1 << 20,
    audioBytes=8 << 20,
    leaseSeconds=60,
    watchdogSeconds=120,
    singers=32,
)
PROFILE = dict(
    bankId="chiaki",
    version="1.8.1",
    digest=DIGEST,
    adapterRevision="chiaki-1",
    credit=CREDIT,
    terms=TERMS,
    lexicon=LEXICON,
    languages={"en": "arpabet-1", "de": "marzipan-1"},
    controls=[*CURVES, "vibrato"],
    sampleRate=44100,
    hop=512,
    recipe=BUILD,
)
IDENTITY = "voice lexicon language words"
OPTIONAL = "overrides"


def threads():
    n = min(
        int(os.environ.get("SINGER_THREADS", "4")),
        len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count() or 1,
    )
    path = Path("/sys/fs/cgroup/cpu.max")
    if path.exists():
        quota, period = path.read_text().split()
        if quota != "max":
            n = min(n, int(quota) // int(period))
    return max(1, n)


def scope(value):
    require(isinstance(value, str) and re.fullmatch("[a-zA-Z0-9_-]{1,80}", value), "invalid_identity")
    return value


def pronunciation(plan, adapter):
    profile = adapter.profile
    require(plan["voice"] == profile["digest"] and plan["lexicon"] == profile["lexicon"], "stale_catalog")
    language = text(plan["language"])
    require(language in profile["languages"], "unsupported_language")
    words = [unicodedata.normalize("NFC", text(w)).replace("’", "'").lower() for w in items(plan["words"], 256, 1)]
    require(all(w != "+" and len(w) <= 64 for w in words), "invalid_word")
    overrides = {}
    for override in items(plan.get("overrides", []), 256):
        obj(override, "word alphabet phones", "weights onsetMs")
        i = number(override["word"], 0, len(words) - 1, True)
        require(i not in overrides and override["alphabet"] == profile["languages"][language], "unsupported_alphabet")
        phones = items(override["phones"], 32, 1)
        for p in phones:
            text(p, 64)
        number(override.get("onsetMs", 0), -150, 150)
        if "weights" in override:
            for w in items(override["weights"], len(phones), len(phones)):
                number(w, 0.1, 10)
        overrides[i] = override

    vocabulary = adapter.lookup(language, {w for i, w in enumerate(words) if i not in overrides})
    result = []
    total = 0
    for i, word in enumerate(words):
        override = overrides.get(i, {})
        phones = override.get("phones", vocabulary.get(word))
        if not phones:
            raise ValueError(f"unknown_word:{i}")
        total += len(phones)
        require(total <= 1024, "phone_limit")
        inventory = profile["inventory"][language]
        if any(p not in inventory for p in phones):
            raise ValueError(f"invalid_phone:{i}")
        vowels = adapter.nuclei(language, phones)
        require(vowels, f"missing_nucleus:{i}")
        cuts = [0] + [max(a + 1, b - 1) for a, b in zip(vowels, vowels[1:])] + [len(phones)]
        for j, v in enumerate(vowels):
            start, end = cuts[j : j + 2]
            seq = phones[start:end]
            result.append(
                dict(
                    word=i,
                    phones=seq,
                    ids=[inventory[p] for p in seq],
                    nucleus=v - start,
                    manual=bool(override),
                    weights=override.get("weights", [1] * len(phones))[start:end],
                    onsetMs=override.get("onsetMs", 0) if not j else 0,
                )
            )
    return result


def expand_cuts(plan):
    """Insert contiguous pitch targets, leaving pronunciation ordinals intact."""
    notes = []
    cuts = iter(plan["cuts"])
    cut = next(cuts, None)
    for index, note in enumerate(plan["notes"]):
        while cut and cut[0] == index:
            _, edge, pitch = cut
            notes.append(dict(note, end=edge))
            note = dict(note, start=edge, pitch=pitch)
            cut = next(cuts, None)
        notes.append(note)
    return dict(plan, notes=notes)


def check_frames(line, part, current):
    last = {}
    for index, edge, _ in line.get("cuts", ()):
        note = part["notes"][index]
        rate, hop = current.profile["sampleRate"], current.profile["hop"]
        require(acoustic_frame(last.get(index, note["start"]), rate, hop) < acoustic_frame(edge, rate, hop)
                < acoustic_frame(note["end"], rate, hop), f"short_note:{index}")
        last[index] = edge


def validate_cuts(cuts, notes):
    previous = (-1, 0)
    for cut in items(cuts, LIMITS["notes"] - len(notes), 1):
        index, edge, pitch = items(cut, 3, 3)
        number(index, 0, len(notes) - 1, True)
        n = notes[index]
        require(type(n.get("start")) is int and type(n.get("end")) is int)
        number(edge, n["start"] + 1, n["end"] - 1, True)
        number(pitch, 0, 127, True)
        require((index, edge) > previous)
        previous = index, edge


def validate_sections(group, notes):
    """Resolved render data only. All banks share the original timing and lyric segments."""
    used = []
    total = 0
    melody = [n["pitch"] for n in notes]
    for i, part in enumerate(items(group["sections"], 4, 1)):
        obj(part, "pitches banks levelDb", "cuts variants expressions" if i else "variants expressions")
        if "cuts" in part:
            validate_cuts(part["cuts"], notes)
        number(part["levelDb"], -36, 0)
        for pitch in items(part["pitches"], len(notes), len(notes)):
            number(pitch, 0, 127, True)
        require(i or part["pitches"] == melody, "incompatible_score")
        banks = items(part["banks"], 32, 1)
        for bank in banks:
            number(bank, 0, len(group["voices"]) - 1, True)
            total += 1
            if bank not in used:
                used.append(bank)
        if "expressions" in part:
            seen = set()
            for entry in items(part["expressions"], len(set(banks)), 1):
                obj(entry, "bank notes")
                bank = number(entry["bank"], 0, len(group["voices"]) - 1, True)
                require(bank in banks and bank not in seen)
                seen.add(bank)
                last = -1
                for row in items(entry["notes"], len(notes), 1):
                    obj(row, "index expression")
                    last = number(row["index"], last + 1, len(notes) - 1, True)
        if "variants" in part:
            used_slots = set()
            for variant in items(part["variants"], len(banks), 1):
                obj(variant, "members pitches", "cuts")
                for slot in items(variant["members"], len(banks), 1):
                    number(slot, 0, len(banks) - 1, True)
                    require(slot not in used_slots, "duplicate_member")
                    used_slots.add(slot)
                for pitch in items(variant["pitches"], len(notes), len(notes)):
                    number(pitch, 0, 127, True)
                if "cuts" in variant:
                    validate_cuts(variant["cuts"], notes)
        # Doubled renders the first member of each bank before reusing any source.
        distinct = set(banks)
        require(set(banks[: len(distinct)]) == distinct, "incomplete_section_sources")
    require(total == group["count"] and used[0] == 0 and len(used) == len(group["voices"]))


def validate_request(body, adapter):
    obj(body, "protocol owner request inputKey plan priority deadlineMs")
    require(type(body["protocol"]) is int and body["protocol"] == 1, "protocol_mismatch")
    scope(body["owner"])
    scope(body["request"])
    number(body["priority"], 0, 3, True)
    plan = body["plan"]
    require(isinstance(plan, dict))
    group = plan.get("ensemble")
    if group is not None:
        require(isinstance(group, dict) and "harmony" not in group)
        singer_config({k: v for k, v in group.items() if k != "sections"})
        if "sections" in group:
            notes = items(plan["notes"], 256, 1)
            require(all(isinstance(n, dict) and "pitch" in n for n in notes))
            validate_sections(group, notes)
        require(group["count"] > 1 and len(group["voices"]) <= group["count"])
        items(plan.get("alternates"), len(group["voices"]) - 1, len(group["voices"]) - 1)
        require(all(k in group for k in ("mode", "timingSpreadMs", "pitchSpreadCents", "levelSpreadDb", "seed")))
    else:
        require("ensemble" not in plan and "alternates" not in plan)
    number(body["deadlineMs"], 1, 120000 * neural_count(plan), True)
    require(digest(body["inputKey"]) == input_key(plan), "input_mismatch")
    results = []
    for i, part in enumerate(bank_plans(plan)):
        current = resolve_adapter(adapter, part["voice"])
        if group:
            require(all(current.profile.get(k) == v for k, v in group["voices"][i].items()), "stale_catalog")
            require(all(part.get(k) == plan.get(k) for k in ("words", "frames", "language", "takeRevision", "recipe")))

            def score(p):
                return [{k: v for k, v in n.items() if k != "expression"} for n in p["notes"]]

            require(score(part) == score(plan), "incompatible_score")
        rows = validate_part(part, current)
        if "cuts" in part:
            require(group is None)
            validate_cuts(part["cuts"], part["notes"])
            check_frames(part, part, current)
        for section in (group or {}).get("sections", []):
            if i not in section["banks"]:
                continue
            for entry in section.get("expressions", ()):
                if entry["bank"] == i:
                    for row in entry["notes"]:
                        validate_expression(row["expression"], current, plan["language"])
            lines = [section] * len(section["banks"])
            for variant in section.get("variants", ()):
                for slot in variant["members"]:
                    lines[slot] = variant
            for slot, bank in enumerate(section["banks"]):
                if bank == i:
                    check_frames(lines[slot], part, current)
        if results:
            require([r["word"] for r in rows] == [r["word"] for r in results[0]], "syllable_count")
        results.append(rows)
    return results if group else results[0]


def resolve_adapter(adapter, voice):
    if isinstance(adapter, dict):
        require(isinstance(voice, str) and voice in adapter, "stale_catalog")
        return adapter[voice]
    return adapter


def validate_expression(controls, adapter, language):
    require(isinstance(controls, dict) and controls.keys() <= set(adapter.profile["controls"]), "unsupported_control")
    vocals(dict(version=1, language=language, words=[], expression=[dict(noteId="n", **controls)]), [dict(id="n")])


def validate_part(plan, adapter):
    plan = obj(plan, IDENTITY + " frames notes recipe quality", "overrides takeRevision cuts")
    require(plan["quality"] == "final" and plan["recipe"] == adapter.profile["recipe"], "unsupported_recipe")
    number(plan.get("takeRevision", 0), integer=True)
    frames = number(plan["frames"], 1, LIMITS["frames"], True)
    last = 0
    previous = -1
    for i, note in enumerate(items(plan["notes"], 256, 1)):
        obj(note, "start end pitch velocity syllable", "expression")
        start = number(note["start"], last, frames - 1, True)
        end = number(note["end"], start + 1, frames, True)
        number(note["pitch"], 0, 127, True)
        number(note["velocity"], 0, 127, True)
        idx = number(note["syllable"], 0, 255, True)
        require(idx == previous + 1 or (idx == previous and start == last), f"invalid_continuation:{i}")
        previous, last = idx, end
        if "expression" in note:
            validate_expression(note["expression"], adapter, plan["language"])
    syllables = pronunciation(plan, adapter)
    require(len(syllables) == previous + 1, "syllable_count")
    # Reject collapsed notes or impossible syllables before invoking an acoustic model.
    def frame(value):
        return acoustic_frame(value, adapter.profile["sampleRate"], adapter.profile["hop"])

    for i, n in enumerate(plan["notes"]):
        require(frame(n["end"]) > frame(n["start"]), f"short_note:{i}")
        if i == 0 or n["syllable"] != plan["notes"][i - 1]["syllable"]:
            start = frame(n["start"])
        if i + 1 == len(plan["notes"]) or n["syllable"] != plan["notes"][i + 1]["syllable"]:
            require(frame(n["end"]) - start >= len(syllables[n["syllable"]]["phones"]), f"short_syllable:{i}")
    return syllables
