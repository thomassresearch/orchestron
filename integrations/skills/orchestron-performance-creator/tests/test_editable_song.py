from copy import deepcopy
import json
from pathlib import Path

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.cli.song_commands import dispatch
from orchestron.song_authoring import put_definition
from orchestron.song_inspect import inspect
from orchestron.song_model import empty_clip_config, model, validate, QUARTER
from orchestron.song_occurrences import change
from orchestron.song_runtime import audition_wire
from orchestron.song_score_adapter import adapt
from orchestron.song_spec import apply_song
from orchestron.song_transpose import contributions

SONG = Path(__file__).resolve().parents[1] / "assets/complete-song.json"


def new_song():
    config = empty_clip_config()
    apply_song(config, {}, json.loads(SONG.read_text()))
    validate(config)
    return config


def review(config, beat=504):
    lane = model(config)["lanes"][0]
    clip = next(c for c in lane["clips"] if c["start"] <= beat * QUARTER < c["start"] + c["length"])
    return inspect(
        config, view="review", lane_id="bass", clip_id=clip["id"], start=beat * QUARTER, end=(beat + 8) * QUARTER
    )["items"][0]


def test_local_iteration_edit_audition_and_apply_keep_pitches():
    config = new_song()
    last = review(config)
    assert review(config, 496)["pitchRange"] == [45, 53]
    assert last["pitchRange"] == [57, 65]
    assert last["target"]["loopIteration"] == 15
    wire, _ = audition_wire(config, last["target"], "cropped")
    schedule = wire["tracks"][0]["audition_schedule"]
    span = schedule["clips"][0]["content"][0]
    assert sum(schedule["transpose_plans"][i]["base"]["chromaticSemitones"] for i in span["transpose_refs"]) == 12
    changed = deepcopy(config)
    dispatch(
        changed,
        {},
        {
            "op": "patterns.cells",
            "laneId": "bass",
            "value": {"target": last["target"], "scope": "local", "edits": [{"step": 0, "values": {"note": 72}}]},
        },
    )
    assert review(changed)["pitchRange"] == [57, 84]
    assert review(changed, 496)["pitchRange"] == [45, 53]
    result = change(config, "transpose.apply", {"target": last["target"]})
    validate(config)
    assert review(config)["pitchRange"] == last["pitchRange"]
    assert contributions(config, result["target"])["effective"]["chromaticSemitones"] == 0
    assert review(config, 496)["pitchRange"] == [45, 53]


def test_replace_reuses_definition_keeps_placement_and_does_not_change_neighbors():
    config = new_song()
    put_definition(config, "bass", {"id": "bass-fill", "music": {"steps": "s0=C4", "lengthBeats": 8}})
    change(config, "structure.replace", {"target": review(config)["target"], "definitionId": "bass-fill"})
    validate(config)
    assert review(config)["pitchRange"] == [72, 72]
    assert review(config, 496)["definitionId"] == "bass-main"
    assert len(model(config)["lanes"][0]["definitions"]) == 2


def test_score_handoff_tempo_and_authored_pads():
    config = empty_clip_config()
    score = {
        "version": 2,
        "tempo": 93,
        "tracks": [{"type": "melodic", "name": "Bridge", "events": [{"at_step": 0, "root": "Cb4"}]}],
    }
    session = {}
    adapt(config, session, score, "take")
    assert config["sequencer"]["tempoBPM"] == 93
    defs = model(config)["lanes"][0]["definitions"]
    assert len(defs) == 1 and defs[0]["name"] == "Bridge"
    assert defs[0]["payload"]["steps"][0]["note"] == 59
    adapt(config, session, score, "take")
    with pytest.raises(ValueError, match="tempo differs"):
        adapt(config, session, {**score, "tempo": 99}, "other")


@pytest.mark.parametrize("source", ["score", "sequencer"])
def test_length_only_preserves_theory_and_power_chords(source):
    config = empty_clip_config()
    dispatch(config, {}, {"op": "lanes.put", "value": {"id": "lead", "source": source}})
    put_definition(config, "lead", {"id": "verse", "music": {"scaleRoot": "D", "scaleType": "major", "mode": "ionian"}})
    put_definition(config, "lead", {"id": "verse", "music": {"lengthBeats": 8}})
    payload = model(config)["lanes"][0]["definitions"][0]["payload"]
    assert [payload[k] for k in ("scaleRoot", "scaleType", "mode")] == ["D", "major", "ionian"]
    assert cli.chord_notes(*cli.parse_note_chord("C4:5")) == [60, 67]
    with pytest.raises(cli.OrchestronCliError):
        cli.chord_notes(60, "unknown")


