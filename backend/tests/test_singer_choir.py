"""Choir controls and CPU scheduling with no voicebank installed."""

from copy import deepcopy
from hashlib import sha256

import numpy as np
import pytest

from backend.app.models.singer import ensemble_plan, neural_count
from backend.app.services.singer_playback import resolve_roster
from backend.tests.test_singer_preparation import Toy, plan, request
from singer.ensemble import Ensemble, assignments, finish, variation
from singer.protocol import validate_request


class Synth(Toy):
    def __init__(self, n):
        self.profile = dict(Toy.profile, bankId=f"test{n}", version="1", adapterRevision="v1", digest=str(n) * 64)
        self.calls = []

    def render(self, p, syllables, progress, *, solo=True):
        assert not solo
        assert p["voice"] == self.profile["digest"] and syllables[0]["ids"] == [7, 11]
        self.calls.append(p)
        t = np.linspace(0, 1, p["frames"])
        wave = 0.2 * np.sin(t * (660 + p["contour"][0])) * np.sin(np.pi * t)
        return wave.astype("<f4").repeat(2).tobytes(), dict(warnings=[], stages={}, alignment=[["V", 0, p["frames"]]])


def setup(count=16, mode="hybrid", banks=1, **params):
    engines = [Synth(i) for i in range(banks)]
    pins = [{k: e.profile[k] for k in ("bankId", "version", "adapterRevision", "digest")} for e in engines]
    parts = [dict(plan(), voice=p["digest"]) for p in pins[:count]]
    config = dict(version=1, voices=pins, count=count, mode=mode, **params)
    return ensemble_plan(parts, config), {e.profile["digest"]: e for e in engines}


def render(p, engine, path):
    rows = validate_request(request(p), engine.engines)
    parts = []
    for i in range(neural_count(p)):
        raw, info = engine.step(p, rows, path, lambda stage: None, i)
        assert (raw is None) == (i + 1 < neural_count(p))
        parts.append(info)
    pcm, result = finish(p, raw, parts)
    x = np.frombuffer(pcm, "<f4").reshape(-1, 2)
    assert len(x) == p["frames"] and np.isfinite(x).all() and abs(x[-1]).max() < 1e-4
    assert result["members"] == p["ensemble"]["count"]
    return x, result


@pytest.mark.parametrize("n", [4, 16, 32])
@pytest.mark.parametrize("mode", ["hybrid", "doubled", "independent"])
def test_cpu_mix_has_exact_work_bounded_memory_and_stereo(tmp_path, n, mode):
    p, engines = setup(n, mode)
    engine = Ensemble(engines, budget=2 * p["frames"] * 4)
    x, r = render(p, engine, tmp_path / "test")
    expected = {"doubled": 1, "independent": n, "hybrid": 4}[mode]
    assert r["neural"] == expected == len(set(r["sourceDigests"]))
    assert engine.used <= engine.budget and not np.array_equal(x[:, 0], x[:, 1])
    assert np.mean(x.mean(axis=1) ** 2) > 0.3 * np.mean(x**2)


def test_two_banks_validate_before_work_and_preserve_order(tmp_path):
    p, engines = setup(banks=2)
    a, b = engines.values()
    assert list(assignments(p)) == [0, 1, 2, 3] * 4
    assert not resolve_roster(p["ensemble"], [b.profile])
    assert resolve_roster(p["ensemble"], [b.profile, a.profile]) == [a.profile, b.profile]
    with pytest.raises(ValueError, match="stale_catalog"):
        validate_request(request(p), {a.profile["digest"]: a})
    wrong = deepcopy(p)
    wrong["alternates"][0]["overrides"] = [dict(word=0, alphabet="toy", phones=["invalid"])]
    with pytest.raises(ValueError, match="invalid_phone"):
        validate_request(request(wrong), engines)
    assert not a.calls and not b.calls
    _, r = render(p, Ensemble(engines), tmp_path / "multi")
    assert len(a.calls) == len(b.calls) == 2 and len(r["alignments"]) == 2
    odd, _ = setup(banks=3)
    assert all(i % 3 == source % 3 for i, source in enumerate(assignments(odd)))


