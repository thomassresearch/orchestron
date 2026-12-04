import copy
import json
from pathlib import Path
import pytest
from orchestron.cli import orchestron_cli as cli


def test_clip_score_more_than_eight_definitions_survives_cli_round_trip():
    root = Path(__file__).resolve().parents[4]
    track = json.loads((root / "backend/tests/fixtures/sequencers/score.json").read_text())["authored"]
    config = cli.empty_performance_config()
    config["version"] = 23
    config["sequencer"]["scoreTracks"] = [track]
    definitions = [{"id": f"p{i}", "kind": "pattern", "source": "score", "revision": 0, "name": f"Score {i}", "payload": copy.deepcopy(track["pads"][0])} for i in range(12)]
    model = {"version": 1, "revision": 0, "end": 40320, "lanes": [{"id": track["id"], "source": "score", "cycleTicks": None, "definitions": definitions,
        "clips": [{"id": "c", "name": "Cut", "start": 0, "offset": 10080, "length": 20160, "mode": "once", "children": [{"id": "use", "definitionId": "p11"}]}]}]}
    config["sequencer"]["clipArrangement"] = model
    restored = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert restored["version"] == 23
    assert restored["sequencer"]["clipArrangement"] == model
    wire = cli.build_runtime_config(restored)
    assert len(wire["score_tracks"][0]["pads"]) == 12
    assert wire["score_tracks"][0]["clip_schedule"]["clips"][0]["content"][0]["pad"] == 11
    assert wire["playback_end_step"] == 16
    assert restored["sequencer"]["clipArrangement"] == model


def test_legacy_cli_pad_edit_cannot_write_clip_shadow_data(monkeypatch):
    import pytest
    from types import SimpleNamespace
    config = {"version": 23, "sequencer": {"clipArrangement": {"version": 1}, "tracks": [{"id": "lead", "pads": []}]}}
    monkeypatch.setattr(cli, "load_edit_session", lambda _: {"config": copy.deepcopy(config)})
    writes = []
    monkeypatch.setattr(cli, "save_edit_session", lambda *args: writes.append(args))
    with pytest.raises(cli.OrchestronCliError, match="Legacy pad commands"):
        cli.update_session_config(SimpleNamespace(session_file=None), lambda current: current["sequencer"]["tracks"][0].update(pads=[{"lengthBeats": 4}]))
    assert writes == []


def test_instrument_automation_round_trip_and_runtime_projection():
    from orchestron.clip_arrangement import project_clips
    root = Path(__file__).resolve().parents[4]
    config = json.loads((root / "backend/tests/fixtures/sequencers/instrument_automation_performance.json").read_text())
    normalized = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert normalized["version"] == 24
    assert normalized["sequencer"]["clipArrangement"] == config["sequencer"]["clipArrangement"]
    runtime = cli.build_runtime_config(normalized)
    track = runtime["controller_tracks"][0]
    assert track["enabled"] is False  # Missing owner is preserved but cannot broadcast.
    assert track["automation_target"] == {"instrument_id": "one", "controller_node_ids": ["setting"]}
    assert track["pads"][0]["curve_duration_ticks"] == 512 * 20160
    assert track["clip_schedule"]["clips"][0]["content"][0]["length"] == 512 * 20160
    config["instruments"] = [{"id": "one", "patchId": "test", "midiChannel": 7, "performanceControllerMidiCCs": {"setting": 24}}]
    projected, _, _ = project_clips(config)
    assert projected["sequencer"]["controllerSequencers"][0]["targetChannels"] == [7]
    assert projected["sequencer"]["controllerSequencers"][0]["controllerNumber"] == 24


