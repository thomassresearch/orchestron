from copy import deepcopy
import json

import pytest

from conftest import local_library
from orchestron.cli import orchestron_cli as cli
from orchestron.rack_bindings import history_bindings
from orchestron.song_model import empty_clip_config


def create_patch(client, name):
    from backend.tests.api_test_support import _minimal_patch_payload

    body = _minimal_patch_payload(name=name)
    body["instrument_type"] = "percussion"
    body["graph"]["nodes"].append({"id": "attack", "opcode": "perf_controller", "params":
        {"label": "Attack", "min": 0, "max": 1, "default": .1, "scale": "linear"}, "position": {"x": 0, "y": 0}})
    response = client.post("/api/patches", json=body)
    response.raise_for_status()
    return response.json()


def author_transfer(client, draft, edit):
    active, old = (create_patch(client, name) for name in ("Active", "Undo only"))
    config = empty_clip_config()
    config["version"] = 34
    config["instruments"] = [{"id": "current", "patchId": active["id"], "midiChannel": 1}]
    binding = {"id": "old", "patchId": old["id"], "midiChannel": 2,
               "performanceControllerValues": {"attack": .12}, "performanceControllerMidiCCs": {"attack": 20}}
    rack = {"bindings": [{"binding": binding, "index": 0}], "routes": [], "insertOwners": {},
            "layout": {}, "banks": {}, "mixer": {"strips": {}, "sends": {}}}
    change = ({"racks": [{"ownerId": "old", **rack}], "devices": [], "presets": []} if edit == "material"
              else {"ownerId": "old", "rack": rack, "devices": []})
    seq = config["sequencer"]
    seq["clipHistory"] = {
        "version": 2, "cursor": int(edit == "instrumentDeletion"), "basis": deepcopy(seq["clipArrangement"]),
        "entries": [{"label": "Recover", "changes": [], edit: change}],
    }
    cli.save_edit_session(draft, {"name": "Transfer", "config": config, "dirty": True})
    return active, old, binding


@pytest.mark.parametrize("edit", ["material", "instrumentDeletion"])
def test_commit_native_and_version_transfer(tmp_path, monkeypatch, run_cli, draft, edit):
    output = tmp_path / "transfer.orch.json"
    with local_library(tmp_path / "source", monkeypatch) as client:
        active, old, binding = author_transfer(client, draft, edit)
        saved = run_cli("edit", "commit")
        project = saved["performanceId"]
        committed = client.get("/api/performances/" + project).json()["config"]
        run_cli("edit", "export", "--mode", "native", "--output", output)
        bundle = json.loads(output.read_text())
        for definitions in (committed["patchDefinitions"], bundle["patch_definitions"]):
            assert [(p["sourcePatchId"], p["instrumentType"]) for p in definitions] == [
                (active["id"], "percussion"), (old["id"], "percussion")]
        assert "patchDefinitions" not in bundle["performance"]["config"]
        assert list(history_bindings(bundle["performance"]["config"])) == [binding]
        saved_version = run_cli("edit", "versions", "save", "Checkpoint")
        client.delete("/api/patches/" + old["id"]).raise_for_status()
        loaded = client.post(f"/api/performances/{project}/versions/{saved_version['id']}/load")
        loaded.raise_for_status()
        [restored] = history_bindings(loaded.json()["config"])
        assert restored == {**binding, "patchId": restored["patchId"]}
        assert client.get("/api/patches/" + restored["patchId"]).json()["instrument_type"] == "percussion"
    with local_library(tmp_path / "destination", monkeypatch) as client:
        run_cli("performances", "folders", "create", "Shows")
        imported = run_cli("performances", "import", output, "--on-conflict", "fail", "--folder", "Shows")
        assert imported["stateChanged"]
        result = client.get("/api/performances/" + imported["performance"]["performanceId"]).json()
        assert result["folder"] == "Shows"
        config = result["config"]
        patches = {p["name"]: p for p in client.get("/api/patches").json()}
        assert set(patches) == {"Active", "Undo only"}
        assert all(p["instrument_type"] == "percussion" for p in patches.values())
        assert not {old["id"], active["id"]} & {p["id"] for p in patches.values()}
        assert config["instruments"][0]["patchId"] == patches["Active"]["id"]
        assert list(history_bindings(config)) == [{**binding, "patchId": patches["Undo only"]["id"]}]
        assert {p["sourcePatchId"] for p in config["patchDefinitions"]} == {p["id"] for p in patches.values()}
        assert not client.app.state.container.staged_imports._entries
        run_cli("edit", "begin", "--replace", "--performance", result["id"])
        restore, remove = ("undo", "redo") if edit == "instrumentDeletion" else ("redo", "undo")
        run_cli("edit", restore)
        restored = cli.load_edit_session(draft)["config"]["instruments"]
        assert restored[0] == {**binding, "patchId": patches["Undo only"]["id"]}
        assert restored[1]["id"] == "current"
        run_cli("edit", remove)
        assert [b["id"] for b in cli.load_edit_session(draft)["config"]["instruments"]] == ["current"]


