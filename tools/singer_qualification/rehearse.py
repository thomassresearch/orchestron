"""Rehearse trusted local image pairs with disposable volumes and no registry writes."""

import argparse
from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time
from uuid import uuid4
from zipfile import ZipFile

import httpx
import mido
import numpy as np

from backend.tests.test_singer_exports import CSD, NATIVE, export_request


def run(*args, env=None):
    return subprocess.check_output(args, text=True, env=env).strip()


class Pair:
    def __init__(self, args):
        self.project = "orch-qual-" + uuid4().hex
        self.args = args
        self.tag = args.candidate

    def compose(self, *args):
        return run(
            "docker",
            "compose",
            "-p",
            self.project,
            "-f",
            "docker-compose.release.yaml",
            "-f",
            "singer/qualification.yaml",
            "-f",
            "tools/singer_qualification/images.yaml",
            *args,
            env=dict(
                os.environ,
                QUALIFICATION_IMAGE=f"{self.args.repository}:{self.tag}",
                QUALIFICATION_SINGER_IMAGE=f"{self.args.repository}-singer:{self.tag}",
            ),
        )

    def start(self, tag, expected):
        self.tag = tag
        self.compose("up", "--wait", "--wait-timeout", "120", "--pull", "never", "-d", "orchestron", "singer")
        identifier = self.compose("ps", "-q", "singer")
        network, mounts, ports = (
            json.loads(run("docker", "inspect", "-f", "{{json .HostConfig.NetworkMode}}", identifier)),
            json.loads(run("docker", "inspect", "-f", "{{json .Mounts}}", identifier)),
            run("docker", "port", identifier),
        )
        assert network == "none" and not ports
        assert {m["Destination"] for m in mounts if m["Type"] == "volume"} == {"/run/orchestron-singer", "/models"}
        assert all(not m["RW"] for m in mounts if m["Destination"] == "/models")
        self.url = "http://" + self.compose("port", "orchestron", "8000")
        assert self.url.startswith("http://127.0.0.1:")
        self.wait(expected)
        print(tag, expected, flush=True)

    def wait(self, expected):
        for _ in range(100):
            try:
                if self.get("/api/singer/status")["status"] == expected:
                    self.get("/api/runtime-config")
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.2)
        raise RuntimeError((expected, self.get("/api/singer/status")))

    def get(self, path):
        return httpx.get(self.url + path, timeout=15, trust_env=False).raise_for_status().json()

    def post(self, path, **kw):
        if path == "/api/patches":
            kw["json"]["name"] += " " + str(len(self.get(path)))
        return httpx.post(self.url + path, timeout=240, trust_env=False, **kw).raise_for_status()

    def install(self, directory):
        self.compose(
            "run",
            "--rm",
            "--no-deps",
            "--pull",
            "never",
            "-v",
            f"{directory}:/archives:ro",
            "singer-install",
            "python",
            "-m",
            "singer.install",
            "--offline",
        )

    def stop_singer(self):
        self.compose("stop", "singer")
        self.wait("unavailable")


@contextmanager
def disposable(args):
    pair = Pair(args)
    try:
        yield pair
    finally:
        pair.compose("down", "--volumes", "--timeout", "10")


def check_selection(pair, path, payload):
    config = pair.get(path)["config"]
    expected = payload["performanceExport"]["performance"]["config"]
    assert config["singerTakes"] == expected["singerTakes"]
    assert config["sequencer"]["scoreTracks"] == expected["sequencer"]["scoreTracks"]
    binding = config["instruments"][0]
    result = pair.post(
        "/api/singer/prepare",
        json=dict(
            track=payload["sequencerConfig"]["score_tracks"][0],
            tempo=120,
            patch=binding["patchId"],
            singer=binding["singer"],
            takes=config["singerTakes"],
            saved_only=True,
        ),
    ).json()
    assert [p["selection"] for p in result["phrases"]] == config["singerTakes"]["selections"]


def transfer(pair, native, payload, lang):
    token = pair.post("/api/bundles/import/stage", content=native).json()["token"]
    definition = payload["performanceExport"]["patch_definitions"][0]
    patch_id = "imported-" + lang
    plan = dict(
        patches=[dict(type="create", id=patch_id, sourcePatchId=definition["sourcePatchId"], name="Voice " + lang)],
        performance=dict(type="create", payload=dict(name="Imported " + lang, patchIds=[patch_id])),
    )
    receipt = pair.post("/api/bundles/import/stage/commit", json=plan, headers={"X-Import-Token": token}).json()
    path = "/api/performances/" + receipt["performance"]["id"]
    check_selection(pair, path, payload)
    return path


def audio_job(pair, payload, rate):
    job = pair.post(
        f"/api/render-jobs?format=wav&sampleRate={rate}&bits=32&bitrate=320&normalize=false",
        headers={"X-Render-Client": uuid4().hex},
        json=payload,
    ).json()
    url = pair.url + "/api/render-jobs/" + job["id"]
    with httpx.Client(headers={"X-Render-Token": job["token"]}, timeout=30, trust_env=False) as client:
        for _ in range(600):
            state = client.get(url).raise_for_status().json()["status"]
            if state == "completed":
                return client.get(url + "/download").raise_for_status().content
            if state in ("failed", "cancelled"):
                raise RuntimeError(state)
            time.sleep(0.2)
    raise TimeoutError("audio job")