def test_group_move_copy_preserves_gaps_automation_and_shared_music():
    config = new_song()
    lane = {
        "id": "filter",
        "source": "controller",
        "definitions": [{"id": "curve", "music": {"lengthBeats": 4}}],
        "clips": [
            {"id": "rise", "start": "130b", "length": "4b", "children": ["curve"]},
            {"id": "unrelated", "start": "140b", "length": "4b", "children": ["curve"]},
        ],
    }
    apply_song(
        config,
        {},
        {
            "id": "filter-section",
            "schema": "orchestron-song",
            "version": 1,
            "lanes": [lane],
            "clipGroups": [{"id": "chorus", "label": "Chorus", "memberIds": ["section-1", "drums-1", "rise"]}],
        },
    )

    def group(action, **values):
        return dispatch(config, {}, {"op": "clip-groups." + action, "value": values})

    group("create", id="layer", label="Layer", memberIds=["section-1", "rise"])
    assert model(config)["version"] == 10
    group("move", id="chorus", at="512b")
    group("copy", id="chorus", at="640b", newId="other", label="Encore")
    validate(config)
    lanes = model(config)["lanes"]
    positions = {c["id"]: c["start"] // QUARTER for lane in lanes for c in lane["clips"]}
    assert [positions[i] for i in ("section-1", "drums-1", "rise", "unrelated")] == [512, 512, 514, 140]
    copied = model(config)["clipGroups"][-1]
    assert [positions[i] for i in copied["memberIds"]] == [640, 640, 642]
    copied_layer = next(g for g in model(config)["clipGroups"] if g["label"] == "Layer" and g["id"] != "layer")
    assert copied_layer["memberIds"] == [copied["memberIds"][0], copied["memberIds"][2]]
    assert sum(len(l["definitions"]) for l in lanes) == 6
    section = {"lanes": [lane["id"] for lane in lanes], "from": "640b", "length": "128b",
               "at": "800b", "mode": "insert"}
    count = len(model(config)["clipGroups"])
    dispatch(config, {}, {"op": "sections.paste", "value": section})
    validate(config)
    section_groups = model(config)["clipGroups"][count:]
    assert {g["label"] for g in section_groups} == {"Layer", "Encore"}
    assert set(section_groups[0]["memberIds"]) < set(section_groups[1]["memberIds"])
    count += len(section_groups)
    dispatch(config, {}, {"op": "sections.paste", "value": {**section, "length": "1b", "at": "960b"}})
    assert len(model(config)["clipGroups"]) == count
    group("rename", id="other", label="Final chorus")
    group("ungroup", id="other")
    validate(config)
    assert all(i in positions for i in copied["memberIds"])


def test_structure_edit_inside_repeated_group_is_local():
    config = new_song()
    lane = model(config)["lanes"][1]
    clip = lane["clips"][-1]
    clip.update(mode="once", children=[{"id": "repeat-phrase", "definitionId": "phrase", "mode": "loop"}])
    selector = {"laneId": "drums", "clipId": clip["id"], "pass": 0, "loopIteration": 2}
    original = clip["children"][0]
    dispatch(
        config,
        {},
        {
            "op": "structure.edit",
            "value": {
                **selector,
                "scope": "local",
                "command": {"kind": "rename", "parent": [], "ids": [original["id"]], "name": "One fill phrase"},
            },
        },
    )
    validate(config)
    assert len(lane["clips"]) == 6
    names = {d["id"]: d["name"] for d in lane["definitions"]}
    windows = sorted(lane["clips"][-3:], key=lambda c: c["start"])
    assert [names[c["children"][0]["definitionId"]] for c in windows] == [
        "Three grooves and a fill",
        "One fill phrase",
        "Three grooves and a fill",
    ]


def test_review_lists_omitted_notes_shared_uses_and_duplicate_candidates():
    config = new_song()
    bass = model(config)["lanes"][0]
    definition = bass["definitions"][0]
    payload = deepcopy(definition["payload"])
    payload["steps"][0]["note"] = 127
    put_definition(config, "bass", {"id": definition["id"], "payload": payload})
    put_definition(config, "bass", {"id": "spare", "payload": payload})
    row = review(config)
    assert row["duplicateCandidates"] == ["spare"]
    assert row["directUses"] == 4 and row["omittedNotes"] == 1
    assert len(bass["definitions"]) == 2
