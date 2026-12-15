"""Check the same format and transposition rules in the server and both portable tools."""

import json
from pathlib import Path

import pytest

from backend.app.models.authored_formats import requirements
from backend.app.models.clip_transposition import OffsetPlan
from backend.app.models.clip_transposition_validation import validate_plan
from backend.app.models.clip_validation import _check_mixer, _check_gate, validate_authored_clips
from tools.sync_skill_contracts import synchronize

CASES = json.loads((Path(__file__).parent / "fixtures/sequencers/authored_formats.json").read_text())


def test_portable_sources_are_current():
    assert not synchronize(check=True), "Run python3 tools/sync_skill_contracts.py"


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_undo_only_format_requirements(case):
    config = {"sequencer": {"clipHistory": case["history"],
                            "clipArrangement": {"version": 1, "lanes": [], "revision": 0, "end": 20160}}}
    needs = requirements(config, _check_mixer, _check_gate)
    for recovery, kind in ((False, "performance"), (True, "recovery")):
        version = case[kind]
        assert needs.minimum(1, recovery=recovery) == version
        validate_authored_clips({**config, "version": version}, recovery=recovery)
        with pytest.raises(ValueError):
            validate_authored_clips({**config, "version": version - 1}, recovery=recovery)


@pytest.mark.parametrize("index,amount,valid", [
    (0, 0, True), (40320000000, -127, True), (1, 127, True), (-1, 0, False),
    (40320000001, 0, False), (True, 0, False), (1, False, False), (1, 128, False),
])
def test_standalone_and_runtime_transpose_bounds(index, amount, valid):
    pair = {"diatonicSteps": 0, "chromaticSemitones": amount}
    plan = {"base": pair, "repetitions": [{"index": index, "offset": pair}]}
    for validate in (OffsetPlan.model_validate, validate_plan):
        if valid:
            validate(plan)
        else:
            with pytest.raises(ValueError):
                validate(plan)
