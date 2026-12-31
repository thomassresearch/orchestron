"""Score and step guide lifetimes, voice leading, range preferences and offline identity."""

from copy import deepcopy

import pytest

from backend.app.models.session import SessionSequencerConfigRequest
from backend.app.models.singer import input_key, singer_config
from backend.app.services.sequencer_preparation import _prepare
from backend.app.services.singer_playback import plan_section, resolve_roster
from backend.app.services.singer_voicing import (
    SingerReferenceError,
    chord_classes,
    choose_voicing,
    ranges,
    resolve_guide,
)
from backend.tests.test_singer_harmony import config
from backend.tests.test_singer_playback import Q, basic
from singer.protocol import PROFILE


def setup(kind="score"):
    wire = basic().model_dump()
    settings, engines = config()
    settings["harmony"].update(
        voiceLeading="smooth",
        reference=dict(trackId="ref", interpretation="chords", kind=kind, patternId="bass"),
    )
    wire["score_tracks"][0]["pads"][0].update(scale_root="C", mode="ionian")
    pad = dict(pad_index=0, pattern_id="bass", length_beats=4)
    guide = dict(track_id="ref", enabled=False, midi_channel=2, pads=[pad])
    if kind == "score":
        pad.update(notes=[dict(id=str(x), pitch=x, start_ticks=0, duration_ticks=2 * Q) for x in (48, 52, 55)])
        wire["score_tracks"].append(guide)
    else:
        pad.update(steps=[[48, 52, 55]])
        wire["tracks"].append(guide)
    profiles = resolve_roster(settings, [e.profile for e in engines.values()])
    return wire, settings, profiles


def resolve(wire, settings, profiles):
    request = SessionSequencerConfigRequest(**wire)
    runtime = _prepare(request, (1,))
    source = next(t for t in request.score_tracks if t.track_id == "lead")
    guide = resolve_guide(settings, source, request, runtime)
    pad = runtime.tracks["lead"].pads[0]
    (phrase,) = plan_section(pad, source.pads[0].vocals, 120, profiles, settings, guide=guide)
    return phrase.plan, guide


@pytest.mark.parametrize("kind", ["score", "sequencer"])
def test_guide_update_reorder_delete_and_restore(kind):
    wire, settings, profiles = setup(kind)
    tracks = wire["score_tracks" if kind == "score" else "tracks"]
    guide = tracks[-1]
    first, timeline = resolve(wire, settings, profiles)
    assert timeline.at(Q) == timeline.at(5 * Q) == (48, 52, 55)
    assert [s["pitches"] for s in first["ensemble"]["sections"]] == [[60], [64], [55]]
    tracks.reverse()
    guide.update(track_name="Renamed", midi_channel=3)
    pad = guide["pads"][0]
    other = dict(deepcopy(pad), pattern_id="other")
    pad["pad_index"] = 1
    guide["pads"].insert(0, other)
    assert resolve(wire, settings, profiles)[0] == first
    if kind == "score":
        pad["notes"][1]["pitch"] = 53
    else:
        pad["steps"][0][1] = 53
    edited, _ = resolve(wire, settings, profiles)
    assert input_key(edited) != input_key(first)
    assert edited["ensemble"]["sections"][1]["pitches"] == [65]
    guide["pads"].pop()
    with pytest.raises(SingerReferenceError, match="pattern"):
        resolve(wire, settings, profiles)
    guide["pads"].append(pad)
    guide["track_id"] = "same-name-new-track"
    with pytest.raises(SingerReferenceError, match="track"):
        resolve(wire, settings, profiles)
    guide["track_id"] = "ref"
    assert resolve(wire, settings, profiles)[0] == edited
    tracks.remove(guide)
    with pytest.raises(SingerReferenceError, match="track"):
        resolve(wire, settings, profiles)
    del settings["harmony"]["reference"]
    assert resolve(wire, settings, profiles)[1] is None