def test_transposition_round_trip_shared_wire_fixture_and_validation():
    import pytest
    from orchestron.clip_arrangement import project_clips
    root = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/clip_transposition"
    config = json.loads((root / "performance.json").read_text())
    normalized = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert normalized["version"] == 25
    assert normalized["sequencer"]["clipArrangement"] == config["sequencer"]["clipArrangement"]
    _, schedules, _ = project_clips(normalized)
    assert schedules["transpose-score"] == json.loads((root / "schedule.json").read_text())
    wire = cli.build_runtime_config(normalized)
    assert wire["score_tracks"][0]["clip_schedule"] == schedules["transpose-score"]
    for bad in [True, 1.5, -128, 128]:
        malformed = copy.deepcopy(config)
        malformed["sequencer"]["clipArrangement"]["lanes"][0]["transposeProfiles"][0]["plan"]["base"]["diatonicSteps"] = bad
        with pytest.raises(ValueError):
            project_clips(malformed)


def test_grouped_repetitions_keep_v26_and_project_fixed_indices():
    import pytest
    from orchestron.clip_arrangement import project_clips
    root = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/clip_transposition"
    fixture = json.loads((root / "repetition_grouping.json").read_text())
    config = fixture["after"]
    normalized = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert normalized["version"] == 26
    assert normalized["sequencer"]["clipArrangement"] == config["sequencer"]["clipArrangement"]
    _, schedules, _ = project_clips(normalized)
    assert schedules["transpose-score"] == fixture["afterSchedule"]
    assert cli.build_runtime_config(normalized)["score_tracks"][0]["clip_schedule"] == fixture["afterSchedule"]
    for invalid in [True, -1, 1.5, 40320000001]:
        bad = copy.deepcopy(config)
        bad["sequencer"]["clipArrangement"]["lanes"][0]["clips"][0]["children"][0]["repeatIndex"] = invalid
        with pytest.raises(ValueError, match="repetition index"):
            project_clips(bad)


def test_adjacent_cuts_compile_to_original_schedule_for_export_and_live_playback():
    from orchestron.clip_arrangement import project_clips
    root = Path(__file__).resolve().parents[4]
    config = json.loads((root / "backend/tests/fixtures/clip_transposition/repetition_grouping.json").read_text())["before"]
    _, before, _ = project_clips(config)
    config["version"] = 28
    model = config["sequencer"]["clipArrangement"]
    model["version"] = 5
    lane = model["lanes"][0]
    left = lane["clips"][0]
    right = copy.deepcopy(left)
    left["continuityId"] = right["continuityId"] = left["id"]
    delta = 10080
    right.update(id="cut-right", start=left["start"] + delta, offset=left["offset"] + delta, length=left["length"] - delta)
    left["length"] = delta
    names = {item["id"]: "right-" + item["id"] for item in right["children"]}
    for item in right["children"]:
        item["id"] = names[item["id"]]
    for plan in right.get("transposePlacements", []):
        plan["path"][0] = names[plan["path"][0]]
    lane["clips"].append(right)
    restored = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert restored["version"] == 28
    _, after, _ = project_clips(restored)
    assert after == before
    right["start"] += 1
    model["end"] += 1
    _, moved, _ = project_clips(config)
    assert len(moved[lane["id"]]["clips"]) == len(before[lane["id"]]["clips"]) + 1


def test_joined_bass_variation_exports_its_own_repeat_start():
    root = Path(__file__).resolve().parents[4]
    config = json.loads((root / "backend/tests/fixtures/clips/joined_bass_ending.json").read_text())
    config["version"] = 30
    model = config["sequencer"]["clipArrangement"]
    model["version"] = 6
    model["lanes"][0]["clips"][1]["children"][1]["mode"] = "loop"
    restored = cli.normalize_performance_config(copy.deepcopy(config), [])
    assert restored["version"] == 30
    earlier, ending, chorus = cli.build_runtime_config(restored)["score_tracks"][0]["clip_schedule"]["clips"]
    assert "loop_start" not in earlier
    assert ending["mode"] == "loop" and ending["loop_start"] == 8 * 20160
    assert [s["pad"] for s in ending["content"]] == [0, None, 1]
    assert chorus["start"] == 64 * 20160
    from orchestron.song_inspect import inspect
    window = inspect(restored, view="window", lane_id="bass", clip_id="ending", start=60*20160, end=64*20160)
    assert [(r["start"], r["definitionId"]) for r in window["items"]] == [(60*20160, "variation")]
    from orchestron.song_transpose import contributions, edit
    repeated = window["items"][0]["target"]
    assert repeated["loopIteration"] == 1
    edit(restored, {"target": repeated, "scope": "loop", "offset": {"diatonicSteps": 0, "chromaticSemitones": 5}})
    target = {k: v for k, v in repeated.items() if k not in ("revision", "fingerprint")}
    assert contributions(restored, target)["effective"]["chromaticSemitones"] == 5
    assert contributions(restored, {**target, "loopIteration": 0})["effective"]["chromaticSemitones"] == 0
    wire = cli.build_runtime_config(restored)["score_tracks"][0]["clip_schedule"]
    assert wire["clips"][1]["loop_transpose_by_iteration"]
    refs = wire["clips"][1]["content"][-1]["transpose_refs"]
    assert any(wire["transpose_plans"][i]["repetitions"] == [{"index": 1, "offset": {"diatonicSteps": 0, "chromaticSemitones": 5}}] for i in refs)


