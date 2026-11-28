"""Voice-scope eligibility for the experimental live MIDI renderer.

Whole-instrument placement alone does not prove that two notes have independent
state. These additional contracts cover the shipped implementation of each node.
"""

from dataclasses import dataclass
import re
from typing import Literal

from backend.app.services.compiler_graph import compile_graph_context
from backend.app.services.compiler_private_tables import input_bounds
from backend.app.services.compiler_render_resources import AUDITED_OPCODE_HASHES, opcode_semantic_hash


@dataclass(frozen=True, slots=True)
class VoiceKernel:
    channel: int
    patch_name: str
    kind: Literal["dx7", "outlets"]
    instrument: str
    outlets: tuple[tuple[str, str], ...] = ()


# Keep this narrower than the whole-instrument resource catalog. Only these
# implementations have checked note initialization, lifetime and state ownership.
LOCAL = frozenset(
    """
    const_i const_a const_k ampmidi cpsmidi notnum perf_controller outleta pan2
    a_mul k_mul mix2 k_to_a upsamp limit mirror tanh oscili oscil3 phasor
    linseg_a madsr xtratim butterlp butterhp
""".split()
)
DX7 = frozenset("const_i ampmidi notnum perf_controller fm_dx7 pan2 maxalloc outleta xtratim".split())


def verified_voice_kernel(target, program, graph, opcodes, lowered):
    if not target.assignment_id or graph.blockers:
        return None
    stage = "patch:" + target.assignment_id
    if (
        target.always_on
        or not target.midi_channel
        or program.inputs
        or program.owns_output
        or [s for s in program.stages if s.startswith("patch:")] != [stage]
        or target.patch.graph.control_flow
    ):
        return None
    nodes = target.patch.graph.nodes
    names = {n.opcode for n in nodes}
    dx7 = "fm_dx7" in names
    if "outleta" not in names or not names <= (DX7 if dx7 else LOCAL):
        return None
    if dx7 and (sum(n.opcode == "fm_dx7" for n in nodes) != 1 or "maxalloc" not in names):
        return None
    for resource in graph.resources:
        if resource.stage != stage:
            continue
        if resource.scope == "voice" or (
            resource.scope in {"host", "replicated"} and resource.access in {"read", "subscribe"}
        ):
            continue
        # The original DX7 allocator and its exact stealing order stay central.
        if dx7 and resource.resource == "allocation:" + target.assignment_id:
            continue
        return None
    context = compile_graph_context(target.patch.graph, opcodes)
    layout = target.patch.graph.ui_layout
    for compiled in context.compiled_nodes.values():
        node, spec = compiled.node, compiled.spec
        if opcode_semantic_hash(spec) != AUDITED_OPCODE_HASHES.get(spec.name):
            return None
        # Raw orchestra expressions can read p-fields or other native state.
        # Compiler-parsed input formulas use explicitly bound graph edges.
        for key, value in node.params.items():
            if isinstance(value, str) and (
                node.opcode.startswith("const_")
                or key == "idrss"
                or any(port.id == key and port.signal_type.value != "S" for port in spec.inputs)
            ):
                if not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", value.strip()):
                    return None
        for port in spec.inputs:
            if port.id in {"iphs", "iskip"} or (node.opcode == "linseg_a" and port.id == "idur1"):
                bounds = input_bounds(node, port, context, layout)
                if bounds is None or bounds[0] < 0 or (port.id == "iskip" and bounds != (0, 0)):
                    return None
                if port.id == "idur1" and bounds[0] == 0:
                    return None
    if dx7:
        # This adapter transports the FM result and done flag, leaving the
        # compiler's original per-instrument allocation/stealing code central.
        if not any(line.startswith("if k_vcs_dx7_stop == 1 then") for line in lowered.body):
            return None
        return VoiceKernel(target.midi_channel, target.patch.name, "dx7", lowered.name)
    # OrchestraEmitter materializes each outlet expression and appends the
    # ordered outlet statements last. Reject any other tail before issuing the
    # certificate. The engine uses these bindings and never infers independence
    # from native orchestra text.
    outlets = []
    for line in lowered.body:
        if line.startswith(";"):
            continue
        match = re.fullmatch(r'outleta ("(?:[^"\\]|\\.)*"), (a\w+)', line)
        if match:
            outlets.append(match.group(1, 2))
        elif outlets:
            return None
    if not outlets:
        return None
    return VoiceKernel(target.midi_channel, target.patch.name, "outlets", lowered.name, tuple(outlets))
