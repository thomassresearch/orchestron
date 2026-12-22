"""Portable Singer tests use repository Score fixtures and a deterministic stereo signal."""

from io import BytesIO
import json
from pathlib import Path
import zipfile

import pytest

from backend.app.services import singer_playback
from backend.tests.test_api import _client, _performance_csd_export_payload
from backend.tests.test_singer_assets import LocalSignal, VOICE
from backend.tools.singer_choir_performance import performance
from backend.tools.singer_playback_qualification import score


CSD = "/api/bundles/export/performance-csd"
NATIVE = "/api/bundles/export/performance"


def export_request(client, language="en", voice=VOICE, count=1, harmony=None, *, subdivide=False, members=False):
    patch = json.loads((Path(__file__).parent / "fixtures/patches/solo_singer.patch.json").read_text())
    created = client.post("/api/patches", json=patch).json()
    pin = {k: voice[k] for k in ("bankId", "version", "digest", "adapterRevision")}
    config = performance(created["id"], pin, language, size=count)
    if harmony:
        config["instruments"][0]["singer"]["harmony"] = harmony
    payload = _performance_csd_export_payload()
    native = payload["performanceExport"]
    native["patch_definitions"] = [dict(patch, sourcePatchId=created["id"])]
    native["performance"]["config"] = config
    track = score(language).model_dump(mode="json")
    track.update(track_id="score-1", instrument_id="choir-1")
    if subdivide:
        edits = json.loads((Path(__file__).parent / "fixtures/singer/layers.json").read_text())
        edits["lineupId"] = "choir-1"
        if members:
            edits["version"] = 2
            edits["edits"].extend(json.loads((Path(__file__).parent / "fixtures/singer/members.json").read_text()))
        first = track["pads"][0]
        for edit in edits["edits"]:
            edit["noteId"] = first["notes"][0]["id"]
        first["vocals"]["harmonyEdits"] = edits
        config["version"] = 43 if members else 42
        config["sequencer"]["clipArrangement"]["version"] = 15 if members else 14
        config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["harmonyEdits"] = edits
    payload["sequencerConfig"].update(step_count=160, playback_end_step=160, tracks=[], score_tracks=[track])
    body = dict(patch=created["id"], track=track, tempo=120, singer=config["instruments"][0]["singer"])
    response = client.post("/api/singer/prepare", json=body)
    assert response.status_code == 200, response.text
    config["singerTakes"] = dict(version=1, selections=[p["selection"] for p in response.json()["phrases"]])
    return payload


def archive(response):
    assert response.status_code == 200, response.text[:700]
    return zipfile.ZipFile(BytesIO(response.content))


@pytest.mark.parametrize("mode", ["score", "midiFile"])
@pytest.mark.parametrize("harmonize", [False, True])
def test_permitted_slices_and_exchange(tmp_path, monkeypatch, mode, harmonize):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        harmony = json.loads((Path(__file__).parent / "fixtures/singer/harmony.json").read_text())["harmony"]
        payload = export_request(client, count=3, harmony=harmony) if harmonize else export_request(client)
        payload["eventSource"] = mode
        payload["sequencerConfig"].update(playback_start_step=8, playback_end_step=16)
        with archive(client.post(CSD, json=payload)) as bundle:
            paths = bundle.namelist()
            (wave,) = [p for p in paths if "soundin." in p]
            assert len(bundle.read(wave)) == 44 + 24000 * 8
            csd = bundle.read(next(p for p in paths if p.endswith(".csd"))).decode()
            assert "diskin2" in csd and "__vcs_singer" not in csd
            assert any(p.endswith(".mid") for p in paths) == (mode == "midiFile")
        native = payload["performanceExport"]
        assert archive(client.post(NATIVE, json=native)).testzip() is None
        del native["performance"]["config"]["singerTakes"]
        assert client.post(CSD, json=payload).status_code == 409


