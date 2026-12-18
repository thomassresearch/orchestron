from copy import deepcopy
import json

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


@pytest.mark.parametrize("kind", ["sequencer", "drummer", "arpeggiator"])
def test_launch_after_another_client_released_the_workspace(library, draft, run_cli, kind):
    from orchestron.live_devices import device

    path = start(library, draft, run_cli, kind)
    _, target = device(cli.load_edit_session(draft)["config"], "manual")
    for action, revision in (("workspace_start", 1), ("workspace_end", 2)):
        response = library.post(path + "/sequencer/audition", json={
            **target, "action": action, "gesture_id": "live-launcher",
            "revision": revision, "sequence": [0] if revision == 1 else [],
        })
        response.raise_for_status()
    assert not library.get(path + "/sequencer/status").json()["auditions"]
    result = run_cli("edit", "device", "launch", "--lane", "manual", "--definition", "manual-9")
    auditions = result["status"]["auditions"]
    assert auditions and all(row["workspace_revision"] == 3 for row in auditions.values())
    run_cli("edit", "device", "release", "--lane", "manual")


def test_push_reenables_controller_startup_reset(library, draft, run_cli):
    path = start(library, draft, run_cli, kind="controller")
    for skip in (True, False):
        session = cli.load_edit_session(draft)
        track = session["config"]["sequencer"]["controllerSequencers"][0]
        track.update(controllerMode="step", noStartupReset=skip)
        cli.set_authored_version(session["config"])
        cli.save_edit_session(draft, session)
        run_cli("edit", "push-runtime")
        actual = library.get(path + "/sequencer/config").json()["config"]["controller_tracks"][0]
        assert actual["no_startup_reset"] is skip


def test_mixer_channel_retargets_automatic_effect_in_draft_and_runtime(library, draft, run_cli):
    from backend.tests.csound_test_support import load_patch_fixture
    from orchestron.song_automation import generate

    effect = library.post("/api/patches", json=load_patch_fixture("autopanner").model_dump(mode="json")).json()
    config = empty_clip_config()
    config["instruments"] = [{"id": "fx", "patchId": effect["id"], "midiChannel": 0,
                              "performanceControllerMidiCCs": {"ap_3d": 21}}]
    patches = library.get("/api/patches").json()
    cli.normalize_performance_config(config, patches)
    generate(config, patches, {"instrumentId": "fx", "length": "4b"})
    cli.save_edit_session(draft, {"name": "Effect", "config": config, "dirty": True})
    sid = run_cli("edit", "create-runtime", "--start")["sessionId"]
    for channel in (12, 16):
        before = cli.load_edit_session(draft)["runtimeGeneration"]
        report = run_cli("edit", "mixer", "channel", "set", "--channel", channel)
        assert [row["channel"] for row in report["ccUsage"] if row["sources"]] == [channel]
        saved = cli.load_edit_session(draft)["config"]
        assert saved["sequencer"]["controllerSequencers"][0]["targetChannels"] == [channel]
        run_cli("edit", "validate")
        run_cli("edit", "push-runtime")
        live = library.get(f"/api/sessions/{sid}/sequencer/config").json()
        assert live["config"]["controller_tracks"][0]["target_channels"] == [channel]
        assert cli.load_edit_session(draft)["runtimeGeneration"] == live["generation"] == before + 1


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


def test_session_controls_deliver_notes_and_panic_to_the_selected_runtime(library, draft, run_cli):
    path = start(library, draft, run_cli, start_engine=False)
    session = path.split("/")[-1]
    records = run_cli("sessions", "list")
    assert [(r["session_id"], r["state"]) for r in records] == [(session, "compiled")]
    assert run_cli("sessions", "start", session)["state"] == "running"
    args = ("sessions", "midi-event", session, "--channel", 1, "--type")
    assert run_cli(*args, "note_on", "--note", "C#4", "--velocity", 78)["state"] == "running"
    assert run_cli(*args, "control_change", "--controller", 10, "--value", 100)["session_id"] == session
    assert run_cli(*args, "note_off", "--note", 61)["state"] == "running"
    assert run_cli("sessions", "panic", session)["session_id"] == session
    assert run_cli("sessions", "stop", session)["state"] == "compiled"
    run_cli("edit", "abort", "--delete-runtime")
    assert run_cli("sessions", "list") == []


@pytest.mark.parametrize("prestarted", [True, False])
def test_transport_and_cropped_audition_leave_authored_music_intact(library, draft, run_cli, prestarted):
    path = start(library, draft, run_cli, start_engine=prestarted)
    before = cli.load_edit_session(draft)
    config = before["config"]
    target = run_cli("edit", "inspect", "--view", "tree", "--lane", "manual",
                     "--clip", "manual-first")["items"][0]["target"]
    selector = draft.with_name("target.json")
    preview = ("edit", "audition")
    song = ("edit", "transport")
    assert not run_cli(*song, "status")["status"]["arrangement_running"]
    assert run_cli(*song, "play")["status"]["arrangement_running"]
    assert run_cli(*song, "seek", "--step", 2)["authoredStateChanged"] is False
    assert not run_cli(*song, "stop")["status"]["arrangement_running"]
    assert library.get(path).json()["state"] == ("running" if prestarted else "compiled")
    assert config == cli.load_edit_session(draft)["config"]
    selector.write_text(json.dumps({**target, "fingerprint": "changed"}))
    run_cli(*preview, "start", "--target", selector, error="conflict")
    selector.write_text(json.dumps(target))
    started = run_cli(*preview, "start", "--target", selector, "--scope", "cropped")
    assert started["status"]["auditions"] and not started["authoredStateChanged"]
    assert run_cli(*preview, "status")["status"]["auditions"]
    run_cli(*preview, "start", "--target", selector, error="audition_active")
    run_cli(*preview, "stop")
    assert not run_cli(*preview, "status")["status"]["auditions"]
    assert library.get(path).json()["state"] == ("running" if prestarted else "compiled")
    state = cli.load_edit_session(draft)
    assert state["runtimeGeneration"] == library.get(path + "/sequencer/config").json()["generation"]
    assert state["config"] == config and state["editRevision"] == before["editRevision"]
    run_cli("edit", "abort", "--delete-runtime")


