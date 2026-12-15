from __future__ import annotations

from copy import deepcopy
from io import BytesIO
import json
import struct
import shutil
import subprocess
import zipfile

import numpy as np
import pytest
from pydantic import ValidationError

from backend.app.models.audio import AudioGraph, MixerState, MixerStrip
from backend.app.models.patch import Connection, EngineConfig, NodeInstance, PatchDocument, PatchGraph
from backend.app.services.compiler_common import CompilationError, CompilationProfile, PatchInstrumentTarget
from backend.app.services.performance_controller_service import controller_definitions
from backend.app.services.compiler_service import CompilerService
from backend.app.services.opcode_service import OpcodeService
from backend.tests.api_test_support import _client
from backend.tests.test_api import _performance_csd_export_payload
from backend.tests.test_mixer_audio import engine, render


def controller_patch(*, always_on=False, params=None, ksmps=32):
    return PatchDocument(id="controller-patch", name="Controller patch", always_on=always_on, graph=PatchGraph(
        nodes=[NodeInstance(id="setting", opcode="perf_controller", params=params or {}),
               NodeInstance(id="audio", opcode="upsamp"), NodeInstance(id="output", opcode="outs")],
        connections=[Connection(from_node_id="setting", from_port_id="iout", to_node_id="audio", to_port_id="ksig"),
                     *[Connection(from_node_id="audio", from_port_id="aout", to_node_id="output", to_port_id=side) for side in ("left", "right")]],
        engine_config=EngineConfig(sr=48000, ksmps=ksmps),
    ))


def compile_targets(targets, *, mixer=False, mode="midi", profile=CompilationProfile.LIVE):
    return CompilerService(OpcodeService(icon_prefix="/static/icons")).compile_patch_bundle(
        targets, midi_input="0", rtmidi_module="none", performance_input_mode=mode, profile=profile,
        audio_graph=AudioGraph() if mixer else None,
        mixer=MixerState(strips={"one": MixerStrip(gainDb=-6.020599913279624)}) if mixer else None,
    )


@pytest.mark.parametrize("params", [
    {"min": 1, "max": 1}, {"min": 2, "max": 1}, {"default": 2}, {"scale": "logarithmic"},
    {"min": float("nan")}, {"max": float("inf")}, {"default": True}, {"label": " "}, {"scale": "other"},
])
def test_invalid_controller_definitions_fail_compilation(params):
    with pytest.raises(CompilationError, match="Patch compilation failed"):
        compile_targets([PatchInstrumentTarget(controller_patch(params=params), 1)])


def test_catalog_and_standalone_defaults():
    service = OpcodeService(icon_prefix="/static/icons")
    opcode = service.get_opcode("perf_controller")
    assert opcode.inputs == []
    assert [(p.id, p.signal_type.value) for p in opcode.outputs] == [("iout", "i")]
    patch = controller_patch()
    artifact = CompilerService(service).compile_patch(patch, "0", "none")
    binding = artifact.manifest["performanceControllers"]["instrument-1"]["setting"]
    assert binding["value"] == 0.5
    assert f'chnset 0.5, "{binding["channel"]}"' in artifact.orc
    assert "perf_controller " not in artifact.orc
    assert patch.graph.nodes[0].params == {}


def test_duplicate_labels_keep_independent_node_identities():
    patch = controller_patch(params={"label": "Time"})
    patch.graph.nodes.append(NodeInstance(id="second", opcode="perf_controller", params={"label": "Time"}))
    target = PatchInstrumentTarget(patch, 1, assignment_id="one", performance_controller_values={"setting": 0.2, "second": 0.8})
    controllers = compile_targets([target]).manifest["performanceControllers"]["one"]
    assert [item["value"] for item in controllers.values()] == [0.2, 0.8]
    assert controllers["setting"]["channel"] != controllers["second"]["channel"]


