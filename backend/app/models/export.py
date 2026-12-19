from __future__ import annotations

from backend.app.models.performance_controller import ControllerNumber, PerformanceMidiCC, ControllerMidiChannel, effective_channel

from backend.app.models.dx7 import Dx7Banks
from backend.app.models.sample_player import SampleAssets, SampleMap, validate_authored_samples
from backend.app.models.audio import AudioGraph, MixerState

from backend.app.models.controller_curve import (
    normalize_controller_keypoints as _normalize_controller_keypoints,
    sample_controller_curve_value as _sample_controller_curve_value,
)
from backend.app.models.sequencer_constants import (
    TRANSPORT_SUBUNITS_PER_STEP as _OFFLINE_TRANSPORT_SUBUNITS_PER_STEP,
    TRANSPORT_SUBUNITS_PER_BEAT as _OFFLINE_TRANSPORT_SUBUNITS_PER_BEAT,
    CONTROLLER_AUTOMATION_SUBUNIT_QUANTUM as _OFFLINE_CONTROLLER_AUTOMATION_SUBUNIT_QUANTUM,
    MAX_SEQUENCER_STEPS as _OFFLINE_MAX_STEPS_PER_PAD,
    DEFAULT_PAD_COUNT as _OFFLINE_DEFAULT_PAD_COUNT,
    PAUSE_BEAT_COUNTS as _OFFLINE_PAUSE_BEAT_COUNTS,
)

import math
from bisect import bisect_right
from fractions import Fraction
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.app.models.instrument_type import InstrumentType, infer_instrument_type
from backend.app.models.patch import AuthoredPatchGraph, EngineConfig
from backend.app.models.session import (
    SessionArpeggiatorConfig,
    SessionControllerSequencerPadConfig,
    SessionControllerSequencerTrackConfig,
    SessionSequencerConfigRequest,
    SessionSequencerPadConfig,
    SessionSequencerStepConfig,
    SessionSequencerTimingConfig,
    SessionSequencerTrackConfig,
)
from backend.app.models.source_text import reject_control_characters

OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS = 65_536
OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS = 200_000
OFFLINE_CSD_EXPORT_MAX_STEP_NOTES = 16
OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS = 5.0
_ARPEGGIATOR_RATE_BEATS: dict[str, float] = {
    "1/1": 4.0,
    "1/2": 2.0,
    "1/4": 1.0,
    "1/8": 0.5,
    "1/16": 0.25,
    "1/32": 0.125,
    "1/8T": 1.0 / 3.0,
    "1/16T": 1.0 / 6.0,
    "1/8D": 0.75,
    "1/16D": 0.375,
}


class ExportPerformanceEffectRoute(BaseModel):
    source_id: str = Field(alias="sourceId", min_length=1, max_length=128)
    channel: str = Field(min_length=1, max_length=128)

    model_config = ConfigDict(populate_by_name=True)


class ExportPerformanceInstrumentAssignment(BaseModel):
    @field_validator("singer")
    @classmethod
    def validate_singer(cls, value):
        from backend.app.models.singer import singer_config
        return singer_config(value) if value is not None else None

    singer: dict | None = Field(default=None, exclude_if=lambda value: value is None)

    controller_midi_channel: ControllerMidiChannel = Field(default="auto", alias="controllerMidiChannel",
                                                           exclude_if=lambda value: value == "auto")
    dx7_banks: Dx7Banks = Field(default_factory=dict, alias="dx7Banks", exclude_if=lambda banks: not banks)
    sample_map: SampleMap | None = Field(default=None, alias="sampleMap", exclude_if=lambda value: value is None)
    performance_controller_values: dict[str, ControllerNumber] = Field(default_factory=dict, alias="performanceControllerValues")
    performance_controller_midi_ccs: dict[str, PerformanceMidiCC] = Field(default_factory=dict, alias="performanceControllerMidiCCs")
    id: str | None = Field(default=None, min_length=1, max_length=128)
    patch_id: str = Field(alias="patchId", min_length=1)
    patch_name: str | None = Field(default=None, alias="patchName")
    midi_channel: int = Field(default=1, alias="midiChannel", ge=0, le=16)
    level: float | None = Field(default=None, ge=1, le=10, exclude=True)
    effect_source_ids: list[str] = Field(default_factory=list, alias="effectSourceIds", max_length=16)
    effect_routes: list[ExportPerformanceEffectRoute] = Field(
        default_factory=list, alias="effectRoutes", max_length=64
    )

    model_config = ConfigDict(populate_by_name=True)




