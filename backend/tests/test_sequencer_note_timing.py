import pytest

from backend.app.models.session import SessionSequencerConfigRequest
from backend.app.services.sequencer_runtime import SessionSequencerRuntime


class Capture:
    output_name = "test"

    def __init__(self):
        self.sample = 0
        self.events = []

    def send_scheduled_messages(self, _selector, messages, *, delivery_delay_seconds):
        at = self.sample + round((delivery_delay_seconds or 0) * 6720)
        self.events.extend((at, tuple(message)) for message in messages)
        return self.output_name

    def send_scheduled_message(self, selector, message, *, delivery_delay_seconds):
        return self.send_scheduled_messages(selector, [message], delivery_delay_seconds=delivery_delay_seconds)


def make_runtime(steps, *, mode="render_driven", pads=None, **track_options):
    capture = Capture()
    runtime = SessionSequencerRuntime("timing", capture, "internal:loopback", (1,), lambda *_: None,
                                      clock_mode=mode, clock=lambda: capture.sample / 6720)
    config = SessionSequencerConfigRequest.model_validate({
        "playback_end_step": 24,
        "tracks": [{"track_id": "lead", "length_beats": 1,
                    "pads": pads or [{"pad_index": 0, "length_beats": 1, "steps": steps}], **track_options}],
    })
    runtime.configure(config)
    runtime.start()
    return runtime, capture, config


def advance(runtime, capture, until):
    if runtime._clock_mode == "render_driven":
        while runtime._running and capture.sample < until:
            count = min(137, until - capture.sample)
            runtime.advance_render_block(sample_rate=6720, ksmps=count, block_start_sample=capture.sample)
            capture.sample += count
    else:
        while capture.sample < until:
            duration = runtime.step_offline(capture.sample / 6720)
            if duration is None:
                break
            capture.sample = round(capture.sample + duration * 6720, 8)


def notes(capture):
    return [(at, message) for at, message in capture.events if message[0] & 0xF0 in (0x90, 0x80)]


@pytest.mark.parametrize("mode", ["render_driven", "offline"])
@pytest.mark.parametrize("offset", [-50, -20, 20, 50])
def test_offsets_move_attack_and_release_together(mode, offset):
    runtime, capture, _ = make_runtime([None, {"note": [60, 64], "timing_offset_percent": offset}, None, None], mode=mode)
    advance(runtime, capture, 2500)
    shift = round(840 * offset / 100)
    assert notes(capture) == [(840 + shift, (0x90, 60, 100)), (840 + shift, (0x90, 64, 100)),
                              (1680 + shift, (0x80, 60, 0)), (1680 + shift, (0x80, 64, 0))]


def test_hold_length_and_earlier_next_attack_clip_previous_note():
    runtime, capture, _ = make_runtime([{"note": 60, "timing_offset_percent": 20}, {"hold": True},
                                       {"note": 64, "timing_offset_percent": -20}, None])
    advance(runtime, capture, 2800)
    assert notes(capture) == [(168, (0x90, 60, 100)), (1512, (0x80, 60, 0)),
                              (1512, (0x90, 64, 100)), (2352, (0x80, 64, 0))]


@pytest.mark.parametrize("mode", ["render_driven", "offline"])
def test_early_first_note_clamps_on_start_and_anticipates_repeat_once(mode):
    runtime, capture, _ = make_runtime([{"note": 60, "timing_offset_percent": -25}, None, None, None], mode=mode)
    advance(runtime, capture, 5000)
    assert notes(capture) == [(0, (0x90, 60, 100)), (840, (0x80, 60, 0)),
                              (3150, (0x90, 60, 100)), (3990, (0x80, 60, 0))]


