from backend.tests.api_test_support import _client


def fragment():
    return {
        "version": 1,
        "operationId": "67152424-9f39-4246-9904-17096861d378",
        "name": "Groove",
        "source": "Sketch",
        "bpm": 128,
        "racks": [],
        "patterns": True,
        "devices": [{"lane": {"id": "a", "source": "score"}, "device": {"id": "a"}}],
        "content": {
            "version": 7,
            "length": 20160,
            "lanes": [
                {
                    "id": "a",
                    "source": "score",
                    "clips": [
                        {
                            "id": "window",
                            "name": "Verse",
                            "offset": 0,
                            "mode": "once",
                            "start": 0,
                            "length": 20160,
                            "children": [{"id": "rest", "restTicks": 20160}],
                        }
                    ],
                    "definitions": [],
                }
            ],
        },
    }


def test_material_lifecycle(tmp_path):
    path = "/api/song-materials"
    with _client(tmp_path) as client:
        body = fragment()
        saved = client.post(path, json=body)
        assert saved.status_code == 201, saved.text
        assert client.post(path, json=body).json() == saved.json()
        assert client.post(path, json={**body, "name": "Changed"}).status_code == 409
        url = path + "/" + saved.json()["id"]
        assert client.patch(url + "?revision=1", json={"name": "Bass", "tags": ["groove"]}).status_code == 200
        assert client.delete(url + "?revision=1").status_code == 409
    with _client(tmp_path) as client:
        assert client.get(path + "?q=bass").json()[0]["tags"] == ["groove"]
        assert client.get(url).json()["content"] == body["content"]
        assert client.post(url + "/resolve", json={"revision": 2}).json() == {}
        assert client.delete(url + "?revision=2").status_code == 200
        assert client.get(url).status_code == 404


def test_material_pins_assets_after_source_change_and_restores_once(tmp_path):
    from backend.app.services.gen_asset_references import garbage_collect_audio_assets
    from backend.tests.api_test_support import _minimal_patch_payload

    with _client(tmp_path, gen_audio_asset_gc_min_age_seconds=0) as client:
        container = client.app.state.container
        payload = _minimal_patch_payload(name="Sub")
        asset = container.gen_asset_service.resolve_audio_path("tone.wav")
        asset.write_bytes(b"stored test asset")
        payload["graph"]["ui_layout"]["sfload_nodes"] = {"sample": {"sampleAsset": {"stored_name": asset.name}}}
        original = client.post("/api/patches", json=payload).json()["id"]
        body = fragment()
        body.update(
            patterns=False,
            racks=[
                {"ownerId": "bass", "bindings": [{"binding": {"id": "bass", "patchId": original, "midiChannel": 1}}]}
            ],
        )
        response = client.post("/api/song-materials", json=body)
        assert response.status_code == 201, response.text
        path = "/api/song-materials/" + response.json()["id"] + "/resolve"
        assert client.post(path, json={"revision": 1}).json() == {original: [original]}
        client.put(f"/api/patches/{original}", json={"graph": _minimal_patch_payload()["graph"]})
        garbage_collect_audio_assets(container=container)
        assert asset.is_file()
        assert client.post(path, json={"revision": 1}).json() == {original: []}
        register = {"revision": 1, "register": [original]}
        restored = client.post(path, json=register).json()
        assert restored[original][0] != original
        assert client.post(path, json=register).json() == restored
        assert len(client.get("/api/patches").json()) == 2


def test_historical_material_uses_frozen_patch_without_switching_project(tmp_path):
    from backend.app.models.performance import VersionCreateRequest
    from backend.app.services import performance_versions
    from backend.tests.api_test_support import _minimal_patch_payload

    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_minimal_patch_payload(name="First")).json()
        binding = {"id": "voice", "patchId": patch["id"], "midiChannel": 1}
        checkpoint = performance_versions.create_version(
            client.app.state.container,
            VersionCreateRequest(name="Song", label="First", config={"version": 22, "instruments": [binding]}),
        )
        assert client.put("/api/patches/" + patch["id"], json={"name": "Edited"}).status_code == 200
        body = {
            **fragment(),
            "patterns": False,
            "racks": [{"ownerId": "voice", "bindings": [{"binding": binding}]}],
            "patchRevisions": {patch["id"]: patch["updated_at"]},
        }
        assert client.post("/api/song-materials", json=body).status_code == 409
        response = client.post("/api/song-materials", json={**body, "checkpoint": checkpoint.id})
        assert response.status_code == 201, response.text
        assert response.json()["sounds"] == ["First"]
        assert [p["name"] for p in client.get("/api/patches").json()] == ["Edited"]
        assert client.delete("/api/performances/" + checkpoint.performance_id).status_code == 204
        assert client.get("/api/song-materials/" + response.json()["id"]).json()["sounds"] == ["First"]