class ExportPerformanceConfig(BaseModel):
    @field_validator("singer_takes")
    @classmethod
    def validate_singer_takes(cls, value):
        from backend.app.models.singer import take_manifest
        return take_manifest(value) if value is not None else None

    @model_validator(mode="before")
    @classmethod
    def validate_scores(cls, value):
        from backend.app.models.score_validation import validate_authored_scores
        from backend.app.models.clip_validation import validate_authored_clips
        if isinstance(value, dict) and "singer_takes" in value:
            if "singerTakes" in value:
                raise ValueError("Duplicate Singer take manifests.")
            value = dict(value)
            value["singerTakes"] = value.pop("singer_takes")
        return validate_authored_samples(validate_authored_clips(validate_authored_scores(value)))

    engine_config: EngineConfig = Field(default_factory=EngineConfig, alias="engineConfig")
    singer_takes: dict | None = Field(default=None, alias="singerTakes", exclude_if=lambda value: value is None)
    sample_assets: SampleAssets = Field(default_factory=dict, alias="sampleAssets", exclude_if=lambda value: not value)
    audio_graph: AudioGraph | None = Field(default=None, alias="audioGraph")
    mixer: MixerState = Field(default_factory=MixerState)
    version: int = Field(default=1, ge=1, le=41)

    def controller_channels(self):
        from backend.app.models.performance_controller import automatic_channels
        automatic = automatic_channels(self.instruments, self.audio_graph, self.mixer)
        return {i.id: effective_channel(i.midi_channel, i.controller_midi_channel, automatic.get(i.id, 16))
                for i in self.instruments}

    instruments: list[ExportPerformanceInstrumentAssignment] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def reject_conflicting_routing(self):
        if self.audio_graph is not None and any(b.effect_routes or b.effect_source_ids or b.level is not None for b in self.instruments):
            raise ValueError("Do not combine legacy Level/routing and the explicit audio graph")
        return self

    model_config = ConfigDict(populate_by_name=True, extra="allow")


class ExportedPatchDefinition(BaseModel):
    source_patch_id: str = Field(alias="sourcePatchId", min_length=1)
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=2_048)
    is_template: bool = Field(default=False, alias="isTemplate")
    always_on: bool = Field(default=False, alias="alwaysOn")
    instrument_type: InstrumentType = Field(default="melody", alias="instrumentType")
    schema_version: Literal[1, 2] = 1
    graph: AuthoredPatchGraph

    model_config = ConfigDict(populate_by_name=True)

    @model_validator(mode="after")
    def promote_control_flow_schema(self) -> "ExportedPatchDefinition":
        if "instrument_type" not in self.model_fields_set:
            self.instrument_type = infer_instrument_type(self.name, self.description, self.always_on)
        self.always_on = self.instrument_type == "continuous"
        if self.graph.control_flow:
            self.schema_version = 2
        return self

    @field_validator("source_patch_id")
    @classmethod
    def validate_source_patch_id_text(cls, value: str) -> str:
        return reject_control_characters(value, field_name="Source patch ID")

    @field_validator("name")
    @classmethod
    def validate_name_text(cls, value: str) -> str:
        return reject_control_characters(value, field_name="Patch name")


class ExportedPerformanceDocument(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=2_048)
    config: ExportPerformanceConfig


class PerformanceExportPayload(BaseModel):
    format: Literal["orchestron.performance"]
    version: Literal[1]
    exported_at: str
    performance: ExportedPerformanceDocument
    patch_definitions: list[ExportedPatchDefinition] = Field(default_factory=list)


class PerformanceCsdMidiControllerState(BaseModel):
    target_channels: list[Annotated[int, Field(strict=True, ge=1, le=16)]] = Field(
        default_factory=lambda: list(range(1, 17)), alias="targetChannels", min_length=1, max_length=16
    )

    controller_number: int = Field(alias="controllerNumber", ge=0, le=127)
    value: int = Field(ge=0, le=127)
    enabled: bool = True

    model_config = ConfigDict(populate_by_name=True)

    @field_validator("target_channels")
    @classmethod
    def normalize_target_channels(cls, channels: list[int]) -> list[int]:
        return sorted(set(channels))


