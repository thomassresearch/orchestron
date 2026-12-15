"""Original-curve export must reproduce captured CCs and note initialization."""
from copy import deepcopy
from io import BytesIO
import re
import shutil
import subprocess
import zipfile

import numpy as np
import pytest

from backend.app.models.export import PerformanceCsdExportRequest
from backend.app.services.compiler_service import CompilerService
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_export_service import PerformanceExportService
from backend.tests.csound_test_support import load_patch_fixture
from backend.tests.test_api import _performance_csd_export_payload
from backend.tests.test_performance_export_compaction import render


def spline_payload():
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score"
    graph = load_patch_fixture("performance_controller_midi").graph.model_dump(mode="json")
    # Left channel follows the mapped control, right channel follows the raw CC.
    graph["nodes"].extend([
        {"id": "cc", "opcode": "midictrl", "params": {"inum": 21, "imax": 127}},
        {"id": "cc_audio", "opcode": "upsamp", "params": {}},
    ])
    graph["connections"] = [c for c in graph["connections"]
                             if not (c["to_node_id"] == "output" and c["to_port_id"] == "right")]
    graph["connections"].extend([
        dict(from_node_id="cc", from_port_id="kval", to_node_id="cc_audio", to_port_id="ksig"),
        dict(from_node_id="cc_audio", from_port_id="aout", to_node_id="output", to_port_id="right"),
    ])
    exported = payload["performanceExport"]
    exported["patch_definitions"][0]["graph"] = graph
    exported["performance"]["config"] = {"version": 22, "instruments": [{
        "id": "one", "patchId": "patch-1", "midiChannel": 1,
        "performanceControllerValues": {"setting": .2}, "performanceControllerMidiCCs": {"setting": 21}}]}
    config = payload["sequencerConfig"]
    config["playback_end_step"] = 48
    config["tracks"][0]["pads"][0]["steps"] = [{"note": 60 + i, "velocity": 100} for i in range(4)]
    track = config["controller_tracks"][0]
    track.update(controller_number=21, target_channels=[1], pad_loop_enabled=True, pad_loop_sequence=[0, -1, 1], pad_loop_repeat=True)
    track["pads"][0]["keypoints"] = [dict(position=x, value=y) for x, y in [(0, 10), (.2, 110), (.7, 20), (1, 70)]]
    track["pads"].append({**deepcopy(track["pads"][0]), "pad_index": 1,
        "keypoints": [dict(position=x, value=y) for x, y in [(0, 100), (.35, 5), (1, 80)]]})
    return payload


def export_csd(payload, tmp_path):
    service = PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(tmp_path / "assets"))
    archive = service.build_performance_csd_archive(PerformanceCsdExportRequest.model_validate(payload))
    with zipfile.ZipFile(BytesIO(archive)) as z:
        return z.read("Offline_Export/Offline_Export.csd").decode()


def render_csd(csd):
    orc = csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]
    score = csd.split("<CsScore>")[1].split("</CsScore>")[0]
    return render(orc, score.splitlines())


@pytest.mark.parametrize("mode,legacy,final", [
    ("score", False, 0), ("score", False, 1),
    ("score", True, 0), ("midiFile", True, 0), ("audio", True, 0),
])
def test_live_cc_at_attacks_uses_the_current_step(tmp_path, monkeypatch, mode, legacy, final):
    from backend.tests.test_performance_controller_midi import render_export

    monkeypatch.chdir(tmp_path)
    payload = spline_payload()
    payload["eventSource"] = "score" if mode == "score" else "midiFile"
    config = payload["sequencerConfig"]
    config["playback_end_step"] = 8
    config["timing"]["tempo_bpm"] = 137
    steps = [127, 32, 64, final]
    config["controller_tracks"][0].update(controller_mode="step", pad_loop_enabled=False,
        pads=[dict(pad_index=0, length_beats=1, steps=steps)])
    if legacy:
        instruments = payload["performanceExport"]["performance"]["config"]["instruments"]
        del instruments[0]["id"]
        # The first target has no mapped controls but still owns instrument-1.
        instruments.insert(0, dict(patchId="patch-1", midiChannel=2))
        config["tracks"].append({**deepcopy(config["tracks"][0]), "track_id": "silent", "midi_channel": 2, "enabled": False})
    service = PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(tmp_path))
    audio = render_export(tmp_path, service, PerformanceCsdExportRequest.model_validate(payload), mode)
    samples = [round((i * 15 / 137 + .02) * 48000) for i in range(4)]
    np.testing.assert_allclose(audio[samples, 0] * 127, steps, atol=1e-4)


