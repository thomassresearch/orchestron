"""UFR v1.0 provisioning. Only install files named in the reviewed manifest."""

from copy import copy
from hashlib import sha256
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

from .install import ARCHIVES, LEXICON, ROOT as MODELS, verify_file
from .protocol import PROFILE

BUNDLED = Path("/opt/ufr")
SOURCE = "https://drive.usercontent.google.com/download?id=1Ve9cqJypDglNRPtjw-RoMqbin-xvU-WW&export=download&confirm=t"
PACK = json.loads(Path(__file__).with_name("ufr.json").read_text())
ROOT = BUNDLED if BUNDLED.is_dir() else MODELS / f"ufr-1.0-{PACK['sha256'][:12]}-{LEXICON[:12]}"
PREFIX = "UFR-V1.0/UFR-V1.0/"
VOICES = {sha256((PACK["sha256"] + ":" + voice["folder"]).encode()).hexdigest(): voice for voice in PACK["voices"]}


def profile(digest):
    voice = VOICES[digest]
    return dict(
        PROFILE,
        bankId=voice["name"],
        version="1.0",
        digest=digest,
        adapterRevision="ufr-1",
        credit=voice["credit"],
        terms=voice["terms"],
        controls=["pitchCents", "dynamicsDb", "vibrato"],
    )


def embedding(root, voice, stage):
    folder = root / voice["folder"]
    subfolder = "dsacoustic" if stage == "acoustic" else f"ds{stage}/embs"
    return folder / subfolder / voice["embedding"]


def verify(root):
    if root.is_symlink() or any(p.is_symlink() for p in root.rglob("*")):
        raise ValueError("invalid UFR directory")
    for name, (size, digest) in PACK["files"].items():
        verify_file(root / name, size, digest)
    for name, (size, digest, _) in ARCHIVES.items():
        if name.startswith("g2p-"):
            verify_file(root / name, size, digest)


def adapters(root):
    from .lexicon import Lexicon

    verify(root)
    tokens = json.loads((root / "0_CORE/dsacoustic/millefeuille_v001.phonemes.json").read_text())
    base = Lexicon(root, tokens, PROFILE)
    result = {}
    for digest in VOICES:
        adapter = copy(base)
        adapter.profile = dict(profile(digest), inventory=base.profile["inventory"])
        result[digest] = adapter
    return result


def download(url, path, size, digest):
    with urlopen(url, timeout=180) as response, path.open("xb") as target:
        while chunk := response.read(1 << 20):
            if target.tell() + len(chunk) > size:
                raise ValueError("archive too large")
            target.write(chunk)
    verify_file(path, size, digest)


def install(root, *, scratch=None):
    with TemporaryDirectory(dir=scratch) as temp:
        archive = Path(temp) / "ufr.zip"
        download(SOURCE, archive, PACK["size"], PACK["sha256"])
        with ZipFile(archive) as pack:
            for name in PACK["files"]:
                path = root / name
                path.parent.mkdir(exist_ok=True, parents=True)
                with pack.open(PREFIX + name) as src, path.open("xb") as dest:
                    shutil.copyfileobj(src, dest)
    for name, (size, digest, base) in ARCHIVES.items():
        if name.startswith("g2p-"):
            download(base + name, root / name, size, digest)
    verify(root)


if __name__ == "__main__":
    install(ROOT)
