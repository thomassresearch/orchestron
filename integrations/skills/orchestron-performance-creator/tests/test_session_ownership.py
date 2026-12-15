import json
from pathlib import Path

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.song_authoring import put_lane, put_definition, put_clip
from orchestron.song_model import empty_clip_config
from orchestron.song_session import session_lock


def test_begin_preserves_staged_music_and_offers_a_recovery_copy(run_cli, draft):
    begin = ("edit", "begin", "--new", "--arranger", "clips", "--offline", "--name")
    run_cli(*begin, "First")
    session = cli.load_edit_session(draft)
    put_lane(session["config"], {"id": "music", "source": "controller", "channel": 1})
    session["attachedSessionId"] = "old"
    cli.save_edit_session(draft, session)
    before = draft.read_bytes()
    conflict = run_cli(*begin, "Second", error="edit_session_in_use")
    assert conflict["previousName"] == "First" and conflict["retainedRuntimeId"] == "old"
    run_cli("edit", "inspect", url="http://second/api", error="edit_session_server")
    run_cli(*begin, "Other", session=draft.with_name("another.json"))
    with session_lock(draft):
        run_cli(*begin, "Second", "--replace", error="session_busy")
    assert draft.read_bytes() == before
    result = run_cli(*begin, "Second", "--replace")
    assert Path(result["recoveryFile"]).read_bytes() == before
    assert result["retainedRuntimeId"] == "old"
    assert cli.load_edit_session(draft)["name"] == "Second"


def test_clean_draft_is_reusable_and_bad_bytes_are_recoverable(run_cli, draft):
    begin = ("edit", "begin", "--new", "--offline", "--name", "Second")
    draft.write_text(json.dumps({"config": {}, "dirty": False, "name": "Saved"}))
    run_cli(*begin)
    draft.write_bytes(b"{bad\xff")
    run_cli(*begin, error="edit_session_invalid")
    assert draft.read_bytes() == b"{bad\xff"
    result = run_cli(*begin, "--replace")
    assert Path(result["recoveryFile"]).read_bytes() == b"{bad\xff"


def test_failed_replacement_does_not_move_draft(library, run_cli, draft):
    run_cli("edit", "begin", "--offline", "--new", "--name", "Keep")
    original = draft.read_bytes()
    run_cli("edit", "begin", "--replace", "--performance", "Absent", error="performance_not_found")
    assert draft.read_bytes() == original
    assert not list(draft.parent.glob("*.recovery-*.json"))


def test_abort_and_detach_never_delete_an_external_runtime(run_cli, draft, monkeypatch):
    def refuse(*_args, **_kwargs):
        pytest.fail("Unowned sessions must never be touched")
    monkeypatch.setattr(cli.ApiClient, "delete", refuse)
    cli.save_edit_session(draft, {"config": {}, "runtimeOwnedByCli": False, "attachedSessionId": "browser"})
    for command in ("detach-runtime", "abort"):
        run_cli("edit", command, "--delete-runtime", error="runtime_session_not_owned")
        assert cli.load_edit_session(draft)["attachedSessionId"] == "browser"
    assert run_cli("edit", "abort")["retainedRuntimeId"] == "browser"
    assert not draft.exists()


