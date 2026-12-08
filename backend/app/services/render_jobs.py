"""Single-server render queue. No child inherits another job's lifetime pipe."""

from dataclasses import dataclass, field
from typing import BinaryIO
from functools import lru_cache
import json
import logging
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from time import monotonic

from fastapi import HTTPException

from backend.app.engine.rust_worker.build import default_library
from backend.app.engine.ctcsound_loader import load_ctcsound_module
from backend.app.services.gen_asset_references import collect_referenced_gen_audio_stored_names_from_payload
from backend.app.services.performance_export_selection import select_performance_csd_instruments
from backend.app.services.performance_export_service import PerformanceExportService

LOG = logging.getLogger(__name__)
SUPERVISOR = Path(__file__).with_name("render_supervisor.py").resolve()
TERMINAL = {"completed", "failed", "cancelled"}


def lock_directory(directory: Path) -> BinaryIO:
    import fcntl

    handle = (directory / ".owner").open("a+b")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return handle
    except OSError:
        handle.close()
        raise


def clean_abandoned():
    # Both API and watchdog retain this lock. Never signal a PID from an old run.
    if os.name != "posix":
        return
    for directory in Path(tempfile.gettempdir()).glob("orch-audio-*"):
        try:
            if directory.is_symlink() or directory.stat().st_uid != os.getuid() or not (directory / ".owner").is_file():
                continue
            with lock_directory(directory):
                group = directory / "group"
                if group.exists():
                    try:
                        os.killpg(int(group.read_text()), 0)
                        continue
                    except ProcessLookupError:
                        pass
                shutil.rmtree(directory)
        except (OSError, ValueError):
            continue


@lru_cache
def formats():
    if os.name != "posix" or not shutil.which("ffprobe"):
        return []
    try:
        default_library()
        if load_ctcsound_module().libcsound.csoundGetSizeOfMYFLT() != 8:
            return []
        encoders = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], timeout=5, text=True)
    except (AttributeError, OSError, RuntimeError, subprocess.SubprocessError):
        return []
    return [
        name
        for name, codecs in {
            "wav": ["pcm_f32le", "pcm_s16le", "pcm_s24le"],
            "aiff": ["pcm_s16be", "pcm_s24be"],
            "flac": ["flac"],
            "mp3": ["libmp3lame"],
        }.items()
        if all(codec in encoders for codec in codecs)
    ]


@dataclass
class Job:
    directory: Path
    owner: str
    fmt: str
    reserved: int = 0
    lease: BinaryIO = field(init=False)
    token: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    state: dict = field(default_factory=lambda: {"status": "queued"})
    seen: float = field(default_factory=monotonic)
    started: float = 0
    finished: float = 0
    process: subprocess.Popen | None = None

    def __post_init__(self):
        self.lease = lock_directory(self.directory)

    @property
    def result(self):
        return self.directory / ("audio." + self.fmt)

    def cancel(self):
        if self.finished or self.state["status"] == "cancelling":
            return
        self.state = {"status": "cancelling"}
        if self.process:
            try:
                self.process.stdin.write(b"x")
                self.process.stdin.flush()
            except BrokenPipeError:
                pass

    def finish(self, state):
        if self.state["status"] == "cancelling":
            state = {"status": "cancelled"}
        for path in self.directory.iterdir():
            if path in (self.result, self.directory / ".owner") and state["status"] == "completed":
                continue
            if path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink()
        if state["status"] != "completed":
            self.directory.rmdir()
            self.lease.close()
        self.finished = monotonic()
        self.state = state

    def poll(self):
        path = self.directory / "state.json"
        if self.process.poll() is None:
            if path.exists() and self.state["status"] != "cancelling":
                current = json.loads(path.read_text())
                if current["status"] not in TERMINAL:
                    self.state = current
            return
        self.process.stdin.close()
        group = self.directory / "group"
        if group.exists():
            try:
                pid = int(group.read_text())
                if pid <= 1:
                    raise RuntimeError("Invalid render process group")
                os.killpg(pid, 9)
                return
            except ProcessLookupError:
                pass
        state = json.loads(path.read_text()) if path.exists() else {}
        if self.process.returncode or state.get("status") not in TERMINAL:
            state = {"status": "failed", "error": "Renderer stopped unexpectedly"}
        self.finish(state)

    def start(self):
        self.started = monotonic()
        self.state = {"status": "preparing"}
        env = dict(os.environ, PYTHONPATH=os.pathsep.join(str(Path(p).resolve()) for p in sys.path))
        self.process = subprocess.Popen(
            [sys.executable, str(SUPERVISOR)],
            stdin=subprocess.PIPE,
            cwd=self.directory,
            start_new_session=True,
            env=env,
            pass_fds=(self.lease.fileno(),),
            stderr=subprocess.DEVNULL,
        )


