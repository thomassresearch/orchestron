"""Plan instance-scoped controller reads from the MIDI events a render will deliver."""

from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from functools import cache
from math import floor
import re
from time import perf_counter

from backend.app.models.export import OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS
from backend.app.models.performance_controller import PerformanceControllerDefinition
from backend.app.services.mixer_automation import OfflineMixerControl, coefficient_table
from backend.app.services.performance_export_compaction import controller_note_filters
from backend.app.services.performance_controller_service import (
    controller_definitions,
    controller_midi_value,
    validate_controller_midi_ccs,
    validate_controller_values,
)


# SCORE uses ten decimals for mapped note snapshots and six for raw MIDI. A
# boundary can put them on adjacent samples. A single row can deliver both.
ALL = 0
LIVE_FIRST, SNAPSHOT_FIRST = 1, 2
SNAPSHOT_ONLY, LIVE_ONLY = 3, 4


class OfflineMidiExportBudgetExceededError(ValueError):
    pass


class OfflineMidiExportTimeoutError(ValueError):
    pass


# These graphs have no release extension, reinitialization or internal scheduler.
SCORE_GATED_OPCODES = frozenset(
    {
        "perf_controller",
        "const_i",
        "const_k",
        "upsamp",
        "oscili",
        "cpsmidi",
        "ampmidi",
        "midictrl",
        "outs",
        "outleta",
        "pan2",
        "k_mul",
        "a_mul",
        "notnum",
        "Switch",
        "CaseResult",
    }
)


@dataclass(frozen=True)
class MappedControl:
    channel: str
    definition: PerformanceControllerDefinition
    dynamic: bool
    initial: float
    expressions: dict[str, str] = field(default_factory=dict, compare=False)

    @property
    def discrete(self):
        return self.definition.controller_type != "float"

    def write(self, raw: str, *, init: bool) -> list[str]:
        value = mapped_expression(raw, self)
        if not self.dynamic:
            return [f'chnset {value}, "{self.channel}"']
        op = "init" if init else "="
        lines = [f"{self.variable} {op} {value}"]
        for expression, name in self.expressions.items():
            rhs = expression.replace(self.variable, f"i({self.variable})") if init else expression
            lines.append(f"{name} {op} {rhs}")
        return lines

    @property
    def variable(self) -> str:
        return "gk" + self.channel


def mapped_expression(raw: str, control: MappedControl) -> str:
    definition = control.definition
    if definition.controller_type == "bool":
        return f"({raw} >= 64 ? 1 : 0)"
    if definition.controller_type == "integer":
        # The host supports the full safe-integer range. Csound builds differ in
        # their floor/round precision for large integers. Share exact MIDI values.
        return f"gi{control.channel}[{raw}]"
    lo, hi = format(definition.min, ".17g"), format(definition.max, ".17g")
    fraction = f"({raw} / 127)"
    value = (
        f"exp((1 - {fraction}) * log({lo}) + {fraction} * log({hi}))"
        if definition.scale == "logarithmic"
        else f"(1 - {fraction}) * ({lo}) + {fraction} * ({hi})"
    )
    return f"({raw} <= 0 ? {lo} : ({raw} >= 127 ? {hi} : limit({value}, {lo}, {hi})))"