@pytest.mark.parametrize("group", [42, True, "x" * 129])
def test_invalid_controller_groups_fail_compilation(group):
    with pytest.raises(CompilationError):
        compile_targets([PatchInstrumentTarget(controller_patch(params={"controller_group": group}), 1)])


@pytest.mark.parametrize("controller_type", ["float", "integer", "bool"])
def test_controller_group_is_normalized_display_metadata(controller_type):
    patch = controller_patch(params={"controller_type": controller_type})
    before = compile_targets([PatchInstrumentTarget(patch, 1)])
    patch.graph.nodes[0].params["controller_group"] = "  Envelope  "
    after = compile_targets([PatchInstrumentTarget(patch, 1)])
    assert after.orc == before.orc
    assert after.manifest["performanceControllers"]["instrument-1"]["setting"]["controller_group"] == "Envelope"


@pytest.mark.parametrize("mixer", [False, True])
@pytest.mark.parametrize("ksmps", [1, 32])
@pytest.mark.parametrize("mixed", [True, False])
def test_held_notes_next_notes_and_independent_instances(mixer, ksmps, mixed):
    patch = controller_patch(ksmps=ksmps)
    if mixed:
        add_init_consumer(patch)
    targets = [PatchInstrumentTarget(patch, 1, assignment_id="one", performance_controller_values={"setting": 0.2}),
               PatchInstrumentTarget(patch, 2, assignment_id="two", performance_controller_values={"setting": 0.3})]
    artifact = compile_targets(targets, mixer=mixer)
    bindings = artifact.manifest["performanceControllers"]
    assert bindings["one"]["setting"]["channel"] != bindings["two"]["setting"]["channel"]
    refs = artifact.manifest.get("instrumentReferences", {"one": "1", "two": "2"})
    gain = 0.5 if mixer else 1
    with engine(artifact, f'i {refs["one"]} 0 1\ni {refs["two"]} 0 1\nf 0 2') as cs:
        np.testing.assert_allclose(render(cs, 3), 0.2 * gain + 0.3, atol=1e-9)
        cs.setControlChannel(bindings["one"]["setting"]["channel"], 0.4)
        held = 0.2 if mixed else 0.4
        np.testing.assert_allclose(render(cs, 3), held * gain + 0.3, atol=1e-9)
        cs.inputMessage(f'i {refs["one"]} 0 1')
        np.testing.assert_allclose(render(cs, 3)[-1], (held + 0.4) * gain + 0.3, atol=1e-9)


@pytest.mark.parametrize("mixer", [False, True])
@pytest.mark.parametrize("profile", list(CompilationProfile))
@pytest.mark.parametrize("mode", ["midi", "score"])
def test_continuous_settings_live_and_offline_initialization(mixer, profile, mode):
    target = PatchInstrumentTarget(controller_patch(always_on=True), 0, assignment_id="one", always_on=True,
                                   performance_controller_values={"setting": 0.2})
    artifact = compile_targets([target], mixer=mixer, profile=profile, mode=mode)
    binding = artifact.manifest["performanceControllers"]["one"]["setting"]
    assert binding["update_mode"] == "live"
    assert artifact.orc.index('chnset 0.2') < artifact.orc.index("alwayson")
    gain = 0.5 if mixer else 1
    with engine(artifact) as cs:
        np.testing.assert_allclose(render(cs, 3), 0.2 * gain, atol=1e-9)
        cs.setControlChannel(binding["channel"], 0.8)
        np.testing.assert_allclose(render(cs, 3), (0.8 if profile == CompilationProfile.LIVE else 0.2) * gain, atol=1e-9)
    target.performance_controller_values = {"setting": 0.8}
    with engine(compile_targets([target], mixer=mixer)) as cs:
        np.testing.assert_allclose(render(cs, 3), 0.8 * gain, atol=1e-9)


def add_init_consumer(patch):
    patch.graph.nodes.append(NodeInstance(id="phase", opcode="phasor"))
    patch.graph.connections.append(Connection(from_node_id="setting", from_port_id="iout",
                                              to_node_id="phase", to_port_id="iphs"))


