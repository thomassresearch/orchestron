"""Single-server render queue. No child inherits another job's lifetime pipe."""

from dataclasses import dataclass, field
from contextlib import ExitStack
import re
import stat
from functools import lru_cache
from hashlib import sha256
from backend.app.models.singer import take_manifest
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
from backend.app.services.render_cleanup import clear_directory

LOG = logging.getLogger(__name__)
SUPERVISOR = Path(__file__).with_name("render_supervisor.py").resolve()
TERMINAL = {"completed", "failed", "cancelled"}


SWEEP_INTERVAL = 300
ORPHAN_GRACE = 24 * 3600


class DirectoryLease(ExitStack):
    """Keep the directory inode locked even if the ownership file disappears."""

    def __init__(self, directory: Path, *, create: bool):
        import fcntl

        super().__init__()
        self.closed = False
        with ExitStack() as stack:
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            stack.callback(os.close, fd)
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.fds = (fd,)
            # Retain compatibility with watchdogs that only hold the marker lock.
            try:
                marker = os.open(".owner", os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK |
                                 (os.O_CREAT if create else 0), 0o600, dir_fd=fd)
            except FileNotFoundError:
                if create:
                    raise
            else:
                stack.callback(os.close, marker)
                owner = os.fstat(marker)
                if (not stat.S_ISREG(owner.st_mode) or owner.st_size or owner.st_nlink != 1
                        or owner.st_uid != os.getuid()):
                    raise ValueError("Invalid render ownership marker")
                fcntl.flock(marker, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.fds = (fd, marker)
            self.enter_context(stack.pop_all())

    def close(self):
        super().close()
        self.closed = True


def lock_directory(directory: Path) -> DirectoryLease:
    return DirectoryLease(directory, create=True)


def stale_unmarked(directory: Path, info: os.stat_result) -> bool:
    # Only recover the known legacy layout. Age alone never proves ownership.
    cutoff = time.time() - ORPHAN_GRACE
    if info.st_mtime > cutoff:
        return False
    entries = list(directory.iterdir())
    if not entries:
        return True
    if len(entries) != 1 or entries[0].name not in {"audio.wav", "audio.aiff", "audio.mp3", "audio.flac"}:
        return False
    audio = entries[0].lstat()
    return (stat.S_ISREG(audio.st_mode) and audio.st_uid == os.getuid()
            and audio.st_nlink == 1 and audio.st_mtime <= cutoff)


def clean_abandoned():
    if os.name != "posix":
        return
    for directory in Path(tempfile.gettempdir()).glob("orch-audio-*"):
        try:
            info = directory.lstat()
            if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                    or not re.fullmatch(r"orch-audio-[a-z0-9_]{8}", directory.name)):
                continue
            # Never compete with a new submission between mkdtemp and its first lock.
            if not (directory / ".owner").exists() and info.st_mtime > time.time() - ORPHAN_GRACE:
                continue
            with DirectoryLease(directory, create=False) as lease:
                locked = os.fstat(lease.fds[0])
                if not os.path.samestat(locked, directory.lstat()):
                    continue
                if len(lease.fds) == 1 and not stale_unmarked(directory, locked):
                    continue
                group = directory / "group"
                if group.is_symlink():
                    continue
                if group.exists():
                    if not stat.S_ISREG(group.lstat().st_mode):
                        continue
                    pid = int(group.read_text())
                    if pid <= 1:
                        continue
                    try:
                        os.killpg(pid, 0)
                        continue
                    except ProcessLookupError:
                        pass
                clear_directory(directory)
        except (BlockingIOError, FileNotFoundError):
            continue
        except (OSError, ValueError, OverflowError):
            LOG.warning("Cannot safely clean render directory %s, will retry", directory, exc_info=True)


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
    snapshot: str | None = None
    decided: bool = False
    lease: DirectoryLease = field(init=False)
    pending_finish: dict | None = None
    retry_at: float = 0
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

    def retention(self, settings):
        return min(settings.render_retention, 300) if self.fmt == "zip" else settings.render_retention

    def decide(self, normalize: bool):
        if self.state["status"] != "awaiting_confirmation" or self.decided:
            raise HTTPException(409, "No pending decision")
        temp = self.directory / "decision.tmp"
        temp.write_text("normalize" if normalize else "continue")
        os.replace(temp, self.directory / "decision")
        # The supervisor polls this file. A second request must not overwrite the accepted choice.
        self.decided = True
        self.state = {**self.state, "status": "encoding"}

    def cancel(self):
        if self.finished or self.state["status"] == "cancelling":
            return
        self.state = {"status": "cancelling"}
        if self.process and not self.process.stdin.closed:
            try:
                self.process.stdin.write(b"x")
                self.process.stdin.flush()
            except BrokenPipeError:
                pass

    def finish(self, state):
        if self.state["status"] == "cancelling":
            state = {"status": "cancelled"}
        self.pending_finish = state
        clear_directory(self.directory, self.result if state["status"] == "completed" else None)
        self.pending_finish = None
        if state["status"] != "completed":
            self.lease.close()
        self.finished = monotonic()
        self.state = state

    def poll(self):
        path = self.directory / "state.json"
        if self.process.poll() is None:
            if path.exists() and self.state["status"] != "cancelling":
                current = json.loads(path.read_text())
                if self.decided and current["status"] == "awaiting_confirmation":
                    return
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
            [sys.executable, str(SUPERVISOR), *map(str, self.lease.fds)],
            stdin=subprocess.PIPE,
            cwd=self.directory,
            start_new_session=True,
            env=env,
            pass_fds=self.lease.fds,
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
        self.stop_sweeps = threading.Event()
        self.sweeper = threading.Thread(target=self.sweep, daemon=True, name="render-cleanup")
        self.sweeper.start()

    def sweep(self):
        while not self.stop_sweeps.wait(SWEEP_INTERVAL):
            try:
                clean_abandoned()
            except Exception:
                LOG.exception("Render sweep failed, will retry")

    def submit(self, payload, options, owner):
        settings = self.settings
        if options["format"] != "zip" and options["format"] not in formats():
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
            if options["format"] == "zip":
                required = min(settings.render_quota_bytes, settings.bundle_import_zip_max_uncompressed_bytes * 2)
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
            snapshot = payload.model_dump_json(by_alias=True, exclude_unset=True).encode()
            (job.directory / "request.json").write_bytes(snapshot)
            if job.fmt == "zip":
                options["quota"] = min(options["quota"], required)
                job.snapshot = sha256(snapshot).hexdigest()
            used = (job.directory / "request.json").stat().st_size
            selected = select_performance_csd_instruments(payload)
            names = collect_referenced_gen_audio_stored_names_from_payload(
                selected.model_dump(by_alias=True, mode="json")
            )
            # Only managed, selected pairs can be staged. The worker verifies the
            # requested intervals and ignores missing dormant takes.
            manifest = selected.performance.config.singer_takes or payload.sequencer_config.singer_takes
            if manifest:
                target = inputs / "singer"
                target.mkdir()
                for ref in take_manifest(manifest)["selections"]:
                    for suffix in (".json", ".wav"):
                        name = ref["inputKey"] + "-" + ref["digest"] + suffix
                        source = Path(settings.gen_audio_assets_dir) / "singer" / name
                        if source.is_file():
                            used += source.stat().st_size
                            if used > options["quota"]:
                                raise HTTPException(413, "Singer inputs exceed temporary storage quota")
                            try:
                                os.link(source, target / name)
                            except OSError:
                                shutil.copyfile(source, target / name)
            with self.store.protect_references():
                for name in names:
                    source = self.store.resolve_audio_path(name)
                    used += source.stat().st_size
                    if used > options["quota"]:
                        raise HTTPException(413, "Render inputs exceed temporary storage quota")
                    try:
                        os.link(source, inputs / source.name)
                    except OSError:
                        shutil.copyfile(source, inputs / source.name)
            if used >= options["quota"]:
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
            with self.lock:
                self.jobs.pop(key, None)
            self.discard(job)
            raise

    def consume_csd(self, key, token, owner, payload):
        snapshot = sha256(payload.model_dump_json(by_alias=True, exclude_unset=True).encode()).hexdigest()
        with self.lock:
            job = self.get(key, token)
            if job.fmt != "zip" or job.owner != owner:
                raise HTTPException(404, "Unknown CSD preparation")
            if job.snapshot != snapshot or job.state["status"] != "completed":
                raise HTTPException(409, "Prepare this exact performance revision before download.")
            # On POSIX an open file stays readable after the lease directory is removed.
            output = job.result.open("rb")
            del self.jobs[key]
            self.discard(job)
            return output

    def get(self, key, token):
        job = self.jobs.get(key)
        if not job or not token.isascii() or not secrets.compare_digest(job.token, token):
            raise HTTPException(404, "Unknown render job")
        job.seen = monotonic()
        return job

    @staticmethod
    def discard(job):
        # Only called after process exit or before launch. The sweeper retries failures.
        try:
            if not job.lease.closed:
                clear_directory(job.directory)
        except OSError:
            LOG.warning("Render removal deferred to sweep: %s", job.directory, exc_info=True)
        finally:
            job.lease.close()

    def tick(self):
        running = 0
        queued = 0
        for key, job in list(self.jobs.items()):
            if job.finished:
                if self.closed or monotonic() - job.finished > job.retention(self.settings):
                    self.discard(job)
                    del self.jobs[key]
                continue
            if self.closed or monotonic() - job.seen > self.settings.render_lease:
                job.cancel()
            try:
                if job.pending_finish is not None:
                    if self.closed or monotonic() >= job.retry_at:
                        job.finish(job.pending_finish)
                elif job.process:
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
            except OSError:
                LOG.exception("Render cleanup pending for %s", job.directory)
                if job.pending_finish is not None:
                    job.retry_at = monotonic() + 5
                    if self.closed:
                        job.lease.close()
                        del self.jobs[key]
            if job.process and not job.finished and job.pending_finish is None:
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
        self.stop_sweeps.set()
        self.sweeper.join()
        if thread:
            thread.join()
