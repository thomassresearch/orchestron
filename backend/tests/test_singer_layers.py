"""Source-relative pitch changes share one set of attacks and a single stereo mix."""

from copy import deepcopy
import json
from pathlib import Path

import pytest

from backend.app.models.singer import active_singer, harmony_edits, input_key, singer_config
from backend.app.services.clip_transposition import variant
from backend.app.services.score_sequencer import compile_score_track
from backend.app.services.singer_layers import needs_guide
from backend.app.services.singer_playback import plan_section, resolve_roster
from backend.tests.test_singer_choir import render
from backend.tests.test_singer_harmony import config
from backend.tests.test_singer_playback import basic, Q
from backend.tests.test_singer_preparation import request
from singer.ensemble import Ensemble
from singer.protocol import expand_cuts, validate_request

LAYERS = json.loads((Path(__file__).parent / "fixtures/singer/layers.json").read_text())


def held():
    track = basic().score_tracks[0]
    track.instrument_id = "lead"
    pad = track.pads[0]
    pad.notes[0].start_ticks = 0
    pad.notes[0].duration_ticks = 4 * Q
    pad.vocals["words"][0]["text"] = "hello"
    pad.vocals["harmonyEdits"] = deepcopy(LAYERS)
    return track


def plan(track, settings, engines, pair=(0, 0)):
    pad = compile_score_track(track, 120).pads[0]
    profiles = resolve_roster(settings, [e.profile for e in engines.values()])
    phrase, = plan_section(variant(pad, pair), track.pads[0].vocals, 120, profiles, settings,
                           owner=track.instrument_id, original=pad, pair=pair)
    return phrase.plan


def test_independent_lines_and_shared_attack(tmp_path):
    track = held()
    settings, engines = config(3)
    settings["timingSpreadMs"] = 0
    p = plan(track, settings, engines)
    start = p["notes"][0]["start"]
    assert p["notes"][0]["end"] - start == 96000
    melody, high, low = p["ensemble"]["sections"]
    assert "cuts" not in melody and melody["pitches"] == [60]
    assert high["cuts"] == [[0, start + i * 24000, pitch] for i, pitch in enumerate([65, 67, 69], 1)]
    assert low["cuts"] == [[0, start + 48000, 57]]
    sound, result = render(p, Ensemble(engines), tmp_path / "mix")
    assert result["neural"] == 3 and len(sound) == p["frames"]
    for engine, pitches in zip(engines.values(), [[60], [64, 65, 67, 69], [55, 57]], strict=True):
        source, = engine.calls
        targets = expand_cuts(dict(source, cuts=source.get("cuts", [])))["notes"]
        assert [n["pitch"] for n in targets] == pitches
        assert {n["syllable"] for n in targets} == {0}
        assert targets[-1]["end"] == start + 96000
    track.pads[0].vocals["harmonyEdits"]["edits"][0]["segments"][1].pop("locked")
    assert input_key(p) == input_key(plan(track, settings, engines))
    track.pads[0].notes[0].duration_ticks //= 2
    shifted = plan(track, settings, engines, (0, 3))["ensemble"]["sections"][1]
    assert shifted["pitches"] == [67] and shifted["cuts"][0] == [0, start + 12000, 68]
    track.instrument_id = "another"
    assert "cuts" not in plan(track, settings, engines)["ensemble"]["sections"][1]


def test_intersection_with_syllables_and_subframe_rejection():
    track = held()
    settings, engines = config(3)
    v = track.pads[0].vocals
    v["words"][0]["syllables"].append(dict(id="second", text="lo", noteIds=["a"], startPosition=5000))
    p = plan(track, settings, engines)
    _, high, low = p["ensemble"]["sections"]
    assert high["pitches"] == [64, 67] and [c[0] for c in high["cuts"]] == [0, 1]
    assert low["pitches"] == [55, 57] and "cuts" not in low
    for cuts in ([[0, 0, 67]], [[0, 40000, 67], [0, 40000, 68]], [[0, 40000, 128]]):
        high["cuts"] = cuts
        with pytest.raises(ValueError):
            validate_request(request(p), engines)
    v["harmonyEdits"]["edits"][0]["segments"][1]["start"] = [1, 1000000]
    with pytest.raises(ValueError, match="short subdivision"):
        plan(track, settings, engines)