def capture_controls(targets, events, notes, *, independent_voices=False):
    """Fold startup values. Promote only effective changes observable during a voice."""
    deadline = perf_counter() + OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS
    streams = defaultdict(list)
    for event in sorted(events, key=lambda e: (e.time_seconds, e.sequence)):
        status, cc, value = event.message
        if status & 0xF0 == 0xB0:
            stream = streams[(status & 15) * 128 + cc]
            if stream and stream[-1][0] == event.time_seconds:
                # All mapped writes at this instant precede the same voice reads.
                # Raw MIDI keeps its independent initc7 ordering downstream.
                stream[-1] = (event.time_seconds, value)
            elif not stream or stream[-1][1] != value:
                stream.append((event.time_seconds, value))

    notes_by_channel = defaultdict(list)
    for note in sorted(notes, key=lambda n: n.start_seconds):
        notes_by_channel[note.midi_channel].append(note)

    @cache
    def sounding_spans(channel, pitches):
        spans = []
        for note in notes_by_channel[channel]:
            if pitches is not None and note.note not in pitches:
                continue
            end = note.start_seconds + note.duration_seconds
            if spans and note.start_seconds < spans[-1][1]:
                spans[-1] = (spans[-1][0], max(spans[-1][1], end))
            else:
                spans.append((note.start_seconds, end))
        return spans

    routes = defaultdict(list)
    for identity, target in targets:
        controls = controller_definitions(target.patch.graph)
        validate_controller_midi_ccs(controls, target.performance_controller_midi_ccs, target.controller_channel,
                                     continuous=target.always_on)
        validate_controller_values(controls, target.performance_controller_values)
        if not target.controller_channel:
            target.performance_controller_midi_ccs.clear()
            continue
        definitions = {d.node_id: d for d in controls}
        # Vocal phrases may start before a note and outlive its release.
        phrase_control = any(n.opcode == "singer" for n in target.patch.graph.nodes)
        pitches = controller_note_filters(target.patch.graph) if target.patch.graph.control_flow else {}
        # Only prove a voice has ended for simple, score-gated graphs. Release
        # opcodes, MIDI sustain, legato, and internal schedulers may extend it.
        simple = all(n.opcode in SCORE_GATED_OPCODES for n in target.patch.graph.nodes) and not streams.get(
            (target.midi_channel - 1) * 128 + 64
        )
        for node, cc in list(target.performance_controller_midi_ccs.items()):
            definition = definitions[node]
            index = (target.controller_channel - 1) * 128 + cc
            spans = sounding_spans(target.midi_channel, pitches.get(node))
            current = target.performance_controller_values.get(node, definition.default)
            changed = False
            dynamic = False
            for position, (time, raw) in enumerate(streams.get(index, ())):
                if position % 1024 == 0 and perf_counter() > deadline:
                    raise OfflineMidiExportTimeoutError(
                        "Mapped performance controllers exceeded the export time limit."
                    )
                value = controller_midi_value(raw, definition)
                if time == 0:
                    target.performance_controller_values[node] = value
                elif value != current:
                    changed = True
                    pos = bisect_right(spans, (time, float("inf"))) - 1
                    # An attack must observe a simultaneous Live CC on the same
                    # six-decimal SCORE clock, even if no later CC touches the voice.
                    sounding = pos >= 0 and spans[pos][0] <= time <= spans[pos][1]
                    possible_tail = not simple and bool(spans) and time > spans[0][0]
                    dynamic = definition.update_mode == "live" and (target.always_on or phrase_control or independent_voices or sounding or possible_tail)
                current = value
                if dynamic:
                    break
            if changed and definition.update_mode != "unused":
                if dynamic:
                    target.offline_live_controllers.add(node)
                routes[index].append((identity, node, definition, dynamic))
            else:
                del target.performance_controller_midi_ccs[node]
    return routes


