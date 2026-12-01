import json
from types import SimpleNamespace

import numpy as np
import pytest

from backend.app.models.audio import AudioGraph
from backend.app.models.patch import Connection
from backend.app.models.render_protocol import RendererPolicy
from backend.app.services.compiler_common import PatchInstrumentTarget
from backend.app.services.compiler_service import CompilerService
from backend.app.services.compiler_voice_independence import verified_voice_kernel
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.render_partition_plan import plan_render_partitions
from backend.tests.csound_test_support import load_patch_fixture


OUTLETS = SimpleNamespace(name="keyboard", body=('outleta "left", a_signal', 'outleta "right", a_signal'))


def routes():
    return [
        dict(id=side, sourceId="live", sourcePort=side, targetId="$master", targetPort=side)
        for side in ("left", "right")
    ]


def classify(patch):
    opcodes = OpcodeService("/static/icons")
    target = PatchInstrumentTarget(patch, 7, "live")
    graph = CompilerService(opcodes).analyze_realtime_graph([target], AudioGraph(routes=routes(), masterId="$master"))
    program = SimpleNamespace(stages=("patch:live",), inputs=(), owns_output=False)
    return verified_voice_kernel(target, program, graph, opcodes, OUTLETS), graph


@pytest.mark.parametrize("name", ["enough", "logan"])
def test_independent_voice_graphs_use_outlets_on_assignment_channel(name):
    kernel, graph = classify(load_patch_fixture(name))
    assert (kernel.kind, kernel.channel) == ("outlets", 7)
    policy = RendererPolicy(mode="auto", max_workers=3)
    assert plan_render_partitions(graph, policy=policy).layout == "single"
    assert len(plan_render_partitions(graph, policy=policy, isolate_upstream=True).partitions) == 2


@pytest.mark.parametrize("name", ["steel_string_guitar_polyphonic", "lake_bamboo_flute_legato", "stereo_delay"])
def test_voice_verifier_rejects_rng_phrase_and_audio_input_state(name):
    assert classify(load_patch_fixture(name))[0] is None


@pytest.mark.parametrize(
    ("opcode", "parameter", "value"), [("oscil3", "iphs", -1), ("oscil3", "ifn", 6200), ("const_i", "value", "p1")]
)
def test_voice_verifier_rejects_retained_phase_numbered_tables_and_native_references(opcode, parameter, value):
    patch = load_patch_fixture("enough")
    next(n for n in patch.graph.nodes if n.opcode == opcode).params[parameter] = value
    assert classify(patch)[0] is None


def test_voice_verifier_rejects_changed_opcode_implementation(monkeypatch):
    patch = load_patch_fixture("enough")
    kernel, graph = classify(patch)
    assert kernel is not None
    opcodes = OpcodeService("/static/icons")
    get = opcodes.get_opcode
    monkeypatch.setattr(
        opcodes,
        "get_opcode",
        lambda name: get(name).model_copy(update={"template": "different"}) if name == "oscil3" else get(name),
    )
    target = PatchInstrumentTarget(patch, 7, "live")
    program = SimpleNamespace(stages=("patch:live",), inputs=(), owns_output=False)
    assert verified_voice_kernel(target, program, graph, opcodes, OUTLETS) is None


