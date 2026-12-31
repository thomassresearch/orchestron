"""Golden Score, generation handoff, transport and bounded PCM tests without a voicebank."""

from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from backend.app.engine.lane_output import LaneOutputGate
from backend.app.engine.singer_bus import CAPACITY, PAGE, Clip, Pages, Reader, SingerBus
from backend.app.models.patch import PatchDocument
from backend.app.models.session import (
    SessionArpeggiatorConfig,
    SessionSequencerConfigRequest,
    SessionAuditionRequest,
    SessionDeviceTransportRequest,
)
from backend.app.services.compiler_common import CompilationError, CompilationProfile, PatchInstrumentTarget
from backend.app.services.compiler_service import CompilerService
from backend.app.services.compiler_singer import bindings, validate_singer_graph
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.sequencer_preparation import _prepare, SupersededConfigurationError
from backend.app.services.sequencer_runtime import SessionSequencerRuntime
from backend.app.services.singer_phrases import _combine_curves, _spline, compatibility, phrases
from backend.app.services.singer_playback import SingerWordError, SoloPlayback, validate_words
from backend.tests.test_sequencer_note_timing import Capture
from backend.tools.singer_playback_qualification import Signal, INSTRUMENT, score

Q = 20160
FIXTURE = Path(__file__).parent / "fixtures/patches/solo_singer.patch.json"


def basic(**opts):
    lyric = dict(
        version=1, language="en", words=[dict(id="w", text="sun", syllables=[dict(id="s", text="sun", noteIds=["a"])])]
    )
    pad = dict(
        pad_index=0, length_beats=4, vocals=lyric, notes=[dict(id="a", pitch=60, start_ticks=Q, duration_ticks=Q)]
    )
    return SessionSequencerConfigRequest(
        playback_end_step=128,
        score_tracks=[dict(track_id="lead", instrument_id=INSTRUMENT.id, pads=[pad], length_beats=4, **opts)],
    )


@pytest.fixture
def player():
    gate = LaneOutputGate()
    bus = SingerBus({1: 1}, 48000, 32, gate)
    seq = SessionSequencerRuntime(
        "sing", Capture(), "internal:loopback", (1,), lambda *_: None, clock_mode="render_driven"
    )
    seq.singer_bus = bus
    solo = SoloPlayback("owner", bus, Signal())

    def prepare(request):
        gate.configure(request)
        return solo.prepare(_prepare(request, (1,)), request, [INSTRUMENT])

    def step(at=None):
        if at is not None:
            seq._seek_absolute_subunit_locked(at)
        bus.begin()
        seq.advance_render_block(sample_rate=48000, ksmps=32, block_start_sample=0)
        bus.finish()
        return bus.pcm.copy()

    try:
        yield seq, bus, solo, prepare, step
    finally:
        solo.close()


def test_compiled_graph_ownership_and_midi_exclusion():
    compiler = CompilerService(OpcodeService("/static/icons"))
    patch = PatchDocument.model_validate_json(FIXTURE.read_text())
    target = PatchInstrumentTarget(patch=patch, midi_channel=1, assignment_id="solo")

    def compile(t=target, **kwargs):
        return compiler.compile_patch_bundle([t], "internal:loopback", "null", **kwargs)

    artifact = compile()
    assert bindings(artifact.csd) == {1: 1}
    assert "kvocRackWidth chnget" in artifact.csd and "* kvocRackWidth" in artifact.csd
    assert "massign 1," not in artifact.csd and "chnget SvocL" in artifact.csd
    with pytest.raises(CompilationError) as exc:
        compile(profile=CompilationProfile.OFFLINE)
    assert "CSD" in str(exc.value.diagnostics)
    with pytest.raises(CompilationError):
        compile(replace(target, always_on=True))
    with pytest.raises(CompilationError):
        validate_singer_graph(patch.graph, {"voice": ("if", 0)})
    voice = patch.graph.nodes[0]
    for name in ("singer", "cpsmidi", "ampmidi", "release", "midi_legato", "sample_player"):
        patch.graph.nodes.append(voice.model_copy(update=dict(id="extra", opcode=name, params={})))
        with pytest.raises(CompilationError):
            compile()
        patch.graph.nodes.pop()
    patch.graph.connections.clear()
    with pytest.raises(CompilationError):
        compile()