def test_dormant_lineup_and_legacy_member_rejection():
    track = held()
    settings, _ = config(12, dedicated=[1, 0, 2])
    h = settings["harmony"]
    ids = ["part-0", "part-1", "part-2"]
    h.update(version=2, lineupId="lead", enabledPartIds=ids, activationOrder=[ids[0], ids[2], ids[1]],
             reference=dict(trackId="gone", kind="score", interpretation="bass", padIndex=0))
    for part, name in zip(h["parts"], ids, strict=True):
        part.update(partId=name, memberIds=[f"{name}-{j}" for j in range(4)])
    assert not needs_guide(settings, track, track.pads)
    member = h["parts"][1]["memberIds"][2]
    future = dict(deepcopy(LAYERS), version=2)
    future["edits"].append(dict(target=dict(kind="member", partId=ids[1], memberId=member),
                                noteId="a", segments=[dict(id="u1", start=[0, 1]),
                                                      dict(id="u2", start=[1, 4], pitch=69),
                                                      dict(id="u3", start=[1, 2])]))
    harmony_edits(future, {"a"}, allow_members=True)
    private = future["edits"][-1]
    del private["segments"]
    private["overrides"] = [dict(segmentId="u2", pitch=69)]
    harmony_edits(future, {"a"}, allow_members=True)
    with pytest.raises(ValueError):
        harmony_edits(future, {"a"}, allow_members=False)
    for count in [6, 3, 2, 1, 3, 12]:
        settings.update(count=count, mode="solo" if count == 1 else "doubled")
        active = active_singer(singer_config(settings))
        if count == 1:
            assert "harmony" not in active and active["voices"] == [settings["voices"][1]]
        if count == 2:
            assert active["harmony"]["parts"][1]["partId"] == "part-2"
        assert h["parts"][1]["memberIds"][2] == member
    # The model pin and shared beat can change without retargeting the member.
    h["parts"][1]["voiceDigest"] = settings["voices"][2]["digest"]
    future["edits"][0]["segments"][1]["pitch"] = 62
    restored = json.loads(json.dumps(dict(singer=settings, layers=future)))
    harmony_edits(restored["layers"], {"a"}, allow_members=True)
    assert restored["layers"]["edits"][-1] == dict(
        target=dict(kind="member", partId=ids[1], memberId=member), noteId="a",
        overrides=[dict(segmentId="u2", pitch=69)],
    )


@pytest.mark.parametrize("start", [[0, 1], [2, 4], [1, 1], [1, 1000001], [-1, 3], [1, 2]])
def test_invalid_start(start):
    edits = deepcopy(LAYERS)
    edits["edits"][0]["segments"][1]["start"] = start
    with pytest.raises(ValueError):
        harmony_edits(edits, {"a"})


def test_subdivision_requires_a_capable_renderer_before_submission():
    from backend.app.services.singer_client import RendererError
    from backend.app.services.singer_preparation import SingerPreparation

    class PitchOnly:
        def health(self):
            return dict(harmony=1, epoch="old")

    cfg, engines = config(3)
    p = plan(held(), cfg, engines)
    service = SingerPreparation(PitchOnly())
    try:
        with pytest.raises(RendererError, match="harmony_renderer_update_required"):
            service.prepare("old", p).result(timeout=2)
    finally:
        service.close()


@pytest.mark.parametrize("change,expected", [(-1, 65), (0, 65), (1, 64)])
def test_guide_is_sampled_at_independent_fractional_edges(change, expected):
    from backend.app.services.singer_voicing import Guide

    track = held()
    source = track.pads[0]
    source.scale_root, source.mode = "C", "ionian"
    source.notes[0].start_ticks = 13
    source.notes[0].duration_ticks = Q * 3
    edits = source.vocals["harmonyEdits"]["edits"]
    edits[0]["segments"] = [dict(id="start", start=[0, 1]), dict(id="third", start=[1, 3])]
    edits[1]["segments"] = [dict(id="hold", start=[0, 1], pitch=55)]
    guide = Guide(Q * 4, (0, 13 + Q + change), ((48, 52, 55), (48, 53, 57)), False)
    pad = compile_score_track(track, 120).pads[0]
    settings, engines = config(3)
    profiles = resolve_roster(settings, [e.profile for e in engines.values()])
    phrase, = plan_section(pad, source.vocals, 120, profiles, settings, owner="lead", guide=guide)
    melody, high, low = phrase.plan["ensemble"]["sections"]
    assert "cuts" not in melody and "cuts" not in low and low["pitches"] == [55]
    assert high["pitches"] == [64] and high["cuts"] == [[0, phrase.plan["notes"][0]["start"] + 24000, expected]]


