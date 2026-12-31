from __future__ import annotations

from dataclasses import dataclass, field
from backend.app.models.clip_arrangement import PreparedClipSchedule
from typing import Any, Literal

from backend.app.services.sequencer_runtime_constants import (
    TRANSPORT_STEPS_PER_BEAT,
    TRANSPORT_SUBUNITS_PER_BEAT,
)


@dataclass(frozen=True, slots=True)
class SequencerStepRuntime:
    notes: tuple[int, ...]
    hold: bool = False
    velocity: int = 100
    timing_offset_percent: int = 0
    ratchets: int = 1
    ratchet_end_velocity: int | None = None
    strum_direction: str = "off"
    strum_spread_percent: int = 0


@dataclass(frozen=True, slots=True)
class RatchetStrike:
    step_index: int
    strike_index: int
    offset: int
    release_offset: int
    velocity: int


@dataclass(frozen=True, slots=True)
class SequencerPadRuntime:
    length_beats: int
    step_count: int
    transport_subunit_count: int
    steps: tuple[SequencerStepRuntime, ...]
    note_offsets: tuple[int, ...] = ()
    note_step_indices: tuple[int, ...] = ()
    terminating_step_indices: tuple[int, ...] = ()
    ratchet_strikes: tuple[tuple[RatchetStrike, ...], ...] = ()
    strum_attacks: tuple[tuple[tuple[int, int], ...], ...] = ()
    scale_root: str | None = None
    mode: str | None = None
    score_notes: tuple = ()
    score_offsets: tuple[int, ...] = ()
    score_events: tuple[int, ...] = ()
    score_by_pitch: tuple = ()
    score_by_id: dict = field(default_factory=dict)
    phrases: tuple = ()
    phrase_starts: tuple[int, ...] = ()


@dataclass(frozen=True, slots=True)
class ControllerSequencerEventRuntime:
    offset_subunit: int
    value: int


@dataclass(frozen=True, slots=True)
class OpenGate:
    due: int
    pad: int
    occurrence: tuple | None
    phase: int
    attack: ControllerSequencerEventRuntime
    release: ControllerSequencerEventRuntime


@dataclass(frozen=True, slots=True)
class ControllerSequencerPadRuntime:
    length_beats: int
    step_count: int
    transport_subunit_count: int
    events: tuple[ControllerSequencerEventRuntime, ...]
    event_offsets: tuple[int, ...] = ()
    curve_duration_ticks: int | None = None


@dataclass(frozen=True, slots=True)
class OfflineControllerPosition:
    active_pad: int
    phase_offset_subunit: int
    pad: ControllerSequencerPadRuntime | None
    offset: int
    target_channels: tuple[int, ...]
    controller_number: int


@dataclass(slots=True)
class SequencerTrackRuntime:
    track_id: str
    midi_channel: int
    timing: SequencerTimingRuntime
    scale_root: str | None
    mode: str | None
    length_beats: int
    step_count: int
    transport_subunit_count: int
    velocity: int
    gate_ratio: float
    sync_to_track_id: str | None
    enabled: bool
    configured_enabled: bool
    queued_enabled: bool | None
    pads: dict[int, SequencerPadRuntime] = field(default_factory=dict)
    active_pad: int = 0
    configured_active_pad: int = 0
    queued_pad: int | None = None
    configured_queued_pad: int | None = None
    configured_queued_enabled: bool | None = None
    pad_loop_enabled: bool = False
    pad_loop_repeat: bool = True
    pad_loop_sequence: tuple[int, ...] = ()
    pad_loop_position: int | None = None
    phase_offset_subunit: int = 0
    sequence_ended: bool = False
    audition_schedule: PreparedClipSchedule | None = None
    clip_schedule: PreparedClipSchedule | None = None
    clip_silent: bool = False
    clip_boundary: int | None = None
    clip_occurrence: tuple | None = None
    clip_transpose: tuple[int, int] = (0, 0)
    transpose_variants: dict = field(default_factory=dict)
    clip_latched_pad: SequencerPadRuntime | None = None
    clip_latched_occurrence: tuple | None = None
    clip_latched_pair: tuple[int, int] = (0, 0)
    clip_future: tuple | None = None  # absolute boundary, occurrence, pair, prepared pad
    clip_source_start: int | None = None
    has_timing_offsets: bool = False
    has_strums: bool = False
    is_score: bool = False
    launch_quantization: str = "bar"
    is_singer: bool = False


