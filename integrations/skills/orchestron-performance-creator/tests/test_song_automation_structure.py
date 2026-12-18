import copy
import json
from pathlib import Path

import pytest

from orchestron.song_authoring import edit_occurrence, put_lane, put_definition, put_clip
from orchestron.song_model import QUARTER, SongError, empty_clip_config, lane_for, model, validate
from orchestron.song_automation import generate, command as automation
from orchestron.song_structure import command as structure
from orchestron.song_transpose import contributions
from orchestron.song_runtime import audition_wire
from orchestron.clip_arrangement import project_clips


def fixture():
    c = empty_clip_config()
    put_lane(c, {"id": "lead", "source": "sequencer", "channel": 2})
    put_definition(c, "lead", {"id": "p", "music": {"lengthBeats": 4, "steps": "s0=C4"}})
    put_clip(c, "lead", {"id": "c", "children": ["p"], "repeat": 4})
    c["instruments"] = [
        {
            "id": "synth",
            "patchId": "patch",
            "midiChannel": 2,
            "performanceControllerMidiCCs": {"cutoff": 1, "resonance": 1},
        }
    ]
    patches = [
        {
            "id": "patch",
            "name": "Synth",
            "always_on": False,
            "performance_controllers": [
                {
                    "node_id": "cutoff",
                    "label": "Cutoff",
                    "controller_type": "float",
                    "min": 20,
                    "max": 20000,
                    "default": 200,
                    "scale": "logarithmic",
                },
                {
                    "node_id": "resonance",
                    "label": "Resonance",
                    "controller_type": "float",
                    "min": 0,
                    "max": 1,
                    "default": 0.5,
                    "scale": "linear",
                },
            ],
        }
    ]
    return c, patches


def test_generate_long_curve_idempotence_split_merge_and_suspend():
    c, patches = fixture()
    result = generate(c, patches, {"instrumentId": "synth", "start": 0, "length": "512b"})
    assert result["created"] == 1
    validate(c)
    before = copy.deepcopy(c)
    assert generate(c, patches, {"instrumentId": "synth", "start": 0, "length": "512b"})["reused"] == 1
    assert c == before
    target = result["targets"][0]
    payload = lane_for(c, target["laneId"])["definitions"][0]["payload"]
    assert payload["curveDurationTicks"] == 512 * QUARTER
    assert payload["keypoints"][0]["value"] == 42
    automation(c, patches, "automation.map", {"instrumentId": "synth", "mappings": {"resonance": 2}})
    assert len(model(c)["lanes"]) == 3
    validate(c)
    automation(c, patches, "automation.map", {"instrumentId": "synth", "mappings": {"resonance": 1}})
    assert len(model(c)["lanes"]) == 2
    automation(c, patches, "automation.map", {"instrumentId": "synth", "mappings": {"resonance": None, "cutoff": None}})
    assert c["sequencer"]["controllerSequencers"][0]["automationSuspended"]
    projected, _, _ = project_clips(c)
    assert not projected["sequencer"]["controllerSequencers"][0]["enabled"]
    assert lane_for(c, target["laneId"])["definitions"][0]["payload"] == payload


def test_different_automation_merge_requires_explicit_survivor():
    c, patches = fixture()
    c["instruments"][0]["performanceControllerMidiCCs"]["resonance"] = 2
    generated = generate(c, patches, {"instrumentId": "synth", "laneId": "lead", "clipId": "c"})
    assert generated["created"] == 2
    with pytest.raises(SongError, match="different automation"):
        automation(copy.deepcopy(c), patches, "automation.map", {"instrumentId": "synth", "mappings": {"resonance": 1}})
    survivor = generated["targets"][0]["laneId"]
    automation(
        c,
        patches,
        "automation.map",
        {"instrumentId": "synth", "mappings": {"resonance": 1}, "choices": {"synth:1": survivor}},
    )
    assert len(model(c)["lanes"]) == 2
    validate(c)


def test_repeat_grouping_preserves_fixed_index_schedule_and_audition():
    root = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/clip_transposition"
    fixture = json.loads((root / "repetition_grouping.json").read_text())
    c = copy.deepcopy(fixture["before"])
    lane = model(c)["lanes"][0]
    clip = lane["clips"][0]
    first = clip["offset"] // sum(s["length"] for s in project_clips(c)[1][lane["id"]]["clips"][0]["content"])
    structure(
        c,
        "structure.edit",
        {
            "laneId": lane["id"],
            "clipId": clip["id"],
            "pass": first,
            "command": {
                "kind": "group-repetitions",
                "name": "Repeated",
                "level": "group",
                "range": {
                    "first": {"pass": first, "id": clip["children"][0]["id"]},
                    "last": {"pass": first + 1, "id": clip["children"][0]["id"]},
                },
            },
        },
    )
    validate(c)
    after = lane["clips"][0]
    assert after["id"] == clip["id"] and after["length"] == clip["length"] and after["mode"] == "once"
    assert c["version"] == 26
    group = next(d for d in lane["definitions"] if d["kind"] == "group")
    assert len({i["repeatIndex"] for i in group["children"]}) == 2
    target = {"laneId": lane["id"], "clipId": after["id"], "path": [after["children"][0]["id"]], "pass": 0}
    wire, request = audition_wire(c, target)
    assert request["clip_context"]
    track = wire["score_tracks"][0]
    for key in ("scale_root", "scale_type", "mode"):
        assert track[key] == track["pads"][0][key]
    audition = track["audition_schedule"]
    assert all(not p["repetitions"] for p in audition["transpose_plans"])
    assert model(c)["lanes"][0]["clips"][0]["mode"] == "once"