def test_short_cut_is_repairable_and_manual_crossing_stays_at_source_pitch():
    from backend.app.models.session import SessionSequencerConfigRequest
    from backend.app.services.sequencer_preparation import _prepare
    from backend.app.services.singer_preview import preview

    track = held()
    settings, _ = config(3)
    settings["harmony"]["voiceLeading"] = "smooth"
    upper = track.pads[0].vocals["harmonyEdits"]["edits"][0]
    upper["segments"][0]["pitch"] = 52
    upper["segments"][1]["start"] = [1, 1000000]
    wire = SessionSequencerConfigRequest(score_tracks=[track])
    response = preview(wire, _prepare(wire, (1,)), settings, (0, 0), 4)
    high = [s for s in response["spans"] if s["partId"] == "part-1"]
    assert high[0]["pitch"] == 52 and "crossing" in high[0]["warnings"]
    assert "short" in high[1]["warnings"] and high[1]["locked"]


def member_track():
    track = held()
    edits = track.pads[0].vocals["harmonyEdits"]
    edits["version"] = 2
    edits["edits"].extend(json.loads((Path(__file__).parent / "fixtures/singer/members.json").read_text()))
    return track


@pytest.mark.parametrize("mode,passes", [("doubled", 5), ("hybrid", 12), ("independent", 12)])
def test_private_singers_within_shared_section(mode, passes, tmp_path):
    from backend.app.models.singer import neural_count

    settings, engines = config(12, dedicated=[0, 1, 2])
    settings["mode"] = mode
    track = member_track()
    p = plan(track, settings, engines)
    high = p["ensemble"]["sections"][1]
    assert neural_count(p) == passes
    a, b = high["variants"]
    t = p["notes"][0]["start"]
    assert a["members"] == [2] and a["cuts"][0] == [0, t + 24000, 69]
    assert b == dict(members=[3], pitches=[64], cuts=[[0, t + 32000, 71], [0, t + 64000, 67]])
    _, result = render(p, Ensemble(engines), tmp_path / "members")
    assert result["members"] == 12 and result["neural"] == passes
    transposed = plan(track, settings, engines, (0, 2))
    assert transposed["ensemble"]["sections"][1]["variants"][1]["cuts"][0][-1] == 73
    b["members"] = [2]
    with pytest.raises(ValueError, match="duplicate_member"):
        validate_request(request(p), engines)
    for count in (6, 3, 2, 1, 12):
        cfg = deepcopy(settings)
        h = cfg["harmony"]
        ids = [f"part-{i}" for i in range(3)]
        h.update(version=2, lineupId="lead", activationOrder=ids, enabledPartIds=ids)
        for part, key in zip(h["parts"], ids, strict=True):
            part.update(partId=key, memberIds=[key + f"-{i}" for i in range(4)])
        cfg.update(count=count, mode="solo" if count == 1 else mode)
        reduced = plan(track, cfg, engines)
        if count < 12:
            assert input_key(reduced) == input_key(plan(held(), cfg, engines))
        else:
            assert reduced["ensemble"]["sections"][1]["variants"][1]["members"] == [3]


@pytest.mark.parametrize("size", [1, 4])
def test_member_melody_unison_and_solo(size):
    track = member_track()
    data = track.pads[0].vocals["harmonyEdits"]
    solo = data["edits"][-1]
    solo["target"].update(partId="part-0", memberId="part-0-0")
    data["edits"] = [solo]
    settings, engines = config(4, banks=1)
    del settings["harmony"]
    settings.update(count=size, mode="doubled" if size > 1 else "solo")
    p = plan(track, settings, engines)
    validate_request(request(p), engines)
    line = p if size == 1 else p["ensemble"]["sections"][0]["variants"][0]
    assert [v[2] for v in line["cuts"]] == [71, 60]
    assert p["notes"][0]["pitch"] == 60


