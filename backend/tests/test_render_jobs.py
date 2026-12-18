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
    directory = tmp_path / "orch-audio-test0000"
    directory.mkdir(mode=0o700)
    with render_jobs.lock_directory(directory):
        render_jobs.clean_abandoned()
        assert directory.exists()
    render_jobs.clean_abandoned()
    assert not directory.exists()


@pytest.mark.parametrize("action", ["cancel", "shutdown", "timeout", "cancel_normalized", "lose_client"])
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
        payload = _performance_csd_export_payload()
        decision = action in ("cancel_normalized", "lose_client")
        if decision:
            payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"][0]["params"]["value"] = 1.25
        submitted = manager.submit(
            PerformanceCsdExportRequest.model_validate(payload),
            dict(format="mp3", bits=16, bitrate=320, sampleRate=48000, normalize=False),
            "owner",
        )
        job = manager.jobs[submitted["id"]]
        if decision:
            for _ in range(400):
                if job.state["status"] == "awaiting_confirmation" or job.finished:
                    break
                time.sleep(0.05)
            assert job.state["status"] == "awaiting_confirmation", job.state
            assert not (job.directory / "encoder.pid").exists()
            with manager.lock:
                job.decide(normalize=True)
        for _ in range(200):
            if (job.directory / "encoder.pid").exists() or job.finished:
                break
            time.sleep(0.05)
        pid = int((job.directory / "encoder.pid").read_text())
        if action in ("cancel", "cancel_normalized"):
            with manager.lock:
                job.cancel()
                job.cancel()
        elif action == "lose_client":
            with manager.lock:
                job.seen -= manager.settings.render_lease + 1
        elif action == "shutdown":
            manager.close()
        for _ in range(200):
            if job.finished:
                break
            time.sleep(0.05)
        assert job.state["status"] == ("failed" if action == "timeout" else "cancelled")
        assert not render_supervisor.signal_group(pid, 0)
        assert not job.directory.exists() and job.lease.closed
        assert job.process.poll() is not None and not job.result.exists()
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


def test_reap_group_leader_during_permission_retry(monkeypatch):
    from unittest.mock import Mock

    proc = Mock(pid=123)
    # First poll races the worker's exit. The group still contains a child
    # after the leader is reaped. Only the final ESRCH confirms cleanup.
    proc.poll.side_effect = [None, -signal.SIGINT, -signal.SIGINT]
    probes = []

    def probe(pid, sig):
        probes.append(sig)
        if sig == 0 and proc.poll.call_count < 2:
            raise PermissionError()
        if proc.poll.call_count >= 3:
            raise ProcessLookupError()

    monkeypatch.setattr(render_supervisor.os, "killpg", probe)
    monkeypatch.setattr(render_supervisor.time, "sleep", lambda delay: None)
    render_supervisor.stop(proc)
    assert probes[:4] == [signal.SIGINT, 0, 0, 0]
    proc.wait.assert_called_once_with()


def test_group_permission_failure_is_not_success(monkeypatch):
    from unittest.mock import Mock

    monkeypatch.setattr(render_supervisor.os, "killpg", Mock(side_effect=PermissionError))
    monkeypatch.setattr(render_supervisor.time, "sleep", lambda delay: None)
    with pytest.raises(PermissionError):
        render_supervisor.signal_group(123, 0, process=Mock())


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
    manager.close()
    assert not manager.staging and not manager.jobs


