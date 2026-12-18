"""Exercise file and selector handling through the public arranger commands."""

import json

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.song_model import QUARTER, model


@pytest.fixture
def edit(run_cli, draft):
    run_cli("edit", "begin", "--new", "--name", "Clips", "--arranger", "clips", "--offline")
    request = draft.with_name("request.json")

    def send(command, value=None, *args, error=None, offline=True):
        options = []
        if value is not None:
            request.write_text(json.dumps(value))
            options.extend(("--file", request))
        if offline:
            options.append("--offline")
        return run_cli("edit", *command.split(), *options, *args, error=error)
    return send


def arrangement(draft):
    return model(cli.load_edit_session(draft)["config"])


LANE = {"id": "bass", "source": "sequencer", "channel": 1}
PATTERN = {"id": "loop", "music": {"lengthBeats": 4, "steps": "s0=C4/1s s4=E4/1s"}}
CLIP = {"id": "verse", "children": ["loop"]}
BASS = ("--lane", "bass")


def batch(*operations):
    return {"operations": [
        {"op": "lanes.put", "value": LANE},
        {"op": "patterns.put", "laneId": "bass", "value": PATTERN},
        {"op": "clips.put", "laneId": "bass", "value": CLIP},
        *operations,
    ]}


def test_pattern_edit_targets_and_reference_safe_removal(edit, run_cli, draft):
    schema = run_cli("edit", "schema")
    assert schema["properties"]["schema"]["const"] == "orchestron-song"
    assert schema["additionalProperties"] is False
    edit("lanes put", LANE)
    edit("patterns put", PATTERN, *BASS)
    edit("patterns cells", {"definitionId": "loop", "edits": [{"step": 0, "values": {"velocity": 81}}]}, *BASS)
    edit("groups put", {"id": "pair", "kind": "group", "children": ["loop", "loop"]}, *BASS)
    edit("clips put", {**CLIP, "children": ["pair"]}, *BASS)
    verse = (*BASS, "--id", "verse")
    edit("clips trim", {"edge": "left", "at": "1b"}, *verse)
    edit("clips trim", {"edge": "right", "at": "6b"}, *verse)
    [clip] = arrangement(draft)["lanes"][0]["clips"]
    assert (clip["start"], clip["offset"], clip["length"]) == (QUARTER, QUARTER, 5 * QUARTER)
    edit("clips fit", None, *verse)
    assert edit("song fit")["endTicks"] == 8 * QUARTER
    before = draft.read_bytes()
    result = run_cli("edit", "inspect", "--view", "tree", *BASS, "--clip", "verse")
    target = draft.with_name("target.json")
    target.write_text(json.dumps(result["items"][0]["target"]))
    change = ("patterns edit", {"name": "Only this occurrence"}, "--target", target, "--scope", "local")
    edit(*change, "--lane", "other", error="invalid_song")
    edit("patterns cells", {"target": result["items"][0]["target"], "edits": []}, "--lane", "other", error="invalid_song")
    edit(*change, "--dry-run")
    assert draft.read_bytes() == before
    edit(*change)
    lane = arrangement(draft)["lanes"][0]
    names = {item["name"] for item in lane["definitions"]}
    assert {"loop", "Only this occurrence"} <= names
    assert lane["definitions"][0]["payload"]["steps"][0]["velocity"] == 81
    edit(*change, error="conflict")
    run_cli("edit", "undo", "--offline")
    edit("clips remove", None, *verse)
    assert arrangement(draft)["end"] == 8 * QUARTER
    edit("groups remove", None, *BASS, "--id", "pair")
    edit("patterns remove", None, *BASS, "--id", "loop")
    assert arrangement(draft)["lanes"][0]["definitions"] == []
    assert edit("song fit")["endTicks"] == QUARTER // 4


