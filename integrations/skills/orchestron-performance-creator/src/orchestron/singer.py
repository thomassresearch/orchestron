"""Portable Singer v1 contracts. No bank, service or application imports."""

from copy import deepcopy
import hashlib
import json
import math
import re
import unicodedata


def acoustic_frame(frame, sample_rate=44100, hop=512):
    """Singer v1 converts phrase-local 48 kHz boundaries to model frames."""
    return round(frame * (sample_rate / hop / 48000))


def require(ok, code="invalid_singer"):
    if not ok:
        raise ValueError(code)


def obj(value, required, optional="", *, versions=(1,)):
    keys = set(required.split())
    require(isinstance(value, dict) and keys <= value.keys() <= keys.union(optional.split()))
    if "version" in keys and "bankId" not in keys:
        require(type(value["version"]) is int and value["version"] in versions, "unsupported_singer_version")
    return value


def items(value, limit, minimum=0):
    require(isinstance(value, list) and minimum <= len(value) <= limit, "singer_limit")
    return value


def number(value, low=0, high=2147483647, integer=False):
    require(type(value) in ((int,) if integer else (int, float)) and low <= value <= high)
    return value


def text(value, limit=128):
    require(isinstance(value, str) and 0 < len(value.encode()) <= limit and "\0" not in value)
    return value


def digest(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value))
    return value


def unique(seen, key):
    require(key not in seen, "duplicate_singer_id")
    seen.add(key)