def test_sweep_protects_active_and_ambiguous_directories(tmp_path, monkeypatch):
    from backend.app.services import render_jobs as jobs

    monkeypatch.setattr(jobs.tempfile, "gettempdir", lambda: str(tmp_path))

    def legacy(name):
        directory = tmp_path / ("orch-audio-" + name)
        directory.mkdir(mode=0o700)
        audio = directory / "audio.mp3"
        audio.write_bytes(b"result")
        os.utime(audio, (1, 1))
        os.utime(directory, (1, 1))
        return directory

    old = legacy("expired1")
    recent = legacy("recent01")
    os.utime(recent, None)
    unknown = legacy("unknown1")
    (unknown / "other").touch()
    os.utime(unknown, (1, 1))
    live = legacy("running1")
    (live / ".owner").touch()
    (live / "group").write_text(str(os.getpgrp()))
    outside = tmp_path / "unrelated"
    outside.mkdir()
    (outside / ".owner").touch()
    (tmp_path / "orch-audio-symlink1").symlink_to(outside)
    active = legacy("active01")
    with jobs.lock_directory(active):
        (active / ".owner").unlink()
        os.utime(active, (1, 1))
        jobs.clean_abandoned()
        assert not old.exists()
        for directory in (recent, unknown, live, active):
            assert (directory / "audio.mp3").read_bytes() == b"result"
        assert (outside / ".owner").exists()


