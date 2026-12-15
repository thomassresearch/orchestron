from copy import deepcopy

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.song_authoring import put_lane, put_definition, put_clip
from orchestron.song_model import empty_clip_config


def start(library, draft, run_cli, kind="sequencer", *, start_engine=True):
    from backend.tests.csound_test_support import load_patch_fixture
    patch = library.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json"))
    config = empty_clip_config()
    config["instruments"] = [{"id": "voice", "patchId": patch.json()["id"], "midiChannel": 1}]
    cli.normalize_performance_config(config, library.get("/api/patches").json())
    for lane, source in (("manual", kind), ("song", "sequencer")):
        put_lane(config, {"id": lane, "source": source, "channel": 1})
        for i in range(10 if lane == "manual" else 1):
            put_definition(config, lane, {"id": f"{lane}-{i}", "music": {"lengthBeats": 4}})
        put_clip(config, lane, {"id": lane + "-first", "children": [f"{lane}-0"]})
    cli.save_edit_session(draft, {"name": "Devices", "config": config, "dirty": True, "editRevision": 5})
    sid = run_cli("edit", "create-runtime", *(["--start"] if start_engine else []))["sessionId"]
    return f"/api/sessions/{sid}"


@pytest.mark.parametrize("kind", ["sequencer", "score", "controller", "drummer", "arpeggiator"])
def test_play_saved_definition_by_id_and_restore_without_changing_music(library, draft, run_cli, kind):
    path = start(library, draft, run_cli, kind, start_engine=False)
    before = deepcopy(cli.load_edit_session(draft))
    args = ("edit", "device", "launch", "--lane", "manual", "--definition")
    run_cli(*args, "song-0", error="pattern_missing")
    assert library.get(path).json()["state"] == "compiled"
    result = run_cli(*args, "manual-9")["status"]
    assert result["auditions"]
    for status in result["auditions"].values():
        assert status["workspace_gesture"] == "live-launcher"
        assert (status.get("workspace_pending_sequence") or status["workspace_sequence"]) == [9]
    run_cli(*args, "manual-5")
    run_cli("edit", "device", "release", "--lane", "manual")
    assert not library.get(path + "/sequencer/status").json()["auditions"]
    run_cli("edit", "device", "release", "--lane", "manual", error="workspace_changed")
    after = cli.load_edit_session(draft)
    assert after["config"] == before["config"] and after["editRevision"] == before["editRevision"]


def test_lane_controls_and_independent_transport_leave_no_authored_trace(library, draft, run_cli):
    path = start(library, draft, run_cli)
    before = draft.read_bytes()
    args = ("edit", "device", "output", "--lane", "manual")
    first = run_cli(*args, "--mute")["status"]["lane_output"]
    assert first["lanes"]["manual"]["suppressed"]
    second = run_cli(*args, "--no-mute", "--solo", "--revision", first["revision"])["status"]["lane_output"]
    assert second["lanes"]["song"]["suppressed"]
    assert not second["lanes"]["manual"]["suppressed"]
    run_cli(*args, "--no-solo", "--revision", first["revision"], error="output_changed")
    assert draft.read_bytes() == before
    running = run_cli("edit", "device", "play", "--lane", "manual")["status"]
    assert running["independent_sources"] and not running["arranger_active"]
    assert [t["track_id"] for t in running["tracks"] if t["enabled"]] == ["manual"]
    run_cli("edit", "device", "stop", "--lane", "manual")
    assert not library.get(path + "/sequencer/status").json()["running"]
    assert draft.read_bytes() == before
    pushed = library.get(path + "/sequencer/config").json()
    library.put(path + "/sequencer/config", json=pushed["config"]).raise_for_status()
    run_cli(*args, "--no-solo", error="runtime_changed")
    assert library.get(path + "/sequencer/status").json()["lane_output"] == second


def test_push_checks_same_field_conflicts_and_preserves_unrelated_live_changes(library, run_cli, draft):
    path = start(library, draft, run_cli)
    controllers = path + "/instruments/voice/performance-controllers"
    first = library.get(controllers).json()
    live = library.patch(controllers, json={"values": {"setting": .6}, "revisions": first["revisions"]})
    live.raise_for_status()
    mixer = library.get(path + "/mixer").json()
    library.put(path + "/mixer", json={"strips": {"voice": {"balance": -.5}},
                                      "revision": mixer["revision"]}).raise_for_status()
    run_cli("edit", "mixer", "strip", "set", "--binding", "voice", "--gain-db", "-6")
    prior = library.get(path + "/sequencer/config").json()
    run_cli("edit", "push-runtime")
    assert library.get(path + "/sequencer/config").json() == prior
    remote = library.get(path + "/mixer").json()
    assert remote["mixer"]["strips"]["voice"]["balance"] == -.5
    assert remote["mixer"]["strips"]["voice"]["gainDb"] == -6
    assert library.get(controllers).json() == live.json()
    session = cli.load_edit_session(draft)
    session["config"]["instruments"][0]["performanceControllerValues"] = {"setting": .2}
    cli.save_edit_session(draft, session)
    original = draft.read_bytes()
    run_cli("edit", "push-runtime", error="runtime_control_conflict")
    assert draft.read_bytes() == original
    assert library.get(controllers).json() == live.json()
    run_cli("edit", "push-runtime", "--sync-settings")
    assert library.get(controllers).json()["values"] == {"setting": .2}
    session = cli.load_edit_session(draft)
    session["config"]["instruments"][0]["performanceControllerMidiCCs"] = {"setting": 20}
    cli.save_edit_session(draft, session)
    run_cli("edit", "push-runtime")
    assert library.get(controllers).json()["midi_ccs"] == {"setting": 20}
    generation = library.get(path + "/sequencer/config").json()["generation"]
    assert generation == prior["generation"] + 1 == cli.load_edit_session(draft)["runtimeGeneration"]