@pytest.mark.parametrize("source", ["sequencer", "controller", "arpeggiator"])
def test_empty_runtime_push_and_cleanup(library, run_cli, draft, source, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture
    patch = library.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json")).json()
    config = empty_clip_config()
    config["instruments"] = [{"id": "voice", "patchId": patch["id"], "patchName": patch["name"], "midiChannel": 1}]
    cli.normalize_performance_config(config, library.get("/api/patches").json())
    put_lane(config, {"id": "music", "source": source, "channel": 1})
    put_definition(config, "music", {"id": "phrase", "music": {"lengthBeats": 4}})
    put_clip(config, "music", {"id": "first", "children": ["phrase"], "repeat": 4})
    cli.save_edit_session(draft, {"name": "Song", "config": config, "dirty": True, "editRevision": 0})
    before = library.get("/api/sessions").json()
    def reject_write(*_):
        raise OSError("Disk full")

    original = draft.read_bytes()
    with monkeypatch.context() as local:
        local.setattr(cli, "save_edit_session", reject_write)
        run_cli("edit", "create-runtime", "--start", error="io_error")
        assert draft.read_bytes() == original
        assert library.get("/api/sessions").json() == before
    result = run_cli("edit", "create-runtime", "--start")
    with monkeypatch.context() as local:
        local.setattr(cli, "save_edit_session", reject_write)
        attached = draft.read_bytes()
        run_cli("edit", "rebuild-runtime", error="io_error")
        assert draft.read_bytes() == attached
        assert len(library.get("/api/sessions").json()) == len(before) + 1
    session = result["sessionId"]
    path = "/api/sessions/" + session
    runtime = library.get(path + "/sequencer/config").json()
    assert runtime["generation"] == cli.load_edit_session(draft)["runtimeGeneration"]
    current_mixer = library.get(path + "/mixer").json()
    run_cli("edit", "lanes", "remove", "--lane", "music")
    run_cli("edit", "push-runtime", error="runtime_clear_required")
    assert library.get(path + "/sequencer/config").json() == runtime
    assert library.get(path + "/mixer").json() == current_mixer
    assert run_cli("edit", "create-runtime", error="runtime_already_attached")["retainedRuntimeId"] == session
    assert library.get(path).json()["state"] == "running"
    removed = run_cli("edit", "detach-runtime", "--delete-runtime")
    assert removed["deletedRuntimeId"] == session
    assert draft.exists() and library.get("/api/sessions").json() == before
    rack = run_cli("edit", "create-runtime")
    assert not rack["sequencerConfigured"]
    assert run_cli("edit", "abort", "--delete-runtime")["deletedRuntimeId"] == rack["sessionId"]
    assert not draft.exists() and library.get("/api/sessions").json() == before


def test_arp_inputs_are_unique_and_never_targeted():
    from orchestron.song_model import validate, SongError

    config = empty_clip_config()
    for key in ("a", "b"):
        put_lane(config, {"id": key, "source": "arpeggiator", "channel": 1})
    arps = config["sequencer"]["arpeggiators"]
    assert [arp["inputChannel"] for arp in arps] == [2, 3]
    validate(config)
    for bad, message in ((1, "cannot target"), (2, "must be unique")):
        arps[1]["inputChannel"] = bad
        with pytest.raises(SongError, match=message):
            validate(config)
        legacy = config["sequencer"].pop("clipArrangement")
        with pytest.raises(SongError, match=message):
            cli.build_runtime_config(config)
        config["sequencer"]["clipArrangement"] = legacy


@pytest.mark.parametrize("clips", [False, True])
@pytest.mark.parametrize(("field", "overrides"), [
    ("performanceControllerValues", {"removed": .3}),
    ("performanceControllerValues", {"setting": 2}),
    ("performanceControllerMidiCCs", {"removed": 5}),
])
def test_validate_preserves_broken_assignments_and_reports_instance_and_node(
    library, run_cli, draft, clips, field, overrides,
):
    from backend.tests.csound_test_support import load_patch_fixture
    patch = library.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json")).json()
    config = empty_clip_config() if clips else cli.empty_performance_config()
    config["instruments"] = [{"id": "piano", "patchId": patch["id"], "midiChannel": 1, field: overrides}]
    cli.save_edit_session(draft, {"name": "Song", "config": config, "dirty": True})
    original = draft.read_bytes()
    code = "backend_validation_error"
    if not clips and field == "performanceControllerValues":
        code = "unknown_performance_controller" if "removed" in overrides else "invalid_performance_controller"
    failure = run_cli("edit", "validate", error=code)
    assert "piano" in failure["message"] and next(iter(overrides)) in failure["message"]
    assert draft.read_bytes() == original
    assert library.get("/api/sessions").json() == []


def test_legacy_and_graph_session_requests_use_the_same_per_instance_values():
    bindings = [{"id": key, "patchId": "shared", "midiChannel": i, "dx7Banks": {str(i): {"id": key}},
                 "performanceControllerValues": {"tone": .1 * i}, "performanceControllerMidiCCs": {"tone": i}}
                for i, key in enumerate(["one", "two"], 1)]
    explicit = cli.session_assignments_from_config({"audioGraph": {}, "instruments": bindings})
    legacy = cli.session_assignments_from_config({"instruments": bindings})
    for row, modern, original in zip(legacy, explicit, bindings, strict=True):
        assert row == {**modern, "effect_source_ids": [], "effect_routes": []}
        assert row["dx7_banks"] == original["dx7Banks"]
        assert row["performance_controller_values"] == original["performanceControllerValues"]


@pytest.mark.parametrize("arranger", ["legacy", "clips"])
def test_no_blind_commit_on_either_arranger(library, run_cli, draft, arranger):
    from backend.tests.api_test_support import _create_basic_patch

    patch = _create_basic_patch(library)
    run_cli("edit", "begin", "--new", "--name", "Initial", "--arranger", arranger)
    run_cli("edit", "add-instrument", "--patch", patch, "--channel", "1")
    saved = run_cli("edit", "commit")
    path = "/api/performances/" + saved["performanceId"]
    original = library.get(path).json()
    response = library.put(path, json={"name": "Other writer", "description": "", "config": original["config"],
                                       "expected_updated_at": original["updated_at"]})
    response.raise_for_status()
    before = draft.read_bytes()
    conflict = run_cli("edit", "commit", error="backend_http_error")
    assert "409" in conflict["message"] and draft.read_bytes() == before
    interrupted = json.loads(before)
    del interrupted["baseUpdatedAt"]
    draft.write_text(json.dumps(interrupted))
    run_cli("edit", "commit", "--skip-validate", error="missing_save_precondition")
    assert library.get(path).json() == response.json()


def test_offline_legacy_validation_rejects_malformed_inactive_cells(run_cli, draft):
    config = cli.empty_performance_config()
    track = cli.add_controller_sequencer_to_config(config, controller_number=7, name="Expression",
                                                   length_beats=2, curve="flat", enabled=True)
    cli.save_edit_session(draft, {"name": "Control", "config": config})
    result = run_cli("edit", "validate", "--offline")
    assert result["validation"] == {"authored": "passed", "routing": "not_run", "preparation": "not_run"}
    track["pads"][0]["steps"][127] = 128
    cli.save_edit_session(draft, {"name": "Control", "config": config})
    before = draft.read_bytes()
    problem = run_cli("edit", "validate", "--offline", error="invalid_song")
    assert problem["path"].endswith(".steps")
    assert draft.read_bytes() == before
