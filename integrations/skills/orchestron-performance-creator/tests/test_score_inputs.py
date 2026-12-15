"""The requested score, the draft and the emitted loops must describe the same music."""
import json

import pytest

from orchestron.cli import orchestron_cli as cli


def apply(tmp_path, run_cli, draft, track, *, tempo=120, error=None):
    source = tmp_path / "music.json"
    source.write_text(json.dumps({"version": 2, "tempo": tempo, "tracks": [
        {"type": "drummer"}, track,
    ]}))
    cli.save_edit_session(draft, {"config": cli.empty_performance_config(), "dirty": False})
    before = draft.read_bytes()
    result = run_cli("edit", "apply-score", source, error=error)
    if error:
        assert draft.read_bytes() == before
        return result
    return cli.load_edit_session(draft)["config"]


NOTES = {"type": "melodic", "steps": "s0=C4/1s"}


@pytest.mark.parametrize(("item", "error"), [
    ({"type": "pad", "padIndex": 1.9}, "invalid_number"),
    ({"type": "pad", "pad": 1, "padIndex": 7}, "invalid_pad_loop_item"),
    ({"type": "pause", "beats": 4.5}, "invalid_number"),
    ({"type": "pause", "beats": 4, "length": 2}, "invalid_pad_loop_item"),
    ({"type": "group", "group_id": "A"}, "unknown_pad_loop_group"),
    ({"type": "super", "id": "II"}, "unknown_pad_loop_super_group"),
    ("group:A", "unknown_pad_loop_group"),
    ("super:II", "unknown_pad_loop_super_group"),
    ("pause:3", "invalid_pad_loop_pause"),
    ("beat:4", "invalid_pad_loop_item"),
])
def test_bad_references_leave_both_tracks_unapplied(tmp_path, run_cli, draft, item, error):
    apply(tmp_path, run_cli, draft, {**NOTES, "pad_loop": [item]}, error=error)


@pytest.mark.parametrize(("track", "error"), [
    ({**NOTES, "channel": 17}, "number_out_of_range"),
    ({**NOTES, "velocity": 12.5}, "invalid_number"),
    ({**NOTES, "enabled": "sometimes"}, "invalid_boolean"),
    ({**NOTES, "length_beats": True}, "invalid_number"),
    ({**NOTES, "pads": [{"pad": 1, "length_beats": 17, "events": []}]}, "number_out_of_range"),
    ({"type": "controller", "cc": 128}, "number_out_of_range"),
    ({"type": "drummer", "channel": -1}, "number_out_of_range"),
    ({"type": "arpeggiator", "input_channel": 2.5}, "invalid_number"),
])
def test_supplied_score_values_are_not_silently_replaced(tmp_path, run_cli, draft, track, error):
    apply(tmp_path, run_cli, draft, track, error=error)


@pytest.mark.parametrize("tempo", [29, 301, False, 120.75])
def test_bad_tempo_does_not_change_the_draft(tmp_path, run_cli, draft, tempo):
    apply(tmp_path, run_cli, draft, NOTES, tempo=tempo,
          error="invalid_number" if type(tempo) is not int else "number_out_of_range")


def test_loop_tokens_and_structured_items_agree_in_the_request(tmp_path, run_cli, draft):
    from backend.app.models.session import SessionSequencerConfigRequest

    pattern = {
        "groups": {"I": [{"type": "pad", "pad": 2}, {"type": "pause", "lengthBeats": 32}]},
        "super_groups": {"I": [{"type": "group", "groupId": "I"}, {"type": "pad", "pad_index": 7}]},
        "root": [{"type": "super", "superGroupId": "I"}, {"type": "pad", "padIndex": 0}, "P4", "group:I"],
    }
    config = apply(tmp_path, run_cli, draft, {**NOTES, "pad_loop": pattern, "enabled": "false"})
    run_cli("edit", "add-melodic", "--channel", 2, "--steps", "s0=C4/1s",
            "--pad-loop-group", "I=pad:2 rest:32", "--pad-loop-super-group", "I=group:I 8",
            "--pad-loop", "super:I 1 pause:4 g:I")
    updated = cli.load_edit_session(draft)["config"]
    first, second = updated["sequencer"]["tracks"]
    assert first["padLoopPattern"] == second["padLoopPattern"]
    assert config["sequencer"]["tracks"][0] == first
    actual = SessionSequencerConfigRequest.model_validate(cli.build_runtime_config(updated))
    assert actual.tracks[0].enabled is False
    assert actual.tracks[1].enabled is True
    for track in actual.tracks[:2]:
        assert track.pad_loop_sequence == [1, -32, 7, 0, -4, 1, -32]


@pytest.mark.parametrize(("suffix", "text"), [
    (".json", '{"tracks":[{"type":"drummer","channel":1,"channel":2}]}'),
    (".yaml", "tracks:\n  - type: drummer\n    channel: 1\n    channel: 2"),
    (".yaml", "tracks: ["),
    (".json", '{"tracks":['),
])
def test_duplicate_or_malformed_score_does_not_replace_a_draft(tmp_path, run_cli, draft, suffix, text):
    source = tmp_path / ("bad" + suffix)
    source.write_text(text)
    cli.save_edit_session(draft, {"config": cli.empty_performance_config(), "dirty": True})
    before = draft.read_bytes()
    run_cli("edit", "apply-score", source, error="invalid_score_spec")
    assert draft.read_bytes() == before
