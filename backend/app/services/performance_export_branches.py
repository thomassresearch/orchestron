"""Specialize export-only If/Switch graphs for the captured SCORE attacks."""

from collections import defaultdict
from ctypes import c_float
from dataclasses import dataclass
import math
import operator
import re
from typing import TYPE_CHECKING, Literal

from backend.app.models.control_flow import ControlFlowBlock
from backend.app.models.patch import PatchGraph
from backend.app.services.compiler_common import CompiledGraphContext, PatchInstrumentTarget
from backend.app.services.compiler_formula import formula_target_key
from backend.app.services.compiler_graph import compile_graph_context
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_controller_service import controller_bindings, controller_update_modes

if TYPE_CHECKING:
    from backend.app.services.performance_export_service import CapturedMidiEvent


_COMPARISONS = {"==": operator.eq, "!=": operator.ne, "<": operator.lt, "<=": operator.le,
                ">": operator.gt, ">=": operator.ge}
# Root nodes run even when a case is not selected. Only remove dependencies
# with no side effects. In particular, retain table allocation and random draws.
_PURE = {"const_i", "const_k", "const_a", "const_s", "perf_controller", "notnum",
         "ampmidi", "cpsmidi", "midi_note", "a_mul", "k_mul", "upsamp", "mix2"}
_SCHEDULERS = ("event", "sched", "subinstr", "turnon", "alwayson", "reinit")
_NUMBER = re.compile(r"-?[0-9]+(?:\.[0-9]+)?")


@dataclass(frozen=True)
class _Input:
    kind: Literal["constant", "note", "velocity"]
    scale: float = 1

    def value(self, note: int, velocity: int) -> float:
        if self.kind == "note":
            return note
        if self.kind == "velocity":
            return velocity / 128 * self.scale
        return self.scale


def _literal(value) -> _Input | None:
    # No expressions, infinities, or subnormal single-precision constants.
    if not _NUMBER.fullmatch(str(value)):
        return None
    number = float(value)
    if not math.isfinite(c_float(number).value) or 0 < abs(number) < 2**-126:
        return None
    return _Input("constant", number)


def _input(context: CompiledGraphContext, formulas: dict, node_id: str, port: str, default=0) -> _Input | None:
    if formula_target_key(node_id, port) in formulas:
        return None
    links = context.inbound_index.get((node_id, port), ())
    if not links:
        return _literal(context.compiled_nodes[node_id].node.params.get(port, default))
    if len(links) != 1:
        return None
    link = links[0]
    source = context.compiled_nodes[link.from_node_id].node
    if source.opcode == "const_i" and link.from_port_id == "iout":
        return _literal(source.params.get("value", 0))
    if source.opcode == "notnum" and link.from_port_id == "inote":
        return _Input("note")
    if source.opcode == "ampmidi" and link.from_port_id == "iamp" and port != "iscal":
        # Match OrchestraEmitter's SCORE lowering. Tables can remap velocity.
        if ("ifn" in source.params or (source.id, "ifn") in context.inbound_index
                or formula_target_key(source.id, "ifn") in formulas):
            return None
        scale = _input(context, formulas, source.id, "iscal", 1)
        if scale and scale.kind == "constant":
            # Reserve seven significand bits for velocity so p5 / 128 * iscal
            # is exact even in single precision.
            numerator, denominator = scale.scale.as_integer_ratio()
            if abs(numerator).bit_length() + 7 <= 24 and denominator <= 2**16:
                return _Input("velocity", scale.scale)
    return None


def _selection(
    context: CompiledGraphContext, formulas: dict, block_id: str, block: ControlFlowBlock,
    attacks: set[tuple[int, int]],
) -> tuple[set[str], list[str]] | None:
    """Return reachable case IDs and a description, or decline an unknown selector."""
    if block.kind == "if":
        lhs = _input(context, formulas, block_id, "lhs")
        rhs = _input(context, formulas, block_id, "rhs")
        if lhs is None or rhs is None:
            return None
        compare = _COMPARISONS[block.operator]
        outcomes = set()
        for pair in attacks:
            left, right = lhs.value(*pair), rhs.value(*pair)
            outcomes.add(compare(left, right))
            outcomes.add(compare(c_float(left).value, c_float(right).value))
            if len(outcomes) != 1:
                return None
        outcome = outcomes.pop()
        case, unused = block.cases if outcome else reversed(block.cases)
        if unused.silence:
            return None
        return {case.id}, [f"If {block_id} | Retained {outcome} ({case.name}) | Other branch is silent"]

    selector = _input(context, formulas, block_id, "selector")
    if selector is None or any(c_float(c.value).value != c.value for c in block.cases[:-1]):
        return None
    if selector.kind == "constant" and c_float(selector.scale).value != selector.scale:
        return None
    values = {selector.value(*pair) for pair in attacks}
    explicit = {c.value for c in block.cases[:-1]}
    kept = [c for c in block.cases[:-1] if c.value in values]
    selected = {c.id for c in kept}
    default = block.cases[-1]
    if values.difference(explicit):
        selected.add(default.id)
    if len(kept) == len(explicit) and (default.id in selected or default.silence):
        return None
    notes = selector.kind == "note"
    label = "MIDI notes" if notes else "Selector values"
    details = ", ".join(f"{int(c.value) if notes else c.value} ({c.name})" for c in kept)
    fallback = "Default Silence" if default.silence or default.id not in selected else f"Default ({default.name})"
    summary = [f"Switch {block_id} | Retained {len(kept)} of {len(explicit)} explicit cases"]
    if kept:
        summary.extend([f"{label}: {details}", f"Other {label if notes else 'selector values'} select {fallback}"])
    else:
        summary.append(f"All exported notes select {fallback}")
    return selected, summary