def test_prefix_reuse_reselection_and_duplicate_compensation(tmp_path):
    p, engines = setup(4)
    engine = Ensemble(engines)
    a, first = render(p, engine, tmp_path / "a")
    larger, _ = setup(32)
    _, second = render(larger, engine, tmp_path / "b")
    assert second["sourceDigests"] == first["sourceDigests"] and second["cacheHits"] == 4
    p["ensemble"]["seed"] = 10
    _, changed = render(p, engine, tmp_path / "c")
    assert changed["cacheHits"] == 0 and changed["sourceDigests"] != first["sourceDigests"]
    p["ensemble"]["seed"] = 0
    repeated, _ = render(p, Ensemble(engines), tmp_path / "d")
    np.testing.assert_array_equal(a, repeated)
    p, _ = setup(32, "doubled", timingSpreadMs=0, pitchSpreadCents=0, levelSpreadDb=0)
    duplicate, r = render(p, engine, tmp_path / "dup")
    assert "duplicate_members" in r["warnings"] and np.max(abs(duplicate)) < 0.21
    np.testing.assert_allclose(duplicate[:, 0], duplicate[:, 1], atol=1e-6)
    assert variation(p, p["ensemble"], 1) == variation(p, p["ensemble"], 1)
    assert sha256(duplicate).hexdigest() != sha256(a).hexdigest()


def test_single_voice_ignores_ensemble_controls():
    p, _ = setup(1, "solo", banks=3, timingSpreadMs=20, seed=2)
    assert "ensemble" not in p and neural_count(p) == 1


def member_worker(pipe):
    """Yield after each member, stalling the second pass to exercise active cancellation."""
    from time import sleep

    while True:
        plan, _, path = pipe.recv()
        if "ensemble" in plan:
            path.with_suffix(".mix").write_bytes(b"incomplete")
            if "_completed" in plan:
                sleep(20)
            pipe.send(("member", dict(added=1)))
        else:
            path.write_bytes(b"fixture")
            pipe.send(("ready", dict(members=1)))


@pytest.mark.parametrize("harmonize", [False, True])
def test_member_scheduling_and_cancel_never_publish_a_partial_take(tmp_path, harmonize):
    from time import monotonic, sleep
    from singer.jobs import Jobs

    jobs = Jobs(tmp_path, member_worker)
    try:
        group, _ = setup(32, "independent")
        if harmonize:
            group["ensemble"]["sections"] = [dict(banks=[0]*16, pitches=[n], levelDb=0) for n in (60, 64)]
        with jobs.condition:
            large = jobs.submit(dict(request(group), deadlineMs=15000), b"first", [], 0)["id"]
            other = jobs.submit(dict(request(plan()), owner="second"), b"second", [], 0)["id"]
        deadline = monotonic() + 7
        while monotonic() < deadline:
            info = jobs.access(large, "GET")
            if info["completed"] == 1 and jobs.access(other, "GET")["state"] == "ready":
                break
            sleep(0.03)
        assert info["completed"] == 1 and info["result"] is None
        with pytest.raises(ValueError, match="not_ready"):
            jobs.access(large, "GET", True)
        assert jobs.access(other, "GET")["state"] == "ready"
        jobs.access(large, "DELETE")
        assert jobs.access(large, "GET")["state"] == "cancelled"
        assert not list(tmp_path.glob("*.mix"))
        assert not (tmp_path / large).exists()
        assert jobs.access(other, "GET")["state"] == "ready"
    finally:
        jobs.close()


def test_ufr_roster_pins_individual_speakers_and_rejects_stale_versions():
    from singer.ufr import PACK, VOICES, embedding, profile
    from pathlib import Path

    profiles = [profile(digest) for digest in VOICES]
    assert [p["bankId"] for p in profiles] == [
        "Lenz Blair",
        "Triton",
        "Shirane Kan",
        "Luther",
        "Yura Sashoune",
        "Mimosa AI",
    ]
    for stage in ("acoustic", "pitch", "dur"):
        paths = [embedding(Path(), voice, stage).as_posix() for voice in VOICES.values()]
        assert len({PACK["files"][path][1] for path in paths}) == 6
    for p in profiles:
        assert set(p["languages"]) == {"de", "en"}
        assert set(p["controls"]) == {"pitchCents", "dynamicsDb", "vibrato"}
        pin = {k: p[k] for k in ("bankId", "version", "adapterRevision", "digest")}
        assert resolve_roster(dict(voices=[pin]), profiles) == [p]
        assert not resolve_roster(dict(voices=[dict(pin, version="obsolete")]), profiles)
