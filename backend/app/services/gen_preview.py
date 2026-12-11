"""Bounded, read-only previews independent of the running performance."""

import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from time import monotonic

import numpy as np

from backend.app.models.patch import GenNodeConfig, MAX_GEN_ARGUMENT_COUNT
from backend.app.services.compiler_orchestra import OrchestraEmitter
from backend.app.services.gen_preview_worker import envelope
from backend.app.services.sample_asset_service import _run, _source_format

_slots = BoundedSemaphore(2)


def verify(config: GenNodeConfig, resolution: int):
    n = config.routine_number
    if (
        n not in {2, 7, 8, 10, 11, 17, 19, 20}
        or config.routine_name
        or config.raw_args
        or config.raw_args_text.strip()
        or config.sample_path
        or config.sample_asset is not None
        or (n == 19 and not config.gen19_partials)
    ):
        raise ValueError("Only structured numeric routines can be verified.")
    args = OrchestraEmitter()._flatten_gen_node_args(node_id="preview", config=config, routine_number=n)
    if len(args) > MAX_GEN_ARGUMENT_COUNT or any(
        type(v) not in (int, float) or abs(v) > 1e12 or not math.isfinite(v) for v in args
    ):
        raise ValueError("Invalid numeric arguments.")
    size = config.table_size
    if n in (7, 8) and any(v < 0 or v > 2**30 or (n == 8 and v == 0) for v in args[1::2]):
        raise ValueError("Invalid segment length.")
    if n == 17 and (args[0] != 0 or args[-2] >= size or any(a >= b for a, b in zip(args[::2], args[2::2]))):
        raise ValueError("Invalid step positions.")
    if (n == 11 and max(args[:2]) > 2**24) or (n == 20 and args[0] not in range(1, 10)):
        raise ValueError("Unsupported parameters.")
    payload = dict(size=size, routine=n if config.normalize else -n, args=args, resolution=resolution)
    try:
        result = subprocess.run(
            [sys.executable, "-m", "backend.app.services.gen_preview_worker"],
            input=json.dumps(payload),
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=True,
        )
        return json.loads(result.stdout)
    except subprocess.TimeoutExpired as exc:
        raise TimeoutError from exc
    except (subprocess.CalledProcessError, json.JSONDecodeError) as exc:
        raise ValueError("Could not generate the Csound table.") from exc


def waveform(path: Path, channel: int):
    if not path.is_file():
        raise FileNotFoundError
    deadline = monotonic() + 15
    with path.open("rb") as f:
        header = f.read(12)
    fmt = {b"FORM": "aiff", b"fLaC": "flac", b"OggS": "ogg", b"RIFF": "wav"}.get(header[:4])
    if not fmt:
        fmt, _ = _source_format(path, deadline=deadline)
    source = [
        "-v",
        "error",
        "-max_alloc",
        "67108864",
        "-protocol_whitelist",
        "file",
        "-f",
        "mov" if fmt == "m4a" else fmt,
        "-i",
        str(path),
    ]
    info = json.loads(
        _run(
            "ffprobe",
            [*source, "-select_streams", "a:0", "-show_entries", "stream=channels,sample_rate", "-of", "json"],
            deadline=deadline,
        )
    )
    if not info.get("streams"):
        raise ValueError("Missing audio")
    stream = info["streams"][0]
    channels = int(stream.get("channels", 0))
    rate = int(stream.get("sample_rate", 0))
    if not 1 <= channels <= 32 or channel > channels or not 1 <= rate <= 384000:
        raise ValueError("Unsupported channel or rate")
    with TemporaryDirectory() as folder:
        raw = Path(folder) / "preview.f32"
        selection = ["-af", f"pan=mono|c0=c{channel - 1}"] if channel else []
        limit = 64 * 1024 * 1024
        _run(
            "ffmpeg",
            [
                "-nostdin",
                "-threads",
                "1",
                *source,
                "-map",
                "0:a:0",
                *selection,
                "-fs",
                str(limit),
                "-f",
                "f32le",
                str(raw),
            ],
            deadline=deadline,
        )
        if not 0 < raw.stat().st_size < limit:
            raise ValueError("Decoded audio exceeds preview limit")
        data = np.fromfile(raw, dtype="<f4")
        if not np.isfinite(data).all():
            raise ValueError("Invalid samples")
        return dict(
            channels=channels, duration=len(data) / rate / (1 if channel else channels), buckets=envelope(data, 2048)
        )