@pytest.mark.parametrize("mode", ["score", "midiFile"])
@pytest.mark.parametrize("subfolder", [False, True])
def test_standalone_udo_render_matches_inline_orchestra(tmp_path, monkeypatch, mode, subfolder):
    from backend.app.services.performance_export_service import _AssetBundleIndex
    from backend.app.services.sample_asset_service import _wav_format
    from backend.tests.test_performance_csd_selection import add_instrument

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Standalone Csound required")
    payload = spline_payload()
    payload.update(eventSource=mode, samplesInSubfolder=subfolder)
    add_instrument(payload, "fm", 2, patch={"graph": load_patch_fixture("almost_dx7").graph.model_dump(mode="json")})
    tracks = payload["sequencerConfig"]["tracks"]
    tracks.append({**tracks[0], "track_id": "fm-notes", "midi_channel": 2})
    payload["performanceExport"]["performance"]["config"]["audioGraph"] = {"routes": [
        dict(id=side, sourceId="fm", sourcePort=side, targetId="$output", targetPort=side) for side in ("left", "right")]}
    request = PerformanceCsdExportRequest.model_validate(payload)
    service = PerformanceExportService(CompilerService(OpcodeService("/static/icons")), GenAssetService(tmp_path / "assets"))

    def render_package(folder):
        package = service.build_performance_csd_archive(request)
        with zipfile.ZipFile(BytesIO(package)) as archive:
            archive.extractall(tmp_path / folder)
        root = tmp_path / folder / "Offline_Export"
        main = root / "Offline_Export.csd"
        result = subprocess.run([csound, "-m0", main.name], cwd=root, capture_output=True, timeout=30)
        assert result.returncode == 0, result.stderr.decode()
        wav = main.with_suffix(".wav")
        _, _, _, _, _, offset, size = _wav_format(wav)
        return main.read_text(), wav.read_bytes()[offset:offset + size]

    main, packaged = render_package("packaged")
    assert ('opcode VcsSplineEvent,' in main) == (mode == "score")
    prefix = "assets/" if subfolder else ""
    assert f'#include "{prefix}vcs_fm6_voice.udo"' in main
    monkeypatch.setattr(_AssetBundleIndex, "extract_instrument_udos", lambda self, orchestra, original: (orchestra, {}))
    main, inline = render_package("inline")
    assert "opcode vcs_fm6_voice," in main
    assert any(packaged) and packaged == inline