def test_ungroup_selected_pass_keeps_pitch_on_fixed_children_and_their_variations():
    root = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/clip_transposition"
    config = json.loads((root / "performance.json").read_text())
    config["version"] = 26
    model(config)["version"] = 4
    lane = model(config)["lanes"][0]
    supergroup = next(d for d in lane["definitions"] if d["kind"] == "supergroup")
    supergroup["children"][0]["repeatIndex"] = 0
    profile = next(p for p in lane["transposeProfiles"] if p["id"] == supergroup["transposeProfileId"])
    profile["plan"]["repetitions"] = [{"index": 1, "offset": {"diatonicSteps": 1, "chromaticSemitones": 2}}]
    target = {"laneId": lane["id"], "clipId": "a", "pass": 1, "path": ["as", "sg", "gp"]}
    expected = {"diatonicSteps": 1, "chromaticSemitones": 26}
    assert contributions(config, target)["effective"] == expected
    for source_pass in [1, 0]:
        selection = {"laneId": lane["id"], "clipId": "a", "pass": source_pass}
        command = {"kind": "ungroup", "parent": [], "ids": target["path"][:1]}
        if source_pass == 1:
            with pytest.raises(SongError, match="selected repetition"):
                structure(config, "structure.edit", {**selection, "command": command, "scope": "shared"})
        result = structure(config, "structure.edit", {**selection, "command": command})
        mapped = next(m for m in result["occurrences"] if m["from"]["path"] == target["path"])
        target.update(mapped["to"])
        assert contributions(config, target)["effective"] == expected
    variation = edit_occurrence(config, target, {"name": "Bass variation"}, "local")
    assert variation["definitionId"] != "p"
    assert contributions(config, target)["effective"] == expected
    validate(config)


def test_sections_and_duplicate_do_not_copy_patterns():
    c, _ = fixture()
    clip = lane_for(c, "lead")["clips"][0]
    structure(
        c,
        "structure.edit",
        {
            "laneId": "lead",
            "clipId": "c",
            "pass": 1,
            "command": {"kind": "duplicate", "parent": [], "ids": [clip["children"][0]["id"]]},
        },
    )
    validate(c)
    lane = lane_for(c, "lead")
    assert len(lane["definitions"]) == 1
    assert lane["clips"][0]["length"] == 20 * QUARTER
    structure(c, "sections.paste", {"lanes": ["lead"], "from": "0b", "length": "4b", "at": "20b", "mode": "insert"})
    validate(c)
    assert len(lane["definitions"]) == 1
    structure(c, "sections.close-time", {"lanes": ["lead"], "start": "20b", "length": "4b"})
    validate(c)
    assert len(lane["clips"]) == 1


def test_cross_lane_copy_uses_destination_timing_and_independent_definitions():
    c, _ = fixture()
    put_lane(c, {"id": "other", "source": "sequencer", "channel": 3, "timing": {"beatRateNumerator": 2}})
    structure(
        c, "structure.copy", {"laneId": "lead", "clipId": "c", "destinationLaneId": "other", "id": "copy", "start": 0}
    )
    validate(c)
    other = lane_for(c, "other")
    assert other["definitions"][0]["id"] != "p"
    assert other["clips"][0]["length"] == 8 * QUARTER


def test_linked_placements_fill_vary_detach_and_edit_large_range():
    c, _ = fixture()
    lane = model(c)["lanes"][0]
    clip = lane["clips"][0]
    clip.update(mode="once", length=10*20160)
    clip.pop("placementCount")
    def change(command, clip_id="c"):
        return structure(c, "structure.edit", {"laneId":"lead", "clipId":clip_id, "command":command})
    change({"kind":"fill", "ids":[clip["children"][0]["id"]]})
    assert clip["length"] == 10*20160
    assert [n["definitionId"] for n in clip["children"]] == ["p"]*3
    change({"kind":"vary", "ids":[n["id"] for n in clip["children"][1:]]})
    refs = [n["definitionId"] for n in clip["children"]]
    assert refs[0] == "p" and refs[1] == refs[2] != "p"
    structure(c, "structure.independent", {"clipIds":["c"]})
    copied = [n["definitionId"] for n in clip["children"]]
    assert not set(refs).intersection(copied) and copied[1] == copied[2]
    put_clip(c, "lead", {"id":"long", "start":"12b", "children":["p"], "repeat":100000})
    long = lane["clips"][-1]
    root = long["children"][0]["id"]
    change({"kind":"vary-repetitions", "range":{"first":{"pass":99995,"id":root},"last":{"pass":99997,"id":root}}}, "long")
    assert lane["clips"][-3]["id"] == "long"
    assert [len(p["children"]) for p in lane["clips"][-3:]] == [1,1,1]
    assert lane["clips"][-2]["placementCount"] == 3
    assert lane["clips"][-2]["children"][0]["definitionId"] != "p"
    validate(c)