def test_song_batch_and_timeline_edits_are_single_transactions(edit, draft):
    before = draft.read_bytes()
    edit("batch", batch({"op": "song.put", "value": {"tempo": 0}}), error="invalid_song")
    assert draft.read_bytes() == before
    result = edit("batch", batch())
    assert result["total"] == 3 and result["state"]["revision"] == 1
    edit("song put", {"end": "8b", "tempo": 138, "loop": True})
    selector = {"lanes": ["bass"], "start": "0b", "length": "1b"}
    assert edit("sections insert-time", selector)["endTicks"] == 9 * QUARTER
    assert arrangement(draft)["lanes"][0]["clips"][0]["start"] == QUARTER
    assert edit("sections close-time", selector)["endTicks"] == 8 * QUARTER
    edit("sections paste", {"lanes": ["bass"], "from": "0b", "length": "4b", "at": "4b", "mode": "overwrite"})
    first, last = arrangement(draft)["lanes"][0]["clips"]
    assert first["id"] != last["id"] and first["start"] == 0 and last["start"] == 4 * QUARTER
    assert first["children"][0]["definitionId"] == last["children"][0]["definitionId"] == "loop"


@pytest.mark.parametrize("invalid", [None, [1], [{"op": None}], [{"op": "clips.remove", "laneId": "bass"}],
                                        [{"op": "automation.generate"}, []]])
def test_malformed_batches_fail_before_writing_or_contacting_catalog(edit, draft, invalid):
    before = draft.read_bytes()
    edit("batch", {"operations": invalid}, error="invalid_song", offline=False)
    assert before == draft.read_bytes()


def test_migrate_legacy_commands_preserves_recovery_and_unused_patterns(run_cli, draft):
    run_cli("edit", "begin", "--new", "--name", "Pads", "--arranger", "legacy", "--offline")
    run_cli("edit", "add-melodic", "--channel", 1, "--steps", "s0=C4/1s", "--pad-loop", "1,2", "--pad-loop-repeat")
    run_cli("edit", "add-arpeggiator", "--input-channel", 2, "--target-channel", 1)
    prior = cli.load_edit_session(draft)
    args = ("edit", "migrate", "--offline")
    preview = run_cli(*args, "--dry-run")
    assert preview["state"]["stage"] == "preview" and cli.load_edit_session(draft) == prior
    recovery = draft.with_name("recovery.json")
    result = run_cli(*args, "--recovery", recovery)
    assert result["lanes"] == 2 and json.loads(recovery.read_text()) == prior["config"]
    assert {lane["source"] for lane in arrangement(draft)["lanes"]} == {"sequencer", "arpeggiator"}
    assert all(len(lane["definitions"]) >= 8 for lane in arrangement(draft)["lanes"])
    lane = next(lane for lane in arrangement(draft)["lanes"] if lane["source"] == "sequencer")
    assert lane["cycleTicks"] > 0
    request = draft.with_name("cycle.json")
    request.write_text(json.dumps({"laneId": lane["id"]}))
    run_cli("edit", "structure", "convert-cycle", "--file", request, "--offline")
    converted = next(item for item in arrangement(draft)["lanes"] if item["id"] == lane["id"])
    assert converted["cycleTicks"] is None and converted["clips"]


def test_cross_lane_clip_groups_keep_offsets_and_shared_material(edit, draft, run_cli):
    edit("batch", batch({"op": "lanes.put", "value": {**LANE, "id": "other", "channel": 2}}))
    edit("structure copy", {"laneId": "bass", "clipId": "verse", "destinationLaneId": "other",
                            "id": "copy", "start": "1b"})
    group = {"id": "pair", "label": "Together", "memberIds": ["verse", "copy"]}
    edit("clip-groups create", group)
    edit("clip-groups create", group, error="conflict")
    edit("clip-groups put", {**group, "label": "Verse"})
    edit("clip-groups move", {"id": "pair", "at": "4b"})
    edit("clip-groups copy", {"id": "pair", "at": "12b", "newId": "again"})
    edit("clip-groups rename", {"id": "again", "label": "Coda"})
    song = arrangement(draft)
    assert [item["label"] for item in song["clipGroups"]] == ["Verse", "Coda"]
    for offset, lane in enumerate(song["lanes"]):
        assert [clip["start"] for clip in lane["clips"]] == [(4 + offset) * QUARTER, (12 + offset) * QUARTER]
        assert len(lane["definitions"]) == 1
    edit("clip-groups ungroup", {"id": "again"})
    assert len(arrangement(draft)["clipGroups"]) == 1
    assert arrangement(draft)["lanes"] == song["lanes"]
    run_cli("edit", "undo", "--offline")
    assert arrangement(draft)["clipGroups"] == song["clipGroups"]


