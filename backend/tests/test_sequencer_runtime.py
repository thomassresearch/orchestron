from __future__ import annotations

from backend.app.services.sequencer_runtime_constants import TRANSPORT_SUBUNITS_PER_STEP, TRANSPORT_SUBUNITS_PER_BEAT

import json
from pathlib import Path

import pytest

from backend.app.models.session import SessionSequencerConfigRequest
from backend.app.services import sequencer_runtime
from backend.app.services.sequencer_runtime import SessionSequencerRuntime


class _FakeMidiService:
    def __init__(self) -> None:
        self.calls: list[tuple[str, list[list[int]], float | None]] = []

    def send_scheduled_message(
        self,
        selector: str,
        message: list[int],
        *,
        delivery_delay_seconds: float | None,
    ) -> str:
        self.calls.append((selector, [list(message)], delivery_delay_seconds))
        return "fake-output"

    def send_scheduled_messages(
        self,
        selector: str,
        messages: list[list[int]],
        *,
        delivery_delay_seconds: float | None,
    ) -> str:
        self.calls.append((selector, [list(message) for message in messages], delivery_delay_seconds))
        return "fake-output"


def _note_on_messages(midi_service: _FakeMidiService) -> list[list[int]]:
    note_ons: list[list[int]] = []
    for _selector, messages, _delivery_delay_seconds in midi_service.calls:
        for message in messages:
            if len(message) == 3 and (message[0] & 0xF0) == 0x90 and message[2] > 0:
                note_ons.append(message)
    return note_ons


@pytest.mark.parametrize("change", ["notes", "remove", "disable", "channel", "shorten"])
def test_prepared_edit_preserves_transport_and_releases_only_affected_notes(change: str) -> None:
    from backend.app.services.sequencer_runtime_config import compile_sequencer_runtime_config

    midi = _FakeMidiService()
    runtime = SessionSequencerRuntime(session_id="edit", midi_service=midi, midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    payload = {"playback_end_step": 10000, "tracks": [{
        "track_id": "lead", "midi_channel": 2, "length_beats": 4,
        "pads": [{"pad_index": 0, "length_beats": 4, "steps": [{"note": 60, "hold": True}]}],
    }]}
    request = SessionSequencerConfigRequest.model_validate(payload)
    runtime.configure(request)
    runtime.start()
    runtime.advance_render_block(sample_rate=48000, ksmps=16)
    position, remainder = runtime._absolute_subunit, runtime._render_subunit_remainder
    assert runtime._active_notes["lead"] == {60}
    midi.calls.clear()
    if change == "notes":
        request.tracks[0].pads[0].steps[0].note = 72
    elif change == "remove":
        request.tracks.clear()
    elif change == "disable":
        request.tracks[0].enabled = False
    elif change == "channel":
        request.tracks[0].midi_channel = 3
    else:
        runtime._absolute_subunit = 10000
        position = runtime._absolute_subunit
        request.playback_end_step = 1
    runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)))
    assert runtime._absolute_subunit == position
    assert runtime._render_subunit_remainder == remainder
    messages = [message for _, batch, _ in midi.calls for message in batch]
    if change == "notes":
        assert runtime._active_notes["lead"] == {60}
        assert messages == []
    elif change == "shorten":
        assert not runtime.status().running
        assert runtime._active_notes["lead"] == set()
    else:
        assert [0x81, 60, 0] in messages
        assert not runtime._active_notes.get("lead")


def test_constant_controller_edit_is_audible_at_application_without_waiting_for_loop() -> None:
    from backend.app.services.sequencer_runtime_config import compile_sequencer_runtime_config

    midi = _FakeMidiService()
    runtime = SessionSequencerRuntime(session_id="curve-edit", midi_service=midi, midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    request = SessionSequencerConfigRequest.model_validate({"playback_end_step": 10000, "controller_tracks": [{
        "track_id": "filter", "controller_number": 74, "pads": [{"pad_index": 0, "length_beats": 16,
        "keypoints": [{"position": 0, "value": 30}, {"position": 1, "value": 30}]}],
    }]})
    runtime.configure(request)
    runtime.start()
    runtime.advance_render_block(sample_rate=48000, ksmps=16)
    midi.calls.clear()
    request.controller_tracks[0].pads[0].keypoints[0].value = 90
    runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)))
    assert [0xB0, 74, 90] in [message for _, batch, _ in midi.calls for message in batch]


def test_changed_synced_timing_matches_transport_position_without_history_replay(monkeypatch) -> None:
    from backend.app.services.sequencer_runtime_config import compile_sequencer_runtime_config

    def new_runtime():
        return SessionSequencerRuntime(session_id="sync-edit", midi_service=_FakeMidiService(), midi_input_selector="test",
            controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)

    request = SessionSequencerConfigRequest.model_validate({"playback_end_step": 10000, "tracks": [
        {"track_id": "master", "midi_channel": 1, "length_beats": 2},
        {"track_id": "follower", "midi_channel": 2, "length_beats": 4, "sync_to_track_id": "master"},
    ]})
    runtime = new_runtime()
    runtime.configure(request)
    runtime.start(position_step=83)
    request.tracks[1].timing = request.timing.model_copy(update={"beat_rate_numerator": 3, "beat_rate_denominator": 2})
    reference = new_runtime()
    reference.configure(request)
    reference.start(position_step=83)
    monkeypatch.setattr(runtime, "_apply_absolute_subunit_locked", lambda *_: pytest.fail("history replay during apply"))
    runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)))
    assert runtime.status().transport_subunit == reference.status().transport_subunit
    actual = runtime._config.tracks["follower"]
    expected = reference._config.tracks["follower"]
    assert (actual.active_pad, actual.phase_offset_subunit, actual.enabled) == (expected.active_pad, expected.phase_offset_subunit, expected.enabled)


def test_midi_schedule_lead_is_100ms() -> None:
    assert sequencer_runtime._MIDI_SCHEDULE_LEAD_S == 0.100


