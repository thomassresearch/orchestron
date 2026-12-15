"""Discrete controller events and lifecycle state, shared by live and offline playback."""
from __future__ import annotations

from bisect import bisect_left

from backend.app.services.arpeggiator_runtime import MidiSourceContext
from backend.app.services.sequencer_runtime_models import OpenGate


def context(runtime, track, *, cleanup=False):
    song = not runtime.sources.active or runtime.sources.is_arrangement(track)
    return MidiSourceContext(source_id=track.track_id,
                             controller_origin="cleanup" if cleanup else "song" if song else "live")


def send_value(runtime, track, value, *, channels=None, delay=None, cleanup=False):
    runtime._send_messages_locked(
        [runtime._control_change_message(channel, track.controller_number, value)
         for channel in (track.target_channels if channels is None else channels)],
        delivery_delay_seconds=delay, source_context=context(runtime, track, cleanup=cleanup),
    )


def stop_step_controller(runtime, track, *, delay=None, cleanup=False):
    if track.controller_mode == "curve" or not track.step_active or runtime._audition_simulating:
        return
    send_value(runtime, track, track.reset_value, delay=delay, cleanup=cleanup)
    track.last_value = track.reset_value
    track.step_active = False
    track.open_gate = None
    track.step_last_subunit = None


def stop_step_controllers(runtime, *, delay=None, cleanup=False):
    if runtime._config:
        for track in runtime._config.controller_tracks.values():
            stop_step_controller(runtime, track, delay=delay, cleanup=cleanup)


def initialize(runtime, track, delay=None, *, startup=True):
    if startup and track.no_startup_reset:
        track.last_value = None
    else:
        send_value(runtime, track, track.reset_value, delay=delay)
        track.last_value = track.reset_value
    track.step_active = True


def restart_step_controller(runtime, track, *, startup=False):
    if track.controller_mode == "curve" or runtime._audition_simulating:
        return
    track.open_gate = None
    track.step_last_subunit = None
    if runtime._running and track.enabled:
        initialize(runtime, track, startup=startup)
    else:
        stop_step_controller(runtime, track)


def release_gate(runtime, track, *, delay=None):
    if track.open_gate is None:
        return
    send_value(runtime, track, track.reset_value, delay=delay)
    track.last_value = track.reset_value
    track.open_gate = None


def _same_pulse(runtime, track, gate):
    if (track.active_pad != gate.pad or track.clip_occurrence != gate.occurrence
            or track.phase_offset_subunit != gate.phase or track.clip_silent):
        return False
    pad = runtime._active_pad_runtime(track)
    if pad is None:
        return False
    index = bisect_left(pad.event_offsets, gate.attack.offset_subunit)
    return index % 2 == 0 and pad.events[index:index + 2] == (gate.attack, gate.release)


def reconcile_step_controllers(runtime, previous, config):
    """Carry occurrence guards across edits; clean up only departing CC/channel pairs."""
    old_tracks = previous.controller_tracks if previous else {}
    for identity, old in old_tracks.items():
        new = config.controller_tracks.get(identity)
        continuing = new is not None and new.controller_mode == old.controller_mode and new.enabled
        if old.controller_mode == "curve" or not old.step_active:
            continue
        if not continuing:
            stop_step_controller(runtime, old)
            if new is not None:
                # Cleanup changed the receiver even when the curve equals the
                # last step value. Force the curve to establish its value again.
                new.last_value = None
            continue
        if old.open_gate is not None:
            if old.controller_number == new.controller_number and _same_pulse(runtime, new, old.open_gate):
                new.open_gate = old.open_gate
            else:
                # The cleanup below already handles departing channel/CC pairs.
                continuing_channels = set(old.target_channels) & set(new.target_channels)
                if old.controller_number == new.controller_number and continuing_channels:
                    send_value(runtime, new, new.reset_value, channels=sorted(continuing_channels))
                    old.last_value = new.reset_value
        new.step_active = True
        new.step_last_subunit = old.step_last_subunit
        new.last_value = old.last_value
        old_channels = set(old.target_channels)
        new_channels = set(new.target_channels)
        if old.controller_number != new.controller_number:
            departing, arriving = old_channels, new_channels
        else:
            departing, arriving = old_channels - new_channels, new_channels - old_channels
        if departing:
            send_value(runtime, old, old.reset_value, channels=sorted(departing))
        if arriving:
            send_value(runtime, new, new.reset_value, channels=sorted(arriving))
    # Entering a discrete mode starts at the current position, without replaying an event
    # already passed in this render block. Initialization is still immediate.
    if runtime._running:
        for track in config.controller_tracks.values():
            if track.controller_mode != "curve" and track.enabled and not track.step_active:
                restart_step_controller(runtime, track, startup=True)
                track.step_last_subunit = runtime._absolute_subunit


def perform_step_controllers(runtime, config, at, *, track_ids=None, delay=None):
    tracks = [track for track in config.controller_tracks.values() if track.controller_mode != "curve"
              and (track_ids is None or track.track_id in track_ids)]
    # Initialize every target before any musical events at this timestamp.
    for track in tracks:
        if not track.enabled:
            stop_step_controller(runtime, track, delay=delay)
            continue
        if not track.step_active:
            initialize(runtime, track, delay)
    for track in tracks:
        if not track.enabled:
            continue
        if track.step_last_subunit == at:
            continue
        # Mark even empty cells/positions: a live edit cannot backfill elapsed time.
        track.step_last_subunit = at
        if track.open_gate is not None:
            gate = track.open_gate
            if (at >= gate.due or gate.pad != track.active_pad or gate.occurrence != track.clip_occurrence
                    or gate.phase != track.phase_offset_subunit or track.clip_silent or runtime._controller_pause_token_active(track)):
                release_gate(runtime, track, delay=delay)
        if runtime._controller_pause_token_active(track):
            continue
        pad = runtime._active_pad_runtime(track)
        if pad is None:
            continue
        offset = runtime._local_transport_offset_for(track, at)
        index = bisect_left(pad.event_offsets, offset)
        if index < len(pad.events) and pad.events[index].offset_subunit == offset:
            if track.controller_mode == "gate":
                # Odd events wake the scheduler. Only an actual attack owns a release.
                if index % 2:
                    continue
                track.open_gate = OpenGate(at + pad.event_offsets[index + 1] - offset, track.active_pad,
                                           track.clip_occurrence, track.phase_offset_subunit,
                                           pad.events[index], pad.events[index + 1])
            value = pad.events[index].value
            send_value(runtime, track, value, delay=delay)
            track.last_value = value
