"""SCORE branch specialization follows captured attacks and fails closed."""

import numpy as np
import pytest

from backend.app.models.patch import Connection, NodeInstance, PatchGraph
from backend.app.services.compiler_common import PatchInstrumentTarget
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_export_branches import remove_unused_branches
from backend.app.services.performance_export_service import CapturedMidiEvent
from backend.tests.csound_test_support import load_patch_fixture
from backend.tests.test_control_flow import branch_patch, compile_patch, samples, sound, wire


@pytest.fixture(scope="module")
def opcodes():
    return OpcodeService("/static/icons")


def specialize(patch, opcodes, *attacks, **kwargs):
    target = PatchInstrumentTarget(patch=patch.model_copy(deep=True), midi_channel=1, **kwargs)
    events = [CapturedMidiEvent(0, bytes([0x90, note, velocity]), i)
              for i, (note, velocity) in enumerate(attacks)]
    remove_unused_branches([target], events, opcodes)
    # Export-only graphs must still obey case ownership and result rules.
    PatchGraph.model_validate(target.patch.graph.model_dump())
    return target


def audible_fallback(**kwargs):
    patch = branch_patch(**kwargs)
    graph = patch.graph
    graph.control_flow["branch"].cases[-1].silence = False
    next(node for node in graph.nodes if node.id == "fallback").params = {"left": .5, "right": .5}
    return patch


@pytest.mark.parametrize("operator", ["==", "!=", "<", "<=", ">", ">="])
@pytest.mark.parametrize("note", [35, 36, 37])
def test_if_retains_exactly_the_selected_audio(opcodes, operator, note):
    patch = audible_fallback(kind="if", operator=operator)
    target = specialize(patch, opcodes, (note, 100))
    assert target.score_branch_comments
    assert sum(case.silence for case in target.patch.graph.control_flow["branch"].cases) == 1
    assert not any(case.silence for case in patch.graph.control_flow["branch"].cases)
    score = f"i 1 0 .5 {note} 100\nf 0 1"
    with sound(compile_patch(patch).orc, score) as cs:
        expected = samples(cs)
    with sound(compile_patch(target.patch).orc, score) as cs:
        np.testing.assert_array_equal(samples(cs), expected)


def test_if_velocity_scale_and_constants_follow_score_semantics(opcodes):
    patch = audible_fallback(kind="if", operator=">=")
    graph = patch.graph
    graph.nodes.extend([NodeInstance(id="amp", opcode="ampmidi"), NodeInstance(id="scale", opcode="const_i",
                                                                              params={"value": 128})])
    graph.connections[0] = Connection(**wire("amp", "iamp", "branch", "lhs"))
    graph.connections.append(Connection(**wire("scale", "iout", "amp", "iscal")))
    assert "Retained True" in specialize(patch, opcodes, (42, 36)).score_branch_comments[1]
    assert "Retained False" in specialize(patch, opcodes, (42, 35)).score_branch_comments[1]
    assert not specialize(patch, opcodes, (42, 35), (42, 36)).score_branch_comments
    graph.nodes[-2].params["ifn"] = 2
    assert not specialize(patch, opcodes, (42, 100)).score_branch_comments
    graph.connections.pop(0)  # Both operands now come from the saved literal values.
    assert "Retained True" in specialize(patch, opcodes, (42, 35)).score_branch_comments[1]


@pytest.mark.parametrize("velocity,selected", [(83, "Soft"), (84, "Bright")])
def test_velocity_if_preserves_attacks_and_release_at_decimal_threshold(opcodes, velocity, selected):
    patch = load_patch_fixture("velocity_if")
    target = specialize(patch, opcodes, (60, velocity))
    assert selected in target.score_branch_comments[1]
    score = f"i 1 0 .005 60 {velocity}\nf 0 1"
    with sound(compile_patch(patch).orc, score) as cs:
        expected = samples(cs, 600)
    with sound(compile_patch(target.patch).orc, score) as cs:
        np.testing.assert_array_equal(samples(cs, 600), expected)
    assert not specialize(patch, opcodes, (60, 83), (60, 84)).score_branch_comments
    # At velocity 64 the double threshold is above 0.5, but single rounds to 0.5.
    next(n for n in patch.graph.nodes if n.opcode == "If").params["rhs"] = .500000001
    assert not specialize(patch, opcodes, (60, 64)).score_branch_comments


def test_switch_keeps_a_sounding_default_for_unmatched_notes(opcodes):
    patch = audible_fallback()
    target = specialize(patch, opcodes, (42, 100), (36, 0))
    assert not any(node.id == "tone" for node in target.patch.graph.nodes)
    assert "Default Silence" not in " ".join(target.score_branch_comments)
    with sound(compile_patch(target.patch).orc, "i 1 0 .5 42 100\nf 0 1") as cs:
        np.testing.assert_allclose(samples(cs), .5)
    assert not specialize(patch, opcodes, (36, 90), (42, 90)).score_branch_comments
    kept = specialize(patch, opcodes, (36, 90))
    assert kept.patch.graph.control_flow["branch"].cases[-1].silence