@pytest.mark.parametrize("mixer", [False, True])
@pytest.mark.parametrize("mixed", [False, True])
def test_continuous_init_and_mixed_controllers_retain_initial_values(mixer, mixed):
    patch = controller_patch(always_on=True)
    add_init_consumer(patch)
    patch.graph.ui_layout["input_formulas"] = {"phase::iphs": {
        "expression": "phase / 2", "inputs": [{"token": "phase", "from_node_id": "setting", "from_port_id": "iout"}]}}
    if not mixed:
        patch.graph.connections = [c for c in patch.graph.connections if c.to_node_id != "audio"]
        patch.graph.nodes[1].params["ksig"] = 0
    target = PatchInstrumentTarget(patch, 0, assignment_id="one", always_on=True,
                                   performance_controller_values={"setting": 0.2})
    artifact = compile_targets([target], mixer=mixer)
    binding = artifact.manifest["performanceControllers"]["one"]["setting"]
    assert binding["update_mode"] == ("mixed" if mixed else "init")
    assert 'i_setting_iout_1 chnget' in artifact.orc
    with engine(artifact) as cs:
        before = render(cs, 3)
        cs.setControlChannel(binding["channel"], 0.8)
        np.testing.assert_array_equal(render(cs, 3), before)


@pytest.mark.parametrize("controller_type", ["float", "integer", "bool"])
def test_live_controller_formulas_types_reset_and_instance_isolation(controller_type):
    from backend.app.engine.csound_worker import CsoundWorker
    from backend.app.models.session import SessionInstrumentAssignment
    patch = controller_patch(always_on=True, params={"controller_type": controller_type})
    patch.graph.ui_layout["input_formulas"] = {"audio::ksig": {
        "expression": "amount * 0.25", "inputs": [{"token": "amount", "from_node_id": "setting", "from_port_id": "iout"}]}}
    targets = [PatchInstrumentTarget(patch, 0, assignment_id=identity, always_on=True,
                                     performance_controller_values={"setting": 0}) for identity in ("one", "two")]
    artifact = compile_targets(targets)
    worker = CsoundWorker()
    assignments = [SessionInstrumentAssignment(id=t.assignment_id, patch_id=patch.id, midi_channel=0,
                                               performance_controller_values={"setting": 0}) for t in targets]
    worker.performance_controllers.configure(assignments, artifact.manifest["performanceControllers"])
    with engine(artifact) as cs:
        np.testing.assert_allclose(render(cs, 3), 0, atol=1e-9)
        worker.performance_controllers.update("one", {"setting": 1})
        worker._apply_control_channels(cs)
        np.testing.assert_allclose(render(cs, 3), 0.25, atol=1e-9)
        worker.performance_controllers.update("one", {"setting": None})
        worker._apply_control_channels(cs)
        np.testing.assert_allclose(render(cs, 3), (0.5 if controller_type == "float" else 0) * 0.25, atol=1e-9)


def test_controller_rate_detection_is_conservative_and_uses_actual_port_metadata():
    from backend.app.models.opcode import SignalType
    service = OpcodeService("/static/icons")
    patch = controller_patch(always_on=True, params={"update_mode": "live"})
    def mode():
        return controller_definitions(patch.graph, opcode_service=service)[0].update_mode
    assert mode() == "live"
    port = service.get_opcode("upsamp").inputs[0]
    port.signal_type = SignalType.INIT
    port.accepted_signal_types = [SignalType.CONTROL]
    assert mode() == "live"
    port.accepted_signal_types = []
    assert mode() == "init"  # Imported/cached node metadata cannot override the analysis.
    patch.graph.connections[0].to_port_id = "missing"
    assert mode() == "init"
    patch.graph.connections = [c for c in patch.graph.connections if c.from_node_id != "setting"]
    assert mode() == "unused"


