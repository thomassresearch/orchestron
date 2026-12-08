"""Shared by the API and the standalone watchdog after verified worker exit."""

import shutil
from pathlib import Path


def clear_directory(directory: Path, keep: Path | None = None):
    # Remove the marker last so interrupted deletions remain discoverable.
    for path in directory.iterdir():
        if path.name == ".owner" or path == keep:
            continue
        if not path.is_symlink() and path.is_dir():
            shutil.rmtree(path)
        else:
            path.unlink()
    if keep is None:
        (directory / ".owner").unlink(missing_ok=True)
        directory.rmdir()
