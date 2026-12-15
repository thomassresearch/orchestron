from datetime import datetime

from backend.app.services.gen_asset_references import garbage_collect_audio_assets
from backend.app.models.performance import VersionCreateRequest
from backend.app.services import performance_versions as versions
from backend.tests.api_test_support import _client, _minimal_patch_payload


def test_restoring_changed_patches_reuses_exact_copies_and_retains_version_assets(tmp_path):
    with _client(tmp_path, gen_audio_asset_gc_min_age_seconds=0) as client:
        container = client.app.state.container
        payload = _minimal_patch_payload(name="Lead")
        asset = container.gen_asset_service.resolve_audio_path("tone.wav")
        asset.write_bytes(b"stored test asset")
        payload["graph"]["ui_layout"]["sfload_nodes"] = {"sample": {"sampleAsset": {"stored_name": asset.name}}}
        patch = client.post("/api/patches", json=payload).json()
        patch_id = patch["id"]
        version = versions.create_version(
            container,
            VersionCreateRequest(
                name="Song", label="First", config={"version": 22, "instruments": [{"id": "lead", "patchId": patch_id}]}
            ),
        )
        client.put(f"/api/patches/{patch_id}", json={"graph": _minimal_patch_payload()["graph"]})
        client.put(f"/api/performances/{version.performance_id}", json={"config": {"instruments": []}})
        assert container.performance_repository.version_asset_names() == {asset.name}
        garbage_collect_audio_assets(container=container)
        assert asset.read_bytes() == b"stored test asset"

        catalog = client.get("/api/patches").json()
        source = versions.version_clip_source(container, version.performance_id, version.id)
        assert set(source) == {"version", "sequencer"}
        assert client.get("/api/patches").json() == catalog

        stale = client.post(f"/api/performances/{version.performance_id}/versions/{version.id}/load",
                            params={"expected_updated_at": version.created_at.isoformat()})
        assert stale.status_code == 409
        assert client.get("/api/patches").json() == catalog

        def restored_patch():
            data = versions.load_version(container, version.performance_id, version.id)
            return client.get("/api/patches/" + data.config["instruments"][0]["patchId"]).json()

        historical = restored_patch()
        assert historical["id"] != patch_id
        assert historical["graph"] == patch["graph"]
        assert restored_patch()["id"] == historical["id"]
        assert client.get(f"/api/patches/{patch_id}").json()["graph"] != historical["graph"]
        client.delete(f"/api/performances/{version.performance_id}")
        assert not container.performance_repository.version_asset_names()


def test_folder_database_tracks_working_copy_and_branches_atomically(tmp_path):
    import sqlite3
    from contextlib import closing

    from backend.app.models.performance import PerformanceCreateRequest, PerformanceUpdateRequest
    from backend.app.services.bundle_import_service import BundleImportPlan, apply_import_plan
    from backend.app.storage.project_folders import FOLDER_DB, folder_directory

    def contents(folder, project):
        path = tmp_path / "projects" / folder / FOLDER_DB
        with closing(sqlite3.connect(path)) as db:
            working = db.execute("SELECT name FROM performances WHERE id=?", (project,)).fetchall()
            tree = db.execute("SELECT id,parent_id FROM performance_versions WHERE performance_id=?", (project,)).fetchall()
            return working, set(tree)

    with _client(tmp_path) as client:
        container = client.app.state.container
        for name in ("Stage", "Stage/Final"):
            folder_directory(container.database.project_root, name, create=True)
        service = container.performance_service
        project = service.create_performance(PerformanceCreateRequest(name="Set", config={}, folder="Stage"))
        root = versions.create_version(container, VersionCreateRequest(
            performance_id=project.id, name="Set", label="Root", config={}))
        branch = versions.create_version(container, VersionCreateRequest(
            performance_id=project.id, parent_id=root.id, name="Set", label="Variation", config={}))
        tree = {(root.id, None), (branch.id, root.id)}
        assert contents("Stage", project.id) == ([("Set",)], tree)
        service.update_performance(project.id, PerformanceUpdateRequest(folder="Stage/Final", expected_updated_at=project.updated_at))
        assert contents("Stage", project.id) == ([], set())
        assert contents("Stage/Final", project.id) == ([("Set",)], tree)
        status = client.put(f"/api/performances/{project.id}", json={"folder": "Missing", "name": "Invalid"})
        assert status.status_code == 404
        assert contents("Stage/Final", project.id) == ([("Set",)], tree)
        # An older import client can replace the working copy without specifying a destination.
        plan = BundleImportPlan.model_validate({"performance": {
            "type": "update", "performanceId": project.id, "payload": {"name": "Encore", "config": {}},
        }})
        assert apply_import_plan(container, plan, {})["performance"]["folder"] == "Stage/Final"
        assert contents("Stage/Final", project.id) == ([("Encore",)], tree)
        service.delete_performance(project.id)
        assert contents("Stage/Final", project.id) == ([], set())


def test_legacy_catalog_migrates_existing_versions_to_root_and_can_move_them(tmp_path):
    import sqlite3
    from contextlib import closing

    from backend.app.storage.project_folders import FOLDER_DB

    with _client(tmp_path) as client:
        root = client.post("/api/performances/versions", json={"label": "First", "name": "Old song", "config": {}}).json()
    with closing(sqlite3.connect(tmp_path / "test.db")) as db:
        db.execute("ALTER TABLE performances DROP COLUMN folder")
        db.commit()
    with _client(tmp_path) as client:
        project = root["performance_id"]
        url = f"/api/performances/{project}"
        assert client.get(url).json()["folder"] == ""
        client.post("/api/performances/folders", json={"folder": "Recovered"})
        assert client.put(url, json={"folder": "Recovered"}).json()["id"] == project
        with closing(sqlite3.connect(tmp_path / "projects" / "Recovered" / FOLDER_DB)) as db:
            assert db.execute("SELECT id FROM performance_versions").fetchone() == (root["id"],)