def test_render_driven_sequencer_only_advances_when_render_blocks_arrive() -> None:
    midi_service = _FakeMidiService()
    runtime = SessionSequencerRuntime(
        session_id="session-render",
        midi_service=midi_service,  # type: ignore[arg-type]
        midi_input_selector="mido:test",
        controller_default_channels=(1,),
        clock_mode="render_driven",
        publish_event=lambda _event_type, _payload: None,
    )
    config = SessionSequencerConfigRequest.model_validate(
        {
            "timing": {
                "tempo_bpm": 120,
                "meter_numerator": 4,
                "meter_denominator": 4,
                "steps_per_beat": 4,
                "beat_rate_numerator": 1,
                "beat_rate_denominator": 1,
            },
            "step_count": 8,
            "playback_end_step": 8,
            "tracks": [
                {
                    "track_id": "lead",
                    "midi_channel": 1,
                    "length_beats": 1,
                    "active_pad": 0,
                    "enabled": True,
                    "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60]}],
                }
            ],
        }
    )

    runtime.configure(config)
    started = runtime.start(position_step=0)

    assert started.running is True
    assert started.transport_subunit == 0
    assert midi_service.calls == []

    tempo_bpm = runtime.advance_render_block(sample_rate=48_000, ksmps=64)
    advanced = runtime.status()

    assert tempo_bpm == 120
    assert advanced.running is True
    assert advanced.transport_subunit > 0
    assert midi_service.calls != []
    selector, messages, delivery_delay_seconds = midi_service.calls[0]
    assert selector == "mido:test"
    assert messages == [[0x90, 60, 100]]
    assert delivery_delay_seconds is None

    runtime.advance_render_block(sample_rate=48_000, ksmps=64)
    next_status = runtime.status()
    assert next_status.transport_subunit > advanced.transport_subunit


def test_render_driven_sequencer_emits_step_hits_crossed_inside_block() -> None:
    midi_service = _FakeMidiService()
    runtime = SessionSequencerRuntime(
        session_id="session-render-steps",
        midi_service=midi_service,  # type: ignore[arg-type]
        midi_input_selector="mido:test",
        controller_default_channels=(1,),
        clock_mode="render_driven",
        publish_event=lambda _event_type, _payload: None,
    )
    config = SessionSequencerConfigRequest.model_validate(
        {
            "timing": {
                "tempo_bpm": 120,
                "meter_numerator": 4,
                "meter_denominator": 4,
                "steps_per_beat": 4,
                "beat_rate_numerator": 1,
                "beat_rate_denominator": 1,
            },
            "step_count": 8,
            "playback_end_step": 8,
            "tracks": [
                {
                    "track_id": "drums",
                    "midi_channel": 1,
                    "length_beats": 1,
                    "active_pad": 0,
                    "enabled": True,
                    "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60, 61, 62, 63]}],
                }
            ],
        }
    )

    runtime.configure(config)
    runtime.start(position_step=0)

    for _ in range(5):
        runtime.advance_render_block(sample_rate=1_000, ksmps=100)

    assert _note_on_messages(midi_service) == [
        [0x90, 60, 100],
        [0x90, 61, 100],
        [0x90, 62, 100],
        [0x90, 63, 100],
    ]


def test_sequencer_step_event_carries_lightweight_runtime_delta() -> None:
    midi_service = _FakeMidiService()
    published_events: list[tuple[str, dict[str, object]]] = []
    runtime = SessionSequencerRuntime(
        session_id="session-render-events",
        midi_service=midi_service,  # type: ignore[arg-type]
        midi_input_selector="mido:test",
        controller_default_channels=(1,),
        clock_mode="render_driven",
        publish_event=lambda event_type, payload: published_events.append((event_type, payload)),
    )
    config = SessionSequencerConfigRequest.model_validate(
        {
            "timing": {
                "tempo_bpm": 120,
                "meter_numerator": 4,
                "meter_denominator": 4,
                "steps_per_beat": 4,
                "beat_rate_numerator": 1,
                "beat_rate_denominator": 1,
            },
            "step_count": 8,
            "playback_end_step": 8,
            "tracks": [
                {
                    "track_id": "lead",
                    "midi_channel": 1,
                    "length_beats": 1,
                    "active_pad": 0,
                    "enabled": True,
                    "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60, 61, 62, 63]}],
                }
            ],
        }
    )

    runtime.configure(config)
    runtime.start(position_step=0)
    runtime.advance_render_block(sample_rate=1_000, ksmps=100)

    sequencer_step_events = [payload for event_type, payload in published_events if event_type == "sequencer_step"]
    assert sequencer_step_events

    payload = sequencer_step_events[0]
    assert payload["previous_step"] == 0
    assert payload["current_step"] == 1
    assert payload["cycle"] == 0
    assert payload["running"] is True
    assert payload["step_count"] == 8
    assert payload["transport_subunit"] == TRANSPORT_SUBUNITS_PER_STEP
    assert "sequencer_status" not in payload

    tracks = payload["tracks"]
    assert isinstance(tracks, list)
    assert tracks == [{"track_id": "lead", "local_step": 0}]

    controller_tracks = payload["controller_tracks"]
    assert isinstance(controller_tracks, list)
    assert controller_tracks == []


def test_render_driven_advancement_does_not_construct_status_snapshots_per_block() -> None:
    midi_service = _FakeMidiService()
    runtime = SessionSequencerRuntime(
        session_id="session-render-status-hot-path",
        midi_service=midi_service,  # type: ignore[arg-type]
        midi_input_selector="mido:test",
        controller_default_channels=(1,),
        clock_mode="render_driven",
        publish_event=lambda _event_type, _payload: None,
    )
    runtime.configure(
        SessionSequencerConfigRequest.model_validate(
            {
                "timing": {"tempo_bpm": 120, "steps_per_beat": 4},
                "step_count": 8,
                "playback_end_step": 8,
                "tracks": [
                    {
                        "track_id": "lead",
                        "midi_channel": 1,
                        "length_beats": 1,
                        "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60]}],
                    }
                ],
            }
        )
    )
    runtime.start(position_step=0)

    original_status_locked = runtime._status_locked
    status_call_count = 0

    def count_status_calls():
        nonlocal status_call_count
        status_call_count += 1
        return original_status_locked()

    runtime._status_locked = count_status_calls  # type: ignore[method-assign]
    for _ in range(96):
        assert runtime.advance_render_block(sample_rate=48_000, ksmps=32) == 120

    assert status_call_count == 0
    assert runtime.status().running is True
    assert status_call_count == 1


