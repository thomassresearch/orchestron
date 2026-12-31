"""Protocol tests use an alternate alphabet and a tiny deterministic CPU adapter."""

from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import socket
import struct
import tempfile
from threading import Event, Thread
from time import monotonic, sleep
from zipfile import ZipFile, ZipInfo

import pytest

from backend.app.models.singer import input_key
from backend.app.services.singer_client import SingerClient, RendererError, stage
from backend.app.services.singer_preparation import SingerPreparation
from singer.install import members
from singer.jobs import Jobs
from singer.protocol import pronunciation, validate_request
from singer.server import Server, clear_stale


class Toy:
    profile = dict(
        digest="a" * 64,
        lexicon="b" * 64,
        recipe="toy",
        languages={"en": "toy"},
        inventory={"en": {"C": 7, "V": 11}},
        controls=[],
        sampleRate=48000,
        hop=480,
    )

    def lookup(self, lang, words):
        return {w: ["C", "V"] for w in words if w == "hello"}

    def nuclei(self, lang, phones):
        return [i for i, p in enumerate(phones) if p == "V"]


def plan(revision=0):
    return dict(
        words=["hello"],
        language="en",
        quality="final",
        recipe="toy",
        voice="a" * 64,
        lexicon="b" * 64,
        frames=4800,
        notes=[dict(pitch=60, start=0, end=4800, syllable=0, velocity=90)],
        takeRevision=revision,
    )


def request(p):
    return dict(protocol=1, plan=p, inputKey=input_key(p), owner="owner", request="id", priority=0, deadlineMs=5000)


def waveform(frames, value=0.125):
    size = frames * 8
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + size, b"WAVE", b"fmt ", 16, 3, 2, 48000, 384000, 8, 32, b"data", size
    )
    return header + struct.pack("<f", value) * (frames * 2)


def toy_worker(pipe):
    while True:
        p, rows, path = pipe.recv()
        if p["takeRevision"] == 1:
            os._exit(3)
        if p["takeRevision"] == 2:
            sleep(30)
        wav = waveform(p["frames"])
        path.write_bytes(wav)
        pipe.send(
            (
                "ready",
                dict(
                    voice=p["voice"],
                    lexicon=p["lexicon"],
                    recipe=p["recipe"],
                    channels=2,
                    sampleRate=48000,
                    members=1,
                    anchor=0,
                    frames=p["frames"],
                    bytes=len(wav),
                    alignment=[["V", 0, p["frames"]]],
                    digest=sha256(wav[44:]).hexdigest(),
                    wavDigest=sha256(wav).hexdigest(),
                ),
            )
        )


@pytest.fixture
def service(tmp_path):
    jobs = Jobs(tmp_path, toy_worker)
    # Keep AF_UNIX paths below the macOS limit even with long pytest node names.
    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        address = str(Path(tmp) / "test.sock")
        with Server(address, jobs, Toy(), "ready") as server:
            thread = Thread(target=server.serve_forever, args=(0.02,))
            thread.start()
            coordinator = SingerPreparation(SingerClient(address))
            try:
                yield coordinator, jobs
            finally:
                coordinator.close()
                server.shutdown()
                thread.join()
                jobs.close()


def test_alternate_adapter_and_limits():
    p = plan()
    assert validate_request(request(p), Toy())[0]["ids"] == [7, 11]
    p.update(overrides=[dict(word=0, alphabet="toy", phones=["V"], weights=[0.1])])
    assert pronunciation(p, Toy())[0]["manual"]
    p["notes"][0]["expression"] = {"breathiness": [[0, 0.5]]}
    with pytest.raises(ValueError, match="unsupported_control"):
        validate_request(request(p), Toy())
    for patch in [
        dict(frames=960001),
        dict(notes=plan()["notes"] * 257),
        dict(voice="c" * 64),
        dict(words=["+"]),
        dict(words=["unknown"]),
        dict(quality="low"),
        dict(path="/tmp"),
        dict(words=["hello"] * 257),
        dict(overrides=[dict(word=0, alphabet="arpabet-1", phones=["V"])]),
    ]:
        with pytest.raises(ValueError):
            validate_request(request(dict(plan(), **patch)), Toy())
    p = plan()
    p["notes"].append(dict(p["notes"][0], start=4900, end=6000))
    p["frames"] = 6000
    with pytest.raises(ValueError, match="invalid_continuation"):
        validate_request(request(p), Toy())