def pcm(data):
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    pos = 12
    while pos + 8 <= len(data):
        size = int.from_bytes(data[pos + 4 : pos + 8], "little")
        if data[pos : pos + 4] == b"data":
            samples = np.frombuffer(data[pos + 8 : pos + 8 + size], dtype="<f4").reshape(-1, 2)
            assert np.isfinite(samples).all() and 0.001 < np.max(abs(samples)) < 1
            return samples
        pos += 8 + size + size % 2
    raise ValueError("missing WAV data")


def moved_render(content, mode):
    with TemporaryDirectory() as d, ZipFile(BytesIO(content)) as bundle:
        assert bundle.testzip() is None
        root = Path(d)
        bundle.extractall(root)
        home = next(root.iterdir()).rename(root / "moved package")
        csd = next(home.glob("*.csd"))
        readme = (home / "README.txt").read_text()
        assert "Vocal: CHiAKi" in readme and "1.8.1" in readme and "csound " in readme
        assert all(s not in csd.read_text() for s in ("When the sun", "Dächern", "/app/", "/Users/", "/tmp/"))

        def render():
            subprocess.run(["csound", csd.name], cwd=home, capture_output=True, check=True, timeout=90)
            return pcm(csd.with_suffix(".wav").read_bytes())

        first = render()
        if mode == "midiFile":
            path = next(home.glob("*.mid"))
            midi = mido.MidiFile(path)
            changed = 0
            for track in midi.tracks:
                for message in track:
                    if message.type in ("note_on", "note_off"):
                        message.note += 2
                        changed += 1
            assert changed
            midi.save(path)
            assert np.array_equal(first, render())
        return first


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", required=True, help="Locally available app repository, companion adds -singer")
    parser.add_argument("--archives", required=True, type=Path)
    parser.add_argument("--previous", required=True, help="Last compatible tag capable of reading saved selections")
    parser.add_argument("--reader", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    archives = args.archives.resolve(strict=True)
    args.output.mkdir(parents=True, exist_ok=False)
    songs = {}
    with disposable(args) as pair:
        pair.start(args.candidate, "missing_bank")
        with TemporaryDirectory() as d:
            (Path(d) / "Chiaki.zip").write_bytes(b"corrupt")
            try:
                pair.install(d)
            except subprocess.CalledProcessError:
                pair.wait("missing_bank")
            else:
                raise AssertionError("Accepted corrupt archive")
        pair.install(archives)
        pair.compose("restart", "singer", "orchestron")
        pair.start(args.candidate, "ready")
        voice = pair.get("/api/singer/voices")["voices"][0]
        for lang in ("en", "de"):
            folder = args.output / lang
            folder.mkdir()
            payload = export_request(pair, lang, voice, 4)
            native = payload["performanceExport"]
            native["performance"]["name"] = "Qualification " + lang
            path = "/api/performances/" + pair.post("/api/performances", json=native["performance"]).json()["id"]
            content = pair.post(NATIVE, json=native).content
            (folder / "native.orch.zip").write_bytes(content)
            (folder / "request.json").write_text(json.dumps(payload))
            songs[lang] = path, payload, content
        pair.install(archives)
        pair.compose("kill", "-s", "SIGKILL", "singer")
        pair.start(args.candidate, "ready")
        pair.stop_singer()
        for lang, (path, payload, _) in songs.items():
            check_selection(pair, path, payload)
            folder = args.output / lang
            for mode in ("score", "midiFile"):
                for sub in (True, False):
                    settings = dict(payload, eventSource=mode, samplesInSubfolder=sub)
                    data = pair.post(CSD, json=settings).content
                    (folder / f"{mode}-{sub}.zip").write_bytes(data)
            for rate in (44100, 48000):
                (folder / f"{rate}.wav").write_bytes(audio_job(pair, payload, rate))

    # Both application services have exited. Invoke only native Csound in relocated folders.
    for lang in songs:
        folder = args.output / lang
        reference = pcm((folder / "48000.wav").read_bytes())
        other = pcm((folder / "44100.wav").read_bytes())
        assert abs(len(other) / 44100 - len(reference) / 48000) < 0.001
        for mode in ("score", "midiFile"):
            for sub in (True, False):
                audio = moved_render((folder / f"{mode}-{sub}.zip").read_bytes(), mode)
                assert np.array_equal(reference, audio)
        print(lang, len(reference), sha256(reference).hexdigest(), flush=True)

    with disposable(args) as pair:
        pair.start(args.previous, "missing_bank")
        paths = {lang: transfer(pair, data, payload, lang) for lang, (_, payload, data) in songs.items()}
        pair.install(archives)
        pair.compose("restart", "singer")
        pair.wait("ready")
        for tag in (args.reader, args.candidate, args.previous):
            pair.start(tag, "disabled" if tag == args.reader else "ready")
            for lang, path in paths.items():
                check_selection(pair, path, songs[lang][1])
        print("Upgrade and compatible rollback preserved both selections", flush=True)


if __name__ == "__main__":
    main()