def test_render_driven_pad_boundary_batches_switches_without_status_snapshots() -> None:
    midi_service = _FakeMidiService()
    published_events: list[tuple[str, dict[str, object]]] = []
    runtime = SessionSequencerRuntime(
        session_id="session-render-pad-switch-batch",
        midi_service=midi_service,  # type: ignore[arg-type]
        midi_input_selector="mido:test",
        controller_default_channels=(1,),
        clock_mode="render_driven",
        publish_event=lambda event_type, payload: published_events.append((event_type, payload)),
    )
    track_count = 64
    runtime.configure(
        SessionSequencerConfigRequest.model_validate(
            {
                "timing": {"tempo_bpm": 120, "steps_per_beat": 4},
                "step_count": 16,
                "playback_end_step": 16,
                "tracks": [
                    {
                        "track_id": f"track-{index}",
                        "midi_channel": (index % 16) + 1,
                        "length_beats": 1,
                        "active_pad": 0,
                        "enabled": True,
                        "pad_loop_enabled": True,
                        "pad_loop_sequence": [0, 1],
                        "pads": [
                            {"pad_index": 0, "length_beats": 1, "steps": [60]},
                            {"pad_index": 1, "length_beats": 1, "steps": [60]},
                        ],
                    }
                    for index in range(track_count)
                ],
                "controller_tracks": [
                    {
                        "track_id": "controller-1",
                        "controller_number": 74,
                        "length_beats": 1,
                        "active_pad": 0,
                        "enabled": True,
                        "pad_loop_enabled": True,
                        "pad_loop_sequence": [0, 1],
                        "pads": [
                            {"pad_index": 0, "length_beats": 1, "keypoints": [{"position": 0.0, "value": 20}]},
                            {"pad_index": 1, "length_beats": 1, "keypoints": [{"position": 0.0, "value": 20}]},
                        ],
                    }
                ],
            }
        )
    )
    runtime.start(position_step=0)

    original_status_locked = runtime._status_locked
    status_call_count = 0

    def count_status_calls():
        nonlocal status_call_count
        status_call_count += 1
        return original_status_locked()

    runtime._status_locked = count_status_calls  # type: ignore[method-assign]
    for _ in range(6):
        runtime.advance_render_block(sample_rate=1_000, ksmps=100)

    pad_switch_events = [
        payload for event_type, payload in published_events if event_type == "sequencer_pad_switches"
    ]
    assert len(pad_switch_events) == 1
    assert status_call_count == 0

    payload = pad_switch_events[0]
    switches = payload["switches"]
    assert isinstance(switches, list)
    assert len(switches) == track_count + 1
    assert {switch["track_id"] for switch in switches if isinstance(switch, dict)} == {
        *(f"track-{index}" for index in range(track_count)),
        "controller-1",
    }
    assert any(
        isinstance(switch, dict)
        and switch["track_id"] == "controller-1"
        and switch["track_kind"] == "controller"
        for switch in switches
    )
    assert payload["tracks"]
    local_steps = {track["track_id"]: track["local_step"] for track in payload["tracks"]}
    for switch in switches:
        if switch['track_kind'] == 'note':
            assert switch['local_step'] == local_steps[switch['track_id']] == 0


def test_render_wraps_at_exact_pattern_bounds_between_transport_steps() -> None:
    request = json.loads((Path(__file__).parent / "fixtures/sequencers/arranger_seek.json").read_text())
    start, end = 9911, 19330
    request.update(playback_start_step=3, playback_end_step=8, playback_loop=True, playback_loop_subunits=[start, end])
    runtime = SessionSequencerRuntime(session_id="pattern-loop", midi_service=_FakeMidiService(), midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    runtime.configure(SessionSequencerConfigRequest.model_validate(request))
    assert runtime.start(position_step=3).transport_subunit == start
    positions = []
    for _ in range(500):
        runtime.advance_render_block(sample_rate=48000, ksmps=64)
        positions.append(runtime.status().transport_subunit)
    assert all(start <= position < end for position in positions)
    assert any(after < before for before, after in zip(positions, positions[1:]))


@pytest.mark.parametrize("playing", [False, True])
def test_seek_applies_new_loop_bounds_and_position_together(playing: bool) -> None:
    from backend.app.services.sequencer_runtime_config import compile_sequencer_runtime_config

    midi = _FakeMidiService()
    runtime = SessionSequencerRuntime(session_id="seek", midi_service=midi, midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    request = SessionSequencerConfigRequest.model_validate(json.loads(
        (Path(__file__).parent / "fixtures/sequencers/arranger_seek.json").read_text()
    ))
    runtime.configure(request)
    runtime.start(position_step=48)
    runtime.advance_render_block(sample_rate=48000, ksmps=64)
    if not playing:
        runtime.stop()
    midi.calls.clear()

    request.playback_start_step = 32
    request.playback_end_step = 40
    request.playback_loop = True
    status = runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)),
        position_step=32)
    assert status.running is playing
    assert status.transport_subunit == 32 * TRANSPORT_SUBUNITS_PER_STEP
    assert status.tracks[0].active_pad == 1
    if playing:
        assert [0x80, 67, 0] in [message for _, batch, _ in midi.calls for message in batch]
        midi.calls.clear()
        runtime.advance_render_block(sample_rate=48000, ksmps=64)
        assert [0x90, 67, 100] in _note_on_messages(midi), "seek must play the note at the target beat"
        positions = []
        for _ in range(800):
            runtime.advance_render_block(sample_rate=48000, ksmps=64)
            positions.append(runtime.status().transport_subunit)
        assert all(32 * TRANSPORT_SUBUNITS_PER_STEP <= position < 40 * TRANSPORT_SUBUNITS_PER_STEP for position in positions)
        assert any(after < before for before, after in zip(positions, positions[1:]))

    # Clearing a late loop and jumping back must not stop at the new end first.
    request.playback_start_step = 0
    request.playback_end_step = 32
    request.playback_loop = False
    status = runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)),
        position_step=4)
    assert status.running is playing
    assert status.transport_subunit == 4 * TRANSPORT_SUBUNITS_PER_STEP
    assert status.tracks[0].active_pad == 0
    if playing:
        runtime.advance_render_block(sample_rate=48000, ksmps=64)
        assert runtime.status().transport_subunit > 4 * TRANSPORT_SUBUNITS_PER_STEP