def test_private_member_priority_guide_coverage_and_dormant_ownership():
    from backend.app.services.singer_layers import musical_layout

    track = member_track()
    settings, engines = config(6, dedicated=[0, 1, 2])
    ids = [f"part-{i}" for i in range(3)]
    h = settings["harmony"]
    h.update(version=2, lineupId="lead", activationOrder=ids, enabledPartIds=ids,
             reference=dict(trackId="gone", kind="score", interpretation="bass", padIndex=0))
    for part, key in zip(h["parts"], ids, strict=True):
        part.update(partId=key, memberIds=[key + f"-{i}" for i in range(4)])
    upper = h["parts"][1]
    order = upper["memberIds"]
    upper["memberOrder"] = [order[3], order[2], order[0], order[1]]
    assert musical_layout(singer_config(settings), "lead")["parts"][1]["slots"] == order[2:]
    edits = track.pads[0].vocals["harmonyEdits"]["edits"]
    del edits[0]["segments"][1]["pitch"]
    del edits[0]["segments"][1]["locked"]
    # The two active singers override the only generated pitch. Inactive slots
    # must not require a deleted guide, or be counted as synthesis sources.
    assert not needs_guide(settings, track, track.pads)
    section = plan(track, settings, engines)["ensemble"]["sections"][1]
    assert len(section["variants"]) == 2
    upper.pop("memberOrder")
    assert needs_guide(settings, track, track.pads)
    assert "variants" not in plan(track, settings, engines)["ensemble"]["sections"][1]
    edits[-1]["target"]["memberId"] = "part-2-1"
    with pytest.raises(ValueError, match="missing_harmony_member"):
        plan(track, settings, engines)


@pytest.mark.parametrize("mode", ["doubled", "hybrid", "independent"])
def test_full_choir_divisi_and_shared_variants(mode):
    from backend.app.models.singer import neural_count
    from singer.ensemble import sources

    track = member_track()
    layer = track.pads[0].vocals["harmonyEdits"]
    settings, engines = config(32, banks=1)
    settings.update(mode=mode)
    del settings["harmony"]
    layer["edits"] = [
        dict(target=dict(kind="member", partId="part-0", memberId=f"part-0-{i}"), noteId="a",
             overrides=[dict(segmentId="whole", pitch=47 + i)])
        for i in range(32)
    ]
    p = plan(track, settings, engines)
    validate_request(request(p), engines)
    assert neural_count(p) == 32
    assert sorted(x for *_, assigned in sources(p["ensemble"]) for x in assigned) == list(range(32))
    for index, edit in enumerate(layer["edits"]):
        edit["overrides"][0]["pitch"] = 60 + index % 2
    mixed = plan(track, settings, engines)
    assert neural_count(mixed) == {"doubled": 2, "hybrid": 4, "independent": 32}[mode]
    for _, _, leader, peers in sources(mixed["ensemble"]):
        assert all(slot % 2 == leader % 2 for slot in peers)


def test_member_negotiation_precedes_synthesis_and_rejects_invalid_cuts():
    from backend.app.services.singer_client import RendererError
    from backend.app.services.singer_preparation import SingerPreparation

    class SharedOnly:
        def health(self):
            return dict(harmony=1, harmonySubdivisions=1, epoch="old")

    settings, engines = config(12, dedicated=[0, 1, 2])
    p = plan(member_track(), settings, engines)
    service = SingerPreparation(SharedOnly())
    try:
        with pytest.raises(RendererError, match="harmony_renderer_update_required"):
            service.prepare("old", p).result(timeout=2)
    finally:
        service.close()
    line = p["ensemble"]["sections"][1]["variants"][1]
    line["cuts"][0][1] = p["notes"][0]["start"] + 1
    with pytest.raises(ValueError, match="short_note"):
        validate_request(request(p), engines)


def test_saved_automatic_pitch_blocks_lookahead_until_regeneration(monkeypatch):
    from backend.app.services import singer_layers

    track = held()
    settings, engines = config(3)
    settings["harmony"]["voiceLeading"] = "adaptive"
    segments = track.pads[0].vocals["harmonyEdits"]["edits"][0]["segments"]
    del segments[2]["pitch"]
    segments[3]["pitch"] = 60

    def pitches(pair=(0, 0)):
        upper = plan(track, settings, engines, pair)["ensemble"]["sections"][1]
        return upper["pitches"] + [c[2] for c in upper["cuts"]]

    original = pitches()
    assert original == [64, 65, 63, 60]
    segments[2]["generatedPitch"] = original[2]
    segments[3]["pitch"] = 69
    with monkeypatch.context() as context:
        context.setattr(singer_layers, "choose_voicing", lambda *a, **kw: pytest.fail("unexpected revoicing"))
        assert pitches() == [64, 65, 63, 69]
        assert pitches((0, 2)) == [66, 67, 65, 71]
    del segments[2]["generatedPitch"]
    assert pitches() == [64, 65, 65, 69]