class RenderJobs:
    def __init__(self, container):
        formats()
        clean_abandoned()
        self.settings = container.settings
        self.store = container.gen_asset_service
        self.lock = threading.RLock()
        self.jobs = {}
        self.closed = False
        self.thread = None
        self.staging: dict[str, tuple[str, int]] = {}

    def submit(self, payload, options, owner):
        settings = self.settings
        if options["format"] not in formats():
            raise HTTPException(422, "Audio format unavailable")
        duration = PerformanceExportService._playback_duration_seconds(payload) + 2
        if duration > settings.render_max_duration:
            raise HTTPException(422, "Duration limit exceeded")
        with self.lock:
            active = [job for job in self.jobs.values() if not job.finished]
            if self.closed or len(active) + len(self.staging) >= settings.render_queue_size + settings.render_workers:
                raise HTTPException(429, "Render queue full")
            owned = sum(job.owner == owner for job in active)
            owned += sum(client == owner for client, _ in self.staging.values())
            if owned >= settings.render_client_limit:
                raise HTTPException(429, "Client render limit reached")
            # Reserve both stereo files. Workers also check actual extended tails before synthesis.
            required = round(duration * options["sampleRate"]) * 16 + 1048576
            reserved = sum(job.reserved for job in active) + sum(size for _, size in self.staging.values())
            if required + reserved > shutil.disk_usage(tempfile.gettempdir()).free:
                raise HTTPException(507, "Insufficient render space")
            key = secrets.token_hex(16)
            self.staging[key] = owner, required
        try:
            return self.stage(payload, options, owner, key, required)
        finally:
            with self.lock:
                self.staging.pop(key, None)

    def stage(self, payload, options, owner, key, required):
        # Asset copies may cross filesystems. Keep cancellation and heartbeats responsive.
        settings = self.settings
        job = Job(Path(tempfile.mkdtemp(prefix="orch-audio-")), owner, options["format"], reserved=required)
        try:
            inputs = job.directory / "inputs"
            inputs.mkdir()
            options.update(
                maxDuration=settings.render_max_duration,
                quota=settings.render_quota_bytes,
                timeout=settings.render_timeout,
            )
            (job.directory / "request.json").write_text(payload.model_dump_json(by_alias=True, exclude_unset=True))
            used = (job.directory / "request.json").stat().st_size
            selected = select_performance_csd_instruments(payload)
            names = collect_referenced_gen_audio_stored_names_from_payload(
                selected.model_dump(by_alias=True, mode="json")
            )
            with self.store.protect_references():
                for name in names:
                    source = self.store.resolve_audio_path(name)
                    used += source.stat().st_size
                    if used > settings.render_quota_bytes:
                        raise HTTPException(413, "Render inputs exceed temporary storage quota")
                    try:
                        os.link(source, inputs / source.name)
                    except OSError:
                        shutil.copyfile(source, inputs / source.name)
            if used >= settings.render_quota_bytes:
                raise HTTPException(413, "Render inputs exceed temporary storage quota")
            options["quota"] -= used
            (job.directory / "options.json").write_text(json.dumps(options))
            job.seen = monotonic()
            with self.lock:
                if self.closed:
                    raise HTTPException(503, "Renderer shutting down")
                del self.staging[key]
                self.jobs[key] = job
                if not self.thread:
                    self.thread = threading.Thread(target=self.monitor, daemon=True)
                    self.thread.start()
            return {"id": key, "token": job.token}
        except Exception:
            job.lease.close()
            with self.lock:
                self.jobs.pop(key, None)
            shutil.rmtree(job.directory, ignore_errors=True)
            raise

    def get(self, key, token):
        job = self.jobs.get(key)
        if not job or not token.isascii() or not secrets.compare_digest(job.token, token):
            raise HTTPException(404, "Unknown render job")
        job.seen = monotonic()
        return job

    def tick(self):
        running = 0
        queued = 0
        for key, job in list(self.jobs.items()):
            if job.finished:
                if self.closed or monotonic() - job.finished > self.settings.render_retention:
                    shutil.rmtree(job.directory, ignore_errors=True)
                    job.lease.close()
                    del self.jobs[key]
                continue
            if self.closed or monotonic() - job.seen > self.settings.render_lease:
                job.cancel()
            if job.process:
                job.poll()
            elif job.state["status"] == "cancelling":
                job.finish({"status": "cancelled"})
            elif running < self.settings.render_workers:
                try:
                    job.start()
                except OSError:
                    job.finish({"status": "failed", "error": "Cannot start renderer"})
            else:
                queued += 1
                job.state["position"] = queued
            if job.process and not job.finished:
                running += 1

    def monitor(self):
        while True:
            with self.lock:
                if not self.jobs:
                    self.thread = None
                    return
                try:
                    self.tick()
                except Exception:
                    LOG.exception("Render cleanup pending")
            time.sleep(0.15)

    def close(self):
        with self.lock:
            self.closed = True
            thread = self.thread
        if thread:
            thread.join()
