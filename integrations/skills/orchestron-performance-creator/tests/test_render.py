from hashlib import sha256
import json
import os
import struct
from zipfile import ZipFile

import pytest

from orchestron.cli import orchestron_cli as cli
from orchestron import render_audio


def stage(library, draft, level=.2):
    from backend.tests.api_test_support import _create_basic_patch

    patch = _create_basic_patch(library)
    if level != .2:
        original = library.get(f"/api/patches/{patch}").json()
        original["graph"]["nodes"][0]["params"]["value"] = level
        library.put(f"/api/patches/{patch}", json={"graph": original["graph"], "name": original["name"]}).raise_for_status()
    config = cli.empty_performance_config()
    config["instruments"] = [{"id": "tone", "patchId": patch, "midiChannel": 1}]
    cli.apply_score_spec_to_config(config, {"tracks": [
        {"type": "melodic", "channel": 1, "grid_pattern": "C3 . . .", "length_beats": 1}]})
    cli.save_edit_session(draft, {"name": "Render test", "config": config, "dirty": True})
    return draft.read_bytes()


def test_export_options_reach_backend_and_leave_staged_music_intact(tmp_path, draft, library, run_cli, monkeypatch):
    before = stage(library, draft)
    sent = []
    real = cli.ApiClient.download

    def capture(self, path, payload, output):
        sent.append(payload)
        return real(self, path, payload, output)

    monkeypatch.setattr(cli.ApiClient, "download", capture)
    target = tmp_path / "music.zip"
    command = ["edit", "export", "--output", target]
    run_cli(*command, "--no-samples-in-subfolder", error="csd_options")
    run_cli(*command, "--mode", "midi", "--controller-curve-tolerance", "4", error="csd_options")
    assert not sent and not target.exists()
    run_cli(*command, "--mode", "score", "--no-samples-in-subfolder", "--no-use-original-controller-curves",
            "--approximate-controller-curves", "--controller-curve-tolerance", "4")
    assert sent[0].items() >= {"samplesInSubfolder": False, "approximateControllerCurves": True,
                               "useOriginalControllerCurves": False, "controllerCurveTolerance": 4}.items()
    with ZipFile(target) as archive:
        assert any(name.endswith(".csd") for name in archive.namelist())
        assert not any(name.endswith(".mid") for name in archive.namelist())
    midi = tmp_path / "midi.zip"
    run_cli("edit", "export", "--output", midi, "--mode", "midi", "--no-samples-in-subfolder")
    with ZipFile(midi) as archive:
        assert any(name.endswith(".mid") for name in archive.namelist())
    assert draft.read_bytes() == before


def require_wav(run_cli):
    if "wav" not in run_cli("render", "capabilities")["formats"]:
        pytest.skip("Native Csound, ffmpeg and ffprobe required")


@pytest.mark.parametrize("bits,rate", [(32, 48000), (24, 44100)])
def test_render_real_stereo_audio_from_draft(library, draft, run_cli, tmp_path, bits, rate):
    require_wav(run_cli)
    before = stage(library, draft)
    path = tmp_path / "song.wav"
    result = run_cli("edit", "render", "--output", path, "--bits", bits, "--sample-rate", rate)
    assert result["status"] == "completed" and result["audio"]["sourcePeak"] == pytest.approx(.2)
    assert result["audio"]["frames"] == round(result["durationSeconds"] * rate)
    assert result["audio"]["channels"] == 2
    assert result["sha256"] == sha256(path.read_bytes()).hexdigest()
    if bits == 32:
        assert struct.unpack_from("<ff", path.read_bytes(), 44) == pytest.approx((.2, .2))
    run_cli("edit", "render", "--output", path, error="output_exists")
    assert draft.read_bytes() == before


def test_peak_decision_status_download_and_cancellation(library, draft, tmp_path, run_cli):
    require_wav(run_cli)
    before = stage(library, draft, level=2.0)
    job, wav = tmp_path / "private.json", tmp_path / "hot.wav"
    start = ["edit", "render", "--job-file", job, "--bits", "16"]
    receipt = run_cli(*start)
    assert "token" not in json.dumps(receipt)
    if os.name == "posix":
        assert job.stat().st_mode & 0o077 == 0
    credential = job.read_bytes()
    run_cli(*start, error="output_exists")
    run_cli("render", "status", job, url="http://other/api", error="wrong_server")
    assert job.read_bytes() == credential
    assert run_cli("render", "wait", job)["status"] == "awaiting_confirmation"
    assert run_cli("render", "status", job)["peak"] == pytest.approx(2)
    run_cli("render", "download", job, "--output", wav, error="render_not_ready")
    assert not wav.exists()
    run_cli("render", "continue", job, "--normalize")
    assert run_cli("render", "wait", job)["status"] == "completed"
    result = run_cli("render", "download", job, "--output", wav)
    assert not job.exists() and result["audio"]["bits"] == 16
    import wave
    with wave.open(str(wav), "rb") as audio:
        left, right = struct.unpack("<hh", audio.readframes(1))
        assert left / 32768 == pytest.approx(10 ** (-1 / 20), abs=.001)
        assert right == pytest.approx(left, abs=2)
    run_cli(*start)
    assert run_cli("render", "cancel", job)["status"] in ("cancelling", "cancelled")
    assert not job.exists() and draft.read_bytes() == before


def test_failure_leaves_no_partial_audio_and_cancels_only_own_job(library, draft, tmp_path, monkeypatch, run_cli):
    stage(library, draft)
    path = tmp_path / "silent.wav"
    get = cli.ApiClient.get
    monkeypatch.setattr(cli.ApiClient, "get", lambda self, route: {"formats": ["wav"]}
                        if route.endswith("/capabilities") else get(self, route))
    monkeypatch.setattr(cli.ApiClient, "submit_render", lambda *_: {"id": "mine", "token": "private"})
    calls = []

    def render(self, handle, method="GET", suffix="", output=None):
        calls.append((handle["id"], method))
        return {"status": "awaiting_confirmation", "peak": 2.5}
    monkeypatch.setattr(cli.ApiClient, "render_request", render)
    error = run_cli("edit", "render", "--output", path, error="peak_confirmation")
    assert error["peak"] == 2.5 and calls == [("mine", "GET"), ("mine", "DELETE")]
    assert not path.exists()
    path.write_bytes(b"RIFF" + bytes(64))
    with pytest.raises(ValueError, match="Incomplete WAV"):
        render_audio.inspect_audio(path, {"format": "wav", "sampleRate": 48000, "bits": 16},
                                  {"durationSeconds": 1, "peak": 1})


def test_performance_wav_opens_in_patch_creator(library, draft, run_cli, tmp_path):
    from pathlib import Path
    import subprocess

    require_wav(run_cli)
    skill = Path(__file__).resolve().parents[2] / "orchestron-patch-creator"
    python = skill / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        pytest.skip("Run make skill-deps to install the optional spectrogram environment.")
    stage(library, draft)
    audio = tmp_path / "take.wav"
    run_cli("edit", "render", "--output", audio, "--bits", "32")
    images = tmp_path / "images"
    subprocess.run([str(python), str(skill / "scripts/render_spectrograms.py"), str(audio), "--out-dir", str(images)],
                   cwd=tmp_path, check=True, timeout=180)
    for kind in ("mel", "stft"):
        png = (images / f"take.{kind}.png").read_bytes()
        assert png.startswith(b"\x89PNG\r\n\x1a\n")
        assert min(struct.unpack_from(">II", png, 16)) > 200
