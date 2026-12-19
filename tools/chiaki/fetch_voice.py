"""One-time setup only. Rendering never imports this module."""

import argparse
import hashlib
from pathlib import Path
import subprocess
import zipfile

REVISION = "507f6be1e8275c59522da86e8727a561b207a5e9"
SHA256 = "3fed3be7766f8f5c87be031fa808f74b7fdfa87a5db5fc3577839dcb84668ef8"
URL = f"https://huggingface.co/chiakic/chiaki-diffsinger/resolve/{REVISION}/Chiaki.zip"
OPENUTAU_REVISION = "1d5480d20c81f1e2c35ca28693b35310ada0fb21"
G2P_URL = f"https://raw.githubusercontent.com/openutau/OpenUtau/{OPENUTAU_REVISION}/OpenUtau.Core/G2p/Data"
GERMAN_PACKS = {
    "g2p-de-marzipan.zip": "a991a6aefb2de24e326d186c4dfae4bb7b8c871ae58d29fc379133acc642595c",
    "g2p-de.zip": "632de5830101038765de92679a3fddfcc216c1ad068ff8df7220c1d44bf811ac",
}
FOLDER = Path(__file__).resolve().parent / "output"


def fetch(name: str, url: str, sha256: str) -> Path:
    archive = FOLDER / name
    source = archive if archive.exists() else archive.with_suffix(".zip.part")
    if not archive.exists():
        subprocess.run(["curl", "-fL", "--retry", "3", "-o", str(source), url], check=True)
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != sha256:
            raise SystemExit(f"Checksum mismatch for {source}. Check the file before retrying.")
    if source != archive:
        source.rename(archive)
    return archive


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--german-only", action="store_true", help="add German to an existing installation")
    args = parser.parse_args()
    print("Vocal: CHiAKi (DiffSinger) v1.8.1")
    print("Terms: https://chiaki.ch/en/character/chiaki#chiaki-terms")
    FOLDER.mkdir(exist_ok=True)
    if not args.german_only:
        with zipfile.ZipFile(fetch("Chiaki.zip", URL, SHA256)) as bundle:
            bundle.extractall(FOLDER)
        print(f"Verified and unpacked {FOLDER / 'Chiaki'}.")
    for name, sha256 in GERMAN_PACKS.items():
        fetch(name, f"{G2P_URL}/{name}", sha256)
        print(f"Verified {name}.")


if __name__ == "__main__":
    main()
