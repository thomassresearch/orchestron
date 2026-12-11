import math
import shutil
import wave

import pytest

from backend.app.models.patch import GenNodeConfig
from backend.app.services.gen_preview import verify, waveform


@pytest.mark.skipif(not shutil.which("csound"), reason="Requires Csound")
@pytest.mark.parametrize(
    "routine, options, expected",
    [
        (7, {"segments": [{"length": 16, "value": 1}]}, [i / 16 for i in range(16)]),
        (10, {}, [math.sin(i * math.pi / 8) for i in range(16)]),
        (17, {"gen17Pairs": [{"x": 0, "y": 2}, {"x": 8, "y": -1}]}, [2] * 8 + [-1] * 8),
    ],
)
def test_gen_numeric_tables(routine, options, expected):
    result = verify(GenNodeConfig(routineNumber=routine, normalize=False, tableSize=16, **options), 16)
    assert result["length"] == 16
    assert [low for low, high in result["buckets"]] == pytest.approx(expected, abs=1e-6)


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="Requires ffmpeg")
def test_preview_waveform_channels(tmp_path):
    path = tmp_path / "test.wav"
    with wave.open(str(path), "wb") as wav:
        wav.setparams((2, 2, 8000, 0, "NONE", ""))
        wav.writeframes(b"\0\0\0\x40" * 8000)
    result = waveform(path, 2)
    assert result["duration"] == 1 and result["channels"] == 2
    assert result["buckets"] == [[0.5, 0.5]] * 2048
    with pytest.raises(ValueError):
        waveform(path, 3)