def test_coalescing_cancel_recovery_and_private_cache(service):
    coord, jobs = service
    a = coord.prepare("a", plan())
    b = coord.prepare("a", plan())
    assert a.cancel()
    take = b.result(8)
    assert take.path.read_bytes() == waveform(4800)
    assert coord.prepare("a", plan()).result() is take
    assert coord.prepare("another", plan()).result(5).path != take.path
    assert jobs.counts["ready"] == 2
    for revision, error in [(1, "worker_lost"), (2, "deadline")]:
        with pytest.raises(RendererError, match=error):
            coord.prepare("a", plan(revision), timeout=0.5 if revision == 2 else 5).result(8)
    assert coord.prepare("a", plan(3)).result(8).path.is_file()


def test_superseding_edit_reuses_phrase_during_release(service, monkeypatch):
    coord, jobs = service
    releasing, resume = Event(), Event()
    original = coord.client.job

    def pause_release(key, *, release=False):
        if release and not releasing.is_set():
            releasing.set()
            assert resume.wait(8)
        return original(key, release=release)

    monkeypatch.setattr(coord.client, "job", pause_release)
    first = coord.prepare("owner", plan())
    try:
        assert releasing.wait(8)
        assert first.cancel()
        assert coord.prepare("owner", plan()).cancel()
        replacement = coord.prepare("owner", plan())
        duplicate = coord.prepare("owner", plan())
        assert not replacement.done()
    finally:
        resume.set()
    take = replacement.result(8)
    assert duplicate.result(8) is take
    assert coord.prepare("owner", plan()).result(8) is take
    assert take.path.read_bytes() == waveform(4800)
    assert jobs.counts["released"] == 2


def test_job_pressure_idempotency_and_leases(service):
    coord, jobs = service
    client = coord.client
    body = request(plan(2))
    job = client.submit(body)
    assert client.submit(body)["id"] == job["id"]
    with pytest.raises(RendererError, match="idempotency_conflict"):
        client.submit(dict(body, priority=2))
    other = client.submit(dict(body, request="second"))
    with pytest.raises(RendererError, match="queue_full"):
        client.submit(dict(body, request="third"))
    for i in range(6):
        client.submit(dict(body, owner=f"other{i}"))
    with pytest.raises(RendererError, match="queue_full"):
        client.submit(dict(body, owner="overflow"))
    with jobs.condition:
        jobs.jobs[other["id"]].expires = 0
        jobs.condition.notify()
    sleep(0.1)
    assert client.job(other["id"])["state"] == "expired"
    client.job(job["id"], release=True)
    sleep(0.2)
    assert client.job(job["id"], release=True)["state"] == "cancelled"
    assert client.health()["queue"] <= 6


def test_epoch_change_cannot_publish(service, monkeypatch):
    coord, jobs = service
    original = coord.client.download

    def restart(*args):
        tmp = original(*args)
        jobs.epoch = os.urandom(16).hex()
        return tmp

    monkeypatch.setattr(coord.client, "download", restart)
    with pytest.raises(RendererError, match="stale_epoch"):
        coord.prepare("a", plan()).result(8)
    assert not coord.cache and not list(coord.folder.iterdir())


@pytest.mark.parametrize("change", ["nan", "truncated", "extra", "format", "checksum", "deadline"])
def test_malformed_transfer_is_atomic(tmp_path, change):
    raw = waveform(10, float("nan") if change == "nan" else 0.1)
    data = dict(frames=10, digest=sha256(raw[44:]).hexdigest(), wavDigest=sha256(raw).hexdigest())
    corrupt = {
        "truncated": raw[:-8],
        "format": raw.replace(b"WAVE", b"ABCD"),
        "extra": raw + b"x",
        "checksum": raw[:-1] + b"A",
    }
    with pytest.raises((ValueError, RendererError)):
        stage(BytesIO(corrupt.get(change, raw)), data, tmp_path, 0 if change == "deadline" else monotonic() + 3)
    assert not list(tmp_path.iterdir())