@pytest.mark.parametrize("mode", ["score", "midiFile"])
@pytest.mark.parametrize("codec", ["flac", "opus", "mp3"])
def test_compressed_singer_slices(tmp_path, monkeypatch, mode, codec):
    from hashlib import sha256
    import subprocess

    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client)
        payload.update(eventSource=mode, singerAudioFormat=codec, samplesInSubfolder=mode == "score")
        payload["sequencerConfig"].update(playback_start_step=8, playback_end_step=16)
        with archive(client.post(CSD, json=payload)) as bundle:
            (name,) = [p for p in bundle.namelist() if "soundin." in p]
            assert ("/assets/" in name) == (mode == "score")
            data = bundle.read(name)
            assert len(data) < 24000 * 8
            readme = bundle.read(next(p for p in bundle.namelist() if p.endswith("README.txt"))).decode()
            assert codec in readme.lower() and sha256(data).hexdigest() in readme
            path = tmp_path / Path(name).name
            path.write_bytes(data)
            stream = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)
            ]))["streams"][0]
            assert (stream["codec_name"], stream["channels"], stream["sample_rate"]) == (codec, 2, "48000")
            if codec == "flac":
                assert stream["bits_per_raw_sample"] == "24"
            decoded = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-"])
            assert len(decoded) == 24000 * 8


def test_singer_encoder_failure_and_wav_fallback(tmp_path, monkeypatch):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client)
        monkeypatch.setenv("PATH", str(tmp_path))
        response = client.post(CSD, json=dict(payload, singerAudioFormat="opus"))
        assert response.status_code == 400 and "Choose WAV" in response.text
        with archive(client.post(CSD, json=payload)) as bundle:
            assert bundle.read(next(p for p in bundle.namelist() if "soundin." in p)).startswith(b"RIFF")


