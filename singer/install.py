"""Provision only reviewed files. No paths, revisions or download URLs from projects."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path("/models")
REVISION = "507f6be1e8275c59522da86e8727a561b207a5e9"
OPENUTAU = "1d5480d20c81f1e2c35ca28693b35310ada0fb21"
G2P = f"https://raw.githubusercontent.com/openutau/OpenUtau/{OPENUTAU}/OpenUtau.Core/G2p/Data/"
ARCHIVES = {
    "Chiaki.zip": (
        451351649,
        "3fed3be7766f8f5c87be031fa808f74b7fdfa87a5db5fc3577839dcb84668ef8",
        f"https://huggingface.co/chiakic/chiaki-diffsinger/resolve/{REVISION}/",
    ),
    "g2p-de-marzipan.zip": (1667265, "a991a6aefb2de24e326d186c4dfae4bb7b8c871ae58d29fc379133acc642595c", G2P),
    "g2p-de.zip": (1887996, "632de5830101038765de92679a3fddfcc216c1ad068ff8df7220c1d44bf811ac", G2P),
}
CMU = "81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22"
MANIFEST = json.loads(Path(__file__).with_name("manifest.json").read_text())
DIGEST = ARCHIVES["Chiaki.zip"][1]
LEXICON = hashlib.sha256((CMU + ARCHIVES["g2p-de-marzipan.zip"][1] + ARCHIVES["g2p-de.zip"][1]).encode()).hexdigest()
VERSION = f"chiaki-1.8.1-{DIGEST[:12]}-{LEXICON[:12]}"
CREDIT = "Vocal: CHiAKi (DiffSinger) v1.8.1"
TERMS = "https://chiaki.ch/en/character/chiaki#chiaki-terms"


def verify_file(path, size, digest):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        raise ValueError("invalid model file")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("checksum mismatch")


def members(archive):
    names = set()
    total = 0
    for item in archive.infolist():
        name = item.filename
        total += item.file_size
        if (
            not name
            or name.startswith("/")
            or "\\" in name
            or ":" in name
            or ".." in name.split("/")
            or name in names
            or len(names) >= 128
            or total > 540_000_000
            or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFDIR, stat.S_IFREG)
        ):
            raise ValueError("invalid archive")
        names.add(name)
        if not item.is_dir():
            yield item


def verify(folder, *, signatures=False):
    import cmudict

    if folder.is_symlink() or any(p.is_symlink() for p in folder.rglob("*")):
        raise ValueError("invalid model directory")
    with cmudict.dict_stream() as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != CMU:
            raise ValueError("dictionary mismatch")
    for name, (size, digest) in MANIFEST["files"].items():
        verify_file(folder / name, size, digest)
    for name, (size, digest, _) in ARCHIVES.items():
        if name != "Chiaki.zip":
            verify_file(folder / name, size, digest)
    if signatures:
        import onnxruntime as ort

        ort.disable_telemetry_events()
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        for name, expected in MANIFEST["signatures"].items():
            source = str(folder / name)
            if name == "g2p.onnx":
                with ZipFile(folder / "g2p-de-marzipan.zip") as pack:
                    source = pack.read(name)
            session = ort.InferenceSession(source, opts, providers=["CPUExecutionProvider"])
            actual = [
                [[t.name, t.type, len(t.shape)] for t in group]
                for group in (session.get_inputs(), session.get_outputs())
            ]
            if actual != expected or session.get_providers() != ["CPUExecutionProvider"]:
                raise ValueError("unexpected ONNX interface")
            del session


def install(root, offline):
    dest = root / VERSION
    if dest.exists():
        verify(dest)
        return
    with TemporaryDirectory(dir=root) as scratch:
        stage = Path(scratch) / "bank"
        stage.mkdir()
        for name, (size, digest, base) in ARCHIVES.items():
            print("Importing" if offline else "Downloading", name)
            source = Path(scratch) / name
            # Copy before checking so even a mutable host directory cannot change verified bytes.
            with (
                open(Path("/archives") / name, "rb") if offline else urlopen(base + name, timeout=90) as src,
                source.open("xb") as target,
            ):
                while chunk := src.read(1 << 20):
                    if target.tell() + len(chunk) > size:
                        raise ValueError("archive too large")
                    target.write(chunk)
            verify_file(source, size, digest)
            with ZipFile(source) as archive:
                files = list(members(archive))
                if name == "Chiaki.zip":
                    for item in files:
                        if item.filename not in MANIFEST["files"]:
                            raise ValueError("unexpected archive member")
                        path = stage / item.filename
                        path.parent.mkdir(parents=True, exist_ok=True)
                        with archive.open(item) as content, path.open("xb") as output:
                            shutil.copyfileobj(content, output)
                else:
                    shutil.copyfile(source, stage / name)
        verify(stage, signatures=True)
        os.rename(stage, dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    print(CREDIT, TERMS)
    install(ROOT, parser.parse_args().offline)
    print("Verified", VERSION, "Restart Singer if it was already running during installation.")
