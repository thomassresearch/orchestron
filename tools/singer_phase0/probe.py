"""Disposable CPU proof. Fixed fixtures only, one request at a time over AF_UNIX."""

import fcntl
import hashlib
import json
import os
import platform
import resource
import select
import shutil
import socket
import sys
import time
import zipfile
from pathlib import Path

import numpy as np

SOCKET = Path(os.getenv("SOCKET", "/ipc/phase0.sock"))
FIXTURE = Path("/fixtures/phrases.json")
BANK = Path("/voices")
DURATIONS = ("1.5", "4.5", "10", "20", "demo")


def install():
    # Only the pinned archives are accepted. No models enter the build context.
    from fetch_voice import SHA256, GERMAN_PACKS

    for name, digest in {"Chiaki.zip": SHA256, **GERMAN_PACKS}.items():
        source = Path("/archives") / name
        with source.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError(name)
        print(name, digest)
        if name == "Chiaki.zip":
            with zipfile.ZipFile(source) as archive:
                archive.extractall(BANK)
        else:
            shutil.copyfile(source, BANK / name)
    SOCKET.parent.chmod(0o770)
    os.chown(SOCKET.parent, 10001, 10001)


def groups_for(language, duration):
    import german
    from score import HOP, RATE, Note, layout, syllables

    german.FOLDER = BANK
    row = json.loads(FIXTURE.read_text())[language]
    syll = syllables(row["text"], language)
    notes = [Note(*n) for n in row["notes"]]
    if duration != "demo":
        # Preserve the lead, prosody and relative durations. Repeat once for 20 s.
        count = {"1.5": 2, "4.5": 5, "10": len(notes), "20": len(notes)}[duration]
        notes, syll = notes[:count], syll[:count]
        if duration == "20":
            end = notes[-1].end
            notes = notes + [Note(n.key, end + n.start, end + n.end) for n in notes]
            syll *= 2
        scale = round(float(duration) * RATE / HOP) / notes[-1].end
        notes = [Note(n.key, round(n.start * scale), round(n.end * scale)) for n in notes]
    return layout(notes, syll), sum(n.end - n.start for n in notes) * HOP / RATE


class Cancellable:
    def __init__(self, session):
        self.session = session
        self.client = None

    def run(self, *args):
        if select.select([self.client], [], [], 0)[0]:
            raise InterruptedError("client cancelled")
        return self.session.run(*args)


class CPU:
    def __init__(self, threads, lang):
        import onnxruntime
        from singer import Singer

        self.engine = Singer(threads, BANK / "Chiaki", language=lang)
        for name, model in self.engine.models.items():
            if model.get_providers() != ["CPUExecutionProvider"]:
                raise RuntimeError(model.get_providers())
            self.engine.models[name] = Cancellable(model)
        self.info = dict(
            provider="CPUExecutionProvider",
            sessions=len(self.engine.models),
            ort=onnxruntime.__version__,
            threads=threads,
        )

    def render(self, client, lang, duration):
        import soxr
        from score import RATE

        for model in self.engine.models.values():
            model.client = client
        groups, voiced = groups_for(lang, duration)
        before = time.perf_counter()
        audio, stages = self.engine.render(groups)
        synth = time.perf_counter() - before
        mono = soxr.resample(audio, RATE, 48000, quality="HQ")
        stereo = np.repeat(mono[:, None], 2, axis=1).astype("<f4")
        return stereo, dict(
            stages=stages, synth_s=synth, voiced_s=voiced, convert_s=time.perf_counter() - before - synth
        )


class Fake:
    info = {"provider": "synthetic"}

    def render(self, client, lang, duration):
        n = int(float(duration) * 48000)
        samples = np.zeros((n, 2), dtype="<f4")
        samples[7::1009, 0] = 0.5
        samples[17::523, 1] = -0.25
        return samples, {}


def send(client, info, data=b""):
    client.sendall(json.dumps(dict(info, size=len(data))).encode() + b"\n" + data)