@pytest.mark.parametrize("harmonize", [False, True, "members"])
def test_native_conflicts_and_atomic_import(tmp_path, monkeypatch, harmonize):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path / "src") as client:
        harmony = json.loads((Path(__file__).parent / "fixtures/singer/harmony.json").read_text())["harmony"]
        harmony["parts"][1]["voiceDigest"] = VOICE["digest"]
        individual = harmonize == "members"
        payload = export_request(client, "de", count=12 if individual else 8, harmony=harmony if harmonize else None,
                                 subdivide=harmonize, members=individual)
        native = payload["performanceExport"]
        src = native["patch_definitions"][0]["sourcePatchId"]
        full = client.post(NATIVE, json=native)
        with archive(full) as zip:
            assert len(zip.namelist()) == 3
            corrupted = BytesIO()
            with zipfile.ZipFile(corrupted, "w") as bad:
                for name in zip.namelist():
                    data = zip.read(name)
                    if name.endswith(".wav"):
                        data = data[:-1] + bytes([data[-1] ^ 1])
                    bad.writestr(name, data)
        editable = client.post(NATIVE + "?editable_only=true", json=native).json()
        assert "singerTakes" not in editable["performance"]["config"]
        assert editable["performance"]["config"]["instruments"] == native["performance"]["config"]["instruments"]
        client.app.state.container.settings.bundle_import_zip_max_members = 2
        assert client.post(NATIVE, json=native).status_code == 413

    stage = "/api/bundles/import/stage"
    with _client(tmp_path / "low", gen_audio_assets_max_total_bytes=1000) as client:
        assert client.post(stage, content=full.content).status_code == 413
    with _client(tmp_path / "dst") as client:
        assets = client.app.state.container.session_service.singer_assets
        assert client.post(stage, content=corrupted.getvalue()).status_code == 400
        assert not list(assets.root.glob("*"))

        def commit():
            staged = client.post(stage, content=full.content)
            assert staged.status_code == 200, staged.text
            assert not list(assets.root.glob("*"))
            plan = dict(
                requireResolved=True,
                patches=[dict(type="create", sourcePatchId=src, id="new-patch", name="Imported Singer")],
                performance=dict(type="create", payload=dict(name="Imported", patchIds=["new-patch"])),
            )
            return client.post(stage + "/commit", headers={"X-Import-Token": staged.json()["token"]}, json=plan)

        from backend.app.api import bundles

        def fail(*args, **kwargs):
            assert len(list(assets.root.glob("*.wav"))) == 1
            raise ValueError("Failed DB commit")

        with monkeypatch.context() as m:
            m.setattr(bundles, "apply_import_plan", fail)
            assert commit().status_code == 400
        assert not list(assets.root.glob("*"))
        imported = commit()
        assert imported.status_code == 200, imported.text
        saved = client.get("/api/performances/" + imported.json()["performance"]["id"]).json()["config"]
        rack = saved["instruments"][0]
        if harmonize:
            assert rack["singer"]["harmony"] == harmony
            assert saved["sequencer"]["clipArrangement"]["version"] == (15 if individual else 14)
            assert saved["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["harmonyEdits"]["edits"][0]["segments"][1]["locked"]
        assert rack["id"] == "choir-1" and rack["patchId"] == "new-patch"
        assert saved["singerTakes"] == native["performance"]["config"]["singerTakes"]
        monkeypatch.delenv("ORCHESTRON_SINGER_SOCKET", raising=False)
        native["performance"]["config"] = saved
        native["patch_definitions"][0]["sourcePatchId"] = "new-patch"
        for mode in ("score", "midiFile"):
            payload["eventSource"] = mode
            assert archive(client.post(CSD, json=payload)).testzip() is None


def test_all_versions_share_audio_and_editable_transfer_is_explicit(tmp_path, monkeypatch):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path / "src") as client:
        document = export_request(client)["performanceExport"]["performance"]
        response = client.post("/api/performances/versions", json=dict(document, label="Original"))
        assert response.status_code == 201, response.text
        project = response.json()["performance_id"]
        url = "/api/bundles/export/project/" + project
        expected = document["config"]["singerTakes"]["selections"][0]["size"] + 44
        assert client.get(url + "/vocals").json() == dict(bytes=expected, voices=["test 1"])
        with archive(client.get(url)) as bundle:
            assert sum(n.endswith(".wav") for n in bundle.namelist()) == 1
        # Only a checkpoint still needs the audio.
        del document["config"]["singerTakes"]
        assert client.put("/api/performances/" + project, json=document).status_code == 200
        data = client.get(url).content
        with archive(client.get(url + "?editable_only=true")) as bundle:
            for name in bundle.namelist():
                assert not name.startswith("singer/")
                assert b"singerTakes" not in bundle.read(name)
    with _client(tmp_path / "dst") as client:
        restored = client.post("/api/bundles/import/project?folder=", content=data)
        assert restored.status_code == 201, restored.text
        project = "/api/performances/" + restored.json()["id"]
        version = client.get(project + "/versions").json()[0]
        state = client.post(project + "/versions/" + version["id"] + "/load").json()
        assert state["config"]["singerTakes"]["selections"][0]["size"] + 44 == expected
        assert len(list(client.app.state.container.session_service.singer_assets.root.glob("*.wav"))) == 1