def test_installer_and_socket_safety(tmp_path):
    for name, mode in [("../model", 0), ("link", 0o120777), ("/tmp/model", 0)]:
        with ZipFile(BytesIO(), "w") as z:
            info = ZipInfo(name)
            info.external_attr = mode << 16
            z.writestr(info, b"model")
            with pytest.raises(ValueError):
                list(members(z))
    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        path = Path(tmp) / "s"
        path.touch()
        with pytest.raises(RuntimeError):
            clear_stale(path)
        path.unlink()
        with socket.socket(socket.AF_UNIX) as sock:
            sock.bind(str(path))
            sock.listen(1)
            with pytest.raises(RuntimeError):
                clear_stale(path)
        clear_stale(path)
        assert not path.exists()


def test_dropped_status_reattaches_to_same_inference(service, monkeypatch):
    coord, jobs = service
    original = coord.client.job
    dropped = False

    def interrupt(key, *, release=False):
        nonlocal dropped
        if not release and not dropped:
            dropped = True
            raise RendererError("unavailable")
        return original(key, release=release)

    monkeypatch.setattr(coord.client, "job", interrupt)
    assert coord.prepare("owner", plan()).result(8).path.is_file()
    assert jobs.counts["ready"] == jobs.counts["reattached"] == jobs.counts["released"] == 1


def test_cannot_revive_a_stale_lease_between_sweeps(service):
    coord, jobs = service
    body = request(plan(2))
    key = coord.client.submit(body)["id"]
    with jobs.condition:
        jobs.jobs[key].expires = 0
        assert jobs.access(key, "GET")["state"] == "expired"


def test_solo_protocol_bounds_and_revision():
    p = plan()
    p["frames"] = 960000
    p["notes"][0]["end"] = 960000
    validate_request(request(p), Toy())
    with pytest.raises(ValueError, match="input_mismatch"):
        validate_request(dict(request(p), inputKey="0" * 64), Toy())
    with pytest.raises(ValueError, match="protocol_mismatch"):
        validate_request(dict(request(p), protocol=2), Toy())
    with pytest.raises(ValueError, match="stale_catalog"):
        validate_request(request(dict(p, lexicon="c" * 64)), Toy())
    with pytest.raises(ValueError, match="short_note"):
        validate_request(request(dict(p, notes=[dict(p["notes"][0], end=1)])), Toy())


def test_reader_ignores_renderer_socket(monkeypatch, tmp_path):
    path = str(tmp_path / "renderer.sock")
    monkeypatch.setenv("ORCHESTRON_SINGER_SOCKET", path)
    monkeypatch.setenv("ORCHESTRON_SINGER_AUTHORING", "0")
    assert SingerClient().path is None
    monkeypatch.setenv("ORCHESTRON_SINGER_AUTHORING", "1")
    assert SingerClient().path == path


def test_release_ufr_staging_retry_and_offline_reuse(tmp_path, monkeypatch):
    from singer import provision, ufr

    destination = tmp_path / "ufr"
    previous = tmp_path / "previous"
    previous.touch()

    def interrupted(root, *, scratch):
        assert Path(scratch).parent == tmp_path
        root.mkdir()
        (root / "incomplete").touch()
        raise OSError("interrupted")

    monkeypatch.setattr(ufr, "install", interrupted)
    with pytest.raises(OSError, match="interrupted"):
        provision.install_ufr(destination)
    assert list(tmp_path.iterdir()) == [previous]

    def complete(root, *, scratch):
        root.mkdir()
        (root / "complete").touch()

    monkeypatch.setattr(ufr, "install", complete)
    provision.install_ufr(destination)
    assert (destination / "complete").exists()
    monkeypatch.setattr(ufr, "install", interrupted)
    verified = []
    monkeypatch.setattr(ufr, "verify", verified.append)
    provision.install_ufr(destination)
    assert verified == [destination]


@pytest.mark.parametrize("broken", ["chiaki", "ufr", None])
def test_release_installer_attempts_both_packs(monkeypatch, broken):
    from singer import provision

    calls = []

    def attempt(name):
        calls.append(name)
        if name == broken:
            raise ValueError("invalid archive")

    monkeypatch.setattr(provision.install, "install", lambda root, offline: attempt("chiaki"))
    monkeypatch.setattr(provision, "install_ufr", lambda destination: attempt("ufr"))
    if broken:
        with pytest.raises(SystemExit, match="1"):
            provision.main()
    else:
        provision.main()
    assert calls == ["chiaki", "ufr"]
