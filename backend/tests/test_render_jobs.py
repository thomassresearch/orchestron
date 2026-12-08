import os
import signal
import subprocess
import sys
import time

import numpy as np
import pytest

from backend.app.services import render_supervisor
from backend.app.services.audio_render import synthesize
from backend.app.services.performance_export_service import CapturedMidiEvent, PreparedAudio
from backend.app.services.render_jobs import formats


@pytest.mark.parametrize("rate", [44100, 48000])
def test_midi_delivery_between_ticks(rate, tmp_path, monkeypatch):
    if not formats():
        pytest.skip("Native renderer unavailable")
    monkeypatch.chdir(tmp_path)
    csd = f"""<CsoundSynthesizer>
<CsOptions>
-n -d -m0
</CsOptions>
<CsInstruments>
sr = {rate}
ksmps = 1
nchnls = 2
0dbfs = 1
massign 1, 1
instr 1
a1 init 0.125
outs a1, a1
endin
</CsInstruments>
<CsScore>
f 0 1
</CsScore>
</CsoundSynthesizer>"""
    events = [
        CapturedMidiEvent(frame / rate, bytes([status, 60, 100]), i)
        for i, (frame, status) in enumerate([(1031, 144), (2111, 128)])
    ]
    synthesize(PreparedAudio(csd, events, 1, [], {}, [], 1), rate, 4096)
    pcm = np.fromfile("master.wav", "<f4", offset=44).reshape((-1, 2))
    assert np.flatnonzero(pcm[:, 0]).tolist() == list(range(1031, 2111))


@pytest.mark.skipif(os.name != "posix", reason="POSIX supervisor")
def test_kill_uncooperative_worker(tmp_path):
    path = tmp_path / "started"
    proc = subprocess.Popen(
        [
            sys.executable,
            "-c",
            "import os,signal,time; signal.signal(2,signal.SIG_IGN); signal.signal(15,signal.SIG_IGN); "
            f"open({str(path)!r},'w').close();time.sleep(15)",
        ],
        start_new_session=True,
    )
    try:
        for _ in range(100):
            if path.exists():
                break
            time.sleep(0.02)
        assert path.exists()
        render_supervisor.stop(proc)
        assert proc.returncode == -signal.SIGKILL
        assert not render_supervisor.signal_group(proc.pid, 0)
    finally:
        proc.kill()
        proc.wait()


def test_supervisor_loses_backend_during_synthesis(tmp_path):
    import json
    from backend.app.services.render_jobs import Job

    if not formats():
        pytest.skip("Native renderer unavailable")
    directory = tmp_path / "private"
    directory.mkdir()
    (directory / "options.json").write_text(json.dumps({"format": "wav", "timeout": 60}))
    job = Job(directory, "user", "wav")
    job.start()
    try:
        for _ in range(200):
            if (directory / "group").exists():
                break
            time.sleep(0.01)
        group = int((directory / "group").read_text())
        job.process.stdin.close()
        job.process.wait(timeout=10)
        assert not render_supervisor.signal_group(group, 0)
        assert not directory.exists()
    finally:
        job.process.stdin.close()
        job.process.wait(timeout=10)
        job.lease.close()


def test_cleanup_skips_owned_jobs(tmp_path, monkeypatch):
    from backend.app.services import render_jobs

    if os.name != "posix":
        pytest.skip("POSIX supervisor")
    monkeypatch.setattr(render_jobs.tempfile, "gettempdir", lambda: str(tmp_path))
    directory = tmp_path / "orch-audio-test"
    directory.mkdir()
    with render_jobs.lock_directory(directory):
        render_jobs.clean_abandoned()
        assert directory.exists()
    render_jobs.clean_abandoned()
    assert not directory.exists()


@pytest.mark.parametrize("action", ["cancel", "shutdown", "timeout"])
def test_encoder_exit_is_verified(tmp_path, monkeypatch, action):
    """Hold the encoder stage open to exercise the same watchdog used by FFmpeg."""
    from backend.tests.test_api import _performance_csd_export_payload
    from backend.app.models.export import PerformanceCsdExportRequest
    from backend.app.core.config import Settings
    from backend.app.services.gen_asset_service import GenAssetService
    from backend.app.services.render_jobs import RenderJobs
    from types import SimpleNamespace

    if not formats():
        pytest.skip("Native renderer unavailable")
    script = tmp_path / "ffmpeg"
    script.write_text("#!/bin/sh\necho $$ > encoder.pid\nexec sleep 60\n")
    script.chmod(0o700)
    monkeypatch.setenv("PATH", f"{tmp_path}:{os.environ['PATH']}")
    manager = RenderJobs(
        SimpleNamespace(
            settings=Settings(render_timeout=5 if action == "timeout" else 30),
            gen_asset_service=GenAssetService(tmp_path / "inputs"),
        )
    )
    try:
        submitted = manager.submit(
            PerformanceCsdExportRequest.model_validate(_performance_csd_export_payload()),
            dict(format="mp3", bits=16, bitrate=320, sampleRate=48000, normalize=False),
            "owner",
        )
        job = manager.jobs[submitted["id"]]
        for _ in range(200):
            if (job.directory / "encoder.pid").exists() or job.finished:
                break
            time.sleep(0.05)
        pid = int((job.directory / "encoder.pid").read_text())
        if action == "cancel":
            with manager.lock:
                job.cancel()
        elif action == "shutdown":
            manager.close()
        for _ in range(200):
            if job.finished:
                break
            time.sleep(0.05)
        assert job.state["status"] == ("failed" if action == "timeout" else "cancelled")
        assert not render_supervisor.signal_group(pid, 0)
        assert not job.directory.exists()
    finally:
        manager.close()