def native_file(tmp_path, names, *, title="Preview"):
    from backend.tests.api_test_support import _minimal_patch_payload

    path = tmp_path / "incoming.orch.json"
    path.write_text(json.dumps({
        "format": "orchestron.performance", "version": 1,
        "patch_definitions": [
            {**_minimal_patch_payload(name=name), "sourcePatchId": f"source-{index}", "instrumentType": "percussion"}
            for index, name in enumerate(names)],
        "performance": {"name": title, "description": "incoming", "config": {"version": 22, "instruments": [
            {"id": f"rack-{i}", "patchId": f"source-{i}", "patchName": name, "midiChannel": i + 1}
            for i, name in enumerate(names)]}},
    }))
    return path


def test_late_name_conflict_and_ambiguous_targets_never_write(library, run_cli, tmp_path):
    file = native_file(tmp_path, ["Fresh", "Existing"])
    first = create_patch(library, "Existing")
    args = ("patches", "import", file, "--no-include-performance")
    result = run_cli(*args, "--on-conflict", "fail", error="patch_conflict")
    assert result["stateChanged"] is False
    assert [row["id"] for row in library.get("/api/patches").json()] == [first["id"]]
    other = create_patch(library, "Existing")
    run_cli(*args, "--on-conflict", "overwrite", error="patch_ambiguous")
    planned = run_cli(*args, "--on-conflict", "overwrite", "--patch-target", "source-1=" + first["id"], "--dry-run")
    assert not planned["stateChanged"]
    assert len(library.get("/api/patches").json()) == 2
    run_cli(*args, "--on-conflict", "overwrite", "--patch-target", "source-1=" + first["id"])
    assert library.get("/api/patches/" + other["id"]).json() == other
    assert len(library.get("/api/patches").json()) == 3
    assert not library.app.state.container.staged_imports._entries


def test_duplicate_incoming_names_need_distinct_destinations(library, run_cli, tmp_path):
    file = native_file(tmp_path, ["Tone", "Tone"])
    run_cli("performances", "import", file, "--on-conflict", "overwrite", error="patch_conflict")
    assert library.get("/api/patches").json() == []
    result = run_cli("performances", "import", file, "--on-conflict", "rename")
    assert [row["name"] for row in result["patches"]] == ["Tone", "Tone Copy"]
    saved = library.get("/api/performances/" + result["performance"]["performanceId"]).json()
    assert [b["patchName"] for b in saved["config"]["instruments"]] == ["Tone", "Tone Copy"]


def test_same_title_in_two_folders_requires_an_explicit_choice(library, run_cli, tmp_path):
    file = native_file(tmp_path, [])
    projects = {}
    for folder in ("Live", "Studio"):
        run_cli("performances", "folders", "create", folder)
        projects[folder] = library.post("/api/performances", json={
            "folder": folder, "name": "Preview", "description": folder, "config": {"version": 22}}).json()
    args = ("performances", "import", file, "--on-conflict", "overwrite", "--no-include-patches")
    assert not run_cli(*args, error="performance_ambiguous")["stateChanged"]
    run_cli(*args, "--folder", "Missing", error="folder_not_found")
    run_cli(*args, "--folder", "Studio", "--performance-id", projects["Live"]["id"], error="performance_not_found")
    run_cli(*args, "--folder", "Studio")
    for folder, before in projects.items():
        after = library.get("/api/performances/" + before["id"]).json()
        assert after["folder"] == folder
        if folder == "Live":
            assert after == before
        else:
            assert after["description"] == "incoming"
    run_cli(*args, "--performance-id", projects["Live"]["id"])
    assert library.get("/api/performances/" + projects["Live"]["id"]).json()["description"] == "incoming"
    assert not library.app.state.container.staged_imports._entries


@pytest.mark.parametrize("include", [True, False])
def test_reuse_without_importing_preserves_the_chosen_type_and_history(library, run_cli, tmp_path, include):
    file = native_file(tmp_path, ["Active", "Hidden"])
    data = json.loads(file.read_text())
    config = data["performance"]["config"]
    old = config["instruments"].pop()
    config.update(version=34, sequencer={"clipHistory": {"version": 2, "entries": [
        {"material": {"racks": [{"bindings": [{"binding": old}]}]}}]}})
    file.write_text(json.dumps(data))
    if not include:
        run_cli("performances", "import", file, "--no-include-patches", error="unresolved_patch")
        assert library.get("/api/performances").json() == []
    patches = [create_patch(library, label) for label in ("Active", "Hidden")]
    result = run_cli("performances", "import", file, "--on-conflict", "skip",
                     "--include-patches" if include else "--no-include-patches")
    saved = library.get("/api/performances/" + result["performance"]["performanceId"]).json()["config"]
    assert saved["instruments"][0]["patchId"] == patches[0]["id"]
    assert list(history_bindings(saved))[0]["patchId"] == patches[1]["id"]
    assert all(library.get("/api/patches/" + row["id"]).json() == row for row in patches)