class PerformanceCsdExportRequest(BaseModel):
    performance_export: PerformanceExportPayload = Field(alias="performanceExport")
    sequencer_config: SessionSequencerConfigRequest = Field(alias="sequencerConfig")
    event_source: Literal["midiFile", "score"] = Field(default="midiFile", alias="eventSource")
    singer_audio_format: Literal["wav", "flac", "opus", "mp3"] = Field(
        default="wav", alias="singerAudioFormat",
        description="Dry Singer phrases only. Float WAV, 24-bit FLAC, Ogg Opus at 160 kbps or MP3 at 256 kbps.",
    )
    remove_unused_branches: bool = Field(default=False, alias="removeUnusedBranches", strict=True,
                                         description="Omit provably unused instrument branches in SCORE exports.")
    samples_in_subfolder: bool = Field(
        default=True, alias="samplesInSubfolder", strict=True,
        description="Place instrument .udo files, samples and other companion files in assets/. Set false for a flat layout.",
    )
    approximate_controller_curves: bool = Field(default=True, alias="approximateControllerCurves", strict=True)
    use_original_controller_curves: bool = Field(default=True, alias="useOriginalControllerCurves", strict=True)
    controller_curve_tolerance: int = Field(default=1, alias="controllerCurveTolerance", strict=True, ge=1, le=10)
    midi_controllers: list[PerformanceCsdMidiControllerState] = Field(
        default_factory=list,
        alias="midiControllers",
        max_length=32,
    )

    @model_validator(mode="after")
    def validate_offline_export_budget(self) -> "PerformanceCsdExportRequest":
        config = self.sequencer_config
        from backend.app.services.instrument_automation import validate_automation_routing
        from backend.app.services.static_midi import midi_inputs
        patch_ccs = {patch.source_patch_id: {item.node_id: item.cc for item in midi_inputs(patch.graph)}
                     for patch in self.performance_export.patch_definitions}
        rack = self.performance_export.performance.config
        channels = rack.controller_channels()
        validate_automation_routing(config, rack.instruments, patch_ccs=patch_ccs, channels=channels)
        playback_steps = config.playback_end_step - config.playback_start_step
        if playback_steps > OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS:
            raise ValueError(
                "Offline performance CSD export playback range exceeds "
                f"{OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS} transport steps."
            )
        if config.playback_end_step > OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS:
            raise ValueError("Offline performance CSD export absolute end exceeds "
                             f"{OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS} transport steps.")
        if config.playback_loop:
            raise ValueError("Offline performance CSD export does not support looping playback.")

        for track in config.tracks:
            for pad in track.pads:
                for step in pad.steps:
                    note_count = _sequencer_step_note_count(step)
                    if note_count > OFFLINE_CSD_EXPORT_MAX_STEP_NOTES:
                        raise ValueError(
                            "Offline performance CSD export step note lists cannot exceed "
                            f"{OFFLINE_CSD_EXPORT_MAX_STEP_NOTES} notes."
                        )

        # Count the actual routed notes, including stale channels supplied by older clients.
        from backend.app.services.performance_export_selection import resolve_export_lane_channels
        estimated_events = resolve_export_lane_channels(self)._estimate_offline_midi_event_count(playback_steps)
        if estimated_events > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
            raise ValueError(
                "Offline performance CSD export would generate too many MIDI events "
                f"({estimated_events} estimated, limit {OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS})."
            )
        return self

    def _estimate_offline_midi_event_count(self, playback_steps: int) -> int:
        playback_start_subunit = self.sequencer_config.playback_start_step * _OFFLINE_TRANSPORT_SUBUNITS_PER_STEP
        playback_end_subunit = (
            self.sequencer_config.playback_start_step + max(1, int(playback_steps))
        ) * _OFFLINE_TRANSPORT_SUBUNITS_PER_STEP
        mapped_pairs = {}
        channels = self.performance_export.performance.config.controller_channels()
        for assignment in self.performance_export.performance.config.instruments:
            for cc in assignment.performance_controller_midi_ccs.values():
                pair = (assignment.midi_channel or channels[assignment.id], cc)
                mapped_pairs[pair] = mapped_pairs.get(pair, 0) + 1
        initial_pairs = {
            (channel, controller.controller_number)
            for controller in self.midi_controllers if controller.enabled
            for channel in controller.target_channels
        }
        event_count = sum(1 + mapped_pairs.get(pair, 0) for pair in initial_pairs)
        note_activity_events: dict[int, list[tuple[int, str, tuple[int, ...]]]] = {}
        note_event_counts: dict[int, int] = {}
        arpeggiator_input_channels = {
            arpeggiator.input_channel
            for arpeggiator in self.sequencer_config.arpeggiators
        }
        for track in [*self.sequencer_config.tracks, *self.sequencer_config.score_tracks]:
            estimate = _estimate_score_track_events if hasattr(track, "launch_quantization") else _estimate_note_track_events
            track_event_count, track_activity_events = estimate(
                track,
                playback_start_subunit=playback_start_subunit,
                playback_end_subunit=playback_end_subunit,
                stop_at_limit=track.midi_channel not in arpeggiator_input_channels,
            )
            if track.midi_channel not in arpeggiator_input_channels:
                event_count += track_event_count
            note_event_counts[track.midi_channel] = note_event_counts.get(track.midi_channel, 0) + track_event_count
            if track_activity_events:
                note_activity_events.setdefault(track.midi_channel, []).extend(track_activity_events)
            if event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return event_count

        fallback_channels = {
            assignment.midi_channel
            for assignment in self.performance_export.performance.config.instruments
            if 1 <= assignment.midi_channel <= 16
        } or {1}
        for track in self.sequencer_config.controller_tracks:
            event_count += _estimate_controller_track_events(
                track,
                fallback_channels=fallback_channels,
                consumed_input_channels=arpeggiator_input_channels,
                playback_start_subunit=playback_start_subunit,
                playback_end_subunit=playback_end_subunit,
            )
            for channel in set(track.target_channels or fallback_channels):
                extra = mapped_pairs.get((channel, track.controller_number), 0)
                if extra:
                    event_count += extra * _estimate_controller_track_events(
                        track.model_copy(update={"target_channels": [channel]}),
                        fallback_channels={channel}, consumed_input_channels=arpeggiator_input_channels,
                        playback_start_subunit=playback_start_subunit, playback_end_subunit=playback_end_subunit)
            if event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return event_count

        for arpeggiator in self.sequencer_config.arpeggiators:
            event_count += _estimate_arpeggiator_events(
                arpeggiator,
                note_activity_events.get(arpeggiator.input_channel, []),
                playback_start_subunit=playback_start_subunit,
                playback_end_subunit=playback_end_subunit,
                input_event_count=note_event_counts.get(arpeggiator.input_channel, 0),
            )
            if event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return event_count

        return event_count

    model_config = ConfigDict(populate_by_name=True)