def test_version_rename_and_create_race_allows_one_winner(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with _client(tmp_path) as client:
        save = "/api/performances/versions"
        payload = {"name": "Live", "config": {}}
        root = client.post(save, json={**payload, "label": "Root"}).json()
        project = root["performance_id"]
        gate = Barrier(2)

        def create():
            gate.wait()
            return client.post(save, json={**payload, "performance_id": project, "label": "Straße"}).status_code

        def rename():
            gate.wait()
            return client.patch(f"/api/performances/{project}/versions/{root['id']}", json={"label": "STRASSE"}).status_code

        with ThreadPoolExecutor(2) as pool:
            requests = [pool.submit(create), pool.submit(rename)]
            statuses = sorted(req.result() for req in requests)
        assert statuses in ([200, 409], [201, 409])
        rows = client.get(f"/api/performances/{project}/versions").json()
        assert sum(row["label"].casefold() == "strasse" for row in rows) == 1


def test_legacy_duplicate_labels_are_repaired_without_losing_branches(tmp_path):
    import sqlite3
    from contextlib import closing
    from io import BytesIO
    import json
    from zipfile import ZipFile
    from backend.app.storage.project_folders import FOLDER_DB

    with _client(tmp_path) as client:
        client.post("/api/performances/folders", json={"folder": "Live"})
        base = {"name": "Set", "config": {}, "folder": "Live"}
        root = client.post("/api/performances/versions", json={**base, "label": "Solo"}).json()
        project = root["performance_id"]
        for label in ("Other", "Solo (2)"):
            client.post("/api/performances/versions", json={**base, "performance_id": project, "label": label})
        url = f"/api/performances/{project}/versions"
        original = client.get(url).json()
        archive = client.get(f"/api/bundles/export/project/{project}").content

    with closing(sqlite3.connect(tmp_path / "test.db")) as db:
        db.execute("DROP INDEX uq_version_project_label")
        db.execute("ALTER TABLE performance_versions DROP COLUMN label_key")
        db.execute("UPDATE performance_versions SET label = 'SOLO' WHERE id = ?", (original[1]["id"],))
        db.commit()
    with _client(tmp_path) as reopened:
        expected = [original[0], {**original[1], "label": "SOLO (3)"}, original[2]]
        assert reopened.get(url).json() == expected
        with closing(sqlite3.connect(tmp_path / "projects" / "Live" / FOLDER_DB)) as disk:
            assert disk.execute("SELECT label FROM performance_versions WHERE id=?", (original[1]["id"],)).fetchone() == ("SOLO (3)",)
        output = BytesIO()
        with ZipFile(BytesIO(archive)) as source, ZipFile(output, "w") as dest:
            for path in source.namelist():
                contents = source.read(path)
                if path == "project.orch.json":
                    manifest = json.loads(contents)
                    manifest["versions"][1]["label"] = "  SOLO "
                    contents = json.dumps(manifest)
                dest.writestr(path, contents)
        imported = reopened.post("/api/bundles/import/project?folder=", content=output.getvalue()).json()
        labels = [r["label"] for r in reopened.get(f"/api/performances/{imported['id']}/versions").json()]
        assert labels == ["Solo", "SOLO (3)", "Solo (2)"]


def test_delete_updates_folder_and_reparents_children(tmp_path):
    import json
    import sqlite3
    from contextlib import closing
    from backend.app.storage.project_folders import FOLDER_DB

    with _client(tmp_path) as client:
        client.post("/api/performances/folders", json={"folder": "Stage"})
        container = client.app.state.container
        def save(label, project=None, parent=None):
            return versions.create_version(container, VersionCreateRequest(
                name="Song", config={}, label=label, folder="Stage", performance_id=project, parent_id=parent))
        root = save("Root")
        owner = root.performance_id
        middle = save("Middle", owner, root.id)
        last = save("Last", owner, middle.id)
        config = {"versionBase": {"performanceId": owner, "id": middle.id}, "tempo": 135}
        assert client.put(f"/api/performances/{owner}", json={"config": config}).status_code == 200
        before = client.get(f"/api/performances/{owner}").json()
        result = versions.delete_version(container, owner, middle.id, "reroot", [last.id])
        assert result["previous_updated_at"] == datetime.fromisoformat(before["updated_at"])
        assert result["updated_at"] > result["previous_updated_at"]
        assert client.get(f"/api/performances/{owner}").json()["config"]["versionBase"]["id"] == root.id
        with closing(sqlite3.connect(tmp_path / "projects" / "Stage" / FOLDER_DB)) as disk:
            assert dict(disk.execute("SELECT id,parent_id FROM performance_versions")) == {root.id: None, last.id: root.id}
            versions.delete_version(container, owner, root.id, "subtree", [last.id])
            assert disk.execute("SELECT count(*) FROM performance_versions").fetchone() == (0,)
            stored = disk.execute("SELECT config_json FROM performances WHERE id=?", (owner,)).fetchone()[0]
            config = json.loads(stored)
            assert "versionBase" not in config
            assert config["tempo"] == 135