def test_controller_channel_edit_sends_current_value_and_preserves_transport_and_queue() -> None:
    from backend.app.services.sequencer_runtime_config import compile_sequencer_runtime_config

    midi = _FakeMidiService()
    runtime = SessionSequencerRuntime(session_id="channel-edit", midi_service=midi, midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    request = SessionSequencerConfigRequest.model_validate({"playback_end_step": 10000, "controller_tracks": [{
        "track_id": "filter", "controller_number": 74, "target_channels": [1, 16],
        "pads": [{"pad_index": index, "length_beats": 4,
            "keypoints": [{"position": 0, "value": 30}, {"position": 1, "value": 30}]} for index in (0, 1)],
    }]})
    runtime.configure(request)
    runtime.start()
    runtime.advance_render_block(sample_rate=48000, ksmps=16)
    assert {tuple(message) for _, batch, _ in midi.calls for message in batch if message[0] & 0xF0 == 0xB0} == {
        (0xB0, 74, 30), (0xBF, 74, 30)}
    runtime.queue_pad("filter", 1)
    position = runtime._absolute_subunit
    midi.calls.clear()
    request.controller_tracks[0].target_channels = [2, 16]
    runtime.apply_prepared(compile_sequencer_runtime_config(request, controller_default_channels=(1,)))
    assert runtime._absolute_subunit == position
    assert runtime.status().running
    assert runtime.status().controller_tracks[0].queued_pad == 1
    assert [message for _, batch, _ in midi.calls for message in batch] == [[0xB1, 74, 30], [0xBF, 74, 30]]


def _audition_runtime(*, repeat=False):
    runtime = SessionSequencerRuntime(session_id="audition", midi_service=_FakeMidiService(), midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    request = SessionSequencerConfigRequest.model_validate({"playback_end_step": 256, "tracks": [
        {"track_id": identity, "midi_channel": channel, "pad_loop_enabled": True,
         "pad_loop_repeat": repeat, "pad_loop_sequence": [0, -4, 1],
         "pads": [{"pad_index": index, "length_beats": 4, "steps": [{"note": 60 + index}]} for index in range(2)]}
        for identity, channel in [("lead", 1), ("other", 2)]]})
    runtime.configure(request)
    return runtime, request


def _preview_runtime():
    runtime, _ = _audition_runtime()
    request = SessionSequencerConfigRequest.model_validate_json(
        (Path(__file__).parent / "fixtures/sequencers/momentary_preview.json").read_text())
    runtime.configure(request)
    return runtime, request


def _preview_command(action="preview_start", revision=1, gesture="hold", targets=None):
    from backend.app.models.session import SessionAuditionRequest
    return SessionAuditionRequest(action=action, gesture_id=gesture, revision=revision,
        track_ids=targets or ["lead"], sequence=[1, -2] if action == "preview_start" else [])


@pytest.mark.parametrize("return_beat,enabled,token", [(2, True, 0), (5, True, -4), (13, False, None)])
def test_momentary_preview_waits_for_cycle_and_returns_at_current_song_position(return_beat, enabled, token):
    runtime, request = _preview_runtime()
    runtime.start()
    beat = runtime._transport_subunit_count_for_length(1, runtime._config.tracks["lead"].timing)
    runtime._advance_render_to_event_locked(runtime._config, beat)
    other_before = runtime._config.tracks["other"].phase_offset_subunit
    runtime.audition(_preview_command())
    lead = runtime._config.tracks["lead"]
    assert lead.active_pad == 0 and lead.phase_offset_subunit == 0
    assert runtime.status().auditions["lead"]["queued"] == "start"
    assert not runtime.status().auditions["lead"]["preview_active"]
    assert runtime._config.tracks["other"].phase_offset_subunit == other_before
    if return_beat >= 4:
        runtime._advance_render_to_event_locked(runtime._config, 4 * beat)
        assert lead.active_pad == 1 and lead.phase_offset_subunit == 4 * beat
        assert runtime.status().auditions["lead"]["preview_active"]
    assert runtime.status().auditions["lead"]["preview_gesture"] == "hold"
    runtime._advance_render_to_event_locked(runtime._config, return_beat * beat)
    runtime.audition(_preview_command("preview_end", 2))
    assert lead.enabled == enabled
    if enabled:
        assert runtime._current_pad_loop_token(lead) == token
    else:
        assert lead.sequence_ended
    assert not runtime.status().auditions
    assert request.tracks[0].pad_loop_sequence == [0, -4, 1]


def test_preview_preserves_manual_phase_stopped_tracks_and_existing_audition():
    from backend.app.models.session import SessionAuditionRequest
    runtime, request = _preview_runtime()
    request.tracks[0].pad_loop_enabled = False
    runtime.configure(request)
    runtime.start()
    runtime._midi_service.arranger_running = False
    lead = runtime._config.tracks["lead"]
    lead.active_pad = 1
    lead.phase_offset_subunit = TRANSPORT_SUBUNITS_PER_STEP
    runtime._absolute_subunit = (2 * TRANSPORT_SUBUNITS_PER_STEP)
    runtime.audition(_preview_command())
    assert runtime.status().auditions["lead"]["preview_active"]
    runtime._absolute_subunit = 1260
    runtime.audition(_preview_command("preview_end", 2))
    assert lead.enabled and lead.active_pad == 1 and lead.phase_offset_subunit == TRANSPORT_SUBUNITS_PER_STEP
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[0, -1]))
    runtime._seek_absolute_subunit_locked(3000)
    previous = dict(runtime._auditions["lead"])
    runtime.audition(_preview_command(revision=3))
    runtime.audition(_preview_command("preview_end", 4))
    assert runtime._auditions["lead"]["sequence"] == previous["sequence"]
    assert runtime._auditions["lead"]["origin"] == previous["origin"]
    runtime.clear_auditions(stop=True)
    runtime.audition(_preview_command(revision=5))
    runtime.audition(_preview_command("preview_end", 6))
    assert not lead.enabled


def test_preview_ordering_batch_atomicity_and_late_release_after_transport_reset():
    runtime, _ = _preview_runtime()
    runtime.start()
    with pytest.raises(ValueError):
        runtime.audition(_preview_command(targets=["lead", "missing"]))
    assert not runtime.status().auditions
    runtime.audition(_preview_command(targets=["lead", "other"]))
    boundary = runtime._auditions["lead"]["boundary"]
    assert boundary == runtime._auditions["other"]["boundary"]
    runtime._advance_render_to_event_locked(runtime._config, boundary)
    assert runtime._auditions["lead"]["origin"] == runtime._auditions["other"]["origin"]
    runtime.audition(_preview_command(revision=2, gesture="new", targets=["lead", "other"]))
    runtime.audition(_preview_command("preview_end", 3, targets=["lead", "other"]))
    assert runtime.status().auditions["lead"]["preview_gesture"] == "new"
    with pytest.raises(ValueError, match="Stale"):
        runtime.audition(_preview_command(revision=1))
    runtime.clear_auditions(stop=True)
    runtime.audition(_preview_command("preview_end", 4, gesture="new", targets=["lead", "other"]))
    assert not runtime.status().auditions
    assert not runtime._config.tracks["lead"].enabled
    # Release received before delayed launch creates an ordering tombstone.
    runtime.audition(_preview_command("preview_end", 6))
    with pytest.raises(ValueError, match="Stale"):
        runtime.audition(_preview_command(revision=5))


