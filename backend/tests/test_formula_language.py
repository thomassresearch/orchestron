"""Real Csound renders for the formula emitter and live/initialization rate boundary."""
import json
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from backend.app.services.compiler_common import CompilationError, CompilationProfile, PatchInstrumentTarget
from backend.app.services.compiler_formula import compile_formula
from backend.app.services.formula_language import offline_binding_rates
from backend.tests.test_mixer_audio import engine, render
from backend.tests.test_performance_controllers import compile_targets, controller_patch


def compile_test(expression):
    return compile_formula(expression, {"x": "aX", "y": "kY", "min": "iMin"}, "osc.freq",
                           {"aX": "a", "kY": "k", "iMin": "i"})


@pytest.mark.parametrize("expression,rate,expected", [
    ("min + 2 * 3 % 4", "i", 2.25),
    ("1e-3 + .5", "i", .501),
    ("1 < 2 && 2 <= 2 && 3 > 2 && 4 >= 4", "i", 1),
    ("!0 && 1 != 2 || 2 == 1", "i", 1),
    ("1 || 0 && 0", "i", 1),
    ("0 ? 9 : y ? 0.3 : 0", "k", .3),
    ("!(y - .5) + (y > 0) * 2", "k", 3),
    ("y ? x : 0", "a", .125),
    ("min ? 0 : x", "a", 0),
    ("y > .4 ? min(x, y, min) : max(x, 0)", "a", .125),
    ("min(1, y, 2) + max(min, y)", "k", 1),
    ("limit(x * 10, min, y)", "a", .5),
    ("pow(x, y * 4)", "a", .015625),
    ("sqrt(x * 2) + log(exp(x))", "a", .625),
    ("sin(x - .125) + cos(x - .125)", "a", 1),
    ("frac(x + 1) + round(x * 6)", "a", 1.125),
    ("abs(-x) + ceil(x) - floor(x)", "a", 1.125),
    ("ampdb(dbamp(x))", "a", .125),
    ("x % .1", "a", .025),
    ("y ? (y < .2 ? 0 : x) : 0", "a", .125),
])
def test_formula_samples(expression, rate, expected):
    code, result_rate = compile_test(expression)
    assert result_rate == rate
    orc = f"""sr = 48000
ksmps = 32
nchnls = 2
0dbfs = 1
instr 1
aX init .125
kY init .5
iMin init .25
{rate}Result = {code}
aOutput = {rate}Result
outs aOutput, aOutput
endin"""
    with engine(SimpleNamespace(orc=orc), "i 1 0 1") as cs:
        np.testing.assert_allclose(render(cs, 3), expected, atol=1e-7)


@pytest.mark.parametrize("expression", [
    "x == y", "x ? 1 : 0", "!x", "1 || x", "limit(y, 0, x)", "pow(2, x)",
    "1 < y < 2", "1 == 2 != 3", "min(1)", "max()", "limit(x, y)", "sin(1,2)",
    "sqrt(-1)", "log(0)", "pow(-2, .5)", "1 % -0", "1 % (3 - 3)", "sqrt(2 - 4)", "1 ? 2", "y &&", "unknown",
    "1; outs x,x", "foo(x)", "x = 1", "1e999", "1.2.3", "a(x)", "y ? : 0",
])
def test_rejected_before_csound(expression):
    with pytest.raises(CompilationError) as error:
        compile_test(expression)
    assert "osc.freq" in error.value.diagnostics[0]
    assert "position" in error.value.diagnostics[0]


@pytest.mark.parametrize("profile,mode", [
    (CompilationProfile.LIVE, "midi"), (CompilationProfile.OFFLINE, "midi"), (CompilationProfile.OFFLINE, "score")
])
def test_controller_conditional(profile, mode):
    patch = controller_patch(always_on=True)
    patch.graph.ui_layout["input_formulas"] = {"audio::ksig": {
        "expression": "in1 >= .5 ? max(in1, .25) : 0", "inputs": []}}
    target = PatchInstrumentTarget(patch, 0, assignment_id="one", always_on=True)
    artifact = compile_targets([target], profile=profile, mode=mode)
    with engine(artifact) as cs:
        np.testing.assert_allclose(render(cs, 2), .5)
        cs.setControlChannel(artifact.manifest["performanceControllers"]["one"]["setting"]["channel"], .2)
        np.testing.assert_allclose(render(cs, 2), 0 if profile == CompilationProfile.LIVE else .5)


def test_offline_audio_rates_match_catalog():
    catalog = Path(__file__).resolve().parents[1] / "app/data/opcodes.json"
    for spec in json.loads(catalog.read_text()):
        for port in spec["outputs"]:
            rates = offline_binding_rates([{"token": "x", "from_port_id": port["id"]}])
            assert (rates["x"] == "a") == (port["signal_type"] == "a"), (spec["name"], port["id"])


def test_portable_cli_grammars_match_backend():
    root = Path(__file__).resolve().parents[2]
    grammar = (root / "backend/app/services/formula_language.py").read_text()
    for skill, package in (("patch", "orchestron_patch"), ("performance", "orchestron")):
        folder = root / "integrations/skills" / f"orchestron-{skill}-creator" / "src" / package
        assert (folder / "cli/formula_language.py").read_text() == grammar


@pytest.mark.parametrize("expression,expected", [
    ("in1 > 0 ? in2 : 0", .125),
    ("max(in1, in2)", .5),
    ("in1", .5),
    ("", .625),
])
def test_mixed_socket_uses_referenced_sources(expression, expected):
    from backend.app.models.patch import Connection, NodeInstance

    patch = controller_patch(always_on=True)
    graph = patch.graph
    graph.nodes[1] = NodeInstance(id="audio", opcode="limit", params={"xmin": 0, "xmax": 1})
    graph.nodes.append(NodeInstance(id="signal", opcode="const_a", params={"value": .125}))
    graph.connections[0].to_port_id = "xin"
    graph.connections.append(Connection(from_node_id="signal", from_port_id="aout", to_node_id="audio", to_port_id="xin"))
    for link in graph.connections:
        if link.from_node_id == "audio":
            link.from_port_id = "xout"
    graph.ui_layout["input_formulas"] = {"audio::xin": {"expression": expression, "inputs": []}}
    artifact = compile_targets([PatchInstrumentTarget(patch, 0, always_on=True)])
    with engine(artifact) as cs:
        np.testing.assert_allclose(render(cs, 3)[-32:], expected)


def test_graph_errors_locate_the_invalid_audio_condition():
    patch = controller_patch(always_on=True)
    patch.graph.ui_layout["input_formulas"] = {"output::left": {"expression": "in1 > 0", "inputs": []}}
    with pytest.raises(CompilationError) as exc:
        compile_targets([PatchInstrumentTarget(patch, 0, always_on=True)])
    message = exc.value.diagnostics[0]
    assert all(term in message for term in ("output.left", "position 5", "I/K", "downsamp"))