@pytest.mark.parametrize("release_envelope", [True, False])
def test_native_stereo_voice_rows_reuse_and_overflow_match_single_instrument_through_release(
    tmp_path, monkeypatch, release_envelope
):
    from threading import local
    from backend.tools import benchmark_threaded_dx7 as bench
    from backend.app.engine import voice_workers as voices

    # Exercise the ordinary renderer on platforms without Linux affinity. Only
    # CPU placement is simulated; both workers use the real Csound/Rust loops.
    pinned = local()
    monkeypatch.setattr(bench.os, "sched_getaffinity", lambda _: getattr(pinned, "mask", {0, 1}), raising=False)
    monkeypatch.setattr(bench.os, "sched_setaffinity", lambda _, mask: setattr(pinned, "mask", mask), raising=False)
    monkeypatch.setattr(bench, "available_render_cpus", lambda _: [0, 1])
    monkeypatch.setattr(voices, "SLOTS_PER_BANK", 1)
    monkeypatch.setattr(bench, "BATCHES", 300)
    monkeypatch.setattr(bench, "KEY_UP", 48000)
    monkeypatch.setattr(bench, "LIVE_START", 47000)
    patch = load_patch_fixture("enough")
    if not release_envelope:
        # Immediate MIDI turnoff has no final performance pass to free a row.
        nodes = {"pitch", "carrier", "output_pan2", "output_left", "output_right"}
        patch.graph.nodes = [n for n in patch.graph.nodes if n.id in nodes]
        patch.graph.connections = [c for c in patch.graph.connections if c.from_node_id == "output_pan2"]
        patch.graph.connections.extend(
            [
                Connection(from_node_id="pitch", from_port_id="kfreq", to_node_id="carrier", to_port_id="freq"),
                Connection(from_node_id="carrier", from_port_id="asig", to_node_id="output_pan2", to_port_id="asig"),
            ]
        )
        patch.graph.ui_layout.pop("input_formulas", None)
    next(n for n in patch.graph.nodes if n.id == "output_pan2").params["xp"] = 0.28
    config = dict(
        patchDefinitions=[
            dict(
                sourcePatchId="source",
                name=patch.name,
                alwaysOn=False,
                instrumentType="melody",
                graph=patch.graph.model_dump(mode="json", by_alias=True),
            )
        ],
        instruments=[dict(id="live", patchId="source", midiChannel=7)],
        audioGraph=dict(routes=routes(), masterId="$master"),
        mixer={},
        engineConfig=dict(sr=48000, ksmps=16, control_rate=3000),
    )
    performance, events = tmp_path / "rack.json", tmp_path / "events.json"
    performance.write_text(json.dumps(dict(config=config)))
    midi = []
    for sample in (2048, 24576):
        midi += [(sample, [0x96, k, 96]) for k in (60, 64, 67, 72)]
        midi += [(sample + 4096, [0x86, k, 0]) for k in (60, 64, 67, 72)]
    events.write_text(json.dumps(midi))
    args = SimpleNamespace(
        mode="combined",
        performance=performance,
        events=events,
        max_workers=2,
        channel=7,
        keys=8,
        light=False,
        omit_held=False,
        reference=None,
    )
    capture = np.empty((bench.BATCHES, bench.BATCH, 2))
    for _ in bench.render_batches(args, {}, capture=capture):
        pass
    stats, split = {}, np.empty_like(capture)
    args.mode = "parallel-voices"
    for _ in bench.render_batches(args, stats, capture=split):
        pass
    assert bool(np.any(capture.reshape(-1, 2)[48016:49000])) == release_envelope
    assert not np.any(capture[-10:]) and np.any(capture[..., 0] != capture[..., 1])
    np.testing.assert_array_equal(split.view(np.uint64), capture.view(np.uint64))
    workers = stats["voice_workers"]
    assert workers["channel"] == 7 and workers["kernel"] == "outlets" and stats["active_lanes"] == 2
    assert 0 < workers["reused_rows"] < workers["scratch_claims"] < workers["note_starts"] == 9


def test_voice_certificate_is_opt_in_and_bound_to_compiled_artifact():
    from dataclasses import replace
    from backend.app.services.compiler_partitioned import validate_realtime_partition_compilation

    target = PatchInstrumentTarget(load_patch_fixture("enough"), 7, "live")
    audio = AudioGraph(routes=routes(), masterId="$master")
    compiler = CompilerService(OpcodeService("/static/icons"))
    graph = compiler.analyze_realtime_graph([target], audio)
    plan = plan_render_partitions(graph, policy=RendererPolicy(mode="auto", max_workers=3), isolate_upstream=True)
    plain = compiler.compile_realtime_partitions([target], audio, None, plan)
    verified = compiler.compile_realtime_partitions([target], audio, None, plan, verify_voices=True)
    assert all("voice_kernel" not in p.manifest() for p in plain.programs)
    assert plain.artifact_hash != verified.artifact_hash
    assert [p.csd for p in plain.programs] == [p.csd for p in verified.programs]
    first, mix = verified.programs
    assert len(first.voice_kernel.outlets) == 2 and mix.voice_kernel is None
    with pytest.raises(ValueError, match="integrity"):
        validate_realtime_partition_compilation(replace(verified, programs=(plain.programs[0], mix)), plan)