def test_standalone_preview_return_does_not_enable_other_stopped_lanes():
    runtime, _ = _preview_runtime()
    runtime.audition(_preview_command())
    assert runtime.status().running and not runtime.status().arranger_active
    assert runtime.status().auditions["lead"]["preview_active"]
    assert runtime._config.tracks["lead"].enabled
    assert not runtime._config.tracks["other"].enabled
    runtime._seek_absolute_subunit_locked((4 * TRANSPORT_SUBUNITS_PER_STEP))
    assert runtime._auditions["lead"]["origin"] == (4 * TRANSPORT_SUBUNITS_PER_STEP)
    runtime.audition(_preview_command("preview_end", 2))
    assert not runtime._config.tracks["lead"].enabled
    assert not runtime._config.tracks["other"].enabled


def test_audition_boundary_return_into_rest_and_finite_end_preserves_other_track():
    from backend.app.models.session import SessionAuditionRequest
    runtime, request = _audition_runtime()
    runtime.start()
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[1, -2]))
    assert runtime.status().auditions == {"lead": {"active": False, "queued": "start"}}
    runtime._advance_render_to_event_locked(runtime._config, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    lead = runtime._config.tracks["lead"]
    other = runtime._config.tracks["other"]
    assert (lead.active_pad, lead.pad_loop_position, lead.phase_offset_subunit) == (1, 0, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert (other.pad_loop_position, other.phase_offset_subunit) == (1, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    runtime.audition(SessionAuditionRequest(action="return", track_ids=["lead"]))
    runtime._advance_render_to_event_locked(runtime._config, 8 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert lead.active_pad == 1 and lead.pad_loop_position == 2
    assert not runtime.status().auditions
    # Returning past an authored finite end leaves the track ended.
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[1]))
    runtime._advance_render_to_event_locked(runtime._config, 12 * TRANSPORT_SUBUNITS_PER_BEAT)
    runtime.audition(SessionAuditionRequest(action="return", track_ids=["lead"]))
    runtime._advance_render_to_event_locked(runtime._config, 16 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert not lead.enabled and lead.sequence_ended
    assert request.tracks[0].pad_loop_sequence == [0, -4, 1]
    assert not request.tracks[0].pad_loop_repeat


def test_stopped_audition_only_starts_target_and_seek_restarts_first_token():
    from backend.app.models.session import SessionAuditionRequest
    runtime, request = _audition_runtime()
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[1, -2]))
    assert runtime.status().running
    assert runtime._config.tracks["lead"].enabled
    assert not runtime._config.tracks["other"].enabled
    runtime._seek_absolute_subunit_locked(48 * TRANSPORT_SUBUNITS_PER_STEP)
    lead = runtime._config.tracks["lead"]
    assert lead.active_pad == 1 and lead.pad_loop_position == 0
    assert lead.phase_offset_subunit == runtime._absolute_subunit
    assert not runtime._config.tracks["other"].enabled
    runtime.configure(request)
    assert runtime._config.tracks["lead"].pad_loop_sequence == (1, -2)
    runtime.stop()
    assert runtime.status().auditions == {}
    assert runtime._config.tracks["lead"].pad_loop_sequence == (0, -4, 1)


def test_audition_rejects_invalid_drummer_batch_atomically_and_cancels_pending():
    from backend.app.models.session import SessionAuditionRequest
    runtime, _ = _audition_runtime()
    runtime.start()
    with pytest.raises(ValueError):
        runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead", "missing"], sequence=[1]))
    assert not runtime.status().auditions
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead", "other"], sequence=[1, -1]))
    assert runtime._auditions["lead"]["boundary"] == runtime._auditions["other"]["boundary"]
    runtime.audition(SessionAuditionRequest(action="cancel", track_ids=["lead", "other"]))
    assert not runtime.status().auditions


def test_audition_waits_for_disabled_track_boundary_and_returns_into_rest():
    from backend.app.models.session import SessionAuditionRequest
    runtime, request = _audition_runtime()
    request.tracks[0].enabled = False
    runtime.configure(request)
    runtime.start()
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[-1, 1]))
    assert runtime.status().auditions["lead"] == {"active": False, "queued": "start"}
    runtime._advance_render_to_event_locked(runtime._config, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert runtime._config.tracks["lead"].pad_loop_position == 0
    runtime.audition(SessionAuditionRequest(action="return", track_ids=["lead"]))
    runtime._advance_render_to_event_locked(runtime._config, 5 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert not runtime._config.tracks["lead"].enabled
    assert not runtime.status().auditions

    # An enabled arrangement resumes in its authored silence at beat five.
    runtime, request = _audition_runtime()
    runtime.start()
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[-1, 1]))
    runtime._advance_render_to_event_locked(runtime._config, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    runtime.audition(SessionAuditionRequest(action="return", track_ids=["lead"]))
    runtime._advance_render_to_event_locked(runtime._config, 5 * TRANSPORT_SUBUNITS_PER_BEAT)
    lead = runtime._config.tracks["lead"]
    assert lead.enabled and lead.pad_loop_position == 1
    assert runtime._current_pad_loop_token(lead) == -4
    assert lead.phase_offset_subunit == 4 * TRANSPORT_SUBUNITS_PER_BEAT
    assert runtime._config.tracks["other"].pad_loop_position == 1


def test_controller_audition_keeps_rational_boundaries_and_restarts_on_song_loop():
    from backend.app.models.session import SessionAuditionRequest
    runtime, request = _audition_runtime()
    payload = request.model_dump()
    payload.update(playback_loop=True, playback_end_step=64, controller_tracks=[{
        "track_id": "filter", "controller_number": 74, "enabled": True,
        "timing": {**request.timing.model_dump(), "beat_rate_numerator": 3, "beat_rate_denominator": 2},
        "pad_loop_enabled": True, "pad_loop_repeat": False, "pad_loop_sequence": [0, -4],
        "pads": [{"pad_index": index, "length_beats": 4,
            "keypoints": [{"position": 0, "value": 30 + index}, {"position": 1, "value": 30 + index}]} for index in (0, 1)],
    }])
    runtime.configure(SessionSequencerConfigRequest.model_validate(payload))
    runtime.start()
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["filter"], sequence=[1, -1]))
    boundary = 4 * TRANSPORT_SUBUNITS_PER_BEAT * 2 // 3
    assert runtime._auditions["filter"]["boundary"] == boundary
    runtime._advance_render_to_event_locked(runtime._config, boundary)
    track = runtime._config.controller_tracks["filter"]
    assert track.active_pad == 1 and track.phase_offset_subunit == boundary
    runtime._advance_render_to_event_locked(runtime._config, 64 * TRANSPORT_SUBUNITS_PER_STEP)
    assert runtime._absolute_subunit == 0
    assert track.active_pad == 1 and track.pad_loop_position == 0 and track.phase_offset_subunit == 0
    runtime.audition(SessionAuditionRequest(action="stop", track_ids=["filter"]))
    assert not track.enabled and not runtime.status().auditions
    assert runtime._config.tracks["other"].enabled