@pytest.mark.parametrize("kind", ["group-repetitions", "vary-repetitions"])
def test_edit_nested_tail_placements(kind):
    c, _ = fixture()
    lane = model(c)["lanes"][0]
    clip = lane["clips"][0]
    lane["definitions"].append({"id":"verse","kind":"group","name":"Verse","revision":0,
                                "children":[{"id":"lead-in","restTicks":QUARTER*4},{"id":"tail","definitionId":"p","mode":"loop"}]})
    clip.update(mode="once",length=24*QUARTER,children=[{"id":"placed-verse","definitionId":"verse"}])
    clip.pop("placementCount")
    model(c)["end"] = 24*QUARTER
    command = {"kind":kind,"range":{"first":{"pass":2,"id":"tail"},"last":{"pass":3,"id":"tail"}}}
    if kind == "group-repetitions":
        command["name"] = "Break"
    structure(c, "structure.edit", {"laneId":"lead","clipId":"c","command":command})
    assert [w["length"] for w in lane["clips"]] == [12*QUARTER, 8*QUARTER, 4*QUARTER]
    assert len({w["windowGroupId"] for w in lane["clips"]}) == 1
    validate(c)


def test_lane_copy_remaps_owned_forward_references_without_rewriting_data():
    from orchestron.song_automation import clone_lane

    source = {
        "id": "lane",
        "name": "pattern",
        "clips": [{"id": "clip", "children": [{"id": "occurrence", "definitionId": "pattern"}],
                   "transposePlacements": [{"path": ["occurrence"]}]}],
        "definitions": [{"id": "pattern", "transposeProfileId": "profile",
                         "payload": {"rowId": "occurrence", "instrumentId": "lane",
                                     "keypoints": [{"id": "point", "value": 89}]}}],
        "transposeProfiles": [{"id": "profile"}],
    }
    before = copy.deepcopy(source)
    lane = clone_lane(source, "new")
    [clip] = lane["clips"]
    [pattern] = lane["definitions"]
    [child] = clip["children"]
    assert lane["id"] == "new" and lane["name"] == "pattern"
    assert child["definitionId"] == pattern["id"] != "pattern"
    assert clip["transposePlacements"][0]["path"] == [child["id"]] != ["occurrence"]
    assert pattern["transposeProfileId"] == lane["transposeProfiles"][0]["id"] != "profile"
    payload = pattern["payload"]
    assert payload["instrumentId"] == "lane" and payload["rowId"] == "occurrence"
    assert payload["keypoints"][0]["id"] != "point"
    payload["keypoints"][0]["value"] = 11
    assert source == before


def test_continuous_automation_uses_the_insert_owner_and_keeps_off_mappings():
    config, patches = fixture()
    fx = {"id": "effect", "patchId": "fx", "midiChannel": 0}
    config["instruments"].append(fx)
    config["audioGraph"] = {"insertOwners": {"effect": "synth"}, "routes": []}
    controls = copy.deepcopy(patches[0]["performance_controllers"])
    patches.append({"id": "fx", "name": "Insert", "always_on": True, "performance_controllers": controls})
    controls[0]["update_mode"] = "live"
    controls[1]["update_mode"] = "mixed"
    with pytest.raises(SongError):
        automation(config, patches, "automation.map", {"instrumentId": "effect", "mappings": {"resonance": 1}})
    automation(config, patches, "automation.map", {"instrumentId": "effect", "mappings": {"cutoff": 1}})
    generate(config, patches, {"instrumentId": "effect", "laneId": "lead", "clipId": "c"})
    validate(config)
    assert config["version"] == 40
    lane = config["sequencer"]["controllerSequencers"][0]
    assert lane["targetChannels"] == [2]
    for choice, expected in [("off", 2), (12, 12), ("auto", 2)]:
        result = automation(config, patches, "automation.map", {
            "instrumentId": "effect", "mappings": {}, "controllerMidiChannel": choice})
        assert result["lanes"][0]["suspended"] == (choice == "off")
        assert result["lanes"][0]["channel"] == [expected]
        assert fx["performanceControllerMidiCCs"] == {"cutoff": 1}
        validate(config)
