"""Install the two independent voice packs for a model-free release image."""

from tempfile import TemporaryDirectory
from pathlib import Path

from . import install, ufr


def install_ufr(destination):
    if destination.exists():
        ufr.verify(destination)
        return
    # Keep both the large archive and the atomic rename on the model volume.
    with TemporaryDirectory(dir=destination.parent) as scratch:
        stage = Path(scratch) / "bank"
        ufr.install(stage, scratch=scratch)
        stage.rename(destination)


def main():
    failed = False
    for name, action in (
        ("CHiAKi", lambda: install.install(install.ROOT, False)),
        ("UFR", lambda: install_ufr(ufr.ROOT)),
    ):
        print("Checking", name)
        try:
            action()
        except Exception as error:
            print(name, "installation failed:", type(error).__name__, str(error))
            failed = True
        else:
            print("Verified", name)
    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
