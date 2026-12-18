"""SoundFont header ownership, asset accounting and STK random-state constraints."""
import pytest

from backend.app.models.patch import NodeInstance
from backend.app.models.render_protocol import RendererPolicy
from backend.app.services.compiler_service import CompilerService
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.render_partition_plan import plan_render_partitions
from backend.tests.render_plan_support import planner_inputs
from backend.tests.soundfont_support import bank_inputs, tone_bank
from backend.tools._parallel_render_workload import connection


@pytest.fixture
def compiler(tmp_path):
    return CompilerService(OpcodeService("/static/icons"), GenAssetService(tmp_path))


def test_replicated_bank_aliases_are_rebuilt_per_owner(compiler, tmp_path):
    (tmp_path / "test.sf2").write_bytes(tone_bank())
    # A stale client size cannot reduce native admission charges.
    targets, graph, mixer = bank_inputs({"stored_name": "test.sf2", "size_bytes": 1})
    first = targets[0].patch.graph
    first.nodes.append(NodeInstance(id="again", opcode="sfload"))
    first.ui_layout["sfload_nodes"]["again"] = first.ui_layout["sfload_nodes"]["bank"]
    dependency = compiler.analyze_realtime_graph(targets, graph)
    assert not dependency.blockers
    banks = [r for r in dependency.resources if r.resource == "soundfont:test.sf2"]
    assert len(banks) == 3
    assert all(r.memory_bytes > len(tone_bank()) and r.scope == "replicated" and r.access == "read" for r in banks)
    plan = plan_render_partitions(dependency, policy=RendererPolicy(mode="auto"))
    result = compiler.compile_realtime_partitions(targets, graph, mixer, plan)
    assert result.canonical.orc.count(' sfload "test.sf2"') == 1
    assert len(result.programs) == 3
    for program in result.programs:
        assert program.csd.count(' sfload "test.sf2"') == int(not program.owns_output)
        assert program.csd.count('opcode:sfload (alias)') == int("patch:source0" in program.stages)


@pytest.mark.parametrize("case,reason", [
    ("computed", "soundfont_handle_unknown"), ("literal", "soundfont_handle_unknown"),
    ("escape", "soundfont_handle_escape"), ("missing", "asset_state_unqualified"),
    ("truncated", "asset_state_unqualified"), ("preset", "asset_state_unqualified")])
def test_soundfont_fallback_guards(compiler, tmp_path, case, reason):
    if case != "missing":
        (tmp_path / "test.sf2").write_bytes(tone_bank()[:128] if case == "truncated" else tone_bank())
    targets, graph, _ = bank_inputs({"stored_name": "test.sf2"})
    patch = targets[0].patch.graph
    if case == "computed":
        patch.ui_layout["input_formulas"]["voice::ifilhandle"]["expression"] = "file + 1"
    if case == "literal":
        patch.connections.pop(0)
        patch.ui_layout.pop("input_formulas")
    if case == "escape":
        patch.connections.append(connection("bank", "ifilhandle", "voice", "instrnum"))
    if case == "preset":
        patch.nodes.append(NodeInstance(id="unbound", opcode="sfplay3"))
    dependency = compiler.analyze_realtime_graph(targets, graph)
    assert reason in {b.code for b in dependency.blockers}
    assert plan_render_partitions(dependency, policy=RendererPolicy(mode="auto")).layout == "single"


def test_saxophone_preserves_shared_random_state(compiler):
    targets, graph, _ = planner_inputs("four")
    sources = [t for t in targets if t.midi_channel]
    for target, opcode in zip(sources, ("STKSaxofony", "noise")):
        target.patch.graph.nodes.append(NodeInstance(id="breath", opcode=opcode))
    dependency = compiler.analyze_realtime_graph(targets, graph)
    assert not dependency.blockers
    plan = plan_render_partitions(dependency, policy=RendererPolicy(mode="auto"))
    assert plan.layout == "coarse"
    assert any({"patch:source0", "patch:source1"} <= set(p.stages) for p in plan.partitions)


def test_bank_reservation_accounts_for_expanded_preset_references(tmp_path):
    from backend.app.services.compiler_soundfont import soundfont_memory
    path = tmp_path / "tone.sf2"
    original = tone_bank()
    path.write_bytes(original)
    reserved = soundfont_memory(path)
    # Keep file size fixed and replace the preset reference with a non-instrument generator.
    offset = original.index(b"pgen") + 8
    path.write_bytes(original[:offset] + bytes(4) + original[offset + 4:])
    assert soundfont_memory(path) < reserved
    path.write_bytes(original[:offset + 2] + bytes([255, 255]) + original[offset + 4:])
    with pytest.raises(ValueError, match="Unknown SoundFont instrument"):
        soundfont_memory(path)