def test_repeated_cuts_and_silent_parts(tmp_path, monkeypatch):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client)
        q = 20160
        track = payload["sequencerConfig"]["score_tracks"][0]
        track.update(
            pad_loop_enabled=True,
            clip_schedule=dict(
                end=4 * q,
                clips=[
                    dict(id=label, start=i * 2 * q, length=q // 2, offset=q, content=[dict(pad=0, length=20 * q)])
                    for i, label in enumerate(["cut", "repeat"])
                ],
            ),
        )
        payload["sequencerConfig"].update(playback_end_step=32)
        payload.update(eventSource="score", removeUnusedBranches=True, samplesInSubfolder=False)
        with archive(client.post(CSD, json=payload)) as bundle:
            (wave,) = [p for p in bundle.namelist() if "soundin." in p]
            assert "/assets/" not in wave and len(bundle.read(wave)) == 44 + 12000 * 8
            csd = bundle.read(next(p for p in bundle.namelist() if p.endswith(".csd"))).decode()
            assert csd.count(" 0.250000000000 1000") == 2
        config = payload["performanceExport"]["performance"]["config"]
        config.pop("singerTakes")
        config["mixer"]["strips"]["choir-1"]["mute"] = True
        with archive(client.post(CSD, json=payload)) as bundle:
            assert not any("soundin." in p for p in bundle.namelist())
        config["mixer"]["strips"]["choir-1"]["mute"] = False
        track["enabled"] = False
        with archive(client.post(CSD, json=payload)) as bundle:
            assert not any("soundin." in p for p in bundle.namelist())


@pytest.mark.parametrize("mode", ["midiFile", "score"])
def test_shared_sampler_isolated_exchange_and_live_width(tmp_path, monkeypatch, mode):
    import shutil
    import subprocess

    import mido
    import numpy as np

    from backend.tests.test_api import _sample_player_api_payload

    if not shutil.which("csound"):
        pytest.skip("Standalone Csound required")
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        kit, _ = _sample_player_api_payload(client)
        payload = export_request(client)
        payload.update(eventSource=mode, samplesInSubfolder=False, removeUnusedBranches=mode == "score")
        native = payload["performanceExport"]
        config = native["performance"]["config"]
        native["patch_definitions"].extend(kit["performanceExport"]["patch_definitions"])
        extra = kit["performanceExport"]["performance"]["config"]
        config["instruments"].extend(extra["instruments"])
        config["sampleAssets"] = extra["sampleAssets"]
        config["instruments"][0].update(performanceControllerMidiCCs={"__singer_width": 1})
        payload["sequencerConfig"]["tracks"] = kit["sequencerConfig"]["tracks"]
        folder = tmp_path / "Moved package"
        with archive(client.post(CSD, json=payload)) as bundle:
            assert sorted(Path(p).name for p in bundle.namelist() if "soundin." in p) == [
                "soundin.1000",
                "soundin.1001",
            ]
            bundle.extractall(folder)
        home = next(folder.iterdir())
        csd = next(home.glob("*.csd"))
        assert "kvocRackWidth = gk" in csd.read_text()

        def render():
            subprocess.run(["csound", "-m0", csd.name], cwd=home, timeout=20, check=True)
            data = next(home.glob("*.wav")).read_bytes()
            return np.frombuffer(data, dtype="<f4", offset=data.index(b"data") + 8).reshape(-1, 2)

        pcm = render()
        assert np.max(np.abs(pcm)) > 0.02
        if mode == "midiFile":
            path = next(home.glob("*.mid"))
            song = mido.MidiFile(path)
            channels = set()
            for track in song.tracks:
                for event in track:
                    if event.type in ("note_on", "note_off"):
                        channels.add(event.channel)
                        if event.channel == 1:
                            event.note = 60
            assert channels == {0, 1}
            song.save(path)
            np.testing.assert_array_equal(pcm, render())


@pytest.mark.parametrize("mode", ["midiFile", "score"])
def test_combined_asset_namespace(tmp_path, monkeypatch, mode):
    from base64 import b64encode
    import shutil
    import subprocess

    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.soundfont_support import tone_bank
    from backend.tests.test_api import _sample_player_api_payload
    from backend.tests.test_dx7 import FIXTURES, bank, read_sysex
    from backend.tests.test_performance_csd_selection import add_instrument
    from backend.tests.test_sample_player import SAMPLES

    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        kit, _ = _sample_player_api_payload(client)
        payload = export_request(client)
        payload.update(eventSource=mode, samplesInSubfolder=True)
        native = payload["performanceExport"]
        config = native["performance"]["config"]
        native["patch_definitions"].extend(kit["performanceExport"]["patch_definitions"])
        extra = kit["performanceExport"]["performance"]["config"]
        config["instruments"].extend(extra["instruments"])
        config["instruments"][-1]["midiChannel"] = 2
        config["sampleAssets"] = extra["sampleAssets"]

        def upload(name, content):
            result = client.post("/api/assets/gen-audio", headers={"X-File-Name": name}, content=content)
            assert result.is_success, result.text
            return result.json()

        gen = upload("source.wav", (SAMPLES / "mono.wav").read_bytes())
        sf = upload("tone.sf2", tone_bank())
        graph = _performance_csd_export_payload(
            gen_node_config=dict(
                mode="ftgen",
                tableNumber=5,
                startTime=0,
                tableSize=16384,
                routineNumber=1,
                normalize=True,
                sampleAsset=gen,
                sampleSkipTime=0,
                sampleFormat=0,
                sampleChannel=0,
            ),
            sfload_node_config=dict(sampleAsset=sf, samplePath=""),
        )["performanceExport"]["patch_definitions"][0]
        add_instrument(payload, "assets", 3, patch=graph)
        guitar = load_patch_fixture("steel_string_waveguide").graph.model_dump(mode="json")
        add_instrument(payload, "guitar", 4, patch={"graph": guitar})
        keys = load_patch_fixture("dx7").graph.model_dump(mode="json")
        add_instrument(payload, "keys", 5, patch={"graph": keys})
        dump = bank([read_sysex((FIXTURES / "tine_keys.syx").read_bytes())[0]] * 32)
        config["instruments"][-1]["dx7Banks"] = {"1": {"name": "keys.syx", "data": b64encode(dump).decode()}}
        track = kit["sequencerConfig"]["tracks"][0]
        payload["sequencerConfig"]["tracks"] = [dict(track, track_id=f"part{ch}", midi_channel=ch) for ch in (2, 3, 4, 5)]
        with archive(client.post(CSD, json=payload)) as bundle:
            names = bundle.namelist()
            assert len(names) == len(set(names))
            for suffix in (".syx", ".udo", ".sf2", "soundin.1000", "soundin.1001", "soundin.1002"):
                assert any("/assets/" in name and name.endswith(suffix) for name in names), names
            bundle.extractall(tmp_path / "moved")
        if shutil.which("csound"):
            home = next((tmp_path / "moved").iterdir())
            subprocess.run(["csound", "-m0", next(home.glob("*.csd")).name], cwd=home, check=True, timeout=30)


def test_transposed_repeats_never_reuse_unshifted_audio(tmp_path, monkeypatch):
    from backend.tests.test_clip_transposition import plan, wire

    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client)
        track = payload["sequencerConfig"]["score_tracks"][0]
        length = 20 * 20160
        schedule = wire(plans=[plan(entries=[(1, 0, 2)])], length=2 * length)
        schedule["clips"][0]["content"][0]["length"] = length
        track.update(clip_schedule=schedule, pad_loop_enabled=True)
        payload["sequencerConfig"].update(step_count=320, playback_end_step=320)
        assert client.post(CSD, json=payload).status_code == 409
        payload["sequencerConfig"].update(playback_end_step=160)
        assert archive(client.post(CSD, json=payload)).testzip() is None
        # The last part of this pad is silent after the German phrase.
        payload = export_request(client, "de")
        del payload["performanceExport"]["performance"]["config"]["singerTakes"]
        payload["sequencerConfig"].update(playback_start_step=156)
        with archive(client.post(CSD, json=payload)) as bundle:
            assert not any("soundin." in p for p in bundle.namelist())


