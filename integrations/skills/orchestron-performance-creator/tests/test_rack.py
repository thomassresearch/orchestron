"""Stage real rack operations and replay the resulting native Undo/Redo entries."""

from pathlib import Path

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron.song_authoring import put_lane, put_definition, put_clip
from orchestron.song_history import read


def save(library, body):
    patch = library.post("/api/patches", json=body)
    patch.raise_for_status()
    return patch.json()["id"]


def effect(library):
    from backend.tests.api_test_support import _always_on_effect_with_outlets_patch_payload
    body = _always_on_effect_with_outlets_patch_payload()
    graph = body["graph"]
    graph["nodes"] = [n for n in graph["nodes"] if n["id"] != "outs"]
    graph["connections"] = [c for c in graph["connections"] if c["to_node_id"] != "outs"]
    names = {"in_l": "z-in", "in_r": "a-in", "out_l": "a-out", "out_r": "z-out"}
    for node in graph["nodes"]:
        node["params"]["sname"] = names[node["id"]]
    graph["audio_interface"] = {"role": "effect", "mainInput": "receive", "mainOutput": "send", "groups": [
        {"id": "receive", "name": "Receive", "direction": "input", "ports": ["z-in", "a-in"]},
        {"id": "send", "name": "Send", "direction": "output", "ports": ["a-out", "z-out"]},
    ]}
    return save(library, body)


@pytest.fixture
def staged(library, run_cli, draft):
    from backend.tests.csound_test_support import load_patch_fixture
    voice = save(library, load_patch_fixture("performance_controller_midi").model_dump(mode="json"))
    run_cli("edit", "begin", "--new", "--name", "Rack", "--arranger", "clips")
    for key, channel in (("bass", 1), ("lead", 2)):
        run_cli("edit", "add-instrument", "--patch", voice, "--channel", channel, "--binding-id", key)
    return lambda: cli.load_edit_session(draft)["config"]


def test_round_trip_custom_ports_nested_inserts_and_master(staged, library, run_cli, draft):
    patch = effect(library)
    for binding in ("first", "second", "third", "last"):
        run_cli("edit", "add-instrument", "--patch", patch, "--binding-id", binding)
    run_cli("edit", "insert", "set", "lead", "--processor", "first", "--processor", "second")
    run_cli("edit", "insert", "set", "first", "--processor", "third")
    run_cli("edit", "insert", "set", "$master", "--processor", "last")
    run_cli("edit", "insert", "bypass", "first", "on")
    before = staged()
    routes = before["audioGraph"]["routes"]
    assert [(r["sourcePort"], r["targetPort"]) for r in routes[:2]] == [
        ("$direct.left", "z-in"), ("$direct.right", "a-in")]
    assert before["mixer"]["strips"]["first"]["bypass"]
    run_cli("edit", "insert", "set", "lead", "--processor", "second", "--processor", "first")
    changed = staged()
    assert all(r in changed["audioGraph"]["routes"] for r in routes[6:])
    assert changed["audioGraph"]["insertOwners"]["last"] == "$master"
    run_cli("edit", "rack", "remove", "first", error="insert_owned")
    run_cli("edit", "rack", "remove", "lead")
    assert {b["id"] for b in staged()["instruments"]} == {"bass", "last"}
    run_cli("edit", "undo")
    for key in ("instruments", "audioGraph", "mixer"):
        assert staged()[key] == changed[key]
    run_cli("edit", "redo")
    assert not read(staged())[1]
    run_cli("edit", "undo")
    session = cli.load_edit_session(draft)
    next(r for r in session["config"]["audioGraph"]["routes"] if r["sourceId"] == "lead")["targetPort"] = "other"
    cli.save_edit_session(draft, session)
    original = draft.read_bytes()
    run_cli("edit", "insert", "set", "lead", "--clear", error="custom_inserts")
    assert draft.read_bytes() == original


def test_stopped_revisions_reorder_and_performance_engine(staged, library, run_cli, draft):
    prior = draft.read_bytes()
    command = ("edit", "rack", "set", "lead", "--before", "bass", "--channel", "5")
    run_cli(*command, "--expected-revision", 1, error="conflict")
    run_cli(*command, "--dry-run")
    run_cli("edit", "rack", "set", "lead", "--channel", 1, error="duplicate_midi_channel")
    assert draft.read_bytes() == prior
    run_cli(*command, "--expected-revision", 2)
    assert [(b["id"], b["midiChannel"]) for b in staged()["instruments"]] == [("lead", 5), ("bass", 1)]
    args = ("edit", "rack", "engine", "--sr", 32000, "--control-rate", 2000)
    assert run_cli(*args)["engineConfig"]["ksmps"] == 16
    sid = run_cli("edit", "create-runtime", "--start")["sessionId"]
    assert library.get("/api/sessions/" + sid).json()["engine_config"] == staged()["engineConfig"]
    prior = draft.read_bytes()
    for operation in (command, ("edit", "rack", "remove", "lead"), args,
                      ("edit", "routes", "clear", "--target", "$master")):
        run_cli(*operation, error="engine_running")
    assert draft.read_bytes() == prior
    library.post("/api/sessions/" + sid + "/stop").raise_for_status()
    run_cli("edit", "rack", "engine", "--ksmps", 32)
    run_cli("edit", "push-runtime", error="runtime_instruments_changed")
    run_cli("edit", "abort", "--delete-runtime")