def test_periodic_sweep_after_owner_crash(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from backend.app.services import render_jobs as jobs

    monkeypatch.setattr(jobs.tempfile, "gettempdir", lambda: str(tmp_path))
    monkeypatch.setattr(jobs, "SWEEP_INTERVAL", 0.03)
    manager = jobs.RenderJobs(SimpleNamespace(settings=None, gen_asset_service=None))
    directory = tmp_path / "orch-audio-crashed1"
    directory.mkdir(mode=0o700)
    try:
        with jobs.lock_directory(directory) as lease:
            (directory / "partial.wav").touch()
            child = subprocess.Popen(
                [sys.executable, "-c", "import time; time.sleep(30)"], pass_fds=lease.fds,
            )
        try:
            jobs.clean_abandoned()
            assert (directory / "partial.wav").exists()
        finally:
            child.kill()
            child.wait()
        for _ in range(100):
            if not directory.exists():
                break
            time.sleep(.02)
        assert not directory.exists()
    finally:
        manager.close()
    assert not manager.sweeper.is_alive()


def test_cancel_cleanup_retries_without_blocking_other_jobs(tmp_path, monkeypatch, caplog):
    from types import SimpleNamespace
    from backend.app.core.config import Settings
    from backend.app.services import render_jobs as jobs

    monkeypatch.setattr(jobs.tempfile, "gettempdir", lambda: str(tmp_path))
    manager = jobs.RenderJobs(SimpleNamespace(settings=Settings(), gen_asset_service=None))
    try:
        for key in ("blocked1", "healthy1"):
            directory = tmp_path / ("orch-audio-" + key)
            directory.mkdir(mode=0o700)
            job = jobs.Job(directory, "test", "wav")
            manager.jobs[key] = job
            job.cancel()
        blocked = manager.jobs["blocked1"]
        clear = jobs.clear_directory

        def fail_first(directory, keep=None):
            if directory == blocked.directory:
                raise PermissionError("busy")
            clear(directory, keep)

        monkeypatch.setattr(jobs, "clear_directory", fail_first)
        manager.tick()
        assert "cleanup pending" in caplog.text
        assert blocked.state["status"] == "cancelling"
        assert not manager.jobs["healthy1"].directory.exists()
        monkeypatch.setattr(jobs, "clear_directory", clear)
        jobs.clean_abandoned()
        assert (blocked.directory / ".owner").exists()
        blocked.retry_at = 0
        manager.tick()
        assert blocked.state["status"] == "cancelled"
        assert not blocked.directory.exists()
    finally:
        manager.close()


def test_interrupted_result_removal_preserves_marker_for_next_sweep(tmp_path, monkeypatch, caplog):
    from pathlib import Path
    from backend.app.services import render_jobs as jobs

    monkeypatch.setattr(jobs.tempfile, "gettempdir", lambda: str(tmp_path))
    directory = tmp_path / "orch-audio-expired2"
    directory.mkdir(mode=0o700)
    job = jobs.Job(directory, "test", "mp3")
    job.result.write_bytes(b"finished")
    job.finish({"status": "completed"})
    unlink = Path.unlink

    def busy(path, **kwargs):
        if path == job.result:
            raise PermissionError("busy")
        unlink(path, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "unlink", busy)
        jobs.RenderJobs.discard(job)
        assert "deferred to sweep" in caplog.text
        assert (directory / ".owner").is_file()
        assert job.result.exists()
    jobs.clean_abandoned()
    assert not directory.exists()


def test_render_decision_cannot_be_overwritten_by_late_worker_status(tmp_path):
    from types import SimpleNamespace

    from fastapi import HTTPException
    from backend.app.services.render_jobs import Job

    job = Job(tmp_path, "user", "wav")
    try:
        job.process = SimpleNamespace(poll=lambda: None)
        job.state = {"status": "awaiting_confirmation", "peak": 1.2}
        (tmp_path / "state.json").write_text('{"status": "awaiting_confirmation", "peak": 1.2}')
        job.decide(True)
        job.poll()
        assert job.state == {"status": "encoding", "peak": 1.2}
        with pytest.raises(HTTPException) as error:
            job.decide(False)
        assert error.value.status_code == 409
        assert (tmp_path / "decision").read_text() == "normalize"
        (tmp_path / "state.json").write_text('{"status": "finalizing"}')
        job.poll()
        assert job.state == {"status": "finalizing"}
    finally:
        job.lease.close()


@pytest.mark.parametrize("corruption", [
    {"channels": 1}, {"codec_name": "mp3"}, {"sample_rate": "44100"}, {"duration": "1.99"},
    {"bits_per_raw_sample": "16"}, None,
])
def test_probe_rejects_mistyped_truncated_or_damaged_encoder_results(tmp_path, monkeypatch, corruption):
    import json

    monkeypatch.chdir(tmp_path)
    for attr, value in {"result": "audio.flac", "options": {"format": "flac", "sampleRate": 48000, "bits": 24},
                        "info": {"durationSeconds": 2, "peak": .5}}.items():
        monkeypatch.setattr(render_supervisor, attr, value, raising=False)

    def probe(command, *, output):
        assert command[0] == "ffprobe" and command[-1] == "audio.flac"
        stream = dict(codec_name="flac", channels=2, sample_rate="48000", duration="2.0", bits_per_raw_sample="24")
        stream.update(corruption or {})
        output.write(json.dumps({"streams": [stream]}).encode())

    monkeypatch.setattr(render_supervisor, "run", probe)
    if corruption:
        with pytest.raises(RuntimeError, match="Invalid audio output"):
            render_supervisor.verify()
    else:
        render_supervisor.verify()
    assert json.loads((tmp_path / "state.json").read_text())["status"] == "finalizing"


@pytest.mark.parametrize("action", ["cancel", "timeout", "normalize", "continue", "space"])
def test_encoder_peak_wait_lifetime_and_disk_check(tmp_path, monkeypatch, action):
    from types import SimpleNamespace

    monkeypatch.chdir(tmp_path)
    options = dict(format="wav", bits=16, sampleRate=48000, normalize=False)
    for attr, value in {"info": {"peak": 2, "durationSeconds": 3}, "options": options,
                        "result": "audio.wav", "deadline": 0 if action == "timeout" else float("inf")}.items():
        monkeypatch.setattr(render_supervisor, attr, value, raising=False)
    commands = []
    monkeypatch.setattr(render_supervisor, "run", commands.append)
    monkeypatch.setattr(render_supervisor.select, "select", lambda *args: ([0] if action == "cancel" else [], [], []))
    if action == "cancel":
        with pytest.raises(render_supervisor.Cancelled):
            render_supervisor.encode()
    elif action == "timeout":
        with pytest.raises(RuntimeError, match="timed out"):
            render_supervisor.encode()
    else:
        (tmp_path / "decision").write_text("normalize" if action == "normalize" else "continue")
        if action == "space":
            monkeypatch.setattr(render_supervisor.shutil, "disk_usage", lambda _: SimpleNamespace(free=1))
            with pytest.raises(RuntimeError, match="Insufficient render space"):
                render_supervisor.encode()
        else:
            render_supervisor.encode()
            (command,) = commands
            filters = command[command.index("-af") + 1]
            assert ("volume=" in filters) == (action == "normalize")
            assert "dither_method=triangular" in filters
            return
    assert not commands and not (tmp_path / "audio.wav").exists()
