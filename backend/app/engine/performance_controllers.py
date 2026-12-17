"""Bounded controller state shared by API edits and render-boundary MIDI delivery."""
from __future__ import annotations

import threading

from backend.app.models.performance_controller import PerformanceControllerDefinition
from backend.app.services.performance_controller_service import (
    controller_midi_value, validate_controller_midi_ccs, validate_controller_values,
)


class ControllerRevisionConflict(Exception):
    pass


class PerformanceControllers:
    def __init__(self, queue_controls):
        self._lock = threading.RLock()
        from backend.app.services.mixer_automation import LiveMixerAutomation
        self.mixer = LiveMixerAutomation(queue_controls)
        self._queue_controls = queue_controls
        self._assignments = {}
        self._bindings = {}
        self._definitions = {}
        self._revisions = {}
        self._midi_revisions = {}
        self._initial_revisions = {}
        self._live = {}
        self._routes = {}
        self._effect_inputs = set()
        self._channel_revisions = {}
        self._touched: dict[str, set[str]] = {}

    @property
    def configured(self):
        return bool(self._assignments)

    @property
    def bindings(self):
        return self._bindings

    def configure(self, assignments, manifest):
        with self._lock:
            self._assignments = {item.id: item for item in assignments}
            self._bindings = manifest
            self._definitions = {identity: {node: PerformanceControllerDefinition.model_validate(binding)
                for node, binding in bindings.items()} for identity, bindings in manifest.items()}
            # Recompilation does not make an old request current again.
            self._revisions = {identity: {node: self._revisions.get(identity, {}).get(node, 0) + 1
                for node in bindings} for identity, bindings in manifest.items()}
            self._midi_revisions = {identity: {node: self._midi_revisions.get(identity, {}).get(node, 0) + 1
                for node in bindings} for identity, bindings in manifest.items()}
            self._initial_revisions = {key: dict(revisions) for key, revisions in self._revisions.items()}
            self._channel_revisions = {i: self._channel_revisions.get(i, 0) + 1 for i in self._assignments}
            self._live = {identity: {} for identity in manifest}
            self._rebuild_routes()
            self._touched.clear()

    def _rebuild_routes(self):
        routes = {}
        effect_inputs = set()
        for identity, assignment in self._assignments.items():
            definitions = self._definitions.get(identity, {})
            channel = assignment.controller_channel
            validate_controller_midi_ccs(definitions.values(), assignment.performance_controller_midi_ccs,
                                         channel, continuous=not assignment.midi_channel)
            if not channel:
                continue
            for node, cc in assignment.performance_controller_midi_ccs.items():
                if not assignment.midi_channel:
                    effect_inputs.add((channel - 1) * 128 + cc)
                routes.setdefault((channel, cc), []).append((identity, node, definitions[node]))
        self._routes = routes
        self._effect_inputs = effect_inputs

    def receives_cc(self, index):
        return index in self.mixer.routes or index in self._effect_inputs

    def _routing_snapshot(self, identity):
        assignment = self._assignments[identity]
        if assignment.midi_channel:
            return {}
        return {"controller_midi_channel": assignment.controller_midi_channel,
                "resolved_controller_channel": assignment.controller_channel,
                "channel_revision": self._channel_revisions[identity]}

    def follow_mixer(self, automatic):
        with self._lock:
            for identity, number in automatic.items():
                assignment = self._assignments[identity]
                if assignment._automatic_channel != number:
                    previous = assignment.controller_channel
                    assignment._automatic_channel = number
                    if previous != assignment.controller_channel:
                        self._reset_channel(identity)
            self._rebuild_routes()

    def _reset_channel(self, identity):
        assignment = self._assignments[identity]
        self._channel_revisions[identity] += 1
        touched = self._touched.setdefault(identity, set())
        writes = {}
        for node in assignment.performance_controller_midi_ccs:
            self._midi_revisions[identity][node] += 1
            self._revisions[identity][node] += 1
            touched.add(node)
            self._live[identity].pop(node, None)
            writes[self._bindings[identity][node]["channel"]] = assignment.performance_controller_values.get(
                node, self._definitions[identity][node].default)
        if writes:
            self._queue_controls(writes)

    def snapshot(self, identity=None):
        with self._lock:
            if identity is None:
                return {key: self.snapshot(key) for key in self._bindings}
            assignment = self._assignments[identity]
            initial = dict(assignment.performance_controller_values)
            live = self._live[identity]
            return {**self._routing_snapshot(identity), "values": {**initial, **{node: v for node, (v, _) in live.items()}},
                    "initial_values": initial,
                    "initial_revisions": dict(self._initial_revisions[identity]),
                    "live_nodes": list(live),
                    "midi_ccs": dict(assignment.performance_controller_midi_ccs),
                    "revisions": dict(self._revisions.get(identity, {})),
                    "midi_revisions": dict(self._midi_revisions.get(identity, {}))}

    def drain(self):
        """Coalesce changes for observers. GET and compilation own full snapshots."""
        with self._lock:
            if not self._touched:
                return None
            result = {}
            for identity, nodes in self._touched.items():
                assignment = self._assignments[identity]
                live = self._live[identity]
                changes = {
                    **self._routing_snapshot(identity),
                    "initial_values": {node: assignment.performance_controller_values[node] for node in nodes
                                       if node in assignment.performance_controller_values},
                    "initial_revisions": {node: self._initial_revisions[identity][node] for node in nodes},
                    "live_nodes": sorted(nodes.intersection(live)),
                    "revisions": {node: self._revisions[identity][node] for node in nodes},
                    "midi_revisions": {node: self._midi_revisions[identity][node] for node in nodes},
                }
                for key, source in (("values", assignment.performance_controller_values),
                                    ("midi_ccs", assignment.performance_controller_midi_ccs)):
                    changes[key] = {node: source[node] for node in nodes if node in source}
                    if key == "values":
                        changes[key].update({node: live[node][0] for node in nodes if node in live})
                    if len(changes[key]) < len(nodes):
                        changes[f"removed_{key}"] = sorted(nodes - changes[key].keys())
                result[identity] = changes
            self._touched.clear()
            return result

    def update(self, identity, values, midi_ccs=None, revisions=None, *, replace=False, midi_revisions=None, initial_revisions=None,
               controller_midi_channel=None, channel_revision=None):
        with self._lock:
            assignment = self._assignments[identity]
            definitions = self._definitions.get(identity, {})
            midi_ccs = midi_ccs or {}
            touched = set(values) | set(midi_ccs)
            if replace:
                touched |= set(assignment.performance_controller_values) | self._live[identity].keys()
            if touched - definitions.keys():
                validate_controller_values(definitions.values(), {node: 0 for node in touched})
            if revisions is not None and any(
                (initial_revisions[node] != self._initial_revisions[identity][node]) if initial_revisions and node in initial_revisions
                else (revisions.get(node) != self._revisions[identity][node]) for node in (touched if replace else values)):
                raise ControllerRevisionConflict()
            if revisions is not None and any(
                (midi_revisions[node] != self._midi_revisions[identity][node]) if midi_revisions and node in midi_revisions
                else (revisions.get(node) != self._revisions[identity][node]) for node in midi_ccs):
                raise ControllerRevisionConflict()
            next_values = {} if replace else dict(assignment.performance_controller_values)
            next_ccs = dict(assignment.performance_controller_midi_ccs)
            for changes, target in ((values, next_values), (midi_ccs, next_ccs)):
                for node, value in changes.items():
                    if value is None:
                        target.pop(node, None)
                    else:
                        target[node] = value
            validate_controller_values(definitions.values(), next_values)
            validate_controller_midi_ccs(definitions.values(), next_ccs, assignment.controller_channel,
                                         continuous=not assignment.midi_channel)
            if controller_midi_channel is not None:
                if assignment.midi_channel:
                    raise ValueError("Only Continuous instruments have a separate controller channel.")
                if channel_revision is not None and channel_revision != self._channel_revisions[identity]:
                    raise ControllerRevisionConflict()
                if controller_midi_channel != assignment.controller_midi_channel:
                    assignment.controller_midi_channel = controller_midi_channel
                    self._reset_channel(identity)
            remapped = {node for node in midi_ccs if assignment.performance_controller_midi_ccs.get(node) != next_ccs.get(node)}
            assignment.performance_controller_values = next_values
            assignment.performance_controller_midi_ccs = next_ccs
            for node in touched:
                self._revisions[identity][node] += 1
            manual = touched if replace else set(values) | remapped
            for node in manual:
                self._initial_revisions[identity][node] += 1
                self._live[identity].pop(node, None)
            self._queue_controls({self._bindings[identity][node]["channel"]: next_values.get(node, definitions[node].default)
                for node in manual})
            if midi_ccs or controller_midi_channel is not None:
                for node in midi_ccs:
                    self._midi_revisions[identity][node] += 1
                self._rebuild_routes()
            if touched:
                self._touched.setdefault(identity, set()).update(touched)
            return self.snapshot(identity)

    def restore(self, *, all_sources=False):
        self.mixer.restore(all_sources=all_sources)
        with self._lock:
            controls = {}
            for identity, live in self._live.items():
                initial = self._assignments[identity].performance_controller_values
                for node, (_, song) in list(live.items()):
                    if song or all_sources:
                        del live[node]
                        self._revisions[identity][node] += 1
                        self._touched.setdefault(identity, set()).add(node)
                        channel = self._bindings[identity][node]["channel"]
                        controls[channel] = initial.get(node, self._definitions[identity][node].default)
            if controls:
                self._queue_controls(controls)

    def deliver(self, events):
        if events and self.mixer.routes:
            self.mixer.deliver(events)
        if not self._routes:
            return
        with self._lock:
            controls = {}
            for event in events:
                status, cc, raw_value = event.message
                if status & 0xF0 != 0xB0 or event.controller_origin == "cleanup":
                    continue
                for identity, node, definition in self._routes.get(((status & 15) + 1, cc), ()):
                    value = controller_midi_value(raw_value, definition)
                    # Repeated CCs still advance the effective revision used by older clients.
                    self._revisions[identity][node] += 1
                    self._live[identity][node] = (value, event.controller_origin == "song")
                    self._touched.setdefault(identity, set()).add(node)
                    controls[self._bindings[identity][node]["channel"]] = value
            if controls:
                self._queue_controls(controls)