def test_bank_replacement_and_legacy_backup(staged, library, draft, run_cli, tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_dx7 import bank, INIT_VOICE

    dx = save(library, load_patch_fixture("dx7").model_dump(mode="json"))
    path = tmp_path / "Bank.syx"
    path.write_bytes(bank([INIT_VOICE] * 32))
    args = ("edit", "rack", "bank", "lead", "--slot", 16)
    run_cli(*args, "--file", path, error="dx7_required")
    before = draft.read_bytes()
    original = staged()["instruments"][1]["patchId"]
    replaced = run_cli("edit", "rack", "set", "lead", "--patch", dx)
    assert Path(replaced["recoveryFile"]).read_bytes() == before
    run_cli(*args, "--file", path)
    assert staged()["instruments"][1]["dx7Banks"]["16"]["name"] == path.name
    assert staged()["version"] >= 29
    replacement = ("edit", "rack", "set", "lead", "--patch", original)
    run_cli(*replacement, error="dx7_required")
    run_cli(*args, "--clear")
    assert "dx7Banks" not in staged()["instruments"][1]
    run_cli(*replacement)
    run_cli("edit", "begin", "--new", "--replace", "--name", "Legacy")
    run_cli("edit", "add-instrument", "--patch", dx, "--channel", 6, "--binding-id", "solo")
    before = draft.read_bytes()
    removed = run_cli("edit", "rack", "remove", "solo")
    assert Path(removed["recoveryFile"]).read_bytes() == before


def test_group_removal_and_restoration_are_atomic_with_channel_reuse(staged, library, run_cli, draft):
    from backend.tests.csound_test_support import load_patch_fixture

    session = cli.load_edit_session(draft)
    config = session["config"]
    config["instruments"][1]["performanceControllerMidiCCs"] = {"setting": 4}
    config["routingLayout"] = {"lead": {"x": 12, "y": -5}}
    config["mixer"]["strips"]["lead"]["gainCC"] = 21
    config["version"] = 38
    put_lane(config, {"id": "a", "source": "sequencer", "instrumentId": "lead"})
    put_lane(config, {"id": "b", "source": "score", "instrumentId": "lead"})
    put_lane(config, {"id": "c", "source": "controller", "channel": 2,
                      "settings": {"controllerNumber": 4},
                      "automationTarget": {"instrumentId": "lead", "controllerNodeIds": ["setting"]}})
    put_lane(config, {"id": "kept", "source": "sequencer", "instrumentId": "bass",
                      "settings": {"syncToTrackId": "a"}})
    put_definition(config, "a", {"id": "notes", "music": {"lengthBeats": 1}})
    put_clip(config, "a", {"id": "first", "children": ["notes"]})
    cli.save_edit_session(draft, session)
    dx = save(library, load_patch_fixture("dx7").model_dump(mode="json"))
    run_cli("edit", "rack", "set", "lead", "--patch", dx, error="automation_conflict")
    run_cli("edit", "rack", "set", "lead", "--channel", 6)
    before = staged()
    assert before["sequencer"]["controllerSequencers"][0]["targetChannels"] == [6]
    assert before["sequencer"]["scoreTracks"][0]["midiChannel"] == 6
    assert before["sequencer"]["tracks"][0]["midiChannel"] == 6
    remove = ("edit", "rack", "remove", "lead")
    assert set(run_cli(*remove, error="rack_in_use")["owned"]) == {"a", "b", "c"}
    run_cli(*remove, "--include-lanes")
    after = staged()
    assert after["version"] == 38
    assert after["sequencer"]["tracks"][0]["syncToTrackId"] is None
    assert after["routingLayout"] == {}
    run_cli("edit", "undo")
    restored = staged()
    for key in ("instruments", "mixer", "routingLayout"):
        assert restored[key] == before[key]
    for key in ("tracks", "scoreTracks", "controllerSequencers", "clipArrangement"):
        assert restored["sequencer"][key] == before["sequencer"][key]
    run_cli("edit", "redo")
    run_cli("edit", "add-instrument", "--patch", dx, "--channel", 6, "--binding-id", "replacement")
    original = draft.read_bytes()
    run_cli("edit", "undo", error="history_conflict")
    assert draft.read_bytes() == original


def test_only_sampler_can_be_deleted_exported_reimported_and_undone(tmp_path, monkeypatch, run_cli, draft):
    from backend.tests.test_api import _sample_player_api_payload
    from conftest import local_library

    archive = tmp_path / "deleted.orch.zip"
    with local_library(tmp_path / "src", monkeypatch) as client:
        payload, sample = _sample_player_api_payload(client, "tiny.wav")
        config = payload["performanceExport"]["performance"]["config"]
        [instrument] = config["instruments"]
        run_cli("edit", "begin", "--new", "--name", "Solo", "--arranger", "clips")
        session = cli.load_edit_session(draft)
        session["config"].update(version=27, instruments=[instrument], sampleAssets=config["sampleAssets"])
        cli.save_edit_session(draft, session)
        run_cli("edit", "rack", "remove", "kit-a")
        assert "sampleAssets" not in cli.load_edit_session(draft)["config"]
        run_cli("edit", "export", "--output", archive)
    with local_library(tmp_path / "dst", monkeypatch) as client:
        result = run_cli("performances", "import", archive, "--on-conflict", "fail")
        run_cli("edit", "begin", "--replace", "--performance", result["performance"]["performanceId"])
        run_cli("edit", "undo")
        restored = cli.load_edit_session(draft)["config"]
        [binding] = restored["instruments"]
        assert binding["patchId"] != instrument["patchId"]
        assert binding["sampleMap"] == instrument["sampleMap"]
        assert restored["sampleAssets"] == {sample["asset_id"]: sample["asset"]}
        assert "sampleAssets" not in binding
        assert run_cli("edit", "validate")["valid"]
        run_cli("edit", "redo")
        assert "sampleAssets" not in cli.load_edit_session(draft)["config"]
        run_cli("edit", "undo")
        run_cli("edit", "commit")
        saved = client.get("/api/performances/" + result["performance"]["performanceId"]).json()["config"]
        assert saved["sampleAssets"] == restored["sampleAssets"]


def test_performance_controller_edits_are_local_to_one_binding(staged, draft, run_cli):
    instruments = run_cli("edit", "instruments", "list")
    assert [row["bindingId"] for row in instruments] == ["bass", "lead"]
    assert [item["node_id"] for item in instruments[0]["performanceControllers"]] == ["setting", "count", "enabled", "log"]
    control = ("edit", "performance-controllers")
    binding = ("--binding", "bass")
    node = (*binding, "--node", "setting")
    status = run_cli("edit", "status")
    original = draft.read_bytes()
    first = run_cli(*control, "list", *binding)
    assert not first["controllers"][0]["overridden"]
    run_cli(*control, "set", *binding, "--node", "missing", "--value", .6, error="unknown_performance_controller")
    assert draft.read_bytes() == original
    changed = run_cli(*control, "set", *node, "--value", .6)
    assert changed["controllers"][0]["overridden"] and changed["controllers"][0]["value"] == .6
    assert changed == run_cli(*control, "list", *binding)
    assert [row.get("performanceControllerValues", {}) for row in staged()["instruments"]] == [{"setting": .6}, {}]
    assert run_cli(*control, "reset", *node) == first
    assert run_cli("edit", "status")["editRevision"] == status["editRevision"] + 2


def test_standard_effect_matrix_preserves_existing_sends_and_named_ports(staged, library, run_cli, draft, monkeypatch):
    reverb, compressor = effect(library), effect(library)
    fetches = []
    original = cli.ApiClient.get

    def read_patch(self, path):
        if path.startswith("/patches/"):
            fetches.append(path)
        return original(self, path)

    monkeypatch.setattr(cli.ApiClient, "get", read_patch)
    args = ("edit", "add-standard-effects", "--reverb-patch", reverb, "--compressor-patch")
    before = draft.read_bytes()
    run_cli(*args, reverb, error="duplicate_standard_effect")
    assert draft.read_bytes() == before
    fetches.clear()
    result = run_cli(*args, compressor, "--send-gain-db", -10)
    assert len(fetches) == len(set(fetches)) == 3
    assert result["sourceInstruments"] == 2 and result["masterId"] == "$master"
    wet, bus = result["standardEffects"]
    assert wet["patchId"] == reverb and bus["patchId"] == compressor
    config = staged()
    routes = config["audioGraph"]["routes"]
    sends = [r for r in routes if r["kind"] == "send"]
    assert len(sends) == 4 and {r["targetId"] for r in sends} == {wet["bindingId"]}
    assert all(config["mixer"]["sends"][r["id"]] == {"gainDb": -10, "tap": "post"} for r in sends)
    assert [(r["sourceId"], r["sourcePort"], r["targetPort"]) for r in routes if r["targetId"] == "$master"] == [
        (bus["bindingId"], "a-out", "left"), (bus["bindingId"], "z-out", "right")]
    run_cli(*args, compressor, "--send-gain-db", -1)
    assert staged() == config