def change_placement_during_chord_and_release(*args, **kwargs):
    """Supply deterministic CPU measurements while the native banks render normally."""
    from unittest.mock import patch
    from backend.app.engine.csound_process import run_csound_process
    from backend.app.engine import voice_workers

    def observe(worker, elapsed, first_cpu, second_cpu):
        if 512 <= worker.frames < 1100 or 4300 <= worker.frames < 5000:
            worker.stats["activation_batch"] = worker.batch

    measure = voice_workers.VoiceWorkers._observe_split

    def observe_split(worker, frames, cpu_ns):
        measure(worker, frames, worker.budget if worker.frames < 1600 else 0)

    with (patch.object(voice_workers, "LOAD_WINDOW_SECONDS", 0.004),
          patch.object(voice_workers, "LOW_LOAD_SECONDS", 0.008),
          patch.object(voice_workers.VoiceWorkers, "observe", observe),
          patch.object(voice_workers.VoiceWorkers, "_observe_split", observe_split)):
        run_csound_process(*args, **kwargs)


@pytest.mark.parametrize("force_promotion", [False, True])
def test_production_voice_banks_match_canonical_across_partial_pulls_and_release(monkeypatch, force_promotion):
    from dataclasses import replace

    from backend.app.engine.csound_worker import CsoundWorker
    from backend.app.engine.session_parallel_renderer import ParallelCsoundRenderer
    from backend.app.models.audio import MixerState
    from backend.app.models.patch import EngineConfig
    from backend.tests.session_parallel_support import options, unpinned_test_workers

    monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
    monkeypatch.delenv("VISUALCSOUND_PARALLEL_WORKER", raising=False)
    unpinned_test_workers(monkeypatch)
    target = PatchInstrumentTarget(load_patch_fixture("enough"), 7, "live")
    audio = AudioGraph(routes=routes(), masterId="$master")
    mixer = MixerState()
    engine = EngineConfig(sr=48000, ksmps=16)
    compiler = CompilerService(OpcodeService("/static/icons"))
    artifact = compiler.compile_patch_bundle([target], audio_graph=audio, mixer=mixer,
        engine_config=engine, midi_input="internal:loopback", rtmidi_module="null")
    settings = replace(options("parallel", coordination_frames=256), graph_selection=True, costs=None)
    split = ParallelCsoundRenderer(options=settings)
    if force_promotion:
        split._coordinator._target = change_placement_during_chord_and_release
    single = CsoundWorker()
    split.prepare(compiler, [target], audio, mixer, artifact, engine_config=engine)
    try:
        for worker in (split, single):
            worker.start(artifact.csd, "internal:loopback", "null")
        assert split.renderer_diagnostics["selected"] == "parallel"
        assert split.renderer_diagnostics["voice_helpers_reserved"] == 1
        assert set(split.renderer_diagnostics["voice_banks"]) == {7}
        assert settings.admission.leases[0].workers == 3
        for sample, status in ((0, 0x96), (1136, 0x86), (1152, 0x96), (4080, 0x86)):
            for key in (48, 52, 55, 59, 62, 65, 69, 72):
                for worker in (single, split):
                    assert worker.enqueue_timestamped_midi([status, key, 96 if status == 0x96 else 0],
                        source="keyboard", target_engine_sample=sample)
        peak = 0
        for blocks in [1, 7, 19, 3, 68, 31, 129] + [257] * 24:
            def pull(worker):
                return worker.render_blocks(block_count=blocks, target_sample_rate=48000).pcm_f32le
            pcm = pull(split)
            assert pcm == pull(single)
            peak = max(peak, np.abs(np.frombuffer(pcm, dtype="<f4")).max())
            if force_promotion and split.render_sample_cursor == 4128:
                status = split.renderer_diagnostics["voice_banks"][7]
                assert 512 <= status["activation_sample"] < 1136
                assert 1152 < status["release_sample"] < 4080
        if force_promotion:
            status = split.renderer_diagnostics["voice_banks"][7]
            assert 4300 <= status["activation_sample"] < 5000
            assert status["activation_sample"] < status["release_sample"] < 6000
            assert status["overlap_batches"] > 0
        assert peak > 0
        assert not np.any(np.frombuffer(pcm, dtype="<f4"))
    finally:
        split.stop()
        single.stop()
    assert not settings.admission.leases