@pytest.mark.parametrize("race", ["patch", "project"])
def test_stale_revision_rolls_back_every_import_write(library, run_cli, tmp_path, monkeypatch, race):
    file = native_file(tmp_path, ["Fresh", "Existing"])
    existing = create_patch(library, "Existing")
    song = library.post("/api/performances", json={"name": "Preview", "config": {"version": 22}}).json()
    commit = cli.ApiClient.commit_bundle

    def change_destination(client, token, plan):
        url = "/api/patches/" + existing["id"] if race == "patch" else "/api/performances/" + song["id"]
        library.put(url, json={"description": "winning edit"}).raise_for_status()
        return commit(client, token, plan)

    monkeypatch.setattr(cli.ApiClient, "commit_bundle", change_destination)
    error = run_cli("performances", "import", file, "--on-conflict", "overwrite", error="backend_http_error")
    assert "409" in error["message"] and error["stateChanged"] is False
    assert len(library.get("/api/patches").json()) == 1
    for kind, row, changed in (("patches", existing, race == "patch"), ("performances", song, race == "project")):
        stored = library.get("/api/" + kind + "/" + row["id"]).json()
        if changed:
            assert stored["description"] == "winning edit"
        else:
            assert stored == row


def test_late_asset_error_cleans_files_and_stage(library, run_cli, tmp_path, monkeypatch):
    from backend.tests.test_api import _transactional_import_zip

    file = tmp_path / "portable.zip"
    file.write_bytes(_transactional_import_zip())
    store = library.app.state.container.gen_asset_service
    original = store.import_audio_chunks_with_stored_name

    def fail_after_write(*args, **kwargs):
        original(*args, **kwargs)
        raise ValueError("Failed after writing asset")

    monkeypatch.setattr(store, "import_audio_chunks_with_stored_name", fail_after_write)
    result = run_cli("patches", "import", file, error="backend_http_error")
    assert "after writing asset" in result["message"] and result["stateChanged"] is False
    assert not list(store.audio_dir.iterdir())
    assert not library.get("/api/patches").json()
    assert not library.app.state.container.staged_imports._entries


def test_lost_commit_response_is_not_reported_as_a_clean_failure(library, run_cli, tmp_path, monkeypatch):
    file = native_file(tmp_path, ["Instrument"])
    send = cli.request.urlopen

    def lose_reply(req, timeout=None):
        response = send(req, timeout=timeout)
        if req.selector.endswith("/stage/commit"):
            raise TimeoutError("Reply lost")
        return response

    monkeypatch.setattr(cli.request, "urlopen", lose_reply)
    result = run_cli("performances", "import", file, error="backend_unreachable")
    assert result["stateChanged"] is None
    assert result["unconfirmedSteps"] == ["POST /bundles/import/stage/commit"]
    assert len(library.get("/api/performances").json()) == 1


def test_confirmed_library_save_then_draft_failure_reports_applied_write(library, run_cli, draft, monkeypatch):
    author_transfer(library, draft, "material")

    def fail_local(*args):
        raise OSError("Disk full")

    monkeypatch.setattr(cli, "save_edit_session", fail_local)
    error = run_cli("edit", "commit", error="io_error")
    assert error["stateChanged"] is True
    assert error["appliedSteps"] == ["POST /performances"]
    assert len(library.get("/api/performances").json()) == 1


def test_copy_preserves_the_selected_song_and_refuses_an_ambiguous_source(library, run_cli):
    song = {"name": "Midnight", "description": "First take", "config": empty_clip_config()}
    created = library.post("/api/performances", json=song).json()
    assert run_cli("performances", "get", "midnight") == created
    other = library.post("/api/performances", json={**song, "description": "Second take"}).json()
    args = ("performances", "copy")
    run_cli(*args, "Midnight", "--name", "Copy", error="performance_ambiguous")
    assert len(library.get("/api/performances").json()) == 2
    copy = run_cli(*args, other["id"], "--name", "Copy")
    assert copy["sourcePerformanceId"] == other["id"]
    saved = run_cli("performances", "get", copy["performanceId"])
    assert saved["config"] == other["config"] and saved["description"] == "Second take"
    assert run_cli("performances", "get", created["id"]) == created