@pytest.mark.parametrize("unknown", ["formula", "controller", "multiple", "expression", "empty", "continuous",
                                     "event", "legato", "sample"])
def test_uncertain_selection_keeps_the_whole_graph(opcodes, unknown):
    patch = audible_fallback()
    graph = patch.graph
    if unknown == "formula":
        graph.ui_layout["input_formulas"] = {"branch::selector": {"expression": "in1 + 1"}}
    elif unknown == "controller":
        graph.nodes.append(NodeInstance(id="amount", opcode="perf_controller"))
        graph.connections[0] = Connection(**wire("amount", "iout", "branch", "selector"))
    elif unknown == "multiple":
        graph.connections.append(graph.connections[0])
    elif unknown == "expression":
        graph.connections.pop(0)
        graph.nodes[1].params["selector"] = "p4 + 1"
    elif unknown in ("event", "legato", "sample"):
        graph.nodes.append(NodeInstance(id="special", opcode={"event": "schedule", "legato": "midi_legato",
                                                               "sample": "sample_player"}[unknown]))
    target = specialize(patch, opcodes, (36, 0 if unknown == "empty" else 100), always_on=unknown == "continuous")
    assert not target.score_branch_comments
    assert target.patch.graph == graph


def test_removed_dependencies_include_only_exclusive_controls_and_bindings(opcodes):
    patch = load_patch_fixture("branch_controller")
    target = specialize(patch, opcodes, (42, 90), performance_controller_values={"amount": .3},
                        performance_controller_midi_ccs={"amount": 21})
    assert target.score_branch_comments
    assert not target.performance_controller_values and not target.performance_controller_midi_ccs
    assert not target.patch.graph.ui_layout["input_formulas"]
    assert not {"amount", "tone"} & {n.id for n in target.patch.graph.nodes}

    # The same control also feeds a formula outside the discarded case.
    graph = patch.graph
    graph.nodes.append(NodeInstance(id="shared", opcode="upsamp"))
    graph.connections.append(Connection(**wire("amount", "iout", "shared", "ksig")))
    formulas = graph.ui_layout["input_formulas"]
    formulas["shared::ksig"] = formulas["tone::ksig"]
    shared = specialize(patch, opcodes, (42, 90), performance_controller_midi_ccs={"amount": 21})
    assert shared.score_branch_comments
    assert shared.performance_controller_midi_ccs == {"amount": 21}
    assert shared.patch.graph.ui_layout["input_formulas"] == {"shared::ksig": formulas["shared::ksig"]}
    assert "amount" in {n.id for n in shared.patch.graph.nodes}

    # Removing the last init-only reader would change the surviving control to Live.
    graph.nodes.append(NodeInstance(id="latch", opcode="phasor"))
    graph.connections.append(Connection(**wire("amount", "iout", "latch", "iphs")))
    graph.control_flow["branch"].cases[0].node_ids.append("latch")
    assert not specialize(patch, opcodes, (42, 90)).score_branch_comments


def test_exclusive_chain_stops_at_random_draws_and_preserves_unrelated_nodes(opcodes):
    patch = branch_patch()
    graph = patch.graph
    graph.nodes.extend([
        NodeInstance(id="draw", opcode="random", params={"kmin": 0, "kmax": 1}),
        NodeInstance(id="gain", opcode="const_k", params={"value": .5}),
        NodeInstance(id="product", opcode="k_mul"),
        NodeInstance(id="signal", opcode="upsamp"),
        NodeInstance(id="expression", opcode="const_a", params={"value": "rnd(1)"}),
        NodeInstance(id="unrelated", opcode="const_k"),
    ])
    graph.connections.extend(Connection(**wire(*args)) for args in [
        ("draw", "kout", "product", "a"), ("gain", "kout", "product", "b"),
        ("product", "kout", "signal", "ksig"), ("signal", "aout", "result", "left"),
        ("expression", "aout", "result", "right"),
    ])
    target = specialize(patch, opcodes, (42, 90))
    remaining = {n.id for n in target.patch.graph.nodes}
    assert not {"gain", "product", "signal", "tone"} & remaining
    assert {"draw", "expression", "unrelated"} <= remaining


def test_preserves_original_graph_when_pruning_would_reorder_root_nodes(opcodes):
    patch = branch_patch()
    graph = patch.graph
    graph.nodes.extend([
        NodeInstance(id="source", opcode="const_k"),
        NodeInstance(id="sibling", opcode="upsamp"),
        NodeInstance(id="feed", opcode="upsamp"),
    ])
    # The branch originally follows sibling. Without feed, its note input
    # alone would make it ready to emit before sibling.
    graph.connections.extend(Connection(**wire(*args)) for args in [
        ("source", "kout", "sibling", "ksig"), ("source", "kout", "feed", "ksig"),
        ("feed", "aout", "result", "left"),
    ])
    target = specialize(patch, opcodes, (42, 90))
    assert not target.score_branch_comments and target.patch.graph == graph