def test_seek_applies_pending_audition_replacement_and_return_at_destination():
    from backend.app.models.session import SessionAuditionRequest
    runtime, _ = _audition_runtime()
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[0]))
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[1, -2]))
    runtime._seek_absolute_subunit_locked(5 * TRANSPORT_SUBUNITS_PER_BEAT)
    lead = runtime._config.tracks["lead"]
    assert lead.active_pad == 1 and lead.phase_offset_subunit == 5 * TRANSPORT_SUBUNITS_PER_BEAT
    assert runtime.audition_status()["lead"] == {"active": True, "queued": None}
    runtime.audition(SessionAuditionRequest(action="return", track_ids=["lead"]))
    runtime._seek_absolute_subunit_locked(6 * TRANSPORT_SUBUNITS_PER_BEAT)
    assert not runtime.audition_status()
    assert runtime._current_pad_loop_token(lead) == -4


def test_cancel_preview_before_boundary_leaves_notes_and_clock_untouched():
    runtime, _ = _preview_runtime()
    runtime.start()
    runtime._advance_render_to_event_locked(runtime._config, TRANSPORT_SUBUNITS_PER_BEAT)
    midi = runtime._midi_service
    before = list(midi.calls)
    lead = runtime._config.tracks["lead"]
    phase = lead.phase_offset_subunit
    runtime.audition(_preview_command())
    runtime.audition(_preview_command("preview_end", 2))
    assert midi.calls == before
    assert lead.phase_offset_subunit == phase and lead.active_pad == 0
    assert runtime._absolute_subunit == TRANSPORT_SUBUNITS_PER_BEAT and runtime.status().arranger_active
    assert not runtime.status().auditions


def _workspace_command(action="workspace_start", revision=1, sequence=None, gesture="workspace", targets=None):
    from backend.app.models.session import SessionAuditionRequest
    return SessionAuditionRequest(action=action, gesture_id=gesture, revision=revision,
        track_ids=targets or ["lead"], sequence=(sequence or [1, -2]) if action == "workspace_start" else [])


def test_workspace_preview_layers_restore_manual_phase_and_stopped_state():
    runtime, request = _preview_runtime()
    request.tracks[0].pad_loop_enabled = False
    runtime.configure(request)
    runtime.start()
    runtime._midi_service.arranger_running = False
    lead = runtime._config.tracks["lead"]
    lead.active_pad = 1
    lead.phase_offset_subunit = TRANSPORT_SUBUNITS_PER_STEP
    runtime._absolute_subunit = (2 * TRANSPORT_SUBUNITS_PER_STEP)
    runtime.audition(_workspace_command())
    workspace_origin = runtime._auditions["lead"]["origin"]
    assert runtime.audition_status()["lead"]["workspace_active"]
    runtime.audition(_preview_command())
    assert runtime.audition_status()["lead"]["preview_active"]
    runtime._absolute_subunit = 1260
    runtime.audition(_preview_command("preview_end", 2))
    assert runtime._auditions["lead"]["origin"] == workspace_origin
    assert "preview" not in runtime._auditions["lead"]
    runtime.audition(_workspace_command("workspace_end", 2))
    assert not runtime.audition_status()
    assert lead.enabled and lead.active_pad == 1 and lead.phase_offset_subunit == TRANSPORT_SUBUNITS_PER_STEP
    runtime.clear_auditions(stop=True)
    lead.enabled = False
    runtime.audition(_workspace_command(revision=3))
    runtime.audition(_workspace_command("workspace_end", 4))
    assert not lead.enabled


def test_workspace_status_tracks_occurrences_rests_and_wrap_for_all_drummer_rows():
    runtime, _ = _preview_runtime()
    targets = ["lead", "other"]
    sequence = [0, 0, -1, 1]
    runtime.audition(_workspace_command(sequence=sequence, targets=targets))
    for beat, position in [(0, 0), (4, 1), (8, 2), (9, 3), (13, 0)]:
        if beat:
            runtime._advance_render_to_event_locked(runtime._config, beat * TRANSPORT_SUBUNITS_PER_BEAT)
        for identity in targets:
            status = runtime.audition_status()[identity]
            assert status["workspace_sequence"] == sequence
            assert status["workspace_position"] == position
            marker = runtime._sequencer_runtime_delta_payload_locked(runtime._config)["auditions"][identity]
            assert marker == status
    runtime.audition(_preview_command(targets=targets))
    assert all(runtime.audition_status()[identity]["workspace_position"] is None for identity in targets)
    runtime.audition(_preview_command("preview_end", 2, targets=targets))
    assert all(runtime.audition_status()[identity]["workspace_position"] == 0 for identity in targets)
    runtime.audition(_workspace_command("workspace_end", 2, targets=targets))
    assert not runtime.audition_status()


def test_workspace_status_keeps_audible_sequence_until_queued_edit_starts():
    runtime, _ = _preview_runtime()
    runtime.start()
    runtime.audition(_workspace_command(sequence=[0, 1]))
    queued = runtime.audition_status()["lead"]
    assert queued["workspace_position"] is None and queued["workspace_sequence"] == []
    runtime._advance_render_to_event_locked(runtime._config, 4 * TRANSPORT_SUBUNITS_PER_BEAT)
    runtime.audition(_workspace_command(revision=2, sequence=[1, 0]))
    queued = runtime.audition_status()["lead"]
    assert queued["workspace_position"] == 0 and queued["workspace_sequence"] == [0, 1]
    assert queued["workspace_pending_sequence"] == [1, 0]
    assert queued["workspace_queued"]
    runtime._advance_render_to_event_locked(runtime._config, 8 * TRANSPORT_SUBUNITS_PER_BEAT)
    playing = runtime.audition_status()["lead"]
    assert playing["workspace_position"] == 0 and playing["workspace_sequence"] == [1, 0]
    assert "workspace_pending_sequence" not in playing
    assert not playing["workspace_queued"]