def _sequencer_step_note_count(step: object) -> int:
    note_value: object
    if isinstance(step, SessionSequencerStepConfig):
        note_value = step.note
    elif isinstance(step, dict):
        note_value = step.get("note", step.get("notes"))
    else:
        note_value = step

    if note_value is None:
        return 0
    if isinstance(note_value, int):
        return 1
    if isinstance(note_value, list):
        unique_notes: set[int] = set()
        for note in note_value:
            if isinstance(note, int):
                unique_notes.add(max(0, min(127, int(note))))
            else:
                return OFFLINE_CSD_EXPORT_MAX_STEP_NOTES + 1
        return len(unique_notes)
    return OFFLINE_CSD_EXPORT_MAX_STEP_NOTES + 1


def _sequencer_step_note_values(step: object) -> tuple[int, ...]:
    note_value: object
    if isinstance(step, SessionSequencerStepConfig):
        note_value = step.note
    elif isinstance(step, dict):
        note_value = step.get("note", step.get("notes"))
    else:
        note_value = step

    if note_value is None:
        return ()
    if isinstance(note_value, int):
        return (max(0, min(127, int(note_value))),)
    if isinstance(note_value, list):
        notes: list[int] = []
        for note in note_value:
            if not isinstance(note, int):
                return ()
            normalized_note = max(0, min(127, int(note)))
            if normalized_note not in notes:
                notes.append(normalized_note)
        return tuple(notes[:OFFLINE_CSD_EXPORT_MAX_STEP_NOTES])
    return ()


def _sequencer_step_hold(step: object) -> bool:
    if isinstance(step, SessionSequencerStepConfig):
        return bool(step.hold)
    if isinstance(step, dict):
        return bool(step.get("hold", False))
    return False


def _pause_beat_count_from_token(token: int) -> int | None:
    if token >= 0:
        return None
    beat_count = abs(int(token))
    return beat_count if beat_count in _OFFLINE_PAUSE_BEAT_COUNTS else None


def _normalized_pad_loop_sequence(raw_sequence: list[int]) -> tuple[int, ...]:
    normalized: list[int] = []
    for entry in raw_sequence[:256]:
        token = int(entry)
        if 0 <= token < _OFFLINE_DEFAULT_PAD_COUNT:
            normalized.append(token)
            continue
        pause_beat_count = _pause_beat_count_from_token(token)
        if pause_beat_count is not None:
            normalized.append(-pause_beat_count)
    return tuple(normalized)