@pytest.mark.parametrize("action", ["pad", "stop", "pause", "end"])
def test_early_first_note_does_not_anticipate_a_different_pad_or_stop(action):
    runtime, capture, config = make_runtime([], pads=[
        {"pad_index": 0, "length_beats": 1, "steps": [{"note": 60, "timing_offset_percent": -25}]},
        {"pad_index": 1, "length_beats": 1, "steps": [{"note": 72, "timing_offset_percent": -25}]},
    ], pad_loop_enabled=action == "pause", pad_loop_sequence=[0, -1])
    if action == "pad":
        runtime.queue_pad("lead", 1)
    elif action == "stop":
        runtime._config.tracks["lead"].queued_enabled = False
    elif action == "end":
        config.playback_end_step = 8
        runtime.configure(config)
    advance(runtime, capture, 4000)
    attacks = [(at, msg[1]) for at, msg in notes(capture) if msg[0] == 0x90]
    assert attacks == ([(0, 60), (3360, 72)] if action == "pad" else [(0, 60)])


def test_equal_time_neighboring_notes_use_later_step():
    runtime, capture, _ = make_runtime([None, {"note": 60, "timing_offset_percent": 50},
                                       {"note": 64, "timing_offset_percent": -50}, None])
    advance(runtime, capture, 2500)
    assert notes(capture) == [(1260, (0x90, 64, 100)), (2100, (0x80, 64, 0))]


def test_live_edit_does_not_replay_a_shifted_note_or_release_its_successor():
    runtime, capture, config = make_runtime([None, {"note": 60, "timing_offset_percent": -20},
                                            {"note": 64, "timing_offset_percent": -20}, None])
    advance(runtime, capture, 750)
    config.tracks[0].pads[0].steps[1].timing_offset_percent = 20
    runtime.configure(config)
    advance(runtime, capture, 3000)
    assert [msg[1] for _, msg in notes(capture) if msg[0] == 0x90] == [60, 64]
    assert notes(capture)[-1] == (2352, (0x80, 64, 0))


@pytest.mark.parametrize("grid,numerator,denominator", [(2, 1, 1), (4, 3, 2), (8, 7, 4)])
def test_musical_timing_with_grid_and_beat_ratios_does_not_drift(grid, numerator, denominator):
    runtime, capture, _ = make_runtime([None, {"note": 60, "timing_offset_percent": -20}],
        timing={"steps_per_beat": grid, "beat_rate_numerator": numerator, "beat_rate_denominator": denominator})
    advance(runtime, capture, 10000)
    span = 3360 * denominator // (numerator * grid)
    length = 3360 * denominator // numerator
    attacks = [at for at, msg in notes(capture) if msg[0] == 0x90]
    assert attacks == [span - round(span / 5) + length * i for i in range(len(attacks))]


def test_hold_duration_across_pad_change():
    runtime, capture, _ = make_runtime([], pad_loop_enabled=True, pad_loop_sequence=[0, 1], pads=[
        {"pad_index": 0, "length_beats": 1, "steps": [None, None, {"note": 60, "timing_offset_percent": 20}, {"hold": True}]},
        {"pad_index": 1, "length_beats": 1, "steps": [{"hold": True}, None, None, None]},
    ])
    advance(runtime, capture, 5000)
    assert notes(capture) == [(1848, (0x90, 60, 100)), (4368, (0x80, 60, 0))]


def test_early_first_note_across_arranger_loop_does_not_double_trigger():
    runtime, capture, config = make_runtime([{"note": 60, "timing_offset_percent": -25}, None, None, None])
    config.playback_end_step = 8
    config.playback_loop = True
    runtime.configure(config)
    advance(runtime, capture, 7500)
    assert [at for at, msg in notes(capture) if msg[0] == 0x90] == [0, 3150, 6510]


def test_removing_offset_during_playback_preserves_owned_release():
    runtime, capture, config = make_runtime([None, {"note": 60, "timing_offset_percent": -20}, None, None])
    advance(runtime, capture, 750)
    config.tracks[0].pads[0].steps[1].timing_offset_percent = 0
    runtime.configure(config)
    advance(runtime, capture, 2500)
    assert notes(capture) == [(672, (0x90, 60, 100)), (1512, (0x80, 60, 0))]