def test_repeated_workspace_pad_emits_a_boundary_marker_without_a_global_step_change():
    runtime, request = _preview_runtime()
    request.tracks[0].timing.beat_rate_numerator = 2
    request.tracks[0].pads[0].length_beats = 1
    runtime.configure(request)
    runtime.start()
    runtime._midi_service.arranger_running = False
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_STEP // 2
    runtime.audition(_workspace_command(sequence=[0, 0]))
    runtime._advance_render_to_event_locked(runtime._config, (4 * TRANSPORT_SUBUNITS_PER_STEP))
    runtime._render_block_start_sample = 100
    runtime._render_event_sample = 100
    runtime._advance_render_to_event_locked(runtime._config, TRANSPORT_SUBUNITS_PER_STEP * 9 // 2)
    assert runtime._absolute_subunit // TRANSPORT_SUBUNITS_PER_STEP == 4
    event = runtime._render_transport_events[-1]
    assert event.kind == "pad_switches"
    assert event.payload["auditions"]["lead"]["workspace_position"] == 1


def test_workspace_update_under_speaker_returns_to_updated_workspace_then_original():
    runtime, _ = _preview_runtime()
    runtime.audition(_workspace_command())
    runtime.audition(_preview_command())
    sounding = runtime._auditions["lead"]["sequence"]
    runtime.audition(_workspace_command(revision=2, sequence=[0, -1, 1]))
    assert runtime._auditions["lead"]["sequence"] == sounding
    pending = runtime._auditions["lead"]["preview"]["previous"]
    runtime._seek_absolute_subunit_locked(pending["boundary"])
    runtime.audition(_preview_command("preview_end", 2))
    assert runtime._auditions["lead"]["sequence"] == (0, -1, 1)
    runtime.audition(_workspace_command("workspace_end", 3))
    assert not runtime._config.tracks["lead"].enabled
    assert not runtime.audition_status()


def test_workspace_updates_follow_hidden_cycle_and_release_keeps_elapsed_position():
    runtime, _ = _preview_runtime()
    beat = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(_workspace_command(sequence=[-1, 0]))
    runtime.audition(_preview_command())
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_STEP
    runtime.audition(_workspace_command(revision=2, sequence=[0, -1, 1]))
    pending = runtime._auditions["lead"]["preview"]["previous"]
    assert pending["boundary"] == beat  # Workspace rest, not the four-beat speaker pad.
    runtime._absolute_subunit = 2 * beat
    runtime.audition(_preview_command("preview_end", 2))
    lead = runtime._config.tracks["lead"]
    assert runtime._auditions["lead"]["origin"] == beat
    assert lead.phase_offset_subunit == beat and lead.active_pad == 0
    assert runtime._local_transport_offset_for(lead, runtime._absolute_subunit) == beat


@pytest.mark.parametrize("release_beat", [3, 6])
def test_repeated_workspace_updates_under_speaker_use_already_due_replacement(release_beat):
    runtime, _ = _preview_runtime()
    beat = TRANSPORT_SUBUNITS_PER_BEAT
    runtime.audition(_workspace_command(sequence=[-1, 0]))
    runtime.audition(_preview_command())
    runtime.audition(_workspace_command(revision=2, sequence=[0, -1, 1]))
    runtime._absolute_subunit = 2 * beat
    runtime.audition(_workspace_command(revision=3, sequence=[-2, 1]))
    pending = runtime._auditions["lead"]["preview"]["previous"]
    assert pending["boundary"] == 5 * beat
    runtime._absolute_subunit = release_beat * beat
    runtime.audition(_preview_command("preview_end", 2))
    lead = runtime._config.tracks["lead"]
    expected_origin = (1 if release_beat == 3 else 5) * beat
    assert runtime._auditions["lead"]["origin"] == expected_origin
    assert lead.phase_offset_subunit == expected_origin and lead.pad_loop_position == 0
    assert runtime._current_pad_loop_token(lead) == (0 if release_beat == 3 else -2)


def test_seek_resets_every_audition_layer_before_nested_restoration():
    from backend.app.models.session import SessionAuditionRequest
    runtime, _ = _preview_runtime()
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[0, -1]))
    runtime.audition(_workspace_command())
    runtime.audition(_preview_command())
    runtime._seek_absolute_subunit_locked(5 * TRANSPORT_SUBUNITS_PER_BEAT)
    runtime.audition(_preview_command("preview_end", 2))
    runtime.audition(_workspace_command("workspace_end", 2))
    lead = runtime._config.tracks["lead"]
    assert runtime._auditions["lead"]["origin"] == 5 * TRANSPORT_SUBUNITS_PER_BEAT
    assert lead.phase_offset_subunit == 5 * TRANSPORT_SUBUNITS_PER_BEAT and lead.pad_loop_position == 0


def test_workspace_stop_during_speaker_cannot_be_undone_by_late_release():
    runtime, _ = _preview_runtime()
    runtime.audition(_workspace_command())
    runtime.audition(_preview_command())
    runtime.audition(_workspace_command("workspace_end", 2))
    runtime.audition(_preview_command("preview_end", 2))
    assert not runtime.audition_status()
    assert not runtime._config.tracks["lead"].enabled
    with pytest.raises(ValueError, match="Stale"):
        runtime.audition(_workspace_command())


def test_workspace_queued_cancel_rows_and_reconfiguration_preserve_authored_data():
    runtime, request = _preview_runtime()
    runtime.start()
    runtime._absolute_subunit = TRANSPORT_SUBUNITS_PER_STEP
    targets = ["lead", "other"]
    runtime.audition(_workspace_command(targets=targets))
    assert runtime.audition_status()["lead"]["workspace_queued"]
    assert runtime._auditions["lead"]["boundary"] == runtime._auditions["other"]["boundary"]
    runtime.audition(_workspace_command("workspace_end", 2, targets=targets))
    assert not runtime.audition_status()
    runtime.audition(_workspace_command(revision=3, targets=targets))
    boundary = runtime._auditions["lead"]["boundary"]
    runtime._advance_render_to_event_locked(runtime._config, boundary)
    runtime.audition(_preview_command(targets=targets))
    runtime.configure(request)
    runtime.audition(_workspace_command("workspace_end", 4, targets=targets))
    assert runtime._config.tracks["lead"].pad_loop_sequence == tuple(request.tracks[0].pad_loop_sequence)
    assert runtime._config.tracks["other"].pad_loop_sequence == tuple(request.tracks[1].pad_loop_sequence)
    assert not runtime.audition_status()