def _transport_subunits_for_length(length_beats: int, timing: SessionSequencerTimingConfig) -> int:
    return (
        max(1, int(length_beats))
        * (_OFFLINE_TRANSPORT_SUBUNITS_PER_BEAT * 4 // (timing.meter_denominator if timing.beat_unit == "meter" else 4))
        * max(1, int(timing.beat_rate_denominator))
    ) // max(1, int(timing.beat_rate_numerator))


def _step_count_for_length(length_beats: int, timing: SessionSequencerTimingConfig) -> int:
    return min(_OFFLINE_MAX_STEPS_PER_PAD, max(1, int(length_beats)) * max(1, int(timing.steps_per_beat)))


def _transport_subunits_per_local_step(timing: SessionSequencerTimingConfig) -> int:
    return max(
        1,
        (
            (_OFFLINE_TRANSPORT_SUBUNITS_PER_BEAT * 4 // (timing.meter_denominator if timing.beat_unit == "meter" else 4))
            * max(1, int(timing.beat_rate_denominator))
        )
        // (max(1, int(timing.beat_rate_numerator)) * max(1, int(timing.steps_per_beat))),
    )


def _pad_by_index(
    pads: list[SessionSequencerPadConfig] | list[SessionControllerSequencerPadConfig],
) -> dict[int, SessionSequencerPadConfig | SessionControllerSequencerPadConfig]:
    return {pad.pad_index: pad for pad in pads}


def _pad_length_beats(
    track: SessionSequencerTrackConfig | SessionControllerSequencerTrackConfig,
    token: int,
) -> int:
    if token >= 0:
        pad = _pad_by_index(track.pads).get(token)
        if pad is not None and pad.length_beats is not None:
            return int(pad.length_beats)
        return int(track.length_beats)
    pause_beat_count = _pause_beat_count_from_token(token)
    return pause_beat_count if pause_beat_count is not None else int(track.length_beats)


def _token_transport_subunit_count(
    track: SessionSequencerTrackConfig | SessionControllerSequencerTrackConfig,
    token: int,
) -> int:
    if isinstance(track, SessionControllerSequencerTrackConfig) and track.controller_mode == "curve" and token >= 0:
        pad = _pad_by_index(track.pads).get(token)
        if pad is not None and pad.curve_duration_ticks is not None:
            return pad.curve_duration_ticks
    return _transport_subunits_for_length(_pad_length_beats(track, token), track.timing)


def _track_sequence(
    track: SessionSequencerTrackConfig | SessionControllerSequencerTrackConfig,
) -> tuple[tuple[int, ...], bool]:
    if track.pad_loop_enabled and track.pad_loop_sequence:
        return _normalized_pad_loop_sequence(track.pad_loop_sequence), bool(track.pad_loop_repeat)
    return (int(track.active_pad),), True


def _iter_track_token_segments(
    track: SessionSequencerTrackConfig | SessionControllerSequencerTrackConfig,
    *,
    playback_end_subunit: int,
) -> tuple[list[tuple[int, int, int]], int]:
    sequence, repeat = _track_sequence(track)
    if not sequence:
        return ([], 0)

    segments: list[tuple[int, int, int]] = []
    cursor = 0
    while cursor < playback_end_subunit:
        for token in sequence:
            length_subunits = max(1, _token_transport_subunit_count(track, token))
            next_cursor = cursor + length_subunits
            segments.append((token, cursor, next_cursor))
            cursor = next_cursor
            if cursor >= playback_end_subunit:
                break
        if not repeat:
            break
    return (segments, cursor)


def _estimate_strum_track_events(track, *, playback_start_subunit: int, playback_end_subunit: int,
                                stop_at_limit: bool) -> tuple[int, list[tuple[int, str, tuple[int, ...]]]]:
    """Bound individual notes and merge overlapping pitch lifetimes for arp input.

    Counting two events per potential attack is conservative for retriggers and
    silent notes. Merged lifetimes must not shorten a chord feeding an arpeggiator.
    """
    pads = _pad_by_index(track.pads)
    span = _transport_subunits_per_local_step(track.timing)
    segments, _ = _iter_track_token_segments(track, playback_end_subunit=playback_end_subunit)
    terminals = {playback_end_subunit}
    occurrences = []
    attack_bound = 0
    for segment_index, (token, start, end) in enumerate(segments):
        pad = pads.get(token)
        if pad is None:
            terminals.add(start)
            continue
        count = _step_count_for_length(int(pad.length_beats or track.length_beats), track.timing)
        for index in range(count):
            nominal = start + index * span
            if nominal >= min(end, playback_end_subunit + span):
                break
            step = pad.steps[index] if index < len(pad.steps) else None
            notes = _sequencer_step_note_values(step)
            if notes or not _sequencer_step_hold(step):
                terminals.add(nominal)
            if not notes:
                continue
            structured = isinstance(step, SessionSequencerStepConfig)
            shifted = nominal + (round(Fraction(span * step.timing_offset_percent, 100)) if structured else 0)
            if index == 0 and (segment_index == 0 or segments[segment_index - 1][0] != token):
                shifted = max(start, shifted)
            spread = step.strum_spread_percent if structured and step.strum_direction != "off" and len(notes) > 1 else 0
            ordered = tuple(sorted(notes, reverse=structured and step.strum_direction == "down")) if spread else notes
            offsets = tuple(round(Fraction(span * spread * i, 100 * max(1, len(notes) - 1))) for i in range(len(notes)))
            attack_bound += 2 * sum(playback_start_subunit <= shifted + offset < playback_end_subunit for offset in offsets)
            if stop_at_limit and attack_bound > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return attack_bound, []
            occurrences.append((nominal, shifted, ordered, offsets))
    boundaries = sorted(terminals)
    intervals: dict[int, list[tuple[int, int]]] = {}
    count = 0
    for nominal, shifted, pitches, offsets in occurrences:
        cursor = bisect_right(boundaries, nominal)
        ending = boundaries[cursor] if cursor < len(boundaries) else playback_end_subunit
        for pitch, offset in zip(pitches, offsets):
            at = shifted + offset
            end = min(playback_end_subunit, ending + shifted - nominal + offset)
            if at >= playback_end_subunit or end < playback_start_subunit:
                continue
            count += 2  # also bound occurrences overlapping a partial export range
            if stop_at_limit and count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return count, []
            intervals.setdefault(pitch, []).append((max(0, at), end))
    events = []
    for pitch, spans in intervals.items():
        merged: list[tuple[int, int]] = []
        for start, end in sorted(spans):
            if merged and start <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], end))
            else:
                merged.append((start, end))
        for start, end in merged:
            events.extend(((start, "on", (pitch,)), (end, "off", (pitch,))))
    return count, sorted(events, key=lambda event: (event[0], event[1] != "off"))