def test_solo_take_revision_is_stable_across_edits(player):
    _, _, solo, prepare, _ = player
    request = basic()
    pad = prepare(request).tracks["lead"].pads[0]
    vocals = request.score_tracks[0].pads[0].vocals

    def revision(take):
        vocals["takeRevision"] = take - 1
        (phrase,) = phrases(pad, vocals, 120, solo.voices[0])
        return phrase.plan.get("takeRevision", 0)

    third = revision(3)
    assert third != revision(2)
    assert revision(1) == 0
    assert third == revision(3)


def test_plans_before_midi_suppression_and_dormant_routes(player):
    _, _, solo, prepare, _ = player
    request = basic()
    p = request.score_tracks[0].pads[0]
    config = prepare(request)
    (clip,) = config.tracks["lead"].pads[0].phrases
    assert (clip.start, clip.end, clip.trim) == (4800, 48000, 0)
    (plan,) = phrases(config.tracks["lead"].pads[0], p.vocals, 120, solo.voices[0])
    assert plan.plan["notes"] == [dict(start=19200, end=43200, pitch=60, velocity=100, syllable=0)]
    assert prepare(request).tracks["lead"].pads[0].phrases[0].take.key == clip.take.key
    p.notes.append(p.notes[0].model_copy(update=dict(id="b", start_ticks=Q + 100)))
    p.vocals["words"].append(dict(id="x", text="sky", syllables=[dict(id="y", text="sky", noteIds=["b"])]))
    with pytest.raises(ValueError, match="Overlapping.*b"):
        prepare(request)
    request.score_tracks[0].instrument_id = "other"
    assert not prepare(request).singers
    request.score_tracks[0].instrument_id = INSTRUMENT.id
    p.notes[1].velocity = 0
    assert prepare(request).tracks["lead"].pads[0].phrases[0].take.key == clip.take.key
    p.notes[1].velocity = 100
    p.notes[1].start_ticks = 5 * Q
    assert prepare(request).tracks["lead"].pads[0].phrases[0].take.key == clip.take.key
    request.timing.tempo_bpm = 60
    assert prepare(request).tracks["lead"].pads[0].phrases[0].take.key != clip.take.key