def test_workspace_restores_existing_latched_audition_and_rejects_partial_drummer_batch():
    from backend.app.models.session import SessionAuditionRequest
    runtime, _ = _preview_runtime()
    runtime.audition(SessionAuditionRequest(action="start", track_ids=["lead"], sequence=[0, -1]))
    previous = dict(runtime._auditions["lead"])
    with pytest.raises(ValueError):
        runtime.audition(_workspace_command(targets=["lead", "missing"]))
    assert runtime._auditions["lead"] == previous
    runtime.audition(_workspace_command())
    runtime.audition(_preview_command())
    runtime.audition(_workspace_command("workspace_end", 2))
    assert runtime._auditions["lead"]["sequence"] == previous["sequence"]
    assert runtime._auditions["lead"]["origin"] == previous["origin"]


def test_controller_workspace_emits_cc_values_and_restores_manual_phase():
    midi = _FakeMidiService()
    runtime = SessionSequencerRuntime(session_id="cc-workspace", midi_service=midi, midi_input_selector="test",
        controller_default_channels=(1,), clock_mode="render_driven", publish_event=lambda *_: None)
    request = SessionSequencerConfigRequest.model_validate({"playback_end_step": 10000, "controller_tracks": [{
        "track_id": "filter", "controller_number": 74, "target_channels": [1, 3], "pads": [
            {"pad_index": i, "length_beats": 1, "keypoints": [{"position": 0, "value": i * 90}, {"position": 1, "value": i * 90}]} for i in (0, 1)],
    }]})
    runtime.configure(request)
    runtime.start()
    runtime.advance_render_block(sample_rate=48000, ksmps=16)
    original = request.model_dump()
    runtime.audition(_workspace_command(sequence=[1, -1, 0], targets=["filter"]))
    for _ in range(1501):
        runtime.advance_render_block(sample_rate=48000, ksmps=16)
    assert runtime.audition_status()["filter"]["workspace_position"] == 0
    runtime.advance_render_block(sample_rate=48000, ksmps=16)
    messages = [message for _, batch, _ in midi.calls for message in batch]
    assert [0xB0, 74, 90] in messages and [0xB2, 74, 90] in messages
    runtime.audition(_preview_command(targets=["filter"]))
    for _ in range(1500):
        runtime.advance_render_block(sample_rate=48000, ksmps=16)
    runtime.audition(_preview_command("preview_end", 2, targets=["filter"]))
    assert runtime.audition_status()["filter"]["workspace_position"] == 1
    runtime.audition(_workspace_command("workspace_end", 2, targets=["filter"]))
    assert not runtime.audition_status()
    assert runtime._config.controller_tracks["filter"].active_pad == 0
    assert request.model_dump() == original


@pytest.mark.parametrize("after_boundary", [False, True])
def test_manual_launch_keeps_its_deadline_under_held_speaker(after_boundary):
    runtime, request = _preview_runtime()
    request.tracks[0].pad_loop_enabled = False
    runtime.configure(request)
    runtime.start()
    runtime._midi_service.arranger_running = False
    track = runtime._config.tracks["lead"]
    beat = runtime._transport_subunit_count_for_length(1, track.timing)
    runtime._advance_render_to_event_locked(runtime._config, beat)
    due = runtime._next_track_cycle_boundary_subunit(track, runtime._absolute_subunit)
    runtime.queue_pad("lead", 1)
    runtime.audition(_preview_command())
    release = due + beat if after_boundary else due - beat
    runtime._advance_render_to_event_locked(runtime._config, release)
    status = runtime.status().auditions["lead"]
    expected = (1, None) if after_boundary else (0, 1)
    assert (status["manual_active_pad"], status["manual_queued_pad"]) == expected
    runtime.audition(_preview_command("preview_end", 2))
    assert (track.active_pad, track.queued_pad) == expected
    if after_boundary:
        assert track.phase_offset_subunit == due


def test_physical_pattern_generator_restores_original_pad():
    runtime, request = _preview_runtime()
    config = request.model_dump()
    track = config["tracks"][0]
    track["pads"].append({"pad_index": 8, "length_beats": 1, "steps": [77]})
    track["audition_schedule"] = {"end": 20160, "cycle_ticks": 20160, "clips": [
        {"id": "take", "start": 0, "length": 20160, "content": [{"pad": 8, "length": 20160}]}]}
    runtime.configure(SessionSequencerConfigRequest.model_validate(config))
    original = runtime._config.tracks["lead"].active_pad
    command = _workspace_command(sequence=[8])
    command.clip_context = True
    runtime.audition(command)
    assert runtime._config.tracks["lead"].active_pad == 8
    runtime.audition(_workspace_command("workspace_end", 2))
    assert runtime._config.tracks["lead"].active_pad == original


def test_status_projects_the_audible_position_once_for_all_lanes(monkeypatch):
    runtime = SessionSequencerRuntime(session_id="audible-clock", midi_service=_FakeMidiService(),
        midi_input_selector="test", controller_default_channels=(1,),
        clock_mode="render_driven", publish_event=lambda *_: None)
    runtime.configure(SessionSequencerConfigRequest.model_validate({
        "step_count": 16,
        "tracks": [{"track_id": "notes", "timing": {"steps_per_beat": 6}}],
        "controller_tracks": [{"track_id": "cc", "controller_number": 74, "timing": {"steps_per_beat": 3}}],
    }))
    position = runtime._transport_position_locked
    calls = []

    def measure(config, absolute_subunit=None):
        calls.append(absolute_subunit)
        return position(config, absolute_subunit)

    audible = 19 * TRANSPORT_SUBUNITS_PER_STEP
    monkeypatch.setattr(runtime, "_transport_position_locked", measure)
    monkeypatch.setattr(runtime, "_visible_absolute_subunit_locked", lambda: audible)
    status = runtime.status()
    assert calls == [audible]
    assert status.transport_subunit == audible
    assert (status.cycle, status.current_step) == divmod(19, status.step_count)
    assert status.tracks[0].timing.steps_per_beat == 6
    assert status.controller_tracks[0].timing.steps_per_beat == 3
