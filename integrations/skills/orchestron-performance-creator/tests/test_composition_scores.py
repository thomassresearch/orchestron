from __future__ import annotations

import copy
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from orchestron.cli import orchestron_cli as cli  # noqa: E402


def score():
    return {"version": 2, "tempo": 108, "key": "D", "mode": "dorian", "tracks": [{
        "type": "melodic", "channel": 1, "velocity": 90, "length_beats": 6,
        "timing": {"meter_numerator": 6, "meter_denominator": 8, "steps_per_beat": 3},
        "pads": [{"pad": 1, "events": [
            {"root": "D4", "at_step": 0, "duration_steps": 3, "velocity": 54},
            {"root": "F4", "at_step": 4, "duration_steps": 2, "velocity": 115},
        ]}, {"pad": 2, "events": []}], "pad_loop": {"repeat": False, "root": [1, 2, 1]},
    }]}


def test_expressive_score_preserves_timing_dynamics_rests_and_runtime():
    config = cli.empty_performance_config()
    created = cli.apply_score_spec_to_config(config, score())
    track = created[0]
    assert track["stepCount"] == 18
    assert track["timing"]["meterDenominator"] == 8
    assert config["sequencer"]["timing"]["meterDenominator"] == 4
    steps = track["pads"][0]["steps"]
    assert steps[0]["velocity"] == 54 and steps[4]["velocity"] == 115
    assert steps[1]["hold"] and steps[2]["hold"] and not steps[3]["hold"]
    cli.normalize_performance_config(config, [])
    runtime = cli.build_runtime_config(json.loads(json.dumps(config)))
    exported = runtime["tracks"][0]
    assert exported["timing"]["steps_per_beat"] == 3
    assert exported["timing"]["beat_unit"] == "meter"
    assert exported["pads"][0]["steps"][4]["velocity"] == 115
    assert exported["pad_loop_sequence"] == [0, 1, 0]
    assert not exported["pad_loop_repeat"]


def test_progression_velocity_and_legacy_score_defaults():
    config = cli.empty_performance_config()
    track = cli.apply_score_spec_to_config(config, {"tracks": [{"type": "melodic", "velocity": 93,
        "progression": [{"roman": "i", "at_step": 0, "duration_steps": 2, "velocity": 61},
                        {"roman": "iv", "at_step": 4, "duration_steps": 2}]}]})[0]
    assert track["pads"][0]["steps"][0]["velocity"] == 61
    assert track["pads"][0]["steps"][4]["velocity"] == 93
    assert track["timing"]["stepsPerBeat"] == 4


@pytest.mark.parametrize("mutation", [
    lambda s: s.update(version=3),
    lambda s: s["tracks"][0]["timing"].update(steps_per_beat=5),
    lambda s: s["tracks"][0]["timing"].update(steps_per_beat=True),
    lambda s: s["tracks"][0]["timing"].update(tempo=80),
    lambda s: s["tracks"][0]["timing"].update(beat_rate_numerator=7, beat_rate_denominator=5),
    lambda s: s["tracks"][0]["pads"][0]["events"][0].update(velocity=0),
    lambda s: s["tracks"][0]["pads"][0]["events"][0].update(velocity="60"),
    lambda s: s["tracks"][0]["pads"][0]["events"][0].update(at_step=.5),
    lambda s: s["tracks"][0]["pads"][0]["events"][0].update(duration_steps=19),
    lambda s: s["tracks"][0]["pads"][0]["events"][1].update(at_step=0),
    lambda s: s["tracks"][0]["pads"][0]["events"][1].update(at_step=2),
    lambda s: s["tracks"][0]["pads"][0]["events"][0].update(pitches=[62, 65]),
    lambda s: s["tracks"][0]["pads"][0].update(timing={"steps_per_beat": 4}),
    lambda s: s["tracks"][0]["pads"][0].update(steps="s0=C4"),
])
def test_rejected_scores_leave_config_and_staged_file_unchanged(mutation, tmp_path, capsys):
    config = cli.empty_performance_config()
    before = copy.deepcopy(config)
    invalid = score()
    mutation(invalid)
    with pytest.raises(cli.OrchestronCliError):
        cli.apply_score_spec_to_config(config, invalid)
    assert config == before
    path, spec = tmp_path / "edit.json", tmp_path / "score.json"
    cli.save_edit_session(path, {"config": config, "dirty": False})
    saved = path.read_bytes()
    spec.write_text(json.dumps(invalid))
    assert cli.main(["--json", "--session-file", str(path), "edit", "apply-score", str(spec)]) == 1
    assert json.loads(capsys.readouterr().err)["ok"] is False
    assert path.read_bytes() == saved


