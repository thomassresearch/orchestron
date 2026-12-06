import pytest

from backend.app.models.markov_presets import validate_markov_presets


@pytest.mark.parametrize("bad", [{"activity": []}, {"activity": [0]}, {"activity": [101]},
                                  {"activity": [True]}, {"off": ["1"]}, {"rows": [[100], [99]]}, {"keys": ["1", "1"]}])
def test_invalid_markov_presets(bad):
    preset = {"name": "Pulse", "keys": ["1"], "off": [], "rows": [[100], [100]], **bad}
    with pytest.raises(ValueError):
        validate_markov_presets({"melody": [None] * 10, "duration": [preset] + [None] * 9})