def serve(threads, fake):
    engine = None
    active = None
    cancelled = 0
    with socket.socket(socket.AF_UNIX) as server, SOCKET.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if SOCKET.is_socket():
            SOCKET.unlink()
        server.bind(str(SOCKET))
        SOCKET.chmod(0o660)
        server.listen(2)
        try:
            while True:
                client, _ = server.accept()
                with client:
                    client.settimeout(180)
                    start = time.perf_counter()
                    cpu = time.process_time()
                    try:
                        command = client.makefile("rb").readline(64).decode().strip()
                        if command == "status":
                            send(
                                client,
                                dict(
                                    cancelled=cancelled,
                                    cpu_s=cpu,
                                    time_s=time.time(),
                                    active=active,
                                    cgroup_cpu=Path("/sys/fs/cgroup/cpu.stat").read_text()
                                    if Path("/sys/fs/cgroup/cpu.stat").exists()
                                    else None,
                                    rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                                    mode=oct(SOCKET.stat().st_mode & 0o777),
                                    arch=platform.machine(),
                                    python=platform.python_version(),
                                ),
                            )
                            continue
                        language, duration = command.split()
                        if language not in ("en", "de") or duration not in DURATIONS:
                            raise ValueError("unknown fixture")
                        cold = active != language
                        if cold:
                            engine = None
                            active = None
                            engine = Fake() if fake else CPU(threads, language)
                            active = language
                        loaded = time.perf_counter()
                        send(client, {"accepted": True})
                        audio, stats = engine.render(client, language, duration)
                        data = audio.tobytes()
                        stats.update(
                            engine.info,
                            cold=cold,
                            load_s=loaded - start if cold else 0,
                            language=language,
                            duration=duration,
                            audio_s=len(audio) / 48000,
                            sha256=hashlib.sha256(data).hexdigest(),
                            cpu_s=time.process_time() - cpu,
                            rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                            server_s=time.perf_counter() - start,
                        )
                        send(client, stats, data)
                    except (InterruptedError, ConnectionError, TimeoutError):
                        cancelled += 1
                    except Exception as e:
                        send(client, {"error": repr(e)})
        finally:
            SOCKET.unlink(missing_ok=True)


def receive(f):
    msg = json.loads(f.readline(16384))
    if "error" in msg:
        raise RuntimeError(msg["error"])
    return msg


def request(command, cancel=False):
    start = time.perf_counter()
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(300)
        for attempt in range(60):
            try:
                sock.connect(str(SOCKET))
                break
            except (ConnectionRefusedError, FileNotFoundError):
                if attempt == 59:
                    raise
                time.sleep(0.25)
        sock.sendall(command.encode() + b"\n")
        with sock.makefile("rb") as f:
            header = receive(f)
            if command == "status":
                return header, b""
            if cancel:
                time.sleep(0.1)
                return header, b""
            row = receive(f)
            if not 0 < row["size"] <= 8 * 1024**2:
                raise ValueError("invalid size")
            audio = f.read(row["size"])
            if len(audio) != row["size"] or hashlib.sha256(audio).hexdigest() != row["sha256"]:
                raise ValueError("truncated or corrupt result")
            x = np.frombuffer(audio, "<f4").reshape(-1, 2)
            if not np.isfinite(x).all() or np.max(abs(x)) == 0:
                raise ValueError("invalid signal")
            row.update(wall_s=time.perf_counter() - start, end_epoch=time.time(), peak=float(np.max(abs(x))))
            return row, audio


def bench(lang, count, until=0, matrix=True):
    print(json.dumps(request("status")[0]), flush=True)
    durations = ["demo"] * (count + 1)
    if matrix:
        durations += ["1.5", "4.5", "10", "20"] * 3
    i = 0
    while i < len(durations) or time.time() < until:
        duration = durations[i] if i < len(durations) else "demo"
        result, _ = request(lang + " " + duration)
        print(json.dumps(result), flush=True)
        i += 1


if __name__ == "__main__":
    mode, *args = sys.argv[1:]
    if mode == "install":
        install()
    elif mode == "serve":
        serve(int(args[0]) if args else 4, "fake" in args)
    elif mode in ("bench", "sustain"):
        bench(args[0], int(args[1]), float(args[2]) if len(args) > 2 else 0, matrix=mode == "bench")
    elif mode == "status":
        print(json.dumps(request("status")[0]))
    elif mode == "warmup":
        print(json.dumps(request("status")[0]))
        for language in ("en", "de"):
            print(json.dumps(request(language + " demo")[0]))
    elif mode == "smoke":
        print(json.dumps(request("status")[0]))
        print(json.dumps(request("en 1.5")[0]))
    elif mode == "check":
        before = request("status")[0]
        time.sleep(3)
        idle = request("status")[0]
        t = time.perf_counter()
        request(args[0] + " 20", cancel=True)
        after = request("status")[0]
        assert after["cancelled"] == before["cancelled"] + 1
        print(json.dumps(dict(idle_cpu_s=idle["cpu_s"] - before["cpu_s"], cancel_s=time.perf_counter() - t, **after)))
    elif mode == "take":
        result, audio = request(args[0] + " demo")
        Path(args[1]).write_bytes(audio)
        print(json.dumps(result))
    else:
        raise ValueError(mode)
