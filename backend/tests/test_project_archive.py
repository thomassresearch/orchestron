import json
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pytest

from backend.app.services import project_archive
from backend.tests.api_test_support import _client, _minimal_patch_payload


def test_project_archive_transfers_working_copy_sibling_takes_and_historical_audio(tmp_path):
    source = tmp_path / "source"
    target = tmp_path / "target"
    with _client(source) as client:
        container = client.app.state.container
        asset = container.gen_asset_service.resolve_audio_path("historic.wav")
        asset.write_bytes(b"historical sample")
        lead = _minimal_patch_payload(name="Lead")
        lead["graph"]["ui_layout"]["sfload_nodes"] = {"file": {"sampleAsset": {"stored_name": asset.name}}}
        patch = client.post("/api/patches", json=lead).json()
        config = {"instruments": [{"id": "lead", "patchId": patch["id"]}], "take": "root"}
        project = {"name": "Evening", "config": config, "description": "First"}
        root = client.post("/api/performances/versions", json={**project, "label": "Original"}).json()
        project_id = root["performance_id"]
        url = f"/api/performances/{project_id}"
        client.put("/api/patches/" + patch["id"], json={"graph": _minimal_patch_payload()["graph"]})

        def branch(label):
            return client.post(
                "/api/performances/versions",
                json={
                    **project,
                    "config": {**config, "take": label},
                    "label": label,
                    "parent_id": root["id"],
                    "performance_id": project_id,
                },
            ).json()

        left = branch("Studio")
        branch("Stage")
        # Legacy working copies can reference library patches without embedding them.
        working = {**config, "take": "working", "versionBase": {"performanceId": project_id, "id": left["id"]}}
        client.put(url, json={"description": "My working mix", "config": working})
        original_tree = client.get(url + "/versions").json()
        exported = client.get("/api/bundles/export/project/" + project_id)
        assert exported.status_code == 200, exported.text[:100]
        archive = exported.content
    with ZipFile(BytesIO(archive)) as zip_file:
        assert zip_file.read("audio/historic.wav") == b"historical sample"
        assert len([p for p in zip_file.namelist() if p.startswith("audio/")]) == 1
    with _client(target) as client:
        container = client.app.state.container
        # Preserve an unrelated destination patch, even when its source ID collides.
        from backend.app.models.patch import PatchCreateRequest

        container.patch_service.create_patch(
            PatchCreateRequest(**_minimal_patch_payload(name="Unrelated")), patch_id=patch["id"]
        )
        client.post("/api/performances/folders", json={"folder": "Tour/Live"})
        preview = client.post("/api/bundles/import/expand?preview=true", content=archive)
        assert preview.json() == {"format": "orchestron.project", "versionCount": 3, "name": "Evening"}
        assert not client.get("/api/performances").json()
        assert not container.gen_asset_service.resolve_audio_path("historic.wav").exists()
        staged = client.post("/api/bundles/import/stage", content=archive).json()
        assert staged["preview"] == preview.json()
        result = client.post("/api/bundles/import/project", params={"folder": "Tour/Live"},
                             headers={"X-Import-Token": staged["token"]})
        assert result.status_code == 201, result.text
        copy_id = result.json()["id"]
        assert copy_id != project_id
        url = f"/api/performances/{copy_id}"
        tree = client.get(url + "/versions").json()
        first, second, third = tree
        assert [v["label"] for v in tree] == ["Original", "Studio", "Stage"]
        assert [v["created_at"] for v in tree] == [v["created_at"] for v in original_tree]
        assert first["parent_id"] is None and second["parent_id"] == third["parent_id"] == first["id"]
        copy = client.get(url).json()
        assert copy["folder"] == "Tour/Live" and copy["description"] == "My working mix"
        assert copy["config"]["take"] == "working"
        assert copy["config"]["versionBase"] == {"performanceId": copy_id, "id": second["id"]}
        assert copy["config"]["instruments"][0]["patchId"] != patch["id"]
        assert client.get("/api/patches/" + patch["id"]).json()["name"] == "Unrelated"
        old = client.post(f"{url}/versions/{first['id']}/load").json()
        old_patch = client.get("/api/patches/" + old["config"]["instruments"][0]["patchId"]).json()
        assert old_patch["graph"] == patch["graph"]
        assert container.gen_asset_service.resolve_audio_path("historic.wav").read_bytes() == b"historical sample"
        assert (
            client.post(
                "/api/performances/versions",
                json={
                    **project,
                    "config": old["config"],
                    "label": "Encore",
                    "performance_id": copy_id,
                    "parent_id": first["id"],
                },
            ).status_code
            == 201
        )
        assert client.get(url).json() == copy
        again = client.post("/api/bundles/import/project", params={"folder": "Tour/Live"}, content=archive).json()
        assert again["name"] == "Evening (copy)" and again["id"] != copy_id


@pytest.mark.parametrize(
    "problem", ["cycle", "duplicate", "missing-parent", "missing-file", "invalid-base", "extra-audio"]
)
def test_invalid_project_archive_leaves_no_project_or_assets(tmp_path, problem):
    with _client(tmp_path) as client:
        base = {"name": "A", "config": {}, "label": "Original"}
        v = client.post("/api/performances/versions", json=base).json()
        client.post("/api/performances/versions", json={**base, "label": "Next", "performance_id": v["performance_id"]})
        response = client.get("/api/bundles/export/project/" + v["performance_id"])
        with ZipFile(BytesIO(response.content)) as archive:
            members = {key: archive.read(key) for key in archive.namelist()}
        manifest = json.loads(members[project_archive.MANIFEST])
        first, second = manifest["versions"]
        if problem == "cycle":
            second["parent_id"] = second["id"]
        elif problem == "duplicate":
            second["id"] = first["id"]
        elif problem == "missing-parent":
            second["parent_id"] = "missing"
        elif problem == "missing-file":
            del members[project_archive.version_member(1)]
        elif problem == "invalid-base":
            members[project_archive.WORKING] = json.dumps({"versionBase": {"id": "missing"}})
        else:
            members["audio/unused.wav"] = b"unused"
        members[project_archive.MANIFEST] = json.dumps(manifest)
        output = BytesIO()
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            for path, content in members.items():
                archive.writestr(path, content)
        result = client.post("/api/bundles/import/project?folder=", content=output.getvalue())
        assert result.status_code == 400, result.text
        assert len(client.get("/api/performances").json()) == 1
        assert not client.app.state.container.gen_asset_service.resolve_audio_path("unused.wav").exists()


def test_each_version_has_its_own_json_budget_and_zip_limits_still_apply(tmp_path):
    with _client(tmp_path, bundle_import_json_max_bytes=2048) as client:
        payload = {"name": "Many takes", "label": "One", "config": {"notes": "A" * 1450}}
        first = client.post("/api/performances/versions", json=payload).json()
        project = first["performance_id"]
        client.post("/api/performances/versions", json={**payload, "performance_id": project, "label": "Two"})
        archive = client.get(f"/api/bundles/export/project/{project}")
        assert archive.status_code == 200
        with ZipFile(BytesIO(archive.content)) as z:
            assert sum(entry.file_size for entry in z.infolist()) > 2048
            assert all(entry.file_size <= 2048 for entry in z.infolist())
        assert client.post("/api/bundles/import/project?folder=", content=archive.content).status_code == 201
    with _client(tmp_path, bundle_import_zip_max_members=3) as limited:
        assert limited.get(f"/api/bundles/export/project/{project}").status_code == 413
        assert limited.post("/api/bundles/import/project?folder=", content=archive.content).status_code == 413
