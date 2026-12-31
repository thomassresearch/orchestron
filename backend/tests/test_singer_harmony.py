"""Cross-language choir layout, ordinal render contract and neural source isolation."""

from copy import deepcopy
import json
from pathlib import Path

import numpy as np
import pytest

from backend.app.models.clip_transposition import MODE_INTERVALS, transpose_pitch
from backend.app.models.singer import input_key, neural_count, singer_config
from backend.app.services.clip_transposition import variant
from backend.app.services.score_sequencer import compile_score_track
from backend.app.services.singer_harmony import HarmonyRangeError, harmony_pitch, layout
from backend.app.services.singer_playback import plan_section, resolve_roster
from backend.tests.test_singer_choir import render, setup
from backend.tests.test_singer_playback import basic
from backend.tests.test_singer_preparation import request
from singer.ensemble import Ensemble, sources
from singer.protocol import validate_request

FIXTURE = json.loads((Path(__file__).parent / "fixtures/singer/harmony.json").read_text())


def config(n=12, banks=3, dedicated=None):
    sample, engines = setup(count=n, banks=banks)
    settings = dict(sample["ensemble"], harmony=deepcopy(FIXTURE["harmony"]))
    if dedicated:
        for i, part in zip(dedicated, settings["harmony"]["parts"], strict=True):
            if i is not None:
                part["voiceDigest"] = settings["voices"][i]["digest"]
    return settings, engines


def planned(settings, engines, *, pitch=60, pair=(0, 0)):
    track = basic().score_tracks[0]
    source = track.pads[0]
    source.notes[0].pitch = pitch
    source.vocals["words"][0]["text"] = "hello"
    source.scale_root, source.mode = "C", "ionian"
    base = compile_score_track(track, 120).pads[0]

    profiles = resolve_roster(settings, [e.profile for e in engines.values()])
    (phrase,) = plan_section(variant(base, pair), source.vocals, 120, profiles, settings, original=base, pair=pair)
    return phrase.plan


def test_layout_and_work_vectors():
    for case in FIXTURE["layouts"]:
        cfg, engines = config(case["count"], case["voices"], case.get("dedicated"))
        pins, rows = layout(cfg)
        assert ["".join(pins[b]["digest"][0] for b in row) for row in rows] == case["rows"]
        for mode, passes in zip(("doubled", "hybrid", "independent"), case["passes"], strict=True):
            plan = planned(dict(cfg, mode=mode), engines)
            assert neural_count(plan) == passes == len(list(sources(plan["ensemble"])))


def test_pitch_rules_and_total_bounds():
    h = FIXTURE["harmony"]
    for note, mode, steps, expected in FIXTURE["pitches"]:
        assert harmony_pitch(note, note, "C", mode, (0, 0), h, steps) == expected
    for mode in MODE_INTERVALS:
        for n in range(128):
            for steps in range(-14, 15):
                pitch = harmony_pitch(n, n, "C", mode, (0, 0), h, steps)
                assert (pitch if 0 <= pitch <= 127 else None) == transpose_pitch(n, "C", mode, (steps, 0))
            for offset in range(-24, 25):
                target = n + offset
                assert harmony_pitch(n, n, "C", mode, (0, 0), {"method": "chromatic"}, offset) == target
    cfg, engines = config()
    with pytest.raises(HarmonyRangeError, match="hello"):
        planned(cfg, engines, pitch=127)
    assert [s["pitches"] for s in planned(cfg, engines, pair=(0, 2))["ensemble"]["sections"]] == [[62], [66], [59]]
    cfg["harmony"]["scale"] = dict(root="C", mode="aeolian")
    assert planned(cfg, engines, pair=(0, 2))["ensemble"]["sections"][1]["pitches"] == [65]


@pytest.mark.parametrize("mode", ["hybrid", "doubled", "independent"])
def test_assignment_growth_and_section_coverage(mode):
    for banks in range(1, 5):
        cfg, _ = config(banks=banks)
        for parts in range(2, 5):
            harmony = deepcopy(FIXTURE["harmony"])
            harmony["parts"] = (harmony["parts"] + [dict(interval=4, levelDb=-1)])[:parts]
            previous = []
            for n in range(parts, 33):
                pins, rows = layout(dict(cfg, harmony=harmony, count=n))
                assert sum(map(len, rows)) == n and min(map(len, rows)) == n // parts
                assert all(row[: len(old)] == old for row, old in zip(rows, previous))
                previous = rows
                group = dict(mode=mode, sections=[dict(banks=row) for row in rows])
                covered = []
                for i, b, member, targets in sources(group):
                    assert member in targets and all(rows[i][j] == b for j in targets)
                    covered.extend((i, j) for j in targets)
                assert len(set(covered)) == len(covered) == n