@pytest.mark.parametrize("codec", ["wav", "opus"])
def test_prepared_download_bound_to_lease_and_payload(tmp_path, monkeypatch, codec):
    import time

    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client)
        if codec != "wav":
            payload["singerAudioFormat"] = codec
        owner = {"X-Render-Client": "private-qualification"}
        response = client.post(CSD + "/prepare", headers=owner, json=payload)
        assert response.status_code == 202, response.text
        handle = response.json()
        headers = {**owner, "X-Render-Job": handle["id"], "X-Render-Token": handle["token"]}
        path = "/api/render-jobs/" + handle["id"]
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            status = client.get(path, headers=headers).json()
            if status["status"] in {"failed", "completed"}:
                break
            time.sleep(0.15)
        assert status["status"] == "completed", status
        assert client.get(path + "/download", headers=headers).status_code == 409
        assert client.post(CSD, headers={**headers, "X-Render-Client": "another"}, json=payload).status_code == 404
        assert client.post(CSD, headers=headers, json=dict(payload, samplesInSubfolder=False)).status_code == 409
        assert client.post(CSD, headers=headers, json=dict(payload, singerAudioFormat="mp3")).status_code == 409
        with archive(client.post(CSD, headers=headers, json=payload)) as bundle:
            assert bundle.testzip() is None
            phrase = bundle.read(next(p for p in bundle.namelist() if "soundin." in p))
            assert phrase.startswith(b"OggS" if codec == "opus" else b"RIFF")
        assert client.post(CSD, headers=headers, json=payload).status_code == 404