@pytest.mark.parametrize("opcode,port", [("If", "lhs"), ("Switch", "selector")])
def test_branch_selector_connections_prevent_live_controller_promotion(opcode, port):
    patch = controller_patch(always_on=True)
    patch.graph.nodes.append(NodeInstance(id="branch", opcode=opcode))
    patch.graph.connections.append(Connection(from_node_id="setting", from_port_id="iout", to_node_id="branch", to_port_id=port))
    assert controller_definitions(patch.graph)[0].update_mode == "mixed"


def test_session_updates_reset_validation_persistence_and_restart(tmp_path):
    with _client(tmp_path) as client:
        saved = client.post("/api/patches", json=controller_patch().model_dump(mode="json", by_alias=True)).json()
        patch_id = saved["id"]
        listed = next(p for p in client.get("/api/patches").json() if p["id"] == patch_id)
        assert listed["performance_controllers"][0]["default"] == 0.5
        assignments = [{"id": name, "patch_id": patch_id, "midi_channel": channel, "performance_controller_values": {"setting": value}}
                       for name, channel, value in [("one", 1, 0.2), ("two", 2, 0.3)]]
        response = client.post("/api/sessions", json={"instruments": assignments})
        assert response.status_code == 201, response.text
        session = response.json()["session_id"]
        assert response.json()["instruments"][0]["performance_controller_values"] == {"setting": 0.2}
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        for values in [{"setting": -1}, {"unknown": 0.5}, {"setting": True}, {"setting": "bad"}]:
            assert client.put(endpoint, json={"values": values}).status_code == 422
        assert client.put(endpoint.replace("/one/", "/missing/"), json={"values": {}}).status_code == 404
        assert client.put(endpoint, json={"values": {"setting": 0.7}}).json() == {"values": {"setting": 0.7}}
        state = client.get(f"/api/sessions/{session}").json()
        assert state["state"] == "running"
        assert [i["performance_controller_values"] for i in state["instruments"]] == [{"setting": 0.7}, {"setting": 0.3}]
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        compiled = client.post(f"/api/sessions/{session}/compile").json()
        assert compiled["manifest"]["performanceControllers"]["one"]["setting"]["value"] == 0.7
        assert client.put(endpoint, json={"values": {}}).json() == {"values": {}}
        compiled = client.post(f"/api/sessions/{session}/compile").json()
        assert compiled["manifest"]["performanceControllers"]["one"]["setting"]["value"] == 0.5
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        changed_graph = saved["graph"]
        changed_graph["nodes"][0]["params"]["default"] = 0.6
        assert client.put(f"/api/patches/{patch_id}", json={"graph": changed_graph}).status_code == 200
        assert client.put(endpoint, json={"values": {"setting": 0.8}}).status_code == 409
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        assert client.put(endpoint, json={"values": {"setting": 0.8}}).status_code == 200
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        config = {"version": 12, "instruments": [{"id": "one", "patchId": patch_id, "midiChannel": 1, "performanceControllerValues": {"setting": 0.7}}]}
        performance = client.post("/api/performances", json={"name": "Settings", "config": config}).json()
        assert client.get(f'/api/performances/{performance["id"]}').json()["config"] == config


def add_mixed_controllers(graph, instruments):
    graph["nodes"].extend([
        NodeInstance(id="count", opcode="perf_controller", params={"controller_type": "integer", "min": -3, "max": 3}).model_dump(mode="json"),
        NodeInstance(id="enabled", opcode="perf_controller", params={"controller_type": "bool"}).model_dump(mode="json"),
    ])
    for index, instrument in enumerate(instruments):
        instrument["performanceControllerValues"].update(count=-2 if index == 0 else 1, enabled=1 if index == 0 else 0)