def test_aligned_midi_archive_and_render_match(tmp_path, monkeypatch):
    """Compare the actual 48 kHz Master mix with an externally rendered CSD package."""
    from io import BytesIO
    import shutil
    import zipfile
    from backend.app.models.export import PerformanceCsdExportRequest
    from backend.app.services.audio_render import render
    from backend.app.services.compiler_service import CompilerService
    from backend.app.services.gen_asset_service import GenAssetService
    from backend.app.services.opcode_service import OpcodeService
    from backend.app.services.performance_export_service import PerformanceExportService
    from backend.tests.test_api import _performance_csd_export_payload

    if not formats() or not shutil.which("csound"):
        pytest.skip("External Csound and native renderer required")
    monkeypatch.chdir(tmp_path)
    raw = _performance_csd_export_payload()
    raw["performanceExport"]["performance"]["config"].update(
        version=18,
        instruments=[{"id": "source", "patchId": "patch-1", "midiChannel": 1}],
        audioGraph={"routes": [], "masterId": "$master", "insertOwners": {}},
        mixer={"strips": {"source": {"gainDb": -6.020599913279624}}, "sends": {}},
    )
    payload = PerformanceCsdExportRequest.model_validate(raw)
    store = GenAssetService(tmp_path / "inputs")
    compiler = CompilerService(opcode_service=OpcodeService(icon_prefix="/icons"), gen_asset_service=store)
    archive = PerformanceExportService(compiler, store).build_performance_csd_archive(payload)
    with zipfile.ZipFile(BytesIO(archive)) as bundle:
        bundle.extractall(tmp_path)
    subprocess.run(["csound", "-m0", "Offline_Export.csd"], cwd=tmp_path / "Offline_Export", check=True, timeout=20)
    (tmp_path / "request.json").write_text(payload.model_dump_json(by_alias=True, exclude_unset=True))
    render(dict(sampleRate=48000, maxDuration=30, quota=2**31))

    def pcm(path):
        data = path.read_bytes()
        return np.frombuffer(data, "<f4", offset=data.index(b"data") + 8)

    audio = pcm(tmp_path / "master.wav")
    assert audio.size == 2 * 48000 * 2.5
    assert audio.max() == pytest.approx(.05)
    np.testing.assert_array_equal(audio, pcm(tmp_path / "Offline_Export" / "Offline_Export.wav"))


def test_group_exit_retries_transient_permission_error(monkeypatch):
    calls = []

    def probe(pid, sig):
        calls.append((pid, sig))
        if len(calls) == 1:
            raise PermissionError()
        raise ProcessLookupError()

    monkeypatch.setattr(render_supervisor.os, "killpg", probe)
    assert render_supervisor.signal_group(123, 0) is False
    assert calls == [(123, 0), (123, 0)]


def test_staging_reserves_client_slot_and_disk_until_failure(monkeypatch):
    from types import SimpleNamespace

    from fastapi import HTTPException

    from backend.app.core.config import Settings
    from backend.app.services import render_jobs

    monkeypatch.setattr(render_jobs, "formats", lambda: ["wav"])
    monkeypatch.setattr(render_jobs, "clean_abandoned", lambda: None)
    monkeypatch.setattr(render_jobs.PerformanceExportService, "_playback_duration_seconds", lambda _: 1)
    monkeypatch.setattr(render_jobs.shutil, "disk_usage", lambda _: SimpleNamespace(free=4_000_000))
    manager = render_jobs.RenderJobs(SimpleNamespace(
        settings=Settings(render_client_limit=1), gen_asset_service=None,
    ))
    options = {"format": "wav", "sampleRate": 48000}

    def stage(*args):
        for client, expected in (("first", 429), ("second", 507)):
            with pytest.raises(HTTPException) as error:
                manager.submit(None, options, client)
            assert error.value.status_code == expected
        raise OSError("Cannot stage input")

    monkeypatch.setattr(manager, "stage", stage)
    with pytest.raises(OSError, match="Cannot stage input"):
        manager.submit(None, options, "first")
    assert not manager.staging and not manager.jobs
