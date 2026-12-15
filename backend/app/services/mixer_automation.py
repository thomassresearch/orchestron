"""Map delivered CC bytes to the same coefficients used by the performance mixer."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from math import cos, pi, sin
from threading import Lock

from backend.app.models.audio import linear_gain
from backend.app.services.compiler_mixer import channel, mixer_control_values, open_mixer_routes


def mixer_position(kind, raw):
    """Return the pre-mute fader position in dB (None = silence) or bipolar balance."""
    if kind in ("gain", "send"):
        if raw == 0:
            return None
        unity, maximum = (106, 12) if kind == "gain" else (116, 6)
        return (raw - unity) * (60 / (unity - 1) if raw <= unity else maximum / (127 - unity))
    return (raw - 64) / (64 if raw <= 64 else 63)


@cache
def coefficient_table(kind: str) -> tuple[float, ...]:
    def coefficient(raw):
        pan = mixer_position(kind, raw)
        if kind in ("gain", "send"):
            return linear_gain(pan)
        if kind == "left":
            return 1 - max(0, pan)
        if kind == "right":
            return 1 + min(0, pan)
        angle = (pan + 1) * pi / 4
        return cos(angle) if kind == "panLeft" else sin(angle)
    return tuple(coefficient(raw) for raw in range(128))


@dataclass(frozen=True)
class MixerBinding:
    name: str
    index: int
    kind: str
    authored: float | None
    target: tuple[str, str]
    enabled: bool = True

    def value(self, raw):
        return coefficient_table(self.kind)[raw] if self.enabled else 0.0


def mixer_bindings(manifest, mixer):
    if not mixer.has_cc_assignments:
        return []
    bindings = []
    open_routes = open_mixer_routes(manifest, mixer)

    def bind(owner, cc, name, kind, authored, target, enabled=True):
        number = manifest["stripMidiChannels"].get(owner) or mixer.midi_channel
        bindings.append(MixerBinding(name, (number - 1) * 128 + cc, kind, authored, target, enabled))

    for identity, strip in mixer.strips.items():
        if strip.gain_cc is not None:
            bind(identity, strip.gain_cc, channel("strip", identity, "gain"), "gain", strip.gain_db, (identity, "gain"))
        if strip.balance_cc is not None:
            for side in ("left", "right"):
                bind(identity, strip.balance_cc, channel("strip", identity, side), side, strip.balance, (identity, "balance"))
    for route in manifest["routes"]:
        rid, owner = route["id"], route["sourceId"]
        send = mixer.sends.get(rid)
        if route["kind"] == "send" and send and send.gain_cc is not None:
            bind(owner, send.gain_cc, channel("route", rid, "gain"), "send", send.gain_db, (rid, "send"), rid in open_routes)
        strip = mixer.strips.get(owner)
        side = manifest["routePans"].get(rid)
        if side and strip and strip.balance_cc is not None:
            bind(owner, strip.balance_cc, channel("route", rid, "pan"), "pan" + side.title(), strip.balance, (owner, "balance"))
    return bindings


class LiveMixerAutomation:
    def __init__(self, queue):
        self.queue = queue
        self.lock = Lock()
        self.routes = {}
        self.bindings = {}
        self.values = {}
        self.initial = {}
        self.live = {}  # logical (id, parameter) -> (raw byte, song-owned)
        self.revision = 0
        self.dirty = False

    def _changed(self):
        self.revision += 1
        self.dirty = True

    def snapshot(self, *, drain=False):
        # A bounded full set lets observers recover even when events are coalesced.
        with self.lock:
            if drain and not self.dirty:
                return None
            if drain:
                self.dirty = False
            return {"revision": self.revision, "controls": [
                {"id": identity, "parameter": kind, "value": mixer_position(kind, raw)}
                for (identity, kind), (raw, _) in self.live.items()]}

    def configure(self, manifest, mixer, *, reset=False, touched=()):
        bindings = mixer_bindings(manifest, mixer)
        values = mixer_control_values(manifest, mixer)
        with self.lock:
            self.initial = values.copy()
            active = bool(self.routes) and not reset
            previous = self.live
            self.live = {}
            routes = defaultdict(list)
            for binding in bindings:
                routes[binding.index].append(binding)
                old = self.bindings.get(binding.name)
                target = binding.target
                if (active and target in previous and target not in touched and old
                        and old.index == binding.index and old.authored == binding.authored):
                    self.live[target] = previous[target]
                    values[binding.name] = binding.value(previous[target][0])
            self.bindings = {b.name: b for b in bindings}
            if reset or previous != self.live or touched:
                self._changed()
            self.routes = routes
            writes = {name: v for name, v in values.items() if not active or self.values.get(name) != v}
            self.values = values
            if writes:
                self.queue(writes)

    def restore(self, *, all_sources=False):
        with self.lock:
            expired = {key for key, (_, song) in self.live.items() if song or all_sources}
            if not expired:
                return
            for key in expired:
                del self.live[key]
            writes = {b.name: self.initial[b.name] for b in self.bindings.values() if b.target in expired}
            self.values.update(writes)
            self.queue(writes)
            self._changed()

    def deliver(self, events):
        if not self.routes:
            return
        changes = {}
        with self.lock:
            for event in events:
                status, cc, raw = event.message
                if status & 0xf0 != 0xb0 or event.controller_origin == "cleanup":
                    continue
                for binding in self.routes.get((status & 15) * 128 + cc, ()):
                    # Both pan channels and any derived route pans share one position.
                    value = (raw, event.controller_origin == "song")
                    if self.live.get(binding.target) != value:
                        self.live[binding.target] = value
                        self._changed()
                    changes[binding.name] = binding.value(raw)
            writes = {name: v for name, v in changes.items() if self.values[name] != v}
            if writes:
                self.values.update(writes)
                self.queue(writes)


@dataclass(frozen=True)
class OfflineMixerControl:
    channel: str
    kind: str
    initial: float
    dynamic = True
    discrete = False

    def write(self, raw, *, init):
        op = "init" if init else "="
        return [f"gk{self.channel} {op} gi_vcs_mixer_{self.kind}[{raw}]"]


def capture_mixer_controls(bindings, events, initial):
    """Summarize each used address once, regardless of duration or fan-out."""
    indices = {b.index for b in bindings}
    startup = {}
    observed = defaultdict(set)
    pending = {}
    last_time = None

    def finish():
        for index, raw in pending.items():
            observed[index].add(raw)
        pending.clear()

    for e in sorted(events, key=lambda e: (e.time_seconds, e.sequence)):
        status, cc, raw = e.message
        index = (status & 15) * 128 + cc
        if status & 0xf0 != 0xb0 or index not in indices:
            continue
        # Only manual seeds establish the initial fader. A sequencer write
        # at sample zero starts the same ramp as a later delivered change.
        if e.source == "manual" and e.time_seconds == 0:
            startup[index] = raw
            continue
        if last_time != e.time_seconds:
            finish()
            last_time = e.time_seconds
        pending[index] = raw
    finish()
    overrides, dynamic = {}, defaultdict(list)
    for binding in bindings:
        value = initial[binding.name]
        if binding.index in startup:
            value = binding.value(startup[binding.index])
            overrides[binding.name] = value
        if any(binding.value(raw) != value for raw in observed[binding.index]):
            dynamic[binding.index].append(OfflineMixerControl(binding.name, binding.kind, value))
    return overrides, dynamic