@pytest.mark.parametrize("overlap", [False, True])
def test_clip_groups_survive_normalization_and_do_not_change_runtime_music(overlap):
    from orchestron.cli.song_commands import dispatch
    from orchestron.clip_arrangement import project_clips
    from orchestron.song_model import validate
    from orchestron.song_structure import edit_time
    root = Path(__file__).resolve().parents[4]
    config = json.loads((root / "backend/tests/fixtures/sequencers/instrument_automation_performance.json").read_text())
    model = config["sequencer"]["clipArrangement"]
    lane = model["lanes"][0]
    original = lane["clips"][0]
    duplicate = {**copy.deepcopy(original), "id": "second-window", "start": original["start"] + original["length"]}
    for i, child in enumerate(duplicate["children"]):
        child["id"] = f"copied-use-{i}"
    lane["clips"].append(duplicate)
    model["end"] = max(model["end"], duplicate["start"] + duplicate["length"])
    config["version"], model["version"] = 32, 8
    music = project_clips(config)
    model["clipGroups"] = [{"id": "both", "label": "Clip Group", "memberIds": [original["id"], duplicate["id"]]}]
    if overlap:
        config["version"], model["version"] = 33, 9
        model["clipGroups"].append({**model["clipGroups"][0], "id": "shared", "label": "Accent"})
    restored = cli.normalize_performance_config(copy.deepcopy(config), [])
    validate(restored)
    assert restored["version"] == config["version"]
    assert restored["sequencer"]["clipArrangement"] == model
    assert project_clips(config)[1:] == music[1:]
    assert project_clips(config)[0]["sequencer"] == music[0]["sequencer"]
    dispatch(restored, {}, {"op": "clips.remove", "laneId": lane["id"], "id": duplicate["id"]})
    assert "clipGroups" not in restored["sequencer"]["clipArrangement"]
    validate(restored)
    edit_time(config, [lane["id"]], original["start"] + 1, 2, "insert")
    assert set(model["clipGroups"][0]["memberIds"]) == {clip["id"] for clip in lane["clips"]}
    assert len(model["clipGroups"][0]["memberIds"]) == 3
    validate(config)
    edit_time(config, [lane["id"]], original["start"], original["length"] + 2, "close")
    assert "clipGroups" not in model
    assert model["version"] == 2
    validate(config)


def test_muted_container_projects_silence_without_changing_source_duration():
    from orchestron.clip_arrangement import project_clips
    root = Path(__file__).resolve().parents[4] / "backend/tests/fixtures/clip_transposition"
    config = json.loads((root / "performance.json").read_text())
    lane = config["sequencer"]["clipArrangement"]["lanes"][0]
    original = project_clips(config)[1][lane["id"]]["clips"][0]["content"]
    config["version"] = 36
    config["sequencer"]["clipArrangement"]["version"] = 12
    for item in lane["clips"][0]["children"]:
        if "definitionId" in item:
            item["muted"] = True
    normalized = cli.normalize_performance_config(config, [])
    content = project_clips(normalized)[1][lane["id"]]["clips"][0]["content"]
    assert content == [{"pad": None, "length": span["length"], "transpose_refs": []} for span in original]