def singer_config(config):
    obj(config, "version voices", "count mode seed timingSpreadMs pitchSpreadCents levelSpreadDb harmony")
    profiles = set()
    for voice in items(config["voices"], 4, 1):
        obj(voice, "bankId version digest adapterRevision")
        for k in ("bankId", "version", "adapterRevision"):
            text(voice[k])
        unique(profiles, digest(voice["digest"]))
    count = number(config.get("count", 1), 1, 32, True)
    mode = config.get("mode", "solo" if count == 1 else "hybrid")
    require(mode in (("solo",) if count == 1 else ("doubled", "hybrid", "independent")))
    number(config.get("seed", 0), integer=True)
    for k, limit in (("timingSpreadMs", 40), ("pitchSpreadCents", 25), ("levelSpreadDb", 3)):
        number(config.get(k, 0), 0, limit)
    if "harmony" in config:
        h = config["harmony"]
        editable = isinstance(h, dict) and h.get("version") == 2
        if editable:
            obj(h, "version method parts lineupId enabledPartIds activationOrder",
                "scale voiceLeading reference choirMode", versions=(2,))
        else:
            obj(h, "version method parts", "scale voiceLeading reference")
        require(h["method"] in ("diatonic", "chromatic"))
        bound = 14 if h["method"] == "diatonic" else 24
        if "scale" in h:
            scale = obj(h["scale"], "root mode")
            require(h["method"] == "diatonic")
            require(scale["root"] in "C C# Db D D# Eb E F F# Gb G G# Ab A A# Bb B Cb".split())
            require(scale["mode"] in "ionian dorian phrygian lydian mixolydian aeolian locrian".split())
        require(h.get("voiceLeading", "parallel") in ("parallel", "smooth", "adaptive"))
        if "reference" in h:
            ref = obj(h["reference"], "trackId kind interpretation", "patternId padIndex")
            text(ref["trackId"], 256)
            require(ref["kind"] in ("score", "sequencer"))
            require(ref["interpretation"] in ("bass", "chords"))
            require(("patternId" in ref) != ("padIndex" in ref))
            if "patternId" in ref:
                text(ref["patternId"], 256)
            else:
                number(ref["padIndex"], 0, 7, True)
        intervals = set()
        part_ids, members = set(), set()
        for i, part in enumerate(items(h["parts"], 4 if editable else min(count, 4), 1 if editable else 2)):
            if editable:
                obj(part, "interval levelDb partId memberIds", "voiceDigest label color memberOrder")
                unique(part_ids, text(part["partId"]))
                for identity in items(part["memberIds"], 32, 1):
                    unique(members, text(identity))
                if "memberOrder" in part:
                    order = items(part["memberOrder"], 32, 1)
                    require(all(text(v) in part["memberIds"] for v in order)
                            and len(set(order)) == len(order) == len(part["memberIds"]))
                if "label" in part:
                    text(part["label"])
                if "color" in part:
                    require(re.fullmatch(r"#[0-9a-fA-F]{6}", text(part["color"])))
            else:
                obj(part, "interval levelDb", "voiceDigest")
            offset = number(part["interval"], -bound, bound, True)
            require((offset == 0) == (i == 0) and offset not in intervals)
            intervals.add(offset)
            number(part["levelDb"], -36, 0)
            if "voiceDigest" in part:
                require(digest(part["voiceDigest"]) in profiles, "missing_harmony_voice")
        if editable:
            text(h["lineupId"], 256)
            require(h.get("choirMode", "hybrid") in ("hybrid", "doubled", "independent"))
            for key in ("enabledPartIds", "activationOrder"):
                order = items(h[key], 4, 1)
                require(order[0] == h["parts"][0]["partId"])
                require(all(text(k) in part_ids for k in order) and len(set(order)) == len(order))
            require(set(h["activationOrder"]) == part_ids)
            active = active_parts(h, count)
            for i, part in enumerate(active):
                require(len(part["memberIds"]) >= (count + len(active) - 1 - i) // len(active))
    return config


def active_parts(h, count):
    if h["version"] == 1:
        return h["parts"]
    enabled = [k for k in h["activationOrder"] if k in h["enabledPartIds"]][:count]
    return [p for p in h["parts"] if p["partId"] in enabled]


def active_singer(config):
    h = config.get("harmony")
    if not h or h["version"] == 1:
        return config
    parts = active_parts(h, config.get("count", 1))
    if len(parts) > 1:
        return dict(config, harmony=dict(h, parts=parts,
                    activationOrder=[p["partId"] for p in parts], enabledPartIds=[p["partId"] for p in parts]))
    projected = config.copy()
    del projected["harmony"]
    if pin := parts[0].get("voiceDigest"):
        projected["voices"] = [v for v in config["voices"] if v["digest"] == pin]
    return projected


def harmony_edits(value, notes, *, allow_members=True):
    """Check both timeline forms, including references to implicit unsplit notes."""
    obj(value, "version lineupId edits", versions=(1, 2) if allow_members else (1,))
    text(value["lineupId"], 256)
    shared = {}
    seen, total = set(), 0
    for edit in items(value["edits"], 30000):
        inherited = value["version"] == 2 and isinstance(edit, dict) and "overrides" in edit
        obj(edit, "target noteId overrides" if inherited else "target noteId segments")
        target = obj(edit["target"], "kind partId", "memberId")
        if target["kind"] == "member":
            require(value["version"] == 2 and text(target.get("memberId")))
        else:
            require(not inherited and target["kind"] == "part" and "memberId" not in target)
        require(text(edit["noteId"]) in notes, "dangling_singer_note")
        unique(seen, (text(target["partId"]), target.get("memberId"), edit["noteId"]))
        if inherited:
            references = set()
            for override in items(edit["overrides"], 32, 1):
                obj(override, "segmentId pitch", "locked")
                unique(references, text(override["segmentId"]))
                number(override["pitch"], 0, 127, True)
                require(override.get("locked", True) is True)
                total += 1
                require(total <= 100000, "singer_limit")
            continue
        previous, ids = (-1, 1), set()
        if target["kind"] == "part":
            shared[target["partId"], edit["noteId"]] = ids
        for i, segment in enumerate(items(edit["segments"], 32, 1)):
            obj(segment, "id start", "pitch generatedPitch locked")
            if "generatedPitch" in segment:
                require(target["kind"] == "part" and "pitch" not in segment)
                number(segment["generatedPitch"], 0, 127, True)
            unique(ids, text(segment["id"]))
            n, d = items(segment["start"], 2, 2)
            number(d, 1, 1000000, True)
            number(n, 0, d - 1, True)
            require(math.gcd(n, d) == 1 and (n == 0) == (i == 0) and n * previous[1] > previous[0] * d)
            previous = n, d
            if "pitch" in segment:
                number(segment["pitch"], 0, 127, True)
            if "locked" in segment:
                require(segment["locked"] is True and "pitch" in segment)
            total += 1
            require(total <= 100000, "singer_limit")

    for edit in value["edits"]:
        if "overrides" in edit:
            spans = shared.get((edit["target"]["partId"], edit["noteId"]), {"whole"})
            require(all(o["segmentId"] in spans for o in edit["overrides"]), "missing_harmony_segment")


def take_manifest(manifest):
    obj(manifest, "version selections")
    keys = set()
    for take in items(manifest["selections"], 4096):
        obj(take, "inputKey digest recipe anchor frames format size credit")
        unique(keys, digest(take["inputKey"]))
        digest(take["digest"])
        recipe = obj(take["recipe"], "version build profiles")
        text(recipe["build"])
        for profile in items(recipe["profiles"], 4, 1):
            digest(profile)
        frames = number(take["frames"], 1, 1048576, True)
        number(take["anchor"], 0, frames - 1, True)
        require(take["format"] == "f32le-stereo-48000" and number(take["size"], 8, 8388608, True) == frames * 8)
        text(take["credit"], 1024)
    return manifest


CURVES = {"pitchCents": (-200, 200), "breathiness": (-1, 1), "tension": (-1, 1), "dynamicsDb": (-36, 12)}


def expression_overrides(data, ids, curve, *, allow_members=False):
    """Version 2 member targets are reserved for the individual expression editor."""
    obj(data, "version lineupId layers", versions=(1, 2) if allow_members else (1,))
    text(data["lineupId"], 256)
    targets = set()
    total = 0

    def check_value(control, value):
        require(isinstance(value, dict))
        if value.get("mode") == "off":
            obj(value, "mode")
        elif control == "vibrato":
            obj(value, "mode delay rateHz depthCents")
            require(value["mode"] == "override")
            vibrato(value)
        else:
            obj(value, "mode points interpolation")
            require(value["mode"] == "override" and value["interpolation"] in ("spline", "linear"))
            curve(value["points"], CURVES[control])

    for layer in items(data["layers"], 132 if data["version"] == 2 else 4, 1):
        obj(layer, "target", "notes phrases")
        target = obj(layer["target"], "kind partId", "memberId")
        if target["kind"] == "member":
            require(data["version"] == 2 and text(target.get("memberId")))
        else:
            require(target["kind"] == "part" and "memberId" not in target)
        unique(targets, (text(target["partId"]), target.get("memberId")))
        require("notes" in layer or "phrases" in layer)
        seen = set()
        for row in items(layer.get("notes", []), 10000, int("notes" in layer)):
            obj(row, "noteId controls")
            require(text(row["noteId"]) in ids, "dangling_singer_note")
            unique(seen, row["noteId"])
            controls = obj(row["controls"], "", "vibrato " + " ".join(CURVES))
            require(bool(controls))
            total += len(controls)
            for key, value in controls.items():
                check_value(key, value)
        members = set()
        for entry in items(layer.get("phrases", []), 40000, int("phrases" in layer)):
            obj(entry, "control noteIds value")
            key = text(entry["control"])
            require(key in CURVES)
            for identity in items(entry["noteIds"], 10000, 1):
                require(text(identity) in ids, "dangling_singer_note")
                unique(members, (key, identity))
                total += 1
            check_value(key, entry["value"])
        require(total <= 100000, "singer_limit")


def vibrato(value):
    number(value["delay"], 0, 10000, True)
    number(value["rateHz"], 3, 9)
    number(value["depthCents"], 0, 100)


def vocals(value, notes):
    obj(value, "version language words", "expression phraseExpression silentNoteIds takeRevision compatibilityChoices harmonyEdits expressionOverrides")
    require(value["language"] in ("en", "de"))
    number(value.get("takeRevision", 0), integer=True)
    ids = set()
    for note in items(notes, 10000):
        require(isinstance(note, dict))
        unique(ids, text(note.get("id")))
    if "harmonyEdits" in value:
        harmony_edits(value["harmonyEdits"], ids)
    words, syllables, linked, expressed = set(), set(), {}, set()

    def link(note, position):
        require(text(note) in ids, "dangling_singer_note")
        # A continuation owns position zero. A silent note excludes all attacks.
        require(position > linked.get(note, -1), "duplicate_singer_id")
        linked[note] = position

    for note in items(value.get("silentNoteIds", []), 10000):
        link(note, 10000)
    length = 0
    for w in items(value["words"], 10000):
        obj(w, "id text syllables", "separator breakBefore takeRevision")
        unique(words, text(w["id"]))
        number(w.get("takeRevision", 0), integer=True)
        require(type(w.get("breakBefore", False)) is bool)
        length += len(text(w["text"], 65536).encode())
        if w.get("separator", "") != "":
            length += len(text(w["separator"], 65536).encode())
        for s in items(w["syllables"], 10000, 1):
            obj(s, "id text noteIds", "needsAttack overrides startPosition")
            unique(syllables, text(s["id"]))
            length += len(text(s["text"], 65536).encode())
            require(len(syllables) <= 10000 and length <= 65536, "singer_limit")
            require(type(s.get("needsAttack", False)) is bool)
            position = number(s.get("startPosition", 0), 0, 9999, True)
            require(not position or s["noteIds"])
            for i, note in enumerate(items(s["noteIds"], 10000)):
                link(note, position if not i else 0)
            alphabets = set()
            for override in items(s.get("overrides", []), 8):
                obj(override, "alphabet phones", "onsetMs weights")
                unique(alphabets, text(override["alphabet"]))
                phones = items(override["phones"], 32, 1)
                for phone in phones:
                    text(phone, 64)
                number(override.get("onsetMs", 0), -150, 150)
                if "weights" in override:
                    for weight in items(override["weights"], len(phones), len(phones)):
                        number(weight, 0.1, 10)
    total = 0

    def curve(points, bounds):
        nonlocal total
        previous = -1
        for point in items(points, 64, 1):
            pos, y = items(point, 2, 2)
            previous = number(pos, previous + 1, 10000, True)
            number(y, *bounds)
            total += 1
            require(total <= 100000, "singer_limit")

    for e in items(value.get("expression", []), 10000):
        obj(e, "noteId", "vibrato splines " + " ".join(CURVES))
        require(text(e["noteId"]) in ids, "dangling_singer_note")
        unique(expressed, e["noteId"])
        if "splines" in e:
            seen = set()
            for key in items(e["splines"], len(CURVES), 1):
                require(text(key) in CURVES and key in e)
                unique(seen, key)
        if "vibrato" in e:
            v = obj(e["vibrato"], "delay rateHz depthCents")
            vibrato(v)
        for key, bounds in CURVES.items():
            if key in e:
                curve(e[key], bounds)
    members = set()
    for entry in items(value.get("phraseExpression", []), 10000 * len(CURVES)):
        obj(entry, "noteIds control points")
        key = text(entry["control"])
        require(key in CURVES)
        for note in items(entry["noteIds"], 10000, 1):
            require(text(note) in ids, "dangling_singer_note")
            unique(members, (note, key))
        expressed.add(entry["noteIds"][0])
        curve(entry["points"], CURVES[key])
    if "expressionOverrides" in value:
        expression_overrides(value["expressionOverrides"], ids, curve)
        if "harmonyEdits" in value:
            require(value["expressionOverrides"]["lineupId"] == value["harmonyEdits"]["lineupId"], "different_singer_lineup")
    choices = set()
    for c in items(value.get("compatibilityChoices", []), 10000):
        obj(c, "profileDigest targetId control valueDigest")
        target, control = text(c["targetId"]), text(c["control"])
        require(target in syllables if control == "phones" else control in (*CURVES, "vibrato") and target in expressed)
        digest(c["valueDigest"])
        unique(choices, (digest(c["profileDigest"]), target, control))
    return value


def _validate_clip(clip):
    if not isinstance(clip, dict):
        return False
    found = False
    for lane in items(clip.get("lanes", []), 72):
        require(isinstance(lane, dict))
        for definition in items(lane.get("definitions", []), 512):
            require(isinstance(definition, dict))
            pad = definition.get("payload")
            if isinstance(pad, dict) and "vocals" in pad:
                require(
                    lane.get("source") == definition.get("source") == "score" and clip.get("version") in (13, 14, 15, 16)
                    and isinstance(pad["vocals"], dict)
                    and (clip["version"] >= 14 or "harmonyEdits" not in pad["vocals"])
                    and (clip["version"] >= 15 or not member_harmony(pad["vocals"]))
                    and (clip["version"] >= 16 or "expressionOverrides" not in pad["vocals"]),
                    "singer_clip_version",
                )
                vocals(pad["vocals"], pad.get("notes", []))
                found = True
    return found


def _replay_vocals(clip, history):
    """A delta can edit one scalar inside a lyric. Validate the resulting pad at each boundary."""
    entries = items(history["entries"], 25)
    cursor = number(history.get("cursor"), 0, len(entries), True)
    require(history.get("basis") == clip, "singer_history")
    missing = object()
    for forward in (False, True):
        current = deepcopy(clip)
        for entry in entries[cursor:] if forward else reversed(entries[:cursor]):
            changes = entry["changes"]
            for change in changes if forward else reversed(changes):
                path = items(change["path"], 64, 1)
                parent = current
                expected = change.get("before" if forward else "after", missing)
                replacement = change.get("after" if forward else "before", missing)
                for i, key in enumerate(path):
                    if isinstance(parent, list):
                        number(key, 0, len(parent) - 1, True)
                        actual = parent[key]
                    else:
                        require(isinstance(parent, dict) and isinstance(key, str), "singer_history")
                        actual = parent.get(key, missing)
                    if i + 1 < len(path):
                        parent = actual
                if change["kind"] == "splice":
                    require(isinstance(actual, list) and isinstance(replacement, list), "singer_history")
                    index = number(change["index"], 0, len(actual), True)
                    require(actual[index:] == expected, "singer_history")
                    actual[index:] = deepcopy(replacement)
                else:
                    require(change["kind"] == "replace" and actual == expected, "singer_history")
                    if replacement is missing:
                        require(isinstance(parent, dict) and actual is not missing, "singer_history")
                        del parent[key]
                    else:
                        parent[key] = deepcopy(replacement)
            _validate_clip(current)


def part_expression(node):
    if isinstance(node, list):
        return any(part_expression(x) for x in node)
    if not isinstance(node, dict):
        return False
    if "expressionOverrides" in node or (isinstance(node.get("path"), list) and "expressionOverrides" in node["path"]):
        return True
    return any(part_expression(v) for k, v in node.items()
               if k not in ("steps", "notes", "keypoints", "words", "expression", "singerTakes", "patch"))


def member_harmony(node):
    """Detect feature use even in disconnected lineups and retained undo records."""
    if isinstance(node, list):
        return any(member_harmony(x) for x in node)
    if not isinstance(node, dict):
        return False
    if "lineupId" in node:
        if "edits" in node and node.get("version") == 2:
            return True
        if isinstance(node.get("parts"), list) and len(node["parts"]) == 1:
            return True
    if "memberOrder" in node or (node.get("kind") == "member" and "memberId" in node):
        return True
    if isinstance(node.get("path"), list) and "harmonyEdits" in node["path"] and "version" in node["path"]:
        return True
    return any(member_harmony(v) for k, v in node.items() if isinstance(v, (dict, list))
               and k not in ("steps", "notes", "words", "expression", "keypoints", "singerTakes", "patch"))


def editable_harmony(node):
    """Include dormant rack data and delta history, skipping large unrelated payloads."""
    if isinstance(node, list):
        return any(editable_harmony(x) for x in node)
    if not isinstance(node, dict):
        return False
    if "harmonyEdits" in node or ("lineupId" in node and "parts" in node):
        return True
    if isinstance(node.get("path"), list) and "harmonyEdits" in node["path"]:
        return True
    return any(editable_harmony(v) for k, v in node.items() if isinstance(v, (dict, list))
               and k not in ("steps", "notes", "words", "expression", "keypoints", "singerTakes", "patch"))


def singer_features(document):
    """Validate durable owners without interpreting arbitrary IDs as field names."""
    found = False

    def visit(node):
        nonlocal found
        if isinstance(node, list):
            for item in node:
                visit(item)
        elif isinstance(node, dict):
            if "vocals" in node:
                found = True
                vocals(node["vocals"], node.get("notes", []))
            if "singer" in node:
                found = True
                singer_config(node["singer"])
            path = node.get("path")
            if isinstance(path, list) and "vocals" in path:
                found = True
            # Traverse only containers which can own Score pads or rack bindings.
            for k in (
                "entries",
                "basis",
                "before",
                "after",
                "changes",
                "deviceChange",
                "material",
                "instrumentDeletion",
                "device",
                "devices",
                "rack",
                "racks",
                "binding",
                "bindings",
                "lanes",
                "definitions",
                "payload",
            ):
                if k in node:
                    visit(node[k])
            pads = node.get("pads")
            if isinstance(pads, dict):
                for pad in pads.values():
                    visit(pad)
            elif isinstance(pads, list):
                visit(pads)

    for key in ("instruments", "sequencerInstruments", "arrangerHistory"):
        visit(document.get(key))
    if "singerTakes" in document:
        take_manifest(document["singerTakes"])
        found = True
    seq = document.get("sequencer")
    if not isinstance(seq, dict):
        return found
    visit(seq.get("scoreTracks"))
    clip = seq.get("clipArrangement")
    active = _validate_clip(clip)
    history = seq.get("clipHistory")
    previous = found
    found = False
    visit(history)
    if isinstance(history, dict) and isinstance(clip, dict) and (active or found):
        try:
            if history.get("version") == 2 and history.get("entries"):
                _replay_vocals(clip, history)
            elif history.get("version") == 1:
                for entry in history["entries"]:
                    _validate_clip(entry["before"])
                    _validate_clip(entry["after"])
        except (AttributeError, KeyError, IndexError, TypeError) as exc:
            raise ValueError("singer_history") from exc
    return previous or active or found


def input_key(inputs):
    """Hash resolved, ordinal phrase inputs only. The planner owns source projection."""

    def normalize(value):
        if isinstance(value, str):
            return unicodedata.normalize("NFC", value)
        if isinstance(value, list):
            return [normalize(x) for x in value]
        if isinstance(value, dict):
            require(all(isinstance(k, str) and k.isascii() for k in value))
            return {k: normalize(v) for k, v in value.items()}
        if type(value) in (int, float):
            require(math.isfinite(value))
            return int(value) if value == int(value) else value
        require(value is None or isinstance(value, bool))
        return value

    data = json.dumps(normalize(inputs), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(b"singer-v1\0" + data.encode()).hexdigest()


def retain_lyrics(pad):
    """Called only on validated copies after an intentional note edit."""
    if "vocals" not in pad:
        return
    ids = {n["id"] for n in pad["notes"]}
    value = pad["vocals"]
    if edits := value.get("harmonyEdits"):
        edits["edits"] = [e for e in edits["edits"] if e["noteId"] in ids]
        if not edits["edits"]:
            del value["harmonyEdits"]
    for word in value["words"]:
        for syllable in word["syllables"]:
            old = syllable["noteIds"]
            new = [note for note in old if note in ids]
            if old[:1] != new[:1]:
                syllable.pop("startPosition", None)
            if new and new[0] != old[0]:
                syllable["needsAttack"] = True
            syllable["noteIds"] = new
    if "silentNoteIds" in value:
        value["silentNoteIds"] = [n for n in value["silentNoteIds"] if n in ids]
    if "expression" in value:
        value["expression"] = [e for e in value["expression"] if e["noteId"] in ids]
    if "phraseExpression" in value:
        for entry in value["phraseExpression"]:
            entry["noteIds"] = [n for n in entry["noteIds"] if n in ids]
        value["phraseExpression"] = [e for e in value["phraseExpression"] if e["noteIds"]]
    if layers := value.get("expressionOverrides"):
        kept = []
        for layer in layers["layers"]:
            for entry in layer.get("phrases", []):
                entry["noteIds"] = [n for n in entry["noteIds"] if n in ids]
            for field, key in (("notes", "noteId"), ("phrases", "noteIds")):
                rows = layer.pop(field, [])
                valid = [e for e in rows if e[key] in ids] if field == "notes" else [e for e in rows if e[key]]
                if valid:
                    layer[field] = valid
            if "notes" in layer or "phrases" in layer:
                kept.append(layer)
        if kept:
            layers["layers"] = kept
        else:
            del value["expressionOverrides"]
    if "compatibilityChoices" in value:
        value["compatibilityChoices"] = [
            c for c in value["compatibilityChoices"] if c["control"] == "phones" or c["targetId"] in ids
        ]


def section_passes(mode, banks):
    if mode == "independent":
        return len(banks)
    return min(len(banks), 4) if mode == "hybrid" else len(set(banks))


def section_sources(mode, section):
    """Cover each bank and effective line before allocating extra Hybrid sources."""
    assignments = [0] * len(section["banks"])
    for index, variant in enumerate(section.get("variants", ()), 1):
        for slot in variant["members"]:
            assignments[slot] = index
    groups = {}
    for slot, bank in enumerate(section["banks"]):
        groups.setdefault((bank, assignments[slot]), []).append(slot)
    limit = max(len(groups), section_passes(mode, section["banks"]))
    selected = {slots[0] for slots in groups.values()}
    for slot in range(len(assignments)):
        if len(selected) == limit:
            break
        selected.add(slot)
    for slot in sorted(selected):
        bank, index = section["banks"][slot], assignments[slot]
        peers = groups[bank, index]
        sources = [p for p in peers if p in selected]
        line = section["variants"][index - 1] if index else section
        yield bank, slot, peers[sources.index(slot)::len(sources)], line


def neural_count(plan):
    group = plan.get("ensemble")
    if not group:
        return 1
    if "sections" in group:
        return sum(1 for part in group["sections"] for _ in section_sources(group["mode"], part))
    size = group["count"]
    if group["mode"] == "independent":
        return size
    return min(size, 4) if group["mode"] == "hybrid" else len(group["voices"])


def bank_plans(plan):
    base = {k: v for k, v in plan.items() if k not in ("ensemble", "alternates")}
    return [base, *plan.get("alternates", [])]


def ensemble_plan(plans, settings, *, sections=None):
    """One canonical render request. Inactive roster entries and live mix stay out of its key."""
    singer_config(settings)
    require(("harmony" in settings) == (sections is not None))
    size = settings.get("count", 1)
    if size == 1:
        return plans[0]
    group = dict(
        version=1,
        voices=settings["voices"][:size],
        count=size,
        mode=settings.get("mode", "hybrid"),
        seed=settings.get("seed", 0),
        timingSpreadMs=settings.get("timingSpreadMs", 12),
        pitchSpreadCents=settings.get("pitchSpreadCents", 6),
        levelSpreadDb=settings.get("levelSpreadDb", 1),
    )
    if sections is not None:
        pins = {pin["digest"]: pin for pin in settings["voices"]}
        group.update(sections=sections, voices=[pins[p["voice"]] for p in plans])
    require(len(plans) == len(group["voices"]))
    return dict(plans[0], ensemble=group, alternates=plans[1:])