def test_flac_rejects_out_of_range_samples(tmp_path):
    import struct

    from backend.app.services.singer_export import SingerEncodingError, write_phrase

    with pytest.raises(SingerEncodingError, match="full scale"):
        write_phrase(tmp_path / "soundin.1", struct.pack("<ff", -1.1, 0.0), "flac")


def test_harmony_range_diagnostic_targets_authored_note(tmp_path, monkeypatch):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client, count=3)
        track = payload["sequencerConfig"]["score_tracks"][0]
        settings = payload["performanceExport"]["performance"]["config"]["instruments"][0]
        singer = settings["singer"]
        singer["harmony"] = json.loads((Path(__file__).parent / "fixtures/singer/harmony.json").read_text())["harmony"]
        track["pads"][0]["notes"][0]["pitch"] = 127
        response = client.post("/api/singer/prepare", json=dict(patch=settings["patchId"], track=track,
                                                               tempo=120, singer=singer))
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail["part"] == 2 and detail["target"] > 127
        assert detail["note"] == "0" and "bar 1" in detail["code"]
        exported = client.post(CSD, json=payload)
        assert exported.is_error
        assert "Harmony 2" in exported.text and "bar 1" in exported.text
        assert "voice installation" not in exported.text


@pytest.mark.parametrize("kind", ["score", "sequencer"])
def test_reference_preflight_edit_deletion_and_export(tmp_path, monkeypatch, kind):
    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    with _client(tmp_path) as client:
        payload = export_request(client, count=3)
        seq = payload["sequencerConfig"]
        cfg = payload["performanceExport"]["performance"]["config"]
        singer = cfg["instruments"][0]["singer"]
        settings = json.loads((Path(__file__).parent / "fixtures/singer/harmony.json").read_text())["harmony"]
        singer["harmony"] = dict(settings, voiceLeading="adaptive", reference=dict(
            trackId="guide", kind=kind, interpretation="chords", patternId="guide-pat",
        ))
        track = seq["score_tracks"][0]
        pad = dict(pad_index=0, length_beats=4, pattern_id="guide-pat")
        guide = dict(track_id="guide", midi_channel=2, enabled=False, pads=[pad])
        if kind == "score":
            pad["notes"] = [dict(id=str(n), pitch=n, start_ticks=0, duration_ticks=20160) for n in (48, 52, 55)]
            guide_key, target = "reference_score", seq["score_tracks"]
        else:
            pad["steps"] = [[48, 52, 55]]
            guide_key, target = "reference_track", seq["tracks"]
        target.append(guide)
        req = dict(patch=cfg["instruments"][0]["patchId"], track=track, tempo=120, singer=singer)
        response = client.post("/api/singer/prepare", json={**req, guide_key: guide})
        assert response.status_code == 200, response.text
        cfg["singerTakes"] = dict(version=1, selections=[p["selection"] for p in response.json()["phrases"]])
        assert archive(client.post(CSD, json=payload)).testzip() is None
        # Move the reference chord by a semitone. The old selection cannot serve the new notes.
        if kind == "score":
            for n in pad["notes"]:
                n["pitch"] += 1
        else:
            pad["steps"] = [[49, 53, 56]]
        cached = client.post("/api/singer/prepare", json={**req, guide_key: guide, "saved_only": True,
                                                          "takes": cfg["singerTakes"]})
        assert cached.json() == {"phrases": []}
        assert client.post(CSD, json=payload).status_code == 409
        target.pop()
        assert client.post("/api/singer/prepare", json=req).status_code == 422
        result = client.post(CSD, json=payload)
        assert result.is_error and "Missing Singer reference track" in result.text