def test_seek_cancels_owned_release_and_does_not_chase_past_attack():
    runtime, capture, _ = make_runtime([None, {"note": 60, "timing_offset_percent": -20}, None, None])
    advance(runtime, capture, 750)
    with runtime._lock:
        runtime._seek_absolute_subunit_locked(1800 * 6)
    capture.sample = 1800
    advance(runtime, capture, 3000)
    assert [msg[1] for _, msg in notes(capture) if msg[0] == 0x90] == [60]
    assert not runtime._timed_notes


def test_render_and_offline_share_pad_queues_loop_switches_and_release_order():
    payload = {
        "timing": {"tempo_bpm": 120, "steps_per_beat": 4},
        "playback_end_step": 16, "playback_loop": True,
        "tracks": [{"track_id": "lead", "length_beats": 1, "pads": [
            {"pad_index": pad, "length_beats": 1, "steps": [60 + pad, None, 67 + pad, None]}
            for pad in range(2)]}],
        "controller_tracks": [{"track_id": "cc", "controller_number": 21, "length_beats": 1,
            "target_channels": [1], "pads": [{"pad_index": pad, "length_beats": 1,
                "keypoints": [{"position": 0, "value": 20 + pad}]} for pad in range(2)]}],
    }
    results = []
    for mode in ("render_driven", "offline"):
        capture = Capture()
        runtime = SessionSequencerRuntime("parity", capture, "internal:loopback", (1,), lambda *_: None,
                                          clock_mode=mode, clock=lambda: capture.sample / 6720)
        runtime.configure(SessionSequencerConfigRequest.model_validate(payload))
        for identity in ("lead", "cc"):
            with pytest.raises(ValueError, match="not configured"):
                runtime.queue_pad(identity, 9)
            runtime.queue_pad(identity, 1)
            runtime.queue_pad(identity, 0)
        runtime.start()
        for identity in ("lead", "cc"):
            runtime.queue_pad(identity, 1)
            runtime.queue_pad(identity, None)
            runtime.queue_pad(identity, 1)
        advance(runtime, capture, 7400)
        results.append(capture.events)
        if mode == "offline":
            assert runtime.finish_offline(set()) == [("lane:lead", [0x80, 60, 0])]
            assert runtime.finish_offline(set()) == []
            assert runtime.step_offline(2) is None
        else:
            with pytest.raises(RuntimeError):
                runtime.step_offline(0)
            with pytest.raises(RuntimeError):
                runtime.finish_offline(set())
    assert results[0] == results[1]
    assert [(at, msg[2]) for at, msg in results[0] if msg[:2] == (0xb0, 21)] == [(0, 20), (3360, 21), (6720, 20)]


@pytest.mark.parametrize("step,pitches", [
    (61, [61]),
    ({"note": 36, "ratchets": 4}, [36] * 4),
    ({"note": [60, 64, 67], "strum_direction": "down", "strum_spread_percent": 40}, [67, 64, 60]),
])
def test_wall_clock_adapter_starts_and_finishes_on_its_own_thread(step, pitches):
    from threading import Event
    completed = Event()

    class Output(Capture):
        def send_scheduled_messages(self, selector, messages, *, delivery_delay_seconds):
            result = super().send_scheduled_messages(selector, messages, delivery_delay_seconds=delivery_delay_seconds)
            if any(message[1] == 123 for message in messages):
                completed.set()
            return result

    output = Output()
    runtime = SessionSequencerRuntime("wall", output, "internal:loopback", (1,), lambda *_: None, clock_mode="wall_clock")
    runtime.configure(SessionSequencerConfigRequest.model_validate({
        "playback_end_step": 4,
        "tracks": [{"track_id": "lead", "length_beats": 1, "pads": [{"pad_index": 0, "steps": [step]}]}],
    }))
    try:
        runtime.start()
        assert completed.wait(3)
        assert not runtime.status().running
        assert [msg for _, msg in notes(output) if msg[0] == 0x90] == [(0x90, pitch, 100) for pitch in pitches]
    finally:
        runtime.shutdown()