@pytest.mark.parametrize("archive_format", ["json", "zip"])
@pytest.mark.parametrize("controller_type", ["float", "integer", "bool", "mixed"])
def test_native_bundle_roundtrip_preserves_controller_definitions_and_overrides(tmp_path, archive_format, controller_type):
    payload = _performance_csd_export_payload()["performanceExport"]
    payload["patch_definitions"][0]["graph"] = controller_patch(params={"label": "Attack", "min": 0.01, "max": 10, "default": 0.1, "scale": "logarithmic"}).graph.model_dump(mode="json", by_alias=True)
    payload["performance"]["config"] = {"version": 12, "instruments": [
        {"id": "one", "patchId": "patch-1", "midiChannel": 1, "performanceControllerValues": {"setting": 0.3}},
        {"id": "two", "patchId": "patch-1", "midiChannel": 2, "performanceControllerValues": {}},
    ]}
    if controller_type in ("integer", "bool"):
        payload["patch_definitions"][0]["graph"]["nodes"][0]["params"] = {"controller_type": controller_type}
        payload["performance"]["config"]["instruments"][0]["performanceControllerValues"] = {"setting": 1}
    if controller_type == "mixed":
        add_mixed_controllers(payload["patch_definitions"][0]["graph"], payload["performance"]["config"]["instruments"])
    payload["patch_definitions"][0]["graph"]["nodes"][0]["params"]["controller_group"] = "Envelope"
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
                               headers={"Content-Type": "application/octet-stream", "X-File-Name": f"settings.orch.{archive_format}"})
        assert imported.status_code == 200, imported.text
        restored = imported.json()
        assert restored["performance"]["config"] == payload["performance"]["config"]
        assert restored["patch_definitions"][0]["graph"] == payload["patch_definitions"][0]["graph"]
        assert json.loads(exported.content) == payload


