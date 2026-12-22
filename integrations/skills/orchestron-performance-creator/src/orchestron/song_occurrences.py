"""Local replacement and printing transposed pitches into an editable definition."""

from copy import deepcopy

from .cli.orchestron_cli import chord_notes, CHORD_INTERVALS
from .song_authoring import link_occurrence
from .song_model import content_length, fail, fields, find, target_at, uid
from .song_transpose import contributions, pitch


def tones(note, chord):
    values = chord_notes(note, chord)
    return values if isinstance(values, list) else [values]


def transpose_pattern(source, offset):
    definition = deepcopy(source)
    payload = definition["payload"]

    def transpose(note):
        return pitch(note, payload["scaleRoot"], payload["mode"], offset)

    if definition["source"] == "score":
        payload["notes"] = [
            {**n, "pitch": shifted} for n in payload["notes"] if (shifted := transpose(n["pitch"])) is not None
        ]
        from .singer import retain_lyrics
        retain_lyrics(payload)
        for edit in payload.get("vocals", {}).get("harmonyEdits", {}).get("edits", ()):
            for segment in edit.get("segments", edit.get("overrides", ())):
                if "pitch" in segment:
                    shifted = transpose(segment["pitch"])
                    if shifted is None:
                        fail("Singer harmony outside MIDI 0–127")
                    segment["pitch"] = shifted
    else:
        for cell in payload["steps"]:
            if cell is None:
                continue
            if not isinstance(cell, dict):
                fail("This step has no editable root and chord.")
            if cell.get("note") is None:
                continue
            if not isinstance(cell["note"], int):
                fail("The melodic cell needs an editable root and chord.")
            chord = cell.get("chord", "none")
            original = tones(cell["note"], chord)
            shifted = [v for n in original if (v := transpose(n)) is not None]
            if (
                shifted
                and len(original) != len(shifted)
                and cell.get("strumDirection", "off") != "off"
                and cell.get("strumSpreadPercent")
            ):
                fail("The transposed strum cannot preserve its attack timing.")
            if not shifted:
                cell.update(note=None, chord="none")
                continue
            match = next((c for c in (chord, *CHORD_INTERVALS) if tones(shifted[0], c) == shifted), None)
            if match is None:
                fail("The transposed chord cannot be stored exactly.")
            cell.update(note=shifted[0], chord=match)
    suffix = " trans " + " ".join(
        f"{offset[k]:+d}{unit}" for k, unit in (("diatonicSteps", "D"), ("chromaticSemitones", "C")) if offset[k]
    )
    definition.update(id=uid(), revision=0, name=definition["name"][: 128 - len(suffix)].rstrip() + suffix)
    definition.pop("transposeProfileId", None)
    return definition


def change(config, operation, value):
    replace = operation == "structure.replace"
    keys = {"target", "definitionId"} if replace else {"target"}
    fields(value, keys, keys)
    target = value["target"]
    lane, _, ancestry = target_at(config, target)
    if lane["cycleTicks"] is not None:
        fail("Convert the repeating lane before editing an occurrence.")
    source = ancestry[-1][1]
    if replace:
        replacement = find(lane["definitions"], value["definitionId"])

        def length(d):
            return content_length(config, lane, [{"id": "duration", "definitionId": d["id"]}])

        if len(ancestry) > 1 and replacement["kind"] != "pattern" and not (
            ancestry[-2][1]["kind"] == "supergroup" and replacement["kind"] == "group"
        ):
            fail("The replacement must fit the selected container.")
        if replacement == source or length(source) != length(replacement):
            fail("Select other content of the same length.")
        return link_occurrence(config, target, replacement, [], discard_descendants=True)
    if source["kind"] != "pattern" or lane["source"] not in ("sequencer", "score"):
        fail("Select a melodic or Score pattern.")
    offsets = contributions(config, target)
    if not any(offsets["effective"].values()):
        return {"summary": "Effective transposition is already zero."}
    replacement = transpose_pattern(source, offsets["effective"])
    lane["definitions"].append(replacement)
    result = link_occurrence(config, target, replacement, [replacement["id"]])
    _, clip, path = target_at(config, result["target"])
    path[-1][0].pop("transpose", None)
    here = result["target"]["path"]
    if "transposePlacements" in clip:
        clip["transposePlacements"] = [p for p in clip["transposePlacements"] if p["path"] != here]
    inherited = contributions(config, result["target"])["effective"]
    if any(inherited.values()):
        clip.setdefault("transposePlacements", []).append(
            {"path": here, "plan": {"base": {k: -n for k, n in inherited.items()}, "repetitions": []}}
        )
    return result