def _remove_dependencies(graph: PatchGraph, removed: set[str], silent: set[str]) -> None:
    """Walk back only from discarded consumers. Preserve shared and unrelated roots."""
    consumers = defaultdict(set)
    sources = defaultdict(set)

    def add(source, dest):
        consumers[source].add(dest)
        sources[dest].add(source)

    for link in graph.connections:
        add(link.from_node_id, link.to_node_id)
    formulas = graph.ui_layout.get("input_formulas", {})
    for key, formula in formulas.items():
        bindings = formula.get("inputs") if isinstance(formula, dict) else None
        if isinstance(bindings, list):
            for binding in bindings:
                if isinstance(binding, dict) and isinstance(binding.get("from_node_id"), str):
                    add(binding["from_node_id"], key.rsplit("::", 1)[0])

    # A literal socket may itself contain a Csound expression, such as rnd().
    # Do not discard its evaluation, even on a nominally pure opcode.
    owned = {key for block in graph.control_flow.values() for case in block.cases for key in case.node_ids}
    pure = set()
    for node in graph.nodes:
        if node.id in owned or node.opcode not in _PURE:
            continue
        if node.opcode in {"perf_controller", "const_s"} or all(
            not isinstance(value, str) or _NUMBER.fullmatch(value) for value in node.params.values()
        ):
            pure.add(node.id)
    discarded = removed | silent
    pending = list(discarded)
    while pending:
        for source in sources[pending.pop()]:
            if source in pure and source not in discarded and consumers[source] <= discarded:
                discarded.add(source)
                removed.add(source)
                pending.append(source)

    graph.nodes = [node for node in graph.nodes if node.id not in removed]
    graph.connections = [link for link in graph.connections if link.to_node_id not in discarded]
    for node in graph.nodes:
        if node.id in silent:
            node.params = {}
    for key in list(formulas):
        if key.rsplit("::", 1)[0] in discarded:
            del formulas[key]
    for name in ("gen_nodes", "adsyn_nodes", "sfload_nodes"):
        configs = graph.ui_layout.get(name)
        if isinstance(configs, dict):
            for node_id in removed:
                configs.pop(node_id, None)


def _specialize(target: PatchInstrumentTarget, attacks: set[tuple[int, int]], opcodes: OpcodeService) -> None:
    original = target.patch.graph
    formulas = original.ui_layout.get("input_formulas", {})
    if not isinstance(formulas, dict):
        return
    context = compile_graph_context(original, opcodes)
    graph = original.model_copy(deep=True)
    removed, silent = set(), set()
    comments = []
    for block_id, block in graph.control_flow.items():
        selection = _selection(context, formulas, block_id, block, attacks)
        if selection is None:
            continue
        selected, summary = selection
        comments.extend(summary)
        retained = []
        for index, case in enumerate(block.cases):
            if case.id not in selected:
                # If requires both arms. Switch requires a Default and at least
                # one comparison, including when only the Default was played.
                required = (block.kind == "if" or case.value is None
                            or (index == 0 and selected == {block.cases[-1].id}))
                if not required:
                    removed.update(case.node_ids)
                    continue
                if not case.silence:
                    removed.update(set(case.node_ids) - {case.result_node_id})
                    silent.add(case.result_node_id)
                    case.node_ids = [case.result_node_id]
                    case.name = "Silence"
                    case.silence = True
            retained.append(case)
        block.cases = retained
    if not removed and not silent:
        return

    _remove_dependencies(graph, removed, silent)
    # A mixed controller must not become live when its last init-only reader
    # disappears. Likewise, changing the order of sibling generators can change
    # random draws and shared state. Fall back to the authored graph in either case.
    before = controller_update_modes(original, opcodes)
    after = controller_update_modes(graph, opcodes)
    if any((before[key] == "live") != (mode == "live") for key, mode in after.items()):
        return
    if [key for key in context.root_order if key not in removed] != compile_graph_context(graph, opcodes).root_order:
        return

    # Validate the original instance before dropping its now-unused overrides.
    controller_bindings(target, target.patch.id, opcodes)
    for key in removed:
        target.performance_controller_values.pop(key, None)
        target.performance_controller_midi_ccs.pop(key, None)
    target.patch.graph = graph
    target.score_branch_comments = ("Optimized for exported score", *comments)


def remove_unused_branches(
    targets: list[PatchInstrumentTarget], events: list["CapturedMidiEvent"], opcodes: OpcodeService,
) -> None:
    """Modify private export targets only. Attacks have already passed through the MIDI router."""
    if any(node.opcode.startswith(_SCHEDULERS) for target in targets for node in target.patch.graph.nodes):
        return
    attacks = defaultdict(set)
    for event in events:
        message = event.message
        if len(message) >= 3 and message[0] & 0xF0 == 0x90 and message[2]:
            attacks[(message[0] & 15) + 1].add((message[1], message[2]))
    for target in targets:
        graph = target.patch.graph
        if not graph.control_flow or target.always_on or not attacks[target.midi_channel]:
            continue
        # These use phrase, sample or voice-pool state beyond ordinary note p-fields.
        if any(node.opcode in {"midi_legato", "sample_player", "fm_dx7"} for node in graph.nodes):
            continue
        _specialize(target, attacks[target.midi_channel], opcodes)