@pytest.mark.parametrize("mode", ["midiFile", "score"])
@pytest.mark.parametrize("with_mixer", [False, True])
@pytest.mark.parametrize("controller_type", ["float", "integer", "bool", "mixed"])
def test_both_export_modes_render_instance_settings_without_client(tmp_path, mode, with_mixer, controller_type):
    if not shutil.which("csound"):
        pytest.skip("Csound executable is not installed")
    payload = _performance_csd_export_payload()
    payload["eventSource"] = mode
    exported = payload["performanceExport"]
    exported["patch_definitions"][0]["graph"] = controller_patch().graph.model_dump(mode="json", by_alias=True)
    exported["performance"]["config"] = {"version": 12, "instruments": [
        {"id": "one", "patchId": "patch-1", "midiChannel": 1, "performanceControllerValues": {"setting": 0.2}},
        {"id": "two", "patchId": "patch-1", "midiChannel": 2, "performanceControllerValues": {"setting": 0.3}},
    ]}
    if controller_type in ("integer", "bool"):
        exported["patch_definitions"][0]["graph"]["nodes"][0]["params"] = {"controller_type": controller_type}
        for instrument in exported["performance"]["config"]["instruments"]:
            instrument["performanceControllerValues"] = {"setting": 1}
    if controller_type == "mixed":
        add_mixed_controllers(exported["patch_definitions"][0]["graph"], exported["performance"]["config"]["instruments"])
    if with_mixer:
        exported["performance"]["config"].update(
            audioGraph={"routes": [], "masterId": None, "insertOwners": {}},
            mixer={"strips": {"one": {"gainDb": -6.020599913279624}, "two": {"gainDb": None}}, "sends": {}},
        )
    second = deepcopy(payload["sequencerConfig"]["tracks"][0])
    second.update(track_id="voice-2", midi_channel=2)
    payload["sequencerConfig"]["tracks"].append(second)
    payload["sequencerConfig"]["controller_tracks"] = []
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        archive.extractall(tmp_path / "render")
    csd = next((tmp_path / "render").rglob("*.csd"))
    text = csd.read_text()
    assert "__vcs_perf_" in text
    result = subprocess.run(["csound", csd.name], cwd=csd.parent, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr.decode()
    wav = next(csd.parent.glob("*.wav")).read_bytes()
    offset = 12
    samples = None
    while offset + 8 <= len(wav):
        kind, size = struct.unpack_from("<4sI", wav, offset)
        chunk = wav[offset + 8:offset + 8 + size]
        if kind == b"fmt ":
            format_code, channels, rate = struct.unpack_from("<HHI", chunk)
            assert format_code == 3 and channels == 2 and rate == 48000
        if kind == b"data":
            samples = np.frombuffer(chunk, dtype="<f4")
        offset += 8 + size + (size % 2)
    assert samples is not None and len(samples) > 0
    expected = (0.1 if with_mixer else 0.5) if controller_type in ("float", "mixed") else (0.5 if with_mixer else 2)
    assert samples.max() == pytest.approx(expected, abs=1e-7)
    # The retained defaults in the patch definition are independent of performance overrides.
    assert exported["patch_definitions"][0]["graph"]["nodes"][0]["params"] == ({} if controller_type in ("float", "mixed") else {"controller_type": controller_type})


@pytest.mark.parametrize("params", [
    {"controller_type": "unknown"}, {"controller_type": None},
    {"controller_type": "integer", "min": -1.5}, {"controller_type": "integer", "max": 1.5},
    {"controller_type": "integer", "default": 0.5}, {"controller_type": "integer", "max": 2**53},
    {"controller_type": "integer", "scale": "logarithmic", "min": 1, "max": 3, "default": 1},
    {"controller_type": "bool", "default": 0.5}, {"controller_type": "bool", "default": True},
    {"controller_type": "bool", "min": -1}, {"controller_type": "bool", "max": 2},
    {"controller_type": "bool", "scale": "logarithmic"},
])
def test_invalid_discrete_definitions_fail_compilation(params):
    with pytest.raises((CompilationError, ValidationError)):
        compile_targets([PatchInstrumentTarget(controller_patch(params=params), 1)])


@pytest.mark.parametrize("controller_type", ["integer", "bool"])
def test_discrete_defaults_manifests_and_strict_values(controller_type):
    target = PatchInstrumentTarget(controller_patch(params={"controller_type": controller_type}), 1)
    artifact = compile_targets([target])
    definition = artifact.manifest["performanceControllers"]["instrument-1"]["setting"]
    assert definition["controller_type"] == controller_type
    assert definition["value"] == definition["default"] == 0
    for invalid in [0.5, -1, 2, float("nan"), float("inf"), True]:
        target.performance_controller_values = {"setting": invalid}
        with pytest.raises(CompilationError):
            compile_targets([target])


@pytest.mark.parametrize("controller_type,initial,changed", [("integer", -2, 1), ("bool", 0, 1)])
@pytest.mark.parametrize("always_on", [False, True])
@pytest.mark.parametrize("mixer", [False, True])
def test_discrete_audio_values_and_initialization(controller_type, initial, changed, always_on, mixer):
    params = {"controller_type": controller_type, "default": initial}
    if controller_type == "integer":
        params.update(min=-3, max=3)
    target = PatchInstrumentTarget(controller_patch(always_on=always_on, params=params), 0 if always_on else 1,
                                   assignment_id="one", always_on=always_on)
    artifact = compile_targets([target], mixer=mixer)
    binding = artifact.manifest["performanceControllers"]["one"]["setting"]
    ref = artifact.manifest.get("instrumentReferences", {"one": "1"})["one"]
    gain = 0.5 if mixer else 1
    with engine(artifact, "" if always_on else f'i {ref} 0 1\nf 0 2') as cs:
        np.testing.assert_allclose(render(cs, 3), initial * gain, atol=1e-9)
        cs.setControlChannel(binding["channel"], changed)
        np.testing.assert_allclose(render(cs, 3), changed * gain, atol=1e-9)
        if not always_on:
            cs.inputMessage(f'i {ref} 0 1')
            np.testing.assert_allclose(render(cs, 3)[-1], 2 * changed * gain, atol=1e-9)
    if always_on:
        target.performance_controller_values = {"setting": changed}
        with engine(compile_targets([target], mixer=mixer)) as cs:
            np.testing.assert_allclose(render(cs, 3), changed * gain, atol=1e-9)
