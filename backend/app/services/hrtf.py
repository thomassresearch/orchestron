"""Fixed Csound KEMAR spectra. Graphs never supply file paths or a sample rate."""
from pathlib import Path

from backend.app.services.compiler_common import CompilationError


HRTF_DIRECTORY = Path(__file__).resolve().parents[1] / "data" / "hrtf"
HRTF_RATES = (44_100, 48_000)
HRTF_FILE_BYTES = 188_416


def hrtf_files(rate: int) -> tuple[Path, Path]:
    if rate not in HRTF_RATES:
        raise CompilationError(["hrtfmove2 requires a 44.1 or 48 kHz engine."])
    left = HRTF_DIRECTORY / f"hrtf-{rate}-left.dat"
    right = HRTF_DIRECTORY / f"hrtf-{rate}-right.dat"
    for path in (left, right):
        # Csound expects a fixed-size binary array and cannot use a partial file.
        if not path.is_file() or path.stat().st_size != HRTF_FILE_BYTES:
            raise CompilationError([f"Missing or incomplete Csound HRTF data: {path.name}"])
    return left, right