def _estimate_note_track_events(
    track: SessionSequencerTrackConfig,
    *,
    playback_start_subunit: int,
    playback_end_subunit: int,
    stop_at_limit: bool = False,
) -> tuple[int, list[tuple[int, str, tuple[int, ...]]]]:
    if not track.enabled:
        return (0, [])

    if any(isinstance(step, SessionSequencerStepConfig) and step.strum_direction != "off"
           and step.strum_spread_percent and len(_sequencer_step_note_values(step)) > 1
           for pad in track.pads for step in pad.steps):
        return _estimate_strum_track_events(track, playback_start_subunit=playback_start_subunit,
                                           playback_end_subunit=playback_end_subunit, stop_at_limit=stop_at_limit)
    pads = _pad_by_index(track.pads)
    local_step_span = _transport_subunits_per_local_step(track.timing)
    event_count = 0
    active_notes: set[int] = set()
    activity_events: list[tuple[int, str, tuple[int, ...]]] = []

    def release_notes(at_subunit: int) -> None:
        nonlocal event_count
        if not active_notes:
            return
        notes = tuple(sorted(active_notes))
        if playback_start_subunit <= at_subunit <= playback_end_subunit:
            event_count += len(notes)
        activity_events.append((at_subunit, "off", notes))
        active_notes.clear()

    def attack_notes(at_subunit: int, notes: tuple[int, ...]) -> None:
        nonlocal event_count
        release_notes(at_subunit)
        if not notes:
            return
        if playback_start_subunit <= at_subunit < playback_end_subunit:
            event_count += len(notes)
        activity_events.append((at_subunit, "on", notes))
        active_notes.update(notes)

    segments, sequence_end_subunit = _iter_track_token_segments(
        track,
        playback_end_subunit=playback_end_subunit,
    )
    for segment_index, (token, segment_start, segment_end) in enumerate(segments):
        if _pause_beat_count_from_token(token) is not None or token < 0:
            release_notes(segment_start)
            continue
        pad = pads.get(token)
        if pad is None:
            release_notes(segment_start)
            continue
        pad_length_beats = int(pad.length_beats) if pad.length_beats is not None else int(track.length_beats)
        step_count = _step_count_for_length(pad_length_beats, track.timing)
        for local_step in range(step_count):
            step_subunit = segment_start + (local_step * local_step_span)
            if step_subunit >= segment_end:
                break
            # An early cell just outside the nominal range may sound inside it.
            if step_subunit > playback_end_subunit + local_step_span // 2:
                break
            step = pad.steps[local_step] if local_step < len(pad.steps) else None
            notes = _sequencer_step_note_values(step)
            if notes:
                count = step.ratchets if isinstance(step, SessionSequencerStepConfig) else 1
                # Count every potential strike, including silent ramp endpoints.
                # This bounds direct output and supplies repeated input activity
                # to the downstream arpeggiator estimate.
                attack_start = step_subunit
                if count > 1:
                    attack_start += round(Fraction(local_step_span * step.timing_offset_percent, 100))
                    if local_step == 0 and (segment_index == 0 or segments[segment_index - 1][0] != token):
                        attack_start = max(segment_start, attack_start)
                for strike in range(count):
                    attack_notes(attack_start + round(Fraction(local_step_span * strike, count)), notes)
                    if stop_at_limit and event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                        return (event_count, activity_events)
                if count > 1:
                    release_notes(min(attack_start + local_step_span, playback_end_subunit))
            elif not _sequencer_step_hold(step):
                release_notes(step_subunit)

    sequence, repeat = _track_sequence(track)
    if not repeat and sequence_end_subunit <= playback_end_subunit:
        release_notes(sequence_end_subunit)
    release_notes(playback_end_subunit)
    return (event_count, activity_events)