class OfflineControlRoutes:
    """Fan out one delivered CC, preserving each rack value until its first delivery."""

    def __init__(self, routes, manifest, *, max_events, mixer_routes=None):
        self.max_events = max_events
        self.by_index = {}
        for index, consumers in routes.items():
            active = [
                MappedControl(
                    manifest[identity][node]["channel"], definition, dynamic, manifest[identity][node]["value"]
                )
                for identity, node, definition, dynamic in consumers
                if identity in manifest
            ]
            if active:
                self.by_index[index] = active
        for index, consumers in (mixer_routes or {}).items():
            self.by_index.setdefault(index, []).extend(consumers)

    def share_arithmetic(self, orchestra: str) -> str:
        """Cache pure single-knob arithmetic that would otherwise run in every voice.

        Only generated K-rate assignments of literals and one shared value qualify.
        Leave the assignment in its original branch. Stateful opcodes, expressions
        with other inputs, and operations with domain restrictions stay in the voice.
        """
        controls = {c.variable: c for group in self.by_index.values() for c in group if isinstance(c, MappedControl) and c.dynamic}
        if not controls:
            return orchestra

        def cache(match):
            prefix, expression = match.groups()
            sources = set(re.findall(r"gk__vcs_perf_[0-9a-f]+", expression))
            if len(sources) != 1:
                return match[0]
            source = sources.pop()
            if source not in controls:
                return match[0]
            operands = expression.replace(source, "0")
            if not re.fullmatch(r"[.0-9eE*+() \-]+", operands) or not re.search(r"[*+-]", operands):
                return match[0]
            expressions = controls[source].expressions
            variable = expressions.setdefault(expression, f"{source}_expr{len(expressions)}")
            return prefix + variable

        orchestra = re.sub(r"^( +k\w+ = )([^;\n]+)$", cache, orchestra, flags=re.MULTILINE)
        for control in controls.values():
            if not control.expressions:
                continue
            initializers = [
                f"{name} init " + expr.replace(control.variable, f"i({control.variable})")
                for expr, name in control.expressions.items()
            ]
            orchestra = re.sub(
                rf"^{control.variable} init [^\n]+",
                lambda m: "\n".join([m[0], *initializers]),
                orchestra,
                flags=re.MULTILINE,
                count=1,
            )
        return orchestra

    def table_header(self):
        headers = [
            f"gi{c.channel}[] fillarray "
            + ", ".join(format(controller_midi_value(raw, c.definition), ".17g") for raw in range(128))
            for group in self.by_index.values()
            for c in group
            if isinstance(c, MappedControl) and c.definition.controller_type == "integer"
        ]
        kinds = {c.kind for group in self.by_index.values() for c in group if isinstance(c, OfflineMixerControl)}
        for kind in sorted(kinds):
            values = ", ".join(format(v, ".17g") for v in coefficient_table(kind))
            headers.append(f"gi_vcs_mixer_{kind}[] fillarray {values}")
        return headers

    def setter(self, score):
        lines = ["instr 1"]
        for index, controls in self.by_index.items():
            lines.append(f" if p4 == {index} then")
            for control in controls:
                writes = control.write("p5", init=True)
                if score:
                    skip = (SNAPSHOT_FIRST, SNAPSHOT_ONLY) if control.dynamic else (LIVE_FIRST, LIVE_ONLY)
                    lines.append(f"  if p6 != {skip[0]} && p6 != {skip[1]} then")
                    lines.extend("   " + line for line in writes)
                    lines.append("  endif")
                else:
                    lines.extend("  " + line for line in writes)
            lines.append(" endif")
        if score:
            # The native-equivalent raw setter runs after note-triggered initc7.
            lines += [
                f" if p4 >= 0 && p7 == 1 && p6 != {SNAPSHOT_FIRST} && p6 != {SNAPSHOT_ONLY} then",
                '  event_i "i", 9000, 0, p3, p4, p5',
                " endif",
                f" if p6 == {LIVE_FIRST} then",
                f'  event_i "i", 1, 1/sr, p3, p4, p5, {SNAPSHOT_ONLY}, 0',
                f" elseif p6 == {SNAPSHOT_FIRST} then",
                f'  event_i "i", 1, 1/sr, p3, p4, p5, {LIVE_ONLY}, p7',
                " endif",
            ]
        return "\n".join([*lines, "endin"])

    def lines(self, events, *, rate, score=False, raw_indices=frozenset(), compact=None, note_times=None):
        if not self.by_index:
            return []
        deadline = perf_counter() + OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS
        stream = []
        discrete_values = {}
        for position, e in enumerate(events):
            if position % 1024 == 0 and perf_counter() > deadline:
                raise OfflineMidiExportTimeoutError("Mapped performance controllers exceeded the export time limit.")
            raw = e.value
            index = (e.midi_channel - 1) * 128 + e.controller_number
            if index not in self.by_index:
                continue
            if raw_indices is not None and index not in raw_indices:
                group = self.by_index[index]
                if all(c.discrete for c in group):
                    values = tuple(controller_midi_value(raw, c.definition) for c in group)
                    initial = tuple(c.initial for c in group)
                    if values == discrete_values.get(index, initial):
                        continue
                    discrete_values[index] = values
            time = e.time_seconds
            stream.append((time, index, raw))
        if note_times and compact:
            stream = compact(stream, note_times)
        if len(stream) > self.max_events:
            raise OfflineMidiExportBudgetExceededError("Mapped performance controllers exceed the offline event limit.")
        result = []
        for time, index, raw in stream:
            forward = raw_indices is None or index in raw_indices
            phase = ALL
            if score:
                consumers = self.by_index[index]
                raw_time = round(time, 6)
                snapshots = any(not c.dynamic for c in consumers)
                if not snapshots:
                    time = raw_time
                elif forward or any(c.dynamic for c in consumers):
                    raw_sample = floor(raw_time * rate + 0.5)
                    snapshot_sample = floor(round(time, 10) * rate + 0.5)
                    if raw_sample < snapshot_sample:
                        time, phase = raw_time, LIVE_FIRST
                    elif raw_sample > snapshot_sample:
                        phase = SNAPSHOT_FIRST
            result.append((time, f"i 1 {time:.10f} {1 / rate:.10f} {index} {raw} {phase} {int(forward)}"))
        return result