@pytest.mark.parametrize("variant", ["basic", "seek", "rational", "tempo162", "finite", "queued", "logarithmic", "integer", "bool"])
@pytest.mark.parametrize("mixed", [False, True])
def test_original_splines_match_exact_cc_and_mapped_note_samples(tmp_path, variant, mixed):
    payload = spline_payload()
    config = payload["sequencerConfig"]
    track = config["controller_tracks"][0]
    if variant == "seek":
        config["playback_start_step"] = 3
    elif variant == "rational":
        config["timing"]["tempo_bpm"] = 137
        track["timing"].update(beat_rate_numerator=3, beat_rate_denominator=2)
    elif variant == "tempo162":
        # Six-decimal score times can cross a half-sample boundary here.
        config["timing"]["tempo_bpm"] = 162
    elif variant == "finite":
        track["pad_loop_repeat"] = False
    elif variant == "queued":
        track.update(pad_loop_enabled=False, queued_pad=1)
    elif variant in {"logarithmic", "integer", "bool"}:
        params = next(n["params"] for n in payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"] if n["id"] == "setting")
        if variant == "logarithmic":
            params.update(min=.001, max=1000, default=.2, scale="logarithmic")
        elif variant == "integer":
            params.update(min=-8, max=8, default=0, controller_type="integer")
        else:
            params.update(min=0, max=1, default=0, controller_type="bool")
        payload["performanceExport"]["performance"]["config"]["instruments"][0]["performanceControllerValues"] = {}
    if mixed:
        graph = payload["performanceExport"]["patch_definitions"][0]["graph"]
        graph["nodes"].append(dict(id="phase", opcode="phasor"))
        graph["connections"].append(dict(from_node_id="setting", from_port_id="iout", to_node_id="phase", to_port_id="iphs"))
    original = export_csd(payload, tmp_path)
    assert ("opcode VcsSplineI" in original) == mixed
    assert ("i_vcs_cc VcsSplineI" in original) == mixed
    payload["approximateControllerCurves"] = False
    exact = export_csd(payload, tmp_path)
    before, after = render_csd(exact), render_csd(original)
    np.testing.assert_array_equal(after[:, 1], before[:, 1])
    np.testing.assert_allclose(after[:, 0], before[:, 0], rtol=1e-14, atol=1e-14)
    assert [line for line in exact.splitlines() if line.startswith(";")] == [
        line for line in original.splitlines() if line.startswith(";") and "Original Catmull" not in line]


@pytest.mark.parametrize("variant", ["competing", "initc7", "step", "midi", "optout", "legato"])
def test_original_spline_fallbacks_preserve_explicit_events(tmp_path, variant):
    payload = spline_payload()
    config = payload["sequencerConfig"]
    graph = payload["performanceExport"]["patch_definitions"][0]["graph"]
    if variant == "competing":
        other = deepcopy(config["controller_tracks"][0])
        other["track_id"] = "competitor"
        config["controller_tracks"].append(other)
    elif variant == "initc7":
        graph["nodes"].append(dict(id="init", opcode="initc7", params=dict(ichan=1, ictlno=21, ivalue=.5)))
    elif variant == "step":
        config["controller_tracks"][0].update(controller_mode="step")
        for pad in config["controller_tracks"][0]["pads"]:
            pad["steps"] = [10, None, 100, 0]
    elif variant == "midi":
        payload["eventSource"] = "midiFile"
    elif variant == "optout":
        payload["useOriginalControllerCurves"] = False
    elif variant == "legato":
        graph["nodes"].extend(n.model_dump(mode="json") for n in load_patch_fixture("midi_legato").graph.nodes if n.opcode in {"midi_legato", "madsr"})
    csd = export_csd(payload, tmp_path)
    assert "i_vcs_cc VcsSplineI" not in csd
    if variant == "legato":
        assert "iraw, idue VcsSplineEvent" in csd  # Shared live curve continues through a phrase.
    else:
        assert len(re.findall(r"^i 1 ", csd, re.MULTILINE)) > 5
    if variant in {"competing", "initc7", "step", "midi", "optout"}:
        assert "gi_vcs_spline_quantum" not in csd


@pytest.mark.parametrize("steps", [8, 128])
def test_static_assignments_preserve_orchestra_score_and_audio(tmp_path, steps):
    payload = spline_payload()
    seq = payload["sequencerConfig"]
    seq.update(playback_end_step=steps, controller_tracks=[])
    rack = payload["performanceExport"]["performance"]["config"]["instruments"][0]
    static = export_csd(payload, tmp_path)
    rack["performanceControllerMidiCCs"] = {}
    baseline = export_csd(payload, tmp_path)
    assert static == baseline
    assert "gk__vcs_perf_" not in static and "VcsSpline" not in static
    assert not re.search(r"^i 9000 ", static, re.M)
    if steps == 8:
        np.testing.assert_array_equal(render_csd(static), render_csd(baseline))

    rack["performanceControllerMidiCCs"] = {"setting": 21}
    payload["midiControllers"] = [{"controllerNumber": 21, "value": 64, "targetChannels": [1]}]
    manual = export_csd(payload, tmp_path)
    assert "gk__vcs_perf_" not in manual
    assert len(re.findall(r"^i 9000 ", manual, re.M)) == 1  # Startup for the raw reader.


def test_additional_discrete_consumer_uses_same_curve_and_score_rows(tmp_path):
    payload = spline_payload()
    original = export_csd(payload, tmp_path)
    exported = payload["performanceExport"]
    graph = exported["patch_definitions"][0]["graph"]
    graph["nodes"].append(dict(id="observe", opcode="upsamp"))
    graph["connections"].append(dict(from_node_id="enabled", from_port_id="iout", to_node_id="observe", to_port_id="ksig"))
    exported["performance"]["config"]["instruments"][0]["performanceControllerMidiCCs"]["enabled"] = 21
    shared = export_csd(payload, tmp_path)
    assert original.split("<CsScore>")[1] == shared.split("<CsScore>")[1]
    pattern = r"gi_vcs_spline_points\[\] init (\d+)"
    assert re.findall(pattern, original) == re.findall(pattern, shared) != []


@pytest.mark.parametrize("original", [False, True])
def test_single_control_arithmetic_cache_matches_per_voice_audio(tmp_path, monkeypatch, original):
    from backend.app.services.offline_performance_controls import OfflineControlRoutes

    payload = spline_payload()
    payload["useOriginalControllerCurves"] = original
    graph = payload["performanceExport"]["patch_definitions"][0]["graph"]
    graph["nodes"].append(dict(id="loss", opcode="k_mul", params={"b": 1}))
    for link in graph["connections"]:
        if link["from_node_id"] == "setting":
            link.update(from_node_id="loss", from_port_id="kout")
    graph["connections"].append(dict(from_node_id="setting", from_port_id="iout", to_node_id="loss", to_port_id="a"))
    graph["ui_layout"]["input_formulas"] = {"loss::a": {"expression": "0.1 + (1 - x) * (1 - x)",
        "inputs": [dict(token="x", from_node_id="setting", from_port_id="iout")]}}
    cached = export_csd(payload, tmp_path)
    assert re.search(r"gk__vcs_perf_[a-f0-9]+_expr0 init", cached)
    monkeypatch.setattr(OfflineControlRoutes, "share_arithmetic", lambda self, orc: orc)
    uncached = export_csd(payload, tmp_path)
    np.testing.assert_array_equal(render_csd(cached), render_csd(uncached))


def test_constant_curve_uses_only_startup_setters(tmp_path):
    payload = spline_payload()
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(pad_loop_enabled=False, queued_pad=None)
    track["pads"] = [dict(pad_index=0, length_beats=1, keypoints=[dict(position=0, value=64), dict(position=1, value=64)])]
    csd = export_csd(payload, tmp_path)
    assert "gk__vcs_perf_" not in csd and "gi_vcs_spline_quantum" not in csd
    setters = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
    assert setters and all(float(fields[2]) == 0 for fields in setters)


def test_shared_curve_with_both_voice_and_note_snapshot_consumers(tmp_path):
    payload = spline_payload()
    payload["sequencerConfig"]["timing"]["tempo_bpm"] = 162
    exported = payload["performanceExport"]
    graph = exported["patch_definitions"][0]["graph"]
    graph["nodes"].extend([dict(id="initial_phase", opcode="phasor"), dict(id="flag_audio", opcode="upsamp"),
                           dict(id="flag_output", opcode="outs")])
    # Capture the setting in each note, while Bool and ordinary midictrl
    # continue to observe the shared stream across six-decimal boundaries.
    for source, output, node, port in [
        ("setting", "iout", "initial_phase", "iphs"), ("enabled", "iout", "flag_audio", "ksig"),
        ("flag_audio", "aout", "flag_output", "left"), ("flag_audio", "aout", "flag_output", "right")
    ]:
        graph["connections"].append(dict(from_node_id=source, from_port_id=output, to_node_id=node, to_port_id=port))
    exported["performance"]["config"]["instruments"][0]["performanceControllerMidiCCs"]["enabled"] = 21
    spline = export_csd(payload, tmp_path)
    payload["approximateControllerCurves"] = False
    exact = export_csd(payload, tmp_path)
    np.testing.assert_array_equal(render_csd(spline), render_csd(exact))


def test_legato_init_only_curve_compacts_to_phrase_snapshots(tmp_path, monkeypatch):
    from backend.app.services.performance_export_service import _AssetBundleIndex

    monkeypatch.setattr(_AssetBundleIndex, "extract_instrument_udos", lambda self, orc, _: (orc, {}))
    payload = spline_payload()
    exported = payload["performanceExport"]
    graph = exported["patch_definitions"][0]["graph"]
    graph["nodes"] = [node for node in graph["nodes"] if node["id"] not in {"cc", "cc_audio"}]
    graph["connections"] = [c for c in graph["connections"] if c["from_node_id"] not in {"cc", "cc_audio"}]
    graph["nodes"].extend(n.model_dump(mode="json") for n in load_patch_fixture("midi_legato").graph.nodes
                          if n.opcode in {"midi_legato", "madsr"})
    graph["nodes"].append(dict(id="phase", opcode="phasor"))
    graph["connections"].append(dict(from_node_id="setting", from_port_id="iout", to_node_id="phase", to_port_id="iphs"))
    graph["connections"].append(dict(from_node_id="audio", from_port_id="aout", to_node_id="output", to_port_id="right"))
    track = payload["sequencerConfig"]["tracks"][0]
    track.update(gate_ratio=1)
    track["pads"][0]["steps"] = [dict(note=60), dict(note=64), None, dict(note=67)]
    snapshots = export_csd(payload, tmp_path)
    monkeypatch.setattr(PerformanceExportService, "_compact_mapped_controller_events", staticmethod(lambda stream, _: stream))
    full = export_csd(payload, tmp_path)
    assert len(re.findall(r"^i 1 ", snapshots, re.M)) < len(re.findall(r"^i 1 ", full, re.M)) / 3
    np.testing.assert_array_equal(render_csd(snapshots), render_csd(full))
