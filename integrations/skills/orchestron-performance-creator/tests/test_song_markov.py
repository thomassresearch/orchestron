import json
import subprocess

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.song_authoring import put_lane, put_definition
from orchestron.song_model import empty_clip_config, lane_for, QUARTER


def prepare(draft, source="sequencer"):
    config = empty_clip_config()
    put_lane(config, {"id": "lane", "source": source, "channel": 1})
    put_definition(config, "lane", {"id": "start", "music": {"lengthBeats": 4}})
    base = lane_for(config, "lane")["definitions"][0]["payload"]
    if source == "score":
        base["notes"] = [{"id": "retained", "pitch": 48, "velocity": 90,
                          "startTicks": 3 * QUARTER, "durationTicks": 2 * QUARTER}]
    if source == "sequencer":
        base["steps"][20]["note"] = 88
    cli.save_edit_session(draft, {"config": config, "editRevision": 1, "name": "Take"})
    return base


def bank_file(tmp_path, drum=False, length="1/16"):
    keys = ['hit:rest', 'hit:["drum-row-1","drum-row-2"]'] if drum else ["rest", "64", "60"]
    # Deliberately reverse pitch order and disable rest. Each step must alternate.
    rows = [[0, 100], [0, 100], [0, 100]] if drum else [[0, 0, 100], [0, 0, 100], [0, 100, 0], [0, 0, 100]]
    melody = {"name": "Tune", "keys": keys, "off": [keys[0]], "rows": rows, "activity": [100] * len(keys)}
    duration = {"name": "Beat", "keys": ["time:" + length], "off": [], "rows": [[100], [100]]}
    path = tmp_path / "banks.json"
    path.write_text(json.dumps({"melody": [melody] + [None] * 9, "duration": [None] * 9 + [duration]}))
    return path


def patterns(draft):
    return lane_for(cli.load_edit_session(draft)["config"], "lane")["definitions"]


TAKE = ("edit", "markov", "generate", "--lane", "lane", "--base", "start", "--id", "take",
        "--melody", "1", "--duration", "10", "--seed", "23")


@pytest.mark.parametrize("source", ["sequencer", "score", "drummer"])
def test_generate_preview_undo_and_redo_with_real_solver(tmp_path, draft, run_cli, source):
    original = prepare(draft, source)
    banks = bank_file(tmp_path, source == "drummer", "1/32" if source == "score" else "1/16")
    run_cli("edit", "markov", "import", "--file", banks, "--expected-revision", "1")
    before = draft.read_bytes()
    args = (*TAKE, "--pitch-steps", 8, "--rhythm-steps", 4, "--expected-revision", 2)
    preview = run_cli(*args, "--dry-run")
    assert preview["state"]["stage"] == "preview" and draft.read_bytes() == before
    saved = run_cli(*args)
    assert saved["state"]["fingerprint"] == preview["state"]["fingerprint"]
    assert saved["created"] and not saved["placed"] and saved["seed"] == 23
    base, take = patterns(draft)
    assert base["payload"] == original
    data = take["payload"]
    if source == "drummer":
        assert all(all(s["active"] for s in r["steps"][:16]) for r in data["rows"][:2])
        assert data["rows"][2:] == original["rows"][2:]
    elif source == "score":
        assert [n["pitch"] for n in data["notes"][:-1]] == [60, 64] * 16
        assert data["notes"][-1] == {**original["notes"][0], "startTicks": 4 * QUARTER, "durationTicks": QUARTER}
    else:
        assert [s["note"] for s in data["steps"][:16]] == [60, 64] * 8
        assert data["steps"][20]["note"] == 88
    run_cli(*TAKE, error="conflict")
    run_cli("edit", "undo")
    assert patterns(draft) == [base]
    run_cli("edit", "redo")
    assert patterns(draft) == [base, take]


def test_banks_round_trip_and_revision_guards_include_legacy(tmp_path, draft, run_cli):
    cli.save_edit_session(draft, {"config": cli.empty_performance_config(tempo=128)})
    path = bank_file(tmp_path)
    path2 = tmp_path / "export.json"
    load = ("edit", "markov", "import", "--file", path)
    save = ("edit", "markov", "export", "--output", path2)
    assert run_cli(*load, "--dry-run")["wouldChange"]
    assert run_cli(*load, "--expected-revision", 0)["occupied"] == {"duration": 1, "melody": 1}
    assert not run_cli(*load)["stateChanged"]
    before = draft.read_bytes()
    run_cli(*save)
    run_cli(*save, error="output_exists")
    assert json.loads(path2.read_text()) == json.loads(path.read_text())
    bank_file(tmp_path, True)
    run_cli(*load, error="conflict")
    run_cli(*load, "--replace", "--expected-revision", 0, error="conflict")
    path.write_text("{}")
    run_cli(*load, error="invalid_input")
    assert draft.read_bytes() == before
    bank_file(tmp_path, True)
    assert run_cli(*load, "--replace")["editRevision"] == 2


def test_bad_grid_wrong_bank_bad_cycle_and_missing_solver_never_write(tmp_path, draft, run_cli, monkeypatch):
    prepare(draft)
    for drum, length in [(False, "1/32"), (True, "1/16"), (False, "3/16"), (False, "1/16")]:
        run_cli("edit", "markov", "import", "--file", bank_file(tmp_path, drum, length), "--replace")
        before = draft.read_bytes()
        if length == "3/16":
            run_cli(*TAKE, error="generation_failed")
        elif length == "1/16" and not drum:
            run_cli(*TAKE, "--melody", 5, error="invalid_song")
            monkeypatch.setattr(subprocess, "run", lambda *a, **kw: (_ for _ in ()).throw(FileNotFoundError()))
            run_cli(*TAKE, error="solver_unavailable")
        else:
            run_cli(*TAKE, error="invalid_song")
        assert before == draft.read_bytes()
