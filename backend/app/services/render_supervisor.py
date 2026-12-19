"""Standalone watchdog. Its stdin is a private lifetime pipe owned by FastAPI."""

import ctypes
import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import sys
import time


def delegated_group():
    if sys.platform == "linux":
        try:
            relative = next(
                line[3:] for line in Path("/proc/self/cgroup").read_text().splitlines() if line.startswith("0::")
            )
            root = Path("/sys/fs/cgroup")
            parent = (root / relative.lstrip("/")).resolve()
            if parent.is_relative_to(root) and (parent / "cgroup.kill").exists():
                group = parent / Path.cwd().name
                group.mkdir()
                return group
        except (StopIteration, OSError):
            pass
    return None


class Cancelled(Exception):
    pass


def publish(**fields):
    Path("state.tmp").write_text(json.dumps(fields))
    os.replace("state.tmp", "state.json")


def check():
    if select.select([0], [], [], 0)[0]:
        raise Cancelled()
    if time.monotonic() > deadline:
        raise RuntimeError("Render timed out")


def signal_group(pid, sig, *, process=None):
    # Darwin may briefly report EPERM during teardown, before the group
    # disappears. Only ESRCH proves absence. A persistent permission failure
    # leaves the group marker for the independent API monitor to reconcile.
    for attempt in range(21):
        try:
            os.killpg(pid, sig)
            return True
        except ProcessLookupError:
            return False
        except PermissionError:
            # The leader can exit between poll() and killpg(). Reap it on
            # retry, but never infer that the entire group exited from poll().
            if process is not None:
                process.poll()
            if attempt == 20:
                raise
            time.sleep(0.025)


def stop(process, group=None):
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGKILL):
        if sig == signal.SIGKILL and group:
            (group / "cgroup.kill").write_text("1")
        if not signal_group(process.pid, sig, process=process):
            break
        until = time.monotonic() + 2
        while time.monotonic() < until:
            process.poll()
            if not signal_group(process.pid, 0, process=process):
                break
            time.sleep(0.05)
    process.wait()
    while signal_group(process.pid, signal.SIGKILL):
        time.sleep(0.1)

    if group:
        while "populated 1" in (group / "cgroup.events").read_text():
            (group / "cgroup.kill").write_text("1")
            time.sleep(0.05)


def child_setup():
    try:
        os.nice(5)
    except OSError:
        pass
    if sys.platform == "linux":
        if group:
            (group / "cgroup.procs").write_text("0")
        libc = ctypes.CDLL(None)
        if libc.prctl(1, signal.SIGKILL, 0, 0, 0) or os.getppid() != supervisor:
            os._exit(1)


def run(command, *, synth=False, output=None):
    check()
    proc = subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=output or subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        preexec_fn=child_setup,
        # Protect the interval before the worker group is recorded, even if both parents die.
        pass_fds=lease_fds,
    )
    try:
        Path("group").write_text(str(proc.pid))
        while proc.poll() is None:
            check()
            if synth and Path("update.json").exists():
                update = json.loads(Path("update.json").read_text())
                if update["status"] != "failed":
                    publish(**update)
            if Path("progress").exists():
                with open("progress", "rb") as f:
                    f.seek(max(0, os.fstat(f.fileno()).st_size - 2048))
                    times = [line[12:] for line in f.read().splitlines() if line.startswith(b"out_time_us=")]
                if times and times[-1].isdigit():
                    publish(status="encoding", encodedSeconds=int(times[-1]) / 1e6, **info)
            time.sleep(0.1)
        if proc.returncode:
            if synth and Path("update.json").exists():
                raise RuntimeError(json.loads(Path("update.json").read_text()).get("error", "Synthesis failed"))
            raise RuntimeError("Audio processing failed")
    finally:
        stop(proc, group)
        Path("group").unlink(missing_ok=True)


def encode():
    fmt, bits, rate = options["format"], options["bits"], options["sampleRate"]
    peak = info["peak"]
    normalize = options["normalize"]
    if peak > 1 and not normalize and (fmt != "wav" or bits != 32):
        publish(status="awaiting_confirmation", **info)
        while not Path("decision").exists():
            check()
            time.sleep(0.2)
        normalize = Path("decision").read_text() == "normalize"
    if fmt == "wav" and bits == 32 and not normalize:
        os.replace("master.wav", result)
        return
    publish(status="encoding", **info)
    filters = []
    if normalize and peak:
        filters.append(f"volume={10 ** (-1 / 20) / peak:.17g}:precision=double")
    if fmt != "mp3" and bits < 32:
        sample = "s16" if bits == 16 else "s32"
        filters.append(f"aresample=osf={sample}:output_sample_bits={bits}:dither_method=triangular")
    codec = {
        "wav": f"pcm_{'f' if bits == 32 else 's'}{bits}le",
        "aiff": f"pcm_s{bits}be",
        "flac": "flac",
        "mp3": "libmp3lame",
    }[fmt]
    args = ["ffmpeg", "-nostdin", "-v", "error", "-progress", "progress", "-i", "master.wav"]
    if filters:
        args += ["-af", ",".join(filters)]
    if fmt == "mp3":
        args += ["-b:a", f"{options['bitrate']}k"]
    if shutil.disk_usage(".").free < rate * info["durationSeconds"] * 8 + 1048576:
        raise RuntimeError("Insufficient render space")
    run([*args, "-c:a", codec, result])
    Path("progress").unlink(missing_ok=True)


def verify():
    publish(status="finalizing", **info)
    with open("probe", "wb") as output:
        run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", result], output=output)
    (stream,) = json.loads(Path("probe").read_text())["streams"]
    fmt = options["format"]
    expected = {"wav": "pcm_", "aiff": "pcm_", "mp3": "mp3", "flac": "flac"}[fmt]
    if (
        not stream["codec_name"].startswith(expected)
        or stream["channels"] != 2
        or int(stream["sample_rate"]) != options["sampleRate"]
        or abs(float(stream["duration"]) - info["durationSeconds"]) > (0.1 if fmt == "mp3" else 0.0001)
        or (fmt != "mp3" and int(stream.get("bits_per_raw_sample") or stream["bits_per_sample"]) != options["bits"])
    ):
        raise RuntimeError("Invalid audio output")


def supervise():
    global info
    publish(status="preparing")
    run([sys.executable, "-m", "backend.app.services.audio_render", os.getcwd()], synth=True)
    info = json.loads(Path("update.json").read_text())
    info.pop("status")
    if options["format"] != "zip":
        encode()
        verify()
    check()
    publish(status="completed", **info)


if __name__ == "__main__":
    from render_cleanup import clear_directory

    lease_fds = tuple(map(int, sys.argv[1:]))
    supervisor = os.getpid()
    group = delegated_group()
    options = json.loads(Path("options.json").read_text())
    deadline = time.monotonic() + options["timeout"]
    result = "audio." + options["format"]
    try:
        supervise()
    except Cancelled:
        publish(status="cancelled")
        if not os.read(0, 1):  # backend died
            try:
                clear_directory(Path.cwd())
            except OSError as exc:
                # The next API sweep retries after this watchdog releases the locks.
                print(f"Deferred render cleanup: {exc}", file=sys.stderr)
    except Exception as exc:
        publish(status="failed", error=str(exc)[:512])
    finally:
        if group:
            group.rmdir()