def test_source_isolation_remix_and_identity(tmp_path):
    cfg, engines = config(dedicated=[2, 0, 2])
    cfg["mode"] = "doubled"
    plan = planned(cfg, engines)
    engine = Ensemble(engines)
    assert input_key(plan) == input_key(planned(dict(cfg, voices=cfg["voices"][::-1]), engines))
    x, result = render(plan, engine, tmp_path / "a")
    assert result["neural"] == 3 and result["members"] == 12 and len(result["profiles"]) == 2
    assert [[p["notes"][0]["pitch"] for p in e.calls] for e in engines.values()] == [[64], [], [60, 57]]
    cfg["harmony"]["parts"][1]["levelDb"] = -18
    remix = planned(cfg, engines)
    assert input_key(remix) != input_key(plan)
    y, result = render(remix, engine, tmp_path / "b")
    assert result["cacheHits"] == 3 and not np.array_equal(x, y)
    cfg["harmony"]["parts"][1]["interval"] = 4
    _, result = render(planned(cfg, engines), engine, tmp_path / "c")
    assert result["cacheHits"] == 2


def test_malformed_plans_never_render():
    cfg, engines = config()
    for key, value in (("pitches", []), ("pitches", [128]), ("banks", [3] * 4), ("banks", [0]), ("levelDb", 1)):
        p = planned(cfg, engines)
        p["ensemble"]["sections"][1][key] = value
        with pytest.raises(ValueError):
            validate_request(request(p), engines)
    for key, value in (
        ("interval", 0),
        ("interval", -2),
        ("interval", 15),
        ("voiceDigest", "f" * 64),
        ("levelDb", -37),
    ):
        invalid = deepcopy(cfg)
        invalid["harmony"]["parts"][1][key] = value
        with pytest.raises(ValueError):
            singer_config(invalid)


def test_active_profiles_only_and_shared_segments():
    cfg, engines = config(dedicated=[2, 0, 2])
    profiles = [engine.profile for engine in engines.values()]
    assert resolve_roster(cfg, profiles[1:]) == []
    assert resolve_roster(cfg, profiles[::2]) == [profiles[2], profiles[0]]
    track = basic().score_tracks[0]
    source = track.pads[0]
    source.mode, source.scale_root = "ionian", "C"
    source.vocals["words"][0]["syllables"].append(dict(id="held", text="lo", noteIds=["a"], startPosition=5000))
    source.vocals["expression"] = [dict(noteId="a", pitchCents=[[0, -20], [10000, 20]])]
    for p in profiles:
        p["controls"] = ["pitchCents"]
    pad = compile_score_track(track, 120).pads[0]
    phrase, = plan_section(pad, source.vocals, 120, resolve_roster(cfg, profiles), cfg)
    assert phrase.note_ids == ("a", "a")
    assert [s["pitches"] for s in phrase.plan["ensemble"]["sections"]] == [[60, 60], [64, 64], [57, 57]]
    assert phrase.plan["notes"] == phrase.plan["alternates"][0]["notes"]
    assert [n["syllable"] for n in phrase.plan["notes"]] == [0, 1]
    assert all("pitchCents" in n["expression"] for n in phrase.plan["notes"])
    assert source.notes[0].pitch == 60 and len(source.notes) == 1


def test_old_service_rejected_before_submission():
    from backend.app.services.singer_client import RendererError
    from backend.app.services.singer_preparation import SingerPreparation

    class Legacy:
        def health(self):
            return dict(epoch="x")

    service = SingerPreparation(Legacy())
    try:
        cfg, engines = config()
        with pytest.raises(RendererError, match="harmony_renderer_update_required"):
            service.prepare("old", planned(cfg, engines)).result(timeout=2)
    finally:
        service.close()


def test_section_level_and_centered_duet(tmp_path):
    cfg, engines = config(3, 1)
    cfg.update(timingSpreadMs=0, levelSpreadDb=0, pitchSpreadCents=0)
    cfg["harmony"]["parts"].pop()
    cfg["count"] = 2
    engine = Ensemble(engines)
    x, _ = render(planned(cfg, engines), engine, tmp_path / "a")
    np.testing.assert_array_equal(x[:, 0], x[:, 1])
    for part in cfg["harmony"]["parts"]:
        part["levelDb"] -= 6
    y, result = render(planned(cfg, engines), engine, tmp_path / "b")
    assert result["cacheHits"] == 2
    np.testing.assert_allclose(x * 10**(-6 / 20), y, atol=1e-6)