def test_collapsed_hold_snaps_only_the_singer_copy_and_reuses_aligned_take(player):
    _, _, solo, prepare, _ = player
    request = basic()
    source = request.score_tracks[0].pads[0]
    source.length_beats = 8
    source.notes = [
        source.notes[0].model_copy(update=dict(id=name, start_ticks=start, duration_ticks=length))
        for name, start, length in [
            ("intro", 0, 4 * Q), ("a", 4 * Q, Q // 2), ("b", 9 * Q // 2, Q), ("c", 11 * Q // 2, Q)
        ]
    ]
    v = source.vocals
    v["words"][0]["syllables"][0]["noteIds"] = ["intro"]
    car = dict(id="car", text="Car", noteIds=["a", "b"])
    middle = dict(id="ol", text="ol", noteIds=["b"], startPosition=38)
    v["words"].append(dict(id="name", text="Caroline", syllables=[
        car, middle, dict(id="ine", text="ine", noteIds=["c"])
    ]))
    v["expression"] = [dict(noteId="b", pitchCents=[[0, -18], [10000, 12]])]
    original = request.model_dump()
    pad = prepare(request).tracks["lead"].pads[0]
    (phrase,) = phrases(pad, v, 120, solo.voices[0])
    assert phrase.note_ids == ("intro", "a", "b", "c")
    assert phrase.plan["notes"][2]["start"] == 127200
    assert phrase.plan["notes"][2]["expression"]["pitchCents"] == [[0, -18], [10000, 12]]
    assert request.model_dump() == original
    key = pad.phrases[0].take.key
    # A short but representable continuation crosses a frame boundary.
    middle["startPosition"] = 100
    assert prepare(request).tracks["lead"].pads[0].phrases[0].take.key != key
    car["noteIds"].pop()
    del middle["startPosition"]
    aligned = prepare(request).tracks["lead"].pads[0]
    assert aligned.phrases[0].take.key == key
    assert aligned.score_notes == pad.score_notes


@pytest.mark.parametrize("split", [False, True])
def test_hold_rounded_to_zero_ticks_between_words(player, split):
    _, _, solo, prepare, _ = player
    request = basic()
    source = request.score_tracks[0].pads[0]
    source.notes.append(source.notes[0].model_copy(update=dict(id="b", start_ticks=2 * Q, duration_ticks=4000)))
    v = source.vocals
    v["words"][0]["syllables"][0]["noteIds"].append("b")
    v["words"].append(dict(id="next", text="rise", breakBefore=split, syllables=[
        dict(id="rise", text="rise", noteIds=["b"], startPosition=1)
    ]))
    pad = prepare(request).tracks["lead"].pads[0]
    planned = list(phrases(pad, v, 120, solo.voices[0]))
    assert len(planned) == 1 + split
    assert [n for part in planned for n in part.note_ids] == ["a", "b"]
    assert planned[-1].plan["notes"][-1]["start"] == (19200 if split else 43200)


def test_shared_note_attacks_preserve_pitch_duration_and_expression(player):
    _, _, solo, prepare, _ = player
    request = basic()
    v = request.score_tracks[0].pads[0].vocals
    v["expression"] = [dict(noteId="a", pitchCents=[[0, -20], [10000, 20]],
                            vibrato=dict(delay=7500, rateHz=5, depthCents=8))]
    second = dict(id="y", text="rise", noteIds=["a"], startPosition=5000)
    v["words"].append(dict(id="x", text="rise", syllables=[second]))
    pad = prepare(request).tracks["lead"].pads[0]
    assert len(pad.score_notes) == 1
    (phrase,) = phrases(pad, v, 120, solo.voices[0])
    assert phrase.note_ids == ("a", "a")
    assert phrase.plan["words"] == ["sun", "rise"]
    assert phrase.plan["notes"] == [
        dict(start=19200, end=31200, pitch=60, velocity=100, syllable=0,
             expression=dict(pitchCents=[[0, -20], [10000, 0]])),
        dict(start=31200, end=43200, pitch=60, velocity=100, syllable=1,
             expression=dict(pitchCents=[[0, 0], [10000, 20]], vibrato=dict(delay=5000, rateHz=5, depthCents=8))),
    ]
    second["startPosition"] = 2500
    moved = prepare(request).tracks["lead"].pads[0]
    assert moved.phrases[0].take.key != pad.phrases[0].take.key
    assert moved.score_notes == pad.score_notes
    (phrase,) = phrases(moved, v, 120, solo.voices[0])
    assert phrase.plan["notes"][1]["start"] == 25200
    # Even an impossibly short independent syllable must not be swallowed.
    second["startPosition"] = 1
    (phrase,) = phrases(moved, v, 120, solo.voices[0])
    assert [n["syllable"] for n in phrase.plan["notes"]] == [0, 1]


def test_expression_splines_are_sampled_before_syllables_and_only_for_edited_controls(player):
    _, _, solo, prepare, _ = player
    request = basic()
    lyrics = request.score_tracks[0].pads[0].vocals
    anchors = [[0, -12], [5000, 0], [10000, -12]]
    row = dict(noteId="a", dynamicsDb=anchors, pitchCents=anchors)
    lyrics["expression"] = [row]
    lyrics["words"].append(dict(id="x", text="rise", syllables=[
        dict(id="y", text="rise", noteIds=["a"], startPosition=2500)
    ]))
    linear = prepare(request).tracks["lead"].pads[0]
    row["splines"] = ["dynamicsDb"]
    pad = prepare(request).tracks["lead"].pads[0]
    assert linear.phrases[0].take.key != pad.phrases[0].take.key
    (phrase,) = phrases(pad, lyrics, 120, solo.voices[0])
    first, second = [n["expression"] for n in phrase.plan["notes"]]
    assert set(first) == set(second) == {"dynamicsDb", "pitchCents"}
    assert first["dynamicsDb"][-1] == [10000, -5.25]
    assert second["dynamicsDb"][0] == [0, -5.25]
    assert first["pitchCents"] == [[0, -12], [10000, -6]]
    assert row["dynamicsDb"] == [[0, -12], [5000, 0], [10000, -12]]
    profile = dict(solo.voices[0], controls=["pitchCents"])
    assert not compatibility(lyrics, profile)
    filtered, = phrases(pad, lyrics, 120, profile)
    assert all(set(n["expression"]) == {"pitchCents"} for n in filtered.plan["notes"])
    assert "dynamicsDb" in row


def test_phrase_expression_uses_elapsed_time_across_attacks_notes_and_render_groups(player):
    _, _, solo, prepare, _ = player
    request = basic()
    source = request.score_tracks[0].pads[0]
    v = source.vocals
    source.notes.append(source.notes[0].model_copy(update=dict(id="b", start_ticks=2 * Q, pitch=65)))
    v["words"].extend([
        dict(id="x", text="rise", syllables=[dict(id="t", text="rise", noteIds=["a"], startPosition=5000)]),
        dict(id="y", text="now", breakBefore=True, syllables=[dict(id="u", text="now", noteIds=["b"])]),
    ])
    baseline = prepare(request).tracks["lead"].pads[0]
    curve = dict(noteIds=["a", "b"], control="dynamicsDb", points=[[0, -12], [5000, 0], [10000, -12]])
    v["phraseExpression"] = [curve]
    pad = prepare(request).tracks["lead"].pads[0]
    assert all(new.take.key != old.take.key for new, old in zip(pad.phrases, baseline.phrases, strict=True))

    def dynamics(pad):
        return [n["expression"]["dynamicsDb"] for p in phrases(pad, v, 120, solo.voices[0]) for n in p.plan["notes"]]

    a, b, c = dynamics(pad)
    assert a[0] == [0, -12] and a[-1] == [10000, -5.25]
    assert b[0] == [0, -5.25] and b[-1] == [10000, 0]
    assert c[0] == [0, 0] and c[-1] == [10000, -12]
    v["expression"] = [dict(noteId="a", dynamicsDb=[[0, 2]])]
    first, second, last = dynamics(pad)
    assert first[0] == [0, -10] and second[-1] == [10000, 2] and last == c
    assert len(curve["points"]) == 3
    profile = dict(solo.voices[0], controls=["pitchCents"])
    assert not compatibility(v, profile)
    assert all("expression" not in n for p in phrases(pad, v, 120, profile) for n in p.plan["notes"])
    curve["points"][0][1] = -10
    assert not compatibility(v, profile)


def test_shared_dynamics_follow_unequal_notes_and_rests_without_sounding_silent_members(player):
    _, _, solo, prepare, _ = player
    request = basic()
    source = request.score_tracks[0].pads[0]
    source.notes.extend([
        source.notes[0].model_copy(update=dict(id="silent", start_ticks=0)),
        source.notes[0].model_copy(update=dict(id="b", start_ticks=2 * Q)),
        source.notes[0].model_copy(update=dict(id="hidden", start_ticks=5 * Q)),
    ])
    source.notes[0].duration_ticks = Q // 2
    v = source.vocals
    v["silentNoteIds"] = ["silent"]
    v["words"].append(dict(id="y", text="now", syllables=[dict(id="u", text="now", noteIds=["b"])]))
    members = ["silent", "a", "b", "hidden"]
    v["phraseExpression"] = [
        dict(noteIds=members, control="dynamicsDb", points=[[0, -12], [5000, 0], [10000, -12]]),
        dict(noteIds=members, control="pitchCents", points=[[0, 20]]),
    ]
    pad = prepare(request).tracks["lead"].pads[0]
    (phrase,) = phrases(pad, v, 120, solo.voices[0])
    assert phrase.note_ids == ("a", "b")
    first, second = (n["expression"] for n in phrase.plan["notes"])
    assert first["dynamicsDb"][0] == [0, -12] and first["dynamicsDb"][-1] == [10000, -5.25]
    assert second["dynamicsDb"][0] == [0, 0] and second["dynamicsDb"][-1] == [10000, -12]
    assert all(y == 20 for e in (first, second) for _, y in e["pitchCents"])
    assert members == ["silent", "a", "b", "hidden"]


def test_combined_expression_limits_samples_and_values():
    phrase = [[100 * i, 12] for i in range(64)]
    accent = [[100 * i + 50, -36 if i % 2 else 3] for i in range(64)]
    samples = _combine_curves(phrase, accent, (-36, 12))
    assert len(samples) == 64 and samples[0] == [0, 12] and samples[-1] == [6350, -24]
    assert all(-36 <= v <= 12 for _, v in samples)
    assert all(a[0] < b[0] for a, b in zip(samples, samples[1:]))


def test_spline_sampling_preserves_anchors_and_respects_renderer_limits():
    for count in range(1, 65):
        points = [[i if i < 3 else i * 101, 12 if i % 3 else -36] for i in range(count)]
        samples = _spline(points, (-36, 12))
        assert len(samples) <= 64
        assert all(p in samples for p in points)
        assert all(a[0] < b[0] for a, b in zip(samples, samples[1:]))
        assert all(-36 <= y <= 12 for x, y in samples)


def test_score_midi_follows_arpeggiator_until_direct_singer_binding(player):
    seq, _, _, prepare, step = player
    request = basic()
    request.arpeggiators = [
        SessionArpeggiatorConfig(arpeggiator_id="arp", input_channel=1, target_channel=2, enabled=True)
    ]
    seq.apply_prepared(prepare(request))
    seq.start(0)
    assert not step(Q).any()
    assert [message for _, message in seq._midi_service.events] == [(0x90, 60, 100)]

    request.arpeggiators.clear()
    seq.apply_prepared(prepare(request))
    assert [message for _, message in seq._midi_service.events] == [(0x90, 60, 100), (0x80, 60, 0)]
    assert step(Q).any()
    assert len(seq._midi_service.events) == 2


def test_chase_cut_ownership_pause_and_unmute(player):
    seq, bus, solo, prepare, step = player
    req = basic()
    req.score_tracks.append(req.score_tracks[0].model_copy(update=dict(track_id="second")))
    seq.apply_prepared(prepare(req))
    assert len(solo.attacks) == 1
    seq.start(0)
    assert not step().any()
    a = step(3 * Q // 2)
    assert bus.readers[1, 0].cursor == 31200 + 32
    assert np.array_equal(a[0:2], a[2:4]) and a.any()
    bus.gate.apply(1, {"lead": {"mute": True, "solo": False}})
    b = step()
    assert not b[:2].any() and b[2:4].any()
    bus.gate.apply(2, {"lead": {"mute": False, "solo": True}})
    c = step()
    assert c[:2].any() and not c[2:4].any()
    assert bus.readers[1, 0].cursor == 31200 + 96
    assert not step(3 * Q).any()
    for _ in range(5):
        assert step(Q).any()
        assert not step(0).any()
    seq.stop()
    assert not step().any()


def test_session_take_selection_stale_work_and_mid_phrase_replacement(player):
    seq, bus, solo, prepare, step = player
    req = basic()
    config = prepare(req)
    (old,) = config.tracks["lead"].pads[0].phrases
    seq.apply_prepared(config)
    seq.start(0)
    step(Q)
    req.score_tracks[0].pads[0].vocals["takeRevision"] = 1
    with pytest.raises(SupersededConfigurationError):
        solo.prepare(_prepare(req, (1,)), req, [INSTRUMENT], lambda: False)
    new = prepare(req)
    (fresh,) = new.tracks["lead"].pads[0].phrases
    assert fresh.take.key != old.take.key
    seq.apply_prepared(new)
    step()
    assert bus.readers[1, 0].clip is old and bus.starts == 1
    step(0)
    step(Q)
    assert bus.readers[1, 0].clip is fresh
    req.singer_takes = dict(selections=[dict(inputKey=fresh.take.key, digest="0" * 64)])
    with pytest.raises(ValueError, match="verified"):
        prepare(req)
    assert step().any() and bus.readers[1, 0].clip is fresh


def test_cropped_repetition_chases_and_stops(player):
    seq, bus, _, prepare, step = player
    wire = dict(
        end=4 * Q,
        clips=[
            dict(id="cut", start=0, length=Q // 2, offset=Q, content=[dict(pad=0, length=4 * Q)]),
            dict(id="repeat", start=2 * Q, length=Q // 2, offset=Q, content=[dict(pad=0, length=4 * Q)]),
        ],
    )
    seq.apply_prepared(prepare(basic(clip_schedule=wire, pad_loop_enabled=True)))
    seq.start(0)
    assert step().any()
    assert bus.readers[1, 0].cursor == 19232
    assert not step(Q).any()
    assert step(2 * Q).any()
    assert bus.readers[1, 0].cursor == 19232
    assert not step(3 * Q).any()


def test_manual_launch_and_temporary_audition(player):
    seq, bus, _, prepare, step = player
    req = basic()
    p = req.score_tracks[0].pads[0]
    draft = p.model_copy(deep=True, update=dict(pad_index=1))
    draft.notes[0].pitch += 2
    req.score_tracks[0].pads.append(draft)
    seq.apply_prepared(prepare(req))
    for action in ("play", "stop", "play"):
        seq.device_transport(
            SessionDeviceTransportRequest(action=action, track_ids=["lead"], pad_index=0 if action == "play" else None)
        )
        step()
        assert bool(seq._config.tracks["lead"].enabled) == (action == "play")
    seq.queue_pad("lead", 1)
    assert seq._config.tracks["lead"].queued_pad == 1
    for revision, action in enumerate(("workspace_start", "workspace_end"), 1):
        seq.audition(
            SessionAuditionRequest(
                action=action,
                track_ids=["lead"],
                gesture_id="draft",
                revision=revision,
                sequence=[1] if revision == 1 else [],
            )
        )
        step()
    assert not seq.audition_status()


@pytest.mark.parametrize("rate", [44100, 48000])
@pytest.mark.parametrize("block", [1, 32])
def test_clock_reader_hundred_repeats(rate, block):
    gate = LaneOutputGate()
    bus = SingerBus({1: 2}, rate, block, gate)
    frames = round(rate * 0.5)
    values = np.stack([np.arange(frames), -np.arange(frames)])
    take = SimpleNamespace(key="clock")
    clip = Clip(0, frames, 0, frames, take, values)
    pad = SimpleNamespace(phrases=(clip,), phrase_starts=(0,))
    track = SimpleNamespace(track_id="lead", active_pad=0, enabled=True, phase_offset_subunit=0)
    runtime = SimpleNamespace(
        _running=True,
        _render_subunit_remainder=0,
        _active_pad_runtime=lambda t: pad,
        _local_transport_offset_for=lambda t, now: now % Q,
    )
    pages = Pages(rate)
    try:
        config = SimpleNamespace(
            singers={(1, 0): track},
            singer_pages=pages,
            timing=SimpleNamespace(transport_subunit_duration_seconds=0.5 / Q),
        )
        for i in range(100):
            runtime._absolute_subunit = i * Q + Q // 2
            bus.begin()
            bus.sync(runtime, config)
            assert bus.readers[1, 0].cursor == round(rate / 4) + block
            assert bus.pcm[0, -1] == -bus.pcm[1, -1]
            bus.begin()
            runtime._absolute_subunit += 1
            runtime._render_subunit_remainder = 2 * block * Q / rate - 1
            bus.sync(runtime, config)
            assert bus.readers[1, 0].cursor == round(rate / 4) + 2 * block
            runtime._render_subunit_remainder = 0
    finally:
        pages.close()


def test_nonblocking_page_loss_and_correct_recovery():
    pool = Pages(48000)
    pool.close()
    source = SimpleNamespace(key="a")
    clip = Clip(0, 2 * PAGE, 0, 2 * PAGE, source, np.ones((2, PAGE)))
    out = np.zeros((2, 32))
    reader = Reader()
    pool.copy(reader, clip, PAGE, out)
    assert not out.any() and pool.misses == 1
    pool.ready[source.key, 1] = np.stack([np.arange(PAGE), -np.arange(PAGE)])
    pool.copy(reader, clip, PAGE + 32, out)
    assert np.array_equal(out[0], np.arange(32, 64))
    assert len(pool.ready) <= CAPACITY


def test_english_and_german_phrases_are_longer_than_an_attack_page(player):
    _, _, solo, prepare, _ = player
    for language in ("en", "de"):
        req = SessionSequencerConfigRequest(score_tracks=[score(language)])
        conf = prepare(req)
        (clip,) = conf.tracks["lead"].pads[0].phrases
        assert clip.frames > PAGE * 8
        assert clip.attack.shape == (2, PAGE)
    assert len(solo.attacks) == 2


def test_arrangement_pause_and_momentary_speaker(player):
    from backend.tests.test_sequencer_source_transport import command, advance

    seq, bus, _, prepare, step = player
    req = basic(pad_loop_enabled=True, pad_loop_sequence=[0])
    draft = req.score_tracks[0].pads[0].model_copy(deep=True, update=dict(pad_index=1))
    draft.notes[0].pitch += 4
    req.score_tracks[0].pads.append(draft)
    seq.apply_prepared(prepare(req))
    command(seq, track=None)
    advance(seq, 10)
    assert step().any()
    before = bus.readers[1, 0].cursor
    command(seq, "pause", track=None)
    assert not step().any()
    command(seq, track=None)
    assert step().any()
    assert abs(bus.readers[1, 0].cursor - before) <= 32
    for revision, action in enumerate(("preview_start", "preview_end"), 1):
        seq.audition(
            SessionAuditionRequest(
                action=action,
                track_ids=["lead"],
                gesture_id="speaker",
                revision=revision,
                sequence=[1] if revision == 1 else [],
            )
        )
        step()
    assert not seq.audition_status()


def test_transposed_nested_score_and_audible_markers(player):
    from backend.tests.test_clip_transposition import plan, wire

    seq, bus, _, prepare, step = player
    schedule = wire(plans=[plan(c=2), plan(c=3)], refs=[0, 1], length=12 * Q)
    schedule["clips"][0]["content"][0]["length"] = 4 * Q
    req = basic(pad_loop_enabled=True, clip_schedule=schedule)
    config = prepare(req)
    track = config.tracks["lead"]
    (original,) = track.pads[0].phrases
    (transposed,) = track.transpose_variants[0, (0, 5)].phrases
    assert original.take.key != transposed.take.key
    assert len(config.singer_selection) == 2
    seq.apply_prepared(config)
    seq.start(0)
    for repeat in range(3):
        assert step((1 + 4 * repeat) * Q).any()
        assert bus.readers[1, 0].clip.take.key == transposed.take.key
    seq.stop()
    seq.start(0)
    for start in range(24000, 27200, 32):
        bus.begin()
        seq.advance_render_block(sample_rate=48000, ksmps=32, block_start_sample=start)
    marks = seq.drain_render_transport_events(engine_sample_start=24000, engine_sample_end=27200)
    assert marks and abs(marks[0].engine_sample - 27000) <= 1


def test_clock_worked_offset_without_replaying_onset(player):
    seq, bus, _, prepare, step = player
    config = prepare(basic())
    track = config.tracks["lead"]
    pad = track.pads[0]
    clip = replace(pad.phrases[0], start=19200)
    track.pads[0] = replace(pad, phrases=(clip,), phrase_starts=(clip.start,))
    seq.apply_prepared(config)
    seq.start(0)
    step(3 * Q // 2)
    assert bus.readers[1, 0].cursor - bus.block == 16800


def test_require_syllable_or_explicit_silence_and_check_each_word(player):
    _, _, solo, prepare, _ = player
    req = basic()
    pad = req.score_tracks[0].pads[0]
    other = pad.notes[0].model_copy(update=dict(id="extra", start_ticks=2 * Q))
    pad.notes.append(other)
    with pytest.raises(ValueError, match="extra"):
        prepare(req)
    pad.vocals["silentNoteIds"] = ["extra"]
    solo.service.client.pronounce = lambda _: {"syllables": [dict(word=0), dict(word=0)]}
    with pytest.raises(ValueError, match="syllable links for sun"):
        prepare(req)
    pad.vocals["words"][0]["syllables"][0]["overrides"] = [dict(alphabet="wrong", phones=["a"])]
    with pytest.raises(ValueError, match="Incompatible"):
        prepare(req)
    assert not solo.service.cache


def test_dictionary_split_preserves_other_holds_and_rejects_ambiguous_links():
    notes = [dict(syllable=i) for i in (0, 0, 1, 1, 2, 3, 3)]
    plan = dict(voice="one", words=["Still", "Going", "over"], notes=notes)
    phrase = SimpleNamespace(plan=plan, syllables=(1, 1, 2), note_ids=tuple("abcdefg"))
    lookup = {"one": [0, 1, 1, 2, 2], "two": [0, 1, 2, 2]}
    client = SimpleNamespace(pronounce=lambda part: {"syllables": [dict(word=i) for i in lookup[part["voice"]]]})

    def resolve():
        return validate_words(client, phrase, lambda: None, "Score 3 · Verse")

    assert resolve() == [0, 0, 1, 2, 3, 4, 4]
    assert [n["syllable"] for n in notes] == [0, 0, 1, 1, 2, 3, 3]
    plan["alternates"] = [dict(voice="two")]
    with pytest.raises(SingerWordError, match="Voices disagree.*Going"):
        resolve()
    lookup["two"] = lookup["one"]
    assert resolve() == [0, 0, 1, 2, 3, 4, 4]
    plan["overrides"] = [dict(word=1)]
    with pytest.raises(SingerWordError, match="Score 3 · Verse.*Going"):
        resolve()
    del plan["overrides"], plan["alternates"]
    lookup["one"] = [0, 1, 1, 1, 2, 2]
    with pytest.raises(SingerWordError, match="Going") as failure:
        resolve()
    assert failure.value.note == "c"


def test_singer_preflight_budget_rejects_excess_lanes(player):
    _, _, _, prepare, _ = player
    req = basic()
    req.score_tracks = [req.score_tracks[0].model_copy(update=dict(track_id=f"lane{i}")) for i in range(5)]
    with pytest.raises(ValueError, match="simultaneous"):
        prepare(req)


def test_singer_audio_cannot_drive_width():
    compiler = CompilerService(OpcodeService("/static/icons"))
    patch = PatchDocument.model_validate_json(FIXTURE.read_text())
    audio = patch.graph.nodes[0].model_copy(update=dict(id="constant", opcode="const_a", params=dict(value=0.5)))
    patch.graph.nodes.append(audio)
    patch.graph.connections.append(
        patch.graph.connections[0].model_copy(
            update=dict(from_node_id="constant", from_port_id="aout", to_node_id="voice", to_port_id="kwidth")
        )
    )
    with pytest.raises(CompilationError) as exc:
        compiler.compile_patch(patch, "internal:loopback", "null")
    assert "kwidth" in str(exc.value.diagnostics)