@pytest.mark.parametrize("kind", ["score", "sequencer"])
def test_physical_reference_does_not_follow_active_pad_or_bind_to_named_replacement(kind):
    wire, settings, profiles = setup(kind)
    ref = settings["harmony"]["reference"]
    del ref["patternId"]
    ref["padIndex"] = 1
    track = wire["score_tracks" if kind == "score" else "tracks"][-1]
    first = track["pads"][0]
    del first["pattern_id"]
    selected = dict(deepcopy(first), pad_index=1)
    track["pads"].append(selected)
    if kind == "score":
        first["notes"][1]["pitch"] = 53
    else:
        first["steps"][0][1] = 53
    track["active_pad"] = 0
    before, guide = resolve(wire, settings, profiles)
    assert guide.at(0) == (48, 52, 55)
    track["active_pad"] = 1
    assert resolve(wire, settings, profiles)[0] == before
    selected["pattern_id"] = "new"
    with pytest.raises(SingerReferenceError, match="pattern"):
        resolve(wire, settings, profiles)
    track["active_pad"] = 0
    track["pads"].pop()
    with pytest.raises(SingerReferenceError, match="pattern"):
        resolve(wire, settings, profiles)


def test_sparse_score_after_empty_first_pattern_holds_guide_through_rests():
    wire, settings, profiles = setup()
    track = wire["score_tracks"][1]
    pad = track["pads"][0]
    pad.update(pad_index=1, notes=[dict(id="bass", pitch=41, start_ticks=Q, duration_ticks=Q // 4)])
    track["pads"].insert(0, dict(pad_index=0, length_beats=4, notes=[]))
    settings["harmony"]["reference"]["interpretation"] = "bass"
    plan, guide = resolve(wire, settings, profiles)
    assert guide.at(0) == guide.at(4 * Q) == ()
    assert guide.at(Q) == guide.at(3 * Q) == guide.at(5 * Q) == (41,)
    assert {s["pitches"][0] % 12 for s in plan["ensemble"]["sections"]} == {0, 5, 9}
    pad["notes"].clear()
    with pytest.raises(SingerReferenceError, match="no notes"):
        resolve(wire, settings, profiles)


def test_bass_context_and_clock():
    wire, settings, profiles = setup()
    guide = wire["score_tracks"][1]
    guide["timing"] = dict(beat_rate_numerator=2, beat_rate_denominator=1)
    pad = guide["pads"][0]
    pad["notes"] = [
        dict(id=str(i), pitch=p, start_ticks=i * Q, duration_ticks=Q) for i, p in enumerate([36, 38, 41, 43])
    ]
    settings["harmony"]["reference"]["interpretation"] = "bass"
    plan, timeline = resolve(wire, settings, profiles)
    assert timeline.at(Q - 1) == (38,) and timeline.at(Q) == (41,) and timeline.at(2 * Q) == (36,)
    assert {s["pitches"][0] % 12 for s in plan["ensemble"]["sections"]} == {0, 5, 9}
    scale = (0, 2, 4, 5, 7, 9, 11)
    assert chord_classes([36], True, 64, scale) == {0, 4, 7}
    assert chord_classes([36], True, 69, scale) == {9, 0, 4}
    assert chord_classes([48, 51, 55, 58], False, 60, scale) == {0, 3, 7, 10}
    pad["notes"] = []
    with pytest.raises(SingerReferenceError, match="no notes"):
        resolve(wire, settings, profiles)


def test_voice_leading_limits_jumps_orders_parts_and_preserves_lead():
    pitches = {0, 2, 4, 5, 7, 9, 11}
    old = [60, 64, 57, 67]
    target = [67, 71, 64, 74]
    results = [choose_voicing(67, target, pitches, old, m, [[]] * 4) for m in ("parallel", "smooth", "adaptive")]
    assert results[0] == target
    for result in results:
        assert result[2] < result[0] == 67 < result[1] < result[3]
    jumps = [sum(abs(a - b) for a, b in zip(result, old)) for result in results]
    assert jumps[2] <= jumps[1] < jumps[0]
    assert choose_voicing(60, [60, 64], pitches, [60, 65], "adaptive", [[], []]) == [60, 65]
    limits = ranges()[PROFILE["digest"]]
    assert limits == (44, 80, 48, 79)
    assert choose_voicing(74, [74, 84], pitches, None, "adaptive", [[], [limits]]) == [74, 79]


def test_invalid_guide_never_retargets():
    wire, settings, profiles = setup()
    ref = settings["harmony"]["reference"]
    ref["trackId"] = "lead"
    with pytest.raises(SingerReferenceError, match="different"):
        resolve(wire, settings, profiles)
    for change in [dict(trackId=""), dict(interpretation="bad"), dict(kind="drum"), dict(padIndex=0)]:
        with pytest.raises(ValueError):
            singer_config(dict(settings, harmony=dict(settings["harmony"], reference={**ref, **change})))
