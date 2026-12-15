from copy import deepcopy
import json

import pytest

from conftest import local_library
from orchestron.cli import orchestron_cli as cli
from orchestron.rack_bindings import history_bindings
from orchestron.song_model import empty_clip_config


def create_patch(client, name):
    from backend.tests.test_api import _minimal_patch_payload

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