@pytest.mark.parametrize("kind", ["drummer", "controller"])
def test_local_timing_is_independent_for_other_sequencer_types(kind):
    config = cli.empty_performance_config()
    track = cli.apply_score_spec_to_config(config, {"tracks": [{"type": kind, "length_beats": 3,
        "timing": {"meter_numerator": 3, "steps_per_beat": 6, "beat_rate_numerator": 3, "beat_rate_denominator": 2}}]})[0]
    assert track["pads"][0]["stepCount"] == 18
    assert track["timing"]["beatRateNumerator"] == 3
    assert config["sequencer"]["timing"]["beatRateNumerator"] == 1


@pytest.mark.parametrize("count", [9, 14, 16])
@pytest.mark.parametrize("kind,key", [
    ("melodic", "tracks"),
    ("drummer", "drummerTracks"),
    ("controller", "controllerSequencers"),
])
def test_many_sequencers_survive_skill_load_and_runtime_round_trip(count, kind, key, tmp_path):
    config = cli.empty_performance_config()
    specs = []
    for index in range(count):
        spec = {"type": kind, "channel": index + 1, "name": f"Part {index + 1}"}
        if kind == "melodic":
            spec["events"] = [{"root": "Gb4", "at_step": 0, "duration_steps": 2, "velocity": 70 + index}]
        specs.append(spec)
    cli.apply_score_spec_to_config(config, {"version": 2, "tracks": specs})
    cli.normalize_performance_config(config, [])
    runtime_before = cli.build_runtime_config(config)

    path = tmp_path / "edit-session.json"
    cli.save_edit_session(path, {"config": config, "dirty": False})
    loaded = cli.load_edit_session(path)["config"]
    cli.normalize_performance_config(loaded, [])

    assert len(loaded["sequencer"][key]) == count
    assert loaded["sequencer"][key] == config["sequencer"][key]
    assert cli.build_runtime_config(loaded) == runtime_before


@pytest.mark.parametrize("version", [1, 2])
def test_expression_uses_the_same_cursor_as_the_generated_progression(version):
    spec = {"version": version, "tracks": [{"length_beats": 6, "pads": [
        {"pad": 2, "length_beats": 3, "progression": [
            "i", {"roman": "IV", "velocity": 74, "timing_offset_percent": -8, "strum_direction": "down"},
            {"roman": "V", "at_step": 7, "duration_steps": 2},
            {"roman": "i", "velocity": 84, "timing_offset_percent": 13, "strum_spread_percent": 21},
        ]},
    ]}]}
    config = cli.empty_performance_config()
    [track] = cli.apply_score_spec_to_config(config, spec)
    steps = track["pads"][1]["steps"]
    assert (steps[3]["velocity"], steps[3]["timingOffsetPercent"], steps[3]["strumDirection"]) == (74, -8, "down")
    assert (steps[9]["velocity"], steps[9]["timingOffsetPercent"], steps[9]["strumSpreadPercent"]) == (84, 13, 21)
    assert steps[4]["hold"] and steps[8]["hold"]


@pytest.mark.parametrize(("name", "value", "error"), [
    ("velocity", 63, "unused_event_velocity"),
    ("timing_offset_percent", -8, "unused_event_timing"),
    ("strum_direction", "down", "unused_event_strum"),
])
def test_unused_expression_in_a_shadowed_progression_is_atomic(name, value, error):
    spec = {"version": 2, "tracks": [{"events": [{"root": "C4"}], "progression": [{"roman": "i", name: value}]}]}
    config = cli.empty_performance_config()
    before = copy.deepcopy(config)
    with pytest.raises(cli.OrchestronCliError) as caught:
        cli.apply_score_spec_to_config(config, spec)
    assert caught.value.code == error and caught.value.path == "tracks[0].progression[0]"
    assert config == before
