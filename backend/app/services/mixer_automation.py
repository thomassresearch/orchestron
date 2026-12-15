"""Map delivered CC bytes to the same coefficients used by the performance mixer."""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from math import cos, pi, sin
from threading import Lock

from backend.app.models.audio import linear_gain
from backend.app.services.compiler_mixer import channel, mixer_control_values, open_mixer_routes


@cache
def coefficient_table(kind: str) -> tuple[float, ...]:
    def coefficient(raw):
        if kind in ("gain", "send"):
            # Exact silence, -60 dB, unity, and the slider's upper endpoint.
            unity, maximum = (106, 12) if kind == "gain" else (116, 6)
            if raw == 0:
                return 0.0
            db = (raw - unity) * (60 / (unity - 1) if raw <= unity else maximum / (127 - unity))
            return linear_gain(db)
        pan = (raw - 64) / (64 if raw <= 64 else 63)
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
        self.last_raw = {}
        self.bindings = {}
        self.values = {}

    def configure(self, manifest, mixer, *, reset=False, touched=()):
        bindings = mixer_bindings(manifest, mixer)
        values = mixer_control_values(manifest, mixer)
        with self.lock:
            active = bool(self.routes) and not reset
            previous = {} if reset else self.last_raw
            old_bindings = self.bindings
            self.bindings = {b.name: b for b in bindings}
            routes = defaultdict(list)
            self.last_raw = {}
            for binding in bindings:
                routes[binding.index].append(binding)
                old = old_bindings.get(binding.name)
                if (binding.name in previous and binding.target not in touched
                        and old.index == binding.index and old.authored == binding.authored):
                    raw = previous[binding.name]
                    self.last_raw[binding.name] = raw
                    values[binding.name] = binding.value(raw)
            self.routes = routes
            writes = {name: v for name, v in values.items() if not active or self.values.get(name) != v}
            self.values = values
            if writes:
                self.queue(writes)

    def deliver(self, events):
        if not self.routes:
            return
        changes = {}
        with self.lock:
            for event in events:
                status, cc, raw = event.message
                if status & 0xf0 != 0xb0:
                    continue
                for binding in self.routes.get((status & 15) * 128 + cc, ()):
                    if self.last_raw.get(binding.name) == raw:
                        continue
                    self.last_raw[binding.name] = raw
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