@pytest.mark.parametrize("action", ["seek", "audition", "play", "push"])
def test_temporary_controls_cannot_adopt_an_external_generation(library, draft, run_cli, action):
    path = start(library, draft, run_cli, start_engine=False)
    inspected = run_cli("edit", "inspect", "--view", "tree", "--lane", "manual", "--clip", "manual-first")
    selector = draft.with_name("target.json")
    selector.write_text(json.dumps(inspected["items"][0]["target"]))
    config = path + "/sequencer/config"
    installed = library.get(config).json()
    library.put(config, json=installed["config"]).raise_for_status()
    winner = library.get(config).json()
    assert winner["generation"] != installed["generation"]
    before = draft.read_bytes()
    args = {
        "seek": ("transport", "seek", "--step", 2),
        "audition": ("audition", "start", "--target", selector),
        "play": ("transport", "play"),
        "push": ("push-runtime",),
    }
    error = run_cli("edit", *args[action], error="runtime_changed")
    assert error["stateChanged"] is False
    assert draft.read_bytes() == before
    assert library.get(config).json() == winner
    assert library.get(path).json()["state"] == "compiled"


@pytest.mark.parametrize("prestarted", [True, False])
def test_play_rechecks_generation_after_reading_status(library, draft, run_cli, monkeypatch, prestarted):
    path = start(library, draft, run_cli, start_engine=prestarted)
    original = cli.ApiClient.post
    config = path + "/sequencer/config"
    before = library.get(config).json()
    content = draft.read_bytes()

    def race(self, url, payload=None):
        if url.endswith("/device-transport"):
            assert payload["expected_generation"] == before["generation"]
            library.put(config, json=before["config"]).raise_for_status()
        return original(self, url, payload)

    monkeypatch.setattr(cli.ApiClient, "post", race)
    problem = run_cli("edit", "transport", "play", error="backend_http_error")
    assert "409" in problem["message"]
    assert problem["stateChanged"] == (not prestarted)
    assert draft.read_bytes() == content
    assert not library.get(path + "/sequencer/status").json()["arrangement_running"]
    assert library.get(path).json()["state"] == ("running" if prestarted else "compiled")


@pytest.mark.parametrize("prestarted", [True, False])
@pytest.mark.parametrize("first", ["audition", "transport"])
def test_overlap_keeps_the_engine_until_the_last_cli_stop(library, draft, run_cli, first, prestarted):
    path = start(library, draft, run_cli, start_engine=prestarted)
    inspected = run_cli("edit", "inspect", "--view", "tree", "--lane", "manual", "--clip", "manual-first")
    selector = draft.with_name("target.json")
    selector.write_text(json.dumps(inspected["items"][0]["target"]))
    actions = {"transport": ("play",), "audition": ("start", "--target", selector)}
    second = next(action for action in actions if action != first)
    for action in (first, second):
        run_cli("edit", action, *actions[action])
    status = library.get(path + "/sequencer/status").json()
    assert status["arrangement_running"] and status["auditions"]
    run_cli("edit", first, "stop")
    assert library.get(path).json()["state"] == "running"
    status = library.get(path + "/sequencer/status").json()
    assert status["arrangement_running"] == (second == "transport")
    assert bool(status["auditions"]) == (second == "audition")
    run_cli("edit", second, "stop")
    assert library.get(path).json()["state"] == ("running" if prestarted else "compiled")
    run_cli("edit", "abort", "--delete-runtime")


def test_stop_only_releases_its_own_runtime_including_older_drafts(library, draft, run_cli):
    first = start(library, draft, run_cli, start_engine=False)
    second_file = draft.with_name("second.json")
    second = start(library, second_file, lambda *a: run_cli(*a, session=second_file), start_engine=False)
    args = ("edit", "transport")
    run_cli(*args, "play")
    old = cli.load_edit_session(draft)
    old.pop("transportEngines")
    old.update(transportStartedEngine=True, transportSessionId=first.split("/")[-1])
    cli.save_edit_session(draft, old)
    other = ("--session-id", second.split("/")[-1])
    run_cli(*args, "play", *other)
    run_cli(*args, "play", *other)
    run_cli(*args, "stop")
    assert library.get(first).json()["state"] == "compiled"
    assert library.get(second).json()["state"] == "running"
    run_cli(*args, "stop", *other)
    assert library.get(second).json()["state"] == "compiled"
    assert not cli.load_edit_session(draft)["transportEngines"]
    for file in (draft, second_file):
        run_cli("edit", "abort", "--delete-runtime", session=file)