def _controller_pad_events(
    pad: SessionControllerSequencerPadConfig | None,
    *,
    length_beats: int,
    timing: SessionSequencerTimingConfig,
    controller_mode: str = "curve",
    gate_percent: int = 50, reset_value: int = 0,
) -> tuple[tuple[int, int], ...]:
    transport_subunit_count = _transport_subunits_for_length(length_beats, timing)
    if controller_mode == "gate":
        from backend.app.models.controller_gate import gate_events
        return gate_events(pad.gate_steps if pad else [], length_beats * timing.steps_per_beat,
                           transport_subunit_count, gate_percent, reset_value)
    if controller_mode == "step":
        count = length_beats * timing.steps_per_beat
        return tuple((index * transport_subunit_count // count, value)
                     for index, value in enumerate((pad.steps if pad else [])[:count]) if value is not None)
    normalized_keypoints = _normalize_controller_keypoints([] if pad is None else pad.keypoints)
    if pad is not None and pad.curve_duration_ticks is not None:
        from backend.app.models.controller_curve import compact_controller_events
        return compact_controller_events(normalized_keypoints, pad.curve_duration_ticks, _OFFLINE_CONTROLLER_AUTOMATION_SUBUNIT_QUANTUM)
    events: list[tuple[int, int]] = []

    event_offset = 0
    while event_offset < transport_subunit_count:
        normalized_position = event_offset / float(max(1, transport_subunit_count))
        value = _sample_controller_curve_value(normalized_keypoints, normalized_position)
        if not events or events[-1][1] != value:
            events.append((event_offset, value))
        event_offset += _OFFLINE_CONTROLLER_AUTOMATION_SUBUNIT_QUANTUM

    if not events:
        events.append((0, 0))
    return tuple(events)


def _estimate_clip_gates(track, pads, channels, start, end):
    """Count only attacks inside each window, including a release for every cut pulse."""
    from bisect import bisect_left
    from backend.app.models.clip_arrangement import PreparedClipSchedule

    schedule = PreparedClipSchedule(track.clip_schedule)
    offsets = {}
    count = (2 - track.no_startup_reset) * channels
    cursor = start
    # Extremely short repeating rests must not cause unbounded preflight work.
    # The capture service independently enforces the exact output limit.
    for _ in range(OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS):
        if cursor >= end or count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
            break
        position = schedule.locate(cursor)
        boundary = min(end, position.boundary or end)
        pad = position.pad
        if pad is not None:
            if pad not in offsets:
                events = _controller_pad_events(pads.get(pad), length_beats=_pad_length_beats(track, pad),
                    timing=track.timing, controller_mode="gate", gate_percent=track.gate_percent, reset_value=track.reset_value)
                offsets[pad] = tuple(offset for offset, _ in events[::2])
            attacks = offsets[pad]
            left = bisect_left(attacks, cursor - position.source_start)
            right = bisect_left(attacks, boundary - position.source_start)
            count += (right - left) * 2 * channels
        cursor = boundary
    return count


def _estimate_controller_track_events(
    track: SessionControllerSequencerTrackConfig,
    *,
    fallback_channels: set[int],
    consumed_input_channels: set[int],
    playback_start_subunit: int,
    playback_end_subunit: int,
) -> int:
    if not track.enabled:
        return 0
    target_channels = [
        channel
        for channel in (
            sorted({max(1, min(16, int(channel))) for channel in track.target_channels})
            or sorted(fallback_channels)
        )
        if channel not in consumed_input_channels
    ]
    if not target_channels:
        return 0

    pads = _pad_by_index(track.pads)
    if track.controller_mode == "gate" and track.clip_schedule is not None:
        return _estimate_clip_gates(track, pads, len(target_channels), playback_start_subunit, playback_end_subunit)
    # Stop still sends cleanup when startup initialization is disabled.
    event_count = (2 - track.no_startup_reset) * len(target_channels) if track.controller_mode != "curve" else 0
    last_value: int | None = None
    segments, _sequence_end_subunit = _iter_track_token_segments(
        track,
        playback_end_subunit=playback_end_subunit,
    )
    for token, segment_start, segment_end in segments:
        if _pause_beat_count_from_token(token) is not None or token < 0:
            continue
        pad = pads.get(token)
        length_beats = _pad_length_beats(track, token)
        for offset_subunit, value in _controller_pad_events(pad, length_beats=length_beats, timing=track.timing,
                controller_mode=track.controller_mode, gate_percent=track.gate_percent, reset_value=track.reset_value):
            event_subunit = segment_start + offset_subunit
            if event_subunit >= segment_end:
                break
            if event_subunit < playback_start_subunit:
                last_value = value
                continue
            if event_subunit >= playback_end_subunit:
                break
            if track.controller_mode == "curve" and value == last_value:
                continue
            last_value = value
            event_count += len(target_channels)
            if event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return event_count
    return event_count


def _estimate_arpeggiator_events(
    arpeggiator: SessionArpeggiatorConfig,
    activity_events: list[tuple[int, str, tuple[int, ...]]],
    *,
    playback_start_subunit: int,
    playback_end_subunit: int,
    input_event_count: int = 0,
) -> int:
    if not arpeggiator.enabled or not activity_events:
        return 0

    events = sorted(activity_events, key=lambda item: (item[0], 0 if item[1] == "off" else 1))
    active_notes: set[int] = set()
    interval_start: int | None = None
    interval_max_notes = 0
    intervals: list[tuple[int, int, int]] = []

    for event_subunit, kind, notes in events:
        if event_subunit > playback_end_subunit:
            break
        was_active = bool(active_notes)
        if kind == "off":
            active_notes.difference_update(notes)
        else:
            active_notes.update(notes)
        is_active = bool(active_notes)
        if not was_active and is_active:
            interval_start = event_subunit
            interval_max_notes = len(active_notes)
        elif was_active and not is_active and interval_start is not None:
            intervals.append((interval_start, event_subunit, max(1, interval_max_notes)))
            interval_start = None
            interval_max_notes = 0
        elif is_active:
            interval_max_notes = max(interval_max_notes, len(active_notes))

    if active_notes and interval_start is not None:
        intervals.append((interval_start, playback_end_subunit, max(1, interval_max_notes)))

    if arpeggiator.processing_mode == "mute":
        return 0
    if arpeggiator.processing_mode == "bypass":
        return max(input_event_count, sum(len(notes) for _, _, notes in activity_events)) + 2 * 128
    if arpeggiator.hold_mode != "off":
        first = min((at for at, kind, _ in activity_events if kind != "off"), default=playback_end_subunit)
        max_notes = min(128, sum(len(notes) for _, kind, notes in activity_events if kind != "off"))
        intervals = [(first, playback_end_subunit, max(1, max_notes))]
    event_count = 0
    for interval_start, interval_end, max_held_notes in intervals:
        clipped_start = max(playback_start_subunit, interval_start)
        clipped_end = min(playback_end_subunit, interval_end)
        if clipped_end <= clipped_start:
            continue
        duration_beats = (clipped_end - clipped_start) / float(_OFFLINE_TRANSPORT_SUBUNITS_PER_BEAT)
        estimates = []
        for pad in arpeggiator.pads:
            rate = _ARPEGGIATOR_RATE_BEATS[str(pad.rate)]
            notes = min(128, max_held_notes * pad.octaves) if pad.pattern == "chord" or any(s.kind == "chord" for s in pad.steps) else 1
            strikes = max(s.ratchets for s in pad.steps)
            estimates.append(math.ceil(duration_beats / rate) * notes * strikes * 2)
        event_count += max(estimates, default=0)
        if event_count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
            return event_count
    return event_count


def _estimate_score_track_events(track, *, playback_start_subunit, playback_end_subunit, stop_at_limit):
    from backend.app.services.score_sequencer import compile_score_track
    prepared = compile_score_track(track, track.timing.tempo_bpm)
    segments, _ = _iter_track_token_segments(track, playback_end_subunit=playback_end_subunit)
    events = []
    count = 0
    for token, start, end in segments:
        pad = prepared.pads.get(token)
        if pad is None:
            continue
        for note in pad.score_notes:
            on, off = max(start + note.start, playback_start_subunit), min(start + note.end, end, playback_end_subunit)
            if on >= off:
                continue
            count += 2
            if stop_at_limit and count > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                return count, []
            events.extend(((on, "on", (note.pitch,)), (off, "off", (note.pitch,))))
    return count, sorted(events, key=lambda e: (e[0], e[1] != "off"))
