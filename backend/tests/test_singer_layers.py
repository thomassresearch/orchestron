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


def test_dormant_lineup_and_reserved_member_contract():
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
        harmony_edits(future, {"a"})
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