def test_detach_replace_and_apply_a_transposed_occurrence(edit, draft, run_cli):
    edit("batch", batch({"op": "patterns.put", "laneId": "bass", "value": {**PATTERN, "id": "other"}}))

    def target():
        return run_cli("edit", "inspect", "--view", "tree", *BASS, "--clip", "verse")["items"][0]["target"]

    def current():
        lane = arrangement(draft)["lanes"][0]
        key = lane["clips"][0]["children"][0]["definitionId"]
        return next(item for item in lane["definitions"] if item["id"] == key)

    edit("structure independent", {"clipIds": ["verse"]})
    assert current()["id"] != "loop"
    edit("structure replace", {"target": target(), "definitionId": "other"})
    assert current()["id"] == "other"
    edit("structure edit", {"laneId": "bass", "clipId": "verse",
                            "command": {"kind": "vary", "ids": target()["path"]}})
    assert current()["id"] != "other"
    edit("transpose put", {"target": target(), "scope": "placement",
                           "offset": {"diatonicSteps": 0, "chromaticSemitones": 12}})
    assert current()["payload"]["steps"][0]["note"] == 60
    edit("transpose apply", {"target": target()})
    assert current()["payload"]["steps"][0]["note"] == 72
    assert arrangement(draft)["lanes"][0]["definitions"][0]["payload"]["steps"][0]["note"] == 60


def test_adapt_score_retries_keep_the_same_handoff(edit, draft):
    score = {"version": 2, "tempo": 98, "tracks": [{"type": "melodic", "name": "Intro",
                                                    "events": [{"at_step": 0, "root": "Cb4", "velocity": 88}]}]}
    request = ("adapt-score", score, "--id", "take1")
    edit(*request)
    original = draft.read_bytes()
    assert not edit(*request)["state"]["changed"]
    assert draft.read_bytes() == original
    step = arrangement(draft)["lanes"][0]["definitions"][0]["payload"]["steps"][0]
    assert step["note"] == 59 and step["velocity"] == 88


def test_map_generate_edit_and_reconcile_an_instrument_curve(edit, library, run_cli, draft):
    from backend.tests.csound_test_support import load_patch_fixture

    patch = library.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json"))
    patch.raise_for_status()
    run_cli("edit", "add-instrument", "--patch", patch.json()["id"], "--channel", 1, "--binding-id", "keys")
    listing = ("edit", "automation", "list", "--instrument", "keys")
    definition = next(item for item in run_cli(*listing)["controllers"] if item["node_id"] == "setting")
    assert definition["ownedLaneIds"] == []
    mapping = {"instrumentId": "keys", "mappings": {"setting": 4}}
    edit("automation map", mapping, offline=False)
    span = {"instrumentId": "keys", "start": 0, "length": "8b"}
    result = edit("automation generate", span, offline=False)
    assert result["created"] == 1 and edit("automation generate", span)["reused"] == 1
    [lane] = arrangement(draft)["lanes"]
    definition = next(item for item in run_cli(*listing)["controllers"] if item["node_id"] == "setting")
    assert definition["ownedLaneIds"] == [lane["id"]] and definition["midiCC"] == 4
    curve = {"laneId": lane["id"], "definitionId": lane["definitions"][0]["id"], "duration": "3b"}
    edit("automation curve", curve, offline=False)
    edit("automation reconcile", {}, offline=False)
    [updated] = arrangement(draft)["lanes"]
    assert updated["definitions"][0]["payload"]["curveDurationTicks"] == 3 * QUARTER
    assert updated["clips"][0]["length"] == 8 * QUARTER


def test_score_adapter_keeps_drum_row_links_local_to_each_handoff(edit, draft):
    score = {"version": 2, "tracks": [{"type": "drummer", "groove": "backbeat", "name": "Drums"}]}
    for take in ("verse", "chorus"):
        edit("adapt-score", score, "--id", take)
    config = cli.load_edit_session(draft)["config"]
    tracks = {row["id"]: row for row in config["sequencer"]["drummerTracks"]}
    assert len(tracks) == 2
    used = set()
    for lane in model(config)["lanes"]:
        expected = {row["id"] for row in tracks[lane["id"]]["rows"]}
        assert expected and used.isdisjoint(expected)
        used.update(expected)
        [pattern] = lane["definitions"]
        assert {row["rowId"] for row in pattern["payload"]["rows"]} == expected
        assert lane["clips"][0]["children"][0]["definitionId"] == pattern["id"]