@dataclass(slots=True)
class ControllerSequencerTrackRuntime:
    track_id: str
    controller_number: int
    target_channels: tuple[int, ...]
    timing: SequencerTimingRuntime
    length_beats: int
    step_count: int
    transport_subunit_count: int
    enabled: bool
    configured_enabled: bool
    pads: dict[int, ControllerSequencerPadRuntime] = field(default_factory=dict)
    active_pad: int = 0
    configured_active_pad: int = 0
    queued_pad: int | None = None
    configured_queued_pad: int | None = None
    pad_loop_enabled: bool = False
    pad_loop_repeat: bool = True
    pad_loop_sequence: tuple[int, ...] = ()
    pad_loop_position: int | None = None
    phase_offset_subunit: int = 0
    sequence_ended: bool = False
    audition_schedule: PreparedClipSchedule | None = None
    clip_schedule: PreparedClipSchedule | None = None
    clip_silent: bool = False
    clip_boundary: int | None = None
    clip_occurrence: tuple | None = None
    last_value: int | None = None
    automation_target: object | None = None
    automation_suspended: bool = False
    controller_mode: str = "curve"
    reset_value: int = 0
    no_startup_reset: bool = False
    # Absolute release time and occurrence identity for an emitted gate.
    open_gate: OpenGate | None = None
    step_active: bool = False
    step_last_subunit: int | None = None


@dataclass(slots=True)
class SequencerTimingRuntime:
    tempo_bpm: int
    meter_numerator: int
    meter_denominator: int
    steps_per_beat: int
    beat_rate_numerator: int = 1
    beat_rate_denominator: int = 1
    beat_unit: Literal["quarter", "meter"] = "quarter"

    @property
    def local_beat_subunits(self) -> int:
        return TRANSPORT_SUBUNITS_PER_BEAT * 4 // (self.meter_denominator if self.beat_unit == "meter" else 4)

    @property
    def steps_per_bar(self) -> int:
        return self.meter_numerator * self.steps_per_beat

    @property
    def beat_duration_seconds(self) -> float:
        return 60.0 / float(self.tempo_bpm)

    @property
    def step_duration_seconds(self) -> float:
        return self.transport_subunits_per_local_step * self.transport_subunit_duration_seconds

    @property
    def transport_step_duration_seconds(self) -> float:
        return self.beat_duration_seconds / float(TRANSPORT_STEPS_PER_BEAT)

    @property
    def transport_subunit_duration_seconds(self) -> float:
        return self.beat_duration_seconds / float(TRANSPORT_SUBUNITS_PER_BEAT)

    @property
    def transport_subunits_per_local_step(self) -> int:
        return (
            self.local_beat_subunits * self.beat_rate_denominator
        ) // (self.beat_rate_numerator * self.steps_per_beat)


@dataclass(slots=True)
class SequencerRuntimeConfig:
    timing: SequencerTimingRuntime
    step_count: int
    playback_start_subunit: int = 0
    playback_end_subunit: int = TRANSPORT_SUBUNITS_PER_BEAT
    playback_loop: bool = False
    tracks: dict[str, SequencerTrackRuntime] = field(default_factory=dict)
    controller_tracks: dict[str, ControllerSequencerTrackRuntime] = field(default_factory=dict)
    prepared_arpeggiators: dict = field(default_factory=dict)
    sync_master_track_ids: frozenset[str] = frozenset()
    singers: dict = field(default_factory=dict)
    singer_pages: object | None = None
    score_bindings: dict = field(default_factory=dict)
    singer_selection: tuple = ()


@dataclass(slots=True)
class RenderTransportEvent:
    engine_sample: int
    kind: Literal["step", "pad_switches", "loop", "stopped", "arpeggiators"]
    payload: dict[str, Any]
